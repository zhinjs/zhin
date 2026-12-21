import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface, type Interface as ReadlineInterface } from 'node:readline';
import { redactSecretText } from '@zhin.js/logger';

export interface JsonRpcRequestMessage {
  readonly jsonrpc: '2.0';
  readonly id: number | string;
  readonly method: string;
  readonly params?: unknown;
}

export interface JsonRpcNotificationMessage {
  readonly jsonrpc: '2.0';
  readonly method: string;
  readonly params?: unknown;
}

export interface JsonRpcErrorObject {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export interface JsonRpcResponseMessage {
  readonly jsonrpc: '2.0';
  readonly id: number | string;
  readonly result?: unknown;
  readonly error?: JsonRpcErrorObject;
}

export class JsonRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'JsonRpcError';
    this.code = code;
    this.data = data;
  }
}

export interface NdjsonRpcTransportOptions {
  readonly command: string;
  readonly args?: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly killGraceMs?: number;
  readonly onNotification?: (method: string, params: unknown) => void;
  readonly onRequest?: (method: string, params: unknown) => Promise<unknown>;
  readonly onExit?: (info: Readonly<{ code: number | null; signal: NodeJS.Signals | null; stderr: string }>) => void;
}

interface PendingCall {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: Error) => void;
  readonly timer?: ReturnType<typeof setTimeout>;
  readonly onAbort?: () => void;
  readonly signal?: AbortSignal;
}

const MAX_STDERR_BYTES = 4096;
const DEFAULT_KILL_GRACE_MS = 3000;
const USE_PROCESS_GROUP = process.platform !== 'win32';

/**
 * Zero-dependency stdio NDJSON-RPC 2.0 transport over `node:child_process`.
 *
 * Hardened against:
 * - async `stdin`/`stdout`/`stderr` EPIPE/ENOENT stream errors,
 * - orphaned grandchild processes (POSIX process-group kill via `-pid`),
 * - concurrent `close()` callers,
 * - unbounded stderr memory growth and unredacted secret leaks in diagnostics.
 */
export class NdjsonRpcTransport {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #readline: ReadlineInterface;
  readonly #pending = new Map<number | string, PendingCall>();
  readonly #killGraceMs: number;
  readonly #onNotification?: (method: string, params: unknown) => void;
  readonly #onRequest?: (method: string, params: unknown) => Promise<unknown>;
  readonly #onExit?: NdjsonRpcTransportOptions['onExit'];
  #nextId = 1;
  #stderrTail = '';
  #closed = false;
  #exited = false;
  #exitNotified = false;
  #closePromise?: Promise<void>;
  #exitPromise: Promise<void>;

  constructor(options: NdjsonRpcTransportOptions) {
    this.#killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS;
    this.#onNotification = options.onNotification;
    this.#onRequest = options.onRequest;
    this.#onExit = options.onExit;

    this.#child = spawn(options.command, [...(options.args ?? [])], {
      cwd: options.cwd,
      env: { ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: USE_PROCESS_GROUP,
      windowsHide: true,
    });

    // Prevent unhandled async EPIPE / ERR_STREAM_DESTROYED crashes when child exits early or ENOENT.
    this.#child.stdin.on('error', () => {});
    this.#child.stdout.on('error', () => {});
    this.#child.stderr.on('error', () => {});

    this.#child.stderr.setEncoding('utf8');
    this.#child.stderr.on('data', (chunk: string) => {
      const combined = this.#stderrTail + chunk;
      this.#stderrTail = combined.length > MAX_STDERR_BYTES
        ? combined.slice(combined.length - MAX_STDERR_BYTES)
        : combined;
    });

    this.#readline = createInterface({
      input: this.#child.stdout,
      crlfDelay: Infinity,
    });
    this.#readline.on('line', (line) => {
      this.#handleLine(line);
    });

    this.#exitPromise = new Promise<void>((resolveExit) => {
      const notifyExitOnce = (code: number | null, signal: NodeJS.Signals | null): void => {
        if (this.#exitNotified) return;
        this.#exitNotified = true;
        this.#onExit?.({ code, signal, stderr: this.stderrTail });
      };

      this.#child.once('error', (error) => {
        this.#exited = true;
        this.#closed = true;
        this.#readline.close();
        this.#rejectAllPending(new Error(`ACP process error: ${redactSecretText(error.message)}`));
        notifyExitOnce(null, null);
        resolveExit();
      });

      this.#child.once('close', (code, signal) => {
        this.#exited = true;
        this.#closed = true;
        this.#readline.close();
        const safeStderr = this.stderrTail;
        const suffix = safeStderr ? ` (${safeStderr.slice(-240)})` : '';
        this.#rejectAllPending(new Error(`ACP process exited (code=${String(code)}, signal=${String(signal)})${suffix}`));
        notifyExitOnce(code, signal);
        resolveExit();
      });
    });
  }

  get pid(): number | undefined {
    return this.#child.pid;
  }

  get isClosed(): boolean {
    return this.#closed || this.#exited;
  }

  get stderrTail(): string {
    const raw = this.#stderrTail.trim();
    return raw ? redactSecretText(raw) : '';
  }

  request<T = unknown>(
    method: string,
    params?: unknown,
    options?: Readonly<{ timeoutMs?: number; signal?: AbortSignal }>,
  ): Promise<T> {
    if (this.isClosed) {
      return Promise.reject(new Error(`Cannot send "${method}": ACP transport is closed.`));
    }
    if (options?.signal?.aborted) {
      return Promise.reject(new Error(`Request "${method}" aborted.`));
    }

    const id = this.#nextId++;
    const payload: JsonRpcRequestMessage = params === undefined
      ? { jsonrpc: '2.0', id, method }
      : { jsonrpc: '2.0', id, method, params };

    return new Promise<T>((resolveCall, rejectCall) => {
      const cleanup = (entry: PendingCall): void => {
        if (entry.timer) clearTimeout(entry.timer);
        if (entry.signal && entry.onAbort) {
          entry.signal.removeEventListener('abort', entry.onAbort);
        }
      };

      const settleResolve = (value: unknown): void => {
        const entry = this.#pending.get(id);
        if (!entry) return;
        this.#pending.delete(id);
        cleanup(entry);
        resolveCall(value as T);
      };

      const settleReject = (error: Error): void => {
        const entry = this.#pending.get(id);
        if (!entry) return;
        this.#pending.delete(id);
        cleanup(entry);
        rejectCall(error);
      };

      const timer = options?.timeoutMs && options.timeoutMs > 0
        ? setTimeout(() => {
            settleReject(new Error(`ACP request "${method}" timed out after ${options.timeoutMs}ms.`));
          }, options.timeoutMs)
        : undefined;
      timer?.unref?.();

      const onAbort = options?.signal
        ? () => {
            settleReject(new Error(`ACP request "${method}" was aborted.`));
          }
        : undefined;
      if (options?.signal && onAbort) {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }

      this.#pending.set(id, {
        resolve: settleResolve,
        reject: settleReject,
        timer,
        onAbort,
        signal: options?.signal,
      });

      try {
        this.#writeFrame(payload);
      } catch (error) {
        settleReject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  notify(method: string, params?: unknown): void {
    if (this.isClosed) return;
    const payload: JsonRpcNotificationMessage = params === undefined
      ? { jsonrpc: '2.0', method }
      : { jsonrpc: '2.0', method, params };
    try {
      this.#writeFrame(payload);
    } catch {
      // Child stdin may have closed before the 'close' event fired.
    }
  }

  close(): Promise<void> {
    if (this.#closePromise) return this.#closePromise;
    this.#closePromise = this.#performClose();
    return this.#closePromise;
  }

  async #performClose(): Promise<void> {
    if (this.#exited) {
      this.#readline.close();
      return;
    }
    this.#closed = true;
    this.#rejectAllPending(new Error('ACP transport closed.'));

    try {
      this.#child.stdin.end();
    } catch {
      // Ignore already-ended stdin.
    }

    if (!this.#exited) {
      this.#signalProcessTree('SIGTERM');
    }

    const forceKillTimer = setTimeout(() => {
      if (!this.#exited) {
        this.#signalProcessTree('SIGKILL');
      }
    }, this.#killGraceMs);
    forceKillTimer.unref?.();

    try {
      await this.#exitPromise;
    } finally {
      clearTimeout(forceKillTimer);
      this.#readline.close();
    }
  }

  #signalProcessTree(signal: NodeJS.Signals): void {
    const pid = this.#child.pid;
    if (USE_PROCESS_GROUP && pid && pid > 0) {
      try {
        process.kill(-pid, signal);
        return;
      } catch {
        // Fallback to direct child kill (e.g., ESRCH if group already exited).
      }
    }
    try {
      this.#child.kill(signal);
    } catch {
      // Ignore already-dead process.
    }
  }

  #writeFrame(message: object): void {
    if (!this.#child.stdin.writable || this.#child.stdin.destroyed) {
      throw new Error('ACP child stdin is not writable.');
    }
    this.#child.stdin.write(`${JSON.stringify(message)}\n`, 'utf8');
  }

  #handleLine(rawLine: string): void {
    const line = rawLine.trim();
    if (!line) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;

    const record = parsed as Record<string, unknown>;
    if (record.jsonrpc !== '2.0') return;

    const hasId = typeof record.id === 'number' || typeof record.id === 'string';
    const hasMethod = typeof record.method === 'string';

    if (hasId && !hasMethod) {
      const pending = this.#pending.get(record.id as number | string);
      if (!pending) return;
      if (record.error && typeof record.error === 'object') {
        const err = record.error as Partial<JsonRpcErrorObject>;
        pending.reject(new JsonRpcError(
          typeof err.code === 'number' ? err.code : -32000,
          typeof err.message === 'string' ? redactSecretText(err.message) : 'ACP JSON-RPC error',
          err.data,
        ));
      } else {
        pending.resolve(record.result);
      }
      return;
    }

    if (hasId && hasMethod) {
      const reqId = record.id as number | string;
      const method = record.method as string;
      void this.#dispatchInboundRequest(reqId, method, record.params);
      return;
    }

    if (hasMethod) {
      try {
        this.#onNotification?.(record.method as string, record.params);
      } catch {
        // Never allow a notification observer error to crash the readline loop.
      }
    }
  }

  async #dispatchInboundRequest(
    id: number | string,
    method: string,
    params: unknown,
  ): Promise<void> {
    if (!this.#onRequest) {
      this.#safeWriteResponse({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not supported: ${method}` },
      });
      return;
    }

    try {
      const result = await this.#onRequest(method, params);
      this.#safeWriteResponse({ jsonrpc: '2.0', id, result });
    } catch (error) {
      const code = error instanceof JsonRpcError ? error.code : -32000;
      const message = error instanceof Error ? error.message : String(error);
      this.#safeWriteResponse({
        jsonrpc: '2.0',
        id,
        error: { code, message },
      });
    }
  }

  #safeWriteResponse(response: JsonRpcResponseMessage): void {
    if (this.isClosed) return;
    try {
      this.#writeFrame(response);
    } catch {
      // Child closed while response was in flight.
    }
  }

  #rejectAllPending(error: Error): void {
    for (const entry of [...this.#pending.values()]) {
      entry.reject(error);
    }
  }
}
