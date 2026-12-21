import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams, type SpawnOptions } from 'node:child_process';
import { createInterface } from 'node:readline';

/**
 * Minimal JSON-RPC 2.0 (header omitted, JSONL over stdio) client for the OFFICIAL `codex app-server`.
 * Authentication belongs to the Codex CLI itself (`codex login`, ~/.codex): this client never reads,
 * copies or refreshes tokens, adds no custom headers and never talks to a ChatGPT/OpenAI endpoint.
 */
export type SpawnFunction = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcessWithoutNullStreams;

export interface CodexAppServerClientOptions {
  readonly command: string;
  readonly args: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
  readonly cwd?: string;
  readonly clientInfo: Readonly<{ name: string; title: string; version: string }>;
  /** Opt into experimental protocol fields (needed for `dynamicTools` on `thread/start`). */
  readonly experimentalApi?: boolean;
  readonly requestTimeoutMs?: number;
  readonly spawn?: SpawnFunction;
  /** First restart delay after the child dies; doubles up to `maxBackoffMs`, reset by `markHealthy()`. */
  readonly baseBackoffMs?: number;
  readonly maxBackoffMs?: number;
}
/** Server → client request the owner of the client may answer later via `respond`; return true to claim it. */
export type ServerRequestHandler = (request: { readonly id: number | string; readonly method: string; readonly params: any }) => boolean;
export interface JsonRpcNotification { readonly method: string; readonly params?: any }
export type CodexAppServerErrorCode = 'spawn-failed' | 'process-exited' | 'rpc-error' | 'request-timeout' | 'aborted' | 'protocol';
export class CodexAppServerError extends Error {
  constructor(readonly code: CodexAppServerErrorCode, message: string, readonly rpcCode?: number) {
    super(message);
    this.name = 'CodexAppServerError';
  }
}

/** Server-initiated requests are never fulfilled with a grant: this is a pure chat backend. */
export function denyServerRequest(method: string): { result: unknown } | { error: { code: number; message: string } } {
  switch (method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval':
      return { result: { decision: 'decline' } };
    case 'applyPatchApproval':
    case 'execCommandApproval':
      return { result: { decision: 'denied' } };
    case 'item/permissions/requestApproval':
      return { result: { permissions: {} } };
    case 'mcpServer/elicitation/request':
      return { result: { action: 'decline' } };
    case 'item/tool/requestUserInput':
      return { result: { answers: {} } };
    case 'item/tool/call':
      return { result: { contentItems: [{ type: 'inputText', text: 'Tool calls are disabled in this session.' }], success: false } };
    default:
      // Includes `account/chatgptAuthTokens/refresh`: zhin never supplies or refreshes ChatGPT tokens.
      return { error: { code: -32601, message: `Unsupported server request: ${method}` } };
  }
}

interface Pending { resolve(value: any): void; reject(error: Error): void; timer?: NodeJS.Timeout; abort?: () => void; signal?: AbortSignal }

export class CodexAppServerClient {
  readonly #options: CodexAppServerClientOptions;
  readonly #spawn: SpawnFunction;
  readonly #pending = new Map<number, Pending>();
  readonly #listeners = new Set<(notification: JsonRpcNotification) => void>();
  readonly #exitListeners = new Set<(error: CodexAppServerError) => void>();
  #serverRequestHandler: ServerRequestHandler | undefined;
  #child: ChildProcessWithoutNullStreams | undefined;
  #ready: Promise<void> | undefined;
  #nextId = 1;
  #failures = 0;
  #notBefore = 0;
  #generation = 0;
  #stderrTail = '';
  #disposed = false;

  constructor(options: CodexAppServerClientOptions) {
    this.#options = options;
    this.#spawn = options.spawn ?? (nodeSpawn as unknown as SpawnFunction);
  }

  /** Incremented on every (re)spawn; callers key their thread map to it. */
  get generation(): number { return this.#generation; }
  get stderrTail(): string { return this.#stderrTail; }
  onNotification(listener: (notification: JsonRpcNotification) => void): () => void {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }
  onExit(listener: (error: CodexAppServerError) => void): () => void {
    this.#exitListeners.add(listener);
    return () => { this.#exitListeners.delete(listener); };
  }
  /** Claims selected server requests (dynamic tool calls); everything unclaimed is refused. */
  setServerRequestHandler(handler: ServerRequestHandler | undefined): void { this.#serverRequestHandler = handler; }
  /** Answers a claimed server request. Silently ignored when the process is gone. */
  respond(id: number | string, reply: { result: unknown } | { error: { code: number; message: string } }): void {
    try { this.#write({ id, ...reply }); } catch { /* child gone */ }
  }
  markHealthy(): void { this.#failures = 0; }

  async ensureStarted(signal?: AbortSignal): Promise<void> {
    if (this.#disposed) throw new CodexAppServerError('process-exited', 'Codex app-server client is disposed');
    if (!this.#ready) {
      const wait = Math.max(0, this.#notBefore - Date.now());
      this.#ready = (async () => {
        if (wait > 0) await delay(wait, signal);
        await this.#start();
      })();
      this.#ready.catch(() => { this.#ready = undefined; });
    }
    await this.#ready;
  }

  async #start(): Promise<void> {
    const { command, args, env, cwd } = this.#options;
    let child: ChildProcessWithoutNullStreams;
    try {
      child = this.#spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], env: env ?? process.env, ...(cwd ? { cwd } : {}) });
    } catch (error) {
      this.#recordFailure();
      throw new CodexAppServerError('spawn-failed', `Cannot start "${command}": ${(error as Error).message}`);
    }
    this.#child = child;
    this.#generation += 1;
    this.#stderrTail = '';
    const spawned = new Promise<void>((resolve, reject) => {
      child.once('spawn', () => resolve());
      child.once('error', error => reject(new CodexAppServerError('spawn-failed', `Cannot start "${command}": ${error.message}`)));
    });
    child.stderr.on('data', (chunk: Buffer) => { this.#stderrTail = (this.#stderrTail + chunk.toString('utf8')).slice(-2000); });
    const lines = createInterface({ input: child.stdout });
    lines.on('line', line => this.#onLine(line));
    child.once('exit', (code, signal) => {
      lines.close();
      if (this.#child === child) { this.#child = undefined; this.#ready = undefined; }
      const error = new CodexAppServerError('process-exited', `Codex app-server exited (${signal ?? code ?? 'unknown'})`);
      this.#recordFailure();
      this.#failAll(error);
      for (const listener of [...this.#exitListeners]) listener(error);
    });
    child.stdin.on('error', () => undefined);
    try {
      await spawned;
      await this.#send('initialize', { clientInfo: this.#options.clientInfo, ...(this.#options.experimentalApi ? { capabilities: { experimentalApi: true } } : {}) }, undefined, true);
      this.#write({ method: 'initialized' });
    } catch (error) {
      child.kill();
      this.#ready = undefined;
      throw error;
    }
  }

  #recordFailure(): void {
    this.#failures += 1;
    const base = this.#options.baseBackoffMs ?? 500;
    this.#notBefore = Date.now() + Math.min(this.#options.maxBackoffMs ?? 30_000, base * 2 ** (this.#failures - 1));
  }

  #failAll(error: Error): void {
    for (const [id, pending] of this.#pending) { this.#settle(id, pending); pending.reject(error); }
  }
  #settle(id: number, pending: Pending): void {
    this.#pending.delete(id);
    if (pending.timer) clearTimeout(pending.timer);
    if (pending.abort) pending.signal?.removeEventListener('abort', pending.abort);
  }

  #write(message: Record<string, unknown>): void {
    const child = this.#child;
    if (!child || child.stdin.destroyed) throw new CodexAppServerError('process-exited', 'Codex app-server is not running');
    child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  #onLine(line: string): void {
    if (!line.trim()) return;
    let message: any;
    try { message = JSON.parse(line); } catch { return; }
    if (!message || typeof message !== 'object') return;
    const hasId = message.id !== undefined && message.id !== null;
    if (hasId && typeof message.method === 'string') {
      let claimed = false;
      if (message.method === 'item/tool/call' && this.#serverRequestHandler) {
        try { claimed = this.#serverRequestHandler({ id: message.id, method: message.method, params: message.params }); } catch { claimed = false; }
      }
      if (claimed) return;
      // Server → client request: answer with a refusal; never grant anything.
      const reply = denyServerRequest(message.method);
      try { this.#write({ id: message.id, ...reply }); } catch { /* child gone */ }
      return;
    }
    if (hasId) {
      const pending = this.#pending.get(message.id);
      if (!pending) return;
      this.#settle(message.id, pending);
      if (message.error) pending.reject(new CodexAppServerError('rpc-error', String(message.error.message ?? 'rpc error'), typeof message.error.code === 'number' ? message.error.code : undefined));
      else pending.resolve(message.result);
      return;
    }
    if (typeof message.method === 'string') {
      for (const listener of [...this.#listeners]) {
        try { listener({ method: message.method, params: message.params }); } catch { /* listener errors never break the reader */ }
      }
    }
  }

  async request<T = any>(method: string, params: unknown, signal?: AbortSignal): Promise<T> {
    await this.ensureStarted(signal);
    return this.#send(method, params, signal, false);
  }

  #send<T>(method: string, params: unknown, signal: AbortSignal | undefined, handshake: boolean): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) return reject(new CodexAppServerError('aborted', 'Request aborted'));
      const id = this.#nextId++;
      const pending: Pending = { resolve, reject, ...(signal ? { signal } : {}) };
      const timeoutMs = this.#options.requestTimeoutMs ?? 30_000;
      if (timeoutMs > 0) pending.timer = setTimeout(() => {
        this.#settle(id, pending);
        reject(new CodexAppServerError('request-timeout', `Codex app-server request timed out: ${method}`));
      }, timeoutMs);
      if (signal) {
        pending.abort = () => { this.#settle(id, pending); reject(new CodexAppServerError('aborted', 'Request aborted')); };
        signal.addEventListener('abort', pending.abort, { once: true });
      }
      this.#pending.set(id, pending);
      try { this.#write({ id, method, params }); }
      catch (error) { this.#settle(id, pending); reject(error as Error); }
      void handshake;
    });
  }

  dispose(): void {
    this.#disposed = true;
    this.#failAll(new CodexAppServerError('process-exited', 'Codex app-server client disposed'));
    this.#child?.kill();
    this.#child = undefined;
    this.#ready = undefined;
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new CodexAppServerError('aborted', 'Aborted'));
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); reject(new CodexAppServerError('aborted', 'Aborted')); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
