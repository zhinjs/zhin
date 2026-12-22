import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { registerSensitiveExecCommand } from '@zhin.js/agent';
import { hasSensitiveExecCommand, isSensitiveExecSubcommand } from '@zhin.js/agent/security';
import { definePlugin } from '@zhin.js/kernel';
import { RootRuntime, type ModuleRuntime } from '@zhin.js/runtime';

/**
 * The exec policy registry is process-wide while Plugin generations overlap: a rejected reload disposes
 * the candidate's rule and must leave the rule of the generation that keeps running.
 */
const command = 'reloadcli';
const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

it('keeps the running generation\'s sensitive command rule when a reload is rolled back', async () => {
  const project = await realpath(await mkdtemp(join(tmpdir(), 'zhin-exec-rule-reload-')));
  temporary.push(project);
  const modules = new Map<string, unknown>();
  const plugin = async (directory: string, name: string, definition: unknown, dependencies = {}) => {
    const path = join(project, directory, 'plugin.ts');
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, '');
    await writeFile(join(dirname(path), 'package.json'), JSON.stringify({ name, dependencies,
      zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts', features: [], platformFeatures: false } }));
    modules.set(path, { default: definition });
  };
  let setups = 0;
  let disposals = 0;
  let rejectSetup = false;
  await plugin('.', '@test/root', definePlugin({ name: 'root' }), { '@test/cli': 'workspace:*', '@test/other': 'workspace:*' });
  await plugin('plugins/cli', '@test/cli', definePlugin({ name: 'cli', setup() {
    setups += 1;
    const dispose = registerSensitiveExecCommand({ command, sensitive: [/^reloadcli\s+drop\b/u] });
    return () => { disposals += 1; dispose(); };
  } }));
  await plugin('plugins/other', '@test/other', definePlugin({ name: 'other', setup() {
    if (rejectSetup) throw new Error('other setup rejected');
  } }));
  const loader: ModuleRuntime = { async load<T>(source: string): Promise<T> {
    if (!modules.has(source)) throw new Error(`Missing test module ${source}`);
    return modules.get(source) as T;
  }, async close() {} };
  const runtime = new RootRuntime({ projectRoot: project, modules: loader,
    config: { configVersion: 2, plugins: { cli: '@test/cli', other: '@test/other' }, cli: {}, other: {} },
    environment: { name: 'test', mode: 'test', platform: 'node' } });
  try {
    await runtime.start();
    expect(isSensitiveExecSubcommand(command, 'reloadcli drop all')).toBe(true);

    rejectSetup = true;
    await expect(runtime.reload()).rejects.toThrow('other setup rejected');
    expect(runtime.snapshot.generation).toBe(1);
    // The candidate really registered its own rule and was disposed.
    expect([setups, disposals]).toEqual([2, 1]);
    expect(isSensitiveExecSubcommand(command, 'reloadcli drop all')).toBe(true);

    rejectSetup = false;
    await runtime.reload();
    expect(runtime.snapshot.generation).toBe(2);
    // The replaced generation is disposed after the commit; only the new rule is left then.
    await vi.waitFor(() => expect([setups, disposals]).toEqual([3, 2]));
    expect(isSensitiveExecSubcommand(command, 'reloadcli drop all')).toBe(true);
  } finally {
    await runtime.stop();
  }
  expect(hasSensitiveExecCommand(command)).toBe(false);
});
