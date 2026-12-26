import { describe, expect, it } from 'vitest';
import type { StartHelpCommand } from '@zhin.js/runtime/config';
import { parseStartArguments } from '../src/utils/start-arguments.js';

function rejection(args: readonly string[], command: StartHelpCommand = 'zhin start'): string {
  try {
    parseStartArguments(args, command);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error(`accepted: ${args.join(' ')}`);
}

describe('zhin start arguments', () => {
  it('returns the parsed options', () => {
    expect(parseStartArguments(['--mode', 'production'], 'zhin start').mode).toBe('production');
  });

  it('suggests the option that was meant and says where to read the usage', () => {
    expect(rejection(['--forground'])).toBe('没有这个启动参数：--forground\n你是不是想用：--foreground\n查看用法：zhin start --help');
    expect(rejection(['--evironment=staging'])).toContain('\n你是不是想用：--environment\n');
    expect(rejection(['--mdoe', 'test'])).toContain('\n你是不是想用：--mode\n');
  });

  it('does not suggest --foreground for zhin runtime start, which does not accept it', () => {
    expect(rejection(['--forground'], 'zhin runtime start')).toBe('没有这个启动参数：--forground\n查看用法：zhin runtime start --help');
  });

  it.each([['--nowatch', '--no-watch'], ['--noWatch', '--no-watch'], ['--wacth', '--watch'], ['--deamon', '--daemon']])(
    'suggests the option for %s',
    (typed, option) => expect(rejection([typed])).toContain(`\n你是不是想用：${option}\n`),
  );

  it('completes a shortened option name', () => {
    expect(rejection(['--env', 'staging'])).toContain('\n你是不是想用：--environment\n');
  });

  it('suggests nothing for short options, operands, unrelated names and opposites', () => {
    for (const argument of ['-x', 'production', '--zzzzzz', '--detach', '--env-file', '--no-open', '--no-daemon', '--noopen', '--force', '--token']) {
      expect(rejection([argument])).toBe(`没有这个启动参数：${argument}\n查看用法：zhin start --help`);
    }
  });

  it('lists the accepted values of an invalid one', () => {
    expect(rejection(['--mode', 'prod'])).toBe('--mode 的值 prod 无效，可选值：development、test、production\n查看用法：zhin start --help');
    expect(rejection(['--watch', 'src'])).toBe('--watch 的值 src 无效，可选值：source、config\n查看用法：zhin start --help');
  });
});
