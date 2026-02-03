import type { OpenClawConfig } from "openclaw/plugin-sdk";
import type { ViberFetch } from "./api.js";
import { resolveViberAccount } from "./accounts.js";
import { sendMessage } from "./api.js";
import { resolveViberProxyFetch } from "./proxy.js";
import { resolveViberToken } from "./token.js";

export type ViberSendOptions = {
  token?: string;
  accountId?: string;
  cfg?: OpenClawConfig;
  mediaUrl?: string;
  mediaType?: "picture" | "video" | "file";
  fileName?: string;
  senderName?: string;
  senderAvatar?: string;
  verbose?: boolean;
  proxy?: string;
};

export type ViberSendResult = {
  ok: boolean;
  messageToken?: number;
  error?: string;
};

function resolveSendContext(options: ViberSendOptions): {
  token: string;
  fetcher?: ViberFetch;
} {
  if (options.cfg) {
    const account = resolveViberAccount({
      cfg: options.cfg,
      accountId: options.accountId,
    });
    const token = options.token || account.token;
    const proxy = options.proxy ?? account.config.proxy;
    return { token, fetcher: resolveViberProxyFetch(proxy) };
  }

  const token = options.token ?? resolveViberToken(undefined, options.accountId).token;
  const proxy = options.proxy;
  return { token, fetcher: resolveViberProxyFetch(proxy) };
}

const VIBER_TEXT_LIMIT = 7000;

export async function sendMessageViber(
  receiverId: string,
  text: string,
  options: ViberSendOptions = {},
): Promise<ViberSendResult> {
  const { token, fetcher } = resolveSendContext(options);

  if (!token) {
    return { ok: false, error: "No Viber auth token configured" };
  }

  if (!receiverId?.trim()) {
    return { ok: false, error: "No receiver ID provided" };
  }

  const sender = options.senderName
    ? { name: options.senderName, avatar: options.senderAvatar }
    : undefined;

  if (options.mediaUrl) {
    return sendMediaViber(receiverId, options.mediaUrl, {
      ...options,
      token,
      text,
    });
  }

  try {
    const response = await sendMessage(
      token,
      {
        receiver: receiverId.trim(),
        type: "text",
        text: text.slice(0, VIBER_TEXT_LIMIT),
        sender,
      },
      fetcher,
    );

    if (response.status === 0) {
      return { ok: true, messageToken: response.message_token };
    }

    return { ok: false, error: response.status_message || "Failed to send message" };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function sendMediaViber(
  receiverId: string,
  mediaUrl: string,
  options: ViberSendOptions & { text?: string } = {},
): Promise<ViberSendResult> {
  const { token, fetcher } = resolveSendContext(options);

  if (!token) {
    return { ok: false, error: "No Viber auth token configured" };
  }

  if (!receiverId?.trim()) {
    return { ok: false, error: "No receiver ID provided" };
  }

  if (!mediaUrl?.trim()) {
    return { ok: false, error: "No media URL provided" };
  }

  const sender = options.senderName
    ? { name: options.senderName, avatar: options.senderAvatar }
    : undefined;

  const mediaType = options.mediaType ?? "picture";

  try {
    const response = await sendMessage(
      token,
      {
        receiver: receiverId.trim(),
        type: mediaType,
        media: mediaUrl.trim(),
        text: options.text?.slice(0, VIBER_TEXT_LIMIT),
        file_name: options.fileName,
        sender,
      },
      fetcher,
    );

    if (response.status === 0) {
      return { ok: true, messageToken: response.message_token };
    }

    return { ok: false, error: response.status_message || "Failed to send media" };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
