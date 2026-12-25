import { EventEmitter } from 'node:events';
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEPENDENCY_TRANSACTION_BUSY_MESSAGE, DEPENDENCY_TRANSACTION_LOCK_FILE, saveProjectFile, type ConsolePrincipal } from '@zhin.js/http';
import type { GatewayPackageEvent } from '@zhin.js/console';
import {
  GatewayError,
  GatewayPackageService,
  installedPackageKind,
  type GatewayPackageManager,
  type PackageTransactionInstance,
  type PackageWorkflowPort,
} from '../../src/packages/index.js';
import { PluginManagementWorkflow } from '../../src/plugin-management/workflow.js';
import { InstanceStartError, InstanceSupervisor, type InstanceFailure, type InstancePluginApplyResult, type InstanceState, type InstanceStatus } from '../../src/supervisor/instance-supervisor.js';
import { testUser } from '../utils/console-users.js';

const LOCK = 'lockfileVersion: 9.0\n';
let root: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'zhin-gateway-packages-')));
  const manifest = { protocol: 1, type: 'plugin', entry: './plugin.js', platformFeatures: false };
  await writeFile(join(root, 'package.json'), `${JSON.stringify({ name: 'bot', version: '1.0.0', zhin: manifest, dependencies: { zod: '^3.0.0' } }, null, 2)}\n`);
  await writeFile(join(root, 'plugin.js'), 'export default {};');
  await writeFile(join(root, 'zhin.config.json'), JSON.stringify({ configVersion: 2, plugins: {} }));
  await writeFile(join(root, 'pnpm-lock.yaml'), LOCK);
  await installModule('zod', '3.0.0');
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const exists = (path: string) => access(path).then(() => true, () => false);
const readJson = async (path: string) => JSON.parse(await readFile(path, 'utf8')) as Record<string, any>;
const owner = testUser('owner');
const admin = testUser('admin');

async function installModule(name: string, version: string) {
  const directory = join(root, 'node_modules', ...name.split('/'));
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'package.json'), JSON.stringify({ name, version }));
}

/** A Plugin package with an optional `schema.json`. */
async function installPlugin(name: string, version: string, schema?: unknown) {
  const directory = join(root, 'node_modules', ...name.split('/'));
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'package.json'), JSON.stringify({ name, version, zhin: { protocol: 1, type: 'plugin', entry: './plugin.js', platformFeatures: false } }));
  await writeFile(join(directory, 'plugin.js'), 'export default {};');
  if (schema) await writeFile(join(directory, 'schema.json'), JSON.stringify(schema));
}

function nameOf(spec: string) {
  const at = spec.indexOf('@', spec.startsWith('@') ? 1 : 0);
  return at < 0 ? spec : spec.slice(0, at);
}

/**
 * Fake package manager acting on package.json, the lockfile and node_modules:
 * `add` / `remove` edit all three, `install` syncs node_modules to package.json, `update` bumps.
 */
function fakePackageManager(options: { fail?: (args: readonly string[]) => boolean; calls?: string[][]; plugins?: Readonly<Record<string, unknown>> } = {}): GatewayPackageManager {
  return async (args, projectRoot, output) => {
    options.calls?.push([...args]);
    output('stdout', `$ pnpm ${args.join(' ')}\n`);
    if (options.fail?.(args)) { output('stderr', 'ERR_PNPM_FAKE\n'); throw new Error(`fake pnpm ${args[0]} failed`); }
    const [command, ...rest] = args;
    const specs = rest.filter(arg => !arg.startsWith('-'));
    const manifestPath = join(projectRoot, 'package.json');
    const manifest = await readJson(manifestPath);
    manifest.dependencies ??= {};
    if (command === 'add') {
      for (const spec of specs) {
        const name = nameOf(spec);
        const version = spec.slice(name.length + 1).replace(/^[\^~]/u, '') || '1.0.0';
        manifest.dependencies[name] = `^${version}`;
        if (options.plugins && Object.hasOwn(options.plugins, name)) await installPlugin(name, version, options.plugins[name]);
        else await installModule(name, version);
      }
    } else if (command === 'remove') {
      for (const name of specs) {
        delete manifest.dependencies[name];
        await rm(join(projectRoot, 'node_modules', ...name.split('/')), { recursive: true, force: true });
      }
    } else if (command === 'update') {
      for (const name of specs.length ? specs : Object.keys(manifest.dependencies)) await installModule(name, '9.9.9');
    } else if (command === 'install') {
      const modules = await readdir(join(projectRoot, 'node_modules')).catch(() => [] as string[]);
      for (const name of modules) if (!manifest.dependencies[name]) await rm(join(projectRoot, 'node_modules', name), { recursive: true, force: true });
      for (const [name, range] of Object.entries(manifest.dependencies as Record<string, string>)) {
        if (!await exists(join(projectRoot, 'node_modules', name))) await installModule(name, range.replace(/^[\^~]/u, ''));
      }
      return;
    }
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    await writeFile(join(projectRoot, 'pnpm-lock.yaml'), `${LOCK}# ${args.join(' ')}\n`, { flag: 'a' });
  };
}

type StartBehaviour = 'ready' | 'fail' | 'hang' | 'crash-after-ready';

/** Scriptable stand-in for `InstanceSupervisor`. */
class FakeInstance extends EventEmitter implements PackageTransactionInstance {
  state: InstanceState;
  readonly starts: StartBehaviour[] = [];
  readonly calls: string[] = [];
  constructor(initial: InstanceState, readonly behaviour: (attempt: number) => StartBehaviour = () => 'ready') {
    super();
    this.state = initial;
  }
  // An earlier run's output: rollback tails must not include it.
  readonly lines: { seq: number; time: number; stream: 'stdout' | 'stderr'; line: string }[] = [{ seq: 1, time: 0, stream: 'stdout', line: 'previous run' }];
  readonly logs = { tail: (limit = 1000) => this.lines.slice(-limit) };
  print(line: string): void { this.lines.push({ seq: this.lines.length + 1, time: 0, stream: 'stderr', line }); }
  status(): InstanceStatus { return { state: this.state, lastExitCode: null, lastExitSignal: null, recentRestarts: 0 }; }
  async stop(): Promise<void> { this.calls.push('stop'); this.state = 'stopped'; }
  async start(): Promise<void> {
    const behaviour = this.behaviour(this.starts.length);
    this.starts.push(behaviour);
    this.calls.push('start');
    this.state = 'starting';
    if (behaviour === 'hang') { this.print('Error: cannot load plugin'); return new Promise(() => undefined); }
    if (behaviour !== 'ready') this.print('boom from instance');
    if (behaviour === 'fail') {
      this.state = 'backoff';
      throw new InstanceStartError(failure('Instance exited unexpectedly (code 1)'));
    }
    this.state = 'running';
    if (behaviour === 'crash-after-ready') {
      setTimeout(() => { this.state = 'crashed'; this.emit('failure', failure('restart storm')); }, 5);
    }
  }
}

/** A {@link FakeInstance} that applies plugin enable / disable in place (zhinjs/zhin#1250). */
class HotInstance extends FakeInstance {
  readonly supportsPluginApply = true;
  readonly applies: { instanceKey: string; enabled: boolean; revision: string }[] = [];
  startedAt: number | undefined;
  constructor(initial: InstanceState, readonly answer: (request: { instanceKey: string; enabled: boolean; revision: string }) => InstancePluginApplyResult | Promise<InstancePluginApplyResult> = () => ({ outcome: 'applied', generation: 2 }),
    behaviour?: (attempt: number) => StartBehaviour) {
    super(initial, behaviour);
  }
  override status(): InstanceStatus { return { ...super.status(), ...(this.startedAt !== undefined ? { startedAt: this.startedAt } : {}) }; }
  async applyPlugin(request: { instanceKey: string; enabled: boolean; revision: string }): Promise<InstancePluginApplyResult> {
    this.calls.push('apply');
    this.applies.push(request);
    return this.answer(request);
  }
}

function failure(message: string): InstanceFailure {
  return { reason: 'exit', message, at: 0, exitCode: 1, signal: null, logTail: ['boom from instance'] };
}

function service(options: { restartCrashed?: boolean; instance?: PackageTransactionInstance; pm?: GatewayPackageManager; workflow?: PackageWorkflowPort; hasOwner?: () => boolean } = {}) {
  const pm = options.pm ?? fakePackageManager();
  return new GatewayPackageService({
    projectRoot: root,
    packageManager: pm,
    ...(options.workflow ? { workflow: options.workflow } : {}),
    ...(options.instance ? { instance: options.instance } : {}),
    ...(options.restartCrashed ? { restartCrashed: true } : {}),
    hasOwner: options.hasOwner ?? (() => true),
    readyTimeoutMs: 200,
    stableMs: 30,
  });
}

describe('GatewayPackageService transactions', () => {
  it('stops the instance, installs through the workflow, starts it again and streams progress', async () => {
    const calls: string[][] = [];
    const instance = new FakeInstance('running');
    const packages = service({ instance, pm: fakePackageManager({ calls }) });
    const events: GatewayPackageEvent[] = [];
    for await (const event of packages.stream('install', ['pg@^8.0.0'], { principal: owner })) events.push(event);
    const result = (events.at(-1) as Extract<GatewayPackageEvent, { type: 'result' }>).result;
    expect(result).toMatchObject({ ok: true, status: 'succeeded', operation: 'install', instance: { before: 'running', after: 'running' } });
    expect(result.packages).toEqual([{ name: 'pg', version: '^8.0.0', spec: 'pg@^8.0.0', source: 'database-driver' }]);
    expect(calls).toEqual([['add', 'pg@^8.0.0']]);
    expect(instance.calls).toEqual(['stop', 'start']);
    expect(events.filter(event => event.type === 'phase').map(event => (event as { phase: string }).phase))
      .toEqual(['snapshot', 'stop-instance', 'package-manager', 'start-instance', 'done']);
    expect(events).toContainEqual(expect.objectContaining({ type: 'output', stream: 'stdout', chunk: '$ pnpm add pg@^8.0.0\n' }));
    expect((await readJson(join(root, 'package.json'))).dependencies.pg).toBe('^8.0.0');
    expect(await exists(join(root, '.zhin/gateway-packages.lock'))).toBe(false);
  });

  it('refreshes settings before each transaction and reads the ready timeout at start', async () => {
    const instance = new FakeInstance('running');
    let readyTimeoutMs = 200;
    const order: string[] = [];
    const packages = new GatewayPackageService({
      projectRoot: root,
      packageManager: fakePackageManager(),
      instance,
      hasOwner: () => true,
      readyTimeoutMs: () => { order.push(`read:${readyTimeoutMs}`); return readyTimeoutMs; },
      beforeTransaction: async () => { order.push('refresh'); readyTimeoutMs = 250; },
      stableMs: 30,
    });
    expect(await packages.install(['pg'], { principal: owner })).toMatchObject({ ok: true });
    expect(order).toEqual(['refresh', 'read:250']);
  });

  it('starts a crashed instance again only when it was waiting for a change', async () => {
    const waiting = new FakeInstance('crashed');
    expect(await service({ instance: waiting, restartCrashed: true }).install(['pg'], { principal: owner }))
      .toMatchObject({ ok: true, instance: { before: 'crashed', after: 'running' } });
    const crashed = new FakeInstance('crashed');
    await service({ instance: crashed }).install(['pg'], { principal: owner });
    expect(crashed.calls).not.toContain('start');
  });

  it('leaves a stopped instance stopped unless asked to start it', async () => {
    const instance = new FakeInstance('stopped');
    const packages = service({ instance });
    expect(await packages.install(['pg'], { principal: owner })).toMatchObject({ ok: true, instance: { before: 'stopped', after: 'stopped' } });
    expect(instance.calls).toEqual([]);
    expect(await packages.install(['zod@^3.1.0'], { principal: owner, startInstance: true })).toMatchObject({ ok: true, instance: { after: 'running' } });
    expect(instance.calls).toEqual(['start']);
  });

  it('rolls back a package-manager failure: files restored, frozen reinstall, instance restarted', async () => {
    const calls: string[][] = [];
    const instance = new FakeInstance('running');
    const packageJson = await readFile(join(root, 'package.json'), 'utf8');
    const pm = fakePackageManager({ calls, fail: args => args.some(arg => arg.startsWith('@zhin.js/agent')) });
    const packages = service({ instance, pm });
    const events: GatewayPackageEvent[] = [];
    const result = await packages.install(['pg', '@zhin.js/agent'], { principal: owner, onEvent: event => events.push(event) });
    expect(result).toMatchObject({ ok: false, status: 'rolledBack', failedPhase: 'package-manager', error: 'fake pnpm add failed', instance: { before: 'running', after: 'running' } });
    expect(result.rollbackError).toBeUndefined();
    expect(calls.map(call => call.join(' '))).toEqual(['add pg@^8.22.0', expect.stringMatching(/^add @zhin\.js\/agent@\S+ /u), 'install --frozen-lockfile']);
    expect(await readFile(join(root, 'package.json'), 'utf8')).toBe(packageJson);
    expect(await readFile(join(root, 'pnpm-lock.yaml'), 'utf8')).toBe(LOCK);
    expect(await exists(join(root, 'node_modules/pg'))).toBe(false);
    expect(await exists(join(root, 'node_modules/zod'))).toBe(true);
    expect(instance.calls).toEqual(['stop', 'start']);
    expect(events.filter(event => event.type === 'phase').map(event => (event as { phase: string }).phase))
      .toEqual(['snapshot', 'stop-instance', 'package-manager', 'rollback', 'restore-files', 'reinstall', 'restart-instance', 'done']);
    expect(events).toContainEqual(expect.objectContaining({ type: 'output', stream: 'stderr', chunk: 'ERR_PNPM_FAKE\n' }));
  });

  it('rolls back a project whose lockfile was already older than its package.json', async () => {
    // `zhin setup --enable-ai --install` declares the dependencies before the gateway installs them.
    const calls: string[][] = [];
    const instance = new FakeInstance('running');
    const fake = fakePackageManager({ calls, fail: args => args[0] === 'add' || args.includes('--frozen-lockfile') });
    const pm: GatewayPackageManager = async (args, projectRoot, output) => {
      if (args.includes('--frozen-lockfile')) output('stdout', ' ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with "frozen-lockfile"\n');
      await fake(args, projectRoot, output);
    };
    const result = await service({ instance, pm }).install(['pg'], { principal: owner });
    expect(result).toMatchObject({ ok: false, status: 'rolledBack', instance: { after: 'running' } });
    expect(result.rollbackError).toBeUndefined();
    expect(calls.map(call => call.join(' '))).toEqual(['add pg@^8.22.0', 'install --frozen-lockfile', 'install --no-frozen-lockfile']);
  });

  it.runIf(process.platform !== 'win32')('reads the output of the real package-manager process', async () => {
    const bin = join(root, 'bin');
    await mkdir(bin);
    await writeFile(join(bin, 'pnpm'), '#!/bin/sh\necho " ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/pg: Not Found - 404"\nexit 1\n', { mode: 0o755 });
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
    try {
      const packages = new GatewayPackageService({ projectRoot: root, hasOwner: () => true });
      expect((await packages.install(['pg'], { principal: owner })).error).toContain('registry 上找不到这个包（404）：pg');
    } finally { vi.unstubAllEnvs(); }
  });

  it('rolls back when the instance never becomes ready after the install', async () => {
    const instance = new FakeInstance('running', attempt => (attempt === 0 ? 'hang' : 'ready'));
    const packages = service({ instance });
    const result = await packages.install(['pg'], { principal: owner });
    expect(result).toMatchObject({ ok: false, status: 'rolledBack', failedPhase: 'start-instance', instance: { after: 'running' } });
    expect(result.error).toContain('did not become ready within 200 ms');
    expect(result.logTail).toEqual(['Error: cannot load plugin']);
    expect((await readJson(join(root, 'package.json'))).dependencies.pg).toBeUndefined();
    expect(instance.calls).toEqual(['stop', 'start', 'stop', 'start']);
  });

  it('rolls back when the instance fails to start or crashes right after ready', async () => {
    for (const behaviour of ['fail', 'crash-after-ready'] as const) {
      const instance = new FakeInstance('running', attempt => (attempt === 0 ? behaviour : 'ready'));
      const result = await service({ instance }).install(['pg'], { principal: owner });
      expect(result, behaviour).toMatchObject({ ok: false, status: 'rolledBack', failedPhase: 'start-instance', logTail: ['boom from instance'] });
      expect((await readJson(join(root, 'package.json'))).dependencies.pg).toBeUndefined();
      expect(instance.state).toBe('running');
    }
  });

  describe('an instance that starts without a failing plugin (ADR 0072)', () => {
    /** Reports `lists[n]` as quarantined after its n-th start; the last one repeats. */
    class QuarantiningInstance extends FakeInstance {
      constructor(readonly before: readonly string[], readonly lists: readonly (readonly string[])[]) { super('running'); }
      override status(): InstanceStatus {
        const keys = this.starts.length === 0 ? this.before : this.lists[Math.min(this.starts.length, this.lists.length) - 1]!;
        return { ...super.status(), quarantined: keys.map(key => ({ instanceKey: key, packageName: key, stage: 'setup', error: 'boom', at: 0 })) };
      }
    }

    it('rolls an install back when it broke a plugin, and brings the instance back', async () => {
      const instance = new QuarantiningInstance([], [['other'], []]);
      const result = await service({ instance }).install(['pg'], { principal: owner });
      expect(result).toMatchObject({ ok: false, status: 'rolledBack', failedPhase: 'start-instance', error: '插件 other 启动失败：boom' });
      expect((await readJson(join(root, 'package.json'))).dependencies.pg).toBeUndefined();
      expect(instance.state).toBe('running');
    });

    it('goes on when the plugin was already broken, unless it is the one being installed', async () => {
      expect(await service({ instance: new QuarantiningInstance(['other'], [['other']]) }).install(['pg'], { principal: owner })).toMatchObject({ ok: true });
      expect(await service({ instance: new QuarantiningInstance(['pg'], [['pg']]) }).install(['pg'], { principal: owner })).toMatchObject({ ok: false, status: 'rolledBack' });
    });
  });

  it('does not blame a stopped instance\'s broken plugin on the operation that starts it (ADR 0072)', async () => {
    const report = (key: string) => [{ instanceKey: key, packageName: key, stage: 'setup', error: 'boom', at: 0 }];
    class StoppedInstance extends FakeInstance {
      constructor(readonly broken: string) { super('stopped'); }
      override status(): InstanceStatus { return { ...super.status(), ...(this.starts.length ? { quarantined: report(this.broken) } : {}) }; }
    }
    expect(await service({ instance: new StoppedInstance('old') }).install(['pg'], { principal: owner, startInstance: true })).toMatchObject({ ok: true });
    expect(await service({ instance: new StoppedInstance('mysql2') }).install(['mysql2'], { principal: owner, startInstance: true })).toMatchObject({ ok: false, status: 'rolledBack' });
  });

  it('names the instance\'s own fatal error in the failure, not only the exit code', async () => {
    // The CLI prints an uncaught startup error as `zhin: <message>` before exiting 1: the Console shows only `error` up front.
    class FatalInstance extends FakeInstance {
      override async start(): Promise<void> {
        if (this.starts.length === 0) {
          this.print('\u001b[31mzhin: Plugin root/ipad-wechat declares metadata.displayName in both manifest and code\u001b[39m');
        }
        return super.start();
      }
    }
    const instance = new FatalInstance('running', attempt => (attempt === 0 ? 'fail' : 'ready'));
    const result = await service({ instance }).install(['pg'], { principal: owner });
    expect(result).toMatchObject({ ok: false, status: 'rolledBack', failedPhase: 'start-instance',
      error: 'Instance exited unexpectedly (code 1): Plugin root/ipad-wechat declares metadata.displayName in both manifest and code' });
    expect(result.logTail).toContain('boom from instance');
  });

  it('does not name the failed start\'s fatal error for a later rollback restart', async () => {
    class FatalOnceInstance extends FakeInstance {
      override async start(): Promise<void> {
        if (this.starts.length === 0) this.print('zhin: first start failed');
        return super.start();
      }
    }
    const instance = new FatalOnceInstance('running', () => 'fail');
    const result = await service({ instance }).install(['pg'], { principal: owner });
    expect(result.error).toBe('Instance exited unexpectedly (code 1): first start failed');
    expect(result.restartError).toBe('Instance exited unexpectedly (code 1)');
  });

  it('reports rollbackFailed with the original error when the rollback cannot complete', async () => {
    const instance = new FakeInstance('running', () => 'fail');
    const pm = fakePackageManager({ fail: args => args[0] === 'install' });
    const result = await service({ instance, pm }).install(['pg'], { principal: owner });
    expect(result).toMatchObject({ ok: false, status: 'rollbackFailed', failedPhase: 'start-instance', error: 'Instance exited unexpectedly (code 1)', rollbackError: 'fake pnpm install failed' });
    // Files are restored even though the reinstall failed.
    expect((await readJson(join(root, 'package.json'))).dependencies.pg).toBeUndefined();
  });

  it('starts the previously running instance even when the rollback reinstall fails (#1250)', async () => {
    // The install fails, then the rollback reinstall fails too (pnpm 11 exit 1): the bot must not stay stopped.
    const instance = new FakeInstance('running');
    const pm = fakePackageManager({ fail: args => args[0] === 'install' || args.some(arg => arg.startsWith('@zhin.js/agent')) });
    const events: GatewayPackageEvent[] = [];
    const result = await service({ instance, pm }).install(['@zhin.js/agent'], { principal: owner, onEvent: event => events.push(event) });
    expect(result).toMatchObject({ ok: false, status: 'rollbackFailed', failedPhase: 'package-manager', rollbackError: 'fake pnpm install failed', instance: { before: 'running', after: 'running' } });
    expect(result.restartError).toBeUndefined();
    expect(instance.calls).toEqual(['stop', 'start']);
    expect(events.filter(event => event.type === 'phase').map(event => (event as { phase: string }).phase))
      .toEqual(['snapshot', 'stop-instance', 'package-manager', 'rollback', 'restore-files', 'reinstall', 'restart-instance', 'done']);
  });

  it('reports a failed restart apart from the rollback error', async () => {
    const instance = new FakeInstance('running', () => 'fail');
    const pm = fakePackageManager({ fail: args => args[0] === 'install' || args.some(arg => arg.startsWith('@zhin.js/agent')) });
    const result = await service({ instance, pm }).install(['@zhin.js/agent'], { principal: owner });
    expect(result).toMatchObject({ status: 'rollbackFailed', rollbackError: 'fake pnpm install failed', restartError: 'Instance exited unexpectedly (code 1)', logTail: ['boom from instance'] });
  });

  describe('pnpm ERR_PNPM_IGNORED_BUILDS (#1250)', () => {
    const IGNORED = ' ERR_PNPM_IGNORED_BUILDS  Ignored build scripts: esbuild@0.25.4, @scope/native@1.0.0.\nRun "pnpm approve-builds" to pick which dependencies should be allowed to run scripts.\n';
    /** pnpm 11: the install completes, then pnpm exits 1 because build scripts were skipped. */
    function ignoringBuilds(options: { linked?: boolean; calls?: string[][] } = {}): GatewayPackageManager {
      const base = fakePackageManager({ calls: options.calls });
      return async (args, projectRoot, output) => {
        await base(args, projectRoot, output);
        if (options.linked !== false) await writeFile(join(projectRoot, 'node_modules', '.modules.yaml'), 'layoutVersion: 5\n');
        output('stdout', IGNORED);
        throw new Error(`pnpm ${args[0]} exited with code 1`);
      };
    }

    it('keeps an install whose dependencies are in place and reports the skipped builds', async () => {
      const calls: string[][] = [];
      const instance = new FakeInstance('running');
      const result = await service({ instance, pm: ignoringBuilds({ calls }) }).install(['pg'], { principal: owner });
      expect(result).toMatchObject({ ok: true, status: 'succeeded', ignoredBuilds: ['esbuild', '@scope/native'], instance: { after: 'running' } });
      expect(calls.map(call => call[0])).toEqual(['add']);
      expect((await readJson(join(root, 'package.json'))).dependencies.pg).toBeDefined();
      expect(instance.calls).toEqual(['stop', 'start']);
    });

    it('still fails when the dependencies are not in place', async () => {
      const instance = new FakeInstance('running');
      const result = await service({ instance, pm: ignoringBuilds({ linked: false }) }).install(['pg'], { principal: owner });
      expect(result).toMatchObject({ ok: false, failedPhase: 'package-manager', error: 'pnpm add exited with code 1' });
      expect(instance.state).toBe('running');
    });

    it('does not treat another exit as ignored builds', async () => {
      const pm: GatewayPackageManager = async (_args, projectRoot, output) => {
        await mkdir(join(projectRoot, 'node_modules'), { recursive: true });
        await writeFile(join(projectRoot, 'node_modules', '.modules.yaml'), '');
        output('stderr', ' ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/nope: Not Found\n');
        throw new Error('pnpm add exited with code 1');
      };
      const result = await service({ pm }).install(['pg'], { principal: owner });
      expect(result).toMatchObject({ ok: false });
      expect(result.ignoredBuilds).toBeUndefined();
      // #1250 install-failure-debug-lines: the registry 404 in the output is the reported reason.
      // `pg` was requested; `nope` is somewhere in its dependency chain.
      expect(result.error).toBe('依赖链里有个包在 registry 上找不到（404）：nope（安装 pg 时）（pnpm add exited with code 1）');
    });

    it('names a registry 404 only for an add, not for the rollback install (#1250 b125)', async () => {
      const calls: string[][] = [];
      const pm: GatewayPackageManager = async (args, _projectRoot, output) => {
        calls.push([...args]);
        output('stderr', ' ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/nope: Not Found - 404\n');
        throw new Error(`pnpm ${args[0]} exited with code 1`);
      };
      const result = await service({ pm }).install(['nope'], { principal: owner });
      expect(calls.map(call => call[0])).toEqual(['add', 'install']);
      expect(result).toMatchObject({ ok: false, status: 'rollbackFailed' });
      expect(result.error).toBe('registry 上找不到这个包（404）：nope；请检查包名拼写，或用 zhin search <关键词> 查找（pnpm add exited with code 1）');
      expect(result.rollbackError).toBe('pnpm install exited with code 1');
    });
  });

  it('restores the root config and lockfile changed by the workflow', async () => {
    const config = await readFile(join(root, 'zhin.config.json'), 'utf8');
    const workflow: PackageWorkflowPort = {
      inspect: async () => ({ declared: false }),
      install: async () => {
        await writeFile(join(root, 'zhin.config.json'), JSON.stringify({ configVersion: 2, plugins: { x: 'x' }, x: {} }));
        await writeFile(join(root, 'bun.lock'), 'new lockfile');
        throw new Error('declaration failed');
      },
      uninstall: async () => undefined,
      update: async () => undefined,
    };
    const result = await service({ workflow }).install(['pg'], { principal: owner });
    expect(result).toMatchObject({ status: 'rolledBack', error: 'declaration failed', instance: { before: 'unmanaged', after: 'unmanaged' } });
    expect(await readFile(join(root, 'zhin.config.json'), 'utf8')).toBe(config);
    expect(await exists(join(root, 'bun.lock'))).toBe(false);
  });

  it('uninstalls and updates through the same transaction', async () => {
    const calls: string[][] = [];
    const instance = new FakeInstance('running');
    const packages = service({ instance, pm: fakePackageManager({ calls }) });
    expect(await packages.uninstall(['zod'], { principal: owner })).toMatchObject({ ok: true });
    expect(await exists(join(root, 'node_modules/zod'))).toBe(false);
    await packages.install(['zod'], { principal: owner });
    expect(await packages.update(['zod'], { principal: owner })).toMatchObject({ ok: true, operation: 'update' });
    expect(await packages.update('all', { principal: owner })).toMatchObject({ ok: true });
    expect(await packages.update(['zod@3.5.0'], { principal: owner })).toMatchObject({ ok: true });
    expect(calls.map(call => call.join(' '))).toEqual(['remove zod', 'add zod', 'update zod', 'update', 'add zod@3.5.0']);
    expect(instance.calls.filter(call => call === 'start')).toHaveLength(5);
  });

  it('reinstalls the current manifests and starts the instance in a fresh process (console#64)', async () => {
    const calls: string[][] = [];
    const stopped = new FakeInstance('stopped');
    const packages = service({ instance: stopped, pm: fakePackageManager({ calls }) });
    const manifest = await readJson(join(root, 'package.json'));
    manifest.dependencies.lodash = '^4.0.0';
    await writeFile(join(root, 'package.json'), JSON.stringify(manifest));
    expect(await packages.reinstall({ principal: owner })).toMatchObject({ ok: true, operation: 'reinstall', instance: { before: 'stopped', after: 'running' } });
    expect(calls).toEqual([['install', '--no-frozen-lockfile']]);
    expect(await exists(join(root, 'node_modules/lodash'))).toBe(true);
    expect(stopped.calls).toEqual(['start']);
    const running = new FakeInstance('running');
    await service({ instance: running }).reinstall({ principal: owner, startInstance: false });
    expect(running.calls).toEqual(['stop']);
    await expect(service().reinstall({ principal: admin })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('rolls a failed reinstall back and brings the previous instance up again', async () => {
    const instance = new FakeInstance('running');
    const calls: string[][] = [];
    const packages = service({ instance, pm: fakePackageManager({ calls, fail: args => args[0] === 'install' }) });
    const result = await packages.reinstall({ principal: owner });
    expect(result).toMatchObject({ ok: false, status: 'rolledBack', operation: 'reinstall', failedPhase: 'package-manager' });
    // Files restored, no frozen reinstall against the old lockfile (it could only fail too).
    expect(calls).toEqual([['install', '--no-frozen-lockfile']]);
    expect(instance.state).toBe('running');
  });

  it('reinstalls the restored lockfile when the reinstall went through but the instance did not start', async () => {
    // First start (after the install) fails, the rollback restart succeeds.
    const instance = new FakeInstance('running', attempt => (attempt === 0 ? 'fail' : 'ready'));
    const calls: string[][] = [];
    await writeFile(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    const packages = service({ instance, pm: fakePackageManager({ calls }) });
    const result = await packages.reinstall({ principal: owner });
    expect(result).toMatchObject({ ok: false, status: 'rolledBack', operation: 'reinstall', failedPhase: 'start-instance' });
    // node_modules follows the restored files again (unfrozen: the restored lockfile may be stale).
    expect(calls).toEqual([['install', '--no-frozen-lockfile'], ['install', '--no-frozen-lockfile']]);
    expect(instance.state).toBe('running');
  });

  it('updates every workspace package (-r) when pnpm-workspace.yaml lists packages (#1250)', async () => {
    const calls: string[][] = [];
    const packages = service({ pm: fakePackageManager({ calls }) });
    // Settings only (no packages): not a multi-package workspace.
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'allowBuilds:\n  esbuild: true\n');
    await packages.update('all', { principal: owner });
    await writeFile(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'plugins/*'\n");
    await packages.update('all', { principal: owner });
    await packages.update(['zod'], { principal: owner });
    expect(calls.map(call => call.join(' '))).toEqual(['update', 'update -r', 'update -r zod']);
    await rm(join(root, 'pnpm-workspace.yaml'), { force: true });
  });

  it('refuses to update a bare name the project does not declare, before touching the instance (#1250)', async () => {
    const calls: string[][] = [];
    const instance = new FakeInstance('running');
    const packages = service({ instance, pm: fakePackageManager({ calls }) });
    await expect(packages.update(['nonexistent-pkg-xyz'], { principal: owner }))
      .rejects.toMatchObject({ code: 'invalid_input', message: expect.stringContaining('zhin install nonexistent-pkg-xyz') });
    await expect(packages.update(['zod', 'nonexistent-pkg-xyz'], { principal: owner })).rejects.toMatchObject({ code: 'invalid_input' });
    expect(calls).toEqual([]);
    expect(instance.calls).toEqual([]);
  });

  it('accepts a bare name declared only by a workspace member (#1250)', async () => {
    const calls: string[][] = [];
    await writeFile(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'plugins/*'\n");
    await mkdir(join(root, 'plugins', 'x'), { recursive: true });
    await writeFile(join(root, 'plugins', 'x', 'package.json'), JSON.stringify({ name: 'x', devDependencies: { 'member-only': '^1.0.0' } }));
    const packages = service({ pm: fakePackageManager({ calls }) });
    expect(await packages.update(['member-only'], { principal: owner })).toMatchObject({ ok: true });
    expect(calls.map(call => call.join(' '))).toEqual(['update -r member-only']);
    await expect(packages.update(['still-unknown'], { principal: owner })).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('finds members of packages/** and below any depth, skipping node_modules and ! exclusions (#1250 review)', async () => {
    const { declaredDependencyNames, workspaceMemberDirs } = await import('../../src/packages/declared.js');
    await writeFile(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/**'\n  - 'apps/*/web'\n  - '!packages/skip'\n");
    const member = async (relative: string, dependency: string) => {
      await mkdir(join(root, ...relative.split('/')), { recursive: true });
      await writeFile(join(root, ...relative.split('/'), 'package.json'), JSON.stringify({ name: relative.replace(/\//gu, '-'), dependencies: { [dependency]: '^1.0.0' } }));
    };
    await member('packages/api', 'api-dep');
    await member('packages/a/b/c/d/e/f/deep', 'deep-dep');
    await member('packages/skip', 'skipped-dep');
    await member('packages/api/node_modules/inner', 'inner-dep');
    await member('apps/site/web', 'web-dep');
    await member('apps/site/other', 'other-dep');
    await member('data/x/y', 'data-dep');
    expect(await workspaceMemberDirs(root)).toEqual(['apps/site/web', 'packages/a/b/c/d/e/f/deep', 'packages/api']);
    const names = await declaredDependencyNames(root);
    for (const name of ['zod', 'api-dep', 'deep-dep', 'web-dep']) expect(names.has(name)).toBe(true);
    for (const name of ['skipped-dep', 'inner-dep', 'other-dep', 'data-dep']) expect(names.has(name)).toBe(false);
    await rm(join(root, 'pnpm-workspace.yaml'), { force: true });
  });

  it('checks the declared names under the transaction lock (#1250 review)', async () => {
    const calls: string[][] = [];
    const instance = new FakeInstance('running');
    await mkdir(join(root, '.zhin'), { recursive: true });
    // Another live process (this one) holds the lock: the check waits for the lock instead of reading early.
    await writeFile(join(root, '.zhin', 'gateway-packages.lock'), JSON.stringify({ pid: process.pid, nonce: 'other' }));
    const packages = service({ instance, pm: fakePackageManager({ calls }) });
    await expect(packages.update(['nonexistent-pkg-xyz'], { principal: owner })).rejects.toMatchObject({ code: 'conflict' });
    await rm(join(root, '.zhin', 'gateway-packages.lock'), { force: true });
    await expect(packages.update(['nonexistent-pkg-xyz'], { principal: owner })).rejects.toMatchObject({ code: 'invalid_input' });
    expect(await exists(join(root, '.zhin', 'gateway-packages.lock'))).toBe(false);
    expect(calls).toEqual([]);
    expect(instance.calls).toEqual([]);
  });

  it('refuses to uninstall a name that is neither a dependency nor a declared plugin, without touching the instance (#1250 uninstall-unknown-package-reports-success)', async () => {
    const calls: string[][] = [];
    const instance = new FakeInstance('running');
    const packages = service({ instance, pm: fakePackageManager({ calls }) });
    const refused = packages.uninstall(['nonexistent-pkg-xyz'], { principal: owner });
    await expect(refused).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(refused).rejects.toThrow('nonexistent-pkg-xyz 没有安装');
    expect(calls).toEqual([]);
    expect(instance.calls).toEqual([]);
    // A dependency of the project still uninstalls.
    expect(await packages.uninstall(['zod'], { principal: owner })).toMatchObject({ ok: true });
  });

  it('refuses a package that only resolves from node_modules, without touching the instance (#1250 b125)', async () => {
    const calls: string[][] = [];
    const instance = new FakeInstance('running');
    // A hoisted transitive dependency: present in node_modules, not in package.json.
    await mkdir(join(root, 'node_modules', 'lodash'), { recursive: true });
    await writeFile(join(root, 'node_modules', 'lodash', 'package.json'), JSON.stringify({ name: 'lodash', version: '4.17.21' }));
    const refused = service({ instance, pm: fakePackageManager({ calls }) }).uninstall(['lodash'], { principal: owner });
    await expect(refused).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(refused).rejects.toThrow('lodash 没有安装');
    expect(calls).toEqual([]);
    expect(instance.calls).toEqual([]);
    await rm(join(root, 'node_modules', 'lodash'), { recursive: true, force: true });
  });

  it('decides with the uninstall plan: the resolved package name and the config section count (#1250 b125)', async () => {
    const seen: unknown[] = [];
    const plan = { packageName: '@acme/plugin-x', declared: false, hasConfig: false };
    const workflow: PackageWorkflowPort = {
      inspect: async () => ({ declared: false, installed: true }),
      planUninstall: async () => plan,
      install: async () => undefined,
      uninstall: async (...args) => { seen.push(args); },
      update: async () => undefined,
    };
    // `installed` alone is not enough.
    await expect(service({ workflow }).uninstall(['x'], { principal: owner })).rejects.toMatchObject({ code: 'invalid_input' });
    // An instanceKey whose resolved package is a dependency (`zod` is one in this project).
    plan.packageName = 'zod';
    await service({ workflow }).uninstall(['x'], { principal: owner });
    plan.packageName = '@acme/plugin-x';
    plan.hasConfig = true;
    await service({ workflow }).uninstall(['x'], { principal: owner });
    expect(seen).toEqual([['x'], ['x']]);
  });

  it('refuses an unknown name through a workflow port that knows nothing about it', async () => {
    const seen: unknown[] = [];
    const workflow: PackageWorkflowPort = {
      inspect: async () => ({ declared: false, installed: false }),
      install: async () => undefined,
      uninstall: async (...args) => { seen.push(args); },
      update: async () => undefined,
    };
    await expect(service({ workflow }).uninstall(['left-pad-nope'], { principal: owner })).rejects.toMatchObject({ code: 'invalid_input' });
    expect(seen).toEqual([]);
    // Declared (by package name or instanceKey) is enough, even when it is not a dependency.
    workflow.inspect = async () => ({ declared: true });
    await service({ workflow }).uninstall(['left-pad-nope'], { principal: owner });
    expect(seen).toEqual([['left-pad-nope']]);
  });

  it('passes removeDependency: false to the workflow on uninstall', async () => {
    const seen: unknown[] = [];
    const workflow: PackageWorkflowPort = {
      inspect: async () => ({ declared: true }),
      install: async () => undefined,
      uninstall: async (...args) => { seen.push(args); },
      update: async () => undefined,
    };
    await service({ workflow }).uninstall(['zod'], { principal: owner, removeDependency: false });
    await service({ workflow }).uninstall(['zod'], { principal: owner });
    expect(seen).toEqual([['zod', undefined, undefined, { removeDependency: false }], ['zod']]);
  });

  it('rejects a concurrent transaction, in process and across processes', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolvePromise => { release = resolvePromise; });
    const pm = fakePackageManager();
    const packages = service({ pm: async (args, projectRoot, output) => { await gate; await pm(args, projectRoot, output); } });
    const first = packages.install(['pg'], { principal: owner });
    await expect(packages.install(['zod'], { principal: owner })).rejects.toMatchObject({ code: 'conflict' });
    await vi.waitFor(() => expect(packages.activeTransaction).toBeDefined());
    // A second service on the same project (another process) sees the lock file.
    await vi.waitFor(async () => expect(await exists(join(root, '.zhin/gateway-packages.lock'))).toBe(true));
    await expect(service().install(['zod'], { principal: owner })).rejects.toBeInstanceOf(GatewayError);
    release();
    expect((await first).ok).toBe(true);
    expect(packages.activeTransaction).toBeUndefined();
    expect((await packages.install(['zod'], { principal: owner })).ok).toBe(true);
  });

  it('refuses a file manager save of a snapshotted file during a transaction, so the rollback never overwrites it (#1496 review)', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolvePromise => { release = resolvePromise; });
    const pm = fakePackageManager({ fail: args => args[0] === 'add' });
    const packages = service({ pm: async (args, projectRoot, output) => { if (args[0] === 'add') await gate; await pm(args, projectRoot, output); } });
    const original = await readFile(join(root, 'package.json'), 'utf8');
    const transaction = packages.install(['pg'], { principal: owner });
    await vi.waitFor(async () => expect(await exists(join(root, DEPENDENCY_TRANSACTION_LOCK_FILE))).toBe(true));
    await expect(saveProjectFile(root, 'package.json', '{"name":"edited"}')).rejects.toThrow(DEPENDENCY_TRANSACTION_BUSY_MESSAGE);
    await expect(saveProjectFile(root, 'zhin.config.json', '{}')).rejects.toThrow(DEPENDENCY_TRANSACTION_BUSY_MESSAGE);
    release();
    expect((await transaction).status).toBe('rolledBack');
    expect(await readFile(join(root, 'package.json'), 'utf8')).toBe(original);
    expect(await exists(join(root, DEPENDENCY_TRANSACTION_LOCK_FILE))).toBe(false);
    // After the transaction the save goes through and releases the lock again.
    await saveProjectFile(root, 'package.json', original.replace('"1.0.0"', '"1.0.1"'));
    expect((await readJson(join(root, 'package.json'))).version).toBe('1.0.1');
    expect(await exists(join(root, DEPENDENCY_TRANSACTION_LOCK_FILE))).toBe(false);
  });

  it('refuses to start a transaction while a file manager save holds the lock', async () => {
    const calls: string[][] = [];
    await mkdir(join(root, '.zhin'), { recursive: true });
    await writeFile(join(root, DEPENDENCY_TRANSACTION_LOCK_FILE), JSON.stringify({ pid: process.pid, nonce: 'file-manager-save' }));
    await expect(service({ pm: fakePackageManager({ calls }) }).install(['pg'], { principal: owner })).rejects.toMatchObject({ code: 'conflict' });
    expect(calls).toEqual([]);
  });

  it('lists dependencies with installed versions and catalogs', async () => {
    await service().install(['pg@^8.0.0'], { principal: owner });
    const list = await service().list(testUser('viewer'));
    expect(list.packageManager).toBe('pnpm');
    expect(list.packages).toEqual([
      { name: 'pg', range: '^8.0.0', dependencyType: 'dependencies', installedVersion: '8.0.0', kind: 'library', catalog: 'database-driver' },
      { name: 'zod', range: '^3.0.0', dependencyType: 'dependencies', installedVersion: '3.0.0', kind: 'library', catalog: 'ai' },
    ]);
  });

  it('labels each installed dependency as plugin, feature or library from package.json#zhin.type (#1250)', async () => {
    const manifest = await readJson(join(root, 'package.json'));
    manifest.dependencies = { ...manifest.dependencies, '@zhin.js/adapter-sandbox': '^1.0.0', '@zhin.js/tool': '^1.0.0', ai: '^5.0.0', 'not-installed': '^1.0.0' };
    await writeFile(join(root, 'package.json'), JSON.stringify(manifest));
    await installPlugin('@zhin.js/adapter-sandbox', '1.0.0');
    await installModule('ai', '5.0.0');
    const tool = join(root, 'node_modules', '@zhin.js', 'tool');
    await mkdir(tool, { recursive: true });
    await writeFile(join(tool, 'package.json'), JSON.stringify({ name: '@zhin.js/tool', version: '1.0.0', zhin: { protocol: 1, type: 'feature' } }));
    const kinds = Object.fromEntries((await service().list(testUser('viewer'))).packages.map(item => [item.name, item.kind ?? null]));
    expect(kinds).toMatchObject({ '@zhin.js/adapter-sandbox': 'plugin', '@zhin.js/tool': 'feature', ai: 'library', 'not-installed': null });
    expect(installedPackageKind(undefined)).toBe('library');
    expect(installedPackageKind({ type: 'plugin' })).toBe('plugin');
  });

  it('plans without changing anything', async () => {
    const calls: string[][] = [];
    const plan = await service({ instance: new FakeInstance('running'), pm: fakePackageManager({ calls }) }).plan('install', ['pg'], admin);
    expect(plan).toMatchObject({ operation: 'install', all: false, packageManager: 'pnpm', instanceState: 'running', restartsInstance: true });
    expect(calls).toEqual([]);
  });

  // cubic #1447: plan gives the same refusal as the update would, before anything is confirmed.
  it('plans an update of an undeclared bare name as the update refuses it', async () => {
    const calls: string[][] = [];
    const subject = service({ instance: new FakeInstance('running'), pm: fakePackageManager({ calls }) });
    await expect(subject.plan('update', ['left-pad'], owner)).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(subject.update(['left-pad'], { principal: owner })).rejects.toMatchObject({ code: 'invalid_input' });
    expect(await subject.plan('update', ['zod'], owner)).toMatchObject({ operation: 'update' });
    expect(await subject.plan('update', ['left-pad@1.3.0'], owner)).toMatchObject({ operation: 'update' });
    expect(calls).toEqual([]);
  });
});

describe('GatewayPackageService authorization matrix', () => {
  const bootstrap: ConsolePrincipal = { kind: 'bootstrap', open: false };
  const cases: readonly [string, ConsolePrincipal | 'local' | undefined, 'install' | 'uninstall' | 'update', readonly string[] | 'all', 'allow' | string][] = [
    ['anonymous', undefined, 'install', ['pg'], 'forbidden'],
    ['viewer', testUser('viewer'), 'install', ['pg'], 'forbidden'],
    ['operator', testUser('operator'), 'install', ['pg'], 'forbidden'],
    ['admin: allowlisted', admin, 'install', ['pg'], 'allow'],
    ['admin: any npm package', admin, 'install', ['left-pad'], 'forbidden'],
    ['admin: uninstall outside the allowlist', admin, 'uninstall', ['left-pad'], 'forbidden'],
    ['admin: update all', admin, 'update', 'all', 'forbidden'],
    ['owner: any npm package', owner, 'install', ['left-pad@^1.3.0'], 'allow'],
    ['owner: update all', owner, 'update', 'all', 'allow'],
    ['owner: unsafe spec', owner, 'install', ['left-pad@file:../x'], 'invalid_input'],
    ['owner: git url', owner, 'install', ['git+https://example.com/x.git'], 'invalid_input'],
    ['owner: shell syntax', owner, 'install', ['pg;rm -rf /'], 'invalid_input'],
    ['owner: uninstall with version', owner, 'uninstall', ['pg@1.0.0'], 'invalid_input'],
    ['owner: update to a range', owner, 'update', ['pg@^9'], 'invalid_input'],
    ['owner: duplicate', owner, 'install', ['pg', 'pg@^8'], 'invalid_input'],
    ['owner: adapter scoped elsewhere', testUser('owner', { kind: 'adapter', key: 'qq' }), 'install', ['pg'], 'forbidden'],
    ['local socket: any npm package', 'local', 'install', ['left-pad'], 'allow'],
    ['bootstrap: database driver', bootstrap, 'install', ['pg'], 'forbidden'],
    ['bootstrap: uninstall', bootstrap, 'uninstall', ['pg'], 'forbidden'],
  ];

  it.each(cases)('%s', async (_label, principal, operation, packages, expected) => {
    const calls: string[][] = [];
    const subject = service({ pm: fakePackageManager({ calls }) });
    const run = operation === 'update' ? subject.update(packages, { principal })
      : subject[operation](packages as readonly string[], { principal });
    if (expected === 'allow') {
      expect((await run).ok).toBe(true);
    } else {
      await expect(run).rejects.toMatchObject({ code: expected });
      expect(calls).toEqual([]);
    }
  });

  it('lets the bootstrap token install database drivers only before the first owner', async () => {
    let ownerExists = false;
    const subject = service({ hasOwner: () => ownerExists });
    await expect(subject.install(['@zhin.js/agent'], { principal: bootstrap })).rejects.toMatchObject({ code: 'forbidden' });
    expect((await subject.install(['mysql2'], { principal: bootstrap })).ok).toBe(true);
    ownerExists = true;
    await expect(subject.install(['pg'], { principal: bootstrap })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('applies the extra authorize hook after the built-in rules', async () => {
    const seen: string[] = [];
    const subject = new GatewayPackageService({
      projectRoot: root, packageManager: fakePackageManager(), hasOwner: () => true,
      authorize: (_principal, action, packages) => {
        seen.push(`${action}:${packages.map(item => item.name).join(',')}`);
        if (packages.some(item => item.name === 'left-pad')) throw new GatewayError('forbidden', 'policy');
      },
    });
    await expect(subject.install(['left-pad'], { principal: owner })).rejects.toMatchObject({ code: 'forbidden', message: 'policy' });
    expect((await subject.install(['pg'], { principal: owner })).ok).toBe(true);
    expect(seen).toEqual(['install:left-pad', 'install:pg']);
  });
});

describe('GatewayPackageService plugin configuration (ADR 0053 §2 step 4)', () => {
  const ADAPTER = '@zhin.js/adapter-telegram';
  const schema = { type: 'object', required: ['endpoints'], properties: { endpoints: { type: 'array', items: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } } } } };
  const readConfig = () => readJson(join(root, 'zhin.config.json'));

  function realService(instance: FakeInstance, calls: string[][] = []) {
    const pm = fakePackageManager({ calls, plugins: { [ADAPTER]: schema } });
    return new GatewayPackageService({
      projectRoot: root, instance, packageManager: pm, hasOwner: () => true, readyTimeoutMs: 200, stableMs: 30,
    });
  }

  it('installs an adapter whose schema needs an account without declaring it, and the transaction succeeds', async () => {
    const instance = new FakeInstance('running');
    const result = await realService(instance).install([ADAPTER], { principal: owner });
    expect(result).toMatchObject({ ok: true, status: 'succeeded', instance: { after: 'running' } });
    expect(result.needsConfiguration).toEqual([{ name: ADAPTER, instanceKey: 'telegram', missing: ['endpoints'], missingEnv: [] }]);
    expect((await readJson(join(root, 'package.json'))).dependencies[ADAPTER]).toBeTruthy();
    expect(await readConfig()).toEqual({ configVersion: 2, plugins: {} });
    expect(instance.calls).toEqual(['stop', 'start']);
  });

  it('declares an installed plugin with a validated configuration, restarting the instance', async () => {
    const instance = new FakeInstance('running');
    const calls: string[][] = [];
    const subject = realService(instance, calls);
    await subject.install([ADAPTER], { principal: owner });
    const events: GatewayPackageEvent[] = [];
    const result = await subject.declare({ package: ADAPTER, config: { endpoints: [{ id: 'bot' }] } }, { principal: admin, onEvent: event => events.push(event) });
    expect(result).toMatchObject({ ok: true, status: 'succeeded', operation: 'declare', packages: [{ name: ADAPTER, spec: ADAPTER, source: 'adapter' }] });
    expect(result.needsConfiguration).toBeUndefined();
    expect(events.filter(event => event.type === 'phase').map(event => (event as { phase: string }).phase))
      .toEqual(['snapshot', 'stop-instance', 'configure', 'start-instance', 'done']);
    expect(await readConfig()).toEqual({ configVersion: 2, plugins: { telegram: ADAPTER }, telegram: { endpoints: [{ id: 'bot' }] } });
    expect(calls.map(call => call[0])).toEqual(['add']);
    expect(instance.calls).toEqual(['stop', 'start', 'stop', 'start']);
  });

  it('refuses an invalid configuration before touching the instance', async () => {
    const instance = new FakeInstance('running');
    const subject = realService(instance);
    await subject.install([ADAPTER], { principal: owner });
    instance.calls.length = 0;
    await expect(subject.declare({ package: ADAPTER, config: { endpoints: [{}] } }, { principal: owner }))
      .rejects.toMatchObject({ code: 'invalid_input', message: expect.stringContaining('$.endpoints.0.id'),
        details: { errors: [expect.objectContaining({ path: '$.endpoints.0.id', message: expect.any(String) })] } });
    const missing = await subject.declare({ package: ADAPTER, config: { endpoints: [{ id: '${ZHIN_DECLARE_TEST_UNSET}' }] } }, { principal: owner })
      .then(() => undefined, (error: unknown) => error);
    expect(missing).toMatchObject({ code: 'invalid_input', message: expect.stringContaining('缺少环境变量 ZHIN_DECLARE_TEST_UNSET'),
      details: { missingEnv: ['ZHIN_DECLARE_TEST_UNSET'] } });
    expect((missing as { details: object }).details).not.toHaveProperty('errors');
    await expect(subject.declare({ package: ADAPTER }, { principal: owner })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(subject.declare({ package: 'left-pad', config: {} }, { principal: admin })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(subject.declare({ package: `${ADAPTER}@1.0.0`, config: {} }, { principal: owner })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(subject.declare({ package: ADAPTER, config: { endpoints: [] } }, { principal: testUser('viewer') })).rejects.toMatchObject({ code: 'forbidden' });
    expect(instance.calls).toEqual([]);
    expect((await readConfig()).plugins).toEqual({});
  });

  it('keeps structured details when the configuration is refused inside the transaction', async () => {
    const instance = new FakeInstance('running');
    const subject = realService(instance);
    await subject.install([ADAPTER], { principal: owner });
    process.env.ZHIN_DECLARE_RACE = 'bot';
    try {
      // The variable exists for the preflight check and disappears before the in-transaction validation.
      const result = await subject.declare({ package: ADAPTER, config: { endpoints: [{ id: '${ZHIN_DECLARE_RACE}' }] } }, {
        principal: owner,
        onEvent: event => { if (event.type === 'phase' && event.phase === 'stop-instance') delete process.env.ZHIN_DECLARE_RACE; },
      });
      expect(result).toMatchObject({ ok: false, status: 'rolledBack', operation: 'declare', missingEnv: ['ZHIN_DECLARE_RACE'] });
      expect((await readConfig()).plugins).toEqual({});
    } finally {
      delete process.env.ZHIN_DECLARE_RACE;
    }
  });

  it('rolls the configuration back without reinstalling when the declared plugin does not start', async () => {
    const instance = new FakeInstance('running', attempt => (attempt === 1 ? 'fail' : 'ready'));
    const calls: string[][] = [];
    const subject = realService(instance, calls);
    await subject.install([ADAPTER], { principal: owner });
    const before = await readFile(join(root, 'zhin.config.json'), 'utf8');
    const events: GatewayPackageEvent[] = [];
    const result = await subject.declare({ package: ADAPTER, config: { endpoints: [{ id: 'bot' }] } }, { principal: owner, onEvent: event => events.push(event) });
    expect(result).toMatchObject({ ok: false, status: 'rolledBack', failedPhase: 'start-instance', operation: 'declare', instance: { after: 'running' } });
    // Only this transaction's output: not the earlier runs' lines.
    expect(result.logTail).toEqual(['boom from instance']);
    expect(events.filter(event => event.type === 'phase').map(event => (event as { phase: string }).phase))
      .toEqual(['snapshot', 'stop-instance', 'configure', 'start-instance', 'rollback', 'restore-files', 'restart-instance', 'done']);
    expect(await readFile(join(root, 'zhin.config.json'), 'utf8')).toBe(before);
    expect(calls.map(call => call[0])).toEqual(['add']);
  });
});

describe('a second instance of a package whose first one is broken (ADR 0072)', () => {
  const ADAPTER = '@zhin.js/adapter-telegram';
  const schema = { type: 'object', properties: {} };

  it.each([['first', true], ['second', false]])('declaring and enabling it while %s fails: ok %s', async (failing, ok) => {
    class Broken extends FakeInstance {
      failing: string | undefined;
      override status(): InstanceStatus {
        const keys = this.failing && (this.failing === 'first' || this.starts.length > this.quietStarts) ? [this.failing] : [];
        return { ...super.status(), quarantined: keys.map(key => ({ instanceKey: key, packageName: ADAPTER, stage: 'setup', error: 'boom', at: 0 })) };
      }
      quietStarts = 0;
      fail(key: string): void { this.failing = key; this.quietStarts = this.starts.length; }
    }
    const instance = new Broken('running');
    const subject = new GatewayPackageService({
      projectRoot: root, instance, packageManager: fakePackageManager({ plugins: { [ADAPTER]: schema } }), hasOwner: () => true, readyTimeoutMs: 200, stableMs: 30,
    });
    await subject.install([ADAPTER], { principal: owner });
    instance.fail(failing);
    expect(await subject.declare({ package: ADAPTER, config: {}, instanceKey: 'second' }, { principal: owner })).toMatchObject({ ok });
    instance.failing = undefined;
    if (!ok) await subject.declare({ package: ADAPTER, config: {}, instanceKey: 'second' }, { principal: owner });
    await subject.setEnabled({ plugin: 'second' }, false, { principal: owner });
    instance.fail(failing);
    expect(await subject.setEnabled({ plugin: 'second' }, true, { principal: owner })).toMatchObject({ ok });
  });
});

describe('GatewayPackageService enable / disable', () => {
  const SANDBOX = '@zhin.js/adapter-sandbox';
  // Mirrors the published Sandbox schema (1.1.0+): the install seed sets commandPrefix and endpoint owner.
  const schema = { type: 'object', required: ['endpoints'], properties: { commandPrefix: { type: 'string' }, endpoints: { type: 'array', items: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, owner: { type: 'string' } } } } } };
  const readConfig = () => readJson(join(root, 'zhin.config.json'));
  const phases = (events: GatewayPackageEvent[]) => events.filter(event => event.type === 'phase').map(event => (event as { phase: string }).phase);

  async function declaredService(instance: FakeInstance, calls: string[][] = []) {
    const subject = new GatewayPackageService({
      projectRoot: root, instance, packageManager: fakePackageManager({ calls, plugins: { [SANDBOX]: schema } }), hasOwner: () => true, readyTimeoutMs: 200, stableMs: 30,
    });
    await subject.install([SANDBOX], { principal: owner });
    instance.calls.length = 0;
    calls.length = 0;
    return subject;
  }

  it('disables and enables a declared instance as configuration-only transactions that restart the instance', async () => {
    const instance = new FakeInstance('running');
    const calls: string[][] = [];
    const subject = await declaredService(instance, calls);
    const events: GatewayPackageEvent[] = [];
    const disabled = await subject.setEnabled({ plugin: 'sandbox' }, false, { principal: admin, onEvent: event => events.push(event) });
    expect(disabled).toMatchObject({ ok: true, status: 'succeeded', operation: 'disable', packages: [{ name: SANDBOX, source: 'adapter' }],
      plugin: { instanceKey: 'sandbox', packageName: SANDBOX, enabled: false, changed: true }, instance: { before: 'running', after: 'running' } });
    expect(phases(events)).toEqual(['snapshot', 'stop-instance', 'configure', 'start-instance', 'done']);
    expect((await readConfig()).disable_plugins).toEqual(['sandbox']);
    const enabled = await subject.setEnabled({ plugin: SANDBOX }, true, { principal: owner });
    expect(enabled).toMatchObject({ ok: true, operation: 'enable', plugin: { instanceKey: 'sandbox', enabled: true, changed: true } });
    expect((await readConfig()).disable_plugins).toEqual([]);
    // No package manager runs and no reinstall: only the configuration file changes.
    expect(calls).toEqual([]);
    expect(instance.calls).toEqual(['stop', 'start', 'stop', 'start']);
  });

  it('succeeds without touching the instance when the plugin already is in the requested state', async () => {
    const instance = new FakeInstance('running');
    const subject = await declaredService(instance);
    const before = await readFile(join(root, 'zhin.config.json'), 'utf8');
    const events: GatewayPackageEvent[] = [];
    const result = await subject.setEnabled({ plugin: 'sandbox' }, true, { principal: owner, onEvent: event => events.push(event) });
    expect(result).toMatchObject({ ok: true, status: 'succeeded', operation: 'enable', plugin: { instanceKey: 'sandbox', changed: false }, instance: { before: 'running', after: 'running' } });
    expect(events.map(event => event.type)).toEqual(['start', 'phase', 'result']);
    expect(instance.calls).toEqual([]);
    expect(await readFile(join(root, 'zhin.config.json'), 'utf8')).toBe(before);
  });

  it('refuses invalid requests and missing permissions before touching the instance', async () => {
    const instance = new FakeInstance('running');
    const subject = await declaredService(instance);
    await expect(subject.setEnabled({ plugin: 'missing' }, false, { principal: owner })).rejects.toMatchObject({ code: 'invalid_input', message: expect.stringContaining('找不到插件实例 missing') });
    await expect(subject.setEnabled({ plugin: 'http' }, false, { principal: owner })).rejects.toMatchObject({ code: 'invalid_input', message: expect.stringContaining('保留配置键') });
    await expect(subject.setEnabled({ plugin: 'bot' }, false, { principal: owner })).rejects.toMatchObject({ code: 'invalid_input', message: expect.stringContaining('根插件') });
    await expect(subject.setEnabled({ plugin: 42 }, false, { principal: owner })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(subject.setEnabled({ plugin: 'sandbox' }, false, { principal: testUser('viewer') })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(subject.setEnabled({ plugin: 'sandbox' }, false, { principal: { kind: 'bootstrap', open: true } })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(subject.setEnabled({ plugin: 'sandbox' }, false, { principal: undefined })).rejects.toMatchObject({ code: 'forbidden' });
    expect(instance.calls).toEqual([]);
    expect((await readConfig()).disable_plugins).toBeUndefined();
  });

  it('refuses to enable an instance whose configuration fails its schema, with structured details', async () => {
    const instance = new FakeInstance('running');
    const subject = await declaredService(instance);
    await subject.setEnabled({ plugin: 'sandbox' }, false, { principal: owner });
    const config = await readConfig();
    await writeFile(join(root, 'zhin.config.json'), JSON.stringify({ ...config, sandbox: { endpoints: [{}] } }));
    instance.calls.length = 0;
    await expect(subject.setEnabled({ plugin: 'sandbox' }, true, { principal: owner })).rejects.toMatchObject({ code: 'invalid_input',
      details: { errors: [expect.objectContaining({ path: '$.endpoints.0.id' })] } });
    expect(instance.calls).toEqual([]);
  });

  it('rolls the configuration back when the instance does not start after enabling', async () => {
    // Starts: install (auto-declares sandbox), disable, then the enable that fails.
    const instance = new FakeInstance('running', attempt => (attempt === 2 ? 'fail' : 'ready'));
    const subject = await declaredService(instance);
    await subject.setEnabled({ plugin: 'sandbox' }, false, { principal: owner });
    const before = await readFile(join(root, 'zhin.config.json'), 'utf8');
    const events: GatewayPackageEvent[] = [];
    const result = await subject.setEnabled({ plugin: 'sandbox' }, true, { principal: owner, onEvent: event => events.push(event) });
    expect(result).toMatchObject({ ok: false, status: 'rolledBack', failedPhase: 'start-instance', operation: 'enable', instance: { after: 'running' } });
    expect(result.plugin).toBeUndefined();
    expect(phases(events)).toEqual(['snapshot', 'stop-instance', 'configure', 'start-instance', 'rollback', 'restore-files', 'restart-instance', 'done']);
    expect(await readFile(join(root, 'zhin.config.json'), 'utf8')).toBe(before);
  });

  describe('hot enable / disable (zhinjs/zhin#1250)', () => {
    it('applies a disable and an enable in the running instance without stopping it', async () => {
      const instance = new HotInstance('running');
      const calls: string[][] = [];
      const subject = await declaredService(instance, calls);
      const events: GatewayPackageEvent[] = [];
      const disabled = await subject.setEnabled({ plugin: 'sandbox' }, false, { principal: owner, onEvent: event => events.push(event) });
      expect(disabled).toMatchObject({ ok: true, status: 'succeeded', operation: 'disable',
        plugin: { instanceKey: 'sandbox', enabled: false, changed: true, apply: 'hot' }, instance: { before: 'running', after: 'running' } });
      expect(disabled.plugin?.restartReason).toBeUndefined();
      expect(phases(events)).toEqual(['snapshot', 'configure', 'apply-hot', 'done']);
      expect((await readConfig()).disable_plugins).toEqual(['sandbox']);
      const enabled = await subject.setEnabled({ plugin: 'sandbox' }, true, { principal: owner });
      expect(enabled).toMatchObject({ ok: true, plugin: { enabled: true, changed: true, apply: 'hot' } });
      expect((await readConfig()).disable_plugins).toEqual([]);
      // The instance was asked to apply the exact revision written; never stopped or started.
      expect(instance.calls).toEqual(['apply', 'apply']);
      expect(instance.applies.map(item => [item.instanceKey, item.enabled])).toEqual([['sandbox', false], ['sandbox', true]]);
      for (const item of instance.applies) expect(item.revision).toMatch(/\S/u);
      expect(calls).toEqual([]);
    });

    it('restarts instead when the plugin declares zhin.toggle "restart", and says why', async () => {
      const instance = new HotInstance('running');
      const subject = await declaredService(instance);
      const manifestPath = join(root, 'node_modules', SANDBOX, 'package.json');
      const manifest = await readJson(manifestPath);
      await writeFile(manifestPath, JSON.stringify({ ...manifest, zhin: { ...manifest.zhin, toggle: 'restart' } }));
      const events: GatewayPackageEvent[] = [];
      const result = await subject.setEnabled({ plugin: 'sandbox' }, false, { principal: owner, onEvent: event => events.push(event) });
      expect(result).toMatchObject({ ok: true, plugin: { apply: 'restart', restartReason: 'manifest', restartDetail: expect.stringContaining('zhin.toggle') } });
      expect(phases(events)).toEqual(['snapshot', 'stop-instance', 'configure', 'start-instance', 'done']);
      expect(instance.calls).toEqual(['stop', 'start']);
    });

    it('restarts instead for a plugin with a native addon', async () => {
      const instance = new HotInstance('running');
      const subject = await declaredService(instance);
      await writeFile(join(root, 'node_modules', SANDBOX, 'binding.gyp'), '{}');
      const result = await subject.setEnabled({ plugin: 'sandbox' }, false, { principal: owner });
      expect(result).toMatchObject({ ok: true, plugin: { apply: 'restart', restartReason: 'native-module' } });
      expect(instance.calls).toEqual(['stop', 'start']);
    });

    it('restarts instead when dependencies changed after the instance started', async () => {
      const instance = new HotInstance('running');
      const subject = await declaredService(instance);
      instance.startedAt = Date.now() - 60_000;
      const result = await subject.setEnabled({ plugin: 'sandbox' }, false, { principal: owner });
      expect(result).toMatchObject({ ok: true, plugin: { apply: 'restart', restartReason: 'dependencies-changed' } });
      expect(instance.calls).toEqual(['stop', 'start']);
    });

    it('restarts an instance that cannot apply plugin changes in place', async () => {
      const instance = new FakeInstance('running');
      const subject = await declaredService(instance);
      const result = await subject.setEnabled({ plugin: 'sandbox' }, false, { principal: owner });
      expect(result).toMatchObject({ ok: true, plugin: { apply: 'restart', restartReason: 'instance-unsupported' } });
      expect(instance.calls).toEqual(['stop', 'start']);
    });

    it.each([
      [{ outcome: 'failed', message: 'reminder setup failed' } as const, 'hot-apply-failed', 'reminder setup failed'],
      [{ outcome: 'restart-required', reasons: ['host-update-unavailable'] } as const, 'runtime-requires-restart', 'host-update-unavailable'],
      [{ outcome: 'unsupported' } as const, 'instance-unsupported', '不支持'],
    ])('falls back to a restart on the written configuration when the instance answers %o', async (answer, reason, detail) => {
      const instance = new HotInstance('running', () => answer);
      const subject = await declaredService(instance);
      const events: GatewayPackageEvent[] = [];
      const result = await subject.setEnabled({ plugin: 'sandbox' }, false, { principal: owner, onEvent: event => events.push(event) });
      expect(result).toMatchObject({ ok: true, status: 'succeeded', plugin: { apply: 'restart', restartReason: reason, restartDetail: expect.stringContaining(detail) } });
      expect(phases(events)).toEqual(['snapshot', 'configure', 'apply-hot', 'stop-instance', 'start-instance', 'done']);
      expect(instance.calls).toEqual(['apply', 'stop', 'start']);
      expect((await readConfig()).disable_plugins).toEqual(['sandbox']);
    });

    it('rolls the configuration back when the fallback restart does not come up', async () => {
      // Starts: install (auto-declares sandbox), then the fallback start that fails, then the rollback start.
      const instance = new HotInstance('running', () => ({ outcome: 'failed', message: 'boom' }), attempt => (attempt === 1 ? 'fail' : 'ready'));
      const subject = await declaredService(instance);
      const before = await readFile(join(root, 'zhin.config.json'), 'utf8');
      const events: GatewayPackageEvent[] = [];
      const result = await subject.setEnabled({ plugin: 'sandbox' }, false, { principal: owner, onEvent: event => events.push(event) });
      expect(result).toMatchObject({ ok: false, status: 'rolledBack', failedPhase: 'start-instance', instance: { after: 'running' } });
      expect(result.plugin).toBeUndefined();
      expect(phases(events)).toEqual(['snapshot', 'configure', 'apply-hot', 'stop-instance', 'start-instance', 'rollback', 'restore-files', 'restart-instance', 'done']);
      expect(await readFile(join(root, 'zhin.config.json'), 'utf8')).toBe(before);
    });

    it('restores the file without touching the running instance when writing fails', async () => {
      const instance = new HotInstance('running');
      const workflow = new PluginManagementWorkflow(root);
      const failing: PackageWorkflowPort = {
        inspect: request => workflow.inspect(request),
        install: (...args) => workflow.install(...args),
        uninstall: (...args) => workflow.uninstall(...args),
        update: (...args) => workflow.update(...args),
        planSetEnabled: (request, enabled) => workflow.planSetEnabled(request, enabled),
        hotToggleBlocker: (key, startedAt) => workflow.hotToggleBlocker(key, startedAt),
        setEnabled: async () => { throw new Error('disk full'); },
      };
      await declaredService(instance);
      instance.calls.length = 0;
      const subject = service({ instance, workflow: failing });
      const events: GatewayPackageEvent[] = [];
      const result = await subject.setEnabled({ plugin: 'sandbox' }, false, { principal: owner, onEvent: event => events.push(event) });
      expect(result).toMatchObject({ ok: false, status: 'rolledBack', failedPhase: 'configure', error: expect.stringContaining('disk full'), instance: { before: 'running', after: 'running' } });
      expect(phases(events)).toEqual(['snapshot', 'configure', 'rollback', 'restore-files', 'done']);
      expect(instance.calls).toEqual([]);
    });

    it('only writes the configuration when no instance is running', async () => {
      const instance = new HotInstance('running');
      const subject = await declaredService(instance);
      instance.state = 'stopped';
      const result = await subject.setEnabled({ plugin: 'sandbox' }, false, { principal: owner });
      expect(result).toMatchObject({ ok: true, plugin: { apply: 'none' }, instance: { before: 'stopped', after: 'stopped' } });
      expect(instance.calls).toEqual([]);
    });
  });

  it('lets only owners toggle a project-local plugin', async () => {
    await mkdir(join(root, 'plugins', 'local'), { recursive: true });
    await writeFile(join(root, 'plugins', 'local', 'package.json'), JSON.stringify({ name: 'local-plugin', version: '1.0.0', zhin: { protocol: 1, type: 'plugin', entry: './plugin.js', platformFeatures: false } }));
    await writeFile(join(root, 'plugins', 'local', 'plugin.js'), 'export default {};');
    await writeFile(join(root, 'zhin.config.json'), JSON.stringify({ configVersion: 2, plugins: { local: './plugins/local' }, local: {} }));
    const instance = new FakeInstance('stopped');
    const subject = service({ instance });
    await expect(subject.setEnabled({ plugin: 'local' }, false, { principal: admin })).rejects.toMatchObject({ code: 'forbidden' });
    const result = await subject.setEnabled({ plugin: 'local' }, false, { principal: owner });
    expect(result).toMatchObject({ ok: true, operation: 'disable', packages: [{ name: './plugins/local', spec: './plugins/local', source: 'local' }], instance: { before: 'stopped', after: 'stopped' } });
    expect((await readConfig()).disable_plugins).toEqual(['local']);
    expect(instance.calls).toEqual([]);
  });
});

describe('GatewayPackageService with the real workflow and supervisor', () => {
  const fixture = fileURLToPath(new URL('./fixtures/project-instance.mjs', import.meta.url));

  it('rolls back an install that leaves the instance unable to start', async () => {
    const supervisor = new InstanceSupervisor({
      spawn: { command: process.execPath, args: [fixture], cwd: root },
      readyTimeoutMs: 3_000, shutdownBudgetMs: 300, killGraceMs: 300, logs: { file: false },
      restart: { delayMs: 50 },
    });
    try {
      await supervisor.start();
      const calls: string[][] = [];
      const pm = fakePackageManager({ calls });
      const packages = new GatewayPackageService({
        projectRoot: root,
        instance: supervisor,
        packageManager: pm,
        workflow: new PluginManagementWorkflow(root, { installDependencies: (args, projectRoot) => pm(args, projectRoot, () => undefined) }),
        readyTimeoutMs: 3_000,
        stableMs: 100,
      });
      const result = await packages.install(['broken-pkg'], { principal: 'local' });
      expect(result).toMatchObject({ ok: false, status: 'rolledBack', failedPhase: 'start-instance', instance: { before: 'running', after: 'running' } });
      expect(result.logTail).toContain('broken-pkg cannot be loaded');
      // The tail covers this transaction only, not the instance's earlier run.
      expect(result.logTail).not.toContain('instance ready');
      expect(calls.map(call => call.join(' '))).toEqual(['add broken-pkg', 'install --frozen-lockfile']);
      expect(await exists(join(root, 'node_modules/broken-pkg'))).toBe(false);
      expect((await readJson(join(root, 'package.json'))).dependencies).toEqual({ zod: '^3.0.0' });
      expect(supervisor.state).toBe('running');
    } finally {
      await supervisor.stop({ force: true }).catch(() => undefined);
      supervisor.dispose();
    }
  }, 15_000);
});
