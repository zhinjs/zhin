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
import type {
  ConsoleEndpointPhase,
  ConsoleLoginFlow,
  ConsoleLoginTask,
} from '@zhin.js/console-protocol';
import type { IpadWechatDeviceAccountSummary } from '../../src/console.js';

export const IPAD_WECHAT_ADAPTER_KEY = 'ipad-wechat';
export const DEFAULT_QR_TIMEOUT_MS = 600_000;

export const IPAD_WECHAT_DICTIONARY: Readonly<Record<string, string>> = Object.freeze({
  '微信 iPad': 'iPad WeChat',
  '微信 iPad 工作台': 'iPad WeChat Workbench',
  '通过 @wchats/ipad 本地签名接入个人微信：扫码登录、设备验证与账号管理': 'Connect personal WeChat via @wchats/ipad local signing: QR login, device verification, and account management',
  '添加微信账号': 'Add WeChat Account',
  '扫码登录工作台': 'QR Login Workbench',
  '扫描二维码完成个人微信登录；二维码过期后可一键重新获取': 'Scan the QR code with mobile WeChat to sign in; refresh in one click when expired',
  '微信扫码登录': 'WeChat QR Login',
  '已登录微信号': 'Signed-in Accounts',
  '在线账号': 'Online',
  '待扫码 / 验证': 'Pending Login',
  '协议与签名': 'Protocol & Signing',
  '本地签名': 'Local Signing',
  '已配置账号': 'Configured Accounts',
  '账号列表': 'Account List',
  '当前暂无微信 iPad 账号，请先添加一个账号并扫码登录': 'No iPad WeChat accounts yet. Add an account to generate a login QR code.',
  '暂无待扫码的微信账号': 'No WeChat account waiting for QR login',
  '请先添加一个微信 iPad 账号并启动，随后可在此处扫码完成登录': 'Add and start an iPad WeChat account first to scan the login QR code here',
  '新增并扫码': 'Add & Scan QR',
  '账号 ID': 'Account ID',
  '微信 ID (wxid)': 'WeChat ID (wxid)',
  '未绑定 (扫码后写入)': 'Unbound (available after scan)',
  '在线状态': 'Online Status',
  '设备链路': 'Device Transport',
  'SDK 目录': 'SDK State Dir',
  '命令前缀': 'Command Prefix',
  '继承全局默认': 'Inherit global default',
  '无前缀（空）': 'No prefix (empty)',
  '在线': 'Online',
  '待扫码': 'Awaiting Scan',
  '启动中': 'Starting',
  '重连中': 'Reconnecting',
  '自动重试中': 'Retrying',
  '登录失败': 'Failed',
  '已停用': 'Stopped',
  '已断开': 'Offline',
  '等待登录': 'Pending',
  '启动并扫码': 'Start & Scan QR',
  '重新扫码': 'Refresh QR',
  '重新生成中…': 'Refreshing QR…',
  '停止账号': 'Stop',
  '启动账号': 'Start',
  '进入对话': 'Open Chat',
  '测试连接': 'Test Connection',
  '编辑配置': 'Edit',
  '替换账号': 'Replace',
  '删除': 'Delete',
  '已扫码，请在手机确认': 'Scanned, confirm on phone',
  '正在验证登录': 'Verifying login',
  '需要设备安全验证': 'Device verification required',
  '等待扫码登录': 'Waiting for QR scan',
  '二维码已过期': 'QR code expired',
  '剩余有效期': 'Expires in',
  '查看实时扫码状态或选择账号生成二维码': 'Inspect live QR status or pick an account to sign in',
  '打开手机微信扫描下方二维码，并在手机端确认登录': 'Scan the QR code below with mobile WeChat and tap Confirm on your phone',
  '复制验证链接': 'Copy verification link',
  '已复制': 'Copied',
  '打开验证页': 'Open verification page',
  '当前账号已在线': 'Account is online',
  '微信设备已完成登录，可直接进入会话测试消息收发': 'WeChat session is active and ready to send or receive messages',
  '尚未生成二维码': 'No active QR code yet',
  '点击「启动并扫码」启动账号，或等待 SDK 生成登录二维码': 'Click "Start & Scan QR" to launch the SDK and generate a QR code',
  '新增微信 iPad 账号': 'Add iPad WeChat Account',
  '编辑微信 iPad 账号': 'Edit iPad WeChat Account',
  '保存后立即启动并生成二维码': 'Start immediately after saving to show QR code',
  '高阶协议与设备验证配置': 'Advanced protocol & device verification',
  '保存更改': 'Save Changes',
  '确认替换并保存': 'Confirm Replace',
  '保存并启动': 'Save & Start',
  '创建账号': 'Create Account',
  '取消': 'Cancel',
  '账号 ID 不能为空': 'Account ID is required',
  '账号 ID 仅支持字母、数字、点(.)、下划线(_)或连字符(-)': 'Account ID may contain only letters, numbers, ".", "_", or "-"',
  '检测到修改了账号 ID：保存将执行「替换账号」（不会继承原微信号会话与登录态）': 'Account ID changed: saving will replace this account without carrying over previous session state',
  '确认删除账号': 'Delete Account',
  '确定删除账号「{0}」？已保存的登录目录不会自动删磁盘，但实例会从运行时移除。': 'Remove account "{0}" from runtime configuration?',
  '确认迁移旧配置账号': 'Confirm Legacy Config Migration',
  '首次在 Console 写操作需要把 zhin.config.yml 中的历史账号迁移到持久化账号目录；原身份与会话历史会保留。': 'First runtime write migrates YAML-defined accounts into the persistent directory while preserving identities and history.',
  '确认迁移并继续': 'Confirm Migration',
  '连接测试结果': 'Connection Test Result',
  '关闭': 'Close',
  '加载账号工作台失败': 'Failed to load workbench status',
  '操作失败，请重试': 'Operation failed, please try again',
  '配置同步差异': 'Configuration Sync Drift',
  '发现运行时账号与 zhin.config.yml 不一致，可按需导入或写回': 'Runtime accounts differ from zhin.config.yml',
  '写回配置文件': 'Write back to config',
  '写回成功': 'Written back to config',
  '从配置导入': 'Import from config',
  '首次使用请确认迁移 YAML 账号清单': 'Confirm migration of YAML accounts before editing',
  '确认迁移': 'Migrate Accounts',
  '加载微信 iPad 工作台…': 'Loading iPad WeChat workbench…',
  '正在加载账号与二维码状态…': 'Loading accounts and QR login state…',
  '权限不足或仅只读查看：无法修改账号配置': 'Read-only view: account mutations require write permission or persistent runtime store',
  '协议服务 / SDK 目录': 'SDK State Directory',
  '默认 data/ipad-wechat；每个账号隔离在 <dataDir>/accounts/<instance>': 'Defaults to data/ipad-wechat; each account is isolated under <dataDir>/accounts/<instance>',
  '可选：配置命令前缀（如 #、/），留空继承全局默认；编辑时清空可设为无前缀': 'Optional command prefix (e.g. # or /). Leave blank when creating to inherit defaults; clear in edit to disable prefix.',
  '数字字段须填写有效数值': 'Numeric field requires a valid number',
  '已登录，wxid：{0}': 'Signed in, wxid: {0}',
  '选择扫码账号': 'Select account for QR login',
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
  };
}

export interface IpadWechatDriftEntry {
  readonly id: string;
  readonly state: string;
}

export interface IpadWechatDriftInfo {
  readonly hasDrift: boolean;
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

export function normalizeDrift(raw: unknown): IpadWechatDriftInfo {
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
  const configuredMap = new Map<string, AdapterConsoleConfiguredEndpoint>();
  for (const cfg of status.configured ?? []) {
    configuredMap.set(cfg.id, cfg);
  }
  const runtimeEndpointMap = new Map<string, RuntimeEndpointMetadata>();
  for (const rt of (status.runtime?.endpoints ?? []) as readonly RuntimeEndpointMetadata[]) {
    runtimeEndpointMap.set(rt.endpointId, rt);
  }
  const runningSet = new Set((status.running ?? []).map((item) => item.id));
  const summaryMap = new Map<string, ConsoleEndpointSummary>();
  for (const ep of summaries) {
    summaryMap.set(endpointSummaryKey(ep), ep);
  }
  const flowMap = new Map<string, ConsoleLoginFlow>();
  for (const flow of flows) {
    flowMap.set(flow.endpointKey, flow);
  }
  const qrTaskMap = new Map<string, ConsoleLoginTask>();
  for (const task of tasks) {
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
    const device = status.deviceAccounts?.[id];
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

    const activeStep = flow?.steps?.find((step) => step.id === flow.currentStep) ?? flow?.steps?.[flow.steps.length - 1];
    const challengeStep = [...(flow?.steps ?? [])]
      .reverse()
      .find((step) => step.challenge !== undefined);
    const activeChallenge = challengeStep?.challenge;

    let qrChallenge: IpadWechatAccountView['qrChallenge'];
    const taskPayload = task ? asRecord(task.payload) : undefined;
    const taskChallenge = taskPayload?.challenge ? asRecord(taskPayload.challenge) : undefined;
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
      ...(summary?.lastError?.message || rt?.startFailure?.message
        ? { lastErrorMessage: summary?.lastError?.message || rt?.startFailure?.message }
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

export function errorText(error: unknown, i18n: PluginUiText): string {
  if (error instanceof PluginRpcError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return i18n.t('操作失败，请重试');
}

export type ConnectionTestResult = AdapterConsoleConnectionTest;
