/** First wait after an attempt that found the account offline; doubles up to the maximum. */
const FIRST_DELAY_MS = 10_000;
const MAX_DELAY_MS = 60_000;
/** Attempts stop this long after the first one that found the account offline. */
export const OFFLINE_RETRY_WINDOW_MS = 30 * 60_000;

interface RetriedTask {
  readonly id: string;
  readonly nextRunAt: number;
  readonly intervalMs: number | null;
}

/**
 * When a due reminder may be tried again after its account was offline. Kept in memory: after a
 * restart the task is simply due and the window starts again.
 */
export class OfflineRetrySchedule {
  readonly #tasks = new Map<string, { readonly fireAt: number; readonly since: number; readonly nextAt: number; readonly delay: number }>();

  due(task: RetriedTask, now: number): boolean {
    const entry = this.#entry(task);
    return !entry || entry.nextAt <= now;
  }

  /** An edited task has a new fire time and starts over. */
  #entry(task: RetriedTask) {
    const entry = this.#tasks.get(task.id);
    return entry?.fireAt === task.nextRunAt ? entry : undefined;
  }

  /**
   * Plans the next attempt; false (and forgotten) once the window is over. A recurring task has no
   * window: each run is dropped by `missedGraceSeconds` and the schedule itself must survive.
   */
  postpone(task: RetriedTask, now: number): boolean {
    const { id, nextRunAt: fireAt } = task;
    // Cancelled or deleted tasks never come back to clear their entry.
    for (const [key, entry] of this.#tasks) if (now - entry.nextAt > OFFLINE_RETRY_WINDOW_MS) this.#tasks.delete(key);
    if (task.intervalMs !== null) {
      this.#tasks.set(id, { fireAt, since: now, nextAt: now + FIRST_DELAY_MS, delay: FIRST_DELAY_MS });
      return true;
    }
    const entry = this.#entry(task);
    const since = entry?.since ?? now;
    if (now - since >= OFFLINE_RETRY_WINDOW_MS) {
      this.#tasks.delete(id);
      return false;
    }
    const delay = entry ? Math.min(entry.delay * 2, MAX_DELAY_MS) : FIRST_DELAY_MS;
    this.#tasks.set(id, { fireAt, since, nextAt: now + delay, delay });
    return true;
  }

  clear(id: string): void {
    this.#tasks.delete(id);
  }
}
