import { structuredOutputMode, withStructuredOutputInstruction } from "../../bridge/prompt-structured-output.js";
import { createToolNameCodec } from "../../bridge/tool-name-wire.js";
import { isGroqGateway } from "../../groq.js";
import { resolveEffectiveOutputTokens } from "../../llm-api-runtime.js";
import {
  emitCachePlan,
  resolveCachePlanProtocol,
  type DeepSeekCachePlan,
  type OpenAiCachePlan,
} from "../../prompt-cache.js";
import { repairAgentMessagesForLlm } from "../../repair-agent-messages.js";
import { appendEndpointPath } from "../../sdk-endpoints.js";
import { isLlmAgentMessage } from "../../types/agent-message.js";
import type { Model } from "../../types/model.js";
import {
  buildAuthHeaders,
  extractToolResultText,
  GS_URI_RE,
  isMidConversationSystem,
  modelMediaCapabilities,
  NATIVE_TOOL_CALL_REASONING_PLACEHOLDER,
  normalizeUserParts,
  resolveProtocolTools,
  serializeRawToolArgs,
  shouldEnsureNativeToolCallReasoning,
  toDataUrl,
  toolJsonSchema,
  unsupportedMediaPlaceholder,
} from "../shared.js";
import type {
  EncodedNativeRequest,
  NativeLlmEndpointConfig,
  NativeObservationTool,
  ProtocolEncodeInput,
} from "../types.js";

const OPENAI_REASONING_MODEL_RE = /^(?:gpt-[56]|o[134])(?=$|[^0-9])/iu;
const GROQ_GPT_OSS_RE = /gpt-oss/iu;
const GROQ_REASONING_EFFORT_RE = /(?:^|\/)(?:gpt-oss-|qwen3)/iu;

function isOpenAiReasoningModel(endpoint: NativeLlmEndpointConfig, model: Model): boolean {
  return endpoint.family === 'openai' && (model.reasoning === true || OPENAI_REASONING_MODEL_RE.test(endpoint.modelId));
}

export function encodeOpenAiChatRequest(input: ProtocolEncodeInput): EncodedNativeRequest {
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
