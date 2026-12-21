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
import type { TelegramEndpointConfig } from '../../src/protocol.js';

export interface WorkbenchI18n {
  readonly locale: ConsoleLocale;
  readonly t: IntlTranslator;
}

let translatorFactory: ReturnType<typeof createTranslator> | undefined;

export function createTelegramTranslator(locale: ConsoleLocale): WorkbenchI18n {
  translatorFactory ??= createTranslator(buildKitLocaleCatalog(TELEGRAM_DICTIONARY));
  const t = translatorFactory(locale);
  return { locale: t.locale, t };
}

export const TELEGRAM_ADAPTER_KEY = 'telegram';
export const DEFAULT_WEBHOOK_PATH = '/telegram/webhook';
export const DEFAULT_API_BASE_URL = 'https://api.telegram.org';
export const DEFAULT_STREAMING_INTERVAL_MS = 500;

export const TELEGRAM_DICTIONARY: Readonly<Record<string, string>> = Object.freeze({
  'Telegram 机器人': 'Telegram Bot',
  'Telegram Bot 工作台': 'Telegram Bot Workbench',
  'Telegram 机器人工作台': 'Telegram Bot Workbench',
  'Telegram 机器人连接与状态管理': 'Telegram bot connections and status',
  '刷新状态': 'Refresh',
  '管理 Telegram Bot API 账号、BotFather 令牌、Long Polling 与 Webhook 回调及隐私模式设置': 'Manage Telegram Bot API accounts, BotFather tokens, Long Polling / Webhook modes, and group privacy settings',
  '添加 Telegram 机器人': 'Add Telegram Bot',
  '添加机器人': 'Add Bot',
  'Telegram 双模实时拓扑链路': 'Telegram Dual-Mode Topology',
  '实例 {0} · {1}': 'Instance {0} · {1}',
  '实时映射 BotFather 令牌、Polling/Webhook 通道、Secret Token 与群组响应': 'Live trace from @BotFather credentials and transport mode to secret verification and replies',
  '预览 Polling': 'Preview Polling',
  '预览 Webhook': 'Preview Webhook',
  '运行中': 'Active',
  '未激活': 'Inactive',
  '@BotFather': '@BotFather',
  'Bot Token 与隐私模式': 'Bot Token & Privacy',
  '直连 api.telegram.org': 'Direct api.telegram.org',
  '自定义 API 反代': 'Custom Bot API Proxy',
  'Long Polling / HTTPS Webhook': 'Long Polling / HTTPS Webhook',
  'HTTPS 推送回调': 'HTTPS Push Webhook',
  'getUpdates 长轮询拉取': 'getUpdates Long Polling',
  '复制回调': 'Copy Hook',
  'Secret Token 校验': 'Secret Token Check',
  '校验 X-Telegram-Bot-Api-Secret-Token': 'Verify Secret Token Header',
  '单进程独占轮询令牌': 'Single-poller Bot Token',
  '签名密钥已武装 ✓': 'Secret Token Armed ✓',
  '建议配置签名密钥': 'Secret Recommended',
  '免签名密钥': 'No Secret Needed',
  '群组与私聊响应': 'Group & DM Dispatch',
  '前缀 {0} · {1}': 'Prefix {0} · {1}',
  '流式草稿 {0}ms': 'Stream {0}ms',
  '标准回复': 'Standard Reply',
  '群聊与私聊分发中': 'Group / DM routing',
  '待启动接入': 'Standing by',
  '模式分布': 'Mode Split',
  'Polling / Webhook': 'Polling / Webhook',
  '流式与代理': 'Streaming & Proxy',
  '流式开启 / 反代数量': 'Streaming / Custom Proxy',
  '控制台状态': 'Console State',
  '共 {0} 个实例': '{0} bot(s) total',
  '网关在线': 'Online',
  '实例异常': 'Attention Needed',
  '正在建连': 'Connecting',
  '持久化就绪': 'Managed',
  '需确认迁移': 'Migration Needed',
  '只读模式': 'Read-only',
  '实例列表': 'Bot Instances',
  '暂无实例': 'No instances',
  '点击右上角按钮添加 Telegram 机器人。': 'Click the top-right button to add a Telegram bot.',
  '运行态与 Streaming': 'Runtime & Streaming',
  '接入指引与配置同步': 'BotFather Guide & Sync',
  '启用或停用实例 {0}': 'Toggle instance {0}',
  '流式草稿与自定义反代摘要': 'Streaming Draft & Custom Bot API Proxy',
  '检视当前实例的流式草稿发送频率、Bot API 网关地址与 Webhook 签名校验状态。': 'Inspect streaming draft refresh rate, Bot API endpoint, and Webhook secret verification.',
  '流式刷新频率': 'Streaming Interval',
  'Bot API 网关': 'Bot API Endpoint',
  '官方直连': 'Official API',
  '自定义反代': 'Custom Proxy',
  'Webhook 签名状态': 'Webhook Secret Status',
  '已配置签名校验': 'Secret Configured',
  '尚未配置签名密钥': 'Not Configured',
  '未设置': 'Unset',
  '尚未配置 Telegram 机器人': 'No Telegram Bots Yet',
  '当前暂无 Telegram 机器人，先添加 BotFather 令牌即可开启 Polling 或 Webhook。': 'No Telegram bots configured yet. Add a BotFather token to run Long Polling or Webhook.',
  '创建 Polling 机器人': 'Create Polling Bot',
  '创建 Webhook 机器人': 'Create Webhook Bot',
  '点击测试当前 Bot Token 与 Telegram Bot API 网关连通性。': 'Probe Bot Token and Telegram Bot API connectivity.',
  '连通通过': 'Connected',
  '端口可达': 'Reachable',
  '连通异常': 'Probe Failed',
  '延迟 {0} ms': '{0} ms',
  '复制回调 URL': 'Copy Hook URL',
  '配置文件漂移与写回同步': 'Config Drift & YAML Writeback',
  '检测到 {0} 项与 zhin.config.yml 的配置差异，可按需导入或写回配置文件。': 'Detected {0} divergence(s) with zhin.config.yml. Import into runtime storage or write back.',
  '当前运行时账号与 zhin.config.yml 保持一致，也可把持久化账号写回配置文件。': 'Runtime accounts match zhin.config.yml. You can also persist managed bots back to YAML.',
  '已导入配置文件账号「{0}」。': 'Imported account "{0}" from config file.',
  '导入': 'Import',
  '导入并启动': 'Import & Start',
  '规范 ID': 'Canonical ID',
  '实例 ID': 'Instance ID',
  '全局默认': 'Global Default',
  '无前缀': 'No Prefix',
  '等待重试': 'Retrying',
  '已停止': 'Stopped',
  '未连接': 'Idle',
  '接入向导与 Webhook 预览': 'Onboarding & Webhook Preview',
  '按步骤完成 @BotFather 创建与接入配置，实时生成并复制 Webhook 回调地址': 'Create your bot via @BotFather, configure Polling or Webhook, and preview your live callback URL',
  '接入模式指引': 'Connection Mode Guide',
  'Long Polling（免公网推荐）': 'Long Polling (Recommended, no public URL)',
  'Webhook 公网回调': 'Webhook Public Callback',
  'Long Polling': 'Long Polling',
  'Webhook': 'Webhook',
  'Polling 模式': 'Long Polling',
  'Webhook 模式': 'Webhook',
  '步骤 1 · 通过 @BotFather 创建机器人': 'Step 1 · Create Bot via @BotFather',
  '在 Telegram 搜索 @BotFather 并发送 /newbot，按指引设置机器人名称与以 bot 结尾的用户名，复制形如 123456789:AAH... 的 Bot Token。可通过 /mybots 查看或 /revoke 重置令牌。': 'Message @BotFather in Telegram with /newbot, choose a display name and a username ending in "bot", then copy the Bot Token (123456789:AAH...). Use /mybots to manage or /revoke to rotate it.',
  '步骤 2 · 开启 Long Polling 长轮询': 'Step 2 · Run in Long Polling Mode',
  '保持「长轮询模式 (Polling)」开启，Zhin 会主动调用 getUpdates 拉取更新，无需公网域名、HTTPS 证书或反向代理。注意同一 Bot Token 不要同时在多个进程轮询。': 'Keep Long Polling enabled so Zhin pulls updates via getUpdates—no public domain, TLS certificate, or reverse proxy required. Avoid polling the same token from multiple instances.',
  '步骤 2 · 配置 HTTPS Webhook 回调': 'Step 2 · Configure HTTPS Webhook Callback',
  '关闭长轮询并在编辑表单填写公网 HTTPS 域名（webhook.domain）与回调路径（webhook.path）。Zhin 启动时会自动注册路由并调用 setWebhook；强烈建议设置签名密钥校验 X-Telegram-Bot-Api-Secret-Token 请求头。': 'Disable Long Polling and enter your public HTTPS domain (webhook.domain) and route path (webhook.path). Zhin mounts the route and calls setWebhook on startup; set a secret token to verify X-Telegram-Bot-Api-Secret-Token.',
  '步骤 3 · 群聊隐私模式与 API 反代': 'Step 3 · Group Privacy Mode & API Proxy',
  'Telegram Bot 默认开启群聊隐私模式（仅接收 /命令、@机器人 和回复消息）。如需接收群内普通消息，请在 @BotFather 发送 /setprivacy 选择 Disable（或将机器人设为群管理员）。网络受限时可在高级配置填写自定义 Bot API 反代地址（apiBaseUrl）。': 'Bots enable Group Privacy by default (only /commands, @mentions, and replies). To read all group messages, send /setprivacy -> Disable in @BotFather (or promote the bot to group admin). Configure apiBaseUrl in Advanced settings if using a reverse proxy or local Bot API server.',
  'Webhook 回调 URL 实时预览': 'Live Webhook Callback URL Preview',
  'Webhook 公网域名 (Origin)': 'Webhook Public Domain (Origin)',
  'Webhook 本地路由 (Path)': 'Webhook Local Path',
  '完整回调地址（Zhin 启动时自动注册 setWebhook）': 'Full Callback URL (registered via setWebhook on start)',
  '复制回调地址': 'Copy Webhook URL',
  '已复制': 'Copied',
  '当前处于 Long Polling 指引：长轮询模式无需公网 Webhook URL；若需切换至 Webhook 模式可随时复制此地址': 'Viewing Long Polling guide: Polling does not need a public Webhook URL, though you can preview and copy it here anytime for Webhook mode.',
  '已配置账号': 'Configured Bots',
  '在线机器人': 'Online Bots',
  '长轮询 (Polling)': 'Long Polling',
  'Webhook 回调': 'Webhook Mode',
  '当前暂无 Telegram 机器人账号，请先添加一个 BotFather 机器人': 'No Telegram bots configured yet. Add a BotFather bot to begin.',
  '连接模式': 'Mode',
  '回调路径': 'Webhook Path',
  '回调域名': 'Webhook Domain',
  '流式草稿': 'Draft Stream',
  '命令前缀': 'Command Prefix',
  'Bot Token': 'Bot Token',
  '签名密钥': 'Secret Token',
  'API 接口地址': 'API Base URL',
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
  '停止账号': 'Stop Bot',
  '启动账号': 'Start Bot',
  '新增 Telegram 机器人': 'Add Telegram Bot',
  '编辑 Telegram 机器人': 'Edit Telegram Bot',
  '账号 ID': 'Account ID',
  '保存更改': 'Save Changes',
  '确认替换并保存': 'Confirm Replace',
  '保存并启动': 'Save & Start',
  '创建账号': 'Create Bot',
  '取消': 'Cancel',
  '账号 ID 不能为空': 'Account ID is required',
  'Bot Token 不能为空': 'Bot Token is required',
  'Webhook 模式必须填写公网域名（以 http:// 或 https:// 开头）': 'Webhook mode requires a public domain starting with http:// or https://',
  '自定义 Bot API 地址需以 http:// 或 https:// 开头': 'Custom Bot API URL must start with http:// or https://',
  '流式刷新间隔必须是非负整数（毫秒）': 'Streaming interval must be a non-negative integer (ms)',
  '检测到修改了账号 ID：保存将执行「替换账号」，请填写完整的 Bot Token，新实例不会继承旧会话状态': 'Account ID changed: saving will execute account replacement without carrying over session state. Please enter the full Bot Token.',
  '保存后立即启动连接': 'Start connection immediately after saving',
  '流式草稿回复与自定义 API 反代（高级）': 'Streaming Draft & Custom API Proxy (Advanced)',
  '流式草稿回复 (streaming)': 'Streaming Draft Reply',
  '继承默认 (开启)': 'Default (Enabled)',
  '流式刷新间隔 (ms)': 'Streaming Interval (ms)',
  '自定义 Bot API 地址 (apiBaseUrl)': 'Custom Bot API URL',
  '生成随机密钥': 'Generate Secret',
  '浏览器加密随机数不可用，请手动输入签名密钥': 'Web Crypto API is unavailable; please enter a secret token manually',
  '留空保留原令牌；修改需通过 getMe 核验同一 Bot 身份，支持 ${ENV_VAR}': 'Leave blank to keep existing token; updates verify the same bot via getMe; supports ${ENV_VAR}',
  '留空保留原签名密钥；支持填写 ${ENV_VAR} 引用环境变量': 'Leave blank to keep existing secret token; supports ${ENV_VAR} references',
  '可选：配置命令前缀（如 /、!），留空继承全局默认；编辑时清空可设为无前缀': 'Optional command prefix (e.g. / or !). Leave blank when creating to inherit defaults; clear in edit to disable prefix.',
  '确认删除账号': 'Delete Bot Account',
  '确定删除 Telegram 机器人「{0}」？运行时会停止该实例并从配置清单移除。': 'Remove Telegram bot "{0}"? Running connections will be stopped.',
  '确认迁移旧配置账号': 'Confirm Legacy Config Migration',
  '首次在 Console 写操作需要把 zhin.config.yml 中的历史账号迁移到持久化账号目录；原身份与会话历史会保留。': 'First runtime write migrates YAML-defined accounts into the persistent directory while preserving identities and history.',
  '确认迁移并继续': 'Confirm Migration',
  '连接测试结果': 'Connection Test Result',
  '关闭': 'Close',
  '写回配置文件': 'Write back to config',
  '写回成功': 'Written back to config',
  '首次使用请确认迁移 YAML 账号清单': 'Confirm migration of YAML accounts before editing',
  '确认迁移': 'Migrate Accounts',
  '发现运行时账号与 zhin.config.yml 不一致，可按需导入或写回': 'Runtime accounts differ from zhin.config.yml',
  '正在加载 Telegram 工作台…': 'Loading Telegram workbench…',
  '操作失败，请重试': 'Operation failed, please try again',
  '权限不足或仅只读查看：无法修改账号配置': 'Read-only view: account mutations require write permission or persistent runtime store',
  '最近异常': 'Last error',
});

export type TelegramMode = 'polling' | 'webhook';

export interface TelegramAccountView {
  readonly id: string;
  readonly instanceId?: string;
  readonly configuredValues: Readonly<Record<string, string>>;
  readonly mode: TelegramMode;
  readonly webhookDomain: string;
  readonly webhookPath: string;
  readonly webhookSecretDisplay?: string;
  readonly streaming: boolean;
  readonly streamingIntervalMs: string;
  readonly apiBaseUrl: string;
  readonly commandPrefix?: string;
  readonly tokenDisplay?: string;
  readonly running: boolean;
  readonly online: boolean;
  readonly phase: ConsoleEndpointPhase;
  readonly transportState?: string;
  readonly transportLabel?: string;
  readonly lastErrorMessage?: string;
}

export interface TelegramDriftInfo {
  readonly hasDrift: boolean;
  readonly entries: readonly { readonly id: string; readonly state: string }[];
}

export type TelegramEndpointConfigShape = TelegramEndpointConfig;

type BaseRuntimeEndpoint = NonNullable<AdapterConsoleStatus['runtime']>['endpoints'][number];

export interface RuntimeEndpointMetadata extends BaseRuntimeEndpoint {
  readonly startAttempt?: number;
  readonly startPhase?: 'failed' | 'retrying';
  readonly nextRetryAt?: number;
  readonly startFailure?: Readonly<{ readonly code?: string; readonly message?: string; readonly at?: number }>;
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

export async function testTelegramEndpointConnection(
  endpointKey: string,
): Promise<AdapterConsoleConnectionTest> {
  return callConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
    adapter: TELEGRAM_ADAPTER_KEY,
    endpointKey,
  });
}

export async function importTelegramEndpoint(
  pluginId: string,
  params: {
    readonly id: string;
    readonly start?: boolean;
    readonly expectedGeneration: number;
    readonly expectedRevision: number | null;
    readonly confirmMigration?: boolean;
  },
): Promise<unknown> {
  return callPluginRpc(pluginId, 'endpoint-import', params);
}

export async function writebackTelegramEndpoints(
  pluginId: string,
  params: {
    readonly ids: readonly string[];
    readonly expectedGeneration?: number;
  },
): Promise<{ readonly writtenIds?: readonly string[]; readonly message?: string }> {
  return callPluginRpc(pluginId, 'endpoint-writeback', params);
}

export async function resolveTelegramPluginId(explicitPluginId?: string): Promise<string> {
  const syncFallback = resolveSyncPluginId(explicitPluginId);
  const resolved = await resolvePluginId({
    ...(explicitPluginId ? { pluginId: explicitPluginId } : {}),
    adapter: TELEGRAM_ADAPTER_KEY,
    fallback: syncFallback || TELEGRAM_ADAPTER_KEY,
  });
  return resolved || syncFallback || TELEGRAM_ADAPTER_KEY;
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
    ? ({
        adapterId: String(runtimeRaw.adapterId ?? TELEGRAM_ADAPTER_KEY),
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
      })
    : undefined;

  return {
    adapterKey: typeof r.adapterKey === 'string' && r.adapterKey ? r.adapterKey : TELEGRAM_ADAPTER_KEY,
    displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : 'Telegram',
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
    (item) => item && typeof item === 'object' && item.adapter === TELEGRAM_ADAPTER_KEY,
  );
}

export function normalizeDrift(raw: unknown): TelegramDriftInfo {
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

const SECRET_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

/** Cryptographically random Telegram `webhook.secretToken` via Web Crypto CSPRNG. */
export function generateWebhookSecretToken(length = 32): string | null {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    return null;
  }
  const bytes = new Uint8Array(length);
  cryptoObj.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += SECRET_ALPHABET.charAt((bytes[i] ?? 0) % SECRET_ALPHABET.length);
  }
  return out;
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
): readonly TelegramAccountView[] {
  const configuredMap = new Map<string, AdapterConsoleConfiguredEndpoint>();
  for (const cfg of status.configured ?? []) {
    configuredMap.set(cfg.id, cfg);
  }
  const runtimeMap = new Map<string, RuntimeEndpointMetadata>();
  for (const rt of (status.runtime?.endpoints ?? []) as readonly RuntimeEndpointMetadata[]) {
    runtimeMap.set(rt.endpointId, rt);
  }
  const runningMap = new Map<string, { id: string; mode?: string }>();
  for (const r of status.running ?? []) {
    runningMap.set(r.id, r);
  }
  const summaryMap = new Map<string, ConsoleEndpointSummary>();
  for (const ep of summaries) {
    if (ep.name) summaryMap.set(ep.name, ep);
    if (ep.endpoint?.id) summaryMap.set(ep.endpoint.id, ep);
  }

  const allIds = new Set<string>([
    ...configuredMap.keys(),
    ...runtimeMap.keys(),
    ...runningMap.keys(),
  ]);
  for (const ep of summaries) {
    const candidateId = ep.endpoint?.id || ep.name;
    if (
      candidateId
      && !allIds.has(candidateId)
      && (!ep.endpoint?.id || !allIds.has(ep.endpoint.id))
      && (!ep.name || !allIds.has(ep.name))
    ) {
      allIds.add(candidateId);
    }
  }

  const list: TelegramAccountView[] = [];
  for (const id of allIds) {
    const cfg = configuredMap.get(id);
    const rt = runtimeMap.get(id);
    const run = runningMap.get(id);
    const summary = summaryMap.get(rt?.canonicalId ?? '') ?? summaryMap.get(id);
    const configuredValues = cfg?.values ?? {};

    const mode: TelegramMode =
      configuredValues.polling === 'false' || run?.mode === 'webhook'
        ? 'webhook'
        : 'polling';
    const running = rt?.started ?? summary?.connected ?? runningMap.has(id);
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
      configuredValues,
      mode,
      webhookDomain: configuredValues['webhook.domain'] ?? '',
      webhookPath: normalizeWebhookPath(configuredValues['webhook.path']),
      ...(configuredValues['webhook.secretToken']
        ? { webhookSecretDisplay: configuredValues['webhook.secretToken'] }
        : {}),
      streaming: configuredValues.streaming !== 'false',
      streamingIntervalMs: configuredValues.streamingIntervalMs || String(DEFAULT_STREAMING_INTERVAL_MS),
      apiBaseUrl: configuredValues.apiBaseUrl || DEFAULT_API_BASE_URL,
      ...(Object.hasOwn(configuredValues, 'commandPrefix')
        ? { commandPrefix: configuredValues.commandPrefix }
        : {}),
      ...(configuredValues.token ? { tokenDisplay: configuredValues.token } : {}),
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
  return `/scope/${TELEGRAM_ADAPTER_KEY}/${encodeURIComponent(endpointId)}`;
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
