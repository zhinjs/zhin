import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };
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
  KIT_MESSAGES,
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

const translatorFactory = createTranslator({ 'zh-CN': { ...KIT_MESSAGES['zh-CN'], ...localeZhCN }, en: { ...KIT_MESSAGES.en, ...localeEn } });

export function createIpadWechatTranslator(locale: ConsoleLocale): WorkbenchI18n {
  const t = translatorFactory(locale);
  return { locale: t.locale, t };
}

export const IPAD_WECHAT_ADAPTER_KEY = 'ipad-wechat';
export const DEFAULT_QR_TIMEOUT_MS = 600_000;

export const IPAD_WECHAT_DICTIONARY: Readonly<Record<string, string>> = localeEn;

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
  readonly kind: 'config_only' | 'snapshot_only' | 'changed';
  /** Saved enabled intent; absent for an account that is only in the file. */
  readonly desiredEnabled?: boolean;
  /** Paths of the differing fields (`changed`); the Host never sends values. */
  readonly fields?: readonly string[];
}

export interface IpadWechatDriftInfo {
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
  'config_only',
  'snapshot_only',
  'changed',
]);

export function normalizeDrift(raw: unknown): IpadWechatDriftInfo {
  const r = asRecord(raw);
  const rawEntries = Array.isArray(r.entries) ? r.entries : [];
  const entries: IpadWechatDriftEntry[] = [];
  for (const item of rawEntries) {
    const entry = asRecord(item);
    if (typeof entry.id !== 'string' || !entry.id) continue;
    const kind = entry.kind as IpadWechatDriftEntry['kind'];
    if (!DRIFT_KINDS.has(kind)) continue;
    // Added in the Console and never in the file: runs as intended, not a difference.
    if (kind === 'snapshot_only' && entry.origin === 'console') continue;
    const fields = Array.isArray(entry.fields)
      ? entry.fields.map((field) => asRecord(field).path).filter((path): path is string => typeof path === 'string' && path !== '')
      : undefined;
    entries.push({
      id: entry.id,
      kind,
      ...(typeof entry.desiredEnabled === 'boolean' ? { desiredEnabled: entry.desiredEnabled } : {}),
      ...(fields?.length ? { fields } : {}),
    });
  }
  return {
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
