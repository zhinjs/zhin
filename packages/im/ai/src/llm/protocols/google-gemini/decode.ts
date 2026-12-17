import { randomUUID } from "node:crypto";
import { streamPartError } from "../../bridge/stream-error.js";
import type { AssistantStreamEvent } from "../../llm-api-runtime.js";
import {
  asRecord,
  assertNonStreamingEnvelope,
  createAccumulator,
  finalizeAssistantMessage,
} from "../shared.js";
import type { ProtocolDecoderContext, ProtocolDecoderSession } from "../types.js";

export function createGoogleDecoderSession(ctx: ProtocolDecoderContext): ProtocolDecoderSession {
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

export function decodeGoogleNonStreamingFrames(payload: unknown, headers?: Headers): readonly unknown[] {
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
