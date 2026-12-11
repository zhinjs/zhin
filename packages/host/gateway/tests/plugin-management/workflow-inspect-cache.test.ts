import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  NodePackageResolver,
  RootRuntime,
  YamlConfigDocument,
  createConfigDocument,
  type ModuleRuntime,
} from '@zhin.js/runtime';
import { definePlugin } from '@zhin.js/plugin-runtime';
import { PluginManagementWorkflow } from '../../src/plugin-management/workflow.js';

const PLUGIN_COUNT = 25;
const manifest = { protocol: 1, type: 'plugin', entry: './plugin.js', platformFeatures: false, features: [], plugins: [] };
const pluginSchema = {
  type: 'object',
  properties: {
    label: { type: 'string', default: 'daily' },
  },
};

const cleanupTasks: Array<() => Promise<void>> = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (cleanupTasks.length > 0) {
    const task = cleanupTasks.pop();
    if (task) await task();
  }
});

function buildYamlConfig(
  instanceKeys: readonly string[],
  overrides: Readonly<Record<string, unknown>> = {},
): string {
  const lines: string[] = ['configVersion: 2', 'plugins:'];
  for (const key of instanceKeys) {
    lines.push(`  ${key}: ${key}`);
  }
  for (const key of instanceKeys) {
    const custom = overrides[key] as Record<string, unknown> | undefined;
    if (custom && Object.keys(custom).length > 0) {
      lines.push(`${key}:`);
      for (const [field, value] of Object.entries(custom)) {
        lines.push(`  ${field}: ${JSON.stringify(value)}`);
      }
    } else {
      lines.push(`${key}: {}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

async function createMultiPluginProject(count = PLUGIN_COUNT) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'zhin-workflow-cache-')));
  const keys = Array.from({ length: count }, (_, idx) => `plugin-${String(idx + 1).padStart(2, '0')}`);
  const dependencies = Object.fromEntries(keys.map(key => [key, '1.0.0']));

  await writeFile(join(root, 'package.json'), JSON.stringify({
    name: 'cache-test-bot',
    version: '1.0.0',
    zhin: manifest,
    dependencies,
  }));
  await writeFile(join(root, 'plugin.js'), 'export default {};');

  const modulesMap = new Map<string, unknown>([
    [join(root, 'plugin.js'), { default: definePlugin({ name: 'root' }) }],
  ]);

  for (const key of keys) {
    const pkgDir = join(root, 'node_modules', key);
    await mkdir(pkgDir, { recursive: true });
    await writeFile(join(pkgDir, 'package.json'), JSON.stringify({
      name: key,
      version: '1.0.0',
      zhin: manifest,
    }));
    const entryFile = join(pkgDir, 'plugin.js');
    await writeFile(entryFile, 'export default {};');
    await writeFile(join(pkgDir, 'schema.json'), JSON.stringify(pluginSchema));
    modulesMap.set(entryFile, {
      default: definePlugin({
        name: key,
        config: { toJsonSchema: () => pluginSchema },
      }),
    });
  }

  const configPath = join(root, 'zhin.config.yml');
  await writeFile(configPath, buildYamlConfig(keys));

  const modules: ModuleRuntime = {
    async load<T>(source: string) {
      return modulesMap.get(source) as T;
    },
    async close() {},
  };

  const runtime = new RootRuntime({
    projectRoot: root,
    modules,
    config: createConfigDocument(configPath),
    environment: { name: 'test', mode: 'test', platform: 'node' },
  });
  await runtime.start();

  cleanupTasks.push(async () => {
    await runtime.stop();
    await rm(root, { recursive: true, force: true });
  });

  const workflow = new PluginManagementWorkflow(root, { snapshots: runtime.snapshots });
  return { root, keys, configPath, runtime, workflow };
}

describe('PluginManagementWorkflow concurrent inspect caching', () => {
  it('deduplicates YAML reads, NodePackageResolver creation, and snapshot configDeclarations across 25 concurrent inspect() calls', async () => {
    const { keys, workflow } = await createMultiPluginProject(25);

    const readSourceSpy = vi.spyOn(YamlConfigDocument.prototype, 'readSource');
    const parseSourceSpy = vi.spyOn(
      YamlConfigDocument.prototype as unknown as { parseSource(source: string): unknown },
      'parseSource',
    );
    const resolverCreateSpy = vi.spyOn(NodePackageResolver, 'create');
    const loadPackageSpy = vi.spyOn(NodePackageResolver.prototype, 'loadPackage');

    // Mirror Console attention.list: checkDependencies() + 25 concurrent inspect(..., { dependencies: 'skip' }).
    const [depCheck, settled] = await Promise.all([
      workflow.checkDependencies(),
      Promise.allSettled(keys.map(key => workflow.inspect(key, { dependencies: 'skip' }))),
    ]);

    expect(depCheck).toEqual({ status: 'passed' });
    expect(settled.every(item => item.status === 'fulfilled')).toBe(true);
    for (const item of settled) {
      if (item.status === 'fulfilled') {
        expect(item.value).toMatchObject({ status: 'enabled', published: true, validation: { valid: true } });
      }
    }

    // Bug 1 proven: 26 concurrent operations trigger only 1 YAML read/parse (instead of 100+).
    expect(readSourceSpy).toHaveBeenCalledTimes(1);
    expect(parseSourceSpy).toHaveBeenCalledTimes(1);

    // Bug 2 proven: only 1 NodePackageResolver.create (instead of ~100) and O(N) loadPackage
    // (once per tree node with configSchema: root + 25 plugins = 26, instead of 25 * 26 = 650).
    expect(resolverCreateSpy).toHaveBeenCalledTimes(1);
    expect(loadPackageSpy).toHaveBeenCalledTimes(keys.length + 1);

    // Second concurrent refresh against unchanged files & same RuntimeSnapshot triggers 0 extra YAML parses,
    // 0 extra NodePackageResolver.create calls, and 0 extra loadPackage calls.
    readSourceSpy.mockClear();
    parseSourceSpy.mockClear();
    resolverCreateSpy.mockClear();
    loadPackageSpy.mockClear();

    const second = await Promise.all(keys.map(key => workflow.inspect(key, { dependencies: 'skip' })));
    expect(second).toHaveLength(keys.length);
    expect(readSourceSpy).toHaveBeenCalledTimes(0);
    expect(parseSourceSpy).toHaveBeenCalledTimes(0);
    expect(resolverCreateSpy).toHaveBeenCalledTimes(0);
    expect(loadPackageSpy).toHaveBeenCalledTimes(0);
  });

  it('invalidates config cache on size/mtime change, write operations, and missing file', async () => {
    const { root, keys, configPath, workflow } = await createMultiPluginProject(25);

    // Warm caches via 25 concurrent inspect calls.
    await Promise.all(keys.map(key => workflow.inspect(key, { dependencies: 'skip' })));

    const readSourceSpy = vi.spyOn(YamlConfigDocument.prototype, 'readSource');

    // 1. Content/size change invalidates cached config read.
    await writeFile(configPath, buildYamlConfig(keys, { 'plugin-01': { label: 'updated-label' } }));
    const afterContentEdit = await workflow.inspect('plugin-01', { dependencies: 'skip' });
    expect(afterContentEdit).toMatchObject({ status: 'pending-restart', published: false });
    expect(readSourceSpy).toHaveBeenCalledTimes(1);

    // 2. Repeated read without file changes hits cache.
    readSourceSpy.mockClear();
    await workflow.inspect('plugin-01', { dependencies: 'skip' });
    expect(readSourceSpy).toHaveBeenCalledTimes(0);

    // 3. mtime-only change (utimes) invalidates cache.
    const future = new Date(Date.now() + 20_000);
    await utimes(configPath, future, future);
    await workflow.inspect('plugin-01', { dependencies: 'skip' });
    expect(readSourceSpy).toHaveBeenCalledTimes(1);

    // 4. Write operation (setEnabled) invalidates cache and reads fresh state.
    readSourceSpy.mockClear();
    const disabled = await workflow.setEnabled('plugin-02', false);
    expect(disabled.state).toMatchObject({ disabled: true, status: 'pending-restart' });
    expect(readSourceSpy.mock.calls.length).toBeGreaterThanOrEqual(1);

    // Subsequent inspect hits cache with disabled: true.
    readSourceSpy.mockClear();
    expect(await workflow.inspect('plugin-02', { dependencies: 'skip' })).toMatchObject({ disabled: true });
    expect(readSourceSpy).toHaveBeenCalledTimes(0);

    // 5. File removal invalidates cached configPath.
    await rm(configPath);
    await expect(workflow.inspect('plugin-01', { dependencies: 'skip' })).rejects.toThrow(/Missing configVersion: 2/);

    // Recreating as JSON is discovered cleanly.
    const jsonPath = join(root, 'zhin.config.json');
    await writeFile(jsonPath, JSON.stringify({
      configVersion: 2,
      plugins: Object.fromEntries(keys.map(key => [key, key])),
    }));
    expect(await workflow.inspect('plugin-01', { dependencies: 'skip' })).toMatchObject({ declared: true, status: 'enabled' });
  });

  it('recomputes memoized configDeclarations when RuntimeSnapshot changes or root package.json changes', async () => {
    const { root, keys, workflow, runtime } = await createMultiPluginProject(25);

    const resolverCreateSpy = vi.spyOn(NodePackageResolver, 'create');
    const loadPackageSpy = vi.spyOn(NodePackageResolver.prototype, 'loadPackage');

    await Promise.all(keys.map(key => workflow.inspect(key, { dependencies: 'skip' })));
    expect(resolverCreateSpy).toHaveBeenCalledTimes(1);
    expect(loadPackageSpy).toHaveBeenCalledTimes(keys.length + 1);

    // Reloading a plugin produces a new RuntimeSnapshot -> configDeclarations recomputes once for the new snapshot.
    await runtime.reload('root/plugin-01');
    loadPackageSpy.mockClear();
    resolverCreateSpy.mockClear();

    await Promise.all(keys.map(key => workflow.inspect(key, { dependencies: 'skip' })));
    expect(resolverCreateSpy).toHaveBeenCalledTimes(0); // root package.json unchanged & within 5s TTL
    expect(loadPackageSpy).toHaveBeenCalledTimes(keys.length + 1); // computed once for new snapshot

    // Changing root package.json invalidates resolver cache and forces fresh NodePackageResolver.create.
    loadPackageSpy.mockClear();
    resolverCreateSpy.mockClear();
    const pkgPath = join(root, 'package.json');
    const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as Record<string, unknown>;
    await writeFile(pkgPath, JSON.stringify({ ...pkg, description: 'changed-trigger' }));

    await Promise.all(keys.map(key => workflow.inspect(key, { dependencies: 'skip' })));
    expect(resolverCreateSpy).toHaveBeenCalledTimes(1);
    expect(loadPackageSpy).toHaveBeenCalledTimes(keys.length + 1);

    // Advancing past the 5s resolver TTL forces a fresh NodePackageResolver.create on next inspect.
    const realNow = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(realNow + 6_000);
    resolverCreateSpy.mockClear();
    loadPackageSpy.mockClear();

    await Promise.all(keys.map(key => workflow.inspect(key, { dependencies: 'skip' })));
    expect(resolverCreateSpy).toHaveBeenCalledTimes(1);
    expect(loadPackageSpy).toHaveBeenCalledTimes(keys.length + 1);
  });
});
