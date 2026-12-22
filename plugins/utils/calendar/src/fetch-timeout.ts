import { CalendarError } from './errors.js';

/** Bounds one calendar or OAuth request including its body. */
export const CALENDAR_REQUEST_TIMEOUT_MS = 20_000;

/** A create that timed out may still have been carried out: never invite a blind second attempt. */
export async function creatingEvent<T>(request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof CalendarError && error.code === 'timeout') throw new CalendarError('createTimeout', error.params);
    // The body stalled after the server had already answered.
    if (error instanceof Error && error.name === 'TimeoutError') throw new CalendarError('createTimeout', { seconds: CALENDAR_REQUEST_TIMEOUT_MS / 1000 });
    throw error;
  }
}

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
