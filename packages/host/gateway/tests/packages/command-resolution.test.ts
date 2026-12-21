import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import {
  createStreamingPackageManager,
  packageManagerEnv,
  quoteWindowsCmdArgument,
  resolveCommand,
  translatePackageManagerArgs,
} from '../../src/onboarding/package-manager.js';

const windowsEnv = { Path: 'C:\\Windows\\System32;"C:\\Program Files\\nodejs";C:\\Users\\me\\AppData\\Roaming\\npm', PATHEXT: '.COM;.EXE;.BAT;.CMD', ComSpec: 'C:\\Windows\\System32\\cmd.exe' };

describe('package-manager command resolution', () => {
  it('keeps POSIX commands unchanged', () => {
    expect(resolveCommand('pnpm', ['add', 'pg@^8'], { platform: 'linux' })).toEqual({ command: 'pnpm', args: ['add', 'pg@^8'] });
    expect(resolveCommand('npm', ['ci'], { platform: 'darwin' })).toEqual({ command: 'npm', args: ['ci'] });
  });

  it('runs a Windows .cmd shim through cmd.exe with quoted, escaped arguments', () => {
    const files = new Set(['C:\\Users\\me\\AppData\\Roaming\\npm\\pnpm.cmd']);
    const resolved = resolveCommand('pnpm', ['add', '-w', 'pg@^8.0.0'], { platform: 'win32', env: windowsEnv, isFile: path => files.has(path) });
    expect(resolved.command).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(resolved.windowsVerbatimArguments).toBe(true);
    expect(resolved.args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
    // Metacharacters are escaped twice because the shim re-expands %*.
    expect(resolved.args[3]).toBe('"C:\\Users\\me\\AppData\\Roaming\\npm\\pnpm.cmd ^^^"add^^^" ^^^"-w^^^" ^^^"pg@^^^^8.0.0^^^""');
  });

  it('prefers PATH order and PATHEXT order, and escapes spaces in the shim path', () => {
    const files = new Set(['C:\\Program Files\\nodejs\\npm.cmd', 'C:\\Users\\me\\AppData\\Roaming\\npm\\npm.cmd']);
    const resolved = resolveCommand('npm', ['ci'], { platform: 'win32', env: windowsEnv, isFile: path => files.has(path) });
    expect(resolved.args[3]).toBe('"C:\\Program^ Files\\nodejs\\npm.cmd ^^^"ci^^^""');
  });

  it('spawns a Windows executable directly', () => {
    const files = new Set(['C:\\Program Files\\nodejs\\bun.exe', 'C:\\Program Files\\nodejs\\bun.cmd']);
    expect(resolveCommand('bun', ['install', '--frozen-lockfile'], { platform: 'win32', env: windowsEnv, isFile: path => files.has(path) }))
      .toEqual({ command: 'C:\\Program Files\\nodejs\\bun.exe', args: ['install', '--frozen-lockfile'] });
  });

  it('falls back to <name>.cmd through cmd.exe when PATH has no match', () => {
    const resolved = resolveCommand('yarn', ['add', 'pg'], { platform: 'win32', env: { PATH: '' }, isFile: () => false });
    expect(resolved).toEqual({ command: 'cmd.exe', args: ['/d', '/s', '/c', '"yarn.cmd ^^^"add^^^" ^^^"pg^^^""'], windowsVerbatimArguments: true });
  });

  it('quotes arguments by the CommandLineToArgvW rules', () => {
    expect(quoteWindowsCmdArgument('a b', false)).toBe('^"a^ b^"');
    expect(quoteWindowsCmdArgument('say "hi"', false)).toBe('^"say^ \\^"hi\\^"^"');
    expect(quoteWindowsCmdArgument('dir\\', false)).toBe('^"dir\\\\^"');
    expect(quoteWindowsCmdArgument('>=1.0.0', false)).toBe('^"^>=1.0.0^"');
    expect(quoteWindowsCmdArgument('a&b|c', true)).toBe('^^^"a^^^&b^^^|c^^^"');
  });

  it('streams through the resolved Windows command without a shell', async () => {
    const invocations: { command: string; args: string[]; options: Record<string, unknown> }[] = [];
    const fakeSpawn = ((command: string, args: string[], options: Record<string, unknown>) => {
      invocations.push({ command, args, options });
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
      setImmediate(() => child.emit('close', 0, null));
      return child;
    }) as unknown as typeof import('node:child_process').spawn;
    const run = createStreamingPackageManager(() => undefined, { manager: 'pnpm', spawn: fakeSpawn, platform: 'win32', env: { PATH: '', ComSpec: 'cmd.exe' } });
    await run(['install', '--frozen-lockfile'], process.cwd());
    expect(invocations[0]).toMatchObject({ command: 'cmd.exe', args: ['/d', '/s', '/c', '"pnpm.cmd ^^^"install^^^" ^^^"--frozen-lockfile^^^""'], options: { shell: false, windowsVerbatimArguments: true } });
  });

  it('translates the gateway update / install commands per manager', () => {
    expect(translatePackageManagerArgs('pnpm', ['install', '--frozen-lockfile'])).toEqual(['install', '--frozen-lockfile']);
    expect(translatePackageManagerArgs('npm', ['install', '--frozen-lockfile'])).toEqual(['ci']);
    expect(translatePackageManagerArgs('yarn', ['install'])).toEqual(['install']);
    expect(translatePackageManagerArgs('pnpm', ['update', 'pg'])).toEqual(['update', 'pg']);
    expect(translatePackageManagerArgs('pnpm', ['update', '-r'])).toEqual(['update', '-r']);
    expect(translatePackageManagerArgs('pnpm', ['update', '-r', 'pg'])).toEqual(['update', '-r', 'pg']);
    expect(translatePackageManagerArgs('npm', ['update', '-r', 'pg'])).toEqual(['update', 'pg']);
    expect(() => translatePackageManagerArgs('pnpm', ['add', '-r', 'pg'])).toThrow();
    expect(translatePackageManagerArgs('yarn', ['update', 'pg'])).toEqual(['upgrade', 'pg']);
    expect(translatePackageManagerArgs('npm', ['update'])).toEqual(['update']);
    expect(() => translatePackageManagerArgs('pnpm', ['install', '--ignore-scripts=false'])).toThrow();
    expect(() => translatePackageManagerArgs('pnpm', ['update', '--latest'])).toThrow();
    expect(() => translatePackageManagerArgs('pnpm', ['update', '-D', 'pg'])).toThrow();
  });

  it('maps an unfrozen install (lockfile meant to change) for every manager', () => {
    expect(translatePackageManagerArgs('pnpm', ['install', '--no-frozen-lockfile'])).toEqual(['install', '--no-frozen-lockfile']);
    expect(translatePackageManagerArgs('npm', ['install', '--no-frozen-lockfile'])).toEqual(['install']);
    expect(translatePackageManagerArgs('yarn', ['install', '--no-frozen-lockfile'])).toEqual(['install']);
    expect(translatePackageManagerArgs('bun', ['install', '--no-frozen-lockfile'])).toEqual(['install']);
    expect(() => translatePackageManagerArgs('pnpm', ['install', '--frozen-lockfile', '--no-frozen-lockfile'])).toThrow();
    expect(() => translatePackageManagerArgs('pnpm', ['add', '--no-frozen-lockfile', 'pg'])).toThrow();
  });

  it('runs an unfrozen install without CI for managers that have no such flag', () => {
    const env = { CI: 'true', PATH: '/bin' };
    expect(packageManagerEnv('pnpm', ['install', '--no-frozen-lockfile'], env)).toBe(env);
    expect(packageManagerEnv('npm', ['install', '--frozen-lockfile'], env)).toBe(env);
    expect(packageManagerEnv('npm', ['install', '--no-frozen-lockfile'], env)).toEqual({ PATH: '/bin' });
    expect(packageManagerEnv('bun', ['install', '--no-frozen-lockfile'], { ci: '1' })).toEqual({});
    expect(packageManagerEnv('yarn', ['install', '--no-frozen-lockfile'], env)).toEqual({ PATH: '/bin', YARN_ENABLE_IMMUTABLE_INSTALLS: 'false' });
  });

  it('keeps devDependencies when NODE_ENV=production (production container template)', () => {
    const env = { NODE_ENV: 'production', PATH: '/bin' };
    // pnpm 9/10 and npm otherwise prune devDependencies (e.g. typescript) on every add/remove.
    expect(packageManagerEnv('pnpm', ['add', 'zhin.js-plugin-x'], env)).toEqual({ ...env, npm_config_production: 'false' });
    expect(packageManagerEnv('pnpm', ['remove', 'zhin.js-plugin-x'], env)).toEqual({ ...env, npm_config_production: 'false' });
    expect(packageManagerEnv('npm', ['add', 'zhin.js-plugin-x'], env)).toEqual({ ...env, npm_config_include: 'dev' });
    expect(packageManagerEnv('npm', ['install', '--no-frozen-lockfile'], { ...env, CI: '1' })).toEqual({ ...env, npm_config_include: 'dev' });
    expect(packageManagerEnv('yarn', ['add', 'x'], env)).toBe(env);
    // An explicit choice of the operator wins.
    const explicit = { ...env, NPM_CONFIG_PRODUCTION: 'true' };
    expect(packageManagerEnv('pnpm', ['add', 'x'], explicit)).toBe(explicit);
    const omit = { ...env, npm_config_omit: 'dev' };
    expect(packageManagerEnv('npm', ['add', 'x'], omit)).toBe(omit);
    const development = { NODE_ENV: 'development' };
    expect(packageManagerEnv('pnpm', ['add', 'x'], development)).toBe(development);
  });

  it('passes --no-frozen-lockfile to pnpm and drops CI for npm when spawning', async () => {
    const invocations: { command: string; args: string[]; env: Record<string, unknown> }[] = [];
    const fakeSpawn = ((command: string, args: string[], options: { env: Record<string, unknown> }) => {
      invocations.push({ command, args, env: options.env });
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
      setImmediate(() => child.emit('close', 0, null));
      return child;
    }) as unknown as typeof import('node:child_process').spawn;
    const env = { CI: 'true', PATH: '/bin' };
    await createStreamingPackageManager(() => undefined, { manager: 'pnpm', spawn: fakeSpawn, platform: 'linux', env })(['install', '--no-frozen-lockfile'], process.cwd());
    await createStreamingPackageManager(() => undefined, { manager: 'npm', spawn: fakeSpawn, platform: 'linux', env })(['install', '--no-frozen-lockfile'], process.cwd());
    expect(invocations).toEqual([
      { command: 'pnpm', args: ['install', '--no-frozen-lockfile'], env },
      { command: 'npm', args: ['install'], env: { PATH: '/bin' } },
    ]);
  });
});

describe('quoteWindowsCmdArgument performance', () => {
  it('stays linear on long runs of backslashes (no backtracking regex)', () => {
    const value = `${'\\'.repeat(200_000)}x${'\\'.repeat(200_000)}"`;
    const started = performance.now();
    const quoted = quoteWindowsCmdArgument(value, true);
    expect(quoted.length).toBeGreaterThan(value.length);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
