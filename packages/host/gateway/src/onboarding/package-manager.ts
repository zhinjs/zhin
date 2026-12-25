import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { join, win32 } from 'node:path';

export type PackageManagerName = 'pnpm' | 'npm' | 'yarn' | 'bun';

const LOCKFILES: readonly (readonly [string, PackageManagerName])[] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lockb', 'bun'],
  ['bun.lock', 'bun'],
  ['package-lock.json', 'npm'],
];

/** `package.json#packageManager`, then lockfiles; pnpm is the scaffold default. */
export async function detectPackageManager(projectRoot: string): Promise<PackageManagerName> {
  try {
    const manifest = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8')) as { packageManager?: unknown };
    const declared = typeof manifest.packageManager === 'string' ? manifest.packageManager.split('@')[0] : undefined;
    if (declared === 'pnpm' || declared === 'npm' || declared === 'yarn' || declared === 'bun') return declared;
  } catch { /* fall through to lockfiles */ }
  for (const [file, name] of LOCKFILES) {
    if (await access(join(projectRoot, file)).then(() => true, () => false)) return name;
  }
  return 'pnpm';
}

/**
 * Maps the workflow's pnpm invocation (`add|remove [-w] [-D | --save-prod] [--save-exact] <spec>`) and the gateway's
 * `update [-w] [<name>…]` / `install [--frozen-lockfile | --no-frozen-lockfile]` to another manager.
 * Unknown flags are refused rather than forwarded.
 */
export function translatePackageManagerArgs(manager: PackageManagerName, args: readonly string[]): readonly string[] {
  const [command, ...rest] = args;
  if (command === 'install') {
    const frozen = rest.includes('--frozen-lockfile');
    // `--no-frozen-lockfile`: the install is meant to change the lockfile, even where the manager
    // freezes it by default (pnpm with `CI` set). npm / yarn / bun take no such flag: their child
    // process runs without `CI` instead ({@link packageManagerEnv}).
    const unfrozen = rest.includes('--no-frozen-lockfile');
    if (rest.some(arg => arg !== '--frozen-lockfile' && arg !== '--no-frozen-lockfile') || (frozen && unfrozen) || rest.length > 1) {
      throw new Error('Unsupported package-manager flag');
    }
    if (unfrozen) return manager === 'pnpm' ? ['install', '--no-frozen-lockfile'] : ['install'];
    if (!frozen) return ['install'];
    return manager === 'npm' ? ['ci'] : ['install', '--frozen-lockfile'];
  }
  if (command !== 'add' && command !== 'remove' && command !== 'update') throw new Error(`Unsupported package-manager command: ${String(command)}`);
  const workspace = rest.includes('-w');
  const dev = rest.includes('-D');
  // `-r` (update only): every package of a pnpm workspace; other managers have no pnpm workspace.
  const recursive = rest.includes('-r');
  // `--save-exact` (add only): write the resolved version without a `^` range (#1250).
  const exact = rest.includes('--save-exact');
  // `--save-prod` (add only): move a devDependency to `dependencies`. yarn and bun have no such
  // flag and leave it where it is; the workflow removes and adds it again.
  const prod = rest.includes('--save-prod');
  const specs = rest.filter(arg => arg !== '-w' && arg !== '-D' && arg !== '-r' && arg !== '--save-exact' && arg !== '--save-prod');
  if (specs.some(spec => spec.startsWith('-'))) throw new Error('Unsupported package-manager flag');
  if (prod && (dev || command !== 'add')) throw new Error('Unsupported package-manager flag');
  if (command === 'update') {
    if (dev || exact) throw new Error('Unsupported package-manager flag');
    switch (manager) {
      case 'pnpm': return ['update', ...(recursive ? ['-r'] : []), ...(workspace ? ['-w'] : []), ...specs];
      case 'npm': return ['update', ...specs];
      case 'yarn': return ['upgrade', ...specs];
      case 'bun': return ['update', ...specs];
    }
  }
  if (command !== 'add' && command !== 'remove') throw new Error('unreachable');
  if (recursive || (exact && command !== 'add')) throw new Error('Unsupported package-manager flag');
  switch (manager) {
    case 'pnpm': return [command, ...(workspace ? ['-w'] : []), ...(dev ? ['-D'] : []), ...(prod ? ['--save-prod'] : []), ...(exact ? ['--save-exact'] : []), ...specs];
    case 'npm': return [command === 'add' ? 'install' : 'uninstall', ...(dev ? ['--save-dev'] : []), ...(prod ? ['--save-prod'] : []), ...(exact ? ['--save-exact'] : []), ...specs];
    case 'yarn': return [command, ...(workspace ? ['-W'] : []), ...(dev ? ['-D'] : []), ...(exact ? ['--exact'] : []), ...specs];
    case 'bun': return [command, ...(dev ? ['-d'] : []), ...(exact ? ['--exact'] : []), ...specs];
  }
}

/**
 * The environment of one package-manager run. An unfrozen install (`install --no-frozen-lockfile`)
 * of a manager without that flag runs without `CI` (and with yarn's immutable installs off), so a
 * CI environment does not refuse the lockfile change it exists to make.
 *
 * Under `NODE_ENV=production` (the production container template) pnpm 9 and npm leave out
 * devDependencies and prune the ones already installed on every `add` / `remove` / `update`, so
 * installing one plugin from the Console would delete e.g. `typescript`, which the instance needs
 * to compile Console pages. Dependency changes keep devDependencies unless the
 * environment already says otherwise (`npm_config_production` / `npm_config_include` / `npm_config_omit`);
 * a `production` / `omit` set only in `.npmrc` is overridden. Yarn classic is left alone: yarn berry
 * rejects unknown `YARN_*` settings, so `YARN_PRODUCTION` cannot be set blindly.
 */
export function packageManagerEnv(manager: PackageManagerName, args: readonly string[], env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  let next = env;
  if (manager !== 'pnpm' && args[0] === 'install' && args.includes('--no-frozen-lockfile')) {
    next = {};
    for (const [key, value] of Object.entries(env)) if (key.toUpperCase() !== 'CI') next[key] = value;
    if (manager === 'yarn') next.YARN_ENABLE_IMMUTABLE_INSTALLS = 'false';
  }
  return keepDevDependencies(manager, next);
}

function keepDevDependencies(manager: PackageManagerName, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (env.NODE_ENV !== 'production') return env;
  const set = (name: string) => Object.keys(env).some(key => key.toLowerCase() === name);
  if (manager === 'pnpm' && !set('npm_config_production') && !set('npm_config_prod') && !set('npm_config_dev')) {
    return { ...env, npm_config_production: 'false' };
  }
  if (manager === 'npm' && !set('npm_config_include') && !set('npm_config_omit') && !set('npm_config_production')) {
    return { ...env, npm_config_include: 'dev' };
  }
  return env;
}

/** How to spawn one command without `shell: true`. */
export interface ResolvedCommand {
  readonly command: string;
  readonly args: readonly string[];
  /** Set for `cmd.exe /d /s /c "…"`: the command line is already quoted. */
  readonly windowsVerbatimArguments?: boolean;
}

export interface ResolveCommandOptions {
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  /** File probe; defaults to a synchronous `stat().isFile()`. */
  readonly isFile?: (path: string) => boolean;
}

// cmd.exe metacharacters (same set as cross-spawn).
const CMD_META = /([()\][%!^"`<>&|;, *?])/gu;

/** Quotes one argument for `CommandLineToArgvW`, then escapes cmd metacharacters. */
export function quoteWindowsCmdArgument(argument: string, doubleEscape: boolean): string {
  // Single linear pass (no backtracking regex): backslashes before a quote and trailing
  // backslashes (they precede the closing quote) are doubled; quotes are escaped.
  let body = '';
  let backslashes = 0;
  for (const char of argument) {
    if (char === '\\') {
      backslashes += 1;
      continue;
    }
    if (char === '"') {
      body += '\\'.repeat(backslashes * 2) + '\\"';
    } else {
      body += '\\'.repeat(backslashes) + char;
    }
    backslashes = 0;
  }
  body += '\\'.repeat(backslashes * 2);
  const quoted = `"${body}"`.replace(CMD_META, '^$1');
  // Package-manager shims (`pnpm.cmd`) re-expand `%*`, so metacharacters are parsed twice.
  return doubleEscape ? quoted.replace(CMD_META, '^$1') : quoted;
}

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find(item => item.toUpperCase() === name);
  return key === undefined ? undefined : env[key];
}

function defaultIsFile(path: string): boolean {
  try { return statSync(path).isFile(); } catch { return false; }
}

/**
 * Resolves a package-manager command for `spawn` / `execFile` without a shell. POSIX: unchanged.
 * Windows: `PATH` × `PATHEXT` lookup; an `.exe` / `.com` runs directly, a `.cmd` / `.bat` shim
 * (or an unresolved name, assumed to be `<name>.cmd`) runs through `cmd.exe /d /s /c` with every
 * argument quoted and its metacharacters escaped, since Node refuses to spawn batch files directly.
 */
export function resolveCommand(name: string, args: readonly string[], options: ResolveCommandOptions = {}): ResolvedCommand {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') return Object.freeze({ command: name, args: Object.freeze([...args]) });
  const env = options.env ?? process.env;
  const isFile = options.isFile ?? defaultIsFile;
  const extensions = (envValue(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';').map(ext => ext.trim()).filter(Boolean);
  const directories = (envValue(env, 'PATH') ?? '').split(';').map(dir => dir.trim().replace(/^"(.*)"$/u, '$1')).filter(Boolean);
  let resolved: string | undefined;
  if (/[\\/]/u.test(name) || win32.extname(name)) resolved = name;
  else {
    search: for (const directory of directories) {
      for (const extension of extensions) {
        const candidate = win32.join(directory, `${name}${extension.toLowerCase()}`);
        if (isFile(candidate)) { resolved = candidate; break search; }
      }
    }
  }
  const target = resolved ?? `${name}.cmd`;
  const extension = win32.extname(target).toLowerCase();
  if (extension === '.exe' || extension === '.com') return Object.freeze({ command: target, args: Object.freeze([...args]) });
  const doubleEscape = extension === '.cmd' || extension === '.bat';
  const line = [win32.normalize(target).replace(CMD_META, '^$1'), ...args.map(arg => quoteWindowsCmdArgument(arg, doubleEscape))].join(' ');
  return Object.freeze({
    command: envValue(env, 'COMSPEC') ?? 'cmd.exe',
    args: Object.freeze(['/d', '/s', '/c', `"${line}"`]),
    windowsVerbatimArguments: true,
  });
}

export type PackageManagerOutput = (stream: 'stdout' | 'stderr', chunk: string) => void;

export interface StreamingPackageManagerOptions {
  /** Fixed manager; otherwise detected per project root. */
  readonly manager?: PackageManagerName;
  /** Injection point for tests. */
  readonly spawn?: typeof spawn;
  readonly env?: NodeJS.ProcessEnv;
  /** Platform used for command resolution (tests). */
  readonly platform?: NodeJS.Platform;
}

/**
 * An `installDependencies` implementation for `PluginManagementWorkflow` that streams output.
 * No shell: the command and every argument are passed as an argv array.
 */
export function createStreamingPackageManager(
  output: PackageManagerOutput,
  options: StreamingPackageManagerOptions = {},
): (args: readonly string[], projectRoot: string) => Promise<void> {
  const run = options.spawn ?? spawn;
  return async (args, projectRoot) => {
    const manager = options.manager ?? await detectPackageManager(projectRoot);
    const argv = translatePackageManagerArgs(manager, args);
    await new Promise<void>((resolvePromise, reject) => {
      const env = packageManagerEnv(manager, args, options.env ?? process.env);
      const resolved = resolveCommand(manager, argv, { env, ...(options.platform ? { platform: options.platform } : {}) });
      const child = run(resolved.command, [...resolved.args], {
        cwd: projectRoot,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
        windowsHide: true,
        ...(resolved.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      });
      child.stdout?.setEncoding('utf8');
      child.stderr?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => output('stdout', chunk));
      child.stderr?.on('data', (chunk: string) => output('stderr', chunk));
      child.once('error', reject);
      child.once('close', (code, signal) => {
        if (code === 0) resolvePromise();
        else reject(new Error(`${manager} ${argv[0]} exited with ${signal ?? `code ${code}`}`));
      });
    });
  };
}
