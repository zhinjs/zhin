/**
 * #1250 release-cooldown-invisible: `zhin install` / `zhin update` name the packages pnpm's release
 * cooldown kept below their target, and `update` no longer reports「完成」then. The registry and the
 * package manager are fixtures: nothing goes to the network.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GatewayPackageService } from '@zhin.js/gateway/packages';
import type { RegistryReleaseInfo } from '@zhin.js/scaffold-wizard';
import { renderTransactionResult, runPackageOperationDirect, transactionResultLines, type Output } from '../src/utils/gateway.js';
import {
  checkReleaseShortfalls,
  projectReleaseCheck,
  projectReleaseCooldownMinutes,
  releaseCheckItems,
  releaseShortfallLines,
  splitRequestedSpec,
} from '../src/utils/release-shortfalls.js';

const NOW = Date.parse('2026-12-05T12:00:00Z');
const registry: Record<string, RegistryReleaseInfo> = {
  'zhin.js': { tags: { latest: '1.11.1' }, time: { '1.11.0': '2026-11-20T00:00:00Z', '1.11.1': '2026-12-05T05:00:00Z' } },
  '@zhin.js/plugin-qrcode': {
    tags: { latest: '1.1.38' },
    time: { '1.1.36': '2026-10-01T00:00:00Z', '1.1.37': '2026-11-01T00:00:00Z', '1.1.38': '2026-12-05T02:00:00Z', '1.2.0': '2026-12-01T00:00:00Z', '5.0.1': '2024-01-01T00:00:00Z' },
  },
  '@zhin.js/core': { tags: { latest: '1.9.0' }, time: { '1.9.0': '2026-11-01T00:00:00Z' } },
};
const lookup = async (name: string) => registry[name];

let root: string;
function write(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
}
const installed = (name: string, version: string) => write(`node_modules/${name}/package.json`, { name, version });
const capture = (): Output & { text: () => string } => {
  let text = '';
  return { out: (value) => { text += value; }, err: (value) => { text += value; }, text: () => text };
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-release-shortfalls-'));
  write('package.json', {
    name: 'bot', packageManager: 'pnpm@11.1.0',
    dependencies: { 'zhin.js': '^1.11.0', '@zhin.js/plugin-qrcode': '^1.1.37', '@zhin.js/core': '^1.9.0', 'left-pad': '^1.0.0' },
  });
  installed('zhin.js', '1.11.0');
  installed('@zhin.js/plugin-qrcode', '1.1.37');
  installed('@zhin.js/core', '1.9.0');
  installed('left-pad', '1.0.0');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('releaseCheckItems', () => {
  it('reads what install asked for: an exact version, a dist-tag or a range', () => {
    expect(splitRequestedSpec('@zhin.js/plugin-qrcode')).toEqual({ name: '@zhin.js/plugin-qrcode' });
    expect(splitRequestedSpec('@zhin.js/plugin-qrcode@1.1.38')).toEqual({ name: '@zhin.js/plugin-qrcode', requested: '1.1.38' });
    expect(splitRequestedSpec('npm:zhin.js@next')).toEqual({ name: 'zhin.js', requested: 'next' });
    expect(splitRequestedSpec('zhin.js@^1.11.0')).toEqual({ name: 'zhin.js', range: '^1.11.0' });
  });

  it('checks every declared Zhin package after a full update, the named ones otherwise', () => {
    expect(releaseCheckItems(root, { operation: 'update', packages: 'all' }).map(item => item.name))
      .toEqual(['zhin.js', '@zhin.js/plugin-qrcode', '@zhin.js/core']);
    expect(releaseCheckItems(root, { operation: 'update', packages: ['left-pad', 'zhin.js@1.11.1'] })).toEqual([
      { name: 'left-pad', installed: '1.0.0', range: '^1.0.0' },
      { name: 'zhin.js', installed: '1.11.0', requested: '1.11.1', range: '^1.11.0' },
    ]);
    expect(releaseCheckItems(root, { operation: 'uninstall', packages: ['zhin.js'] })).toEqual([]);
  });
});

describe('checkReleaseShortfalls', () => {
  it('lists the packages below latest and says which ones the cooldown held back', async () => {
    const rows = await checkReleaseShortfalls(root, { operation: 'update', packages: 'all' }, { lookup, cooldown: { minutes: 1440, excludes: [] }, now: () => NOW });
    expect(rows.map(row => [row.name, row.installed, row.target, row.cooldown])).toEqual([
      ['zhin.js', '1.11.0', '1.11.1', true],
      ['@zhin.js/plugin-qrcode', '1.1.37', '1.1.38', true],
    ]);
  });

  it('targets the newest in-range release not above latest when latest is outside the range', async () => {
    write('package.json', { name: 'bot', dependencies: { '@zhin.js/plugin-qrcode': '~1.1.36' } });
    installed('@zhin.js/plugin-qrcode', '1.1.36');
    // `latest` (1.2.0) is outside ~1.1.36: the target comes from the in-range fallback.
    const outside = async (name: string) => (name === '@zhin.js/plugin-qrcode' ? { ...registry[name]!, tags: { latest: '1.2.0' } } : registry[name]);
    const rows = await checkReleaseShortfalls(root, { operation: 'update', packages: ['@zhin.js/plugin-qrcode'] }, { lookup: outside, cooldown: { minutes: 0, excludes: [] }, now: () => NOW });
    // Never 5.0.1 (above latest) and never 1.2.0 (outside ~1.1.36).
    expect(rows).toMatchObject([{ name: '@zhin.js/plugin-qrcode', target: '1.1.38', cooldown: false }]);
  });

  it('keeps in-range prereleases as fallback targets when the range asks for one', async () => {
    registry['@zhin.js/plugin-pre'] = { tags: { latest: '1.0.0' }, time: { '1.0.0': '2026-01-01T00:00:00Z', '2.0.0-beta.1': '2026-11-01T00:00:00Z', '2.0.0-beta.2': '2026-11-02T00:00:00Z' } };
    registry['@zhin.js/plugin-pre']!.tags.latest = '2.0.0-beta.3';
    registry['@zhin.js/plugin-pre']!.time['2.0.0-beta.3'] = '2026-11-03T00:00:00Z';
    write('package.json', { name: 'bot', dependencies: { '@zhin.js/plugin-pre': '>=2.0.0-beta.1 <2.0.0-beta.3' } });
    installed('@zhin.js/plugin-pre', '2.0.0-beta.1');
    const rows = await checkReleaseShortfalls(root, { operation: 'update', packages: ['@zhin.js/plugin-pre'] }, { lookup, cooldown: { minutes: 0, excludes: [] }, now: () => NOW });
    expect(rows).toMatchObject([{ name: '@zhin.js/plugin-pre', installed: '2.0.0-beta.1', target: '2.0.0-beta.2' }]);
  });

  it('is empty when the registry cannot be reached', async () => {
    expect(await checkReleaseShortfalls(root, { operation: 'update', packages: 'all' }, { lookup: async () => undefined, cooldown: { minutes: 1440, excludes: [] } })).toEqual([]);
  });

  it('reads the cooldown the way the project\'s pnpm does', () => {
    // Pinned pnpm 11: the local pnpm is not asked.
    expect(projectReleaseCooldownMinutes(root, 10)).toBe(1440);
    write('package.json', { name: 'bot', dependencies: {} });
    expect(projectReleaseCooldownMinutes(root, 11)).toBe(1440);
    expect(projectReleaseCooldownMinutes(root, 10)).toBe(0);
    write('pnpm-workspace.yaml', 'minimumReleaseAge: 30\n');
    expect(projectReleaseCooldownMinutes(root, 10)).toBe(30);
    write('package.json', { name: 'bot', packageManager: 'npm@10.9.0' });
    expect(projectReleaseCooldownMinutes(root, 11)).toBe(0);
  });

  // Review: a bare `install name` targets latest, not the range pnpm wrote for the held-back release.
  it('reports a bare install into an exact-version project, where pnpm wrote the held-back version', async () => {
    write('package.json', { name: 'bot', packageManager: 'pnpm@11.1.0', dependencies: { 'zhin.js': '1.11.0', '@zhin.js/plugin-qrcode': '1.1.37' } });
    const rows = await checkReleaseShortfalls(root, { operation: 'install', packages: ['@zhin.js/plugin-qrcode'] }, { lookup, cooldown: { minutes: 1440, excludes: [] }, now: () => NOW });
    expect(rows).toMatchObject([{ name: '@zhin.js/plugin-qrcode', installed: '1.1.37', target: '1.1.38', cooldown: true }]);
    const lines = releaseShortfallLines(root, rows, 'zh-CN', { now: () => NOW });
    expect(lines[1]).toContain('需要立即升级请运行 zhin migrate --include-pinned');
  });

  it('reports a bare install that fell back to the previous major while the new one cools down', async () => {
    registry['@zhin.js/plugin-x'] = { tags: { latest: '2.0.0' }, time: { '1.9.0': '2026-11-01T00:00:00Z', '2.0.0': '2026-12-05T05:00:00Z' } };
    write('package.json', { name: 'bot', dependencies: { '@zhin.js/plugin-x': '^1.9.0' } });
    installed('@zhin.js/plugin-x', '1.9.0');
    const rows = await checkReleaseShortfalls(root, { operation: 'install', packages: ['@zhin.js/plugin-x'] }, { lookup, cooldown: { minutes: 1440, excludes: [] }, now: () => NOW });
    expect(rows).toMatchObject([{ name: '@zhin.js/plugin-x', installed: '1.9.0', target: '2.0.0', cooldown: true }]);
    // `zhin update` stays inside the declared range: 2.0.0 is not its target.
    expect(await checkReleaseShortfalls(root, { operation: 'update', packages: ['@zhin.js/plugin-x'] }, { lookup, cooldown: { minutes: 1440, excludes: [] }, now: () => NOW })).toEqual([]);
  });

  // Review (bots): `install name@=1.2.3` / `name@v1.2.3` are exact requests; `install name@^1` targets that range.
  it('keeps =/v-prefixed exact versions and requested ranges as install targets', async () => {
    expect(splitRequestedSpec('zhin.js@=1.11.0')).toEqual({ name: 'zhin.js', requested: '1.11.0' });
    expect(splitRequestedSpec('zhin.js@v1.11.0')).toEqual({ name: 'zhin.js', requested: '1.11.0' });
    expect(splitRequestedSpec('zhin.js@^1')).toEqual({ name: 'zhin.js', range: '^1' });
    write('package.json', { name: 'bot', dependencies: { '@zhin.js/plugin-x': '^1.9.0' } });
    registry['@zhin.js/plugin-x'] = { tags: { latest: '2.0.0' }, time: { '1.9.0': '2026-11-01T00:00:00Z', '1.9.1': '2026-12-05T05:00:00Z', '2.0.0': '2026-11-05T05:00:00Z' } };
    installed('@zhin.js/plugin-x', '1.9.0');
    const check = (spec: string) => checkReleaseShortfalls(root, { operation: 'install', packages: [spec] }, { lookup, cooldown: { minutes: 1440, excludes: [] }, now: () => NOW });
    expect(await check('@zhin.js/plugin-x@=1.9.0')).toEqual([]);
    expect(await check('@zhin.js/plugin-x@v1.9.0')).toEqual([]);
    // ^1: the newest 1.x (1.9.1, cooling down), never latest 2.0.0.
    expect(await check('@zhin.js/plugin-x@^1')).toMatchObject([{ name: '@zhin.js/plugin-x', target: '1.9.1', cooldown: true }]);
    installed('@zhin.js/plugin-x', '1.9.1');
    expect(await check('@zhin.js/plugin-x@^1')).toEqual([]);
  });

  it('checks the lowest installed copy when several workspace members declare a package', async () => {
    write('pnpm-workspace.yaml', 'packages:\n  - plugins/*\n');
    write('plugins/a/package.json', { name: 'a', dependencies: { 'dayjs': '^1.11.0' } });
    write('plugins/a/node_modules/dayjs/package.json', { name: 'dayjs', version: '1.11.13' });
    write('plugins/b/package.json', { name: 'b', dependencies: { 'dayjs': '^1.10.0' } });
    write('plugins/b/node_modules/dayjs/package.json', { name: 'dayjs', version: '1.11.10' });
    expect(releaseCheckItems(root, { operation: 'update', packages: ['dayjs'] })).toEqual([{ name: 'dayjs', installed: '1.11.10', range: '^1.10.0' }]);
  });

  // Review: a dependency only a workspace member declares is read from that member.
  it('reads a member-only dependency from the member that declares it, and skips what is not installed', async () => {
    registry.dayjs = { tags: { latest: '1.11.13' }, time: { '1.11.13': '2025-01-01T00:00:00Z' } };
    write('pnpm-workspace.yaml', 'packages:\n  - plugins/*\n');
    write('plugins/a/package.json', { name: 'a', dependencies: { dayjs: '^1.11.0' } });
    write('plugins/a/node_modules/dayjs/package.json', { name: 'dayjs', version: '1.11.13' });
    expect(releaseCheckItems(root, { operation: 'update', packages: ['dayjs'] })).toEqual([{ name: 'dayjs', installed: '1.11.13', range: '^1.11.0' }]);
    expect(await checkReleaseShortfalls(root, { operation: 'update', packages: ['dayjs'] }, { lookup, cooldown: { minutes: 1440, excludes: [] } })).toEqual([]);
    fs.rmSync(path.join(root, 'plugins/a/node_modules'), { recursive: true });
    const asked: string[] = [];
    expect(await checkReleaseShortfalls(root, { operation: 'update', packages: ['dayjs'] }, { lookup: async (name) => { asked.push(name); return registry[name]; }, cooldown: { minutes: 1440, excludes: [] } })).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('never looks up aliases or local specifiers', async () => {
    write('package.json', { name: 'bot', dependencies: { 'zhin.js': 'npm:zhin.js@^1.11.0', '@zhin.js/core': 'workspace:*', '@zhin.js/plugin-qrcode': 'link:../qrcode' } });
    expect(releaseCheckItems(root, { operation: 'update', packages: 'all' })).toEqual([]);
    expect(releaseCheckItems(root, { operation: 'update', packages: ['zhin.js', '@zhin.js/core', '@zhin.js/plugin-qrcode'] })).toEqual([]);
    expect(releaseCheckItems(root, { operation: 'install', packages: ['qr@npm:@zhin.js/plugin-qrcode@1'] })).toEqual([]);
  });
});

describe('zhin update with packages held back', () => {
  const service = () => new GatewayPackageService({ projectRoot: root, hasOwner: () => true, packageManager: async () => undefined });
  const split = (): Output & { out_: () => string; err_: () => string } => {
    let out = '';
    let err = '';
    return { out: (value) => { out += value; }, err: (value) => { err += value; }, out_: () => out, err_: () => err };
  };

  it('reports「部分完成」on stdout and the list on stderr, after a progress line; the transaction still succeeds', async () => {
    const output = split();
    const request = { operation: 'update' as const, packages: 'all' as const };
    const result = await runPackageOperationDirect({ root }, request, output, service(), {
      releaseCheck: projectReleaseCheck(root, request, { lookup, cooldown: { minutes: 1440, excludes: [] }, now: () => NOW }),
    });
    expect(result).toMatchObject({ ok: true, status: 'succeeded' });
    expect(output.out_()).toContain('  · 正在核对 registry latest…');
    expect(output.out_()).toContain('! update 部分完成：(全部依赖)');
    expect(output.out_()).not.toContain('✓ update 完成');
    expect(output.out_()).not.toContain('发布不足');
    const err = output.err_();
    expect(err).toContain('2 个包没有装上目标版本');
    expect(err).toContain('  - zhin.js 1.11.1 发布不足 24 小时，已被 pnpm 发布冷却（minimumReleaseAge）暂缓，当前为 1.11.0');
    expect(err).toContain('需要立即升级请运行 zhin migrate');
  });

  it('tells a project with a running gateway to stop it before migrating', async () => {
    const output = split();
    const request = { operation: 'update' as const, packages: ['zhin.js'] };
    await runPackageOperationDirect({ root }, request, output, service(), {
      releaseCheck: projectReleaseCheck(root, request, { lookup, cooldown: { minutes: 1440, excludes: [] }, now: () => NOW, gatewayRunning: true }),
    });
    expect(output.err_()).toContain('需要立即升级请先运行 zhin stop，再运行 zhin migrate，完成后 zhin start');
  });

  it('still says「完成」when every package reached its target', async () => {
    const output = capture();
    const request = { operation: 'update' as const, packages: ['@zhin.js/core'] };
    await runPackageOperationDirect({ root }, request, output, service(), { releaseCheck: projectReleaseCheck(root, request, { lookup, cooldown: { minutes: 1440, excludes: [] } }) });
    expect(output.text()).toContain('✓ update 完成：@zhin.js/core');
  });

  it('renders the partial result in English for an English project', () => {
    const shortfalls = [{ name: '@zhin.js/plugin-qrcode', installed: '1.1.37', target: '1.1.38', cooldown: true, availableAt: '2026-12-06T02:00:00.000Z', cooldownMinutes: 1440 }];
    const result = {
      id: 'x', operation: 'install', packages: [{ name: '@zhin.js/plugin-qrcode', spec: '@zhin.js/plugin-qrcode' }], ok: true, status: 'succeeded',
      instance: { before: 'running', after: 'running' }, startedAt: 0, finishedAt: 0,
    } as never;
    const check = { locale: 'en' as const, shortfalls, lines: releaseShortfallLines(root, shortfalls, 'en', { now: () => NOW, gatewayRunning: true }) };
    const lines = transactionResultLines(result, check);
    expect(lines[0]).toEqual({ stream: 'out', line: '! install partly done: @zhin.js/plugin-qrcode (instance running → running)' });
    expect(lines[1]).toEqual({ stream: 'err', line: '1 package did not reach the target version (the registry\'s latest, or the version you asked for):' });
    expect(lines[2]!.stream).toBe('err');
    expect(lines[2]!.line).toContain('@zhin.js/plugin-qrcode 1.1.38 was published less than 24 hours ago');
    expect(lines[2]!.line).toContain('installable in about 14 hours; to upgrade now, run zhin stop, then zhin migrate, then zhin start');
    expect(renderTransactionResult(result, check)).toEqual(lines.map(item => item.line));
  });
});
