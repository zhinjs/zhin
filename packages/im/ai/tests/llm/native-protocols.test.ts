import { z } from 'zod';
import {
  encodeNativeRequest,
  sanitizeSchemaForGemini,
  zodLikeToJsonSchema,
} from '../../src/llm/native/protocols.js';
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

  describe('Gemini protocol hardening', () => {
    it('strips unsupported keywords, inlines local $refs safely, drops empty object properties, and infers const types', () => {
      const raw = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        $id: 'https://example.test/schema',
        $comment: 'root comment',
        title: 'RootTitle',
        $defs: {
          Address: {
            type: 'object',
            title: 'Address',
            additionalProperties: false,
            properties: {
              city: { type: 'string', default: 'Beijing', examples: ['Shanghai'] },
              score: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 100 },
            },
            required: ['city'],
          },
          Node: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              next: { $ref: '#/$defs/Node' },
            },
          },
        },
        definitions: {
          LegacyFlag: { const: true },
        },
        type: 'object',
        additionalProperties: false,
        allOf: [{ required: ['address'] }],
        properties: {
          address: { $ref: '#/$defs/Address', description: 'Mailing address' },
          tree: { $ref: '#/$defs/Node' },
          flag: { $ref: '#/definitions/LegacyFlag' },
          countConst: { const: 42 },
          strConst: { const: 'ok' },
          emptyObj: { type: 'OBJECT', properties: {}, required: [], additionalProperties: false },
        },
        required: [],
      };

      const sanitized = sanitizeSchemaForGemini(raw) as Record<string, any>;
      for (const forbidden of ['$schema', '$defs', 'definitions', '$ref', 'additionalProperties', 'title', 'default', 'exclusiveMinimum', 'exclusiveMaximum', 'allOf', 'examples', '$id', '$comment']) {
        expect(sanitized).not.toHaveProperty(forbidden);
      }
      expect(sanitized.required).toBeUndefined();
      expect(sanitized.properties.address).toEqual({
        type: 'object',
        description: 'Mailing address',
        properties: {
          city: { type: 'string' },
          score: { type: 'number' },
        },
        required: ['city'],
      });
      // Circular $ref stops cleanly without infinite loop or $ref leakage.
      expect(sanitized.properties.tree.properties.next).toEqual({ type: 'object' });
      expect(sanitized.properties.flag).toEqual({ enum: [true], type: 'boolean' });
      expect(sanitized.properties.countConst).toEqual({ enum: [42], type: 'number' });
      expect(sanitized.properties.strConst).toEqual({ enum: ['ok'], type: 'string' });
      expect(sanitized.properties.emptyObj).toEqual({ type: 'OBJECT' });

      // Zero-arg tool like prepare_reply removes empty properties and required.
      const encoded = encodeNativeRequest(
        'google',
        { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
        baseModel({ sdk: 'google' }),
        {
          systemPrompt: '',
          messages: [createUserMessage('hi')],
          tools: [{ name: 'prepare_reply', description: 'empty', parameters: z.object({}) }],
        },
        undefined,
        false,
      );
      const decl = (encoded.body.tools as any[])[0].functionDeclarations[0];
      expect(decl.parameters).toEqual({ type: 'object' });
      expect(decl.parameters).not.toHaveProperty('properties');
    });

    it('probes both Zod v4 toJSONSchema and legacy toJsonSchema in zodLikeToJsonSchema', () => {
      const zodV4Schema = z.object({ city: z.string(), count: z.number().default(1) });
      expect(zodLikeToJsonSchema(zodV4Schema)).toMatchObject({
        type: 'object',
        properties: { city: { type: 'string' }, count: { type: 'number', default: 1 } },
        required: ['city'],
      });

      const legacyMock = {
        toJsonSchema: () => ({ type: 'object', properties: { legacy: { type: 'boolean' } }, required: ['legacy'] }),
      };
      expect(zodLikeToJsonSchema(legacyMock)).toEqual({
        type: 'object',
        properties: { legacy: { type: 'boolean' } },
        required: ['legacy'],
      });
    });

    it('respects explicit thinkingConfig unless options.thinkingLevel is off, and avoids thinkingBudget: 0 on gemini-2.5-pro', () => {
      const explicit = encodeNativeRequest(
        'google',
        {
          family: 'google',
          modelId: 'gemini-2.5-pro',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          fetch: globalThis.fetch,
          providerOptions: { google: { thinkingConfig: { includeThoughts: true, thinkingBudget: 2048 } } },
        },
        baseModel({ sdk: 'google', id: 'gemini-2.5-pro' }),
        { systemPrompt: '', messages: [createUserMessage('hi')] },
        { thinkingLevel: 'medium' },
        false,
      );
      expect((explicit.body.generationConfig as any).thinkingConfig).toEqual({ includeThoughts: true, thinkingBudget: 2048 });

      const explicitOverriddenOff = encodeNativeRequest(
        'google',
        {
          family: 'google',
          modelId: 'gemini-2.5-pro',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          fetch: globalThis.fetch,
          providerOptions: { google: { thinkingConfig: { includeThoughts: true, thinkingBudget: 2048 } } },
        },
        baseModel({ sdk: 'google', id: 'gemini-2.5-pro' }),
        { systemPrompt: '', messages: [createUserMessage('hi')] },
        { thinkingLevel: 'off' },
        false,
      );
      expect((explicitOverriddenOff.body.generationConfig as any).thinkingConfig).toEqual({ includeThoughts: false });

      const proOff = encodeNativeRequest(
        'google',
        { family: 'google', modelId: 'gemini-2.5-pro', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
        baseModel({ sdk: 'google', id: 'gemini-2.5-pro' }),
        { systemPrompt: '', messages: [createUserMessage('hi')] },
        { thinkingLevel: 'off' },
        false,
      );
      expect((proOff.body.generationConfig as any).thinkingConfig).toEqual({ includeThoughts: false });
      expect((proOff.body.generationConfig as any).thinkingConfig).not.toHaveProperty('thinkingBudget');

      const flashOff = encodeNativeRequest(
        'google',
        { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
        baseModel({ sdk: 'google', id: 'gemini-2.5-flash' }),
        { systemPrompt: '', messages: [createUserMessage('hi')] },
        { thinkingLevel: 'off' },
        false,
      );
      expect((flashOff.body.generationConfig as any).thinkingConfig).toEqual({ includeThoughts: false, thinkingBudget: 0 });
    });

    it('passes toolCallId on Gemini functionResponse and preserves thoughtSignature on empty text carriers', async () => {
      const encoded = encodeNativeRequest(
        'google',
        { family: 'google', modelId: 'gemini-3-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
        baseModel({ sdk: 'google', id: 'gemini-3-flash' }),
        {
          systemPrompt: '',
          messages: [
            createUserMessage('hi'),
            {
              role: 'assistant',
              api: 'ai-sdk',
              provider: 'demo',
              model: 'gemini-3-flash',
              timestamp: 1,
              stopReason: 'toolCalls',
              usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
              content: [{ type: 'toolCall', id: 'fc_123', name: 'lookup', arguments: { q: 'x' } }],
            },
            {
              role: 'toolResult',
              toolCallId: 'fc_123',
              toolName: 'lookup',
              content: [{ type: 'text', text: 'result' }],
              isError: false,
              timestamp: 2,
            },
          ],
        },
        undefined,
        false,
      );
      const responseTurn = (encoded.body.contents as any[]).find((c) => c.parts.some((p: any) => p.functionResponse));
      expect(responseTurn.parts[0].functionResponse).toMatchObject({ id: 'fc_123', name: 'lookup' });

      const fetchMock: typeof globalThis.fetch = async () => sseResponse([
        'data: {"candidates":[{"content":{"parts":[{"text":"Final answer"}]}}]}\n\n',
        'data: {"candidates":[{"content":{"parts":[{"text":"","thoughtSignature":"ts-empty-carrier"}]},"finishReason":"STOP"}]}\n\n',
      ]);
      const msg = await generateViaNativeLlm({
        endpoint: { family: 'google', modelId: 'gemini-3-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', token: 'AIza', fetch: fetchMock },
        model: baseModel({ sdk: 'google', id: 'gemini-3-flash' }),
        context: { systemPrompt: '', messages: [createUserMessage('hi')] },
      });
      expect(msg.content).toEqual([
        { type: 'text', text: 'Final answer', providerOptions: { google: { thoughtSignature: 'ts-empty-carrier' } } },
      ]);
    });
  });

  describe('OpenAI Chat & Responses hardening', () => {
    it('uses max_completion_tokens and filters unsupported temperature for OpenAI official reasoning models, keeping max_tokens on compatible proxies', () => {
      for (const modelId of ['o1', 'o3-mini', 'o4-mini', 'gpt-5', 'gpt-6-luna']) {
        const req = encodeNativeRequest(
          'openai-chat',
          { family: 'openai', modelId, baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
          baseModel({ sdk: 'openai', id: modelId }),
          { systemPrompt: 'sys', messages: [createUserMessage('hi')] },
          { maxTokens: 512, temperature: 0.3 },
          false,
        );
        expect(req.body.max_completion_tokens).toBe(512);
        expect(req.body).not.toHaveProperty('max_tokens');
        expect(req.body).not.toHaveProperty('temperature');
        expect((req.body.messages as any[])[0]).toEqual({ role: 'developer', content: 'sys' });
      }

      // temperature === 1 is allowed on reasoning models.
      const tempOne = encodeNativeRequest(
        'openai-chat',
        { family: 'openai', modelId: 'gpt-6', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'openai', id: 'gpt-6' }),
        { systemPrompt: 'sys', messages: [createUserMessage('hi')] },
        { maxTokens: 256, temperature: 1 },
        false,
      );
      expect(tempOne.body.temperature).toBe(1);

      // Compatible/deepseek/ollama proxies keep max_tokens even for reasoning models.
      for (const family of ['openai-compatible', 'deepseek'] as const) {
        const compatReq = encodeNativeRequest(
          'openai-chat',
          { family, modelId: 'gpt-5', baseUrl: 'https://proxy.test/v1', fetch: globalThis.fetch },
          baseModel({ sdk: family, id: 'gpt-5', reasoning: true }),
          { systemPrompt: 'sys', messages: [createUserMessage('hi')] },
          { maxTokens: 512, temperature: 0.3 },
          false,
        );
        expect(compatReq.body.max_tokens).toBe(512);
        expect(compatReq.body).not.toHaveProperty('max_completion_tokens');
        expect(compatReq.body.temperature).toBe(0.3);
      }
    });

    it('includes reasoning.encrypted_content when Responses store=false on reasoning models and filters temperature', () => {
      const req = encodeNativeRequest(
        'openai-responses',
        {
          family: 'openai',
          api: 'responses',
          modelId: 'gpt-5',
          baseUrl: 'https://api.openai.com/v1',
          fetch: globalThis.fetch,
          providerOptions: { openai: { store: false } },
        },
        baseModel({ sdk: 'openai', id: 'gpt-5' }),
        { systemPrompt: 'sys', messages: [createUserMessage('hi')] },
        { maxTokens: 512, temperature: 0.4 },
        true,
      );
      expect(req.body.store).toBe(false);
      expect(req.body.include).toEqual(['reasoning.encrypted_content']);
      expect(req.body).not.toHaveProperty('temperature');
    });

    it('injects structured output instructions when tools and outputSchema are both present on Chat, Responses, and Gemini', () => {
      const schema = { type: 'object', properties: { answer: { type: 'string' } }, required: ['answer'] };
      const tools = [{ name: 'search', description: 'search', inputJsonSchema: { type: 'object', properties: { q: { type: 'string' } } } }];

      const chat = encodeNativeRequest(
        'openai-chat',
        { family: 'openai', modelId: 'gpt-4o', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'openai', id: 'gpt-4o' }),
        { systemPrompt: 'Be concise.', messages: [createUserMessage('hi')], tools },
        { outputSchema: schema },
        false,
      );
      expect(chat.promptStructured).toBe(true);
      expect(chat.body.response_format).toBeUndefined();
      expect((chat.body.messages as any[])[0].content).toContain(JSON.stringify(schema));

      const responses = encodeNativeRequest(
        'openai-responses',
        { family: 'openai', api: 'responses', modelId: 'gpt-4o', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'openai', id: 'gpt-4o' }),
        { systemPrompt: '', messages: [createUserMessage('hi')], tools },
        { outputSchema: schema },
        false,
      );
      expect(responses.promptStructured).toBe(true);
      expect(responses.body.text).toBeUndefined();
      expect(responses.body.instructions).toContain(JSON.stringify(schema));

      const gemini = encodeNativeRequest(
        'google',
        { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
        baseModel({ sdk: 'google', id: 'gemini-2.5-flash' }),
        { systemPrompt: 'Sys', messages: [createUserMessage('hi')], tools },
        { outputSchema: schema },
        false,
      );
      expect(gemini.promptStructured).toBe(true);
      expect((gemini.body.generationConfig as any)?.responseSchema).toBeUndefined();
      expect((gemini.body.systemInstruction as any).parts[0].text).toContain(JSON.stringify(schema));
    });

    it('recovers OpenAI Responses function_call arguments from done events and maps incomplete content_filter', async () => {
      const doneOnlyFetch: typeof globalThis.fetch = async () => sseResponse([
        'event: response.output_item.added\ndata: {"type":"response.output_item.added","item":{"id":"fc_9","call_id":"call_9","type":"function_call","name":"lookup","arguments":""}}\n\n',
        'event: response.function_call_arguments.done\ndata: {"type":"response.function_call_arguments.done","item_id":"fc_9","arguments":"{\\"city\\":\\"Hangzhou\\"}"}\n\n',
        'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":5,"output_tokens":2,"total_tokens":7}}}\n\n',
      ]);
      const msg = await generateViaNativeLlm({
        endpoint: { family: 'openai', api: 'responses', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', token: 'sk', fetch: doneOnlyFetch },
        model: baseModel({ sdk: 'openai', id: 'gpt-5', api: 'openai-responses' }),
        context: { systemPrompt: '', messages: [createUserMessage('weather')] },
      });
      expect(msg.content.find((b) => b.type === 'toolCall')).toMatchObject({
        id: 'call_9',
        name: 'lookup',
        arguments: { city: 'Hangzhou' },
      });

      const filteredFetch: typeof globalThis.fetch = async () => sseResponse([
        'event: response.incomplete\ndata: {"type":"response.incomplete","response":{"status":"incomplete","incomplete_details":{"reason":"content_filter"},"usage":{"input_tokens":5,"output_tokens":0,"total_tokens":5}}}\n\n',
      ]);
      const filtered = await generateViaNativeLlm({
        endpoint: { family: 'openai', api: 'responses', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', token: 'sk', fetch: filteredFetch },
        model: baseModel({ sdk: 'openai', id: 'gpt-5', api: 'openai-responses' }),
        context: { systemPrompt: '', messages: [createUserMessage('blocked')] },
      });
      expect(filtered.stopReason).toBe('error');
      expect(filtered.errorMessage).toContain('content_filter');

      const itemDoneFetch: typeof globalThis.fetch = async () => sseResponse([
        'event: response.output_item.done\ndata: {"type":"response.output_item.done","item":{"id":"fc_10","call_id":"call_10","type":"function_call","name":"ping","arguments":"{\\"n\\":2}"}}\n\n',
        'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":4,"output_tokens":2,"total_tokens":6}}}\n\n',
      ]);
      const itemDone = await generateViaNativeLlm({
        endpoint: { family: 'openai', api: 'responses', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', token: 'sk', fetch: itemDoneFetch },
        model: baseModel({ sdk: 'openai', id: 'gpt-5', api: 'openai-responses' }),
        context: { systemPrompt: '', messages: [createUserMessage('ping')] },
      });
      expect(itemDone.content.find((b) => b.type === 'toolCall')).toMatchObject({ id: 'call_10', name: 'ping', arguments: { n: 2 } });
    });
  });

  describe('Streaming & proxy compatibility hardening', () => {
    it('classifies HTTP 200 { error } payloads as retryable NativeLlmHttpError instead of invalid_response and retries', async () => {
      let attempts = 0;
      const retryFetch: typeof globalThis.fetch = async () => {
        attempts += 1;
        if (attempts === 1) {
          return Response.json({ error: { message: 'rate limit exceeded', code: 429 } }, { status: 200 });
        }
        return Response.json({
          choices: [{ message: { content: 'recovered' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
        });
      };

      // First verify without retries: throws NativeLlmHttpError(429) classified as rate_limit
      let caught: unknown;
      try {
        await generateViaNativeLlm({
          endpoint: { family: 'openai-compatible', modelId: 'demo', baseUrl: 'https://proxy.test/v1', token: 'sk', fetch: retryFetch },
          model: baseModel({ sdk: 'openai-compatible' }),
          context: { systemPrompt: '', messages: [createUserMessage('hi')] },
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(NativeLlmHttpError);
      expect(classifyProviderError(caught)).toMatchObject({ kind: 'rate_limit', retryable: true, status: 429 });

      // Default 502 when no status/code is given on HTTP 200 { error }
      let defaultErr: unknown;
      try {
        await generateViaNativeLlm({
          endpoint: {
            family: 'openai-compatible',
            modelId: 'demo',
            baseUrl: 'https://proxy.test/v1',
            token: 'sk',
            fetch: async () => Response.json({ error: { message: 'upstream crashed' } }, { status: 200 }),
          },
          model: baseModel({ sdk: 'openai-compatible' }),
          context: { systemPrompt: '', messages: [createUserMessage('hi')] },
        });
      } catch (err) {
        defaultErr = err;
      }
      expect(defaultErr).toBeInstanceOf(NativeLlmHttpError);
      expect(classifyProviderError(defaultErr)).toMatchObject({ kind: 'server', retryable: true, status: 502 });

      // With maxRetries: 1, HTTP 200 { error: { code: 429 } } retries and succeeds
      attempts = 0;
      const recovered = await generateViaNativeLlm({
        endpoint: { family: 'openai-compatible', modelId: 'demo', baseUrl: 'https://proxy.test/v1', token: 'sk', fetch: retryFetch },
        model: baseModel({ sdk: 'openai-compatible' }),
        context: { systemPrompt: '', messages: [createUserMessage('hi')] },
        options: { maxRetries: 1 },
      });
      expect(attempts).toBe(2);
      expect(recovered.content).toEqual([{ type: 'text', text: 'recovered' }]);
    });

    it('isolates multiple streamed OpenAI Chat tool_calls when index is omitted', async () => {
      const fetchMock: typeof globalThis.fetch = async () => sseResponse([
        'data: {"choices":[{"delta":{"tool_calls":[{"id":"call_a","function":{"name":"alpha","arguments":"{\\"a\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"id":"call_a","function":{"arguments":"1}"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"id":"call_b","function":{"name":"beta","arguments":"{\\"b\\":2}"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
        'data: [DONE]\n\n',
      ]);

      const msg = await generateViaNativeLlm({
        endpoint: { family: 'openai-compatible', modelId: 'demo', baseUrl: 'https://proxy.test/v1', token: 'sk', fetch: fetchMock },
        model: baseModel({ sdk: 'openai-compatible' }),
        context: { systemPrompt: '', messages: [createUserMessage('call two tools')] },
      });
      const calls = msg.content.filter((b) => b.type === 'toolCall');
      expect(calls).toEqual([
        expect.objectContaining({ id: 'call_a', name: 'alpha', arguments: { a: 1 } }),
        expect.objectContaining({ id: 'call_b', name: 'beta', arguments: { b: 2 } }),
      ]);
    });

    it('handles plain object tool arguments in non-streaming OpenAI Chat and Responses without TypeError', async () => {
      const chatObjArgs = await generateViaNativeLlm({
        endpoint: {
          family: 'openai-compatible',
          modelId: 'demo',
          baseUrl: 'https://proxy.test/v1',
          token: 'sk',
          fetch: async () => Response.json({
            choices: [{ message: { tool_calls: [{ id: 'c1', type: 'function', function: { name: 'ping', arguments: { ok: true } } }] }, finish_reason: 'tool_calls' }],
          }),
        },
        model: baseModel({ sdk: 'openai-compatible' }),
        context: { systemPrompt: '', messages: [createUserMessage('ping')] },
      });
      expect(chatObjArgs.content.find((b) => b.type === 'toolCall')).toMatchObject({ id: 'c1', name: 'ping', arguments: { ok: true } });

      const respObjArgs = await generateViaNativeLlm({
        endpoint: {
          family: 'openai',
          api: 'responses',
          modelId: 'gpt-5',
          baseUrl: 'https://api.openai.com/v1',
          token: 'sk',
          fetch: async () => Response.json({
            status: 'completed',
            output: [{ type: 'function_call', call_id: 'c2', name: 'pong', arguments: { count: 3 } }],
          }),
        },
        model: baseModel({ sdk: 'openai', id: 'gpt-5', api: 'openai-responses' }),
        context: { systemPrompt: '', messages: [createUserMessage('pong')] },
      });
      expect(respObjArgs.content.find((b) => b.type === 'toolCall')).toMatchObject({ id: 'c2', name: 'pong', arguments: { count: 3 } });
    });

    it('isolates multiple Anthropic thinking block signatures by index and reads message_delta input/cache usage', async () => {
      const fetchMock: typeof globalThis.fetch = async () => sseResponse([
        'event: message_start\ndata: {"type":"message_start","message":{"usage":{}}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"first thought"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig-1"}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"thinking"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"thinking_delta","thinking":"second thought"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"signature_delta","signature":"sig-2"}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"text"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"Answer"}}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"input_tokens":15,"cache_read_input_tokens":5,"cache_creation_input_tokens":2,"output_tokens":9}}\n\n',
      ]);

      const msg = await generateViaNativeLlm({
        endpoint: { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', token: 'sk-ant', fetch: fetchMock },
        model: baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5', api: 'anthropic-messages' }),
        context: { systemPrompt: '', messages: [createUserMessage('hi')] },
      });

      expect(msg.content).toEqual([
        { type: 'thinking', thinking: 'first thought', providerOptions: { anthropic: { signature: 'sig-1' } } },
        { type: 'thinking', thinking: 'second thought', providerOptions: { anthropic: { signature: 'sig-2' } } },
        { type: 'text', text: 'Answer' },
      ]);
      expect(msg.usage).toMatchObject({ input: 22, output: 9, cacheRead: 5, cacheWrite: 2, totalTokens: 31 });
    });
  });

  describe('Non-image media handling across all 4 protocols', () => {
    const media = [
      { type: 'audio' as const, data: { media: { kind: 'base64' as const, value: 'YQ==', mime_type: 'audio/mp3' } } },
      { type: 'video' as const, data: { media: { kind: 'url' as const, value: 'gs://bucket/clip.mp4', mime_type: 'video/mp4' } } },
      { type: 'file' as const, data: { media: { kind: 'base64' as const, value: 'JVBERg==', mime_type: 'application/pdf', file_name: 'report.pdf' } } },
      { type: 'image' as const, data: { media: { kind: 'url' as const, value: 'https://cdn.example.test/img.png', mime_type: 'image/png' } } },
    ];
    const input = ['text', 'image', 'audio', 'video', 'file'] as const;

    it('Gemini encodes audio/pdf base64 as inlineData and gs:// or Google Files API URIs as fileData', () => {
      const req = encodeNativeRequest(
        'google',
        { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
        baseModel({ sdk: 'google', input: [...input] }),
        {
          systemPrompt: '',
          messages: [createUserMessage('check attachments', [
            ...media,
            { type: 'file', data: { media: { kind: 'url', value: 'https://generativelanguage.googleapis.com/v1beta/files/xyz', mime_type: 'application/pdf' } } },
            { type: 'video', data: { media: { kind: 'url', value: 'https://example.test/raw.mp4', mime_type: 'video/mp4', file_name: 'raw.mp4' } } },
          ])],
        },
        undefined,
        false,
      );
      const parts = (req.body.contents as any[])[0].parts;
      expect(parts).toContainEqual({ inlineData: { mimeType: 'audio/mp3', data: 'YQ==' } });
      expect(parts).toContainEqual({ inlineData: { mimeType: 'application/pdf', data: 'JVBERg==' } });
      expect(parts).toContainEqual({ fileData: { mimeType: 'video/mp4', fileUri: 'gs://bucket/clip.mp4' } });
      expect(parts).toContainEqual({ fileData: { mimeType: 'application/pdf', fileUri: 'https://generativelanguage.googleapis.com/v1beta/files/xyz' } });
      expect(parts).toContainEqual({ fileData: { mimeType: 'image/png', fileUri: 'https://cdn.example.test/img.png' } });
      expect(parts).toContainEqual({ text: '[附件: video/mp4 raw.mp4]' });
    });

    it('Anthropic encodes PDF base64 as document blocks and degrades unsupported non-image media to readable placeholders', async () => {
      const req = encodeNativeRequest(
        'anthropic',
        { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'anthropic', input: [...input] }),
        { systemPrompt: '', messages: [createUserMessage('check attachments', media)] },
        undefined,
        false,
      );
      const blocks = (req.body.messages as any[])[0].content;
      expect(blocks).toContainEqual({
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERg==' },
      });
      expect(blocks).toContainEqual(expect.objectContaining({ type: 'image', source: { type: 'url', url: 'https://cdn.example.test/img.png' } }));
      expect(blocks).toContainEqual({ type: 'text', text: '[附件: audio/mp3]' });
      expect(blocks).toContainEqual({ type: 'text', text: '[附件: video/mp4 gs://bucket/clip.mp4]' });

      // Also verify data: URL passed with kind:'url' converts to base64 document / inlineData rather than remote URL,
      // and onRequest observation redacts document bytes.
      const dataUrlReq = encodeNativeRequest(
        'anthropic',
        { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'anthropic', input: [...input] }),
        {
          systemPrompt: '',
          messages: [createUserMessage('pdf', [{ type: 'file', data: { media: { kind: 'url', value: 'data:application/pdf;base64,QUJD' } } }])],
        },
        undefined,
        false,
      );
      expect((dataUrlReq.body.messages as any[])[0].content).toContainEqual(expect.objectContaining({
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: 'QUJD' },
      }));

      let observedBody: unknown;
      await generateViaNativeLlm({
        endpoint: {
          family: 'anthropic',
          modelId: 'claude-sonnet-4-5',
          baseUrl: 'https://api.anthropic.com/v1',
          token: 'sk-ant',
          fetch: async () => Response.json({
            id: 'msg_pdf',
            type: 'message',
            role: 'assistant',
            model: 'claude-sonnet-4-5',
            content: [{ type: 'text', text: 'read' }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 5, output_tokens: 1 },
          }),
        },
        model: baseModel({ sdk: 'anthropic', input: [...input] }),
        context: {
          systemPrompt: '',
          messages: [createUserMessage('pdf', [{ type: 'file', data: { media: { kind: 'base64', value: 'SECRET_PDF_BYTES', mime_type: 'application/pdf' } } }])],
        },
        options: { onRequest: (obs) => { observedBody = obs; } },
      });
      expect(JSON.stringify(observedBody)).not.toContain('SECRET_PDF_BYTES');
      expect(JSON.stringify(observedBody)).toContain('"omitted":true');
    });

    it('OpenAI Chat and Responses degrade non-image media to readable placeholders instead of dropping them', () => {
      const chatReq = encodeNativeRequest(
        'openai-chat',
        { family: 'openai', modelId: 'gpt-4o', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'openai', id: 'gpt-4o', input: [...input] }),
        { systemPrompt: '', messages: [createUserMessage('check attachments', media)] },
        undefined,
        false,
      );
      const chatContent = (chatReq.body.messages as any[])[0].content;
      expect(chatContent).toContainEqual({ type: 'image_url', image_url: { url: 'https://cdn.example.test/img.png' } });
      expect(chatContent).toContainEqual({ type: 'text', text: '[附件: audio/mp3]' });
      expect(chatContent).toContainEqual({ type: 'text', text: '[附件: video/mp4 gs://bucket/clip.mp4]' });
      expect(chatContent).toContainEqual({ type: 'text', text: '[附件: application/pdf report.pdf]' });

      const respReq = encodeNativeRequest(
        'openai-responses',
        { family: 'openai', api: 'responses', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'openai', id: 'gpt-5', input: [...input] }),
        { systemPrompt: '', messages: [createUserMessage('check attachments', media)] },
        undefined,
        false,
      );
      const respContent = (respReq.body.input as any[])[0].content;
      expect(respContent).toContainEqual({ type: 'input_image', image_url: 'https://cdn.example.test/img.png' });
      expect(respContent).toContainEqual({ type: 'input_text', text: '[附件: application/pdf report.pdf]' });
      expect(respContent).toContainEqual({ type: 'input_text', text: '[附件: video/mp4 gs://bucket/clip.mp4]' });
    });
  });

  describe('native stream chunk timeout cancellation', () => {
    it('aborts the underlying fetch signal and cancels the locked stream on chunk timeout', async () => {
      let capturedSignal: AbortSignal | undefined;
      let streamCancelled = false;
      const hungBody = new ReadableStream<Uint8Array>({
        start() {
          // Intentionally never enqueues or closes to simulate a hung socket.
        },
        cancel() {
          streamCancelled = true;
        },
      });
      const fetchMock: typeof globalThis.fetch = async (_url, init) => {
        capturedSignal = init?.signal ?? undefined;
        return new Response(hungBody, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      };

      const stream = streamViaNativeLlm({
        endpoint: { family: 'openai', modelId: 'gpt-4o', baseUrl: 'https://api.openai.com/v1', token: 'sk-test', fetch: fetchMock },
        model: baseModel({ sdk: 'openai', id: 'gpt-4o', streamTimeout: { firstChunkMs: 30, chunkMs: 30 } }),
        context: { systemPrompt: '', messages: [createUserMessage('hi')] },
      });

      await expect(async () => {
        for await (const _event of stream) {
          // consume until timeout
        }
      }).rejects.toMatchObject({ name: 'TimeoutError' });

      expect(capturedSignal?.aborted).toBe(true);
      expect((capturedSignal?.reason as Error | undefined)?.name).toBe('TimeoutError');
      expect(streamCancelled).toBe(true);
    });

    it('aborts fetch signal and cancels locked SSE stream on generateViaNativeLlm fallback timeout', async () => {
      let capturedSignal: AbortSignal | undefined;
      let streamCancelled = false;
      const hungBody = new ReadableStream<Uint8Array>({
        start() {},
        cancel() {
          streamCancelled = true;
        },
      });
      const fetchMock: typeof globalThis.fetch = async (_url, init) => {
        capturedSignal = init?.signal ?? undefined;
        return new Response(hungBody, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      };

      await expect(generateViaNativeLlm({
        endpoint: { family: 'openai', modelId: 'gpt-4o', baseUrl: 'https://api.openai.com/v1', token: 'sk-test', fetch: fetchMock },
        model: baseModel({ sdk: 'openai', id: 'gpt-4o', streamTimeout: { firstChunkMs: 30, chunkMs: 30 } }),
        context: { systemPrompt: '', messages: [createUserMessage('hi')] },
      })).rejects.toMatchObject({ name: 'TimeoutError' });

      expect(capturedSignal?.aborted).toBe(true);
      expect(streamCancelled).toBe(true);
    });
  });
});
