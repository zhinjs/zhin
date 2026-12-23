/**
 * Instance log capture (ADR 0054 §3): the gateway collects the instance's stdout / stderr into an
 * in-memory ring buffer (for `gateway.instance.logs` and offline viewing) and a size-rotated file
 * (`.zhin/logs/instance.log`, `.1`, `.2`, …).
 *
 * Every line is masked with `maskLogSecrets` (`@zhin.js/logger`) as it is captured, before it reaches
 * the ring buffer, the log file, live subscribers (foreground echo, Console) or failure log tails, so
 * a plugin that logs a token by mistake does not expose it to `status.view` Console users or the
 * file on disk (#1250). Plugins still must not log secrets: masking is a safety net, not a contract.
 *
 * Three things span more than one recorded line, and the collector handles them itself:
 *
 * - A line longer than {@link MAX_PENDING_LINE} is recorded in pieces. Each cut is moved back to the
 *   last whitespace or `, ; & } ]` in the piece's final 4 KiB (and in front of a trailing
 *   `Bearer` / `Basic` / `Token` / `Digest`), so a key and its value stay in one piece. When a
 *   piece still ends inside a masked value (an unterminated quote, an own-line value, a key whose
 *   value starts after the cut) or no cut point exists, the rest of that line is recorded as
 *   `[redacted]`: over-masking a pathological line beats leaking the tail of a secret.
 * - A multi-line PEM private key: the lines after `-----BEGIN … PRIVATE KEY-----` are masked up to
 *   and including the matching `-----END …-----` line.
 * - A secret value that goes on after its line (`credentials: {`, `password: |`): the following
 *   lines indented deeper than its key are masked (`maskLogChunk`).
 */
import { closeSync, existsSync, mkdirSync, openSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { Readable } from 'node:stream';
import { LOG_MASK, maskLogChunk, maskLogSecrets } from '@zhin.js/logger';

export type InstanceLogStream = 'stdout' | 'stderr';

export interface InstanceLogLine {
  /** Monotonic sequence number, unique per collector. */
  readonly seq: number;
  /** Epoch milliseconds when the line was captured. */
  readonly time: number;
  readonly stream: InstanceLogStream;
  /** The captured text, secrets already masked. */
  readonly line: string;
}

export interface InstanceLogOptions {
  /** Log file path; `false` keeps the ring buffer only. */
  readonly file?: string | false;
  /** Rotate once the file would exceed this many bytes. Default 10 MiB. */
  readonly maxBytes?: number;
  /** Rotated files kept besides the active one (`.1` … `.N`). Default 5. */
  readonly maxFiles?: number;
  /** Ring buffer capacity in lines. Default 1000. */
  readonly capacity?: number;
}

export const DEFAULT_INSTANCE_LOG_MAX_BYTES = 10 * 1024 * 1024;
export const DEFAULT_INSTANCE_LOG_MAX_FILES = 5;
export const DEFAULT_INSTANCE_LOG_CAPACITY = 1_000;
/** A line longer than this is split, so a child that never prints a newline cannot grow memory. */
const MAX_PENDING_LINE = 64 * 1024;
/** How far back from {@link MAX_PENDING_LINE} a cut may move to land on whitespace or a separator. */
const CUT_LOOKBACK = 4 * 1024;
/**
 * Appended to a piece of a split line before masking: if the masker swallows it, the piece ended
 * inside a secret value, so the rest of the line is masked too.
 */
const CONTINUATION_PROBE = '\u0000';
const PEM_PRIVATE_BEGIN = /-----BEGIN [A-Z0-9 ]{0,64}PRIVATE KEY-----/u;
const PEM_END = /-----END [A-Z0-9 ]{1,64}-----/u;

/** Where to cut an over-long pending line, and whether it is a hard cut through a word. */
function cutPoint(buffer: string): { at: number; hard: boolean } {
  const floor = MAX_PENDING_LINE - CUT_LOOKBACK;
  let at = MAX_PENDING_LINE;
  while (at > floor && !/[\s,;&}\]]/u.test(buffer[at - 1]!)) at -= 1;
  if (at <= floor) {
    // No cut point: cut at the limit, but never between the halves of a surrogate pair.
    at = MAX_PENDING_LINE;
    const code = buffer.charCodeAt(at);
    if (code >= 0xdc00 && code <= 0xdfff) at -= 1;
    return { at, hard: true };
  }
  // Keep an Authorization scheme with the credential after it.
  const windowStart = Math.max(0, at - 32);
  const scheme = /\b(?:bearer|basic|token|digest)[ \t]*$/iu.exec(buffer.slice(windowStart, at));
  if (scheme && windowStart + scheme.index > floor) at = windowStart + scheme.index;
  return { at, hard: false };
}

export class InstanceLogCollector {
  readonly #file: string | undefined;
  readonly #maxBytes: number;
  readonly #maxFiles: number;
  readonly #capacity: number;
  readonly #ring: InstanceLogLine[] = [];
  readonly #listeners = new Set<(line: InstanceLogLine) => void>();
  readonly #pending: Record<InstanceLogStream, string> = { stdout: '', stderr: '' };
  /** The current over-long line ended a piece inside a secret: mask the rest of it. */
  readonly #maskRest: Record<InstanceLogStream, boolean> = { stdout: false, stderr: false };
  /** Inside a multi-line PEM private key block. */
  readonly #inPem: Record<InstanceLogStream, boolean> = { stdout: false, stderr: false };
  /** Inside a multi-line secret value: the indentation of its key. */
  readonly #openIndent: Record<InstanceLogStream, number | undefined> = { stdout: undefined, stderr: undefined };
  #seq = 0;
  #fd: number | undefined;
  #size = 0;
  #closed = false;

  constructor(options: InstanceLogOptions = {}) {
    this.#file = options.file === false ? undefined : options.file;
    this.#maxBytes = Math.max(1, options.maxBytes ?? DEFAULT_INSTANCE_LOG_MAX_BYTES);
    this.#maxFiles = Math.max(0, Math.floor(options.maxFiles ?? DEFAULT_INSTANCE_LOG_MAX_FILES));
    this.#capacity = Math.max(1, Math.floor(options.capacity ?? DEFAULT_INSTANCE_LOG_CAPACITY));
  }

  get file(): string | undefined { return this.#file; }

  /** Captures a child stream until it ends. */
  attach(stream: Readable, kind: InstanceLogStream): void {
    const decoder = new StringDecoder('utf8');
    stream.on('data', (chunk: Buffer | string) => {
      this.write(kind, typeof chunk === 'string' ? chunk : decoder.write(chunk));
    });
    stream.once('end', () => {
      const rest = decoder.end();
      if (rest) this.write(kind, rest);
      this.flush(kind);
    });
  }

  /** Appends raw text; complete lines are recorded, the remainder waits for its newline. */
  write(kind: InstanceLogStream, text: string): void {
    if (this.#closed || text.length === 0) return;
    let buffer = this.#pending[kind] + text;
    for (;;) {
      const newline = buffer.indexOf('\n');
      if (newline < 0) break;
      this.#finishLine(kind, buffer.slice(0, newline).replace(/\r$/u, ''));
      buffer = buffer.slice(newline + 1);
    }
    while (buffer.length > MAX_PENDING_LINE) {
      const cut = cutPoint(buffer);
      this.#piece(kind, buffer.slice(0, cut.at), cut.hard);
      buffer = buffer.slice(cut.at);
    }
    this.#pending[kind] = buffer;
  }

  /** Records an unterminated trailing line (e.g. when the child exits). */
  flush(kind?: InstanceLogStream): void {
    for (const stream of kind ? [kind] : (['stdout', 'stderr'] as const)) {
      const rest = this.#pending[stream];
      this.#pending[stream] = '';
      if (rest) this.#finishLine(stream, rest);
      else this.#maskRest[stream] = false;
    }
  }

  /** The newest `limit` lines (all buffered lines by default), oldest first. */
  tail(limit = this.#capacity): readonly InstanceLogLine[] {
    const count = Math.max(0, Math.min(limit, this.#ring.length));
    return Object.freeze(this.#ring.slice(this.#ring.length - count));
  }

  /** Live lines; returns an unsubscribe function. */
  subscribe(listener: (line: InstanceLogLine) => void): () => void {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }

  close(): void {
    if (this.#closed) return;
    this.flush();
    this.#closed = true;
    this.#listeners.clear();
    this.#closeFile();
  }

  /** Records the last (or only) piece of a line. */
  #finishLine(stream: InstanceLogStream, raw: string): void {
    if (this.#maskRest[stream]) {
      this.#maskRest[stream] = false;
      this.#record(stream, LOG_MASK);
      return;
    }
    this.#record(stream, this.#maskLine(stream, raw));
  }

  /** Records a piece of an over-long line; the line continues in the next piece. */
  #piece(stream: InstanceLogStream, raw: string, hard: boolean): void {
    if (this.#maskRest[stream] || this.#inPem[stream]) {
      this.#record(stream, LOG_MASK);
      return;
    }
    // Only the first piece of a line can still be inside a value opened on an earlier line.
    const chunk = maskLogChunk(`${raw}${CONTINUATION_PROBE}`, this.#openIndent[stream]);
    this.#openIndent[stream] = chunk.openIndent;
    const probed = chunk.text;
    if (probed.endsWith(CONTINUATION_PROBE) && !hard) {
      this.#record(stream, probed.slice(0, -CONTINUATION_PROBE.length));
      return;
    }
    this.#maskRest[stream] = true;
    this.#record(stream, probed.endsWith(CONTINUATION_PROBE) ? probed.slice(0, -CONTINUATION_PROBE.length) : probed);
  }

  /** Masks one complete line, tracking multi-line PEM private keys. */
  #maskLine(stream: InstanceLogStream, raw: string): string {
    if (this.#inPem[stream]) {
      const end = PEM_END.exec(raw);
      if (!end) return LOG_MASK;
      this.#inPem[stream] = false;
      return `${LOG_MASK}${maskLogSecrets(raw.slice(end.index + end[0].length))}`;
    }
    const begin = PEM_PRIVATE_BEGIN.exec(raw);
    if (begin && !PEM_END.test(raw.slice(begin.index))) this.#inPem[stream] = true;
    const chunk = maskLogChunk(raw, this.#openIndent[stream]);
    this.#openIndent[stream] = chunk.openIndent;
    return chunk.text;
  }

  #record(stream: InstanceLogStream, line: string): void {
    const entry: InstanceLogLine = Object.freeze({ seq: ++this.#seq, time: Date.now(), stream, line });
    this.#ring.push(entry);
    if (this.#ring.length > this.#capacity) this.#ring.splice(0, this.#ring.length - this.#capacity);
    this.#append(`${line}\n`);
    for (const listener of [...this.#listeners]) {
      try { listener(entry); } catch { /* a faulty subscriber must not stop capture */ }
    }
  }

  #append(text: string): void {
    if (!this.#file) return;
    try {
      const bytes = Buffer.byteLength(text);
      this.#open();
      if (this.#size > 0 && this.#size + bytes > this.#maxBytes) this.#rotate();
      this.#open();
      writeSync(this.#fd!, text);
      this.#size += bytes;
    } catch {
      // Disk errors must not take the supervisor down; the ring buffer still has the line.
      this.#closeFile();
    }
  }

  #open(): void {
    if (this.#fd !== undefined || !this.#file) return;
    mkdirSync(dirname(this.#file), { recursive: true });
    this.#fd = openSync(this.#file, 'a');
    this.#size = statSync(this.#file).size;
  }

  #rotate(): void {
    const file = this.#file!;
    this.#closeFile();
    if (this.#maxFiles === 0) {
      rmSync(file, { force: true });
      return;
    }
    rmSync(`${file}.${this.#maxFiles}`, { force: true });
    for (let index = this.#maxFiles - 1; index >= 1; index -= 1) {
      if (existsSync(`${file}.${index}`)) renameSync(`${file}.${index}`, `${file}.${index + 1}`);
    }
    renameSync(file, `${file}.1`);
  }

  #closeFile(): void {
    if (this.#fd === undefined) return;
    try { closeSync(this.#fd); } catch { /* already closed */ }
    this.#fd = undefined;
    this.#size = 0;
  }
}
