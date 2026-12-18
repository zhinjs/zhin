import { ProviderProtocolError } from '../../providers/errors.js';
import { resolveFinish } from '../bridge/finish-reason.js';
import { parseLenientJsonObject } from '../bridge/lenient-json.js';
import { normalizePromptStructuredText } from '../bridge/prompt-structured-output.js';
import { streamPartError } from '../bridge/stream-error.js';
import {
  DEFAULT_PROVIDER_MEDIA,
  mediaBlockPlaceholder,
  mediaRefToInline,
  type ProviderMediaKind,
} from '../convert/media-blocks.js';
import type { AssistantMessage, ToolResultMessage, UserMessage } from '../types/agent-message.js';
import {
  isMediaContentBlock,
  type ContentBlock,
  type TextContentBlock,
  type ThinkingContentBlock,
  type ThinkingProviderOptions,
  type ToolCallContentBlock,
} from '../types/content-block.js';
import type { Model } from '../types/model.js';
import { RUNTIME_CONTEXT_MARKER } from '../types/runtime-context.js';
import type { LlmTool } from '../types/tool.js';
import {
  NormalizedProviderError,
  type NativeLlmEndpointConfig,
  type NativeProtocol,
  type ProtocolDecoderContext,
} from './types.js';

export const ANTHROPIC_VERSION = '2023-06-01';
export const GS_URI_RE = /^gs:\/\//iu;
export const DATA_URI_MIME_RE = /^data:([^;,]+);base64,/iu;
export const NATIVE_TOOL_CALL_REASONING_PLACEHOLDER = '\u200b';

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export function shouldEnsureNativeToolCallReasoning(model: {
  reasoning?: boolean;
  sdk?: string;
  toolCallReasoning?: 'openai-content' | 'provider-native';
}): boolean {
  if (model.reasoning !== true) return false;
  if (model.toolCallReasoning !== undefined) return model.toolCallReasoning === 'openai-content';
  if (model.sdk === 'anthropic' || model.sdk === 'minimax') return false;
  return true;
}

/**
 * Provider-signed thinking / reasoning state (Anthropic thinking signatures, Gemini
 * `thoughtSignature`, OpenAI Responses `item_reference` / `encrypted_content`) is bound to the
 * originating provider and model. Replaying it across a model or provider switch triggers HTTP 400.
 */
export function canReplayReasoningState(
  msg: Pick<AssistantMessage, 'provider' | 'model' | 'providerStateScope'>,
  targetModel: Pick<Model, 'provider' | 'id' | 'sdk'>,
  endpoint?: Pick<NativeLlmEndpointConfig, 'family' | 'modelId'>,
): boolean {
  const targetModelIds = new Set(
    [targetModel.id, endpoint?.modelId].filter((v): v is string => Boolean(v)),
  );
  if (msg.providerStateScope) {
    if (targetModelIds.size > 0 && !targetModelIds.has(msg.providerStateScope.model)) {
      return false;
    }
    const scopeProto = msg.providerStateScope.protocol;
    if (scopeProto && endpoint?.family) {
      const familyMatches = scopeProto === endpoint.family
        || scopeProto.startsWith(`${endpoint.family}-`)
        || scopeProto.startsWith(`${endpoint.family}_`);
      if (!familyMatches) return false;
    }
    return true;
  }
  if (msg.model && targetModelIds.size > 0 && !targetModelIds.has(msg.model)) {
    return false;
  }
  if (msg.provider) {
    const targetProviders = new Set(
      [targetModel.provider, targetModel.sdk, endpoint?.family].filter((v): v is string => Boolean(v)),
    );
    if (targetProviders.size > 0 && !targetProviders.has(msg.provider)) {
      return false;
    }
  }
  return true;
}

export type NormalizedUserPart =
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: 'file';
      readonly data: string;
      readonly mediaType: string;
      readonly isImage: boolean;
      readonly isUrl: boolean;
      readonly fileName?: string;
      readonly kind: ProviderMediaKind;
    };

export function unsupportedMediaPlaceholder(part: Extract<NormalizedUserPart, { type: 'file' }>): string {
  const detail = part.fileName ?? (part.isUrl ? part.data : undefined);
  return `[附件: ${part.mediaType}${detail ? ` ${detail}` : ''}]`;
}

export function normalizeUserParts(
  msg: UserMessage,
  mediaCapabilities: readonly ProviderMediaKind[],
): NormalizedUserPart[] {
  const parts: NormalizedUserPart[] = [];
  const blocks = typeof msg.content === 'string'
    ? [{ type: 'text' as const, text: msg.content }]
    : msg.content;
  const marker = blocks.findIndex(
    (block) => block.type === 'text' && block.perTurn === true && block.text === RUNTIME_CONTEXT_MARKER,
  );
  const body = marker < 0 ? blocks : blocks.slice(0, marker);
  for (const block of body) {
    if (block.type === 'text') {
      parts.push({ type: 'text', text: block.text });
    }
  }
  for (const block of msg.media ?? []) {
    if (!mediaCapabilities.includes(block.type) || !isMediaContentBlock(block)) {
      parts.push({ type: 'text', text: mediaBlockPlaceholder(block) });
      continue;
    }
    const ref = block.data.media;
    if (ref.kind === 'url' && GS_URI_RE.test(ref.value)) {
      parts.push({
        type: 'file',
        data: ref.value,
        mediaType: ref.mime_type ?? 'application/octet-stream',
        isImage: block.type === 'image',
        isUrl: true,
        ...(ref.file_name ? { fileName: ref.file_name } : {}),
        kind: block.type,
      });
      continue;
    }
    const inline = mediaRefToInline(ref);
    if (!inline) {
      parts.push({ type: 'text', text: mediaBlockPlaceholder(block) });
      continue;
    }
    const dataMime = inline.isDataUri ? DATA_URI_MIME_RE.exec(inline.value)?.[1] : undefined;
    const rawMime = ref.mime_type ?? dataMime ?? inline.mimeType;
    const isUrl = !inline.isDataUri;
    const mediaType = block.type === 'image'
      ? (rawMime?.startsWith('image/') ? rawMime : 'image/png')
      : rawMime;
    parts.push({
      type: 'file',
      data: inline.value,
      mediaType,
      isImage: block.type === 'image',
      isUrl,
      ...(ref.file_name ? { fileName: ref.file_name } : {}),
      kind: block.type,
    });
  }
  if (marker >= 0) {
    for (const block of blocks.slice(marker)) {
      if (block.type !== 'text') continue;
      const previous = parts.at(-1);
      let text = block.text;
      if (!(previous?.type === 'text' && previous.text.endsWith('\n')) && !text.startsWith('\n')) text = `\n${text}`;
      if (!text.endsWith('\n')) text = `${text}\n`;
      parts.push({ type: 'text', text });
    }
  }
  return parts;
}

export function modelMediaCapabilities(model: Model): readonly ProviderMediaKind[] {
  const kinds = (model.input ?? []).filter((k): k is ProviderMediaKind => k !== 'text');
  return kinds.length > 0 ? kinds : (model.input ? [] : DEFAULT_PROVIDER_MEDIA);
}

export function toDataUrl(part: Extract<NormalizedUserPart, { type: 'file' }>): string {
  if (part.isUrl) return part.data;
  return part.data.startsWith('data:') ? part.data : `data:${part.mediaType};base64,${part.data}`;
}

export function extractToolResultText(msg: ToolResultMessage): string {
  if (typeof msg.content === 'string') return msg.content;
  return msg.content
    .filter((b): b is TextContentBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
}

export function isMidConversationSystem(msg: unknown): msg is { readonly role: 'system' | 'developer'; readonly content: string } {
  const rec = asRecord(msg);
  return Boolean(
    rec
    && (rec.role === 'system' || rec.role === 'developer')
    && typeof rec.content === 'string',
  );
}

interface ZodDefLike {
  readonly type?: unknown;
  readonly typeName?: unknown;
  readonly description?: unknown;
  readonly innerType?: unknown;
  readonly defaultValue?: unknown;
  readonly shape?: unknown;
  readonly format?: unknown;
  readonly checks?: unknown;
  readonly values?: unknown;
  readonly value?: unknown;
  readonly entries?: unknown;
  readonly element?: unknown;
  readonly valueType?: unknown;
  readonly options?: unknown;
}

interface ZodNodeLike {
  readonly _zod?: { readonly def?: ZodDefLike };
  readonly _def?: ZodDefLike;
  readonly description?: unknown;
  readonly toJSONSchema?: (options?: Record<string, unknown>) => unknown;
  readonly toJsonSchema?: () => unknown;
}

/**
 * Zero-dependency structural Zod (v4 `_zod.def` & v3 `_def`) → JSON Schema converter
 * used when a tool only passes `parameters: z.object(...)` without `inputJsonSchema`.
 */
export function zodLikeToJsonSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== 'object') return {};
  const obj = schema as ZodNodeLike;
  if (typeof obj.toJSONSchema === 'function') {
    try {
      const result = obj._zod
        ? obj.toJSONSchema({ io: 'input', unrepresentable: 'any' })
        : obj.toJSONSchema();
      return asRecord(result) ?? {};
    } catch {
      try {
        return asRecord(obj.toJSONSchema({ unrepresentable: 'any' })) ?? {};
      } catch {
        // Fall through to structural traversal for custom or unrepresentable nodes.
      }
    }
  }
  if (typeof obj.toJsonSchema === 'function') {
    try {
      return asRecord(obj.toJsonSchema()) ?? {};
    } catch {
      // Fall through to structural traversal.
    }
  }
  const def = obj._zod?.def ?? obj._def;
  if (!def || typeof def !== 'object') return {};
  const desc = typeof obj.description === 'string'
    ? obj.description
    : typeof def.description === 'string'
      ? def.description
      : undefined;
  const withDesc = (s: Record<string, unknown>) => (desc && !s.description ? { ...s, description: desc } : s);
  const type = typeof def.type === 'string'
    ? def.type
    : typeof def.typeName === 'string'
      ? def.typeName
      : '';

  if (type === 'optional' || type === 'ZodOptional') {
    return withDesc(zodLikeToJsonSchema(def.innerType));
  }
  if (type === 'default' || type === 'ZodDefault') {
    const inner = zodLikeToJsonSchema(def.innerType);
    const defaultVal = typeof def.defaultValue === 'function'
      ? (def.defaultValue as () => unknown)()
      : def.defaultValue;
    return withDesc(defaultVal !== undefined ? { ...inner, default: defaultVal } : inner);
  }
  if (type === 'nullable' || type === 'ZodNullable') {
    const inner = zodLikeToJsonSchema(def.innerType);
    return withDesc({ anyOf: [inner, { type: 'null' }] });
  }
  if (type === 'object' || type === 'ZodObject') {
    const rawShape = typeof def.shape === 'function' ? (def.shape as () => unknown)() : def.shape;
    const shape = asRecord(rawShape) ?? {};
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [k, v] of Object.entries(shape)) {
      const vNode = v as ZodNodeLike | undefined;
      const vDef = vNode?._zod?.def ?? vNode?._def;
      const vType = vDef?.type ?? vDef?.typeName;
      properties[k] = zodLikeToJsonSchema(v);
      if (vType !== 'optional' && vType !== 'ZodOptional' && vType !== 'default' && vType !== 'ZodDefault') {
        required.push(k);
      }
    }
    return withDesc({
      type: 'object',
      properties,
      ...(required.length > 0 ? { required } : {}),
      additionalProperties: false,
    });
  }
  if (type === 'string' || type === 'ZodString') return withDesc({ type: 'string' });
  if (type === 'number' || type === 'ZodNumber') {
    const isInt = def.format === 'safeint'
      || (Array.isArray(def.checks) && def.checks.some((c) => {
        const rec = asRecord(c);
        const innerDef = asRecord(asRecord(rec?._zod)?.def);
        return rec?.kind === 'int' || innerDef?.format === 'safeint';
      }));
    return withDesc({ type: isInt ? 'integer' : 'number' });
  }
  if (type === 'boolean' || type === 'ZodBoolean') return withDesc({ type: 'boolean' });
  if (type === 'null' || type === 'ZodNull') return withDesc({ type: 'null' });
  if (type === 'literal' || type === 'ZodLiteral') {
    const vals = Array.isArray(def.values) ? def.values : [def.value];
    return vals.length === 1
      ? withDesc({ const: vals[0], type: typeof vals[0] })
      : withDesc({ enum: vals });
  }
  if (type === 'enum' || type === 'ZodEnum') {
    const entries = asRecord(def.entries);
    const vals = Array.isArray(def.values) ? def.values : entries ? Object.values(entries) : [];
    return withDesc({ type: 'string', enum: vals });
  }
  if (type === 'array' || type === 'ZodArray') {
    const item = def.element ?? def.type;
    return withDesc({ type: 'array', items: zodLikeToJsonSchema(item) });
  }
  if (type === 'record' || type === 'ZodRecord') {
    return withDesc({ type: 'object', additionalProperties: zodLikeToJsonSchema(def.valueType) });
  }
  if (type === 'union' || type === 'ZodUnion') {
    const opts = Array.isArray(def.options) ? def.options.map(zodLikeToJsonSchema) : [];
    return withDesc({ anyOf: opts });
  }
  return withDesc({});
}

export function toolJsonSchema(tool: LlmTool): Record<string, unknown> {
  if (tool.inputJsonSchema) return tool.inputJsonSchema;
  if (tool.parameters) {
    const converted = zodLikeToJsonSchema(tool.parameters);
    if (Object.keys(converted).length > 0) return converted;
  }
  return { type: 'object', properties: {} };
}

export interface ProtocolToolResolution {
  readonly tools: readonly LlmTool[];
  readonly hasDeferredTools: boolean;
}

/**
 * Translates the unified Agent tool list (`deferLoading` + `discoveryFallback`)
 * into the wire-level tool subset for a specific protocol:
 * - Protocols with native server-side deferred tool search (e.g. Anthropic):
 *   drop `discoveryFallback` meta tools and keep deferred tools so the driver
 *   can emit vendor-native search + `defer_loading: true`.
 * - Protocols without native deferred tool search (OpenAI / Gemini / MiniMax / etc.):
 *   omit `deferLoading: true` tools from the wire payload and retain
 *   `discoveryFallback` meta tools only when deferred tools exist.
 */
export function resolveProtocolTools(
  tools: readonly LlmTool[] | undefined,
  options: { readonly nativeDeferredTools: boolean },
): ProtocolToolResolution {
  if (!tools || tools.length === 0) return { tools: [], hasDeferredTools: false };
  const hasDeferred = tools.some((t) => t.deferLoading === true);
  if (options.nativeDeferredTools && hasDeferred) {
    const filtered = tools.filter((t) => !t.discoveryFallback);
    return { tools: filtered, hasDeferredTools: filtered.some((t) => t.deferLoading === true) };
  }
  const filtered = tools.filter((t) => !t.deferLoading && (hasDeferred || !t.discoveryFallback));
  return { tools: filtered, hasDeferredTools: false };
}

export function buildAuthHeaders(endpoint: NativeLlmEndpointConfig, protocol: NativeProtocol): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const token = endpoint.token;
  if (protocol === 'anthropic') {
    headers['anthropic-version'] = ANTHROPIC_VERSION;
    if (token) {
      if (endpoint.bearer) headers['authorization'] = `Bearer ${token}`;
      else headers['x-api-key'] = token;
    }
  } else if (protocol === 'google') {
    if (token) {
      if (endpoint.bearer) headers['authorization'] = `Bearer ${token}`;
      else headers['x-goog-api-key'] = token;
    }
  } else if (token) {
    headers['authorization'] = `Bearer ${token}`;
  }
  return headers;
}

export type StopReason = AssistantMessage['stopReason'];
export type Usage = AssistantMessage['usage'];

export interface PartialToolCall {
  id: string;
  name: string;
  rawArgs: string;
  providerOptions?: ToolCallContentBlock['providerOptions'];
}

export interface StreamAccumulator {
  text: string;
  refusal: string;
  thinking: string;
  thinkingOptions?: ThinkingProviderOptions;
  thinkingBlocks?: ThinkingContentBlock[];
  redactedThinkingData?: string;
  textSignature?: string;
  blockReason?: string;
  readonly toolCalls: Map<string, PartialToolCall>;
  readonly toolCallsByIndex: Map<number, string>;
  rawFinishReason?: string;
  stopReason: StopReason;
  usage: Usage;
  reported: {
    input: boolean;
    output: boolean;
    cacheRead: boolean;
    cacheWrite: boolean;
  };
}

export function emptyUsage(): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

export function createAccumulator(): StreamAccumulator {
  return {
    text: '',
    refusal: '',
    thinking: '',
    toolCalls: new Map(),
    toolCallsByIndex: new Map(),
    stopReason: 'stop',
    usage: emptyUsage(),
    reported: { input: false, output: false, cacheRead: false, cacheWrite: false },
  };
}

export function serializeRawToolArgs(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw == null) return '{}';
  if (typeof raw === 'object') {
    try {
      return JSON.stringify(raw);
    } catch {
      return '{}';
    }
  }
  return String(raw);
}

export function parseToolArgs(raw: unknown): { args: Record<string, unknown>; inputError?: ToolCallContentBlock['inputError'] } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return { args: raw as Record<string, unknown> };
  }
  if (Array.isArray(raw)) {
    return {
      args: {},
      inputError: { message: 'Tool arguments must be a JSON object', raw: JSON.stringify(raw) },
    };
  }
  const trimmed = typeof raw === 'string' ? raw.trim() : String(raw ?? '').trim();
  if (!trimmed) return { args: {} };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { args: parsed as Record<string, unknown> };
    }
    return {
      args: {},
      inputError: { message: 'Tool arguments must be a JSON object', raw: trimmed },
    };
  } catch (error) {
    return {
      args: {},
      inputError: {
        message: error instanceof Error ? error.message : String(error),
        raw: trimmed,
      },
    };
  }
}

export function normalizeFinishReason(raw: string | undefined, hasTools: boolean): string | undefined {
  if (hasTools) return 'tool-calls';
  switch (raw) {
    case 'length':
    case 'max_tokens':
    case 'MAX_TOKENS':
    case 'incomplete':
      return 'length';
    case 'tool_calls':
    case 'tool_use':
    case 'function_call':
      return 'tool-calls';
    case 'content_filter':
    case 'refusal':
    case 'SAFETY':
    case 'RECITATION':
    case 'BLOCKLIST':
    case 'PROHIBITED_CONTENT':
    case 'SPII':
    case 'IMAGE_SAFETY':
      return 'content-filter';
    case 'MALFORMED_FUNCTION_CALL':
    case 'UNEXPECTED_TOOL_CALL':
    case 'insufficient_system_resource':
    case 'error':
      return 'error';
    case 'stop':
    case 'end_turn':
    case 'STOP':
    case 'completed':
      return 'stop';
    default:
      return raw;
  }
}

const EXTRA_ERROR_STATUS_MAP: Readonly<Record<string, number>> = {
  invalid_api_key: 401,
  unauthorized: 401,
  forbidden: 403,
  too_many_requests: 429,
  rate_limit: 429,
  bad_gateway: 502,
  gateway_timeout: 504,
  overloaded: 529,
};

export function extractErrorStatusFromPayload(errorField: unknown): number {
  const err = streamPartError(errorField) as { statusCode?: number };
  if (typeof err.statusCode === 'number') return err.statusCode;
  const rec = asRecord(errorField);
  if (rec) {
    const inner = asRecord(rec.error) ?? rec;
    for (const candidate of [inner.statusCode, inner.status, inner.code]) {
      if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 400 && candidate < 600) {
        return candidate;
      }
      if (typeof candidate === 'string') {
        const trimmed = candidate.trim();
        const asNum = Number(trimmed);
        if (Number.isInteger(asNum) && asNum >= 400 && asNum < 600) return asNum;
        const mapped = EXTRA_ERROR_STATUS_MAP[trimmed.toLowerCase()];
        if (mapped !== undefined) return mapped;
      }
    }
    if (typeof inner.type === 'string') {
      const mapped = EXTRA_ERROR_STATUS_MAP[inner.type.trim().toLowerCase()];
      if (mapped !== undefined) return mapped;
    }
  }
  return 502;
}

/** Validates non-streaming payload envelope and raises a NormalizedProviderError for inline `{ error }` bodies. */
export function assertNonStreamingEnvelope(
  protocol: NativeProtocol,
  payload: unknown,
  hasNonEmptyPayload: boolean,
  hasValidStructure: boolean,
  headers?: Headers,
): Record<string, unknown> {
  const rec = asRecord(payload);
  if (!rec) {
    throw new ProviderProtocolError('invalid-response');
  }
  if (rec.error !== undefined && rec.error !== null && !hasNonEmptyPayload) {
    const status = extractErrorStatusFromPayload(rec.error);
    let bodyText: string;
    try {
      bodyText = JSON.stringify(payload);
    } catch {
      bodyText = String(rec.error);
    }
    throw new NormalizedProviderError(status, bodyText, headers ?? new Headers(), { protocol });
  }
  if (!hasValidStructure) {
    throw new ProviderProtocolError('invalid-response');
  }
  return rec;
}

export function finalizeAssistantMessage(
  protocol: NativeProtocol,
  ctx: ProtocolDecoderContext,
  acc: StreamAccumulator,
): AssistantMessage {
  if (ctx.endpoint.family === 'openai' && acc.reported.input) {
    acc.reported.cacheRead = true;
  }
  const content: ContentBlock[] = [];
  const hasTools = acc.toolCalls.size > 0;
  if (acc.thinkingBlocks && acc.thinkingBlocks.length > 0) {
    for (const block of acc.thinkingBlocks) {
      if (
        block.thinking
        || block.providerOptions?.anthropic?.redactedData
        || block.providerOptions?.anthropic?.signature
        || block.providerOptions?.openai?.itemId
        || block.providerOptions?.openai?.reasoningEncryptedContent
        || block.providerOptions?.google?.thoughtSignature
      ) {
        content.push(block);
      }
    }
  } else {
    if (acc.redactedThinkingData) {
      content.push({
        type: 'thinking',
        thinking: '',
        providerOptions: { anthropic: { redactedData: acc.redactedThinkingData } },
      });
    }
    if (acc.thinking || acc.thinkingOptions) {
      const block: ThinkingContentBlock = {
        type: 'thinking',
        thinking: acc.thinking,
        ...(acc.thinkingOptions ? { providerOptions: acc.thinkingOptions } : {}),
      };
      content.push(block);
    } else if (protocol === 'openai-chat' && hasTools && shouldEnsureNativeToolCallReasoning(ctx.model)) {
      content.push({
        type: 'thinking',
        thinking: NATIVE_TOOL_CALL_REASONING_PLACEHOLDER,
      });
    }
  }
  let resolvedText = ctx.encoded.promptStructured && !hasTools
    ? normalizePromptStructuredText(acc.text)
    : acc.text;
  if (ctx.options?.outputSchema && !hasTools && resolvedText.trim()) {
    const parsed = parseLenientJsonObject(resolvedText);
    if (parsed !== undefined) {
      resolvedText = JSON.stringify(parsed);
    }
  }
  if (resolvedText) {
    content.push({
      type: 'text',
      text: resolvedText,
      ...(acc.textSignature ? { providerOptions: { google: { thoughtSignature: acc.textSignature } } } : {}),
    });
  }
  for (const call of acc.toolCalls.values()) {
    const { args, inputError } = parseToolArgs(call.rawArgs);
    content.push({
      type: 'toolCall',
      id: call.id,
      name: ctx.encoded.toolNames.fromWire(call.name),
      arguments: args,
      ...(inputError ? { inputError } : {}),
      ...(call.providerOptions ? { providerOptions: call.providerOptions } : {}),
    });
  }
  const total = acc.usage.totalTokens || (acc.usage.input + acc.usage.output);
  const hasRefusalOnly = Boolean(acc.refusal.trim()) && !resolvedText.trim() && !hasTools;
  const finish = resolveFinish({
    finishReason: hasRefusalOnly ? 'content-filter' : normalizeFinishReason(acc.rawFinishReason, hasTools),
    rawFinishReason: hasRefusalOnly ? `refusal: ${acc.refusal.trim()}` : acc.rawFinishReason,
    refusal: hasRefusalOnly ? acc.refusal.trim() : undefined,
    providerMetadata: acc.blockReason ? { google: { promptFeedback: { blockReason: acc.blockReason } } } : undefined,
    hasText: Boolean(resolvedText.trim()),
    hasToolCalls: hasTools,
  });
  return {
    role: 'assistant',
    content,
    api: ctx.model.api,
    provider: ctx.model.provider,
    model: ctx.model.id,
    usage: {
      ...acc.usage,
      totalTokens: total,
      reported: {
        input: acc.reported.input,
        output: acc.reported.output,
        totalTokens: acc.reported.input || acc.reported.output,
        cacheRead: acc.reported.cacheRead,
        cacheWrite: acc.reported.cacheWrite,
        ...(acc.usage.reasoning !== undefined ? { reasoning: true } : {}),
      },
    },
    stopReason: finish.stopReason,
    ...(finish.errorMessage ? { errorMessage: finish.errorMessage } : {}),
    timestamp: Date.now(),
  };
}
