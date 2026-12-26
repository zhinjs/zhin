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
import { closestCommand, editDistance } from './unknown-command.js';

/** Long option names (without `--`) `command` accepts; `--foreground` only exists on `zhin start`. */
function optionNames(command: StartHelpCommand): string[] {
  const names = START_OPTION_HELP.flatMap((option) => [...option.flags.matchAll(/--([a-z-]+)/gu)].map((match) => match[1]!));
  return command === 'zhin start' ? ['foreground', ...names] : names;
}

/**
 * The option meant by `typed`. Stricter than for subcommands: at most two typos unless one name
 * starts the other (`--env`), and never `--open` for `--no-open`, which means the opposite.
 */
function closestOption(typed: string, command: StartHelpCommand): string | undefined {
  const name = closestCommand(typed, optionNames(command));
  if (!name || typed.startsWith('no-') !== name.startsWith('no-')) return undefined;
  return name.startsWith(typed) || typed.startsWith(name) || editDistance(typed, name) <= 2 ? name : undefined;
}

/** {@link parseStartOptions} for `command`; a rejected argument is explained with what to do next. */
export function parseStartArguments(args: readonly string[], command: StartHelpCommand): StartOptions {
  try {
    return parseStartOptions(args);
  } catch (error) {
    if (!(error instanceof StartOptionError)) throw error;
    const lines = [error.message];
    const typed = /^--([^=]+)/u.exec(error.unknownArgument ?? '')?.[1];
    const suggestion = typed ? closestOption(typed.toLowerCase(), command) : undefined;
    if (suggestion) lines.push(`你是不是想用：--${suggestion}`);
    lines.push(`查看用法：${command} --help`);
    throw new Error(lines.join('\n'), { cause: error });
  }
}
