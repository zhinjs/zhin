/**
 * Outbound standard A2A JSON-RPC 2.0 HTTP transport client.
 *
 * Implements `message/send`, `message/stream` (SSE), `tasks/get`, and
 * `tasks/cancel`, attaches Zhin cross-instance propagation headers/metadata
 * (`X-Zhin-Call-Stack`, `X-Zhin-Authority-Ceiling`, `X-Zhin-Remaining-Budget`),
 * enforces outbound call-stack loop detection, and surfaces remote
 * `input-required` status & prompt metadata back to callers.
 */
import { randomUUID } from 'node:crypto';
import type {
  ActorId,
  Authority,
  BudgetAmounts,
  Mail,
  RemoteAuthorityCeiling,
  RemoteMailResult,
  RemoteMailTransport,
} from '@zhin.js/harness';
import { PeerDirectory, parseSafeHttpUrl, type RegisteredA2aPeer } from './peer-directory.js';
import {
  A2aCallLoopError,
  ZHIN_A2A_HEADER_AUTHORITY_CEILING,
  ZHIN_A2A_HEADER_CALL_STACK,
  ZHIN_A2A_HEADER_REMAINING_BUDGET,
  appendCallStackHop,
  assertOutboundCallStackAcyclic,
  attenuateAuthoritySnapshot,
  capRemainingBudgetSnapshot,
  formatCallStack,
  parseCallStack,
} from './propagation.js';

export type A2aNormalizedTaskState =
  | 'unknown'
  | 'submitted'
  | 'working'
  | 'completed'
  | 'failed'
  | 'canceled'
  | 'input-required'
  | 'rejected'
  | 'auth-required';

export interface A2aInputRequiredInfo {
  readonly taskId: string;
  readonly contextId?: string;
  readonly prompt: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface A2aTaskSnapshot {
  readonly taskId: string;
  readonly contextId?: string;
  readonly state: A2aNormalizedTaskState;
  readonly text: string;
  readonly inputRequired?: A2aInputRequiredInfo;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly raw: unknown;
}

export type A2aStreamEvent =
  | {
      readonly kind: 'task';
      readonly task: A2aTaskSnapshot;
      readonly raw: unknown;
    }
  | {
      readonly kind: 'message';
      readonly text: string;
      readonly metadata?: Readonly<Record<string, unknown>>;
      readonly raw: unknown;
    }
  | {
      readonly kind: 'status-update';
      readonly taskId: string;
      readonly contextId?: string;
      readonly state: A2aNormalizedTaskState;
      readonly final: boolean;
      readonly text: string;
      readonly inputRequired?: A2aInputRequiredInfo;
      readonly metadata?: Readonly<Record<string, unknown>>;
      readonly raw: unknown;
    }
  | {
      readonly kind: 'artifact-update';
      readonly taskId: string;
      readonly contextId?: string;
      readonly artifactId?: string;
      readonly text: string;
      readonly append: boolean;
      readonly lastChunk: boolean;
      readonly metadata?: Readonly<Record<string, unknown>>;
      readonly raw: unknown;
    };

export class A2aRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;
  readonly httpStatus?: number;

  constructor(code: number, message: string, data?: unknown, httpStatus?: number) {
    super(message);
    this.name = 'A2aRpcError';
    this.code = code;
    if (data !== undefined) this.data = data;
    if (httpStatus !== undefined) this.httpStatus = httpStatus;
  }
}

export interface A2aSendMessageInput {
  readonly peerId: string;
  readonly text: string;
  readonly messageId?: string;
  readonly taskId?: string;
  readonly contextId?: string;
  readonly blocking?: boolean;
  readonly acceptedOutputModes?: readonly string[];
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly callStack?: readonly string[];
  readonly authority?: Authority;
  readonly remainingBudget?: Partial<BudgetAmounts>;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface A2aGetTaskInput {
  readonly peerId: string;
  readonly taskId: string;
  readonly historyLength?: number;
  readonly callStack?: readonly string[];
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface A2aCancelTaskInput {
  readonly peerId: string;
  readonly taskId: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly callStack?: readonly string[];
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface A2aHttpTransportOptions {
  readonly directory: PeerDirectory;
  readonly instanceId: string;
  readonly fetchImpl?: typeof fetch;
  readonly defaultTimeoutMs?: number;
  readonly callStackProvider?: (mail: Mail) => readonly string[] | undefined;
}

const DEFAULT_RPC_TIMEOUT_MS = 30_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeA2aTaskState(raw: unknown): A2aNormalizedTaskState {
  if (typeof raw === 'number') {
    switch (raw) {
      case 1: return 'submitted';
      case 2: return 'working';
      case 3: return 'completed';
      case 4: return 'failed';
      case 5: return 'canceled';
      case 6: return 'input-required';
      case 7: return 'rejected';
      case 8: return 'auth-required';
      default: return 'unknown';
    }
  }
  if (typeof raw !== 'string') return 'unknown';
  switch (raw) {
    case 'submitted':
    case 'TASK_STATE_SUBMITTED':
      return 'submitted';
    case 'working':
    case 'TASK_STATE_WORKING':
      return 'working';
    case 'completed':
    case 'TASK_STATE_COMPLETED':
      return 'completed';
    case 'failed':
    case 'TASK_STATE_FAILED':
      return 'failed';
    case 'canceled':
    case 'cancelled':
    case 'TASK_STATE_CANCELED':
      return 'canceled';
    case 'input-required':
    case 'TASK_STATE_INPUT_REQUIRED':
      return 'input-required';
    case 'rejected':
    case 'TASK_STATE_REJECTED':
      return 'rejected';
    case 'auth-required':
    case 'TASK_STATE_AUTH_REQUIRED':
      return 'auth-required';
    default:
      return 'unknown';
  }
}

function extractTextFromParts(parts: unknown): string {
  if (!Array.isArray(parts)) return '';
  const chunks: string[] = [];
  for (const part of parts) {
    if (!isRecord(part)) continue;
    if (typeof part.text === 'string') {
      chunks.push(part.text);
    } else if (isRecord(part.content) && part.content.$case === 'text' && typeof part.content.value === 'string') {
      chunks.push(part.content.value);
    } else if (part.data !== undefined) {
      chunks.push(JSON.stringify(part.data));
    }
  }
  return chunks.join('\n').trim();
}

function extractTextFromMessage(message: unknown): string {
  if (!isRecord(message)) return '';
  return extractTextFromParts(message.parts);
}

function extractTextFromArtifacts(artifacts: unknown): string {
  if (!Array.isArray(artifacts)) return '';
  const chunks: string[] = [];
  for (const artifact of artifacts) {
    if (!isRecord(artifact)) continue;
    const text = extractTextFromParts(artifact.parts);
    if (text) chunks.push(text);
  }
  return chunks.join('\n').trim();
}

function mergeMetadata(
  ...candidates: Array<unknown>
): Readonly<Record<string, unknown>> | undefined {
  const merged: Record<string, unknown> = {};
  for (const item of candidates) {
    if (isRecord(item)) {
      Object.assign(merged, item);
    }
  }
  return Object.keys(merged).length > 0 ? Object.freeze(merged) : undefined;
}

function extractInputRequired(
  state: A2aNormalizedTaskState,
  taskId: string,
  contextId: string | undefined,
  statusMessageText: string,
  statusMessage: unknown,
  containerMetadata: unknown,
): A2aInputRequiredInfo | undefined {
  if (state !== 'input-required') return undefined;
  const msgMeta = isRecord(statusMessage) && isRecord(statusMessage.metadata) ? statusMessage.metadata : undefined;
  const topMeta = isRecord(containerMetadata) ? containerMetadata : undefined;
  const nestedInfo = topMeta && isRecord(topMeta.inputRequired) ? topMeta.inputRequired : undefined;
  const promptCandidate = statusMessageText
    || (typeof nestedInfo?.prompt === 'string' ? nestedInfo.prompt : '')
    || (typeof topMeta?.prompt === 'string' ? topMeta.prompt : '')
    || (typeof msgMeta?.prompt === 'string' ? msgMeta.prompt : '');
  const metadata = mergeMetadata(msgMeta, topMeta);
  return Object.freeze({
    taskId,
    ...(contextId ? { contextId } : {}),
    prompt: promptCandidate,
    ...(metadata ? { metadata } : {}),
  });
}

function normalizeTaskSnapshot(rawTask: Record<string, unknown>, rawEnvelope: unknown): A2aTaskSnapshot {
  const taskId = typeof rawTask.id === 'string' ? rawTask.id : '';
  const contextId = typeof rawTask.contextId === 'string' && rawTask.contextId ? rawTask.contextId : undefined;
  const status = isRecord(rawTask.status) ? rawTask.status : undefined;
  const state = normalizeA2aTaskState(status?.state);
  const statusText = extractTextFromMessage(status?.message);
  const artifactText = extractTextFromArtifacts(rawTask.artifacts);
  const text = statusText || artifactText;
  const metadata = mergeMetadata(rawTask.metadata);
  const inputRequired = extractInputRequired(state, taskId, contextId, statusText, status?.message, metadata);
  return Object.freeze({
    taskId,
    ...(contextId ? { contextId } : {}),
    state,
    text,
    ...(inputRequired ? { inputRequired } : {}),
    ...(metadata ? { metadata } : {}),
    raw: rawEnvelope,
  });
}

function normalizeRpcResultToSnapshot(result: unknown): A2aTaskSnapshot {
  if (!isRecord(result)) {
    throw new A2aRpcError(-32603, 'Invalid A2A JSON-RPC result payload');
  }
  const taskObj = isRecord(result.task)
    ? result.task
    : result.kind === 'task' || (typeof result.id === 'string' && isRecord(result.status))
      ? result
      : undefined;
  if (taskObj) {
    return normalizeTaskSnapshot(taskObj, result);
  }
  const msgObj = isRecord(result.message)
    ? result.message
    : result.kind === 'message' || typeof result.messageId === 'string'
      ? result
      : undefined;
  if (msgObj) {
    const text = extractTextFromMessage(msgObj);
    const contextId = typeof msgObj.contextId === 'string' && msgObj.contextId ? msgObj.contextId : undefined;
    const taskId = typeof msgObj.taskId === 'string' ? msgObj.taskId : '';
    const metadata = mergeMetadata(msgObj.metadata);
    return Object.freeze({
      taskId,
      ...(contextId ? { contextId } : {}),
      state: 'completed' as const,
      text,
      ...(metadata ? { metadata } : {}),
      raw: result,
    });
  }
  throw new A2aRpcError(-32603, 'Unexpected A2A JSON-RPC result shape');
}

function normalizeStreamPayload(payload: unknown): A2aStreamEvent | undefined {
  if (!isRecord(payload)) return undefined;
  if (payload.kind === 'task' || isRecord(payload.task)) {
    const taskObj = isRecord(payload.task) ? payload.task : payload;
    return Object.freeze({
      kind: 'task' as const,
      task: normalizeTaskSnapshot(taskObj, payload),
      raw: payload,
    });
  }
  if (payload.kind === 'message' || isRecord(payload.message)) {
    const msgObj = isRecord(payload.message) ? payload.message : payload;
    const metadata = mergeMetadata(msgObj.metadata);
    return Object.freeze({
      kind: 'message' as const,
      text: extractTextFromMessage(msgObj),
      ...(metadata ? { metadata } : {}),
      raw: payload,
    });
  }
  if (payload.kind === 'status-update' || isRecord(payload.statusUpdate)) {
    const ev = isRecord(payload.statusUpdate) ? payload.statusUpdate : payload;
    const taskId = typeof ev.taskId === 'string' ? ev.taskId : '';
    const contextId = typeof ev.contextId === 'string' && ev.contextId ? ev.contextId : undefined;
    const status = isRecord(ev.status) ? ev.status : undefined;
    const state = normalizeA2aTaskState(status?.state);
    const text = extractTextFromMessage(status?.message);
    const metadata = mergeMetadata(ev.metadata);
    const isFinal = typeof ev.final === 'boolean'
      ? ev.final
      : state === 'completed' || state === 'failed' || state === 'canceled' || state === 'rejected';
    const inputRequired = extractInputRequired(state, taskId, contextId, text, status?.message, metadata);
    return Object.freeze({
      kind: 'status-update' as const,
      taskId,
      ...(contextId ? { contextId } : {}),
      state,
      final: isFinal,
      text,
      ...(inputRequired ? { inputRequired } : {}),
      ...(metadata ? { metadata } : {}),
      raw: payload,
    });
  }
  if (payload.kind === 'artifact-update' || isRecord(payload.artifactUpdate)) {
    const ev = isRecord(payload.artifactUpdate) ? payload.artifactUpdate : payload;
    const taskId = typeof ev.taskId === 'string' ? ev.taskId : '';
    const contextId = typeof ev.contextId === 'string' && ev.contextId ? ev.contextId : undefined;
    const artifact = isRecord(ev.artifact) ? ev.artifact : undefined;
    const artifactId = artifact && typeof artifact.artifactId === 'string' ? artifact.artifactId : undefined;
    const text = artifact ? extractTextFromParts(artifact.parts) : '';
    const metadata = mergeMetadata(ev.metadata, artifact?.metadata);
    return Object.freeze({
      kind: 'artifact-update' as const,
      taskId,
      ...(contextId ? { contextId } : {}),
      ...(artifactId ? { artifactId } : {}),
      text,
      append: Boolean(ev.append),
      lastChunk: Boolean(ev.lastChunk),
      ...(metadata ? { metadata } : {}),
      raw: payload,
    });
  }
  return undefined;
}

function mailPromptText(mail: Mail): string {
  switch (mail.body.kind) {
    case 'ask':
      return mail.body.question;
    case 'delegate':
      return mail.body.deliverable
        ? `${mail.body.brief}\n\nDeliverable: ${mail.body.deliverable}`
        : mail.body.brief;
    case 'tell':
      return mail.body.content;
    case 'human':
      return mail.body.text;
    case 'timer':
      return mail.body.content;
    default:
      return JSON.stringify(mail.body);
  }
}

function linkAbortSignals(
  timeoutMs: number | undefined,
  external?: AbortSignal,
): { readonly signal: AbortSignal; readonly cleanup: () => void } {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onExternalAbort = (): void => {
    controller.abort(external?.reason ?? new Error('A2A HTTP request aborted'));
  };
  if (external) {
    if (external.aborted) {
      controller.abort(external.reason ?? new Error('A2A HTTP request aborted'));
    } else {
      external.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  if (timeoutMs !== undefined && timeoutMs > 0) {
    timer = setTimeout(() => {
      controller.abort(new Error(`A2A HTTP request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      if (timer !== undefined) clearTimeout(timer);
      external?.removeEventListener('abort', onExternalAbort);
    },
  };
}

export class A2aHttpTransport implements RemoteMailTransport {
  readonly #directory: PeerDirectory;
  readonly #instanceId: string;
  readonly #fetch: typeof fetch;
  readonly #defaultTimeoutMs: number;
  readonly #callStackProvider?: (mail: Mail) => readonly string[] | undefined;

  constructor(options: A2aHttpTransportOptions) {
    const instanceId = options.instanceId.trim();
    if (!instanceId) {
      throw new TypeError('A2aHttpTransport requires a non-empty instanceId');
    }
    this.#directory = options.directory;
    this.#instanceId = instanceId;
    this.#fetch = options.fetchImpl ?? globalThis.fetch;
    this.#defaultTimeoutMs = Math.max(1, options.defaultTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS);
    this.#callStackProvider = options.callStackProvider;
  }

  get instanceId(): string {
    return this.#instanceId;
  }

  get directory(): PeerDirectory {
    return this.#directory;
  }

  canRoute(target: ActorId): boolean {
    return this.#directory.has(target);
  }

  ceilingOf(target: ActorId): RemoteAuthorityCeiling | undefined {
    const resolved = this.#directory.ceilingOf(target);
    if (!resolved) return undefined;
    const peer = this.#directory.get(target);
    if (peer?.authorityCeiling?.acceptsFrom !== undefined) {
      return resolved;
    }
    const { acceptsFrom: _omitted, ...withoutAcceptsFrom } = resolved;
    return Object.freeze(withoutAcceptsFrom);
  }

  async sendMessage(input: A2aSendMessageInput): Promise<A2aTaskSnapshot> {
    const { endpointUrl, headers, payload, timeoutMs } = this.#prepareMessageCall('message/send', input);
    const { signal, cleanup } = linkAbortSignals(timeoutMs, input.signal);
    try {
      const response = await this.#fetch(endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        redirect: 'manual',
        signal,
      });
      const json = await this.#readJsonRpcResponse(response);
      return normalizeRpcResultToSnapshot(json.result);
    } finally {
      cleanup();
    }
  }

  async *streamMessage(input: A2aSendMessageInput): AsyncGenerator<A2aStreamEvent, void, undefined> {
    const { endpointUrl, headers, payload, timeoutMs } = this.#prepareMessageCall('message/stream', input, {
      accept: 'text/event-stream, application/json',
    });
    const { signal, cleanup } = linkAbortSignals(timeoutMs, input.signal);
    try {
      const response = await this.#fetch(endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        redirect: 'manual',
        signal,
      });
      if (!response.ok) {
        await this.#throwHttpRpcError(response);
      }
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
        const json = await this.#readJsonRpcResponse(response);
        const single = normalizeStreamPayload(json.result);
        if (single) yield single;
        return;
      }
      if (!response.body) {
        throw new A2aRpcError(-32603, 'A2A streaming response returned an empty body', undefined, response.status);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) {
            buffer = `${buffer}${decoder.decode()}\n\n`.replace(/\r\n/g, '\n');
          } else {
            buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
          }

          let boundary = buffer.indexOf('\n\n');
          while (boundary !== -1) {
            const rawFrame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            const parsedEvent = this.#parseSseFrame(rawFrame);
            if (parsedEvent) yield parsedEvent;
            boundary = buffer.indexOf('\n\n');
          }

          if (done) break;
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    } finally {
      cleanup();
    }
  }

  async getTask(input: A2aGetTaskInput): Promise<A2aTaskSnapshot> {
    const peer = this.#requirePeer(input.peerId);
    const endpointUrl = this.#resolveSafeEndpointUrl(peer);
    const callStack = parseCallStack(input.callStack);
    assertOutboundCallStackAcyclic(callStack, peer.id);
    const headers: Record<string, string> = {
      'content-type': 'application/json; charset=utf-8',
      accept: 'application/json',
      ...this.#directory.resolveAuthHeaders(peer, endpointUrl),
      ...(callStack.length > 0 ? { [ZHIN_A2A_HEADER_CALL_STACK]: formatCallStack(callStack) } : {}),
    };
    const payload = {
      jsonrpc: '2.0',
      id: randomUUID(),
      method: 'tasks/get',
      params: {
        id: input.taskId,
        ...(input.historyLength !== undefined ? { historyLength: input.historyLength } : {}),
      },
    };
    const { signal, cleanup } = linkAbortSignals(input.timeoutMs ?? peer.timeoutMs ?? this.#defaultTimeoutMs, input.signal);
    try {
      const response = await this.#fetch(endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        redirect: 'manual',
        signal,
      });
      const json = await this.#readJsonRpcResponse(response);
      return normalizeRpcResultToSnapshot(json.result);
    } finally {
      cleanup();
    }
  }

  async cancelTask(input: A2aCancelTaskInput): Promise<A2aTaskSnapshot> {
    const peer = this.#requirePeer(input.peerId);
    const endpointUrl = this.#resolveSafeEndpointUrl(peer);
    const callStack = parseCallStack(input.callStack);
    assertOutboundCallStackAcyclic(callStack, peer.id);
    const headers: Record<string, string> = {
      'content-type': 'application/json; charset=utf-8',
      accept: 'application/json',
      ...this.#directory.resolveAuthHeaders(peer, endpointUrl),
      ...(callStack.length > 0 ? { [ZHIN_A2A_HEADER_CALL_STACK]: formatCallStack(callStack) } : {}),
    };
    const payload = {
      jsonrpc: '2.0',
      id: randomUUID(),
      method: 'tasks/cancel',
      params: {
        id: input.taskId,
        ...(input.metadata ? { metadata: input.metadata } : {}),
      },
    };
    const { signal, cleanup } = linkAbortSignals(input.timeoutMs ?? peer.timeoutMs ?? this.#defaultTimeoutMs, input.signal);
    try {
      const response = await this.#fetch(endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        redirect: 'manual',
        signal,
      });
      const json = await this.#readJsonRpcResponse(response);
      return normalizeRpcResultToSnapshot(json.result);
    } finally {
      cleanup();
    }
  }

  async send(mail: Mail, grantedBudget: BudgetAmounts): Promise<RemoteMailResult> {
    const callStack = this.#callStackProvider?.(mail);
    try {
      const snapshot = await this.sendMessage({
        peerId: mail.to,
        text: mailPromptText(mail),
        contextId: mail.engagementId,
        authority: mail.authority,
        remainingBudget: grantedBudget,
        ...(callStack ? { callStack } : {}),
        ...(grantedBudget.wallMs > 0 ? { timeoutMs: grantedBudget.wallMs } : {}),
      });
      if (snapshot.state === 'completed') {
        return Object.freeze({
          status: 'completed' as const,
          content: snapshot.text,
          consumed: Object.freeze({ modelCalls: 1 }),
        });
      }
      if (snapshot.state === 'canceled') {
        return Object.freeze({
          status: 'cancelled' as const,
          content: snapshot.text || `A2A task ${snapshot.taskId} cancelled`,
        });
      }
      if (snapshot.state === 'input-required') {
        const prompt = snapshot.inputRequired?.prompt || snapshot.text || 'Remote peer requires additional input';
        return Object.freeze({
          status: 'rejected' as const,
          content: `[input-required] ${prompt}`,
          inputRequired: Object.freeze({
            taskId: snapshot.taskId,
            prompt,
            ...(snapshot.inputRequired?.metadata ? { metadata: snapshot.inputRequired.metadata } : {}),
          }),
        });
      }
      return Object.freeze({
        status: 'rejected' as const,
        content: snapshot.text || `A2A task ended in state ${snapshot.state}`,
      });
    } catch (error) {
      if (error instanceof A2aCallLoopError) {
        return Object.freeze({
          status: 'rejected' as const,
          content: error.message,
        });
      }
      const message = error instanceof Error ? error.message : String(error);
      const isAbort = error instanceof Error && (error.name === 'AbortError' || message.includes('timed out'));
      return Object.freeze({
        status: isAbort ? ('cancelled' as const) : ('rejected' as const),
        content: message,
      });
    }
  }

  #requirePeer(peerId: string): RegisteredA2aPeer {
    const peer = this.#directory.get(peerId);
    if (!peer) {
      throw new Error(`No A2A peer configured for "${peerId}"`);
    }
    return peer;
  }

  #resolveSafeEndpointUrl(peer: RegisteredA2aPeer): string {
    const candidate = this.#directory.resolveEndpointUrl(peer) ?? peer.url;
    const parsedCandidate = parseSafeHttpUrl(candidate);
    if (!parsedCandidate) {
      throw new A2aRpcError(-32602, `Unsafe or invalid A2A endpoint URL for peer "${peer.id}": ${candidate}`);
    }
    if (!peer.rpcUrl) {
      const parsedPeer = parseSafeHttpUrl(peer.url);
      if (!parsedPeer || parsedCandidate.origin !== parsedPeer.origin) {
        throw new A2aRpcError(-32602, `Refusing cross-origin A2A endpoint URL for peer "${peer.id}": ${candidate}`);
      }
    }
    return candidate;
  }

  #prepareMessageCall(
    method: 'message/send' | 'message/stream',
    input: A2aSendMessageInput,
    extra: { readonly accept?: string } = {},
  ) {
    const peer = this.#requirePeer(input.peerId);
    const endpointUrl = this.#resolveSafeEndpointUrl(peer);
    const nextCallStack = appendCallStackHop(input.callStack ?? [], this.#instanceId, peer.id);
    const attenuatedAuthority = attenuateAuthoritySnapshot(input.authority, peer.authorityCeiling, peer.id);
    const remainingBudget = capRemainingBudgetSnapshot(input.remainingBudget, peer.budgetCeiling);

    const zhinMetadata: Record<string, unknown> = {
      callStack: [...nextCallStack],
      authorityCeiling: attenuatedAuthority,
      ...(remainingBudget ? { remainingBudget } : {}),
    };
    const mergedMessageMeta: Record<string, unknown> = {
      ...(input.metadata ?? {}),
      zhin: zhinMetadata,
    };

    const headers: Record<string, string> = {
      'content-type': 'application/json; charset=utf-8',
      accept: extra.accept ?? 'application/json',
      ...this.#directory.resolveAuthHeaders(peer, endpointUrl),
      [ZHIN_A2A_HEADER_CALL_STACK]: formatCallStack(nextCallStack),
      [ZHIN_A2A_HEADER_AUTHORITY_CEILING]: JSON.stringify(attenuatedAuthority),
      ...(remainingBudget ? { [ZHIN_A2A_HEADER_REMAINING_BUDGET]: JSON.stringify(remainingBudget) } : {}),
    };

    const message: Record<string, unknown> = {
      kind: 'message',
      messageId: input.messageId ?? randomUUID(),
      role: 'user',
      parts: [{ kind: 'text', text: input.text }],
      ...(input.contextId ? { contextId: input.contextId } : {}),
      ...(input.taskId ? { taskId: input.taskId } : {}),
      metadata: mergedMessageMeta,
    };

    const configuration: Record<string, unknown> = {
      acceptedOutputModes: [...(input.acceptedOutputModes ?? ['text/plain'])],
      ...(method === 'message/send' ? { blocking: input.blocking ?? true } : {}),
    };

    const payload = {
      jsonrpc: '2.0',
      id: randomUUID(),
      method,
      params: {
        message,
        configuration,
      },
    };

    return {
      peer,
      endpointUrl,
      headers,
      payload,
      timeoutMs: input.timeoutMs ?? peer.timeoutMs ?? this.#defaultTimeoutMs,
    };
  }

  async #readJsonRpcResponse(response: Response): Promise<{ readonly result?: unknown }> {
    const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok && (!raw || !isRecord(raw.error))) {
      const errText = typeof raw?.error === 'string' ? raw.error : `A2A peer returned HTTP ${response.status}`;
      throw new A2aRpcError(-32603, errText, raw, response.status);
    }
    if (!raw || typeof raw !== 'object') {
      throw new A2aRpcError(-32700, `Invalid JSON-RPC response from A2A peer (HTTP ${response.status})`, undefined, response.status);
    }
    if (isRecord(raw.error)) {
      const code = typeof raw.error.code === 'number' ? raw.error.code : -32603;
      const message = typeof raw.error.message === 'string' ? raw.error.message : 'A2A JSON-RPC error';
      throw new A2aRpcError(code, message, raw.error.data, response.status);
    }
    return { result: raw.result };
  }

  async #throwHttpRpcError(response: Response): Promise<never> {
    const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (raw && isRecord(raw.error)) {
      const code = typeof raw.error.code === 'number' ? raw.error.code : -32603;
      const message = typeof raw.error.message === 'string' ? raw.error.message : 'A2A JSON-RPC error';
      throw new A2aRpcError(code, message, raw.error.data, response.status);
    }
    const errText = typeof raw?.error === 'string' ? raw.error : `A2A stream failed with HTTP ${response.status}`;
    throw new A2aRpcError(-32603, errText, raw, response.status);
  }

  #parseSseFrame(rawFrame: string): A2aStreamEvent | undefined {
    const lines = rawFrame.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice('event:'.length).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice('data:'.length).trimStart());
      }
    }
    if (dataLines.length === 0) return undefined;
    const rawData = dataLines.join('\n').trim();
    if (!rawData || rawData === '[DONE]') return undefined;

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawData);
    } catch (error) {
      throw new A2aRpcError(-32700, `Invalid SSE JSON payload: ${error instanceof Error ? error.message : String(error)}`);
    }

    if (eventName === 'error') {
      if (isRecord(parsed) && isRecord(parsed.error)) {
        const code = typeof parsed.error.code === 'number' ? parsed.error.code : -32603;
        const message = typeof parsed.error.message === 'string' ? parsed.error.message : 'A2A SSE error';
        throw new A2aRpcError(code, message, parsed.error.data);
      }
      const message = isRecord(parsed) && typeof parsed.error === 'string' ? parsed.error : 'A2A SSE error';
      throw new A2aRpcError(-32603, message, parsed);
    }

    if (isRecord(parsed) && isRecord(parsed.error)) {
      const code = typeof parsed.error.code === 'number' ? parsed.error.code : -32603;
      const message = typeof parsed.error.message === 'string' ? parsed.error.message : 'A2A JSON-RPC stream error';
      throw new A2aRpcError(code, message, parsed.error.data);
    }

    const payload = isRecord(parsed) && 'result' in parsed ? parsed.result : parsed;
    return normalizeStreamPayload(payload);
  }
}
