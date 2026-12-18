import { describe, expect, it, vi } from 'vitest';
import { createUserMessage, type ContextRepository, type LlmCompletionPort, type Model } from '@zhin.js/ai';
import { AgentCompactionRuntime } from '../../src/memory/compaction-runtime.js';

const testModel: Model = {
  id: 'claude-sonnet-5-5',
  name: 'claude-sonnet-5-5',
  api: 'ai-sdk',
  provider: 'anthropic',
  reasoning: false,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 128_000,
  maxTokens: 4096,
};

describe('AgentCompactionRuntime post-turn background compaction', () => {
  it('deduplicates per session and aborts in-flight background work when a foreground transformContext starts', async () => {
    const runtime = new AgentCompactionRuntime();
    let capturedSignal: AbortSignal | undefined;
    let releaseBg!: () => void;
    const bgStarted = new Promise<void>((resolve) => {
      const scheduled = runtime.schedulePostTurnCompaction('s1', async (signal) => {
        capturedSignal = signal;
        resolve();
        await new Promise<void>((done) => {
          releaseBg = done;
          signal.addEventListener('abort', () => done(), { once: true });
        });
      });
      expect(scheduled).toBe(true);
    });

    // Duplicate schedule for the same session while in-flight is rejected.
    expect(runtime.schedulePostTurnCompaction('s1', async () => {})).toBe(false);
    await bgStarted;
    expect(runtime.postTurnInFlightCount).toBe(1);
    expect(capturedSignal?.aborted).toBe(false);

    // Foreground turn-boundary transformContext aborts the in-flight background job.
    const transport: LlmCompletionPort = {
      complete: vi.fn(),
      completeSimple: vi.fn(),
    };
    const host = { contextRepository: {} as ContextRepository };
    await runtime.transformContext([createUserMessage('next turn')], undefined, {
      host,
      sessionId: 's1',
      model: testModel,
      transport,
      compactionConfig: { enabled: false },
      contextWindow: 128_000,
    });

    expect(capturedSignal?.aborted).toBe(true);
    releaseBg();
    await Promise.resolve();
    await Promise.resolve();
    expect(runtime.postTurnInFlightCount).toBe(0);
  });

  it('aborts all in-flight jobs on clear() and swallows background failures without leaking map entries', async () => {
    const runtime = new AgentCompactionRuntime();
    let s1Aborted = false;
    let markS1Started!: () => void;
    const s1Started = new Promise<void>((resolve) => { markS1Started = resolve; });
    runtime.schedulePostTurnCompaction('s1', async (signal) => {
      markS1Started();
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => {
          s1Aborted = true;
          resolve();
        }, { once: true });
      });
    });

    runtime.schedulePostTurnCompaction('s2', async () => {
      throw new Error('transient summary failure');
    });

    await s1Started;
    expect(runtime.postTurnInFlightCount).toBeGreaterThanOrEqual(1);
    runtime.clear();
    expect(s1Aborted).toBe(true);
    expect(runtime.postTurnInFlightCount).toBe(0);

    // Allow microtasks from rejected s2 job to settle cleanly.
    await new Promise((r) => setTimeout(r, 10));
    expect(runtime.postTurnInFlightCount).toBe(0);
  });
});
