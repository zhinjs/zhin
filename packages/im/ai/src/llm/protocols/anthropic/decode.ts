import { randomUUID } from "node:crypto";
import { ProviderProtocolError } from "../../../providers/errors.js";
import { parseLenientJsonObject } from "../../bridge/lenient-json.js";
import { streamPartError } from "../../bridge/stream-error.js";
import type { AssistantStreamEvent } from "../../llm-api-runtime.js";
import type { ThinkingContentBlock } from "../../types/content-block.js";
import {
  asRecord,
  assertNonStreamingEnvelope,
  createAccumulator,
  finalizeAssistantMessage,
  parseToolArgs,
  serializeRawToolArgs,
} from "../shared.js";
import type { ProtocolDecoderContext, ProtocolDecoderSession } from "../types.js";

interface BlockEntry {
  kind: 'text' | 'thinking' | 'redacted_thinking' | 'tool_use' | 'synthetic_tool';
  id?: string;
  thinkingBlock?: ThinkingContentBlock;
  signature?: string;
  hasInputDelta?: boolean;
  rawArgs?: string;
  initialArgs?: string;
  explicitEmptyInput?: boolean;
  stopped?: boolean;
}

export function createAnthropicDecoderSession(ctx: ProtocolDecoderContext): ProtocolDecoderSession {
  const acc = createAccumulator();
  const blockByIndex = new Map<number, BlockEntry>();
  const syntheticToolName = ctx.encoded.syntheticToolName;
  let baseInputTokens = 0;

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
            const explicitEmptyInput = cbInput !== undefined && Object.keys(cbInput).length === 0;
            blockByIndex.set(idx, {
              kind: 'synthetic_tool',
              rawArgs: '',
              initialArgs,
              explicitEmptyInput,
              hasInputDelta: false,
              stopped: false,
            });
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
          if (typeof cb?.text === 'string' && cb.text) {
            acc.text += cb.text;
            if (!syntheticToolName) {
              events.push({ type: 'text_delta', text: cb.text });
            }
          }
        }
        return events;
      }

      if (type === 'content_block_delta') {
        const idx = typeof payload.index === 'number' ? payload.index : 0;
        const d = asRecord(payload.delta);
        if (!d) return events;
        if (d.type === 'text_delta' && typeof d.text === 'string') {
          if (d.text) {
            acc.text += d.text;
            // Suppress premature text_delta events while synthetic structured output tool mode is active;
            // finish() emits the text only if a fallback or refusal path applies.
            if (!syntheticToolName) {
              events.push({ type: 'text_delta', text: d.text });
            }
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
            if (!info.hasInputDelta) {
              info.rawArgs = d.partial_json;
              info.hasInputDelta = true;
            } else {
              info.rawArgs = (info.rawArgs ?? '') + d.partial_json;
            }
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

      if (type === 'content_block_stop') {
        const idx = typeof payload.index === 'number' ? payload.index : 0;
        const info = blockByIndex.get(idx);
        if (info) {
          info.stopped = true;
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
        const syntheticBlocks = [...blockByIndex.values()].filter((entry) => entry.kind === 'synthetic_tool');
        if (syntheticBlocks.length > 0) {
          let resolvedJsonText = '';
          for (const entry of syntheticBlocks) {
            const trimmedDelta = entry.rawArgs?.trim() ?? '';
            let rawJson: string | undefined;
            if (trimmedDelta) {
              rawJson = entry.rawArgs;
            } else if (entry.initialArgs) {
              rawJson = entry.initialArgs;
            } else if (entry.stopped && entry.explicitEmptyInput && !entry.rawArgs) {
              rawJson = '{}';
            }
            if (!rawJson) {
              throw new ProviderProtocolError('invalid-response', 'Model did not produce the requested structured output');
            }
            const { args, inputError } = parseToolArgs(rawJson);
            if (inputError) {
              throw new ProviderProtocolError('invalid-response', 'Model did not produce the requested structured output');
            }
            resolvedJsonText = JSON.stringify(args);
          }
          acc.text = resolvedJsonText;
          events.push({ type: 'text_delta', text: resolvedJsonText });
          if (acc.toolCalls.size === 0 && acc.rawFinishReason === 'tool_use') {
            acc.rawFinishReason = 'end_turn';
          }
        } else {
          const isRefusalOrError = acc.rawFinishReason === 'refusal'
            || acc.rawFinishReason === 'error'
            || Boolean(acc.refusal.trim());
          const miniMaxJson = ctx.endpoint.family === 'minimax' && acc.toolCalls.size === 0
            ? parseLenientJsonObject(acc.text)
            : undefined;
          if (miniMaxJson !== undefined) {
            const jsonText = JSON.stringify(miniMaxJson);
            acc.text = jsonText;
            events.push({ type: 'text_delta', text: jsonText });
          } else if (isRefusalOrError || acc.toolCalls.size > 0) {
            if (acc.text) {
              events.push({ type: 'text_delta', text: acc.text });
            }
          } else {
            throw new ProviderProtocolError('invalid-response', 'Model did not produce the requested structured output');
          }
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

export function decodeAnthropicNonStreamingFrames(payload: unknown, headers?: Headers): readonly unknown[] {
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
        content_block: {
          type: 'tool_use',
          id: block.id,
          name: block.name,
          ...(block.input !== undefined ? { input: {} } : {}),
        },
      });
      if (block.input !== undefined) {
        frames.push({
          type: 'content_block_delta',
          index,
          delta: { type: 'input_json_delta', partial_json: serializeRawToolArgs(block.input) },
        });
      }
      frames.push({
        type: 'content_block_stop',
        index,
      });
    }
  });
  frames.push({
    type: 'message_delta',
    delta: { ...(typeof rec.stop_reason === 'string' ? { stop_reason: rec.stop_reason } : {}) },
  });
  return frames;
}
