import { structuredOutputMode, withStructuredOutputInstruction } from "../../bridge/prompt-structured-output.js";
import { createToolNameCodec } from "../../bridge/tool-name-wire.js";
import { resolveEffectiveOutputTokens } from "../../llm-api-runtime.js";
import { emitCachePlan, type OpenAiCachePlan } from "../../prompt-cache.js";
import { repairAgentMessagesForLlm } from "../../repair-agent-messages.js";
import { appendEndpointPath } from "../../sdk-endpoints.js";
import { isLlmAgentMessage } from "../../types/agent-message.js";
import type { Model } from "../../types/model.js";
import {
  asRecord,
  buildAuthHeaders,
  canReplayReasoningState,
  extractToolResultText,
  GS_URI_RE,
  isMidConversationSystem,
  modelMediaCapabilities,
  normalizeUserParts,
  resolveProtocolTools,
  serializeRawToolArgs,
  toDataUrl,
  toolJsonSchema,
  unsupportedMediaPlaceholder,
} from "../shared.js";
import type {
  EncodedNativeRequest,
  NativeObservationTool,
  ProtocolEncodeInput,
} from "../types.js";

const OPENAI_REASONING_MODEL_RE = /^(?:gpt-[56]|o[134])(?=$|[^0-9])/iu;

function isResponsesReasoningModel(model: Model, modelId: string): boolean {
  return model.reasoning === true || OPENAI_REASONING_MODEL_RE.test(modelId);
}

export function encodeOpenAiResponsesRequest(inputConfig: ProtocolEncodeInput): EncodedNativeRequest {
  const { endpoint, model, context, options, stream } = inputConfig;
  const hasTools = Boolean(context.tools && context.tools.length > 0);
  const hasNativeOutputSchema = Boolean(options?.outputSchema && structuredOutputMode(model) !== 'prompt' && !hasTools);
  const promptStructured = Boolean(options?.outputSchema) && !hasNativeOutputSchema;
  const effective = promptStructured && options?.outputSchema
    ? withStructuredOutputInstruction(context, options.outputSchema)
    : context;
  const repaired = effective.preRepaired ? effective.messages : repairAgentMessagesForLlm(effective.messages);
  const toolNames = createToolNameCodec((effective.tools ?? []).map((t) => t.name), model.sdk, effective.toolDisplayNames);
  const midSystemRole = model.compat?.midConversationSystem ?? 'developer';
  const mediaCaps = modelMediaCapabilities(model);
  const openaiProviderOpts = {
    ...asRecord(model.providerOptions?.openai),
    ...asRecord(endpoint.providerOptions?.openai),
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
      const replayReasoning = canReplayReasoningState(msg, model, endpoint);
      const textParts: string[] = [];
      for (const block of msg.content) {
        if (block.type === 'thinking') {
          if (!replayReasoning) continue;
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
    ...(isReasoning && thinkingLevel && thinkingLevel !== 'off' ? { reasoning: { effort: thinkingLevel } } : {}),
    ...(!storeEnabled ? { store: false } : {}),
    ...(include.length > 0 ? { include } : {}),
    ...(cachePlan.promptCacheKey ? { prompt_cache_key: cachePlan.promptCacheKey } : {}),
    ...(cachePlan.promptCacheKey && cachePlan.promptCacheRetention ? { prompt_cache_retention: cachePlan.promptCacheRetention } : {}),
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
