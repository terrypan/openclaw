export type ViberAccountConfig = {
  /** Optional display name for this account (used in CLI/UI lists). */
  name?: string;
  /** If false, do not start this Viber account. Default: true. */
  enabled?: boolean;
  /** Auth token from Viber Bot API. */
  authToken?: string;
  /** Path to file containing the auth token. */
  tokenFile?: string;
  /** Webhook URL for receiving updates (HTTPS required). */
  webhookUrl?: string;
  /** Webhook path for the gateway HTTP server (defaults to webhook URL path). */
  webhookPath?: string;
  /** Direct message access policy (default: pairing). */
  dmPolicy?: "pairing" | "allowlist" | "open" | "disabled";
  /** Allowlist for DM senders (Viber user IDs). */
  allowFrom?: Array<string | number>;
  /** Max inbound media size in MB. */
  mediaMaxMb?: number;
  /** Proxy URL for API requests. */
  proxy?: string;
};

export type ViberConfig = {
  /** Optional per-account Viber configuration (multi-account). */
  accounts?: Record<string, ViberAccountConfig>;
  /** Default account ID when multiple accounts are configured. */
  defaultAccount?: string;
} & ViberAccountConfig;

export type ViberTokenSource = "env" | "config" | "configFile" | "none";

export type ResolvedViberAccount = {
  accountId: string;
  name?: string;
  enabled: boolean;
  token: string;
  tokenSource: ViberTokenSource;
  config: ViberAccountConfig;
};
