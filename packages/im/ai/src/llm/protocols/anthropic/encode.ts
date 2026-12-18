import { structuredOutputMode, withStructuredOutputInstruction } from "../../bridge/prompt-structured-output.js";
import { createToolNameCodec } from "../../bridge/tool-name-wire.js";
import { resolveEffectiveOutputTokens } from "../../llm-api-runtime.js";
import { emitCachePlan, type AnthropicCachePlan } from "../../prompt-cache.js";
import { repairAgentMessagesForLlm } from "../../repair-agent-messages.js";
import { appendEndpointPath } from "../../sdk-endpoints.js";
import { isLlmAgentMessage } from "../../types/agent-message.js";
import { isRuntimeContextMarkerText } from "../../types/runtime-context.js";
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
  toolJsonSchema,
  unsupportedMediaPlaceholder,
} from "../shared.js";
import type {
  EncodedNativeRequest,
  NativeObservationTool,
  ProtocolEncodeInput,
} from "../types.js";
import { anthropicModelTraits } from "./model-traits.js";

export const ZHIN_STRUCTURED_OUTPUT_TOOL = 'zhin_structured_output';
const ANTHROPIC_DEFER_BETA = 'advanced-tool-use-2025-11-20';
const ANTHROPIC_TOOL_SEARCH_TOOL = {
  type: 'tool_search_tool_bm25_20251119',
  name: 'tool_search_tool_bm25',
} as const;

function isCacheableAnthropicBlock(block: Record<string, unknown> | undefined): block is Record<string, unknown> {
  if (!block) return false;
  if (block.type === 'thinking' || block.type === 'redacted_thinking') return false;
  if (block.type === 'text' && typeof block.text === 'string' && !block.text.trim()) return false;
  return true;
}

function isAnthropicMessageCacheable(msg: Record<string, unknown>): boolean {
  const content = msg.content;
  if (!Array.isArray(content) || content.length === 0) return false;
  const last = asRecord(content.at(-1));
  return isCacheableAnthropicBlock(last);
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
      for (let i = marker - 1; i >= 0; i -= 1) {
        const beforeMarker = asRecord(content[i]);
        if (isCacheableAnthropicBlock(beforeMarker)) {
          beforeMarker.cache_control = { type: 'ephemeral' };
          return;
        }
      }
      return;
    }
  }
  const lastBlock = asRecord(content[content.length - 1]);
  if (isCacheableAnthropicBlock(lastBlock)) {
    lastBlock.cache_control = { type: 'ephemeral' };
  }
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

export function encodeAnthropicRequest(input: ProtocolEncodeInput): EncodedNativeRequest {
  const { endpoint, model, context, options, stream } = input;
  const maxTokens = options?.maxTokens ?? resolveEffectiveOutputTokens({ declared: model.maxTokens }) ?? 4096;
  const thinkingLevel = options?.thinkingLevel ?? model.thinkingLevel;
  const isMiniMax = endpoint.family === 'minimax';
  const explicitThinking = options?.thinkingLevel === 'off'
    ? undefined
    : normalizeExplicitAnthropicThinking(
        asRecord(endpoint.providerOptions?.anthropic)?.thinking ?? asRecord(model.providerOptions?.anthropic)?.thinking,
      );
  const thinkingBudget = !isMiniMax
    ? (thinkingLevel === 'low' ? 1024 : thinkingLevel === 'medium' ? 4096 : thinkingLevel === 'high' ? 8192 : undefined)
    : undefined;
  const traits = isMiniMax ? undefined : anthropicModelTraits(endpoint.modelId);
  const legacyThinkingConfig = explicitThinking !== undefined
    ? explicitThinking
    : isMiniMax && model.reasoning && thinkingLevel !== 'off'
      ? { type: 'adaptive' }
      : thinkingBudget && maxTokens > 1024
        ? { type: 'enabled', budget_tokens: Math.min(thinkingBudget, Math.max(1024, maxTokens - 256)) }
        : undefined;
  // Adaptive-era Claude (#1250 `anthropic-legacy-thinking-400`): `budget_tokens` is rejected and depth
  // is `output_config.effort`; models that think by default also reject an explicit `disabled`.
  let thinkingConfig = legacyThinkingConfig;
  let effort: 'low' | 'medium' | 'high' | undefined;
  if (traits?.adaptiveThinking) {
    const level = thinkingLevel === 'low' || thinkingLevel === 'medium' || thinkingLevel === 'high' ? thinkingLevel : undefined;
    const explicitOff = explicitThinking?.type === 'disabled';
    // Adaptive thinking needs no budget, so a requested level applies even when max_tokens is small.
    const wantsThinking = explicitThinking !== undefined ? !explicitOff : level !== undefined;
    if (wantsThinking) {
      thinkingConfig = { type: 'adaptive' };
      effort = level;
    } else if (traits.thinkingDefaultOn) {
      thinkingConfig = undefined;
      if (thinkingLevel === 'off' || explicitOff) effort = 'low';
    }
  }
  const isExtendedThinkingEnabled = Boolean(
    (thinkingConfig && thinkingConfig.type !== 'disabled') || (traits?.thinkingDefaultOn && !thinkingConfig),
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
  const toolNames = createToolNameCodec((effective.tools ?? []).map((t) => t.name), model.sdk, effective.toolDisplayNames);
  const mediaCaps = modelMediaCapabilities(model);

  const messages: Record<string, unknown>[] = [];
  const pushAnthropicMessage = (role: 'user' | 'assistant', blocks: Record<string, unknown>[]): void => {
    const prev = messages.at(-1);
    if (prev && prev.role === role && Array.isArray(prev.content)) {
      const combined = [...(prev.content as Record<string, unknown>[]), ...blocks];
      if (role === 'user') {
        const toolResults = combined.filter((b) => asRecord(b)?.type === 'tool_result');
        const otherBlocks = combined.filter((b) => asRecord(b)?.type !== 'tool_result');
        prev.content = [...toolResults, ...otherBlocks];
      } else {
        // Merging two separate assistant responses breaks Anthropic's verbatim thinking-block
        // invariant; drop thinking/redacted_thinking from the synthesized merged turn.
        const text = combined.filter((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking' && b.type !== 'tool_use');
        const toolUse = combined.filter((b) => b.type === 'tool_use');
        const merged = [...text, ...toolUse];
        if (merged.length > 0) {
          prev.content = merged;
        } else {
          messages.pop();
        }
      }
      return;
    }
    messages.push({ role, content: blocks });
  };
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
      if (blocks.length === 0) blocks.push({ type: 'text', text: '(empty)' });
      pushAnthropicMessage('user', blocks);
    } else if (msg.role === 'assistant') {
      const replayReasoning = canReplayReasoningState(msg, model, endpoint);
      const thinkingBlocks: Record<string, unknown>[] = [];
      const textBlocks: Record<string, unknown>[] = [];
      const toolBlocks: Record<string, unknown>[] = [];
      for (const block of msg.content) {
        if (block.type === 'thinking') {
          if (!replayReasoning) continue;
          const sig = block.providerOptions?.anthropic?.signature;
          const redacted = block.providerOptions?.anthropic?.redactedData;
          if (redacted) thinkingBlocks.push({ type: 'redacted_thinking', data: redacted });
          else if (sig && typeof block.thinking === 'string') thinkingBlocks.push({ type: 'thinking', thinking: block.thinking, signature: sig });
        } else if (block.type === 'text' && block.text) {
          textBlocks.push({ type: 'text', text: block.text });
        } else if (block.type === 'toolCall') {
          toolBlocks.push({ type: 'tool_use', id: block.id, name: toolNames.toWire(block.name), input: block.arguments ?? {} });
        }
      }
      const blocks = [...thinkingBlocks, ...textBlocks, ...toolBlocks];
      if (blocks.length > 0) pushAnthropicMessage('assistant', blocks);
    } else if (msg.role === 'toolResult') {
      const item: Record<string, unknown> = {
        type: 'tool_result',
        tool_use_id: msg.toolCallId,
        content: extractToolResultText(msg),
        ...(msg.isError ? { is_error: true } : {}),
      };
      pushAnthropicMessage('user', [item]);
    }
  }
  if (messages.length === 0 || messages[0]?.role !== 'user') {
    messages.unshift({ role: 'user', content: [{ type: 'text', text: '(continue)' }] });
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
    ...(options?.temperature !== undefined && !isExtendedThinkingEnabled && !traits?.samplingRemoved ? { temperature: options.temperature } : {}),
    ...(thinkingConfig ? { thinking: thinkingConfig } : {}),
    ...(effort ? { output_config: { effort } } : {}),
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
    const resolvedTools = resolveProtocolTools(effective.tools, {
      nativeDeferredTools: !isMiniMax,
    });
    let lastCacheableToolIdx = -1;
    for (let i = resolvedTools.tools.length - 1; i >= 0; i -= 1) {
      if (!resolvedTools.tools[i]?.deferLoading) {
        lastCacheableToolIdx = i;
        break;
      }
    }
    const tools: Array<Record<string, unknown>> = resolvedTools.tools.map((tool, idx) => {
      const isDeferred = resolvedTools.hasDeferredTools && Boolean(tool.deferLoading);
      if (isDeferred) hasDeferredTools = true;
      const schema = toolJsonSchema(tool);
      const wireName = toolNames.toWire(tool.name);
      obsTools.push({ name: wireName, description: tool.description, inputSchema: schema });
      return {
        name: wireName,
        description: tool.description,
        input_schema: schema,
        ...(isDeferred ? { defer_loading: true } : {}),
        ...(cachePlan.breakpoints.tools && idx === lastCacheableToolIdx ? { cache_control: { type: 'ephemeral' } } : {}),
      };
    });
    if (hasDeferredTools && !tools.some((t) => typeof t.name === 'string' && t.name.startsWith('tool_search_tool_'))) {
      tools.unshift({ ...ANTHROPIC_TOOL_SEARCH_TOOL });
    }
    if (tools.length > 0) {
      body.tools = tools;
    }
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
