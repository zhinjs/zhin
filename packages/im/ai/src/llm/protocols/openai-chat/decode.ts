import { randomUUID } from "node:crypto";
import { streamPartError } from "../../bridge/stream-error.js";
import type { AssistantStreamEvent } from "../../llm-api-runtime.js";
import {
  asRecord,
  assertNonStreamingEnvelope,
  createAccumulator,
  finalizeAssistantMessage,
  parseToolArgs,
  serializeRawToolArgs,
} from "../shared.js";
import type { ProtocolDecoderContext, ProtocolDecoderSession } from "../types.js";

export function createOpenAiChatDecoderSession(ctx: ProtocolDecoderContext): ProtocolDecoderSession {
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

export function decodeOpenAiChatNonStreamingFrames(payload: unknown, headers?: Headers): readonly unknown[] {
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
