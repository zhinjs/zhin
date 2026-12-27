/**
 * CLI access to the project's gateway over the local control socket (ADR 0054 §6), and the
 * fallbacks used when no gateway runs.
 */
import { spawn } from 'node:child_process';
import { closeSync, fstatSync, mkdirSync, openSync, readSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  GATEWAY_RPC,
  type GatewayInstanceStatus,
  type GatewayPackageEvent,
  type GatewayPackageOperation,
  type GatewayPackageTransactionResult,
  type GatewayPluginConfigurationNeed,
} from '@zhin.js/console';
import {
  gatewayLogFile,
  LocalGatewayClient,
  LocalGatewayClientError,
  LocalGatewayRpcError,
  probeLocalGateway,
  type LocalGatewayInfoResult,
} from '@zhin.js/gateway/local';
import { GatewayPackageService } from '@zhin.js/gateway/packages';
import { ignoredBuildsHint } from '@zhin.js/gateway/onboarding';
import { supervisedChildCommand } from '@zhin.js/gateway/supervisor';
import type { Locale } from '@zhin.js/kernel';
import { isProcessRunning } from './process.js';
import type { ReleaseShortfall } from './release-shortfalls.js';

const REMOTE_CONSOLE_ORIGIN = 'https://console.zhin.dev';

function consoleLink(origin: string, token?: string): string {
  const url = `${REMOTE_CONSOLE_ORIGIN}/?apiBaseUrl=${encodeURIComponent(origin)}`;
  return token ? `${url}#token=${encodeURIComponent(token)}` : url;
}

export interface GatewayTarget {
  readonly root: string;
  /** Socket owner check override (tests). */
  readonly uid?: () => number | undefined;
}

/** A gateway error with an actionable message (not-owner, unreachable, protocol). */
export function describeGatewayError(error: unknown): string {
  if (error instanceof LocalGatewayClientError) {
    if (error.code === 'not_owner') return `${error.message}`;
    if (error.code === 'unreachable') return `网关无响应：${error.message}。可用 zhin status 查看，必要时结束网关进程后删除 .zhin/gateway.sock`;
    return error.message;
  }
  if (error instanceof LocalGatewayRpcError) return `网关拒绝请求（${error.code}）：${error.message}`;
  return error instanceof Error ? error.message : String(error);
}

/** The running gateway, or undefined. Not-owner / unreachable are thrown. */
export function probeGateway(target: GatewayTarget): Promise<LocalGatewayInfoResult | undefined> {
  return probeLocalGateway({ root: target.root, ...(target.uid ? { uid: target.uid } : {}) });
}

export async function withGateway<T>(target: GatewayTarget, use: (client: LocalGatewayClient) => Promise<T>): Promise<T> {
  const client = await LocalGatewayClient.connect({ root: target.root, ...(target.uid ? { uid: target.uid } : {}) });
  try { return await use(client); } finally { client.close(); }
}

// ---- output ----

export interface Output {
  out(text: string): void;
  err(text: string): void;
}

export const processOutput: Output = {
  out: (text) => { process.stdout.write(text); },
  err: (text) => { process.stderr.write(text); },
};

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d${hours % 24}h`;
}

export function describeInstance(status: GatewayInstanceStatus): string {
  const parts: string[] = [];
  if (status.pid) parts.push(`pid ${status.pid}`);
  if (status.generation !== undefined) parts.push(`generation ${status.generation}`);
  if (status.startedAt) parts.push(`已运行 ${formatDuration(Date.now() - status.startedAt)}`);
  if (status.state !== 'running' && status.lastExitCode !== null) parts.push(`最近退出码 ${status.lastExitCode}`);
  if (status.recentRestarts) parts.push(`近一分钟重启 ${status.recentRestarts} 次`);
  return `${status.state}${parts.length ? `（${parts.join('，')}）` : ''}`;
}

function megabytes(bytes: number): string {
  return `${Math.round(bytes / 1024 / 1024)}MB`;
}

/** One line on the instance's memory (#1250): RSS now, peak, change over the retained window, alert. */
export function describeInstanceMemory(status: GatewayInstanceStatus): string | undefined {
  const memory = status.state === 'running' ? status.memory : undefined;
  if (!memory) return undefined;
  const growth = memory.rssGrowth;
  const parts = [`RSS ${megabytes(memory.latest.rss)}`, `堆 ${megabytes(memory.latest.heapUsed)}`, `采样峰值 ${megabytes(memory.peakRss)}`];
  if (memory.windowMs >= 60_000) {
    const growthMb = Math.round(growth / 1024 / 1024);
    const sign = growthMb > 0 ? '+' : growthMb < 0 ? '-' : '±';
    parts.push(`近 ${formatDuration(memory.windowMs)} ${sign}${Math.abs(growthMb)}MB`);
  }
  const alert = memory.alert
    ? `；⚠ 超过告警阈值 ${megabytes(memory.alert.thresholdBytes)}（gateway.memoryAlert）`
    : '';
  return `内存：${parts.join('，')}${alert}`;
}

export interface RenderStatusOptions {
  /**
   * The bootstrap token, from {@link consoleSetupToken}: while the Console is not initialized the
   * Console link carries it after `#` (ADR 0053 §1, #1250 start-bg-no-setup-link).
   */
  readonly setupToken?: string;
}

export function renderStatus(result: LocalGatewayInfoResult, now = Date.now(), options: RenderStatusOptions = {}): string[] {
  const { gateway, instance } = result;
  const lines = [
    `网关：运行中（pid ${gateway.pid}，${gateway.mode}，v${gateway.version}，已运行 ${formatDuration(now - gateway.startedAt)}）`,
  ];
  for (const origin of gateway.origins) lines.push(`  HTTP：${origin}`);
  const origin = gateway.origins[0];
  if (origin && !result.consoleInitialized && options.setupToken) {
    lines.push(`  Console 尚未初始化，打开此链接完成初始化：${consoleLink(origin, options.setupToken)}`);
    lines.push('    （令牌在 # 之后，不会发给 console.zhin.dev；也可以运行 zhin console init）');
  } else {
    if (origin) lines.push(`  Console：${consoleLink(origin)}`);
    if (!result.consoleInitialized) {
      lines.push('  Console 尚未初始化：在登录页填写 .env 的 HTTP_TOKEN（初始化令牌），或运行 zhin console init'
        + '（输出不是终端时，链接里不带令牌）');
    }
  }
  lines.push(`实例：${describeInstance(instance)}`);
  const memory = describeInstanceMemory(instance);
  if (memory) lines.push(`  ${memory}`);
  for (const plugin of instance.quarantined ?? []) {
    lines.push(`  ⚠ 插件 ${plugin.instanceKey} 启动失败，已在没有它的情况下运行：${plugin.error}`);
    lines.push(`    修好后 zhin restart；不再需要就停用它：zhin disable ${plugin.instanceKey}`);
  }
  if (instance.lastFailure && instance.state !== 'running') {
    lines.push(`  最近失败：${instance.lastFailure.message}`);
    for (const line of instance.lastFailure.logTail.slice(-10)) lines.push(`    ${line}`);
  }
  return lines;
}

export interface ConsoleSetupTokenOptions {
  /** Whether stdout is an interactive terminal (the token is never written to logs or pipes). */
  readonly interactive?: boolean;
  /** Reads the resolved `http.token` (tests). */
  readonly readToken?: (root: string, environment: string) => Promise<string | undefined>;
}

/**
 * The bootstrap token to print in the Console link: only while the Console has no owner, only to
 * an interactive terminal, and only when `http.token` resolves (ADR 0053 §1).
 */
export async function consoleSetupToken(
  root: string,
  status: LocalGatewayInfoResult,
  environment: string,
  options: ConsoleSetupTokenOptions = {},
): Promise<string | undefined> {
  if (status.consoleInitialized || !status.gateway.origins[0]) return undefined;
  if (!(options.interactive ?? process.stdout.isTTY === true)) return undefined;
  const read = options.readToken ?? (async (projectRoot: string, name: string) => {
    const { loadGatewayHttpConfig } = await import('@zhin.js/gateway/server');
    return (await loadGatewayHttpConfig(projectRoot, name)).token;
  });
  try {
    const token = await read(root, environment);
    return token?.trim() ? token : undefined;
  } catch {
    return undefined;
  }
}

const PHASE_LABELS: Readonly<Record<string, string>> = {
  snapshot: '备份项目文件',
  'stop-instance': '停止实例',
  'package-manager': '执行包管理器',
  configure: '写入插件声明与配置',
  'apply-hot': '在运行中的实例里应用（不重启）',
  'start-instance': '启动实例',
  rollback: '回滚',
  'restore-files': '恢复项目文件',
  reinstall: '重新安装依赖',
  'restart-instance': '重新启动旧版本实例',
  done: '完成',
};

/** Prefix of the package manager's own lines, so they read apart from the transaction steps (#1250). */
export const PACKAGE_MANAGER_LINE_PREFIX = '    │ ';

/**
 * Prints transaction progress; returns the event printer. Steps are `  · <step>` lines; the
 * package manager's output is printed verbatim under the step that ran it, each line prefixed with
 * {@link PACKAGE_MANAGER_LINE_PREFIX}.
 */
export function packageEventPrinter(output: Output = processOutput): (event: GatewayPackageEvent) => void {
  const pending: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' };
  const write = (stream: 'stdout' | 'stderr', text: string) => (stream === 'stderr' ? output.err : output.out)(text);
  const flush = () => {
    for (const stream of ['stdout', 'stderr'] as const) {
      if (pending[stream]) write(stream, `${PACKAGE_MANAGER_LINE_PREFIX}${pending[stream]}\n`);
      pending[stream] = '';
    }
  };
  return (event) => {
    if (event.type === 'output') {
      const lines = (pending[event.stream] + event.chunk).split(/\r?\n/u);
      pending[event.stream] = lines.pop() ?? '';
      for (const line of lines) write(event.stream, `${PACKAGE_MANAGER_LINE_PREFIX}${line}\n`);
      return;
    }
    flush();
    if (event.type === 'start') output.out(`→ ${event.operation} ${event.packages.map((item) => item.spec).join(' ') || '(全部依赖)'}\n`);
    else if (event.type === 'phase') output.out(`  · ${PHASE_LABELS[event.phase] ?? event.phase}\n`);
  };
}

/** The rollback failures of a `rollbackFailed` transaction, the restart reported apart from the restore. */
function rollbackFailureLines(result: GatewayPackageTransactionResult): string[] {
  const lines: string[] = [];
  if (result.rollbackError) lines.push(`  回滚错误（恢复文件 / 重新安装依赖）：${result.rollbackError}`);
  if (result.restartError) lines.push(`  重新启动实例失败：${result.restartError}（用 zhin logs 查看原因，处理后运行 zhin restart）`);
  else if (result.instance.before !== 'unmanaged' && result.instance.before !== 'stopped') {
    lines.push(`  实例已重新启动（${result.instance.after}）`);
  }
  return lines;
}

/**
 * What the CLI found after a successful install / update (#1250 release-cooldown-invisible): the
 * packages below their target version. Read from node_modules by the CLI, not sent by the gateway.
 */
export interface TransactionReleaseCheck {
  readonly shortfalls: readonly ReleaseShortfall[];
  readonly locale: Locale;
  /** The header and one line per shortfall (`releaseShortfallLines`). */
  readonly lines: readonly string[];
}

/** One rendered line and its stream: the result head stays on stdout, the shortfall details go to stderr. */
export interface TransactionResultLine {
  readonly stream: 'out' | 'err';
  readonly line: string;
}

/**
 * {@link renderTransactionResult} with streams. A partly done install / update keeps its head
 * ("! … 部分完成") and the hints on stdout and writes the shortfall details to stderr; a failure
 * goes to stderr; everything else to stdout.
 */
export function transactionResultLines(result: GatewayPackageTransactionResult, check?: TransactionReleaseCheck): TransactionResultLine[] {
  const lines = renderTransactionResult(result, check);
  if (!result.ok) return lines.map(line => ({ stream: 'err' as const, line }));
  const detail = result.plugin || !check?.shortfalls.length ? 0 : check.lines.length;
  return lines.map((line, index) => ({ stream: index >= 1 && index <= detail ? 'err' as const : 'out' as const, line }));
}

function printTransactionResult(output: Output, result: GatewayPackageTransactionResult, check?: TransactionReleaseCheck): void {
  for (const { stream, line } of transactionResultLines(result, check)) output[stream](`${line}\n`);
}

export function renderTransactionResult(result: GatewayPackageTransactionResult, check?: TransactionReleaseCheck): string[] {
  const names = result.packages.map((item) => item.spec).join(' ') || '(全部依赖)';
  if (result.ok && result.plugin) {
    const { instanceKey, packageName, enabled, changed, apply, restartDetail } = result.plugin;
    const state = enabled ? '启用' : '停用';
    if (!changed) return [`✓ 插件实例 ${instanceKey}（${packageName}）已是${state}状态，未改动配置，实例未重启`];
    const head = `✓ 已${state}插件实例 ${instanceKey}（${packageName}），已更新 disable_plugins`;
    // #1250: say whether the change applied in place or needed a restart, and why.
    if (apply === 'hot') return [`${head}，已热生效，实例未重启`];
    if (apply === 'none') return [`${head}（实例未运行，下次启动时生效）`];
    // An older gateway does not say how it applied the change.
    if (apply === undefined) return [`${head}（实例 ${result.instance.before} → ${result.instance.after}）`];
    return [`${head}（实例已重启：${result.instance.before} → ${result.instance.after}）`,
      ...(restartDetail ? [`  重启原因：${restartDetail}`] : [])];
  }
  const ignored = result.ignoredBuilds ? [`! ${ignoredBuildsHint(result.ignoredBuilds)}`] : [];
  if (result.ok && check?.shortfalls.length) {
    // Not "done": some package stayed below the version the user expects (exit code stays 0, see updateCommand).
    const head = check.locale === 'en'
      ? `! ${result.operation} partly done: ${names === '(全部依赖)' ? '(all dependencies)' : names} (instance ${result.instance.before} → ${result.instance.after})`
      : `! ${result.operation} 部分完成：${names}（实例 ${result.instance.before} → ${result.instance.after}）`;
    return [head, ...check.lines, ...ignored, ...configurationHints(result.needsConfiguration ?? [])];
  }
  if (result.ok) return [`✓ ${result.operation} 完成：${names}（实例 ${result.instance.before} → ${result.instance.after}）`,
    ...ignored, ...configurationHints(result.needsConfiguration ?? [])];
  const lines = result.status === 'rolledBack'
    ? [`✗ ${result.operation} 失败（阶段 ${result.failedPhase ?? '?'}），已回滚：${result.error ?? ''}`]
    : [`✗ ${result.operation} 失败（阶段 ${result.failedPhase ?? '?'}）且回滚未完成：${result.error ?? ''}`, ...rollbackFailureLines(result)];
  lines.push(...ignored);
  if (result.logTail?.length) {
    lines.push('实例日志尾部：');
    for (const line of result.logTail.slice(-20)) lines.push(`  ${line}`);
  }
  return lines;
}

/** Hints for plugins installed but left undeclared until their configuration is complete. */
export function configurationHints(needs: readonly GatewayPluginConfigurationNeed[]): string[] {
  return needs.map((need) => {
    const missing = [...need.missing, ...need.missingEnv.map((name) => `环境变量 ${name}`)].join('、') || '必填配置';
    return `! ${need.name} 已安装但未启用：需要先配置 ${missing}。请在 Console 的插件配置中填写后声明（gateway.plugins.declare），`
      + `或在配置文件中添加 plugins.${need.instanceKey}: ${need.name} 与 ${need.instanceKey} 配置段，再运行 zhin restart`;
  });
}

export interface PackageOperationRequest {
  readonly operation: GatewayPackageOperation;
  readonly packages: readonly string[] | 'all';
  readonly enable?: boolean;
  readonly removeDependency?: boolean;
}

function rpcData(request: PackageOperationRequest): Record<string, unknown> {
  return {
    packages: request.packages,
    ...(request.enable === undefined || request.operation !== 'install' ? {} : { enable: request.enable }),
    ...(request.removeDependency === undefined || request.operation !== 'uninstall' ? {} : { removeDependency: request.removeDependency }),
  };
}

const RPC_BY_OPERATION = {
  install: GATEWAY_RPC.INSTALL,
  uninstall: GATEWAY_RPC.UNINSTALL,
  update: GATEWAY_RPC.UPDATE,
} as const;

export interface PackageOperationOptions {
  /**
   * After a successful install / update, finds the packages below their target version
   * (`checkReleaseShortfalls`); a non-empty answer turns "完成" into "部分完成" with the list.
   */
  readonly releaseCheck?: (progress: (line: string) => void) => Promise<TransactionReleaseCheck | undefined>;
}

async function releaseCheckOf(result: GatewayPackageTransactionResult, options: PackageOperationOptions, output: Output): Promise<TransactionReleaseCheck | undefined> {
  if (!result.ok || !options.releaseCheck || result.plugin) return undefined;
  try { return await options.releaseCheck(line => output.out(`  · ${line}\n`)); } catch { return undefined; }
}

/** Runs a dependency transaction through the running gateway, streaming its progress. */
export async function runPackageOperationViaGateway(
  target: GatewayTarget,
  request: PackageOperationRequest,
  output: Output = processOutput,
  options: PackageOperationOptions = {},
): Promise<GatewayPackageTransactionResult> {
  const print = packageEventPrinter(output);
  const result = await withGateway(target, (client) => client.request<GatewayPackageTransactionResult>(
    RPC_BY_OPERATION[request.operation], rpcData(request), { onEvent: print },
  ));
  printTransactionResult(output, result, await releaseCheckOf(result, options, output));
  return result;
}

export interface PluginEnablementRequest {
  /** Instance key, or the package name of a package declared once. */
  readonly plugin: string;
  readonly enabled: boolean;
}

/** `zhin enable` / `zhin disable` through the running gateway (configuration-only transaction). */
export async function runPluginEnablementViaGateway(
  target: GatewayTarget,
  request: PluginEnablementRequest,
  output: Output = processOutput,
): Promise<GatewayPackageTransactionResult> {
  const print = packageEventPrinter(output);
  const result = await withGateway(target, (client) => client.request<GatewayPackageTransactionResult>(
    request.enabled ? GATEWAY_RPC.ENABLE : GATEWAY_RPC.DISABLE, { plugin: request.plugin }, { onEvent: print },
  ));
  for (const line of renderTransactionResult(result)) (result.ok ? output.out : output.err)(`${line}\n`);
  return result;
}

/** The same transaction without a gateway (no instance to stop / start). */
export async function runPackageOperationDirect(
  target: GatewayTarget,
  request: PackageOperationRequest,
  output: Output = processOutput,
  service: GatewayPackageService = new GatewayPackageService({ projectRoot: target.root }),
  operationOptions: PackageOperationOptions = {},
): Promise<GatewayPackageTransactionResult> {
  const onEvent = packageEventPrinter(output);
  const options = { principal: 'local' as const, onEvent };
  const result = request.operation === 'update'
    ? await service.update(request.packages, options)
    : request.packages === 'all'
      ? (() => { throw new Error('只有 update 可以作用于全部依赖'); })()
      : request.operation === 'install'
        ? await service.install(request.packages, { ...options, ...(request.enable === undefined ? {} : { enable: request.enable }) })
        : await service.uninstall(request.packages, { ...options, ...(request.removeDependency === undefined ? {} : { removeDependency: request.removeDependency }) });
  printTransactionResult(output, result, await releaseCheckOf(result, operationOptions, output));
  return result;
}

// ---- background start ----

export interface StartDaemonOptions {
  readonly root: string;
  /** Start options for the instance (`--mode production …`). */
  readonly args: readonly string[];
  /** CLI script; default `process.argv[1]`. */
  readonly entry?: string;
  readonly timeoutMs?: number;
  readonly uid?: () => number | undefined;
}

export interface StartDaemonResult {
  readonly pid: number;
  readonly status: LocalGatewayInfoResult;
  readonly logFile: string;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const MAX_TAIL_BYTES = 4 * 1024 * 1024;

/** Last `lines` lines of a text file (empty when missing). */
export function readFileTail(file: string, lines: number): string[] {
  if (lines <= 0) return [];
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    if (size === 0) return [];
    const length = Math.min(size, MAX_TAIL_BYTES);
    const start = Math.max(0, size - length);
    const buffer = Buffer.allocUnsafe(length);
    let offset = 0;
    while (offset < length) {
      const bytesRead = readSync(fd, buffer, offset, length - offset, start + offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    let text = buffer.subarray(0, offset).toString('utf8');
    if (start > 0) {
      const firstNewline = text.indexOf('\n');
      if (firstNewline >= 0) text = text.slice(firstNewline + 1);
    }
    const all = text.split('\n');
    if (all.at(-1) === '') all.pop();
    return all.slice(-lines);
  } catch {
    return [];
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* already closed */ }
    }
  }
}

/**
 * Starts the gateway as a detached background process (`zhin runtime start --daemon …`) with
 * its own output in `.zhin/logs/gateway.log`, and waits until its control socket answers.
 */
export async function startGatewayDaemon(options: StartDaemonOptions): Promise<StartDaemonResult> {
  const entry = options.entry ?? process.argv[1];
  if (!entry) throw new Error('无法确定 zhin 可执行文件路径');
  const logFile = gatewayLogFile(options.root);
  mkdirSync(dirname(logFile), { recursive: true });
  const fd = openSync(logFile, 'a', 0o600);
  let exit: { code: number | null; signal: NodeJS.Signals | null } | undefined;
  let child;
  try {
    const command = supervisedChildCommand(entry, ['runtime', 'start', '--daemon', ...options.args]);
    child = spawn(command.command, command.args, {
      cwd: options.root,
      detached: true,
      stdio: ['ignore', fd, fd],
      env: process.env,
      windowsHide: true,
    });
  } finally {
    closeSync(fd);
  }
  child.once('exit', (code, signal) => { exit = { code, signal }; });
  const pid = child.pid;
  if (pid === undefined) throw new Error('无法启动网关进程');
  const deadline = Date.now() + (options.timeoutMs ?? 30_000);
  try {
    let status: LocalGatewayInfoResult | undefined;
    while (!status) {
      if (exit) throw new Error(`网关进程已退出（code ${exit.code ?? 'none'}${exit.signal ? `, ${exit.signal}` : ''}）。日志 ${logFile}：\n${readFileTail(logFile, 20).join('\n')}`);
      if (Date.now() > deadline) throw new Error(`网关在 ${options.timeoutMs ?? 30_000} ms 内没有就绪；查看 ${logFile}`);
      try {
        const probed = await probeGateway({ root: options.root, ...(options.uid ? { uid: options.uid } : {}) });
        if (probed?.gateway.pid === pid) status = probed;
      } catch (error) {
        // Not answering yet (handler not installed, socket being replaced): keep waiting.
        const transient = error instanceof LocalGatewayRpcError
          || (error instanceof LocalGatewayClientError && error.code === 'unreachable');
        if (!transient) throw error;
      }
      if (!status) await sleep(150);
    }
    // Give the instance a moment to come up so the summary is useful.
    while (status.instance.state === 'starting' && Date.now() < deadline) {
      await sleep(250);
      status = (await probeGateway({ root: options.root, ...(options.uid ? { uid: options.uid } : {}) })) ?? status;
    }
    return { pid, status, logFile };
  } finally {
    child.removeAllListeners('exit');
    child.unref();
  }
}

/** Waits until the gateway's socket stops answering and its process is gone. */
export async function waitForGatewayExit(target: GatewayTarget, pid: number, timeoutMs = 60_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let live: LocalGatewayInfoResult | undefined;
    try { live = await probeGateway(target); } catch { live = undefined; }
    if (!live && !isProcessRunning(pid)) return true;
    await sleep(150);
  }
  return false;
}
