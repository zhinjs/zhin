import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sandboxSeedConfig } from 'create-zhin-app/wizard';
import { PluginDeclarationError, PluginManagementWorkflow } from '../../src/plugin-management/workflow.js';
import { PluginNotInstalledError } from '../../src/plugin-management/not-installed.js';
import { installSavesExact, isRegistryPackageRequest, projectPinsExactZhinVersions } from '../../src/plugin-management/exact-pins.js';

const manifest = { protocol: 1, type: 'plugin', entry: './plugin.js', platformFeatures: false, features: [], plugins: [] };
const ADAPTER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['endpoints'],
  properties: {
    commandPrefix: { type: 'string', default: '' },
    endpoints: { type: 'array', items: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } } },
  },
};
const DEFAULTED_SCHEMA = { type: 'object', properties: { label: { type: 'string', default: 'daily' } } };

let root: string;
const schemas = new Map<string, unknown>();

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'zhin-workflow-declare-')));
  schemas.clear();
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'bot', version: '1.0.0', zhin: manifest, dependencies: {} }));
  await writeFile(join(root, 'plugin.js'), 'export default {};');
  await writeFile(join(root, 'zhin.config.json'), JSON.stringify({ configVersion: 2, plugins: {} }));
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const readConfig = async () => JSON.parse(await readFile(join(root, 'zhin.config.json'), 'utf8')) as Record<string, any>;
const readProject = async () => JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as Record<string, any>;

/** Fake `pnpm add`: records the dependency and writes a plugin package with its schema. */
async function packageManager(args: readonly string[], projectRoot: string) {
  const request = args.at(-1)!;
  const at = request.indexOf('@', request.startsWith('@') ? 1 : 0);
  const name = at < 0 ? request : request.slice(0, at);
  const directory = join(projectRoot, 'node_modules', ...name.split('/'));
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'package.json'), JSON.stringify({ name, version: '1.0.0', zhin: manifest }));
  await writeFile(join(directory, 'plugin.js'), 'export default {};');
  const schema = schemas.get(name);
  if (schema) await writeFile(join(directory, 'schema.json'), JSON.stringify(schema));
  const project = await readProject();
  project.dependencies[name] = '1.0.0';
  await writeFile(join(projectRoot, 'package.json'), JSON.stringify(project));
}

const workflow = () => new PluginManagementWorkflow(root, { installDependencies: packageManager });

describe('installing with enable: declaration follows the plugin schema', () => {
  it('declares a plugin whose schema is satisfied by its defaults', async () => {
    schemas.set('reminder', DEFAULTED_SCHEMA);
    const result = await workflow().install('reminder');
    expect(result.needsConfiguration).toBeUndefined();
    // #1250 第 39 批：no running instance was observed, so publication is unknown; the change still needs a start.
    expect(result.state).toMatchObject({ installed: true, declared: true, status: 'unknown', restartRequired: false });
    expect(result.restartRequired).toBe(true);
    const config = await readConfig();
    expect(config.plugins).toEqual({ reminder: 'reminder' });
    // Defaults stay in the package schema; the file gets the empty section the Runtime completes.
    expect(config.reminder).toEqual({});
  });

  it('auto-enables @zhin.js/adapter-sandbox with the scaffold seed (commandPrefix "/" for /hello) on install', async () => {
    schemas.set('@zhin.js/adapter-sandbox', ADAPTER_SCHEMA);
    const result = await workflow().install('@zhin.js/adapter-sandbox');
    expect(result.needsConfiguration).toBeUndefined();
    expect(result.restartRequired).toBe(true);
    expect(result.state).toMatchObject({ installed: true, plugin: true, declared: true });
    const config = await readConfig();
    expect(config.plugins).toEqual({ sandbox: '@zhin.js/adapter-sandbox' });
    // Same seed as create-zhin-app: without commandPrefix the documented `/hello` is not_addressed / no_command.
    expect(config.sandbox).toEqual({ commandPrefix: '/', endpoints: [{ id: 'sandbox-bot', owner: 'sandbox-user' }] });
    expect(config.sandbox).toEqual(sandboxSeedConfig());
  });

  it('installs but leaves undeclared a plugin whose schema requires fields without defaults', async () => {
    schemas.set('@zhin.js/adapter-telegram', ADAPTER_SCHEMA);
    const before = await readFile(join(root, 'zhin.config.json'), 'utf8');
    const result = await workflow().install('@zhin.js/adapter-telegram');
    expect(result.needsConfiguration).toEqual({ name: '@zhin.js/adapter-telegram', instanceKey: 'telegram', missing: ['endpoints'], missingEnv: [] });
    expect(result.restartRequired).toBe(false);
    expect(result.state).toMatchObject({ installed: true, plugin: true, declared: false, status: 'installed' });
    expect((await readProject()).dependencies['@zhin.js/adapter-telegram']).toBe('1.0.0');
    expect(await readFile(join(root, 'zhin.config.json'), 'utf8')).toBe(before);
  });

  it('treats defaults referencing missing environment variables as incomplete configuration', async () => {
    schemas.set('reminder', { type: 'object', properties: { token: { type: 'string', default: '${ZHIN_DECLARE_TEST_UNDEFINED}' } } });
    const result = await workflow().install('reminder');
    expect(result.needsConfiguration).toEqual({ name: 'reminder', instanceKey: 'reminder', missing: [], missingEnv: ['ZHIN_DECLARE_TEST_UNDEFINED'] });
    expect((await readConfig()).plugins).toEqual({});
  });
});

describe('installing @zhin.js/agent turns AI on', () => {
  const calls: (readonly string[])[] = [];
  /** Fake `pnpm add` of plain and Feature packages: several at once, the agent with its real manifest type. */
  const addPackages = async (args: readonly string[], projectRoot: string) => {
    calls.push(args);
    for (const request of args.slice(1).filter(arg => !arg.startsWith('-'))) {
      const at = request.indexOf('@', 1);
      const name = at < 0 ? request : request.slice(0, at);
      const directory = join(projectRoot, 'node_modules', ...name.split('/'));
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, 'package.json'), JSON.stringify({ name, version: '1.0.0', ...(name === '@zhin.js/agent'
        ? { zhin: { protocol: 1, type: 'feature', engine: '^1.0.0', featureApi: '1.0.0', providers: { agent: { entry: './lib/provider.js' } } } } : {}) }));
      const project = await readProject();
      project.dependencies[name] = at < 0 ? '1.0.0' : request.slice(at + 1);
      await writeFile(join(projectRoot, 'package.json'), JSON.stringify(project));
    }
  };
  const agentWorkflow = () => new PluginManagementWorkflow(root, { installDependencies: addPackages });
  const added = () => calls.flatMap(args => args.slice(1)).map(spec => spec.slice(0, spec.indexOf('@', 1) < 0 ? undefined : spec.indexOf('@', 1)));
  beforeEach(() => { calls.length = 0; });

  it('installs the AI stack in one step, declares its Features and writes the ai section, no plugin instance', async () => {
    const result = await agentWorkflow().install('@zhin.js/agent');
    expect(calls).toHaveLength(1);
    expect(added().sort()).toEqual(['@zhin.js/agent', '@zhin.js/tool', 'ai', 'zod']);
    expect((await readProject()).zhin.features).toEqual([
      { package: '@zhin.js/tool', api: expect.any(String) },
      { package: '@zhin.js/agent', feature: 'prompt-section', api: expect.any(String) },
    ]);
    const config = await readConfig();
    expect(config.plugins).toEqual({});
    expect(config.ai).toMatchObject({ sessions: { useDatabase: true }, agent: { execSecurity: 'deny' } });
    // The project keeps its default database (`.zhin/data.sqlite`); another file would hide its data.
    expect(config.database).toBeUndefined();
    expect(result).toMatchObject({ restartRequired: true, state: { installed: true, status: 'installed', issues: [] } });
  });

  it('keeps an existing ai section and only lifts enabled: false', async () => {
    await writeFile(join(root, 'zhin.config.json'), JSON.stringify({ configVersion: 2, plugins: {}, ai: { enabled: false, agent: { execSecurity: 'allowlist' } } }));
    await agentWorkflow().install('@zhin.js/agent');
    expect((await readConfig()).ai).toEqual({ enabled: true, agent: { execSecurity: 'allowlist' } });
    expect(added()).not.toContain('@modelcontextprotocol/sdk');
  });

  it('a second install changes nothing, and an exact version is installed as asked', async () => {
    await agentWorkflow().install('@zhin.js/agent');
    const project = await readProject(), config = await readConfig();
    calls.length = 0;
    await agentWorkflow().install('@zhin.js/agent');
    expect(calls).toEqual([]);
    expect(await readProject()).toEqual(project);
    expect(await readConfig()).toEqual(config);
    await agentWorkflow().install('@zhin.js/agent@1.2.3');
    expect(calls).toEqual([['add', '@zhin.js/agent@1.2.3']]);
  });

  it('--no-enable only installs the dependency', async () => {
    const result = await agentWorkflow().install('@zhin.js/agent', undefined, undefined, { enable: false });
    expect(result.state).toMatchObject({ installed: true, declared: false });
    expect(calls).toEqual([['add', '@zhin.js/agent']]);
    expect((await readConfig()).ai).toBeUndefined();
    expect((await readProject()).zhin.features).toEqual([]);
  });

  it('pins the exact versions of Zhin packages when the project does', async () => {
    const project = await readProject();
    await writeFile(join(root, 'package.json'), JSON.stringify({ ...project, dependencies: { 'zhin.js': '1.0.0' } }));
    await agentWorkflow().install('@zhin.js/agent');
    expect(calls[0]).toContain('--save-exact');
    // pnpm writes a requested range as asked, whatever --save-exact says.
    for (const name of ['@zhin.js/agent', '@zhin.js/tool']) expect(calls[0]!.find(spec => spec.startsWith(`${name}@`))).toMatch(/@\d+\.\d+\.\d+/u);
    expect(projectPinsExactZhinVersions(await readProject())).toBe(true);
  });

  it('installs the MCP SDK when the kept ai section uses MCP servers', async () => {
    const mcpServers = [{ name: 'files', transport: 'stdio', command: 'x' }];
    await writeFile(join(root, 'zhin.config.json'), JSON.stringify({ configVersion: 2, plugins: {}, ai: { enabled: false, mcpServers } }));
    await agentWorkflow().install('@zhin.js/agent');
    expect(added()).toContain('@modelcontextprotocol/sdk');
    expect((await readConfig()).ai).toEqual({ enabled: true, mcpServers });
  });

  it('moves an agent kept in devDependencies to dependencies', async () => {
    const project = await readProject();
    await writeFile(join(root, 'package.json'), JSON.stringify({ ...project, devDependencies: { '@zhin.js/agent': '^1.0.0' } }));
    await agentWorkflow().install('@zhin.js/agent');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('--save-prod');
  });

  it('removes and adds it again where the package manager leaves it in devDependencies (yarn, bun)', async () => {
    const project = await readProject();
    await writeFile(join(root, 'package.json'), JSON.stringify({ ...project, devDependencies: { '@zhin.js/agent': '^1.0.0' } }));
    const inPlace = async (args: readonly string[], projectRoot: string) => {
      const before = await readProject();
      if (args[0] === 'remove') {
        calls.push(args);
        for (const name of args.slice(1)) delete before.devDependencies[name];
        await writeFile(join(projectRoot, 'package.json'), JSON.stringify(before));
        return;
      }
      await addPackages(args, projectRoot);
      const after = await readProject();
      for (const name of Object.keys(before.devDependencies)) delete after.dependencies[name];
      await writeFile(join(projectRoot, 'package.json'), JSON.stringify(after));
    };
    await new PluginManagementWorkflow(root, { installDependencies: inPlace }).install('@zhin.js/agent');
    expect(calls.map(args => args[0])).toEqual(['add', 'remove', 'add']);
    expect(calls[1]).toEqual(['remove', '@zhin.js/agent']);
    const result = await readProject();
    expect(result.dependencies['@zhin.js/agent']).toBeDefined();
    expect(result.devDependencies).toEqual({});
  });

  it('refuses an ai section that is not an object before installing anything', async () => {
    await writeFile(join(root, 'zhin.config.json'), JSON.stringify({ configVersion: 2, plugins: {}, ai: true }));
    await expect(agentWorkflow().install('@zhin.js/agent')).rejects.toThrow('ai 段必须是对象');
    expect(calls).toEqual([]);
  });
});

describe('declare: an installed plugin with its first configuration', () => {
  beforeEach(async () => {
    schemas.set('@zhin.js/adapter-telegram', ADAPTER_SCHEMA);
    await workflow().install('@zhin.js/adapter-telegram');
  });

  it('declares the instance and writes its validated section atomically', async () => {
    const result = await workflow().declare('@zhin.js/adapter-telegram', { endpoints: [{ id: 'e2e' }] });
    expect(result).toMatchObject({ packageName: '@zhin.js/adapter-telegram', instanceKey: 'telegram', state: { declared: true } });
    expect(await readConfig()).toEqual({ configVersion: 2, plugins: { telegram: '@zhin.js/adapter-telegram' }, telegram: { endpoints: [{ id: 'e2e' }] } });
  });

  it('accepts an explicit instance key', async () => {
    await workflow().declare('@zhin.js/adapter-telegram', { endpoints: [] }, { instanceKey: 'telegram-2' });
    expect((await readConfig()).plugins).toEqual({ 'telegram-2': '@zhin.js/adapter-telegram' });
  });

  it('refuses an invalid explicit configuration without writing anything', async () => {
    const before = await readFile(join(root, 'zhin.config.json'), 'utf8');
    for (const config of [{}, { endpoints: [{}] }, { endpoints: 'x' }, { unknown: true, endpoints: [] }]) {
      const refused = await workflow().declare('@zhin.js/adapter-telegram', config).then(() => undefined, (error: unknown) => error);
      expect(refused, JSON.stringify(config)).toBeInstanceOf(Error);
      expect((refused as Error & { cause?: unknown }).cause).toBeInstanceOf(PluginDeclarationError);
    }
    await expect(workflow().planDeclaration('@zhin.js/adapter-telegram', {})).rejects.toMatchObject({ errors: [{ path: '$.endpoints' }] });
    expect(await readFile(join(root, 'zhin.config.json'), 'utf8')).toBe(before);
  });

  it('refuses declared, reserved, versioned and uninstalled targets', async () => {
    await workflow().declare('@zhin.js/adapter-telegram', { endpoints: [] });
    await expect(workflow().planDeclaration('@zhin.js/adapter-telegram', { endpoints: [] })).rejects.toThrow('已声明');
    await expect(workflow().planDeclaration('@zhin.js/adapter-telegram', { endpoints: [] }, { instanceKey: 'http' })).rejects.toThrow('保留配置键');
    await expect(workflow().planDeclaration('@zhin.js/adapter-telegram@1.0.0', { endpoints: [] }, { instanceKey: 'other' })).rejects.toThrow('不能指定版本');
    await expect(workflow().planDeclaration('zhin-plugin-missing', {})).rejects.toThrow('生产依赖');
    await expect(workflow().planDeclaration('@zhin.js/adapter-telegram', [] as unknown, { instanceKey: 'other' })).rejects.toThrow('config 必须是对象');
  });

  it('checks the expected configuration revision', async () => {
    await expect(workflow().declare('@zhin.js/adapter-telegram', { endpoints: [] }, { expectedRevision: '0'.repeat(64) })).rejects.toThrow('已被其他会话修改');
    expect((await readConfig()).plugins).toEqual({});
  });
});

describe('vendored private packages (zhin vendor)', () => {
  it('installs a package listed in vendor/zhin-vendor.json from its tarball instead of the registry', async () => {
    await mkdir(join(root, 'vendor'), { recursive: true });
    await writeFile(join(root, 'vendor', 'zhin-vendor.json'), JSON.stringify({
      version: 1,
      scopes: ['@icqqjs'],
      packages: [{ name: '@icqqjs/icqq', version: '1.13.8', file: 'vendor/icqqjs-icqq-1.13.8.tgz', integrity: 'sha512-x', range: 'latest', direct: true }],
    }));
    const calls: (readonly string[])[] = [];
    const run = new PluginManagementWorkflow(root, { installDependencies: async (args, projectRoot) => { calls.push(args); await packageManager(args, projectRoot); } });
    await run.install('@icqqjs/icqq', undefined, undefined, { enable: false });
    await run.install('lodash', undefined, undefined, { enable: false });
    // A version the tarball does not match still asks the registry.
    await run.install('@icqqjs/icqq@2.0.0', undefined, undefined, { enable: false });
    expect(calls).toEqual([
      ['add', '@icqqjs/icqq@file:vendor/icqqjs-icqq-1.13.8.tgz'],
      ['add', 'lodash'],
      ['add', '@icqqjs/icqq@2.0.0'],
    ]);
  });
});

describe('Feature packages', () => {
  const featureManager = async (args: readonly string[], projectRoot: string) => {
    await packageManager(args, projectRoot);
    await writeFile(join(projectRoot, 'node_modules/feature-pkg/package.json'), JSON.stringify({
      name: 'feature-pkg', version: '1.0.0', zhin: { protocol: 1, type: 'feature', entry: './feature.js', engine: '^1.0.0', featureApi: '1.0.0' },
    }));
    await writeFile(join(projectRoot, 'node_modules/feature-pkg/feature.js'), 'export default {};');
  };

  it('installs one as a dependency without declaring it', async () => {
    const run = new PluginManagementWorkflow(root, { installDependencies: featureManager });
    for (const enable of [false, true]) {
      const { state } = await run.install('feature-pkg', undefined, undefined, { enable });
      expect(state).toMatchObject({ installed: true, plugin: false, declared: false, status: 'installed', issues: [] });
    }
    expect((await readConfig()).plugins).toEqual({});
  });

  it('still refuses to declare one as a plugin, and reports a declared one', async () => {
    const run = new PluginManagementWorkflow(root, { installDependencies: featureManager });
    await run.install('feature-pkg');
    await expect(run.declare('feature-pkg')).rejects.toThrow('is a Feature package, not a Plugin');
    await writeFile(join(root, 'zhin.config.json'), JSON.stringify({ configVersion: 2, plugins: { sample: 'feature-pkg' }, sample: {} }));
    expect(await run.inspect('sample')).toMatchObject({ status: 'degraded', issues: ['feature-pkg is a Feature package, not a Plugin'] });
  });
});

describe('exact version pins follow the project (#1250)', () => {
  it('passes --save-exact to the package manager when every zhin dependency is exact', async () => {
    const project = await readProject();
    project.dependencies = { 'zhin.js': '1.5.0', '@zhin.js/adapter-sandbox': '1.2.3', lodash: '^4.17.0' };
    await writeFile(join(root, 'package.json'), JSON.stringify(project));
    const calls: (readonly string[])[] = [];
    await new PluginManagementWorkflow(root, { installDependencies: async (args, projectRoot) => { calls.push(args); await packageManager(args, projectRoot); } })
      .install('reminder', undefined, undefined, { enable: false });
    expect(calls).toEqual([['add', '--save-exact', 'reminder']]);
  });

  it('keeps the default when a zhin dependency is a range, or the source is not the registry', async () => {
    const project = await readProject();
    project.dependencies = { 'zhin.js': '^1.5.0' };
    await writeFile(join(root, 'package.json'), JSON.stringify(project));
    const calls: (readonly string[])[] = [];
    await new PluginManagementWorkflow(root, { installDependencies: async (args, projectRoot) => { calls.push(args); await packageManager(args, projectRoot); } })
      .install('reminder', undefined, undefined, { enable: false });
    expect(calls).toEqual([['add', 'reminder']]);
  });

  it('decides from zhin.js / @zhin.js/* registry specs only', () => {
    expect(projectPinsExactZhinVersions({ dependencies: { 'zhin.js': '1.5.0' }, devDependencies: { '@zhin.js/cli': '1.6.0-beta.1' } })).toBe(true);
    expect(projectPinsExactZhinVersions({ dependencies: { 'zhin.js': '1.5.0' }, devDependencies: { '@zhin.js/cli': '~1.6.0' } })).toBe(false);
    expect(projectPinsExactZhinVersions({ dependencies: { 'zhin.js': '1.5.0', '@zhin.js/x': '>=1.0.0' } })).toBe(false);
    expect(projectPinsExactZhinVersions({ dependencies: { 'zhin.js': '1.x' } })).toBe(false);
    expect(projectPinsExactZhinVersions({ dependencies: { 'zhin.js': '*' } })).toBe(false);
    // Protocols and tags say nothing about the style; nothing left means no pin.
    expect(projectPinsExactZhinVersions({ dependencies: { 'zhin.js': 'workspace:*', '@zhin.js/x': '1.0.0' } })).toBe(true);
    expect(projectPinsExactZhinVersions({ dependencies: { 'zhin.js': 'workspace:*', '@zhin.js/x': 'latest', lodash: '4.17.21' } })).toBe(false);
    expect(projectPinsExactZhinVersions({ dependencies: { 'zhin-like': '1.0.0' } })).toBe(false);
    expect(projectPinsExactZhinVersions(undefined)).toBe(false);
    // `=1.5.0` is the same exact pin written with the equals operator.
    expect(projectPinsExactZhinVersions({ dependencies: { 'zhin.js': '=1.5.0', '@zhin.js/cli': '1.6.0' } })).toBe(true);
    expect(projectPinsExactZhinVersions({ dependencies: { 'zhin.js': '=1.x' } })).toBe(false);
    expect(isRegistryPackageRequest('@zhin.js/plugin-nettools@1.2.3')).toBe(true);
    expect(isRegistryPackageRequest('reminder')).toBe(true);
    expect(isRegistryPackageRequest('github:user/repo')).toBe(false);
    expect(isRegistryPackageRequest('./plugins/local')).toBe(false);
    expect(isRegistryPackageRequest('git+https://example.test/x.git')).toBe(false);
  });
});

describe('a range named in the request is kept (#1250)', () => {
  const pinned = { dependencies: { 'zhin.js': '1.5.0' } };
  it('adds --save-exact for a bare name, an exact version or a tag, but not for a range', () => {
    expect(installSavesExact('@zhin.js/plugin-nettools', pinned)).toBe(true);
    expect(installSavesExact('@zhin.js/plugin-nettools@1.2.3', pinned)).toBe(true);
    expect(installSavesExact('@zhin.js/plugin-nettools@latest', pinned)).toBe(true);
    expect(installSavesExact('npm:foo', pinned)).toBe(true);
    expect(installSavesExact('foo@^1.2.0', pinned)).toBe(false);
    expect(installSavesExact('@scope/foo@~1.2', pinned)).toBe(false);
    expect(installSavesExact('foo@>=1.0.0', pinned)).toBe(false);
    expect(installSavesExact('foo@1.x', pinned)).toBe(false);
    expect(installSavesExact('foo', { dependencies: { 'zhin.js': '^1.5.0' } })).toBe(false);
    expect(installSavesExact('github:user/repo', pinned)).toBe(false);
  });

  it('passes the requested range through without --save-exact', async () => {
    const project = await readProject();
    project.dependencies = { 'zhin.js': '1.5.0' };
    await writeFile(join(root, 'package.json'), JSON.stringify(project));
    const calls: (readonly string[])[] = [];
    await new PluginManagementWorkflow(root, { installDependencies: async (args, projectRoot) => { calls.push(args); await packageManager(args, projectRoot); } })
      .install('reminder@^1.0.0', undefined, undefined, { enable: false });
    expect(calls).toEqual([['add', 'reminder@^1.0.0']]);
  });
});

describe('uninstall of a name the project does not have (#1250 uninstall-unknown-package-reports-success)', () => {
  it('is refused before anything is written', async () => {
    const before = [await readFile(join(root, 'package.json'), 'utf8'), await readFile(join(root, 'zhin.config.json'), 'utf8')];
    const refused = workflow().uninstall('nonexistent-pkg-xyz');
    await expect(refused).rejects.toBeInstanceOf(PluginNotInstalledError);
    await expect(refused).rejects.toThrow('nonexistent-pkg-xyz 没有安装');
    expect([await readFile(join(root, 'package.json'), 'utf8'), await readFile(join(root, 'zhin.config.json'), 'utf8')]).toEqual(before);
  });

  it('refuses a package that only resolves from node_modules (a hoisted transitive dependency, #1250 b125)', async () => {
    await mkdir(join(root, 'node_modules', 'lodash'), { recursive: true });
    await writeFile(join(root, 'node_modules', 'lodash', 'package.json'), JSON.stringify({ name: 'lodash', version: '4.17.21' }));
    const calls: (readonly string[])[] = [];
    const refused = new PluginManagementWorkflow(root, { installDependencies: async args => { calls.push(args); } }).uninstall('lodash');
    await expect(refused).rejects.toBeInstanceOf(PluginNotInstalledError);
    expect(calls).toEqual([]);
  });

  it('still removes a declared plugin', async () => {
    schemas.set('@acme/plugin-daily', DEFAULTED_SCHEMA);
    await workflow().install('@acme/plugin-daily');
    expect((await readConfig()).plugins).toHaveProperty('daily');
    await workflow().uninstall('@acme/plugin-daily', undefined, undefined, { removeDependency: false });
    expect((await readConfig()).plugins).not.toHaveProperty('daily');
  });
});
