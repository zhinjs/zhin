import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DEPENDENCY_TRANSACTION_LOCK_FILE } from '@zhin.js/host-http';

export interface DependencyTransactionWaitOptions {
  /** Give up waiting after this long; the caller then proceeds (its commit is refused if still locked). */
  readonly timeoutMs?: number;
  /** Test seam for the retry delay. */
  readonly sleep?: (ms: number) => Promise<void>;
}

/** Default bound: a transaction covers the package manager, an instance restart and its stable window. */
export const DEFAULT_DEPENDENCY_TRANSACTION_WAIT_MS = 10 * 60_000;

const defaultSleep = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms).unref?.(); });

/**
 * Resolves once no live process holds the gateway dependency transaction lock (or after the timeout).
 * Only a gate before work starts: it does not take the lock, so the work still commits under it and
 * a transaction that starts meanwhile still refuses that commit.
 */
export async function waitForDependencyTransaction(
  projectRoot: string,
  options: DependencyTransactionWaitOptions = {},
): Promise<void> {
  const file = path.join(projectRoot, DEPENDENCY_TRANSACTION_LOCK_FILE);
  const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_DEPENDENCY_TRANSACTION_WAIT_MS);
  const sleep = options.sleep ?? defaultSleep;
  for (let delay = 250; ; delay = Math.min(delay * 2, 5_000)) {
    let marker: string;
    try { marker = await readFile(file, 'utf8'); }
    catch {
      // ENOENT: no transaction. Any other read error (e.g. a lock created by another user): do not
      // block or abort the caller; its commit still takes the lock and is refused if it is held.
      return;
    }
    try {
      const { pid } = JSON.parse(marker) as { pid?: unknown };
      if (typeof pid === 'number') {
        try { process.kill(pid, 0); }
        catch (probe) {
          // A lock left by a dead process is not a running transaction; waiting would not end it.
          if ((probe as NodeJS.ErrnoException).code === 'ESRCH') return;
        }
      }
    } catch { /* marker still being written: treat as held */ }
    if (Date.now() + delay > deadline) return;
    await sleep(delay);
  }
}
