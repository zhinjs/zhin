import { InstanceMemoryTrend } from '../../src/supervisor/memory-trend.js';

const MB = 1024 * 1024;
const sample = (rssMb: number, at = 0) => ({ rss: rssMb * MB, heapUsed: rssMb * MB / 2, heapTotal: rssMb * MB, external: 0, arrayBuffers: 0, at });

describe('InstanceMemoryTrend', () => {
  it('keeps a bounded history with peak and growth over the window', () => {
    const trend = new InstanceMemoryTrend({ capacity: 3 });
    expect(trend.status()).toBeUndefined();
    trend.record(sample(100), 1_000);
    trend.record(sample(300), 2_000);
    trend.record(sample(150), 3_000);
    trend.record(sample(180), 4_000);
    const status = trend.status()!;
    expect(status.samples.map(s => s.at)).toEqual([2_000, 3_000, 4_000]);
    expect(status.peakRss).toBe(300 * MB);
    expect(status.rssGrowth).toBe(-120 * MB);
    expect(status.windowMs).toBe(2_000);
    expect(status.alert).toBeUndefined();
  });

  it('raises after sustained samples above the threshold, once, and clears below 90 %', () => {
    const trend = new InstanceMemoryTrend({ sustainSamples: 3 });
    trend.setThreshold(500 * MB);
    expect(trend.record(sample(600), 1)).toBeUndefined();
    expect(trend.record(sample(400), 2)).toBeUndefined(); // the run above it restarts
    expect(trend.record(sample(600), 3)).toBeUndefined();
    expect(trend.record(sample(610), 4)).toBeUndefined();
    expect(trend.record(sample(620), 5)).toEqual({ kind: 'raised', alert: { thresholdBytes: 500 * MB, rss: 620 * MB, since: 3 } });
    expect(trend.record(sample(700), 6)).toBeUndefined();
    expect(trend.status()!.alert).toEqual({ thresholdBytes: 500 * MB, rss: 700 * MB, since: 3 });
    expect(trend.record(sample(460), 7)).toBeUndefined(); // below the threshold, above 90 %
    expect(trend.status()!.alert?.rss).toBe(460 * MB); // still active, shows the current RSS
    expect(trend.record(sample(440), 8)).toMatchObject({ kind: 'cleared', rss: 440 * MB });
    expect(trend.status()!.alert).toBeUndefined();
  });

  it('drops an active alert when the threshold is removed or raised above the latest RSS', () => {
    const trend = new InstanceMemoryTrend({ sustainSamples: 1 });
    trend.setThreshold(500 * MB);
    expect(trend.record(sample(600), 1)?.kind).toBe('raised');
    expect(trend.setThreshold(550 * MB)).toBeUndefined(); // still above
    expect(trend.status()!.alert?.thresholdBytes).toBe(550 * MB); // reports the limit now in force
    expect(trend.setThreshold(610 * MB)).toBeUndefined(); // 600 is within 90 % of 610: kept, as record() would
    expect(trend.setThreshold(800 * MB)).toMatchObject({ kind: 'cleared', rss: 600 * MB });
    expect(trend.status()!.alertThresholdBytes).toBe(800 * MB);
    trend.setThreshold(500 * MB);
    expect(trend.record(sample(600), 2)?.kind).toBe('raised');
    expect(trend.setThreshold(undefined)?.kind).toBe('cleared');
    expect(trend.status()!.alertThresholdBytes).toBeUndefined();
  });

  it('starts over for a new instance process but keeps the threshold', () => {
    const trend = new InstanceMemoryTrend({ sustainSamples: 1 });
    trend.setThreshold(500 * MB);
    trend.record(sample(600), 1);
    expect(trend.reset()).toMatchObject({ kind: 'cleared', rss: 600 * MB, alert: { thresholdBytes: 500 * MB } });
    expect(trend.reset()).toBeUndefined();
    expect(trend.status()).toBeUndefined();
    expect(trend.thresholdBytes).toBe(500 * MB);
  });
});
