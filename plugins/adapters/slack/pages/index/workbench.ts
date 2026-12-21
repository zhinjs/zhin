import {
  PluginRpcError,
  apiFetch,
  getApiBase,
  getToken,
  handleUnauthorized,
  resolvePluginId,
  resolveSyncPluginId,
    type AdapterConsoleConfiguredEndpoint,
  type AdapterConsoleConnectionTest,
  type AdapterConsoleFieldView,
  type AdapterConsoleStatus,
  type ConsoleEndpointSummary,
  type ConsoleLocale,
  buildKitLocaleCatalog,
  createTranslator,
  type IntlTranslator,
} from '@zhin.js/client';
import type { ConsoleEndpointPhase } from '@zhin.js/console';
import type { SlackEndpointConfig } from '../../src/protocol.js';
import type { SlackSdkLogLevel } from '../../src/sdk-logger.js';

export const SLACK_ADAPTER_KEY = 'slack';
export const DEFAULT_WEBHOOK_PATH = '/slack/events';
export const DEFAULT_CLIENT_PING_TIMEOUT = 15_000;
export const DEFAULT_STREAMING_INTERVAL_MS = 1000;
export const SLACK_LOG_LEVEL_VALUES: readonly SlackSdkLogLevel[] = ['error', 'warn', 'info', 'debug'];

export const SLACK_DICTIONARY: Readonly<Record<string, string>> = Object.freeze({
  'Slack 应用': 'Slack App',
  'Slack 应用工作台': 'Slack App Workbench',
  'Slack 应用凭证与连接管理': 'Slack app credentials and connections',
  '添加 Slack 应用': 'Add Slack App',
  '添加应用': 'Add App',
  '刷新状态': 'Refresh',
  '网关在线': 'Gateway Live',
  '实例异常': 'Attention',
  '正在建连': 'Connecting',
  '等待接入': 'Standby',
  '含 Events API': 'Events API Active',
  '共 {0} 个实例': 'of {0} total',
  'Online Apps': 'Online Apps',
  '在线应用': 'Online Apps',
  'Socket 模式': 'Socket Mode',
  'Events 回调': 'Events API',
  '流式响应': 'Streaming',
  'WSS xapp-': 'WSS xapp-',
  'HTTPS POST': 'HTTPS POST',
  'Block Kit 刷新': 'Block Kit Live',

  'Slack 接入与验签拓扑': 'Slack Onboarding & Signing Pipeline',
  '从 Workspace 应用创建到通道接入、请求签名校验与线程消息分发':
    'Trace Workspace app auth, transport channel, signature check, and thread dispatch',
  '预览 Socket Mode': 'Preview Socket',
  '预览 Events API': 'Preview Events',
  'Socket Mode (xapp-) / Events API': 'Socket Mode (xapp-) / Events API',
  'Socket Mode (xapp-)': 'Socket Mode (xapp-)',
  'Events API 回调': 'Events API Webhook',
  'xoxb- 机器人令牌与权限范围': 'Bot OAuth token & scopes',
  '主动建立 WSS 长连接': 'Outbound WSS connection',
  '公网 HTTPS Request URL 回调': 'Public HTTPS Request URL',
  '复制 Request URL': 'Copy Request URL',
  'Signing Secret 验签': 'Signing Secret Auth',
  'X-Slack-Signature 请求体校验': 'X-Slack-Signature body verify',
  'App Token 与 auth.test 校验': 'App Token & auth.test check',
  'HMAC 已配置': 'HMAC Armed',
  'xapp- 已配置': 'xapp- Armed',
  '待配置密钥': 'Secret Unset',
  '待绑定凭证': 'Unbound',
  '频道与线程响应': 'Channel & Thread Reply',
  'Block Kit 与 thread_ts 路由': 'Block Kit & thread_ts route',
  '流式更新 ({0}ms)': 'Streaming ({0}ms)',
  '标准整条投递': 'Standard Send',
  '支持流式 / Block Kit': 'Streaming / Block Kit',

  'Workspace 实例': 'Workspace Apps',
  '暂无实例': 'No Apps',
  '点击下方添加接入': 'Add an app below',
  '启停实例 {0}': 'Toggle app {0}',
  '运行态与连通探针': 'Runtime & Probe',
  '平台接入与配置同步': 'Onboarding & Drift Sync',
  '尚未配置 Slack Workspace': 'No Slack Workspace Configured',
  '添加一个 Slack App 后即可在此查看运行态、运行 endpoint.test 探针并进入对话。':
    'Add a Slack App to inspect runtime status, run endpoint.test probes, and open chat.',
  '运行探针': 'Test Probe',
  '探针检测通过': 'Probe Passed',
  '探针检测异常': 'Probe Failed',
  '阶段': 'Phase',
  '通道': 'Transport',
  'Request URL': 'Request URL',
  '回环代理': 'Loopback Proxies',
  '心跳超时': 'Ping Timeout',
  '已配置的环境变量或密钥': 'Configured Credentials',

  '配置漂移与开发入口': 'Config Drift & Developer Links',
  '在 Slack API 控制台管理应用权限，或处理运行时目录与 zhin.config.yml 的差异同步。':
    'Manage scopes in Slack API Console or reconcile snapshot state with zhin.config.yml.',
  '当前运行时目录与配置文件保持一致。': 'Runtime directory and config file are in sync.',
  '检测到运行时与配置文件存在 {0} 项差异，可执行导入或写回操作。':
    'Detected {0} divergence entries between runtime snapshot and config file.',
  '从配置导入': 'Import Config',
  '从配置导入完成': 'Imported configured apps',
  '打开 Slack API 控制台': 'Open Slack API Console',
  '查看适配器文档': 'Adapter Docs',

  '双轨接入与回调预览': 'Dual-Track Onboarding & Webhook Preview',
  '按步骤完成 Slack App 配置，实时生成并复制 Event Subscriptions 回调地址':
    'Follow the Slack App setup steps and copy your live Event Subscriptions Request URL',
  '接入模式指引': 'Connection Mode Guide',
  'Socket Mode（推荐，xapp- + xoxb-）': 'Socket Mode (Recommended, xapp- + xoxb-)',
  'Events API（HTTP 公网回调）': 'Events API (HTTP Webhook)',
  'Socket Mode': 'Socket Mode',
  'Events API': 'Events API',
  '步骤 1 · 创建 Slack App 并获取 Bot Token (xoxb-)':
    'Step 1 · Create Slack App & Copy Bot Token (xoxb-)',
  '在 api.slack.com/apps 创建应用，进入「OAuth & Permissions」配置 Bot Token Scopes（如 chat:write、channels:history、groups:history、im:history、app_mentions:read、users:read、reactions:write），安装到 Workspace 后复制 xoxb- 开头的 Bot User OAuth Token。':
    'Create an app at api.slack.com/apps, add Bot Token Scopes under OAuth & Permissions (chat:write, channels:history, groups:history, im:history, app_mentions:read, users:read, reactions:write), install to your Workspace, and copy the xoxb- Bot Token.',
  '步骤 2 · 开启 Socket Mode（免公网推荐）':
    'Step 2 · Enable Socket Mode (No Public URL)',
  '进入「Settings → Socket Mode」启用 Socket Mode，创建带 connections:write 权限的 App-Level Token（xapp-...），并在「Event Subscriptions」订阅 message.channels、message.groups、message.im 与 app_mention。Zhin 会主动建立 WSS 长连接，无需公网域名。':
    'Enable Socket Mode under Settings -> Socket Mode, generate an App-Level Token (xapp-...) with connections:write scope, and subscribe to message.channels, message.groups, message.im, and app_mention events. No public URL required.',
  '步骤 2 · 配置 HTTP Events API 回调':
    'Step 2 · Configure HTTP Events API Webhook',
  '关闭 Socket Mode，从「Basic Information → App Credentials」复制 Signing Secret 校验签名，并将下方生成的回调地址填入「Event Subscriptions / Interactivity / Slash Commands」Request URL（需公网 HTTPS）。':
    'Disable Socket Mode, copy Signing Secret from Basic Information -> App Credentials, and paste the Request URL below into Event Subscriptions, Interactivity, and Slash Commands (public HTTPS required).',
  '步骤 3 · 设置日志级别与验证对话':
    'Step 3 · Configure Log Level & Test Chat',
  '按需选择 Slack SDK 日志级别（error / warn / info / debug）与命令前缀，保存启动后点击工作台顶部的「进入对话」直达工作区测试。':
    'Choose your Slack SDK log level (error / warn / info / debug) and command prefix, save and start, then click Open Chat in the workspace panel to test.',
  'Webhook Request URL 实时预览': 'Live Webhook Request URL Preview',
  '实例对外访问地址 (Origin)': 'Public Instance Origin',
  'HTTP Events 回调路径': 'HTTP Events Route Path',
  '完整 Request URL（填入 Slack Event Subscriptions / Interactivity）':
    'Full Request URL (paste into Slack Event Subscriptions / Interactivity)',
  '复制回调地址': 'Copy Webhook URL',
  '已复制': 'Copied',
  '当前处于 Socket Mode 指引：Socket Mode 无需公网 Request URL；若使用 HTTP Events / Slash Commands 可随时复制此地址':
    'Viewing Socket Mode guide: Socket Mode does not need a public Request URL, though you can copy it here anytime for HTTP Events.',
  '已配置账号': 'Configured Apps',
  '连接模式': 'Mode',
  '回调路径': 'Webhook Path',
  'SDK 日志级别': 'SDK Log Level',
  '命令前缀': 'Command Prefix',
  '流式回复': 'Streaming',
  'Bot Token': 'Bot Token',
  'App Token': 'App Token',
  'Signing Secret': 'Signing Secret',
  '继承全局默认': 'Global default',
  '无前缀（空）': 'No prefix',
  '已配置（已遮蔽）': 'Masked',
  '已开启': 'Enabled',
  '已关闭': 'Disabled',
  '在线': 'Online',
  '连接中': 'Connecting',
  '重连中': 'Reconnecting',
  '自动重试中': 'Retrying',
  '启动失败': 'Failed',
  '已停用': 'Stopped',
  '已断开': 'Offline',
  '等待连接': 'Pending',
  '进入对话': 'Open Chat',
  '测试连接': 'Test Connection',
  '编辑配置': 'Edit Config',
  '删除': 'Delete',
  '停止账号': 'Stop App',
  '启动账号': 'Start App',
  '新增 Slack 应用': 'Add Slack App',
  '编辑 Slack 应用': 'Edit Slack App',
  '账号 ID': 'Account ID',
  '保存更改': 'Save Changes',
  '确认替换并保存': 'Confirm Replace',
  '确认替换并启动': 'Replace & Start',
  '替换后立即启动连接': 'Start connection immediately after replacing',
  '账号已替换并正在启动连接': 'Account replaced and starting connection',
  '账号已替换，请按需启动连接': 'Account replaced; start it when ready',
  '留空保持原值': 'Leave blank to keep current value',
  '保存并启动': 'Save & Start',
  '创建账号': 'Create App',
  '取消': 'Cancel',
  '账号 ID 不能为空': 'Account ID is required',
  'Bot User OAuth Token (xoxb-) 不能为空': 'Bot User OAuth Token (xoxb-) is required',
  'Socket Mode 必须填写 App-Level Token (xapp-)': 'Socket Mode requires an App-Level Token (xapp-)',
  'HTTP Events 模式必须填写 Signing Secret': 'HTTP Events mode requires a Signing Secret',
  '心跳超时时间必须是正整数（毫秒）': 'Client ping timeout must be a positive integer (ms)',
  '流式刷新间隔必须是非负整数（毫秒）': 'Streaming interval must be a non-negative integer (ms)',
  '代理端口必须是 1–65535 之间的整数': 'Proxy port must be an integer between 1 and 65535',
  'Socket Mode 代理须同时填写有效 TLS 主机名（不能为 slack.com 或含空白符）':
    'Socket Mode proxy requires a valid TLS hostname (not slack.com and no spaces)',
  '检测到修改了账号身份或凭据（账号 ID / App Token / Signing Secret）：保存将执行「替换账号」，未修改的密钥可留空保持原值':
    'Account ID, App Token, or Signing Secret changed: saving replaces the account; leave unchanged secrets blank to keep current values.',
  '保存后立即启动连接': 'Start connection immediately after saving',
  '流式输出、心跳与本地代理（高级）':
    'Streaming, Ping Timeout & Loopback Proxies (Advanced)',
  '流式回复 (streaming)': 'Streaming Reply',
  '继承默认 (开启)': 'Default (Enabled)',
  '流式刷新间隔 (ms)': 'Streaming Interval (ms)',
  '心跳超时时间 (ms)': 'Client Ping Timeout (ms)',
  '错误 (error)': 'Error (error)',
  '警告 (warn，默认)': 'Warn (warn, default)',
  '信息 (info)': 'Info (info)',
  '调试 (debug)': 'Debug (debug)',
  '留空保留原令牌；修改需通过 auth.test 核验同一 Workspace 与 Bot，支持 ${ENV_VAR}':
    'Leave blank to keep existing token; updates verify the same workspace & bot via auth.test; supports ${ENV_VAR}',
  '留空保留原 App Token；修改将触发替换账号，支持填写 ${ENV_VAR}':
    'Leave blank to keep existing App Token; changing triggers account replacement; supports ${ENV_VAR}',
  '留空保留原 Signing Secret；修改将触发替换账号，支持填写 ${ENV_VAR}':
    'Leave blank to keep existing Signing Secret; changing triggers account replacement; supports ${ENV_VAR}',
  '可选：配置命令前缀（如 /、!），留空继承全局默认；编辑时清空可设为无前缀':
    'Optional command prefix (e.g. / or !). Leave blank when creating to inherit defaults; clear in edit to disable prefix.',
  '确认删除账号': 'Delete App Account',
  '确定删除 Slack 应用「{0}」？运行时会停止该实例并从配置清单移除。':
    'Remove Slack app "{0}"? Running connections will be stopped.',
  '确认迁移旧配置账号': 'Confirm Legacy Config Migration',
  '首次在 Console 写操作需要把 zhin.config.yml 中的历史账号迁移到持久化账号目录；原身份与会话历史会保留。':
    'First runtime write migrates YAML-defined accounts into the persistent directory while preserving identities and history.',
  '确认迁移并继续': 'Confirm Migration',
  '关闭': 'Close',
  '写回配置文件': 'Write back to config',
  '写回成功': 'Written back to config',
  '首次使用请确认迁移 YAML 账号清单': 'Confirm migration of YAML accounts before editing',
  '确认迁移': 'Migrate Accounts',
  '发现运行时账号与 zhin.config.yml 不一致，可按需导入或写回':
    'Runtime accounts differ from zhin.config.yml',
  '正在加载 Slack 工作台…': 'Loading Slack workbench…',
  '操作失败，请重试': 'Operation failed, please try again',
  '权限不足或仅只读查看：无法修改账号配置':
    'Read-only view: account mutations require write permission or persistent runtime store',
  '最近异常': 'Last error',
});

export type SlackMode = 'socket' | 'http';

export interface SlackAccountView {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId?: string;
  readonly desiredEnabled: boolean;
  readonly configuredValues: Readonly<Record<string, string>>;
  readonly mode: SlackMode;
  readonly webhookPath: string;
  readonly logLevel: SlackSdkLogLevel;
  readonly clientPingTimeout: string;
  readonly streaming: boolean;
  readonly streamingIntervalMs: string;
  readonly webApiProxyPort?: string;
  readonly streamProxyPort?: string;
  readonly streamProxyServerName?: string;
  readonly commandPrefix?: string;
  readonly tokenDisplay?: string;
  readonly appTokenDisplay?: string;
  readonly signingSecretDisplay?: string;
  readonly running: boolean;
  readonly online: boolean;
  readonly phase: ConsoleEndpointPhase;
  readonly transportState?: string;
  readonly transportLabel?: string;
  readonly lastErrorMessage?: string;
}

export interface SlackDriftInfo {
  readonly hasDrift: boolean;
  readonly entries: readonly { readonly id: string; readonly state: string }[];
}

export type SlackDriftKind = 'config_only' | 'snapshot_only' | 'changed';

export interface SlackDriftEntry {
  readonly id: string;
  readonly kind: SlackDriftKind;
  readonly instanceId?: string;
  readonly desiredEnabled?: boolean;
  readonly origin?: string;
  readonly fields: readonly string[];
}

export interface SlackDriftReport {
  readonly authority: 'config' | 'snapshot';
  readonly entries: readonly SlackDriftEntry[];
  readonly canImport: boolean;
  readonly canWriteback: boolean;
  readonly hasDivergence: boolean;
}

export interface SlackProbeFeedback {
  readonly accountId: string;
  readonly ok: boolean;
  readonly reachable: boolean;
  readonly connected: boolean;
  readonly latencyMs?: number;
  readonly phase?: string;
  readonly transportState?: string;
  readonly message: string;
  readonly testedAt: number;
}

export type SlackEndpointConfigShape = SlackEndpointConfig;

type BaseRuntimeEndpoint = NonNullable<AdapterConsoleStatus['runtime']>['endpoints'][number];

export interface RuntimeEndpointMetadata extends BaseRuntimeEndpoint {
  readonly startAttempt?: number;
  readonly startPhase?: 'failed' | 'retrying';
  readonly nextRetryAt?: number;
  readonly startFailure?: Readonly<{ readonly code?: string; readonly message?: string; readonly at?: number }>;
}

export interface WorkbenchI18n {
  readonly locale: ConsoleLocale;
  readonly t: IntlTranslator;
}

const translatorFactory = createTranslator(buildKitLocaleCatalog(SLACK_DICTIONARY));

export function createSlackTranslator(locale: ConsoleLocale): WorkbenchI18n {
  const t = translatorFactory(locale);
  return { locale: t.locale, t };
}

function nextRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now()}`;
}

async function sendConsoleRequest<T = unknown>(
  bodyPayload: Readonly<Record<string, unknown>>,
): Promise<T> {
  const authSnapshot = { apiBase: getApiBase(), token: getToken() };
  const res = await apiFetch('/api/console/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({
      requestId: nextRequestId(),
      ...bodyPayload,
    }),
  });

  const raw = await res.text();
  let parsed: Record<string, unknown> | undefined;
  if (raw) {
    try {
      const candidate = JSON.parse(raw) as unknown;
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate as Record<string, unknown>;
      }
    } catch {
      parsed = undefined;
    }
  }

  if (res.status === 401) {
    handleUnauthorized(authSnapshot);
    const errMsg = typeof parsed?.error === 'string' && parsed.error ? parsed.error : 'Unauthorized (401)';
    const code = typeof parsed?.code === 'string' ? parsed.code : 'unauthorized';
    throw new PluginRpcError(errMsg, code, 401);
  }

  if (!res.ok || parsed?.success === false) {
    const code = typeof parsed?.code === 'string' ? parsed.code : 'rpc_error';
    const message =
      (typeof parsed?.error === 'string' && parsed.error) ||
      (typeof parsed?.message === 'string' && parsed.message) ||
      raw.trim().slice(0, 200) ||
      `HTTP ${res.status}`;
    throw new PluginRpcError(message, code, res.status);
  }

  if (parsed && Object.hasOwn(parsed, 'data')) {
    return (parsed.data ?? {}) as T;
  }
  return (parsed ?? {}) as T;
}

export async function callConsoleRpc<T = unknown>(
  type: string,
  payload?: Readonly<Record<string, unknown>>,
): Promise<T> {
  return sendConsoleRequest<T>({
    type,
    ...(payload ?? {}),
  });
}

export async function callPluginRpc<T = unknown>(
  pluginId: string,
  method: string,
  data?: Readonly<Record<string, unknown>>,
): Promise<T> {
  return sendConsoleRequest<T>({
    type: `plugin.${pluginId}.${method}`,
    ...(data === undefined ? {} : { data }),
  });
}

export async function testSlackEndpointConnection(
  endpointKey: string,
): Promise<AdapterConsoleConnectionTest> {
  return callConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
    adapter: SLACK_ADAPTER_KEY,
    endpointKey,
  });
}

export async function importSlackEndpoint(
  pluginId: string,
  input: {
    readonly id: string;
    readonly start?: boolean;
    readonly expectedGeneration?: number;
    readonly expectedRevision: number | null;
    readonly confirmMigration?: boolean;
  },
): Promise<{ readonly message?: string }> {
  return callPluginRpc<{ readonly message?: string }>(pluginId, 'endpoint-import', input);
}

export async function writebackSlackEndpoints(
  pluginId: string,
  input: {
    readonly ids: readonly string[];
    readonly expectedGeneration?: number;
  },
): Promise<{ readonly message?: string }> {
  return callPluginRpc<{ readonly message?: string }>(pluginId, 'endpoint-writeback', input);
}

export async function resolveSlackPluginId(explicitPluginId?: string): Promise<string> {
  const syncFallback = resolveSyncPluginId(explicitPluginId);
  const resolved = await resolvePluginId({
    ...(explicitPluginId ? { pluginId: explicitPluginId } : {}),
    adapter: SLACK_ADAPTER_KEY,
    fallback: syncFallback || SLACK_ADAPTER_KEY,
  });
  return resolved || syncFallback || SLACK_ADAPTER_KEY;
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asStringRecord(value: unknown): Record<string, string> {
  const src = asRecord(value);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(src)) {
    if (typeof v === 'string') out[k] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
  }
  return out;
}

export function normalizeLogLevel(value: unknown): SlackSdkLogLevel {
  if (typeof value === 'string' && (SLACK_LOG_LEVEL_VALUES as readonly string[]).includes(value)) {
    return value as SlackSdkLogLevel;
  }
  return 'warn';
}

export function normalizeStatus(raw: unknown): AdapterConsoleStatus {
  const r = asRecord(raw);
  const fields = Array.isArray(r.fields) ? (r.fields as AdapterConsoleFieldView[]) : [];
  const running = Array.isArray(r.running) ? (r.running as Array<{ id: string; mode?: string }>) : [];
  const configuredRaw = Array.isArray(r.configured) ? r.configured : [];
  const configured: AdapterConsoleConfiguredEndpoint[] = configuredRaw
    .map((entry) => asRecord(entry))
    .filter((entry) => typeof entry.id === 'string' && entry.id.length > 0)
    .map((entry) => ({
      id: String(entry.id),
      ...(typeof entry.instanceId === 'string' ? { instanceId: entry.instanceId } : {}),
      values: asStringRecord(entry.values),
    }));

  const runtimeRaw = r.runtime ? asRecord(r.runtime) : undefined;
  const runtime = runtimeRaw
    ? {
        adapterId: String(runtimeRaw.adapterId ?? SLACK_ADAPTER_KEY),
        generation: typeof runtimeRaw.generation === 'number' ? runtimeRaw.generation : 0,
        revision: typeof runtimeRaw.revision === 'number' ? runtimeRaw.revision : null,
        needsMigration: runtimeRaw.needsMigration === true,
        canManage: runtimeRaw.canManage === true,
        canMigrate: runtimeRaw.canMigrate === true,
        canUpdate: runtimeRaw.canUpdate === true,
        canReplace: runtimeRaw.canReplace === true,
        mutableFields: Array.isArray(runtimeRaw.mutableFields)
          ? runtimeRaw.mutableFields.filter((f): f is string => typeof f === 'string')
          : [],
        identityFields: Array.isArray(runtimeRaw.identityFields)
          ? runtimeRaw.identityFields.filter((f): f is string => typeof f === 'string')
          : ['id'],
        endpoints: Array.isArray(runtimeRaw.endpoints)
          ? (runtimeRaw.endpoints as RuntimeEndpointMetadata[])
          : [],
      }
    : undefined;

  return {
    adapterKey: typeof r.adapterKey === 'string' && r.adapterKey ? r.adapterKey : SLACK_ADAPTER_KEY,
    displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : 'Slack',
    page: typeof r.page === 'string' && r.page ? r.page : 'index',
    fields,
    canAdd: r.canAdd === true,
    canRemove: r.canRemove === true,
    configStore: r.configStore === true,
    running,
    configured,
    ...(runtime ? { runtime } : {}),
    actions: Array.isArray(r.actions) ? (r.actions as AdapterConsoleStatus['actions']) : [],
    ...(typeof r.docsUrl === 'string' ? { docsUrl: r.docsUrl } : {}),
    ...(typeof r.idPattern === 'string' ? { idPattern: r.idPattern } : {}),
    ...(typeof r.idHint === 'string' ? { idHint: r.idHint } : {}),
    ...(r.idHintI18n && typeof r.idHintI18n === 'object' ? { idHintI18n: asStringRecord(r.idHintI18n) } : {}),
  };
}

export function normalizeEndpointSummaries(raw: unknown): readonly ConsoleEndpointSummary[] {
  const r = asRecord(raw);
  if (!Array.isArray(r.endpoints)) return [];
  return (r.endpoints as ConsoleEndpointSummary[]).filter(
    (item) => item && typeof item === 'object' && item.adapter === SLACK_ADAPTER_KEY,
  );
}

export function normalizeDrift(raw: unknown): SlackDriftInfo {
  const r = asRecord(raw);
  const rawEntries = Array.isArray(r.entries) ? r.entries : [];
  const entries = rawEntries
    .map((entry) => asRecord(entry))
    .map((entry) => {
      const id = typeof entry.id === 'string' ? entry.id : '';
      const state = typeof entry.kind === 'string'
        ? entry.kind
        : typeof entry.state === 'string'
          ? entry.state
          : '';
      return id && state ? { id, state } : null;
    })
    .filter((entry): entry is { readonly id: string; readonly state: string } => entry !== null);
  return {
    hasDrift: r.hasDrift === true || entries.length > 0,
    entries,
  };
}

const SLACK_DRIFT_KINDS = new Set<SlackDriftKind>(['config_only', 'snapshot_only', 'changed']);

export function normalizeDriftReport(raw: unknown): SlackDriftReport {
  if (!raw || typeof raw !== 'object') {
    return {
      authority: 'config',
      entries: [],
      canImport: false,
      canWriteback: false,
      hasDivergence: false,
    };
  }
  const rec = asRecord(raw);
  const authority = rec.authority === 'snapshot' ? 'snapshot' : 'config';
  const rawEntries = Array.isArray(rec.entries) ? rec.entries : [];
  const entries: SlackDriftEntry[] = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const entry = asRecord(item);
    const id = typeof entry.id === 'string' ? entry.id : '';
    const kindCandidate = typeof entry.kind === 'string' ? entry.kind : entry.state;
    if (!id || typeof kindCandidate !== 'string' || !SLACK_DRIFT_KINDS.has(kindCandidate as SlackDriftKind)) {
      continue;
    }
    const fields = Array.isArray(entry.fields)
      ? entry.fields
          .map((field) => (field && typeof field === 'object' ? (field as { path?: unknown }).path : undefined))
          .filter((path): path is string => typeof path === 'string' && path.length > 0)
      : [];
    entries.push({
      id,
      kind: kindCandidate as SlackDriftKind,
      ...(typeof entry.instanceId === 'string' ? { instanceId: entry.instanceId } : {}),
      ...(typeof entry.desiredEnabled === 'boolean' ? { desiredEnabled: entry.desiredEnabled } : {}),
      ...(typeof entry.origin === 'string' ? { origin: entry.origin } : {}),
      fields,
    });
  }
  const hasDivergence = entries.some(
    (entry) => !(entry.kind === 'snapshot_only' && entry.origin === 'console'),
  );
  return {
    authority,
    entries,
    canImport: rec.canImport === true,
    canWriteback: rec.canWriteback === true,
    hasDivergence,
  };
}

export function normalizeWebhookPath(rawPath: string | undefined): string {
  const trimmed = (rawPath ?? '').trim() || DEFAULT_WEBHOOK_PATH;
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function buildWebhookUrl(origin: string, rawPath: string): string {
  const base = (origin.trim() || 'https://your-bot-domain.com').replace(/\/+$/u, '');
  return `${base}${normalizeWebhookPath(rawPath)}`;
}

export function defaultPreviewOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'https://your-bot-domain.com';
}

export function fieldText(
  field: AdapterConsoleFieldView | undefined,
  locale: ConsoleLocale,
  prop: 'label' | 'description' | 'placeholder' | 'group',
): string {
  if (!field) return '';
  if (prop === 'label') {
    return (locale === 'en' ? field.labelI18n?.en : undefined) || field.label || field.key;
  }
  if (prop === 'description') {
    return (locale === 'en' ? field.descriptionI18n?.en : undefined) || field.description || '';
  }
  if (prop === 'placeholder') {
    return (locale === 'en' ? field.placeholderI18n?.en : undefined) || field.placeholder || '';
  }
  return (locale === 'en' ? field.groupI18n?.en : undefined) || field.group || '';
}

export const SLACK_POLL_INTERVAL_MS = 3000;

export function shouldPollSlackAccounts(
  accounts: readonly Pick<SlackAccountView, 'online' | 'phase'>[],
): boolean {
  return accounts.some(
    (acc) => !acc.online && (acc.phase === 'starting' || acc.phase === 'reconnecting' || acc.phase === 'retrying'),
  );
}

export function buildAccountViews(
  status: AdapterConsoleStatus,
  summaries: readonly ConsoleEndpointSummary[],
): readonly SlackAccountView[] {
  const configuredMap = new Map<string, AdapterConsoleConfiguredEndpoint>();
  for (const cfg of status.configured ?? []) {
    configuredMap.set(cfg.id, cfg);
  }
  const runtimeMap = new Map<string, RuntimeEndpointMetadata>();
  for (const rt of (status.runtime?.endpoints ?? []) as readonly RuntimeEndpointMetadata[]) {
    if (!rt.removed) {
      runtimeMap.set(rt.endpointId, rt);
    }
  }
  const runningMap = new Map<string, { id: string; mode?: string }>();
  for (const r of status.running ?? []) {
    runningMap.set(r.id, r);
  }
  const summaryMap = new Map<string, ConsoleEndpointSummary>();
  for (const ep of summaries) {
    const key = ep.endpoint?.id || ep.name;
    if (key) summaryMap.set(key, ep);
  }

  const allIds = new Set<string>([
    ...configuredMap.keys(),
    ...runtimeMap.keys(),
    ...runningMap.keys(),
    ...summaryMap.keys(),
  ]);

  const list: SlackAccountView[] = [];
  for (const id of allIds) {
    const cfg = configuredMap.get(id);
    const rt = runtimeMap.get(id);
    const run = runningMap.get(id);
    const summary = summaryMap.get(id) ?? (rt?.canonicalId ? summaryMap.get(rt.canonicalId) : undefined);
    const configuredValues = cfg?.values ?? {};

    const mode: SlackMode =
      configuredValues.socketMode === 'false' || run?.mode === 'http'
        ? 'http'
        : 'socket';
    const running = rt?.started ?? summary?.connected ?? runningMap.has(id);
    const desiredEnabled = rt?.desiredEnabled ?? running;
    const online = summary?.status === 'online' || rt?.admitted === true;
    const phase: ConsoleEndpointPhase =
      summary?.phase ??
      (online
        ? 'online'
        : rt?.startPhase === 'retrying'
          ? 'retrying'
          : rt?.startPhase === 'failed'
            ? 'failed'
            : running
              ? 'starting'
              : 'offline');

    list.push({
      id,
      ...(cfg?.instanceId ?? rt?.instanceId ? { instanceId: cfg?.instanceId ?? rt?.instanceId } : {}),
      ...(rt?.canonicalId ? { canonicalId: rt.canonicalId } : {}),
      desiredEnabled,
      configuredValues,
      mode,
      webhookPath: normalizeWebhookPath(configuredValues.webhookPath),
      logLevel: normalizeLogLevel(configuredValues.logLevel),
      clientPingTimeout: configuredValues.clientPingTimeout || String(DEFAULT_CLIENT_PING_TIMEOUT),
      streaming: configuredValues.streaming !== 'false',
      streamingIntervalMs: configuredValues.streamingIntervalMs || String(DEFAULT_STREAMING_INTERVAL_MS),
      ...(configuredValues['webApiProxy.port'] ? { webApiProxyPort: configuredValues['webApiProxy.port'] } : {}),
      ...(configuredValues['streamProxy.port'] ? { streamProxyPort: configuredValues['streamProxy.port'] } : {}),
      ...(configuredValues['streamProxy.serverName']
        ? { streamProxyServerName: configuredValues['streamProxy.serverName'] }
        : {}),
      ...(Object.hasOwn(configuredValues, 'commandPrefix')
        ? { commandPrefix: configuredValues.commandPrefix }
        : {}),
      ...(configuredValues.token ? { tokenDisplay: configuredValues.token } : {}),
      ...(configuredValues.appToken ? { appTokenDisplay: configuredValues.appToken } : {}),
      ...(configuredValues.signingSecret ? { signingSecretDisplay: configuredValues.signingSecret } : {}),
      running,
      online,
      phase,
      ...(summary?.transportState ? { transportState: summary.transportState } : {}),
      ...(summary?.transportLabel ? { transportLabel: summary.transportLabel } : {}),
      ...(summary?.lastError?.message || rt?.startFailure?.message
        ? { lastErrorMessage: summary?.lastError?.message || rt?.startFailure?.message }
        : {}),
    });
  }
  return list;
}

export function accountChatHref(endpointId: string): string {
  return `/scope/${SLACK_ADAPTER_KEY}/${encodeURIComponent(endpointId)}`;
}

export function navigateTo(href: string): void {
  if (typeof window === 'undefined') return;
  window.history.pushState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function errorText(error: unknown, i18n: WorkbenchI18n): string {
  if (error instanceof PluginRpcError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return i18n.t('操作失败，请重试');
}

export type ConnectionTestResult = AdapterConsoleConnectionTest;
