import { describe, expect, it } from 'vitest';
import { AmbientEngagement } from '../../src/plugin-runtime/ingress/ambient-engagement.js';

describe('AmbientEngagement cancelable sleep & disposal', () => {
  it('immediately wakes superseded tickets and aborts pending sleeps on dispose()', async () => {
    const ambient = new AmbientEngagement({
      config: {
        conversations: ['*'],
        quietMs: 30_000,
        judgeIntervalMs: 30_000,
      },
      judge: async () => ({ engage: false, confidence: 0, reason: 'none' }),
    });

    const start = Date.now();
    const first = ambient.consider({
      key: 'qq:100',
      botName: 'bot',
      readRecent: async () => ['msg 1'],
    });
    const second = ambient.consider({
      key: 'qq:100',
      botName: 'bot',
      readRecent: async () => ['msg 1', 'msg 2'],
    });

    // First ticket should resolve immediately as superseded (not wait 30s).
    await expect(first).resolves.toEqual({ kind: 'skipped', reason: 'superseded' });
    expect(Date.now() - start).toBeLessThan(1_000);

    // dispose() should immediately wake the remaining sleeping ticket.
    ambient.dispose();
    await expect(second).resolves.toEqual({ kind: 'skipped', reason: 'superseded' });
    expect(Date.now() - start).toBeLessThan(1_000);
  });
});
