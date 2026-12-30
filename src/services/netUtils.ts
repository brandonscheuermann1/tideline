/**
 * Fetches a URL with a hard timeout and optional external AbortSignal,
 * compatible with iOS 15–18+ Safari/WebKit (avoids AbortSignal.any).
 */
export async function fetchWithTimeout(
  url: string,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<Response> {
  const timeoutMs = options?.timeoutMs ?? 10_000;
  const externalSignal = options?.signal;
  const controller = new AbortController();

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Parses NOAA local-time strings ("YYYY-MM-DD HH:mm" or "YYYY-MM-DDTHH:mm[:ss]")
 * deterministically across all iOS Safari / WebKit / Hermes engines.
 */
export function parseNoaaTimeMs(timeStr: string): number {
  if (!timeStr) return NaN;
  const trimmed = timeStr.trim();
  const match = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/
  );
  if (match) {
    const [, y, m, d, hh, mm, ss] = match;
    const ms = new Date(
      Number(y),
      Number(m) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      ss ? Number(ss) : 0
    ).getTime();
    return Number.isFinite(ms) ? ms : NaN;
  }

  const fallback = new Date(trimmed.replace(' ', 'T')).getTime();
  return Number.isFinite(fallback) ? fallback : NaN;
}
