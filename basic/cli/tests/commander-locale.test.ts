import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import {
  HELP_OPTION_DESCRIPTION, localizeCommander, localizeCommanderError, localizeHelpExtraInfo, VERSION_OPTION_DESCRIPTION,
} from '../src/utils/commander-locale.js';

const cliPath = fileURLToPath(new URL('../lib/cli.js', import.meta.url));

describe('Commander text in Chinese (#1250 cli-commander-english-messages)', () => {
  it('explains Commander errors in Chinese, keeping the English head, and says where the usage is', () => {
    expect(localizeCommanderError("error: missing required argument 'scene_id'\n", 'zhin send'))
      .toBe("error: missing required argument 'scene_id'（缺少必填参数 scene_id）\n查看用法：zhin send --help\n");
    expect(localizeCommanderError("error: unknown option '--bogus-flag'\n", 'zhin status'))
      .toBe("error: unknown option '--bogus-flag'（zhin status 没有这个选项）\n查看用法：zhin status --help\n");
    expect(localizeCommanderError("error: unknown option '--verbos'\n(Did you mean --verbose?)\n", 'zhin status'))
      .toContain('\n你是不是想用：--verbose\n');
    expect(localizeCommanderError("error: unknown option '--x'\n(Did you mean one of --xa, --xb?)\n", 'zhin'))
      .toContain('你是不是想用：--xa、--xb');
    expect(localizeCommanderError("error: option '--scene <type>' argument missing\n", 'zhin send')).toContain('（选项 --scene <type> 需要一个值）');
    expect(localizeCommanderError("error: required option '--to <id>' not specified\n", 'zhin send')).toContain('（缺少必填选项 --to <id>）');
    expect(localizeCommanderError("error: too many arguments for 'get'. Expected 1 argument but got 2: a, b.\n", 'zhin config get'))
      .toContain('（参数过多：最多 1 个，收到 2 个（a, b））');
    expect(localizeCommanderError("error: unknown command 'foo'\n", 'zhin db')).toContain('（zhin db 没有这个子命令）');
    expect(localizeCommanderError("error: option '--mode <m>' argument 'x' is invalid. Allowed choices are a, b.\n", 'zhin'))
      .toContain('（选项 --mode <m> 的值 x 无效，可选值：a, b）');
    expect(localizeCommanderError("error: option '-a' cannot be used with option '-b'\n", 'zhin')).toContain("（option '-a' 不能与 option '-b' 同时使用）");
    // Text Commander did not write is left alone.
    expect(localizeCommanderError('配置已保存\n', 'zhin')).toBe('配置已保存\n');
  });

  it('writes default / choices notes in Chinese', () => {
    expect(localizeHelpExtraInfo('场景类型 (default: "private")')).toBe('场景类型（默认："private"）');
    expect(localizeHelpExtraInfo('(choices: "a", "b", default: "a")')).toBe('（可选值："a", "b"；默认："a"）');
    expect(localizeHelpExtraInfo('令牌 (env: ZHIN_TOKEN)')).toBe('令牌（环境变量：ZHIN_TOKEN）');
    expect(localizeHelpExtraInfo('没有附注 (见文档)')).toBe('没有附注 (见文档)');
  });

  it('applies to every command of the tree, including ones added with addCommand', async () => {
    const root = new Command('zhin').version('1.0.0').exitOverride();
    const send = new Command('send').argument('<scene_id>').option('-s, --scene <type>', '场景类型', 'private').action(() => undefined);
    const group = new Command('group').addCommand(new Command('leaf').action(() => undefined));
    const alias = new Command('add').helpOption(false).action(() => undefined);
    root.addCommand(send).addCommand(group).addCommand(alias);
    localizeCommander(root);
    const help = send.helpInformation();
    expect(help).toContain(HELP_OPTION_DESCRIPTION);
    expect(help).toContain('场景类型（默认："private"）');
    expect(help).not.toMatch(/display help for command|\(default:/u);
    expect(root.helpInformation()).toContain(VERSION_OPTION_DESCRIPTION);
    expect(root.helpInformation()).toContain('显示子命令的帮助');
    expect(group.helpInformation()).toContain('显示子命令的帮助');
    expect(alias.helpInformation()).not.toContain('--help');
    const errors: string[] = [];
    send.exitOverride().configureOutput({ writeErr: text => { errors.push(text); } });
    await expect(root.parseAsync(['node', 'zhin', 'send'])).rejects.toThrow();
    expect(errors.join('')).toBe("error: missing required argument 'scene_id'（缺少必填参数 scene_id）\n查看用法：zhin send --help\n");
  });

  it('the built CLI prints no Commander English text', () => {
    const help = execFileSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8', timeout: 20_000 });
    expect(help).not.toMatch(/output the version number|display help for command/u);
    expect(help).toContain(VERSION_OPTION_DESCRIPTION);
    const sendHelp = execFileSync(process.execPath, [cliPath, 'send', '--help'], { encoding: 'utf8', timeout: 20_000 });
    expect(sendHelp).not.toMatch(/\(default:/u);
    const unknown = spawnSync(process.execPath, [cliPath, 'status', '--bogus-flag'], { encoding: 'utf8', timeout: 20_000 });
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain("error: unknown option '--bogus-flag'（zhin status 没有这个选项）");
  });
});
