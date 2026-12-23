import { describe, expect, it, vi } from 'vitest';
import {
  extractAlreadyPublishedPackages,
  extractFailedPackages,
  isRetryablePublishError,
  runPublishWithRetry,
} from './publish-with-retry.mjs';

describe('publish-with-retry', () => {
  it('classifies Sigstore Rekor tlog 500 and transient registry errors as retryable', () => {
    expect(isRetryablePublishError('npm error code TLOG_CREATE_ENTRY_ERROR')).toBe(true);
    expect(isRetryablePublishError('(500) unexpected result from transparency log')).toBe(true);
    expect(isRetryablePublishError('npm error code E503')).toBe(true);
    expect(isRetryablePublishError('socket hang up')).toBe(true);
    expect(isRetryablePublishError('429 Too Many Requests')).toBe(true);
  });

  it('does not classify auth, conflict, or mixed transient+fatal failures as retryable', () => {
    expect(isRetryablePublishError('npm error code E401 Unauthorized')).toBe(false);
    expect(isRetryablePublishError('npm error code E403 Forbidden')).toBe(false);
    expect(isRetryablePublishError('You cannot publish over the previously published versions')).toBe(false);
    expect(
      isRetryablePublishError(
        [
          'an error occurred while publishing @zhin.js/a: TLOG_CREATE_ENTRY_ERROR',
          'an error occurred while publishing @zhin.js/b: npm error code E403 Forbidden',
        ].join('\n'),
      ),
    ).toBe(false);
    expect(
      isRetryablePublishError(
        [
          'an error occurred while publishing @zhin.js/a: TLOG_CREATE_ENTRY_ERROR',
          'an error occurred while publishing @zhin.js/b: unexpected unknown failure',
        ].join('\n'),
      ),
    ).toBe(false);
  });

  it('classifies pnpm 11 native publish errors by the code changeset publish prints', () => {
    // pnpm 11 `--json` errors have no `summary`, so changesets prints `<code> undefined`.
    const block = (code: string) =>
      [
        `🦋  error an error occurred while publishing @zhin.js/http: ${code} undefined `,
        '🦋  error [WARN] The "pnpm" field in package.json is no longer read by pnpm.',
      ].join('\n');
    expect(isRetryablePublishError(block('E500'))).toBe(true);
    expect(isRetryablePublishError(block('E503'))).toBe(true);
    expect(isRetryablePublishError(block('E429'))).toBe(true);
    expect(isRetryablePublishError(block('UND_ERR_SOCKET'))).toBe(true);
    expect(isRetryablePublishError(block('UND_ERR_CONNECT_TIMEOUT'))).toBe(true);
    expect(isRetryablePublishError(block('E401'))).toBe(false);
    expect(isRetryablePublishError(block('E403'))).toBe(false);
    expect(isRetryablePublishError(block('E404'))).toBe(false);
    expect(isRetryablePublishError([block('E500'), block('E403')].join('\n'))).toBe(false);
  });

  it('retries a prepack / prepublishOnly rebuild that raced a parallel dependency rebuild', () => {
    const lifecycle = (pkg: string, hook: string) =>
      [
        `🦋  error an error occurred while publishing ${pkg}: ELIFECYCLE ${pkg}@1.1.59 ${hook}: \`pnpm run build\``,
        '🦋  error Exit status 1 ',
      ].join('\n');
    expect(isRetryablePublishError(lifecycle('@zhin.js/plugin-rps', 'prepublishOnly'))).toBe(true);
    expect(isRetryablePublishError(lifecycle('@zhin.js/plugin-roulette', 'prepack'))).toBe(true);
    expect(isRetryablePublishError(lifecycle('@zhin.js/plugin-rps', 'postpack'))).toBe(false);
    expect(
      isRetryablePublishError([lifecycle('@zhin.js/plugin-rps', 'prepack'), 'an error occurred while publishing @zhin.js/b: E403 undefined'].join('\n')),
    ).toBe(false);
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

  it('emits recovered New tag lines when a 5xx-failed package was already committed on npm', async () => {
    const stdoutLines: string[] = [];
    const runAttempt = vi
      .fn()
      .mockResolvedValueOnce({
        code: 1,
        output: [
          'an error occurred while publishing @zhin.js/a2a: TLOG_CREATE_ENTRY_ERROR',
          'packages failed to publish:',
          '@zhin.js/a2a@1.1.33',
        ].join('\n'),
      })
      .mockResolvedValueOnce({
        code: 0,
        output: 'warn @zhin.js/a2a is not being published because version 1.1.33 is already published on npm',
      });

    const code = await runPublishWithRetry({
      runAttempt,
      sleep: async () => {},
      maxAttempts: 3,
      baseDelayMs: 0,
      log: () => {},
      emitStdout: (line: string) => { stdoutLines.push(line); },
    });

    expect(code).toBe(0);
    expect(stdoutLines).toEqual(['🦋  New tag:  @zhin.js/a2a@1.1.33']);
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

  it('normalizes non-integer maxAttempts and stops cleanly without extra sleep', async () => {
    const delays: number[] = [];
    const runAttempt = vi.fn().mockResolvedValue({ code: 1, output: 'TLOG_CREATE_ENTRY_ERROR' });

    const code = await runPublishWithRetry({
      runAttempt,
      sleep: async (ms: number) => { delays.push(ms); },
      maxAttempts: 2.5,
      baseDelayMs: 10_000,
      log: () => {},
    });

    expect(code).toBe(1);
    expect(runAttempt).toHaveBeenCalledTimes(4);
    expect(delays).toEqual([10_000, 20_000, 30_000]);
  });

  it('extracts failed and already-published package specs accurately', () => {
    const failed = extractFailedPackages('packages failed to publish:\n@zhin.js/a2a@1.1.33\nzhin.js@1.11.3\n');
    expect([...failed]).toEqual(['@zhin.js/a2a@1.1.33', 'zhin.js@1.11.3']);

    const skipped = extractAlreadyPublishedPackages(
      'warn @zhin.js/a2a is not being published because version 1.1.33 is already published on npm',
    );
    expect([...skipped]).toEqual(['@zhin.js/a2a@1.1.33']);
  });
});
