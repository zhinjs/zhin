import { describe, expect, it } from 'vitest';
import { anthropicDriver } from '../../src/llm/protocols/anthropic/index.js';
import { googleGeminiDriver } from '../../src/llm/protocols/google-gemini/index.js';
import { openAiResponsesDriver } from '../../src/llm/protocols/openai-responses/index.js';
import {
  createUserMessage,
  EMPTY_TOKEN_USAGE,
  type AssistantMessage,
} from '../../src/llm/types/agent-message.js';
import type { Model } from '../../src/llm/types/model.js';

function makeModel(overrides: Partial<Model>): Model {
  return {
    id: 'claude-sonnet-5-5',
    name: 'Test Model',
    api: 'ai-sdk',
    provider: 'anthropic',
    sdk: 'anthropic',
    reasoning: true,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 200_000,
    maxTokens: 8192,
    ...overrides,
  };
}

describe('protocol reasoning state isolation & Anthropic wire invariants', () => {
  it('Anthropic drops signed thinking blocks from a different model or provider', () => {
    const foreignAssistant: AssistantMessage = {
      role: 'assistant',
      api: 'ai-sdk',
      provider: 'anthropic',
      model: 'claude-haiku-5-5',
      timestamp: 1,
      usage: EMPTY_TOKEN_USAGE,
      stopReason: 'stop',
      content: [
        { type: 'thinking', thinking: 'haiku thought', providerOptions: { anthropic: { signature: 'sig-haiku' } } },
        { type: 'thinking', thinking: '', providerOptions: { anthropic: { redactedData: 'redacted-haiku' } } },
        { type: 'text', text: 'Answer from haiku' },
      ],
    };

    const req = anthropicDriver.encodeRequest({
      endpoint: {
        family: 'anthropic',
        modelId: 'claude-sonnet-5-5',
        baseUrl: 'https://api.anthropic.com/v1',
        fetch: globalThis.fetch,
      },
      model: makeModel({ id: 'claude-sonnet-5-5', provider: 'anthropic', sdk: 'anthropic' }),
      context: {
        systemPrompt: 'sys',
        messages: [createUserMessage('hi'), foreignAssistant, createUserMessage('next')],
      },
      stream: false,
    });

    const wireMsgs = req.body.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    expect(wireMsgs[1]?.role).toBe('assistant');
    expect(wireMsgs[1]?.content).toEqual([{ type: 'text', text: 'Answer from haiku' }]);
  });

  it('Anthropic drops thinking blocks when consecutive assistant messages merge and guarantees a leading user message', () => {
    const firstAssistant: AssistantMessage = {
      role: 'assistant',
      api: 'ai-sdk',
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
      timestamp: 1,
      usage: EMPTY_TOKEN_USAGE,
      stopReason: 'stop',
      content: [
        { type: 'thinking', thinking: 't1', providerOptions: { anthropic: { signature: 'sig-1' } } },
        { type: 'text', text: 'Part 1' },
      ],
    };
    const secondAssistant: AssistantMessage = {
      role: 'assistant',
      api: 'ai-sdk',
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
      timestamp: 2,
      usage: EMPTY_TOKEN_USAGE,
      stopReason: 'stop',
      content: [
        { type: 'thinking', thinking: 't2', providerOptions: { anthropic: { signature: 'sig-2' } } },
        { type: 'text', text: 'Part 2' },
      ],
    };

    const req = anthropicDriver.encodeRequest({
      endpoint: {
        family: 'anthropic',
        modelId: 'claude-sonnet-5-5',
        baseUrl: 'https://api.anthropic.com/v1',
        fetch: globalThis.fetch,
      },
      model: makeModel({ id: 'claude-sonnet-5-5', provider: 'anthropic', sdk: 'anthropic' }),
      context: {
        systemPrompt: 'sys',
        // Starts directly with two consecutive assistant messages (e.g. after mid-conversation system skip).
        messages: [firstAssistant, secondAssistant, createUserMessage('follow up')],
      },
      stream: false,
    });

    const wireMsgs = req.body.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    expect(wireMsgs[0]).toMatchObject({ role: 'user', content: [{ type: 'text', text: '(continue)' }] });
    expect(wireMsgs[1]?.role).toBe('assistant');
    expect(wireMsgs[1]?.content).toEqual([
      { type: 'text', text: 'Part 1' },
      { type: 'text', text: 'Part 2' },
    ]);
  });

  it('Google Gemini omits thought parts and foreign thoughtSignature across model switch (falls back to validator bypass on Gemini 3)', () => {
    const foreignAssistant: AssistantMessage = {
      role: 'assistant',
      api: 'ai-sdk',
      provider: 'google',
      model: 'gemini-2.5-pro',
      timestamp: 1,
      usage: EMPTY_TOKEN_USAGE,
      stopReason: 'toolCalls',
      content: [
        { type: 'thinking', thinking: 'pro thought', providerOptions: { google: { thoughtSignature: 'sig-25' } } },
        { type: 'text', text: 'Calling tool', providerOptions: { google: { thoughtSignature: 'sig-text-25' } } },
        {
          type: 'toolCall',
          id: 'c1',
          name: 'weather',
          arguments: { city: 'Beijing' },
          providerOptions: { google: { thoughtSignature: 'sig-call-25' } },
        },
      ],
    };

    const req = googleGeminiDriver.encodeRequest({
      endpoint: {
        family: 'google',
        modelId: 'gemini-3-flash',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        fetch: globalThis.fetch,
      },
      model: makeModel({ id: 'gemini-3-flash', provider: 'google', sdk: 'google' }),
      context: {
        systemPrompt: 'sys',
        messages: [
          createUserMessage('weather?'),
          foreignAssistant,
          {
            role: 'toolResult',
            toolCallId: 'c1',
            toolName: 'weather',
            content: [{ type: 'text', text: 'sunny' }],
            isError: false,
            timestamp: 2,
          },
        ],
      },
      stream: false,
    });

    const contents = req.body.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    const modelTurn = contents.find((c) => c.role === 'model');
    expect(modelTurn?.parts).toEqual([
      { text: 'Calling tool' },
      {
        functionCall: { id: 'c1', name: 'weather', args: { city: 'Beijing' } },
        thoughtSignature: 'skip_thought_signature_validator',
      },
    ]);
  });

  it('OpenAI Responses omits item_reference and encrypted_content across model or provider switch', () => {
    const foreignAssistant: AssistantMessage = {
      role: 'assistant',
      api: 'ai-sdk',
      provider: 'openai',
      model: 'gpt-5',
      timestamp: 1,
      usage: EMPTY_TOKEN_USAGE,
      stopReason: 'stop',
      content: [
        {
          type: 'thinking',
          thinking: 'reasoning summary',
          providerOptions: {
            openai: { itemId: 'rs_123', reasoningEncryptedContent: 'enc_abc' },
          },
        },
        { type: 'text', text: 'Done' },
      ],
    };

    const req = openAiResponsesDriver.encodeRequest({
      endpoint: {
        family: 'openai',
        modelId: 'gpt-6-luna',
        baseUrl: 'https://api.openai.com/v1',
        fetch: globalThis.fetch,
      },
      model: makeModel({ id: 'gpt-6-luna', provider: 'openai-codex', sdk: 'openai' }),
      context: {
        systemPrompt: 'sys',
        messages: [createUserMessage('hi'), foreignAssistant, createUserMessage('next')],
      },
      stream: false,
    });

    const input = req.body.input as Array<Record<string, unknown>>;
    expect(input.some((item) => item.type === 'item_reference' || item.type === 'reasoning')).toBe(false);
    expect(input).toContainEqual({
      role: 'assistant',
      content: [{ type: 'output_text', text: 'Done' }],
    });
  });
});
