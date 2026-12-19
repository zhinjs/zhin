// #1250 cli-install-no-project-check: `zhin install`, `zhin uninstall` and `zhin migrate` run at
// the project root only. Outside a project, or from one of its sub-directories, they used to run
// the package transaction there (a stray `.zhin/`, a failed install) or, for migrate, rewrite a
// local plugin package as if it were the project.
import fs from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pm = vi.hoisted(() => ({
  execFileSync: vi.fn(() => ''),
  execSync: vi.fn(() => ''),
  workflow: vi.fn(),
  probe: vi.fn(async () => undefined),
  viaGateway: vi.fn(async () => ({ ok: true })),
}));

vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  execFileSync: pm.execFileSync,
  execSync: pm.execSync,
}));
vi.mock('child_process', async importOriginal => ({
  ...await importOriginal<typeof import('child_process')>(),
  execFileSync: pm.execFileSync,
  execSync: pm.execSync,
}));
vi.mock('@zhin.js/gateway/plugin-management', async importOriginal => ({
  ...await importOriginal<typeof import('@zhin.js/gateway/plugin-management')>(),
  PluginManagementWorkflow: pm.workflow,
}));
vi.mock('../src/utils/gateway.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/utils/gateway.js')>(),
  probeGateway: pm.probe,
  runPackageOperationViaGateway: pm.viaGateway,
}));

const dirs: string[] = [];
let previousCwd: string;
let errors: string[];

beforeEach(async () => {
  vi.resetModules();
  previousCwd = process.cwd();
  errors = [];
  const { logger } = await import('../src/utils/logger.js');
  vi.spyOn(logger, 'error').mockImplementation((...args: unknown[]) => { errors.push(args.map(String).join(' ')); });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`process.exit(${code})`); }) as never);
});

afterEach(async () => {
  process.chdir(previousCwd);
  vi.restoreAllMocks();
  for (const mock of [pm.execFileSync, pm.execSync, pm.workflow, pm.probe, pm.viaGateway]) mock.mockClear();
  process.exitCode = undefined;
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = fs.realpathSync(await mkdtemp(path.join(tmpdir(), 'zinp-')));
  dirs.push(dir);
  return dir;
}

/** A project root with a local plugin package `plugins/foo` (depends on zhin.js) and a `src/` directory. */
async function project(): Promise<{ root: string; plugin: string; src: string }> {
  const root = await tempDir();
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'bot', private: true, dependencies: { 'zhin.js': '^1.0.0' } }));
  await writeFile(path.join(root, 'zhin.config.yml'), 'configVersion: 2\nplugins: {}\n');
  const plugin = path.join(root, 'plugins', 'foo');
  const src = path.join(root, 'src');
  await mkdir(plugin, { recursive: true });
  await mkdir(src);
  await writeFile(path.join(plugin, 'package.json'), JSON.stringify({ name: 'foo', devDependencies: { 'zhin.js': '^1.0.0' } }));
  return { root, plugin, src };
}

/** The directories a refused run must leave alone, with how they looked before. */
async function where(kind: 'empty' | 'src' | 'plugin'): Promise<{ dir: string; root?: string }> {
  if (kind === 'empty') return { dir: await tempDir() };
  const { root, plugin, src } = await project();
  return { dir: kind === 'src' ? src : plugin, root };
}

function expectRefused(dir: string, root: string | undefined, rerun: string): void {
  expect(pm.execFileSync).not.toHaveBeenCalled();
  expect(pm.execSync).not.toHaveBeenCalled();
  expect(pm.workflow).not.toHaveBeenCalled();
  expect(pm.probe).not.toHaveBeenCalled();
  expect(pm.viaGateway).not.toHaveBeenCalled();
  expect(fs.existsSync(path.join(dir, '.zhin'))).toBe(false);
  if (root) {
    expect(fs.existsSync(path.join(root, '.zhin'))).toBe(false);
    expect(errors.join('\n')).toContain(`项目根在 ${root}`);
    expect(errors.join('\n')).toContain(rerun);
  } else {
    expect(errors.join('\n')).toContain('npm create zhin-app');
  }
}

const places = [['empty'], ['src'], ['plugin']] as const;

describe('zhin install outside the project root', () => {
  it.each(places)('refuses (%s) without running the package manager or creating .zhin/', async kind => {
    const { dir, root } = await where(kind);
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    const { installCommand } = await import('../src/commands/install.js');
    await installCommand.parseAsync(['zhin-plugin-x', '--no-enable'], { from: 'user' });
    expect(process.exitCode).toBe(1);
    expectRefused(dir, root, `&& zhin install zhin-plugin-x --no-enable`);
  });

  it('still installs globally from any directory (-g needs no project)', async () => {
    const dir = await tempDir();
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    const { installCommand } = await import('../src/commands/install.js');
    await installCommand.parseAsync(['zhin-plugin-x', '-g'], { from: 'user' });
    expect(pm.execFileSync).toHaveBeenCalledWith('pnpm', ['add', '-g', 'zhin-plugin-x'], expect.objectContaining({ cwd: dir }));
    expect(process.exitCode).toBeUndefined();
  });
});

describe('zhin install: the re-run command keeps a local path pointing at the same directory', () => {
  it('rewrites relative paths relative to the project root and leaves other specs alone', async () => {
    const { root, plugin } = await project();
    const { installRerunCommand } = await import('../src/commands/install.js');
    const plugins = path.dirname(plugin);
    expect(installRerunCommand('.', {}, plugin)).toEqual(['zhin', 'install', './plugins/foo']);
    expect(installRerunCommand('./foo', {}, plugins)).toEqual(['zhin', 'install', './plugins/foo']);
    expect(installRerunCommand('file:../foo', { saveDev: true }, path.join(root, 'src'))).toEqual(['zhin', 'install', 'file:./foo', '--save-dev']);
    expect(installRerunCommand('../..', {}, plugin)).toEqual(['zhin', 'install', '.']);
    expect(installRerunCommand('zhin-plugin-x@1', { enable: false, dryRun: true }, plugin)).toEqual(['zhin', 'install', 'zhin-plugin-x@1', '--no-enable', '--dry-run']);
  });
});

describe('zhin uninstall outside the project root', () => {
  it.each(places)('refuses (%s) without running the package transaction or creating .zhin/', async kind => {
    const { dir, root } = await where(kind);
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    const { uninstallCommand } = await import('../src/commands/uninstall.js');
    await expect(uninstallCommand.parseAsync(['plugin', 'foo', '--remove-pkg'], { from: 'user' })).rejects.toThrow('process.exit(1)');
    expectRefused(dir, root, '&& zhin uninstall plugin foo --remove-pkg');
  });

  it('refuses the automatic form from a plugin package too', async () => {
    const { root, plugin } = await project();
    vi.spyOn(process, 'cwd').mockReturnValue(plugin);
    const { uninstallCommand } = await import('../src/commands/uninstall.js');
    await expect(uninstallCommand.parseAsync(['foo'], { from: 'user' })).rejects.toThrow('process.exit(1)');
    expectRefused(plugin, root, '&& zhin uninstall foo');
  });
});

describe('zhin uninstall adapter re-run command', () => {
  it('leaves out --remove-dir, which the adapter subcommand does not take', async () => {
    const { root, plugin } = await project();
    vi.spyOn(process, 'cwd').mockReturnValue(plugin);
    const { uninstallCommand } = await import('../src/commands/uninstall.js');
    await expect(uninstallCommand.parseAsync(['--remove-dir', 'adapter', 'icqq', '--remove-pkg'], { from: 'user' })).rejects.toThrow('process.exit(1)');
    expectRefused(plugin, root, '&& zhin uninstall adapter icqq --remove-pkg');
    expect(errors.join('\n')).not.toContain('--remove-dir');
  });
});

describe('zhin migrate outside the project root', () => {
  it.each(places)('refuses (%s) without touching package.json, directories or the package manager', async kind => {
    const { dir, root } = await where(kind);
    const manifest = path.join(dir, 'package.json');
    const before = fs.existsSync(manifest) ? await readFile(manifest, 'utf8') : undefined;
    process.chdir(dir); // migrate reads the working directory when the module loads
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['--no-install'], { from: 'user' });
    expect(process.exitCode).toBe(1);
    expectRefused(dir, root, '&& zhin migrate --no-install');
    expect(fs.existsSync(manifest) ? await readFile(manifest, 'utf8') : undefined).toBe(before);
    expect(fs.readdirSync(dir).filter(name => name !== 'package.json')).toEqual([]);
  });

  it('still migrates a legacy project that only declares the old zhin package', async () => {
    const dir = await tempDir();
    await writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'old-bot', dependencies: { zhin: '^0.9.0' } }));
    process.chdir(dir);
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['--dry-run', '--no-install'], { from: 'user' });
    expect(errors).toEqual([]);
    expect(process.exitCode ?? 0).toBe(0);
  });

  it('refuses a local plugin package inside a legacy zhin project', async () => {
    const root = await tempDir();
    await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'old-bot', dependencies: { zhin: '^0.9.0' } }));
    await writeFile(path.join(root, 'zhin.config.ts'), 'export default {};\n');
    const plugin = path.join(root, 'plugins', 'foo');
    await mkdir(plugin, { recursive: true });
    const manifest = JSON.stringify({ name: 'foo', devDependencies: { zhin: '^0.9.0' } });
    await writeFile(path.join(plugin, 'package.json'), manifest);
    process.chdir(plugin);
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['--no-install'], { from: 'user' });
    expect(process.exitCode).toBe(1);
    expectRefused(plugin, root, '&& zhin migrate --no-install');
    expect(await readFile(path.join(plugin, 'package.json'), 'utf8')).toBe(manifest);
    expect(fs.readdirSync(plugin)).toEqual(['package.json']);
  });
});
