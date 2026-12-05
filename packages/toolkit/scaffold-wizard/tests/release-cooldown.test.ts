/**
 * #1250 release-cooldown-invisible: what an install did not reach, and whether pnpm's release
 * cooldown explains it. The registry is a fixture; nothing goes to the network.
 */
import { describe, expect, it } from 'vitest';
import {
  compareReleaseVersions,
  findReleaseShortfalls,
  formatReleaseShortfalls,
  parseRegistryReleaseInfo,
  releaseShortfallHeader,
  type RegistryReleaseInfo,
} from '../src/release-cooldown.js';

const NOW = Date.parse('2026-12-05T12:00:00Z');
const registry: Record<string, RegistryReleaseInfo> = {
  'zhin.js': {
    tags: { latest: '1.11.1', next: '1.12.0-beta.1' },
    time: { created: '2025-01-01T00:00:00Z', '1.11.0': '2026-11-20T00:00:00Z', '1.11.1': '2026-12-05T05:00:00Z', '1.12.0-beta.1': '2026-12-05T06:00:00Z' },
  },
  '@zhin.js/plugin-qrcode': {
    tags: { latest: '1.1.38' },
    time: { '1.1.37': '2026-11-01T00:00:00Z', '1.1.38': '2026-11-02T00:00:00Z', '5.0.1': '2024-01-01T00:00:00Z' },
  },
  'left-pad': { tags: { latest: '2.0.0' }, time: { '1.0.0': '2026-01-01T00:00:00Z', '2.0.0': '2026-12-05T11:00:00Z' } },
};
const lookup = async (name: string) => registry[name];

describe('findReleaseShortfalls', () => {
  it('flags a latest held back by the cooldown and one missed for another reason', async () => {
    const rows = await findReleaseShortfalls([
      { name: 'zhin.js', installed: '1.11.0' },
      { name: '@zhin.js/plugin-qrcode', installed: '1.1.37' },
      { name: 'left-pad', installed: '2.0.0' },
      { name: 'unknown', installed: '1.0.0' },
    ], { lookup, cooldownMinutes: 1440, now: () => NOW });
    expect(rows).toEqual([
      { name: 'zhin.js', installed: '1.11.0', target: '1.11.1', publishedAt: '2026-12-05T05:00:00Z', cooldown: true, availableAt: '2026-12-06T05:00:00.000Z', cooldownMinutes: 1440 },
      { name: '@zhin.js/plugin-qrcode', installed: '1.1.37', target: '1.1.38', publishedAt: '2026-11-02T00:00:00Z', cooldown: false, cooldownMinutes: 1440 },
    ]);
  });

  it('uses the requested version or dist-tag, and never reports an install above its target', async () => {
    const rows = await findReleaseShortfalls([
      { name: 'zhin.js', installed: '1.11.0', requested: 'next' },
      { name: 'left-pad', installed: undefined, requested: '2.0.0' },
      { name: '@zhin.js/plugin-qrcode', installed: '5.0.1' },
    ], { lookup, cooldownMinutes: 120, now: () => NOW });
    expect(rows.map(row => [row.name, row.target, row.cooldown])).toEqual([
      ['zhin.js', '1.12.0-beta.1', false],
      ['left-pad', '2.0.0', true],
    ]);
  });

  it('lets the caller pick the target and skips an unreachable registry', async () => {
    const rows = await findReleaseShortfalls([
      { name: 'zhin.js', installed: '1.11.0' },
      { name: 'left-pad', installed: '1.0.0' },
    ], {
      lookup: async name => { if (name === 'left-pad') throw new Error('offline'); return registry[name]; },
      cooldownMinutes: 0,
      resolveTarget: () => undefined,
      now: () => NOW,
    });
    expect(rows).toEqual([]);
  });
});

describe('formatReleaseShortfalls', () => {
  const held = { name: 'zhin.js', installed: '1.11.0', target: '1.11.1', publishedAt: '2026-12-05T05:00:00Z', cooldown: true, availableAt: '2026-12-06T05:00:00.000Z', cooldownMinutes: 1440 };
  it('says what was held back and how to upgrade now, in Chinese and English', () => {
    expect(formatReleaseShortfalls([held], 'zh-CN', { now: () => NOW })).toEqual([
      'zhin.js 1.11.1 发布不足 24 小时，已被 pnpm 发布冷却（minimumReleaseAge）暂缓，当前为 1.11.0（约 17 小时后可安装）；需要立即升级请运行 zhin migrate',
    ]);
    expect(formatReleaseShortfalls([held], 'en', { now: () => NOW, migrateCommand: 'pnpm exec zhin migrate' })).toEqual([
      "zhin.js 1.11.1 was published less than 24 hours ago and is held back by pnpm's release cooldown (minimumReleaseAge), installed: 1.11.0; installable in about 17 hours; to upgrade now, run pnpm exec zhin migrate",
    ]);
    expect(releaseShortfallHeader(1, 'zh-CN')).toBe('1 个包没有装上目标版本（registry 的 latest，或你指定的版本）：');
  });

  it('points other packages at minimumReleaseAgeExclude and names other causes', () => {
    const [other, missed] = formatReleaseShortfalls([
      { ...held, name: 'left-pad', target: '2.0.0', installed: undefined },
      { name: '@zhin.js/plugin-qrcode', installed: '1.1.37', target: '1.1.38', cooldown: false, cooldownMinutes: 1440 },
    ], 'zh-CN', { now: () => NOW });
    expect(other).toContain('当前未安装');
    expect(other).toContain('minimumReleaseAgeExclude 中加入 "left-pad@2.0.0"');
    expect(missed).toBe('@zhin.js/plugin-qrcode 未达到目标版本 1.1.38，当前为 1.1.37：请检查上方包管理器输出（registry 镜像同步、overrides、声明的版本范围）');
  });
});

describe('helpers', () => {
  it('parses npm view dist-tags time output and compares versions', () => {
    expect(parseRegistryReleaseInfo(JSON.stringify({ 'dist-tags': { latest: '1.0.0' }, time: { '1.0.0': 't', created: 'c' } })))
      .toEqual({ tags: { latest: '1.0.0' }, time: { '1.0.0': 't', created: 'c' } });
    expect(parseRegistryReleaseInfo('{}')).toBeUndefined();
    expect(parseRegistryReleaseInfo('nope')).toBeUndefined();
    expect(compareReleaseVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareReleaseVersions('1.0.0-beta.2', '1.0.0')).toBe(-1);
    expect(compareReleaseVersions('1.0.0-beta.10', '1.0.0-beta.2')).toBe(1);
    expect(compareReleaseVersions('1.0.0', 'latest')).toBeUndefined();
  });
});
