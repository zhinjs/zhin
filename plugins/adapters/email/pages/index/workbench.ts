import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };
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
  KIT_MESSAGES,
  createTranslator,
  type IntlTranslator,
} from '@zhin.js/client';
import type { ConsoleEndpointPhase } from '@zhin.js/console';
import type { EmailEndpointConfig } from '../../src/protocol.js';
import type { EmailSdkLogLevel } from '../../src/sdk-logger.js';

export const EMAIL_ADAPTER_KEY = 'email';
export const DEFAULT_CHECK_INTERVAL_MS = 60_000;
export const DEFAULT_RECONNECT_INTERVAL_MS = 5_000;
export const DEFAULT_MAILBOX = 'INBOX';
export const DEFAULT_DOWNLOAD_PATH = './downloads/email';
export const DEFAULT_MAX_FILE_SIZE_BYTES = 10_485_760;

export const EMAIL_LOG_LEVEL_VALUES: readonly EmailSdkLogLevel[] = Object.freeze([
  'off',
  'error',
  'warn',
  'info',
  'debug',
]);

export type EmailEndpointConfigShape = EmailEndpointConfig;

export interface EmailProviderPreset {
  readonly id: 'gmail' | 'outlook' | 'qq' | '163' | 'feishu';
  readonly label: string;
  readonly labelEn: string;
  readonly smtpHost: string;
  readonly smtpPort: number;
  readonly smtpSecure: boolean;
  readonly imapHost: string;
  readonly imapPort: number;
  readonly imapTls: boolean;
  readonly authNote: string;
  readonly authNoteEn: string;
}

export const EMAIL_PROVIDER_PRESETS: readonly EmailProviderPreset[] = Object.freeze([
  {
    id: 'gmail',
    label: 'Gmail',
    labelEn: 'Gmail',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapTls: true,
    authNote: '需先为 Google 账号开启「两步验证」，并在安全设置 -> 应用专用密码中生成 16 位应用密码（勿填 Google 登录密码），同时在 Gmail 设置启用 IMAP。',
    authNoteEn: 'Enable 2-Step Verification on your Google Account, create a 16-character App Password under Security (do not use your main password), and enable IMAP in Gmail settings.',
  },
  {
    id: 'outlook',
    label: 'Outlook',
    labelEn: 'Outlook / Microsoft 365',
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    smtpSecure: false,
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    imapTls: true,
    authNote: 'SMTP 使用 587 端口（STARTTLS，关闭直接 SSL/TLS），IMAP 使用 993 TLS；请确认账号已启用 SMTP AUTH 与 IMAP，开启双重验证时请填写应用密码。',
    authNoteEn: 'SMTP uses port 587 (STARTTLS, smtp.secure=false) and IMAP uses port 993 (TLS=true). Ensure SMTP AUTH and IMAP are enabled and use an App Password if MFA is active.',
  },
  {
    id: 'qq',
    label: 'QQ 邮箱',
    labelEn: 'QQ Mail',
    smtpHost: 'smtp.qq.com',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.qq.com',
    imapPort: 993,
    imapTls: true,
    authNote: '登录 QQ 邮箱网页版 -> 设置 -> 账户，开启「IMAP/SMTP 服务」并按短信验证指引生成 16 位客户端授权码（填入密码框，勿填 QQ 登录密码）。',
    authNoteEn: 'Open QQ Mail Web -> Settings -> Account, enable IMAP/SMTP service, and generate a 16-character Authorization Code instead of your QQ password.',
  },
  {
    id: '163',
    label: '163 邮箱',
    labelEn: '163 Mail',
    smtpHost: 'smtp.163.com',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.163.com',
    imapPort: 993,
    imapTls: true,
    authNote: '登录网易 163 邮箱网页版 -> 设置 -> POP3/SMTP/IMAP，开启「IMAP/SMTP 服务」并新增客户端授权密码（保存后仅展示一次，填入下方授权码栏）。',
    authNoteEn: 'Open 163 Mail Web -> Settings -> POP3/SMTP/IMAP, enable IMAP/SMTP service, and create a Client Authorization Password for both SMTP and IMAP.',
  },
  {
    id: 'feishu',
    label: '飞书企业邮',
    labelEn: 'Feishu Mail',
    smtpHost: 'smtp.feishu.cn',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.feishu.cn',
    imapPort: 993,
    imapTls: true,
    authNote: '登录飞书邮箱网页端设置 ->「第三方客户端登录」，生成专属客户端应用密码（不要填写飞书登录密码；如无该选项需企业管理员放行 IMAP/SMTP）。',
    authNoteEn: 'Open Feishu Mail Settings -> Third-party Client Login and generate a dedicated App Password (do not use your Feishu password; confirm org admin policy allows IMAP/SMTP).',
  },
]);

export const EMAIL_DICTIONARY: Readonly<Record<string, string>> = localeEn;

export interface EmailAccountView {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId?: string;
  readonly desiredEnabled: boolean;
  readonly configuredValues: Readonly<Record<string, string>>;
  readonly preset?: EmailProviderPreset;
  readonly smtpHost: string;
  readonly smtpPort: string;
  readonly smtpSecure: boolean;
  readonly smtpUser: string;
  readonly smtpServerName: string;
  readonly imapHost: string;
  readonly imapPort: string;
  readonly imapTls: boolean;
  readonly imapUser: string;
  readonly imapServerName: string;
  readonly imapMailbox: string;
  readonly imapCheckInterval: string;
  readonly imapReconnectInterval: string;
  readonly imapMarkSeen: boolean;
  readonly attachmentsEnabled: boolean;
  readonly attachmentsDownloadPath: string;
  readonly attachmentsMaxFileSize: string;
  readonly logLevel: EmailSdkLogLevel;
  readonly commandPrefix?: string;
  readonly smtpPassDisplay?: string;
  readonly imapPassDisplay?: string;
  readonly running: boolean;
  readonly online: boolean;
  readonly phase: ConsoleEndpointPhase;
  readonly transportState?: string;
  readonly transportLabel?: string;
  readonly lastErrorMessage?: string;
}

export interface EmailDriftInfo {
  readonly hasDrift: boolean;
  readonly entries: readonly { readonly id: string; readonly state: string }[];
}

export type EmailDriftKind = 'config_only' | 'snapshot_only' | 'changed';

export interface EmailDriftEntry {
  readonly id: string;
  readonly kind: EmailDriftKind;
  readonly instanceId?: string;
  readonly desiredEnabled?: boolean;
  readonly origin?: string;
  readonly fields: readonly string[];
}

export interface EmailDriftReport {
  readonly authority: 'config' | 'snapshot';
  readonly entries: readonly EmailDriftEntry[];
  readonly canImport: boolean;
  readonly canWriteback: boolean;
  readonly hasDivergence: boolean;
}

export interface EmailProbeFeedback {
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

const translatorFactory = createTranslator({ 'zh-CN': { ...KIT_MESSAGES['zh-CN'], ...localeZhCN }, en: { ...KIT_MESSAGES.en, ...localeEn } });

export function createEmailTranslator(locale: ConsoleLocale): WorkbenchI18n {
  const t = translatorFactory(locale) as IntlTranslator;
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

export async function testEmailEndpointConnection(
  endpointKey: string,
): Promise<AdapterConsoleConnectionTest> {
  return callConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
    adapter: EMAIL_ADAPTER_KEY,
    endpointKey,
  });
}

export async function importEmailEndpoint(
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

export async function writebackEmailEndpoints(
  pluginId: string,
  input: {
    readonly ids: readonly string[];
    readonly expectedGeneration?: number;
  },
): Promise<{ readonly message?: string }> {
  return callPluginRpc<{ readonly message?: string }>(pluginId, 'endpoint-writeback', input);
}

export async function resolveEmailPluginId(explicitPluginId?: string): Promise<string> {
  const syncFallback = resolveSyncPluginId(explicitPluginId);
  const resolved = await resolvePluginId({
    ...(explicitPluginId ? { pluginId: explicitPluginId } : {}),
    adapter: EMAIL_ADAPTER_KEY,
    fallback: syncFallback || EMAIL_ADAPTER_KEY,
  });
  return resolved || syncFallback || EMAIL_ADAPTER_KEY;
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

export function normalizeLogLevel(raw: unknown): EmailSdkLogLevel {
  if (typeof raw === 'string' && EMAIL_LOG_LEVEL_VALUES.includes(raw as EmailSdkLogLevel)) {
    return raw as EmailSdkLogLevel;
  }
  return 'off';
}

export function detectEmailPreset(smtpHost: string, imapHost: string): EmailProviderPreset | undefined {
  const s = smtpHost.trim().toLowerCase();
  const i = imapHost.trim().toLowerCase();
  return EMAIL_PROVIDER_PRESETS.find((preset) => preset.smtpHost === s && preset.imapHost === i)
    ?? EMAIL_PROVIDER_PRESETS.find((preset) => preset.smtpHost === s || preset.imapHost === i);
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
        adapterId: String(runtimeRaw.adapterId ?? EMAIL_ADAPTER_KEY),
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
          : ['id', 'smtp.host', 'smtp.auth.user', 'imap.host', 'imap.user'],
        endpoints: Array.isArray(runtimeRaw.endpoints)
          ? (runtimeRaw.endpoints as RuntimeEndpointMetadata[])
          : [],
      }
    : undefined;

  return {
    adapterKey: typeof r.adapterKey === 'string' && r.adapterKey ? r.adapterKey : EMAIL_ADAPTER_KEY,
    displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : 'Email',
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
    (item) => item && typeof item === 'object' && item.adapter === EMAIL_ADAPTER_KEY,
  );
}

export function normalizeDrift(raw: unknown): EmailDriftInfo {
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

const EMAIL_DRIFT_KINDS = new Set<EmailDriftKind>(['config_only', 'snapshot_only', 'changed']);

export function normalizeDriftReport(raw: unknown): EmailDriftReport {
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
  const entries: EmailDriftEntry[] = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const entry = asRecord(item);
    const id = typeof entry.id === 'string' ? entry.id : '';
    const kindCandidate = typeof entry.kind === 'string' ? entry.kind : entry.state;
    if (!id || typeof kindCandidate !== 'string' || !EMAIL_DRIFT_KINDS.has(kindCandidate as EmailDriftKind)) {
      continue;
    }
    const fields = Array.isArray(entry.fields)
      ? entry.fields
          .map((field) => (field && typeof field === 'object' ? (field as { path?: unknown }).path : undefined))
          .filter((path): path is string => typeof path === 'string' && path.length > 0)
      : [];
    entries.push({
      id,
      kind: kindCandidate as EmailDriftKind,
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

export function logLevelLabel(level: EmailSdkLogLevel, i18n: WorkbenchI18n): string {
  const { t } = i18n;
  if (level === 'error') return t('错误 (error)');
  if (level === 'warn') return t('警告 (warn)');
  if (level === 'info') return t('信息 (info)');
  if (level === 'debug') return t('调试 (debug)');
  return t('关闭 (off，默认)');
}

export function buildAccountViews(
  status: AdapterConsoleStatus,
  summaries: readonly ConsoleEndpointSummary[],
): readonly EmailAccountView[] {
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

  const list: EmailAccountView[] = [];
  for (const id of allIds) {
    const cfg = configuredMap.get(id);
    const rt = runtimeMap.get(id);
    const summary = summaryMap.get(id) ?? (rt?.canonicalId ? summaryMap.get(rt.canonicalId) : undefined);
    const configuredValues = cfg?.values ?? {};

    const smtpHost = configuredValues['smtp.host'] ?? '';
    const imapHost = configuredValues['imap.host'] ?? '';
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
      preset: detectEmailPreset(smtpHost, imapHost),
      smtpHost,
      smtpPort: configuredValues['smtp.port'] || '465',
      smtpSecure: configuredValues['smtp.secure'] !== 'false',
      smtpUser: configuredValues['smtp.auth.user'] ?? '',
      smtpServerName: configuredValues['smtp.serverName'] ?? '',
      imapHost,
      imapPort: configuredValues['imap.port'] || '993',
      imapTls: configuredValues['imap.tls'] !== 'false',
      imapUser: configuredValues['imap.user'] ?? '',
      imapServerName: configuredValues['imap.serverName'] ?? '',
      imapMailbox: configuredValues['imap.mailbox'] || DEFAULT_MAILBOX,
      imapCheckInterval: configuredValues['imap.checkInterval'] || String(DEFAULT_CHECK_INTERVAL_MS),
      imapReconnectInterval:
        configuredValues['imap.reconnectInterval'] || String(DEFAULT_RECONNECT_INTERVAL_MS),
      imapMarkSeen: configuredValues['imap.markSeen'] !== 'false',
      attachmentsEnabled: configuredValues['attachments.enabled'] === 'true',
      attachmentsDownloadPath: configuredValues['attachments.downloadPath'] || DEFAULT_DOWNLOAD_PATH,
      attachmentsMaxFileSize:
        configuredValues['attachments.maxFileSize'] || String(DEFAULT_MAX_FILE_SIZE_BYTES),
      logLevel: normalizeLogLevel(configuredValues.logLevel),
      ...(Object.hasOwn(configuredValues, 'commandPrefix')
        ? { commandPrefix: configuredValues.commandPrefix }
        : {}),
      ...(configuredValues['smtp.auth.pass'] ? { smtpPassDisplay: configuredValues['smtp.auth.pass'] } : {}),
      ...(configuredValues['imap.password'] ? { imapPassDisplay: configuredValues['imap.password'] } : {}),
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
  return `/scope/${EMAIL_ADAPTER_KEY}/${encodeURIComponent(endpointId)}`;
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
