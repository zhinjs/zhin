import { Command, Option } from 'commander';
import { randomUUID } from 'node:crypto';
import {
  CONFIG_RPC, type ConsoleConfigPatchOperation, type ConsoleConfigProjectPatchResult, type ConsoleConfigProjectRead,
  type ConsoleConfigSource,
} from '@zhin.js/console';
import { configCheckCommand } from './config-check.js';
import { ALLOW_UNVERIFIED_HOST_OPTION_DESCRIPTION, gatewayNotRunningMessage, HostConfigInvalidError, HostTargetError, loadHostHttpConfig, normalizeHostUrl, verifyHostProject } from '../utils/host-http.js';
import { findConfigFile } from '@zhin.js/gateway/project';
import {
  ConsoleAuthenticationError, ConsoleConnectionError, ConsoleRequestUnconfirmedError, ConsoleRpcError, requestPluginConsole,
} from '../plugin-management/console-client.js';
import { ConfigCommitRefusedError, formatConfigurationPath, parseConfigurationPath, REDACTED_CONFIG_VALUE } from '@zhin.js/gateway/config';
import { DEPENDENCY_TRANSACTION_BUSY_MESSAGE } from '@zhin.js/http';
import { isCliDebug } from '../utils/cli-flags.js';
import { probeGateway } from '../utils/gateway.js';
import { isGatewayHeldPath } from '../utils/gateway-config-restart.js';
import { describeGatewayRestart, gatewayRestartCommand } from '../utils/process-manager.js';
import { createOfflineConfigurationStore, ENVIRONMENT_NAME, requireConfigFile } from '../utils/config-offline.js';

/**
 * Public exit-code contract of `zhin config get|set|unset|list` (documented in docs/cli).
 * 1 covers every other failure (usage, not found, authentication, authoritative Host rejection) and a write
 * that was saved but not applied (superseded, or a failed/blocked group): the file was written in that case.
 */
export const CONFIG_EXIT_CODES = Object.freeze({
  ok: 0,
  error: 1,
  restartPending: 3,
  conflict: 4,
  invalid: 5,
  unknown: 6,
  notConnected: 7,
} as const);

type Options = {
  plain?: boolean;
  offline?: boolean; host?: string; live?: string; allowUnverifiedHost?: boolean; tokenEnv?: string; json?: boolean; environment?: string; reveal?: boolean;
};
type Connection = { host: string; token?: string; tokenEnvironment: string; fetch?: import('@zhin.js/gateway/local').LocalGatewayFetch };
type Outcome = Readonly<Record<string, unknown> & { status: string; message: string }>;

class ConfigCommandError extends Error {
  constructor(readonly outcome: Outcome, readonly exitCode: number) {
    super(outcome.message);
  }
}

const NOT_CONNECTED_MESSAGE = '未连接到运行中的 Host，未发送任何请求，文件未修改；如确认要离线操作，请显式加 --offline';

/**
 * Verification evidence for operators: what to look up before deciding whether to resubmit.
 * Printed with `--debug` (or `ZHIN_CLI_DEBUG=1`) only, and always for an unknown outcome (exit 6),
 * where the request id is what to look up; `--json` always carries the fields.
 */
function evidence(outcome: Readonly<Record<string, unknown>>, unknownOutcome = false): string | undefined {
  if (!unknownOutcome && !isCliDebug()) return undefined;
  const parts = (['requestId', 'expectedRevision'] as const)
    .filter(key => typeof outcome[key] === 'string').map(key => `${key}=${String(outcome[key])}`);
  return parts.length ? parts.join(' ') : undefined;
}

/**
 * `--json` prints exactly one compact JSON object (stdout); otherwise only the human-readable lines:
 * on stderr for a refused value (validation failure, exit 5, #1250 config-set-validation-on-stdout),
 * on stdout otherwise.
 */
function emit(outcome: Readonly<Record<string, unknown>>, options: Options, human: string, unknownOutcome = false, failed = false): void {
  if (options.json) { console.log(JSON.stringify(outcome)); return; }
  if (failed) console.error(human);
  else console.log(human);
  const line = evidence(outcome, unknownOutcome);
  if (line) console.error(line);
}

function usage(message: string): ConfigCommandError {
  return new ConfigCommandError({ status: 'usage', message }, CONFIG_EXIT_CODES.error);
}

async function connection(options: Options): Promise<Connection> {
  const tokenEnvironment = options.tokenEnv ?? 'ZHIN_CONSOLE_TOKEN';
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(tokenEnvironment)) throw usage('无效的 token 环境变量名');
  if (tokenEnvironment !== 'ZHIN_CONSOLE_TOKEN' && process.env[tokenEnvironment] === undefined) {
    throw usage(`指定的 Console token 环境变量 ${tokenEnvironment} 未设置`);
  }
  const envToken = tokenEnvironment === 'ZHIN_CONSOLE_TOKEN'
    ? (process.env.ZHIN_CONSOLE_TOKEN ?? process.env.HTTP_TOKEN)
    : process.env[tokenEnvironment];
  const explicit = options.host ?? options.live;
  if (explicit) {
    // An explicit address on this machine must be this project's gateway before the token goes there (#1250).
    if (findConfigFile(process.cwd())) {
      try { await verifyHostProject(normalizeHostUrl(explicit), process.cwd(), { allowUnverifiedHost: options.allowUnverifiedHost === true }); }
      catch (error) {
        if (error instanceof HostTargetError) {
          throw new ConfigCommandError({ status: error.code, host: explicit, message: error.message }, CONFIG_EXIT_CODES.error);
        }
        throw error;
      }
    }
    return { host: explicit, token: envToken, tokenEnvironment };
  }
  let discovered: Awaited<ReturnType<typeof loadHostHttpConfig>>;
  try {
    discovered = await loadHostHttpConfig(process.cwd());
  } catch (error) {
    // No gateway for this project: never fall back to the configured port, where another
    // project's gateway may answer and receive the token (#1250).
    if (error instanceof HostTargetError) {
      throw new ConfigCommandError({ status: 'not-connected', message: gatewayNotRunningMessage({ offline: true }) }, CONFIG_EXIT_CODES.notConnected);
    }
    if (error instanceof HostConfigInvalidError) {
      throw new ConfigCommandError({ status: 'config-invalid', message: error.message }, CONFIG_EXIT_CODES.error);
    }
    throw error;
  }
  if (!discovered?.fetch) {
    throw new ConfigCommandError({ status: 'not-connected',
      message: `未找到 Host 地址；请用 --host <url> 指定运行中的 Host。${NOT_CONNECTED_MESSAGE}` }, CONFIG_EXIT_CODES.notConnected);
  }
  // This project's gateway answers over its local socket: as the local owner, or — with an explicit
  // Console API token (ZHIN_CONSOLE_TOKEN / --token-env) — as that token's principal. The
  // bootstrap HTTP_TOKEN is not a user credential and is not sent.
  const userToken = (tokenEnvironment === 'ZHIN_CONSOLE_TOKEN' ? process.env.ZHIN_CONSOLE_TOKEN : process.env[tokenEnvironment])?.trim()
    || discovered.token || undefined;
  return { host: discovered.baseUrl, token: userToken, tokenEnvironment, fetch: discovered.fetch };
}

/** Pre-mutation requests: a lost reply means nothing was written, so it is not `unknown`. */
async function read<T>(target: Connection, data: Record<string, unknown>): Promise<T> {
  try {
    return await requestPluginConsole<T>(target.host, data, target.tokenEnvironment, { token: target.token, ...(target.fetch ? { fetch: target.fetch } : {}) });
  } catch (error) {
    throw transportFailure(error, false);
  }
}

function transportFailure(error: unknown, dispatchedMutation: boolean, extra: Readonly<Record<string, unknown>> = {}): unknown {
  if (error instanceof ConsoleConnectionError) {
    return new ConfigCommandError({ status: 'not-connected', host: error.host, code: error.code ?? null, message: NOT_CONNECTED_MESSAGE },
      CONFIG_EXIT_CODES.notConnected);
  }
  if (error instanceof ConsoleAuthenticationError) {
    return new ConfigCommandError({ status: 'unauthorized', httpStatus: error.status,
      message: 'Host 拒绝了 Console 凭据（检查 ZHIN_CONSOLE_TOKEN / http.token）；未回退离线' }, CONFIG_EXIT_CODES.error);
  }
  if (error instanceof ConsoleRpcError) {
    return new ConfigCommandError({ status: 'rejected', ...extra, message: `Host 拒绝请求：${error.message}` }, CONFIG_EXIT_CODES.error);
  }
  if (error instanceof ConsoleRequestUnconfirmedError) {
    const httpStatus = error.httpStatus === undefined ? {} : { httpStatus: error.httpStatus };
    return dispatchedMutation
      ? new ConfigCommandError({ status: 'unknown', ...extra, requestId: error.requestId, ...httpStatus,
        message: '结果未知：请求已发出但未收到确定回执。请先用 zhin config get 核对，勿重复提交；未回退离线、未重试。' }, CONFIG_EXIT_CODES.unknown)
      : new ConfigCommandError({ status: 'error', requestId: error.requestId, ...httpStatus,
        message: '未收到 Host 的有效响应；未发送任何写入' }, CONFIG_EXIT_CODES.error);
  }
  return error;
}

function commandPath(input: string): readonly string[] {
  let path: readonly string[];
  try { path = parseConfigurationPath(input); }
  catch { throw new ConfigCommandError({ status: 'invalid-path', message: `无效的配置路径：${input}` }, CONFIG_EXIT_CODES.error); }
  if (!path.length) throw new ConfigCommandError({ status: 'invalid-path', message: '配置路径不能为空' }, CONFIG_EXIT_CODES.error);
  return path;
}

const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
const sourceRevision = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const paths = (value: unknown): boolean => Array.isArray(value) && value.every(path => strings(path) && path.every(segment => segment.length > 0));
const GROUP_STATUSES = ['applied', 'restart-pending', 'blocked', 'failed', 'superseded', 'unknown'];
function receipt(value: unknown, expectedRevision: string): boolean {
  return record(value) && typeof value.operationId === 'string' && value.operationId.length > 0
    && value.sourceRevision === expectedRevision && value.saved === true
    && Number.isSafeInteger(value.generation) && Number(value.generation) > 0
    && Number.isSafeInteger(value.applicationRevision) && Number(value.applicationRevision) >= 0
    && Array.isArray(value.groups) && value.groups.every(group => record(group)
      && typeof group.id === 'string' && paths(group.paths) && strings(group.dependsOn)
      && typeof group.status === 'string' && GROUP_STATUSES.includes(group.status));
}

/** A structurally invalid mutation reply is not evidence of anything: it is `unknown`. */
function patchResult(value: unknown, expectedRevision: string): ConsoleConfigProjectPatchResult | undefined {
  if (!record(value)) return undefined;
  let valid = false;
  if (value.status === 'unconfirmed') valid = typeof value.message === 'string' && value.expectedRevision === expectedRevision;
  else if (value.status === 'conflict') valid = sourceRevision(value.revision) && typeof value.message === 'string'
    && Array.isArray(value.current) && value.current.every(item => record(item) && paths([item.path]));
  else if (value.status === 'invalid') valid = typeof value.message === 'string' && sourceRevision(value.revision)
    && strings(value.missingEnv) && Array.isArray(value.errors)
    && value.errors.every(error => record(error) && typeof error.path === 'string' && typeof error.message === 'string');
  else if (value.status === 'saved') valid = sourceRevision(value.revision)
    && typeof value.restartRequired === 'boolean' && typeof value.message === 'string' && paths(value.paths) && strings(value.missingEnv)
    && (value.application === undefined || receipt(value.application, value.revision as string))
    && (value.applicationError === undefined || (typeof value.applicationError === 'string'
      && ['unconfirmed', 'superseded', 'invalid'].includes(value.applicationError)));
  return valid ? value as ConsoleConfigProjectPatchResult : undefined;
}

/** Maps a Host patch receipt onto the public exit-code contract. */
export function configPatchExitCode(result: ConsoleConfigProjectPatchResult): number {
  switch (result.status) {
    case 'conflict': return CONFIG_EXIT_CODES.conflict;
    case 'invalid': return CONFIG_EXIT_CODES.invalid;
    case 'unconfirmed': return CONFIG_EXIT_CODES.unknown;
    case 'saved': {
      if (result.applicationError === 'unconfirmed') return CONFIG_EXIT_CODES.unknown;
      if (result.applicationError === 'invalid') return CONFIG_EXIT_CODES.invalid;
      if (result.applicationError === 'superseded') return CONFIG_EXIT_CODES.error;
      const groups = result.application?.groups ?? [];
      if (groups.some(group => group.status === 'unknown')) return CONFIG_EXIT_CODES.unknown;
      if (groups.some(group => ['failed', 'blocked', 'superseded'].includes(group.status))) return CONFIG_EXIT_CODES.error;
      if (result.restartRequired || groups.some(group => group.status === 'restart-pending')) return CONFIG_EXIT_CODES.restartPending;
      return CONFIG_EXIT_CODES.ok;
    }
  }
}

type SavedResult = Extract<ConsoleConfigProjectPatchResult, { status: 'saved' }>;

/**
 * Names what waits for a restart and the exact command. The groups cover every setting the running
 * instance still has pending, earlier saves included; a Host that sends none leaves the saved paths.
 */
async function restartPendingMessage(result: SavedResult, target: Connection): Promise<string> {
  const pending = result.application?.groups.filter(group => group.status === 'restart-pending') ?? [];
  const pendingPaths = pending.length ? pending.flatMap(group => group.paths) : result.paths;
  // The gateway re-reads its own `gateway` block every minute, whatever the instance reports.
  const paths = pendingPaths.filter(path => path[0] !== 'gateway');
  // A pending `.env` change has no path: it may come from this save, an earlier one or an edit by hand.
  const environment = pending.some(group => group.id === 'environment');
  if (!paths.length && !environment && pendingPaths.length) return '已保存；网关会在一分钟内重新读取 gateway 配置，无需重启';
  const labels = new Set(paths.map(path => formatConfigurationPath(path) ?? path.join('.')));
  if (environment) labels.add('.env 中的变量');
  const saved = labels.size ? `已保存；重启后才会生效：${[...labels].join('、')}` : '已保存；部分配置需重启后生效';
  const gateway = (environment ? [...paths, ...result.paths] : paths).some(isGatewayHeldPath);
  if (!gateway && !environment) return `${saved}\n  重启实例：zhin restart`;
  // Only this project's own gateway (local socket) can be asked how it runs.
  const running = target.fetch ? await probeGateway({ root: process.cwd() }).catch(() => undefined) : undefined;
  const restart = running ? describeGatewayRestart(gatewayRestartCommand(running.gateway)) : 'zhin restart --gateway';
  return gateway
    ? `${saved}\n  重启网关：${restart}\n  其中有网关启动时读取的配置，zhin restart 只重启实例，不会让它生效`
    : `${saved}\n  重启实例：zhin restart\n  如果改过 http 或 console 配置引用的变量，要重启网关：${restart}`;
}

function patchMessage(result: ConsoleConfigProjectPatchResult, code: number): string {
  if (result.status === 'conflict') {
    return [`${result.message}（版本冲突，未保存）`,
      ...result.current.map(item => `  ${item.path.join('.')}: ${item.value === undefined ? '(不存在)' : JSON.stringify(item.value)}`)].join('\n');
  }
  if (result.status === 'invalid') {
    return [`${result.message}`, ...result.errors.map(error => `  ${error.path.replace(/^\$\.?/u, '') || '(整个配置)'}: ${error.message}`)].join('\n');
  }
  if (result.status === 'unconfirmed') return '结果未知：Host 无法确认是否已保存。请先用 zhin config get 核对，勿重复提交。';
  if (code === CONFIG_EXIT_CODES.ok) return result.application ? '已保存并生效' : result.message;
  if (code === CONFIG_EXIT_CODES.unknown) return '已保存，但生效结果未知；请先用 zhin config get 核对，勿重复提交';
  return result.message;
}

async function readProject(options: Options, path: readonly string[]): Promise<ConsoleConfigProjectRead> {
  const request = { path: [...path], reveal: options.reveal === true };
  if (options.offline) return createOfflineConfigurationStore(process.cwd(), options.environment ?? 'development').readProject(request);
  return read<ConsoleConfigProjectRead>(await connection(options), { type: CONFIG_RPC.GET_PROJECT, ...request });
}

/** Where secret values were stored, one line per field (never the value). */
function envSecretLines(result: Readonly<Record<string, unknown>>): string[] {
  const moved = Array.isArray(result.envSecrets) ? result.envSecrets : [];
  return moved.filter(record).filter(item => strings(item.path) && typeof item.variable === 'string')
    .map(item => `敏感字段 ${(item.path as string[]).join('.')} 的值已写入 .env 的 ${String(item.variable)}，配置中保留 \${${String(item.variable)}} 引用`);
}

async function mutate(options: Options, patches: readonly ConsoleConfigPatchOperation[]): Promise<void> {
  const secretStorage = options.plain ? { secretStorage: 'plain' as const } : {};
  if (options.plain && !options.json) {
    console.error('警告：--plain 会把敏感字段的值以明文写进配置文件；建议去掉 --plain，让值写入 .env、配置保留 ${VAR} 引用');
  }
  if (options.offline) {
    const store = createOfflineConfigurationStore(process.cwd(), options.environment ?? 'development');
    const { revision: expectedRevision } = await store.readProject({ path: [], reveal: true });
    // Offline: the operator edits the project's own files, `.env` included.
    let result: Awaited<ReturnType<typeof store.patchProject>>;
    try {
      result = await store.patchProject({ expectedRevision, patches, ...secretStorage }, { environmentWrite: true });
    } catch (error) {
      // A dependency transaction holds its lock (its rollback would undo the save): nothing was written.
      if (error instanceof ConfigCommitRefusedError && error.message.startsWith(DEPENDENCY_TRANSACTION_BUSY_MESSAGE)) {
        throw new ConfigCommandError({ status: 'refused', message: `文件未修改：${error.message}` }, CONFIG_EXIT_CODES.error);
      }
      throw error;
    }
    const code = result.status === 'saved' ? CONFIG_EXIT_CODES.ok : configPatchExitCode(result);
    const outcome = result.status === 'saved'
      ? { status: 'saved', revision: result.revision, paths: result.paths, missingEnv: result.missingEnv, application: 'not-requested',
        ...(result.envSecrets ? { envSecrets: result.envSecrets } : {}),
        message: '已离线保存；运行中的 Host 只有在 --watch config 或 Console「应用配置」之后才会生效' }
      : result;
    emit(outcome, options, [...envSecretLines(outcome), result.status === 'saved' ? outcome.message as string : patchMessage(result, code)].join('\n'),
      false, code === CONFIG_EXIT_CODES.invalid);
    process.exitCode = code;
    return;
  }
  const target = await connection(options);
  const source = await read<ConsoleConfigSource>(target, { type: CONFIG_RPC.GET_SOURCE });
  if (!sourceRevision(source?.revision)) {
    throw new ConfigCommandError({ status: 'error', message: 'Host 返回了无效的配置版本；未发送任何写入' }, CONFIG_EXIT_CODES.error);
  }
  const expectedRevision = source.revision;
  const requestId = randomUUID();
  let reply: unknown;
  try {
    // Exactly one dispatch; the Host owns read-modify-write against expectedRevision.
    reply = await requestPluginConsole<unknown>(target.host, { type: CONFIG_RPC.PATCH_PROJECT, expectedRevision, patches, ...secretStorage },
      target.tokenEnvironment, { token: target.token, requestId, ...(target.fetch ? { fetch: target.fetch } : {}) });
  } catch (error) {
    throw transportFailure(error, true, { expectedRevision });
  }
  const result = patchResult(reply, expectedRevision);
  if (!result) throw transportFailure(new ConsoleRequestUnconfirmedError(requestId), true, { expectedRevision });
  const code = configPatchExitCode(result);
  const message = !options.json && result.status === 'saved' && code === CONFIG_EXIT_CODES.restartPending
    ? await restartPendingMessage(result, target) : patchMessage(result, code);
  // Every exit-6 outcome (unconfirmed write, unconfirmed application, unknown group) carries its evidence.
  emit(code === CONFIG_EXIT_CODES.unknown ? { ...result, requestId, expectedRevision } : result, options,
    [...envSecretLines(result), message].join('\n'), code === CONFIG_EXIT_CODES.unknown, code === CONFIG_EXIT_CODES.invalid);
  process.exitCode = code;
}

function run(action: (args: unknown[], options: Options) => Promise<void>) {
  return async (...args: unknown[]) => {
    const invoked = args.at(-1) as Command;
    const options = invoked.optsWithGlobals<Options>();
    try {
      if (options.offline && (options.host || options.live)) throw usage('--offline 不能与 --host 同时使用');
      if (options.offline && !ENVIRONMENT_NAME.test(options.environment ?? 'development')) {
        throw usage(`无效的环境名称：${options.environment}（仅允许小写字母、数字和 -）`);
      }
      await action(args, options);
    } catch (error) {
      if (!(error instanceof ConfigCommandError)) throw error;
      if (options.json) console.log(JSON.stringify(error.outcome));
      else {
        console.error(error.outcome.message);
        const line = evidence(error.outcome, error.exitCode === CONFIG_EXIT_CODES.unknown);
        if (line) console.error(line);
      }
      process.exitCode = error.exitCode;
    }
  };
}

function printRead(result: ConsoleConfigProjectRead, options: Options, key?: string): void {
  if (!result.exists) {
    throw new ConfigCommandError({ status: 'not-found', path: result.path, message: `配置项不存在：${key}` }, CONFIG_EXIT_CODES.error);
  }
  console.log(JSON.stringify(result.value, null, options.json ? undefined : 2));
  // Only when the output really hides a value (#1250 config-get-redaction-note-always): an older
  // Host reports `redacted: true` for every masked-mode read, so the value itself is checked too.
  if (!options.json && result.redacted && containsRedactedValue(result.value)) console.error('（敏感值已打码；需要原值请加 --reveal）');
}

/** Whether a read value shows the Host's mask placeholder anywhere. */
export function containsRedactedValue(value: unknown, depth = 0): boolean {
  if (value === REDACTED_CONFIG_VALUE) return true;
  if (depth > 64 || value === null || typeof value !== 'object') return false;
  return (Array.isArray(value) ? value : Object.values(value)).some(item => containsRedactedValue(item, depth + 1));
}

/** `get|set|unset|list` go to the running Host by default; only an explicit `--offline` touches the local file. */
export function createConfigCommand(): Command {
  const command = new Command('config')
    .description('通过运行中的 Host 读取/修改配置；--offline 显式离线操作本地文件')
    .option('--offline', '不连接 Host：本地校验后保存（不启动 Runtime、不执行插件 setup，可能执行模块顶层代码），不请求生效')
    .option('--host <url>', '显式连接这个 Host 的 HTTP(S) API 地址（默认只经本项目网关的本地套接字连接；本机地址会先核对项目标识）')
    .addOption(new Option('--live <url>', '--host 的别名（兼容）').hideHelp())
    .option('--allow-unverified-host', ALLOW_UNVERIFIED_HOST_OPTION_DESCRIPTION)
    .option('--token-env <name>', 'Console API 令牌所在环境变量（优先于配置 http.token）', 'ZHIN_CONSOLE_TOKEN')
    .option('--environment <name>', '--offline 校验时加载 .env.<name>', 'development')
    .option('--reveal', '读取时显示原值（默认按 Schema 打码敏感值）')
    .option('--json', '仅输出紧凑 JSON');

  command.addCommand(new Command('list').alias('ls').description('显示完整配置（敏感值默认打码）')
    .action(run(async (_args, options) => { printRead(await readProject(options, []), options); })));
  command.addCommand(new Command('get').argument('<key>', '点路径或 JSON Pointer，例如 log_level 或 /plugin/key.with.dot')
    .description('获取配置项（敏感值默认打码）')
    .action(run(async ([key], options) => { printRead(await readProject(options, commandPath(String(key))), options, String(key)); })));
  command.addCommand(new Command('set').argument('<key>', '点路径或 JSON Pointer').argument('<value>', 'JSON 值；解析失败时作为字符串')
    .description('校验、保存并按需生效（Host 未运行时失败，不回退离线）；敏感字段的值写入 .env，配置保留 ${VAR} 引用')
    .option('--plain', '把敏感字段（token、密码等）的值以明文写进配置文件（不推荐）')
    .action(run(async ([key, raw], options) => {
      let value: unknown;
      try { value = JSON.parse(String(raw)); } catch { value = String(raw); }
      await mutate(options, [{ op: 'set', path: [...commandPath(String(key))], value }]);
    })));
  command.addCommand(new Command('unset').aliases(['delete', 'del']).argument('<key>', '点路径或 JSON Pointer')
    .description('删除配置项（数组删除会收拢后续索引）')
    .action(run(async ([key], options) => { await mutate(options, [{ op: 'remove', path: [...commandPath(String(key))] }]); })));
  command.addCommand(new Command('path').description('显示本地配置文件路径')
    .action(run(async () => {
      try { console.log(requireConfigFile(process.cwd())); }
      catch (error) {
        throw new ConfigCommandError({ status: 'error', message: error instanceof Error ? error.message : String(error) }, CONFIG_EXIT_CODES.error);
      }
    })));
  command.addCommand(configCheckCommand);
  return command;
}

export const configCommand = createConfigCommand();
