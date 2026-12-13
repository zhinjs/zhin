/**
 * Memory bounds of the ambient throttle maps: a group leaves them once nothing about it can affect
 * a later decision, instead of staying for the life of the process.
 */
import { AmbientEngagement, type EngagementJudge } from '../../src/plugin-runtime/ingress/ambient-engagement.js';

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
});
