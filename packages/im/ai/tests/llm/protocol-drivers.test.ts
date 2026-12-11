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
import { createUserMessage, type AssistantMessage } from '../../src/llm/types/agent-message.js';
import type { AssistantStreamEvent } from '../../src/llm/llm-api-runtime.js';
import type { Model } from '../../src/llm/types/model.js';
import { anthropicProvider, googleProvider } from '../../src/providers/api-key.js';
import { antigravityProvider } from '../../src/providers/antigravity.js';
import { codexProvider } from '../../src/providers/subscriptions.js';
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
});
