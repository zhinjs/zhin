import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  attributePluginFailure, definePlugin, findPluginFailure, pluginFailureOf,
  type PluginId, type RootResourceInstaller, type RuntimeConfigDocument,
} from '@zhin.js/kernel';
import commandFeature, { defineCommand } from '@zhin.js/command';
import { ConfigValidationError, RootRuntime, type ModuleRuntime } from '../src/index.js';

const temporary: string[] = [];
const running: RootRuntime[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map(runtime => runtime.stop().catch(() => undefined)));
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

/** Runs a start that must fail and returns what it says about the responsible Plugin. */
async function failStart(options: FixtureOptions = {}) {
  const error = await (await fixture(options)).start().then(() => undefined, (reason: unknown) => reason);
  expect(error).toBeDefined();
  return { error, failure: findPluginFailure(error) };
}

describe('a failed start names the responsible Plugin', () => {
  it('for a throwing setup, without changing the error', async () => {
    const boom = new TypeError('boom');
    const { error, failure } = await failStart({ bad: { default: definePlugin({ name: 'bad', setup: () => { throw boom; } }) } });
    expect(error).toBe(boom);
    expect(failure).toEqual({ owner: 'root/bad', stage: 'setup', packageName: '@test/bad' });
  });

  it('for a thrown primitive', async () => {
    const { error, failure } = await failStart({ bad: { default: definePlugin({ name: 'bad', setup: () => { throw 'just text'; } }) } });
    expect(error).toMatchObject({ message: 'just text' });
    expect(failure).toMatchObject({ owner: 'root/bad', stage: 'setup' });
  });

  it('for an entry module that cannot be loaded or exports no Plugin', async () => {
    expect((await failStart({ bad: new Error('Cannot find module left-pad') })).failure).toMatchObject({ owner: 'root/bad', stage: 'load' });
    expect((await failStart({ bad: { default: 42 } })).failure).toMatchObject({ owner: 'root/bad', stage: 'load' });
  });

  it('for a broken command file', async () => {
    const { failure } = await failStart({ command: { default: 'not a command' } });
    expect(failure).toEqual({ owner: 'root/bad', stage: 'capability', packageName: '@test/bad' });
  });

  it('for a package that is not installed', async () => {
    const { failure } = await failStart({ config: { configVersion: 2, plugins: { good: '@test/good', bad: '@test/missing' } } });
    expect(failure).toEqual({ owner: 'root/bad', stage: 'resolve', packageName: '@test/missing' });
  });

  it('for its invalid configuration block, but not for a Host block', async () => {
    const plugins = { good: '@test/good', bad: '@test/bad' };
    const { error, failure } = await failStart({ config: { configVersion: 2, plugins, bad: { nope: 1 } } });
    expect(error).toBeInstanceOf(ConfigValidationError);
    expect(failure).toMatchObject({ owner: 'root/bad', stage: 'config' });
    expect((await failStart({ config: { configVersion: 2, plugins, bad: { nope: 1 }, http: { port: 'x' } } })).failure).toBeUndefined();
  });

  it('but not when a Host installer of the Root fails', async () => {
    const { error, failure } = await failStart({ installResources: () => { throw new Error('database is unreachable'); } });
    expect(error).toMatchObject({ message: 'database is unreachable' });
    expect(failure).toBeUndefined();
  });
});

describe('attributePluginFailure', () => {
  const owner = (value: string) => value as PluginId;
  it('keeps the first stage of one owner and follows a cached error to the next owner', () => {
    const error = new Error('shared');
    attributePluginFailure(error, { owner: owner('root/a'), stage: 'capability' });
    attributePluginFailure(error, { owner: owner('root/a'), stage: 'setup', packageName: 'a' });
    expect(pluginFailureOf(error)).toEqual({ owner: 'root/a', stage: 'capability', packageName: 'a' });
    attributePluginFailure(error, { owner: owner('root/b'), stage: 'load' });
    expect(pluginFailureOf(error)).toEqual({ owner: 'root/b', stage: 'load' });
    // Two instances of one package load concurrently: the outer catch of the first runs last.
    attributePluginFailure(error, { owner: owner('root/a'), stage: 'config' });
    expect(pluginFailureOf(error)).toEqual({ owner: 'root/a', stage: 'capability', packageName: 'a' });
  });

  it('is found through aggregates and causes, and only there', () => {
    const inner = attributePluginFailure(new Error('x'), { owner: owner('root/a'), stage: 'setup' });
    const wrapped = new Error('outer', { cause: new AggregateError([new Error('y'), inner]) });
    expect(pluginFailureOf(wrapped)).toBeUndefined();
    expect(findPluginFailure(wrapped)?.owner).toBe('root/a');
    const loop: { cause?: unknown } = {};
    loop.cause = loop;
    expect(findPluginFailure(loop)).toBeUndefined();
  });
});

interface FixtureOptions {
  /** Module namespace of the bad Plugin's entry, or the error loading it throws. */
  readonly bad?: unknown;
  /** Module namespace of the bad Plugin's `commands/ping`. */
  readonly command?: unknown;
  readonly config?: RuntimeConfigDocument;
  readonly installResources?: RootResourceInstaller;
}

async function fixture(options: FixtureOptions): Promise<RootRuntime> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'zhin-plugin-failure-')));
  temporary.push(root);
  const manifest = { protocol: 1, type: 'plugin', entry: './plugin.ts', platformFeatures: false, features: [] };
  await json(join(root, 'package.json'), {
    name: '@test/root', dependencies: { '@test/good': 'workspace:*', '@test/bad': 'workspace:*' }, zhin: manifest,
  });
  await json(join(root, 'packages/command/package.json'), { name: '@test/command', zhin: { protocol: 1, type: 'feature', entry: './index.ts', featureApi: '1.0.0' } });
  for (const name of ['good', 'bad']) {
    await json(join(root, `plugins/${name}/package.json`), {
      name: `@test/${name}`, dependencies: { '@test/command': 'workspace:*' },
      zhin: { ...manifest, features: [{ package: '@test/command', api: '^1.0.0' }] },
    });
    await json(join(root, `plugins/${name}/commands/${name}/index.ts`), '');
  }
  const modules = new Map<string, unknown>([
    [join(root, 'plugin.ts'), { default: definePlugin({ name: 'root' }) }],
    [join(root, 'packages/command/index.ts'), { default: commandFeature }],
    [join(root, 'plugins/good/plugin.ts'), { default: definePlugin({ name: 'good' }) }],
    [join(root, 'plugins/bad/plugin.ts'), options.bad ?? { default: definePlugin({ name: 'bad' }) }],
    [join(root, 'plugins/good/commands/good/index.ts'), { default: defineCommand({ execute: () => 'good' }) }],
    [join(root, 'plugins/bad/commands/bad/index.ts'), options.command ?? { default: defineCommand({ execute: () => 'bad' }) }],
  ]);
  const runtime = new RootRuntime({
    projectRoot: root,
    config: options.config ?? { configVersion: 2, plugins: { good: '@test/good', bad: '@test/bad' } },
    environment: { name: 'test', mode: 'test', platform: 'node' },
    ...(options.installResources ? { installResources: options.installResources } : {}),
    modules: {
      load: async <T>(source: string): Promise<T> => {
        const value = modules.get(source);
        if (value instanceof Error) throw value;
        if (value === undefined) throw new Error(`Missing fake module: ${source}`);
        return value as T;
      },
      loadClientModule: async () => { throw new Error('no client modules'); },
      affectedSources: (source: string) => [source],
      invalidate: () => undefined,
      close: async () => undefined,
    } satisfies ModuleRuntime,
  });
  running.push(runtime);
  return runtime;
}

async function json(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}
