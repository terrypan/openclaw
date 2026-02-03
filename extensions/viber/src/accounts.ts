import type { OpenClawConfig } from "openclaw/plugin-sdk";
import { DEFAULT_ACCOUNT_ID, normalizeAccountId } from "openclaw/plugin-sdk";
import type { ResolvedViberAccount, ViberAccountConfig, ViberConfig } from "./types.js";
import { resolveViberToken } from "./token.js";

function listConfiguredAccountIds(cfg: OpenClawConfig): string[] {
  const accounts = (cfg.channels?.viber as ViberConfig | undefined)?.accounts;
  if (!accounts || typeof accounts !== "object") {
    return [];
  }
  return Object.keys(accounts).filter(Boolean);
}

export function listViberAccountIds(cfg: OpenClawConfig): string[] {
  const ids = listConfiguredAccountIds(cfg);
  if (ids.length === 0) {
    return [DEFAULT_ACCOUNT_ID];
  }
  return ids.toSorted((a, b) => a.localeCompare(b));
}

export function resolveDefaultViberAccountId(cfg: OpenClawConfig): string {
  const viberConfig = cfg.channels?.viber as ViberConfig | undefined;
  if (viberConfig?.defaultAccount?.trim()) {
    return viberConfig.defaultAccount.trim();
  }
  const ids = listViberAccountIds(cfg);
  if (ids.includes(DEFAULT_ACCOUNT_ID)) {
    return DEFAULT_ACCOUNT_ID;
  }
  return ids[0] ?? DEFAULT_ACCOUNT_ID;
}

function resolveAccountConfig(
  cfg: OpenClawConfig,
  accountId: string,
): ViberAccountConfig | undefined {
  const accounts = (cfg.channels?.viber as ViberConfig | undefined)?.accounts;
  if (!accounts || typeof accounts !== "object") {
    return undefined;
  }
  return accounts[accountId] as ViberAccountConfig | undefined;
}

function mergeViberAccountConfig(cfg: OpenClawConfig, accountId: string): ViberAccountConfig {
  const raw = (cfg.channels?.viber ?? {}) as ViberConfig;
  const { accounts: _ignored, defaultAccount: _ignored2, ...base } = raw;
  const account = resolveAccountConfig(cfg, accountId) ?? {};
  return { ...base, ...account };
}

export function resolveViberAccount(params: {
  cfg: OpenClawConfig;
  accountId?: string | null;
}): ResolvedViberAccount {
  const accountId = normalizeAccountId(params.accountId);
  const baseEnabled = (params.cfg.channels?.viber as ViberConfig | undefined)?.enabled !== false;
  const merged = mergeViberAccountConfig(params.cfg, accountId);
  const accountEnabled = merged.enabled !== false;
  const enabled = baseEnabled && accountEnabled;
  const tokenResolution = resolveViberToken(
    params.cfg.channels?.viber as ViberConfig | undefined,
    accountId,
  );

  return {
    accountId,
    name: merged.name?.trim() || undefined,
    enabled,
    token: tokenResolution.token,
    tokenSource: tokenResolution.source,
    config: merged,
  };
}

export function listEnabledViberAccounts(cfg: OpenClawConfig): ResolvedViberAccount[] {
  return listViberAccountIds(cfg)
    .map((accountId) => resolveViberAccount({ cfg, accountId }))
    .filter((account) => account.enabled);
}
