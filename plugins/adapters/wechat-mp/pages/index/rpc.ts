import {
  apiFetch,
  getApiBase,
  getToken,
  handleUnauthorized,
  resolvePluginId,
} from '@zhin.js/client';
import type {
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  AdapterConsoleStatusResponse,
  AdapterRuntimeEndpointView,
  ConsoleEndpointSummary,
  WechatMpAccountFormValues,
  WechatMpDriftEntry,
  WechatMpDriftKind,
  WechatMpDriftStatus,
  WechatMpEncryptMode,
  WechatMpEndpointWorkbenchView,
  WechatMpMergedAccount,
  WechatMpNormalizedStatus,
  WechatMpNormalizedWorkbench,
  WechatMpReplyMode,
  WechatMpWorkbenchDefaults,
  WechatMpWorkbenchResponse,
  WorkbenchLocale,
} from './types.js';

const ALPHANUMERIC_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const DRIFT_KINDS: ReadonlySet<WechatMpDriftKind> = new Set(['config_only', 'snapshot_only', 'changed']);

export const EMPTY_WECHAT_MP_DEFAULTS: WechatMpWorkbenchDefaults = {
  path: '/wechat/webhook',
  encrypt: false,
  encryptMode: 'plain',
  replyMode: 'passive',
  passiveReplyTimeoutMs: 4500,
};

export class ConsoleRpcError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ConsoleRpcError';
  }
}

function nextRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return String(Date.now());
}

async function sendConsoleRequest<T>(
  payload: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
): Promise<T> {
  const authSnapshot = { apiBase: getApiBase(), token: getToken() };
  const response = await apiFetch('/api/console/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    ...(signal ? { signal } : {}),
  });

  if (response.status === 401) {
    handleUnauthorized(authSnapshot);
  }

  const text = await response.text().catch(() => '');
  let parsed: Record<string, unknown> | undefined;
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = undefined;
    }
  }

  if (!response.ok || parsed?.success === false) {
    const errObj = parsed?.error && typeof parsed.error === 'object'
      ? (parsed.error as Record<string, unknown>)
      : undefined;
    const message =
      (typeof errObj?.message === 'string' && errObj.message) ||
      (typeof parsed?.message === 'string' && parsed.message) ||
      (typeof parsed?.error === 'string' && parsed.error) ||
      `HTTP ${response.status}`;
    const code = typeof errObj?.code === 'string'
      ? errObj.code
      : typeof parsed?.code === 'string'
        ? parsed.code
        : undefined;
    throw new ConsoleRpcError(message, response.status, code);
  }

  if (parsed && Object.prototype.hasOwnProperty.call(parsed, 'data')) {
    return parsed.data as T;
  }
  if (parsed && Object.prototype.hasOwnProperty.call(parsed, 'result')) {
    return parsed.result as T;
  }
  return (parsed as T) ?? ({} as T);
}

export async function callConsoleRpc<T>(
  type: string,
  data?: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
): Promise<T> {
  return sendConsoleRequest<T>(
    {
      type,
      requestId: nextRequestId(),
      ...(data ?? {}),
    },
    signal,
  );
}

export async function callPluginRpc<T>(
  pluginId: string,
  method: string,
  input?: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
): Promise<T> {
  return sendConsoleRequest<T>(
    {
      type: `plugin.${pluginId}.${method}`,
      requestId: nextRequestId(),
      ...(input === undefined ? {} : { data: input }),
    },
    signal,
  );
}

export async function resolveWechatMpPluginId(signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) return 'wechat-mp';
  try {
    const resolved = await resolvePluginId({ adapter: 'wechat-mp', fallback: 'wechat-mp' });
    return resolved || 'wechat-mp';
  } catch {
    return 'wechat-mp';
  }
}

export async function testWechatMpEndpoint(
  adapterKey: string,
  endpointKey: string,
): Promise<AdapterConsoleConnectionTest> {
  return callConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
    adapter: adapterKey || 'wechat-mp',
    endpointKey,
  });
}

export async function importWechatMpEndpoint(
  pluginId: string,
  input: {
    readonly id: string;
    readonly start?: boolean;
    readonly expectedGeneration?: number;
    readonly expectedRevision: number | null;
    readonly confirmMigration?: boolean;
  },
): Promise<{ readonly message?: string; readonly runtime?: AdapterConsoleStatusResponse['runtime'] }> {
  return callPluginRpc(pluginId, 'endpoint-import', input);
}

export async function writebackWechatMpEndpoints(
  pluginId: string,
  input: {
    readonly ids: readonly string[];
    readonly expectedGeneration?: number;
  },
): Promise<{ readonly message?: string }> {
  return callPluginRpc(pluginId, 'endpoint-writeback', input);
}

export function normalizeWebhookPathClient(raw?: string): string {
  const value = (raw ?? '').trim();
  if (!value) return '/wechat/webhook';
  return value.startsWith('/') ? value : `/${value}`;
}

export function buildWebhookCallbackUrl(webhookPath?: string, originOverride?: string): string {
  const normalized = normalizeWebhookPathClient(webhookPath);
  const origin = originOverride !== undefined
    ? originOverride
    : (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
  const cleanOrigin = origin.replace(/\/+$/, '');
  return cleanOrigin ? `${cleanOrigin}${normalized}` : normalized;
}

/** 使用安全随机数 (`crypto.getRandomValues`) + 拒绝采样生成指定长度字母数字串。 */
function generateSecureAlphanumeric(length: number, locale: WorkbenchLocale): string {
  if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') {
    throw new Error(
      locale === 'en'
        ? 'Secure random generator (crypto.getRandomValues) is unavailable; please enter this value manually.'
        : '当前环境不支持安全随机数生成器（crypto.getRandomValues 不可用），请手动输入密钥。',
    );
  }
  const charsetLen = ALPHANUMERIC_CHARS.length; // 62
  const maxValid = Math.floor(256 / charsetLen) * charsetLen; // 248, zero modulo bias
  const buf = new Uint8Array(Math.max(32, length * 2));
  let result = '';
  while (result.length < length) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && result.length < length; i++) {
      const byte = buf[i]!;
      if (byte < maxValid) {
        result += ALPHANUMERIC_CHARS[byte % charsetLen]!;
      }
    }
  }
  return result;
}

/** 生成 43 位微信公众平台 EncodingAESKey。 */
export function generateEncodingAESKey(locale: WorkbenchLocale = 'zh-CN'): string {
  return generateSecureAlphanumeric(43, locale);
}

/** 生成 32 位微信公众平台服务器配置 Token。 */
export function generateVerificationToken(locale: WorkbenchLocale = 'zh-CN'): string {
  return generateSecureAlphanumeric(32, locale);
}

export async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function normalizeWechatMpStatus(rawInput: unknown): WechatMpNormalizedStatus {
  const raw = rawInput && typeof rawInput === 'object'
    ? (rawInput as AdapterConsoleStatusResponse)
    : ({} as AdapterConsoleStatusResponse);
  const runtime = raw.runtime && typeof raw.runtime === 'object' ? raw.runtime : undefined;
  const runtimeEndpoints: readonly AdapterRuntimeEndpointView[] = Array.isArray(runtime?.endpoints)
    ? runtime.endpoints.filter((item): item is AdapterRuntimeEndpointView => Boolean(item && typeof item === 'object'))
    : [];
  const configured: readonly AdapterConsoleConfiguredEndpoint[] = Array.isArray(raw.configured)
    ? raw.configured.filter((item): item is AdapterConsoleConfiguredEndpoint => Boolean(item && typeof item === 'object'))
    : [];

  return {
    adapterKey: typeof raw.adapterKey === 'string' && raw.adapterKey ? raw.adapterKey : 'wechat-mp',
    displayName:
      typeof raw.displayName === 'string' && raw.displayName
        ? raw.displayName
        : typeof raw.adapterDisplayName === 'string' && raw.adapterDisplayName
          ? raw.adapterDisplayName
          : '微信公众号',
    ...(typeof raw.docsUrl === 'string' && raw.docsUrl ? { docsUrl: raw.docsUrl } : {}),
    canAdd: raw.canAdd === true,
    canRemove: raw.canRemove === true,
    configured,
    needsMigration: runtime?.needsMigration === true,
    canMigrate: runtime?.canMigrate === true,
    canManage: runtime?.canManage === true,
    canUpdate: runtime?.canUpdate === true,
    canReplace: runtime?.canReplace === true,
    ...(typeof runtime?.generation === 'number' ? { generation: runtime.generation } : {}),
    revision: typeof runtime?.revision === 'number' ? runtime.revision : null,
    runtimeEndpoints,
    raw,
  };
}

function parseEncryptMode(rawMode: unknown, rawEncrypt: unknown, fallback: WechatMpEncryptMode): WechatMpEncryptMode {
  if (rawMode === 'plain' || rawMode === 'compatible' || rawMode === 'secure') return rawMode;
  if (rawEncrypt === true || rawEncrypt === 'true') return 'compatible';
  if (rawEncrypt === false || rawEncrypt === 'false') return 'plain';
  return fallback;
}

function parseReplyMode(raw: unknown, fallback: WechatMpReplyMode): WechatMpReplyMode {
  if (raw === 'customer_service') return 'customer_service';
  if (raw === 'passive') return 'passive';
  return fallback;
}

function parseTimeoutMs(raw: unknown, fallback: number): number {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  return Number.isFinite(num) && num >= 500 && num <= 5000 ? Math.floor(num) : fallback;
}

export function normalizeWechatMpWorkbench(rawInput: unknown): WechatMpNormalizedWorkbench {
  if (!rawInput || typeof rawInput !== 'object') {
    return { defaults: EMPTY_WECHAT_MP_DEFAULTS, endpoints: [] };
  }
  const rec = rawInput as WechatMpWorkbenchResponse;
  const rawDefaults = rec.defaults && typeof rec.defaults === 'object' ? rec.defaults : {};
  const encryptMode = parseEncryptMode(
    rawDefaults.encryptMode,
    rawDefaults.encrypt,
    EMPTY_WECHAT_MP_DEFAULTS.encryptMode,
  );
  const defaults: WechatMpWorkbenchDefaults = {
    path: normalizeWebhookPathClient(typeof rawDefaults.path === 'string' ? rawDefaults.path : EMPTY_WECHAT_MP_DEFAULTS.path),
    encrypt: encryptMode !== 'plain',
    encryptMode,
    replyMode: parseReplyMode(rawDefaults.replyMode, EMPTY_WECHAT_MP_DEFAULTS.replyMode),
    passiveReplyTimeoutMs: parseTimeoutMs(
      rawDefaults.passiveReplyTimeoutMs,
      EMPTY_WECHAT_MP_DEFAULTS.passiveReplyTimeoutMs,
    ),
  };
  const endpoints = Array.isArray(rec.endpoints)
    ? rec.endpoints.filter(
        (item): item is WechatMpEndpointWorkbenchView => Boolean(item && typeof item === 'object' && typeof item.id === 'string'),
      )
    : [];
  return {
    defaults,
    endpoints,
    ...(typeof rec.generatedAt === 'number' ? { generatedAt: rec.generatedAt } : {}),
  };
}

export function normalizeEndpointSummaries(rawInput: unknown): readonly ConsoleEndpointSummary[] {
  if (!rawInput || typeof rawInput !== 'object') return [];
  const list = (rawInput as { endpoints?: unknown }).endpoints;
  if (!Array.isArray(list)) return [];
  return list.filter((item): item is ConsoleEndpointSummary => Boolean(item && typeof item === 'object'));
}

export function normalizeWechatMpDrift(rawInput: unknown): WechatMpDriftStatus {
  if (!rawInput || typeof rawInput !== 'object') {
    return {
      authority: 'config',
      entries: [],
      unverifiedIds: [],
      canImport: false,
      canWriteback: false,
      hasDivergence: false,
    };
  }
  const rec = rawInput as Record<string, unknown>;
  const authority = rec.authority === 'snapshot' ? 'snapshot' : 'config';
  const entries: WechatMpDriftEntry[] = [];
  if (Array.isArray(rec.entries)) {
    for (const item of rec.entries) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      if (typeof entry.id !== 'string' || !entry.id) continue;
      if (!DRIFT_KINDS.has(entry.kind as WechatMpDriftKind)) continue;
      const fields = Array.isArray(entry.fields)
        ? entry.fields
            .map((field) => (field && typeof field === 'object' ? (field as { path?: unknown }).path : undefined))
            .filter((path): path is string => typeof path === 'string' && path.length > 0)
        : [];
      entries.push({
        id: entry.id,
        kind: entry.kind as WechatMpDriftKind,
        ...(typeof entry.instanceId === 'string' ? { instanceId: entry.instanceId } : {}),
        ...(typeof entry.desiredEnabled === 'boolean' ? { desiredEnabled: entry.desiredEnabled } : {}),
        ...(typeof entry.origin === 'string' ? { origin: entry.origin } : {}),
        fields,
      });
    }
  } else {
    const missingFromStore = Array.isArray(rec.missingFromStore) ? rec.missingFromStore : [];
    const missingFromConfig = Array.isArray(rec.missingFromConfig) ? rec.missingFromConfig : [];
    const modified = Array.isArray(rec.modified) ? rec.modified : [];
    for (const id of missingFromStore) {
      if (typeof id === 'string' && id) entries.push({ id, kind: 'config_only', fields: [] });
    }
    for (const id of missingFromConfig) {
      if (typeof id === 'string' && id) entries.push({ id, kind: 'snapshot_only', fields: [] });
    }
    for (const id of modified) {
      if (typeof id === 'string' && id) entries.push({ id, kind: 'changed', fields: [] });
    }
  }

  const rawUnverified = Array.isArray(rec.unverified) ? rec.unverified : [];
  const unverifiedIds = rawUnverified
    .map((item) => (item && typeof item === 'object' ? (item as { id?: unknown }).id : undefined))
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
  const hasDivergence = entries.some(
    (entry) => !(entry.kind === 'snapshot_only' && entry.origin === 'console'),
  );
  return {
    authority,
    entries,
    unverifiedIds,
    canImport: rec.canImport === true,
    canWriteback: rec.canWriteback === true,
    hasDivergence,
  };
}

export function mergeWechatMpAccounts(
  status: WechatMpNormalizedStatus,
  workbench: WechatMpNormalizedWorkbench,
  summaries: readonly ConsoleEndpointSummary[],
): readonly WechatMpMergedAccount[] {
  const defaults = workbench.defaults;
  const configuredByInstance = new Map<string, AdapterConsoleConfiguredEndpoint>();
  const configuredById = new Map<string, AdapterConsoleConfiguredEndpoint>();
  for (const cfg of status.configured) {
    if (cfg.instanceId) configuredByInstance.set(cfg.instanceId, cfg);
    configuredById.set(cfg.id, cfg);
  }

  const wbByInstance = new Map<string, WechatMpEndpointWorkbenchView>();
  const wbById = new Map<string, WechatMpEndpointWorkbenchView>();
  for (const item of workbench.endpoints) {
    if (item.instanceId) wbByInstance.set(item.instanceId, item);
    wbById.set(item.id, item);
  }

  const mpSummaries = summaries.filter((item) => {
    const adapter = item.endpoint?.adapter ?? item.adapter;
    return adapter === 'wechat-mp' || adapter.startsWith('wechat-mp~') || adapter.startsWith('wechat-mp\0');
  });
  const summaryById = new Map<string, ConsoleEndpointSummary>();
  for (const item of mpSummaries) {
    const id = item.endpoint?.id ?? item.name;
    if (id) summaryById.set(id, item);
  }

  const buildAccount = (params: {
    readonly id: string;
    readonly instanceId?: string;
    readonly canonicalId?: string;
    readonly rt?: AdapterRuntimeEndpointView;
    readonly wb?: WechatMpEndpointWorkbenchView;
    readonly cfg?: AdapterConsoleConfiguredEndpoint;
  }): WechatMpMergedAccount => {
    const { id, instanceId, canonicalId, rt, wb, cfg } = params;
    const rawValues: Record<string, string> = {
      ...(cfg?.values ?? {}),
      ...(rt?.values ?? {}),
    };
    const summary = summaryById.get(id) ?? (canonicalId ? summaryById.get(canonicalId) : undefined);
    const appIdRaw = wb?.appId ?? rawValues.appId;
    const appId = appIdRaw && appIdRaw !== '••••••' ? appIdRaw : null;
    const encryptMode = wb?.encryptMode ?? parseEncryptMode(rawValues.encryptMode, rawValues.encrypt, defaults.encryptMode);
    const encrypt = wb?.encrypt ?? (encryptMode !== 'plain');
    const replyMode = wb?.replyMode ?? parseReplyMode(rawValues.replyMode, defaults.replyMode);
    const passiveReplyTimeoutMs = wb?.passiveReplyTimeoutMs
      ?? parseTimeoutMs(rawValues.passiveReplyTimeoutMs, defaults.passiveReplyTimeoutMs);
    const path = wb?.path ?? normalizeWebhookPathClient(rawValues.path || defaults.path);
    const desiredEnabled = wb?.desiredEnabled ?? rt?.desiredEnabled ?? Boolean(summary?.connected);
    const started = wb?.started ?? rt?.started ?? Boolean(summary?.connected);
    const open = wb?.open ?? rt?.open ?? Boolean(summary?.connected);
    const stopped = wb?.stopped ?? rt?.stopped ?? !started;

    return {
      id,
      ...(instanceId ? { instanceId } : {}),
      ...(canonicalId ? { canonicalId } : {}),
      desiredEnabled,
      started,
      open,
      stopped,
      admitted: rt?.admitted ?? true,
      retiring: rt?.retiring === true,
      startPhase: wb?.startPhase ?? rt?.startPhase ?? null,
      startAttempt: wb?.startAttempt ?? rt?.startAttempt ?? 0,
      ...(typeof rt?.nextRetryAt === 'number' ? { nextRetryAt: rt.nextRetryAt } : {}),
      startFailure: wb?.startFailure ?? rt?.startFailure ?? null,
      appId,
      path,
      encrypt,
      encryptMode,
      replyMode,
      passiveReplyTimeoutMs,
      commandPrefix: wb?.commandPrefix ?? rawValues.commandPrefix ?? '',
      encodingAESKeyConfigured: wb?.encodingAESKeyConfigured ?? Boolean(rawValues.encodingAESKey),
      tokenActive: wb?.tokenActive ?? false,
      tokenExpired: wb?.tokenExpired ?? true,
      rawValues,
      ...(summary ? { summary } : {}),
    };
  };

  const results: WechatMpMergedAccount[] = [];
  const seenKeys = new Set<string>();

  for (const rt of status.runtimeEndpoints) {
    if (rt.removed) continue;
    const id = rt.endpointId ?? rt.id ?? rt.instanceId;
    if (!id) continue;
    const key = rt.instanceId || id;
    seenKeys.add(key);
    seenKeys.add(id);
    const wb = (rt.instanceId ? wbByInstance.get(rt.instanceId) : undefined) ?? wbById.get(id);
    const cfg = (rt.instanceId ? configuredByInstance.get(rt.instanceId) : undefined) ?? configuredById.get(id);
    results.push(
      buildAccount({
        id,
        instanceId: rt.instanceId,
        ...(rt.canonicalId ? { canonicalId: rt.canonicalId } : {}),
        rt,
        ...(wb ? { wb } : {}),
        ...(cfg ? { cfg } : {}),
      }),
    );
  }

  for (const wb of workbench.endpoints) {
    const key = wb.instanceId || wb.id;
    if (seenKeys.has(key) || seenKeys.has(wb.id)) continue;
    seenKeys.add(key);
    seenKeys.add(wb.id);
    const cfg = (wb.instanceId ? configuredByInstance.get(wb.instanceId) : undefined) ?? configuredById.get(wb.id);
    results.push(
      buildAccount({
        id: wb.id,
        instanceId: wb.instanceId,
        wb,
        ...(cfg ? { cfg } : {}),
      }),
    );
  }

  if (results.length === 0) {
    for (const cfg of status.configured) {
      const key = cfg.instanceId || cfg.id;
      if (seenKeys.has(key) || seenKeys.has(cfg.id)) continue;
      seenKeys.add(key);
      results.push(
        buildAccount({
          id: cfg.id,
          ...(cfg.instanceId ? { instanceId: cfg.instanceId } : {}),
          cfg,
        }),
      );
    }
  }

  return results;
}

export function emptyWechatMpFormValues(defaults: WechatMpWorkbenchDefaults = EMPTY_WECHAT_MP_DEFAULTS): WechatMpAccountFormValues {
  return {
    id: '',
    appId: '',
    appSecret: '',
    path: defaults.path,
    token: '',
    encryptMode: defaults.encryptMode,
    encodingAESKey: '',
    replyMode: defaults.replyMode,
    passiveReplyTimeoutMs: String(defaults.passiveReplyTimeoutMs),
    commandPrefix: '',
    startAfterAdd: true,
  };
}

export function formValuesFromWechatMpAccount(
  account: WechatMpMergedAccount,
): WechatMpAccountFormValues {
  return {
    id: account.id,
    appId: account.appId ?? '',
    appSecret: '',
    path: account.path,
    token: '',
    encryptMode: account.encryptMode,
    encodingAESKey: '',
    replyMode: account.replyMode,
    passiveReplyTimeoutMs: String(account.passiveReplyTimeoutMs),
    commandPrefix: account.commandPrefix,
    startAfterAdd: false,
  };
}

export function buildWechatMpSaveValues(
  values: WechatMpAccountFormValues,
  defaults: WechatMpWorkbenchDefaults = EMPTY_WECHAT_MP_DEFAULTS,
): Record<string, string> {
  const timeoutNum = Number(values.passiveReplyTimeoutMs.trim() || String(defaults.passiveReplyTimeoutMs));
  const normalizedPath = normalizeWebhookPathClient(values.path);
  const out: Record<string, string> = {
    path: normalizedPath,
    encryptMode: values.encryptMode,
    encrypt: values.encryptMode === 'plain' ? 'false' : 'true',
    replyMode: values.replyMode,
    passiveReplyTimeoutMs: String(Math.floor(timeoutNum)),
    commandPrefix: values.commandPrefix,
  };
  if (values.appId.trim()) out.appId = values.appId.trim();
  if (values.appSecret.trim()) out.appSecret = values.appSecret.trim();
  if (values.token.trim()) out.token = values.token.trim();
  if (values.encodingAESKey.trim()) out.encodingAESKey = values.encodingAESKey.trim();
  return out;
}

export function describeWechatMpError(error: unknown, locale: WorkbenchLocale, action: string): string {
  if (error instanceof ConsoleRpcError) {
    if (error.code === 'forbidden') {
      return locale === 'en'
        ? `${action}: permission denied.`
        : `${action}：权限不足，请确认令牌包含 wechat-mp 读写权限。`;
    }
    if (error.code === 'conflict') {
      return locale === 'en'
        ? `${action}: account list or revision changed, please refresh and retry.`
        : `${action}：账号清单或配置版本已变化，请刷新后再试。`;
    }
    if (error.code === 'commit_unknown') {
      return locale === 'en'
        ? `${action}: commit state unknown, please refresh first.`
        : `${action}：提交结果尚未确认，请先刷新核实，切勿重复提交。`;
    }
    return `${action}：${error.message}`;
  }
  if (error instanceof Error && error.message) {
    return `${action}：${error.message}`;
  }
  return locale === 'en' ? `${action}: unknown error` : `${action}：发生未知错误`;
}
