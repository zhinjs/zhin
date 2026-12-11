import {
  PluginRpcError,
  getApiBase,
  getToken,
  handleUnauthorized,
  resolveApiUrl,
  resolvePluginId,
  resolveSyncPluginId,
  type AdapterConsoleConfiguredEndpoint,
  type AdapterConsoleConnectionTest,
  type AdapterConsoleFieldView,
  type AdapterConsoleStatus,
  type ConsoleEndpointSummary,
  type ConsoleLocale,
  type PluginUiText,
} from '@zhin.js/client';
import type { ConsoleEndpointPhase } from '@zhin.js/console-protocol';

export const DINGTALK_ADAPTER_KEY = 'dingtalk';
export const DEFAULT_WEBHOOK_PATH = '/dingtalk/webhook';
export const DEFAULT_API_BASE_URL = 'https://oapi.dingtalk.com';

export const DINGTALK_DICTIONARY: Readonly<Record<string, string>> = Object.freeze({
  '钉钉机器人': 'DingTalk Bot',
  '钉钉机器人工作台': 'DingTalk Bot Workbench',
  '通过钉钉开放平台企业内部应用接入：支持 Stream 长连接与 HTTP Webhook 回调': 'Connect DingTalk Enterprise Internal Apps: supports Stream persistent connections and HTTP Webhook callbacks',
  '添加钉钉机器人': 'Add DingTalk Bot',
  '分步接入与回调预览': 'Step-by-Step Setup & Webhook Preview',
  '按步骤完成钉钉开放平台配置，实时生成并复制 Webhook 回调地址': 'Follow the DingTalk Open Platform setup steps and copy your live Webhook callback URL',
  '接入模式指引': 'Connection Mode Guide',
  'Stream 长连接（推荐，免公网）': 'Stream Mode (Recommended, no public IP)',
  'HTTP Webhook 回调': 'HTTP Webhook Callback',
  'Stream 模式': 'Stream Mode',
  'Webhook 模式': 'Webhook Mode',
  '步骤 1 · 创建企业内部应用机器人': 'Step 1 · Create Enterprise Internal App Bot',
  '登录钉钉开放平台（open.dingtalk.com），进入「应用开发 → 企业内部开发 → 钉钉应用」，创建应用并开启「机器人」能力，记录凭证中的 Client ID (AppKey)、Client Secret (AppSecret) 与 RobotCode。': 'Sign in to DingTalk Open Platform (open.dingtalk.com), create an Enterprise Internal App, enable Bot capability, and copy Client ID (AppKey), Client Secret (AppSecret), and RobotCode.',
  '步骤 2 · 开启 Stream 长连接模式': 'Step 2 · Enable Stream Mode',
  '在「机器人配置 → 消息接收模式」选择「Stream 模式」并保存。Zhin 会主动与钉钉建立加密长连接，无需公网域名、FRP 或反向代理（如需互动卡片回调也可配置卡片模板 ID）。': 'Under Bot Settings -> Message Receiving Mode, select Stream Mode and publish. Zhin connects outbound to DingTalk over TLS—no public domain or reverse proxy required.',
  '步骤 2 · 配置 HTTP Webhook 回调': 'Step 2 · Configure HTTP Webhook Callback',
  '在「机器人配置 → 消息接收模式」选择「HTTP 模式」，将下方生成的「Webhook 回调地址」填入「POST 请求地址」，确保公网 HTTPS 可转发到 Zhin HTTP 端口；Zhin 会自动校验钉钉请求签名。': 'Under Bot Settings -> Message Receiving Mode, select HTTP Mode and paste the generated Webhook URL below. Ensure public HTTPS forwards to Zhin; signatures are verified automatically.',
  '步骤 3 · 添加账号并验证对话': 'Step 3 · Save Account & Verify Chat',
  '点击「添加钉钉机器人」填入凭证、连接模式与命令前缀，保存启动后即可点击账号卡上的「进入对话」直达会话测试。': 'Click "Add DingTalk Bot", enter your credentials, mode, and command prefix, then click "Open Chat" on the account card once started.',
  'Webhook 回调 URL 实时预览': 'Live Webhook Callback URL Preview',
  '实例对外访问地址 (Origin)': 'Public Instance Origin',
  'Webhook 回调路径': 'Webhook Callback Path',
  '完整回调地址（复制到钉钉开放平台 POST 地址）': 'Full Callback URL (paste into DingTalk Open Platform)',
  '复制回调地址': 'Copy Webhook URL',
  '已复制': 'Copied',
  '当前处于 Stream 长连接指引：Stream 模式下无需填写公网 Webhook URL；若需切换至 HTTP 回调可随时复制此地址': 'Currently viewing Stream mode guide: Stream mode does not require a public Webhook URL, though you can copy it here anytime if using HTTP mode.',
  '已配置账号': 'Configured Bots',
  '在线机器人': 'Online Bots',
  'Stream 连接': 'Stream Mode',
  'Webhook 回调': 'Webhook Mode',
  '当前暂无钉钉机器人账号，请先添加一个企业内部应用机器人': 'No DingTalk bots configured yet. Add an enterprise internal app bot to begin.',
  '连接模式': 'Connection Mode',
  '命令前缀': 'Command Prefix',
  '回调路径': 'Webhook Path',
  'API 接口地址': 'API Base URL',
  '互动卡片模板': 'Card Template',
  'AppKey 状态': 'AppKey Status',
  '继承全局默认': 'Inherit global default',
  '无前缀（空）': 'No prefix (empty)',
  '已配置（安全遮蔽）': 'Configured (masked)',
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
  '编辑配置': 'Edit',
  '删除': 'Delete',
  '停止账号': 'Stop',
  '启动账号': 'Start',
  '新增钉钉机器人': 'Add DingTalk Bot',
  '编辑钉钉机器人': 'Edit DingTalk Bot',
  '账号 ID': 'Account ID',
  '保存更改': 'Save Changes',
  '确认替换并保存': 'Confirm Replace',
  '保存并启动': 'Save & Start',
  '创建账号': 'Create Bot',
  '取消': 'Cancel',
  '账号 ID 不能为空': 'Account ID is required',
  'AppKey (Client ID) 不能为空': 'AppKey (Client ID) is required',
  'AppSecret (Client Secret) 不能为空': 'AppSecret (Client Secret) is required',
  '卡片按钮槽位数必须是 1–5 之间的整数': 'Card button count must be an integer between 1 and 5',
  'API 接口地址需以 http:// 或 https:// 开头': 'API Base URL must start with http:// or https://',
  '保存后立即启动连接': 'Start connection immediately after saving',
  '高级连接与互动卡片配置': 'Advanced API & Interactive Card Settings',
  '检测到修改了账号身份字段（账号 ID / AppKey / RobotCode）：保存将执行「替换账号」，请同时填写完整的 AppKey 与 AppSecret，新实例不会继承旧会话状态': 'Identity field changed (ID / AppKey / RobotCode): saving will execute account replacement without carrying over session state. Please enter full AppKey and AppSecret.',
  '确认删除账号': 'Delete Bot Account',
  '确定删除钉钉机器人「{0}」？运行时会停止该实例并从配置清单移除。': 'Remove DingTalk bot "{0}"? Running connections will be stopped.',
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
  '正在加载钉钉工作台…': 'Loading DingTalk workbench…',
  '操作失败，请重试': 'Operation failed, please try again',
  '权限不足或仅只读查看：无法修改账号配置': 'Read-only view: account mutations require write permission or persistent runtime store',
  '留空保留原密钥；支持填写 ${ENV_VAR} 引用环境变量': 'Leave blank to keep existing secret; supports ${ENV_VAR} references',
  '留空保持原身份标识；修改将触发替换账号，支持填写 ${ENV_VAR}': 'Leave blank to keep existing value; modifying triggers account replacement; supports ${ENV_VAR}',
  '可选：配置命令前缀（如 /、!），留空继承全局默认；编辑时清空可设为无前缀': 'Optional command prefix (e.g. / or !). Leave blank when creating to inherit defaults; clear in edit to disable prefix.',
  '最近异常': 'Last error',
});

export interface DingtalkAccountView {
  readonly id: string;
  readonly instanceId?: string;
  readonly configuredValues: Readonly<Record<string, string>>;
  readonly mode: 'stream' | 'webhook';
  readonly webhookPath: string;
  readonly apiBaseUrl: string;
  readonly cardTemplateId?: string;
  readonly cardButtonCount?: string;
  readonly commandPrefix?: string;
  readonly appKeyDisplay?: string;
  readonly running: boolean;
  readonly online: boolean;
  readonly phase: ConsoleEndpointPhase;
  readonly transportState?: string;
  readonly transportLabel?: string;
  readonly lastErrorMessage?: string;
}

export interface DingtalkDriftInfo {
  readonly hasDrift: boolean;
  readonly entries: readonly { readonly id: string; readonly state: string }[];
}

type BaseRuntimeEndpoint = NonNullable<AdapterConsoleStatus['runtime']>['endpoints'][number];

export interface RuntimeEndpointMetadata extends BaseRuntimeEndpoint {
  readonly startAttempt?: number;
  readonly startPhase?: 'failed' | 'retrying';
  readonly nextRetryAt?: number;
  readonly startFailure?: Readonly<{ readonly code?: string; readonly message?: string; readonly at?: number }>;
}

export async function callConsoleRpc<T = unknown>(
  type: string,
  payload?: Readonly<Record<string, unknown>>,
): Promise<T> {
  const url = resolveApiUrl('/api/console/request');
  const token = getToken();
  const authSnapshot = { apiBase: getApiBase(), token };
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    body: JSON.stringify({ type, ...(payload ?? {}) }),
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

export async function resolveDingtalkPluginId(explicitPluginId?: string): Promise<string> {
  const syncFallback = resolveSyncPluginId(explicitPluginId);
  const resolved = await resolvePluginId({
    ...(explicitPluginId ? { pluginId: explicitPluginId } : {}),
    adapter: DINGTALK_ADAPTER_KEY,
    fallback: syncFallback || DINGTALK_ADAPTER_KEY,
  });
  return resolved || syncFallback || DINGTALK_ADAPTER_KEY;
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
        adapterId: String(runtimeRaw.adapterId ?? DINGTALK_ADAPTER_KEY),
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
          : ['id', 'appKey', 'robotCode'],
        endpoints: Array.isArray(runtimeRaw.endpoints)
          ? (runtimeRaw.endpoints as RuntimeEndpointMetadata[])
          : [],
      })
    : undefined;

  return {
    adapterKey: typeof r.adapterKey === 'string' && r.adapterKey ? r.adapterKey : DINGTALK_ADAPTER_KEY,
    displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : '钉钉 / DingTalk',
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
    (item) => item && typeof item === 'object' && item.adapter === DINGTALK_ADAPTER_KEY,
  );
}

export function normalizeDrift(raw: unknown): DingtalkDriftInfo {
  const r = asRecord(raw);
  const rawEntries = Array.isArray(r.entries) ? r.entries : [];
  const entries = rawEntries
    .map((entry) => asRecord(entry))
    .filter((entry) => typeof entry.id === 'string' && typeof entry.state === 'string')
    .map((entry) => ({ id: String(entry.id), state: String(entry.state) }));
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
): readonly DingtalkAccountView[] {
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
    summaryMap.set(ep.endpoint?.id || ep.name, ep);
  }

  const allIds = new Set<string>([
    ...configuredMap.keys(),
    ...runtimeMap.keys(),
    ...runningMap.keys(),
    ...summaryMap.keys(),
  ]);

  const list: DingtalkAccountView[] = [];
  for (const id of allIds) {
    const cfg = configuredMap.get(id);
    const rt = runtimeMap.get(id);
    const run = runningMap.get(id);
    const summary = summaryMap.get(id);
    const configuredValues = cfg?.values ?? {};

    const rawMode = configuredValues.mode || run?.mode;
    const mode: 'stream' | 'webhook' = rawMode === 'stream' ? 'stream' : 'webhook';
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
      webhookPath: normalizeWebhookPath(configuredValues.webhookPath),
      apiBaseUrl: configuredValues.apiBaseUrl || DEFAULT_API_BASE_URL,
      ...(configuredValues.cardTemplateId ? { cardTemplateId: configuredValues.cardTemplateId } : {}),
      ...(configuredValues.cardButtonCount ? { cardButtonCount: configuredValues.cardButtonCount } : {}),
      ...(Object.hasOwn(configuredValues, 'commandPrefix')
        ? { commandPrefix: configuredValues.commandPrefix }
        : {}),
      ...(configuredValues.appKey ? { appKeyDisplay: configuredValues.appKey } : {}),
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
  return `/scope/${DINGTALK_ADAPTER_KEY}/${encodeURIComponent(endpointId)}`;
}

export function navigateTo(href: string): void {
  if (typeof window === 'undefined') return;
  window.history.pushState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function errorText(error: unknown, i18n: PluginUiText): string {
  if (error instanceof PluginRpcError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return i18n.t('操作失败，请重试');
}

export type ConnectionTestResult = AdapterConsoleConnectionTest;
