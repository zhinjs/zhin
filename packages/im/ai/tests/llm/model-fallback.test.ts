import { z } from 'zod';
import {
  AUTH_FALLBACK_COOLDOWN_MS, CONSECUTIVE_TIMEOUTS_TO_SWITCH, MODEL_FALLBACK_NOTICE, TIMEOUT_FALLBACK_COOLDOWN_MS,
  TIMEOUT_GLOBAL_OPERATIONS, TIMEOUT_GLOBAL_WINDOW_MS, fallbackTranscriptFit, ModelAvailabilityRegistry, QUOTA_FALLBACK_COOLDOWN_MS,
  createFallbackCompletionPort, modelFallbackFailure, modelFallbackResetAt, nextPacificMidnight, pruneFallbackStreamOptions,
  type ModelFallbackEvent,
} from '../../src/llm/model-fallback.js';
import { ProviderProtocolError } from '../../src/providers/errors.js';
import { ProviderRequestError, classifyProviderError, createResilientCompletionPort } from '../../src/llm/provider-resilience.js';
import { EMPTY_TOKEN_USAGE, type AssistantMessage } from '../../src/llm/types/agent-message.js';
import type { LlmCompletionPort } from '../../src/llm/llm-api-runtime.js';
import type { Model } from '../../src/llm/types/model.js';
import type { Context } from '../../src/llm/types/context.js';
import { agentLoop } from '../../src/llm/agent-loop.js';
import { agentContextFrom, createUserMessage, type LlmTool } from '../../src/llm/index.js';

/** #1250 chat-purpose-no-fallback. */
const geminiDaily = Object.assign(new Error('quota'), {
  statusCode: 429,
  responseBody: JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', details: [
    { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] },
    { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '37s' },
  ] } }),
});
const billing = Object.assign(new Error('Insufficient balance'), { statusCode: 402 });
const unauthorized = Object.assign(new Error('bad key'), { statusCode: 401 });
const serverError = Object.assign(new Error('boom'), { statusCode: 503 });
const rateLimited = Object.assign(new Error('slow down'), { statusCode: 429 });

function model(id: string, provider: string): Model {
  return { id, name: id, provider, api: 'provider', input: ['text'], contextWindow: 1000, maxTokens: 100 } as Model;
}
function reply(text: string, from: string): AssistantMessage {
  return { role: 'assistant', content: [{ type: 'text', text }], api: 'provider', provider: from, model: from,
    usage: structuredClone(EMPTY_TOKEN_USAGE), stopReason: 'stop', timestamp: 1 };
}
const context: Context = { messages: [] } as unknown as Context;

/** A port that fails with the queued errors (one per call), then answers. */
function port(name: string, failures: unknown[] = []) {
  const calls: Model[] = [];
  const completion: LlmCompletionPort = {
    complete: async (selected, _context, options) => {
      calls.push(selected);
      const failure = failures.shift();
      if (failure) throw failure;
      options?.onTextDelta?.(`${name} says hi`);
      return reply(`${name} answer`, name);
    },
    completeSimple: async selected => { calls.push(selected); return reply(`${name} answer`, name); },
  };
  return { completion, calls };
}

function setup(primaryFailures: unknown[], fallbackFailures: unknown[] = [], registry = new ModelAvailabilityRegistry({ now: () => 1_000 })) {
  const primary = port('gemini', primaryFailures);
  const fallback = port('cnb', fallbackFailures);
  const last = port('deepseek');
  const events: ModelFallbackEvent[] = [];
  const primaryModel = model('gemini-flash', 'gemini-account');
  const completion = createFallbackCompletionPort({
    purpose: 'chat', registry, onFallback: event => events.push(event),
    primary: { endpoint: { profileId: 'free', accountId: 'gemini-account', model: 'gemini-flash' }, model: primaryModel, completion: primary.completion },
    fallbacks: [
      { endpoint: { profileId: 'cnb', accountId: 'cnb-account', model: 'cnb-model' },
        resolve: async () => ({ model: model('cnb-model', 'cnb-account'), completion: fallback.completion }) },
      { endpoint: { profileId: 'deep', accountId: 'deepseek-account', model: 'deepseek-chat' },
        resolve: async () => ({ model: model('deepseek-chat', 'deepseek-account'), completion: last.completion }) },
    ],
  });
  return { completion, primary, fallback, last, events, registry, primaryModel };
}

describe('purpose model fallback (#1250 chat-purpose-no-fallback)', () => {
  it('answers from the next fallback when the primary quota is exhausted', async () => {
    const { completion, fallback, events, registry, primaryModel } = setup([geminiDaily]);
    const answer = await completion.complete(primaryModel, context);
    expect(answer.provider).toBe('cnb');
    expect(fallback.calls[0]!.id).toBe('cnb-model');
    expect(events).toEqual([expect.objectContaining({ purpose: 'chat', reason: 'quota_exhausted', phase: 'request',
      from: expect.objectContaining({ profileId: 'free' }), to: expect.objectContaining({ profileId: 'cnb' }), notice: MODEL_FALLBACK_NOTICE })]);
    expect(registry.unavailable('gemini-account', 'gemini-flash')?.until).toBe(nextPacificMidnight(1_000));
    expect(registry.recentFallbacks()).toHaveLength(1);
  });

  it('switches for billing and auth, walking the chain in order', async () => {
    const { completion, last, events, primaryModel } = setup([billing], [unauthorized]);
    expect((await completion.complete(primaryModel, context)).provider).toBe('deepseek');
    expect(last.calls).toHaveLength(1);
    expect(events.map(event => [event.reason, event.to.profileId])).toEqual([['billing', 'cnb'], ['auth', 'deep']]);
  });

  it('stays on the fallback for later requests of the same operation', async () => {
    const { completion, primary, fallback, primaryModel } = setup([geminiDaily]);
    await completion.complete(primaryModel, context);
    await completion.complete(primaryModel, context);
    expect(primary.calls).toHaveLength(1);
    expect(fallback.calls).toHaveLength(2);
  });

  it.each([['rate limit', rateLimited], ['plain', new Error('weird')]])('never switches on a %s error', async (_name, error) => {
    const { completion, fallback, events, registry, primaryModel } = setup([error]);
    await expect(completion.complete(primaryModel, context)).rejects.toBe(error);
    expect(fallback.calls).toHaveLength(0);
    expect(events).toEqual([]);
    expect(registry.list()).toEqual([]);
  });

  it('does not switch on a server error the same model will be asked again (#1250 b40)', async () => {
    const { completion, fallback, events, registry, primaryModel } = setup([serverError]);
    await expect(completion.complete(primaryModel, context, { willRetry: () => true })).rejects.toBe(serverError);
    expect(fallback.calls).toHaveLength(0);
    expect(events).toEqual([]);
    expect(registry.list()).toEqual([]);
  });

  it('does not switch once text reached the user or the caller forbids another attempt', async () => {
    const streamed = setup([]);
    const failing: LlmCompletionPort = { complete: async (_m, _c, options) => { options?.onTextDelta?.('partial'); throw geminiDaily; },
      completeSimple: async () => { throw geminiDaily; } };
    const registry = new ModelAvailabilityRegistry({ now: () => 0 });
    const afterText = createFallbackCompletionPort({ purpose: 'chat', registry,
      primary: { endpoint: { profileId: 'free', accountId: 'a', model: 'm' }, model: streamed.primaryModel, completion: failing },
      fallbacks: [{ endpoint: { profileId: 'cnb', accountId: 'b', model: 'n' }, resolve: async () => ({ model: model('n', 'b'), completion: streamed.fallback.completion }) }] });
    await expect(afterText.complete(streamed.primaryModel, context, { onTextDelta: () => undefined })).rejects.toBe(geminiDaily);
    expect(streamed.fallback.calls).toHaveLength(0);
    // The exhausted model is still remembered for the next operation.
    expect(registry.unavailable('a', 'm')?.reason).toBe('quota_exhausted');

    const forbidden = setup([geminiDaily]);
    await expect(forbidden.completion.complete(forbidden.primaryModel, context, { retryAllowed: () => false })).rejects.toBe(geminiDaily);
    expect(forbidden.fallback.calls).toHaveLength(0);
  });

  it('skips an exhausted fallback until its reset time', async () => {
    let now = 1_000;
    const registry = new ModelAvailabilityRegistry({ now: () => now });
    registry.markUnavailable({ accountId: 'cnb-account', model: 'cnb-model', reason: 'quota_exhausted', until: 5_000 });
    const first = setup([geminiDaily], [], registry);
    expect((await first.completion.complete(first.primaryModel, context)).provider).toBe('deepseek');
    expect(first.fallback.calls).toHaveLength(0);
    now = 5_000;
    expect(registry.unavailable('cnb-account', 'cnb-model')).toBeUndefined();
    const second = setup([unauthorized], [], registry);
    expect((await second.completion.complete(second.primaryModel, context)).provider).toBe('cnb');
  });

  it('rethrows the last error when no fallback is left', async () => {
    const exhausted = setup([geminiDaily], [billing], new ModelAvailabilityRegistry({ now: () => 0 }));
    exhausted.registry.markUnavailable({ accountId: 'deepseek-account', model: 'deepseek-chat', reason: 'billing', until: 10 });
    // The fallback ran under its own resilience policy, which reports its failure.
    await expect(exhausted.completion.complete(exhausted.primaryModel, context)).rejects.toMatchObject({ kind: 'billing' });
    expect(exhausted.last.calls).toHaveLength(0);
  });

  it('sits below provider-resilience: quota switches without a retry, the final failure keeps its message', async () => {
    const { completion, primaryModel, fallback } = setup([geminiDaily]);
    const resilient = createResilientCompletionPort(completion, { sleep: async () => undefined });
    expect((await resilient.complete(primaryModel, context)).provider).toBe('cnb');
    expect(fallback.calls).toHaveLength(1);
    const lone = setup([geminiDaily], [geminiDaily], new ModelAvailabilityRegistry({ now: () => 0 }));
    lone.registry.markUnavailable({ accountId: 'deepseek-account', model: 'deepseek-chat', reason: 'billing', until: 10 });
    await expect(createResilientCompletionPort(lone.completion, { sleep: async () => undefined }).complete(lone.primaryModel, context))
      .rejects.toBeInstanceOf(ProviderRequestError);
  });
});

describe('fallback inside an agent loop (#1250)', () => {
  it('continues from the transcript on the fallback and never replays executed tools', async () => {
    const tool: LlmTool = { name: 'send_mail', description: 'side effect', parameters: z.object({ to: z.string() }) };
    let primaryCalls = 0;
    const primaryModel = model('gemini-flash', 'gemini-account');
    const primary: LlmCompletionPort = {
      complete: async () => {
        primaryCalls++;
        if (primaryCalls > 1) throw geminiDaily;
        return { ...reply('', 'gemini'), content: [{ type: 'toolCall', id: 'call_1', name: 'send_mail', arguments: { to: 'bob' } }],
          stopReason: 'toolCalls' } as AssistantMessage;
      },
      completeSimple: async () => { throw new Error('unused'); },
    };
    const seen: Context[] = [];
    const fallback: LlmCompletionPort = {
      complete: async (_model, received) => { seen.push(received); return reply('mail sent', 'cnb'); },
      completeSimple: async () => { throw new Error('unused'); },
    };
    const transport = createFallbackCompletionPort({ purpose: 'chat', registry: new ModelAvailabilityRegistry({ now: () => 0 }),
      primary: { endpoint: { profileId: 'free', accountId: 'gemini-account', model: 'gemini-flash' }, model: primaryModel, completion: primary },
      fallbacks: [{ endpoint: { profileId: 'cnb', accountId: 'cnb-account', model: 'cnb-model' },
        resolve: async () => ({ model: model('cnb-model', 'cnb-account'), completion: fallback }) }] });
    let executions = 0;
    const events: string[] = [];
    for await (const event of agentLoop(createUserMessage('mail bob'), agentContextFrom({ systemPrompt: 'sys', messages: [], tools: [tool] }), {
      model: primaryModel, transport, maxIterations: 4,
      executeTool: async call => { executions++; return { role: 'toolResult', toolCallId: call.id, toolName: call.name,
        content: [{ type: 'text', text: 'ok' }], isError: false, timestamp: 1 }; },
    })) events.push(event.type);
    expect(executions).toBe(1);
    expect(primaryCalls).toBe(2);
    expect(seen).toHaveLength(1);
    // The fallback sees the executed call and its result; it does not run the tool again.
    expect(seen[0]!.messages.map(message => message.role)).toEqual(['user', 'assistant', 'toolResult']);
    expect(events).toContain('agent_end');
  });
});

describe('fallback reset rule (#1250)', () => {
  it('classifies only switchable failures', () => {
    expect(modelFallbackFailure(geminiDaily)).toMatchObject({ kind: 'quota_exhausted', quotaWindow: 'day' });
    expect(modelFallbackFailure(billing)?.kind).toBe('billing');
    expect(modelFallbackFailure(unauthorized)?.kind).toBe('auth');
    expect(modelFallbackFailure(new ProviderRequestError('quota_exhausted', 1, geminiDaily))?.kind).toBe('quota_exhausted');
    expect(modelFallbackFailure(serverError)).toBeUndefined();
    expect(modelFallbackFailure(rateLimited)).toBeUndefined();
  });
  it('uses the next Pacific midnight for daily quotas (DST aware)', () => {
    // 2026-07-01 12:00 UTC = 05:00 PDT → next midnight 2026-07-02 07:00 UTC.
    expect(new Date(nextPacificMidnight(Date.UTC(2026, 6, 1, 12))).toISOString()).toBe('2026-07-02T07:00:00.000Z');
    // 2026-12-01 12:00 UTC = 04:00 PST → 2026-12-02 08:00 UTC.
    expect(new Date(nextPacificMidnight(Date.UTC(2026, 11, 1, 12))).toISOString()).toBe('2026-12-02T08:00:00.000Z');
    // 2026-11-01 (DST ends) 06:00 UTC = 23:00 PDT on Oct 31 → 2026-11-01 07:00 UTC.
    expect(new Date(nextPacificMidnight(Date.UTC(2026, 10, 1, 6))).toISOString()).toBe('2026-11-01T07:00:00.000Z');
  });
  it('prefers a provider reset hint, then fixed cooldowns', () => {
    expect(modelFallbackResetAt({ kind: 'quota_exhausted', retryAfterMs: 90_000 }, 0)).toBe(90_000);
    expect(modelFallbackResetAt({ kind: 'quota_exhausted' }, 0)).toBe(QUOTA_FALLBACK_COOLDOWN_MS);
    expect(modelFallbackResetAt({ kind: 'auth' }, 0)).toBe(AUTH_FALLBACK_COOLDOWN_MS);
    // A daily quota ignores Gemini's short retryDelay but honours a shorter rolling-window hint.
    expect(modelFallbackResetAt({ kind: 'quota_exhausted', quotaWindow: 'day', retryAfterMs: 86_000 }, Date.UTC(2026, 6, 1, 12)))
      .toBe(Date.UTC(2026, 6, 1, 12) + 86_000);
  });
});

describe('review follow-ups (#1250 / #1270)', () => {
  const forbidden = Object.assign(new Error('blocked by gateway policy'), { statusCode: 403 });
  const badKey = Object.assign(new Error('bad key'), { statusCode: 400,
    responseBody: JSON.stringify({ error: { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }) });
  const timeout = () => Object.assign(new Error('Provider request timed out'), { name: 'TimeoutError' });

  function chain(primaryPort: LlmCompletionPort, fallbacks: Array<{ id: string; model: Model; port: LlmCompletionPort }>, registry = new ModelAvailabilityRegistry()) {
    const primaryModel = model('gemini-flash', 'gemini-account');
    const events: ModelFallbackEvent[] = [];
    const completion = createFallbackCompletionPort({ purpose: 'chat', registry, onFallback: event => events.push(event),
      primary: { endpoint: { profileId: 'free', accountId: 'gemini-account', model: 'gemini-flash' }, model: primaryModel, completion: primaryPort },
      fallbacks: fallbacks.map(entry => ({ endpoint: { profileId: entry.id, accountId: `${entry.id}-account`, model: entry.model.id },
        resolve: async () => ({ model: entry.model, completion: entry.port }) })) });
    return { completion, primaryModel, events, registry };
  }
  function recording(name: string) {
    const calls: Array<{ model: Model; context: Context; options?: Parameters<LlmCompletionPort['complete']>[2] }> = [];
    const port: LlmCompletionPort = {
      complete: async (selected, received, options) => { calls.push({ model: selected, context: received, options }); return reply(`${name} answer`, name); },
      completeSimple: async () => reply('unused', name),
    };
    return { port, calls };
  }
  const failing = (...errors: unknown[]): LlmCompletionPort => ({
    complete: async () => { const next = errors.shift(); if (next) throw next; return reply('primary answer', 'gemini'); },
    completeSimple: async () => reply('unused', 'gemini'),
  });

  it('switches on a rejected credential and on a plain 403, cooling down only the rejected credential', async () => {
    const plain = recording('cnb');
    const blocked = chain(failing(forbidden), [{ id: 'cnb', model: model('cnb-model', 'cnb-account'), port: plain.port }]);
    expect((await blocked.completion.complete(blocked.primaryModel, context)).provider).toBe('cnb');
    expect(plain.calls).toHaveLength(1);
    expect(blocked.events.map(event => event.reason)).toEqual(['auth']);
    // A plain 403 may be a gateway's content or region refusal of this request: nothing is cooled down.
    expect(blocked.registry.list()).toEqual([]);
    expect(modelFallbackFailure(forbidden)).toBeUndefined();

    for (const error of [unauthorized, badKey]) {
      const target = recording('cnb');
      const keyed = chain(failing(error), [{ id: 'cnb', model: model('cnb-model', 'cnb-account'), port: target.port }]);
      expect((await keyed.completion.complete(keyed.primaryModel, context)).provider).toBe('cnb');
      expect(keyed.registry.unavailable('gemini-account', 'gemini-flash')?.reason).toBe('auth');
    }
  });

  it('skips fallbacks that cannot take the media or the context, and uses the fallback limits', async () => {
    const textOnly = recording('text-only');
    const small = recording('small');
    const vision = recording('vision');
    const withImage = { systemPrompt: 'sys', messages: [{ role: 'user', content: [{ type: 'text', text: 'what is this '.repeat(400) },
      { type: 'image', data: { media: { kind: 'url', url: 'https://example.test/a.png' } } }], timestamp: 1 }] } as unknown as Context;
    const visionModel = { ...model('vision-model', 'vision-account'), input: ['text', 'image'], contextWindow: 100_000, maxTokens: 512,
      executionPolicy: { maxRetries: 1 } } as Model;
    const { completion, primaryModel, events } = chain(failing(geminiDaily), [
      { id: 'text-only', model: { ...model('text-model', 'text-account'), contextWindow: 100_000 }, port: textOnly.port },
      { id: 'small', model: { ...model('small-model', 'small-account'), input: ['text', 'image'], contextWindow: 100 }, port: small.port },
      { id: 'vision', model: visionModel, port: vision.port },
    ]);
    const answer = await completion.complete(primaryModel, withImage, { maxTokens: 4_096 });
    expect(answer.provider).toBe('vision');
    expect(textOnly.calls).toHaveLength(0);
    expect(small.calls).toHaveLength(0);
    expect(vision.calls[0]!.model).toBe(visionModel);
    expect(vision.calls[0]!.options?.maxTokens).toBe(512);
    expect(events.map(event => event.to.profileId)).toEqual(['vision']);
  });

  it('runs a switched request under the fallback’s own retry policy', async () => {
    let attempts = 0;
    const flaky: LlmCompletionPort = {
      complete: async () => { attempts++; if (attempts === 1) throw serverError; return reply('retried', 'cnb'); },
      completeSimple: async () => reply('unused', 'cnb'),
    };
    const { completion, primaryModel } = chain(failing(geminiDaily), [{ id: 'cnb',
      model: { ...model('cnb-model', 'cnb-account'), executionPolicy: { maxRetries: 1 } }, port: flaky }]);
    expect((await completion.complete(primaryModel, context)).content).toEqual([{ type: 'text', text: 'retried' }]);
    expect(attempts).toBe(2);
  });

  it('re-checks the context window on every request after a switch', async () => {
    const roomy = recording('roomy');
    const small = recording('small');
    const smallModel = { ...model('small-model', 'small-account'), contextWindow: 200 } as Model;
    const roomyModel = { ...model('roomy-model', 'roomy-account'), contextWindow: 100_000 } as Model;
    const { completion, primaryModel, events } = chain(failing(geminiDaily), [
      { id: 'small', model: smallModel, port: small.port },
      { id: 'roomy', model: roomyModel, port: roomy.port },
    ]);
    const short = { systemPrompt: 'sys', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }], timestamp: 1 }] } as unknown as Context;
    expect((await completion.complete(primaryModel, short)).provider).toBe('small');
    const long = { ...short, messages: [{ role: 'user', content: [{ type: 'text', text: 'word '.repeat(2_000) }], timestamp: 1 }] } as unknown as Context;
    expect((await completion.complete(primaryModel, long)).provider).toBe('roomy');
    expect(small.calls).toHaveLength(1);
    expect(events.map(event => [event.reason, event.to.profileId])).toEqual([['quota_exhausted', 'small'], ['context_overflow', 'roomy']]);
    // Past the last fitting fallback: a clear context_overflow, never a request that would 400.
    const huge = { ...short, messages: [{ role: 'user', content: [{ type: 'text', text: 'word '.repeat(200_000) }], timestamp: 1 }] } as unknown as Context;
    const failure = await completion.complete(primaryModel, huge).catch(error => error);
    expect(classifyProviderError(failure).kind).toBe('context_overflow');
    expect(roomy.calls).toHaveLength(1);
  });

  describe('mid tool-loop switch to a strict provider', () => {
    const toolLoop = (call: Record<string, unknown>) => ({ systemPrompt: 'sys', messages: [
      { role: 'user', content: [{ type: 'text', text: 'look it up' }], timestamp: 1 },
      { ...reply('', 'gemini-account'), model: 'gemini-flash', content: [
        { type: 'thinking', thinking: 'plan', providerOptions: { google: { thoughtSignature: 'sig' } } },
        { type: 'toolCall', name: 'search', arguments: {}, ...call }], stopReason: 'toolCalls' },
      { role: 'toolResult', toolCallId: String(call.id), toolName: 'search', content: [{ type: 'text', text: 'found' }], isError: false, timestamp: 2 },
    ] }) as unknown as Context;

    it('Gemini → Anthropic with thinking: sends the request without thinking instead of failing', async () => {
      const anthropic = recording('anthropic');
      const anthropicModel = { ...model('claude-model', 'anthropic-account'), promptFamily: 'anthropic', reasoning: true } as Model;
      const transcript = toolLoop({ id: 'call_abc', providerOptions: { google: { thoughtSignature: 'sig' } } });
      expect(fallbackTranscriptFit(anthropicModel, transcript)).toBe('no-thinking');
      const { completion, primaryModel, events } = chain(failing(geminiDaily), [{ id: 'anthropic', model: anthropicModel, port: anthropic.port }]);
      expect((await completion.complete(primaryModel, transcript, { thinkingLevel: 'high' })).provider).toBe('anthropic');
      expect(anthropic.calls[0]!.options?.thinkingLevel).toBe('off');
      // The executed tool call is sent as history, not run again.
      expect(anthropic.calls[0]!.context.messages.map(message => message.role)).toEqual(['user', 'assistant', 'toolResult']);
      expect(events).toHaveLength(1);
    });

    it('skips Gemini without thought signatures and Mistral with foreign tool ids', async () => {
      const unsigned = toolLoop({ id: 'call_abc' });
      const gemini = recording('gemini3');
      const mistral = recording('mistral');
      const last = recording('deepseek');
      const geminiModel = { ...model('gemini-3-pro', 'g3-account'), promptFamily: 'google' } as Model;
      const mistralModel = { ...model('mistral-large-latest', 'mistral-account'), promptFamily: 'openai-compatible' } as Model;
      expect(fallbackTranscriptFit(geminiModel, unsigned)).toBe('skip');
      expect(fallbackTranscriptFit(mistralModel, unsigned)).toBe('skip');
      expect(fallbackTranscriptFit(mistralModel, toolLoop({ id: 'abcDEF123' }))).toBe('ok');
      const { completion, primaryModel } = chain(failing(geminiDaily), [
        { id: 'gemini3', model: geminiModel, port: gemini.port },
        { id: 'mistral', model: mistralModel, port: mistral.port },
        { id: 'deepseek', model: model('deepseek-chat', 'deepseek-account'), port: last.port },
      ]);
      expect((await completion.complete(primaryModel, unsigned)).provider).toBe('deepseek');
      expect(gemini.calls).toHaveLength(0);
      expect(mistral.calls).toHaveLength(0);
    });
  });

  describe('consecutive timeouts (#1270)', () => {
    it('a one-off timeout behaves as before: no switch, no skip', async () => {
      const target = recording('cnb');
      const { completion, primaryModel, registry } = chain(failing(timeout()), [{ id: 'cnb', model: model('cnb-model', 'cnb-account'), port: target.port }]);
      await expect(completion.complete(primaryModel, context)).rejects.toMatchObject({ name: 'TimeoutError' });
      expect((await completion.complete(primaryModel, context)).provider).toBe('gemini');
      expect(target.calls).toHaveLength(0);
      expect(registry.list()).toEqual([]);
    });

    it(`switches after ${CONSECUTIVE_TIMEOUTS_TO_SWITCH} consecutive timeouts within the operation only`, async () => {
      const target = recording('cnb');
      const registry = new ModelAvailabilityRegistry({ now: () => 0 });
      const { completion, primaryModel, events } = chain(failing(timeout(), timeout()), [{ id: 'cnb', model: model('cnb-model', 'cnb-account'), port: target.port }], registry);
      await expect(completion.complete(primaryModel, context)).rejects.toMatchObject({ name: 'TimeoutError' });
      expect((await completion.complete(primaryModel, context)).provider).toBe('cnb');
      expect(events[0]).toMatchObject({ reason: 'timeout', phase: 'request' });
      expect(events[0]!.fromUntil).toBeUndefined();
      // One operation (one user's huge prompt) never skips the model for everyone.
      expect(registry.unavailable('gemini-account', 'gemini-flash')).toBeUndefined();
    });

    it(`skips globally once ${TIMEOUT_GLOBAL_OPERATIONS} distinct operations time out within the window`, async () => {
      let now = 0;
      const registry = new ModelAvailabilityRegistry({ now: () => now });
      const operation = () => chain(failing(timeout(), timeout()), [{ id: 'cnb', model: model('cnb-model', 'cnb-account'), port: recording('cnb').port }], registry);
      const run = async (op: ReturnType<typeof operation>) => {
        await op.completion.complete(op.primaryModel, context).catch(() => undefined);
        return op.completion.complete(op.primaryModel, context);
      };
      await run(operation());
      expect(registry.unavailable('gemini-account', 'gemini-flash')).toBeUndefined();
      // A second operation, but outside the window: still nothing global.
      now = TIMEOUT_GLOBAL_WINDOW_MS + 1;
      await run(operation());
      expect(registry.unavailable('gemini-account', 'gemini-flash')).toBeUndefined();
      now += 30_000;
      const third = operation();
      await run(third);
      expect(registry.unavailable('gemini-account', 'gemini-flash')).toMatchObject({ reason: 'timeout', until: now + TIMEOUT_FALLBACK_COOLDOWN_MS });
    });

    it('does not count a caller-supplied AbortSignal.timeout', async () => {
      const target = recording('cnb');
      const registry = new ModelAvailabilityRegistry();
      const aborting: LlmCompletionPort = {
        complete: (_m, _c, options) => new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(options.signal!.reason), { once: true });
        }),
        completeSimple: async () => reply('unused', 'gemini'),
      };
      const { completion, primaryModel, events } = chain(aborting, [{ id: 'cnb', model: model('cnb-model', 'cnb-account'), port: target.port }], registry);
      for (let i = 0; i < 3; i++) {
        await expect(completion.complete(primaryModel, context, { signal: AbortSignal.timeout(5) })).rejects.toMatchObject({ name: 'TimeoutError' });
      }
      expect(target.calls).toHaveLength(0);
      expect(events).toEqual([]);
      expect(registry.list()).toEqual([]);
    });

    it('composes with the resilience per-attempt timer: the attempt after the second timeout goes to the fallback', async () => {
      const target = recording('cnb');
      let primaryCalls = 0;
      const hanging: LlmCompletionPort = {
        complete: (_m, _c, options) => { primaryCalls++; return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(options.signal!.reason), { once: true });
        }); },
        completeSimple: async () => reply('unused', 'gemini'),
      };
      const { completion, primaryModel } = chain(hanging, [{ id: 'cnb', model: model('cnb-model', 'cnb-account'), port: target.port }]);
      const resilient = createResilientCompletionPort(completion, { config: { requestTimeoutMs: 20, maxRetries: 2 }, sleep: async () => undefined });
      expect((await resilient.complete(primaryModel, context)).provider).toBe('cnb');
      expect(primaryCalls).toBe(2);
    });

    describe('first-response deadline (no_response) switches immediately', () => {
      /** Hangs (no response headers, no stream event) for the first `hangs` calls, then answers. */
      function silentThenAnswer(hangs: number, providerName = 'gemini') {
        let calls = 0;
        const port: LlmCompletionPort = {
          complete: (_m, _c, options) => {
            calls++;
            if (calls > hangs) return Promise.resolve(reply(`${providerName} answer`, providerName));
            return new Promise((_resolve, reject) => {
              options?.signal?.addEventListener('abort', () => reject(options.signal!.reason), { once: true });
            });
          },
          completeSimple: async () => reply('unused', providerName),
        };
        return { port, calls: () => calls };
      }
      const resilientOver = (completion: LlmCompletionPort) => createResilientCompletionPort(completion, {
        config: { firstResponseTimeoutMs: 20, requestTimeoutMs: 0, maxRetries: 2 }, sleep: async () => undefined,
      });

      it('switches immediately on the first no_response using the caller signal', async () => {
        let fallbackSignalAborted: boolean | undefined;
        const target: LlmCompletionPort = {
          complete: async (_m, _c, options) => {
            fallbackSignalAborted = options?.signal?.aborted;
            return reply('cnb answer', 'cnb');
          },
          completeSimple: async () => reply('cnb answer', 'cnb'),
        };
        const primary = silentThenAnswer(Infinity);
        const { completion, primaryModel, events, registry } = chain(primary.port, [
          { id: 'cnb', model: model('cnb-model', 'cnb-account'), port: target },
        ]);
        const resilient = resilientOver(completion);
        const callerController = new AbortController();
        const result = await resilient.complete(primaryModel, context, { signal: callerController.signal });
        expect(result.provider).toBe('cnb');
        expect(fallbackSignalAborted).toBe(false);
        expect(primary.calls()).toBe(1);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ reason: 'timeout', from: { model: 'gemini-flash' }, to: { model: 'cnb-model' } });
        // One operation never skips the model for everyone.
        expect(registry.unavailable('gemini-account', 'gemini-flash')).toBeUndefined();
      });

      it('does not switch on no_response when retryAllowed returns false', async () => {
        const target = recording('cnb');
        const primary = silentThenAnswer(Infinity);
        const { completion, primaryModel, events } = chain(primary.port, [
          { id: 'cnb', model: model('cnb-model', 'cnb-account'), port: target.port },
        ]);
        const resilient = resilientOver(completion);
        await expect(resilient.complete(primaryModel, context, { retryAllowed: () => false }))
          .rejects.toMatchObject({ name: 'FirstResponseTimeoutError' });
        expect(target.calls).toHaveLength(0);
        expect(events).toEqual([]);
      });

      it(`skips the model globally only after ${TIMEOUT_GLOBAL_OPERATIONS} distinct operations hit no_response within the window`, async () => {
        const registry = new ModelAvailabilityRegistry({ now: () => 1_000 });
        for (let i = 0; i < TIMEOUT_GLOBAL_OPERATIONS; i++) {
          const target = recording('cnb');
          const primary = silentThenAnswer(Infinity);
          const { completion, primaryModel } = chain(
            primary.port,
            [{ id: 'cnb', model: model('cnb-model', 'cnb-account'), port: target.port }],
            registry,
          );
          const resilient = resilientOver(completion);
          expect((await resilient.complete(primaryModel, context)).provider).toBe('cnb');
          if (i < TIMEOUT_GLOBAL_OPERATIONS - 1) {
            expect(registry.unavailable('gemini-account', 'gemini-flash')).toBeUndefined();
          }
        }
        expect(registry.unavailable('gemini-account', 'gemini-flash')).toMatchObject({
          reason: 'timeout',
          until: 1_000 + TIMEOUT_FALLBACK_COOLDOWN_MS,
        });
      });

      it('a caller-supplied AbortSignal.timeout is not counted and does not switch', async () => {
        const target = recording('cnb');
        const primary = silentThenAnswer(Infinity);
        const { completion, primaryModel, events } = chain(primary.port, [{ id: 'cnb', model: model('cnb-model', 'cnb-account'), port: target.port }]);
        const resilient = createResilientCompletionPort(completion, {
          config: { firstResponseTimeoutMs: 10_000, requestTimeoutMs: 0, maxRetries: 0 }, sleep: async () => undefined,
        });
        for (let i = 0; i < 3; i++) {
          await expect(resilient.complete(primaryModel, context, { signal: AbortSignal.timeout(5) })).rejects.toBeDefined();
        }
        expect(target.calls).toHaveLength(0);
        expect(events).toEqual([]);
      });
    });

    it('never switches after streamed text, even on repeated timeouts', async () => {
      const target = recording('cnb');
      const streaming: LlmCompletionPort = {
        complete: async (_m, _c, options) => { options?.onTextDelta?.('partial'); throw timeout(); },
        completeSimple: async () => reply('unused', 'gemini'),
      };
      const { completion, primaryModel } = chain(streaming, [{ id: 'cnb', model: model('cnb-model', 'cnb-account'), port: target.port }]);
      for (let i = 0; i < 3; i++) {
        await expect(completion.complete(primaryModel, context, { onTextDelta: () => undefined })).rejects.toMatchObject({ name: 'TimeoutError' });
      }
      expect(target.calls).toHaveLength(0);
    });
  });
});

describe('network errors and 5xx switch after the same-model retries (#1250 b40 fallback-skips-network-and-5xx)', () => {
  const networkError = () => Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } });
  const badGateway = () => Object.assign(new Error('bad gateway'), { statusCode: 502 });
  type Skip = Parameters<NonNullable<Parameters<typeof createFallbackCompletionPort>[0]['onFallbackSkipped']>>[0];

  /** Ports that fail `failures` times (one per call), then answer. */
  function flaky(name: string, failures: number, error: () => Error) {
    let calls = 0;
    const completion: LlmCompletionPort = {
      complete: async () => { calls++; if (calls <= failures) throw error(); return reply(`${name} answer`, name); },
      completeSimple: async () => reply(`${name} answer`, name),
    };
    return { completion, calls: () => calls };
  }

  function build(input: Readonly<{
    primaryFailures: number;
    fallback1Failures?: number;
    fallback2Failures?: number;
    error: () => Error;
    registry?: ModelAvailabilityRegistry;
    fallbacks?: 0 | 2;
  }>) {
    const registry = input.registry ?? new ModelAvailabilityRegistry({ now: () => 1_000 });
    const primary = flaky('relay', input.primaryFailures, input.error);
    // Fallbacks run under their own resilience policy (`maxRetries: 1` = two attempts each).
    const fallback1 = flaky('backup1', input.fallback1Failures ?? 0, input.error);
    const fallback2 = flaky('backup2', input.fallback2Failures ?? 0, input.error);
    const events: ModelFallbackEvent[] = [];
    const skips: Skip[] = [];
    const primaryModel = model('relay-model', 'relay-account');
    const transport = createFallbackCompletionPort({
      purpose: 'chat', registry, onFallback: event => events.push(event), onFallbackSkipped: event => skips.push(event),
      primary: { endpoint: { profileId: 'relay', accountId: 'relay-account', model: 'relay-model' }, model: primaryModel, completion: primary.completion },
      fallbacks: input.fallbacks === 0 ? [] : [
        { endpoint: { profileId: 'backup1', accountId: 'backup1-account', model: 'backup1-model' },
          resolve: async () => ({ model: { ...model('backup1-model', 'backup1-account'), executionPolicy: { maxRetries: 1, baseDelayMs: 0, maxDelayMs: 0 } },
            completion: fallback1.completion }) },
        { endpoint: { profileId: 'backup2', accountId: 'backup2-account', model: 'backup2-model' },
          resolve: async () => ({ model: { ...model('backup2-model', 'backup2-account'), executionPolicy: { maxRetries: 1, baseDelayMs: 0, maxDelayMs: 0 } },
            completion: fallback2.completion }) },
      ],
    });
    const retries: string[] = [];
    const giveUps: string[] = [];
    // The turn's same-model resilience sits above the fallback port, as in production.
    const completion = createResilientCompletionPort(transport, { config: { maxRetries: 2 }, sleep: async () => undefined,
      onEvent: event => { if (event.type === 'retry') retries.push(event.kind); if (event.type === 'give_up') giveUps.push(event.kind); } });
    return { completion, primary, fallback1, fallback2, events, skips, registry, primaryModel, retries, giveUps };
  }

  it.each([['network', networkError, 'network'], ['502', badGateway, 'server']] as const)(
    'retries the selected model, then answers from fallback 1 on a %s error', async (_name, error, kind) => {
      const run = build({ primaryFailures: 3, error });
      const answer = await run.completion.complete(run.primaryModel, context);
      expect(answer.provider).toBe('backup1');
      // Two same-model retries first (the 9:00 log: two provider_retry), then the switch instead of give_up.
      expect(run.primary.calls()).toBe(3);
      expect(run.retries).toEqual([kind, kind]);
      expect(run.giveUps).toEqual([]);
      expect(run.events).toEqual([expect.objectContaining({ reason: kind, phase: 'request',
        from: expect.objectContaining({ profileId: 'relay' }), to: expect.objectContaining({ profileId: 'backup1' }) })]);
      expect(run.skips).toEqual([]);
      // One operation is not enough to skip the model for everyone.
      expect(run.registry.list()).toEqual([]);
    });

  it.each([['network', networkError, 'network'], ['502', badGateway, 'server']] as const)(
    'moves on to fallback 2 when fallback 1 also fails with a %s error', async (_name, error, kind) => {
      const run = build({ primaryFailures: 3, fallback1Failures: 2, error });
      const answer = await run.completion.complete(run.primaryModel, context);
      expect(answer.provider).toBe('backup2');
      expect(run.fallback1.calls()).toBe(2);
      expect(run.events.map(event => [event.from.profileId, event.to.profileId, event.reason]))
        .toEqual([['relay', 'backup1', kind], ['backup1', 'backup2', kind]]);
    });

  it('records fallback_skipped `exhausted` when every fallback failed', async () => {
    const run = build({ primaryFailures: 3, fallback1Failures: 2, fallback2Failures: 2, error: networkError });
    await expect(run.completion.complete(run.primaryModel, context)).rejects.toThrow();
    expect(run.events.map(event => event.to.profileId)).toEqual(['backup1', 'backup2']);
    expect(run.skips).toEqual([expect.objectContaining({ purpose: 'chat', kind: 'network', reason: 'exhausted',
      from: expect.objectContaining({ profileId: 'backup2' }) })]);
  });

  it('records fallback_skipped `no_fallbacks` when the purpose has none', async () => {
    const run = build({ primaryFailures: 3, error: networkError, fallbacks: 0 });
    await expect(run.completion.complete(run.primaryModel, context)).rejects.toBeInstanceOf(ProviderRequestError);
    expect(run.retries).toEqual(['network', 'network']);
    expect(run.giveUps).toEqual(['network']);
    expect(run.skips).toEqual([expect.objectContaining({ kind: 'network', reason: 'no_fallbacks' })]);
  });

  it('records fallback_skipped `not_switching` for a failure class that does not switch', async () => {
    const run = build({ primaryFailures: 1, error: () => Object.assign(new Error('bad'), { statusCode: 400 }) });
    await expect(run.completion.complete(run.primaryModel, context)).rejects.toThrow('bad');
    expect(run.events).toEqual([]);
    expect(run.skips).toEqual([expect.objectContaining({ kind: 'bad_request', reason: 'not_switching',
      from: expect.objectContaining({ profileId: 'relay' }) })]);
  });

  it('keeps the switch inside the operation; a later operation starts on the primary again', async () => {
    const registry = new ModelAvailabilityRegistry({ now: () => 1_000 });
    const first = build({ primaryFailures: 3, error: networkError, registry });
    expect((await first.completion.complete(first.primaryModel, context)).provider).toBe('backup1');
    // Same operation, next request: stays on the fallback.
    expect((await first.completion.complete(first.primaryModel, context)).provider).toBe('backup1');
    expect(first.primary.calls()).toBe(3);
    // Another operation (the relay is back): answered by the primary, nothing marked.
    const second = build({ primaryFailures: 0, error: networkError, registry });
    expect((await second.completion.complete(second.primaryModel, context)).provider).toBe('relay');
    expect(registry.unavailable('relay-account', 'relay-model')).toBeUndefined();
  });

  it(`skips the model globally only after ${TIMEOUT_GLOBAL_OPERATIONS} operations gave up on it within the window`, async () => {
    let now = 1_000;
    const registry = new ModelAvailabilityRegistry({ now: () => now });
    const first = build({ primaryFailures: 3, error: badGateway, registry });
    await first.completion.complete(first.primaryModel, context);
    expect(registry.unavailable('relay-account', 'relay-model')).toBeUndefined();
    // Outside the window: still counted as a first operation.
    now += TIMEOUT_GLOBAL_WINDOW_MS + 1;
    const second = build({ primaryFailures: 3, error: badGateway, registry });
    await second.completion.complete(second.primaryModel, context);
    expect(registry.unavailable('relay-account', 'relay-model')).toBeUndefined();
    now += 1_000;
    const third = build({ primaryFailures: 3, error: badGateway, registry });
    expect((await third.completion.complete(third.primaryModel, context)).provider).toBe('backup1');
    expect(registry.unavailable('relay-account', 'relay-model')).toMatchObject({ reason: 'server', until: now + TIMEOUT_FALLBACK_COOLDOWN_MS });
    expect(third.events.at(-1)).toMatchObject({ reason: 'server', fromUntil: now + TIMEOUT_FALLBACK_COOLDOWN_MS });
    // Timeouts are counted on their own: these operations do not count toward a timeout skip.
    expect(registry.noteOperationTimeouts({ accountId: 'relay-account', model: 'relay-model', operation: {} })).toBe(false);
  });

  it('uses the short cooldown for network / 5xx skips', () => {
    expect(modelFallbackResetAt({ kind: 'network' }, 0)).toBe(TIMEOUT_FALLBACK_COOLDOWN_MS);
    expect(modelFallbackResetAt({ kind: 'server' }, 0)).toBe(TIMEOUT_FALLBACK_COOLDOWN_MS);
  });
});

describe('the network / 5xx switch follows what the same-model retries actually do (#1250 b40 review)', () => {
  const networkError = () => Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } });
  type Skip = Parameters<NonNullable<Parameters<typeof createFallbackCompletionPort>[0]['onFallbackSkipped']>>[0];

  function build(primary: LlmCompletionPort) {
    const registry = new ModelAvailabilityRegistry({ now: () => 1_000 });
    const backup = port('backup');
    const events: ModelFallbackEvent[] = [];
    const skips: Skip[] = [];
    const primaryModel = model('relay-model', 'relay-account');
    const transport = createFallbackCompletionPort({
      purpose: 'chat', registry, onFallback: event => events.push(event), onFallbackSkipped: event => skips.push(event),
      primary: { endpoint: { profileId: 'relay', accountId: 'relay-account', model: 'relay-model' }, model: primaryModel, completion: primary },
      fallbacks: [{ endpoint: { profileId: 'backup', accountId: 'backup-account', model: 'backup-model' },
        resolve: async () => ({ model: model('backup-model', 'backup-account'), completion: backup.completion }) }],
    });
    const retries: string[] = [];
    const completion = createResilientCompletionPort(transport, { config: { maxRetries: 2 }, sleep: async () => undefined,
      onEvent: event => { if (event.type === 'retry') retries.push(event.kind); } });
    return { completion, backup, events, skips, registry, primaryModel, retries };
  }

  it('switches on the first 503 whose Retry-After is longer than the same-model retries wait', async () => {
    let calls = 0;
    const longWait = () => Object.assign(new Error('busy'), { statusCode: 503, responseHeaders: { 'retry-after': '600' } });
    const run = build({ complete: async () => { calls++; throw longWait(); }, completeSimple: async () => { throw longWait(); } });
    expect((await run.completion.complete(run.primaryModel, context)).provider).toBe('backup');
    expect(calls).toBe(1);
    expect(run.retries).toEqual([]);
    expect(run.events.map(event => event.reason)).toEqual(['server']);
  });

  it('does not switch or report a skip when the caller cancelled the request', async () => {
    const controller = new AbortController();
    const run = build({
      complete: async () => { controller.abort(); throw networkError(); },
      completeSimple: async () => { throw networkError(); },
    });
    await expect(run.completion.complete(run.primaryModel, context, { signal: controller.signal })).rejects.toThrow();
    expect(run.backup.calls).toHaveLength(0);
    expect(run.events).toEqual([]);
    expect(run.skips).toEqual([]);
    expect(run.retries).toEqual([]);
  });

  it('does not switch once text of the last attempt reached the user', async () => {
    const run = build({
      complete: async (_m, _c, options) => { options?.onTextDelta?.('partial'); throw networkError(); },
      completeSimple: async () => { throw networkError(); },
    });
    await expect(run.completion.complete(run.primaryModel, context, { onTextDelta: () => undefined })).rejects.toThrow();
    expect(run.backup.calls).toHaveLength(0);
    expect(run.retries).toEqual(['network', 'network']);
    expect(run.skips).toEqual([expect.objectContaining({ kind: 'network', reason: 'streamed' })]);
  });

  it('does not switch when the caller forbids another attempt, and reports why', async () => {
    const run = build({ complete: async () => { throw networkError(); }, completeSimple: async () => { throw networkError(); } });
    await expect(run.completion.complete(run.primaryModel, context, { retryAllowed: () => false })).rejects.toThrow();
    expect(run.backup.calls).toHaveLength(0);
    expect(run.retries).toEqual([]);
    expect(run.skips).toEqual([expect.objectContaining({ kind: 'network', reason: 'retry_forbidden' })]);
  });
});

describe('cross-driver fallback unsupported option pruning', () => {
  it('pruneFallbackStreamOptions strips driver-declared unsupported options and driver-owned cache hints without mutating input', () => {
    const controller = new AbortController();
    const input = Object.freeze({
      temperature: 0.7,
      maxTokens: 4096,
      promptCache: true,
      promptCacheKey: 'zhin:chat:deepseek:deepseek-chat',
      promptCacheRetention: 'in_memory' as const,
      sessionId: 'session-1',
      thinkingLevel: 'medium' as const,
      toolChoice: 'auto' as const,
      outputSchema: { type: 'object' },
      signal: controller.signal,
    });

    const codexLike = pruneFallbackStreamOptions(
      {
        maxTokens: 8192,
        promptCacheRouting: 'driver',
        unsupportedRequestOptions: ['temperature', 'maxTokens', 'promptCacheKey', 'promptCacheRetention'],
      },
      input,
    );
    expect(codexLike).not.toHaveProperty('temperature');
    expect(codexLike).not.toHaveProperty('maxTokens');
    expect(codexLike).not.toHaveProperty('promptCacheKey');
    expect(codexLike).not.toHaveProperty('promptCacheRetention');
    expect(codexLike).toMatchObject({
      promptCache: true,
      sessionId: 'session-1',
      thinkingLevel: 'medium',
      toolChoice: 'auto',
      outputSchema: { type: 'object' },
      signal: controller.signal,
    });

    const driverCacheOnly = pruneFallbackStreamOptions(
      { maxTokens: 2048, promptCacheRouting: 'driver' },
      input,
    );
    expect(driverCacheOnly).not.toHaveProperty('promptCacheKey');
    expect(driverCacheOnly).not.toHaveProperty('promptCacheRetention');
    expect(driverCacheOnly.temperature).toBe(0.7);
    expect(driverCacheOnly.maxTokens).toBe(2048);

    const customDriver = pruneFallbackStreamOptions(
      { maxTokens: 2048, unsupportedRequestOptions: ['temperature', 'thinkingLevel', 'outputSchema'] },
      input,
      { noThinking: true },
    );
    expect(customDriver).not.toHaveProperty('temperature');
    expect(customDriver).not.toHaveProperty('thinkingLevel');
    expect(customDriver).not.toHaveProperty('outputSchema');
    expect(customDriver.maxTokens).toBe(2048);
    expect(customDriver.promptCacheKey).toBe('zhin:chat:deepseek:deepseek-chat');
  });

  it('prunes unsupported options on request-time fallback while preserving strict validation on direct calls and keeping options for later fallbacks', async () => {
    const registry = new ModelAvailabilityRegistry({ now: () => 0 });
    const primaryModel = model('deepseek-chat', 'deepseek');
    const codexModel: Model = {
      ...model('gpt-5.3-codex', 'codex'),
      promptCacheRouting: 'driver',
      unsupportedRequestOptions: ['temperature', 'maxTokens', 'promptCacheKey', 'promptCacheRetention'],
    };
    const thirdModel = model('claude-sonnet', 'anthropic');

    let receivedByCodex: Record<string, unknown> | undefined;
    const codexValidateAndReply: LlmCompletionPort = {
      complete: async (m, _c, opts) => {
        if (opts?.temperature !== undefined || opts?.maxTokens !== undefined
          || opts?.promptCacheKey !== undefined || opts?.promptCacheRetention !== undefined) {
          throw Object.assign(new Error('unsupported-parameter'), { code: 'unsupported-parameter' });
        }
        receivedByCodex = { ...opts };
        return reply('codex answer', m.id);
      },
      completeSimple: async (m, _c, opts) => codexValidateAndReply.complete(m, _c, opts),
    };

    const callerOptions = {
      temperature: 0.6,
      maxTokens: 2048,
      promptCache: true,
      promptCacheKey: 'zhin:chat:deepseek:deepseek-chat',
      promptCacheRetention: 'in_memory' as const,
      sessionId: 'sess-42',
      outputSchema: { type: 'object' },
    };

    // A selected model that rejects them is asked once more without the options it declares unsupported.
    const directCodexPort = createFallbackCompletionPort({
      purpose: 'chat',
      registry,
      primary: { endpoint: { profileId: 'codex', accountId: 'codex-acct', model: codexModel.id }, model: codexModel, completion: codexValidateAndReply },
      fallbacks: [{
        endpoint: { profileId: 'third', accountId: 'third-acct', model: thirdModel.id },
        resolve: async () => ({ model: thirdModel, completion: port('third').completion }),
      }],
    });
    expect((await directCodexPort.complete(codexModel, context, callerOptions)).model).toBe('gpt-5.3-codex');
    expect(receivedByCodex).not.toHaveProperty('temperature');
    expect(receivedByCodex).toMatchObject({ sessionId: 'sess-42' });
    expect(registry.list()).toEqual([]);
    receivedByCodex = undefined;

    // Request-time fallback from primary -> codex prunes unsupported options and succeeds.
    const fallbackPort = createFallbackCompletionPort({
      purpose: 'chat',
      registry,
      primary: {
        endpoint: { profileId: 'primary', accountId: 'deepseek-acct', model: primaryModel.id },
        model: primaryModel,
        completion: port('deepseek', [billing]).completion,
      },
      fallbacks: [{
        endpoint: { profileId: 'codex', accountId: 'codex-acct', model: codexModel.id },
        resolve: async () => ({ model: codexModel, completion: codexValidateAndReply }),
      }],
    });
    const replyMsg = await fallbackPort.complete(primaryModel, context, callerOptions);
    expect(replyMsg.model).toBe('gpt-5.3-codex');
    expect(receivedByCodex).toBeDefined();
    expect(receivedByCodex).not.toHaveProperty('temperature');
    expect(receivedByCodex).not.toHaveProperty('maxTokens');
    expect(receivedByCodex).not.toHaveProperty('promptCacheKey');
    expect(receivedByCodex).not.toHaveProperty('promptCacheRetention');
    expect(receivedByCodex).toMatchObject({
      promptCache: true,
      sessionId: 'sess-42',
      outputSchema: { type: 'object' },
    });

    // If the first fallback (codex) also fails, a second fallback that supports those options still receives them.
    let receivedByThird: Record<string, unknown> | undefined;
    const chainedPort = createFallbackCompletionPort({
      purpose: 'chat',
      registry: new ModelAvailabilityRegistry({ now: () => 0 }),
      primary: {
        endpoint: { profileId: 'primary', accountId: 'deepseek-acct', model: primaryModel.id },
        model: primaryModel,
        completion: port('deepseek', [billing]).completion,
      },
      fallbacks: [
        {
          endpoint: { profileId: 'codex', accountId: 'codex-acct', model: codexModel.id },
          resolve: async () => ({
            model: codexModel,
            completion: port('codex', [unauthorized]).completion,
          }),
        },
        {
          endpoint: { profileId: 'third', accountId: 'third-acct', model: thirdModel.id },
          resolve: async () => ({
            model: thirdModel,
            completion: {
              complete: async (m, _c, opts) => { receivedByThird = { ...opts }; return reply('third answer', m.id); },
              completeSimple: async (m, _c, opts) => { receivedByThird = { ...opts }; return reply('third answer', m.id); },
            },
          }),
        },
      ],
    });
    const thirdReply = await chainedPort.complete(primaryModel, context, callerOptions);
    expect(thirdReply.model).toBe('claude-sonnet');
    expect(receivedByThird).toMatchObject({
      temperature: 0.6,
      maxTokens: 100,
      promptCache: true,
      promptCacheKey: 'zhin:chat:deepseek:deepseek-chat',
      promptCacheRetention: 'in_memory',
      sessionId: 'sess-42',
    });
  });

  it('continues to the next fallback when a fallback candidate rejects with ProviderProtocolError(unsupported-parameter)', async () => {
    const registry = new ModelAvailabilityRegistry({ now: () => 0 });
    const primaryModel = model('deepseek-chat', 'deepseek');
    const strictFallbackModel = model('strict-protocol', 'strict');
    const nextFallbackModel = model('claude-sonnet', 'anthropic');
    const events: ModelFallbackEvent[] = [];
    const skips: Array<{ kind: string; reason: string }> = [];

    const completion = createFallbackCompletionPort({
      purpose: 'chat',
      registry,
      onFallback: event => events.push(event),
      onFallbackSkipped: event => skips.push({ kind: event.kind, reason: event.reason }),
      primary: {
        endpoint: { profileId: 'primary', accountId: 'deepseek-acct', model: primaryModel.id },
        model: primaryModel,
        completion: port('deepseek', [billing]).completion,
      },
      fallbacks: [
        {
          endpoint: { profileId: 'strict', accountId: 'strict-acct', model: strictFallbackModel.id },
          resolve: async () => ({
            model: strictFallbackModel,
            completion: port('strict', [new ProviderProtocolError('unsupported-parameter')]).completion,
          }),
        },
        {
          endpoint: { profileId: 'next', accountId: 'anthropic-acct', model: nextFallbackModel.id },
          resolve: async () => ({
            model: nextFallbackModel,
            completion: port('claude-sonnet').completion,
          }),
        },
      ],
    });

    const fallbackReply = await completion.complete(primaryModel, context, { temperature: 0.7 });
    expect(fallbackReply.model).toBe('claude-sonnet');
    expect(skips).toEqual([]);
    expect(events.map(event => ({ from: event.from.model, to: event.to.model, reason: event.reason }))).toEqual([
      { from: 'deepseek-chat', to: 'strict-protocol', reason: 'billing' },
      { from: 'strict-protocol', to: 'claude-sonnet', reason: 'unsupported_parameter' },
    ]);
    // Request-specific protocol incompatibility must not mark the candidate globally unavailable.
    expect(registry.unavailable('strict-acct', 'strict-protocol')).toBeUndefined();

    // When no later fallback remains after an unsupported-parameter rejection, report exhausted (not not_switching).
    const exhaustedSkips: Array<{ kind: string; reason: string }> = [];
    const singleFallback = createFallbackCompletionPort({
      purpose: 'chat',
      registry: new ModelAvailabilityRegistry({ now: () => 0 }),
      onFallbackSkipped: event => exhaustedSkips.push({ kind: event.kind, reason: event.reason }),
      primary: {
        endpoint: { profileId: 'primary', accountId: 'deepseek-acct', model: primaryModel.id },
        model: primaryModel,
        completion: port('deepseek', [billing]).completion,
      },
      fallbacks: [{
        endpoint: { profileId: 'strict', accountId: 'strict-acct', model: strictFallbackModel.id },
        resolve: async () => ({
          model: strictFallbackModel,
          completion: port('strict', [new ProviderProtocolError('unsupported-parameter')]).completion,
        }),
      }],
    });
    await expect(singleFallback.complete(primaryModel, context, { temperature: 0.7 }))
      .rejects.toMatchObject({ code: 'unsupported-parameter' });
    expect(exhaustedSkips).toEqual([{ kind: 'unknown', reason: 'exhausted' }]);
  });
});

describe('graded fallback over account pools', () => {
  const endpoint = (profileId: string, accountId: string, serviceId: string, modelId = 'm') => ({ profileId, accountId, model: modelId, serviceId });
  const candidate = (profileId: string, accountId: string, serviceId: string, completion: LlmCompletionPort, modelId = 'm') => ({
    endpoint: endpoint(profileId, accountId, serviceId, modelId),
    resolve: async () => ({ model: model(modelId, accountId), completion }),
  });
  const network = Object.assign(new Error('fetch failed'), { code: 'ECONNRESET' });

  it('passes over every account of the service on a network failure, and only the pool (same model) on a 5xx', async () => {
    const calls: string[] = [];
    const answering = (name: string): LlmCompletionPort => ({
      complete: async () => { calls.push(name); return reply(name, name); },
      completeSimple: async () => reply(name, name),
    });
    const build = (error: unknown) => createFallbackCompletionPort({
      purpose: 'chat', registry: new ModelAvailabilityRegistry(),
      primary: { endpoint: endpoint('p', 'k0', 's'), model: model('m', 'k0'), completion: port('k0', [error]).completion },
      fallbacks: [
        candidate('p', 'k1', 's', answering('k1')),
        candidate('q', 'k2', 's', answering('k2-other-model'), 'n'),
        candidate('r', 'x', 'other', answering('x')),
      ],
    });
    expect((await build(network).complete(model('m', 'k0'), context)).provider).toBe('x');
    expect((await build(Object.assign(new Error('bad gateway'), { statusCode: 502 })).complete(model('m', 'k0'), context)).provider)
      .toBe('k2-other-model');
    expect(calls).toEqual(['x', 'k2-other-model']);
  });

  it('passes over a model rejecting a parameter it does not declare, without cooling it down', async () => {
    const registry = new ModelAvailabilityRegistry();
    const rejecting = port('k0', [new ProviderProtocolError('unsupported-parameter')]).completion;
    const completion = createFallbackCompletionPort({
      purpose: 'chat', registry,
      primary: { endpoint: endpoint('p', 'k0', 's'), model: model('m', 'k0'), completion: rejecting },
      fallbacks: [candidate('r', 'x', 'other', port('x').completion)],
    });
    expect((await completion.complete(model('m', 'k0'), context)).provider).toBe('x');
    expect(registry.list()).toEqual([]);
  });

  it('does not ask the other keys of the pool again after a protocol mismatch', async () => {
    const sibling = port('k1');
    const completion = createFallbackCompletionPort({
      purpose: 'chat', registry: new ModelAvailabilityRegistry(),
      primary: { endpoint: endpoint('p', 'k0', 's'), model: model('m', 'k0'),
        completion: port('k0', [new ProviderProtocolError('unsupported-parameter')]).completion },
      fallbacks: [candidate('p', 'k1', 's', sibling.completion), candidate('r', 'x', 'other', port('x').completion)],
    });
    expect((await completion.complete(model('m', 'k0'), context)).provider).toBe('x');
    expect(sibling.calls).toHaveLength(0);
  });

  it('does not re-ask with stripped options when the caller allows no other attempt', async () => {
    const strict = { ...model('m', 'k0'), unsupportedRequestOptions: ['temperature'] } as Model;
    const primary = port('k0', [new ProviderProtocolError('unsupported-parameter')]);
    const completion = createFallbackCompletionPort({
      purpose: 'chat', registry: new ModelAvailabilityRegistry(),
      primary: { endpoint: endpoint('p', 'k0', 's'), model: strict, completion: primary.completion },
      fallbacks: [candidate('r', 'x', 'other', port('x').completion)],
    });
    await expect(completion.complete(strict, context, { temperature: 0.5, retryAllowed: () => false })).rejects.toThrow();
    expect(primary.calls).toHaveLength(1);
  });
});

describe('fallback fresh timeout budget and timeout attribution', () => {
  function virtualClock() {
    let now = 0;
    let nextId = 0;
    const queue = new Map<number, { fn: () => void; at: number; ms: number }>();
    const timers = {
      setTimeout: (fn: () => void, ms: number) => {
        const id = ++nextId;
        queue.set(id, { fn, at: now + ms, ms });
        return id;
      },
      clearTimeout: (handle: unknown) => { queue.delete(handle as number); },
    };
    const advanceBy = async (deltaMs: number) => {
      const target = now + deltaMs;
      while (true) {
        const due = [...queue.entries()]
          .filter(([, entry]) => entry.at <= target)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, entry] = due;
        queue.delete(id);
        now = entry.at;
        entry.fn();
        await Promise.resolve();
      }
      now = target;
      await Promise.resolve();
    };
    return { timers, advanceBy, pending: () => [...queue.values()].map(e => e.ms) };
  }

  it('gives a fallback candidate its own full timeout budget after the primary spends most of its budget and fails', async () => {
    const clock = virtualClock();
    let failPrimary!: (err: Error) => void;
    let resolveFallback!: (msg: AssistantMessage) => void;
    let fallbackSignal: AbortSignal | undefined;

    const primaryModel = model('primary-model', 'primary-acc');
    const primaryPort: LlmCompletionPort = {
      complete: (_m, _c, opts) => {
        opts?.onResponseStart?.();
        return new Promise<AssistantMessage>((_res, rej) => { failPrimary = rej; });
      },
      completeSimple: async () => { throw new Error('unused'); },
    };
    const fallbackPort: LlmCompletionPort = {
      complete: (_m, _c, opts) => {
        fallbackSignal = opts?.signal;
        opts?.onResponseStart?.();
        return new Promise<AssistantMessage>((res, rej) => {
          resolveFallback = res;
          opts?.signal?.addEventListener('abort', () => rej(opts.signal!.reason));
        });
      },
      completeSimple: async () => { throw new Error('unused'); },
    };

    const fallback = createFallbackCompletionPort({
      purpose: 'chat',
      registry: new ModelAvailabilityRegistry({ now: () => 0 }),
      primary: { endpoint: { profileId: 'p1', accountId: 'primary-acc', serviceId: 'primary-svc', model: 'primary-model' }, model: primaryModel, completion: primaryPort },
      fallbacks: [{
        endpoint: { profileId: 'p2', accountId: 'backup-acc', serviceId: 'backup-svc', model: 'backup-model' },
        resolve: async () => ({ model: model('backup-model', 'backup-acc'), completion: fallbackPort }),
      }],
    });
    const events: unknown[] = [];
    const resilient = createResilientCompletionPort(fallback, {
      config: { maxRetries: 0, requestTimeoutMs: 1_000, firstResponseTimeoutMs: 500 },
      timers: clock.timers,
      onEvent: (event) => events.push(event),
    });

    const call = resilient.complete(primaryModel, context);
    // Primary spends 800ms of its 1000ms budget, then fails with 503.
    await clock.advanceBy(800);
    failPrimary(serverError);
    await vi.waitFor(() => expect(resolveFallback).toBeTypeOf('function'));

    // Advance 600ms (total 1400ms, well past primary's 1000ms deadline, but within fallback's fresh 1000ms budget).
    await clock.advanceBy(600);
    expect(fallbackSignal?.aborted).toBe(false);
    resolveFallback(reply('backup ok', 'backup-svc'));

    const result = await call;
    expect(result.provider).toBe('backup-svc');
    expect(events).toEqual([]);
  });

  it('attributes fallback timeouts to the actual fallback candidate provider and model, not the primary', async () => {
    const clock = virtualClock();
    const primaryModel = model('primary-model', 'primary-acc');
    const primaryPort: LlmCompletionPort = {
      complete: async () => { throw geminiDaily; },
      completeSimple: async () => { throw geminiDaily; },
    };
    let fallbackStarted = false;
    const fallbackPort: LlmCompletionPort = {
      complete: (_m, _c, opts) => {
        fallbackStarted = true;
        return new Promise<AssistantMessage>((_res, rej) => {
          opts?.signal?.addEventListener('abort', () => rej(opts.signal!.reason));
        });
      },
      completeSimple: async () => { throw new Error('unused'); },
    };

    const fallback = createFallbackCompletionPort({
      purpose: 'chat',
      registry: new ModelAvailabilityRegistry({ now: () => 0 }),
      primary: { endpoint: { profileId: 'p1', accountId: 'primary-acc', serviceId: 'primary-svc', model: 'primary-model' }, model: primaryModel, completion: primaryPort },
      fallbacks: [{
        endpoint: { profileId: 'p2', accountId: 'backup-acc', serviceId: 'backup-svc', model: 'backup-model' },
        resolve: async () => ({ model: model('backup-model', 'backup-acc'), completion: fallbackPort }),
      }],
    });
    const events: Array<{ type: string; provider?: string; model: string; phase?: string }> = [];
    const resilient = createResilientCompletionPort(fallback, {
      config: { maxRetries: 0, requestTimeoutMs: 2_000, firstResponseTimeoutMs: 500 },
      timers: clock.timers,
      onEvent: (event) => events.push(event),
    });

    const call = resilient.complete(primaryModel, context);
    call.catch(() => {});
    await vi.waitFor(() => expect(fallbackStarted).toBe(true));

    await clock.advanceBy(500);
    await expect(call).rejects.toMatchObject({ kind: 'no_response' });

    const timeouts = events.filter(e => e.type === 'timeout');
    expect(timeouts).toEqual([
      expect.objectContaining({ type: 'timeout', provider: 'backup-svc', model: 'backup-model', phase: 'first_response' }),
    ]);
    // Primary model must not receive a duplicate timeout or give_up event.
    expect(events.some(e => e.model === 'primary-model')).toBe(false);
  });
});
