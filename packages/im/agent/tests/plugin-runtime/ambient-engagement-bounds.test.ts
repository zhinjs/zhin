/**
 * Memory bounds of the ambient throttle maps: a group leaves them once nothing about it can affect
 * a later decision, instead of staying for the life of the process.
 */
import {
  AmbientEngagement,
  LlmEngagementJudge,
  type EngagementJudge,
} from '../../src/plugin-runtime/ingress/ambient-engagement.js';
import { EMPTY_TOKEN_USAGE, type LlmCompletionPort, type Model } from '@zhin.js/ai';

function engagement(engage: boolean, clock: { now: number }) {
  const judge: EngagementJudge = { judge: async () => ({ engage, confidence: 0.9, reason: 'test' }) };
  return new AmbientEngagement({
    config: { conversations: ['*'], quietMs: 0, cooldownMs: 0, judgeIntervalMs: 30_000, maxPerHour: 100 },
    judge,
    now: () => clock.now,
    sleep: async () => undefined,
  });
}

const consider = (target: AmbientEngagement, key: string) =>
  target.consider({ key, botName: 'bot', readRecent: async () => ['hello'] });

describe('AmbientEngagement bounds', () => {
  it('drops the pending ticket once a call settles', async () => {
    const clock = { now: 1_000_000 };
    const target = engagement(false, clock);
    for (let i = 0; i < 50; i += 1) expect((await consider(target, `g${i}`)).kind).toBe('declined');
    expect(target.trackedGroupCounts.pending).toBe(0);
    expect(target.trackedGroupCounts.interjections).toBe(0);
    expect(target.trackedGroupCounts.conversationReplies).toBe(0);
  });

  it('forgets judge times past the judge interval and interjections past the hour', async () => {
    const clock = { now: 1_000_000 };
    const target = engagement(true, clock);
    for (let i = 0; i < 20; i += 1) expect((await consider(target, `g${i}`)).kind).toBe('engage');
    expect(target.trackedGroupCounts.judged).toBe(20);
    expect(target.trackedGroupCounts.interjections).toBe(20);

    clock.now += 2 * 60 * 60 * 1000;
    // The bot spoke in g0 two hours ago, so that conversation has ended: this is an interjection again.
    expect((await consider(target, 'g0')).kind).toBe('engage');
    expect(target.trackedGroupCounts.judged).toBe(1);
    expect(target.trackedGroupCounts.pending).toBe(0);
  });

  it('respects configured maxPerHour above the 30/hour conversation floor during active conversations', async () => {
    const clock = { now: 1_000_000 };
    const judge: EngagementJudge = { judge: async () => ({ engage: true, confidence: 0.9, reason: 'active turn' }) };
    const target = new AmbientEngagement({
      config: { conversations: ['*'], quietMs: 0, cooldownMs: 0, judgeIntervalMs: 0, conversationWindowMs: 600_000, maxPerHour: 45 },
      judge,
      now: () => clock.now,
      sleep: async () => undefined,
    });

    // First reply is an interjection; subsequent replies within conversationWindowMs count as conversation replies.
    expect((await consider(target, 'g1')).kind).toBe('engage');
    for (let i = 0; i < 45; i += 1) {
      clock.now += 1_000;
      expect((await consider(target, 'g1')).kind).toBe('engage');
    }
    clock.now += 1_000;
    expect(await consider(target, 'g1')).toEqual({ kind: 'skipped', reason: 'hourly_cap' });
  });

  it('disables thinking tokens in LlmEngagementJudge and frames plain-text name/turn handoffs neutrally', async () => {
    const seenOptions: Array<Record<string, unknown>> = [];
    const seenSystemPrompts: string[] = [];
    const completion: LlmCompletionPort = {
      complete: async () => { throw new Error('unused'); },
      completeSimple: async (_model, context, options) => {
        seenOptions.push((options ?? {}) as Record<string, unknown>);
        seenSystemPrompts.push(String(context.systemPrompt ?? ''));
        return {
          role: 'assistant',
          content: [{ type: 'text', text: '{"engage":true,"confidence":0.9,"reason":"named directly"}' }],
          api: 'test',
          provider: 'test',
          model: 'm1',
          usage: EMPTY_TOKEN_USAGE,
          stopReason: 'stop',
          timestamp: Date.now(),
        };
      },
    };
    const model = { id: 'm1', provider: 'test', api: 'test', input: ['text'], contextWindow: 64_000, maxTokens: 512 } as unknown as Model;
    const judge = new LlmEngagementJudge(completion, model);

    const verdict = await judge.judge({
      botName: 'XiaoZhi',
      recent: ['Host: Next turn goes to XiaoZhi'],
      inConversation: true,
    });
    expect(verdict.engage).toBe(true);
    expect(seenOptions[0]?.thinkingLevel).toBe('off');
    expect(seenSystemPrompts[0]).not.toContain('Nobody addressed it.');
    expect(seenSystemPrompts[0]).toContain('calls on the bot by name');
    expect(seenSystemPrompts[0]).toContain('under 25 words');
  });

  it('classifies a superseded in-flight judge abort as superseded instead of judge_failed', async () => {
    const clock = { now: 1_000_000 };
    let callCount = 0;
    let firstJudgeEntered!: () => void;
    const entered = new Promise<void>(resolve => { firstJudgeEntered = resolve; });
    const judge: EngagementJudge = {
      judge: async (input) => {
        callCount += 1;
        if (callCount === 1) {
          firstJudgeEntered();
          return await new Promise((_, reject) => {
            input.signal.addEventListener('abort', () => reject(input.signal.reason ?? new Error('aborted')), { once: true });
          });
        }
        return { engage: true, confidence: 0.9, reason: 'latest burst' };
      },
    };
    const target = new AmbientEngagement({
      config: { conversations: ['*'], quietMs: 0, cooldownMs: 0, judgeIntervalMs: 0, maxPerHour: 10 },
      judge,
      now: () => clock.now,
      sleep: async () => undefined,
    });

    const first = target.consider({ key: 'g1', botName: 'bot', readRecent: async () => ['msg 1'] });
    await entered;
    const second = target.consider({ key: 'g1', botName: 'bot', readRecent: async () => ['msg 1', 'msg 2'] });

    await expect(first).resolves.toEqual({ kind: 'skipped', reason: 'superseded' });
    await expect(second).resolves.toMatchObject({ kind: 'engage', judgment: { reason: 'latest burst' } });
  });
});
