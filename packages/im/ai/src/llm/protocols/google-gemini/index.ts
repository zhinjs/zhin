import { randomUUID } from 'node:crypto';
import { streamPartError } from '../../bridge/stream-error.js';
import { structuredOutputMode, withStructuredOutputInstruction } from '../../bridge/prompt-structured-output.js';
import { createToolNameCodec } from '../../bridge/tool-name-wire.js';
import { resolveEffectiveOutputTokens, type AssistantStreamEvent } from '../../llm-api-runtime.js';
import { emitCachePlan, type GoogleCachePlan } from '../../prompt-cache.js';
import { repairAgentMessagesForLlm } from '../../repair-agent-messages.js';
import { appendEndpointPath } from '../../sdk-endpoints.js';
import { isLlmAgentMessage } from '../../types/agent-message.js';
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
  resolveProtocolTools,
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

const GOOGLE_FILES_URI_RE = /^https:\/\/generativelanguage\.googleapis\.com\/[^?#]*\/files\/[^?#]+/iu;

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
  return asRecord(current);
}

function sanitizeSchemaNodeForGemini(
  schema: unknown,
  root: unknown,
  visitedRefs: ReadonlySet<string>,
): unknown {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map((item) => sanitizeSchemaNodeForGemini(item, root, visitedRefs));

  let src = schema as Record<string, unknown>;
  const activeVisited = visitedRefs;

  if (typeof src.$ref === 'string') {
    const ref = src.$ref;
    const target = resolveLocalSchemaRef(root, ref);
    if (!visitedRefs.has(ref) && target) {
      const nextVisited = new Set(visitedRefs);
      nextVisited.add(ref);
      const { $ref: _ignoredRef, ...siblings } = src;
      return sanitizeSchemaNodeForGemini({ ...target, ...siblings }, root, nextVisited);
    }
    const { $ref: _droppedRef, ...rest } = src;
    if (visitedRefs.has(ref) && target && typeof target.type === 'string' && target.type !== 'array') {
      src = { type: target.type, ...rest };
    } else {
      src = rest;
    }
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
    && (!out.properties
      || (typeof out.properties === 'object'
        && !Array.isArray(out.properties)
        && Object.keys(out.properties).length === 0))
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

function encodeGoogleRequest(input: ProtocolEncodeInput): EncodedNativeRequest {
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
      const thoughtParts: Record<string, unknown>[] = [];
      const textParts: Record<string, unknown>[] = [];
      const callParts: Record<string, unknown>[] = [];
      for (const block of msg.content) {
        if (block.type === 'thinking') {
          const sig = block.providerOptions?.google?.thoughtSignature;
          if (block.thinking || (sig && typeof block.thinking === 'string')) {
            thoughtParts.push({ thought: true, text: block.thinking, ...(sig ? { thoughtSignature: sig } : {}) });
          }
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

function createGoogleDecoderSession(ctx: ProtocolDecoderContext): ProtocolDecoderSession {
  const acc = createAccumulator();
  let lastCandidateTokens = 0;

  return {
    pushFrame(frame) {
      const payload = asRecord(frame);
      if (!payload) return [];
      if (payload.error) {
        throw streamPartError(payload.error);
      }

      const events: AssistantStreamEvent[] = [];
      const promptFeedback = asRecord(payload.promptFeedback);
      if (promptFeedback?.blockReason) {
        acc.blockReason = String(promptFeedback.blockReason);
      }

      const u = asRecord(payload.usageMetadata);
      if (u) {
        const promptTokens = typeof u.promptTokenCount === 'number' ? u.promptTokenCount : undefined;
        const candidateTokens = typeof u.candidatesTokenCount === 'number' ? u.candidatesTokenCount : undefined;
        const thoughtsTokens = typeof u.thoughtsTokenCount === 'number' ? u.thoughtsTokenCount : undefined;
        const cachedTokens = typeof u.cachedContentTokenCount === 'number' ? u.cachedContentTokenCount : undefined;
        const totalTokens = typeof u.totalTokenCount === 'number' ? u.totalTokenCount : undefined;

        if (promptTokens !== undefined) acc.reported.input = true;
        if (candidateTokens !== undefined || thoughtsTokens !== undefined) acc.reported.output = true;
        if (cachedTokens !== undefined) acc.reported.cacheRead = true;
        if (candidateTokens !== undefined) lastCandidateTokens = candidateTokens;
        const resolvedThoughts = thoughtsTokens ?? acc.usage.reasoning;
        const hasOutputUpdate = candidateTokens !== undefined || thoughtsTokens !== undefined;
        const outputTokens = hasOutputUpdate
          ? (lastCandidateTokens + (resolvedThoughts ?? 0))
          : acc.usage.output;
        acc.usage = {
          ...acc.usage,
          input: promptTokens ?? acc.usage.input,
          output: outputTokens,
          cacheRead: cachedTokens ?? acc.usage.cacheRead,
          cacheWrite: 0,
          ...(resolvedThoughts !== undefined ? { reasoning: resolvedThoughts } : {}),
          totalTokens: totalTokens ?? ((promptTokens ?? acc.usage.input) + outputTokens),
        };
      }

      const candidate = Array.isArray(payload.candidates) ? asRecord(payload.candidates[0]) : undefined;
      if (!candidate) return events;
      const candidateContent = asRecord(candidate.content);
      const parts = Array.isArray(candidateContent?.parts) ? candidateContent.parts : [];
      for (const rawPart of parts) {
        const part = asRecord(rawPart);
        if (!part) continue;
        const sig = typeof part.thoughtSignature === 'string' && part.thoughtSignature ? part.thoughtSignature : undefined;
        if (part.thought && (typeof part.text === 'string' || sig !== undefined)) {
          if (sig) {
            acc.thinkingOptions = { google: { thoughtSignature: sig } };
          }
          if (typeof part.text === 'string' && part.text) {
            acc.thinking += part.text;
            events.push({ type: 'thinking_delta', thinking: part.text });
          }
        } else if (typeof part.text === 'string') {
          if (sig) {
            acc.textSignature = sig;
          }
          if (part.text) {
            acc.text += part.text;
            events.push({ type: 'text_delta', text: part.text });
          }
        } else if (part.functionCall) {
          const fc = asRecord(part.functionCall);
          if (!fc) continue;
          const id = typeof fc.id === 'string' && fc.id ? fc.id : `call_${randomUUID()}`;
          const wireName = typeof fc.name === 'string' ? fc.name : '';
          const args = asRecord(fc.args) ?? {};
          const rawArgs = JSON.stringify(args);
          acc.toolCalls.set(id, {
            id,
            name: wireName,
            rawArgs,
            ...(sig ? { providerOptions: { google: { thoughtSignature: sig } } } : {}),
          });
          events.push({
            type: 'toolcall_delta',
            toolCall: { id, name: ctx.encoded.toolNames.fromWire(wireName), arguments: args },
          });
        } else if (sig) {
          acc.textSignature = sig;
        }
      }
      if (typeof candidate.finishReason === 'string' && candidate.finishReason) {
        acc.rawFinishReason = candidate.finishReason;
      }
      return events;
    },
    finish() {
      return {
        events: [],
        message: finalizeAssistantMessage('google', ctx, acc),
      };
    },
  };
}

function decodeGoogleNonStreamingFrames(payload: unknown, headers?: Headers): readonly unknown[] {
  const raw = asRecord(payload);
  const candidates = Array.isArray(raw?.candidates) ? raw.candidates : undefined;
  const hasPromptFeedback = Boolean(raw?.promptFeedback);
  const rec = assertNonStreamingEnvelope(
    'google',
    payload,
    Boolean((candidates && candidates.length > 0) || hasPromptFeedback),
    Boolean(candidates || hasPromptFeedback),
    headers,
  );
  return [rec];
}

export const googleGeminiDriver: LlmProtocolDriver = {
  protocol: 'google',
  capabilities: {
    nativeDeferredTools: false,
    explicitPromptCache: false,
    nativeStructuredOutput: true,
  },
  encodeRequest: encodeGoogleRequest,
  createDecoderSession: createGoogleDecoderSession,
  decodeNonStreamingFrames: decodeGoogleNonStreamingFrames,
};
