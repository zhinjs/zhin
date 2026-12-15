import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const spawnMock = vi.fn();

vi.mock('node:child_process', () => ({
  spawn: (...args: unknown[]) => spawnMock(...args),
}));

import { GhClient } from '../src/gh-client.js';
import { WorkspaceManager } from '../src/workspace-manager.js';

function createFakeProcess() {
  const proc = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    stdin: EventEmitter & {
      write: ReturnType<typeof vi.fn>;
      end: ReturnType<typeof vi.fn>;
    };
  };
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.stdin = Object.assign(new EventEmitter(), {
    write: vi.fn(),
    end: vi.fn(),
  });
  return proc;
}

describe('audit fixes: GitHub adapter EPIPE, UTF-8 chunking, and token redaction', () => {
  beforeEach(() => {
    spawnMock.mockReset();
  });

  it('handles EPIPE on proc.stdin without unhandled error crash in GhClient.exec', async () => {
    const proc = createFakeProcess();
    proc.stdin.write.mockImplementation(() => {
      const epipe = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
      proc.stdin.emit('error', epipe);
      return false;
    });
    spawnMock.mockReturnValue(proc);

    const client = new GhClient({});
    const promise = (client as any).exec({ args: ['api', 'user'], stdin: '{"body":"hello"}' });
    proc.stderr.emit('data', Buffer.from('process exited early', 'utf8'));
    proc.emit('close', 1);

    await expect(promise).rejects.toThrow('process exited early');
    expect(proc.stdin.listenerCount('error')).toBeGreaterThan(0);
  });

  it('decodes multi-byte UTF-8 split across stdout chunks without corruption in GhClient.exec', async () => {
    const proc = createFakeProcess();
    spawnMock.mockReturnValue(proc);

    const client = new GhClient({});
    const promise = (client as any).exec({ args: ['api', 'user'] });

    const utf8 = Buffer.from('你好世界', 'utf8');
    // Split right in the middle of the first 3-byte UTF-8 character.
    proc.stdout.emit('data', utf8.subarray(0, 2));
    proc.stdout.emit('data', utf8.subarray(2, 5));
    proc.stdout.emit('data', utf8.subarray(5));
    proc.emit('close', 0);

    await expect(promise).resolves.toBe('你好世界');
  });

  it('decodes multi-byte UTF-8 split across stdout chunks in WorkspaceManager.runGit', async () => {
    const proc = createFakeProcess();
    spawnMock.mockReturnValue(proc);

    const client = new GhClient({});
    const manager = new WorkspaceManager(client, '/tmp/zhin-test-workspaces');
    const promise = (manager as any).runGit('/tmp', ['status']);

    const utf8 = Buffer.from('中文提交信息', 'utf8');
    proc.stdout.emit('data', utf8.subarray(0, 1));
    proc.stdout.emit('data', utf8.subarray(1, 4));
    proc.stdout.emit('data', utf8.subarray(4));
    proc.emit('close', 0);

    await expect(promise).resolves.toBe('中文提交信息');
  });

  it('redacts installation tokens from WorkspaceManager git stderr and fallback error messages', async () => {
    const ghsToken = 'ghs_SuperSecretInstallToken987654321';
    const syntheticToken = 'custom-install-token-4242';

    const client = {
      isAppAuth: true,
      ensureInstallationTokenForRepo: vi.fn(async () => ghsToken),
      getBotIdentity: vi.fn(async () => ({ login: 'bot[bot]', email: 'bot@example.invalid' })),
      buildCloneUrl: (repo: string, token: string) =>
        `https://x-access-token:${encodeURIComponent(token)}@github.com/${repo}.git`,
      safeReason: (text: string) => new GhClient({}).safeReason(text),
    } as unknown as GhClient;

    const manager = new WorkspaceManager(client, '/tmp/zhin-test-redact-workspaces');

    // Case 1: stderr contains x-access-token URL with ghs_ token
    const proc1 = createFakeProcess();
    spawnMock.mockReturnValueOnce(proc1);
    const run1 = (manager as any).runGit(
      '/tmp',
      ['clone', '--', `https://x-access-token:${ghsToken}@github.com/owner/repo.git`, 'repo'],
      undefined,
      'en',
      [ghsToken],
    );
    proc1.stderr.emit(
      'data',
      Buffer.from(`fatal: repository 'https://x-access-token:${ghsToken}@github.com/owner/repo.git/' not found`, 'utf8'),
    );
    proc1.emit('close', 128);

    const err1 = await run1.catch((e: Error) => e);
    expect(err1).toBeInstanceOf(Error);
    expect(err1.message).not.toContain(ghsToken);
    expect(err1.message).toMatch(/\*\*\*|\[redacted\]/);

    // Case 2: empty stderr falls back to `git ${args.join(' ')} failed (128)` containing synthetic token
    const proc2 = createFakeProcess();
    spawnMock.mockReturnValueOnce(proc2);
    const run2 = (manager as any).runGit(
      '/tmp',
      ['clone', '--', `https://x-access-token:${syntheticToken}@github.com/owner/repo.git`, 'repo'],
      undefined,
      'en',
      [syntheticToken],
    );
    proc2.emit('close', 128);

    const err2 = await run2.catch((e: Error) => e);
    expect(err2).toBeInstanceOf(Error);
    expect(err2.message).not.toContain(syntheticToken);
    expect(err2.message).toMatch(/\*\*\*|\[redacted\]/);
  });
});
