import type {
  ChannelOnboardingAdapter,
  ChannelOnboardingDmPolicy,
  OpenClawConfig,
  WizardPrompter,
} from "openclaw/plugin-sdk";
import {
  addWildcardAllowFrom,
  DEFAULT_ACCOUNT_ID,
  normalizeAccountId,
  promptAccountId,
} from "openclaw/plugin-sdk";
import {
  listViberAccountIds,
  resolveDefaultViberAccountId,
  resolveViberAccount,
} from "./accounts.js";

const channel = "viber" as const;

function setViberDmPolicy(
  cfg: OpenClawConfig,
  dmPolicy: "pairing" | "allowlist" | "open" | "disabled",
) {
  const allowFrom =
    dmPolicy === "open" ? addWildcardAllowFrom(cfg.channels?.viber?.allowFrom) : undefined;
  return {
    ...cfg,
    channels: {
      ...cfg.channels,
      viber: {
        ...cfg.channels?.viber,
        dmPolicy,
        ...(allowFrom ? { allowFrom } : {}),
      },
    },
  } as OpenClawConfig;
}

function setViberWebhook(
  cfg: OpenClawConfig,
  accountId: string,
  webhookUrl: string,
  webhookPath?: string,
): OpenClawConfig {
  const isDefault = accountId === DEFAULT_ACCOUNT_ID;

  if (isDefault) {
    return {
      ...cfg,
      channels: {
        ...cfg.channels,
        viber: {
          ...cfg.channels?.viber,
          webhookUrl,
          webhookPath,
        },
      },
    } as OpenClawConfig;
  }

  const accounts = { ...cfg.channels?.viber?.accounts } as Record<string, Record<string, unknown>>;
  accounts[accountId] = {
    ...accounts[accountId],
    webhookUrl,
    webhookPath,
  };
  return {
    ...cfg,
    channels: {
      ...cfg.channels,
      viber: {
        ...cfg.channels?.viber,
        accounts,
      },
    },
  } as OpenClawConfig;
}

async function noteViberTokenHelp(prompter: WizardPrompter): Promise<void> {
  await prompter.note(
    [
      "1) Open Viber Admin Panel: https://partners.viber.com",
      "2) Create a bot account and get the auth token",
      "3) Token is a long alphanumeric string",
      "Tip: you can also set VIBER_AUTH_TOKEN in your env.",
      "Docs: https://docs.openclaw.ai/channels/viber",
    ].join("\n"),
    "Viber auth token",
  );
}

async function promptViberAllowFrom(params: {
  cfg: OpenClawConfig;
  prompter: WizardPrompter;
  accountId: string;
}): Promise<OpenClawConfig> {
  const { cfg, prompter, accountId } = params;
  const resolved = resolveViberAccount({ cfg, accountId });
  const existingAllowFrom = resolved.config.allowFrom ?? [];
  const entry = await prompter.text({
    message: "Viber allowFrom (user id)",
    placeholder: "abc123xyz",
    initialValue: existingAllowFrom[0] ? String(existingAllowFrom[0]) : undefined,
    validate: (value) => {
      const raw = String(value ?? "").trim();
      if (!raw) {
        return "Required";
      }
      return undefined;
    },
  });
  const normalized = String(entry).trim();
  const merged = [
    ...existingAllowFrom.map((item) => String(item).trim()).filter(Boolean),
    normalized,
  ];
  const unique = [...new Set(merged)];

  if (accountId === DEFAULT_ACCOUNT_ID) {
    return {
      ...cfg,
      channels: {
        ...cfg.channels,
        viber: {
          ...cfg.channels?.viber,
          enabled: true,
          dmPolicy: "allowlist",
          allowFrom: unique,
        },
      },
    } as OpenClawConfig;
  }

  return {
    ...cfg,
    channels: {
      ...cfg.channels,
      viber: {
        ...cfg.channels?.viber,
        enabled: true,
        accounts: {
          ...cfg.channels?.viber?.accounts,
          [accountId]: {
            ...cfg.channels?.viber?.accounts?.[accountId],
            enabled: cfg.channels?.viber?.accounts?.[accountId]?.enabled ?? true,
            dmPolicy: "allowlist",
            allowFrom: unique,
          },
        },
      },
    },
  } as OpenClawConfig;
}

const dmPolicy: ChannelOnboardingDmPolicy = {
  label: "Viber",
  channel,
  policyKey: "channels.viber.dmPolicy",
  allowFromKey: "channels.viber.allowFrom",
  getCurrent: (cfg) => (cfg.channels?.viber?.dmPolicy ?? "pairing") as "pairing",
  setPolicy: (cfg, policy) => setViberDmPolicy(cfg, policy),
  promptAllowFrom: async ({ cfg, prompter, accountId }) => {
    const id =
      accountId && normalizeAccountId(accountId)
        ? (normalizeAccountId(accountId) ?? DEFAULT_ACCOUNT_ID)
        : resolveDefaultViberAccountId(cfg);
    return promptViberAllowFrom({
      cfg: cfg,
      prompter,
      accountId: id,
    });
  },
};

export const viberOnboardingAdapter: ChannelOnboardingAdapter = {
  channel,
  dmPolicy,
  getStatus: async ({ cfg }) => {
    const configured = listViberAccountIds(cfg).some((accountId) =>
      Boolean(resolveViberAccount({ cfg: cfg, accountId }).token),
    );
    return {
      channel,
      configured,
      statusLines: [`Viber: ${configured ? "configured" : "needs token"}`],
      selectionHint: configured ? "recommended · configured" : "recommended · webhook required",
      quickstartScore: configured ? 1 : 15,
    };
  },
  configure: async ({
    cfg,
    prompter,
    accountOverrides,
    shouldPromptAccountIds,
    forceAllowFrom,
  }) => {
    const viberOverride = accountOverrides.viber?.trim();
    const defaultViberAccountId = resolveDefaultViberAccountId(cfg);
    let viberAccountId = viberOverride ? normalizeAccountId(viberOverride) : defaultViberAccountId;
    if (shouldPromptAccountIds && !viberOverride) {
      viberAccountId = await promptAccountId({
        cfg: cfg,
        prompter,
        label: "Viber",
        currentId: viberAccountId,
        listAccountIds: listViberAccountIds,
        defaultAccountId: defaultViberAccountId,
      });
    }

    let next = cfg;
    const resolvedAccount = resolveViberAccount({ cfg: next, accountId: viberAccountId });
    const accountConfigured = Boolean(resolvedAccount.token);
    const allowEnv = viberAccountId === DEFAULT_ACCOUNT_ID;
    const canUseEnv = allowEnv && Boolean(process.env.VIBER_AUTH_TOKEN?.trim());
    const hasConfigToken = Boolean(
      resolvedAccount.config.authToken || resolvedAccount.config.tokenFile,
    );

    let token: string | null = null;
    if (!accountConfigured) {
      await noteViberTokenHelp(prompter);
    }
    if (canUseEnv && !resolvedAccount.config.authToken) {
      const keepEnv = await prompter.confirm({
        message: "VIBER_AUTH_TOKEN detected. Use env var?",
        initialValue: true,
      });
      if (keepEnv) {
        next = {
          ...next,
          channels: {
            ...next.channels,
            viber: {
              ...next.channels?.viber,
              enabled: true,
            },
          },
        } as OpenClawConfig;
      } else {
        token = String(
          await prompter.text({
            message: "Enter Viber auth token",
            validate: (value) => (value?.trim() ? undefined : "Required"),
          }),
        ).trim();
      }
    } else if (hasConfigToken) {
      const keep = await prompter.confirm({
        message: "Viber token already configured. Keep it?",
        initialValue: true,
      });
      if (!keep) {
        token = String(
          await prompter.text({
            message: "Enter Viber auth token",
            validate: (value) => (value?.trim() ? undefined : "Required"),
          }),
        ).trim();
      }
    } else {
      token = String(
        await prompter.text({
          message: "Enter Viber auth token",
          validate: (value) => (value?.trim() ? undefined : "Required"),
        }),
      ).trim();
    }

    if (token) {
      if (viberAccountId === DEFAULT_ACCOUNT_ID) {
        next = {
          ...next,
          channels: {
            ...next.channels,
            viber: {
              ...next.channels?.viber,
              enabled: true,
              authToken: token,
            },
          },
        } as OpenClawConfig;
      } else {
        next = {
          ...next,
          channels: {
            ...next.channels,
            viber: {
              ...next.channels?.viber,
              enabled: true,
              accounts: {
                ...next.channels?.viber?.accounts,
                [viberAccountId]: {
                  ...next.channels?.viber?.accounts?.[viberAccountId],
                  enabled: true,
                  authToken: token,
                },
              },
            },
          },
        } as OpenClawConfig;
      }
    }

    // Viber requires webhook - always prompt for it
    const existingWebhook = resolvedAccount.config.webhookUrl;
    const hasWebhook = Boolean(existingWebhook?.trim());

    if (hasWebhook) {
      const keepWebhook = await prompter.confirm({
        message: `Webhook URL configured: ${existingWebhook}. Keep it?`,
        initialValue: true,
      });
      if (!keepWebhook) {
        const webhookUrl = String(
          await prompter.text({
            message: "Webhook URL (https://...) - required for Viber",
            validate: (value) =>
              value?.trim()?.startsWith("https://") ? undefined : "HTTPS URL required",
          }),
        ).trim();
        const defaultPath = (() => {
          try {
            return new URL(webhookUrl).pathname || "/viber-webhook";
          } catch {
            return "/viber-webhook";
          }
        })();
        const webhookPath = String(
          await prompter.text({
            message: "Webhook path (optional)",
            initialValue: defaultPath,
          }),
        ).trim();
        next = setViberWebhook(next, viberAccountId, webhookUrl, webhookPath || undefined);
      }
    } else {
      await prompter.note(
        "Viber requires a webhook URL (HTTPS). Unlike some other platforms, Viber does not support long-polling.",
        "Webhook Required",
      );
      const webhookUrl = String(
        await prompter.text({
          message: "Webhook URL (https://...) - required for Viber",
          validate: (value) =>
            value?.trim()?.startsWith("https://") ? undefined : "HTTPS URL required",
        }),
      ).trim();
      const defaultPath = (() => {
        try {
          return new URL(webhookUrl).pathname || "/viber-webhook";
        } catch {
          return "/viber-webhook";
        }
      })();
      const webhookPath = String(
        await prompter.text({
          message: "Webhook path (optional)",
          initialValue: defaultPath,
        }),
      ).trim();
      next = setViberWebhook(next, viberAccountId, webhookUrl, webhookPath || undefined);
    }

    if (forceAllowFrom) {
      next = await promptViberAllowFrom({
        cfg: next,
        prompter,
        accountId: viberAccountId,
      });
    }

    return { cfg: next, accountId: viberAccountId };
  },
};
