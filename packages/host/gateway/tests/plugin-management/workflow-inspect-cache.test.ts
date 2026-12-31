import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  NodePackageResolver,
  ProjectGraphService,
  RootRuntime,
  YamlConfigDocument,
  createConfigDocument,
  type ModuleRuntime,
} from '@zhin.js/runtime';
import { definePlugin } from '@zhin.js/kernel';
import { PluginManagementWorkflow } from '../../src/plugin-management/workflow.js';
import { GatewayPackageService } from '../../src/packages/service.js';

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

async function createMultiPluginProject(count = PLUGIN_COUNT, options: { includeWorkspacePlugin?: boolean } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'zhin-workflow-cache-')));
  const npmKeys = Array.from({ length: count }, (_, idx) => `plugin-${String(idx + 1).padStart(2, '0')}`);
  const keys = options.includeWorkspacePlugin ? [...npmKeys, 'ws-plugin'] : npmKeys;
  const dependencies = Object.fromEntries(keys.map(key => [key, key === 'ws-plugin' ? 'workspace:*' : '1.0.0']));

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

  for (const key of npmKeys) {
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

  if (options.includeWorkspacePlugin) {
    const wsDir = join(root, 'plugins', 'ws-plugin');
    await mkdir(wsDir, { recursive: true });
    await writeFile(join(wsDir, 'package.json'), JSON.stringify({
      name: 'ws-plugin',
      version: '1.0.0',
      zhin: manifest,
    }));
    const wsEntry = join(wsDir, 'plugin.js');
    await writeFile(wsEntry, 'export default {};');
    await writeFile(join(wsDir, 'schema.json'), JSON.stringify(pluginSchema));
    modulesMap.set(wsEntry, {
      default: definePlugin({
        name: 'ws-plugin',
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

  it('clears all caches immediately on invalidateCaches()', async () => {
    const { keys, workflow } = await createMultiPluginProject(4);

    const readSourceSpy = vi.spyOn(YamlConfigDocument.prototype, 'readSource');
    const resolverCreateSpy = vi.spyOn(NodePackageResolver, 'create');
    const loadPackageSpy = vi.spyOn(NodePackageResolver.prototype, 'loadPackage');

    await workflow.inspect('plugin-01', { dependencies: 'skip' });
    expect(readSourceSpy).toHaveBeenCalledTimes(1);
    expect(resolverCreateSpy).toHaveBeenCalledTimes(1);
    expect(loadPackageSpy).toHaveBeenCalledTimes(keys.length + 1);

    // Subsequent inspect without invalidation hits all caches.
    readSourceSpy.mockClear();
    resolverCreateSpy.mockClear();
    loadPackageSpy.mockClear();
    await workflow.inspect('plugin-01', { dependencies: 'skip' });
    expect(readSourceSpy).toHaveBeenCalledTimes(0);
    expect(resolverCreateSpy).toHaveBeenCalledTimes(0);
    expect(loadPackageSpy).toHaveBeenCalledTimes(0);

    // Explicit invalidateCaches() drops config, project, resolver, and snapshot declarations immediately.
    workflow.invalidateCaches();
    await workflow.inspect('plugin-01', { dependencies: 'skip' });
    expect(readSourceSpy).toHaveBeenCalledTimes(1);
    expect(resolverCreateSpy).toHaveBeenCalledTimes(1);
    expect(loadPackageSpy).toHaveBeenCalledTimes(keys.length + 1);
  });

  it('invalidates cached NodePackageResolver and configDeclarations when a workspace or plugin package.json changes', async () => {
    const { root, keys, workflow } = await createMultiPluginProject(3, { includeWorkspacePlugin: true });

    const resolverCreateSpy = vi.spyOn(NodePackageResolver, 'create');
    const loadPackageSpy = vi.spyOn(NodePackageResolver.prototype, 'loadPackage');

    // Warm resolver + snapshot declarations.
    await Promise.all(keys.map(key => workflow.inspect(key, { dependencies: 'skip' })));
    expect(resolverCreateSpy).toHaveBeenCalledTimes(1);
    expect(loadPackageSpy).toHaveBeenCalledTimes(keys.length + 1);

    // Unchanged cache hit within 5s TTL.
    resolverCreateSpy.mockClear();
    loadPackageSpy.mockClear();
    await workflow.inspect('ws-plugin', { dependencies: 'skip' });
    expect(resolverCreateSpy).toHaveBeenCalledTimes(0);
    expect(loadPackageSpy).toHaveBeenCalledTimes(0);

    // Edit workspace plugin package.json (root package.json untouched, within 5s TTL).
    const wsPkgPath = join(root, 'plugins', 'ws-plugin', 'package.json');
    const wsPkg = JSON.parse(await readFile(wsPkgPath, 'utf8')) as Record<string, unknown>;
    await writeFile(wsPkgPath, JSON.stringify({ ...wsPkg, version: '1.0.1' }));

    const wsAfter = await workflow.inspect('ws-plugin', { dependencies: 'skip' });
    expect(wsAfter).toMatchObject({ version: '1.0.1', published: false, status: 'pending-restart' });
    expect(resolverCreateSpy).toHaveBeenCalledTimes(1);
    expect(loadPackageSpy).toHaveBeenCalledTimes(keys.length + 1);

    // Edit node_modules plugin package.json (root package.json untouched, within 5s TTL).
    resolverCreateSpy.mockClear();
    loadPackageSpy.mockClear();
    const nmPkgPath = join(root, 'node_modules', 'plugin-01', 'package.json');
    const nmPkg = JSON.parse(await readFile(nmPkgPath, 'utf8')) as Record<string, unknown>;
    await writeFile(nmPkgPath, JSON.stringify({ ...nmPkg, version: '1.0.1' }));

    const nmAfter = await workflow.inspect('plugin-01', { dependencies: 'skip' });
    expect(nmAfter).toMatchObject({ version: '1.0.1', published: false, status: 'pending-restart' });
    expect(resolverCreateSpy).toHaveBeenCalledTimes(1);
    expect(loadPackageSpy).toHaveBeenCalledTimes(keys.length + 1);
  });

  it('does not poison #configReadCache when configPath changes during readSource (TOCTOU)', async () => {
    const { keys, configPath, workflow } = await createMultiPluginProject(2);

    const originalReadSource = YamlConfigDocument.prototype.readSource;
    const readSourceSpy = vi.spyOn(YamlConfigDocument.prototype, 'readSource');

    // First read races with a concurrent config write mid-read: returns pre-write snapshot while disk changes.
    readSourceSpy.mockImplementationOnce(async function (this: YamlConfigDocument) {
      const staleSnapshot = await originalReadSource.call(this);
      await writeFile(configPath, buildYamlConfig(keys, { 'plugin-01': { label: 'concurrent-write' } }));
      return staleSnapshot;
    });

    await expect(workflow.inspect('plugin-01', { dependencies: 'skip' })).rejects.toThrow(/版本在读取期间变化/);
    // Second read inside #assertConfigurationObservation must NOT hit a poisoned cache; it reads the new file.
    expect(readSourceSpy).toHaveBeenCalledTimes(2);

    // Subsequent inspect reads the committed concurrent write cleanly.
    readSourceSpy.mockClear();
    const fresh = await workflow.inspect('plugin-01', { dependencies: 'skip' });
    expect(fresh).toMatchObject({ status: 'pending-restart', published: false });
    expect(readSourceSpy).toHaveBeenCalledTimes(0);
  });

  it('invalidates workflow caches around GatewayPackageService update() overrides/run and rollback restore()', async () => {
    const { root, keys, workflow } = await createMultiPluginProject(2);
    // Warm workflow caches before starting transaction.
    await workflow.inspect('plugin-01', { dependencies: 'skip' });

    const rootPkgPath = join(root, 'package.json');
    const rootPkg = JSON.parse(await readFile(rootPkgPath, 'utf8')) as Record<string, unknown>;
    await writeFile(rootPkgPath, JSON.stringify({
      ...rootPkg,
      dependencies: { ...(rootPkg.dependencies as Record<string, string>), 'zhin.js': '1.0.0' },
      pnpm: { overrides: { '@zhin.js/core': '1.0.0' } },
    }));
    await writeFile(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    const invalidateSpy = vi.spyOn(workflow, 'invalidateCaches');

    const svc = new GatewayPackageService({
      projectRoot: root,
      workflow,
      packageManager: async (args) => {
        if (args[0] === 'update') {
          await writeFile(join(root, 'node_modules', 'plugin-01', 'package.json'), JSON.stringify({
            name: 'plugin-01',
            version: '1.0.0',
            zhin: manifest,
          }));
          throw new Error('simulated update failure');
        }
      },
    });

    const result = await svc.update('all', { principal: 'local' });
    expect(result).toMatchObject({ ok: false, status: 'rolledBack' });
    // invalidateCaches called before & after releaseZhinOverrides, ctx.run, snapshot.restore(), and reinstall run.
    expect(invalidateSpy.mock.calls.length).toBeGreaterThanOrEqual(6);
    // After rollback, root package.json overrides are restored and workflow reads fresh state cleanly.
    expect(JSON.parse(await readFile(rootPkgPath, 'utf8'))).toMatchObject({
      pnpm: { overrides: { '@zhin.js/core': '1.0.0' } },
    });
    const state = await workflow.inspect('plugin-01', { dependencies: 'skip' });
    expect(state).toMatchObject({ declared: true, status: 'enabled' });
  });

  it('coalesces and caches full dependency graph checks across concurrent inspect() calls without skipping dependencies', async () => {
    const { keys, configPath, workflow } = await createMultiPluginProject(PLUGIN_COUNT);
    const graphInspectSpy = vi.spyOn(ProjectGraphService.prototype, 'inspect');

    // Simulate GET /api/plugins: 25 concurrent inspect() calls with default dependency checks enabled.
    const first = await Promise.all(keys.map(key => workflow.inspect(key)));
    expect(graphInspectSpy).toHaveBeenCalledTimes(1);
    for (const state of first) {
      expect(state).toMatchObject({
        status: 'enabled',
        dependencies: 'passed',
        restartRequired: false,
      });
    }

    // Immediate follow-up inspect() batch and checkDependencies() reuse the same cached graph result.
    const second = await Promise.all(keys.map(key => workflow.inspect(key)));
    expect(await workflow.checkDependencies()).toEqual({ status: 'passed' });
    expect(graphInspectSpy).toHaveBeenCalledTimes(1);
    expect(second.every(state => state.status === 'enabled' && state.dependencies === 'passed')).toBe(true);

    // Mutating zhin.config.yml advances projectRevision and triggers a fresh graph check (still coalesced to 1).
    await writeFile(configPath, buildYamlConfig(keys, { 'plugin-01': { label: 'updated' } }));
    const afterEdit = await Promise.all(keys.map(key => workflow.inspect(key)));
    expect(graphInspectSpy).toHaveBeenCalledTimes(2);
    expect(afterEdit.find(s => s.instanceKey === 'plugin-01')).toMatchObject({
      dependencies: 'passed',
      restartRequired: true,
    });

    // Explicit cache invalidation also forces a fresh graph check.
    workflow.invalidateCaches();
    await workflow.checkDependencies();
    expect(graphInspectSpy).toHaveBeenCalledTimes(3);
  });

  it('coalesces failed dependency graph checks across concurrent inspect() calls', async () => {
    const { configPath, keys, workflow } = await createMultiPluginProject(6);
    // Declare an uninstalled plugin in zhin.config.yml so the project dependency graph fails.
    await writeFile(configPath, `${buildYamlConfig(keys).replace('plugins:\n', 'plugins:\n  ghost: ghost\n')}`);
    workflow.invalidateCaches();
    const graphInspectSpy = vi.spyOn(ProjectGraphService.prototype, 'inspect');

    const results = await Promise.all(keys.map(key => workflow.inspect(key)));
    expect(graphInspectSpy).toHaveBeenCalledTimes(1);
    for (const state of results) {
      expect(state.dependencies).toBe('failed');
      expect(state.status).toBe('degraded');
      expect(state.issues.length).toBeGreaterThan(0);
    }
  });
});
