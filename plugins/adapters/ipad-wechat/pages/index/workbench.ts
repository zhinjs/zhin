import {
  PluginRpcError,
  getApiBase,
  getToken,
  handleUnauthorized,
  pluginRpc,
  resolveApiUrl,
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
import type {
  ConsoleEndpointPhase,
  ConsoleLoginFlow,
  ConsoleLoginTask,
} from '@zhin.js/console';
import type { ConsoleStatus, WorkbenchStatusTone } from '@zhin.js/ui';
import type { IpadWechatDeviceAccountSummary } from '../../src/console.js';

export interface WorkbenchI18n {
  readonly locale: ConsoleLocale;
  readonly t: IntlTranslator;
}

let translatorFactory: ReturnType<typeof createTranslator> | undefined;

export function createIpadWechatTranslator(locale: ConsoleLocale): WorkbenchI18n {
  translatorFactory ??= createTranslator(buildKitLocaleCatalog(IPAD_WECHAT_DICTIONARY));
  const t = translatorFactory(locale);
  return { locale: t.locale, t };
}

export const IPAD_WECHAT_ADAPTER_KEY = 'ipad-wechat';
export const DEFAULT_QR_TIMEOUT_MS = 600_000;

export const IPAD_WECHAT_DICTIONARY: Readonly<Record<string, string>> = Object.freeze({
  '微信 iPad': 'iPad WeChat',
  '微信 iPad 扫码工作台': 'iPad WeChat QR Workbench',
  '个人微信扫码登录与账号管理': 'Personal WeChat QR login and accounts',
  '添加微信账号': 'Add WeChat Account',
  '立即刷新': 'Refresh',
  '同步中…': 'Syncing…',
  '查看待扫码 ({0})': 'Pending QR ({0})',
  '有待扫码或验证 ({0})': 'Pending QR / Verify ({0})',
  '{0} 个微信号在线': '{0} Online',
  '{0} 个实例待上线': '{0} Pending Online',
  '等待接入微信号': 'Awaiting WeChat Account',
  '在线账号': 'Online',
  '待扫码': 'Pending QR',
  '总账号': 'Total Accounts',
  '协议签名': 'Signing',
  '本地签名': 'Local Signing',
  '账号队列': 'Account Queue',
  '新增': 'Add',
  '全部': 'All',
  '在线 ({0})': 'Online ({0})',
  '待扫码 ({0})': 'Pending ({0})',
  '筛选 iPad 微信账号': 'Filter iPad WeChat accounts',
  '搜索账号 ID 或 wxid…': 'Search ID or wxid…',
  '队列尚无 iPad 账号': 'Queue Is Empty',
  '新增微信号后，此处将呈现设备连接灯与启停开关。': 'New WeChat instances will queue here with live pulse indicators and switches.',
  '无匹配账号': 'No Matching Accounts',
  '当前筛选条件下没有账号，可重置筛选查看全部。': 'No accounts match the active filter; reset to view all.',
  '重置筛选': 'Reset Filter',
  '{0} 在线 · {1} 待扫码': '{0} online · {1} pending',
  '定位待扫码': 'Jump to QR',
  '扫码与运行舞台': 'QR Stage & Runtime',
  '接入与防风控指引': 'Onboarding & Anti-Risk Guide',
  '等待接入首个 iPad 微信号': 'Ready for Your First iPad WeChat Account',
  '新增账号后，这里将居中呈现二维码取景框、设备安全验证以及在线状态控制台。': 'Create an account to display the centered QR viewfinder, device verification steps, and live session console here.',
  '创建首个微信账号': 'Create First Account',
  '扫码接入引导与机制说明': 'iPad Protocol QR Onboarding & Device Verification',
  '采用 @wchats/ipad 本地协议栈签发登录态，支持多实例独立 dataDir 隔离。': 'Uses local @wchats/ipad protocol signing with isolated per-instance dataDir directories.',
  '点击顶部「添加微信账号」并填写账号标识后，勾选保存并立即启动以触发扫码。': 'Click "Add WeChat Account", enter a unique ID, and keep auto-start enabled to request a login QR.',
  '用手机微信扫描取景框二维码并在手机确认；如遇新设备安全验证，可使用下方验证链接或二维码完成。': 'Scan the viewfinder QR on mobile WeChat and approve; if device verification triggers, open or scan the verify link.',
  '登录成功后设备密钥将持久化到 <dataDir>/accounts/<instance>，重启后优先自动恢复长连接。': 'Session keys persist under <dataDir>/accounts/<instance>, enabling automatic reconnect on restart.',
  '本地签名与防风控注意事项': 'Local Signing & Anti-Risk Practices',
  '保持设备指纹、存储目录与网络环境稳定可大幅降低二次扫码或风控概率。': 'Stable device directories and consistent network routes reduce re-scan and risk challenges.',
  '切勿让两个进程共享同一个 dataDir，否则 SDK 本地设备状态锁与长连接会发生冲突。': 'Never share one dataDir between two processes; SDK device state locks and sessions will conflict.',
  '触发新设备安全验证时，建议在手机端当前常用网络下打开验证链接，切勿向他人转发验证链接。': 'Complete device verification on a trusted network and never share the one-time verification URL.',
  '如需在局域网或公网手机打开设备验证页，可在配置抽屉展开设置 verification.publicOrigin 与 TLS 证书。': 'For remote phone verification, configure verification.publicOrigin and TLS cert/key inside the drawer.',
  '修改账号 ID 将执行「替换账号」，系统会重建实例目录而不沿用旧微信号的登录态。': 'Renaming an account ID triggers an atomic replace without carrying over old device login state.',
  '微信 ID (wxid)': 'WeChat ID (wxid)',
  '未绑定 (扫码后写入)': 'Unbound (written after scan)',
  '设备链路': 'Device Transport',
  'SDK 目录': 'SDK State Dir',
  '命令前缀': 'Command Prefix',
  '登录阶段': 'Login Phase',
  '继承全局默认': 'Inherit global default',
  '无前缀（空）': 'No prefix (empty)',
  '在线': 'Online',
  '启动中': 'Starting',
  '重连中': 'Reconnecting',
  '自动重试中': 'Retrying',
  '登录失败': 'Failed',
  '已停用': 'Stopped',
  '等待登录': 'Pending',
  '启动并扫码': 'Start & Scan QR',
  '重新扫码': 'Refresh QR',
  '重新生成中…': 'Refreshing QR…',
  '取消扫码': 'Cancel QR',
  '停止账号': 'Stop',
  '启动账号': 'Start',
  '进入对话': 'Open Chat',
  '连通测试': 'Probe Connection',
  '探测中…': 'Probing…',
  '编辑配置': 'Edit Config',
  '删除': 'Delete',
  '已扫码，请在手机确认': 'Scanned, confirm on phone',
  '正在验证登录': 'Verifying login',
  '需要设备安全验证': 'Device verification required',
  '等待扫码登录': 'Waiting for QR scan',
  '二维码已过期': 'QR code expired',
  '剩余有效期': 'Expires in',
  '打开手机微信扫描下方二维码，并在手机端确认登录': 'Scan the QR code inside the frame with mobile WeChat and tap Confirm',
  '复制验证链接': 'Copy verification link',
  '已复制': 'Copied',
  '打开验证页': 'Open verification page',
  '在线身份与设备链路': 'Online Identity & Device Transport',
  '已连接在线': 'Connected',
  '微信设备已完成登录，可直接进入会话或随时发起连通探测': 'WeChat session is active; open chat or run a connectivity probe anytime.',
  '尚未生成二维码': 'QR Viewfinder Standby',
  '点击「启动并扫码」启动账号，等待 SDK 下发登录二维码或自动恢复在线会话': 'Start the account to restore an existing session or issue a fresh login QR code.',
  '触发登录后将在此显示实时二维码': 'Live QR code appears here once triggered',
  '准备就绪 · 等待启动或重连': 'Ready · Waiting for start or reconnect',
  '重试次数 {0}': 'Attempt {0}',
  '新增微信 iPad 账号': 'Add iPad WeChat Account',
  '编辑微信 iPad 账号': 'Edit iPad WeChat Account',
  '保存后立即启动并生成二维码': 'Start immediately after saving to show QR code',
  '高阶协议与设备验证配置': 'Advanced protocol & device verification',
  '保存更改': 'Save Changes',
  '确认替换并保存': 'Confirm Replace',
  '保存并启动': 'Save & Start',
  '创建账号': 'Create Account',
  '取消': 'Cancel',
  '账号 ID': 'Account ID',
  '账号 ID 不能为空': 'Account ID is required',
  '账号 ID 仅支持字母、数字、点(.)、下划线(_)或连字符(-)': 'Account ID may contain only letters, numbers, ".", "_", or "-"',
  '检测到修改了账号 ID：保存将执行「替换账号」（不会继承原微信号会话与登录态）': 'Account ID changed: saving will replace this account without carrying over previous session state',
  '确认删除账号': 'Delete Account',
  '确定删除账号「{0}」？已保存的登录目录不会自动删磁盘，但实例会从运行时移除。': 'Remove account "{0}" from runtime configuration?',
  '确认迁移旧配置账号': 'Confirm Legacy Config Migration',
  '首次在 Console 写操作需要把 zhin.config.yml 中的历史账号迁移到持久化账号目录；原身份与会话历史会保留。': 'First runtime write migrates YAML-defined accounts into the persistent directory while preserving identities and history.',
  '确认迁移并继续': 'Confirm Migration',
  '加载账号工作台失败': 'Failed to load workbench status',
  '操作失败，请重试': 'Operation failed, please try again',
  '检测到配置文件与持久化目录存在 {0} 项差异': 'Detected {0} config drift item(s) vs persistent store',
  '配置路径：{0}': 'Config path: {0}',
  '仅在配置文件中存在': 'Only in zhin.config.yml',
  '仅在运行目录中存在': 'Only in runtime store',
  '字段差异：{0}': 'Changed fields: {0}',
  '导入运行目录': 'Import to Store',
  '写回配置文件': 'Write back to config',
  '全部写回配置文件 ({0})': 'Writeback All ({0})',
  '写回成功': 'Written back to config',
  '首次使用请确认迁移 YAML 账号清单': 'Confirm migration of YAML accounts before editing',
  '确认迁移': 'Migrate Accounts',
  '正在加载账号与二维码状态…': 'Loading accounts and QR login state…',
  '权限不足或仅只读查看：无法修改账号配置': 'Read-only view: account mutations require write permission or persistent runtime store',
  '协议服务 / SDK 目录': 'SDK State Directory',
  '默认 data/ipad-wechat；每个账号隔离在 <dataDir>/accounts/<instance>': 'Defaults to data/ipad-wechat; each account is isolated under <dataDir>/accounts/<instance>',
  '可选：配置命令前缀（如 #、/），留空继承全局默认；编辑时清空可设为无前缀': 'Optional command prefix (e.g. # or /). Leave blank when creating to inherit defaults; clear in edit to disable prefix.',
  '数字字段须填写有效数值': 'Numeric field requires a valid number',
  '通道正常': 'Healthy',
  '连接检测失败': 'Probe failed',
  '已取消当前扫码登录': 'QR login cancelled',
  '最近异常': 'Last error',
});

export interface IpadWechatRuntimeStatus extends AdapterConsoleStatus {
  readonly deviceAccounts?: Readonly<Record<string, IpadWechatDeviceAccountSummary>>;
}

export interface IpadWechatAccountView {
  readonly id: string;
  readonly instanceId?: string;
  readonly configuredValues: Readonly<Record<string, string>>;
  readonly running: boolean;
  readonly online: boolean;
  readonly phase: ConsoleEndpointPhase;
  readonly transportState?: string;
  readonly transportLabel?: string;
  readonly wxid?: string;
  readonly nickname?: string;
  readonly commandPrefix?: string;
  readonly dataDir?: string;
  readonly startAttempt: number;
  readonly nextRetryAt?: number;
  readonly lastErrorMessage?: string;
  readonly loginStepTitle?: string;
  readonly flow?: ConsoleLoginFlow;
  readonly qrChallenge?: {
    readonly qrImage: string;
    readonly title: string;
    readonly detail?: string;
    readonly phase?: 'waiting' | 'scanned' | 'verifying' | 'expired';
    readonly expiresAt?: number;
    readonly taskId?: string;
  };
  readonly verifyChallenge?: {
    readonly title: string;
    readonly shortHelp?: string;
    readonly warning?: string;
    readonly steps: readonly string[];
    readonly linkUrl?: string;
    readonly linkLabel?: string;
    readonly taskId?: string;
  };
}

export interface IpadWechatDriftEntry {
  readonly id: string;
  readonly kind: 'missing_in_directory' | 'missing_in_config' | 'changed';
  readonly fields?: readonly string[];
}

export interface IpadWechatDriftInfo {
  readonly inSync: boolean;
  readonly hasDrift: boolean;
  readonly configPath?: string;
  readonly canImport: boolean;
  readonly canWriteback: boolean;
  readonly entries: readonly IpadWechatDriftEntry[];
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

export async function callPluginRpc<T = unknown>(
  pluginId: string,
  method: string,
  payload?: Readonly<Record<string, unknown>>,
): Promise<T> {
  return pluginRpc<T>(pluginId, method, payload);
}

export async function resolveIpadWechatPluginId(explicitPluginId?: string): Promise<string> {
  const syncFallback = resolveSyncPluginId(explicitPluginId);
  const resolved = await resolvePluginId({
    ...(explicitPluginId ? { pluginId: explicitPluginId } : {}),
    adapter: IPAD_WECHAT_ADAPTER_KEY,
    fallback: syncFallback || IPAD_WECHAT_ADAPTER_KEY,
  });
  return resolved || syncFallback || IPAD_WECHAT_ADAPTER_KEY;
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

export function normalizeStatus(raw: unknown): IpadWechatRuntimeStatus {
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
        adapterId: String(runtimeRaw.adapterId ?? IPAD_WECHAT_ADAPTER_KEY),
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

  const deviceAccountsRaw = r.deviceAccounts ? asRecord(r.deviceAccounts) : undefined;
  const deviceAccounts: Record<string, IpadWechatDeviceAccountSummary> = {};
  if (deviceAccountsRaw) {
    for (const [key, item] of Object.entries(deviceAccountsRaw)) {
      const rec = asRecord(item);
      deviceAccounts[key] = {
        ...(typeof rec.wxid === 'string' && rec.wxid ? { wxid: rec.wxid } : {}),
        transportState: typeof rec.transportState === 'string' ? rec.transportState : 'unknown',
      };
    }
  }

  return {
    adapterKey: typeof r.adapterKey === 'string' && r.adapterKey ? r.adapterKey : IPAD_WECHAT_ADAPTER_KEY,
    displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : '微信 iPad',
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
    ...(Object.keys(deviceAccounts).length > 0 ? { deviceAccounts } : {}),
  };
}

export function normalizeEndpointSummaries(raw: unknown): readonly ConsoleEndpointSummary[] {
  const r = asRecord(raw);
  if (!Array.isArray(r.endpoints)) return [];
  return (r.endpoints as ConsoleEndpointSummary[]).filter(
    (item) => item && typeof item === 'object' && item.adapter === IPAD_WECHAT_ADAPTER_KEY,
  );
}

export function normalizeFlows(raw: unknown): readonly ConsoleLoginFlow[] {
  const r = asRecord(raw);
  if (!Array.isArray(r.flows)) return [];
  return (r.flows as ConsoleLoginFlow[]).filter(
    (flow) => flow && typeof flow === 'object' && flow.adapter === IPAD_WECHAT_ADAPTER_KEY,
  );
}

export function normalizeTasks(raw: unknown): readonly ConsoleLoginTask[] {
  const r = asRecord(raw);
  if (!Array.isArray(r.tasks)) return [];
  return (r.tasks as ConsoleLoginTask[]).filter(
    (task) => task && typeof task === 'object' && task.adapter === IPAD_WECHAT_ADAPTER_KEY,
  );
}

const DRIFT_KINDS: ReadonlySet<IpadWechatDriftEntry['kind']> = new Set([
  'missing_in_directory',
  'missing_in_config',
  'changed',
]);

export function normalizeDrift(raw: unknown): IpadWechatDriftInfo {
  const r = asRecord(raw);
  const rawEntries = Array.isArray(r.entries) ? r.entries : [];
  const entries: IpadWechatDriftEntry[] = [];
  for (const item of rawEntries) {
    const entry = asRecord(item);
    if (typeof entry.id !== 'string' || !entry.id) continue;
    const rawKind = typeof entry.kind === 'string' ? entry.kind : typeof entry.state === 'string' ? entry.state : '';
    const kind: IpadWechatDriftEntry['kind'] = DRIFT_KINDS.has(rawKind as IpadWechatDriftEntry['kind'])
      ? (rawKind as IpadWechatDriftEntry['kind'])
      : 'changed';
    const fields = Array.isArray(entry.fields)
      ? entry.fields.filter((f): f is string => typeof f === 'string')
      : undefined;
    entries.push({
      id: entry.id,
      kind,
      ...(fields?.length ? { fields } : {}),
    });
  }
  const hasDrift = r.inSync === false || r.hasDrift === true || entries.length > 0;
  return {
    inSync: !hasDrift,
    hasDrift,
    ...(typeof r.configPath === 'string' && r.configPath ? { configPath: r.configPath } : {}),
    canImport: r.canImport === true,
    canWriteback: r.canWriteback === true,
    entries,
  };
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

function endpointSummaryKey(ep: ConsoleEndpointSummary): string {
  return ep.endpoint?.id || ep.name;
}

export function buildAccountViews(
  status: IpadWechatRuntimeStatus,
  summaries: readonly ConsoleEndpointSummary[],
  flows: readonly ConsoleLoginFlow[],
  tasks: readonly ConsoleLoginTask[],
): readonly IpadWechatAccountView[] {
  const safeStatus = status && typeof status === 'object' ? status : normalizeStatus({});
  const safeSummaries = Array.isArray(summaries) ? summaries : [];
  const safeFlows = Array.isArray(flows) ? flows : [];
  const safeTasks = Array.isArray(tasks) ? tasks : [];

  const configuredMap = new Map<string, AdapterConsoleConfiguredEndpoint>();
  for (const cfg of safeStatus.configured ?? []) {
    configuredMap.set(cfg.id, cfg);
  }
  const runtimeEndpointMap = new Map<string, RuntimeEndpointMetadata>();
  for (const rt of (safeStatus.runtime?.endpoints ?? []) as readonly RuntimeEndpointMetadata[]) {
    runtimeEndpointMap.set(rt.endpointId, rt);
  }
  const runningSet = new Set((safeStatus.running ?? []).map((item) => item.id));
  const summaryMap = new Map<string, ConsoleEndpointSummary>();
  for (const ep of safeSummaries) {
    summaryMap.set(endpointSummaryKey(ep), ep);
  }
  const flowMap = new Map<string, ConsoleLoginFlow>();
  for (const flow of safeFlows) {
    const prev = flowMap.get(flow.endpointKey);
    if (!prev || flow.revision >= prev.revision) flowMap.set(flow.endpointKey, flow);
  }
  const qrTaskMap = new Map<string, ConsoleLoginTask>();
  for (const task of safeTasks) {
    if (!qrTaskMap.has(task.endpointKey)) qrTaskMap.set(task.endpointKey, task);
  }

  const allIds = new Set<string>([
    ...configuredMap.keys(),
    ...runtimeEndpointMap.keys(),
    ...runningSet,
    ...summaryMap.keys(),
  ]);

  const accounts: IpadWechatAccountView[] = [];
  for (const id of allIds) {
    const cfg = configuredMap.get(id);
    const rt = runtimeEndpointMap.get(id);
    const summary = summaryMap.get(id);
    const flow = flowMap.get(id);
    const task = qrTaskMap.get(id);
    const device = safeStatus.deviceAccounts?.[id];
    const configuredValues = cfg?.values ?? {};

    const running = rt?.started ?? summary?.connected ?? runningSet.has(id);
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

    // The Endpoint's own reason (SDK missing, QR expired, verification needed …) beats the generic
    // framework start-failure summary, which only names an error category.
    const loginFailure = !online && flow?.state === 'failed' ? flow.lastOutcome?.message : undefined;
    const activeStep = flow?.steps?.find((step) => step.id === flow.currentStep) ?? flow?.steps?.[flow.steps.length - 1];
    // Only a running flow shows its challenge: a failed / cancelled flow's last QR is stale and
    // would keep the account looking "pending login" (and the page on its fast poll).
    const challengeStep = flow && flow.state !== 'active'
      ? undefined
      : [...(flow?.steps ?? [])].reverse().find((step) => step.challenge !== undefined);
    const activeChallenge = challengeStep?.challenge;

    let qrChallenge: IpadWechatAccountView['qrChallenge'];
    const taskPayload = task ? asRecord(task.payload) : undefined;
    const taskChallenge = taskPayload?.challenge ? asRecord(taskChallengeRaw(taskPayload.challenge)) : undefined;
    const challengeMedia = activeChallenge?.media ?? (taskChallenge?.media ? asRecord(taskChallenge.media) : undefined);
    const qrImage =
      typeof challengeMedia?.qrImage === 'string'
        ? challengeMedia.qrImage
        : typeof taskPayload?.qrImage === 'string'
          ? taskPayload.qrImage
          : typeof taskPayload?.url === 'string' && taskPayload.url.startsWith('data:image/')
            ? taskPayload.url
            : undefined;

    if (qrImage) {
      const expiresAt =
        typeof activeChallenge?.expiresAt === 'number'
          ? activeChallenge.expiresAt
          : typeof challengeMedia?.expiresAt === 'number'
            ? challengeMedia.expiresAt
            : typeof task?.expiresAt === 'number'
              ? task.expiresAt
              : (flow?.startedAt ?? task?.createdAt ?? Date.now()) + DEFAULT_QR_TIMEOUT_MS;

      const stepKind = activeStep?.kind;
      const qrPhase: 'waiting' | 'scanned' | 'verifying' | 'expired' =
        Date.now() > expiresAt
          ? 'expired'
          : stepKind === 'verifying'
            ? 'verifying'
            : activeStep?.title?.includes('已扫码')
              ? 'scanned'
              : 'waiting';

      qrChallenge = {
        qrImage,
        title: activeChallenge?.title || '微信扫码登录',
        ...(activeStep?.title ? { detail: activeStep.title } : {}),
        phase: qrPhase,
        expiresAt,
        ...(challengeStep?.taskId ?? task?.id ? { taskId: challengeStep?.taskId ?? task?.id } : {}),
      };
    }

    let verifyChallenge: IpadWechatAccountView['verifyChallenge'];
    if (activeChallenge?.kind === 'link_verify') {
      const linkBlock = activeChallenge.blocks?.find((b) => b.kind === 'link');
      const steps = (activeChallenge.help?.steps ?? []).map((step) =>
        typeof step === 'string' ? step : step.text,
      );
      verifyChallenge = {
        title: activeChallenge.title,
        ...(activeChallenge.help?.short ? { shortHelp: activeChallenge.help.short } : {}),
        ...(activeChallenge.help?.warning ? { warning: activeChallenge.help.warning } : {}),
        steps,
        ...(linkBlock && 'url' in linkBlock ? { linkUrl: linkBlock.url, linkLabel: linkBlock.label } : {}),
        ...(challengeStep?.taskId ?? task?.id ? { taskId: challengeStep?.taskId ?? task?.id } : {}),
      };
    }

    accounts.push({
      id,
      ...(cfg?.instanceId ?? rt?.instanceId ? { instanceId: cfg?.instanceId ?? rt?.instanceId } : {}),
      configuredValues,
      running,
      online,
      phase,
      ...(device?.transportState ?? summary?.transportState
        ? { transportState: device?.transportState ?? summary?.transportState }
        : {}),
      ...(summary?.transportLabel ? { transportLabel: summary.transportLabel } : {}),
      ...(device?.wxid ? { wxid: device.wxid } : {}),
      ...(summary?.nickname ? { nickname: summary.nickname } : {}),
      ...(Object.hasOwn(configuredValues, 'commandPrefix')
        ? { commandPrefix: configuredValues.commandPrefix }
        : {}),
      ...(configuredValues.dataDir ? { dataDir: configuredValues.dataDir } : {}),
      startAttempt: rt?.startAttempt ?? summary?.startAttempt ?? 0,
      ...(rt?.nextRetryAt ?? summary?.nextRetryAt ? { nextRetryAt: rt?.nextRetryAt ?? summary?.nextRetryAt } : {}),
      ...(loginFailure || summary?.lastError?.message || rt?.startFailure?.message
        ? { lastErrorMessage: loginFailure || summary?.lastError?.message || rt?.startFailure?.message }
        : {}),
      ...(activeStep?.title || summary?.loginStep?.title
        ? { loginStepTitle: activeStep?.title || summary?.loginStep?.title }
        : {}),
      ...(flow ? { flow } : {}),
      ...(qrChallenge ? { qrChallenge } : {}),
      ...(verifyChallenge ? { verifyChallenge } : {}),
    });
  }

  return accounts;
}

function taskChallengeRaw(value: unknown): unknown {
  return value;
}

export function isAccountPendingLogin(account: IpadWechatAccountView): boolean {
  return !account.online && (
    Boolean(account.qrChallenge)
    || Boolean(account.verifyChallenge)
    || account.phase === 'awaiting_assist'
    || account.phase === 'starting'
  );
}

export function sortAccountsForRail(
  accounts: readonly IpadWechatAccountView[],
): readonly IpadWechatAccountView[] {
  return [...accounts].sort((a, b) => {
    const aPending = isAccountPendingLogin(a) ? 1 : 0;
    const bPending = isAccountPendingLogin(b) ? 1 : 0;
    if (aPending !== bPending) return bPending - aPending;
    const aOnline = a.online ? 1 : 0;
    const bOnline = b.online ? 1 : 0;
    if (aOnline !== bOnline) return bOnline - aOnline;
    return 0;
  });
}

export function accountStatusMeta(
  account: IpadWechatAccountView,
  i18n: WorkbenchI18n,
): {
  readonly kind: ConsoleStatus;
  readonly railTone: WorkbenchStatusTone;
  readonly pulse: boolean;
  readonly label: string;
} {
  const { t } = i18n;
  if (account.online) {
    return { kind: 'ok', railTone: 'online', pulse: true, label: t('在线') };
  }
  if (account.phase === 'awaiting_assist' || account.qrChallenge || account.verifyChallenge) {
    return { kind: 'progress', railTone: 'warning', pulse: true, label: t('待扫码') };
  }
  if (account.phase === 'starting') {
    return { kind: 'progress', railTone: 'warning', pulse: true, label: t('启动中') };
  }
  if (account.phase === 'reconnecting') {
    return { kind: 'warn', railTone: 'warning', pulse: true, label: t('重连中') };
  }
  if (account.phase === 'retrying') {
    return { kind: 'warn', railTone: 'warning', pulse: true, label: t('自动重试中') };
  }
  if (account.phase === 'failed') {
    return { kind: 'danger', railTone: 'danger', pulse: false, label: t('登录失败') };
  }
  if (account.running) {
    return { kind: 'progress', railTone: 'warning', pulse: true, label: t('等待登录') };
  }
  return { kind: 'neutral', railTone: 'idle', pulse: false, label: t('已停用') };
}

export function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function accountChatHref(endpointId: string): string {
  return `/scope/${IPAD_WECHAT_ADAPTER_KEY}/${encodeURIComponent(endpointId)}`;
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
