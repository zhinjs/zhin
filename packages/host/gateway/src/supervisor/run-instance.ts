/**
 * Supervisor helpers for the instance process, and the deprecated {@link runSupervisedInstance}
 * (the former parent side of `zhin runtime start`, superseded by `runGateway`): runs the instance
 * under an {@link InstanceSupervisor} until it stops for good (signal, clean exit, or crash
 * without restart).
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { INSTANCE_CHILD_ENV } from '@zhin.js/host-http/bridge';
import { currentRuntime } from '@zhin.js/plugin-runtime/js-runtime';
import { formatCompact, getLogger } from '@zhin.js/logger';
import type { StartOptions } from '@zhin.js/runtime/config';
import { InstanceSupervisor, type InstanceStatus } from './instance-supervisor.js';
import type { InstanceLogOptions } from './instance-logs.js';

/** Default daemon log file (ADR 0054 §3). */
export function defaultInstanceLogFile(root: string): string {
  return join(root, '.zhin', 'logs', 'instance.log');
}

/** Whether this process is the supervised instance child rather than the supervisor. */
export function isSupervisedInstanceProcess(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return Boolean(environment[INSTANCE_CHILD_ENV]);
}

/**
 * Flags a child running Zhin starts with: the loader configuration of this process plus the
 * runtime's defaults (on Node: compact semi-space, `--experimental-strip-types`, no experimental
 * warnings). The runtime adapter of `@zhin.js/plugin-runtime/js-runtime` decides; the name predates Bun support.
 */
export function supervisedNodeArguments(
  execArguments: readonly string[] = process.execArgv,
): readonly string[] {
  return currentRuntime().childExecArguments(execArguments);
}

/** Command and arguments that run `entry` with `args` as a supervised child on this runtime. */
export function supervisedChildCommand(entry: string, args: readonly string[]): { command: string; args: string[] } {
  const child = currentRuntime().childCommand({ entry, args, execArguments: supervisedNodeArguments() });
  return { command: child.command, args: [...child.args] };
}

export interface RunSupervisedInstanceOptions {
  readonly root: string;
  readonly options: StartOptions;
  /** Executable script the child runs; defaults to `process.argv[1]` (the `zhin` CLI). */
  readonly entry?: string;
  /** Arguments after the entry; defaults to `process.argv.slice(2)`. */
  readonly args?: readonly string[];
  readonly logs?: Omit<InstanceLogOptions, 'file'>;
  /**
   * Attaches a component (the gateway HTTP server) to the supervisor before the instance starts;
   * closed when the run ends. Its `keepAlive()` keeps the run going while it owns the instance's
   * lifecycle (a Console stop, a dependency transaction).
   */
  readonly attach?: (supervisor: InstanceSupervisor) => Promise<SupervisedAttachment>;
}

export interface SupervisedAttachment {
  /** True while a stopped / crashed instance must not end the run. */
  keepAlive?(): boolean;
  close(): Promise<void>;
}

const KEEP_ALIVE_POLL_MS = 500;

/**
 * Runs the instance under supervision and resolves with the exit code this process should use.
 * Foreground runs share the terminal (`inherit`) and do not restart crashes; `--daemon` captures
 * output into a rotated log file and restarts crashes with storm protection; `--once` never restarts.
 *
 * @deprecated `zhin start` / `zhin runtime start` no longer use this: they run the gateway with
 * `runGateway` from `@zhin.js/gateway/server`, which supervises the instance itself. Kept for
 * external callers only; new code should use `runGateway`.
 */
export async function runSupervisedInstance(input: RunSupervisedInstanceOptions): Promise<number> {
  currentRuntime().assertSupported('zhin runtime start');
  const entry = input.entry ?? process.argv[1];
  if (!entry) throw new Error('Cannot determine the zhin runtime executable path');
  const { root, options } = input;
  const logger = getLogger('runtime');
  const pidFile = join(root, '.zhin.pid');
  const logFile = options.daemon ? (options.logFile ?? defaultInstanceLogFile(root)) : undefined;
  if (logFile) await mkdir(dirname(logFile), { recursive: true });

  const supervisor = new InstanceSupervisor({
    spawn: {
      ...supervisedChildCommand(entry, input.args ?? process.argv.slice(2)),
      cwd: root,
    },
    output: options.daemon ? 'pipe' : 'inherit',
    logs: { ...input.logs, file: logFile ?? false },
    restart: {
      onCrash: options.daemon && !options.once,
      onRequest: !options.once,
    },
  });

  if (options.daemon) {
    writeFileSync(pidFile, String(process.pid));
    logger.info(formatCompact({
      op: 'daemon_start', pid: process.pid, log: logFile,
      hint: `stop: zhin stop 或 kill -TERM ${process.pid}`,
    }));
  }
  supervisor.on('failure', (failure) => {
    logger.warn(formatCompact({ op: 'instance_failure', reason: failure.reason, message: failure.message }));
  });
  supervisor.on('restart-request', (request) => {
    logger.info(formatCompact({ op: 'instance_restart_request', reason: request.reason }));
  });

  let interrupted = false;
  const onSignal = (): void => {
    // A second signal kills the instance without waiting for its graceful stop.
    const force = interrupted;
    interrupted = true;
    void supervisor.stop({ reason: 'signal', force });
  };
  const onSighup = (): void => { if (!options.daemon) onSignal(); };
  const onExit = (): void => {
    supervisor.dispose();
    removePidFile();
  };
  const removePidFile = (): void => {
    if (!options.daemon) return;
    try {
      if (readFileSync(pidFile, 'utf8').trim() === String(process.pid)) rmSync(pidFile, { force: true });
    } catch { /* already gone */ }
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  process.on('SIGHUP', onSighup);
  process.on('exit', onExit);
  let attachment: SupervisedAttachment | undefined;
  let keepAliveTimer: ReturnType<typeof setInterval> | undefined;
  try {
    attachment = await input.attach?.(supervisor);
    const ended = (): boolean => (supervisor.state === 'stopped' || supervisor.state === 'crashed')
      && (interrupted || attachment?.keepAlive?.() !== true);
    const settled = new Promise<InstanceStatus>((resolve) => {
      const check = (): void => {
        if (ended()) resolve(supervisor.status());
      };
      supervisor.on('state', check);
      if (attachment?.keepAlive) {
        keepAliveTimer = setInterval(check, KEEP_ALIVE_POLL_MS);
        keepAliveTimer.unref?.();
      }
    });
    await supervisor.start().catch(() => undefined);
    const status = ended() ? supervisor.status() : await settled;
    if (interrupted) return status.lastExitCode ?? 130;
    if (status.state === 'crashed') return status.lastExitCode || 1;
    return status.lastExitCode ?? 0;
  } finally {
    clearInterval(keepAliveTimer);
    await attachment?.close().catch((error: unknown) => {
      logger.warn(formatCompact({ op: 'gateway_close_failed', error: error instanceof Error ? error.message : String(error) }));
    });
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    process.off('SIGHUP', onSighup);
    process.off('exit', onExit);
    supervisor.dispose();
    removePidFile();
  }
}
