import { randomUUID } from 'node:crypto';
import { streamPartError } from '../../bridge/stream-error.js';
import { structuredOutputMode, withStructuredOutputInstruction } from '../../bridge/prompt-structured-output.js';
import { createToolNameCodec } from '../../bridge/tool-name-wire.js';
import { isGroqGateway } from '../../groq.js';
import { resolveEffectiveOutputTokens, type AssistantStreamEvent } from '../../llm-api-runtime.js';
import {
  emitCachePlan,
  resolveCachePlanProtocol,
  type DeepSeekCachePlan,
  type OpenAiCachePlan,
} from '../../prompt-cache.js';
import { repairAgentMessagesForLlm } from '../../repair-agent-messages.js';
import { appendEndpointPath } from '../../sdk-endpoints.js';
import { isLlmAgentMessage } from '../../types/agent-message.js';
import type { Model } from '../../types/model.js';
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
  NATIVE_TOOL_CALL_REASONING_PLACEHOLDER,
  normalizeUserParts,
  parseToolArgs,
  serializeRawToolArgs,
  resolveProtocolTools,
  shouldEnsureNativeToolCallReasoning,
  toDataUrl,
  toolJsonSchema,
  unsupportedMediaPlaceholder,
} from '../shared.js';
import type {
  EncodedNativeRequest,
  LlmProtocolDriver,
  NativeLlmEndpointConfig,
  NativeObservationTool,
  ProtocolDecoderContext,
  ProtocolDecoderSession,
  ProtocolEncodeInput,
} from '../types.js';

const OPENAI_REASONING_MODEL_RE = /^(?:gpt-[56]|o[134])(?=$|[^0-9])/iu;
const GROQ_GPT_OSS_RE = /gpt-oss/iu;
const GROQ_REASONING_EFFORT_RE = /(?:^|\/)(?:gpt-oss-|qwen3)/iu;

function isOpenAiReasoningModel(endpoint: NativeLlmEndpointConfig, model: Model): boolean {
  return endpoint.family === 'openai' && (model.reasoning === true || OPENAI_REASONING_MODEL_RE.test(endpoint.modelId));
}

function encodeOpenAiChatRequest(input: ProtocolEncodeInput): EncodedNativeRequest {
  const { endpoint, model, context, options, stream } = input;
  const hasTools = Boolean(context.tools && context.tools.length > 0);
  const hasNativeOutputSchema = Boolean(options?.outputSchema && structuredOutputMode(model) !== 'prompt' && !hasTools);
  const promptStructured = Boolean(options?.outputSchema) && !hasNativeOutputSchema;
  const effective = promptStructured && options?.outputSchema
    ? withStructuredOutputInstruction(context, options.outputSchema)
    : context;
  const repaired = effective.preRepaired ? effective.messages : repairAgentMessagesForLlm(effective.messages);
  const toolNames = createToolNameCodec((effective.tools ?? []).map((t) => t.name), model.sdk, effective.toolDisplayNames);
  const midSystemRole = model.compat?.midConversationSystem ?? 'system';
  const isGroq = isGroqGateway(undefined, endpoint.baseUrl);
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
        content: textParts.length > 0 ? textParts.join('\n') : (toolCalls.length > 0 ? null : ''),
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
  const wireTools = resolveProtocolTools(effective.tools, { nativeDeferredTools: false }).tools;
  if (wireTools.length > 0) {
    body.tools = wireTools.map((tool) => {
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
  if (isGroq) {
    if (GROQ_GPT_OSS_RE.test(endpoint.modelId)) {
      body.reasoning_effort = thinkingLevel && thinkingLevel !== 'off' ? thinkingLevel : 'low';
    } else if (GROQ_REASONING_EFFORT_RE.test(endpoint.modelId) && thinkingLevel && thinkingLevel !== 'off') {
      body.reasoning_effort = thinkingLevel;
    }
  } else if (thinkingLevel && thinkingLevel !== 'off' && endpoint.family === 'openai' && isReasoning) {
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

function createOpenAiChatDecoderSession(ctx: ProtocolDecoderContext): ProtocolDecoderSession {
  const acc = createAccumulator();
  let lastToolIndex = 0;

  return {
    pushFrame(frame) {
      const payload = asRecord(frame);
      if (!payload) return [];
      if (payload.error) {
        throw streamPartError(payload);
      }

      const events: AssistantStreamEvent[] = [];
      const u = asRecord(payload.usage);
      if (u) {
        const promptTokens = typeof u.prompt_tokens === 'number' ? u.prompt_tokens : undefined;
        const completionTokens = typeof u.completion_tokens === 'number' ? u.completion_tokens : undefined;
        const promptDetails = asRecord(u.prompt_tokens_details);
        const completionDetails = asRecord(u.completion_tokens_details);
        const cachedTokens = typeof promptDetails?.cached_tokens === 'number' ? promptDetails.cached_tokens : undefined;
        const hitTokens = typeof u.prompt_cache_hit_tokens === 'number' ? u.prompt_cache_hit_tokens : undefined;
        const missTokens = typeof u.prompt_cache_miss_tokens === 'number' ? u.prompt_cache_miss_tokens : undefined;
        const reasoningTokens = typeof completionDetails?.reasoning_tokens === 'number'
          ? completionDetails.reasoning_tokens
          : undefined;
        const totalTokens = typeof u.total_tokens === 'number' ? u.total_tokens : undefined;

        if (promptTokens !== undefined) acc.reported.input = true;
        if (completionTokens !== undefined) acc.reported.output = true;
        const cacheReadVal = cachedTokens ?? hitTokens;
        if (cacheReadVal !== undefined) acc.reported.cacheRead = true;
        if (missTokens !== undefined) acc.reported.cacheWrite = true;
        acc.usage = {
          ...acc.usage,
          input: promptTokens ?? acc.usage.input,
          output: completionTokens ?? acc.usage.output,
          cacheRead: cacheReadVal ?? acc.usage.cacheRead,
          cacheWrite: missTokens ?? acc.usage.cacheWrite,
          ...(reasoningTokens !== undefined ? { reasoning: reasoningTokens } : {}),
          totalTokens: totalTokens ?? ((promptTokens ?? acc.usage.input) + (completionTokens ?? acc.usage.output)),
        };
      }

      const choice = Array.isArray(payload.choices) ? asRecord(payload.choices[0]) : undefined;
      if (!choice) return events;
      const delta = asRecord(choice.delta) ?? {};
      const reasoning = typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0
        ? delta.reasoning_content
        : typeof delta.reasoning === 'string' && delta.reasoning.length > 0
          ? delta.reasoning
          : undefined;
      if (reasoning) {
        acc.thinking += reasoning;
        events.push({ type: 'thinking_delta', thinking: reasoning });
      }
      if (typeof delta.refusal === 'string' && delta.refusal) {
        acc.refusal += delta.refusal;
      }
      if (typeof delta.content === 'string' && delta.content) {
        acc.text += delta.content;
        events.push({ type: 'text_delta', text: delta.content });
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const rawTc of delta.tool_calls) {
          const tc = asRecord(rawTc);
          if (!tc) continue;
          const fn = asRecord(tc.function);
          const hasIndex = typeof tc.index === 'number';
          const tcId = typeof tc.id === 'string' && tc.id.length > 0 ? tc.id : undefined;
          let idx: number;
          let callId: string;
          if (hasIndex) {
            idx = tc.index as number;
            const existingId = acc.toolCallsByIndex.get(idx);
            callId = existingId ?? tcId ?? `call_${randomUUID()}`;
          } else if (tcId && acc.toolCalls.has(tcId)) {
            callId = tcId;
            idx = [...acc.toolCallsByIndex.entries()].find(([, id]) => id === callId)?.[0] ?? lastToolIndex;
          } else if (tcId) {
            let nextIdx = 0;
            while (acc.toolCallsByIndex.has(nextIdx)) nextIdx += 1;
            idx = nextIdx;
            callId = tcId;
          } else {
            idx = acc.toolCallsByIndex.size > 0 ? lastToolIndex : 0;
            callId = acc.toolCallsByIndex.get(idx) ?? `call_${randomUUID()}`;
          }
          lastToolIndex = idx;
          let entry = acc.toolCalls.get(callId);
          if (!entry) {
            acc.toolCallsByIndex.set(idx, callId);
            entry = {
              id: callId,
              name: typeof fn?.name === 'string' ? fn.name : '',
              rawArgs: '',
            };
            acc.toolCalls.set(callId, entry);
          }
          if (typeof fn?.name === 'string' && fn.name) entry.name = fn.name;
          const rawArgChunk = fn?.arguments;
          if (typeof rawArgChunk === 'string') {
            entry.rawArgs += rawArgChunk;
          } else if (rawArgChunk && typeof rawArgChunk === 'object' && !Array.isArray(rawArgChunk)) {
            entry.rawArgs = serializeRawToolArgs(rawArgChunk);
          }
        }
      }
      if (typeof choice.finish_reason === 'string' && choice.finish_reason) {
        acc.rawFinishReason = choice.finish_reason;
      }
      return events;
    },
    finish() {
      const events: AssistantStreamEvent[] = [];
      for (const call of acc.toolCalls.values()) {
        const { args } = parseToolArgs(call.rawArgs);
        events.push({
          type: 'toolcall_delta',
          toolCall: { id: call.id, name: ctx.encoded.toolNames.fromWire(call.name), arguments: args },
        });
      }
      return {
        events,
        message: finalizeAssistantMessage('openai-chat', ctx, acc),
      };
    },
  };
}

function decodeOpenAiChatNonStreamingFrames(payload: unknown, headers?: Headers): readonly unknown[] {
  const raw = asRecord(payload);
  const choices = Array.isArray(raw?.choices) ? raw.choices : undefined;
  const rec = assertNonStreamingEnvelope(
    'openai-chat',
    payload,
    Boolean(choices && choices.length > 0),
    Boolean(choices),
    headers,
  );
  const rawChoices = Array.isArray(rec.choices) ? rec.choices : [];
  const normalizedChoices = rawChoices.map((rawChoice, idx) => {
    const choice = asRecord(rawChoice) ?? {};
    const message = asRecord(choice.message) ?? {};
    return {
      index: typeof choice.index === 'number' ? choice.index : idx,
      delta: message,
      finish_reason: choice.finish_reason ?? null,
    };
  });
  return [{
    choices: normalizedChoices,
    ...(rec.usage !== undefined ? { usage: rec.usage } : {}),
  }];
}

export const openAiChatDriver: LlmProtocolDriver = {
  protocol: 'openai-chat',
  capabilities: {
    nativeDeferredTools: false,
    explicitPromptCache: false,
    nativeStructuredOutput: true,
  },
  encodeRequest: encodeOpenAiChatRequest,
  createDecoderSession: createOpenAiChatDecoderSession,
  decodeNonStreamingFrames: decodeOpenAiChatNonStreamingFrames,
};
