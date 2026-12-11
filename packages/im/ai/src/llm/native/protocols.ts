/**
 * Zero-dependency production request encoders for the 4 native LLM protocols:
 * - OpenAI Chat Completions (`/chat/completions`)
 * - OpenAI Responses (`/responses`)
 * - Anthropic Messages (`/messages`)
 * - Google Gemini (`/models/{model}:streamGenerateContent?alt=sse`)
 */
import type { Context } from '../types/context.js';
import { isLlmAgentMessage, type ToolResultMessage, type UserMessage } from '../types/agent-message.js';
import { isMediaContentBlock, type TextContentBlock } from '../types/content-block.js';
import type { LlmTool } from '../types/tool.js';
import type { Model } from '../types/model.js';
import { resolveEffectiveOutputTokens, type StreamOptions } from '../llm-api-runtime.js';
import { appendEndpointPath } from '../sdk-endpoints.js';
import { repairAgentMessagesForLlm } from '../repair-agent-messages.js';
import { structuredOutputMode, withStructuredOutputInstruction } from '../bridge/prompt-structured-output.js';
import {
  emitCachePlan,
  resolveCachePlanProtocol,
  type AnthropicCachePlan,
  type DeepSeekCachePlan,
  type GoogleCachePlan,
  type OpenAiCachePlan,
} from '../prompt-cache.js';
import { createToolNameCodec, type ToolNameCodec } from '../bridge/tool-name-wire.js';
import {
  DEFAULT_PROVIDER_MEDIA,
  mediaBlockPlaceholder,
  mediaRefToInline,
  type ProviderMediaKind,
} from '../convert/media-blocks.js';
import { isRuntimeContextMarkerText, RUNTIME_CONTEXT_MARKER } from '../types/runtime-context.js';
import type { NativeLlmEndpointConfig, NativeProtocol } from './types.js';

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
  readonly toolNames: ToolNameCodec;
  readonly observation: {
    readonly system?: unknown;
    readonly messages: readonly unknown[];
    readonly tools: readonly NativeObservationTool[];
    readonly outputSchema?: Record<string, unknown>;
  };
}

const ANTHROPIC_VERSION = '2023-06-01';
const ANTHROPIC_DEFER_BETA = 'advanced-tool-use-2025-11-20';
const GS_URI_RE = /^gs:\/\//iu;
const DATA_URI_MIME_RE = /^data:([^;,]+);base64,/iu;
const GOOGLE_FILES_URI_RE = /^https:\/\/generativelanguage\.googleapis\.com\/[^?#]*\/files\/[^?#]+/iu;
const OPENAI_REASONING_MODEL_RE = /^(?:gpt-[56]|o[134])(?=$|[^0-9])/iu;
export const NATIVE_TOOL_CALL_REASONING_PLACEHOLDER = '\u200b';

function isOpenAiReasoningModel(endpoint: NativeLlmEndpointConfig, model: Model): boolean {
  return endpoint.family === 'openai' && (model.reasoning === true || OPENAI_REASONING_MODEL_RE.test(endpoint.modelId));
}

function isResponsesReasoningModel(model: Model, modelId: string): boolean {
  return model.reasoning === true || OPENAI_REASONING_MODEL_RE.test(modelId);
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

type NormalizedUserPart =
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

function unsupportedMediaPlaceholder(part: Extract<NormalizedUserPart, { type: 'file' }>): string {
  const detail = part.fileName ?? (part.isUrl ? part.data : undefined);
  return `[附件: ${part.mediaType}${detail ? ` ${detail}` : ''}]`;
}

function normalizeUserParts(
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

function modelMediaCapabilities(model: Model): readonly ProviderMediaKind[] {
  const kinds = (model.input ?? []).filter((k): k is ProviderMediaKind => k !== 'text');
  return kinds.length > 0 ? kinds : (model.input ? [] : DEFAULT_PROVIDER_MEDIA);
}

function extractToolResultText(msg: ToolResultMessage): string {
  if (typeof msg.content === 'string') return msg.content;
  return msg.content
    .filter((b): b is TextContentBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
}

function isMidConversationSystem(msg: unknown): msg is { readonly role: 'system' | 'developer'; readonly content: string } {
  return !!msg && typeof msg === 'object'
    && ((msg as { role?: unknown }).role === 'system' || (msg as { role?: unknown }).role === 'developer')
    && typeof (msg as { content?: unknown }).content === 'string';
}

const GEMINI_STRIPPED_SCHEMA_KEYS = new Set([
  '$schema',
  '$defs',
  'definitions',
  '$ref',
  'additionalProperties',
  'title',
  'default',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'allOf',
  'examples',
  '$id',
  '$comment',
  'propertyNames',
  'const',
]);

function resolveLocalSchemaRef(root: unknown, ref: string): Record<string, unknown> | undefined {
  if (ref === '#' && root && typeof root === 'object' && !Array.isArray(root)) {
    return root as Record<string, unknown>;
  }
  if (!ref.startsWith('#/') || !root || typeof root !== 'object') return undefined;
  const segments = ref.slice(2).split('/').map((seg) => {
    const unescaped = seg.replace(/~1/g, '/').replace(/~0/g, '~');
    try {
      return decodeURIComponent(unescaped);
    } catch {
      return unescaped;
    }
  });
  let current: unknown = root;
  for (const segment of segments) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined;
    if (!Object.hasOwn(current, segment)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current && typeof current === 'object' && !Array.isArray(current)
    ? current as Record<string, unknown>
    : undefined;
}

function sanitizeSchemaNodeForGemini(
  schema: unknown,
  root: unknown,
  visitedRefs: ReadonlySet<string>,
): unknown {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map((item) => sanitizeSchemaNodeForGemini(item, root, visitedRefs));

  let src = schema as Record<string, unknown>;
  let activeVisited = visitedRefs;

  if (typeof src.$ref === 'string') {
    const ref = src.$ref;
    const target = resolveLocalSchemaRef(root, ref);
    if (!visitedRefs.has(ref) && target) {
      const nextVisited = new Set(visitedRefs);
      nextVisited.add(ref);
      const { $ref: _ignoredRef, ...siblings } = src;
      return sanitizeSchemaNodeForGemini({ ...target, ...siblings }, root, nextVisited);
    }
    // Circular or unresolved $ref: drop $ref and keep a safe fallback type on the node.
    const { $ref: _droppedRef, ...rest } = src;
    if (visitedRefs.has(ref) && target && typeof target.type === 'string' && target.type !== 'array') {
      src = { type: target.type, ...rest };
    } else {
      src = rest;
    }
    activeVisited = visitedRefs;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (GEMINI_STRIPPED_SCHEMA_KEYS.has(k)) continue;
    if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        props[pk] = sanitizeSchemaNodeForGemini(pv, root, activeVisited);
      }
      out.properties = props;
      continue;
    }
    out[k] = sanitizeSchemaNodeForGemini(v, root, activeVisited);
  }
  if (src.const !== undefined) {
    out.enum = [src.const];
    if (!out.type) {
      const constType = typeof src.const;
      if (constType === 'string' || constType === 'number' || constType === 'boolean') {
        out.type = constType;
      } else if (src.const === null) {
        out.type = 'string';
        out.nullable = true;
      }
    }
  }
  // Collapse nullable `anyOf`/`oneOf` like `[{ type: 'string' }, { type: 'null' }]` into `{ type: 'string', nullable: true }`.
  for (const key of ['anyOf', 'oneOf'] as const) {
    if (Array.isArray(out[key])) {
      const branches = out[key] as unknown[];
      const nonNull = branches.filter((b) => !(b && typeof b === 'object' && (b as Record<string, unknown>).type === 'null'));
      if (nonNull.length < branches.length && nonNull.length === 1 && nonNull[0] && typeof nonNull[0] === 'object') {
        delete out[key];
        Object.assign(out, nonNull[0] as Record<string, unknown>);
        out.nullable = true;
      }
    }
  }
  if (Array.isArray(out.type)) {
    const originalLength = out.type.length;
    const nonNull = out.type.filter((t) => t !== 'null');
    out.type = nonNull[0] ?? 'string';
    if (nonNull.length < originalLength) out.nullable = true;
  }
  if (
    (out.type === 'object' || out.type === 'OBJECT')
    && out.properties
    && typeof out.properties === 'object'
    && !Array.isArray(out.properties)
    && Object.keys(out.properties).length === 0
  ) {
    delete out.properties;
    delete out.required;
  }
  if (Array.isArray(out.required) && out.required.length === 0) {
    delete out.required;
  }
  if (!out.type && !out.anyOf && !out.oneOf && !out.enum && !out.properties) {
    out.type = 'string';
  }
  return out;
}

export function sanitizeSchemaForGemini(schema: unknown): unknown {
  return sanitizeSchemaNodeForGemini(schema, schema, new Set());
}

/**
 * Zero-dependency structural Zod (v4 `_zod.def` & v3 `_def`) → JSON Schema converter
 * used when a tool only passes `parameters: z.object(...)` without `inputJsonSchema`.
 */
export function zodLikeToJsonSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== 'object') return {};
  const obj = schema as Record<string, any>;
  if (typeof obj.toJSONSchema === 'function') {
    try {
      return obj._zod
        ? (obj.toJSONSchema({ io: 'input', unrepresentable: 'any' }) as Record<string, unknown>)
        : (obj.toJSONSchema() as Record<string, unknown>);
    } catch {
      try {
        return obj.toJSONSchema({ unrepresentable: 'any' }) as Record<string, unknown>;
      } catch {
        // Fall through to structural traversal for custom or unrepresentable nodes.
      }
    }
  }
  if (typeof obj.toJsonSchema === 'function') {
    try {
      return obj.toJsonSchema() as Record<string, unknown>;
    } catch {
      // Fall through to structural traversal.
    }
  }
  const def = obj._zod?.def ?? obj._def;
  if (!def || typeof def !== 'object') return {};
  const desc = typeof obj.description === 'string' ? obj.description : typeof def.description === 'string' ? def.description : undefined;
  const withDesc = (s: Record<string, unknown>) => (desc && !s.description ? { ...s, description: desc } : s);
  const type: string = typeof def.type === 'string' ? def.type : (def.typeName ?? '');

  if (type === 'optional' || type === 'ZodOptional') {
    return withDesc(zodLikeToJsonSchema(def.innerType));
  }
  if (type === 'default' || type === 'ZodDefault') {
    const inner = zodLikeToJsonSchema(def.innerType);
    const defaultVal = typeof def.defaultValue === 'function' ? def.defaultValue() : def.defaultValue;
    return withDesc(defaultVal !== undefined ? { ...inner, default: defaultVal } : inner);
  }
  if (type === 'nullable' || type === 'ZodNullable') {
    const inner = zodLikeToJsonSchema(def.innerType);
    return withDesc({ anyOf: [inner, { type: 'null' }] });
  }
  if (type === 'object' || type === 'ZodObject') {
    const shape = typeof def.shape === 'function' ? def.shape() : (def.shape ?? {});
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [k, v] of Object.entries(shape as Record<string, any>)) {
      const vDef = v?._zod?.def ?? v?._def;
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
    const isInt = def.format === 'safeint' || (Array.isArray(def.checks) && def.checks.some((c: any) => c?.kind === 'int' || c?._zod?.def?.format === 'safeint'));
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
    const vals = Array.isArray(def.values) ? def.values : def.entries ? Object.values(def.entries) : [];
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

function toolJsonSchema(tool: LlmTool): Record<string, unknown> {
  if (tool.inputJsonSchema) return tool.inputJsonSchema;
  if (tool.parameters) {
    const converted = zodLikeToJsonSchema(tool.parameters);
    if (Object.keys(converted).length > 0) return converted;
  }
  return { type: 'object', properties: {} };
}

function buildAuthHeaders(endpoint: NativeLlmEndpointConfig, protocol: NativeProtocol): Record<string, string> {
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
  } else {
    if (token) headers['authorization'] = `Bearer ${token}`;
  }
  return headers;
}

function toDataUrl(part: Extract<NormalizedUserPart, { type: 'file' }>): string {
  if (part.isUrl) return part.data;
  return part.data.startsWith('data:') ? part.data : `data:${part.mediaType};base64,${part.data}`;
}

function encodeOpenAiChat(
  endpoint: NativeLlmEndpointConfig,
  model: Model,
  context: Context,
  options: StreamOptions | undefined,
  stream: boolean,
): EncodedNativeRequest {
  const hasTools = Boolean(context.tools && context.tools.length > 0);
  const hasNativeOutputSchema = Boolean(options?.outputSchema && structuredOutputMode(model) !== 'prompt' && !hasTools);
  const promptStructured = Boolean(options?.outputSchema) && !hasNativeOutputSchema;
  const effective = promptStructured && options?.outputSchema
    ? withStructuredOutputInstruction(context, options.outputSchema)
    : context;
  const repaired = effective.preRepaired ? effective.messages : repairAgentMessagesForLlm(effective.messages);
  const toolNames = createToolNameCodec((effective.tools ?? []).map((t) => t.name), model.sdk);
  const midSystemRole = model.compat?.midConversationSystem ?? 'system';
  const isGroq = /(?:^|\/\/)api\.groq\.com(?:\/|$|:)/iu.test(endpoint.baseUrl);
  const reasoningField = isGroq ? 'reasoning' : 'reasoning_content';
  const ensureReasoning = shouldEnsureNativeToolCallReasoning(model);
  const mediaCaps = modelMediaCapabilities(model);
  const trimmedSystem = effective.systemPrompt.trim() || undefined;
  const isReasoning = isOpenAiReasoningModel(endpoint, model);

  const messages: Record<string, unknown>[] = [];
  if (trimmedSystem) {
    const sysRole = (model.compat?.supportsDeveloperRole ?? isReasoning) ? 'developer' : 'system';
    messages.push({ role: sysRole, content: trimmedSystem });
  }
  for (const rawMsg of repaired) {
    if (isMidConversationSystem(rawMsg)) {
      if (midSystemRole !== 'none' && rawMsg.content.trim()) {
        messages.push({ role: midSystemRole, content: rawMsg.content });
      }
      continue;
    }
    if (!isLlmAgentMessage(rawMsg)) continue;
    const msg = rawMsg;
    if (msg.role === 'user') {
      const parts = normalizeUserParts(msg, mediaCaps);
      const hasFiles = parts.some((p) => p.type === 'file');
      if (hasFiles) {
        const content: Record<string, unknown>[] = [];
        for (const p of parts) {
          if (p.type === 'text') {
            content.push({ type: 'text', text: p.text });
          } else if (p.isImage && !(p.isUrl && GS_URI_RE.test(p.data))) {
            content.push({ type: 'image_url', image_url: { url: toDataUrl(p) } });
          } else {
            content.push({ type: 'text', text: unsupportedMediaPlaceholder(p) });
          }
        }
        messages.push({ role: 'user', content });
      } else if (parts.length === 1 && parts[0]?.type === 'text') {
        messages.push({ role: 'user', content: parts[0].text });
      } else {
        messages.push({
          role: 'user',
          content: parts.map((p) => ({ type: 'text', text: p.type === 'text' ? p.text : '' })),
        });
      }
    } else if (msg.role === 'assistant') {
      const textParts: string[] = [];
      const thinkingParts: string[] = [];
      const toolCalls: Record<string, unknown>[] = [];
      for (const block of msg.content) {
        if (block.type === 'text' && block.text) textParts.push(block.text);
        else if (block.type === 'thinking' && block.thinking) thinkingParts.push(block.thinking);
        else if (block.type === 'toolCall') {
          toolCalls.push({
            id: block.id,
            type: 'function',
            function: { name: toolNames.toWire(block.name), arguments: JSON.stringify(block.arguments ?? {}) },
          });
        }
      }
      const entry: Record<string, unknown> = {
        role: 'assistant',
        content: textParts.length > 0 ? textParts.join('\n') : null,
      };
      if (toolCalls.length > 0) entry.tool_calls = toolCalls;
      if (ensureReasoning && toolCalls.length > 0) {
        entry[reasoningField] = thinkingParts.length > 0 ? thinkingParts.join('\n') : NATIVE_TOOL_CALL_REASONING_PLACEHOLDER;
      } else if (thinkingParts.length > 0) {
        entry[reasoningField] = thinkingParts.join('\n');
      }
      messages.push(entry);
    } else if (msg.role === 'toolResult') {
      messages.push({
        role: 'tool',
        tool_call_id: msg.toolCallId,
        content: extractToolResultText(msg),
      });
    }
  }

  const maxTokens = options?.maxTokens ?? resolveEffectiveOutputTokens({ declared: model.maxTokens });
  const includeTemp = options?.temperature !== undefined && (!isReasoning || options.temperature === 1);
  const body: Record<string, unknown> = {
    model: endpoint.modelId,
    messages,
    stream,
    ...(stream && model.compat?.includeUsage !== false ? { stream_options: { include_usage: true } } : {}),
    ...(includeTemp ? { temperature: options.temperature } : {}),
    ...(maxTokens !== undefined
      ? (isReasoning ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens })
      : {}),
  };

  const obsTools: NativeObservationTool[] = [];
  if (effective.tools && effective.tools.length > 0) {
    body.tools = effective.tools.map((tool) => {
      const schema = toolJsonSchema(tool);
      const wireName = toolNames.toWire(tool.name);
      obsTools.push({ name: wireName, description: tool.description, inputSchema: schema });
      return {
        type: 'function',
        function: {
          name: wireName,
          description: tool.description,
          parameters: schema,
        },
      };
    });
    if (options?.toolChoice !== undefined) {
      body.tool_choice = options.toolChoice;
    }
  }

  if (hasNativeOutputSchema && options?.outputSchema) {
    body.response_format = {
      type: 'json_schema',
      json_schema: { name: 'structured_reply', strict: false, schema: options.outputSchema },
    };
  }

  const thinkingLevel = options?.thinkingLevel ?? model.thinkingLevel;
  if (isGroq && /gpt-oss/iu.test(endpoint.modelId)) {
    body.reasoning_effort = thinkingLevel && thinkingLevel !== 'off' ? thinkingLevel : 'low';
  } else if (thinkingLevel && thinkingLevel !== 'off' && endpoint.family === 'openai') {
    body.reasoning_effort = thinkingLevel;
  }

  const cachePlan = emitCachePlan({
    protocol: resolveCachePlanProtocol('openai-chat', endpoint.family),
    family: endpoint.family,
    provider: model.provider,
    modelId: endpoint.modelId,
    systemPrompt: effective.systemPrompt,
    systemPromptCacheBreakpoint: effective.systemPromptCacheBreakpoint,
    hasTools: Boolean(effective.tools && effective.tools.length > 0),
    promptCache: options?.promptCache,
    promptCacheKey: options?.promptCacheKey,
    promptCacheRetention: options?.promptCacheRetention,
    sessionId: options?.sessionId,
    promptCacheRouting: model.promptCacheRouting,
    compatPromptCacheKey: model.compat?.promptCacheKey ?? endpoint.compat?.promptCacheKey,
  }) as OpenAiCachePlan | DeepSeekCachePlan;

  if (cachePlan.promptCacheKey) {
    body.prompt_cache_key = cachePlan.promptCacheKey;
    if (cachePlan.promptCacheRetention) {
      body.prompt_cache_retention = cachePlan.promptCacheRetention;
    }
  }

  return {
    url: appendEndpointPath(endpoint.baseUrl, 'chat/completions'),
    headers: buildAuthHeaders(endpoint, 'openai-chat'),
    body,
    promptStructured,
    toolNames,
    observation: {
      ...(trimmedSystem ? { system: trimmedSystem } : {}),
      messages: messages.filter((m) => m.role !== 'system' && m.role !== 'developer'),
      tools: obsTools,
      ...(hasNativeOutputSchema && options?.outputSchema ? { outputSchema: options.outputSchema } : {}),
    },
  };
}

function encodeOpenAiResponses(
  endpoint: NativeLlmEndpointConfig,
  model: Model,
  context: Context,
  options: StreamOptions | undefined,
  stream: boolean,
): EncodedNativeRequest {
  const hasTools = Boolean(context.tools && context.tools.length > 0);
  const hasNativeOutputSchema = Boolean(options?.outputSchema && structuredOutputMode(model) !== 'prompt' && !hasTools);
  const promptStructured = Boolean(options?.outputSchema) && !hasNativeOutputSchema;
  const effective = promptStructured && options?.outputSchema
    ? withStructuredOutputInstruction(context, options.outputSchema)
    : context;
  const repaired = effective.preRepaired ? effective.messages : repairAgentMessagesForLlm(effective.messages);
  const toolNames = createToolNameCodec((effective.tools ?? []).map((t) => t.name), model.sdk);
  const midSystemRole = model.compat?.midConversationSystem ?? 'developer';
  const mediaCaps = modelMediaCapabilities(model);
  const openaiProviderOpts = {
    ...(model.providerOptions?.openai as Record<string, unknown> | undefined),
    ...(endpoint.providerOptions?.openai as Record<string, unknown> | undefined),
  };
  const storeEnabled = openaiProviderOpts.store !== false;
  const isReasoning = isResponsesReasoningModel(model, endpoint.modelId);
  const trimmedSystem = effective.systemPrompt.trim() || undefined;

  const input: Record<string, unknown>[] = [];
  for (const rawMsg of repaired) {
    if (isMidConversationSystem(rawMsg)) {
      if (midSystemRole !== 'none' && rawMsg.content.trim()) {
        input.push({ role: midSystemRole, content: [{ type: 'input_text', text: rawMsg.content }] });
      }
      continue;
    }
    if (!isLlmAgentMessage(rawMsg)) continue;
    const msg = rawMsg;
    if (msg.role === 'user') {
      const parts = normalizeUserParts(msg, mediaCaps);
      const content: Record<string, unknown>[] = [];
      for (const p of parts) {
        if (p.type === 'text') {
          content.push({ type: 'input_text', text: p.text });
        } else if (p.isImage && !(p.isUrl && GS_URI_RE.test(p.data))) {
          content.push({ type: 'input_image', image_url: toDataUrl(p) });
        } else {
          content.push({ type: 'input_text', text: unsupportedMediaPlaceholder(p) });
        }
      }
      input.push({ role: 'user', content: content.length ? content : [{ type: 'input_text', text: '' }] });
    } else if (msg.role === 'assistant') {
      const textParts: string[] = [];
      for (const block of msg.content) {
        if (block.type === 'thinking') {
          const itemId = block.providerOptions?.openai?.itemId;
          const encrypted = block.providerOptions?.openai?.reasoningEncryptedContent;
          if (itemId && storeEnabled) {
            input.push({ type: 'item_reference', id: itemId });
          } else if (encrypted) {
            input.push({
              type: 'reasoning',
              ...(itemId ? { id: itemId } : {}),
              encrypted_content: encrypted,
              summary: block.thinking ? [{ type: 'summary_text', text: block.thinking }] : [],
            });
          }
        } else if (block.type === 'text' && block.text) {
          textParts.push(block.text);
        } else if (block.type === 'toolCall') {
          if (textParts.length > 0) {
            input.push({ role: 'assistant', content: [{ type: 'output_text', text: textParts.splice(0).join('\n') }] });
          }
          input.push({
            type: 'function_call',
            call_id: block.id,
            name: toolNames.toWire(block.name),
            arguments: JSON.stringify(block.arguments ?? {}),
          });
        }
      }
      if (textParts.length > 0) {
        input.push({ role: 'assistant', content: [{ type: 'output_text', text: textParts.join('\n') }] });
      }
    } else if (msg.role === 'toolResult') {
      input.push({
        type: 'function_call_output',
        call_id: msg.toolCallId,
        output: extractToolResultText(msg),
      });
    }
  }

  const maxTokens = options?.maxTokens ?? resolveEffectiveOutputTokens({ declared: model.maxTokens });
  const includeTemp = options?.temperature !== undefined && (!isReasoning || options.temperature === 1);
  const thinkingLevel = options?.thinkingLevel ?? model.thinkingLevel;
  const baseInclude = Array.isArray(openaiProviderOpts.include)
    ? openaiProviderOpts.include.filter((item): item is string => typeof item === 'string')
    : [];
  const include = !storeEnabled && isReasoning
    ? [...new Set([...baseInclude, 'reasoning.encrypted_content'])]
    : baseInclude;
  const cachePlan = emitCachePlan({
    protocol: 'openai-responses',
    family: endpoint.family,
    provider: model.provider,
    modelId: endpoint.modelId,
    systemPrompt: effective.systemPrompt,
    systemPromptCacheBreakpoint: effective.systemPromptCacheBreakpoint,
    hasTools: Boolean(effective.tools && effective.tools.length > 0),
    promptCache: options?.promptCache,
    promptCacheKey: options?.promptCacheKey,
    promptCacheRetention: options?.promptCacheRetention,
    sessionId: options?.sessionId,
    promptCacheRouting: model.promptCacheRouting,
    compatPromptCacheKey: model.compat?.promptCacheKey ?? endpoint.compat?.promptCacheKey,
  }) as OpenAiCachePlan;
  const body: Record<string, unknown> = {
    model: endpoint.modelId,
    ...(trimmedSystem ? { instructions: trimmedSystem } : {}),
    input,
    stream,
    ...(maxTokens !== undefined ? { max_output_tokens: maxTokens } : {}),
    ...(includeTemp ? { temperature: options.temperature } : {}),
    ...(thinkingLevel && thinkingLevel !== 'off' ? { reasoning: { effort: thinkingLevel } } : {}),
    ...(!storeEnabled ? { store: false } : {}),
    ...(include.length > 0 ? { include } : {}),
    ...(cachePlan.promptCacheKey ? { prompt_cache_key: cachePlan.promptCacheKey } : {}),
    ...(cachePlan.promptCacheKey && cachePlan.promptCacheRetention ? { prompt_cache_retention: cachePlan.promptCacheRetention } : {}),
  };

  const obsTools: NativeObservationTool[] = [];
  if (effective.tools && effective.tools.length > 0) {
    body.tools = effective.tools.map((tool) => {
      const schema = toolJsonSchema(tool);
      const wireName = toolNames.toWire(tool.name);
      obsTools.push({ name: wireName, description: tool.description, inputSchema: schema });
      return {
        type: 'function',
        name: wireName,
        description: tool.description,
        parameters: schema,
      };
    });
    if (options?.toolChoice !== undefined) {
      body.tool_choice = options.toolChoice;
    }
  }

  if (hasNativeOutputSchema && options?.outputSchema) {
    body.text = {
      format: { type: 'json_schema', name: 'structured_reply', strict: false, schema: options.outputSchema },
    };
  }

  return {
    url: appendEndpointPath(endpoint.baseUrl, 'responses'),
    headers: buildAuthHeaders(endpoint, 'openai-responses'),
    body,
    promptStructured,
    toolNames,
    observation: {
      ...(trimmedSystem ? { system: trimmedSystem } : {}),
      messages: input,
      tools: obsTools,
      ...(hasNativeOutputSchema && options?.outputSchema ? { outputSchema: options.outputSchema } : {}),
    },
  };
}

function isAnthropicMessageCacheable(msg: Record<string, unknown>): boolean {
  const content = msg.content;
  if (!Array.isArray(content) || content.length === 0) return false;
  const last = content.at(-1) as Record<string, unknown> | undefined;
  if (!last) return false;
  if (last.type === 'thinking' || last.type === 'redacted_thinking') return false;
  if (last.type === 'text' && typeof last.text === 'string' && !last.text.trim()) return false;
  return true;
}

function markAnthropicMessageCache(msg: Record<string, unknown>): void {
  const content = msg.content;
  if (!Array.isArray(content) || content.length === 0) return;
  if (msg.role === 'user') {
    const marker = content.findIndex(
      (part: any, index: number) => index > 0 && part?.type === 'text' && typeof part.text === 'string' && isRuntimeContextMarkerText(part.text),
    );
    if (marker >= 1) {
      const anchor = content.findIndex((part: any) => part?.type === 'text' && typeof part.text === 'string' && part.text.trim().length > 0);
      if (anchor >= 0 && anchor < marker) {
        (content[anchor] as Record<string, unknown>).cache_control = { type: 'ephemeral' };
        return;
      }
      const beforeMarker = content[marker - 1] as Record<string, unknown> | undefined;
      if (beforeMarker && beforeMarker.type !== 'thinking' && beforeMarker.type !== 'redacted_thinking') {
        beforeMarker.cache_control = { type: 'ephemeral' };
        return;
      }
    }
  }
  const lastBlock = content[content.length - 1] as Record<string, unknown>;
  lastBlock.cache_control = { type: 'ephemeral' };
}

function encodeAnthropic(
  endpoint: NativeLlmEndpointConfig,
  model: Model,
  context: Context,
  options: StreamOptions | undefined,
  stream: boolean,
): EncodedNativeRequest {
  const promptStructured = Boolean(options?.outputSchema) && structuredOutputMode(model) === 'prompt';
  const effective = promptStructured && options?.outputSchema
    ? withStructuredOutputInstruction(context, options.outputSchema)
    : context;
  const repaired = effective.preRepaired ? effective.messages : repairAgentMessagesForLlm(effective.messages);
  const toolNames = createToolNameCodec((effective.tools ?? []).map((t) => t.name), model.sdk);
  const mediaCaps = modelMediaCapabilities(model);
  const isGemini3 = /gemini-3/iu.test(endpoint.modelId);

  const messages: Record<string, unknown>[] = [];
  for (const rawMsg of repaired) {
    if (isMidConversationSystem(rawMsg)) {
      continue;
    }
    if (!isLlmAgentMessage(rawMsg)) continue;
    const msg = rawMsg;
    if (msg.role === 'user') {
      const parts = normalizeUserParts(msg, mediaCaps);
      const blocks: Record<string, unknown>[] = [];
      for (const p of parts) {
        if (p.type === 'text') {
          blocks.push({ type: 'text', text: p.text });
        } else if (p.isImage && !(p.isUrl && GS_URI_RE.test(p.data))) {
          if (p.isUrl) {
            blocks.push({ type: 'image', source: { type: 'url', url: p.data } });
          } else {
            blocks.push({
              type: 'image',
              source: {
                type: 'base64',
                media_type: p.mediaType,
                data: p.data.replace(/^data:[^;]+;base64,/i, ''),
              },
            });
          }
        } else if (p.mediaType.toLowerCase() === 'application/pdf') {
          if (!p.isUrl) {
            blocks.push({
              type: 'document',
              source: {
                type: 'base64',
                media_type: 'application/pdf',
                data: p.data.replace(/^data:[^;]+;base64,/i, ''),
              },
            });
          } else if (/^https?:\/\//iu.test(p.data)) {
            blocks.push({
              type: 'document',
              source: {
                type: 'url',
                url: p.data,
              },
            });
          } else {
            blocks.push({ type: 'text', text: unsupportedMediaPlaceholder(p) });
          }
        } else {
          blocks.push({ type: 'text', text: unsupportedMediaPlaceholder(p) });
        }
      }
      if (blocks.length === 0) blocks.push({ type: 'text', text: '' });
      messages.push({ role: 'user', content: blocks });
    } else if (msg.role === 'assistant') {
      const thinkingBlocks: Record<string, unknown>[] = [];
      const textBlocks: Record<string, unknown>[] = [];
      const toolBlocks: Record<string, unknown>[] = [];
      for (const block of msg.content) {
        if (block.type === 'thinking') {
          const sig = block.providerOptions?.anthropic?.signature;
          const redacted = block.providerOptions?.anthropic?.redactedData;
          if (redacted) thinkingBlocks.push({ type: 'redacted_thinking', data: redacted });
          else if (sig && block.thinking) thinkingBlocks.push({ type: 'thinking', thinking: block.thinking, signature: sig });
        } else if (block.type === 'text' && block.text) {
          textBlocks.push({ type: 'text', text: block.text });
        } else if (block.type === 'toolCall') {
          toolBlocks.push({ type: 'tool_use', id: block.id, name: toolNames.toWire(block.name), input: block.arguments ?? {} });
        }
      }
      const blocks = [...thinkingBlocks, ...textBlocks, ...toolBlocks];
      if (blocks.length > 0) messages.push({ role: 'assistant', content: blocks });
    } else if (msg.role === 'toolResult') {
      const item: Record<string, unknown> = {
        type: 'tool_result',
        tool_use_id: msg.toolCallId,
        content: extractToolResultText(msg),
        ...(msg.isError ? { is_error: true } : {}),
      };
      const prev = messages.at(-1);
      if (prev && prev.role === 'user' && Array.isArray(prev.content) && prev.content.every((c: any) => c.type === 'tool_result')) {
        (prev.content as Record<string, unknown>[]).push(item);
      } else {
        messages.push({ role: 'user', content: [item] });
      }
    }
  }

  const cachePlan = emitCachePlan({
    protocol: 'anthropic',
    family: endpoint.family,
    provider: model.provider,
    modelId: endpoint.modelId,
    systemPrompt: effective.systemPrompt,
    systemPromptCacheBreakpoint: effective.systemPromptCacheBreakpoint,
    hasTools: Boolean(effective.tools && effective.tools.length > 0),
    messages: messages.map((m) => ({ role: String(m.role), cacheable: isAnthropicMessageCacheable(m) })),
    promptCache: options?.promptCache,
  }) as AnthropicCachePlan;

  // Mark both current input and the input before the latest assistant response (up to 4 total breakpoints).
  if (cachePlan.breakpoints.historyTailIndex >= 0) {
    markAnthropicMessageCache(messages[cachePlan.breakpoints.historyTailIndex]!);
  }
  if (cachePlan.breakpoints.cursorIndex >= 0) {
    markAnthropicMessageCache(messages[cachePlan.breakpoints.cursorIndex]!);
  }

  const maxTokens = options?.maxTokens ?? resolveEffectiveOutputTokens({ declared: model.maxTokens }) ?? 4096;
  const thinkingLevel = options?.thinkingLevel;
  const isMiniMax = endpoint.family === 'minimax';
  const thinkingBudget = !isMiniMax
    ? (thinkingLevel === 'low' ? 1024 : thinkingLevel === 'medium' ? 4096 : thinkingLevel === 'high' ? 8192 : undefined)
    : undefined;
  const thinkingConfig = isMiniMax && model.reasoning && thinkingLevel !== 'off'
    ? { type: 'adaptive' }
    : thinkingBudget && maxTokens > 1024
      ? { type: 'enabled', budget_tokens: Math.min(thinkingBudget, Math.max(1024, maxTokens - 256)) }
      : undefined;

  let systemPayload: unknown;
  let obsSystem: unknown;
  if (cachePlan.system.stable && cachePlan.system.dynamic) {
    systemPayload = [
      { type: 'text', text: cachePlan.system.stable, ...(cachePlan.breakpoints.systemStable ? { cache_control: { type: 'ephemeral' } } : {}) },
      { type: 'text', text: cachePlan.system.dynamic },
    ];
    obsSystem = [
      { role: 'system', content: cachePlan.system.stable, ...(cachePlan.breakpoints.systemStable ? { providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } } : {}) },
      { role: 'system', content: cachePlan.system.dynamic },
    ];
  } else if (cachePlan.system.full) {
    if (cachePlan.breakpoints.systemStable) {
      systemPayload = [{ type: 'text', text: cachePlan.system.full, cache_control: { type: 'ephemeral' } }];
      obsSystem = { role: 'system', content: cachePlan.system.full, providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } };
    } else {
      systemPayload = cachePlan.system.full;
      obsSystem = cachePlan.system.full;
    }
  }

  const body: Record<string, unknown> = {
    model: endpoint.modelId,
    max_tokens: maxTokens,
    messages,
    stream,
    ...(systemPayload !== undefined ? { system: systemPayload } : {}),
    ...(options?.temperature !== undefined && !thinkingConfig ? { temperature: options.temperature } : {}),
    ...(thinkingConfig ? { thinking: thinkingConfig } : {}),
  };

  const headers = buildAuthHeaders(endpoint, 'anthropic');
  let hasDeferredTools = false;
  const obsTools: NativeObservationTool[] = [];
  if (effective.tools && effective.tools.length > 0) {
    const tools = effective.tools.map((tool, idx, arr) => {
      if (tool.deferLoading) hasDeferredTools = true;
      const schema = toolJsonSchema(tool);
      const wireName = toolNames.toWire(tool.name);
      obsTools.push({ name: wireName, description: tool.description, inputSchema: schema });
      return {
        name: wireName,
        description: tool.description,
        input_schema: schema,
        ...(tool.deferLoading ? { defer_loading: true } : {}),
        ...(cachePlan.breakpoints.tools && idx === arr.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}),
      };
    });
    body.tools = tools;
    if (options?.toolChoice !== undefined) {
      if (options.toolChoice === 'none') {
        body.tool_choice = { type: 'none' };
      } else if (options.toolChoice === 'auto') {
        body.tool_choice = { type: 'auto' };
      } else if (options.toolChoice === 'required' && !thinkingConfig) {
        body.tool_choice = { type: 'any' };
      }
    }
  }
  if (hasDeferredTools) {
    headers['anthropic-beta'] = ANTHROPIC_DEFER_BETA;
  }

  // Build semantic observation messages (collapse single-text user messages and normalize cacheControl).
  const obsMessages = messages.map((m) => {
    const content = m.content as Record<string, unknown>[];
    if (m.role === 'user' && content.length === 1 && content[0]?.type === 'text') {
      const hasCache = Boolean(content[0].cache_control);
      return {
        role: 'user',
        content: content[0].text,
        ...(hasCache ? { providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } } : {}),
      };
    }
    return {
      role: m.role,
      content: content.map((block) => {
        if (block.cache_control) {
          const { cache_control: _cc, ...rest } = block;
          return { ...rest, providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } } };
        }
        return block;
      }),
    };
  });

  return {
    url: appendEndpointPath(endpoint.baseUrl, 'messages'),
    headers,
    body,
    promptStructured,
    toolNames,
    observation: {
      ...(obsSystem !== undefined ? { system: obsSystem } : {}),
      messages: obsMessages,
      tools: obsTools,
    },
  };
}

function hasGeminiFunctionCall(content: Record<string, unknown>): boolean {
  return content.role === 'model' && Array.isArray(content.parts)
    && content.parts.some((part: any) => part && typeof part === 'object' && 'functionCall' in part);
}

/** Gemini function calls must follow a user or function-response turn, including imported histories. */
function orderGeminiContents(contents: Record<string, unknown>[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const item of contents) {
    if (!hasGeminiFunctionCall(item)) {
      out.push(item);
      continue;
    }
    let call = item;
    let previous = out.at(-1);
    while (previous?.role === 'model' && !hasGeminiFunctionCall(previous)) {
      const callParts = (call.parts as Record<string, unknown>[]) ?? [];
      const prevParts = (previous.parts as Record<string, unknown>[]) ?? [];
      call = {
        ...call,
        parts: [
          ...callParts.filter((p) => p.thought === true),
          ...prevParts,
          ...callParts.filter((p) => p.thought !== true),
        ],
      };
      out.pop();
      previous = out.at(-1);
    }
    if (previous?.role !== 'user') {
      out.push({ role: 'user', parts: [{ text: '(continue)' }] });
    }
    out.push(call);
  }
  return out;
}

function encodeGoogle(
  endpoint: NativeLlmEndpointConfig,
  model: Model,
  context: Context,
  options: StreamOptions | undefined,
  stream: boolean,
): EncodedNativeRequest {
  const hasTools = Boolean(context.tools && context.tools.length > 0);
  const hasNativeOutputSchema = Boolean(options?.outputSchema && structuredOutputMode(model) !== 'prompt' && !hasTools);
  const promptStructured = Boolean(options?.outputSchema) && !hasNativeOutputSchema;
  const effective = promptStructured && options?.outputSchema
    ? withStructuredOutputInstruction(context, options.outputSchema)
    : context;
  const repaired = effective.preRepaired ? effective.messages : repairAgentMessagesForLlm(effective.messages);
  const toolNames = createToolNameCodec((effective.tools ?? []).map((t) => t.name), 'google');
  const mediaCaps = modelMediaCapabilities(model);
  const cachePlan = emitCachePlan({
    protocol: 'google',
    family: endpoint.family,
    provider: model.provider,
    modelId: endpoint.modelId,
    systemPrompt: effective.systemPrompt,
    systemPromptCacheBreakpoint: effective.systemPromptCacheBreakpoint,
    hasTools: Boolean(effective.tools && effective.tools.length > 0),
    promptCache: options?.promptCache,
  }) as GoogleCachePlan;
  const isGemini3 = /gemini-3/iu.test(endpoint.modelId);
  const isGemini25Pro = /gemini-2\.5-pro/iu.test(endpoint.modelId);

  const rawContents: Record<string, unknown>[] = [];
  for (const rawMsg of repaired) {
    if (isMidConversationSystem(rawMsg)) {
      continue;
    }
    if (!isLlmAgentMessage(rawMsg)) continue;
    const msg = rawMsg;
    if (msg.role === 'user') {
      const parts = normalizeUserParts(msg, mediaCaps);
      const wireParts: Record<string, unknown>[] = [];
      for (const p of parts) {
        if (p.type === 'text') {
          wireParts.push({ text: p.text });
        } else if (!p.isUrl) {
          if (p.isImage || /^(?:image|audio|video|text)\//iu.test(p.mediaType) || p.mediaType.toLowerCase() === 'application/pdf') {
            wireParts.push({
              inlineData: {
                mimeType: p.mediaType,
                data: p.data.replace(/^data:[^;]+;base64,/i, ''),
              },
            });
          } else {
            wireParts.push({ text: unsupportedMediaPlaceholder(p) });
          }
        } else if (GS_URI_RE.test(p.data) || GOOGLE_FILES_URI_RE.test(p.data)) {
          wireParts.push({ fileData: { mimeType: p.mediaType, fileUri: p.data } });
        } else if (p.isImage) {
          // Gemini native REST API restricts `fileData` to `gs://` and Google Files API URIs;
          // ordinary HTTP(S) image URLs remain here for gateways/proxies that support external image fetches.
          wireParts.push({ fileData: { mimeType: p.mediaType, fileUri: p.data } });
        } else {
          wireParts.push({ text: unsupportedMediaPlaceholder(p) });
        }
      }
      if (wireParts.length === 0) wireParts.push({ text: '' });
      rawContents.push({ role: 'user', parts: wireParts });
    } else if (msg.role === 'assistant') {
      const thoughtParts: Record<string, unknown>[] = [];
      const textParts: Record<string, unknown>[] = [];
      const callParts: Record<string, unknown>[] = [];
      for (const block of msg.content) {
        if (block.type === 'thinking' && block.thinking) {
          const sig = block.providerOptions?.google?.thoughtSignature;
          thoughtParts.push({ thought: true, text: block.thinking, ...(sig ? { thoughtSignature: sig } : {}) });
        } else if (block.type === 'text' && block.text) {
          const sig = block.providerOptions?.google?.thoughtSignature;
          textParts.push({ text: block.text, ...(sig ? { thoughtSignature: sig } : {}) });
        } else if (block.type === 'toolCall') {
          const sig = block.providerOptions?.google?.thoughtSignature
            ?? (isGemini3 ? 'skip_thought_signature_validator' : undefined);
          callParts.push({
            functionCall: {
              ...(block.id ? { id: block.id } : {}),
              name: toolNames.toWire(block.name),
              args: block.arguments ?? {},
            },
            ...(sig ? { thoughtSignature: sig } : {}),
          });
        }
      }
      const parts = [...thoughtParts, ...textParts, ...callParts];
      if (parts.length > 0) rawContents.push({ role: 'model', parts });
    } else if (msg.role === 'toolResult') {
      const wireName = toolNames.toWire(msg.toolName);
      const part = {
        functionResponse: {
          ...(msg.toolCallId ? { id: msg.toolCallId } : {}),
          name: wireName,
          response: { name: wireName, content: extractToolResultText(msg) },
        },
      };
      const prev = rawContents.at(-1);
      if (prev && prev.role === 'user' && Array.isArray(prev.parts) && prev.parts.every((p: any) => p.functionResponse)) {
        (prev.parts as Record<string, unknown>[]).push(part);
      } else {
        rawContents.push({ role: 'user', parts: [part] });
      }
    }
  }
  if (cachePlan.dynamicContentsText) {
    rawContents.unshift({ role: 'user', parts: [{ text: cachePlan.dynamicContentsText }] });
  }
  const contents = orderGeminiContents(rawContents);

  const maxTokens = options?.maxTokens ?? resolveEffectiveOutputTokens({ declared: model.maxTokens });
  const googleOpts: Record<string, unknown> = {
    ...(model.providerOptions?.google as Record<string, unknown> | undefined),
    ...(endpoint.providerOptions?.google as Record<string, unknown> | undefined),
  };
  const explicitThinkingConfig = (endpoint.providerOptions?.google as Record<string, unknown> | undefined)?.thinkingConfig
    ?? (model.providerOptions?.google as Record<string, unknown> | undefined)?.thinkingConfig;
  const thinkingLevel = options?.thinkingLevel ?? model.thinkingLevel;
  const thinkingBudget = thinkingLevel === 'off' ? 0
    : thinkingLevel === 'low' ? 1024
      : thinkingLevel === 'medium' ? 4096
        : thinkingLevel === 'high' ? 8192 : undefined;
  const googleThinkingConfig = explicitThinkingConfig !== undefined
    ? explicitThinkingConfig
    : thinkingLevel
      ? (isGemini3
          ? { thinkingLevel: thinkingLevel === 'off' ? 'minimal' : thinkingLevel }
          : thinkingLevel === 'off' && isGemini25Pro
            ? { includeThoughts: false }
            : { includeThoughts: (thinkingBudget ?? 0) > 0, thinkingBudget: thinkingBudget ?? 0 })
      : undefined;

  const generationConfig: Record<string, unknown> = {
    ...(options?.temperature !== undefined ? { temperature: options.temperature } : {}),
    ...(maxTokens !== undefined ? { maxOutputTokens: maxTokens } : {}),
    ...(googleThinkingConfig ? { thinkingConfig: googleThinkingConfig } : {}),
  };
  if (hasNativeOutputSchema && options?.outputSchema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = sanitizeSchemaForGemini(options.outputSchema);
  }
  const body: Record<string, unknown> = {
    contents,
    ...(cachePlan.systemInstructionText ? { systemInstruction: { parts: [{ text: cachePlan.systemInstructionText }] } } : {}),
    ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
    ...(googleOpts?.safetySettings ? { safetySettings: googleOpts.safetySettings } : {}),
    ...(googleOpts?.cachedContent ? { cachedContent: googleOpts.cachedContent } : {}),
  };
  const obsTools: NativeObservationTool[] = [];
  if (effective.tools && effective.tools.length > 0) {
    body.tools = [{
      functionDeclarations: effective.tools.map((tool) => {
        const wireName = toolNames.toWire(tool.name);
        const schema = sanitizeSchemaForGemini(toolJsonSchema(tool));
        obsTools.push({ name: wireName, description: tool.description, inputSchema: schema });
        return {
          name: wireName,
          description: tool.description,
          parameters: schema,
        };
      }),
    }];
    if (options?.toolChoice !== undefined) {
      const mode = options.toolChoice === 'none'
        ? 'NONE'
        : options.toolChoice === 'required'
          ? 'ANY'
          : 'AUTO';
      body.toolConfig = { functionCallingConfig: { mode } };
    }
  }

  const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  const url = `${appendEndpointPath(endpoint.baseUrl, `models/${encodeURIComponent(endpoint.modelId)}`)}:${action}`;
  return {
    url,
    headers: buildAuthHeaders(endpoint, 'google'),
    body,
    promptStructured,
    toolNames,
    observation: {
      ...(cachePlan.systemInstructionText ? { system: cachePlan.systemInstructionText } : {}),
      messages: contents,
      tools: obsTools,
      ...(hasNativeOutputSchema && options?.outputSchema ? { outputSchema: options.outputSchema } : {}),
    },
  };
}

export function encodeNativeRequest(
  protocol: NativeProtocol,
  endpoint: NativeLlmEndpointConfig,
  model: Model,
  context: Context,
  options: StreamOptions | undefined,
  stream: boolean,
): EncodedNativeRequest {
  switch (protocol) {
    case 'openai-chat':
      return encodeOpenAiChat(endpoint, model, context, options, stream);
    case 'openai-responses':
      return encodeOpenAiResponses(endpoint, model, context, options, stream);
    case 'anthropic':
      return encodeAnthropic(endpoint, model, context, options, stream);
    case 'google':
      return encodeGoogle(endpoint, model, context, options, stream);
  }
}
