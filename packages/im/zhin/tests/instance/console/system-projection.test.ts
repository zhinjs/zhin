import fs from 'node:fs';
import os from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSystemStatusData } from '../../../src/instance/console/system-projection.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('getSystemStatusData', () => {
  it('exposes optional host hardware fields (hostname, cpuCount, cpuModel, loadavg)', () => {
    const status = getSystemStatusData();
    expect(status.runtime).toBe('node');
    expect(status.hostname).toBeTypeOf('string');
    expect(status.hostname!.length).toBeGreaterThan(0);
    expect(status.cpuCount).toBeTypeOf('number');
    expect(status.cpuCount!).toBeGreaterThan(0);
    expect(status.loadavg).toHaveLength(3);
    expect(status.loadavg!.every((value) => typeof value === 'number')).toBe(true);
    if (status.cpuModel !== undefined) {
      expect(status.cpuModel.length).toBeGreaterThan(0);
    }
    if (status.disk !== undefined) {
      expect(status.disk.totalBytes).toBeGreaterThan(0);
      expect(status.disk.freeBytes).toBeGreaterThanOrEqual(0);
      expect(status.disk.usedBytes).toBeGreaterThanOrEqual(0);
      expect(status.disk.usedBytes).toBeLessThanOrEqual(status.disk.totalBytes);
      expect(status.disk.mount).toBeTypeOf('string');
      expect(status.disk.mount.length).toBeGreaterThan(0);
    }
  });

  it('degrades safely when os.* and fs.statfsSync calls throw in restricted environments', () => {
    vi.spyOn(os, 'hostname').mockImplementation(() => { throw new Error('restricted'); });
    vi.spyOn(os, 'cpus').mockImplementation(() => { throw new Error('restricted'); });
    vi.spyOn(os, 'loadavg').mockImplementation(() => { throw new Error('restricted'); });
    vi.spyOn(fs, 'statfsSync').mockImplementation(() => { throw new Error('restricted'); });

    const status = getSystemStatusData();
    expect(status.runtime).toBe('node');
    expect(status.hostname).toBeUndefined();
    expect(status.cpuCount).toBeUndefined();
    expect(status.cpuModel).toBeUndefined();
    expect(status.loadavg).toBeUndefined();
    expect(status.disk).toBeUndefined();
  });
});
