import { describeInstanceMemory } from '../src/utils/gateway.js';

const MB = 1024 * 1024;
const base = { instanceId: 'default' as const, state: 'running' as const, lastExitCode: null, lastExitSignal: null, recentRestarts: 0 };
const memory = (alert = false) => ({
  latest: { rss: 512 * MB, heapUsed: 200 * MB, heapTotal: 260 * MB, external: 0, arrayBuffers: 0, at: 0 },
  peakRss: 600 * MB,
  rssGrowth: 40 * MB,
  windowMs: 30 * 60_000,
  samples: [],
  ...(alert ? { alertThresholdBytes: 500 * MB, alert: { thresholdBytes: 500 * MB, rss: 512 * MB, since: 0 } } : {}),
});

describe('describeInstanceMemory', () => {
  it('summarises RSS, heap, peak and growth, and names the alert', () => {
    expect(describeInstanceMemory({ ...base, memory: memory() })).toBe('内存：RSS 512MB，堆 200MB，采样峰值 600MB，近 30m0s +40MB');
    expect(describeInstanceMemory({ ...base, memory: memory(true) })).toContain('⚠ 超过告警阈值 500MB（gateway.memoryAlert）');
  });

  it('signs growth after rounding and leaves it out for a window under a minute', () => {
    expect(describeInstanceMemory({ ...base, memory: { ...memory(), rssGrowth: -30 * MB } })).toMatch(/近 30m0s -30MB$/);
    expect(describeInstanceMemory({ ...base, memory: { ...memory(), rssGrowth: -0.2 * MB } })).toMatch(/近 30m0s ±0MB$/);
    expect(describeInstanceMemory({ ...base, memory: { ...memory(), rssGrowth: -0.5 * MB } })).toMatch(/近 30m0s ±0MB$/); // Math.round(-0.5) is -0
    expect(describeInstanceMemory({ ...base, memory: { ...memory(), windowMs: 30_000 } })).toBe('内存：RSS 512MB，堆 200MB，采样峰值 600MB');
  });

  it('says nothing without samples or when the instance is not running', () => {
    expect(describeInstanceMemory(base)).toBeUndefined();
    expect(describeInstanceMemory({ ...base, state: 'stopped', memory: memory() })).toBeUndefined();
  });
});
