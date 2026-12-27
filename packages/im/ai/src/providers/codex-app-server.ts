import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { ls, LiteSchemaError } from './lite-schema.js';
import { toolJsonSchema } from '../llm/protocols/shared.js';
import { defineProvider, type ProviderCreateExecutionOptions, type ProviderExecution, type ProviderSchema } from '../provider/driver.js';
import type { LanguageRequest, ModelDefinition, ProviderService } from '../provider/types.js';
import type { AssistantMessage, AgentMessage } from '../llm/types/agent-message.js';
import type { MediaContentBlock } from '../llm/types/content-block.js';
import type { AssistantStreamEvent } from '../llm/llm-api-runtime.js';
import { ProviderResponseError } from '../llm/provider-error-facts.js';
import type { ProviderErrorClassification } from '../llm/provider-resilience.js';
import { declaredModels, modelContracts } from './api-key.js';
import { providerSchema, sdkProfileSchema, type StandardModelParameters } from './schema.js';
import { ProviderProtocolError } from './errors.js';
import { CodexAppServerClient, CodexAppServerError, type SpawnFunction, type JsonRpcNotification } from './codex-app-server-client.js';
import { CODEX_APP_SERVER_NOTICE } from './support.js';

const require = createRequire(import.meta.url);
const version = (require('../../package.json') as { version: string }).version;

const protocols = [{ name: 'codex-app-server', kind: 'language' }] as const;
const API = 'codex-app-server';

/** Features switched off on the spawned CLI so it behaves as a plain chat model (no shell, plugins, hooks, browser…). */
export const CODEX_APP_SERVER_DEFAULT_DISABLED_FEATURES = Object.freeze([
  'shell_tool', 'apps', 'plugins', 'hooks', 'browser_use', 'browser_use_external', 'browser_use_full_cdp_access',
  'computer_use', 'in_app_browser', 'image_generation', 'memories', 'multi_agent', 'goals',
]);

export interface CodexAppServerServiceOptions {
  readonly command: string;
  readonly args?: readonly string[];
  readonly disabledFeatures: readonly string[];
  readonly modelProvider: string;
  readonly maxConcurrency: number;
  readonly workdir?: string;
  readonly maxSessions: number;
  readonly tools: boolean;
  readonly toolResultTimeoutMs: number;
}
const boundedString = (min: number, max: number, trim = false) =>
  (trim ? ls.string().trim() : ls.string()).transform(value => {
    if (value.length < min || value.length > max) throw new LiteSchemaError(`Expected string length ${min}..${max}`);
    return value;
  });
const serviceShape = ls.strictObject({
  command: boundedString(1, 1024, true).default('codex')
    .describe('Official Codex CLI executable (default: `codex` from PATH). Log in once with `codex login`; zhin never reads its tokens.'),
  args: ls.array(boundedString(0, 1024)).transform(values => {
    if (values.length > 32) throw new LiteSchemaError('Too many args');
    return values;
  }).optional().describe('Extra arguments inserted before `app-server` (e.g. ["-c", "model_reasoning_effort=\\"low\\""]).'),
  disabledFeatures: ls.array(ls.string().regex(/^[a-z0-9_]{1,64}$/u)).transform(values => {
    if (values.length > 64) throw new LiteSchemaError('Too many disabledFeatures');
    return values;
  }).default([...CODEX_APP_SERVER_DEFAULT_DISABLED_FEATURES])
    .describe('Codex features disabled for this chat-only backend.'),
  modelProvider: boundedString(1, 64, true).default('openai').describe('Codex model provider id; `openai` uses the CLI\'s own ChatGPT login.'),
  maxConcurrency: ls.number().int().positive().max(8).default(2).describe('Concurrent turns on the shared app-server process.'),
  workdir: boundedString(1, 4096).optional().describe('Working directory for Codex; default is a fresh empty temp directory.'),
  maxSessions: ls.number().int().positive().max(10_000).default(200).describe('Conversation threads kept in memory.'),
  tools: ls.boolean().default(true).describe('Expose zhin tools to Codex as dynamic tools (experimental app-server API); zhin\'s agent loop executes them. Needs a session key; false = chat only.'),
  toolResultTimeoutMs: ls.number().int().positive().max(3_600_000).transform(value => {
    if (value < 1000) throw new LiteSchemaError('toolResultTimeoutMs must be >= 1000');
    return value;
  }).default(600_000).describe('How long a Codex turn is held open while zhin runs the requested tools (includes high-risk confirmations).'),
});
const serviceSchema: ProviderSchema<CodexAppServerServiceOptions> = providerSchema(serviceShape);

/** Same Profile controls as the other Codex product (no sampling parameters); firstChunkTimeoutMs and chunkTimeoutMs guard against stalled Codex turns. */
type CodexParameters = Omit<StandardModelParameters, 'temperature' | 'maxOutputTokens' | 'imageGeneration' | 'safetySettings'>;
function profileSchema({ model }: Readonly<{ service: ProviderService<CodexAppServerServiceOptions>; model: ModelDefinition }>): ProviderSchema<CodexParameters> {
  if (model.protocol !== protocols[0].name || model.kinds.length !== 1 || model.kinds[0] !== 'language') throw new Error('Invalid Profile protocol');
  const schema = sdkProfileSchema({ family: 'openai', model, codex: true });
  return { ...schema, parse(input: unknown) { try { return schema.parse(input); } catch { throw new ProviderProtocolError('unsupported-parameter'); } } };
}

/** Test seam: replaces process spawning and timing. Never configured by users; passed explicitly, never held as module state. */
export interface CodexAppServerTestHooks { readonly spawn?: SpawnFunction; readonly baseBackoffMs?: number; readonly requestTimeoutMs?: number }

const NO_TOOLS_NOTE = 'You are used as a plain chat model. No tools, shell, files or network are available; answer in text only.';
const LOGIN_MESSAGE = 'Codex CLI is not logged in. The owner must run `codex login` (ChatGPT account) on the machine running zhin.';
const TOOLS_NOTE = 'You are a chat assistant. Use only the functions provided to you when you need data or actions; shell, files and network are not available.';
const DEFAULT_TURN_TIMEOUT_MS = 180_000;
const TOOL_CALL_GRACE_MS = 60;

/** Provider failure carrying a precise owner-facing message while keeping the standard classification (fallback keeps working). */
export class CodexAppServerFailure extends ProviderResponseError {
  constructor(classification: ProviderErrorClassification, message: string) {
    super(classification);
    this.message = message;
    this.name = 'CodexAppServerFailure';
  }
}

export function classifyTurnError(error: { message?: string; codexErrorInfo?: unknown } | null | undefined): CodexAppServerFailure {
  const info = error?.codexErrorInfo;
  const key = typeof info === 'string' ? info : info && typeof info === 'object' ? Object.keys(info)[0] : undefined;
  const text = error?.message ?? 'Codex turn failed';
  const status = info && typeof info === 'object' ? (info as any)[key!]?.httpStatusCode ?? undefined : undefined;
  const withStatus = typeof status === 'number' ? { status } : {};
  switch (key) {
    case 'usageLimitExceeded':
      return new CodexAppServerFailure({ kind: 'quota_exhausted', retryable: false, ...withStatus }, `ChatGPT Codex usage limit reached: ${text}`);
    case 'unauthorized':
      return new CodexAppServerFailure({ kind: 'auth', retryable: false, credential: true, ...withStatus }, LOGIN_MESSAGE);
    case 'serverOverloaded':
      return new CodexAppServerFailure({ kind: 'server', retryable: true, ...withStatus }, text);
    case 'internalServerError':
      return new CodexAppServerFailure({ kind: 'server', retryable: true, ...withStatus }, text);
    case 'contextWindowExceeded':
      return new CodexAppServerFailure({ kind: 'context_overflow', retryable: false, ...withStatus }, text);
    case 'badRequest':
      return new CodexAppServerFailure({ kind: 'bad_request', retryable: false, ...withStatus }, text);
    case 'httpConnectionFailed': case 'responseStreamConnectionFailed': case 'responseStreamDisconnected': case 'responseTooManyFailedAttempts':
      return new CodexAppServerFailure({ kind: 'network', retryable: true, ...withStatus }, text);
    default:
      if (/log ?in|sign ?in|not authenticated|unauthori[sz]ed/iu.test(text))
        return new CodexAppServerFailure({ kind: 'auth', retryable: false, credential: true }, LOGIN_MESSAGE);
      return new CodexAppServerFailure({ kind: 'unknown', retryable: false }, text);
  }
}

function mapClientError(error: unknown): unknown {
  if (!(error instanceof CodexAppServerError)) return error;
  if (error.code === 'spawn-failed') return new CodexAppServerFailure({ kind: 'unknown', retryable: false, unsent: true }, `${error.message}. Install the official Codex CLI and make \`command\` point to it.`);
  if (error.code === 'process-exited') return new CodexAppServerFailure({ kind: 'network', retryable: true }, error.message);
  if (error.code === 'request-timeout') return new CodexAppServerFailure({ kind: 'timeout', retryable: true }, error.message);
  if (error.code === 'aborted') return new CodexAppServerFailure({ kind: 'aborted', retryable: false }, error.message);
  return new CodexAppServerFailure({ kind: 'unknown', retryable: false }, error.message);
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  const makeError = () => {
    const isTimeout = signal.reason instanceof Error && signal.reason.name === 'TimeoutError';
    return new CodexAppServerError(isTimeout ? 'request-timeout' : 'aborted', isTimeout ? 'Codex turn start timed out' : 'Request aborted');
  };
  if (signal.aborted) return Promise.reject(makeError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(makeError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      value => { signal.removeEventListener('abort', onAbort); resolve(value); },
      error => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

interface ToolCallRequest { rpcId: number | string; callId: string; tool: string; args: unknown }
interface ActiveTurn {
  key: string | undefined; threadId: string; turnId?: string; generation: number; systemHash: string;
  names: Map<string, string>; request: LanguageRequest; onDelta: (text: string) => void; segmentStarted: boolean;
  answer: string; completedText: string; usage?: any; failure?: unknown; status?: string;
  calls: ToolCallRequest[]; yielded: Map<string, ToolCallRequest>;
  interrupted?: boolean; onActivity?: (() => void) | undefined;
  change?: (() => void) | undefined; hold?: NodeJS.Timeout; stop: () => void;
}
interface SessionEntry { threadId: string; generation: number; systemHash: string; sentCount: number; model: string }

class Semaphore {
  #free: number; readonly #waiters: Array<() => void> = [];
  constructor(size: number) { this.#free = size; }
  async acquire(signal: AbortSignal): Promise<() => void> {
    if (this.#free > 0) { this.#free -= 1; return () => this.#release(); }
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => { const i = this.#waiters.indexOf(grant); if (i >= 0) this.#waiters.splice(i, 1); reject(signal.reason ?? new Error('aborted')); };
      const grant = () => { signal.removeEventListener('abort', onAbort); resolve(); };
      this.#waiters.push(grant);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    return () => this.#release();
  }
  #release(): void { const next = this.#waiters.shift(); if (next) next(); else this.#free += 1; }
}

function textOf(message: AgentMessage): string {
  const content = (message as { content?: unknown }).content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((block: any) => block?.type === 'text' && typeof block.text === 'string').map((block: any) => block.text).join('\n');
}

function splitSystem(context: LanguageRequest['context']): { stable: string; volatile: string } {
  const at = context.systemPromptCacheBreakpoint;
  return at !== undefined && at >= 0 && at <= context.systemPrompt.length
    ? { stable: context.systemPrompt.slice(0, at), volatile: context.systemPrompt.slice(at) }
    : { stable: context.systemPrompt, volatile: '' };
}

function renderHistory(messages: readonly AgentMessage[]): string {
  const lines: string[] = [];
  for (const message of messages) {
    if (message.role === 'user') lines.push(`User: ${textOf(message)}`);
    else if (message.role === 'assistant') {
      const text = textOf(message);
      if (text) lines.push(`Assistant: ${text}`);
      for (const block of ((message as { content?: unknown }).content as any[] | undefined) ?? [])
        if (block?.type === 'toolCall') lines.push(`Assistant called tool ${block.name}(${JSON.stringify(block.arguments ?? {})})`);
    } else if (message.role === 'toolResult') lines.push(`Tool ${(message as { toolName?: string }).toolName ?? ''} result${(message as { isError?: boolean }).isError ? ' (error)' : ''}: ${textOf(message)}`);
  }
  return lines.join('\n');
}

const IMAGE_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

export function createCodexAppServerExecution(
  input: ProviderCreateExecutionOptions<CodexAppServerServiceOptions, CodexParameters>,
  hooks?: CodexAppServerTestHooks,
): ProviderExecution {
  const service = input.binding.service.options;
  const model = input.binding.model;
  const parameters = input.binding.profile.parameters;
  const args = [
    ...(service.args ?? []), '-c', `model_provider=${JSON.stringify(service.modelProvider)}`,
    ...service.disabledFeatures.flatMap(feature => ['--disable', feature]),
    'app-server', '--listen', 'stdio://',
  ];
  let scratch: Promise<string> | undefined;
  const cwd = (): Promise<string> => service.workdir ? Promise.resolve(service.workdir) : (scratch ??= mkdtemp(join(tmpdir(), 'zhin-codex-')));
  const client = new CodexAppServerClient({
    command: service.command, args, clientInfo: { name: 'zhin', title: 'zhin', version }, experimentalApi: service.tools,
    ...(hooks?.spawn ? { spawn: hooks.spawn } : {}),
    ...(hooks?.baseBackoffMs !== undefined ? { baseBackoffMs: hooks.baseBackoffMs } : {}),
    ...(hooks?.requestTimeoutMs !== undefined ? { requestTimeoutMs: hooks.requestTimeoutMs } : {}),
  });
  const semaphore = new Semaphore(service.maxConcurrency);
  const sessions = new Map<string, SessionEntry>();
  const locks = new Map<string, Promise<void>>();
  let loginVerified = -1;

  const sessionKeyOf = (): string | undefined => {
    const key = input.context.sessionKey;
    return key ? createHash('sha256').update(JSON.stringify([
      input.context.rootId, input.context.ownerId, input.binding.account.id, input.binding.account.incarnation, key, input.context.epoch ?? null,
    ])).digest('hex') : undefined;
  };

  function remember(key: string, entry: SessionEntry): void {
    sessions.delete(key); sessions.set(key, entry);
    while (sessions.size > service.maxSessions) {
      const [oldest, value] = sessions.entries().next().value as [string, SessionEntry];
      sessions.delete(oldest);
      void client.request('thread/unsubscribe', { threadId: value.threadId }).catch(() => undefined);
    }
  }

  async function ensureLoggedIn(signal: AbortSignal): Promise<void> {
    await client.ensureStarted(signal);
    if (loginVerified === client.generation) return;
    const response = await client.request<{ account: { type: string } | null; requiresOpenaiAuth: boolean }>('account/read', { refreshToken: false }, signal);
    if (!response.account && response.requiresOpenaiAuth) throw new CodexAppServerFailure({ kind: 'auth', retryable: false, credential: true }, LOGIN_MESSAGE);
    loginVerified = client.generation;
  }

  async function userInputs(media: readonly MediaContentBlock[] | undefined, temporary: string[]): Promise<unknown[]> {
    const items: unknown[] = [];
    for (const block of media ?? []) {
      if (block.type !== 'image') throw new ProviderProtocolError('unsupported-parameter');
      if (!(model.input ?? ['text']).includes('image')) throw new ProviderProtocolError('unsupported-parameter');
      const ref = block.data.media;
      if (ref.kind === 'url') items.push({ type: 'image', url: ref.value });
      else if (ref.kind === 'path') items.push({ type: 'localImage', path: ref.value });
      else if (ref.kind === 'base64') {
        const extension = IMAGE_EXT[(ref.mime_type ?? 'image/png').toLowerCase()];
        if (!extension) throw new ProviderProtocolError('unsupported-parameter');
        const file = join(await cwd(), `input-${temporary.length}-${Date.now()}.${extension}`);
        await writeFile(file, Buffer.from(ref.value, 'base64'));
        temporary.push(file);
        items.push({ type: 'localImage', path: file });
      } else throw new ProviderProtocolError('unsupported-parameter');
    }
    return items;
  }

  /** Tool calls the model asked for (Codex dynamic tools) and a turn kept open while zhin's agent loop executes them. */
  function toolSpecs(tools: LanguageRequest['context']['tools']): { specs: Array<Record<string, unknown>>; names: Map<string, string>; hash: string } {
    const specs: Array<Record<string, unknown>> = [];
    const names = new Map<string, string>();
    for (const tool of tools ?? []) {
      let codexName = tool.name.replace(/[^a-zA-Z0-9_-]/gu, '_').slice(0, 64) || 'tool';
      for (let n = 2; names.has(codexName); n += 1) codexName = `${codexName.slice(0, 60)}_${n}`;
      names.set(codexName, tool.name);
      const inputSchema = toolJsonSchema(tool);
      specs.push({ type: 'function', name: codexName, description: tool.description, inputSchema });
    }
    const hash = createHash('sha256').update(JSON.stringify(specs)).digest('hex');
    return { specs, names, hash };
  }

  const activeByThread = new Map<string, ActiveTurn>();
  const held = new Map<string, ActiveTurn>();

  client.setServerRequestHandler(({ id, params }) => {
    const turn = activeByThread.get(params?.threadId);
    if (!turn || (turn.turnId && params.turnId && params.turnId !== turn.turnId)) return false;
    if (!turn.names.has(params.tool)) {
      client.respond(id, { result: { contentItems: [{ type: 'inputText', text: `Unknown tool: ${String(params.tool)}` }], success: false } });
      return true;
    }
    turn.calls.push({ rpcId: id, callId: String(params.callId), tool: turn.names.get(params.tool)!, args: params.arguments });
    turn.onActivity?.();
    turn.change?.();
    return true;
  });

  const failureReply = (text: string) => ({ result: { contentItems: [{ type: 'inputText', text }], success: false } });

  function interruptTurn(turn: ActiveTurn, turnId = turn.turnId): void {
    if (turn.interrupted || !turnId) return;
    turn.interrupted = true;
    void client.request('turn/interrupt', { threadId: turn.threadId, turnId }).catch(() => undefined);
  }

  /** Ends a turn for good: refuses its open tool calls, interrupts it if still running, drops its session state. */
  function discard(turn: ActiveTurn, reason: string): void {
    if (turn.hold) clearTimeout(turn.hold);
    turn.stop();
    for (const call of [...turn.yielded.values(), ...turn.calls]) client.respond(call.rpcId, failureReply(reason));
    turn.yielded.clear(); turn.calls.length = 0;
    if (!turn.status) interruptTurn(turn);
    if (turn.key) { held.delete(turn.key); sessions.delete(turn.key); }
  }

  function attach(turn: ActiveTurn): void {
    activeByThread.set(turn.threadId, turn);
    const stopNotifications = client.onNotification((n: JsonRpcNotification) => {
      const p = n.params;
      if (!p || p.threadId !== turn.threadId) return;
      if (n.method === 'turn/started') { turn.turnId ??= p.turn?.id; return; }
      if (turn.turnId && p.turnId && p.turnId !== turn.turnId) return;
      const request = turn.request;
      if (n.method.startsWith('item/')) {
        if (!turn.segmentStarted) { turn.segmentStarted = true; try { request.options?.onResponseStart?.(); } catch { /* observer */ } }
        turn.onActivity?.();
      }
      if (n.method === 'item/agentMessage/delta' && typeof p.delta === 'string') {
        turn.answer += p.delta;
        try { request.options?.onTextDelta?.(p.delta); } catch (error) { turn.failure = error; turn.status = 'interrupted'; turn.change?.(); return; }
        turn.onDelta(p.delta);
      } else if (n.method === 'item/completed' && p.item?.type === 'agentMessage' && typeof p.item.text === 'string') turn.completedText += p.item.text;
      else if (n.method === 'thread/tokenUsage/updated') turn.usage = p.tokenUsage?.last;
      else if (n.method === 'error' && p.willRetry === false) turn.failure = classifyTurnError(p.error);
      else if (n.method === 'turn/completed') {
        if (p.turn?.status === 'failed') turn.failure ??= classifyTurnError(p.turn.error);
        turn.status = p.turn?.status ?? 'completed';
      } else return;
      turn.change?.();
    });
    const stopExit = client.onExit(error => { turn.failure ??= mapClientError(error); turn.status = 'failed'; turn.change?.(); });
    turn.stop = () => { stopNotifications(); stopExit(); activeByThread.delete(turn.threadId); };
  }

  /** Resolves when the turn finished or asked for tools; the segment signal and stall timeouts interrupt it. */
  async function awaitOutcome(
    turn: ActiveTurn,
    segmentSignal: AbortSignal,
    stall: Readonly<{ firstChunkMs?: number; chunkMs?: number }> = {},
  ): Promise<'done' | 'tools'> {
    let stallTimer: NodeJS.Timeout | undefined;
    const clearStall = (): void => { if (stallTimer) { clearTimeout(stallTimer); stallTimer = undefined; } };
    const armStall = (ms: number, message: string): void => {
      clearStall();
      stallTimer = setTimeout(() => {
        if (turn.status) return;
        turn.failure ??= new CodexAppServerFailure({ kind: 'timeout', retryable: true }, message);
        interruptTurn(turn);
        turn.status = 'interrupted';
        turn.change?.();
      }, ms);
    };
    const abort = (): void => {
      clearStall();
      turn.failure ??= segmentSignal.reason instanceof Error && segmentSignal.reason.name === 'TimeoutError'
        ? new CodexAppServerFailure({ kind: 'timeout', retryable: true }, 'Codex turn timed out')
        : new CodexAppServerFailure({ kind: 'aborted', retryable: false }, 'Codex turn aborted');
      interruptTurn(turn);
      turn.status = 'interrupted';
      turn.change?.();
    };
    segmentSignal.addEventListener('abort', abort, { once: true });
    if (segmentSignal.aborted) abort();
    else {
      const activitySeen = turn.segmentStarted || turn.calls.length > 0;
      if (!activitySeen && stall.firstChunkMs) armStall(stall.firstChunkMs, 'Codex turn timed out waiting for first chunk');
      else if (activitySeen && stall.chunkMs) armStall(stall.chunkMs, 'Codex turn timed out waiting for next chunk');
      turn.onActivity = () => {
        clearStall();
        if (!turn.status && stall.chunkMs) armStall(stall.chunkMs, 'Codex turn timed out waiting for next chunk');
      };
    }
    try {
      let grace = false;
      for (;;) {
        if (turn.status) return 'done';
        if (turn.calls.length) {
          if (grace) return 'tools';
          grace = true; // parallel calls usually arrive back to back
          await new Promise<void>(resolve => { const timer = setTimeout(resolve, TOOL_CALL_GRACE_MS); turn.change = () => { clearTimeout(timer); resolve(); }; });
          continue;
        }
        await new Promise<void>(resolve => { turn.change = resolve; });
      }
    } finally { clearStall(); turn.onActivity = undefined; segmentSignal.removeEventListener('abort', abort); turn.change = undefined; }
  }

  function toolOutput(message: AgentMessage | undefined): { contentItems: unknown[]; success: boolean } {
    if (!message) return { contentItems: [{ type: 'inputText', text: 'No result was produced for this tool call.' }], success: false };
    const items: unknown[] = [];
    for (const block of ((message as { content?: unknown }).content as any[] | undefined) ?? []) {
      if (block?.type === 'text' && typeof block.text === 'string') items.push({ type: 'inputText', text: block.text });
      else if (block?.type === 'image') {
        const ref = block.data?.media;
        if (ref?.kind === 'url') items.push({ type: 'inputImage', imageUrl: ref.value });
        else if (ref?.kind === 'base64') items.push({ type: 'inputImage', imageUrl: `data:${ref.mime_type ?? 'image/png'};base64,${ref.value}` });
        else items.push({ type: 'inputText', text: '[image omitted]' });
      } else if (block?.type === 'audio' || block?.type === 'video' || block?.type === 'file') items.push({ type: 'inputText', text: `[${block.type} omitted]` });
    }
    if (items.length === 0) items.push({ type: 'inputText', text: '' });
    return { contentItems: items, success: (message as { isError?: boolean }).isError !== true };
  }

  /** One request from zhin's loop: starts a Codex turn or resumes the one held open for tool results. */
  async function runTurn(request: LanguageRequest, signal: AbortSignal, onDelta: (text: string) => void): Promise<AssistantMessage> {
    const { context } = request;
    const key = sessionKeyOf();
    const { stable, volatile } = splitSystem(context);
    const tools = service.tools && key ? toolSpecs(request.options?.toolChoice === 'none' ? undefined : context.tools) : undefined;
    const withTools = !!tools && tools.specs.length > 0;
    const systemHash = createHash('sha256').update(`${model.id}\n${stable}\n${withTools ? tools!.hash : ''}`).digest('hex');
    const messages = context.messages;
    let lastUser = -1;
    for (let i = messages.length - 1; i >= 0; i -= 1) if (messages[i]!.role === 'user') { lastUser = i; break; }
    if (lastUser < 0) throw new ProviderProtocolError('invalid-response');
    let lastAssistant = -1;
    for (let i = messages.length - 1; i >= 0; i -= 1) if (messages[i]!.role === 'assistant') { lastAssistant = i; break; }
    const tail = lastAssistant >= 0 ? messages.slice(lastAssistant + 1) : [];

    const release = await semaphore.acquire(signal);
    // Turns of one conversation are serialized: a Codex thread runs one turn at a time.
    const gate = key ? locks.get(key) ?? Promise.resolve() : Promise.resolve();
    let done!: () => void;
    const mine = new Promise<void>(resolve => { done = resolve; });
    const chain = gate.then(() => mine);
    if (key) locks.set(key, chain);
    const temporary: string[] = [];
    let turn: ActiveTurn | undefined;
    try {
      await gate;
      signal.throwIfAborted();
      await ensureLoggedIn(signal);

      const heldTurn = key ? held.get(key) : undefined;
      if (heldTurn) {
        if (key) held.delete(key);
        if (heldTurn.hold) clearTimeout(heldTurn.hold);
        const resumable = heldTurn.generation === client.generation && heldTurn.systemHash === systemHash && !heldTurn.status
          && tail.length > 0 && tail.every(m => m.role === 'toolResult')
          && [...heldTurn.yielded.keys()].every(id => tail.some(m => (m as { toolCallId?: string }).toolCallId === id));
        if (resumable) {
          turn = heldTurn;
          for (const [id, call] of heldTurn.yielded) {
            client.respond(call.rpcId, { result: toolOutput(tail.find(m => (m as { toolCallId?: string }).toolCallId === id)) });
          }
          heldTurn.yielded.clear();
          heldTurn.request = request; heldTurn.onDelta = onDelta; heldTurn.segmentStarted = false;
        } else discard(heldTurn, 'The conversation moved on; this tool call was cancelled.');
      }

      if (!turn) {
        const entry = key ? sessions.get(key) : undefined;
        const reusable = entry && entry.generation === client.generation && entry.systemHash === systemHash
          && entry.sentCount <= lastUser && entry.model === model.id;
        const workdir = await cwd();
        let threadId: string;
        let fresh = false;
        if (reusable && entry) threadId = entry.threadId;
        else {
          const started = await client.request<{ thread: { id: string } }>('thread/start', {
            model: model.id, modelProvider: service.modelProvider, cwd: workdir,
            approvalPolicy: 'never', sandbox: 'read-only', ephemeral: true, serviceName: 'zhin',
            baseInstructions: stable, developerInstructions: withTools ? TOOLS_NOTE : NO_TOOLS_NOTE,
            ...(withTools ? { dynamicTools: tools!.specs } : {}),
          }, signal);
          threadId = started.thread.id;
          fresh = true;
        }
        const from = fresh ? 0 : entry!.sentCount;
        const freshHistory = fresh ? renderHistory(messages.slice(0, lastUser)) : '';
        const incremental = fresh ? '' : renderHistory(messages.slice(from, lastUser));
        const activity = renderHistory(messages.slice(lastUser + 1));
        const lead = [volatile.trim() ? `[context]\n${volatile.trim()}\n[/context]` : '',
          freshHistory ? `[conversation so far]\n${freshHistory}\n[/conversation so far]` : '',
          incremental].filter(Boolean).join('\n\n');
        const userMessage = messages[lastUser]!;
        const text = [lead, textOf(userMessage),
          activity ? `[tool activity for the message above]\n${activity}\n[/tool activity]\nContinue answering using these results.` : ''].filter(Boolean).join('\n\n');
        const inputItems = [{ type: 'text', text, text_elements: [] }, ...await userInputs((userMessage as { media?: MediaContentBlock[] }).media, temporary)];
        turn = {
          key, threadId, generation: client.generation, systemHash, names: tools?.names ?? new Map(), request, onDelta, segmentStarted: false,
          answer: '', completedText: '', calls: [], yielded: new Map(), stop: () => undefined,
        };
        attach(turn);
        const startTimeoutMs = parameters.requestTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
        const startSignal = startTimeoutMs > 0 ? AbortSignal.any([signal, AbortSignal.timeout(startTimeoutMs)]) : signal;
        const startRequest = client.request<{ turn: { id: string } }>('turn/start', {
          threadId, input: inputItems, approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false }, model: model.id,
          ...(parameters.thinkingLevel && parameters.thinkingLevel !== 'off' ? { effort: parameters.thinkingLevel } : {}),
          ...(request.options?.outputSchema ? { outputSchema: request.options.outputSchema } : {}),
        });
        try {
          const response = await raceAbort(startRequest, startSignal);
          turn.turnId ??= response.turn.id;
        } catch (error) {
          const failedTurn = turn;
          discard(failedTurn, 'turn failed to start');
          startRequest.then(
            res => { if (!failedTurn.status) interruptTurn(failedTurn, res?.turn?.id ?? failedTurn.turnId); },
            () => undefined,
          );
          throw mapClientError(error);
        }
      }

      const timeoutMs = parameters.requestTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
      const segmentSignal = timeoutMs > 0 ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : signal;
      const stall = {
        ...(parameters.firstChunkTimeoutMs && parameters.firstChunkTimeoutMs > 0 ? { firstChunkMs: parameters.firstChunkTimeoutMs } : {}),
        ...(parameters.chunkTimeoutMs && parameters.chunkTimeoutMs > 0 ? { chunkMs: parameters.chunkTimeoutMs } : {}),
      };
      const outcome = await awaitOutcome(turn, segmentSignal, stall);

      if (outcome === 'tools') {
        const calls = turn.calls.splice(0);
        for (const call of calls) turn.yielded.set(call.callId, call);
        const text = turn.answer; turn.answer = ''; turn.completedText = '';
        const usage = turn.usage; turn.usage = undefined;
        const message = assistantMessage(text, usage);
        if (!text) message.content.length = 0;
        message.content.push(...calls.map(call => ({ type: 'toolCall' as const, id: call.callId, name: call.tool, arguments: (call.args && typeof call.args === 'object' && !Array.isArray(call.args) ? call.args : {}) as Record<string, unknown> })));
        message.stopReason = 'toolCalls';
        const returned = turn;
        turn = undefined;
        if (key) {
          held.set(key, returned);
          returned.hold = setTimeout(() => discard(returned, 'Timed out waiting for the tool result.'), service.toolResultTimeoutMs);
          returned.hold.unref?.();
        } else discard(returned, 'No session key: tool results cannot be returned.');
        return message;
      }

      const finished = turn; turn = undefined;
      finished.stop();
      if (finished.failure) { if (key) sessions.delete(key); throw finished.failure; }
      if (finished.status !== 'completed') { if (key) sessions.delete(key); throw new CodexAppServerFailure({ kind: 'aborted', retryable: false }, `Codex turn ${finished.status}`); }
      const finalText = finished.answer || finished.completedText;
      if (!finalText.trim()) { if (key) sessions.delete(key); throw new CodexAppServerFailure({ kind: 'empty_response', retryable: true }, 'Codex returned no text'); }
      client.markHealthy();
      if (key) remember(key, { threadId: finished.threadId, generation: client.generation, systemHash, sentCount: messages.length + 1, model: model.id });
      else void client.request('thread/unsubscribe', { threadId: finished.threadId }).catch(() => undefined);
      return assistantMessage(finalText, finished.usage);
    } catch (error) {
      if (turn) discard(turn, 'Codex request failed.');
      throw error;
    } finally {
      done();
      if (key && locks.get(key) === chain) locks.delete(key);
      release();
      for (const file of temporary) void rm(file, { force: true });
    }
  }

  function assistantMessage(text: string, usage: any): AssistantMessage {
    const cached = usage?.cachedInputTokens ?? 0;
    const inputTokens = usage?.inputTokens ?? 0;
    return {
      role: 'assistant', timestamp: Date.now(), api: API, provider: input.binding.service.id, model: model.id,
      content: [{ type: 'text', text }], stopReason: 'stop',
      usage: {
        ...(usage ? { reported: { input: true, output: true, totalTokens: true, cacheRead: true, reasoning: true } } : {}),
        input: Math.max(0, inputTokens - cached), output: usage?.outputTokens ?? 0, cacheRead: cached, cacheWrite: usage?.cacheWriteInputTokens ?? 0,
        totalTokens: usage?.totalTokens ?? 0, ...(usage?.reasoningOutputTokens ? { reasoning: usage.reasoningOutputTokens } : {}),
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
  }

  const callSignal = (signal: AbortSignal): AbortSignal => AbortSignal.any([input.signal, signal]);
  return {
    language: {
      async generate({ request, signal }) {
        try { return await runTurn(request, callSignal(signal), () => undefined); } catch (error) { throw mapClientError(error); }
      },
      async stream({ request, signal }) {
        const queue: AssistantStreamEvent[] = [];
        let wake: (() => void) | undefined;
        let ended = false;
        const push = (event: AssistantStreamEvent): void => { queue.push(event); wake?.(); };
        runTurn(request, callSignal(signal), text => push({ type: 'text_delta', text }))
          .then(message => push({ type: 'done', message }), error => push({ type: 'error', error: mapClientError(error) as Error }))
          .finally(() => { ended = true; wake?.(); });
        async function* events(): AsyncGenerator<AssistantStreamEvent> {
          for (;;) {
            while (queue.length) {
              const event = queue.shift()!;
              if (event.type === 'error') throw event.error;
              yield event;
              if (event.type === 'done') return;
            }
            if (ended) return;
            await new Promise<void>(resolve => { wake = resolve; });
          }
        }
        return events();
      },
    },
    dispose() {
      for (const turn of [...held.values()]) discard(turn, 'Provider disposed.');
      client.dispose();
      sessions.clear();
      if (scratch) void scratch.then(dir => rm(dir, { recursive: true, force: true }));
    },
  };
}

/** Catalog from the CLI's own `model/list`; a short-lived app-server process, no credentials handled here. */
async function discoverCodexModels(service: ProviderService<CodexAppServerServiceOptions>, signal: AbortSignal, hooks?: CodexAppServerTestHooks) {
  const options = service.options;
  const client = new CodexAppServerClient({
    command: options.command, clientInfo: { name: 'zhin', title: 'zhin', version },
    args: [...(options.args ?? []), '-c', `model_provider=${JSON.stringify(options.modelProvider)}`, 'app-server', '--listen', 'stdio://'],
    ...(hooks?.spawn ? { spawn: hooks.spawn } : {}), requestTimeoutMs: hooks?.requestTimeoutMs ?? 30_000,
  });
  try {
    const out: Array<{ id: string; label?: string }> = [];
    let cursor: string | null | undefined;
    do {
      const page = await client.request<{ data: Array<{ id: string; model: string; displayName?: string; hidden?: boolean }>; nextCursor?: string | null }>('model/list', { ...(cursor ? { cursor } : {}), limit: 100 }, signal);
      for (const item of page.data) if (!item.hidden) out.push({ id: item.model || item.id, ...(item.displayName ? { label: item.displayName } : {}) });
      cursor = page.nextCursor;
    } while (cursor);
    return out;
  } catch (error) { throw mapClientError(error); } finally { client.dispose(); }
}

/** The provider; `hooks` is the test seam (spawning and timing), left out everywhere else. */
export function createCodexAppServerProvider(hooks?: CodexAppServerTestHooks) {
  return defineProvider({
    id: 'codex-app-server', label: 'Codex CLI (app-server)', contractVersion: '1',
    support: { status: 'standard', notice: CODEX_APP_SERVER_NOTICE },
    identity: service => ({ product: 'codex-app-server', command: service.options.command, modelProvider: service.options.modelProvider }),
    modelContracts: modelContracts(protocols),
    describeModel: ({ profile }) => ({
      promptFamily: 'openai', midConversationSystem: 'none',
      executionPolicy: { ...(profile.parameters.maxRetries !== undefined ? { maxRetries: profile.parameters.maxRetries } : {}),
        ...(profile.parameters.requestTimeoutMs !== undefined ? { requestTimeoutMs: profile.parameters.requestTimeoutMs } : {}) },
      nativeDeferredTools: false,
    }),
    serviceSchema, profileSchema,
    authentication: { methods: ['none'] },
    targets: () => ({ authentication: [], inference: [] }),
    models: service => declaredModels(service, protocols),
    discover: ({ service, signal }) => discoverCodexModels(service, signal, hooks),
    createExecution: input => createCodexAppServerExecution(input, hooks),
  });
}

export const codexAppServerProvider = createCodexAppServerProvider();

declare module '@zhin.js/ai/provider' {
  interface AIProviderRegistry { 'codex-app-server': typeof codexAppServerProvider }
}
