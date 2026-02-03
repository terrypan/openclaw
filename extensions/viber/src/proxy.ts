import type { Dispatcher } from "undici";
import { ProxyAgent, fetch as undiciFetch } from "undici";
import type { ViberFetch } from "./api.js";

const proxyCache = new Map<string, ViberFetch>();

export function resolveViberProxyFetch(proxyUrl?: string | null): ViberFetch | undefined {
  const trimmed = proxyUrl?.trim();
  if (!trimmed) {
    return undefined;
  }
  const cached = proxyCache.get(trimmed);
  if (cached) {
    return cached;
  }
  const agent = new ProxyAgent(trimmed);
  const fetcher: ViberFetch = (input, init) =>
    undiciFetch(input, { ...init, dispatcher: agent as Dispatcher });
  proxyCache.set(trimmed, fetcher);
  return fetcher;
}
