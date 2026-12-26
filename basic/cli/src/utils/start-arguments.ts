/**
 * Start options as typed by a user: the parser's error plus the closest option and where to read
 * the usage, like the errors of every other command (`utils/commander-locale.ts`).
 */
import {
  parseStartOptions,
  START_OPTION_HELP,
  StartOptionError,
  type StartHelpCommand,
  type StartOptions,
} from '@zhin.js/runtime/config';
import { closestCommand } from './unknown-command.js';

/** Long option names (without `--`) `command` accepts; `--foreground` only exists on `zhin start`. */
function optionNames(command: StartHelpCommand): string[] {
  const names = START_OPTION_HELP.flatMap((option) => [...option.flags.matchAll(/--([a-z-]+)/gu)].map((match) => match[1]!));
  return command === 'zhin start' ? ['foreground', ...names] : names;
}

/** {@link parseStartOptions} for `command`; a rejected argument is explained with what to do next. */
export function parseStartArguments(args: readonly string[], command: StartHelpCommand): StartOptions {
  try {
    return parseStartOptions(args);
  } catch (error) {
    if (!(error instanceof StartOptionError)) throw error;
    const lines = [error.message];
    const typed = /^--([^=]+)/u.exec(error.unknownArgument ?? '')?.[1];
    const suggestion = typed ? closestCommand(typed, optionNames(command)) : undefined;
    if (suggestion) lines.push(`你是不是想用：--${suggestion}`);
    lines.push(`查看用法：${command} --help`);
    throw new Error(lines.join('\n'), { cause: error });
  }
}
