import { JsonRpcError, NdjsonRpcTransport } from './transport.js';

export const ACP_PROTOCOL_VERSION = 1;

export interface AcpPermissionOption {
  readonly optionId: string;
  readonly name: string;
  readonly kind?: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always' | string;
}

export interface AcpPermissionRequest {
  readonly sessionId: string;
  readonly toolCall?: Readonly<{
    readonly toolCallId?: string;
    readonly title?: string;
    readonly kind?: string;
    readonly rawInput?: unknown;
  }>;
  readonly options: readonly AcpPermissionOption[];
}

export type AcpPermissionDecision =
  | Readonly<{ outcome: 'selected'; optionId: string }>
  | Readonly<{ outcome: 'cancelled' }>;

export type AcpPermissionHandler = (
  request: AcpPermissionRequest,
) => Promise<AcpPermissionDecision>;

export interface AcpToolCallSummary {
  readonly toolCallId: string;
  readonly title: string;
  readonly kind?: string;
  readonly status?: string;
}

export interface AcpSessionUpdateEvent {
  readonly sessionId: string;
  readonly kind: 'text_chunk' | 'tool_call' | 'tool_call_update' | 'plan' | 'other';
  readonly text?: string;
  readonly toolCall?: AcpToolCallSummary;
  readonly raw: unknown;
}

export interface AcpPromptResult {
  readonly sessionId: string;
  readonly stopReason: string;
  readonly text: string;
  readonly toolCalls: readonly AcpToolCallSummary[];
}

export interface AcpInitializeResult {
  readonly protocolVersion: number;
  readonly agentName?: string;
  readonly agentVersion?: string;
  readonly supportsLoadSession: boolean;
}

export interface AcpClientOptions {
  readonly command: string;
  readonly args?: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly killGraceMs?: number;
  readonly onExit?: (info: Readonly<{ code: number | null; signal: NodeJS.Signals | null; stderr: string }>) => void;
}

interface ActivePromptCollector {
  textParts: string[];
  readonly toolCalls: Map<string, AcpToolCallSummary>;
  readonly onUpdate?: (event: AcpSessionUpdateEvent) => void;
  readonly onPermission?: AcpPermissionHandler;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function extractChunkText(update: Record<string, unknown>): string | undefined {
  const content = asRecord(update.content);
  if (content && content.type === 'text' && typeof content.text === 'string') {
    return content.text;
  }
  if (typeof update.text === 'string') {
    return update.text;
  }
  return undefined;
}

function parsePermissionRequest(params: unknown): AcpPermissionRequest | undefined {
  const rec = asRecord(params);
  if (!rec || typeof rec.sessionId !== 'string') return undefined;

  const rawOptions = Array.isArray(rec.options) ? rec.options : [];
  const options: AcpPermissionOption[] = [];
  for (const entry of rawOptions) {
    const opt = asRecord(entry);
    if (!opt || typeof opt.optionId !== 'string' || !opt.optionId) continue;
    options.push({
      optionId: opt.optionId,
      name: typeof opt.name === 'string' && opt.name.trim() ? opt.name.trim() : opt.optionId,
      ...(typeof opt.kind === 'string' ? { kind: opt.kind } : {}),
    });
  }

  const rawToolCall = asRecord(rec.toolCall);
  const toolCall = rawToolCall
    ? {
        ...(typeof rawToolCall.toolCallId === 'string' ? { toolCallId: rawToolCall.toolCallId } : {}),
        ...(typeof rawToolCall.title === 'string' ? { title: rawToolCall.title } : {}),
        ...(typeof rawToolCall.kind === 'string' ? { kind: rawToolCall.kind } : {}),
        ...(rawToolCall.rawInput !== undefined ? { rawInput: rawToolCall.rawInput } : {}),
      }
    : undefined;

  return {
    sessionId: rec.sessionId,
    ...(toolCall ? { toolCall } : {}),
    options,
  };
}

function safeNotifyObserver(
  observer: ((event: AcpSessionUpdateEvent) => void) | undefined,
  event: AcpSessionUpdateEvent,
): void {
  if (!observer) return;
  try {
    observer(event);
  } catch {
    // Observer errors must never crash the transport readline loop.
  }
}

/**
 * Zero-dependency Agent Client Protocol (ACP) client built on {@link NdjsonRpcTransport}.
 */
export class AcpClient {
  readonly #transport: NdjsonRpcTransport;
  readonly #collectors = new Map<string, ActivePromptCollector>();
  #initialized?: AcpInitializeResult;

  constructor(options: AcpClientOptions) {
    this.#transport = new NdjsonRpcTransport({
      command: options.command,
      args: options.args,
      cwd: options.cwd,
      env: options.env,
      killGraceMs: options.killGraceMs,
      onNotification: (method, params) => {
        if (method === 'session/update') {
          this.#handleSessionUpdate(params);
        }
      },
      onRequest: (method, params) => this.#handleAgentRequest(method, params),
      onExit: options.onExit,
    });
  }

  get pid(): number | undefined {
    return this.#transport.pid;
  }

  get isClosed(): boolean {
    return this.#transport.isClosed;
  }

  get initializeResult(): AcpInitializeResult | undefined {
    return this.#initialized;
  }

  async initialize(options?: Readonly<{ timeoutMs?: number; signal?: AbortSignal }>): Promise<AcpInitializeResult> {
    if (this.#initialized) return this.#initialized;

    const raw = await this.#transport.request<unknown>('initialize', {
      protocolVersion: ACP_PROTOCOL_VERSION,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: {
        name: '@zhin.js/acp',
        version: '0.1.0',
      },
    }, { timeoutMs: options?.timeoutMs ?? 30_000, signal: options?.signal });

    const rec = asRecord(raw) ?? {};
    const agentInfo = asRecord(rec.agentInfo);
    const agentCaps = asRecord(rec.agentCapabilities);
    this.#initialized = Object.freeze({
      protocolVersion: typeof rec.protocolVersion === 'number' ? rec.protocolVersion : ACP_PROTOCOL_VERSION,
      ...(typeof agentInfo?.name === 'string' ? { agentName: agentInfo.name } : {}),
      ...(typeof agentInfo?.version === 'string' ? { agentVersion: agentInfo.version } : {}),
      supportsLoadSession: agentCaps?.loadSession === true,
    });
    return this.#initialized;
  }

  async createSession(
    cwd: string,
    options?: Readonly<{ timeoutMs?: number; signal?: AbortSignal }>,
  ): Promise<string> {
    const raw = await this.#transport.request<unknown>('session/new', {
      cwd,
      mcpServers: [],
    }, { timeoutMs: options?.timeoutMs ?? 30_000, signal: options?.signal });

    const rec = asRecord(raw);
    const sessionId = typeof rec?.sessionId === 'string' ? rec.sessionId.trim() : '';
    if (!sessionId) {
      throw new Error('ACP agent returned an invalid session/new response (missing sessionId).');
    }
    return sessionId;
  }

  async prompt(
    sessionId: string,
    text: string,
    options?: Readonly<{
      timeoutMs?: number;
      signal?: AbortSignal;
      onUpdate?: (event: AcpSessionUpdateEvent) => void;
      onPermission?: AcpPermissionHandler;
    }>,
  ): Promise<AcpPromptResult> {
    const collector: ActivePromptCollector = {
      textParts: [],
      toolCalls: new Map(),
      onUpdate: options?.onUpdate,
      onPermission: options?.onPermission,
    };
    this.#collectors.set(sessionId, collector);

    const onAbort = (): void => {
      this.cancel(sessionId);
    };
    options?.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const raw = await this.#transport.request<unknown>('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text }],
      }, { timeoutMs: options?.timeoutMs, signal: options?.signal });

      const rec = asRecord(raw);
      const stopReason = typeof rec?.stopReason === 'string' ? rec.stopReason : 'end_turn';
      return {
        sessionId,
        stopReason,
        text: collector.textParts.join('').trim(),
        toolCalls: [...collector.toolCalls.values()],
      };
    } catch (error) {
      // Ensure agent is notified to cancel on client-side timeout or abort.
      this.cancel(sessionId);
      throw error;
    } finally {
      options?.signal?.removeEventListener('abort', onAbort);
      if (this.#collectors.get(sessionId) === collector) {
        this.#collectors.delete(sessionId);
      }
    }
  }

  cancel(sessionId: string): void {
    this.#transport.notify('session/cancel', { sessionId });
  }

  async close(): Promise<void> {
    await this.#transport.close();
  }

  #handleSessionUpdate(params: unknown): void {
    const rec = asRecord(params);
    if (!rec || typeof rec.sessionId !== 'string') return;

    const collector = this.#collectors.get(rec.sessionId);
    if (!collector) return;

    const update = asRecord(rec.update);
    if (!update) return;

    const updateType = typeof update.sessionUpdate === 'string' ? update.sessionUpdate : '';

    if (updateType === 'agent_message_chunk') {
      const chunk = extractChunkText(update);
      if (chunk !== undefined) {
        collector.textParts.push(chunk);
        safeNotifyObserver(collector.onUpdate, {
          sessionId: rec.sessionId,
          kind: 'text_chunk',
          text: chunk,
          raw: update,
        });
      }
      return;
    }

    if (updateType === 'tool_call' || updateType === 'tool_call_update') {
      const toolCallId = typeof update.toolCallId === 'string' ? update.toolCallId : `tool-${collector.toolCalls.size + 1}`;
      const prev = collector.toolCalls.get(toolCallId);
      const summary: AcpToolCallSummary = {
        toolCallId,
        title: typeof update.title === 'string' && update.title.trim()
          ? update.title.trim()
          : (prev?.title ?? toolCallId),
        ...(typeof update.kind === 'string' ? { kind: update.kind } : prev?.kind ? { kind: prev.kind } : {}),
        ...(typeof update.status === 'string' ? { status: update.status } : prev?.status ? { status: prev.status } : {}),
      };
      collector.toolCalls.set(toolCallId, summary);
      safeNotifyObserver(collector.onUpdate, {
        sessionId: rec.sessionId,
        kind: updateType,
        toolCall: summary,
        raw: update,
      });
      return;
    }

    if (updateType === 'plan') {
      safeNotifyObserver(collector.onUpdate, {
        sessionId: rec.sessionId,
        kind: 'plan',
        raw: update,
      });
      return;
    }

    safeNotifyObserver(collector.onUpdate, {
      sessionId: rec.sessionId,
      kind: 'other',
      raw: update,
    });
  }

  async #handleAgentRequest(method: string, params: unknown): Promise<unknown> {
    if (method === 'session/request_permission') {
      const req = parsePermissionRequest(params);
      if (!req) {
        return { outcome: { outcome: 'cancelled' } };
      }
      const collector = this.#collectors.get(req.sessionId);
      if (!collector?.onPermission) {
        return { outcome: { outcome: 'cancelled' } };
      }
      try {
        const decision = await collector.onPermission(req);
        // Re-verify the turn is still active; reject stale approvals after timeout/cancel.
        if (this.#collectors.get(req.sessionId) !== collector) {
          return { outcome: { outcome: 'cancelled' } };
        }
        return { outcome: decision };
      } catch {
        return { outcome: { outcome: 'cancelled' } };
      }
    }

    throw new JsonRpcError(-32601, `Client method not supported: ${method}`);
  }
}
