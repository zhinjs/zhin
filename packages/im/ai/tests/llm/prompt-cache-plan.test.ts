import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  agentLoop,
  createAssistantMessageEventStream,
  createUserMessage,
  emitCachePlan,
  EMPTY_TOKEN_USAGE,
  mergeToolsAppendOnly,
  resolveCachePlanProtocol,
  supportsPromptCacheSdk,
  type AssistantMessage,
  type Context,
  type LlmCompletionPort,
  type LlmTool,
  type Model,
  type StreamOptions,
} from '../../src/index.js';
import { encodeNativeRequest } from '../../src/llm/native/protocols.js';
import { generateViaNativeLlm, streamViaNativeLlm } from '../../src/llm/native/native-stream.js';
import { RUNTIME_CONTEXT_MARKER } from '../../src/llm/types/runtime-context.js';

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
    contextWindow: 128_000,
    maxTokens: 4_096,
    ...overrides,
  };
}

function makeTool(name: string, extra?: Partial<LlmTool>): LlmTool {
  return {
    name,
    description: `Tool ${name}`,
    inputJsonSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
    ...extra,
  };
}

const STABLE_PREFIX = 'Stable system rules & persona. '.repeat(25).trim();
const SEP = '\n\n---\n\n';
const SCENE_GROUP_1 = '[scene_id:group_1;scene_type:group;]';
const SCENE_GROUP_2 = '[scene_id:group_2;scene_type:group;]';
const SYSTEM_G1 = `${STABLE_PREFIX}${SEP}${SCENE_GROUP_1}`;
const SYSTEM_G2 = `${STABLE_PREFIX}${SEP}${SCENE_GROUP_2}`;
const BREAKPOINT = STABLE_PREFIX.length + SEP.length;

describe('CachePlanEmitter (emitCachePlan)', () => {
  it('recognizes all cache-supporting SDKs including deepseek and google', () => {
    for (const sdk of ['anthropic', 'openai', 'openai-compatible', 'deepseek', 'google']) {
      expect(supportsPromptCacheSdk(sdk)).toBe(true);
    }
  });

  describe('Anthropic 4-breakpoint cache plan & wire emission', () => {
    it('places up to 4 ephemeral breakpoints across tools, stable system, L2 history tail, and tool-loop cursor', () => {
      const plan = emitCachePlan({
        protocol: 'anthropic',
        modelId: 'claude-sonnet-4-5',
        systemPrompt: SYSTEM_G1,
        systemPromptCacheBreakpoint: BREAKPOINT,
        hasTools: true,
        messages: [
          { role: 'user', cacheable: true },
          { role: 'assistant', cacheable: true },
          { role: 'user', cacheable: true },
          { role: 'assistant', cacheable: true },
          { role: 'user', cacheable: true },
        ],
      });

      expect(plan).toEqual({
        protocol: 'anthropic',
        enabled: true,
        system: { stable: STABLE_PREFIX, dynamic: SCENE_GROUP_1 },
        breakpoints: {
          tools: true,
          systemStable: true,
          historyTailIndex: 2,
          cursorIndex: 4,
          totalBreakpoints: 4,
        },
      });

      const assistantCall = (id: string): AssistantMessage => ({
        role: 'assistant',
        api: 'ai-sdk',
        provider: 'anthropic',
        model: 'claude-sonnet-4-5',
        timestamp: 1,
        usage: EMPTY_TOKEN_USAGE,
        stopReason: 'toolCalls',
        content: [{ type: 'toolCall', id, name: 'zebra_tool', arguments: { q: '1' } }],
      });
      const toolRes = (id: string) => ({
        role: 'toolResult' as const,
        toolCallId: id,
        toolName: 'zebra_tool',
        content: [{ type: 'text' as const, text: `res:${id}` }],
        isError: false,
        timestamp: 2,
      });
      const assistantReply = (text: string): AssistantMessage => ({
        role: 'assistant',
        api: 'ai-sdk',
        provider: 'anthropic',
        model: 'claude-sonnet-4-5',
        timestamp: 3,
        usage: EMPTY_TOKEN_USAGE,
        stopReason: 'stop',
        content: [{ type: 'text', text }],
      });
      const currentUserWithTail = {
        ...createUserMessage('current question'),
        content: [
          { type: 'text' as const, text: 'current question' },
          { type: 'text' as const, text: RUNTIME_CONTEXT_MARKER, perTurn: true },
          { type: 'text' as const, text: '[Turn context: volatile]', perTurn: true },
        ],
      };

      const encoded = encodeNativeRequest(
        'anthropic',
        { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5' }),
        {
          systemPrompt: SYSTEM_G1,
          systemPromptCacheBreakpoint: BREAKPOINT,
          messages: [
            createUserMessage('turn 1'),
            assistantCall('c1'),
            toolRes('c1'),
            assistantReply('first answer'),
            currentUserWithTail,
          ],
          tools: [makeTool('zebra_tool'), makeTool('alpha_tool')],
        },
        undefined,
        false,
      );

      const body = encoded.body as Record<string, any>;
      expect(body.system).toEqual([
        { type: 'text', text: STABLE_PREFIX, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: SCENE_GROUP_1 },
      ]);
      expect(body.tools.map((t: any) => t.name)).toEqual(['zebra_tool', 'alpha_tool']);
      expect(body.tools[0].cache_control).toBeUndefined();
      expect(body.tools[1].cache_control).toEqual({ type: 'ephemeral' });

      // L2 history tail before latest assistant (index 2: tool_result) and current user message (before runtime-context marker) at index 4.
      expect(body.messages[2].content.at(-1).cache_control).toEqual({ type: 'ephemeral' });
      expect(body.messages[4].content[0].cache_control).toEqual({ type: 'ephemeral' });
      expect(body.messages[4].content[2].cache_control).toBeUndefined();

      // Count total cache_control breakpoints across the whole request (max 4).
      const allMarkers = JSON.stringify(body).match(/"cache_control":\{"type":"ephemeral"\}/g) ?? [];
      expect(allMarkers.length).toBeLessThanOrEqual(4);
      expect(allMarkers.length).toBe(4);

      // Multi-step tool-loop cursor: prior tool_result and current tool_result are both marked.
      const toolLoopEncoded = encodeNativeRequest(
        'anthropic',
        { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5' }),
        {
          systemPrompt: SYSTEM_G1,
          systemPromptCacheBreakpoint: BREAKPOINT,
          messages: [
            createUserMessage('turn 1'),
            assistantCall('c1'),
            toolRes('c1'),
            assistantCall('c2'),
            toolRes('c2'),
          ],
          tools: [makeTool('zebra_tool')],
        },
        undefined,
        false,
      );
      const toolLoopBody = toolLoopEncoded.body as Record<string, any>;
      expect(toolLoopBody.messages[2].content.at(-1).cache_control).toEqual({ type: 'ephemeral' });
      expect(toolLoopBody.messages[4].content.at(-1).cache_control).toEqual({ type: 'ephemeral' });
      const loopMarkers = JSON.stringify(toolLoopBody).match(/"cache_control":\{"type":"ephemeral"\}/g) ?? [];
      expect(loopMarkers.length).toBe(4);
    });

    it('emits no cache_control and keeps single system string when promptCache is false', () => {
      const encoded = encodeNativeRequest(
        'anthropic',
        { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5' }),
        {
          systemPrompt: SYSTEM_G1,
          systemPromptCacheBreakpoint: BREAKPOINT,
          messages: [createUserMessage('hi')],
          tools: [makeTool('ping')],
        },
        { promptCache: false },
        false,
      );
      expect(JSON.stringify(encoded.body)).not.toContain('cache_control');
      expect(encoded.body.system).toBe(SYSTEM_G1);
    });
  });

  describe('OpenAI Chat & Responses prompt_cache_key emission', () => {
    it('derives stable scene-scoped prompt_cache_key when enabled without explicit key and avoids cross-group eviction', () => {
      const g1Chat = encodeNativeRequest(
        'openai-chat',
        { family: 'openai', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'openai', provider: 'openai', id: 'gpt-5' }),
        { systemPrompt: SYSTEM_G1, systemPromptCacheBreakpoint: BREAKPOINT, messages: [createUserMessage('hi')] },
        { sessionId: 'group-1' },
        false,
      );
      const g1ChatTurn2 = encodeNativeRequest(
        'openai-chat',
        { family: 'openai', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'openai', provider: 'openai', id: 'gpt-5' }),
        { systemPrompt: SYSTEM_G1, systemPromptCacheBreakpoint: BREAKPOINT, messages: [createUserMessage('hi 2')] },
        { sessionId: 'group-1' },
        false,
      );
      const g2Chat = encodeNativeRequest(
        'openai-chat',
        { family: 'openai', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'openai', provider: 'openai', id: 'gpt-5' }),
        { systemPrompt: SYSTEM_G2, systemPromptCacheBreakpoint: BREAKPOINT, messages: [createUserMessage('hi')] },
        { sessionId: 'group-2' },
        false,
      );

      expect(typeof g1Chat.body.prompt_cache_key).toBe('string');
      expect((g1Chat.body.prompt_cache_key as string).length).toBeLessThanOrEqual(64);
      expect(g1Chat.body.prompt_cache_key).toBe(g1ChatTurn2.body.prompt_cache_key);
      expect(g1Chat.body.prompt_cache_key).not.toBe(g2Chat.body.prompt_cache_key);

      // Even without sessionId, scene tail isolates Group 1 from Group 2 on Responses too.
      const g1Resp = encodeNativeRequest(
        'openai-responses',
        { family: 'openai', api: 'responses', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'openai', provider: 'openai', id: 'gpt-5' }),
        { systemPrompt: SYSTEM_G1, systemPromptCacheBreakpoint: BREAKPOINT, messages: [createUserMessage('hi')] },
        { promptCacheRetention: '24h' },
        false,
      );
      const g2Resp = encodeNativeRequest(
        'openai-responses',
        { family: 'openai', api: 'responses', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'openai', provider: 'openai', id: 'gpt-5' }),
        { systemPrompt: SYSTEM_G2, systemPromptCacheBreakpoint: BREAKPOINT, messages: [createUserMessage('hi')] },
        undefined,
        false,
      );

      expect(typeof g1Resp.body.prompt_cache_key).toBe('string');
      expect(g1Resp.body.prompt_cache_retention).toBe('24h');
      expect(g1Resp.body.prompt_cache_key).not.toBe(g2Resp.body.prompt_cache_key);

      // Explicit promptCacheKey overrides derived key; very long sessionId stays <= 64 chars.
      const explicitResp = encodeNativeRequest(
        'openai-responses',
        { family: 'openai', api: 'responses', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'openai', provider: 'openai', id: 'gpt-5' }),
        { systemPrompt: 'sys', messages: [createUserMessage('hi')] },
        { promptCacheKey: 'custom:route:key', promptCacheRetention: 'in_memory' },
        false,
      );
      expect(explicitResp.body.prompt_cache_key).toBe('custom:route:key');
      expect(explicitResp.body.prompt_cache_retention).toBe('in_memory');

      const longSessionPlan = emitCachePlan({
        protocol: 'openai-chat',
        family: 'openai',
        provider: 'openai',
        modelId: 'gpt-5.4-mini',
        sessionId: 'very-long-session-identifier-'.repeat(5),
      });
      expect(longSessionPlan.protocol).toBe('openai-chat');
      if (longSessionPlan.protocol === 'openai-chat') {
        expect(longSessionPlan.promptCacheKey).toBeDefined();
        expect(longSessionPlan.promptCacheKey!.length).toBeLessThanOrEqual(64);
      }
    });

    it('never leaks prompt_cache_key to non-opted openai-compatible endpoints, driver-routed models, or disabled cache', () => {
      const strictCompat = encodeNativeRequest(
        'openai-chat',
        { family: 'openai-compatible', modelId: 'llama-3', baseUrl: 'https://strict-gw.test/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'openai-compatible', id: 'llama-3' }),
        { systemPrompt: SYSTEM_G1, systemPromptCacheBreakpoint: BREAKPOINT, messages: [createUserMessage('hi')] },
        { sessionId: 'group-1', promptCacheKey: 'explicit-should-not-leak' },
        false,
      );
      expect(strictCompat.body).not.toHaveProperty('prompt_cache_key');
      expect(strictCompat.body).not.toHaveProperty('prompt_cache_retention');

      const optedCompat = encodeNativeRequest(
        'openai-chat',
        { family: 'openai-compatible', modelId: 'gpt-proxy', baseUrl: 'https://gw.test/v1', compat: { promptCacheKey: true }, fetch: globalThis.fetch },
        baseModel({ sdk: 'openai-compatible', id: 'gpt-proxy', compat: { promptCacheKey: true } }),
        { systemPrompt: SYSTEM_G1, systemPromptCacheBreakpoint: BREAKPOINT, messages: [createUserMessage('hi')] },
        { sessionId: 'group-1' },
        false,
      );
      expect(typeof optedCompat.body.prompt_cache_key).toBe('string');

      const driverOwned = encodeNativeRequest(
        'openai-responses',
        { family: 'openai', api: 'responses', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'openai', id: 'gpt-5', promptCacheRouting: 'driver' }),
        { systemPrompt: 'sys', messages: [createUserMessage('hi')] },
        { sessionId: 'group-1' },
        false,
      );
      expect(driverOwned.body).not.toHaveProperty('prompt_cache_key');

      const disabled = encodeNativeRequest(
        'openai-chat',
        { family: 'openai', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        baseModel({ sdk: 'openai', id: 'gpt-5' }),
        { systemPrompt: 'sys', messages: [createUserMessage('hi')] },
        { promptCache: false, sessionId: 'group-1', promptCacheKey: 'k' },
        false,
      );
      expect(disabled.body).not.toHaveProperty('prompt_cache_key');
    });
  });

  describe('Google Gemini systemPromptCacheBreakpoint splitting', () => {
    it('places only stable prefix in systemInstruction and moves dynamic tail into contents for cache prefix stability', () => {
      const tools = [makeTool('weather'), makeTool('search')];
      const g1 = encodeNativeRequest(
        'google',
        { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
        baseModel({ sdk: 'google', id: 'gemini-2.5-flash' }),
        {
          systemPrompt: SYSTEM_G1,
          systemPromptCacheBreakpoint: BREAKPOINT,
          messages: [createUserMessage('What is the weather?')],
          tools,
        },
        undefined,
        false,
      );
      const g2 = encodeNativeRequest(
        'google',
        { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
        baseModel({ sdk: 'google', id: 'gemini-2.5-flash' }),
        {
          systemPrompt: SYSTEM_G2,
          systemPromptCacheBreakpoint: BREAKPOINT,
          messages: [createUserMessage('Hi from another group')],
          tools,
        },
        undefined,
        false,
      );

      // systemInstruction contains ONLY the stable prefix, identical across scenes/groups.
      expect(g1.body.systemInstruction).toEqual({ parts: [{ text: STABLE_PREFIX }] });
      expect(g2.body.systemInstruction).toEqual({ parts: [{ text: STABLE_PREFIX }] });
      expect(JSON.stringify(g1.body.systemInstruction)).not.toContain(SCENE_GROUP_1);
      expect(JSON.stringify(g1.body.tools)).toBe(JSON.stringify(g2.body.tools));

      // Dynamic tail is merged cleanly into the leading user turn's parts (no consecutive user turns).
      expect(g1.body.contents).toEqual([{ role: 'user', parts: [{ text: SCENE_GROUP_1 }, { text: 'What is the weather?' }] }]);
      expect(g2.body.contents).toEqual([{ role: 'user', parts: [{ text: SCENE_GROUP_2 }, { text: 'Hi from another group' }] }]);
      expect(g1.observation.system).toBe(STABLE_PREFIX);

      // When promptCache is disabled, falls back to single full systemInstruction without splitting.
      const uncached = encodeNativeRequest(
        'google',
        { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
        baseModel({ sdk: 'google', id: 'gemini-2.5-flash' }),
        {
          systemPrompt: SYSTEM_G1,
          systemPromptCacheBreakpoint: BREAKPOINT,
          messages: [createUserMessage('hi')],
        },
        { promptCache: false },
        false,
      );
      expect(uncached.body.systemInstruction).toEqual({ parts: [{ text: SYSTEM_G1 }] });
      expect(uncached.body.contents).toEqual([{ role: 'user', parts: [{ text: 'hi' }] }]);

      // With outputSchema + tools + systemPromptCacheBreakpoint, the structured instruction joins the stable systemInstruction and only the scene goes with the contents.
      const schema = { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] };
      const structured = encodeNativeRequest(
        'google',
        { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
        baseModel({ sdk: 'google', id: 'gemini-2.5-flash' }),
        {
          systemPrompt: SYSTEM_G1,
          systemPromptCacheBreakpoint: BREAKPOINT,
          messages: [createUserMessage('hi')],
          tools,
        },
        { outputSchema: schema },
        false,
      );
      expect(structured.promptStructured).toBe(true);
      const systemText = (structured.body.systemInstruction as any).parts[0].text as string;
      expect(systemText.startsWith(STABLE_PREFIX)).toBe(true);
      expect(systemText).toContain(JSON.stringify(schema));
      const firstContentText = (structured.body.contents as any[])[0].parts[0].text as string;
      expect(firstContentText).toBe(SCENE_GROUP_1);
    });
  });

  describe('DeepSeek prefix preservation and cache metadata', () => {
    it('emits an enabled automatic-prefix cache plan and preserves cache hit/miss tokens', async () => {
      const protocol = resolveCachePlanProtocol('openai-chat', 'deepseek');
      expect(protocol).toBe('deepseek');
      const plan = emitCachePlan({
        protocol,
        family: 'deepseek',
        provider: 'deepseek',
        modelId: 'deepseek-chat',
        systemPrompt: SYSTEM_G1,
        systemPromptCacheBreakpoint: BREAKPOINT,
        hasTools: true,
      });
      expect(plan).toMatchObject({
        protocol: 'deepseek',
        enabled: true,
        preservePrefixOrder: true,
        suppressCacheMetadata: false,
        acceptsPromptCacheKey: false,
      });

      const encoded = encodeNativeRequest(
        'openai-chat',
        { family: 'deepseek', modelId: 'deepseek-chat', baseUrl: 'https://api.deepseek.com', fetch: globalThis.fetch },
        baseModel({ sdk: 'deepseek', id: 'deepseek-chat' }),
        {
          systemPrompt: SYSTEM_G1,
          systemPromptCacheBreakpoint: BREAKPOINT,
          messages: [createUserMessage('hi')],
          tools: [makeTool('z_first'), makeTool('a_second')],
        },
        { sessionId: 'group-1' },
        false,
      );
      expect(encoded.body).not.toHaveProperty('prompt_cache_key');
      expect((encoded.body.messages as any[])[0]).toEqual({ role: 'system', content: SYSTEM_G1 });
      expect(((encoded.body.messages as any[])[0].content as string).startsWith(STABLE_PREFIX)).toBe(true);
      expect((encoded.body.tools as any[]).map((t) => t.function.name)).toEqual(['z_first', 'a_second']);

      // Streaming & non-streaming both preserve DeepSeek prompt_cache_hit_tokens & prompt_cache_miss_tokens.
      const streamMsg = await (async () => {
        const chunks = [
          'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":100,"completion_tokens":5,"total_tokens":105,"prompt_cache_hit_tokens":64,"prompt_cache_miss_tokens":36}}\n\n',
          'data: [DONE]\n\n',
        ];
        const encoder = new TextEncoder();
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            for (const chunk of chunks) c.enqueue(encoder.encode(chunk));
            c.close();
          },
        });
        let finalMsg: AssistantMessage | undefined;
        for await (const ev of streamViaNativeLlm({
          endpoint: {
            family: 'deepseek',
            modelId: 'deepseek-chat',
            baseUrl: 'https://api.deepseek.com',
            token: 'sk',
            fetch: async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
          },
          model: baseModel({ sdk: 'deepseek', id: 'deepseek-chat' }),
          context: { systemPrompt: SYSTEM_G1, messages: [createUserMessage('hi')] },
        })) {
          if (ev.type === 'done') finalMsg = ev.message;
        }
        return finalMsg!;
      })();
      expect(streamMsg.usage).toMatchObject({
        input: 100,
        output: 5,
        cacheRead: 64,
        cacheWrite: 36,
        reported: { cacheRead: true, cacheWrite: true },
      });

      const nonStreamMsg = await generateViaNativeLlm({
        endpoint: {
          family: 'deepseek',
          modelId: 'deepseek-chat',
          baseUrl: 'https://api.deepseek.com',
          token: 'sk',
          fetch: async () => Response.json({
            choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105, prompt_cache_hit_tokens: 80, prompt_cache_miss_tokens: 20 },
          }),
        },
        model: baseModel({ sdk: 'deepseek', id: 'deepseek-chat' }),
        context: { systemPrompt: SYSTEM_G1, messages: [createUserMessage('hi')] },
      });
      expect(nonStreamMsg.usage).toMatchObject({
        input: 100,
        output: 5,
        cacheRead: 80,
        cacheWrite: 20,
        reported: { cacheRead: true, cacheWrite: true },
      });
    });
  });
});

describe('Answering-step tool retention & toolChoice: none across protocols', () => {
  it('encodes toolChoice: none cleanly across all 4 native protocols while keeping tools intact', () => {
    const tools = [makeTool('z_tool'), makeTool('a_tool')];
    const ctx: Context = { systemPrompt: 'sys', messages: [createUserMessage('answer now')], tools };

    const chat = encodeNativeRequest(
      'openai-chat',
      { family: 'openai', modelId: 'gpt-4o', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
      baseModel({ sdk: 'openai', id: 'gpt-4o' }),
      ctx,
      { toolChoice: 'none' },
      false,
    );
    expect(chat.body.tools).toHaveLength(2);
    expect(chat.body.tool_choice).toBe('none');

    const responses = encodeNativeRequest(
      'openai-responses',
      { family: 'openai', api: 'responses', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
      baseModel({ sdk: 'openai', id: 'gpt-5' }),
      ctx,
      { toolChoice: 'none' },
      false,
    );
    expect(responses.body.tools).toHaveLength(2);
    expect(responses.body.tool_choice).toBe('none');

    const anthropic = encodeNativeRequest(
      'anthropic',
      { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', fetch: globalThis.fetch },
      baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5' }),
      ctx,
      { toolChoice: 'none', thinkingLevel: 'medium', maxTokens: 8192 },
      false,
    );
    expect(anthropic.body.tools).toHaveLength(2);
    expect(anthropic.body.thinking).toEqual({ type: 'enabled', budget_tokens: 4096 });
    expect(anthropic.body.tool_choice).toEqual({ type: 'none' });

    const google = encodeNativeRequest(
      'google',
      { family: 'google', modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
      baseModel({ sdk: 'google', id: 'gemini-2.5-flash' }),
      ctx,
      { toolChoice: 'none' },
      false,
    );
    expect(google.body.tools).toHaveLength(1);
    expect((google.body.tools as any[])[0].functionDeclarations).toHaveLength(2);
    expect(google.body.toolConfig).toEqual({ functionCallingConfig: { mode: 'NONE' } });

    // Without tools, toolChoice does not emit invalid tool_choice/toolConfig fields.
    const noToolsAnthropic = encodeNativeRequest(
      'anthropic',
      { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', fetch: globalThis.fetch },
      baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5' }),
      { systemPrompt: 'sys', messages: [createUserMessage('hi')] },
      { toolChoice: 'none' },
      false,
    );
    expect(noToolsAnthropic.body.tool_choice).toBeUndefined();
  });

  it('agentLoop retains exact tools array and sets toolChoice: none when transitioning to answering step', async () => {
    const tools = [makeTool('z_search'), makeTool('prepare_reply')];
    let answering = false;
    const recordedCalls: Array<{
      toolNames: string[] | undefined;
      toolChoice: StreamOptions['toolChoice'];
      wireToolPrefix: string;
    }> = [];

    const transport: LlmCompletionPort = {
      async complete(_model, context, options) {
        const encoded = encodeNativeRequest(
          'anthropic',
          { family: 'anthropic', modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', fetch: globalThis.fetch },
          baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5' }),
          context,
          options,
          false,
        );
        recordedCalls.push({
          toolNames: context.tools?.map((t) => t.name),
          toolChoice: options?.toolChoice,
          wireToolPrefix: JSON.stringify(encoded.body.tools),
        });
        if (recordedCalls.length === 1) {
          return {
            role: 'assistant',
            api: 'ai-sdk',
            provider: 'anthropic',
            model: 'claude-sonnet-4-5',
            timestamp: 1,
            usage: EMPTY_TOKEN_USAGE,
            stopReason: 'toolCalls',
            content: [{ type: 'toolCall', id: 'call_prep', name: 'prepare_reply', arguments: { q: 'done' } }],
          };
        }
        return {
          role: 'assistant',
          api: 'ai-sdk',
          provider: 'anthropic',
          model: 'claude-sonnet-4-5',
          timestamp: 2,
          usage: EMPTY_TOKEN_USAGE,
          stopReason: 'stop',
          content: [{ type: 'text', text: 'Final answer' }],
        };
      },
      async completeSimple(m, c, o) {
        return this.complete(m, c, o);
      },
    };

    for await (const _ev of agentLoop(
      createUserMessage('go'),
      { systemPrompt: SYSTEM_G1, systemPromptCacheBreakpoint: BREAKPOINT, messages: [], tools },
      {
        model: baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5' }),
        transport,
        isAnswering: () => answering,
        shouldRecompleteAfterTool: (res) => res.role === 'toolResult' && res.toolName === 'prepare_reply',
        executeTool: async (call) => {
          answering = true;
          return {
            role: 'toolResult',
            toolCallId: call.id,
            toolName: call.name,
            content: [{ type: 'text', text: 'Ready to answer' }],
            isError: false,
            timestamp: Date.now(),
          };
        },
      },
    )) { /* drain */ }

    expect(recordedCalls).toHaveLength(2);
    expect(recordedCalls[0]!.toolNames).toEqual(['z_search', 'prepare_reply']);
    expect(recordedCalls[0]!.toolChoice).toBeUndefined();
    expect(recordedCalls[1]!.toolNames).toEqual(['z_search', 'prepare_reply']);
    expect(recordedCalls[1]!.toolChoice).toBe('none');
    expect(recordedCalls[1]!.wireToolPrefix).toBe(recordedCalls[0]!.wireToolPrefix);
  });

  it('agentLoop preserves tools and switches to toolChoice: none if refreshTools returns [] mid-session', async () => {
    const tools = [makeTool('z_search'), makeTool('prepare_reply')];
    const recordedCalls: Array<{ toolNames: string[] | undefined; toolChoice: StreamOptions['toolChoice'] }> = [];
    let refreshedEmpty = false;

    const transport: LlmCompletionPort = {
      async complete(_model, context, options) {
        recordedCalls.push({
          toolNames: context.tools?.map((t) => t.name),
          toolChoice: options?.toolChoice,
        });
        if (recordedCalls.length === 1) {
          return {
            role: 'assistant',
            api: 'ai-sdk',
            provider: 'openai',
            model: 'gpt-5',
            timestamp: 1,
            usage: EMPTY_TOKEN_USAGE,
            stopReason: 'toolCalls',
            content: [{ type: 'toolCall', id: 'call_prep', name: 'prepare_reply', arguments: { q: 'done' } }],
          };
        }
        return {
          role: 'assistant',
          api: 'ai-sdk',
          provider: 'openai',
          model: 'gpt-5',
          timestamp: 2,
          usage: EMPTY_TOKEN_USAGE,
          stopReason: 'stop',
          content: [{ type: 'text', text: 'Final answer' }],
        };
      },
      async completeSimple(m, c, o) {
        return this.complete(m, c, o);
      },
    };

    for await (const _ev of agentLoop(
      createUserMessage('go'),
      { systemPrompt: 'sys', messages: [], tools },
      {
        model: baseModel({ sdk: 'openai', id: 'gpt-5' }),
        transport,
        refreshTools: async () => (refreshedEmpty ? [] : tools),
        shouldRecompleteAfterTool: () => true,
        executeTool: async (call) => {
          refreshedEmpty = true;
          return {
            role: 'toolResult',
            toolCallId: call.id,
            toolName: call.name,
            content: [{ type: 'text', text: 'Ready' }],
            isError: false,
            timestamp: Date.now(),
          };
        },
      },
    )) { /* drain */ }

    expect(recordedCalls).toHaveLength(2);
    expect(recordedCalls[0]).toEqual({ toolNames: ['z_search', 'prepare_reply'], toolChoice: undefined });
    expect(recordedCalls[1]).toEqual({ toolNames: ['z_search', 'prepare_reply'], toolChoice: 'none' });
  });
});

describe('Append-only tool ordering across agentLoop and native protocols', () => {
  it('mergeToolsAppendOnly appends a deferred tool when it is loaded, whatever its old slot', () => {
    const tool = (name: string, deferLoading?: true): LlmTool => ({ name, description: name, inputJsonSchema: { type: 'object' }, ...(deferLoading ? { deferLoading } : {}) });
    const start = [tool('discover'), tool('a', true), tool('b', true)];
    const second = mergeToolsAppendOnly(start, [tool('discover'), tool('b'), tool('a', true)]);
    const third = mergeToolsAppendOnly(second, [tool('discover'), tool('b'), tool('a')]);
    const eager = (tools: readonly LlmTool[]) => tools.filter(entry => !entry.deferLoading).map(entry => entry.name);
    expect([start, second, third].map(eager)).toEqual([['discover'], ['discover', 'b'], ['discover', 'b', 'a']]);
  });

  it('mergeToolsAppendOnly keeps existing prefix order and appends new tools at the end', () => {
    const initial = [makeTool('z_weather'), makeTool('m_search')];
    const incomingSorted = [makeTool('a_calc'), makeTool('m_search'), makeTool('z_weather'), makeTool('b_time')];
    const merged = mergeToolsAppendOnly(initial, incomingSorted);
    expect(merged.map((t) => t.name)).toEqual(['z_weather', 'm_search', 'a_calc', 'b_time']);
  });

  it('preserves append-only tool wire prefix across all 4 native protocols when deferred tools load mid-session', () => {
    const initial = [makeTool('z_weather'), makeTool('load_tool')];
    const expanded = mergeToolsAppendOnly(initial, [makeTool('a_calc'), makeTool('load_tool'), makeTool('z_weather')]);

    const cases = [
      {
        protocol: 'openai-chat' as const,
        endpoint: { family: 'openai' as const, modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        model: baseModel({ sdk: 'openai', id: 'gpt-5' }),
        names: (body: Record<string, any>) => (body.tools as any[]).map((t) => t.function.name),
        prefix: (body: Record<string, any>) => body.tools.slice(0, 2),
      },
      {
        protocol: 'openai-responses' as const,
        endpoint: { family: 'openai' as const, api: 'responses', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
        model: baseModel({ sdk: 'openai', id: 'gpt-5' }),
        names: (body: Record<string, any>) => (body.tools as any[]).map((t) => t.name),
        prefix: (body: Record<string, any>) => body.tools.slice(0, 2),
      },
      {
        protocol: 'anthropic' as const,
        endpoint: { family: 'anthropic' as const, modelId: 'claude-sonnet-4-5', baseUrl: 'https://api.anthropic.com/v1', fetch: globalThis.fetch },
        model: baseModel({ sdk: 'anthropic', id: 'claude-sonnet-4-5' }),
        names: (body: Record<string, any>) => (body.tools as any[]).map((t) => t.name),
        prefix: (body: Record<string, any>) =>
          body.tools.slice(0, 2).map(({ cache_control: _cc, ...rest }: any) => rest),
      },
      {
        protocol: 'google' as const,
        endpoint: { family: 'google' as const, modelId: 'gemini-2.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', fetch: globalThis.fetch },
        model: baseModel({ sdk: 'google', id: 'gemini-2.5-flash' }),
        names: (body: Record<string, any>) => (body.tools[0].functionDeclarations as any[]).map((t) => t.name),
        prefix: (body: Record<string, any>) => body.tools[0].functionDeclarations.slice(0, 2),
      },
    ];

    for (const c of cases) {
      const before = encodeNativeRequest(
        c.protocol,
        c.endpoint,
        c.model,
        { systemPrompt: 'sys', messages: [createUserMessage('hi')], tools: initial },
        undefined,
        false,
      );
      const after = encodeNativeRequest(
        c.protocol,
        c.endpoint,
        c.model,
        { systemPrompt: 'sys', messages: [createUserMessage('hi')], tools: expanded },
        undefined,
        false,
      );
      expect(c.names(before.body)).toEqual(['z_weather', 'load_tool']);
      expect(c.names(after.body)).toEqual(['z_weather', 'load_tool', 'a_calc']);
      expect(JSON.stringify(c.prefix(after.body))).toBe(JSON.stringify(c.prefix(before.body)));
    }
  });

  it('agentLoop keeps previously-sent tools at the front when refreshTools returns alphabetically sorted tools', async () => {
    const zTool = makeTool('z_resident');
    const loadTool = makeTool('load_tool');
    const aTool = makeTool('a_deferred');
    let loaded = false;
    const seenToolOrders: string[][] = [];

    const transport: LlmCompletionPort = {
      async complete(_model, context) {
        seenToolOrders.push((context.tools ?? []).map((t) => t.name));
        if (seenToolOrders.length === 1) {
          return {
            role: 'assistant',
            api: 'ai-sdk',
            provider: 'openai',
            model: 'gpt-5',
            timestamp: 1,
            usage: EMPTY_TOKEN_USAGE,
            stopReason: 'toolCalls',
            content: [{ type: 'toolCall', id: 'call_load', name: 'load_tool', arguments: { q: 'a_deferred' } }],
          };
        }
        return {
          role: 'assistant',
          api: 'ai-sdk',
          provider: 'openai',
          model: 'gpt-5',
          timestamp: 2,
          usage: EMPTY_TOKEN_USAGE,
          stopReason: 'stop',
          content: [{ type: 'text', text: 'done' }],
        };
      },
      async completeSimple(m, c, o) {
        return this.complete(m, c, o);
      },
    };

    for await (const _ev of agentLoop(
      createUserMessage('load a_deferred'),
      { systemPrompt: 'sys', messages: [], tools: [zTool, loadTool] },
      {
        model: baseModel({ sdk: 'openai', id: 'gpt-5' }),
        transport,
        // Intentionally returns alphabetically sorted array to verify agentLoop preserves append-only prefix.
        refreshTools: async () => (loaded ? [aTool, loadTool, zTool] : [loadTool, zTool]),
        shouldRecompleteAfterTool: () => true,
        executeTool: async (call) => {
          loaded = true;
          return {
            role: 'toolResult',
            toolCallId: call.id,
            toolName: call.name,
            content: [{ type: 'text', text: 'loaded a_deferred' }],
            isError: false,
            timestamp: Date.now(),
          };
        },
      },
    )) { /* drain */ }

    expect(seenToolOrders).toEqual([
      ['z_resident', 'load_tool'],
      ['z_resident', 'load_tool', 'a_deferred'],
    ]);
  });

  it('agentLoop appends auto-loaded missing tools at the end rather than re-sorting', async () => {
    const zTool = makeTool('z_resident');
    const aMissing = makeTool('a_missing');
    const seenToolOrders: string[][] = [];

    const transport: LlmCompletionPort = {
      async complete(_model, context) {
        seenToolOrders.push((context.tools ?? []).map((t) => t.name));
        if (seenToolOrders.length === 1) {
          return {
            role: 'assistant',
            api: 'ai-sdk',
            provider: 'openai',
            model: 'gpt-5',
            timestamp: 1,
            usage: EMPTY_TOKEN_USAGE,
            stopReason: 'toolCalls',
            content: [{ type: 'toolCall', id: 'call_missing', name: 'a_missing', arguments: { q: 'hi' } }],
          };
        }
        return {
          role: 'assistant',
          api: 'ai-sdk',
          provider: 'openai',
          model: 'gpt-5',
          timestamp: 2,
          usage: EMPTY_TOKEN_USAGE,
          stopReason: 'stop',
          content: [{ type: 'text', text: 'done' }],
        };
      },
      async completeSimple(m, c, o) {
        return this.complete(m, c, o);
      },
    };

    for await (const _ev of agentLoop(
      createUserMessage('run a_missing'),
      { systemPrompt: 'sys', messages: [], tools: [zTool] },
      {
        model: baseModel({ sdk: 'openai', id: 'gpt-5' }),
        transport,
        resolveMissingTool: async (name) => (name === 'a_missing' ? aMissing : undefined),
        executeTool: async (call) => ({
          role: 'toolResult',
          toolCallId: call.id,
          toolName: call.name,
          content: [{ type: 'text', text: 'ok' }],
          isError: false,
          timestamp: Date.now(),
        }),
      },
    )) { /* drain */ }

    expect(seenToolOrders).toEqual([
      ['z_resident'],
      ['z_resident', 'a_missing'],
    ]);
  });

  it('keeps z.object schema tools working alongside append-only ordering', () => {
    const t1: LlmTool = { name: 'z_zod', description: 'z', parameters: z.object({ a: z.string() }) };
    const t2: LlmTool = { name: 'a_zod', description: 'a', parameters: z.object({ b: z.number() }) };
    const encoded = encodeNativeRequest(
      'openai-chat',
      { family: 'openai', modelId: 'gpt-5', baseUrl: 'https://api.openai.com/v1', fetch: globalThis.fetch },
      baseModel({ sdk: 'openai', id: 'gpt-5' }),
      { systemPrompt: 'sys', messages: [createUserMessage('hi')], tools: [t1, t2] },
      undefined,
      false,
    );
    expect((encoded.body.tools as any[]).map((t) => t.function.name)).toEqual(['z_zod', 'a_zod']);
  });
});
