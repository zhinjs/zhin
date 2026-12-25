import { describe, expect, it } from 'vitest';
import {
  attributePluginFailure, definePlugin, findPluginFailure, pluginFailureOf,
  type PluginId,
} from '@zhin.js/kernel';
import { ConfigValidationError } from '../src/index.js';
import { failingPluginProject, type FailingPluginOptions } from './helpers/failing-plugin-project.js';

/** Runs a start that must fail and returns what it says about the responsible Plugin. */
async function failStart(options: FailingPluginOptions = {}) {
  const error = await (await failingPluginProject(options)).runtime.start().then(() => undefined, (reason: unknown) => reason);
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
