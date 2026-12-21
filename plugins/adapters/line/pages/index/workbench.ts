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
import type { LineEndpointConfig } from '../../src/protocol.js';

export const LINE_ADAPTER_KEY = 'line';
export const DEFAULT_WEBHOOK_PATH = '/line/webhook';
export const DEFAULT_API_BASE_URL = 'https://api.line.me';

export type LineEndpointConfigShape = LineEndpointConfig;

export const LINE_DICTIONARY: Readonly<Record<string, string>> = Object.freeze({
  'LINE': 'LINE',
  'LINE Messaging API 工作台': 'LINE Messaging API Workbench',
  'LINE 频道账号与 Webhook 管理': 'LINE channels and webhook settings',
  '添加 LINE 账号': 'Add LINE Account',
  '添加账号': 'Add Account',
  '刷新状态': 'Refresh',
  '网关在线': 'Gateway Live',
  '实例异常': 'Attention',
  '正在建连': 'Connecting',
  '等待接入': 'Standby',
  '自定义 API 端点': 'Custom API Base',
  '在线频道': 'Online Channels',
  '共 {0} 个账号': 'of {0} total',
  '运行实例': 'Active Endpoints',
  '已启用接收': 'Webhook Ready',
  'Webhook 路由': 'Webhook Routes',
  'HTTPS POST': 'HTTPS POST',
  '自定义 API': 'Custom API',
  'api.line.me': 'api.line.me',

  'LINE Webhook 与回复链路': 'LINE Webhook & Messaging Pipeline',
  '追踪 LINE Developers Webhook 事件投递、X-Line-Signature 验签与回复出站链路':
    'Track LINE Developers webhook delivery, X-Line-Signature verification, and Messaging API replies',
  '链路在线': 'Pipeline Live',
  '待连接': 'Standby',
  'LINE Developers': 'LINE Developers',
  'Messaging API 频道与令牌': 'Channel & Access Token',
  'Webhook URL': 'Webhook URL',
  '公网 HTTPS 回调接收': 'Public HTTPS Callback',
  '一键复制': 'Copy URL',
  'Channel Secret 验签': 'Channel Secret Auth',
  'x-line-signature HMAC-SHA256': 'x-line-signature HMAC-SHA256',
  '密钥已配置': 'Secret Armed',
  '待配置密钥': 'Secret Unset',
  'Messaging API 回复': 'Messaging API Reply',
  'Reply / Push 自动回复': 'Reply & Push Dispatch',

  'LINE 频道实例': 'LINE Channels',
  '{0} 在线 · {1} 异常': '{0} online · {1} error',
  '{0} / {1} 在线': '{0} / {1} online',
  '未接入频道': 'No channels connected',
  '查看详情': 'View Details',
  '重试': 'Retry',
  '知道了': 'Dismiss',
  '修改凭据': 'Update Credentials',
  '官方直连': 'Official API',
  '自定义反代': 'Custom Proxy',
  'LINE 频道在线运行中，已准备好接收 Webhook 事件。': 'LINE channel is online and ready to receive webhook events.',
  '连接启动失败，请检查 Channel Secret 与 Access Token 后重试。': 'Connection failed. Check Channel Secret and Access Token and try again.',
  '暂无频道': 'No Channels',
  '点击下方新增频道': 'Add a channel below',
  '启停账号 {0}': 'Toggle channel {0}',
  '运行态与连通探针': 'Runtime & Probe',
  '频道接入与配置同步': 'Onboarding & Drift Sync',
  '尚未配置 LINE 频道': 'No LINE Channel Configured',
  '添加一个 Messaging API 频道后即可在此查看运行态、运行 endpoint.test 探针并进入对话。':
    'Add a Messaging API channel to inspect runtime state, run endpoint.test probes, and open chat.',
  '运行探针': 'Test Probe',
  '探针检测通过': 'Probe Passed',
  '探针检测异常': 'Probe Failed',
  '阶段': 'Phase',
  '配置漂移与平台入口': 'Config Drift & Developer Links',
  '前往 LINE Developers Console 管理频道凭据，或处理运行时快照与 zhin.config.yml 的差异同步。':
    'Manage channel credentials in LINE Developers Console or reconcile snapshot state with zhin.config.yml.',
  '当前运行时目录与配置文件保持一致。': 'Runtime directory and config file are in sync.',
  '检测到运行时与配置文件存在 {0} 项差异，可执行导入或写回操作。':
    'Detected {0} divergence entries between runtime snapshot and config file.',
  '从配置导入': 'Import Config',
  '从配置导入完成': 'Imported configured channels',
  '打开 LINE Developers': 'Open LINE Developers',
  '查看适配器文档': 'Adapter Docs',

  'LINE Developers 接入向导与 Webhook 预览': 'LINE Developers Onboarding & Webhook Preview',
  '按步骤完成 LINE Messaging API Channel 凭证获取与 Webhook 回调配置':
    'Follow the steps to obtain LINE Messaging API credentials and configure your webhook callback URL',
  'LINE Developers Console 指引': 'LINE Developers Console Guide',
  '准备 Channel Secret、Access Token 并绑定 Webhook 地址':
    'Prepare your Channel Secret, Access Token, and bind the Webhook URL',
  'Messaging API': 'Messaging API',
  '步骤 1 · 创建 Messaging API Channel 并获取 Channel Secret':
    'Step 1 · Create a Messaging API Channel & Copy Channel Secret',
  '登录 LINE Developers Console，在 Provider 下新建或选择 Messaging API Channel，进入 Basic settings 页面复制 32 位 Channel secret。':
    'Sign in to LINE Developers Console, create or open a Messaging API Channel, and copy the 32-character Channel secret from Basic settings.',
  '步骤 2 · 签发长效 Channel Access Token':
    'Step 2 · Issue Long-Lived Channel Access Token',
  '切换至 Messaging API 标签页，点击底部的 Issue 生成长效 Channel access token；建议关闭 Auto-reply messages 避免与机器人重复回复。':
    'Open the Messaging API tab, click Issue at the bottom to generate a long-lived Channel access token, and consider disabling Auto-reply messages to avoid duplicate replies.',
  '步骤 3 · 配置 HTTPS Webhook URL 并开启回调':
    'Step 3 · Configure HTTPS Webhook URL & Enable Webhook',
  '将下方生成的完整 HTTPS Webhook URL 填回 LINE Developers Console 的 Webhook URL 栏位，保存并开启 Use webhook 开关（需由反向代理保留 x-line-signature 请求头）。':
    'Paste the full HTTPS Webhook URL below into LINE Developers Console, turn on Use webhook, and ensure your reverse proxy preserves the x-line-signature header.',
  'Webhook 回调 URL 实时预览': 'Live Webhook Callback URL Preview',
  'LINE 仅向公网 HTTPS 地址投递签名事件，路径需与账号配置一致（默认 /line/webhook）':
    'LINE only delivers signed events to public HTTPS endpoints; match this path with your account webhookPath (default /line/webhook)',
  '公网域名 (Origin)': 'Public Origin',
  'Webhook 路径 (Path)': 'Webhook Path',
  '完整回调地址（填回 LINE Developers Console -> Webhook URL）':
    'Full Callback URL (paste into LINE Developers Console -> Webhook URL)',
  '复制回调地址': 'Copy Webhook URL',
  '已复制': 'Copied',
  '已配置账号': 'Configured Accounts',
  '在线账号': 'Online Accounts',
  'Webhook 路径': 'Webhook Path',
  '回调预览': 'Callback Preview',
  '命令前缀': 'Command Prefix',
  'Channel Secret': 'Channel Secret',
  'Channel Access Token': 'Channel Access Token',
  'API Base URL': 'API Base URL',
  '链路状态': 'Transport',
  '继承全局默认': 'Global default',
  '无前缀（空）': 'No prefix',
  '已配置（已遮蔽）': 'Masked',
  '在线': 'Online',
  '连接中': 'Connecting',
  '重连中': 'Reconnecting',
  '自动重试中': 'Retrying',
  '启动失败': 'Failed',
  '已停用': 'Stopped',
  '已断开': 'Offline',
  '等待连接': 'Pending',
  '进入聊天': 'Open Chat',
  '测试连接': 'Test Connection',
  '编辑配置': 'Edit Config',
  '删除': 'Delete',
  '停止账号': 'Stop Account',
  '启动账号': 'Start Account',
  '新增 LINE 账号': 'Add LINE Account',
  '编辑 LINE 账号': 'Edit LINE Account',
  '配置 LINE Messaging API 频道密钥、长效访问令牌与 Webhook 回调路径':
    'Configure LINE Messaging API Channel Secret, Channel Access Token, and webhook path',
  '账号 ID': 'Account ID',
  '保存更改': 'Save Changes',
  '确认替换并保存': 'Confirm Replace',
  '保存并启动': 'Save & Start',
  '创建账号': 'Create Account',
  '取消': 'Cancel',
  '账号 ID 不能为空': 'Account ID is required',
  'Channel Secret 不能为空': 'Channel Secret is required',
  'Channel Access Token 不能为空': 'Channel Access Token is required',
  'API Base URL 必须以 http:// 或 https:// 开头': 'API Base URL must start with http:// or https://',
  '检测到修改了账号 ID：保存将执行「替换账号」，请重新填写完整的 Channel Secret 与 Channel Access Token，新实例不会继承旧会话状态':
    'Account ID changed: saving will replace the account without carrying over session state. Please provide full Channel Secret and Channel Access Token values.',
  '留空保留原频道密钥；支持填写 ${ENV_VAR} 引用环境变量':
    'Leave blank to keep existing Channel Secret; supports ${ENV_VAR} references',
  '留空保留原访问令牌；变更后会校验 /v2/bot/info 身份，支持 ${ENV_VAR}':
    'Leave blank to keep existing Channel Access Token; updates verify identity via /v2/bot/info; supports ${ENV_VAR}',
  '可选：配置命令前缀（如 /、#），留空继承全局默认；编辑时清空可设为无前缀':
    'Optional command prefix (e.g. / or #). Leave blank when creating to inherit defaults; clear in edit to disable prefix.',
  '高级 API 连接与代理设置': 'Advanced API Base URL & Proxy Settings',
  '默认 https://api.line.me；仅调试或私有代理场景需要修改':
    'Defaults to https://api.line.me; override only for testing or reverse proxy',
  '保存后立即启动连接': 'Start endpoint immediately after saving',
  '确认删除账号': 'Delete LINE Account',
  '确定删除 LINE 账号「{0}」？运行时会停止该实例并从配置清单移除。':
    'Remove LINE account "{0}"? Running connections will be stopped.',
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
  '正在加载 LINE 工作台…': 'Loading LINE workbench…',
  '操作失败，请重试': 'Operation failed, please try again',
  '权限不足或仅只读查看：无法修改账号配置':
    'Read-only view: account mutations require write permission or persistent runtime store',
  '运行异常': 'Runtime error',
});

export interface LineAccountView {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId?: string;
  readonly desiredEnabled: boolean;
  readonly configuredValues: Readonly<Record<string, string>>;
  readonly webhookPath: string;
  readonly apiBaseUrl: string;
  readonly commandPrefix?: string;
  readonly channelSecretDisplay?: string;
  readonly channelAccessTokenDisplay?: string;
  readonly running: boolean;
  readonly online: boolean;
  readonly phase: ConsoleEndpointPhase;
  readonly transportState?: string;
  readonly transportLabel?: string;
  readonly lastErrorMessage?: string;
}

export interface LineDriftInfo {
  readonly hasDrift: boolean;
  readonly entries: readonly { readonly id: string; readonly state: string }[];
}

export type LineDriftKind = 'config_only' | 'snapshot_only' | 'changed';

export interface LineDriftEntry {
  readonly id: string;
  readonly kind: LineDriftKind;
  readonly instanceId?: string;
  readonly desiredEnabled?: boolean;
  readonly origin?: string;
  readonly fields: readonly string[];
}

export interface LineDriftReport {
  readonly authority: 'config' | 'snapshot';
  readonly entries: readonly LineDriftEntry[];
  readonly canImport: boolean;
  readonly canWriteback: boolean;
  readonly hasDivergence: boolean;
}

export interface LineProbeFeedback {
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

export class MigrationDeferredError extends Error {
  constructor() {
    super('Migration confirmation required');
    this.name = 'MigrationDeferredError';
  }
}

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

const translatorFactory = createTranslator(buildKitLocaleCatalog(LINE_DICTIONARY));

export function createLineTranslator(locale: ConsoleLocale): WorkbenchI18n {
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

export async function testLineEndpointConnection(
  endpointKey: string,
): Promise<AdapterConsoleConnectionTest> {
  return callConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
    adapter: LINE_ADAPTER_KEY,
    endpointKey,
  });
}

export async function importLineEndpoint(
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

export async function writebackLineEndpoints(
  pluginId: string,
  input: {
    readonly ids: readonly string[];
    readonly expectedGeneration?: number;
  },
): Promise<{ readonly message?: string }> {
  return callPluginRpc<{ readonly message?: string }>(pluginId, 'endpoint-writeback', input);
}

export async function resolveLinePluginId(explicitPluginId?: string): Promise<string> {
  const syncFallback = resolveSyncPluginId(explicitPluginId);
  const resolved = await resolvePluginId({
    ...(explicitPluginId ? { pluginId: explicitPluginId } : {}),
    adapter: LINE_ADAPTER_KEY,
    fallback: syncFallback || LINE_ADAPTER_KEY,
  });
  return resolved || syncFallback || LINE_ADAPTER_KEY;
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
        adapterId: String(runtimeRaw.adapterId ?? LINE_ADAPTER_KEY),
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
    adapterKey: typeof r.adapterKey === 'string' && r.adapterKey ? r.adapterKey : LINE_ADAPTER_KEY,
    displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : 'LINE',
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
    (item) => item && typeof item === 'object' && item.adapter === LINE_ADAPTER_KEY,
  );
}

export function normalizeDrift(raw: unknown): LineDriftInfo {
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

const LINE_DRIFT_KINDS = new Set<LineDriftKind>(['config_only', 'snapshot_only', 'changed']);

export function normalizeDriftReport(raw: unknown): LineDriftReport {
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
  const entries: LineDriftEntry[] = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const entry = asRecord(item);
    const id = typeof entry.id === 'string' ? entry.id : '';
    const kindCandidate = typeof entry.kind === 'string' ? entry.kind : entry.state;
    if (!id || typeof kindCandidate !== 'string' || !LINE_DRIFT_KINDS.has(kindCandidate as LineDriftKind)) {
      continue;
    }
    const fields = Array.isArray(entry.fields)
      ? entry.fields
          .map((field) => (field && typeof field === 'object' ? (field as { path?: unknown }).path : undefined))
          .filter((path): path is string => typeof path === 'string' && path.length > 0)
      : [];
    entries.push({
      id,
      kind: kindCandidate as LineDriftKind,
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

export function buildAccountViews(
  status: AdapterConsoleStatus,
  summaries: readonly ConsoleEndpointSummary[],
): readonly LineAccountView[] {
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

  const list: LineAccountView[] = [];
  for (const id of allIds) {
    const cfg = configuredMap.get(id);
    const rt = runtimeMap.get(id);
    const summary = summaryMap.get(id) ?? (rt?.canonicalId ? summaryMap.get(rt.canonicalId) : undefined);
    const configuredValues = cfg?.values ?? {};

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
      webhookPath: normalizeWebhookPath(configuredValues.webhookPath),
      apiBaseUrl: (configuredValues.apiBaseUrl || DEFAULT_API_BASE_URL).replace(/\/+$/u, ''),
      ...(Object.hasOwn(configuredValues, 'commandPrefix')
        ? { commandPrefix: configuredValues.commandPrefix }
        : {}),
      ...(configuredValues.channelSecret ? { channelSecretDisplay: configuredValues.channelSecret } : {}),
      ...(configuredValues.channelAccessToken
        ? { channelAccessTokenDisplay: configuredValues.channelAccessToken }
        : {}),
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
  return `/scope/${LINE_ADAPTER_KEY}/${encodeURIComponent(endpointId)}`;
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
