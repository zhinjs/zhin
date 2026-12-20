import type { ChildCommand, ChildCommandOptions, JsRuntimeRequirement } from '../types.js';

/**
 * Copies the options in `names` (with their values) out of `execArguments`. An option written
 * as `--name value` keeps its value; `--name=value` is one argument.
 */
export function pickOptions(execArguments: readonly string[], names: ReadonlySet<string>): string[] {
  const picked: string[] = [];
  for (let index = 0; index < execArguments.length; index += 1) {
    const argument = execArguments[index]!;
    const option = argument.split('=', 1)[0]!;
    if (!names.has(option)) continue;
    picked.push(argument);
    if (argument === option) {
      const value = execArguments[index + 1];
      if (value !== undefined) {
        picked.push(value);
        index += 1;
      }
    }
  }
  return picked;
}

/** `major.minor.patch` of a version string (a leading `v` is ignored), or `undefined`. */
export function parseVersion(version: string): readonly [number, number, number] | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/u.exec(version);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

/** Whether `version` is at least `minimum` (both `major.minor.patch`). */
export function isAtLeast(version: string, minimum: string): boolean {
  const found = parseVersion(version);
  const wanted = parseVersion(minimum);
  if (!found || !wanted) return false;
  for (let index = 0; index < 3; index += 1) {
    if (found[index]! !== wanted[index]!) return found[index]! > wanted[index]!;
  }
  return true;
}

export function requirementError(name: string, action: string, requirement: JsRuntimeRequirement): Error {
  return new Error(`${action} requires ${name} ${requirement.range}; found ${requirement.found}`);
}

/** `[executable, ...execArguments, ...flags, entry | -e source, ...args]`. */
export function scriptCommand(
  executable: string,
  options: ChildCommandOptions,
  flags: readonly string[],
): ChildCommand {
  const script = options.entry !== undefined ? [options.entry] : ['-e', options.eval];
  return {
    command: executable,
    args: [...(options.execArguments ?? []), ...flags, ...script, ...(options.args ?? [])],
  };
}
