import { describe, expect, it, vi } from 'vitest';
import { compactAgentMessages } from '../../src/compaction/agent-message-compaction.js';
import { agentLoop } from '../../src/llm/agent-loop.js';
import { classifyProviderError, isInvalidReasoningStateError } from '../../src/llm/provider-resilience.js';
import type { AgentMessage, AssistantMessage, Model, StreamOptions } from '../../src/llm/types.js';
import { ProviderResponseError } from '../../src/llm/provider-error-facts.js';

const testModel: Model = {
  id: 'claude-sonnet-5-5',
  name: 'claude-sonnet-5-5',
  api: 'anthropic-messages',
  provider: 'anthropic',
  reasoning: true,
  input: ['text'],
  contextWindow: 200_000,
  maxTokens: 8192,
};

function makeAssistant(content: AssistantMessage['content'], stopReason: AssistantMessage['stopReason'] = 'stop'): AssistantMessage {
  return {
    role: 'assistant',
    content,
    api: testModel.api,
    provider: testModel.provider,
    model: testModel.id,
    usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15 },
    stopReason,
    timestamp: Date.now(),
  };
}

describe('agentLoop Anthropic signed thinking + compaction safety', () => {
  it('defers proactive transformContext mid-tool-loop when the active turn has a signed thinking block', async () => {
    const transformContext = vi.fn(async (msgs: AgentMessage[]) => [...msgs]);
    let call = 0;
    const seenContexts: AgentMessage[][] = [];

    const transport = {
      complete: vi.fn(async (_model: Model, ctx: { messages: AgentMessage[] }) => {
        call += 1;
        seenContexts.push(ctx.messages);
        if (call === 1) {
          return makeAssistant([
            { type: 'thinking', thinking: '', providerOptions: { anthropic: { signature: 'sig-abc' } } },
            { type: 'toolCall', id: 'tc-1', name: 'recall_own_message', arguments: { id: '1' } },
          ], 'toolUse');
        }
        return makeAssistant([{ type: 'text', text: '已撤回' }], 'stop');
      }),
    };

    const userPrompt: AgentMessage = { role: 'user', content: '撤回刚才那两条消息', timestamp: Date.now() };
    const events = [];
    for await (const ev of agentLoop(
      userPrompt,
      {
        systemPrompt: 'sys',
        messages: [],
        tools: [{
          name: 'recall_own_message',
          description: 'recall',
          parameters: { type: 'object', properties: { id: { type: 'string' } } },
          execute: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
        }],
      },
      { model: testModel, transport, transformContext, reasoning: 'medium' },
    )) {
      events.push(ev);
    }

    // transformContext runs on iteration 0 (before signed thinking exists), but is deferred on iteration 1.
    expect(transformContext).toHaveBeenCalledTimes(1);
    expect(call).toBe(2);
    // Request #2 preserves the signed thinking block untouched.
    const secondCallAssistant = seenContexts[1]!.find(m => m.role === 'assistant') as AssistantMessage;
    expect(secondCallAssistant.content[0]).toMatchObject({
      type: 'thinking',
      thinking: '',
      providerOptions: { anthropic: { signature: 'sig-abc' } },
    });
  });

  it('strips stale thinking blocks and disables thinking for the rest of the turn when forced overflow compaction fires', async () => {
    let call = 0;
    const seenOptions: StreamOptions[] = [];
    const seenMessages: AgentMessage[][] = [];

    const transport = {
      complete: vi.fn(async (_model: Model, ctx: { messages: AgentMessage[] }, opts?: StreamOptions) => {
        call += 1;
        seenOptions.push(opts ?? {});
        seenMessages.push(ctx.messages);
        if (call === 1) {
          return makeAssistant([
            { type: 'thinking', thinking: 'step 1', providerOptions: { anthropic: { signature: 'sig-old' } } },
            { type: 'toolCall', id: 'tc-1', name: 'recall_own_message', arguments: { id: '1' } },
          ], 'toolUse');
        }
        if (call === 2) {
          throw new ProviderResponseError({ kind: 'context_overflow', status: 400, retryable: false });
        }
        return makeAssistant([{ type: 'text', text: 'done after overflow' }], 'stop');
      }),
    };

    const onContextOverflow = vi.fn(async (msgs: AgentMessage[]) => {
      // Simulate compaction shortening the history while keeping the recent tool turn.
      return msgs.slice(1);
    });

    const olderUser: AgentMessage = { role: 'user', content: 'a'.repeat(400), timestamp: Date.now() - 1000 };
    const userPrompt: AgentMessage = { role: 'user', content: 'now', timestamp: Date.now() };
    for await (const _ev of agentLoop(
      userPrompt,
      {
        systemPrompt: 'sys',
        messages: [olderUser],
        tools: [{
          name: 'recall_own_message',
          description: 'recall',
          parameters: { type: 'object', properties: { id: { type: 'string' } } },
          execute: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
        }],
      },
      { model: testModel, transport, onContextOverflow, reasoning: 'medium' },
    )) {
      // consume
    }

    expect(onContextOverflow).toHaveBeenCalledTimes(1);
    expect(call).toBe(3);
    // Retry call (#3) has stale thinking stripped and thinkingLevel forced to 'off'.
    expect(seenOptions[2]?.thinkingLevel).toBe('off');
    const retryAssistant = seenMessages[2]!.find(m => m.role === 'assistant') as AssistantMessage;
    expect(retryAssistant.content.some(b => b.type === 'thinking')).toBe(false);
  });

  it('compactAgentMessages strips stale thinking, providerOptions, and providerStateScope from keptMessages', async () => {
    const scope = {
      serviceId: 'svc',
      accountId: 'acc',
      accountIncarnation: 'inc-1',
      model: testModel.id,
      protocol: 'anthropic',
    };
    const messages: AgentMessage[] = [
      { role: 'user', content: [{ type: 'text', text: 'old '.repeat(400) }], timestamp: 1 },
      {
        ...makeAssistant([{ type: 'text', text: 'old reply '.repeat(400) }]),
        timestamp: 2,
      },
      {
        ...makeAssistant([
          { type: 'thinking', thinking: 'kept thought', providerOptions: { anthropic: { signature: 'sig-kept' } } },
          { type: 'text', text: 'kept reply', providerOptions: { google: { thoughtSignature: 'g-sig' } } },
        ]),
        providerStateScope: scope,
        timestamp: 3,
      },
      { role: 'user', content: [{ type: 'text', text: 'latest question' }], timestamp: 4 },
    ];

    const transport = {
      complete: vi.fn(),
      completeSimple: vi.fn(async () => makeAssistant([{ type: 'text', text: 'short summary' }], 'stop')),
    };

    const result = await compactAgentMessages({
      transport,
      model: testModel,
      messages,
      keepRecentTokens: 1,
      minKeepCount: 2,
      keepRecentMessages: 2,
    });

    expect(result.compactedCount).toBe(2);
    const keptAssistant = result.keptMessages.find((m) => m.role === 'assistant') as AssistantMessage;
    expect(keptAssistant.providerStateScope).toBeUndefined();
    expect(keptAssistant.content).toEqual([{ type: 'text', text: 'kept reply' }]);
  });

  it('self-heals poisoned persisted history when provider rejects invalid thinking signature', async () => {
    const raw400 = Object.assign(new Error('HTTP 400'), {
      statusCode: 400,
      responseBody: JSON.stringify({
        type: 'error',
        error: { type: 'invalid_request_error', message: 'messages.3.content.0: Invalid `signature` in `thinking` block' },
      }),
    });
    const classification = classifyProviderError(raw400);
    expect(classification).toMatchObject({ kind: 'bad_request', status: 400, invalidReasoningState: true });
    const safeError = new ProviderResponseError(classification);
    expect(isInvalidReasoningStateError(safeError)).toBe(true);

    let call = 0;
    const seenMessages: AgentMessage[][] = [];
    const transport = {
      complete: vi.fn(async (_model: Model, ctx: { messages: AgentMessage[] }) => {
        call += 1;
        seenMessages.push(ctx.messages);
        if (call === 1) throw safeError;
        return makeAssistant([{ type: 'text', text: 'recovered reply' }], 'stop');
      }),
    };

    const poisonedHistory: AgentMessage[] = [
      { role: 'user', content: [{ type: 'text', text: 'earlier' }], timestamp: 1 },
      {
        ...makeAssistant([
          { type: 'thinking', thinking: '', providerOptions: { anthropic: { signature: 'bad-legacy-sig' } } },
          { type: 'text', text: 'earlier reply' },
        ]),
        timestamp: 2,
      },
    ];
    const prompt: AgentMessage = { role: 'user', content: [{ type: 'text', text: 'hello now' }], timestamp: 3 };
    const finalMessages: AssistantMessage[] = [];
    for await (const ev of agentLoop(
      prompt,
      { systemPrompt: 'sys', messages: poisonedHistory, tools: [] },
      { model: testModel, transport, reasoning: 'medium' },
    )) {
      if (ev.type === 'message_end') finalMessages.push(ev.message);
    }

    expect(call).toBe(2);
    expect(finalMessages.at(-1)?.stopReason).toBe('stop');
    expect(finalMessages.at(-1)?.content).toEqual([{ type: 'text', text: 'recovered reply' }]);
    const retriedHistoryAssistant = seenMessages[1]!.find((m) => m.role === 'assistant') as AssistantMessage;
    expect(retriedHistoryAssistant.content).toEqual([{ type: 'text', text: 'earlier reply' }]);
  });
});
