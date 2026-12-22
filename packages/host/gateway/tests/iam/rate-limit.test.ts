import { describe, expect, it } from 'vitest';
import { LoginRateLimiter } from '../../src/iam/rate-limit.js';

describe('LoginRateLimiter', () => {
  it('counts unfinished attempts against the failure budget', () => {
    const limiter = new LoginRateLimiter({ maxFailures: 3 });
    const keys = ['ip:a', 'user:a'];
    const attempts = Array.from({ length: 10 }, () => limiter.begin(keys));
    expect(attempts.filter(attempt => attempt.wait === 0)).toHaveLength(3);
    // A finished success frees its slot, and ending twice frees it only once.
    attempts[0]!.end();
    attempts[0]!.end();
    expect(limiter.begin(keys).wait).toBe(0);
    expect(limiter.begin(keys).wait).toBeGreaterThan(0);
    // An unrelated caller is not affected.
    expect(limiter.begin(['ip:b', 'user:b']).wait).toBe(0);
  });

  it('enforces a hard cap by evicting oldest buckets even when none are expired', () => {
    let now = 1_000;
    const limiter = new LoginRateLimiter({
      maxFailures: 1,
      windowMs: 60_000,
      maxBuckets: 3,
      pruneIntervalMs: 60_000,
      now: () => now,
    });

    limiter.fail(['k1']);
    limiter.fail(['k2']);
    limiter.fail(['k3']);
    expect(limiter.retryAfter(['k1'])).toBeGreaterThan(0);

    // Adding a 4th key within window evicts oldest ('k1') to stay within maxBuckets.
    now += 1_000;
    limiter.fail(['k4']);
    expect(limiter.retryAfter(['k1'])).toBe(0);
    expect(limiter.retryAfter(['k2'])).toBeGreaterThan(0);
    expect(limiter.retryAfter(['k3'])).toBeGreaterThan(0);
    expect(limiter.retryAfter(['k4'])).toBeGreaterThan(0);
  });

  it('prunes expired buckets before evicting when pruneIntervalMs has elapsed, and rate-limits prune within the interval', () => {
    let now = 1_000;
    const limiter = new LoginRateLimiter({
      maxFailures: 1,
      windowMs: 10_000,
      maxBuckets: 2,
      pruneIntervalMs: 60_000,
      now: () => now,
    });

    // k1 and k2 are locked at t=1_000 (expired after t=11_000).
    limiter.fail(['k1']);
    limiter.fail(['k2']);
    // Overflow at t=2_000 triggers initial prune (nothing expired) and evicts k1; sets lastPruneAt=2_000.
    now = 2_000;
    limiter.fail(['k3']);
    expect(limiter.retryAfter(['k1'])).toBe(0);
    expect(limiter.retryAfter(['k2'])).toBeGreaterThan(0);
    expect(limiter.retryAfter(['k3'])).toBeGreaterThan(0);

    // At t=70_000 (> pruneIntervalMs since 2_000), k2 and k3 are both expired.
    // Adding k4 and k5 prunes expired buckets first so neither k4 nor k5 is evicted.
    now = 70_000;
    limiter.fail(['k4']);
    limiter.fail(['k5']);
    expect(limiter.retryAfter(['k4'])).toBeGreaterThan(0);
    expect(limiter.retryAfter(['k5'])).toBeGreaterThan(0);
  });
});
