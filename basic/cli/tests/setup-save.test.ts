/**
 * setup 保存逻辑回归测试：
 * - --bootstrap --database 组合下配置有变更时仍落盘（修复 if(!options.bootstrap) 跳过保存）
 * - --bootstrap 单独使用、配置无变更时不创建/改写配置
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'yaml';
import inquirer from 'inquirer';

vi.mock('create-zhin-app/wizard', async (importOriginal) => {
  const original = await importOriginal<typeof import('create-zhin-app/wizard')>();
  return {
    ...original,
    configureDatabaseOptions: async () => ({
      dialect: 'sqlite' as const,
      filename: './data/bot.db',
      mode: 'wal',
    }),
  };
});

// The wizard steps are mocked; they stand in for answers on a terminal (#1250: without one setup refuses).
const terminal = vi.hoisted(() => ({ interactive: true }));
vi.mock('../src/utils/interactive.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/utils/interactive.js')>();
  return { ...original, stdinIsInteractive: () => terminal.interactive };
});

import { setupCommand } from '../src/commands/setup.js';
import * as wizard from 'create-zhin-app/wizard';

let tmp: string;
let prevCwd: string;

beforeEach(() => {
  prevCwd = process.cwd();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-setup-test-'));
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({
    name: 'demo-bot',
    dependencies: { 'zhin.js': 'latest' },
  }, null, 2));
  process.chdir(tmp);
});

afterEach(() => {
  terminal.interactive = true;
  vi.unstubAllEnvs();
  process.chdir(prevCwd);
  fs.rmSync(tmp, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('setup 配置落盘', () => {
  it('fails at once instead of prompting when stdin is not a terminal (#1250)', async () => {
    terminal.interactive = false;
    const exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code}`); }) as never);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const configure = vi.spyOn(wizard, 'configureDatabaseOptions');
    await expect(setupCommand.parseAsync(['node', 'zhin', '--database'])).rejects.toThrow('exit 1');
    expect(exit).toHaveBeenCalledWith(1);
    expect(configure).not.toHaveBeenCalled();
    expect(stderr.mock.calls.flat().join('')).toContain('需要交互式终端');
    expect(fs.existsSync(path.join(tmp, 'zhin.config.yml'))).toBe(false);
  });

  it('--global without a terminal refuses before creating ~/.zhin; --locale en is English (#1250)', async () => {
    terminal.interactive = false;
    const home = path.join(tmp, 'home');
    fs.mkdirSync(home);
    // os.homedir() follows HOME (the ESM namespace of node:os cannot be spied on).
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    const exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code}`); }) as never);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await expect(setupCommand.parseAsync(['node', 'zhin', '--global', '--locale', 'en'])).rejects.toThrow('exit 1');
    expect(exit).toHaveBeenCalledWith(1);
    expect(fs.existsSync(path.join(home, '.zhin'))).toBe(false);
    const output = stderr.mock.calls.flat().join('');
    expect(output).toContain('The configuration wizard needs an interactive terminal');
    expect(output).not.toContain('需要交互式终端');
  });

  it('keeps existing bootstrap files without a terminal, like --yes (#1250)', async () => {
    terminal.interactive = false;
    fs.writeFileSync(path.join(tmp, 'SOUL.md'), '# mine\n');
    await setupCommand.parseAsync(['node', 'zhin', '--bootstrap']);
    expect(fs.readFileSync(path.join(tmp, 'SOUL.md'), 'utf8')).toBe('# mine\n');
    expect(fs.existsSync(path.join(tmp, 'TOOLS.md'))).toBe(true);
  });

  it('--bootstrap --database：配置有变更时保存 zhin.config.yml', async () => {
    await setupCommand.parseAsync(['node', 'zhin', '--bootstrap', '--database']);
    const configPath = path.join(tmp, 'zhin.config.yml');
    expect(fs.existsSync(configPath)).toBe(true);
    const config = yaml.parse(fs.readFileSync(configPath, 'utf-8'));
    expect(config.database).toEqual({ dialect: 'sqlite', filename: './data/bot.db', mode: 'wal' });
  });

  it('--bootstrap 单独使用：配置无变更时不落盘', async () => {
    await setupCommand.parseAsync(['node', 'zhin', '--bootstrap']);
    expect(fs.existsSync(path.join(tmp, 'zhin.config.yml'))).toBe(false);
    // 引导文件仍正常创建
    expect(fs.existsSync(path.join(tmp, 'SOUL.md'))).toBe(true);
    expect(fs.readFileSync(path.join(tmp, 'SOUL.md'), 'utf8')).toContain('我是一个能力出众');
    const tools = fs.readFileSync(path.join(tmp, 'TOOLS.md'), 'utf8');
    expect(tools).toContain('：直接调用');
    expect(tools).toContain('**高风险操作**：简要说明理由');
    expect(tools).toContain('`discover` / `load_skill`');
    expect(tools).toContain('执行 `bash` shell 命令时需谨慎');
    expect(tools).toContain('向用户说明并提供替代方案');
    expect(tools).not.toMatch(/常用工具场景|`read_file`|`web_search`|`memory_upsert`/u);
    // #1250: the bot's memory file of a project without one is BOT.md; AGENTS.md is left to developers.
    expect(fs.readFileSync(path.join(tmp, 'BOT.md'), 'utf8')).toContain('你可通过 memory_store');
    expect(fs.existsSync(path.join(tmp, 'AGENTS.md'))).toBe(false);
  });

  it('--bootstrap keeps the bot memory in an existing AGENTS.md instead of shadowing it with BOT.md (#1250)', async () => {
    fs.writeFileSync(path.join(tmp, 'AGENTS.md'), '# my memory\n');
    await setupCommand.parseAsync(['node', 'zhin', '--bootstrap', '--yes']);
    expect(fs.readFileSync(path.join(tmp, 'AGENTS.md'), 'utf8')).toBe('# my memory\n');
    expect(fs.existsSync(path.join(tmp, 'BOT.md'))).toBe(false);
    expect(fs.existsSync(path.join(tmp, 'SOUL.md'))).toBe(true);
  });

  it('updates an existing editable configuration and retains unrelated values and comments', async () => {
    const file = path.join(tmp, 'zhin.config.yml');
    fs.writeFileSync(file, '# existing\nconfigVersion: 2\nplugins:\n  "10": ten\n  "2": two\n"10":\n  token: "${TOKEN}" # keep\n"2": {}\n');
    await setupCommand.parseAsync(['node', 'zhin', '--database']);
    const source = fs.readFileSync(file, 'utf8');
    expect(yaml.parse(source).database).toEqual({ dialect: 'sqlite', filename: './data/bot.db', mode: 'wal' });
    expect(source).toContain('# existing');
    expect(source).toContain('"${TOKEN}" # keep');
    expect(source.indexOf('"10": ten')).toBeLessThan(source.indexOf('"2": two'));
  });

  it('rejects a source edit during prompts before writing env or dependencies', async () => {
    const file = path.join(tmp, 'zhin.config.yml');
    fs.writeFileSync(file, 'configVersion: 2\nplugins: {}\nhttp:\n  port: 8080\n');
    const external = '# edited during wizard\nconfigVersion: 2\nplugins: {}\nhttp:\n  port: 9000\n';
    const packageBefore = fs.readFileSync(path.join(tmp, 'package.json'), 'utf8');
    vi.spyOn(wizard, 'configureDatabaseOptions').mockImplementation(async () => {
      fs.writeFileSync(file, external);
      return { dialect: 'sqlite', filename: './data/bot.db' };
    });
    const appendEnv = vi.spyOn(wizard, 'appendWizardEnvVars');
    vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('setup refused'); });
    await expect(setupCommand.parseAsync(['node', 'zhin', '--database'])).rejects.toThrow('setup refused');
    expect(appendEnv).not.toHaveBeenCalled();
    expect(fs.readFileSync(file, 'utf8')).toBe(external);
    expect(fs.readFileSync(path.join(tmp, 'package.json'), 'utf8')).toBe(packageBefore);
  });

  it('rejects a reserved alias before writing adapter env or package dependencies', async () => {
    const file = path.join(tmp, 'zhin.config.yml');
    const source = 'configVersion: 2\nplugins: {}\n';
    fs.writeFileSync(file, source);
    const packageBefore = fs.readFileSync(path.join(tmp, 'package.json'), 'utf8');
    vi.spyOn(wizard, 'configureAdapters').mockResolvedValue({
      packages: ['@zhin.js/adapter-sandbox'], plugins: ['sandbox'], envVars: { TOKEN: 'dummy' },
      instances: [{ package: '@zhin.js/adapter-sandbox', instanceKey: 'database', config: {} }],
    });
    const appendEnv = vi.spyOn(wizard, 'appendWizardEnvVars');
    vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('setup refused'); });
    await expect(setupCommand.parseAsync(['node', 'zhin', '--adapters'])).rejects.toThrow('setup refused');
    expect(appendEnv).not.toHaveBeenCalled();
    expect(fs.readFileSync(file, 'utf8')).toBe(source);
    expect(fs.readFileSync(path.join(tmp, 'package.json'), 'utf8')).toBe(packageBefore);
  });
  it('uses the existing project language for prompts and bootstrap files without changing language or timezone', async () => {
    const file = path.join(tmp, 'zhin.config.yml');
    fs.writeFileSync(file, 'configVersion: 2\nlocale: en\nplugins: {}\n');
    const database = vi.spyOn(wizard, 'configureDatabaseOptions');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await setupCommand.parseAsync(['node', 'zhin', '--database', '--bootstrap']);
    expect(database).toHaveBeenCalledWith('en');
    expect(yaml.parse(fs.readFileSync(file, 'utf8'))).toMatchObject({ locale: 'en' });
    expect(yaml.parse(fs.readFileSync(file, 'utf8'))).not.toHaveProperty('timezone');
    expect(fs.readFileSync(path.join(tmp, 'SOUL.md'), 'utf8')).not.toMatch(/[\u3400-\u9fff]/u);
    expect(fs.readFileSync(path.join(tmp, 'SOUL.md'), 'utf8')).toContain('I am a capable');
    const tools = fs.readFileSync(path.join(tmp, 'TOOLS.md'), 'utf8');
    expect(tools).toContain('call directly');
    expect(tools).toContain('**High-risk operations:** explain the reason briefly');
    expect(tools).toContain('`discover` / `load_skill`');
    expect(tools).toContain('Run `bash` shell commands carefully.');
    expect(tools).toContain('Explain permission or dependency failures and offer an alternative.');
    expect(tools).not.toMatch(/Common tasks|`read_file`|`web_search`|`memory_upsert`/u);
    expect(fs.readFileSync(path.join(tmp, 'BOT.md'), 'utf8')).toContain('You can append');
    expect(log.mock.calls.flat().join(' ')).toContain('Zhin configuration wizard');
  });

  it('--database asks before replacing the database in use, and keeping it changes nothing', async () => {
    const file = path.join(tmp, 'zhin.config.yml');
    const source = 'configVersion: 2\nplugins: {}\ndatabase:\n  dialect: pg\n  host: "${DB_HOST}"\n  historyRetentionDays: 90\n';
    fs.writeFileSync(file, source);
    fs.writeFileSync(path.join(tmp, '.env'), 'DB_PASSWORD=secret\n');
    const database = vi.spyOn(wizard, 'configureDatabaseOptions');
    const prompt = vi.spyOn(inquirer, 'prompt').mockResolvedValueOnce({ keep: true });
    await setupCommand.parseAsync(['node', 'zhin', '--database']);
    expect(prompt.mock.calls[0]![0]).toMatchObject([{ default: true, message: expect.stringContaining('pg') }]);
    expect(database).not.toHaveBeenCalled();
    expect(fs.readFileSync(file, 'utf8')).toBe(source);
    expect(fs.readFileSync(path.join(tmp, '.env'), 'utf8')).toBe('DB_PASSWORD=secret\n');
    prompt.mockResolvedValueOnce({ keep: false });
    await setupCommand.parseAsync(['node', 'zhin', '--database']);
    expect(database).toHaveBeenCalledOnce();
  });

  it('--database also asks when the data is in the default file', async () => {
    fs.mkdirSync(path.join(tmp, '.zhin'));
    fs.writeFileSync(path.join(tmp, '.zhin/data.sqlite'), '');
    const prompt = vi.spyOn(inquirer, 'prompt').mockResolvedValueOnce({ keep: true });
    await setupCommand.parseAsync(['node', 'zhin', '--database']);
    expect(prompt.mock.calls[0]![0]).toMatchObject([{ message: expect.stringContaining('.zhin/data.sqlite') }]);
    expect(fs.existsSync(path.join(tmp, 'zhin.config.yml'))).toBe(false);
  });

  it('persists an explicitly selected language without guessing a timezone', async () => {
    const file = path.join(tmp, 'zhin.config.yml');
    fs.writeFileSync(file, 'configVersion: 2\nlocale: zh-CN\nplugins: {}\n');
    await setupCommand.parseAsync(['node', 'zhin', '--database', '--locale', 'en']);
    const config = yaml.parse(fs.readFileSync(file, 'utf8'));
    expect(config.locale).toBe('en');
    expect(config).not.toHaveProperty('timezone');
  });

});
