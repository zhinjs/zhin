/**
 * Zero-dependency production native streaming and non-streaming LLM executor for all 4 protocols.
 * Yields the exact `AssistantStreamEvent` sequence expected by `agentLoop` and `InferenceClient`.
 */
import { randomUUID } from 'node:crypto';
import { formatCompact, getLogger } from '@zhin.js/logger';
import type { AssistantMessage } from '../types/agent-message.js';
import type { ContentBlock, ThinkingContentBlock, ThinkingProviderOptions, ToolCallContentBlock } from '../types/content-block.js';
import type { AssistantStreamEvent, LlmRequestObservation, StreamOptions } from '../llm-api-runtime.js';
import { classifyProviderError } from '../provider-resilience.js';
import { normalizePromptStructuredText } from '../bridge/prompt-structured-output.js';
import { projectProviderDiagnostics } from '../provider-diagnostics.js';
import { ProviderProtocolError } from '../../providers/errors.js';
import { parseLenientJsonObject } from '../bridge/lenient-json.js';
import { resolveFinish } from '../bridge/finish-reason.js';
import { streamPartError } from '../bridge/stream-error.js';
import type { ToolNameCodec } from '../bridge/tool-name-wire.js';
import { parseSseStream, type SseEvent } from './sse.js';
import {
  encodeNativeRequest,
  NATIVE_TOOL_CALL_REASONING_PLACEHOLDER,
  shouldEnsureNativeToolCallReasoning,
  type EncodedNativeRequest,
} from './protocols.js';
import { NativeLlmHttpError, resolveNativeProtocol, type NativeLlmCallInput, type NativeProtocol } from './types.js';

const logger = getLogger('LLM');

type StopReason = AssistantMessage['stopReason'];
type Usage = AssistantMessage['usage'];

interface PartialToolCall {
  id: string;
  name: string;
  rawArgs: string;
  providerOptions?: ToolCallContentBlock['providerOptions'];
}

interface StreamAccumulator {
  text: string;
  refusal: string;
  thinking: string;
  thinkingOptions?: ThinkingProviderOptions;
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

function emptyUsage(): Usage {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
}

function createAccumulator(): StreamAccumulator {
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

function snapshotValue(value: unknown): unknown {
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return { type: 'binary', omitted: true };
  if (value instanceof URL) return value.protocol === 'data:' ? { type: 'binary', omitted: true } : value.href;
  if (typeof value === 'string') return value.startsWith('data:') ? '[media omitted]' : value;
  if (Array.isArray(value)) return value.map(snapshotValue);
  if (!value || typeof value !== 'object') return value;
  const item = value as Record<string, unknown>;
  if (item.type === 'file' || item.type === 'image' || item.type === 'reasoning-file' || item.type === 'image_url' || item.type === 'input_image') {
    const mediaType = typeof item.mediaType === 'string'
      ? item.mediaType
      : (item.source && typeof item.source === 'object' && typeof (item.source as Record<string, unknown>).media_type === 'string'
        ? (item.source as Record<string, unknown>).media_type
        : undefined);
    return { type: item.type, ...(mediaType ? { mediaType } : {}), omitted: true };
  }
  if (item.inlineData && typeof item.inlineData === 'object') {
    const mime = (item.inlineData as Record<string, unknown>).mimeType;
    return { type: 'image', ...(typeof mime === 'string' ? { mediaType: mime } : {}), omitted: true };
  }
  return Object.fromEntries(Object.entries(item).map(([k, v]) => [k, snapshotValue(v)]));
}

function observeNativeRequest(
  observer: StreamOptions['onRequest'],
  obs: EncodedNativeRequest['observation'],
): void {
  if (!observer) return;
  let observation: LlmRequestObservation;
  try {
    observation = {
      status: 'captured',
      input: {
        ...(obs.system === undefined ? {} : { system: snapshotValue(projectProviderDiagnostics(obs.system)) }),
        messages: obs.messages.map((message) => snapshotValue(projectProviderDiagnostics(message))),
        tools: obs.tools.map((tool) => ({
          name: String(tool.name),
          ...(typeof tool.description === 'string' ? { description: tool.description } : {}),
          inputSchema: snapshotValue(tool.inputSchema),
        })),
        ...(obs.outputSchema === undefined ? {} : { output_schema: snapshotValue(obs.outputSchema) }),
      },
    };
  } catch {
    observation = { status: 'capture_failed' };
  }
  try {
    void Promise.resolve(observer(observation)).catch(() => undefined);
  } catch {
    // Observer failures are diagnostic only.
  }
}

function validateNonStreamingPayload(protocol: NativeProtocol, payload: unknown): void {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ProviderProtocolError('invalid-response');
  }
  const rec = payload as Record<string, unknown>;
  if (protocol === 'openai-chat' && !Array.isArray(rec.choices)) {
    throw new ProviderProtocolError('invalid-response');
  }
  if (protocol === 'openai-responses' && !Array.isArray(rec.output)) {
    throw new ProviderProtocolError('invalid-response');
  }
  if (protocol === 'anthropic' && !Array.isArray(rec.content)) {
    throw new ProviderProtocolError('invalid-response');
  }
  if (protocol === 'google' && !Array.isArray(rec.candidates) && !rec.promptFeedback) {
    throw new ProviderProtocolError('invalid-response');
  }
}

function normalizeFinishReason(raw: string | undefined, hasTools: boolean): string | undefined {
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

function parseToolArgs(raw: string): { args: Record<string, unknown>; inputError?: ToolCallContentBlock['inputError'] } {
  const trimmed = raw.trim();
  if (!trimmed) return { args: {} };
  try {
    const parsed = JSON.parse(trimmed);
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

async function* withChunkTimeout(
  source: AsyncGenerator<SseEvent>,
  chunkMs: number | undefined,
  onTimeout?: () => void,
  firstChunkMs?: number | undefined,
): AsyncGenerator<SseEvent> {
  if ((!chunkMs || chunkMs <= 0) && (!firstChunkMs || firstChunkMs <= 0)) {
    yield* source;
    return;
  }
  let receivedFirst = false;
  while (true) {
    const activeTimeoutMs = !receivedFirst && firstChunkMs && firstChunkMs > 0 ? firstChunkMs : chunkMs;
    if (!activeTimeoutMs || activeTimeoutMs <= 0) {
      const next = await source.next();
      if (next.done) break;
      receivedFirst = true;
      yield next.value;
      continue;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const next = await Promise.race([
        source.next(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            onTimeout?.();
            const timeoutErr = Object.assign(new Error(`LLM stream chunk timed out after ${activeTimeoutMs}ms`), { name: 'TimeoutError' });
            reject(timeoutErr);
          }, activeTimeoutMs);
        }),
      ]);
      if (next.done) break;
      receivedFirst = true;
      yield next.value;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

function finalizeAssistantMessage(
  protocol: NativeProtocol,
  input: NativeLlmCallInput,
  acc: StreamAccumulator,
  promptStructured: boolean,
  toolNames: ToolNameCodec,
): AssistantMessage {
  if (input.endpoint.family === 'openai' && acc.reported.input) {
    acc.reported.cacheRead = true;
  }
  const content: ContentBlock[] = [];
  const hasTools = acc.toolCalls.size > 0;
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
  } else if (protocol === 'openai-chat' && hasTools && shouldEnsureNativeToolCallReasoning(input.model)) {
    content.push({
      type: 'thinking',
      thinking: NATIVE_TOOL_CALL_REASONING_PLACEHOLDER,
    });
  }
  let resolvedText = promptStructured && !hasTools ? normalizePromptStructuredText(acc.text) : acc.text;
  if (input.options?.outputSchema && !hasTools && resolvedText.trim()) {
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
      name: toolNames.fromWire(call.name),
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
    api: input.model.api,
    provider: input.model.provider,
    model: input.model.id,
    usage: {
      ...acc.usage,
      totalTokens: total,
      reported: {
        input: acc.reported.input,
        output: acc.reported.output,
        totalTokens: acc.reported.input || acc.reported.output,
        cacheRead: acc.reported.cacheRead,
        cacheWrite: acc.reported.cacheWrite,
      },
    },
    stopReason: finish.stopReason,
    ...(finish.errorMessage ? { errorMessage: finish.errorMessage } : {}),
    timestamp: Date.now(),
  };
}

async function* consumeOpenAiChatSse(
  events: AsyncGenerator<SseEvent>,
  acc: StreamAccumulator,
  toolNames: ToolNameCodec,
): AsyncGenerator<AssistantStreamEvent> {
  for await (const sse of events) {
    const data = sse.data.trim();
    if (!data || data === '[DONE]') continue;
    let payload: any;
    try { payload = JSON.parse(data); } catch { continue; }
    if (payload.error) {
      throw streamPartError(payload);
    }
    if (payload.usage) {
      const u = payload.usage;
      if (u.prompt_tokens !== undefined) acc.reported.input = true;
      if (u.completion_tokens !== undefined) acc.reported.output = true;
      const cacheReadVal = u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens;
      if (cacheReadVal !== undefined) acc.reported.cacheRead = true;
      if (u.prompt_cache_miss_tokens !== undefined) acc.reported.cacheWrite = true;
      acc.usage = {
        ...acc.usage,
        input: u.prompt_tokens ?? acc.usage.input,
        output: u.completion_tokens ?? acc.usage.output,
        cacheRead: cacheReadVal ?? acc.usage.cacheRead,
        cacheWrite: u.prompt_cache_miss_tokens ?? acc.usage.cacheWrite,
        ...(u.completion_tokens_details?.reasoning_tokens !== undefined ? { reasoning: u.completion_tokens_details.reasoning_tokens } : {}),
        totalTokens: u.total_tokens ?? (u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0),
      };
    }
    const choice = payload.choices?.[0];
    if (!choice) continue;
    const delta = choice.delta ?? {};
    const reasoning = delta.reasoning_content ?? delta.reasoning;
    if (typeof reasoning === 'string' && reasoning) {
      acc.thinking += reasoning;
      yield { type: 'thinking_delta', thinking: reasoning };
    }
    if (typeof delta.refusal === 'string' && delta.refusal) {
      acc.refusal += delta.refusal;
    }
    if (typeof delta.content === 'string' && delta.content) {
      acc.text += delta.content;
      yield { type: 'text_delta', text: delta.content };
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = typeof tc.index === 'number' ? tc.index : 0;
        const existingId = acc.toolCallsByIndex.get(idx);
        const callId = existingId ?? (typeof tc.id === 'string' && tc.id ? tc.id : `call_${randomUUID()}`);
        if (!existingId) {
          acc.toolCallsByIndex.set(idx, callId);
          acc.toolCalls.set(callId, { id: callId, name: tc.function?.name ?? '', rawArgs: '' });
        }
        const entry = acc.toolCalls.get(callId)!;
        if (typeof tc.function?.name === 'string' && tc.function.name) entry.name = tc.function.name;
        if (typeof tc.function?.arguments === 'string') entry.rawArgs += tc.function.arguments;
      }
    }
    if (choice.finish_reason) {
      acc.rawFinishReason = choice.finish_reason;
    }
  }
  for (const call of acc.toolCalls.values()) {
    const { args } = parseToolArgs(call.rawArgs);
    yield { type: 'toolcall_delta', toolCall: { id: call.id, name: toolNames.fromWire(call.name), arguments: args } };
  }
}

async function* consumeOpenAiResponsesSse(
  events: AsyncGenerator<SseEvent>,
  acc: StreamAccumulator,
  toolNames: ToolNameCodec,
): AsyncGenerator<AssistantStreamEvent> {
  const callByItemId = new Map<string, string>();
  for await (const sse of events) {
    const data = sse.data.trim();
    if (!data || data === '[DONE]') continue;
    let payload: any;
    try { payload = JSON.parse(data); } catch { continue; }
    const type = payload.type ?? sse.event;
    if (type === 'error' || type === 'response.failed') {
      throw streamPartError(payload.error ?? payload.response?.error ?? payload);
    }
    if (type === 'response.output_text.delta' && typeof payload.delta === 'string') {
      acc.text += payload.delta;
      yield { type: 'text_delta', text: payload.delta };
    } else if (type === 'response.refusal.delta' && typeof payload.delta === 'string') {
      acc.refusal += payload.delta;
    } else if (type === 'response.reasoning_summary_text.delta' && typeof payload.delta === 'string') {
      acc.thinking += payload.delta;
      yield { type: 'thinking_delta', thinking: payload.delta };
    } else if (type === 'response.output_item.done' && payload.item?.type === 'reasoning') {
      if (payload.item.encrypted_content || payload.item.id) {
        acc.thinkingOptions = {
          openai: {
            ...(payload.item.id ? { itemId: payload.item.id } : {}),
            ...(payload.item.encrypted_content ? { reasoningEncryptedContent: payload.item.encrypted_content } : {}),
          },
        };
      }
    } else if (type === 'response.output_item.added' && payload.item?.type === 'function_call') {
      const id = payload.item.call_id || payload.item.id || `call_${randomUUID()}`;
      if (payload.item.id) callByItemId.set(payload.item.id, id);
      acc.toolCalls.set(id, { id, name: payload.item.name ?? '', rawArgs: payload.item.arguments ?? '' });
    } else if (type === 'response.function_call_arguments.delta') {
      const id = callByItemId.get(payload.item_id) ?? payload.call_id ?? payload.item_id;
      const entry = id ? acc.toolCalls.get(id) : undefined;
      if (entry && typeof payload.delta === 'string') entry.rawArgs += payload.delta;
    } else if ((type === 'response.completed' || type === 'response.incomplete') && payload.response) {
      const u = payload.response.usage;
      if (u) {
        if (u.input_tokens !== undefined) acc.reported.input = true;
        if (u.output_tokens !== undefined) acc.reported.output = true;
        if (u.input_tokens_details?.cached_tokens !== undefined) acc.reported.cacheRead = true;
        acc.usage = {
          ...acc.usage,
          input: u.input_tokens ?? 0,
          output: u.output_tokens ?? 0,
          cacheRead: u.input_tokens_details?.cached_tokens ?? 0,
          cacheWrite: 0,
          ...(u.output_tokens_details?.reasoning_tokens !== undefined ? { reasoning: u.output_tokens_details.reasoning_tokens } : {}),
          totalTokens: u.total_tokens ?? ((u.input_tokens ?? 0) + (u.output_tokens ?? 0)),
        };
      }
      if (type === 'response.incomplete' || payload.response.status === 'incomplete') acc.rawFinishReason = 'incomplete';
      else if (payload.response.status) acc.rawFinishReason = payload.response.status;
    }
  }
  for (const call of acc.toolCalls.values()) {
    const { args } = parseToolArgs(call.rawArgs);
    yield { type: 'toolcall_delta', toolCall: { id: call.id, name: toolNames.fromWire(call.name), arguments: args } };
  }
}

async function* consumeAnthropicSse(
  events: AsyncGenerator<SseEvent>,
  acc: StreamAccumulator,
  toolNames: ToolNameCodec,
): AsyncGenerator<AssistantStreamEvent> {
  const blockByIndex = new Map<number, { kind: 'text' | 'thinking' | 'redacted_thinking' | 'tool_use'; id?: string }>();
  let anthropicSig = '';
  for await (const sse of events) {
    const data = sse.data.trim();
    if (!data) continue;
    let payload: any;
    try { payload = JSON.parse(data); } catch { continue; }
    const type = payload.type ?? sse.event;
    if (type === 'error') {
      throw streamPartError(payload.error ?? payload);
    }
    if (type === 'message_start' && payload.message?.usage) {
      const u = payload.message.usage;
      const cacheRead = u.cache_read_input_tokens ?? 0;
      const cacheWrite = u.cache_creation_input_tokens ?? 0;
      const totalInput = (u.input_tokens ?? 0) + cacheRead + cacheWrite;
      if (u.input_tokens !== undefined) acc.reported.input = true;
      if (u.output_tokens !== undefined) acc.reported.output = true;
      if (u.cache_read_input_tokens !== undefined) acc.reported.cacheRead = true;
      if (u.cache_creation_input_tokens !== undefined) acc.reported.cacheWrite = true;
      acc.usage = {
        ...acc.usage,
        input: totalInput,
        output: u.output_tokens ?? 0,
        cacheRead,
        cacheWrite,
        totalTokens: totalInput + (u.output_tokens ?? 0),
      };
    } else if (type === 'content_block_start') {
      const idx = payload.index ?? 0;
      const cb = payload.content_block;
      if (cb?.type === 'tool_use') {
        const id = cb.id || `toolu_${randomUUID()}`;
        blockByIndex.set(idx, { kind: 'tool_use', id });
        acc.toolCalls.set(id, { id, name: cb.name ?? '', rawArgs: '' });
      } else if (cb?.type === 'redacted_thinking') {
        blockByIndex.set(idx, { kind: 'redacted_thinking' });
        if (typeof cb.data === 'string') acc.redactedThinkingData = cb.data;
      } else if (cb?.type === 'thinking') {
        blockByIndex.set(idx, { kind: 'thinking' });
      } else {
        blockByIndex.set(idx, { kind: 'text' });
      }
    } else if (type === 'content_block_delta') {
      const idx = payload.index ?? 0;
      const d = payload.delta;
      if (d?.type === 'text_delta' && typeof d.text === 'string') {
        acc.text += d.text;
        yield { type: 'text_delta', text: d.text };
      } else if (d?.type === 'thinking_delta' && typeof d.thinking === 'string') {
        acc.thinking += d.thinking;
        yield { type: 'thinking_delta', thinking: d.thinking };
      } else if (d?.type === 'signature_delta' && typeof d.signature === 'string') {
        anthropicSig += d.signature;
        acc.thinkingOptions = { anthropic: { signature: anthropicSig } };
      } else if (d?.type === 'input_json_delta' && typeof d.partial_json === 'string') {
        const info = blockByIndex.get(idx);
        const entry = info?.id ? acc.toolCalls.get(info.id) : undefined;
        if (entry) entry.rawArgs += d.partial_json;
      }
    } else if (type === 'message_delta') {
      if (payload.delta?.stop_reason) {
        acc.rawFinishReason = payload.delta.stop_reason;
      }
      if (payload.usage?.output_tokens !== undefined) {
        acc.reported.output = true;
        acc.usage = {
          ...acc.usage,
          output: payload.usage.output_tokens,
          totalTokens: acc.usage.input + payload.usage.output_tokens,
        };
      }
    }
  }
  for (const call of acc.toolCalls.values()) {
    const { args } = parseToolArgs(call.rawArgs);
    yield { type: 'toolcall_delta', toolCall: { id: call.id, name: toolNames.fromWire(call.name), arguments: args } };
  }
}

async function* consumeGoogleSse(
  events: AsyncGenerator<SseEvent>,
  acc: StreamAccumulator,
  toolNames: ToolNameCodec,
): AsyncGenerator<AssistantStreamEvent> {
  for await (const sse of events) {
    const data = sse.data.trim();
    if (!data) continue;
    let payload: any;
    try { payload = JSON.parse(data); } catch { continue; }
    if (payload.error) {
      throw streamPartError(payload.error);
    }
    if (payload.promptFeedback?.blockReason) {
      acc.blockReason = String(payload.promptFeedback.blockReason);
    }
    if (payload.usageMetadata) {
      const u = payload.usageMetadata;
      if (u.promptTokenCount !== undefined) acc.reported.input = true;
      if (u.candidatesTokenCount !== undefined || u.thoughtsTokenCount !== undefined) acc.reported.output = true;
      if (u.cachedContentTokenCount !== undefined) acc.reported.cacheRead = true;
      const outputTokens = (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0);
      acc.usage = {
        ...acc.usage,
        input: u.promptTokenCount ?? acc.usage.input,
        output: u.candidatesTokenCount !== undefined || u.thoughtsTokenCount !== undefined ? outputTokens : acc.usage.output,
        cacheRead: u.cachedContentTokenCount ?? acc.usage.cacheRead,
        cacheWrite: 0,
        ...(u.thoughtsTokenCount !== undefined ? { reasoning: u.thoughtsTokenCount } : {}),
        totalTokens: u.totalTokenCount ?? ((u.promptTokenCount ?? acc.usage.input) + outputTokens),
      };
    }
    const candidate = payload.candidates?.[0];
    if (!candidate) continue;
    for (const part of candidate.content?.parts ?? []) {
      if (part.thought && typeof part.text === 'string') {
        acc.thinking += part.text;
        if (typeof part.thoughtSignature === 'string') {
          acc.thinkingOptions = { google: { thoughtSignature: part.thoughtSignature } };
        }
        yield { type: 'thinking_delta', thinking: part.text };
      } else if (typeof part.text === 'string' && part.text) {
        acc.text += part.text;
        if (typeof part.thoughtSignature === 'string') acc.textSignature = part.thoughtSignature;
        yield { type: 'text_delta', text: part.text };
      } else if (part.functionCall) {
        const id = part.functionCall.id || `call_${randomUUID()}`;
        const wireName = part.functionCall.name ?? '';
        const rawArgs = JSON.stringify(part.functionCall.args ?? {});
        acc.toolCalls.set(id, {
          id,
          name: wireName,
          rawArgs,
          ...(typeof part.thoughtSignature === 'string'
            ? { providerOptions: { google: { thoughtSignature: part.thoughtSignature } } }
            : {}),
        });
        yield {
          type: 'toolcall_delta',
          toolCall: { id, name: toolNames.fromWire(wireName), arguments: part.functionCall.args ?? {} },
        };
      }
    }
    if (candidate.finishReason) {
      acc.rawFinishReason = candidate.finishReason;
    }
  }
}

function consumeSseForProtocol(
  protocol: NativeProtocol,
  events: AsyncGenerator<SseEvent>,
  acc: StreamAccumulator,
  toolNames: ToolNameCodec,
): AsyncGenerator<AssistantStreamEvent> {
  switch (protocol) {
    case 'openai-chat':
      return consumeOpenAiChatSse(events, acc, toolNames);
    case 'openai-responses':
      return consumeOpenAiResponsesSse(events, acc, toolNames);
    case 'anthropic':
      return consumeAnthropicSse(events, acc, toolNames);
    case 'google':
      return consumeGoogleSse(events, acc, toolNames);
  }
}

async function fetchWithRetry(
  fetchFn: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
  maxRetries: number,
  signal?: AbortSignal,
  onAttempt?: () => void,
): Promise<Response> {
  let attempt = 0;
  while (true) {
    onAttempt?.();
    const response = await fetchFn(url, init);
    if (response.ok) return response;
    const bodyText = await response.text().catch(() => '');
    const err = new NativeLlmHttpError(response.status, bodyText, response.headers);
    if (!err.isRetryable || attempt >= maxRetries || signal?.aborted) throw err;
    attempt += 1;
    const retryAfterSec = Number(response.headers.get('retry-after'));
    const waitMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
      ? Math.min(retryAfterSec * 1000, 10_000)
      : Math.min(500 * (2 ** (attempt - 1)), 4_000);
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) { reject(signal.reason ?? new DOMException('Aborted', 'AbortError')); return; }
      const onAbort = () => { clearTimeout(timer); reject(signal?.reason ?? new DOMException('Aborted', 'AbortError')); };
      const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, waitMs);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
}

/** Streams a language request directly via native `fetch` + SSE without loading Vercel AI SDK. */
export async function* streamViaNativeLlm(input: NativeLlmCallInput): AsyncGenerator<AssistantStreamEvent> {
  const protocol = resolveNativeProtocol(input.endpoint.family, input.endpoint.api);
  const encoded = encodeNativeRequest(protocol, input.endpoint, input.model, input.context, input.options, true);
  input.options?.onPayload?.(encoded.body);
  const maxRetries = input.options?.maxRetries ?? 0;
  let response: Response;
  try {
    response = await fetchWithRetry(
      input.endpoint.fetch,
      encoded.url,
      {
        method: 'POST',
        headers: encoded.headers,
        body: JSON.stringify(encoded.body),
        signal: input.options?.signal,
      },
      maxRetries,
      input.options?.signal,
      () => observeNativeRequest(input.options?.onRequest, encoded.observation),
    );
  } catch (error) {
    const facts = classifyProviderError(error);
    logger.warn(formatCompact({
      op: 'native_llm_stream_error',
      provider: input.model.provider,
      model: input.model.id,
      kind: facts.kind,
      ...(facts.status ? { status: facts.status } : {}),
    }));
    throw error;
  }
  if (!response.body) {
    throw new NativeLlmHttpError(502, 'Empty response body from LLM endpoint', response.headers);
  }
  const acc = createAccumulator();
  const chunkMs = input.model.streamTimeout?.chunkMs;
  const firstChunkMs = input.model.streamTimeout?.firstChunkMs;
  const sseStream = withChunkTimeout(
    parseSseStream(response.body, input.options?.signal),
    chunkMs,
    () => { void response.body?.cancel().catch(() => undefined); },
    firstChunkMs,
  );
  try {
    yield* consumeSseForProtocol(protocol, sseStream, acc, encoded.toolNames);
  } catch (error) {
    const facts = classifyProviderError(error);
    logger.warn(formatCompact({
      op: 'native_llm_stream_error',
      provider: input.model.provider,
      model: input.model.id,
      kind: facts.kind,
      ...(facts.status ? { status: facts.status } : {}),
    }));
    throw error;
  }
  input.options?.onResponse?.({
    id: response.headers.get('x-request-id') ?? '',
    timestamp: new Date(),
    modelId: input.model.id,
    headers: Object.fromEntries(response.headers.entries()),
  });
  const assistant = finalizeAssistantMessage(protocol, input, acc, encoded.promptStructured, encoded.toolNames);
  yield { type: 'done', message: assistant };
}

function consumeNonStreamingJson(
  protocol: NativeProtocol,
  payload: any,
  acc: StreamAccumulator,
): void {
  if (protocol === 'openai-chat') {
    if (payload.usage) {
      const u = payload.usage;
      if (u.prompt_tokens !== undefined) acc.reported.input = true;
      if (u.completion_tokens !== undefined) acc.reported.output = true;
      const cacheReadVal = u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens;
      if (cacheReadVal !== undefined) acc.reported.cacheRead = true;
      if (u.prompt_cache_miss_tokens !== undefined) acc.reported.cacheWrite = true;
      acc.usage = {
        ...acc.usage,
        input: u.prompt_tokens ?? 0,
        output: u.completion_tokens ?? 0,
        cacheRead: cacheReadVal ?? 0,
        cacheWrite: u.prompt_cache_miss_tokens ?? 0,
        totalTokens: u.total_tokens ?? ((u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0)),
      };
    }
    const choice = payload.choices?.[0];
    const msg = choice?.message ?? {};
    if (typeof msg.reasoning_content === 'string') acc.thinking += msg.reasoning_content;
    else if (typeof msg.reasoning === 'string') acc.thinking += msg.reasoning;
    if (typeof msg.refusal === 'string') acc.refusal += msg.refusal;
    if (typeof msg.content === 'string') acc.text += msg.content;
    if (Array.isArray(msg.tool_calls)) {
      for (const tc of msg.tool_calls) {
        const id = tc.id || `call_${randomUUID()}`;
        acc.toolCalls.set(id, { id, name: tc.function?.name ?? '', rawArgs: tc.function?.arguments ?? '{}' });
      }
    }
    if (choice?.finish_reason) acc.rawFinishReason = choice.finish_reason;
    return;
  }
  if (protocol === 'openai-responses') {
    if (payload.usage) {
      const u = payload.usage;
      if (u.input_tokens !== undefined) acc.reported.input = true;
      if (u.output_tokens !== undefined) acc.reported.output = true;
      if (u.input_tokens_details?.cached_tokens !== undefined) acc.reported.cacheRead = true;
      acc.usage = {
        ...acc.usage,
        input: u.input_tokens ?? 0,
        output: u.output_tokens ?? 0,
        cacheRead: u.input_tokens_details?.cached_tokens ?? 0,
        cacheWrite: 0,
        totalTokens: u.total_tokens ?? ((u.input_tokens ?? 0) + (u.output_tokens ?? 0)),
      };
    }
    for (const item of payload.output ?? []) {
      if (item.type === 'reasoning') {
        for (const s of item.summary ?? []) {
          if (typeof s.text === 'string') acc.thinking += s.text;
        }
        if (item.encrypted_content || item.id) {
          acc.thinkingOptions = { openai: { ...(item.id ? { itemId: item.id } : {}), ...(item.encrypted_content ? { reasoningEncryptedContent: item.encrypted_content } : {}) } };
        }
      } else if (item.type === 'message') {
        for (const c of item.content ?? []) {
          if (c.type === 'output_text' && typeof c.text === 'string') acc.text += c.text;
          else if (c.type === 'refusal' && typeof c.refusal === 'string') acc.refusal += c.refusal;
        }
      } else if (item.type === 'function_call') {
        const id = item.call_id || item.id || `call_${randomUUID()}`;
        acc.toolCalls.set(id, { id, name: item.name ?? '', rawArgs: item.arguments ?? '{}' });
      }
    }
    if (payload.status) acc.rawFinishReason = payload.status;
    return;
  }
  if (protocol === 'anthropic') {
    if (payload.usage) {
      const u = payload.usage;
      const cacheRead = u.cache_read_input_tokens ?? 0;
      const cacheWrite = u.cache_creation_input_tokens ?? 0;
      const totalInput = (u.input_tokens ?? 0) + cacheRead + cacheWrite;
      if (u.input_tokens !== undefined) acc.reported.input = true;
      if (u.output_tokens !== undefined) acc.reported.output = true;
      if (u.cache_read_input_tokens !== undefined) acc.reported.cacheRead = true;
      if (u.cache_creation_input_tokens !== undefined) acc.reported.cacheWrite = true;
      acc.usage = {
        ...acc.usage,
        input: totalInput,
        output: u.output_tokens ?? 0,
        cacheRead,
        cacheWrite,
        totalTokens: totalInput + (u.output_tokens ?? 0),
      };
    }
    for (const block of payload.content ?? []) {
      if (block.type === 'thinking' && typeof block.thinking === 'string') {
        acc.thinking += block.thinking;
        if (typeof block.signature === 'string') acc.thinkingOptions = { anthropic: { signature: block.signature } };
      } else if (block.type === 'redacted_thinking' && typeof block.data === 'string') {
        acc.redactedThinkingData = block.data;
      } else if (block.type === 'text' && typeof block.text === 'string') {
        acc.text += block.text;
      } else if (block.type === 'tool_use') {
        const id = block.id || `toolu_${randomUUID()}`;
        acc.toolCalls.set(id, { id, name: block.name ?? '', rawArgs: JSON.stringify(block.input ?? {}) });
      }
    }
    if (payload.stop_reason) acc.rawFinishReason = payload.stop_reason;
    return;
  }
  if (protocol === 'google') {
    if (payload.promptFeedback?.blockReason) acc.blockReason = String(payload.promptFeedback.blockReason);
    if (payload.usageMetadata) {
      const u = payload.usageMetadata;
      if (u.promptTokenCount !== undefined) acc.reported.input = true;
      if (u.candidatesTokenCount !== undefined || u.thoughtsTokenCount !== undefined) acc.reported.output = true;
      if (u.cachedContentTokenCount !== undefined) acc.reported.cacheRead = true;
      const outputTokens = (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0);
      acc.usage = {
        ...acc.usage,
        input: u.promptTokenCount ?? 0,
        output: outputTokens,
        cacheRead: u.cachedContentTokenCount ?? 0,
        cacheWrite: 0,
        ...(u.thoughtsTokenCount !== undefined ? { reasoning: u.thoughtsTokenCount } : {}),
        totalTokens: u.totalTokenCount ?? ((u.promptTokenCount ?? 0) + outputTokens),
      };
    }
    const candidate = payload.candidates?.[0];
    for (const part of candidate?.content?.parts ?? []) {
      if (part.thought && typeof part.text === 'string') {
        acc.thinking += part.text;
        if (typeof part.thoughtSignature === 'string') acc.thinkingOptions = { google: { thoughtSignature: part.thoughtSignature } };
      } else if (typeof part.text === 'string') {
        acc.text += part.text;
        if (typeof part.thoughtSignature === 'string') acc.textSignature = part.thoughtSignature;
      } else if (part.functionCall) {
        const id = part.functionCall.id || `call_${randomUUID()}`;
        acc.toolCalls.set(id, {
          id,
          name: part.functionCall.name ?? '',
          rawArgs: JSON.stringify(part.functionCall.args ?? {}),
          ...(typeof part.thoughtSignature === 'string' ? { providerOptions: { google: { thoughtSignature: part.thoughtSignature } } } : {}),
        });
      }
    }
    if (candidate?.finishReason) acc.rawFinishReason = candidate.finishReason;
  }
}

/** Runs a complete non-streaming language generation via native `fetch` (falls back to SSE if endpoint streams). */
export async function generateViaNativeLlm(input: NativeLlmCallInput): Promise<AssistantMessage> {
  const protocol = resolveNativeProtocol(input.endpoint.family, input.endpoint.api);
  const encoded = encodeNativeRequest(protocol, input.endpoint, input.model, input.context, input.options, false);
  input.options?.onPayload?.(encoded.body);
  observeNativeRequest(input.options?.onRequest, encoded.observation);
  const maxRetries = input.options?.maxRetries ?? 0;
  let response: Response;
  try {
    response = await fetchWithRetry(
      input.endpoint.fetch,
      encoded.url,
      {
        method: 'POST',
        headers: encoded.headers,
        body: JSON.stringify(encoded.body),
        signal: input.options?.signal,
      },
      maxRetries,
      input.options?.signal,
    );
  } catch (error) {
    const facts = classifyProviderError(error);
    logger.warn(formatCompact({
      op: 'native_llm_stream_error',
      provider: input.model.provider,
      model: input.model.id,
      kind: facts.kind,
      ...(facts.status ? { status: facts.status } : {}),
    }));
    throw error;
  }
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  const acc = createAccumulator();
  if (contentType.includes('text/event-stream') && response.body) {
    const sseStream = withChunkTimeout(
      parseSseStream(response.body, input.options?.signal),
      input.model.streamTimeout?.chunkMs,
      () => { void response.body?.cancel().catch(() => undefined); },
    );
    for await (const event of consumeSseForProtocol(protocol, sseStream, acc, encoded.toolNames)) {
      if (event.type === 'text_delta' && event.text) input.options?.onTextDelta?.(event.text);
    }
  } else {
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ProviderProtocolError('invalid-response');
    }
    validateNonStreamingPayload(protocol, payload);
    consumeNonStreamingJson(protocol, payload, acc);
    if (acc.text) input.options?.onTextDelta?.(acc.text);
  }
  input.options?.onResponse?.({
    id: response.headers.get('x-request-id') ?? '',
    timestamp: new Date(),
    modelId: input.model.id,
    headers: Object.fromEntries(response.headers.entries()),
  });
  return finalizeAssistantMessage(protocol, input, acc, encoded.promptStructured, encoded.toolNames);
}
