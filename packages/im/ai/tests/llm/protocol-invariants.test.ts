import { describe, expect, it } from 'vitest';
import { getProtocolDriver } from '../../src/llm/protocols/registry.js';
import type { NativeProtocol } from '../../src/llm/protocols/types.js';
import { createUserMessage } from '../../src/llm/types/agent-message.js';
import type { Model } from '../../src/llm/types/model.js';
import type { LlmTool } from '../../src/llm/types/tool.js';

const dummyFetch = async () => new Response();

function makeModel(overrides: Partial<Model>): Model {
  return {
    id: 'demo-model',
    name: 'demo-model',
    api: 'openai-completions',
    provider: 'demo',
    sdk: 'openai',
    baseUrl: 'https://example.test/v1',
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 4096,
    ...overrides,
  };
}

const unifiedToolsWithDeferred: LlmTool[] = [
  { name: 'weather', description: 'Check weather', inputJsonSchema: { type: 'object', properties: {} } },
  { name: 'discover', description: 'Find tools', discoveryFallback: true, inputJsonSchema: { type: 'object', properties: {} } },
  { name: 'load_tool', description: 'Load tools', discoveryFallback: true, inputJsonSchema: { type: 'object', properties: {} } },
  { name: 'calendar_create', description: 'Create event', deferLoading: true, inputJsonSchema: { type: 'object', properties: {} } },
  { name: 'github_issue', description: 'File issue', deferLoading: true, inputJsonSchema: { type: 'object', properties: {} } },
];

const unifiedToolsWithoutDeferred: LlmTool[] = [
  { name: 'weather', description: 'Check weather', inputJsonSchema: { type: 'object', properties: {} } },
  { name: 'discover', description: 'Find tools', discoveryFallback: true, inputJsonSchema: { type: 'object', properties: {} } },
  { name: 'load_tool', description: 'Load tools', discoveryFallback: true, inputJsonSchema: { type: 'object', properties: {} } },
];

function wireToolNames(protocol: NativeProtocol, body: Record<string, unknown>): string[] {
  const tools = body.tools;
  if (!Array.isArray(tools)) return [];
  if (protocol === 'google') {
    const first = tools[0] as { functionDeclarations?: Array<{ name: string }> } | undefined;
    return (first?.functionDeclarations ?? []).map((t) => t.name);
  }
  if (protocol === 'openai-chat') {
    return tools.map((t: Record<string, unknown>) => ((t.function as Record<string, unknown>)?.name as string));
  }
  return tools.map((t: Record<string, unknown>) => String(t.name));
}

describe('Cross-protocol invariants (unified deferred tools, capabilities, reasoning guards)', () => {
  it('declares explicit capabilities on all 4 registered drivers', () => {
    expect(getProtocolDriver('anthropic').capabilities).toEqual({
      nativeDeferredTools: true,
      explicitPromptCache: true,
      nativeStructuredOutput: true,
    });
    for (const protocol of ['openai-chat', 'openai-responses', 'google'] as const) {
      expect(getProtocolDriver(protocol).capabilities).toEqual({
        nativeDeferredTools: false,
        explicitPromptCache: false,
        nativeStructuredOutput: true,
      });
    }
  });

  it('translates one unified tool list to native tool search on Anthropic and local discover/load_tool on all other protocols', () => {
    // Anthropic: native server-side tool search
    const anthropic = getProtocolDriver('anthropic').encodeRequest({
      endpoint: { family: 'anthropic', modelId: 'claude-sonnet-5-5', baseUrl: 'https://api.anthropic.com/v1', token: 'sk', fetch: dummyFetch },
      model: makeModel({ sdk: 'anthropic', id: 'claude-sonnet-5-5' }),
      context: { systemPrompt: 'sys', messages: [createUserMessage('hi')], tools: unifiedToolsWithDeferred },
      stream: true,
    });
    expect(anthropic.headers['anthropic-beta']).toBe('advanced-tool-use-2025-11-20');
    expect(wireToolNames('anthropic', anthropic.body)).toEqual([
      'tool_search_tool_bm25',
      'weather',
      'calendar_create',
      'github_issue',
    ]);
    const anthropicTools = anthropic.body.tools as Array<Record<string, unknown>>;
    expect(anthropicTools.find((t) => t.name === 'weather')?.cache_control).toEqual({ type: 'ephemeral' });
    expect(anthropicTools.some((t) => t.defer_loading === true && t.cache_control !== undefined)).toBe(false);

    // MiniMax (Anthropic wire family, no native deferred tools): falls back to discover + load_tool
    const minimax = getProtocolDriver('anthropic').encodeRequest({
      endpoint: { family: 'minimax', modelId: 'MiniMax-M1', baseUrl: 'https://api.minimax.chat/anthropic/v1', token: 'sk', fetch: dummyFetch },
      model: makeModel({ sdk: 'minimax', id: 'MiniMax-M1' }),
      context: { systemPrompt: 'sys', messages: [createUserMessage('hi')], tools: unifiedToolsWithDeferred },
      stream: true,
    });
    expect(minimax.headers['anthropic-beta']).toBeUndefined();
    expect(wireToolNames('anthropic', minimax.body)).toEqual(['weather', 'discover', 'load_tool']);

    // OpenAI Chat / OpenAI Responses / Google Gemini: omit deferred tools and keep discoveryFallback
    const nonNativeCases: Array<{ protocol: NativeProtocol; family: 'openai' | 'google'; modelId: string }> = [
      { protocol: 'openai-chat', family: 'openai', modelId: 'gpt-4o' },
      { protocol: 'openai-responses', family: 'openai', modelId: 'gpt-5' },
      { protocol: 'google', family: 'google', modelId: 'gemini-2.5-flash' },
    ];
    for (const c of nonNativeCases) {
      const encoded = getProtocolDriver(c.protocol).encodeRequest({
        endpoint: { family: c.family, modelId: c.modelId, baseUrl: 'https://example.test/v1', token: 'sk', fetch: dummyFetch },
        model: makeModel({ sdk: c.family, id: c.modelId }),
        context: { systemPrompt: 'sys', messages: [createUserMessage('hi')], tools: unifiedToolsWithDeferred },
        stream: true,
      });
      expect(wireToolNames(c.protocol, encoded.body)).toEqual(['weather', 'discover', 'load_tool']);
    }
  });

  it('omits discoveryFallback meta tools across all 4 protocols when no deferred tools exist', () => {
    const cases: Array<{ protocol: NativeProtocol; family: 'anthropic' | 'openai' | 'google'; modelId: string }> = [
      { protocol: 'anthropic', family: 'anthropic', modelId: 'claude-sonnet-5-5' },
      { protocol: 'openai-chat', family: 'openai', modelId: 'gpt-4o' },
      { protocol: 'openai-responses', family: 'openai', modelId: 'gpt-5' },
      { protocol: 'google', family: 'google', modelId: 'gemini-2.5-flash' },
    ];
    for (const c of cases) {
      const encoded = getProtocolDriver(c.protocol).encodeRequest({
        endpoint: { family: c.family, modelId: c.modelId, baseUrl: 'https://example.test/v1', token: 'sk', fetch: dummyFetch },
        model: makeModel({ sdk: c.family, id: c.modelId }),
        context: { systemPrompt: 'sys', messages: [createUserMessage('hi')], tools: unifiedToolsWithoutDeferred },
        stream: true,
      });
      expect(wireToolNames(c.protocol, encoded.body)).toEqual(['weather']);
      expect(encoded.headers['anthropic-beta']).toBeUndefined();
    }
  });
});
