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
import { renderTransactionResult, runPackageOperationDirect, type Output } from '../src/utils/gateway.js';
import {
  checkReleaseShortfalls,
  projectReleaseCheck,
  projectReleaseCooldownMinutes,
  releaseCheckItems,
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
  it('reads what install asked for: an exact version or a dist-tag, never a range', () => {
    expect(splitRequestedSpec('@zhin.js/plugin-qrcode')).toEqual({ name: '@zhin.js/plugin-qrcode' });
    expect(splitRequestedSpec('@zhin.js/plugin-qrcode@1.1.38')).toEqual({ name: '@zhin.js/plugin-qrcode', requested: '1.1.38' });
    expect(splitRequestedSpec('npm:zhin.js@next')).toEqual({ name: 'zhin.js', requested: 'next' });
    expect(splitRequestedSpec('zhin.js@^1.11.0')).toEqual({ name: 'zhin.js' });
  });

  it('checks every declared Zhin package after a full update, the named ones otherwise', () => {
    expect(releaseCheckItems(root, { operation: 'update', packages: 'all' }).map(item => item.name))
      .toEqual(['zhin.js', '@zhin.js/plugin-qrcode', '@zhin.js/core']);
    expect(releaseCheckItems(root, { operation: 'update', packages: ['left-pad', 'zhin.js@1.11.1'] })).toEqual([
      { name: 'left-pad', installed: '1.0.0' },
      { name: 'zhin.js', installed: '1.11.0', requested: '1.11.1' },
    ]);
    expect(releaseCheckItems(root, { operation: 'uninstall', packages: ['zhin.js'] })).toEqual([]);
  });
});

describe('checkReleaseShortfalls', () => {
  it('lists the packages below latest and says which ones the cooldown held back', async () => {
    const rows = await checkReleaseShortfalls(root, { operation: 'update', packages: 'all' }, { lookup, cooldownMinutes: 1440, now: () => NOW });
    expect(rows.map(row => [row.name, row.installed, row.target, row.cooldown])).toEqual([
      ['zhin.js', '1.11.0', '1.11.1', true],
      ['@zhin.js/plugin-qrcode', '1.1.37', '1.1.38', true],
    ]);
  });

  it('targets the newest in-range release not above latest when latest is outside the range', async () => {
    write('package.json', { name: 'bot', dependencies: { '@zhin.js/plugin-qrcode': '~1.1.36' } });
    installed('@zhin.js/plugin-qrcode', '1.1.36');
    const rows = await checkReleaseShortfalls(root, { operation: 'update', packages: ['@zhin.js/plugin-qrcode'] }, { lookup, cooldownMinutes: 0, now: () => NOW });
    // Never 5.0.1 (above latest) and never 1.2.0 (outside ~1.1.36).
    expect(rows).toMatchObject([{ name: '@zhin.js/plugin-qrcode', target: '1.1.38', cooldown: false }]);
  });

  it('is empty when the registry cannot be reached', async () => {
    expect(await checkReleaseShortfalls(root, { operation: 'update', packages: 'all' }, { lookup: async () => undefined, cooldownMinutes: 1440 })).toEqual([]);
  });

  it('reads the cooldown the way the project\'s pnpm does', () => {
    expect(projectReleaseCooldownMinutes(root, 11)).toBe(1440);
    expect(projectReleaseCooldownMinutes(root, 10)).toBe(0);
    write('pnpm-workspace.yaml', 'minimumReleaseAge: 30\n');
    expect(projectReleaseCooldownMinutes(root, 10)).toBe(30);
    write('package.json', { name: 'bot', packageManager: 'npm@10.9.0' });
    expect(projectReleaseCooldownMinutes(root, 11)).toBe(0);
  });
});

describe('zhin update with packages held back', () => {
  const service = () => new GatewayPackageService({ projectRoot: root, hasOwner: () => true, packageManager: async () => undefined });

  it('reports「部分完成」with the list instead of「完成」, and the transaction still succeeds', async () => {
    const output = capture();
    const request = { operation: 'update' as const, packages: 'all' as const };
    const result = await runPackageOperationDirect({ root }, request, output, service(), {
      releaseCheck: projectReleaseCheck(root, request, { lookup, cooldownMinutes: 1440, now: () => NOW }),
    });
    expect(result).toMatchObject({ ok: true, status: 'succeeded' });
    const text = output.text();
    expect(text).not.toContain('✓ update 完成');
    expect(text).toContain('! update 部分完成：(全部依赖)');
    expect(text).toContain('2 个包没有装上目标版本');
    expect(text).toContain('  - zhin.js 1.11.1 发布不足 24 小时，已被 pnpm 发布冷却（minimumReleaseAge）暂缓，当前为 1.11.0');
    expect(text).toContain('需要立即升级请运行 zhin migrate');
  });

  it('still says「完成」when every package reached its target', async () => {
    const output = capture();
    const request = { operation: 'update' as const, packages: ['@zhin.js/core'] };
    await runPackageOperationDirect({ root }, request, output, service(), { releaseCheck: projectReleaseCheck(root, request, { lookup, cooldownMinutes: 1440 }) });
    expect(output.text()).toContain('✓ update 完成：@zhin.js/core');
  });

  it('renders the partial result in English for an English project', () => {
    const lines = renderTransactionResult({
      id: 'x', operation: 'install', packages: [{ name: '@zhin.js/plugin-qrcode', spec: '@zhin.js/plugin-qrcode' }], ok: true, status: 'succeeded',
      instance: { before: 'running', after: 'running' }, startedAt: 0, finishedAt: 0,
    } as never, {
      locale: 'en', now: () => NOW,
      shortfalls: [{ name: '@zhin.js/plugin-qrcode', installed: '1.1.37', target: '1.1.38', cooldown: true, availableAt: '2026-12-06T02:00:00.000Z', cooldownMinutes: 1440 }],
    });
    expect(lines[0]).toBe('! install partly done: @zhin.js/plugin-qrcode (instance running → running)');
    expect(lines[1]).toBe('1 package did not reach the target version (the registry\'s latest, or the version you asked for):');
    expect(lines[2]).toContain('@zhin.js/plugin-qrcode 1.1.38 was published less than 24 hours ago');
    expect(lines[2]).toContain('installable in about 14 hours; to upgrade now, run zhin migrate');
  });
});
