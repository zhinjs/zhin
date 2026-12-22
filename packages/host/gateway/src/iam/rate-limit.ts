/** Login throttling: 5 failures / 15 minutes per IP and per username, then exponential lockout. */

export interface LoginRateLimitOptions {
  readonly maxFailures?: number;
  readonly windowMs?: number;
  readonly maxLockMs?: number;
  readonly maxBuckets?: number;
  readonly pruneIntervalMs?: number;
  readonly now?: () => number;
}

interface Bucket {
  failures: number[];
  lockedUntil: number;
  lockouts: number;
}

/** One credential check in progress. `end` releases it and may be called more than once. */
export interface LoginAttempt {
  /** Milliseconds until the caller may try again; 0 when the attempt may proceed. */
  readonly wait: number;
  end(): void;
}

/** Wait reported when only unfinished attempts, not a lockout, stand in the way. */
const PENDING_RETRY_MS = 1_000;

export class LoginRateLimiter {
  readonly #buckets = new Map<string, Bucket>();
  /** Attempts whose credential check has not finished; they count as failures until it does. */
  readonly #pending = new Map<string, number>();
  readonly #max: number;
  readonly #window: number;
  readonly #maxLock: number;
  readonly #maxBuckets: number;
  readonly #pruneIntervalMs: number;
  readonly #now: () => number;
  #lastPruneAt = -Infinity;

  constructor(options: LoginRateLimitOptions = {}) {
    this.#max = options.maxFailures ?? 5;
    this.#window = options.windowMs ?? 15 * 60_000;
    this.#maxLock = options.maxLockMs ?? 24 * 60 * 60_000;
    this.#maxBuckets = Math.max(1, options.maxBuckets ?? 10_000);
    this.#pruneIntervalMs = Math.max(0, options.pruneIntervalMs ?? 60_000);
    this.#now = options.now ?? Date.now;
  }

  /** Milliseconds until any of `keys` may try again; 0 when allowed. */
  retryAfter(keys: readonly string[]): number {
    const now = this.#now();
    let wait = 0;
    for (const key of keys) {
      const bucket = this.#buckets.get(key);
      if (bucket && bucket.lockedUntil > now) wait = Math.max(wait, bucket.lockedUntil - now);
    }
    return wait;
  }

  /**
   * Reserves an attempt before the (asynchronous) credential check, so a concurrent burst cannot
   * get more checks than the failure budget leaves. Call `end` once the outcome is recorded.
   */
  begin(keys: readonly string[]): LoginAttempt {
    const wait = this.retryAfter(keys);
    if (wait > 0) return { wait, end: () => undefined };
    const now = this.#now();
    for (const key of keys) {
      const failures = this.#buckets.get(key)?.failures.filter(at => now - at < this.#window).length ?? 0;
      if (failures + (this.#pending.get(key) ?? 0) >= this.#max) return { wait: PENDING_RETRY_MS, end: () => undefined };
    }
    for (const key of keys) this.#pending.set(key, (this.#pending.get(key) ?? 0) + 1);
    let active = true;
    return {
      wait: 0,
      end: () => {
        if (!active) return;
        active = false;
        for (const key of keys) {
          const left = (this.#pending.get(key) ?? 1) - 1;
          if (left > 0) this.#pending.set(key, left);
          else this.#pending.delete(key);
        }
      },
    };
  }

  fail(keys: readonly string[]): void {
    const now = this.#now();
    for (const key of keys) {
      const existing = this.#buckets.get(key);
      const bucket = existing ?? { failures: [], lockedUntil: 0, lockouts: 0 };
      bucket.failures = bucket.failures.filter(at => now - at < this.#window);
      bucket.failures.push(now);
      if (bucket.failures.length >= this.#max) {
        // 15 min, 30 min, 60 min … capped.
        bucket.lockedUntil = now + Math.min(this.#window * 2 ** bucket.lockouts, this.#maxLock);
        bucket.lockouts += 1;
        bucket.failures = [];
      }
      if (existing) this.#buckets.delete(key);
      this.#buckets.set(key, bucket);
    }
    if (this.#buckets.size > this.#maxBuckets) {
      if (now - this.#lastPruneAt >= this.#pruneIntervalMs) {
        this.#prune(now);
        this.#lastPruneAt = now;
      }
      this.#evictToCap();
    }
  }

  succeed(keys: readonly string[]): void {
    for (const key of keys) this.#buckets.delete(key);
  }

  #prune(now: number): void {
    for (const [key, bucket] of this.#buckets) {
      if (bucket.lockedUntil <= now && bucket.failures.every(at => now - at >= this.#window)) this.#buckets.delete(key);
    }
  }

  #evictToCap(): void {
    while (this.#buckets.size > this.#maxBuckets) {
      const oldest = this.#buckets.keys().next().value;
      if (oldest === undefined) break;
      this.#buckets.delete(oldest);
    }
  }
}
