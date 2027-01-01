import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { definePlugin } from '@zhin.js/kernel';
import { createConfigDocument, type ModuleRuntime, type RuntimeWatchScope } from '@zhin.js/runtime';
import { saveProjectFile } from '@zhin.js/http';
import { createProjectFileSaveObserver } from '../../../src/instance/console/file-save-effect.js';
import { RootHost } from '../../../src/instance/root-host.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const dispose of cleanups.splice(0).reverse()) await dispose(); });

const CONFIG = 'configVersion: 2\nplugins:\n  child: ./plugins/child\nmenuKeyword: 菜单\n';
const manifest = (name: string, extra: object = {}) => JSON.stringify({ name, type: 'module', ...extra,
  zhin: { protocol: 1, type: 'plugin', entry: './plugin.js', features: [] } });

/** A running instance over a real project directory; `save` is what the Console's `files:save` runs. */
async function instance(watch: readonly RuntimeWatchScope[] = [], extra: { agent?: boolean; configCheckTimeoutMs?: number } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'zhin-file-save-')));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const files: Record<string, string> = {
    'package.json': manifest('fixture'),
    'plugin.js': 'export default {};',
    'zhin.config.yml': CONFIG,
    'plugins/child/package.json': manifest('child'),
    'plugins/child/plugin.js': 'export default {};',
    'plugins/unused/package.json': manifest('unused'),
  };
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), content);
  }
  const watchers = new Set<(source: string) => void>();
  const modules: ModuleRuntime = {
    load: async <T>(source: string) => ({ default: definePlugin({ name: source.includes('child') ? 'child' : 'fixture' }) }) as T,
    invalidate: () => {},
    watch: listener => { watchers.add(listener); return () => { watchers.delete(listener); }; },
    close: async () => {},
  };
  const config = createConfigDocument(join(root, 'zhin.config.yml'));
  const host = new RootHost({ projectRoot: root, modules, config, watch, installResources: () => {} });
  cleanups.push(() => host.stop());
  await host.start();
  const observe = createProjectFileSaveObserver({ projectRoot: root, watch, readConfig: () => config.read(), runtime: host.runtime, ...extra });
  const save = (path: string, content: string) => observe(path, async () => {
    await saveProjectFile(root, path, content);
    for (const notify of watchers) notify(join(root, path));
  });
  return { root, host, save };
}

const unaffected = { restartRequired: false };
const restart = { restartRequired: true };
const invalid = { restartRequired: false, applicationError: 'invalid' };

it('asks for a restart when a saved configuration differs from the running one', async () => {
  const { root, save } = await instance();
  const changed = CONFIG.replace('菜单', 'help');
  expect(await save('zhin.config.yml', changed)).toEqual(restart);
  expect(await readFile(join(root, 'zhin.config.yml'), 'utf8')).toBe(changed);
  // A later comment-only save does not hide that the first change still waits.
  expect(await save('zhin.config.yml', `# note\n${changed}`)).toEqual(restart);
  // Back to what the instance runs: nothing waits for a restart any more.
  expect(await save('zhin.config.yml', CONFIG)).toEqual(unaffected);
});

it('does not ask for a restart when only comments changed, or once the change is applied', async () => {
  const { host, save } = await instance();
  expect(await save('zhin.config.yml', `# note\n${CONFIG}`)).toEqual(unaffected);
  expect(await save('zhin.config.yml', CONFIG.replace('菜单', 'help'))).toEqual(restart);
  await host.runtime.applyConfiguration();
  expect(await save('zhin.config.yml', `# note\n${CONFIG.replace('菜单', 'help')}`)).toEqual(unaffected);
});

it('reports an invalid configuration instead of suggesting a restart', async () => {
  const { save } = await instance();
  expect(await save('zhin.config.yml', 'plugins: [\n')).toEqual(invalid);
  expect(await save('zhin.config.yml', CONFIG.replace('./plugins/child', './plugins/missing'))).toEqual(invalid);
});

it('ignores a configuration file the instance does not use', async () => {
  const { save } = await instance();
  expect(await save('config.json', '{"a":1}')).toEqual(unaffected);
});

it('asks for a restart for files the instance loads at start', async () => {
  const { save } = await instance();
  for (const path of ['plugin.js', 'plugins/child/plugin.js', 'plugins/child/src/helper.ts', 'commands/hello/index.ts',
    'schema.json', 'skills/demo/SKILL.md', 'skills/demo/tools/run/index.ts', 'agents/demo/skills/s/SKILL.md', 'agents/demo/AGENTS.md', 'agents/demo/agent.json', 'agents/demo/knowledge/faq.md']) {
    expect(await save(path, path.endsWith('.json') ? '{}' : '// x'), path).toEqual(restart);
  }
});

it('does not ask for a restart for files read on use, or never', async () => {
  const { save } = await instance();
  for (const path of ['SOUL.md', 'HEARTBEAT.md', 'README.md', 'tsconfig.json', 'knowledge/faq.md',
    'agents/demo/knowledge/deep/faq.md', 'agents/demo/knowledge/deep/data.json', 'agents/demo/workflows/deep/x.json', 'skills/demo/references/a.md', 'skills/demo/references/data.json',
    'skills/demo/scripts/run.mjs', 'agents/demo/skills/s/scripts/run.mjs', 'plugins/child/README.md', 'plugins/child/tests/a.test.ts', 'plugins/unused/plugin.js']) {
    expect(await save(path, '{}'), path).toEqual(unaffected);
  }
});

it('asks for a restart for the instructions a running bot keeps from its start', async () => {
  const { save } = await instance([], { agent: true });
  for (const path of ['SOUL.md', 'TOOLS.md', 'AGENTS.md', 'BOT.md']) expect(await save(path, 'text'), path).toEqual(restart);
  // BOT.md replaces AGENTS.md; HEARTBEAT.md is read when the heartbeat runs.
  for (const path of ['AGENTS.md', 'HEARTBEAT.md', 'README.md']) expect(await save(path, 'text'), path).toEqual(unaffected);
  const watched = await instance(['source'], { agent: true });
  expect(await watched.save('SOUL.md', 'text')).toEqual(unaffected);
});

it('answers a written configuration without waiting for a busy Runtime', async () => {
  const { root, host, save } = await instance([], { configCheckTimeoutMs: 20 });
  let release!: () => void;
  const busy = host.runtime.control(() => new Promise<void>(done => { release = done; }));
  const changed = CONFIG.replace('菜单', 'help');
  expect(await save('zhin.config.yml', changed)).toBeUndefined();
  expect(await readFile(join(root, 'zhin.config.yml'), 'utf8')).toBe(changed);
  release();
  await busy;
});

it('looks at the changed fields of package.json', async () => {
  const { save } = await instance();
  expect(await save('package.json', manifest('fixture', { scripts: { dev: 'zhin dev' } }))).toEqual(unaffected);
  expect(await save('package.json', manifest('fixture', { dependencies: { a: '1.0.0' } }))).toEqual(restart);
  // Compared with what the instance loaded, not with the previous save.
  expect(await save('package.json', manifest('fixture', { dependencies: { a: '1.0.0' }, scripts: {} }))).toEqual(restart);
  for (const broken of ['{', 'null', '[]']) expect(await save('package.json', broken)).toEqual(invalid);
  expect(await save('package.json', manifest('fixture'))).toEqual(unaffected);
  expect(await save('plugins/child/package.json', manifest('child', { version: '2.0.0' }))).toEqual(restart);
});

it('leaves watched files to the watcher, per scope', async () => {
  const changed = CONFIG.replace('菜单', 'help');
  const config = await instance(['config']);
  expect(await config.save('zhin.config.yml', changed)).toEqual(unaffected);
  // The watcher cannot load it either.
  expect(await config.save('zhin.config.yml', 'plugins: [\n')).toEqual(invalid);
  expect(await config.save('plugin.js', '// x')).toEqual(restart);
  const source = await instance(['source']);
  expect(await source.save('plugin.js', '// x')).toEqual(unaffected);
  expect(await source.save('zhin.config.yml', changed)).toEqual(restart);
});

it('asks for a restart when the watcher cannot apply a Host setting', async () => {
  const { host, save } = await instance(['source', 'config']);
  const port = `${CONFIG}http:\n  port: 9999\n`;
  expect(await save('zhin.config.yml', port)).toEqual(restart);
  expect(host.runtime.configurationApplication.groups).toMatchObject([{ status: 'restart-pending' }]);
  // Still waiting after a comment-only save; gone once the file is back to what runs.
  expect(await save('zhin.config.yml', `# note\n${port}`)).toEqual(restart);
  expect(await save('zhin.config.yml', CONFIG)).toEqual(unaffected);
});

it('a failed write is an error, never an effect', async () => {
  const { save } = await instance();
  await expect(save('.env', 'A=1')).rejects.toThrow(/\.env/u);
});
