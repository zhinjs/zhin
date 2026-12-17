import { getLogger } from '@zhin.js/logger';
import { inspect } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  anthropicDriver,
  createProtocolDriverRegistry,
  getProtocolDriver,
  googleGeminiDriver,
  listProtocolDrivers,
  NormalizedProviderError,
  openAiChatDriver,
  openAiResponsesDriver,
  registerProtocolDriver,
  resolveNativeProtocol,
  ZHIN_STRUCTURED_OUTPUT_TOOL,
} from '../../src/llm/protocols/index.js';
import { NativeLlmHttpError } from '../../src/llm/native/types.js';
import { generateViaNativeLlm, streamViaNativeLlm } from '../../src/llm/native/native-stream.js';
import { classifyProviderError } from '../../src/llm/provider-resilience.js';
import { modelFallbackFailure } from '../../src/llm/model-fallback.js';
import { ProviderResponseError } from '../../src/llm/provider-error-facts.js';
import { createUserMessage, EMPTY_TOKEN_USAGE, type AssistantMessage } from '../../src/llm/types/agent-message.js';
import type { AssistantStreamEvent } from '../../src/llm/llm-api-runtime.js';
import type { Model } from '../../src/llm/types/model.js';
import { RUNTIME_CONTEXT_MARKER } from '../../src/llm/types/runtime-context.js';
import { anthropicProvider, googleProvider } from '../../src/providers/api-key.js';
import { antigravityProvider } from '../../src/providers/antigravity.js';
import { ProviderProtocolError } from '../../src/providers/errors.js';
import { codexProvider } from '../../src/providers/subscriptions.js';
import { defineProvider } from '../../src/provider/driver.js';
import { fixedServiceSchema, sdkProfileSchema } from '../../src/providers/schema.js';
import { sdkExecution } from '../../src/providers/sdk-execution.js';
import { callContext, driverFixture, prompt } from '../providers/fixtures.js';

function sseResponse(chunks: readonly string[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

function baseModel(overrides: Partial<Model> = {}): Model {
  return {
    id: 'demo-model',
    name: 'demo-model',
    api: 'ai-sdk',
    provider: 'demo',
    sdk: 'openai',
    baseUrl: 'https://api.example.test/v1',
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: 4096,
    ...overrides,
  };
}

async function collectStream(input: Parameters<typeof streamViaNativeLlm>[0]): Promise<{
  events: AssistantStreamEvent[];
  message: AssistantMessage;
}> {
  const events: AssistantStreamEvent[] = [];
  let message: AssistantMessage | undefined;
  for await (const event of streamViaNativeLlm(input)) {
    events.push(event);
    if (event.type === 'done' && event.message) message = event.message;
  }
  if (!message) throw new Error('Expected done event with message');
  return { events, message };
}

function stripTimestamp(msg: AssistantMessage): Omit<AssistantMessage, 'timestamp'> {
  const { timestamp: _ts, ...rest } = msg;
  return rest;
}

describe('Pluggable 4-protocol LLM drivers & registry', () => {
  it('registers and resolves all 4 default protocol drivers and supports isolated/restorable registration', () => {
    expect(getProtocolDriver('openai-chat')).toBe(openAiChatDriver);
    expect(getProtocolDriver('openai-responses')).toBe(openAiResponsesDriver);
    expect(getProtocolDriver('anthropic')).toBe(anthropicDriver);
    expect(getProtocolDriver('google')).toBe(googleGeminiDriver);
    expect(listProtocolDrivers().map((d) => d.protocol).sort()).toEqual([
      'anthropic',
      'google',
      'openai-chat',
      'openai-responses',
    ]);

    expect(resolveNativeProtocol('openai')).toBe('openai-chat');
    expect(resolveNativeProtocol('openai', 'responses')).toBe('openai-responses');
    expect(resolveNativeProtocol('deepseek')).toBe('openai-chat');
    expect(resolveNativeProtocol('openai-compatible')).toBe('openai-chat');
    expect(resolveNativeProtocol('anthropic')).toBe('anthropic');
    expect(resolveNativeProtocol('minimax')).toBe('anthropic');
    expect(resolveNativeProtocol('google')).toBe('google');

    const isolated = createProtocolDriverRegistry([openAiChatDriver]);
    expect(() => isolated.get('anthropic')).toThrow(/No LLM protocol driver registered/);

    const customDriver = {
      ...openAiChatDriver,
      encodeRequest: vi.fn(openAiChatDriver.encodeRequest),
    };
    const restore = registerProtocolDriver(customDriver);
    try {
      expect(getProtocolDriver('openai-chat')).toBe(customDriver);
    } finally {
      restore();
    }
    expect(getProtocolDriver('openai-chat')).toBe(openAiChatDriver);
  });

  describe('Streaming vs non-streaming parity through unified ProtocolDecoderSession', () => {
    it('openai-chat produces identical content, reasoning tokens, cache usage, and toolCalls', async () => {
      const sseChunks = [
        'data: {"choices":[{"delta":{"reasoning_content":"step 1"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"Working"}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"lookup","arguments":"{\\"city\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"Shanghai\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
        'data: {"usage":{"prompt_tokens":40,"completion_tokens":12,"total_tokens":52,"prompt_tokens_details":{"cached_tokens":16},"completion_tokens_details":{"reasoning_tokens":5}}}\n\n',
        'data: [DONE]\n\n',
      ];
      const nonStreamJson = {
        choices: [{
          index: 0,
          message: {
            role: 'assistant',
            reasoning_content: 'step 1',
            content: 'Working',
            tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{"city":"Shanghai"}' } }],
          },
          finish_reason: 'tool_calls',
        }],
        usage: {
          prompt_tokens: 40,
          completion_tokens: 12,
          total_tokens: 52,
          prompt_tokens_details: { cached_tokens: 16 },
          completion_tokens_details: { reasoning_tokens: 5 },
        },
      };

      const model = baseModel({ sdk: 'openai', id: 'gpt-5' });
      const context = { systemPrompt: 'sys', messages: [createUserMessage('go')] };

      const { message: streamed } = await collectStream({
        endpoint: { family: 'openai', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', token: 'sk', fetch: async () => sseResponse(sseChunks) },
        model,
        context,
      });
      const nonStreamed = await generateViaNativeLlm({
        endpoint: { family: 'openai', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', token: 'sk', fetch: async () => Response.json(nonStreamJson) },
        model,
        context,
      });

      expect(stripTimestamp(nonStreamed)).toEqual(stripTimestamp(streamed));
      expect(nonStreamed.usage).toMatchObject({
        input: 40,
        output: 12,
        cacheRead: 16,
        reasoning: 5,
        totalTokens: 52,
        reported: { input: true, output: true, cacheRead: true, reasoning: true },
      });
    });

    it('openai-responses produces identical encrypted reasoning, reasoning tokens, and function calls', async () => {
      const sseChunks = [
        'event: response.reasoning_summary_text.delta\ndata: {"type":"response.reasoning_summary_text.delta","delta":"ponder"}\n\n',
        'event: response.output_item.done\ndata: {"type":"response.output_item.done","item":{"type":"reasoning","id":"rs_9","encrypted_content":"enc-opaque"}}\n\n',
        'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Checking"}\n\n',
        'event: response.output_item.added\ndata: {"type":"response.output_item.added","item":{"type":"function_call","id":"fc_9","call_id":"call_9","name":"ping","arguments":""}}\n\n',
        'event: response.function_call_arguments.delta\ndata: {"type":"response.function_call_arguments.delta","item_id":"fc_9","delta":"{\\"x\\":7}"}\n\n',
        'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":30,"output_tokens":9,"total_tokens":39,"input_tokens_details":{"cached_tokens":10},"output_tokens_details":{"reasoning_tokens":4}}}}\n\n',
      ];
      const nonStreamJson = {
        status: 'completed',
        output: [
          { type: 'reasoning', id: 'rs_9', encrypted_content: 'enc-opaque', summary: [{ type: 'summary_text', text: 'ponder' }] },
          { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Checking' }] },
          { type: 'function_call', id: 'fc_9', call_id: 'call_9', name: 'ping', arguments: '{"x":7}' },
        ],
        usage: {
          input_tokens: 30,
          output_tokens: 9,
          total_tokens: 39,
          input_tokens_details: { cached_tokens: 10 },
          output_tokens_details: { reasoning_tokens: 4 },
        },
      };

      const model = baseModel({ sdk: 'openai', id: 'gpt-5', api: 'ai-sdk' });
      const context = { systemPrompt: 'sys', messages: [createUserMessage('go')] };

      const { message: streamed } = await collectStream({
        endpoint: { family: 'openai', api: 'responses', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', token: 'sk', providerOptions: { openai: { store: false } }, fetch: async () => sseResponse(sseChunks) },
        model,
        context,
      });
      const nonStreamed = await generateViaNativeLlm({
        endpoint: { family: 'openai', api: 'responses', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', token: 'sk', providerOptions: { openai: { store: false } }, fetch: async () => Response.json(nonStreamJson) },
        model,
        context,
      });

      expect(stripTimestamp(nonStreamed)).toEqual(stripTimestamp(streamed));
      expect(nonStreamed.usage).toMatchObject({
        input: 30,
        output: 9,
        cacheRead: 10,
        reasoning: 4,
        totalTokens: 39,
        reported: { input: true, output: true, cacheRead: true, reasoning: true },
      });
    });

    it('anthropic produces identical multi-block thinking signatures, tool_use, and cache usage', async () => {
      const sseChunks = [
        'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":15,"cache_read_input_tokens":10,"cache_creation_input_tokens":5,"output_tokens":1}}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"thought-a"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig-a"}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Checking"}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"toolu_1","name":"lookup","input":{}}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"q\\":\\"zhin\\"}"}}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":11}}\n\n',
      ];
      const nonStreamJson = {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-4-5',
        content: [
          { type: 'thinking', thinking: 'thought-a', signature: 'sig-a' },
          { type: 'text', text: 'Checking' },
          { type: 'tool_use', id: 'toolu_1', name: 'lookup', input: { q: 'zhin' } },
        ],
        stop_reason: 'tool_use',
        usage: { input_tokens: 15, output_tokens: 11, cache_read_input_tokens: 10, cache_creation_input_tokens: 5 },
      };

      const model = baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5' });
      const context = { systemPrompt: 'sys', messages: [createUserMessage('go')] };

      const { message: streamed } = await collectStream({
        endpoint: { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', token: 'sk', fetch: async () => sseResponse(sseChunks) },
        model,
        context,
      });
      const nonStreamed = await generateViaNativeLlm({
        endpoint: { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', token: 'sk', fetch: async () => Response.json(nonStreamJson) },
        model,
        context,
      });

      expect(stripTimestamp(nonStreamed)).toEqual(stripTimestamp(streamed));
    });

    it('google produces identical thoughtSignature, reasoning tokens, and functionCall across stream and JSON', async () => {
      const chunk = {
        candidates: [{
          content: {
            role: 'model',
            parts: [
              { thought: true, text: 'plan', thoughtSignature: 'ts-thought' },
              { text: 'Answer', thoughtSignature: 'ts-text' },
              { functionCall: { id: 'fc_g1', name: 'lookup', args: { q: 'zhin' } }, thoughtSignature: 'ts-call' },
            ],
          },
          finishReason: 'STOP',
        }],
        usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 6, thoughtsTokenCount: 3, cachedContentTokenCount: 8, totalTokenCount: 29 },
      };

      const model = baseModel({ sdk: 'google', id: 'gemini-2.5-flash' });
      const context = { systemPrompt: 'sys', messages: [createUserMessage('go')] };

      const { message: streamed } = await collectStream({
        endpoint: { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', token: 'AIza', fetch: async () => sseResponse([`data: ${JSON.stringify(chunk)}\n\n`]) },
        model,
        context,
      });
      const nonStreamed = await generateViaNativeLlm({
        endpoint: { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', token: 'AIza', fetch: async () => Response.json(chunk) },
        model,
        context,
      });

      expect(stripTimestamp(nonStreamed)).toEqual(stripTimestamp(streamed));
      expect(nonStreamed.usage).toMatchObject({
        input: 20,
        output: 9,
        cacheRead: 8,
        reasoning: 3,
        totalTokens: 29,
        reported: { input: true, output: true, cacheRead: true, reasoning: true },
      });
    });

    it('enforces firstChunkMs consistently on generateViaNativeLlm SSE fallback as well as streamViaNativeLlm', async () => {
      const stalledStreamFetch: typeof globalThis.fetch = async () => new Response(
        new ReadableStream<Uint8Array>({ start() { /* never enqueues */ } }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
      const model = baseModel({ sdk: 'openai', streamTimeout: { firstChunkMs: 25, chunkMs: 500 } });
      await expect(generateViaNativeLlm({
        endpoint: { family: 'openai', modelId: 'gpt-4o', baseUrl: 'https://api.openai.com/v1', token: 'sk', fetch: stalledStreamFetch },
        model,
        context: { systemPrompt: '', messages: [createUserMessage('hi')] },
      })).rejects.toMatchObject({ name: 'TimeoutError' });
    });
  });

  describe('Anthropic synthetic_tool structured output', () => {
    const schema = {
      type: 'object',
      properties: { verdict: { type: 'string' }, score: { type: 'number' } },
      required: ['verdict', 'score'],
      additionalProperties: false,
    };

    it('injects zhin_structured_output with forced tool_choice and transparently unwraps in both stream and non-stream', async () => {
      const encoded = anthropicDriver.encodeRequest({
        endpoint: { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', fetch: globalThis.fetch },
        model: baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5' }),
        context: { systemPrompt: 'Judge carefully.', messages: [createUserMessage('check')] },
        options: { outputSchema: schema },
        stream: true,
      });

      expect(encoded.promptStructured).toBe(false);
      expect(encoded.syntheticToolName).toBe(ZHIN_STRUCTURED_OUTPUT_TOOL);
      expect(encoded.body.tools).toEqual([
        expect.objectContaining({ name: ZHIN_STRUCTURED_OUTPUT_TOOL, input_schema: schema }),
      ]);
      expect(encoded.body.tool_choice).toEqual({ type: 'tool', name: ZHIN_STRUCTURED_OUTPUT_TOOL });
      expect(encoded.observation.tools).toEqual([]);
      expect(encoded.observation.outputSchema).toEqual(schema);

      const sseChunks = [
        'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12,"output_tokens":1}}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Ignored preamble"}}\n\n',
        `event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_s1","name":"${ZHIN_STRUCTURED_OUTPUT_TOOL}","input":{}}}\n\n`,
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"verdict\\":\\"ok\\","}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\\"score\\":1}"}}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":8}}\n\n',
      ];
      const nonStreamJson = {
        id: 'msg_s1',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-4-5',
        content: [
          { type: 'text', text: 'Ignored preamble' },
          { type: 'tool_use', id: 'toolu_s1', name: ZHIN_STRUCTURED_OUTPUT_TOOL, input: { verdict: 'ok', score: 1 } },
        ],
        stop_reason: 'tool_use',
        usage: { input_tokens: 12, output_tokens: 8 },
      };

      const model = baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5' });
      const context = { systemPrompt: 'Judge carefully.', messages: [createUserMessage('check')] };

      const { events, message: streamed } = await collectStream({
        endpoint: { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', token: 'sk', fetch: async () => sseResponse(sseChunks) },
        model,
        context,
        options: { outputSchema: schema },
      });
      const onTextDelta = vi.fn();
      const nonStreamed = await generateViaNativeLlm({
        endpoint: { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', token: 'sk', fetch: async () => Response.json(nonStreamJson) },
        model,
        context,
        options: { outputSchema: schema, onTextDelta },
      });

      expect(events.filter((e) => e.type === 'toolcall_delta')).toEqual([]);
      expect(events.filter((e) => e.type === 'text_delta').map((e) => e.text)).toEqual(['{"verdict":"ok","score":1}']);
      expect(onTextDelta).toHaveBeenCalledWith('{"verdict":"ok","score":1}');
      expect(streamed.stopReason).toBe('stop');
      expect(streamed.content).toEqual([{ type: 'text', text: '{"verdict":"ok","score":1}' }]);
      expect(stripTimestamp(nonStreamed)).toEqual(stripTimestamp(streamed));
    });

    it('falls back to prompt-mode instructions when extended thinking is enabled on Anthropic', async () => {
      const encoded = anthropicDriver.encodeRequest({
        endpoint: { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', fetch: globalThis.fetch },
        model: baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5', reasoning: true }),
        context: { systemPrompt: 'Think carefully.', messages: [createUserMessage('check')] },
        options: { outputSchema: schema, thinkingLevel: 'medium', maxTokens: 8192 },
        stream: false,
      });

      expect(encoded.promptStructured).toBe(true);
      expect(encoded.syntheticToolName).toBeUndefined();
      expect(encoded.body.thinking).toEqual({ type: 'enabled', budget_tokens: 4096 });
      expect(encoded.body.tools).toBeUndefined();
      expect(encoded.body.tool_choice).toBeUndefined();
      const systemText = Array.isArray(encoded.body.system)
        ? (encoded.body.system as Array<{ text?: string }>).map((b) => b.text ?? '').join('\n')
        : String(encoded.body.system ?? '');
      expect(systemText).toContain(JSON.stringify(schema));

      const msg = await generateViaNativeLlm({
        endpoint: {
          family: 'anthropic',
          modelId: 'claude-sonnet-4-5',
          baseUrl: 'https://api.anthropic.com/v1',
          token: 'sk',
          fetch: async () => Response.json({
            id: 'msg_think',
            type: 'message',
            role: 'assistant',
            model: 'claude-sonnet-4-5',
            content: [
              { type: 'thinking', thinking: 'weighing options', signature: 'sig-t' },
              { type: 'text', text: '```json\n{"verdict":"ok","score":2}\n```' },
            ],
            stop_reason: 'end_turn',
            usage: { input_tokens: 20, output_tokens: 15 },
          }),
        },
        model: baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5', reasoning: true }),
        context: { systemPrompt: 'Think carefully.', messages: [createUserMessage('check')] },
        options: { outputSchema: schema, thinkingLevel: 'medium', maxTokens: 8192 },
      });

      expect(msg.stopReason).toBe('stop');
      expect(msg.content).toEqual([
        { type: 'thinking', thinking: 'weighing options', providerOptions: { anthropic: { signature: 'sig-t' } } },
        { type: 'text', text: '{"verdict":"ok","score":2}' },
      ]);
    });
  });

  describe('Structured WireHook execution without stream re-encoding', () => {
    it('runs transformRequest and unwrapPayload natively for both streaming and non-streaming without Request.clone()', async () => {
      const seenUrls: string[] = [];
      const seenHeaders: Record<string, string>[] = [];
      const seenBodies: unknown[] = [];

      const hook = {
        transformRequest(ctx: { url: string; headers: Record<string, string>; body: Record<string, unknown>; stream: boolean }) {
          ctx.url = `${ctx.url.replace(/\/models\/.*$/, '')}/v1internal:${ctx.stream ? 'stream' : 'unary'}`;
          ctx.headers['x-wire-hook'] = 'applied';
          ctx.body = { wrapped: true, stream: ctx.stream, inner: ctx.body };
        },
        unwrapPayload(raw: unknown) {
          return (raw as { envelope: unknown }).envelope;
        },
      };

      const streamingFetch: typeof globalThis.fetch = async (url, init) => {
        seenUrls.push(String(url));
        seenHeaders.push(Object.fromEntries(new Headers(init?.headers).entries()));
        seenBodies.push(JSON.parse(String(init?.body)));
        return sseResponse([
          `data: ${JSON.stringify({ envelope: { candidates: [{ content: { parts: [{ text: 'hello' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 1, totalTokenCount: 5 } } })}\n\n`,
        ]);
      };

      const nonStreamFetch: typeof globalThis.fetch = async (url, init) => {
        seenUrls.push(String(url));
        seenHeaders.push(Object.fromEntries(new Headers(init?.headers).entries()));
        seenBodies.push(JSON.parse(String(init?.body)));
        return Response.json({
          envelope: { candidates: [{ content: { parts: [{ text: 'hello' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 1, totalTokenCount: 5 } },
        });
      };

      const model = baseModel({ sdk: 'google', id: 'gemini-local' });
      const context = { systemPrompt: 'sys', messages: [createUserMessage('hi')] };

      const { message: streamed } = await collectStream({
        endpoint: { family: 'google', modelId: 'gemini-local', baseUrl: 'https://proxy.example', token: 'tok', wireHook: hook, fetch: streamingFetch },
        model,
        context,
      });
      const nonStreamed = await generateViaNativeLlm({
        endpoint: { family: 'google', modelId: 'gemini-local', baseUrl: 'https://proxy.example', token: 'tok', wireHook: hook, fetch: nonStreamFetch },
        model,
        context,
      });

      expect(seenUrls).toEqual([
        'https://proxy.example/v1internal:stream',
        'https://proxy.example/v1internal:unary',
      ]);
      expect(seenHeaders[0]?.['x-wire-hook']).toBe('applied');
      expect(seenHeaders[1]?.['x-wire-hook']).toBe('applied');
      expect(seenBodies[0]).toMatchObject({ wrapped: true, stream: true, inner: { contents: expect.any(Array) } });
      expect(seenBodies[1]).toMatchObject({ wrapped: true, stream: false, inner: { contents: expect.any(Array) } });
      expect(stripTimestamp(nonStreamed)).toEqual(stripTimestamp(streamed));
    });

    it('runs Anthropic outputSchema, Codex, and Antigravity through the native engine by default while keeping explicit contextCache working', async () => {
      // Anthropic + outputSchema via native engine (does not invoke AI SDK streamText)
      const anthropicRequests: unknown[] = [];
      const antFixture = driverFixture({
        definition: anthropicProvider,
        model: { id: 'claude-3-7-sonnet', kinds: ['language'], protocol: 'anthropic-messages' },
        parameters: { maxRetries: 0 },
        fetch: async (url, init) => {
          anthropicRequests.push(await new Request(url, init).json());
          return Response.json({
            id: 'msg_a',
            type: 'message',
            role: 'assistant',
            model: 'claude-3-7-sonnet',
            content: [{ type: 'tool_use', id: 'toolu_1', name: ZHIN_STRUCTURED_OUTPUT_TOOL, input: { ok: true } }],
            stop_reason: 'tool_use',
            usage: { input_tokens: 5, output_tokens: 2 },
          });
        },
      });
      const antClient = await antFixture.runtime.openOperation({ context: callContext });
      const antRes = await antClient.generate({
        request: { context: prompt, options: { outputSchema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } } },
      });
      expect(antRes.content).toEqual([{ type: 'text', text: '{"ok":true}' }]);
      expect(anthropicRequests[0]).toMatchObject({
        tool_choice: { type: 'tool', name: ZHIN_STRUCTURED_OUTPUT_TOOL },
      });
      await antClient.close();

      // Antigravity via native WireHook without TransformStream overhead
      const agFixture = driverFixture({
        definition: antigravityProvider,
        model: { id: 'gemini-local', kinds: ['language'], protocol: 'antigravity-generate-content' },
        parameters: { maxRetries: 0 },
        grant: { token: 'oauth', headers: {}, revision: '1', metadata: { projectId: 'proj-1' } },
        fetch: async () => Response.json({
          response: { candidates: [{ content: { role: 'model', parts: [{ text: 'native-ag' }] }, finishReason: 'STOP' }] },
        }),
      });
      const agClient = await agFixture.runtime.openOperation({ context: callContext });
      expect((await agClient.generate({ request: { context: prompt } })).content).toEqual([{ type: 'text', text: 'native-ag' }]);
      await agClient.close();

      // Codex via native WireHook without Request.clone()
      const codexRequests: unknown[] = [];
      const codexFixture = driverFixture({
        definition: codexProvider,
        model: { id: 'codex-local', kinds: ['language'], protocol: 'codex-responses', streaming: true },
        parameters: { maxRetries: 0 },
        fetch: async (url, init) => {
          codexRequests.push(await new Request(url, init).json());
          return sseResponse([
            'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"native-codex"}\n\n',
            'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":2,"output_tokens":1,"total_tokens":3}}}\n\n',
          ]);
        },
      });
      const codexClient = await codexFixture.runtime.openOperation({ context: callContext });
      const codexRes = await codexClient.generate({ request: { context: prompt } });
      expect(codexRes.content).toEqual([{ type: 'text', text: 'native-codex' }]);
      expect(codexRequests[0]).toMatchObject({ store: false, stream: true, include: ['reasoning.encrypted_content'] });
      await codexClient.close();

      // Explicit Google context cache continues to route through caching fetch
      const cacheUrls: string[] = [];
      const cacheFixture = driverFixture({
        definition: googleProvider,
        options: { contextCache: { mode: 'explicit', minPrefixChars: 1, ttlSeconds: 3600 } },
        model: { id: 'gemini-local', kinds: ['language'], protocol: 'google-generate-content' },
        parameters: { maxRetries: 0 },
        fetch: async (url) => {
          const href = String(url instanceof Request ? url.url : url);
          cacheUrls.push(href);
          if (href.endsWith('/cachedContents')) return Response.json({ name: 'cachedContents/ok' });
          return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] });
        },
      });
      const cacheClient = await cacheFixture.runtime.openOperation({ context: callContext });
      await cacheClient.generate({ request: { context: prompt } });
      expect(cacheUrls.some((u) => u.endsWith('/cachedContents'))).toBe(true);
      await cacheClient.close();
    });
  });

  describe('NormalizedProviderError classification', () => {
    it('replaces AI_APICallError masquerading while preserving NativeLlmHttpError compatibility and classifier mapping', async () => {
      const rateLimitErr = new NormalizedProviderError(
        429,
        JSON.stringify({ error: { message: 'Slow down', type: 'rate_limit_exceeded', code: 'rate_limit_exceeded' } }),
        new Headers({ 'retry-after': '4' }),
        { protocol: 'openai-chat' },
      );
      expect(rateLimitErr.name).toBe('NormalizedProviderError');
      expect(rateLimitErr.name).not.toBe('AI_APICallError');
      expect(rateLimitErr).toBeInstanceOf(NativeLlmHttpError);
      expect(rateLimitErr.isRetryable).toBe(true);
      expect(rateLimitErr.statusCode).toBe(429);
      expect(rateLimitErr.code).toBe('rate_limit_exceeded');
      expect(classifyProviderError(rateLimitErr)).toMatchObject({
        kind: 'rate_limit',
        retryable: true,
        status: 429,
        retryAfterMs: 4000,
      });

      const billingErr = new NormalizedProviderError(
        429,
        JSON.stringify({ error: { message: 'Quota exceeded', code: 'insufficient_quota' } }),
        {},
        { protocol: 'openai-responses' },
      );
      expect(classifyProviderError(billingErr)).toMatchObject({ kind: 'billing', retryable: false, status: 429 });

      const authErr = new NormalizedProviderError(
        401,
        JSON.stringify({ error: { type: 'authentication_error', message: 'Invalid key' } }),
        {},
        { protocol: 'anthropic' },
      );
      expect(authErr.isRetryable).toBe(false);
      expect(classifyProviderError(authErr)).toMatchObject({ kind: 'auth', retryable: false, status: 401, credential: true });

      const overflowErr = new NormalizedProviderError(
        400,
        JSON.stringify({ error: { message: 'prompt is too long: 210000 tokens > 200000 maximum' } }),
        {},
        { protocol: 'anthropic' },
      );
      expect(classifyProviderError(overflowErr)).toMatchObject({ kind: 'context_overflow', retryable: false, status: 400 });

      const googleQuotaErr = new NormalizedProviderError(
        429,
        JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDay' }] }] } }),
        {},
        { protocol: 'google' },
      );
      expect(classifyProviderError(googleQuotaErr)).toMatchObject({ kind: 'quota_exhausted', retryable: false, quotaWindow: 'day' });

      // Through sdkExecution, NormalizedProviderError is sanitized into ProviderResponseError with zero secret leakage
      const secret = 'super-secret-upstream-detail';
      const fixture = driverFixture({
        definition: anthropicProvider,
        model: { id: 'claude-3-7-sonnet', kinds: ['language'], protocol: 'anthropic-messages' },
        parameters: { maxRetries: 0 },
        fetch: async () => Response.json({ type: 'error', error: { type: 'overloaded_error', message: secret } }, { status: 529 }),
      });
      const client = await fixture.runtime.openOperation({ context: callContext });
      const err = await client.generate({ request: { context: prompt } }).catch((e: unknown) => e);
      expect(classifyProviderError(err)).toMatchObject({ kind: 'server', retryable: true, status: 529 });
      expect(inspect(err)).not.toContain(secret);
      await client.close();
    });
  });

  describe('P0 & P1 protocol and resilience regressions', () => {
    const structuredSchema = {
      type: 'object',
      properties: { verdict: { type: 'string' }, score: { type: 'number' } },
      required: ['verdict', 'score'],
    };

    it('P0 #1: isolates multiple Anthropic synthetic_tool blocks per index and rejects truncated/missing inputs with ProviderProtocolError', async () => {
      const model = baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5' });
      const context = { systemPrompt: 'sys', messages: [createUserMessage('check')] };

      // Multiple zhin_structured_output blocks must not concatenate rawArgs across block indices.
      const multiBlockFetch: typeof globalThis.fetch = async () => sseResponse([
        `event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_a","name":"${ZHIN_STRUCTURED_OUTPUT_TOOL}","input":{}}}\n\n`,
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"verdict\\":\\"first\\",\\"score\\":1}"}}\n\n',
        'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
        `event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_b","name":"${ZHIN_STRUCTURED_OUTPUT_TOOL}","input":{}}}\n\n`,
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"verdict\\":\\"second\\",\\"score\\":2}"}}\n\n',
        'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":5}}\n\n',
      ]);
      const multiRes = await collectStream({
        endpoint: { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', token: 'sk', fetch: multiBlockFetch },
        model,
        context,
        options: { outputSchema: structuredSchema },
      });
      expect(multiRes.message.content).toEqual([{ type: 'text', text: '{"verdict":"second","score":2}' }]);

      // Truncated stream with zero input_json_delta and no content_block_stop must NOT fabricate '{}'.
      const truncatedFetch: typeof globalThis.fetch = async () => sseResponse([
        `event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_trunc","name":"${ZHIN_STRUCTURED_OUTPUT_TOOL}","input":{}}}\n\n`,
      ]);
      const truncErr = await generateViaNativeLlm({
        endpoint: { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', token: 'sk', fetch: truncatedFetch },
        model,
        context,
        options: { outputSchema: structuredSchema },
      }).catch((e: unknown) => e);
      expect(truncErr).toBeInstanceOf(ProviderProtocolError);
      expect(truncErr).toMatchObject({ code: 'invalid-response' });
      expect(classifyProviderError(truncErr)).toMatchObject({ kind: 'invalid_response', retryable: false });

      // Normal content_block_stop without input field on content_block_start and 0 deltas also must NOT fabricate '{}'.
      const missingInputStopFetch: typeof globalThis.fetch = async () => sseResponse([
        `event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_noin","name":"${ZHIN_STRUCTURED_OUTPUT_TOOL}"}}\n\n`,
        'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n\n',
      ]);
      const missingErr = await generateViaNativeLlm({
        endpoint: { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', token: 'sk', fetch: missingInputStopFetch },
        model,
        context,
        options: { outputSchema: structuredSchema },
      }).catch((e: unknown) => e);
      expect(missingErr).toBeInstanceOf(ProviderProtocolError);
      expect(missingErr).toMatchObject({ code: 'invalid-response' });

      // Normal content_block_stop WITH explicit input: {} and zero deltas legitimately yields '{}'.
      const explicitEmptyFetch: typeof globalThis.fetch = async () => sseResponse([
        `event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_empty","name":"${ZHIN_STRUCTURED_OUTPUT_TOOL}","input":{}}}\n\n`,
        'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n\n',
      ]);
      const emptyRes = await generateViaNativeLlm({
        endpoint: { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', token: 'sk', fetch: explicitEmptyFetch },
        model,
        context,
        options: { outputSchema: { type: 'object', properties: {} } },
      });
      expect(emptyRes.content).toEqual([{ type: 'text', text: '{}' }]);

      // Refusal with text keeps acc.text instead of discarding it when syntheticToolName is active.
      const refusalFetch: typeof globalThis.fetch = async () => sseResponse([
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"I cannot comply."}}\n\n',
        'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"refusal"}}\n\n',
      ]);
      const refused = await collectStream({
        endpoint: { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', token: 'sk', fetch: refusalFetch },
        model,
        context,
        options: { outputSchema: structuredSchema },
      });
      expect(refused.message.stopReason).toBe('error');
      expect(refused.message.content).toEqual([{ type: 'text', text: 'I cannot comply.' }]);
      expect(refused.events.filter((e) => e.type === 'text_delta').map((e) => e.text)).toEqual(['I cannot comply.']);

      // MiniMax raw-JSON text fallback when syntheticToolName is active is preserved rather than discarded.
      const miniMaxFallbackFetch: typeof globalThis.fetch = async () => sseResponse([
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"```json\\n{\\"verdict\\":\\"ok\\",\\"score\\":9}\\n```"}}\n\n',
        'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
      ]);
      const miniMaxRes = await generateViaNativeLlm({
        endpoint: { family: 'minimax', modelId: 'minimax-m3', baseUrl: 'https://api.minimaxi.com/anthropic/v1', token: 'sk', fetch: miniMaxFallbackFetch },
        model: baseModel({ sdk: 'minimax', id: 'minimax-m3' }),
        context,
        options: { outputSchema: structuredSchema },
      });
      expect(miniMaxRes.content).toEqual([{ type: 'text', text: '{"verdict":"ok","score":9}' }]);
    });

    it('P0 #2: classifies ProviderProtocolError(invalid-credential) as switchable auth credential failure', async () => {
      const credErr = new ProviderProtocolError('invalid-credential');
      expect(classifyProviderError(credErr)).toEqual({ kind: 'auth', retryable: false, credential: true });
      expect(modelFallbackFailure(credErr)).toMatchObject({ kind: 'auth', credential: true });

      const agFixture = driverFixture({
        definition: antigravityProvider,
        model: { id: 'gemini-local', kinds: ['language'], protocol: 'antigravity-generate-content' },
        parameters: { maxRetries: 0 },
        grant: { token: 'oauth', headers: {}, revision: '1', metadata: {} },
        fetch: async () => { throw new Error('network should not be called'); },
      });
      const client = await agFixture.runtime.openOperation({ context: callContext });
      const err = await client.generate({ request: { context: prompt } }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ProviderProtocolError);
      expect(classifyProviderError(err)).toEqual({ kind: 'auth', retryable: false, credential: true });
      expect(modelFallbackFailure(err)).toMatchObject({ kind: 'auth', credential: true });
      await client.close();
    });

    it('P1 #6: skips whitespace-only Anthropic cache breakpoints, overrides explicit thinking when thinkingLevel is off, and keeps empty-text signed thinking', () => {
      const whitespaceUserMsg = {
        ...createUserMessage(''),
        content: [
          { type: 'text' as const, text: '   ' },
          { type: 'text' as const, text: RUNTIME_CONTEXT_MARKER, perTurn: true },
          { type: 'text' as const, text: '[Turn context: volatile]', perTurn: true },
        ],
      };
      const signedEmptyAssistant: AssistantMessage = {
        role: 'assistant',
        api: 'ai-sdk',
        provider: 'anthropic',
        model: 'claude-sonnet-4-5',
        timestamp: 1,
        usage: EMPTY_TOKEN_USAGE,
        stopReason: 'stop',
        content: [
          { type: 'thinking', thinking: '', providerOptions: { anthropic: { signature: 'sig-empty' } } },
          { type: 'text', text: 'Done' },
        ],
      };
      const anthReq = anthropicDriver.encodeRequest({
        endpoint: {
          family: 'anthropic',
          modelId: 'claude-sonnet-4-5',
          baseUrl: 'https://api.anthropic.com/v1',
          providerOptions: { anthropic: { thinking: { type: 'enabled', budget_tokens: 4096 } } },
          fetch: globalThis.fetch,
        },
        model: baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5', reasoning: true }),
        context: {
          systemPrompt: 'sys',
          messages: [createUserMessage('turn 1'), signedEmptyAssistant, whitespaceUserMsg],
        },
        options: { thinkingLevel: 'off' },
        stream: false,
      });
      expect(anthReq.body.thinking).toBeUndefined();
      const wireMsgs = anthReq.body.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>;
      expect(wireMsgs[1]?.content[0]).toEqual({ type: 'thinking', thinking: '', signature: 'sig-empty' });
      for (const block of wireMsgs[2]?.content ?? []) {
        expect(block.cache_control).toBeUndefined();
      }

      const gemReq = googleGeminiDriver.encodeRequest({
        endpoint: {
          family: 'google',
          modelId: 'gemini-2.5-flash',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          providerOptions: { google: { thinkingConfig: { includeThoughts: true, thinkingBudget: 2048 } } },
          fetch: globalThis.fetch,
        },
        model: baseModel({ sdk: 'google', id: 'gemini-2.5-flash', reasoning: true }),
        context: { systemPrompt: 'sys', messages: [createUserMessage('hi')] },
        options: { thinkingLevel: 'off' },
        stream: false,
      });
      expect((gemReq.body.generationConfig as Record<string, unknown>).thinkingConfig).toEqual({
        includeThoughts: false,
        thinkingBudget: 0,
      });
    });

    it('P1 #7: merges Gemini dynamicContentsText into user parts, guards empty/model-first contents, and preserves thoughtsTokens across frames', async () => {
      const stable = 'Stable instructions.';
      const sep = '\n\n---\n\n';
      const dynamic = '[scene:g1]';
      const mergedEncoded = googleGeminiDriver.encodeRequest({
        endpoint: { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
        model: baseModel({ sdk: 'google', id: 'gemini-2.5-flash' }),
        context: {
          systemPrompt: `${stable}${sep}${dynamic}`,
          systemPromptCacheBreakpoint: stable.length + sep.length,
          messages: [createUserMessage('hello')],
        },
        stream: false,
      });
      expect(mergedEncoded.body.systemInstruction).toEqual({ parts: [{ text: stable }] });
      expect(mergedEncoded.body.contents).toEqual([
        { role: 'user', parts: [{ text: dynamic }, { text: 'hello' }] },
      ]);

      const emptyEncoded = googleGeminiDriver.encodeRequest({
        endpoint: { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
        model: baseModel({ sdk: 'google', id: 'gemini-2.5-flash' }),
        context: { systemPrompt: '', messages: [] },
        stream: false,
      });
      expect((emptyEncoded.body.contents as Array<{ role: string }>).length).toBeGreaterThan(0);
      expect((emptyEncoded.body.contents as Array<{ role: string }>)[0]?.role).toBe('user');

      const modelFirstMsg: AssistantMessage = {
        role: 'assistant',
        api: 'ai-sdk',
        provider: 'google',
        model: 'gemini-2.5-flash',
        timestamp: 1,
        usage: EMPTY_TOKEN_USAGE,
        stopReason: 'stop',
        content: [{ type: 'text', text: 'earlier model message' }],
      };
      const modelFirstEncoded = googleGeminiDriver.encodeRequest({
        endpoint: { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
        model: baseModel({ sdk: 'google', id: 'gemini-2.5-flash' }),
        context: { systemPrompt: '', messages: [modelFirstMsg, createUserMessage('next')] },
        stream: false,
      });
      expect((modelFirstEncoded.body.contents as Array<{ role: string }>)[0]?.role).toBe('user');

      // Streaming usageMetadata omitting thoughtsTokenCount must preserve prior non-zero thoughtsTokens.
      const sseFetch: typeof globalThis.fetch = async () => sseResponse([
        `data: ${JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ thought: true, text: 'pondering' }] } }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 0, thoughtsTokenCount: 50, totalTokenCount: 60 },
        })}\n\n`,
        `data: ${JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: 'done' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 12 },
        })}\n\n`,
      ]);
      const msg = await generateViaNativeLlm({
        endpoint: { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', token: 'AIza', fetch: sseFetch },
        model: baseModel({ sdk: 'google', id: 'gemini-2.5-flash' }),
        context: { systemPrompt: 'sys', messages: [createUserMessage('hi')] },
      });
      expect(msg.usage).toMatchObject({ input: 10, output: 62, reasoning: 50, totalTokens: 72 });
    });

    it('P1 #8: overwrites placeholder {} on OpenAI Responses tool deltas and preserves multi-item reasoning + item.summary', async () => {
      const sseChunks = [
        'event: response.output_item.done\ndata: {"type":"response.output_item.done","item":{"type":"reasoning","id":"rs_1","encrypted_content":"enc_1","summary":[{"type":"summary_text","text":"step 1"}]}}\n\n',
        'event: response.output_item.done\ndata: {"type":"response.output_item.done","item":{"type":"reasoning","id":"rs_2","encrypted_content":"enc_2","summary":[]}}\n\n',
        'event: response.output_item.added\ndata: {"type":"response.output_item.added","item":{"type":"function_call","id":"fc_1","call_id":"call_1","name":"calc","arguments":"{}"}}\n\n',
        'event: response.function_call_arguments.delta\ndata: {"type":"response.function_call_arguments.delta","item_id":"fc_1","delta":"{\\"x\\":1}"}\n\n',
        'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":10,"output_tokens":5,"total_tokens":15}}}\n\n',
      ];
      const nonStreamJson = {
        status: 'completed',
        output: [
          { type: 'reasoning', id: 'rs_1', encrypted_content: 'enc_1', summary: [{ type: 'summary_text', text: 'step 1' }] },
          { type: 'reasoning', id: 'rs_2', encrypted_content: 'enc_2', summary: [] },
          { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'calc', arguments: '{"x":1}' },
        ],
        usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
      };
      const model = baseModel({ sdk: 'openai', id: 'gpt-5', api: 'ai-sdk' });
      const context = { systemPrompt: 'sys', messages: [createUserMessage('go')] };

      const { message: streamed } = await collectStream({
        endpoint: { family: 'openai', api: 'responses', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', token: 'sk', fetch: async () => sseResponse(sseChunks) },
        model,
        context,
      });
      const nonStreamed = await generateViaNativeLlm({
        endpoint: { family: 'openai', api: 'responses', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', token: 'sk', fetch: async () => Response.json(nonStreamJson) },
        model,
        context,
      });

      expect(streamed.content).toEqual([
        { type: 'thinking', thinking: 'step 1', providerOptions: { openai: { itemId: 'rs_1', reasoningEncryptedContent: 'enc_1' } } },
        { type: 'thinking', thinking: '', providerOptions: { openai: { itemId: 'rs_2', reasoningEncryptedContent: 'enc_2' } } },
        { type: 'toolCall', id: 'call_1', name: 'calc', arguments: { x: 1 } },
      ]);
      expect(stripTimestamp(nonStreamed)).toEqual(stripTimestamp(streamed));
    });

    it('P1 #9: respects PER_DAY_LIMIT_PATTERN in long responseBody, runs prepareWireCall per retry and session.finish before onResponse, skips Antigravity keepalives, normalizes TypeError/WireHook in safeSdkError, and fixes OpenAI Chat null/reasoning', async () => {
      // 1. PER_DAY_LIMIT_PATTERN beyond 400 chars in responseBody must NOT retry in native-stream.
      const longBody = JSON.stringify({ error: { message: `${'x'.repeat(450)} Limit reached on requests per day (RPD): try tomorrow` } });
      let rpdAttempts = 0;
      const rpdErr = await generateViaNativeLlm({
        endpoint: {
          family: 'openai-compatible',
          modelId: 'llama-3',
          baseUrl: 'https://proxy.test/v1',
          token: 'sk',
          fetch: async () => {
            rpdAttempts += 1;
            return new Response(longBody, { status: 429 });
          },
        },
        model: baseModel({ sdk: 'openai-compatible', id: 'llama-3' }),
        context: { systemPrompt: '', messages: [createUserMessage('hi')] },
        options: { maxRetries: 2 },
      }).catch((e: unknown) => e);
      expect(rpdAttempts).toBe(1);
      expect(classifyProviderError(rpdErr)).toMatchObject({ kind: 'quota_exhausted', retryable: false, quotaWindow: 'day' });

      // 2. prepareWireCall runs inside retry loop (re-running transformRequest) and session.finish() runs before onResponse.
      let transformCount = 0;
      let streamFetchAttempts = 0;
      const warnSpy = vi.spyOn(getLogger('LLM'), 'warn').mockImplementation(() => {});
      try {
        const res = await collectStream({
          endpoint: {
            family: 'anthropic',
            modelId: 'claude-sonnet-4-5',
            baseUrl: 'https://api.anthropic.com/v1',
            token: 'sk',
            wireHook: {
              transformRequest(ctx) {
                transformCount += 1;
                ctx.headers['x-attempt'] = String(transformCount);
              },
            },
            fetch: async () => {
              streamFetchAttempts += 1;
              if (streamFetchAttempts === 1) return new Response('{"error":{"type":"overloaded_error"}}', { status: 529, headers: { 'retry-after': '0' } });
              return sseResponse([
                'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
                'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n',
                'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
              ]);
            },
          },
          model: baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5' }),
          context: { systemPrompt: '', messages: [createUserMessage('hi')] },
          options: { maxRetries: 1 },
        });
        expect(transformCount).toBe(2);
        expect(res.message.content).toEqual([{ type: 'text', text: 'ok' }]);

        const onResponse = vi.fn();
        await expect(collectStream({
          endpoint: {
            family: 'anthropic',
            modelId: 'claude-sonnet-4-5',
            baseUrl: 'https://api.anthropic.com/v1',
            token: 'sk',
            fetch: async () => sseResponse([
              `event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t1","name":"${ZHIN_STRUCTURED_OUTPUT_TOOL}","input":{}}}\n\n`,
            ]),
          },
          model: baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5' }),
          context: { systemPrompt: '', messages: [createUserMessage('check')] },
          options: { outputSchema: structuredSchema, onResponse },
        })).rejects.toBeInstanceOf(ProviderProtocolError);
        expect(onResponse).not.toHaveBeenCalled();
      } finally {
        warnSpy.mockRestore();
      }

      // 3. Antigravity tolerates keepalive/metadata SSE frames lacking response/error.
      const agStreamFixture = driverFixture({
        definition: antigravityProvider,
        model: { id: 'gemini-local', kinds: ['language'], protocol: 'antigravity-generate-content', streaming: true },
        parameters: { maxRetries: 0 },
        grant: { token: 'oauth', headers: {}, revision: '1', metadata: { projectId: 'proj-1' } },
        fetch: async () => sseResponse([
          `data: ${JSON.stringify({ traceId: 'keepalive-frame' })}\n\n`,
          `data: ${JSON.stringify({ response: { candidates: [{ content: { role: 'model', parts: [{ text: 'alive' }] }, finishReason: 'STOP' }] } })}\n\n`,
        ]),
      });
      const agClient = await agStreamFixture.runtime.openOperation({ context: callContext });
      const agMsg = await agClient.generate({ request: { context: prompt } });
      expect(agMsg.content).toEqual([{ type: 'text', text: 'alive' }]);
      await agClient.close();

      // 4. safeSdkError normalizes network TypeError and WireHook errors without leaking raw causes/secrets.
      const netSecret = 'secret-internal-host.local:8443';
      const netFixture = driverFixture({
        definition: anthropicProvider,
        model: { id: 'claude-3-7-sonnet', kinds: ['language'], protocol: 'anthropic-messages' },
        parameters: { maxRetries: 0 },
        fetch: async () => {
          throw new TypeError('fetch failed', { cause: Object.assign(new Error(`connect ${netSecret}`), { code: 'ECONNREFUSED' }) });
        },
      });
      const netClient = await netFixture.runtime.openOperation({ context: callContext });
      const netErr = await netClient.generate({ request: { context: prompt } }).catch((e: unknown) => e);
      expect(netErr).toBeInstanceOf(ProviderResponseError);
      expect(classifyProviderError(netErr)).toMatchObject({ kind: 'network', retryable: true });
      expect(inspect(netErr)).not.toContain(netSecret);
      await netClient.close();

      const wireSecret = 'wire-hook-private-detail';
      const hookDef = defineProvider({
        id: 'wire-hook-test',
        label: 'WireHookTest',
        contractVersion: '1',
        support: { status: 'standard' },
        identity: () => ({ product: 'wire-hook-test', serviceKey: 's' }),
        modelContracts: { language: { protocols: ['openai-chat'] } },
        serviceSchema: fixedServiceSchema('https://api.example.test/v1'),
        profileSchema: ({ model }) => sdkProfileSchema({ family: 'openai', model }),
        authentication: { methods: ['api-key'] },
        targets: () => ({ authentication: [], inference: ['https://api.example.test/v1'] }),
        models: () => ({ demo: { id: 'demo', kinds: ['language'], protocol: 'openai-chat' } }),
        createExecution(input) {
          return sdkExecution(input, {
            family: 'openai',
            wireHook: {
              transformRequest() {
                throw new Error(wireSecret);
              },
            },
          });
        },
      });
      const hookFixture = driverFixture({
        definition: hookDef,
        model: { id: 'demo', kinds: ['language'], protocol: 'openai-chat' },
        parameters: { maxRetries: 0 },
      });
      const hookClient = await hookFixture.runtime.openOperation({ context: callContext });
      const hookErr = await hookClient.generate({ request: { context: prompt } }).catch((e: unknown) => e);
      expect(hookErr).toBeInstanceOf(ProviderResponseError);
      expect(classifyProviderError(hookErr)).toMatchObject({ kind: 'invalid_response', retryable: false });
      expect(inspect(hookErr)).not.toContain(wireSecret);
      await hookClient.close();

      // 5. OpenAI Chat: non-empty delta.reasoning fallback when reasoning_content is "", and no content: null without tool_calls.
      const reasoningOnlyMsg: AssistantMessage = {
        role: 'assistant',
        api: 'ai-sdk',
        provider: 'demo',
        model: 'gpt-4o',
        timestamp: 1,
        usage: EMPTY_TOKEN_USAGE,
        stopReason: 'stop',
        content: [{ type: 'thinking', thinking: 'silent thought' }],
      };
      const chatEncoded = openAiChatDriver.encodeRequest({
        endpoint: { family: 'openai', modelId: 'gpt-4o', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        model: baseModel({ sdk: 'openai', id: 'gpt-4o' }),
        context: { systemPrompt: '', messages: [createUserMessage('hi'), reasoningOnlyMsg, createUserMessage('next')] },
        stream: false,
      });
      expect((chatEncoded.body.messages as Array<Record<string, unknown>>)[1]).toMatchObject({
        role: 'assistant',
        content: '',
        reasoning_content: 'silent thought',
      });

      const chatStreamRes = await collectStream({
        endpoint: {
          family: 'openai-compatible',
          modelId: 'demo',
          baseUrl: 'https://proxy.test/v1',
          token: 'sk',
          fetch: async () => sseResponse([
            'data: {"choices":[{"delta":{"reasoning_content":"","reasoning":"from fallback field"}}]}\n\n',
            'data: {"choices":[{"delta":{"content":"Answer"},"finish_reason":"stop"}]}\n\n',
            'data: [DONE]\n\n',
          ]),
        },
        model: baseModel({ sdk: 'openai-compatible', id: 'demo' }),
        context: { systemPrompt: '', messages: [createUserMessage('hi')] },
      });
      expect(chatStreamRes.message.content).toEqual([
        { type: 'thinking', thinking: 'from fallback field' },
        { type: 'text', text: 'Answer' },
      ]);
    });

    it('Anthropic deferred tools: injects tool_search_tool_bm25 and places cache_control on the last non-deferred tool only', () => {
      const driver = getProtocolDriver('anthropic');
      const endpoint = {
        family: 'anthropic' as const,
        modelId: 'claude-sonnet-5-5',
        baseUrl: 'https://api.anthropic.com/v1',
        token: 'sk-ant-test',
        fetch: async () => new Response(),
      };
      const model = baseModel({ sdk: 'anthropic', id: 'claude-sonnet-5-5' });

      // Mix of normal + deferred tools (last tool is deferred)
      const mixed = driver.encodeRequest({
        endpoint,
        model,
        context: {
          systemPrompt: 'sys',
          messages: [createUserMessage('hi')],
          tools: [
            { name: 'normal_a', description: 'a', inputJsonSchema: { type: 'object', properties: {} } },
            { name: 'normal_b', description: 'b', inputJsonSchema: { type: 'object', properties: {} } },
            { name: 'deferred_c', description: 'c', deferLoading: true, inputJsonSchema: { type: 'object', properties: {} } },
            { name: 'deferred_d', description: 'd', deferLoading: true, inputJsonSchema: { type: 'object', properties: {} } },
          ],
        },
        stream: true,
      });
      expect(mixed.headers['anthropic-beta']).toBe('advanced-tool-use-2025-11-20');
      const mixedTools = mixed.body.tools as Array<Record<string, unknown>>;
      expect(mixedTools[0]).toEqual({ type: 'tool_search_tool_bm25_20251119', name: 'tool_search_tool_bm25' });
      expect(mixedTools.find((t) => t.name === 'normal_a')?.cache_control).toBeUndefined();
      expect(mixedTools.find((t) => t.name === 'normal_b')?.cache_control).toEqual({ type: 'ephemeral' });
      expect(mixedTools.find((t) => t.name === 'deferred_c')?.defer_loading).toBe(true);
      expect(mixedTools.find((t) => t.name === 'deferred_c')?.cache_control).toBeUndefined();
      expect(mixedTools.find((t) => t.name === 'deferred_d')?.defer_loading).toBe(true);
      expect(mixedTools.find((t) => t.name === 'deferred_d')?.cache_control).toBeUndefined();

      // All tools deferred: still injects tool_search_tool_bm25 and puts NO cache_control on deferred tools
      const allDeferred = driver.encodeRequest({
        endpoint,
        model,
        context: {
          systemPrompt: 'sys',
          messages: [createUserMessage('hi')],
          tools: [
            { name: 'deferred_only', description: 'd', deferLoading: true, inputJsonSchema: { type: 'object', properties: {} } },
          ],
        },
        stream: true,
      });
      const allDeferredTools = allDeferred.body.tools as Array<Record<string, unknown>>;
      expect(allDeferredTools[0]).toEqual({ type: 'tool_search_tool_bm25_20251119', name: 'tool_search_tool_bm25' });
      expect(allDeferredTools.some((t) => t.defer_loading === true && t.cache_control !== undefined)).toBe(false);

      // No deferred tools: no tool_search_tool_bm25, cache_control stays on last tool
      const noDeferred = driver.encodeRequest({
        endpoint,
        model,
        context: {
          systemPrompt: 'sys',
          messages: [createUserMessage('hi')],
          tools: [
            { name: 'only_normal', description: 'n', inputJsonSchema: { type: 'object', properties: {} } },
          ],
        },
        stream: true,
      });
      expect(noDeferred.headers['anthropic-beta']).toBeUndefined();
      const noDeferredTools = noDeferred.body.tools as Array<Record<string, unknown>>;
      expect(noDeferredTools).toHaveLength(1);
      expect(noDeferredTools[0]?.name).toBe('only_normal');
      expect(noDeferredTools[0]?.cache_control).toEqual({ type: 'ephemeral' });
    });

    it('guards non-reasoning models from thinking/reasoning 400s across OpenAI Chat, OpenAI Responses, and Gemini', () => {
      const dummyFetch = async () => new Response();

      // OpenAI Chat: non-reasoning gpt-4o must not send reasoning_effort
      const chatDriver = getProtocolDriver('openai-chat');
      const chatEncoded = chatDriver.encodeRequest({
        endpoint: { family: 'openai', modelId: 'gpt-4o', baseUrl: 'https://api.openai.com/v1', token: 'sk', fetch: dummyFetch },
        model: baseModel({ sdk: 'openai', id: 'gpt-4o', reasoning: false }),
        context: { systemPrompt: '', messages: [createUserMessage('hi')] },
        options: { thinkingLevel: 'medium' },
        stream: true,
      });
      expect(chatEncoded.body.reasoning_effort).toBeUndefined();

      // OpenAI Responses: non-reasoning gpt-4.1 must not send reasoning.effort
      const respDriver = getProtocolDriver('openai-responses');
      const respEncoded = respDriver.encodeRequest({
        endpoint: { family: 'openai', modelId: 'gpt-4.1', baseUrl: 'https://api.openai.com/v1', token: 'sk', fetch: dummyFetch },
        model: baseModel({ sdk: 'openai', id: 'gpt-4.1', reasoning: false }),
        context: { systemPrompt: '', messages: [createUserMessage('hi')] },
        options: { thinkingLevel: 'medium' },
        stream: true,
      });
      expect(respEncoded.body.reasoning).toBeUndefined();

      // Gemini: non-thinking gemini-2.0-flash must not send thinkingConfig
      const geminiDriver = getProtocolDriver('google');
      const geminiEncoded = geminiDriver.encodeRequest({
        endpoint: { family: 'google', modelId: 'gemini-2.0-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', token: 'sk', fetch: dummyFetch },
        model: baseModel({ sdk: 'google', id: 'gemini-2.0-flash', reasoning: false }),
        context: { systemPrompt: '', messages: [createUserMessage('hi')] },
        options: { thinkingLevel: 'off' },
        stream: true,
      });
      const genConfig = geminiEncoded.body.generationConfig as Record<string, unknown> | undefined;
      expect(genConfig?.thinkingConfig).toBeUndefined();
    });
  });
});
