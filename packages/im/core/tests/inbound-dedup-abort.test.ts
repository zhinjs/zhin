import { describe, expect, it } from 'vitest';
import { InboundDeduper } from '../src/plugin-runtime/im/inbound-dedup.js';

describe('InboundDeduper Room arbitration AbortSignal handling', () => {
  it('resolves aborted waiter immediately as duplicate and lets a live fallback win takeover', async () => {
    const deduper = new InboundDeduper(Date.now, 30);
    const conv = (endpointId: string) => ({
      adapter: 'qq',
      endpoint: { id: endpointId, adapter: 'qq' },
      kind: 'group' as const,
      id: 'g-1',
    });
    const decision = () => ({ target: 'ep-primary', fallbacks: ['ep-stopping', 'ep-healthy'] });

    const stoppingAc = new AbortController();
    const healthyAc = new AbortController();

    const vStopping = deduper.arbitrate(conv('ep-stopping'), 'u1', 'm1', decision, stoppingAc.signal);
    const vHealthy = deduper.arbitrate(conv('ep-healthy'), 'u1', 'm1', decision, healthyAc.signal);

    expect(vStopping.kind).toBe('wait');
    expect(vHealthy.kind).toBe('wait');

    // Higher-priority fallback stops before graceMs expires.
    stoppingAc.abort();
    const stoppingOutcome = await (vStopping.kind === 'wait' ? vStopping.settle() : Promise.resolve('duplicate'));
    expect(stoppingOutcome).toBe('duplicate');

    // Healthy fallback must win takeover instead of losing to the stopping endpoint.
    const healthyOutcome = await (vHealthy.kind === 'wait' ? vHealthy.settle() : Promise.resolve('duplicate'));
    expect(healthyOutcome).toBe('handle');
  });
});
