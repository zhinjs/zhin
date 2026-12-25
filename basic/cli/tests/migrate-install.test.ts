import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { execSync } = vi.hoisted(() => ({ execSync: vi.fn((_command: string, _options?: unknown) => '') }));
// The registry's latest @zhin.js/cli: older than the running CLI unless a test says otherwise.
const cliRelease = vi.hoisted(() => ({ latest: '0.0.1' }));

/** A fake installer: links every declared dependency into node_modules at `version`. */
function installEverything(version = '9.4.2', overrides: Record<string, string> = {}) {
  return (_command: string, options?: unknown) => {
    const cwd = (options as { cwd: string }).cwd;
    const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
    for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
      mkdirSync(join(cwd, 'node_modules', name), { recursive: true });
      writeFileSync(join(cwd, 'node_modules', name, 'package.json'), JSON.stringify({ name, version: overrides[name] ?? version }));
    }
    return '';
  };
}
vi.mock('child_process', () => ({ execSync }));
vi.mock('../src/utils/registry-version.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/utils/registry-version.js')>(),
  npmRegistryLookup: (name: string, spec?: string) => name === 'zhin.js' && spec === '1.11.24'
    ? { version: spec, dependencies: { '@zhin.js/console': '3.2.0' } }
    : { version: name === '@zhin.js/cli' ? cliRelease.latest : '9.4.2', dependencies: {} },
}));

let directory: string;
let previousCwd: string;
let previousExitCode: typeof process.exitCode;

beforeEach(() => {
  vi.resetModules();
  cliRelease.latest = '0.0.1';
  execSync.mockReset();
  execSync.mockImplementation(installEverything());
  previousCwd = process.cwd();
  previousExitCode = process.exitCode;
  process.exitCode = 0;
  directory = realpathSync(mkdtempSync(join(tmpdir(), 'zhin-migrate-install-')));
  process.chdir(directory);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  process.chdir(previousCwd);
  process.exitCode = previousExitCode;
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

describe('migration installer admission', () => {
  it.each([{ args: [] }, { args: ['--dry-run'] }])('rejects npm-only workspace dependencies before writing or installing ($args)', async ({ args }) => {
    const original = JSON.stringify({ dependencies: { 'zhin.js': '^1.1.0', '@zhin.js/tool': 'workspace:*' } }, null, 4) + '\n';
    writeFileSync(join(directory, 'package.json'), original);
    writeFileSync(join(directory, 'package-lock.json'), '{"lockfileVersion":3}\n');
    const { migrateCommand } = await import('../src/commands/migrate.js');
    const { logger } = await import('../src/utils/logger.js');
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    await migrateCommand.parseAsync(['node', 'zhin', ...args]);
    expect(process.exitCode).toBe(1);
    expect(execSync).not.toHaveBeenCalled();
    expect(readFileSync(join(directory, 'package.json'), 'utf8')).toBe(original);
    expect(readFileSync(join(directory, 'package-lock.json'), 'utf8')).toBe('{"lockfileVersion":3}\n');
    expect(readdirSync(directory).sort()).toEqual(['package-lock.json', 'package.json']);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('npm 不支持 workspace:'));
    expect(error).toHaveBeenCalledWith(expect.stringContaining('--no-install'));
  });

  it('allows an explicit manifest-only migration without selecting an installer', async () => {
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ dependencies: { 'zhin.js': '^1.1.0', '@zhin.js/tool': 'workspace:*' } }));
    writeFileSync(join(directory, 'package-lock.json'), '{}');
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin', '--no-install']);
    expect(process.exitCode).toBe(0);
    expect(execSync).not.toHaveBeenCalled();
    expect(JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')).dependencies)
      .toEqual({ 'zhin.js': '^9.4.2', '@zhin.js/tool': 'workspace:*' });
  });

  it.each([false, true])('preserves supported npm/pnpm installer selection (pnpm lock: %s)', async pnpm => {
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ dependencies: {
      'zhin.js': '^1.1.0', ...(pnpm ? { '@zhin.js/tool': 'workspace:*' } : {}),
    } }));
    writeFileSync(join(directory, 'package-lock.json'), '{}');
    if (pnpm) writeFileSync(join(directory, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin']);
    expect(process.exitCode).toBe(0);
    expect(execSync).toHaveBeenCalledExactlyOnceWith(pnpm ? 'pnpm install --no-frozen-lockfile' : 'npm install', {
      cwd: directory, stdio: 'inherit',
    });
  });

  it.each([false, true])('previews a supported install without changing files or invoking it (pnpm lock: %s)', async pnpm => {
    const original = JSON.stringify({ dependencies: { 'zhin.js': '^1.1.0' } }, null, 4) + '\n';
    writeFileSync(join(directory, 'package.json'), original);
    writeFileSync(join(directory, 'package-lock.json'), '{}');
    if (pnpm) writeFileSync(join(directory, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin', '--dry-run']);
    expect(process.exitCode).toBe(0);
    expect(execSync).not.toHaveBeenCalled();
    expect(readFileSync(join(directory, 'package.json'), 'utf8')).toBe(original);
    expect(vi.mocked(console.log).mock.calls.flat().join('\n')).toContain(pnpm ? 'pnpm install --no-frozen-lockfile' : 'npm install');
  });
});

describe('migrate dry-run and config-version guidance', () => {
  it('a dry-run says nothing changed, keeps pins and points a v1 project to migrate instances', async () => {
    const original = JSON.stringify({ dependencies: { 'zhin.js': '^1.1.0', '@zhin.js/skill': '1.1.6' } }, null, 2);
    writeFileSync(join(directory, 'package.json'), original);
    writeFileSync(join(directory, 'zhin.config.yml'), 'plugins:\n  reminder:\n    token: synthetic-secret\n');
    writeFileSync(join(directory, 'pnpm-lock.yaml'), '');
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin', '--dry-run']);
    const output = vi.mocked(console.log).mock.calls.map(args => args.join(' ')).join('\n');
    expect(output).toContain('dry-run 结束：未写入任何文件，也未安装依赖');
    expect(output).not.toContain('迁移完成');
    expect(output).not.toContain('@zhin.js/skill: 1.1.6 →');
    expect(output).toContain('zhin.js: ^1.1.0 → ^9.4.2');
    expect(output).toContain('zhin migrate instances --apply');
    expect(output).not.toContain('synthetic-secret');
    expect(execSync).not.toHaveBeenCalled();
    expect(readFileSync(join(directory, 'package.json'), 'utf8')).toBe(original);
  });

  it('help explains the config-version migration and the unrelated runtime migrate', async () => {
    const { migrateCommand } = await import('../src/commands/migrate.js');
    let help = '';
    migrateCommand.configureOutput({ writeOut: value => { help += value; } });
    migrateCommand.outputHelp();
    expect(help).toContain('configVersion');
    expect(help).toContain('zhin migrate instances --apply');
    expect(help).toContain('--include-pinned');
    expect(help).toContain('zhin runtime migrate');
  });
});

describe('migrate says whether the project can start', () => {
  const page = "import { definePage } from '@zhin.js/console-contract';\nexport const meta = definePage({ title: 'bot' });\nexport default () => null;\n";
  // What create-zhin-app 1.3.19 wrote.
  const scaffold = (extra: Record<string, string> = {}) => {
    mkdirSync(join(directory, 'pages/index'), { recursive: true });
    mkdirSync(join(directory, 'pages/nav'), { recursive: true });
    writeFileSync(join(directory, 'pages/index/index.tsx'), page);
    writeFileSync(join(directory, 'pages/nav/index.tsx'), "import type { NavSlotProps } from '@zhin.js/console-contract';\nexport default (props: NavSlotProps) => props.current;\n");
    writeFileSync(join(directory, 'zhin.config.yml'), 'configVersion: 2\nplugins: {}\n');
    writeFileSync(join(directory, 'pnpm-lock.yaml'), '');
    writeFileSync(join(directory, 'package.json'), JSON.stringify({
      dependencies: { 'zhin.js': '^1.11.20', '@zhin.js/console-contract': '^1.5.3', '@zhin.js/layout': '^1.1.34', '@zhin.js/page': '^1.3.10', ...extra },
      zhin: { protocol: 1, type: 'plugin', features: [{ package: '@zhin.js/page', api: '^1.0.0' }, { package: '@zhin.js/layout', api: '^1.0.0' }, { package: '@zhin.js/skill', api: '^1.0.0' }], plugins: [] },
    }, null, 2));
  };
  const output = () => vi.mocked(console.log).mock.calls.map(args => args.join(' ')).join('\n');
  /** Installs what each range asks for: a bot project also gets the CLI and gateway at their own versions. */
  beforeEach(() => {
    execSync.mockImplementation((command, options) => {
      const { dependencies } = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
      return installEverything('9.4.2', Object.fromEntries(Object.entries(dependencies).map(([name, range]) => [name, range.replace(/^\^/u, '')])))(command, options);
    });
  });

  it('moves an old scaffold onto @zhin.js/console and reports success', async () => {
    scaffold();
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin']);
    expect(readFileSync(join(directory, 'pages/index/index.tsx'), 'utf8')).toBe(page.replace('@zhin.js/console-contract', '@zhin.js/console/plugin'));
    expect(readFileSync(join(directory, 'pages/nav/index.tsx'), 'utf8')).toContain("from '@zhin.js/console/plugin'");
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    expect(manifest.dependencies).toMatchObject({ 'zhin.js': '^9.4.2', '@zhin.js/console': '^9.4.2' });
    expect(Object.keys(manifest.dependencies).filter(name => /console-contract|page|layout/u.test(name))).toEqual([]);
    expect(manifest.zhin.features).toEqual([
      { package: '@zhin.js/console', feature: 'page', api: '^1.0.0' },
      { package: '@zhin.js/console', feature: 'layout', api: '^1.0.0' },
      { package: '@zhin.js/skill', api: '^1.0.0' },
    ]);
    expect(output()).toContain('✅ 迁移完成');
    expect(process.exitCode).toBe(0);
  });

  it('a dry-run lists the same edits and writes none', async () => {
    scaffold();
    const before = readFileSync(join(directory, 'package.json'), 'utf8');
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin', '--dry-run']);
    expect(output()).toContain("[dry-run] pages/index/index.tsx:1 '@zhin.js/console-contract' → '@zhin.js/console/plugin'");
    expect(output()).toContain('[dry-run] package.json dependencies: @zhin.js/page → @zhin.js/console');
    expect(output()).toContain('没有依赖已并入或停更的 @zhin.js 包');
    expect(readFileSync(join(directory, 'package.json'), 'utf8')).toBe(before);
    expect(readFileSync(join(directory, 'pages/index/index.tsx'), 'utf8')).toBe(page);
  });

  it('is not done while an edit is left to the user, whose dependency it keeps', async () => {
    scaffold({ '@zhin.js/isolate': '^1.0.0' });
    writeFileSync(join(directory, 'index.ts'), "import { PageIndex } from '@zhin.js/page';\nexport default PageIndex;\n");
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin']);
    expect(readFileSync(join(directory, 'index.ts'), 'utf8')).toContain("from '@zhin.js/page'");
    expect(JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')).dependencies).toHaveProperty(['@zhin.js/page']);
    expect(output()).toContain("index.ts:1 '@zhin.js/page'");
    expect(output()).toContain('✗ 迁移未完成：「已停更的 Zhin 包」列出的 3 处要手动改');
    expect(output()).not.toContain('✅');
    expect(process.exitCode).toBe(1);
  });

  it('leaves a project alone whose locked zhin.js still needs the old packages', async () => {
    scaffold({ 'zhin.js': '1.11.20' });
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin', '--no-install']);
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    expect(manifest.dependencies).toMatchObject({ 'zhin.js': '1.11.20', '@zhin.js/page': '^1.3.10' });
    expect(manifest.zhin.features[0]).toEqual({ package: '@zhin.js/page', api: '^1.0.0' });
    expect(readFileSync(join(directory, 'pages/index/index.tsx'), 'utf8')).toBe(page);
    expect(process.exitCode).toBe(0);
  });

  it('takes the console a locked zhin.js brings, not the latest', async () => {
    scaffold({ 'zhin.js': '1.11.24' });
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin', '--no-install']);
    expect(JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')).dependencies)
      .toMatchObject({ 'zhin.js': '1.11.24', '@zhin.js/console': '3.2.0' });
  });

  it('is not done while the configuration is still v1', async () => {
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ dependencies: { 'zhin.js': '^1.1.0' } }));
    writeFileSync(join(directory, 'zhin.config.yml'), 'plugins:\n  reminder:\n    token: x\n');
    writeFileSync(join(directory, 'pnpm-lock.yaml'), '');
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin']);
    expect(output()).toContain('✗ 迁移未完成：配置还要转换为 v2');
    expect(output()).toContain('zhin migrate instances --apply');
    expect(process.exitCode).toBe(1);
  });
});

describe('migrate verifies what the install actually installed (#1250)', () => {
  it('lists each package before → after and succeeds when every declared range is installed', async () => {
    // pnpm 11 (release-age gate on by default) is pinned: the exclusion below depends on it.
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ packageManager: 'pnpm@11.27.1', dependencies: { 'zhin.js': '^1.1.0' } }));
    writeFileSync(join(directory, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    writeFileSync(join(directory, 'pnpm-workspace.yaml'), "packages:\n  - '.'\n");
    mkdirSync(join(directory, 'node_modules', 'zhin.js'), { recursive: true });
    writeFileSync(join(directory, 'node_modules', 'zhin.js', 'package.json'), JSON.stringify({ name: 'zhin.js', version: '1.1.27' }));
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin']);
    const output = vi.mocked(console.log).mock.calls.map(args => args.join(' ')).join('\n');
    expect(process.exitCode).toBe(0);
    expect(output).toContain('实际安装的版本');
    expect(output).toContain('zhin.js: 1.1.27 → 9.4.2');
    expect(output).toContain('迁移完成');
    // pnpm 11 would hold the fresh release back: migrate lists it for minimumReleaseAgeExclude.
    expect(readFileSync(join(directory, 'pnpm-workspace.yaml'), 'utf8')).toContain("- zhin.js@9.4.2");
  });

  it('fails with the cause when the install kept the old version (minimumReleaseAge)', async () => {
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ dependencies: { 'zhin.js': '^1.1.0' } }));
    writeFileSync(join(directory, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    writeFileSync(join(directory, 'pnpm-workspace.yaml'), 'minimumReleaseAge: 1440\nminimumReleaseAgeExclude:\n  - left-pad\n');
    mkdirSync(join(directory, 'node_modules', 'zhin.js'), { recursive: true });
    writeFileSync(join(directory, 'node_modules', 'zhin.js', 'package.json'), JSON.stringify({ name: 'zhin.js', version: '1.1.27' }));
    execSync.mockImplementation(installEverything('9.4.2', { 'zhin.js': '1.1.27' }));
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin']);
    const output = vi.mocked(console.log).mock.calls.map(args => args.join(' ')).join('\n');
    expect(process.exitCode).toBe(1);
    expect(output).toContain('zhin.js: 1.1.27（未变化）');
    expect(output).toContain('minimumReleaseAge');
    expect(output).toContain('迁移未完成');
    expect(output).not.toContain('✅ 迁移完成');
  });

  it('names a conflicting pnpm.overrides entry as the cause', async () => {
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ dependencies: { 'zhin.js': '^1.1.0', '@zhin.js/core': '^1.0.0' }, pnpm: { overrides: { '@zhin.js/core': 'link:../core' } } }));
    writeFileSync(join(directory, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    execSync.mockImplementation(installEverything('9.4.2', { '@zhin.js/core': '1.0.0' }));
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin']);
    const output = vi.mocked(console.log).mock.calls.map(args => args.join(' ')).join('\n');
    expect(process.exitCode).toBe(1);
    expect(output).toContain('overrides 把 @zhin.js/core 固定为 link:../core');
  });
});

describe('migrate keeps the current scaffold layout (#1250)', () => {
  it('creates no src/plugins and no AI bootstrap files in a project without AI; output is Chinese', async () => {
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ dependencies: { 'zhin.js': '^1.1.0' } }));
    writeFileSync(join(directory, 'zhin.config.yml'), 'configVersion: 2\nplugins: {}\n');
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin', '--no-install']);
    const entries = readdirSync(directory).sort();
    expect(entries).toContain('data');
    expect(entries).toContain('plugins');
    expect(entries).not.toContain('src');
    for (const file of ['SOUL.md', 'TOOLS.md', 'AGENTS.md']) expect(entries).not.toContain(file);
    const output = vi.mocked(console.log).mock.calls.map(args => args.join(' ')).join('\n');
    expect(output).toContain('检查目录结构');
    expect(output).toContain('项目未启用 AI，不需要引导文件');
    expect(output).not.toMatch(/Ensure directory|Upgrade bootstrap|Install dependencies|Migration complete|Next steps/);
  });

  it('creates the bootstrap files for a project with AI', async () => {
    writeFileSync(join(directory, 'package.json'), JSON.stringify({ dependencies: { 'zhin.js': '^1.1.0', '@zhin.js/agent': '^1.0.0' } }));
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin', '--no-install']);
    for (const file of ['SOUL.md', 'TOOLS.md', 'AGENTS.md']) expect(readdirSync(directory)).toContain(file);
  });
});

describe('migrate runs with an up-to-date CLI (#1250 migrate-runs-installed-old-cli)', () => {
  const project = () => {
    const original = JSON.stringify({ dependencies: { 'zhin.js': '^1.1.0' } }, null, 2);
    writeFileSync(join(directory, 'package.json'), original);
    writeFileSync(join(directory, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    return original;
  };
  const output = () => vi.mocked(console.log).mock.calls.map(args => args.join(' ')).join('\n');

  it('only warns when the running CLI is older than the registry release, then migrates (#1250 b116 M3)', async () => {
    project();
    cliRelease.latest = '99.0.0';
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin']);
    expect(process.exitCode).toBe(0);
    expect(output()).toContain('registry 最新版本是 99.0.0');
    // The latest CLI is the first advice; the release-age caveat says why npx / dlx.
    const advice = output();
    expect(advice.indexOf('npx @zhin.js/cli@latest migrate')).toBeGreaterThan(-1);
    expect(advice.indexOf('npx @zhin.js/cli@latest migrate')).toBeLessThan(advice.indexOf('pnpm add @zhin.js/cli@latest'));
    expect(advice).toContain('pnpm dlx @zhin.js/cli@latest migrate');
    expect(advice).toContain('minimumReleaseAge');
    expect(advice).not.toContain('--allow-outdated-cli');
    // It carried on: installed and upgraded the project.
    expect(execSync).toHaveBeenCalledOnce();
    expect(JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')).dependencies['zhin.js']).toBe('^9.4.2');
  });

  it('only warns in a dry-run too, and changes nothing', async () => {
    const original = project();
    cliRelease.latest = '99.0.0';
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin', '--dry-run']);
    expect(process.exitCode).toBe(0);
    expect(output()).toContain('registry 最新版本是 99.0.0');
    expect(output()).toContain('dry-run 结束');
    expect(execSync).not.toHaveBeenCalled();
    expect(readFileSync(join(directory, 'package.json'), 'utf8')).toBe(original);
  });

  it('no longer accepts --allow-outdated-cli', async () => {
    project();
    const { migrateCommand } = await import('../src/commands/migrate.js');
    expect(migrateCommand.options.some(option => option.long === '--allow-outdated-cli')).toBe(false);
  });

  it('continues silently with a current CLI', async () => {
    project();
    const { migrateCommand } = await import('../src/commands/migrate.js');
    await migrateCommand.parseAsync(['node', 'zhin', '--no-install']);
    expect(process.exitCode).toBe(0);
    expect(output()).not.toContain('registry 最新版本是');
  });
});
