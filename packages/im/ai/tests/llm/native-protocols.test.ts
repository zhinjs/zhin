import { streamViaNativeLlm, generateViaNativeLlm } from '../../src/llm/native/native-stream.js';
import { NativeLlmHttpError } from '../../src/llm/native/types.js';
import { classifyProviderError } from '../../src/llm/provider-resilience.js';
import { parsePartialJson } from '../../src/llm/partial-json.js';
import { validateJsonSchema } from '../../src/llm/json-schema-validate.js';
import { ls } from '../../src/providers/lite-schema.js';
import { createUserMessage } from '../../src/llm/types/agent-message.js';
import type { Model } from '../../src/llm/types/model.js';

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
    api: 'openai-completions',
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

describe('zero-dependency native 4-protocol LLM engine', () => {
  it('streams OpenAI Chat text, reasoning_content, incremental tool_calls and usage', async () => {
    let seenUrl = '';
    let seenAuth = '';
    const fetchMock: typeof globalThis.fetch = async (url, init) => {
      seenUrl = String(url);
      seenAuth = new Headers(init?.headers).get('authorization') ?? '';
      return sseResponse([
        'data: {"choices":[{"delta":{"reasoning_content":"step 1"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"weather","arguments":"{\\"city\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"Beijing\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
        'data: {"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15,"prompt_tokens_details":{"cached_tokens":4}}}\n\n',
        'data: [DONE]\n\n',
      ]);
    };

    const deltas: string[] = [];
    const thoughts: string[] = [];
    let finalMsg;
    for await (const event of streamViaNativeLlm({
      endpoint: {
        family: 'openai-compatible',
        modelId: 'deepseek-chat',
        baseUrl: 'https://api.example.test/v1',
        token: 'sk-test',
        fetch: fetchMock,
      },
      model: baseModel({ id: 'deepseek-chat', sdk: 'openai-compatible' }),
      context: { systemPrompt: 'sys', messages: [createUserMessage('hi')], tools: [{ name: 'weather', description: 'get weather', inputJsonSchema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } }] },
    })) {
      if (event.type === 'text_delta' && event.text) deltas.push(event.text);
      if (event.type === 'thinking_delta' && event.thinking) thoughts.push(event.thinking);
      if (event.type === 'done') finalMsg = event.message;
    }

    expect(seenUrl).toBe('https://api.example.test/v1/chat/completions');
    expect(seenAuth).toBe('Bearer sk-test');
    expect(deltas).toEqual(['Hello ']);
    expect(thoughts).toEqual(['step 1']);
    expect(finalMsg?.stopReason).toBe('toolCalls');
    expect(finalMsg?.usage).toMatchObject({ input: 10, output: 5, cacheRead: 4, totalTokens: 15 });
    expect(finalMsg?.content.find((b) => b.type === 'toolCall')).toMatchObject({
      type: 'toolCall',
      id: 'call_1',
      name: 'weather',
      arguments: { city: 'Beijing' },
    });
  });

  it('streams OpenAI Responses text, reasoning summary, and function_call deltas', async () => {
    const fetchMock: typeof globalThis.fetch = async (url) => {
      expect(String(url)).toBe('https://api.openai.com/v1/responses');
      return sseResponse([
        'event: response.reasoning_summary_text.delta\ndata: {"type":"response.reasoning_summary_text.delta","delta":"plan"}\n\n',
        'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"OK"}\n\n',
        'event: response.output_item.added\ndata: {"type":"response.output_item.added","item":{"id":"fc_1","call_id":"call_r1","type":"function_call","name":"ping","arguments":""}}\n\n',
        'event: response.function_call_arguments.delta\ndata: {"type":"response.function_call_arguments.delta","item_id":"fc_1","delta":"{\\"x\\":1}"}\n\n',
        'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":8,"output_tokens":3,"total_tokens":11}}}\n\n',
      ]);
    };

    const msg = await generateViaNativeLlm({
      endpoint: {
        family: 'openai',
        api: 'responses',
        modelId: 'gpt-5',
        baseUrl: 'https://api.openai.com/v1',
        token: 'sk-resp',
        fetch: fetchMock,
      },
      model: baseModel({ id: 'gpt-5', api: 'openai-responses', sdk: 'openai' }),
      context: { systemPrompt: 'sys', messages: [createUserMessage('ping')] },
    });

    expect(msg.stopReason).toBe('toolCalls');
    expect(msg.usage.totalTokens).toBe(11);
    expect(msg.content.find((b) => b.type === 'toolCall')).toMatchObject({ id: 'call_r1', name: 'ping', arguments: { x: 1 } });
  });

  it('streams Anthropic Messages with thinking signature, tool_use, and cache usage', async () => {
    let apiKeyHeader = '';
    const fetchMock: typeof globalThis.fetch = async (url, init) => {
      expect(String(url)).toBe('https://api.anthropic.com/v1/messages');
      apiKeyHeader = new Headers(init?.headers).get('x-api-key') ?? '';
      return sseResponse([
        'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":20,"cache_read_input_tokens":12,"cache_creation_input_tokens":3}}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"hmm"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig-abc"}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Done"}}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":7}}\n\n',
      ]);
    };

    const msg = await generateViaNativeLlm({
      endpoint: {
        family: 'anthropic',
        modelId: 'claude-sonnet-4-5',
        baseUrl: 'https://api.anthropic.com/v1',
        token: 'sk-ant',
        fetch: fetchMock,
      },
      model: baseModel({ id: 'claude-sonnet-4-5', api: 'anthropic-messages', sdk: 'anthropic' }),
      context: { systemPrompt: 'sys', messages: [createUserMessage('hi')] },
    });

    expect(apiKeyHeader).toBe('sk-ant');
    expect(msg.stopReason).toBe('stop');
    expect(msg.usage).toMatchObject({ input: 35, output: 7, cacheRead: 12, cacheWrite: 3, totalTokens: 42 });
    expect(msg.content[0]).toMatchObject({ type: 'thinking', thinking: 'hmm', providerOptions: { anthropic: { signature: 'sig-abc' } } });
    expect(msg.content[1]).toMatchObject({ type: 'text', text: 'Done' });
  });

  it('streams Google Gemini SSE with thoughtSignature, functionCall, and usageMetadata', async () => {
    const fetchMock: typeof globalThis.fetch = async (url, init) => {
      expect(String(url)).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
      expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('AIza-test');
      return sseResponse([
        'data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"thinking"},{"text":"Hi","thoughtSignature":"ts-1"}]}}]}\n\n',
        'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"lookup","args":{"q":"zhin"}},"thoughtSignature":"ts-2"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":9,"candidatesTokenCount":4,"cachedContentTokenCount":2,"totalTokenCount":13}}\n\n',
      ]);
    };

    let msg;
    for await (const event of streamViaNativeLlm({
      endpoint: {
        family: 'google',
        modelId: 'gemini-2.5-flash',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        token: 'AIza-test',
        fetch: fetchMock,
      },
      model: baseModel({ id: 'gemini-2.5-flash', api: 'google-generative-ai', sdk: 'google' }),
      context: { systemPrompt: 'sys', messages: [createUserMessage('hi')] },
    })) {
      if (event.type === 'done') msg = event.message;
    }

    expect(msg?.stopReason).toBe('toolCalls');
    expect(msg?.usage).toMatchObject({ input: 9, output: 4, cacheRead: 2, totalTokens: 13 });
    expect(msg?.content.find((b) => b.type === 'toolCall')).toMatchObject({
      name: 'lookup',
      arguments: { q: 'zhin' },
      providerOptions: { google: { thoughtSignature: 'ts-2' } },
    });
  });

  it('maps HTTP 429 errors cleanly through classifyProviderError', async () => {
    const fetchMock: typeof globalThis.fetch = async () => new Response('{"error":{"message":"rate limited"}}', { status: 429, headers: { 'retry-after': '3' } });

    let caught: unknown;
    try {
      await generateViaNativeLlm({
        endpoint: {
          family: 'openai-compatible',
          modelId: 'demo',
          baseUrl: 'https://api.example.test/v1',
          token: 'sk-test',
          fetch: fetchMock,
        },
        model: baseModel(),
        context: { systemPrompt: '', messages: [createUserMessage('hi')] },
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(NativeLlmHttpError);
    expect(classifyProviderError(caught)).toMatchObject({ kind: 'rate_limit', retryable: true, status: 429 });
  });

  it('repairs truncated decimals, exponents, and unicode escapes without inflating values', async () => {
    expect(await parsePartialJson('{"x": 1.')).toEqual({ state: 'repaired-parse', value: { x: 1 } });
    expect(await parsePartialJson('{"x": 1e+')).toEqual({ state: 'repaired-parse', value: { x: 1 } });
    expect(await parsePartialJson('{"s": "hi\\u00')).toEqual({ state: 'repaired-parse', value: { s: 'hi' } });
  });

  it('enforces Object.hasOwn, oneOf, and additionalProperties schemas in zero-dep validators', () => {
    const schema = ls.strictObject({ name: ls.string().describe('n').trim() });
    expect(() => schema.parse({ name: 'ok', toString: 'bad' })).toThrow();
    expect(schema.parse({ name: '  ok  ' })).toEqual({ name: 'ok' });

    expect(validateJsonSchema({ oneOf: [{ type: 'number', minimum: 0 }, { type: 'number', maximum: 10 }] }, 5).success).toBe(false);
    expect(validateJsonSchema({ type: 'object', additionalProperties: { type: 'number' } }, { a: 1, b: 'nope' }).success).toBe(false);
    expect(validateJsonSchema({ type: 'object', additionalProperties: { type: 'number' } }, { a: 1, b: 2 }).success).toBe(true);
  });
});
