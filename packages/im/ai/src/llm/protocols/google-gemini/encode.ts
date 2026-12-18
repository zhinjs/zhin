import { structuredOutputMode, withStructuredOutputInstruction } from "../../bridge/prompt-structured-output.js";
import { createToolNameCodec } from "../../bridge/tool-name-wire.js";
import { resolveEffectiveOutputTokens } from "../../llm-api-runtime.js";
import { emitCachePlan, type GoogleCachePlan } from "../../prompt-cache.js";
import { repairAgentMessagesForLlm } from "../../repair-agent-messages.js";
import { appendEndpointPath } from "../../sdk-endpoints.js";
import { isLlmAgentMessage } from "../../types/agent-message.js";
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
import { sanitizeSchemaForGemini } from "./schema.js";

const GOOGLE_FILES_URI_RE = /^https:\/\/generativelanguage\.googleapis\.com\/[^?#]*\/files\/[^?#]+/iu;

function hasGeminiFunctionCall(content: Record<string, unknown>): boolean {
  return content.role === 'model'
    && Array.isArray(content.parts)
    && content.parts.some((part) => {
      const rec = asRecord(part);
      return Boolean(rec && 'functionCall' in rec);
    });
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
      const callParts = Array.isArray(call.parts) ? (call.parts as Record<string, unknown>[]) : [];
      const prevParts = Array.isArray(previous.parts) ? (previous.parts as Record<string, unknown>[]) : [];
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
  if (out.length === 0 || out[0]?.role !== 'user') {
    out.unshift({ role: 'user', parts: [{ text: '(continue)' }] });
  }
  return out;
}

export function encodeGoogleRequest(input: ProtocolEncodeInput): EncodedNativeRequest {
  const { endpoint, model, context, options, stream } = input;
  const hasTools = Boolean(context.tools && context.tools.length > 0);
  const hasNativeOutputSchema = Boolean(options?.outputSchema && structuredOutputMode(model) !== 'prompt' && !hasTools);
  const promptStructured = Boolean(options?.outputSchema) && !hasNativeOutputSchema;
  const effective = promptStructured && options?.outputSchema
    ? withStructuredOutputInstruction(context, options.outputSchema)
    : context;
  const repaired = effective.preRepaired ? effective.messages : repairAgentMessagesForLlm(effective.messages);
  const toolNames = createToolNameCodec((effective.tools ?? []).map((t) => t.name), 'google', effective.toolDisplayNames);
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
      const replayReasoning = canReplayReasoningState(msg, model, endpoint);
      const thoughtParts: Record<string, unknown>[] = [];
      const textParts: Record<string, unknown>[] = [];
      const callParts: Record<string, unknown>[] = [];
      for (const block of msg.content) {
        if (block.type === 'thinking') {
          if (!replayReasoning) continue;
          const sig = block.providerOptions?.google?.thoughtSignature;
          if (block.thinking || (sig && typeof block.thinking === 'string')) {
            thoughtParts.push({ thought: true, text: block.thinking, ...(sig ? { thoughtSignature: sig } : {}) });
          }
        } else if (block.type === 'text' && block.text) {
          const sig = replayReasoning ? block.providerOptions?.google?.thoughtSignature : undefined;
          textParts.push({ text: block.text, ...(sig ? { thoughtSignature: sig } : {}) });
        } else if (block.type === 'toolCall') {
          const sig = (replayReasoning ? block.providerOptions?.google?.thoughtSignature : undefined)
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
      if (
        prev
        && prev.role === 'user'
        && Array.isArray(prev.parts)
        && prev.parts.every((p) => Boolean(asRecord(p)?.functionResponse))
      ) {
        (prev.parts as Record<string, unknown>[]).push(part);
      } else {
        rawContents.push({ role: 'user', parts: [part] });
      }
    }
  }
  if (cachePlan.dynamicContentsText) {
    if (rawContents[0]?.role === 'user' && Array.isArray(rawContents[0].parts)) {
      rawContents[0] = {
        ...rawContents[0],
        parts: [{ text: cachePlan.dynamicContentsText }, ...(rawContents[0].parts as Record<string, unknown>[])],
      };
    } else {
      rawContents.unshift({ role: 'user', parts: [{ text: cachePlan.dynamicContentsText }] });
    }
  }
  const contents = orderGeminiContents(rawContents);

  const maxTokens = options?.maxTokens ?? resolveEffectiveOutputTokens({ declared: model.maxTokens });
  const googleOpts: Record<string, unknown> = {
    ...asRecord(model.providerOptions?.google),
    ...asRecord(endpoint.providerOptions?.google),
  };
  const explicitThinkingConfig = options?.thinkingLevel === 'off'
    ? undefined
    : (asRecord(endpoint.providerOptions?.google)?.thinkingConfig
      ?? asRecord(model.providerOptions?.google)?.thinkingConfig);
  const thinkingLevel = options?.thinkingLevel ?? model.thinkingLevel;
  const thinkingBudget = thinkingLevel === 'off' ? 0
    : thinkingLevel === 'low' ? 1024
      : thinkingLevel === 'medium' ? 4096
        : thinkingLevel === 'high' ? 8192 : undefined;
  const supportsGeminiThinking = model.reasoning === true || /gemini-(?:2\.5|3)/iu.test(endpoint.modelId);
  const googleThinkingConfig = explicitThinkingConfig !== undefined
    ? explicitThinkingConfig
    : thinkingLevel && supportsGeminiThinking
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
    ...(googleOpts.safetySettings ? { safetySettings: googleOpts.safetySettings } : {}),
    ...(googleOpts.cachedContent ? { cachedContent: googleOpts.cachedContent } : {}),
  };
  const obsTools: NativeObservationTool[] = [];
  const wireTools = resolveProtocolTools(effective.tools, { nativeDeferredTools: false }).tools;
  if (wireTools.length > 0) {
    body.tools = [{
      functionDeclarations: wireTools.map((tool) => {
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
