/**
 * Replay protection for the A2A Remote Mailbox (ADR 0048 §3.6).
 *
 * A nonce is remembered for as long as its envelope's timestamp stays acceptable, never evicted
 * earlier: a full cache refuses new envelopes instead of forgetting old ones.
 */
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** Far above what a mailbox can serve in one clock-skew window (each envelope is an Agent turn). */
export const DEFAULT_A2A_MAILBOX_NONCE_CAPACITY = 100_000;
const SWEEP_INTERVAL_MS = 30_000;
const FILE_RETRY_MS = 5_000;
const MIN_COMPACT_RECORDS = 1_024;
const RECORD = /^(\d{1,16}) ([0-9a-f]{64})$/u;

export type A2AMailboxNonceClaim = 'accepted' | 'replayed' | 'full';

export interface A2AMailboxNonceCacheOptions {
  readonly capacity?: number;
  /**
   * Keeps the nonces across restarts; written before the envelope is acted on. One process at a
   * time: a cache reads the file once and does not see what another process adds.
   */
  readonly file?: string;
  /** Told once per outage of `file`; meanwhile nonces are kept in memory and writing is retried. */
  readonly warn?: (message: string) => void;
}

export class A2AMailboxNonceCache {
  /**
   * Names this cache as the only place an envelope may be used: `claim` cannot know what another
   * cache has seen. New in every process; senders learn the current value from the mailbox.
   */
  readonly audience = randomUUID();
  /** Digest of the nonce (its length is up to the peer) → last instant its envelope is acceptable. */
  readonly #expiries = new Map<string, number>();
  readonly #capacity: number;
  readonly #file?: string;
  readonly #warn?: (message: string) => void;
  #loaded = false;
  #rewriteDue = false;
  #failedAt?: number;
  #warned = false;
  #records = 0;
  #lastSweep = Number.NEGATIVE_INFINITY;

  constructor(options: A2AMailboxNonceCacheOptions = {}) {
    this.#capacity = options.capacity ?? DEFAULT_A2A_MAILBOX_NONCE_CAPACITY;
    this.#file = options.file;
    this.#warn = options.warn;
  }

  get size(): number {
    return this.#expiries.size;
  }

  /** Records `nonce` until `expiresAt` (inclusive), unless it is already known or there is no room. */
  claim(nonce: string, expiresAt: number, now: number): A2AMailboxNonceClaim {
    this.#load(now);
    const key = createHash('sha256').update(nonce, 'utf8').digest('hex');
    if (this.#expiries.has(key)) return 'replayed';
    if (this.#expiries.size >= this.#capacity || Math.abs(now - this.#lastSweep) >= SWEEP_INTERVAL_MS) {
      this.#sweep(now);
    }
    if (this.#expiries.size >= this.#capacity) return 'full';
    const expiry = Math.ceil(expiresAt);
    this.#expiries.set(key, expiry);
    this.#persist(key, expiry, now);
    return 'accepted';
  }

  #sweep(now: number): void {
    this.#lastSweep = now;
    for (const [key, expiry] of this.#expiries) {
      if (expiry < now) this.#expiries.delete(key);
    }
  }

  /** Until the file has been read it is not written either, so its records are not lost. */
  #load(now: number): void {
    if (this.#loaded || !this.#mayRetry(now)) return;
    let content = '';
    try {
      if (this.#file) content = readFileSync(this.#file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.#failedAt = now;
        this.#warnOnce(error);
        return;
      }
    }
    this.#loaded = true;
    this.#failedAt = undefined;
    for (const line of content.split('\n')) {
      // A record cut short by a crash does not match; the next rewrite drops it.
      const match = RECORD.exec(line);
      if (!match || Number(match[1]) < now) continue;
      this.#expiries.set(match[2]!, Math.max(Number(match[1]), this.#expiries.get(match[2]!) ?? 0));
    }
    // Drops expired and damaged records, and adds what was claimed while the file was unreadable.
    this.#rewriteDue = this.#expiries.size > 0 || content !== '';
    this.#tryRewrite(now);
  }

  #persist(key: string, expiry: number, now: number): void {
    if (!this.#file || !this.#loaded) return;
    if (this.#records >= Math.max(MIN_COMPACT_RECORDS, this.#expiries.size * 2)) this.#rewriteDue = true;
    if (this.#tryRewrite(now)) return;
    try {
      mkdirSync(dirname(this.#file), { recursive: true });
      // The newline comes first, so that a record cut short earlier cannot swallow this one.
      appendFileSync(this.#file, `\n${expiry} ${key}`, { mode: 0o600 });
      this.#records += 1;
    } catch (error) {
      // The next rewrite adds the records missed here.
      this.#rewriteDue = true;
      this.#warnOnce(error);
    }
  }

  #tryRewrite(now: number): boolean {
    if (!this.#file || !this.#rewriteDue || !this.#mayRetry(now)) return false;
    const temporary = `${this.#file}.${process.pid}.tmp`;
    try {
      this.#rewrite(this.#file, temporary);
      return true;
    } catch (error) {
      // A partial copy left behind could use up the space the appends need.
      try { rmSync(temporary, { force: true }); } catch { /* the error below says enough */ }
      this.#failedAt = now;
      this.#warnOnce(error);
      return false;
    }
  }

  #rewrite(file: string, temporary: string): void {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(temporary, [...this.#expiries].map(([key, expiry]) => `${expiry} ${key}\n`).join(''), { mode: 0o600 });
    renameSync(temporary, file);
    this.#records = this.#expiries.size;
    this.#rewriteDue = false;
    this.#failedAt = undefined;
    this.#warned = false;
  }

  #mayRetry(now: number): boolean {
    return this.#failedAt === undefined || Math.abs(now - this.#failedAt) >= FILE_RETRY_MS;
  }

  #warnOnce(error: unknown): void {
    if (this.#warned) return;
    this.#warned = true;
    this.#warn?.(
      `A2A Mailbox has trouble writing ${this.#file}; until that works again its replay protection may not survive a restart: ${
        error instanceof Error ? error.message : String(error)}`,
    );
  }
}

const fileCaches = new Map<string, A2AMailboxNonceCache>();

/**
 * The process-wide cache of `file`. Hot reload keeps two generations of the mailbox alive for a
 * while; they must see each other's nonces.
 */
export function sharedMailboxNonceCache(
  file: string,
  warn?: (message: string) => void,
): A2AMailboxNonceCache {
  const path = resolve(file);
  let cache = fileCaches.get(path);
  if (!cache) {
    cache = new A2AMailboxNonceCache({ file: path, ...(warn ? { warn } : {}) });
    fileCaches.set(path, cache);
  }
  return cache;
}
