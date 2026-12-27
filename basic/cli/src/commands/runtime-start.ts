/**
 * `zhin runtime start` / `zhin start --foreground` without the CLI command tree: the gateway stays
 * resident for as long as the bot runs, so it must not keep every other command (scaffold wizard,
 * plugin tooling, prompts, …) loaded. `cli.ts` enters here directly; the `start` / `runtime start`
 * commands use the same function.
 */
import { resolve } from 'node:path';
import { isSupervisedInstanceProcess } from '@zhin.js/gateway/supervisor';
import { runProjectInstance } from './runtime-instance.js';
import { missingConfigMessage, requireProjectRoot } from '../utils/project-root.js';
import { parseStartArguments } from '../utils/start-arguments.js';

/** Splits `zhin start` arguments into CLI-only flags and the instance start options. */
export function splitStartArguments(args: readonly string[]): { readonly foreground: boolean; readonly rest: readonly string[] } {
  let foreground = false;
  const rest: string[] = [];
  for (const argument of args) {
    if (argument === '--foreground' || argument === '-f') foreground = true;
    else if (argument === '--daemon' || argument === '-d') continue;
    else rest.push(argument);
  }
  // `--once` (CI check) and `--standalone` / `--single-process` (no gateway) always run attached.
  if (rest.includes('--once') || rest.includes('--standalone') || rest.includes('--single-process')) foreground = true;
  return { foreground, rest };
}

/**
 * Runs the gateway (or, with `--standalone` and in the instance child, the instance) in this process.
 * `invocation` is the command to suggest when the current directory is not the project root.
 */
export async function runRuntimeStart(
  args: readonly string[],
  invocation: readonly string[] = ['zhin', 'runtime', 'start', ...args],
): Promise<void> {
  // Process supervision belongs to the executable, not the reusable startup API.
  const supervised = isSupervisedInstanceProcess();
  // #1250: nothing (no `.zhin/`, no port) outside a project root.
  const project = supervised ? undefined : requireProjectRoot(process.cwd(), { command: invocation });
  if (project && !project.ok) {
    process.stderr.write(`zhin: ${project.message}\n`);
    process.exitCode = 1;
    return;
  }
  const root = resolve(process.cwd());
  const parsed = parseStartArguments(args, invocation[1] === 'start' ? 'zhin start' : 'zhin runtime start');
  const missingConfig = supervised ? undefined : missingConfigMessage(root);
  if (missingConfig) {
    process.stderr.write(`zhin: ${missingConfig}\n`);
    process.exitCode = 1;
    return;
  }
  if (!supervised && !parsed.standalone) {
    // Parent: the long-lived gateway (HTTP server on `http.port`, local control socket,
    // supervisor) spawns this command again as the instance and forwards HTTP to it over the
    // control channel (ADR 0054 §1 / §3). `--daemon` only marks a background run.
    const { runGateway } = await import('@zhin.js/gateway/server');
    const instanceArgs = args.filter((argument) => argument !== '--daemon' && argument !== '-d');
    process.exitCode = await runGateway({ root, options: parsed, args: ['runtime', 'start', ...instanceArgs] });
    return;
  }
  // The supervised instance child normally takes the fast path in `cli.ts`; this covers
  // `--standalone` and any other way of reaching the command.
  await runProjectInstance(args);
}
