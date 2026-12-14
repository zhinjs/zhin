import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEPENDENCY_TRANSACTION_LOCK_FILE } from '@zhin.js/host-http';
import { waitForDependencyTransaction } from '../../src/instance/dependency-transaction-wait.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function project() {
  const root = await mkdtemp(join(tmpdir(), 'zhin-transaction-wait-')); roots.push(root);
  await mkdir(join(root, '.zhin'));
  const lock = join(root, DEPENDENCY_TRANSACTION_LOCK_FILE);
  return { root, lock };
}

describe('waitForDependencyTransaction', () => {
  it('returns at once when no lock is held', async () => {
    const { root } = await project();
    const sleep = vi.fn(async () => undefined);
    await waitForDependencyTransaction(root, { sleep });
    expect(sleep).not.toHaveBeenCalled();
  });

  it('waits while a live process holds the lock, then returns once it is released', async () => {
    const { root, lock } = await project();
    await writeFile(lock, JSON.stringify({ pid: process.pid, nonce: 'transaction' }));
    const delays: number[] = [];
    await waitForDependencyTransaction(root, { sleep: async ms => {
      delays.push(ms);
      if (delays.length === 3) await rm(lock);
    } });
    expect(delays).toEqual([250, 500, 1000]);
  });

  it('does not wait for a lock left by a dead process', async () => {
    const { root, lock } = await project();
    await writeFile(lock, JSON.stringify({ pid: 2 ** 22 + 12345, nonce: 'stale' }));
    const sleep = vi.fn(async () => undefined);
    await waitForDependencyTransaction(root, { sleep });
    expect(sleep).not.toHaveBeenCalled();
  });

  it('does not block when the lock cannot be read', async () => {
    const { root, lock } = await project();
    await mkdir(lock); // EISDIR on read
    const sleep = vi.fn(async () => undefined);
    await expect(waitForDependencyTransaction(root, { sleep })).resolves.toBeUndefined();
    expect(sleep).not.toHaveBeenCalled();
  });

  it('gives up after the timeout', async () => {
    const { root, lock } = await project();
    await writeFile(lock, JSON.stringify({ pid: process.pid, nonce: 'transaction' }));
    const sleep = vi.fn(async () => undefined);
    await waitForDependencyTransaction(root, { timeoutMs: 0, sleep });
    expect(sleep).not.toHaveBeenCalled();
  });
});
