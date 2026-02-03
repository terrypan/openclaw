import { getAccountInfo, ViberApiError, type ViberAccountInfo, type ViberFetch } from "./api.js";

export type ViberProbeResult = {
  ok: boolean;
  bot?: ViberAccountInfo;
  error?: string;
  elapsedMs: number;
};

export async function probeViber(
  token: string,
  timeoutMs = 5000,
  fetcher?: ViberFetch,
): Promise<ViberProbeResult> {
  if (!token?.trim()) {
    return { ok: false, error: "No token provided", elapsedMs: 0 };
  }

  const startTime = Date.now();

  try {
    const response = await getAccountInfo(token.trim(), timeoutMs, fetcher);
    const elapsedMs = Date.now() - startTime;

    if (response.status === 0) {
      return { ok: true, bot: response as ViberAccountInfo, elapsedMs };
    }

    return { ok: false, error: "Invalid response from Viber API", elapsedMs };
  } catch (err) {
    const elapsedMs = Date.now() - startTime;

    if (err instanceof ViberApiError) {
      return { ok: false, error: err.statusMessage ?? err.message, elapsedMs };
    }

    if (err instanceof Error) {
      if (err.name === "AbortError") {
        return { ok: false, error: `Request timed out after ${timeoutMs}ms`, elapsedMs };
      }
      return { ok: false, error: err.message, elapsedMs };
    }

    return { ok: false, error: String(err), elapsedMs };
  }
}
