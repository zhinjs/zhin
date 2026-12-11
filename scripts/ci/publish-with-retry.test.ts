import { describe, expect, it, vi } from 'vitest';
import { isRetryablePublishError, runPublishWithRetry } from './publish-with-retry.mjs';

describe('publish-with-retry', () => {
  it('classifies Sigstore Rekor tlog 500 and transient registry errors as retryable', () => {
    expect(isRetryablePublishError('npm error code TLOG_CREATE_ENTRY_ERROR')).toBe(true);
    expect(isRetryablePublishError('(500) unexpected result from transparency log')).toBe(true);
    expect(isRetryablePublishError('npm error code E503')).toBe(true);
    expect(isRetryablePublishError('socket hang up')).toBe(true);
    expect(isRetryablePublishError('429 Too Many Requests')).toBe(true);
  });

  it('does not classify auth or validation failures as retryable', () => {
    expect(isRetryablePublishError('npm error code E401 Unauthorized')).toBe(false);
    expect(isRetryablePublishError('npm error code E403 Forbidden')).toBe(false);
    expect(isRetryablePublishError('You cannot publish over the previously published versions')).toBe(false);
  });

  it('retries transient failures with linear backoff and succeeds once remaining packages publish', async () => {
    const delays: number[] = [];
    const logs: string[] = [];
    const runAttempt = vi
      .fn()
      .mockResolvedValueOnce({ code: 1, output: 'TLOG_CREATE_ENTRY_ERROR error creating tlog entry - (500)' })
      .mockResolvedValueOnce({ code: 1, output: 'unexpected result from transparency log' })
      .mockResolvedValueOnce({ code: 0, output: 'New tag: @zhin.js/pagemanager@1.3.4' });

    const code = await runPublishWithRetry({
      runAttempt,
      sleep: async (ms: number) => { delays.push(ms); },
      maxAttempts: 4,
      baseDelayMs: 15_000,
      log: (msg: string) => { logs.push(msg); },
    });

    expect(code).toBe(0);
    expect(runAttempt).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([15_000, 30_000]);
    expect(logs).toHaveLength(2);
  });

  it('aborts immediately on non-transient failures', async () => {
    const sleep = vi.fn();
    const runAttempt = vi.fn().mockResolvedValueOnce({ code: 1, output: 'npm error code E403 Forbidden' });

    const code = await runPublishWithRetry({
      runAttempt,
      sleep,
      maxAttempts: 4,
      baseDelayMs: 15_000,
      log: () => {},
    });

    expect(code).toBe(1);
    expect(runAttempt).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('stops after maxAttempts when transient failures persist', async () => {
    const delays: number[] = [];
    const runAttempt = vi.fn().mockResolvedValue({ code: 1, output: 'TLOG_CREATE_ENTRY_ERROR' });

    const code = await runPublishWithRetry({
      runAttempt,
      sleep: async (ms: number) => { delays.push(ms); },
      maxAttempts: 3,
      baseDelayMs: 10_000,
      log: () => {},
    });

    expect(code).toBe(1);
    expect(runAttempt).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([10_000, 20_000]);
  });
});
