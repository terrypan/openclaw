import type { ChannelAccountSnapshot, ChannelStatusIssue } from "openclaw/plugin-sdk";

type ViberAccountStatus = {
  accountId?: unknown;
  enabled?: unknown;
  configured?: unknown;
  dmPolicy?: unknown;
  mode?: unknown;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object");

const asString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : undefined;

function readViberAccountStatus(value: ChannelAccountSnapshot): ViberAccountStatus | null {
  if (!isRecord(value)) {
    return null;
  }
  return {
    accountId: value.accountId,
    enabled: value.enabled,
    configured: value.configured,
    dmPolicy: value.dmPolicy,
    mode: value.mode,
  };
}

export function collectViberStatusIssues(accounts: ChannelAccountSnapshot[]): ChannelStatusIssue[] {
  const issues: ChannelStatusIssue[] = [];
  for (const entry of accounts) {
    const account = readViberAccountStatus(entry);
    if (!account) {
      continue;
    }
    const accountId = asString(account.accountId) ?? "default";
    const enabled = account.enabled !== false;
    const configured = account.configured === true;
    if (!enabled || !configured) {
      continue;
    }

    if (account.dmPolicy === "open") {
      issues.push({
        channel: "viber",
        accountId,
        kind: "config",
        message: 'Viber dmPolicy is "open", allowing any user to message the bot without pairing.',
        fix: 'Set channels.viber.dmPolicy to "pairing" or "allowlist" to restrict access.',
      });
    }

    // Viber requires webhook - warn if not configured
    if (account.mode !== "webhook") {
      issues.push({
        channel: "viber",
        accountId,
        kind: "config",
        message: "Viber requires a webhook URL. No polling fallback is available.",
        fix: "Set channels.viber.webhookUrl to a public HTTPS URL.",
      });
    }
  }
  return issues;
}
