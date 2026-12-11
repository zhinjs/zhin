import { randomUUID } from 'node:crypto';
import { streamPartError } from '../../bridge/stream-error.js';
import { structuredOutputMode, withStructuredOutputInstruction } from '../../bridge/prompt-structured-output.js';
import { createToolNameCodec } from '../../bridge/tool-name-wire.js';
import { resolveEffectiveOutputTokens, type AssistantStreamEvent } from '../../llm-api-runtime.js';
import { emitCachePlan, type AnthropicCachePlan } from '../../prompt-cache.js';
import { repairAgentMessagesForLlm } from '../../repair-agent-messages.js';
import { appendEndpointPath } from '../../sdk-endpoints.js';
import { isLlmAgentMessage } from '../../types/agent-message.js';
import type { ThinkingContentBlock } from '../../types/content-block.js';
import { isRuntimeContextMarkerText } from '../../types/runtime-context.js';
import {
  asRecord,
  assertNonStreamingEnvelope,
  buildAuthHeaders,
  createAccumulator,
  extractToolResultText,
  finalizeAssistantMessage,
  GS_URI_RE,
  isMidConversationSystem,
  modelMediaCapabilities,
  normalizeUserParts,
  parseToolArgs,
  serializeRawToolArgs,
  toolJsonSchema,
  unsupportedMediaPlaceholder,
} from '../shared.js';
import type {
  EncodedNativeRequest,
  LlmProtocolDriver,
  NativeObservationTool,
  ProtocolDecoderContext,
  ProtocolDecoderSession,
  ProtocolEncodeInput,
} from '../types.js';

export const ZHIN_STRUCTURED_OUTPUT_TOOL = 'zhin_structured_output';
const ANTHROPIC_DEFER_BETA = 'advanced-tool-use-2025-11-20';

function isAnthropicMessageCacheable(msg: Record<string, unknown>): boolean {
  const content = msg.content;
  if (!Array.isArray(content) || content.length === 0) return false;
  const last = asRecord(content.at(-1));
  if (!last) return false;
  if (last.type === 'thinking' || last.type === 'redacted_thinking') return false;
  if (last.type === 'text' && typeof last.text === 'string' && !last.text.trim()) return false;
  return true;
}

function markAnthropicMessageCache(msg: Record<string, unknown>): void {
  const content = msg.content;
  if (!Array.isArray(content) || content.length === 0) return;
  if (msg.role === 'user') {
    const marker = content.findIndex((rawPart, index) => {
      if (index <= 0) return false;
      const part = asRecord(rawPart);
      return part?.type === 'text' && typeof part.text === 'string' && isRuntimeContextMarkerText(part.text);
    });
    if (marker >= 1) {
      const anchor = content.findIndex((rawPart) => {
        const part = asRecord(rawPart);
        return part?.type === 'text' && typeof part.text === 'string' && part.text.trim().length > 0;
      });
      if (anchor >= 0 && anchor < marker) {
        const target = asRecord(content[anchor]);
        if (target) target.cache_control = { type: 'ephemeral' };
        return;
      }
      const beforeMarker = asRecord(content[marker - 1]);
      if (beforeMarker && beforeMarker.type !== 'thinking' && beforeMarker.type !== 'redacted_thinking') {
        beforeMarker.cache_control = { type: 'ephemeral' };
        return;
      }
    }
  }
  const lastBlock = asRecord(content[content.length - 1]);
  if (lastBlock) lastBlock.cache_control = { type: 'ephemeral' };
}

function normalizeExplicitAnthropicThinking(raw: unknown): Record<string, unknown> | undefined {
  const rec = asRecord(raw);
  if (!rec) return undefined;
  const type = typeof rec.type === 'string' ? rec.type : undefined;
  if (!type) return undefined;
  const budgetTokens = typeof rec.budget_tokens === 'number'
    ? rec.budget_tokens
    : typeof rec.budgetTokens === 'number'
      ? rec.budgetTokens
      : undefined;
  return {
    type,
    ...(budgetTokens !== undefined ? { budget_tokens: budgetTokens } : {}),
  };
}

function encodeAnthropicRequest(input: ProtocolEncodeInput): EncodedNativeRequest {
  const { endpoint, model, context, options, stream } = input;
  const maxTokens = options?.maxTokens ?? resolveEffectiveOutputTokens({ declared: model.maxTokens }) ?? 4096;
  const thinkingLevel = options?.thinkingLevel ?? model.thinkingLevel;
  const isMiniMax = endpoint.family === 'minimax';
  const explicitThinking = normalizeExplicitAnthropicThinking(
    asRecord(endpoint.providerOptions?.anthropic)?.thinking ?? asRecord(model.providerOptions?.anthropic)?.thinking,
  );
  const thinkingBudget = !isMiniMax
    ? (thinkingLevel === 'low' ? 1024 : thinkingLevel === 'medium' ? 4096 : thinkingLevel === 'high' ? 8192 : undefined)
    : undefined;
  const thinkingConfig = explicitThinking !== undefined
    ? explicitThinking
    : isMiniMax && model.reasoning && thinkingLevel !== 'off'
      ? { type: 'adaptive' }
      : thinkingBudget && maxTokens > 1024
        ? { type: 'enabled', budget_tokens: Math.min(thinkingBudget, Math.max(1024, maxTokens - 256)) }
        : undefined;
  const isExtendedThinkingEnabled = Boolean(
    thinkingConfig && thinkingConfig.type !== 'disabled',
  );

  const hasBusinessTools = Boolean(context.tools && context.tools.length > 0);
  const hasOutputSchema = Boolean(options?.outputSchema);
  // Anthropic forbids forced `tool_choice: { type: 'tool', name }` while extended thinking is active,
  // and business tool-use loops keep user tools directly; fall back cleanly to prompt instructions in both cases.
  const useSyntheticTool = Boolean(
    hasOutputSchema
    && structuredOutputMode(model) !== 'prompt'
    && !hasBusinessTools
    && !isExtendedThinkingEnabled,
  );
  const promptStructured = hasOutputSchema && !useSyntheticTool;
  const effective = promptStructured && options?.outputSchema
    ? withStructuredOutputInstruction(context, options.outputSchema)
    : context;
  const repaired = effective.preRepaired ? effective.messages : repairAgentMessagesForLlm(effective.messages);
  const toolNames = createToolNameCodec((effective.tools ?? []).map((t) => t.name), model.sdk);
  const mediaCaps = modelMediaCapabilities(model);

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
      if (
        prev
        && prev.role === 'user'
        && Array.isArray(prev.content)
        && prev.content.every((c) => asRecord(c)?.type === 'tool_result')
      ) {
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

  const historyTailMsg = cachePlan.breakpoints.historyTailIndex >= 0
    ? messages[cachePlan.breakpoints.historyTailIndex]
    : undefined;
  if (historyTailMsg) markAnthropicMessageCache(historyTailMsg);
  const cursorMsg = cachePlan.breakpoints.cursorIndex >= 0
    ? messages[cachePlan.breakpoints.cursorIndex]
    : undefined;
  if (cursorMsg) markAnthropicMessageCache(cursorMsg);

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
    ...(options?.temperature !== undefined && !isExtendedThinkingEnabled ? { temperature: options.temperature } : {}),
    ...(thinkingConfig ? { thinking: thinkingConfig } : {}),
  };

  const headers = buildAuthHeaders(endpoint, 'anthropic');
  let hasDeferredTools = false;
  const obsTools: NativeObservationTool[] = [];

  if (useSyntheticTool && options?.outputSchema) {
    body.tools = [{
      name: ZHIN_STRUCTURED_OUTPUT_TOOL,
      description: 'Return the structured JSON output matching the required schema.',
      input_schema: options.outputSchema,
    }];
    body.tool_choice = { type: 'tool', name: ZHIN_STRUCTURED_OUTPUT_TOOL };
  } else if (effective.tools && effective.tools.length > 0) {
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
      } else if (options.toolChoice === 'required' && !isExtendedThinkingEnabled) {
        body.tool_choice = { type: 'any' };
      }
    }
  }
  if (hasDeferredTools) {
    headers['anthropic-beta'] = ANTHROPIC_DEFER_BETA;
  }

  const obsMessages = messages.map((m) => {
    const content = Array.isArray(m.content) ? m.content as Record<string, unknown>[] : [];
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
    ...(useSyntheticTool ? { syntheticToolName: ZHIN_STRUCTURED_OUTPUT_TOOL } : {}),
    toolNames,
    observation: {
      ...(obsSystem !== undefined ? { system: obsSystem } : {}),
      messages: obsMessages,
      tools: obsTools,
      ...(useSyntheticTool && options?.outputSchema ? { outputSchema: options.outputSchema } : {}),
    },
  };
}

interface BlockEntry {
  kind: 'text' | 'thinking' | 'redacted_thinking' | 'tool_use' | 'synthetic_tool';
  id?: string;
  thinkingBlock?: ThinkingContentBlock;
  signature?: string;
  hasInputDelta?: boolean;
}

function createAnthropicDecoderSession(ctx: ProtocolDecoderContext): ProtocolDecoderSession {
  const acc = createAccumulator();
  const blockByIndex = new Map<number, BlockEntry>();
  const syntheticToolName = ctx.encoded.syntheticToolName;
  let baseInputTokens = 0;
  let syntheticToolInvoked = false;
  let syntheticRawArgs = '';
  let syntheticInitialArgs = '';

  const ensureThinkingBlock = (idx: number, initialThinking = '', initialSig = ''): BlockEntry => {
    const existing = blockByIndex.get(idx);
    if (existing?.thinkingBlock) return existing;
    const thinkingBlock: ThinkingContentBlock = {
      type: 'thinking',
      thinking: initialThinking,
      ...(initialSig ? { providerOptions: { anthropic: { signature: initialSig } } } : {}),
    };
    acc.thinkingBlocks ??= [];
    acc.thinkingBlocks.push(thinkingBlock);
    const info: BlockEntry = { kind: 'thinking', thinkingBlock, signature: initialSig };
    blockByIndex.set(idx, info);
    return info;
  };

  return {
    pushFrame(frame, sseEventName) {
      const payload = asRecord(frame);
      if (!payload) return [];
      const type = typeof payload.type === 'string' ? payload.type : sseEventName;
      if (type === 'error') {
        throw streamPartError(payload.error ?? payload);
      }

      const events: AssistantStreamEvent[] = [];
      const message = asRecord(payload.message);
      if (type === 'message_start' && message?.usage) {
        const u = asRecord(message.usage);
        if (u) {
          const inputTokens = typeof u.input_tokens === 'number' ? u.input_tokens : undefined;
          const outputTokens = typeof u.output_tokens === 'number' ? u.output_tokens : undefined;
          const cacheReadVal = typeof u.cache_read_input_tokens === 'number' ? u.cache_read_input_tokens : undefined;
          const cacheWriteVal = typeof u.cache_creation_input_tokens === 'number' ? u.cache_creation_input_tokens : undefined;

          baseInputTokens = inputTokens ?? 0;
          const cacheRead = cacheReadVal ?? 0;
          const cacheWrite = cacheWriteVal ?? 0;
          const totalInput = baseInputTokens + cacheRead + cacheWrite;
          if (inputTokens !== undefined) acc.reported.input = true;
          if (outputTokens !== undefined) acc.reported.output = true;
          if (cacheReadVal !== undefined) acc.reported.cacheRead = true;
          if (cacheWriteVal !== undefined) acc.reported.cacheWrite = true;
          acc.usage = {
            ...acc.usage,
            input: totalInput,
            output: outputTokens ?? 0,
            cacheRead,
            cacheWrite,
            totalTokens: totalInput + (outputTokens ?? 0),
          };
        }
        return events;
      }

      if (type === 'content_block_start') {
        const idx = typeof payload.index === 'number' ? payload.index : 0;
        const cb = asRecord(payload.content_block);
        if (cb?.type === 'tool_use') {
          const name = typeof cb.name === 'string' ? cb.name : '';
          const cbInput = asRecord(cb.input);
          const initialArgs = cbInput && Object.keys(cbInput).length > 0 ? serializeRawToolArgs(cbInput) : '';
          if (syntheticToolName && name === syntheticToolName) {
            syntheticToolInvoked = true;
            if (initialArgs) syntheticInitialArgs = initialArgs;
            blockByIndex.set(idx, { kind: 'synthetic_tool' });
          } else {
            const id = typeof cb.id === 'string' && cb.id ? cb.id : `toolu_${randomUUID()}`;
            blockByIndex.set(idx, { kind: 'tool_use', id, hasInputDelta: false });
            acc.toolCalls.set(id, { id, name, rawArgs: initialArgs });
          }
        } else if (cb?.type === 'redacted_thinking') {
          const redacted = typeof cb.data === 'string' ? cb.data : '';
          if (redacted) {
            acc.redactedThinkingData = redacted;
            acc.thinkingBlocks ??= [];
            const thinkingBlock: ThinkingContentBlock = {
              type: 'thinking',
              thinking: '',
              providerOptions: { anthropic: { redactedData: redacted } },
            };
            acc.thinkingBlocks.push(thinkingBlock);
            blockByIndex.set(idx, { kind: 'redacted_thinking', thinkingBlock });
          } else {
            blockByIndex.set(idx, { kind: 'redacted_thinking' });
          }
        } else if (cb?.type === 'thinking') {
          const initialThinking = typeof cb.thinking === 'string' ? cb.thinking : '';
          const initialSig = typeof cb.signature === 'string' ? cb.signature : '';
          ensureThinkingBlock(idx, initialThinking, initialSig);
          if (initialThinking) {
            acc.thinking += initialThinking;
            events.push({ type: 'thinking_delta', thinking: initialThinking });
          }
          if (initialSig) {
            acc.thinkingOptions = { anthropic: { signature: initialSig } };
          }
        } else {
          blockByIndex.set(idx, { kind: 'text' });
        }
        return events;
      }

      if (type === 'content_block_delta') {
        const idx = typeof payload.index === 'number' ? payload.index : 0;
        const d = asRecord(payload.delta);
        if (!d) return events;
        if (d.type === 'text_delta' && typeof d.text === 'string') {
          // Suppress assistant preamble text while synthetic structured output tool mode is active.
          if (!syntheticToolName && d.text) {
            acc.text += d.text;
            events.push({ type: 'text_delta', text: d.text });
          }
        } else if (d.type === 'thinking_delta' && typeof d.thinking === 'string') {
          const info = ensureThinkingBlock(idx);
          if (info.thinkingBlock) info.thinkingBlock.thinking += d.thinking;
          acc.thinking += d.thinking;
          if (d.thinking) events.push({ type: 'thinking_delta', thinking: d.thinking });
        } else if (d.type === 'signature_delta' && typeof d.signature === 'string') {
          const info = ensureThinkingBlock(idx);
          info.signature = (info.signature ?? '') + d.signature;
          if (info.thinkingBlock) {
            info.thinkingBlock.providerOptions = { anthropic: { signature: info.signature } };
          }
          acc.thinkingOptions = { anthropic: { signature: info.signature } };
        } else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
          const info = blockByIndex.get(idx);
          if (info?.kind === 'synthetic_tool') {
            syntheticRawArgs += d.partial_json;
          } else if (info?.id) {
            const entry = acc.toolCalls.get(info.id);
            if (entry) {
              if (!info.hasInputDelta) {
                entry.rawArgs = d.partial_json;
                info.hasInputDelta = true;
              } else {
                entry.rawArgs += d.partial_json;
              }
            }
          }
        }
        return events;
      }

      if (type === 'message_delta') {
        const delta = asRecord(payload.delta);
        if (typeof delta?.stop_reason === 'string' && delta.stop_reason) {
          acc.rawFinishReason = delta.stop_reason;
        }
        const u = asRecord(payload.usage);
        if (u) {
          const inputTokens = typeof u.input_tokens === 'number' ? u.input_tokens : undefined;
          const outputTokens = typeof u.output_tokens === 'number' ? u.output_tokens : undefined;
          const cacheReadVal = typeof u.cache_read_input_tokens === 'number' ? u.cache_read_input_tokens : undefined;
          const cacheWriteVal = typeof u.cache_creation_input_tokens === 'number' ? u.cache_creation_input_tokens : undefined;

          const hasInputFields = inputTokens !== undefined
            || cacheReadVal !== undefined
            || cacheWriteVal !== undefined;
          if (inputTokens !== undefined) {
            acc.reported.input = true;
            baseInputTokens = inputTokens;
          }
          if (outputTokens !== undefined) acc.reported.output = true;
          if (cacheReadVal !== undefined) acc.reported.cacheRead = true;
          if (cacheWriteVal !== undefined) acc.reported.cacheWrite = true;
          const cacheRead = cacheReadVal ?? acc.usage.cacheRead;
          const cacheWrite = cacheWriteVal ?? acc.usage.cacheWrite;
          const totalInput = hasInputFields ? (baseInputTokens + cacheRead + cacheWrite) : acc.usage.input;
          const output = outputTokens ?? acc.usage.output;
          acc.usage = {
            ...acc.usage,
            input: totalInput,
            output,
            cacheRead,
            cacheWrite,
            totalTokens: totalInput + output,
          };
        }
      }
      return events;
    },
    finish() {
      const events: AssistantStreamEvent[] = [];
      if (syntheticToolName) {
        if (syntheticToolInvoked) {
          const rawJson = syntheticRawArgs.trim() ? syntheticRawArgs : (syntheticInitialArgs || '{}');
          const { args, inputError } = parseToolArgs(rawJson);
          if (inputError) {
            throw new Error('Model did not produce the requested structured output');
          }
          const jsonText = JSON.stringify(args);
          acc.text = jsonText;
          events.push({ type: 'text_delta', text: jsonText });
          if (acc.toolCalls.size === 0 && acc.rawFinishReason === 'tool_use') {
            acc.rawFinishReason = 'end_turn';
          }
        } else if (
          acc.toolCalls.size === 0
          && acc.rawFinishReason !== 'refusal'
          && acc.rawFinishReason !== 'error'
          && !acc.refusal.trim()
        ) {
          throw new Error('Model did not produce the requested structured output');
        }
      }

      for (const call of acc.toolCalls.values()) {
        const { args } = parseToolArgs(call.rawArgs);
        events.push({
          type: 'toolcall_delta',
          toolCall: { id: call.id, name: ctx.encoded.toolNames.fromWire(call.name), arguments: args },
        });
      }
      return {
        events,
        message: finalizeAssistantMessage('anthropic', ctx, acc),
      };
    },
  };
}

function decodeAnthropicNonStreamingFrames(payload: unknown, headers?: Headers): readonly unknown[] {
  const raw = asRecord(payload);
  const content = Array.isArray(raw?.content) ? raw.content : undefined;
  const rec = assertNonStreamingEnvelope(
    'anthropic',
    payload,
    Boolean(content && content.length > 0),
    Boolean(content),
    headers,
  );
  const frames: Record<string, unknown>[] = [];
  if (rec.usage !== undefined) {
    frames.push({
      type: 'message_start',
      message: { usage: rec.usage },
    });
  }
  const blocks = Array.isArray(rec.content) ? rec.content : [];
  blocks.forEach((rawBlock, index) => {
    const block = asRecord(rawBlock);
    if (!block) return;
    if (block.type === 'thinking') {
      frames.push({
        type: 'content_block_start',
        index,
        content_block: { type: 'thinking', thinking: '', signature: '' },
      });
      if (typeof block.thinking === 'string' && block.thinking) {
        frames.push({
          type: 'content_block_delta',
          index,
          delta: { type: 'thinking_delta', thinking: block.thinking },
        });
      }
      if (typeof block.signature === 'string' && block.signature) {
        frames.push({
          type: 'content_block_delta',
          index,
          delta: { type: 'signature_delta', signature: block.signature },
        });
      }
    } else if (block.type === 'redacted_thinking') {
      frames.push({
        type: 'content_block_start',
        index,
        content_block: { type: 'redacted_thinking', data: block.data },
      });
    } else if (block.type === 'text') {
      frames.push({
        type: 'content_block_start',
        index,
        content_block: { type: 'text', text: '' },
      });
      if (typeof block.text === 'string' && block.text) {
        frames.push({
          type: 'content_block_delta',
          index,
          delta: { type: 'text_delta', text: block.text },
        });
      }
    } else if (block.type === 'tool_use') {
      frames.push({
        type: 'content_block_start',
        index,
        content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} },
      });
      frames.push({
        type: 'content_block_delta',
        index,
        delta: { type: 'input_json_delta', partial_json: serializeRawToolArgs(block.input ?? {}) },
      });
    }
  });
  frames.push({
    type: 'message_delta',
    delta: { ...(typeof rec.stop_reason === 'string' ? { stop_reason: rec.stop_reason } : {}) },
  });
  return frames;
}

export const anthropicDriver: LlmProtocolDriver = {
  protocol: 'anthropic',
  encodeRequest: encodeAnthropicRequest,
  createDecoderSession: createAnthropicDecoderSession,
  decodeNonStreamingFrames: decodeAnthropicNonStreamingFrames,
};
