import { CalendarError } from './errors.js';

/** Bounds one calendar or OAuth request including its body. */
export const CALENDAR_REQUEST_TIMEOUT_MS = 20_000;

/**
 * A `fetch` that gives up after a fixed time. Without it one stalled token refresh, which every
 * calendar call shares, would block the plugin until the process restarts.
 */
export function withRequestTimeout(fetchImpl: typeof fetch = fetch, timeoutMs = CALENDAR_REQUEST_TIMEOUT_MS): typeof fetch {
  return async (input, init) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    try {
      return await fetchImpl(input, { ...init, signal });
    } catch (error) {
      if (timeout.aborted && !init?.signal?.aborted) throw new CalendarError('timeout', { seconds: Math.round(timeoutMs / 1000) });
      throw error;
    }
  };
}
