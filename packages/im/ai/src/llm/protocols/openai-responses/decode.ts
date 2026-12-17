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

export function createOpenAiResponsesDecoderSession(ctx: ProtocolDecoderContext): ProtocolDecoderSession {
  const acc = createAccumulator();
  const callByItemId = new Map<string, string>();
  const sawArgDelta = new Set<string>();
  const reasoningDeltaByItemId = new Map<string, string>();
  const addedReasoningByItemId = new Map<string, { itemId?: string; encrypted?: string }>();
  let unnamedReasoningDelta = '';

  return {
    pushFrame(frame, sseEventName) {
      const payload = asRecord(frame);
      if (!payload) return [];
      const type = typeof payload.type === 'string' ? payload.type : sseEventName;
      if (type === 'error' || type === 'response.failed') {
        const nestedResponse = asRecord(payload.response);
        throw streamPartError(payload.error ?? nestedResponse?.error ?? payload);
      }

      const events: AssistantStreamEvent[] = [];
      if (type === 'response.output_text.delta' && typeof payload.delta === 'string') {
        acc.text += payload.delta;
        events.push({ type: 'text_delta', text: payload.delta });
        return events;
      }
      if (type === 'response.refusal.delta' && typeof payload.delta === 'string') {
        acc.refusal += payload.delta;
        return events;
      }
      if (type === 'response.reasoning_summary_text.delta' && typeof payload.delta === 'string') {
        const itemId = typeof payload.item_id === 'string' && payload.item_id ? payload.item_id : undefined;
        if (itemId) {
          reasoningDeltaByItemId.set(itemId, (reasoningDeltaByItemId.get(itemId) ?? '') + payload.delta);
        } else {
          unnamedReasoningDelta += payload.delta;
        }
        acc.thinking += payload.delta;
        events.push({ type: 'thinking_delta', thinking: payload.delta });
        return events;
      }

      const item = asRecord(payload.item);
      if (type === 'response.output_item.added' && item?.type === 'reasoning') {
        const itemId = typeof item.id === 'string' && item.id ? item.id : undefined;
        const encrypted = typeof item.encrypted_content === 'string' && item.encrypted_content
          ? item.encrypted_content
          : undefined;
        if (itemId) {
          addedReasoningByItemId.set(itemId, { itemId, encrypted });
        }
        return events;
      }
      if (type === 'response.output_item.done' && item?.type === 'reasoning') {
        const itemId = typeof item.id === 'string' && item.id ? item.id : undefined;
        const added = itemId ? addedReasoningByItemId.get(itemId) : undefined;
        if (itemId) addedReasoningByItemId.delete(itemId);
        const encrypted = (typeof item.encrypted_content === 'string' && item.encrypted_content
          ? item.encrypted_content
          : undefined) ?? added?.encrypted;
        let streamedText = '';
        if (itemId && reasoningDeltaByItemId.has(itemId)) {
          streamedText = reasoningDeltaByItemId.get(itemId) ?? '';
          reasoningDeltaByItemId.delete(itemId);
        } else if (unnamedReasoningDelta) {
          streamedText = unnamedReasoningDelta;
          unnamedReasoningDelta = '';
        }
        const summaryParts: string[] = [];
        if (Array.isArray(item.summary)) {
          for (const rawSummary of item.summary) {
            const s = asRecord(rawSummary);
            if (typeof s?.text === 'string' && s.text) {
              summaryParts.push(s.text);
            }
          }
        }
        const summaryText = summaryParts.join('');
        let blockText = streamedText;
        if (!streamedText && summaryText) {
          blockText = summaryText;
          acc.thinking += summaryText;
          events.push({ type: 'thinking_delta', thinking: summaryText });
        }
        const openaiOpts = (itemId || encrypted)
          ? {
              openai: {
                ...(itemId ? { itemId } : {}),
                ...(encrypted ? { reasoningEncryptedContent: encrypted } : {}),
              },
            }
          : undefined;
        if (blockText || openaiOpts) {
          acc.thinkingBlocks ??= [];
          acc.thinkingBlocks.push({
            type: 'thinking',
            thinking: blockText,
            ...(openaiOpts ? { providerOptions: openaiOpts } : {}),
          });
          if (openaiOpts) {
            acc.thinkingOptions = openaiOpts;
          }
        }
        return events;
      }
      if (type === 'response.output_item.added' && item?.type === 'function_call') {
        const callId = typeof item.call_id === 'string' && item.call_id ? item.call_id : undefined;
        const itemId = typeof item.id === 'string' && item.id ? item.id : undefined;
        const id = callId ?? itemId ?? `call_${randomUUID()}`;
        if (itemId) callByItemId.set(itemId, id);
        acc.toolCalls.set(id, {
          id,
          name: typeof item.name === 'string' ? item.name : '',
          rawArgs: serializeRawToolArgs(item.arguments ?? ''),
        });
        return events;
      }
      if (type === 'response.function_call_arguments.delta') {
        const itemId = typeof payload.item_id === 'string' ? payload.item_id : undefined;
        const callId = typeof payload.call_id === 'string' ? payload.call_id : undefined;
        const id = (itemId ? callByItemId.get(itemId) : undefined) ?? callId ?? itemId;
        const entry = id ? acc.toolCalls.get(id) : undefined;
        if (entry && id && typeof payload.delta === 'string') {
          if (!sawArgDelta.has(id)) {
            sawArgDelta.add(id);
            const trimmed = entry.rawArgs.trim();
            if (!trimmed || trimmed === '{}') {
              entry.rawArgs = payload.delta;
            } else {
              entry.rawArgs += payload.delta;
            }
          } else {
            entry.rawArgs += payload.delta;
          }
        }
        return events;
      }
      if (type === 'response.function_call_arguments.done') {
        const itemId = typeof payload.item_id === 'string' ? payload.item_id : undefined;
        const callId = typeof payload.call_id === 'string' ? payload.call_id : undefined;
        const id = (itemId ? callByItemId.get(itemId) : undefined) ?? callId ?? itemId;
        if (id) {
          let entry = acc.toolCalls.get(id);
          if (!entry) {
            entry = { id, name: typeof payload.name === 'string' ? payload.name : '', rawArgs: '' };
            acc.toolCalls.set(id, entry);
          }
          if (typeof payload.name === 'string' && payload.name && !entry.name) {
            entry.name = payload.name;
          }
          if ((!sawArgDelta.has(id) || !entry.rawArgs.trim()) && payload.arguments !== undefined) {
            const doneArgs = serializeRawToolArgs(payload.arguments);
            if (doneArgs.trim()) entry.rawArgs = doneArgs;
          }
        }
        return events;
      }
      if (type === 'response.output_item.done' && item?.type === 'function_call') {
        const itemId = typeof item.id === 'string' && item.id ? item.id : undefined;
        const callId = typeof item.call_id === 'string' && item.call_id ? item.call_id : undefined;
        const id = (itemId ? callByItemId.get(itemId) : undefined) ?? callId ?? itemId ?? `call_${randomUUID()}`;
        if (itemId && !callByItemId.has(itemId)) callByItemId.set(itemId, id);
        let entry = acc.toolCalls.get(id);
        if (!entry) {
          entry = { id, name: typeof item.name === 'string' ? item.name : '', rawArgs: '' };
          acc.toolCalls.set(id, entry);
        }
        if (typeof item.name === 'string' && item.name && !entry.name) {
          entry.name = item.name;
        }
        if ((!sawArgDelta.has(id) || !entry.rawArgs.trim()) && item.arguments !== undefined) {
          const doneArgs = serializeRawToolArgs(item.arguments);
          if (doneArgs.trim()) entry.rawArgs = doneArgs;
        }
        return events;
      }

      const response = asRecord(payload.response);
      if ((type === 'response.completed' || type === 'response.incomplete') && response) {
        const u = asRecord(response.usage);
        if (u) {
          const inputTokens = typeof u.input_tokens === 'number' ? u.input_tokens : undefined;
          const outputTokens = typeof u.output_tokens === 'number' ? u.output_tokens : undefined;
          const inputDetails = asRecord(u.input_tokens_details);
          const outputDetails = asRecord(u.output_tokens_details);
          const cachedTokens = typeof inputDetails?.cached_tokens === 'number' ? inputDetails.cached_tokens : undefined;
          const reasoningTokens = typeof outputDetails?.reasoning_tokens === 'number'
            ? outputDetails.reasoning_tokens
            : undefined;
          const totalTokens = typeof u.total_tokens === 'number' ? u.total_tokens : undefined;

          if (inputTokens !== undefined) acc.reported.input = true;
          if (outputTokens !== undefined) acc.reported.output = true;
          if (cachedTokens !== undefined) acc.reported.cacheRead = true;
          acc.usage = {
            ...acc.usage,
            input: inputTokens ?? 0,
            output: outputTokens ?? 0,
            cacheRead: cachedTokens ?? 0,
            cacheWrite: 0,
            ...(reasoningTokens !== undefined ? { reasoning: reasoningTokens } : {}),
            totalTokens: totalTokens ?? ((inputTokens ?? 0) + (outputTokens ?? 0)),
          };
        }
        const incompleteDetails = asRecord(response.incomplete_details);
        if (type === 'response.incomplete' || response.status === 'incomplete') {
          acc.rawFinishReason = incompleteDetails?.reason === 'content_filter' ? 'content_filter' : 'incomplete';
        } else if (typeof response.status === 'string' && response.status) {
          acc.rawFinishReason = response.status;
        }
      }
      return events;
    },
    finish() {
      if (acc.thinkingBlocks && acc.thinkingBlocks.length > 0) {
        for (const leftover of reasoningDeltaByItemId.values()) {
          if (leftover) acc.thinkingBlocks.push({ type: 'thinking', thinking: leftover });
        }
        if (unnamedReasoningDelta) {
          acc.thinkingBlocks.push({ type: 'thinking', thinking: unnamedReasoningDelta });
        }
        reasoningDeltaByItemId.clear();
        unnamedReasoningDelta = '';
      }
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
        message: finalizeAssistantMessage('openai-responses', ctx, acc),
      };
    },
  };
}

export function decodeOpenAiResponsesNonStreamingFrames(payload: unknown, headers?: Headers): readonly unknown[] {
  const raw = asRecord(payload);
  const output = Array.isArray(raw?.output) ? raw.output : undefined;
  const rec = assertNonStreamingEnvelope(
    'openai-responses',
    payload,
    Boolean(output && output.length > 0),
    Boolean(output),
    headers,
  );
  const frames: Record<string, unknown>[] = [];
  const items = Array.isArray(rec.output) ? rec.output : [];
  for (const rawItem of items) {
    const item = asRecord(rawItem);
    if (!item) continue;
    if (item.type === 'reasoning') {
      const summary = Array.isArray(item.summary) ? item.summary : [];
      for (const rawSummary of summary) {
        const s = asRecord(rawSummary);
        if (typeof s?.text === 'string' && s.text) {
          frames.push({
            type: 'response.reasoning_summary_text.delta',
            ...(typeof item.id === 'string' && item.id ? { item_id: item.id } : {}),
            delta: s.text,
          });
        }
      }
      frames.push({ type: 'response.output_item.done', item });
    } else if (item.type === 'message') {
      const content = Array.isArray(item.content) ? item.content : [];
      for (const rawPart of content) {
        const c = asRecord(rawPart);
        if (!c) continue;
        if (c.type === 'output_text' && typeof c.text === 'string' && c.text) {
          frames.push({ type: 'response.output_text.delta', delta: c.text });
        } else if (c.type === 'refusal' && typeof c.refusal === 'string' && c.refusal) {
          frames.push({ type: 'response.refusal.delta', delta: c.refusal });
        }
      }
    } else if (item.type === 'function_call') {
      frames.push({ type: 'response.output_item.done', item });
    }
  }
  const doneType = rec.status === 'incomplete' ? 'response.incomplete' : 'response.completed';
  frames.push({ type: doneType, response: rec });
  return frames;
}
