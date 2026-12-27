import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EMPTY_TOKEN_USAGE,
  ModelAvailabilityRegistry,
  createFallbackCompletionPort,
  type AssistantMessage,
  type Context,
  type LlmCompletionPort,
  type Model,
} from '@zhin.js/ai';
import { getLogger } from '@zhin.js/logger';
import { createTurnCompletionPort } from '../../src/core/agent-core-ports.js';
import { trackTurnCompletionUsage } from '../../src/core/turn-completion-usage.js';
import { TurnTraceCollector } from '../../src/trace/turn-trace.js';
import { registerTurnTrace } from '../../src/trace/turn-trace-registry.js';
import type { ZhinAgentPrivate } from '../../src/internal/agent-host.js';

const releases: Array<() => void> = [];
afterEach(() => {
  for (const release of releases.splice(0)) release();
  vi.restoreAllMocks();
});

function makeModel(id: string, provider: string): Model {
  return { id, name: id, provider, api: 'provider', input: ['text'], contextWindow: 8000, maxTokens: 1000 } as Model;
}

function makeReply(text: string, provider: string, model: string): AssistantMessage {
  return {
    role: 'assistant',
    content: [{ type: 'text', text }],
    api: 'provider',
    provider,
    model,
    usage: structuredClone(EMPTY_TOKEN_USAGE),
    stopReason: 'stop',
    timestamp: 1,
  };
}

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
  return { timers, advanceBy };
}

const emptyContext = { messages: [] } as unknown as Context;

describe('fallback timeout budget and trace attribution in turn completion port', () => {
  it('attributes provider_timeout logs, model_timeout timeline, and model_request to the actual fallback candidate', async () => {
    const clock = virtualClock();
    const warn = vi.spyOn(getLogger('ZhinAgent:AgentLoopTurn'), 'warn');
    const trace = new TurnTraceCollector({ turnId: 'fallback-timeout-turn', sessionKey: 'fixture' });
    releases.push(registerTurnTrace(trace));

    const primaryModel = makeModel('primary-fast', 'primary-acc');
    let fallbackStarted = false;
    const primaryPort: LlmCompletionPort = {
      complete: async () => { throw Object.assign(new Error('bad gateway'), { statusCode: 503 }); },
      completeSimple: async () => { throw new Error('unused'); },
    };
    const fallbackPort: LlmCompletionPort = {
      complete: (_m, _c, opts) => {
        fallbackStarted = true;
        return new Promise<AssistantMessage>((_res, rej) => {
          opts?.signal?.addEventListener('abort', () => rej(opts.signal!.reason));
        });
      },
      completeSimple: async () => { throw new Error('unused'); },
    };

    const fallbackCompletion = createFallbackCompletionPort({
      purpose: 'chat',
      registry: new ModelAvailabilityRegistry({ now: () => 0 }),
      primary: {
        endpoint: { profileId: 'p-primary', accountId: 'primary-acc', serviceId: 'primary-svc', model: 'primary-fast' },
        model: primaryModel,
        completion: primaryPort,
      },
      fallbacks: [{
        endpoint: { profileId: 'p-backup', accountId: 'backup-acc', serviceId: 'backup-svc', model: 'backup-model' },
        resolve: async () => ({ model: makeModel('backup-model', 'backup-acc'), completion: fallbackPort }),
      }],
    });

    const usage = trackTurnCompletionUsage(fallbackCompletion, undefined, {
      turnId: trace.turnId,
      recordBodies: false,
      resolveProvider: (provider) => provider === 'primary-acc' ? 'primary-svc' : provider,
    });
    const host = {
      config: {
        providerResilience: { maxRetries: 0, requestTimeoutMs: 2_000, firstResponseTimeoutMs: 500 },
        providerTimers: clock.timers,
      },
      getTurnExecution: () => ({ model: primaryModel }),
    } as unknown as ZhinAgentPrivate;

    const port = createTurnCompletionPort({
      host,
      providerAlias: 'primary-svc',
      harness: {},
      sessionId: 'sess-1',
      transport: usage.transport,
      turnId: trace.turnId,
      purpose: 'chat',
    });

    const pending = port.complete(primaryModel, emptyContext);
    pending.catch(() => {});
    await vi.waitFor(() => expect(fallbackStarted).toBe(true));

    await clock.advanceBy(500);
    await expect(pending).rejects.toMatchObject({ kind: 'no_response' });

    const timeoutWarns = warn.mock.calls.map(c => String(c[0])).filter(line => line.includes('provider_timeout'));
    expect(timeoutWarns).toHaveLength(1);
    expect(timeoutWarns[0]).toContain('provider: backup-svc');
    expect(timeoutWarns[0]).toContain('model: backup-model');
    expect(timeoutWarns[0]).not.toContain('primary-fast');

    const snapshot = trace.snapshot();
    expect(snapshot.timeline).toContainEqual(
      expect.objectContaining({
        kind: 'model_timeout',
        detail: 'backup-svc/backup-model no response after 500ms (attempt 1)',
      }),
    );
    expect(snapshot.requests).toEqual([
      expect.objectContaining({
        provider: 'backup-svc',
        model: 'backup-model',
        status: 'failed',
      }),
    ]);
  });

  it('completes on fallback with a full timeout budget after primary burns most of its budget and records fallback in trace', async () => {
    const clock = virtualClock();
    const trace = new TurnTraceCollector({ turnId: 'fallback-budget-turn', sessionKey: 'fixture' });
    releases.push(registerTurnTrace(trace));

    const primaryModel = makeModel('primary-fast', 'primary-acc');
    let failPrimary!: (err: Error) => void;
    let resolveFallback!: (msg: AssistantMessage) => void;
    const primaryPort: LlmCompletionPort = {
      complete: (_m, _c, opts) => {
        opts?.onResponseStart?.();
        return new Promise<AssistantMessage>((_res, rej) => { failPrimary = rej; });
      },
      completeSimple: async () => { throw new Error('unused'); },
    };
    const fallbackPort: LlmCompletionPort = {
      complete: (_m, _c, opts) => {
        opts?.onResponseStart?.();
        return new Promise<AssistantMessage>((res, rej) => {
          resolveFallback = res;
          opts?.signal?.addEventListener('abort', () => rej(opts.signal!.reason));
        });
      },
      completeSimple: async () => { throw new Error('unused'); },
    };

    const fallbackCompletion = createFallbackCompletionPort({
      purpose: 'chat',
      registry: new ModelAvailabilityRegistry({ now: () => 0 }),
      primary: {
        endpoint: { profileId: 'p-primary', accountId: 'primary-acc', serviceId: 'primary-svc', model: 'primary-fast' },
        model: primaryModel,
        completion: primaryPort,
      },
      fallbacks: [{
        endpoint: { profileId: 'p-backup', accountId: 'backup-acc', serviceId: 'backup-svc', model: 'backup-model' },
        resolve: async () => ({ model: makeModel('backup-model', 'backup-acc'), completion: fallbackPort }),
      }],
    });

    const usage = trackTurnCompletionUsage(fallbackCompletion, undefined, {
      turnId: trace.turnId,
      recordBodies: false,
      resolveProvider: (provider) => provider === 'primary-acc' ? 'primary-svc' : provider,
    });
    const host = {
      config: {
        providerResilience: { maxRetries: 0, requestTimeoutMs: 1_000, firstResponseTimeoutMs: 500 },
        providerTimers: clock.timers,
      },
      getTurnExecution: () => ({ model: primaryModel }),
    } as unknown as ZhinAgentPrivate;

    const port = createTurnCompletionPort({
      host,
      providerAlias: 'primary-svc',
      harness: {},
      sessionId: 'sess-2',
      transport: usage.transport,
      turnId: trace.turnId,
      purpose: 'chat',
    });

    const pending = port.complete(primaryModel, emptyContext);
    await clock.advanceBy(850);
    failPrimary(Object.assign(new Error('upstream 503'), { statusCode: 503 }));
    await vi.waitFor(() => expect(resolveFallback).toBeTypeOf('function'));

    // Exceed primary's 1000ms deadline by 500ms; fallback has its own fresh 1000ms budget.
    await clock.advanceBy(650);
    resolveFallback(makeReply('fallback succeeded', 'backup-svc', 'backup-model'));

    const reply = await pending;
    for (const event of usage.drainEvents()) trace.record(event);
    expect(reply.provider).toBe('backup-svc');
    expect(reply.model).toBe('backup-model');

    const snapshot = trace.snapshot();
    expect(snapshot.requests).toEqual([
      expect.objectContaining({ provider: 'backup-svc', model: 'backup-model', status: 'completed' }),
    ]);
    expect(snapshot.model_calls).toEqual([
      expect.objectContaining({ provider: 'backup-svc', model: 'backup-model' }),
    ]);
  });
});
