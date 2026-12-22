/**
 * #1250 release-cooldown-invisible: what an install did not reach, and whether pnpm's release
 * cooldown explains it. The registry is a fixture; nothing goes to the network.
 */
import { describe, expect, it } from 'vitest';
import {
  compareReleaseVersions,
  findReleaseShortfalls,
  formatReleaseShortfalls,
  npmViewReleaseArgs,
  parseRegistryReleaseInfo,
  releaseCheckProgress,
  releaseShortfallHeader,
  type RegistryReleaseInfo,
} from '../../src/wizard/release-cooldown.js';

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

  it('uses the requested version or dist-tag, skips what is not installed, never reports an install above its target', async () => {
    const rows = await findReleaseShortfalls([
      { name: 'zhin.js', installed: '1.11.0', requested: 'next' },
      { name: 'left-pad', installed: '1.0.0', requested: '2.0.0' },
      { name: 'left-pad-missing', installed: undefined, requested: '2.0.0' },
      { name: '@zhin.js/plugin-qrcode', installed: '5.0.1' },
    ], { lookup: async name => registry[name.replace('-missing', '')], cooldownMinutes: 120, now: () => NOW });
    expect(rows.map(row => [row.name, row.target, row.cooldown, row.requestedTag, row.requestedVersion])).toEqual([
      ['zhin.js', '1.12.0-beta.1', false, 'next', undefined],
      ['left-pad', '2.0.0', true, undefined, true],
    ]);
  });

  it('targets latest for a bare install whatever the resolver says', async () => {
    const rows = await findReleaseShortfalls([{ name: 'zhin.js', installed: '1.11.0', latest: true }], {
      lookup, cooldownMinutes: 1440, now: () => NOW, resolveTarget: () => undefined,
    });
    expect(rows.map(row => row.target)).toEqual(['1.11.1']);
  });

  it('does not blame the cooldown for a target minimumReleaseAgeExclude covers', async () => {
    const rows = await findReleaseShortfalls([{ name: 'zhin.js', installed: '1.11.0' }], {
      lookup, cooldownMinutes: 1440, now: () => NOW, excludes: ['zhin.js@1.11.1'],
    });
    expect(rows).toMatchObject([{ name: 'zhin.js', target: '1.11.1', cooldown: false }]);
    expect(rows[0]!.availableAt).toBeUndefined();
  });

  it('gives up at once when the first lookup cannot reach the registry', async () => {
    const asked: string[] = [];
    const rows = await findReleaseShortfalls([
      { name: 'zhin.js', installed: '1.11.0' },
      { name: 'left-pad', installed: '1.0.0' },
    ], { lookup: async (name) => { asked.push(name); return undefined; }, cooldownMinutes: 1440, now: () => NOW });
    expect(rows).toEqual([]);
    expect(asked).toEqual(['zhin.js']);
  });

  it('keeps going past a package the registry does not publish (null)', async () => {
    const rows = await findReleaseShortfalls([
      { name: '@private/x', installed: '1.0.0' },
      { name: 'zhin.js', installed: '1.11.0' },
    ], { lookup: async name => registry[name] ?? null, cooldownMinutes: 1440, now: () => NOW });
    expect(rows.map(row => row.name)).toEqual(['zhin.js']);
  });

  it('ends at the deadline and passes each lookup the time left', async () => {
    const timeouts: number[] = [];
    const started = Date.now();
    const rows = await findReleaseShortfalls([
      { name: 'zhin.js', installed: '1.11.0' },
      { name: 'slow', installed: '1.0.0' },
    ], {
      lookup: (name, { timeoutMs }) => { timeouts.push(timeoutMs); return name === 'slow' ? new Promise(() => undefined) : Promise.resolve(registry[name]); },
      cooldownMinutes: 1440, now: () => NOW, deadlineMs: 200,
    });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(rows.map(row => row.name)).toEqual(['zhin.js']);
    expect(timeouts.every(ms => ms <= 200)).toBe(true);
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

  it('says to stop the gateway first, adds --include-pinned for exact versions, and excludes a requested dist-tag', () => {
    const [running] = formatReleaseShortfalls([held], 'zh-CN', { now: () => NOW, gatewayRunning: true, pinned: name => name === 'zhin.js' });
    expect(running).toContain('需要立即升级请先运行 zhin stop，再运行 zhin migrate --include-pinned，完成后 zhin start');
    const [tagged] = formatReleaseShortfalls([{ ...held, target: '1.12.0-beta.1', requestedTag: 'next' }], 'en', { now: () => NOW });
    expect(tagged).toContain('add "zhin.js@1.12.0-beta.1" to minimumReleaseAgeExclude in pnpm-workspace.yaml');
    expect(tagged).not.toContain('zhin migrate');
    // An exact version asked for: migrate would move to latest instead, so the exclusion is the remedy.
    const [exact] = formatReleaseShortfalls([{ ...held, requestedVersion: true }], 'zh-CN', { now: () => NOW });
    expect(exact).toContain('minimumReleaseAgeExclude 中加入 "zhin.js@1.11.1"');
    expect(exact).not.toContain('zhin migrate');
    expect(releaseCheckProgress('zh-CN')).toBe('正在核对 registry latest…');
    expect(releaseCheckProgress('en')).toBe("Checking the registry's latest versions…");
  });

  it('points other packages at minimumReleaseAgeExclude and names other causes', () => {
    const [other, missed] = formatReleaseShortfalls([
      { ...held, name: 'left-pad', target: '2.0.0', installed: '1.0.0' },
      { name: '@zhin.js/plugin-qrcode', installed: '1.1.37', target: '1.1.38', cooldown: false, cooldownMinutes: 1440 },
    ], 'zh-CN', { now: () => NOW });
    expect(other).toContain('当前为 1.0.0');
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

describe('npmViewReleaseArgs', () => {
  it('disables fetch retries and bounds the fetch to the time left', () => {
    expect(npmViewReleaseArgs('zhin.js', 7_500.8)).toEqual(['view', 'zhin.js', 'dist-tags', 'time', '--json', '--fetch-retries=0', '--fetch-timeout=7500']);
    expect(npmViewReleaseArgs('zhin.js', 0)).toContain('--fetch-timeout=1');
  });
});
