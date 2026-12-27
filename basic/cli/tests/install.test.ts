import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import {
  buildInstallArgs,
  directInstallResult,
  enablePluginInProjectConfig,
  extractPluginName,
  previewEnablePlugin,
  resolvePluginNameForEnable,
  installCommand,
  stripNpmVersion,
} from '../src/commands/install.js';
import { setCliFlags } from '../src/utils/cli-flags.js';

const tmpRoots: string[] = [];

async function makeTempProject(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zhin-install-'));
  tmpRoots.push(root);
  return root;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tmpRoots.splice(0).map((root) => fs.remove(root)));
});

describe('install command plugin enable helpers', () => {
  it('keeps scoped package names and strips only version suffixes', () => {
    expect(stripNpmVersion('@zhin.js/adapter-telegram@latest')).toBe('@zhin.js/adapter-telegram');
    expect(stripNpmVersion('@scope/plugin@1.2.3')).toBe('@scope/plugin');
    expect(stripNpmVersion('zhin.js-plugin-rss@^1.0.0')).toBe('zhin.js-plugin-rss');
    expect(extractPluginName('@zhin.js/adapter-telegram@latest', 'npm')).toBe('@zhin.js/adapter-telegram');
  });

  it('previews YAML config changes without writing', async () => {
    const root = await makeTempProject();
    await fs.writeFile(path.join(root, 'zhin.config.yml'), 'configVersion: 2\nplugins: {example: example}\nexample: {}\n');

    const preview = previewEnablePlugin(root, '@zhin.js/adapter-telegram');
    const content = await fs.readFile(path.join(root, 'zhin.config.yml'), 'utf8');

    expect(preview.status).toBe('enabled');
    expect(preview.message).toContain('@zhin.js/adapter-telegram');
    expect(content).not.toContain('@zhin.js/adapter-telegram');
  });

  it('writes plugin into YAML config once', async () => {
    const root = await makeTempProject();
    await fs.writeFile(path.join(root, 'zhin.config.yml'), 'configVersion: 2\nplugins: {example: example}\nexample: {}\n');

    const first = await enablePluginInProjectConfig(root, '@zhin.js/adapter-telegram');
    const second = await enablePluginInProjectConfig(root, '@zhin.js/adapter-telegram');
    const content = await fs.readFile(path.join(root, 'zhin.config.yml'), 'utf8');

    expect(first.status).toBe('enabled');
    expect(second.status).toBe('already-enabled');
    expect((await import('yaml')).parse(content).plugins).toEqual({ example: 'example', telegram: '@zhin.js/adapter-telegram' });
    expect(content.match(/@zhin\.js\/adapter-telegram/gu)).toHaveLength(1);
  });

  it('writes plugin into JSON config', async () => {
    const root = await makeTempProject();
    await fs.writeJson(path.join(root, 'zhin.config.json'), {configVersion: 2, plugins: {example: 'example'}, example: {}});

    const result = await enablePluginInProjectConfig(root, '@scope/reminder');
    const config = await fs.readJson(path.join(root, 'zhin.config.json'));

    expect(result.status).toBe('enabled');
    expect(config.plugins).toEqual({example: 'example', reminder: '@scope/reminder'});
    expect(config.reminder).toBeUndefined();
  });

  it('refuses to enable plugins in a legacy list-form config', async () => {
    const root = await makeTempProject();
    await fs.writeFile(path.join(root, 'zhin.config.yml'), 'plugins:\n  - "example"\n');

    const result = previewEnablePlugin(root, '@scope/reminder');

    expect(result.status).toBe('unsupported-config');
    expect(result.message).toContain('zhin migrate');
    expect(await fs.readFile(path.join(root, 'zhin.config.yml'), 'utf8'))
      .toBe('plugins:\n  - "example"\n');
  });

  it('resolves local plugin installs from package.json before enabling config', async () => {
    const root = await makeTempProject();
    const pluginDir = path.join(root, 'plugins', 'my-plugin');
    await fs.ensureDir(pluginDir);
    await fs.writeJson(path.join(pluginDir, 'package.json'), { name: 'zhin.js-my-plugin' });

    expect(resolvePluginNameForEnable('./plugins/my-plugin', 'npm', root)).toBe('zhin.js-my-plugin');
    expect(resolvePluginNameForEnable('file:./plugins/my-plugin', 'npm', root)).toBe('zhin.js-my-plugin');
  });

  it('returns a manual fallback when no supported config exists', async () => {
    const root = await makeTempProject();

    const result = previewEnablePlugin(root, '@scope/reminder');

    expect(result.status).toBe('missing-config');
    expect(result.message).toContain('@scope/reminder');
  });
});

describe('install dry-run preview and exact pins (#1250)', () => {
  it('previews the config change as a diff of the changed lines, keeping comments', async () => {
    const root = await makeTempProject();
    const settings = Array.from({ length: 30 }, (_, index) => `  # 第 ${index} 项\n  key${index}: ${index}`).join('\n');
    await fs.writeFile(path.join(root, 'zhin.config.yml'), `# 顶部注释\nconfigVersion: 2\nplugins:\n  # 示例\n  example: example\nexample:\n${settings}\n`);

    const preview = previewEnablePlugin(root, '@zhin.js/plugin-nettools');

    expect(preview.patch).toMatch(/^--- a\/zhin\.config\.yml\n\+\+\+ b\/zhin\.config\.yml\n@@ /u);
    expect(preview.patch).toContain('   # 示例\n');
    expect(preview.patch).toMatch(/\n\+ {2}nettools: .*@zhin\.js\/plugin-nettools/u);
    expect(preview.patch).not.toContain('key29');
    expect(preview.patch!.split('\n').filter(line => /^[-+](?![-+]{2})/u.test(line))).toHaveLength(1);
  });

  async function projectWith(dependencies: Record<string, string>, devDependencies: Record<string, string> = {}) {
    const root = await makeTempProject();
    await fs.writeJson(path.join(root, 'package.json'), { name: 'bot', dependencies, devDependencies });
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    return root;
  }

  it('adds --save-exact when every zhin dependency is pinned to an exact version', async () => {
    await projectWith({ 'zhin.js': '1.5.0', '@zhin.js/adapter-sandbox': '1.2.3', lodash: '^4.17.0' }, { '@zhin.js/cli': '1.6.0' });
    expect(buildInstallArgs('@zhin.js/plugin-nettools', 'npm', {})).toEqual(['add', '--save-exact', '@zhin.js/plugin-nettools']);
    expect(buildInstallArgs('@zhin.js/plugin-nettools@latest', 'npm', {})).toEqual(['add', '--save-exact', '@zhin.js/plugin-nettools@latest']);
    // A range in the request is what the user asked for.
    expect(buildInstallArgs('@zhin.js/plugin-nettools@^1.2.0', 'npm', {})).toEqual(['add', '@zhin.js/plugin-nettools@^1.2.0']);
  });

  it('treats =1.5.0 as an exact pin', async () => {
    await projectWith({ 'zhin.js': '=1.5.0', '@zhin.js/adapter-sandbox': '1.2.3' });
    expect(buildInstallArgs('@zhin.js/plugin-nettools', 'npm', {})).toContain('--save-exact');
  });

  it('keeps the default range when any zhin dependency uses ^ or ~', async () => {
    await projectWith({ 'zhin.js': '1.5.0', '@zhin.js/adapter-sandbox': '^1.2.3' });
    expect(buildInstallArgs('@zhin.js/plugin-nettools', 'npm', {})).toEqual(['add', '@zhin.js/plugin-nettools']);
    await projectWith({ 'zhin.js': '~1.5.0' });
    expect(buildInstallArgs('@zhin.js/plugin-nettools', 'npm', {})).toEqual(['add', '@zhin.js/plugin-nettools']);
  });

  it('ignores non-registry specs and needs at least one registry zhin dependency', async () => {
    await projectWith({ 'zhin.js': 'workspace:*', '@zhin.js/adapter-sandbox': '1.2.3' });
    expect(buildInstallArgs('@zhin.js/plugin-nettools', 'npm', {})).toContain('--save-exact');
    await projectWith({ 'zhin.js': 'workspace:*', lodash: '4.17.21' });
    expect(buildInstallArgs('@zhin.js/plugin-nettools', 'npm', {})).not.toContain('--save-exact');
    await projectWith({ 'zhin.js': '1.5.0' });
    expect(buildInstallArgs('user/repo', 'github', {})).not.toContain('--save-exact');
    expect(buildInstallArgs('@zhin.js/plugin-nettools', 'npm', { global: true })).not.toContain('--save-exact');
  });
});

// #1250 release-cooldown-invisible: the direct install path says「部分完成」with stderr details when the release check found shortfalls.
describe('directInstallResult', () => {
  it('says done only when nothing fell short', () => {
    expect(directInstallResult('zhin.js@1.11.1')).toEqual({ done: true, head: '✓ 依赖安装完成：zhin.js@1.11.1', details: [] });
    expect(directInstallResult('zhin.js@1.11.1', { shortfalls: [], locale: 'zh-CN', lines: [] }).done).toBe(true);
  });

  it('says partly done with the shortfall lines as stderr details, in the project language', () => {
    const lines = ['1 个包没有装上目标版本（registry 的 latest，或你指定的版本）：', '  - zhin.js 1.11.1 发布不足 24 小时…'];
    expect(directInstallResult('zhin.js@1.11.0', { shortfalls: [{}], locale: 'zh-CN', lines })).toEqual({ done: false, head: '! 依赖安装部分完成：zhin.js@1.11.0', details: lines });
    expect(directInstallResult('zhin.js@1.11.0', { shortfalls: [{}], locale: 'en', lines }).head).toBe('! Dependency installed, partly done: zhin.js@1.11.0');
  });
});

describe('install diagnostics (#1250 install-failure-debug-lines)', () => {
  it('prints the internal detect / install lines only with --verbose', async () => {
    const root = await makeTempProject();
    await fs.writeJson(path.join(root, 'package.json'), { name: 'bot', dependencies: {} });
    await fs.writeFile(path.join(root, 'zhin.config.yml'), 'configVersion: 2\nplugins: {}\n');
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    const printed: string[] = [];
    const capture = (...args: unknown[]) => { printed.push(args.map(String).join(' ')); return true; };
    for (const method of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(capture);
    vi.spyOn(process.stdout, 'write').mockImplementation(capture as never);
    vi.spyOn(process.stderr, 'write').mockImplementation(capture as never);
    const diagnostics = () => printed.filter(line => /cmd: install/u.test(line));
    try {
      await installCommand.parseAsync(['node', 'install', 'left-pad', '--dry-run']);
      expect(printed.join('\n')).toContain('dry-run');
      expect(diagnostics()).toEqual([]);
      setCliFlags({ verbose: true });
      await installCommand.parseAsync(['node', 'install', 'left-pad', '--dry-run']);
      expect(diagnostics()).toHaveLength(2);
      printed.length = 0;
      await installCommand.parseAsync(['node', 'install', '@zhin.js/agent', '--dry-run']);
      expect(printed.join('\n')).toContain('写入 ai 段');
      expect(printed.join('\n')).not.toContain('将声明插件实例');
    } finally {
      setCliFlags({ verbose: false });
    }
  });
});
