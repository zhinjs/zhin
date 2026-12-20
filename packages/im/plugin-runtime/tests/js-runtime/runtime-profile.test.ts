import { bunGlobal, bunRuntime, detectRuntime, isNodeVersionSupported, nodeRuntime, type BunGlobal, type ModuleHookSet } from '../../src/js-runtime/index.js';

const hooks: ModuleHookSet = {
  nodeSyncHooks: { resolve: () => undefined, load: () => undefined },
  nodeAsyncHooksUrl: 'file:///hooks.js',
  hasPackageFileRevisions: () => false,
  packageFileRevision: () => undefined,
  transpileJsx: () => undefined,
};

function fakeBun(version = '1.5.0') {
  const plugins: string[] = [];
  const bun = {
    version,
    plugin(plugin: { name: string; setup(build: unknown): void }) {
      plugins.push(plugin.name);
      plugin.setup({ onLoad() {}, onResolve() {} });
    },
    resolveSync: () => '/x.js',
    Transpiler: class {
      scanImports() { return []; }
      transformSync(source: string) {
        if (source.includes('<<')) throw new Error('Unexpected <<');
        return source.replace(/: string/gu, '');
      }
    },
  } as unknown as BunGlobal;
  return { bun, plugins };
}

describe('detectRuntime', () => {
  it('picks Bun when its global is complete and Node otherwise', () => {
    expect(detectRuntime({ Bun: fakeBun().bun }).id).toBe('bun');
    expect(detectRuntime({}).id).toBe('node');
    expect(detectRuntime({ Bun: { version: '1.5.0' } }).id).toBe('node');
    expect(bunGlobal({})).toBeUndefined();
  });
});

describe('Node adapter', () => {
  it('checks the supported Node range', () => {
    expect(isNodeVersionSupported('v22.19.0')).toBe(true);
    expect(isNodeVersionSupported('v22.18.9')).toBe(false);
    expect(isNodeVersionSupported('23.0.0')).toBe(true);
    expect(isNodeVersionSupported('v20.20.0')).toBe(false);
    expect(() => nodeRuntime({}, 'v20.0.0').assertSupported('zhin start'))
      .toThrow('zhin start requires Node >=22.19.0; found v20.0.0');
    expect(() => nodeRuntime({}, 'v24.1.0').assertSupported('zhin start')).not.toThrow();
  });

  it('keeps loader flags and adds the Node child defaults', () => {
    const node = nodeRuntime({}, 'v24.0.0');
    expect(node.childExecArguments(['--conditions', 'development', '--import=tsx', '--inspect', '-r', 'x'], {})).toEqual([
      '--conditions', 'development', '--import=tsx', '-r', 'x',
      '--max-semi-space-size=2', '--experimental-strip-types', '--disable-warning=ExperimentalWarning',
    ]);
    expect(node.childExecArguments(['--max-semi-space-size=8'], {}))
      .toEqual(['--max-semi-space-size=8', '--experimental-strip-types', '--disable-warning=ExperimentalWarning']);
    expect(node.childExecArguments([], { NODE_OPTIONS: '--max-semi-space-size 4' }))
      .toEqual(['--experimental-strip-types', '--disable-warning=ExperimentalWarning']);
  });

  it('builds child commands with Node flags', () => {
    const node = nodeRuntime({}, 'v24.0.0', '/usr/bin/node');
    expect(node.childCommand({ eval: 'code', args: ['a'], nodeFlags: ['--input-type=module'] }))
      .toEqual({ command: '/usr/bin/node', args: ['--input-type=module', '-e', 'code', 'a'] });
    expect(node.childCommand({ entry: '/cli.js', args: ['start'], execArguments: ['--conditions=development'] }))
      .toEqual({ command: '/usr/bin/node', args: ['--conditions=development', '/cli.js', 'start'] });
  });

  it('prefers in-thread hooks and falls back to the loader thread', () => {
    const calls: string[] = [];
    expect(nodeRuntime({ registerHooks: () => calls.push('registerHooks'), register: () => calls.push('register') }).installModuleHooks(hooks))
      .toBe('in-thread');
    expect(nodeRuntime({ register: (url) => calls.push(`register:${String(url)}`) }).installModuleHooks(hooks))
      .toBe('loader-thread');
    expect(calls).toEqual(['registerHooks', 'register:file:///hooks.js']);
    expect(() => nodeRuntime({}).installModuleHooks(hooks)).toThrow('neither');
  });

  it('strips types with module.stripTypeScriptTypes when Node has it', () => {
    expect(nodeRuntime({}).stripTypeScriptTypes('const a: string = "";')).toBeUndefined();
    expect(nodeRuntime({ stripTypeScriptTypes: (source, options) => `${options.mode}:${source}` }).stripTypeScriptTypes('x'))
      .toBe('strip:x');
  });

  it('uses the real node:module on this Node', () => {
    const node = nodeRuntime();
    expect(node.stripTypeScriptTypes('const a: string = "";')).toContain('const a');
    expect(() => node.stripTypeScriptTypes('const a: = ;')).toThrow();
  });
});

describe('Bun adapter', () => {
  it('checks the supported Bun range', () => {
    expect(bunRuntime(fakeBun('1.5.0').bun).requirement()).toEqual({ supported: true, found: '1.5.0', range: '>=1.5.0' });
    expect(() => bunRuntime(fakeBun('1.4.4').bun).assertSupported('zhin start'))
      .toThrow('zhin start requires Bun >=1.5.0; found 1.4.4');
  });

  it('keeps only the resolution flags Bun takes and drops Node flags from child commands', () => {
    const bun = bunRuntime(fakeBun().bun, '26.12.1', '/usr/bin/bun');
    expect(bun.childExecArguments(['--smol', '--conditions=development', '--preload', './p.ts', '--inspect'], {}))
      .toEqual(['--conditions=development', '--preload', './p.ts']);
    expect(bun.childCommand({ eval: 'code', args: ['a'], nodeFlags: ['--input-type=module'] }))
      .toEqual({ command: '/usr/bin/bun', args: ['-e', 'code', 'a'] });
    expect(bun.nodeCompatVersion).toBe('26.12.1');
  });

  it('installs a Bun plugin and strips types with Bun.Transpiler', () => {
    const { bun, plugins } = fakeBun();
    const profile = bunRuntime(bun);
    expect(profile.installModuleHooks(hooks)).toBe('bun-plugin');
    expect(plugins).toEqual(['zhin-generation-revision']);
    expect(profile.stripTypeScriptTypes('const a: string = 1;')).toBe('const a = 1;');
    expect(() => profile.stripTypeScriptTypes('a << ')).toThrow('Unexpected');
  });
});
