/**
 * `zhin uninstall <name>` (#1250 uninstall-package-arg-unknown-command): the type is detected like
 * `zhin install <name>`; a name the project does not have is an error naming the explicit forms.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Plan = { packageName: string; instanceKey: string; declared: boolean; hasConfig: boolean; installed: boolean };
const state = vi.hoisted(() => ({
  gateway: false,
  uninstalled: [] as string[],
  known: new Map<string, Partial<Plan>>(),
}));
vi.mock('../src/utils/gateway.js', () => ({
  probeGateway: async () => state.gateway,
  runPackageOperationViaGateway: async () => ({ ok: true }),
}));
vi.mock('@zhin.js/gateway/plugin-management', async importOriginal => {
  const { uninstallPresence } = await importOriginal<typeof import('@zhin.js/gateway/plugin-management')>();
  const plan = (name: string): Plan => ({
    packageName: name, instanceKey: name.split('/').pop()!.replace(/^(adapter|plugin)-/u, ''), declared: false, hasConfig: false, installed: false,
    ...state.known.get(name),
  });
  return {
    uninstallPresence,
    PluginManagementWorkflow: class {
      async uninstall(name: string) { state.uninstalled.push(name); }
      async inspect(name: string) { return plan(name); }
      async planUninstall(name: string) { return plan(name); }
    },
  };
});

import { findUnknownCommand } from '../src/utils/unknown-command.js';
import {
  ambiguousUninstallTargetMessage, resolveUninstallTarget, uninstallCommand, unknownUninstallTargetMessage, type UninstallCandidate,
} from '../src/commands/uninstall.js';

const { uninstallPresence } = await vi.importActual<typeof import('@zhin.js/gateway/plugin-management')>('@zhin.js/gateway/plugin-management');

/** A lookup over package.json dependencies and per-name plans, using the gateway's presence rule. */
const lookup = (dependencies: string[], known: Record<string, Partial<Omit<UninstallCandidate, 'presence'>> & { hasConfig?: boolean }> = {}) => {
  const deps = new Set(dependencies);
  return {
    plan: async (name: string): Promise<UninstallCandidate> => {
      const plan = { packageName: name, instanceKey: name.split('/').pop()!.replace(/^(adapter|plugin)-/u, ''), declared: false, ...known[name] };
      return { ...plan, presence: uninstallPresence(name, plan, deps) };
    },
  };
};

describe('resolveUninstallTarget', () => {
  it('takes a dependency or declared instance as written, and tells an adapter from a plugin', async () => {
    expect(await resolveUninstallTarget('@zhin.js/plugin-qrcode', lookup(['@zhin.js/plugin-qrcode']))).toEqual({ kind: 'plugin', target: '@zhin.js/plugin-qrcode' });
    expect(await resolveUninstallTarget('@zhin.js/adapter-icqq', lookup(['@zhin.js/adapter-icqq']))).toEqual({ kind: 'adapter', target: '@zhin.js/adapter-icqq' });
    // An instanceKey resolves to its package.
    expect(await resolveUninstallTarget('qq', lookup([], { qq: { packageName: '@zhin.js/adapter-qq', instanceKey: 'qq', declared: true } })))
      .toEqual({ kind: 'adapter', target: 'qq' });
    expect(await resolveUninstallTarget('daily', lookup([], { daily: { packageName: '@acme/plugin-daily', instanceKey: 'daily', declared: true } })))
      .toEqual({ kind: 'plugin', target: 'daily' });
  });

  it('reads a short name as the official adapter it stands for', async () => {
    expect(await resolveUninstallTarget('icqq', lookup(['@zhin.js/adapter-icqq']))).toEqual({ kind: 'adapter', target: '@zhin.js/adapter-icqq' });
    // The adapter's config section (`icqq:`) is the adapter's, not a second candidate.
    expect(await resolveUninstallTarget('icqq', lookup(['@zhin.js/adapter-icqq'], { icqq: { hasConfig: true }, '@zhin.js/adapter-icqq': { hasConfig: true } })))
      .toEqual({ kind: 'adapter', target: '@zhin.js/adapter-icqq' });
  });

  it('refuses a name that is both a package of the project and an official adapter (#1250 b125)', async () => {
    // A library `icqq` next to an undeclared @zhin.js/adapter-icqq whose `icqq:` section is kept.
    const resolved = await resolveUninstallTarget('icqq', lookup(['icqq', '@zhin.js/adapter-icqq'], {
      icqq: { hasConfig: true }, '@zhin.js/adapter-icqq': { hasConfig: true },
    }));
    expect(resolved).toEqual({ kind: 'ambiguous', adapterPackage: '@zhin.js/adapter-icqq', adapterArgument: 'icqq' });
    // A declared instance `icqq` of another package: `adapter icqq` would remove that instance, so the hint names the package.
    expect(await resolveUninstallTarget('icqq', lookup(['@zhin.js/adapter-icqq'], { icqq: { packageName: '@acme/icqq-tools', declared: true } })))
      .toEqual({ kind: 'ambiguous', adapterPackage: '@zhin.js/adapter-icqq', adapterArgument: '@zhin.js/adapter-icqq' });
  });

  it('takes a declared instanceKey that is the adapter itself, like zhin uninstall adapter', async () => {
    expect(await resolveUninstallTarget('icqq', lookup(['@zhin.js/adapter-icqq'], { icqq: { packageName: '@zhin.js/adapter-icqq', instanceKey: 'icqq', declared: true } })))
      .toEqual({ kind: 'adapter', target: 'icqq' });
  });

  it('does not count a package that only resolves from node_modules', async () => {
    // `installed` is not part of the plan the rule reads: a hoisted transitive dependency is unknown.
    expect(await resolveUninstallTarget('lodash', lookup(['zod']))).toEqual({ kind: 'unknown' });
  });

  it('is unknown when the project has neither the name nor the adapter it could stand for', async () => {
    expect(await resolveUninstallTarget('nonexistent-pkg-xyz', lookup(['zod']))).toEqual({ kind: 'unknown' });
  });

  it('leaves an unreadable project to the uninstall itself', async () => {
    expect(await resolveUninstallTarget('x', { plan: async () => { throw new Error('ambiguous'); } }))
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
    // A project root (#1250 cli-install-no-project-check): uninstall refuses any other directory.
    fs.writeFileSync(path.join(tmp, 'zhin.config.yml'), 'configVersion: 2\nplugins: {}\n');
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

  it('refuses an ambiguous name with both explicit forms, without uninstalling anything (#1250 b125)', async () => {
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'bot', dependencies: { icqq: '1.0.0', '@zhin.js/adapter-icqq': '1.0.0' } }));
    state.known.set('icqq', { hasConfig: true });
    state.known.set('@zhin.js/adapter-icqq', { hasConfig: true });
    await run('icqq', '--remove-pkg');
    expect(state.uninstalled).toEqual([]);
    expect(process.exitCode).toBe(1);
    const text = stderr.join('');
    expect(text).toContain('icqq 有歧义');
    expect(text).toContain('zhin uninstall plugin icqq');
    expect(text).toContain('zhin uninstall adapter icqq');
    expect(text.trimEnd()).toBe(ambiguousUninstallTargetMessage('icqq', { kind: 'ambiguous', adapterPackage: '@zhin.js/adapter-icqq', adapterArgument: 'icqq' }).join('\n'));
  });

  it('refuses a package that only resolves from node_modules (#1250 b125)', async () => {
    state.known.set('lodash', { installed: true });
    await run('lodash');
    expect(state.uninstalled).toEqual([]);
    expect(process.exitCode).toBe(1);
    expect(stderr.join('')).toContain('lodash 没有安装');
  });

  it('shows the uninstall help for zhin uninstall help (#1250 b125)', async () => {
    const out: string[] = [];
    vi.mocked(process.stdout.write).mockImplementation((chunk: unknown) => { out.push(String(chunk)); return true; });
    await run('help');
    expect(state.uninstalled).toEqual([]);
    expect(process.exitCode).toBe(previousExitCode);
    expect(out.join('')).toContain('卸载插件或适配器');
    expect(stderr.join('')).not.toContain('没有安装');
  });

  it('keeps the explicit plugin / adapter subcommands', async () => {
    await run('plugin', '@zhin.js/plugin-qrcode');
    await run('adapter', 'icqq');
    expect(state.uninstalled).toEqual(['@zhin.js/plugin-qrcode', '@zhin.js/adapter-icqq']);
  });
});
