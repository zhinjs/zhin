/**
 * Adaptive-era Claude request surface (zhinjs/zhin#1250 `anthropic-legacy-thinking-400`).
 */
import { describe, expect, it } from 'vitest';
import { createUserMessage, type Context, type LlmTool, type Model, type StreamOptions } from '../../src/index.js';
import { encodeNativeRequest } from '../../src/llm/native/protocols.js';
import { anthropicModelTraits } from '../../src/llm/protocols/anthropic/model-traits.js';

function model(id: string): Model {
  return {
    id,
    name: id,
    api: 'ai-sdk',
    provider: 'anthropic',
    sdk: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 1_000_000,
    maxTokens: 16_000,
  } as Model;
}

const tool: LlmTool = {
  name: 'search',
  description: 'Search',
  inputJsonSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
} as LlmTool;

function encode(id: string, options: Partial<StreamOptions> & Record<string, unknown>, context?: Partial<Context>) {
  return encodeNativeRequest(
    'anthropic',
    { family: 'anthropic', modelId: id, baseUrl: 'https://api.anthropic.com/v1', fetch: globalThis.fetch },
    model(id),
    { systemPrompt: 'sys', messages: [createUserMessage('hi')], ...context } as Context,
    options as StreamOptions,
    false,
  ).body as Record<string, any>;
}

const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] };

describe('anthropicModelTraits', () => {
  it.each([
    ['claude-sonnet-4-5', false, false, false],
    ['claude-haiku-4-5-20251001', false, false, false],
    ['claude-opus-4-20250514', false, false, false],
    ['claude-sonnet-4-20250514', false, false, false],
    ['claude-opus-4-6', true, false, false],
    ['claude-sonnet-4-6', true, false, false],
    ['claude-opus-4-7', true, true, false],
    ['claude-opus-4-8', true, true, false],
    ['claude-sonnet-4-7', true, true, false],
    ['claude-opus-5', true, true, true],
    ['claude-opus-5-5', true, true, true],
    ['claude-sonnet-5-5', true, true, true],
    ['claude-haiku-5-5', true, true, true],
    ['claude-fable-5-2', true, true, true],
    ['claude-fable-5', true, true, true],
    ['claude-mythos-5-2', true, true, true],
    ['anthropic.claude-opus-5-5', true, true, true],
    ['us.anthropic.claude-sonnet-5-5', true, true, true],
  ])('%s', (id, adaptiveThinking, samplingRemoved, thinkingDefaultOn) => {
    expect(anthropicModelTraits(id)).toEqual({ adaptiveThinking, samplingRemoved, thinkingDefaultOn });
  });
});

describe('anthropic encoder on adaptive-era models', () => {
  it('keeps budget_tokens for pre-4.6 models', () => {
    const body = encode('claude-sonnet-4-5', { thinkingLevel: 'medium', maxTokens: 8192 });
    expect(body.thinking).toEqual({ type: 'enabled', budget_tokens: 4096 });
    expect(body.output_config).toBeUndefined();
  });

  it.each(['claude-opus-4-6', 'claude-opus-4-8', 'claude-opus-5-5', 'claude-sonnet-5-5'])('%s sends adaptive thinking with effort', id => {
    const body = encode(id, { thinkingLevel: 'high', maxTokens: 16_000 });
    expect(body.thinking).toEqual({ type: 'adaptive' });
    expect(body.output_config).toEqual({ effort: 'high' });
  });

  it('converts an explicit budget_tokens provider option to adaptive', () => {
    const body = encodeNativeRequest(
      'anthropic',
      { family: 'anthropic', modelId: 'claude-opus-4-8', baseUrl: 'https://api.anthropic.com/v1', fetch: globalThis.fetch,
        providerOptions: { anthropic: { thinking: { type: 'enabled', budget_tokens: 2048 } } } } as any,
      model('claude-opus-4-8'),
      { systemPrompt: 'sys', messages: [createUserMessage('hi')] } as Context,
      {} as StreamOptions,
      false,
    ).body as Record<string, any>;
    expect(body.thinking).toEqual({ type: 'adaptive' });
  });

  it('thinking off: Opus 4.8 omits thinking, default-on models omit it and lower effort', () => {
    const opus48 = encode('claude-opus-4-8', { thinkingLevel: 'off' });
    expect(opus48.thinking).toBeUndefined();
    expect(opus48.output_config).toBeUndefined();
    const opus55 = encode('claude-opus-5-5', { thinkingLevel: 'off' });
    expect(opus55.thinking).toBeUndefined();
    expect(opus55.output_config).toEqual({ effort: 'low' });
  });

  it('applies a requested level even when max_tokens leaves no thinking budget', () => {
    const body = encode('claude-opus-5-5', { thinkingLevel: 'medium', maxTokens: 512 });
    expect(body.thinking).toEqual({ type: 'adaptive' });
    expect(body.output_config).toEqual({ effort: 'medium' });
  });

  it('treats an explicit disabled provider option like thinking off on default-on models', () => {
    const body = encodeNativeRequest(
      'anthropic',
      { family: 'anthropic', modelId: 'claude-opus-5-5', baseUrl: 'https://api.anthropic.com/v1', fetch: globalThis.fetch,
        providerOptions: { anthropic: { thinking: { type: 'disabled' } } } } as any,
      model('claude-opus-5-5'),
      { systemPrompt: 'sys', messages: [createUserMessage('hi')] } as Context,
      { thinkingLevel: 'high' } as StreamOptions,
      false,
    ).body as Record<string, any>;
    expect(body.thinking).toBeUndefined();
    expect(body.output_config).toEqual({ effort: 'low' });
  });

  it('drops temperature where sampling parameters are removed', () => {
    expect(encode('claude-sonnet-4-5', { temperature: 0.3 }).temperature).toBe(0.3);
    expect(encode('claude-opus-4-6', { temperature: 0.3 }).temperature).toBe(0.3);
    expect(encode('claude-opus-4-7', { temperature: 0.3 }).temperature).toBeUndefined();
    expect(encode('claude-opus-5-5', { temperature: 0.3 }).temperature).toBeUndefined();
  });

  it('never forces tool_choice on models that think by default', () => {
    const structured = encode('claude-opus-5-5', { outputSchema: schema });
    expect(structured.tool_choice).toBeUndefined();
    expect(structured.tools).toBeUndefined();
    expect(JSON.stringify(structured.system)).toContain('ok');

    const required = encode('claude-sonnet-5-5', { toolChoice: 'required' }, { tools: [tool] });
    expect(required.tool_choice).toBeUndefined();

    const legacy = encode('claude-sonnet-4-5', { outputSchema: schema });
    expect(legacy.tool_choice).toEqual({ type: 'tool', name: 'zhin_structured_output' });
  });
});
