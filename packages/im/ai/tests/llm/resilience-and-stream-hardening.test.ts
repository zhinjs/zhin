import { describe, expect, it, vi } from 'vitest';
import { compactAgentMessages } from '../../src/compaction/agent-message-compaction.js';
import { isContextOverflowError } from '../../src/llm/context-overflow.js';
import { streamViaNativeLlm } from '../../src/llm/native/native-stream.js';
import { createResilientCompletionPort } from '../../src/llm/provider-resilience/port.js';
import { ProviderResponseError } from '../../src/llm/provider-error-facts.js';
import { createUserMessage, EMPTY_TOKEN_USAGE, type AssistantMessage } from '../../src/llm/types/agent-message.js';
import type { Model } from '../../src/llm/types/model.js';

const testModel: Model = {
  id: 'gpt-5',
  name: 'gpt-5',
  api: 'ai-sdk',
  provider: 'openai',
  sdk: 'openai',
  reasoning: false,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 128_000,
  maxTokens: 4096,
};

describe('native stream JSON handling, context-overflow patterns, chunked compaction, and resilience error preservation', () => {
  it('streamViaNativeLlm decodes HTTP 200 application/json responses and raises NormalizedProviderError on inline { error }', async () => {
    const okFetch = vi.fn(async () => new Response(JSON.stringify({
      id: 'chatcmpl-1',
      choices: [{ index: 0, message: { role: 'assistant', content: 'hello json' }, finish_reason: 'stop' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }));

    const events = [];
    for await (const ev of streamViaNativeLlm({
      endpoint: { family: 'openai', modelId: 'gpt-5', baseUrl: 'https://api.example.com/v1', fetch: okFetch },
      model: testModel,
      context: { systemPrompt: 'sys', messages: [createUserMessage('hi')] },
    })) {
      events.push(ev);
    }
    const done = events.find((e) => e.type === 'done');
    expect(done?.type === 'done' && done.message.content).toEqual([{ type: 'text', text: 'hello json' }]);

    const errFetch = vi.fn(async () => new Response(JSON.stringify({
      error: { code: 429, message: 'rate limit exceeded' },
    }), { status: 200, headers: { 'content-type': 'application/json' } }));

    await expect(async () => {
      for await (const _ev of streamViaNativeLlm({
        endpoint: { family: 'openai', modelId: 'gpt-5', baseUrl: 'https://api.example.com/v1', fetch: errFetch },
        model: testModel,
        context: { systemPrompt: 'sys', messages: [createUserMessage('hi')] },
      })) {
        // consume
      }
    }).rejects.toThrow();
  });

  it('isContextOverflowError detects Anthropic exceed context limit wording', () => {
    expect(isContextOverflowError(new Error('input length and max_tokens exceed context limit: 210000 > 200000'))).toBe(true);
  });

  it('compactAgentMessages chunks oversized transcripts against the summary model contextWindow', async () => {
    const smallSummaryModel: Model = { ...testModel, contextWindow: 4000 };
    const seenPrompts: string[] = [];
    const transport = {
      complete: vi.fn(),
      completeSimple: vi.fn(async (_m: Model, ctx: { messages: Array<{ content: unknown }> }) => {
        const first = ctx.messages[0]?.content;
        const text = Array.isArray(first) ? String((first[0] as { text?: string })?.text ?? '') : '';
        seenPrompts.push(text);
        const msg: AssistantMessage = {
          role: 'assistant',
          api: 'ai-sdk',
          provider: 'openai',
          model: smallSummaryModel.id,
          usage: EMPTY_TOKEN_USAGE,
          stopReason: 'stop',
          timestamp: Date.now(),
          content: [{ type: 'text', text: `chunk summary #${seenPrompts.length}` }],
        };
        return msg;
      }),
    };

    const messages = [
      createUserMessage('alpha '.repeat(1200)),
      createUserMessage('beta '.repeat(1200)),
      createUserMessage('gamma '.repeat(1200)),
      createUserMessage('delta '.repeat(1200)),
      createUserMessage('epsilon '.repeat(1200)),
      createUserMessage('recent 1'),
      createUserMessage('recent 2'),
    ];

    const result = await compactAgentMessages({
      transport,
      model: smallSummaryModel,
      messages,
      keepRecentTokens: 1,
      minKeepCount: 2,
      keepRecentMessages: 2,
    });

    expect(seenPrompts.length).toBeGreaterThanOrEqual(2);
    expect(seenPrompts[1]).toContain('Previous summary:\nchunk summary #1');
    expect(result.summary).toBe(`chunk summary #${seenPrompts.length}`);
  });

  it('provider-resilience preserves a fallback context_overflow error instead of clobbering it with primary FirstResponseTimeoutError', async () => {
    const overflowErr = new ProviderResponseError({ kind: 'context_overflow', status: 400, retryable: false });
    const inner = {
      complete: vi.fn(async (_m: Model, _ctx: unknown, opts?: { signal?: AbortSignal }) => {
        // Simulate primary timing out on first response, then fallback throwing context_overflow.
        await new Promise((resolve) => {
          opts?.signal?.addEventListener('abort', resolve, { once: true });
        });
        throw overflowErr;
      }),
      completeSimple: vi.fn(),
    };

    const port = createResilientCompletionPort(inner, {
      config: {
        maxRetries: 0,
        firstResponseTimeoutMs: 15,
        requestTimeoutMs: 1000,
      },
    });

    await expect(
      port.complete(testModel, { systemPrompt: 'sys', messages: [createUserMessage('hi')] }),
    ).rejects.toBe(overflowErr);
  });
});
