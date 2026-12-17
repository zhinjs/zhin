import type { Context } from '../types/context.js';
import type { AssistantMessage } from '../types/agent-message.js';
import type { Model, OpenAiCompatFlags } from '../types/model.js';
import type { AssistantStreamEvent, StreamOptions } from '../llm-api-runtime.js';
import type { ToolNameCodec } from '../bridge/tool-name-wire.js';
import type { SdkFamily } from '../../providers/sdk-family.js';

export type NativeProtocol = 'openai-chat' | 'openai-responses' | 'anthropic' | 'google';

export interface NativeObservationTool {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema: unknown;
}

export interface EncodedNativeRequest {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
  readonly promptStructured: boolean;
  readonly syntheticToolName?: string;
  readonly toolNames: ToolNameCodec;
  readonly observation: {
    readonly system?: unknown;
    readonly messages: readonly unknown[];
    readonly tools: readonly NativeObservationTool[];
    readonly outputSchema?: Record<string, unknown>;
  };
}

export interface WireHookGrant {
  readonly token?: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface WireHookRequestContext {
  url: string;
  readonly headers: Record<string, string>;
  body: Record<string, unknown>;
  readonly protocol: NativeProtocol;
  readonly endpoint: NativeLlmEndpointConfig;
  readonly model: Model;
  readonly stream: boolean;
  readonly sessionId?: string;
  readonly grant?: WireHookGrant;
}

/** Structured request/payload hook that runs directly on JS objects inside the native engine. */
export interface WireHook {
  readonly transformRequest?: (ctx: WireHookRequestContext) => void | Promise<void>;
  readonly unwrapPayload?: (raw: unknown) => unknown;
}

export interface NativeLlmEndpointConfig {
  readonly family: SdkFamily;
  readonly api?: string;
  readonly modelId: string;
  readonly baseUrl: string;
  readonly token?: string;
  readonly bearer?: boolean;
  readonly compat?: OpenAiCompatFlags;
  readonly fetch: typeof globalThis.fetch;
  readonly providerOptions?: Record<string, Record<string, unknown>>;
  readonly wireHook?: WireHook;
  readonly sessionId?: string;
  readonly grant?: WireHookGrant;
}

export interface NativeLlmCallInput {
  readonly endpoint: NativeLlmEndpointConfig;
  readonly model: Model;
  readonly context: Context;
  readonly options?: StreamOptions;
}

export interface NormalizedProviderErrorOptions {
  readonly protocol?: NativeProtocol;
  readonly code?: string | number;
  readonly type?: string;
  readonly data?: unknown;
}

interface ExtractedErrorMetadata {
  readonly code?: string | number;
  readonly type?: string;
  readonly data?: unknown;
}

function asErrorRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function extractErrorMetadata(bodyText: string): ExtractedErrorMetadata {
  const trimmed = bodyText.trim();
  if (!trimmed.startsWith('{')) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const outer = asErrorRecord(parsed);
    if (!outer) return {};
    const inner = asErrorRecord(outer.error) ?? outer;
    const code = typeof inner.code === 'string' || typeof inner.code === 'number' ? inner.code : undefined;
    const type = typeof inner.type === 'string' && inner.type ? inner.type : undefined;
    return {
      ...(code !== undefined ? { code } : {}),
      ...(type !== undefined ? { type } : {}),
      data: parsed,
    };
  } catch {
    return {};
  }
}

/**
 * Typed provider HTTP/protocol error with `statusCode`, `isRetryable`, `responseBody`,
 * and `responseHeaders` preserved for `classifyProviderError` without masquerading as `AI_APICallError`.
 */
export class NormalizedProviderError extends Error {
  readonly statusCode: number;
  readonly responseBody: string;
  readonly responseHeaders: Record<string, string>;
  readonly isRetryable: boolean;
  readonly protocol?: NativeProtocol;
  readonly code?: string | number;
  readonly type?: string;
  readonly data?: unknown;

  constructor(
    status: number,
    bodyText: string,
    headers: Headers | Readonly<Record<string, string>>,
    options?: NormalizedProviderErrorOptions,
  ) {
    const summary = bodyText.trim().slice(0, 400);
    super(`HTTP ${status}${summary ? `: ${summary}` : ''}`);
    this.name = 'NormalizedProviderError';
    this.statusCode = status;
    this.responseBody = bodyText;
    this.responseHeaders = headers instanceof Headers ? Object.fromEntries(headers.entries()) : { ...headers };
    this.isRetryable = status === 408 || status === 409 || status === 429 || status >= 500;
    if (options?.protocol) this.protocol = options.protocol;
    const extracted = extractErrorMetadata(bodyText);
    const code = options?.code ?? extracted.code;
    if (code !== undefined) this.code = code;
    const type = options?.type ?? extracted.type;
    if (type !== undefined) this.type = type;
    const data = options?.data ?? extracted.data;
    if (data !== undefined) this.data = data;
  }
}

export interface ProtocolEncodeInput {
  readonly endpoint: NativeLlmEndpointConfig;
  readonly model: Model;
  readonly context: Context;
  readonly options?: StreamOptions;
  readonly stream: boolean;
}

export interface ProtocolDecoderContext {
  readonly endpoint: NativeLlmEndpointConfig;
  readonly model: Model;
  readonly options?: StreamOptions;
  readonly encoded: EncodedNativeRequest;
}

export interface ProtocolDecoderResult {
  readonly events: readonly AssistantStreamEvent[];
  readonly message: AssistantMessage;
}

export interface ProtocolDecoderSession {
  pushFrame(frame: unknown, sseEventName?: string): Iterable<AssistantStreamEvent>;
  finish(): ProtocolDecoderResult;
}

export interface ProtocolCapabilities {
  /** Protocol supports native server-side deferred tool search (e.g. Anthropic tool_search_tool). */
  readonly nativeDeferredTools: boolean;
  /** Protocol supports explicit prompt caching breakpoints on tools/messages/system. */
  readonly explicitPromptCache: boolean;
  /** Protocol supports native JSON Schema structured output. */
  readonly nativeStructuredOutput: boolean;
}

export interface LlmProtocolDriver {
  readonly protocol: NativeProtocol;
  readonly capabilities: ProtocolCapabilities;
  encodeRequest(input: ProtocolEncodeInput): EncodedNativeRequest;
  createDecoderSession(ctx: ProtocolDecoderContext): ProtocolDecoderSession;
  decodeNonStreamingFrames(payload: unknown, headers?: Headers): readonly unknown[];
}
