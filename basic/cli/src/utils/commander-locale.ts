/**
 * Chinese text for what Commander prints itself (#1250 cli-commander-english-messages): its error
 * messages, the built-in help option / help command / version descriptions and the
 * `(default: …)` / `(choices: …)` notes in help. Applied once to the whole command tree
 * ({@link localizeCommander}), so every subcommand gets it.
 *
 * Errors keep Commander's English first words (scripts and docs grep them) and add the Chinese
 * explanation in full-width parentheses, like the CLI's own unknown-command error
 * (`error: unknown command 'foo'（zhin 没有这个子命令）`), followed by where to read the usage.
 */
import { Help, type Argument, type Command, type Option } from 'commander';

export const HELP_OPTION_DESCRIPTION = '显示命令帮助';
export const HELP_COMMAND_DESCRIPTION = '显示子命令的帮助';
export const VERSION_OPTION_DESCRIPTION = '显示版本号';

type Explain = (match: RegExpMatchArray, path: string) => string;

/** Commander's error lines (commander 15 `lib/command.js`), most specific first. */
const ERRORS: readonly (readonly [RegExp, Explain])[] = [
  [/^error: missing required argument '([^']+)'$/u, m => `缺少必填参数 ${m[1]}`],
  [/^error: option '([^']+)' argument missing$/u, m => `选项 ${m[1]} 需要一个值`],
  [/^error: required option '([^']+)' not specified$/u, m => `缺少必填选项 ${m[1]}`],
  [/^error: unknown option '([^']+)'$/u, (_m, path) => `${path} 没有这个选项`],
  [/^error: too many arguments(?: for '[^']+')?\. Expected (\d+) arguments? but got (\d+): (.*)\.$/u,
    m => `参数过多：最多 ${m[1]} 个，收到 ${m[2]} 个（${m[3]}）`],
  [/^error: unknown command '([^']+)'$/u, (_m, path) => `${path} 没有这个子命令`],
  [/^error: option '([^']+)' argument '(.*)' is invalid\.(?: Allowed choices are (.*)\.)?$/u,
    m => `选项 ${m[1]} 的值 ${m[2]} 无效${m[3] ? `，可选值：${m[3]}` : ''}`],
  [/^error: option '([^']+)' value '(.*)' from env '([^']+)' is invalid\.(?: Allowed choices are (.*)\.)?$/u,
    m => `环境变量 ${m[3]} 给选项 ${m[1]} 的值 ${m[2]} 无效${m[4] ? `，可选值：${m[4]}` : ''}`],
  [/^error: command-argument value '(.*)' is invalid for argument '([^']+)'\.(?: Allowed choices are (.*)\.)?$/u,
    m => `参数 ${m[2]} 的值 ${m[1]} 无效${m[3] ? `，可选值：${m[3]}` : ''}`],
  [/^error: (.+) cannot be used with (.+)$/u, m => `${m[1]} 不能与 ${m[2]} 同时使用`],
];

/**
 * One Commander error (`message` as passed to `outputError`, with its trailing newline) for the
 * command at `path` (`zhin config set`). Messages Commander did not write are returned unchanged.
 */
export function localizeCommanderError(message: string, path: string): string {
  const lines = message.replace(/\n$/u, '').split('\n');
  const first = lines[0] ?? '';
  const known = ERRORS.find(([pattern]) => pattern.test(first));
  if (!known) return message;
  const out = [`${first}（${known[1](first.match(known[0])!, path)}）`];
  for (const line of lines.slice(1)) {
    const suggestion = /^\(Did you mean (?:one of )?(.+)\?\)$/u.exec(line);
    out.push(suggestion ? `你是不是想用：${suggestion[1]!.split(', ').join('、')}` : line);
  }
  out.push(`查看用法：${path} --help`);
  return `${out.join('\n')}\n`;
}

const EXTRA_LABELS: Readonly<Record<string, string>> = { choices: '可选值', default: '默认', preset: '预设', env: '环境变量' };

/** `描述 (default: "private")` → `描述（默认："private"）`; other text is returned unchanged. */
export function localizeHelpExtraInfo(description: string): string {
  const match = /^(.*?) ?\(((?:choices|default|preset|env): .*)\)$/su.exec(description);
  if (!match) return description;
  const info = match[2]!.replace(/(^|, )(choices|default|preset|env): /gu, (_all, separator: string, key: string) => `${separator ? '；' : ''}${EXTRA_LABELS[key]}：`);
  return `${match[1]}（${info}）`;
}

const helpConfiguration = {
  optionDescription(this: Help, option: Option): string {
    return localizeHelpExtraInfo(Help.prototype.optionDescription.call(this, option));
  },
  argumentDescription(this: Help, argument: Argument): string {
    return localizeHelpExtraInfo(Help.prototype.argumentDescription.call(this, argument));
  },
};

function commandPath(command: Command): string {
  const names: string[] = [];
  for (let current: Command | null = command; current; current = current.parent) names.unshift(current.name());
  return names.join(' ');
}

/**
 * Applies the Chinese Commander text to `root` and every command below it. Call after every
 * subcommand is added (Commander does not copy these settings to commands added with
 * `addCommand`).
 */
export function localizeCommander(root: Command): void {
  const visit = (command: Command): void => {
    const path = commandPath(command);
    command.configureOutput({
      outputError: (message, write) => write(localizeCommanderError(message, path)),
    });
    if (!command.configureHelp() || Object.keys(command.configureHelp()).length === 0) command.configureHelp(helpConfiguration);
    // `.helpOption(false)` (a pass-through alias) stays disabled.
    if (Reflect.get(command, '_helpOption') !== null) command.helpOption('-h, --help', HELP_OPTION_DESCRIPTION);
    // Only where Commander would add its implicit `help [command]` (subcommands, no own action).
    const implicitHelp = Reflect.get(command, '_addImplicitHelpCommand') as boolean | undefined;
    const hasAction = typeof Reflect.get(command, '_actionHandler') === 'function';
    if (implicitHelp ?? (command.commands.length > 0 && !hasAction && !command.commands.some(sub => sub.name() === 'help'))) {
      command.helpCommand('help [command]', HELP_COMMAND_DESCRIPTION);
    }
    const version = command.options.find(option => option.long === '--version');
    if (version && version.description === 'output the version number') version.description = VERSION_OPTION_DESCRIPTION;
    for (const sub of command.commands) visit(sub);
  };
  visit(root);
}
