import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { definePlugin, type RuntimeConfigDocument } from '@zhin.js/kernel';
import { defineCommand } from '@zhin.js/command';
import type { QuarantinedPlugin } from '../src/index.js';
import { failingPluginProject, type FailingPluginOptions } from './helpers/failing-plugin-project.js';

const throwing = (message = 'boom') => ({ default: definePlugin({ name: 'bad', setup: () => { throw new Error(message); } }) });
const working = { default: definePlugin({ name: 'bad' }) };
const plugins = { good: '@test/good', bad: '@test/bad' };

/** A project with quarantine on, and what it reported. */
async function project(options: FailingPluginOptions = {}) {
  const reports: string[][] = [];
  const errors: unknown[] = [];
  const created = await failingPluginProject({
    bad: throwing(), ...options,
    pluginQuarantine: {
      onQuarantined: (_plugin, error) => { errors.push(error); },
      onChange: (list: readonly QuarantinedPlugin[]) => { reports.push(list.map(plugin => `${plugin.instanceKey}:${plugin.stage}:${plugin.error}`)); },
    },
  });
  const mounted = () => [...created.runtime.snapshot.tree.keys()].sort();
  const save = (path: string) => created.runtime.createHmrCoordinator({ onRestartRequired: () => undefined, onError: () => undefined })
    .enqueue(join(created.root, path));
  return { ...created, reports, errors, mounted, save };
}

describe('Plugin quarantine (ADR 0072)', () => {
  it('starts without a Plugin whose setup throws and reports it', async () => {
    const f = await project();
    await f.runtime.start();
    expect(f.mounted()).toEqual(['root', 'root/good']);
    expect(f.runtime.quarantinedPlugins).toEqual([
      { instanceKey: 'bad', packageName: '@test/bad', stage: 'setup', error: 'boom', at: expect.any(Number) },
    ]);
    expect(f.reports).toEqual([['bad:setup:boom']]);
    expect(f.errors).toEqual([expect.objectContaining({ message: 'boom' })]);
  });

  it.each([
    ['load', { bad: new Error('Cannot find module left-pad') }],
    ['capability', { bad: working, command: { default: 'not a command' } }],
    ['config', { bad: working, config: { configVersion: 2, plugins, bad: { nope: 1 } } }],
  ] satisfies [string, FailingPluginOptions][])('leaves out a Plugin that fails in the %s stage', async (stage, options) => {
    const f = await project(options);
    await f.runtime.start();
    expect(f.mounted()).toEqual(['root', 'root/good']);
    expect(f.runtime.quarantinedPlugins).toMatchObject([{ instanceKey: 'bad', stage }]);
  });

  it('leaves out every failing Plugin, and disposes what an abandoned attempt set up', async () => {
    const f = await project();
    let live = 0;
    f.setModule('plugins/good/plugin.ts', { default: definePlugin({ name: 'good', setup: () => { live += 1; return () => { live -= 1; }; } }) });
    await f.runtime.start();
    expect(live).toBe(1);

    const both = await project();
    both.setModule('plugins/good/plugin.ts', { default: definePlugin({ name: 'good', setup: () => { throw new Error('too'); } }) });
    await both.runtime.start();
    expect(both.mounted()).toEqual(['root']);
    expect(both.runtime.quarantinedPlugins.map(plugin => plugin.instanceKey).sort()).toEqual(['bad', 'good']);
  });

  it.each([
    ['its manifest requires it', { manifest: { required: true } }],
    ['the configuration requires it', { config: { configVersion: 2, plugins, required_plugins: ['bad'] } }],
    ['its package cannot be read', { config: { configVersion: 2, plugins: { good: '@test/good', bad: '@test/missing' } } }],
    ['a Host installer failed', { bad: working, installResources: () => { throw new Error('database is unreachable'); } }],
  ] satisfies [string, FailingPluginOptions][])('still fails the start when %s', async (_name, options) => {
    const f = await project(options);
    await expect(f.runtime.start()).rejects.toThrow();
    expect(f.runtime.quarantinedPlugins).toEqual([]);
  });

  it('is off unless asked for', async () => {
    await expect((await failingPluginProject({ bad: throwing() })).runtime.start()).rejects.toThrow('boom');
  });

  it('does not refuse changes of other Plugins, and lets go of a disabled one', async () => {
    const f = await project();
    await f.runtime.start();
    await f.runtime.patchConfig([{ op: 'set', path: ['disable_plugins'], value: ['good'] }]);
    expect(f.mounted()).toEqual(['root']);
    await f.runtime.patchConfig([{ op: 'set', path: ['disable_plugins'], value: [] }]);
    await f.runtime.reload();
    expect(f.mounted()).toEqual(['root', 'root/good']);
    expect(f.runtime.quarantinedPlugins).toHaveLength(1);
    await f.runtime.patchConfig([{ op: 'set', path: ['disable_plugins'], value: ['bad'] }]);
    expect(f.runtime.quarantinedPlugins).toEqual([]);
    // Enabling a Plugin is a request to run it: its failure is the answer.
    await expect(f.runtime.patchConfig([{ op: 'set', path: ['disable_plugins'], value: [] }])).rejects.toThrow('boom');
  });

  it('tries a Plugin again when its configuration changes', async () => {
    const f = await project({
      bad: { default: definePlugin({
        name: 'bad',
        config: { toJsonSchema: () => ({ type: 'object', properties: { token: { type: 'string' } }, additionalProperties: false }) },
        setup: ({ config }) => { if ((config.get() as { token?: string }).token !== 'right') throw new Error('bad token'); },
      }) },
    });
    await f.runtime.start();
    await expect(f.runtime.patchConfig([{ op: 'set', path: ['bad'], value: { token: 'wrong' } }])).rejects.toThrow('bad token');
    expect(f.runtime.quarantinedPlugins).toHaveLength(1);
    // The refused value stays saved; it must not block a change of another Plugin.
    await f.runtime.patchConfig([{ op: 'set', path: ['disable_plugins'], value: ['good'] }]);
    expect(f.mounted()).toEqual(['root']);
    await f.runtime.patchConfig([{ op: 'set', path: ['bad', 'token'], value: 'right' }]);
    expect(f.mounted()).toEqual(['root', 'root/bad']);
    expect(f.runtime.quarantinedPlugins).toEqual([]);
    expect(f.reports.at(-1)).toEqual([]);
  });

  it('tries a Plugin again when a file of its package is saved, without rebuilding the others', async () => {
    const f = await project();
    let setups = 0;
    f.setModule('plugins/good/plugin.ts', { default: definePlugin({ name: 'good', setup: () => { setups += 1; } }) });
    await f.runtime.start();
    const before = setups;
    f.setModule('plugins/bad/plugin.ts', throwing('still broken'));
    await expect(f.save('plugins/bad/plugin.ts')).rejects.toThrow('still broken');
    expect(f.runtime.quarantinedPlugins).toMatchObject([{ error: 'still broken' }]);
    f.setModule('plugins/good/commands/good/index.ts', { default: defineCommand({ execute: () => 'good v2' }) });
    await f.save('plugins/good/commands/good/index.ts');
    f.setModule('plugins/bad/plugin.ts', working);
    await f.save('plugins/bad/src/helper.ts');
    expect(f.mounted()).toEqual(['root', 'root/bad', 'root/good']);
    expect(f.runtime.quarantinedPlugins).toEqual([]);
    expect(setups).toBe(before);
  });

  it('keeps applying edits of a package that another instance runs', async () => {
    const f = await project({
      config: { configVersion: 2, plugins: { ...plugins, bad2: '@test/bad' }, bad2: { broken: true } },
      bad: { default: definePlugin({
        name: 'bad',
        config: { toJsonSchema: () => ({ type: 'object', properties: { broken: { type: 'boolean' } } }) },
        setup: ({ config }) => { if ((config.get() as { broken?: boolean }).broken) throw new Error('bad config'); },
      }) },
    });
    await f.runtime.start();
    expect(f.mounted()).toEqual(['root', 'root/bad', 'root/good']);
    const generation = f.runtime.snapshot.generation;
    f.setModule('plugins/bad/commands/bad/index.ts', { default: defineCommand({ execute: () => 'bad v2' }) });
    await f.save('plugins/bad/commands/bad/index.ts');
    expect(f.runtime.snapshot.generation).toBeGreaterThan(generation);
    expect(f.mounted()).toEqual(['root', 'root/bad', 'root/good']);
    expect(f.runtime.quarantinedPlugins).toMatchObject([{ instanceKey: 'bad2' }]);
  });

  it('fails the start on a malformed list of required Plugins', async () => {
    const config = { configVersion: 2, plugins, required_plugins: 'bad' } as unknown as RuntimeConfigDocument;
    await expect((await project({ config })).runtime.start()).rejects.toThrow();
  });
});
