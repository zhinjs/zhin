/**
 * `zhin uninstall <name>` (#1250 uninstall-package-arg-unknown-command): the type is detected like
 * `zhin install <name>`; a name the project does not have is an error naming the explicit forms.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  gateway: false,
  uninstalled: [] as string[],
  known: new Map<string, { packageName?: string; declared: boolean; installed: boolean }>(),
}));
vi.mock('../src/utils/gateway.js', () => ({
  probeGateway: async () => state.gateway,
  runPackageOperationViaGateway: async () => ({ ok: true }),
}));
vi.mock('@zhin.js/gateway/plugin-management', () => ({
  PluginManagementWorkflow: class {
    async uninstall(name: string) { state.uninstalled.push(name); }
    async inspect(name: string) { return state.known.get(name) ?? { packageName: name, declared: false, installed: false }; }
  },
}));

import { findUnknownCommand } from '../src/utils/unknown-command.js';
import { resolveUninstallTarget, uninstallCommand, unknownUninstallTargetMessage } from '../src/commands/uninstall.js';

const lookup = (dependencies: string[], known: Record<string, { packageName?: string; declared: boolean; installed: boolean }> = {}) => ({
  dependencies: new Set(dependencies),
  inspect: async (name: string) => known[name] ?? { packageName: name, declared: false, installed: false },
});

describe('resolveUninstallTarget', () => {
  it('takes a dependency or declared instance as written, and tells an adapter from a plugin', async () => {
    expect(await resolveUninstallTarget('@zhin.js/plugin-qrcode', lookup(['@zhin.js/plugin-qrcode']))).toEqual({ kind: 'plugin', target: '@zhin.js/plugin-qrcode' });
    expect(await resolveUninstallTarget('@zhin.js/adapter-icqq', lookup(['@zhin.js/adapter-icqq']))).toEqual({ kind: 'adapter', target: '@zhin.js/adapter-icqq' });
    // An instanceKey resolves to its package.
    expect(await resolveUninstallTarget('qq', lookup([], { qq: { packageName: '@zhin.js/adapter-qq', declared: true, installed: true } })))
      .toEqual({ kind: 'adapter', target: 'qq' });
    expect(await resolveUninstallTarget('daily', lookup([], { daily: { packageName: '@acme/plugin-daily', declared: true, installed: true } })))
      .toEqual({ kind: 'plugin', target: 'daily' });
  });

  it('reads a short name as the official adapter it stands for', async () => {
    expect(await resolveUninstallTarget('icqq', lookup(['@zhin.js/adapter-icqq']))).toEqual({ kind: 'adapter', target: '@zhin.js/adapter-icqq' });
  });

  it('is unknown when the project has neither the name nor the adapter it could stand for', async () => {
    expect(await resolveUninstallTarget('nonexistent-pkg-xyz', lookup(['zod']))).toEqual({ kind: 'unknown' });
  });

  it('leaves an unreadable project to the uninstall itself', async () => {
    expect(await resolveUninstallTarget('x', { dependencies: new Set(), inspect: async () => { throw new Error('ambiguous'); } }))
      .toEqual({ kind: 'plugin', target: 'x' });
  });
});

describe('zhin uninstall <name>', () => {
  let tmp: string;
  let prevCwd: string;
  let stderr: string[];
  const previousExitCode = process.exitCode;
  beforeEach(() => {
    prevCwd = process.cwd();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-uninstall-auto-'));
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'bot', dependencies: { '@zhin.js/adapter-icqq': '1.0.0', '@zhin.js/plugin-qrcode': '1.0.0' } }));
    process.chdir(tmp);
    stderr = [];
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => { stderr.push(String(chunk)); return true; });
  });
  afterEach(() => {
    Object.assign(state, { gateway: false, uninstalled: [], known: new Map() });
    process.chdir(prevCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exitCode = previousExitCode;
    vi.restoreAllMocks();
  });
  const run = (...args: string[]) => uninstallCommand.parseAsync(['node', 'uninstall', ...args]);

  it('is not an unknown subcommand', () => {
    const root = { name: () => 'zhin', aliases: () => [], options: [], commands: [uninstallCommand] } as never;
    expect(findUnknownCommand(root, ['uninstall', '@zhin.js/plugin-qrcode'])).toBeUndefined();
  });

  it('uninstalls a plugin dependency and a short adapter name', async () => {
    await run('@zhin.js/plugin-qrcode');
    await run('icqq');
    expect(state.uninstalled).toEqual(['@zhin.js/plugin-qrcode', '@zhin.js/adapter-icqq']);
    expect(process.exitCode).toBe(previousExitCode);
  });

  it('refuses a name it cannot place, naming the explicit forms, without uninstalling anything', async () => {
    await run('nonexistent-pkg-xyz');
    expect(state.uninstalled).toEqual([]);
    expect(process.exitCode).toBe(1);
    const text = stderr.join('');
    expect(text).toContain('nonexistent-pkg-xyz 没有安装');
    expect(text).toContain('zhin uninstall plugin <');
    expect(text).toContain('zhin uninstall adapter <');
    expect(unknownUninstallTargetMessage('x').join('\n')).toBe(text.trimEnd().replaceAll('nonexistent-pkg-xyz', 'x'));
  });

  it('keeps the explicit plugin / adapter subcommands', async () => {
    await run('plugin', '@zhin.js/plugin-qrcode');
    await run('adapter', 'icqq');
    expect(state.uninstalled).toEqual(['@zhin.js/plugin-qrcode', '@zhin.js/adapter-icqq']);
  });
});
