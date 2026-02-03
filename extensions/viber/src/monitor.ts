import type { IncomingMessage, ServerResponse } from "node:http";
import type { OpenClawConfig, MarkdownTableMode } from "openclaw/plugin-sdk";
import { createHmac } from "node:crypto";
import type { ResolvedViberAccount } from "./accounts.js";
import {
  removeWebhook,
  sendMessage,
  setWebhook,
  type ViberCallback,
  type ViberFetch,
  type ViberMessage,
  type ViberSender,
} from "./api.js";
import { resolveViberProxyFetch } from "./proxy.js";
import { getViberRuntime } from "./runtime.js";

export type ViberRuntimeEnv = {
  log?: (message: string) => void;
  error?: (message: string) => void;
};

export type ViberMonitorOptions = {
  token: string;
  account: ResolvedViberAccount;
  config: OpenClawConfig;
  runtime: ViberRuntimeEnv;
  abortSignal: AbortSignal;
  webhookUrl: string;
  webhookPath?: string;
  fetcher?: ViberFetch;
  statusSink?: (patch: { lastInboundAt?: number; lastOutboundAt?: number }) => void;
};

export type ViberMonitorResult = {
  stop: () => void;
};

const VIBER_TEXT_LIMIT = 7000;
const DEFAULT_MEDIA_MAX_MB = 5;

type ViberCoreRuntime = ReturnType<typeof getViberRuntime>;

function logVerbose(core: ViberCoreRuntime, runtime: ViberRuntimeEnv, message: string): void {
  if (core.logging.shouldLogVerbose()) {
    runtime.log?.(`[viber] ${message}`);
  }
}

function isSenderAllowed(senderId: string, allowFrom: string[]): boolean {
  if (allowFrom.includes("*")) {
    return true;
  }
  const normalizedSenderId = senderId.toLowerCase();
  return allowFrom.some((entry) => {
    const normalized = entry.toLowerCase().replace(/^viber:/i, "");
    return normalized === normalizedSenderId;
  });
}

/**
 * Verify Viber webhook signature using HMAC-SHA256
 */
function verifyViberSignature(body: string, signature: string, token: string): boolean {
  const expectedSignature = createHmac("sha256", token).update(body).digest("hex");
  return signature.toLowerCase() === expectedSignature.toLowerCase();
}

async function readRawBody(req: IncomingMessage, maxBytes: number) {
  const chunks: Buffer[] = [];
  let total = 0;
  return await new Promise<{ ok: boolean; raw?: string; error?: string }>((resolve) => {
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        resolve({ ok: false, error: "payload too large" });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        if (!raw.trim()) {
          resolve({ ok: false, error: "empty payload" });
          return;
        }
        resolve({ ok: true, raw });
      } catch (err) {
        resolve({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    });
    req.on("error", (err) => {
      resolve({ ok: false, error: err instanceof Error ? err.message : String(err) });
    });
  });
}

type WebhookTarget = {
  token: string;
  account: ResolvedViberAccount;
  config: OpenClawConfig;
  runtime: ViberRuntimeEnv;
  core: ViberCoreRuntime;
  path: string;
  mediaMaxMb: number;
  statusSink?: (patch: { lastInboundAt?: number; lastOutboundAt?: number }) => void;
  fetcher?: ViberFetch;
};

const webhookTargets = new Map<string, WebhookTarget[]>();

function normalizeWebhookPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "/";
  }
  const withSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  if (withSlash.length > 1 && withSlash.endsWith("/")) {
    return withSlash.slice(0, -1);
  }
  return withSlash;
}

function resolveWebhookPath(webhookPath?: string, webhookUrl?: string): string | null {
  const trimmedPath = webhookPath?.trim();
  if (trimmedPath) {
    return normalizeWebhookPath(trimmedPath);
  }
  if (webhookUrl?.trim()) {
    try {
      const parsed = new URL(webhookUrl);
      return normalizeWebhookPath(parsed.pathname || "/");
    } catch {
      return null;
    }
  }
  return null;
}

export function registerViberWebhookTarget(target: WebhookTarget): () => void {
  const key = normalizeWebhookPath(target.path);
  const normalizedTarget = { ...target, path: key };
  const existing = webhookTargets.get(key) ?? [];
  const next = [...existing, normalizedTarget];
  webhookTargets.set(key, next);
  return () => {
    const updated = (webhookTargets.get(key) ?? []).filter((entry) => entry !== normalizedTarget);
    if (updated.length > 0) {
      webhookTargets.set(key, updated);
    } else {
      webhookTargets.delete(key);
    }
  };
}

export async function handleViberWebhookRequest(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = normalizeWebhookPath(url.pathname);
  const targets = webhookTargets.get(path);
  if (!targets || targets.length === 0) {
    return false;
  }

  if (req.method !== "POST") {
    res.statusCode = 405;
    res.setHeader("Allow", "POST");
    res.end("Method Not Allowed");
    return true;
  }

  const body = await readRawBody(req, 1024 * 1024);
  if (!body.ok || !body.raw) {
    res.statusCode = body.error === "payload too large" ? 413 : 400;
    res.end(body.error ?? "invalid payload");
    return true;
  }

  const signature = String(req.headers["x-viber-content-signature"] ?? "");

  // Find matching target by verifying signature
  const target = targets.find((entry) => verifyViberSignature(body.raw!, signature, entry.token));
  if (!target) {
    res.statusCode = 401;
    res.end("unauthorized");
    return true;
  }

  let callback: ViberCallback;
  try {
    callback = JSON.parse(body.raw) as ViberCallback;
  } catch {
    res.statusCode = 400;
    res.end("invalid json");
    return true;
  }

  if (!callback.event) {
    res.statusCode = 400;
    res.end("invalid payload");
    return true;
  }

  target.statusSink?.({ lastInboundAt: Date.now() });
  processCallback(
    callback,
    target.token,
    target.account,
    target.config,
    target.runtime,
    target.core,
    target.mediaMaxMb,
    target.statusSink,
    target.fetcher,
  ).catch((err) => {
    target.runtime.error?.(`[${target.account.accountId}] Viber webhook failed: ${String(err)}`);
  });

  res.statusCode = 200;
  res.end("ok");
  return true;
}

async function processCallback(
  callback: ViberCallback,
  token: string,
  account: ResolvedViberAccount,
  config: OpenClawConfig,
  runtime: ViberRuntimeEnv,
  core: ViberCoreRuntime,
  mediaMaxMb: number,
  statusSink?: (patch: { lastInboundAt?: number; lastOutboundAt?: number }) => void,
  fetcher?: ViberFetch,
): Promise<void> {
  const { event } = callback;

  switch (event) {
    case "message":
      if (callback.sender && callback.message) {
        await handleIncomingMessage(
          callback.sender,
          callback.message,
          callback.message_token ?? 0,
          callback.timestamp,
          token,
          account,
          config,
          runtime,
          core,
          mediaMaxMb,
          statusSink,
          fetcher,
        );
      }
      break;
    case "conversation_started":
      // User opened conversation with bot for the first time
      if (callback.user) {
        logVerbose(
          core,
          runtime,
          `conversation_started from user ${callback.user.id} (${callback.user.name})`,
        );
      }
      break;
    case "subscribed":
      logVerbose(core, runtime, `user subscribed: ${callback.user?.id}`);
      break;
    case "unsubscribed":
      logVerbose(core, runtime, `user unsubscribed: ${callback.user_id}`);
      break;
    case "delivered":
    case "seen":
    case "failed":
      // Delivery status events - log if verbose
      logVerbose(core, runtime, `${event} event for message ${callback.message_token}`);
      break;
    case "webhook":
      // Webhook verification event
      logVerbose(core, runtime, "webhook verified");
      break;
  }
}

async function handleIncomingMessage(
  sender: ViberSender,
  message: ViberMessage,
  messageToken: number,
  timestamp: number,
  token: string,
  account: ResolvedViberAccount,
  config: OpenClawConfig,
  runtime: ViberRuntimeEnv,
  core: ViberCoreRuntime,
  mediaMaxMb: number,
  statusSink?: (patch: { lastInboundAt?: number; lastOutboundAt?: number }) => void,
  fetcher?: ViberFetch,
): Promise<void> {
  const senderId = sender.id;
  const senderName = sender.name;

  // Handle different message types
  let text = "";
  let mediaPath: string | undefined;
  let mediaType: string | undefined;

  switch (message.type) {
    case "text":
      text = message.text ?? "";
      break;
    case "picture":
      text = message.text ?? "";
      if (message.media) {
        try {
          const maxBytes = mediaMaxMb * 1024 * 1024;
          const fetched = await core.channel.media.fetchRemoteMedia({ url: message.media });
          const saved = await core.channel.media.saveMediaBuffer(
            fetched.buffer,
            fetched.contentType,
            "inbound",
            maxBytes,
          );
          mediaPath = saved.path;
          mediaType = saved.contentType;
        } catch (err) {
          console.error(`[${account.accountId}] Failed to download Viber image:`, err);
        }
      }
      break;
    case "video":
    case "file":
      text = message.text ?? "";
      if (message.media) {
        try {
          const maxBytes = mediaMaxMb * 1024 * 1024;
          const fetched = await core.channel.media.fetchRemoteMedia({ url: message.media });
          const saved = await core.channel.media.saveMediaBuffer(
            fetched.buffer,
            fetched.contentType,
            "inbound",
            maxBytes,
          );
          mediaPath = saved.path;
          mediaType = saved.contentType;
        } catch (err) {
          console.error(`[${account.accountId}] Failed to download Viber media:`, err);
        }
      }
      break;
    case "sticker":
      logVerbose(core, runtime, `Received sticker ${message.sticker_id} from ${senderId}`);
      return;
    case "contact":
    case "url":
    case "location":
      logVerbose(core, runtime, `Received ${message.type} message from ${senderId}`);
      return;
  }

  if (!text?.trim() && !mediaPath) {
    return;
  }

  await processMessageWithPipeline({
    senderId,
    senderName,
    messageToken,
    timestamp,
    token,
    account,
    config,
    runtime,
    core,
    text,
    mediaPath,
    mediaType,
    statusSink,
    fetcher,
  });
}

async function processMessageWithPipeline(params: {
  senderId: string;
  senderName: string;
  messageToken: number;
  timestamp: number;
  token: string;
  account: ResolvedViberAccount;
  config: OpenClawConfig;
  runtime: ViberRuntimeEnv;
  core: ViberCoreRuntime;
  text?: string;
  mediaPath?: string;
  mediaType?: string;
  statusSink?: (patch: { lastInboundAt?: number; lastOutboundAt?: number }) => void;
  fetcher?: ViberFetch;
}): Promise<void> {
  const {
    senderId,
    senderName,
    messageToken,
    timestamp,
    token,
    account,
    config,
    runtime,
    core,
    text,
    mediaPath,
    mediaType,
    statusSink,
    fetcher,
  } = params;

  // Viber only supports direct messages (1:1)
  const chatId = senderId;

  const dmPolicy = account.config.dmPolicy ?? "pairing";
  const configAllowFrom = (account.config.allowFrom ?? []).map((v) => String(v));
  const rawBody = text?.trim() || (mediaPath ? "<media:image>" : "");
  const shouldComputeAuth = core.channel.commands.shouldComputeCommandAuthorized(rawBody, config);
  const storeAllowFrom =
    dmPolicy !== "open" || shouldComputeAuth
      ? await core.channel.pairing.readAllowFromStore("viber").catch(() => [])
      : [];
  const effectiveAllowFrom = [...configAllowFrom, ...storeAllowFrom];
  const useAccessGroups = config.commands?.useAccessGroups !== false;
  const senderAllowedForCommands = isSenderAllowed(senderId, effectiveAllowFrom);
  const commandAuthorized = shouldComputeAuth
    ? core.channel.commands.resolveCommandAuthorizedFromAuthorizers({
        useAccessGroups,
        authorizers: [
          { configured: effectiveAllowFrom.length > 0, allowed: senderAllowedForCommands },
        ],
      })
    : undefined;

  if (dmPolicy === "disabled") {
    logVerbose(core, runtime, `Blocked viber DM from ${senderId} (dmPolicy=disabled)`);
    return;
  }

  if (dmPolicy !== "open") {
    const allowed = senderAllowedForCommands;

    if (!allowed) {
      if (dmPolicy === "pairing") {
        const { code, created } = await core.channel.pairing.upsertPairingRequest({
          channel: "viber",
          id: senderId,
          meta: { name: senderName ?? undefined },
        });

        if (created) {
          logVerbose(core, runtime, `viber pairing request sender=${senderId}`);
          try {
            await sendMessage(
              token,
              {
                receiver: chatId,
                type: "text",
                text: core.channel.pairing.buildPairingReply({
                  channel: "viber",
                  idLine: `Your Viber user id: ${senderId}`,
                  code,
                }),
              },
              fetcher,
            );
            statusSink?.({ lastOutboundAt: Date.now() });
          } catch (err) {
            logVerbose(core, runtime, `viber pairing reply failed for ${senderId}: ${String(err)}`);
          }
        }
      } else {
        logVerbose(
          core,
          runtime,
          `Blocked unauthorized viber sender ${senderId} (dmPolicy=${dmPolicy})`,
        );
      }
      return;
    }
  }

  const route = core.channel.routing.resolveAgentRoute({
    cfg: config,
    channel: "viber",
    accountId: account.accountId,
    peer: {
      kind: "dm",
      id: chatId,
    },
  });

  const fromLabel = senderName || `user:${senderId}`;
  const storePath = core.channel.session.resolveStorePath(config.session?.store, {
    agentId: route.agentId,
  });
  const envelopeOptions = core.channel.reply.resolveEnvelopeFormatOptions(config);
  const previousTimestamp = core.channel.session.readSessionUpdatedAt({
    storePath,
    sessionKey: route.sessionKey,
  });
  const body = core.channel.reply.formatAgentEnvelope({
    channel: "Viber",
    from: fromLabel,
    timestamp: timestamp,
    previousTimestamp,
    envelope: envelopeOptions,
    body: rawBody,
  });

  const ctxPayload = core.channel.reply.finalizeInboundContext({
    Body: body,
    RawBody: rawBody,
    CommandBody: rawBody,
    From: `viber:${senderId}`,
    To: `viber:${chatId}`,
    SessionKey: route.sessionKey,
    AccountId: route.accountId,
    ChatType: "direct",
    ConversationLabel: fromLabel,
    SenderName: senderName || undefined,
    SenderId: senderId,
    CommandAuthorized: commandAuthorized,
    Provider: "viber",
    Surface: "viber",
    MessageSid: String(messageToken),
    MediaPath: mediaPath,
    MediaType: mediaType,
    MediaUrl: mediaPath,
    OriginatingChannel: "viber",
    OriginatingTo: `viber:${chatId}`,
  });

  await core.channel.session.recordInboundSession({
    storePath,
    sessionKey: ctxPayload.SessionKey ?? route.sessionKey,
    ctx: ctxPayload,
    onRecordError: (err) => {
      runtime.error?.(`viber: failed updating session meta: ${String(err)}`);
    },
  });

  const tableMode = core.channel.text.resolveMarkdownTableMode({
    cfg: config,
    channel: "viber",
    accountId: account.accountId,
  });

  await core.channel.reply.dispatchReplyWithBufferedBlockDispatcher({
    ctx: ctxPayload,
    cfg: config,
    dispatcherOptions: {
      deliver: async (payload) => {
        await deliverViberReply({
          payload,
          token,
          receiverId: chatId,
          runtime,
          core,
          config,
          accountId: account.accountId,
          statusSink,
          fetcher,
          tableMode,
        });
      },
      onError: (err, info) => {
        runtime.error?.(`[${account.accountId}] Viber ${info.kind} reply failed: ${String(err)}`);
      },
    },
  });
}

async function deliverViberReply(params: {
  payload: { text?: string; mediaUrls?: string[]; mediaUrl?: string };
  token: string;
  receiverId: string;
  runtime: ViberRuntimeEnv;
  core: ViberCoreRuntime;
  config: OpenClawConfig;
  accountId?: string;
  statusSink?: (patch: { lastInboundAt?: number; lastOutboundAt?: number }) => void;
  fetcher?: ViberFetch;
  tableMode?: MarkdownTableMode;
}): Promise<void> {
  const { payload, token, receiverId, runtime, core, config, accountId, statusSink, fetcher } =
    params;
  const tableMode = params.tableMode ?? "code";
  const text = core.channel.text.convertMarkdownTables(payload.text ?? "", tableMode);

  const mediaList = payload.mediaUrls?.length
    ? payload.mediaUrls
    : payload.mediaUrl
      ? [payload.mediaUrl]
      : [];

  if (mediaList.length > 0) {
    let first = true;
    for (const mediaUrl of mediaList) {
      const caption = first ? text : undefined;
      first = false;
      try {
        await sendMessage(
          token,
          {
            receiver: receiverId,
            type: "picture",
            media: mediaUrl,
            text: caption,
          },
          fetcher,
        );
        statusSink?.({ lastOutboundAt: Date.now() });
      } catch (err) {
        runtime.error?.(`Viber media send failed: ${String(err)}`);
      }
    }
    return;
  }

  if (text) {
    const chunkMode = core.channel.text.resolveChunkMode(config, "viber", accountId);
    const chunks = core.channel.text.chunkMarkdownTextWithMode(text, VIBER_TEXT_LIMIT, chunkMode);
    for (const chunk of chunks) {
      try {
        await sendMessage(
          token,
          {
            receiver: receiverId,
            type: "text",
            text: chunk,
          },
          fetcher,
        );
        statusSink?.({ lastOutboundAt: Date.now() });
      } catch (err) {
        runtime.error?.(`Viber message send failed: ${String(err)}`);
      }
    }
  }
}

export async function monitorViberProvider(
  options: ViberMonitorOptions,
): Promise<ViberMonitorResult> {
  const {
    token,
    account,
    config,
    runtime,
    abortSignal,
    webhookUrl,
    webhookPath,
    statusSink,
    fetcher: fetcherOverride,
  } = options;

  const core = getViberRuntime();
  const effectiveMediaMaxMb = account.config.mediaMaxMb ?? DEFAULT_MEDIA_MAX_MB;
  const fetcher = fetcherOverride ?? resolveViberProxyFetch(account.config.proxy);

  const stopHandlers: Array<() => void> = [];

  const stop = () => {
    for (const handler of stopHandlers) {
      handler();
    }
  };

  // Viber requires webhook - no polling fallback
  if (!webhookUrl) {
    throw new Error("Viber requires webhookUrl - no polling fallback available");
  }
  if (!webhookUrl.startsWith("https://")) {
    throw new Error("Viber webhook URL must use HTTPS");
  }

  const path = resolveWebhookPath(webhookPath, webhookUrl);
  if (!path) {
    throw new Error("Viber webhookPath could not be derived");
  }

  // Register webhook with Viber
  await setWebhook(
    token,
    {
      url: webhookUrl,
      event_types: ["message", "conversation_started", "subscribed", "unsubscribed"],
      send_name: true,
      send_photo: true,
    },
    fetcher,
  );

  const unregister = registerViberWebhookTarget({
    token,
    account,
    config,
    runtime,
    core,
    path,
    statusSink: (patch) => statusSink?.(patch),
    mediaMaxMb: effectiveMediaMaxMb,
    fetcher,
  });
  stopHandlers.push(unregister);

  // Clean up webhook on abort
  abortSignal.addEventListener(
    "abort",
    () => {
      void removeWebhook(token, fetcher).catch(() => {});
    },
    { once: true },
  );

  return { stop };
}
