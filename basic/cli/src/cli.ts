#!/usr/bin/env node
/**
 * `zhin` executable entry.
 *
 * The gateway supervises the Zhin instance by spawning this executable again as
 * `zhin runtime start …` with the instance-child environment (ADR 0054 §3). That process only
 * launches the project's `zhin.js/instance`; it must not load the CLI's command tree (scaffold
 * wizard, plugin tooling, preview, …) and keep it resident for the instance's lifetime (#1250).
 * The same goes for the gateway itself (`zhin runtime start`, `zhin start --foreground`), which
 * lives as long as the bot does.
 */
import { INSTANCE_CHILD_ENV } from '@zhin.js/http/bridge';

const args = process.argv.slice(2);

/**
 * Options the start path does not parse itself: help, the version and the program-wide logging
 * flags are handled by the full command tree, so such invocations take the `program.js` path.
 */
const PROGRAM_OPTIONS = new Set(['--help', '-h', '--version', '-V', '--verbose', '--debug']);

/** Runs a long-lived start command without the command tree; false when `args` is anything else. */
async function runLongLivedStart(): Promise<boolean> {
  if (args.some((arg) => PROGRAM_OPTIONS.has(arg))) return false;
  if (args[0] === 'runtime' && args[1] === 'start') {
    if (process.env[INSTANCE_CHILD_ENV]) {
      const { runProjectInstance } = await import('./commands/runtime-instance.js');
      await runProjectInstance(args.slice(2));
      return true;
    }
    const { runRuntimeStart } = await import('./commands/runtime-start.js');
    await runRuntimeStart(args.slice(2));
    return true;
  }
  if (args[0] === 'start') {
    const { runRuntimeStart, splitStartArguments } = await import('./commands/runtime-start.js');
    const { foreground, rest } = splitStartArguments(args.slice(1));
    if (!foreground) return false;
    await runRuntimeStart(rest, ['zhin', ...args]);
    return true;
  }
  return false;
}

try {
  if (!await runLongLivedStart()) await import('./program.js');
} catch (error) {
  console.error(`zhin: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
  // An instance start that failed half-way may leave handles open (a terminal adapter reading the
  // shared TTY): the gateway would wait for `ready` until its timeout instead of reporting this failure.
  if (process.env[INSTANCE_CHILD_ENV]) setTimeout(() => process.exit(), 500).unref();
}
