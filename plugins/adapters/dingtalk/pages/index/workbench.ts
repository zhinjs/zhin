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
} from '@zhin.js/client';
import type { ConsoleEndpointPhase } from '@zhin.js/console';
import type {
  DingtalkAccountView,
  DingtalkConnectionMode,
  DingtalkDriftEntry,
  DingtalkDriftKind,
  DingtalkDriftStatus,
  DingtalkFormValues,
  DingtalkRuntimeEndpoint,
} from './types.js';

export const DINGTALK_ADAPTER_KEY = 'dingtalk';
export const DEFAULT_WEBHOOK_PATH = '/dingtalk/webhook';
export const DEFAULT_API_BASE_URL = 'https://oapi.dingtalk.com';
export const DINGTALK_OPEN_PLATFORM_URL = 'https://open.dingtalk.com';

const DINGTALK_DRIFT_KINDS: ReadonlySet<DingtalkDriftKind> = new Set(['config_only', 'snapshot_only', 'changed']);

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

export async function callDingtalkPluginRpc<T = unknown>(
  pluginId: string,
  method: string,
  data?: Readonly<Record<string, unknown>>,
): Promise<T> {
  return callConsoleRpc<T>(`plugin.${pluginId}.${method}`, data === undefined ? undefined : { data });
}

export async function testDingtalkEndpoint(
  adapterKey: string,
  endpointKey: string,
): Promise<AdapterConsoleConnectionTest> {
  return callConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
    adapter: adapterKey || DINGTALK_ADAPTER_KEY,
    endpointKey,
  });
}

export async function importDingtalkEndpoint(
  pluginId: string,
  input: {
    readonly id: string;
    readonly start?: boolean;
    readonly expectedGeneration?: number;
    readonly expectedRevision: number | null;
    readonly confirmMigration?: boolean;
  },
): Promise<{ readonly message?: string }> {
  return callDingtalkPluginRpc<{ readonly message?: string }>(pluginId, 'endpoint-import', input);
}

export async function writebackDingtalkEndpoints(
  pluginId: string,
  input: {
    readonly ids: readonly string[];
    readonly expectedGeneration?: number;
  },
): Promise<{ readonly message?: string }> {
  return callDingtalkPluginRpc<{ readonly message?: string }>(pluginId, 'endpoint-writeback', input);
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
      values: asStringRecord(entry.values ?? entry.fields),
    }));

  const runtimeRaw = r.runtime ? asRecord(r.runtime) : undefined;
  const runtime = runtimeRaw
    ? {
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
          ? runtimeRaw.endpoints
              .map((ep) => {
                const rec = asRecord(ep);
                const endpointId =
                  typeof rec.endpointId === 'string' && rec.endpointId
                    ? rec.endpointId
                    : typeof rec.name === 'string' && rec.name
                      ? rec.name
                      : typeof rec.id === 'string' && rec.id
                        ? rec.id
                        : '';
                return endpointId ? ({ ...rec, endpointId } as DingtalkRuntimeEndpoint) : null;
              })
              .filter((ep): ep is DingtalkRuntimeEndpoint => ep !== null && !ep.removed)
          : [],
      }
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
  return (r.endpoints as ConsoleEndpointSummary[]).filter((item) => {
    if (!item || typeof item !== 'object') return false;
    const adapter = item.endpoint?.adapter ?? item.adapter ?? '';
    return adapter === DINGTALK_ADAPTER_KEY || adapter.startsWith(`${DINGTALK_ADAPTER_KEY}~`) || adapter.startsWith(`${DINGTALK_ADAPTER_KEY}\0`);
  });
}

export function normalizeDingtalkDrift(raw: unknown): DingtalkDriftStatus {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      authority: 'config',
      entries: [],
      unverifiedIds: [],
      canImport: false,
      canWriteback: false,
      hasDivergence: false,
    };
  }
  const rec = raw as Record<string, unknown>;
  const authority = rec.authority === 'snapshot' ? 'snapshot' : 'config';
  const rawEntries = Array.isArray(rec.entries) ? rec.entries : [];
  const entries: DingtalkDriftEntry[] = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.id !== 'string' || !entry.id) continue;
    if (!DINGTALK_DRIFT_KINDS.has(entry.kind as DingtalkDriftKind)) continue;
    const fields = Array.isArray(entry.fields)
      ? entry.fields
          .map((field) =>
            typeof field === 'string'
              ? field
              : field && typeof field === 'object'
                ? (field as { path?: unknown }).path
                : undefined,
          )
          .filter((p): p is string => typeof p === 'string' && p.length > 0)
      : [];
    entries.push({
      id: entry.id,
      kind: entry.kind as DingtalkDriftKind,
      ...(typeof entry.instanceId === 'string' ? { instanceId: entry.instanceId } : {}),
      ...(typeof entry.desiredEnabled === 'boolean' ? { desiredEnabled: entry.desiredEnabled } : {}),
      ...(typeof entry.origin === 'string' ? { origin: entry.origin } : {}),
      fields,
    });
  }
  const rawUnverified = Array.isArray(rec.unverified) ? rec.unverified : [];
  const unverifiedIds = rawUnverified
    .map((item) =>
      typeof item === 'string'
        ? item
        : item && typeof item === 'object'
          ? (item as { id?: unknown }).id
          : undefined,
    )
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

export function normalizeWebhookPath(rawPath: string | undefined): string {
  const trimmed = (rawPath ?? '').trim() || DEFAULT_WEBHOOK_PATH;
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function buildWebhookUrl(origin: string, rawPath: string): string {
  const base = (origin.trim() || 'https://your-bot-domain.com').replace(/\/+$/u, '');
  return `${base}${normalizeWebhookPath(rawPath)}`;
}

/** Address of the bot Host the Console is connected to; the Console page itself may be served from another site. */
export function defaultPreviewOrigin(): string {
  return getApiBase() || 'https://your-bot-domain.com';
}

export function isLocalOrPrivateOrigin(originUrl: string): boolean {
  try {
    const { hostname, protocol } = new URL(originUrl);
    if (protocol !== 'https:' && protocol !== 'http:') return true;
    return (
      hostname === 'localhost'
      || hostname === '127.0.0.1'
      || hostname === '0.0.0.0'
      || hostname === '[::1]'
      || hostname.endsWith('.local')
      || /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./u.test(hostname)
    );
  } catch {
    return true;
  }
}

export function formatHostLabel(urlValue: string | undefined, fallback: string): string {
  if (!urlValue?.trim()) return fallback;
  try {
    return new URL(urlValue.trim()).host || urlValue.trim();
  } catch {
    return urlValue.trim();
  }
}

export function fieldText(
  field: AdapterConsoleFieldView | undefined,
  locale: 'zh-CN' | 'en',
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
  const runtimeMap = new Map<string, DingtalkRuntimeEndpoint>();
  for (const rt of (status.runtime?.endpoints ?? []) as readonly DingtalkRuntimeEndpoint[]) {
    if (!rt.removed && rt.endpointId) runtimeMap.set(rt.endpointId, rt);
  }
  const runningMap = new Map<string, { id: string; mode?: string }>();
  for (const r of status.running ?? []) {
    runningMap.set(r.id, r);
  }
  const summaryMap = new Map<string, ConsoleEndpointSummary>();
  for (const ep of summaries) {
    const id = ep.endpoint?.id || ep.name;
    if (id) summaryMap.set(id, ep);
  }

  const allIds = new Set<string>([
    ...configuredMap.keys(),
    ...runtimeMap.keys(),
    ...runningMap.keys(),
  ]);

  const list: DingtalkAccountView[] = [];
  for (const id of allIds) {
    const cfg = configuredMap.get(id);
    const rt = runtimeMap.get(id);
    const run = runningMap.get(id);
    const summary = summaryMap.get(id) ?? (rt?.canonicalId ? summaryMap.get(rt.canonicalId) : undefined);
    const configuredValues = cfg?.values ?? {};

    const rawMode = configuredValues.mode || run?.mode;
    const mode: DingtalkConnectionMode = rawMode === 'stream' ? 'stream' : 'webhook';
    const running = rt?.started ?? summary?.connected ?? runningMap.has(id);
    const desiredEnabled = rt?.desiredEnabled ?? running;
    const online = summary?.status === 'online' || summary?.connected === true || rt?.admitted === true;
    const phase: ConsoleEndpointPhase =
      summary?.phase
      ?? (online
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
      apiBaseUrl: configuredValues.apiBaseUrl || DEFAULT_API_BASE_URL,
      ...(configuredValues.cardTemplateId ? { cardTemplateId: configuredValues.cardTemplateId } : {}),
      ...(configuredValues.cardButtonCount ? { cardButtonCount: configuredValues.cardButtonCount } : {}),
      ...(Object.hasOwn(configuredValues, 'commandPrefix')
        ? { commandPrefix: configuredValues.commandPrefix }
        : {}),
      ...(configuredValues.appKey ? { appKeyDisplay: configuredValues.appKey } : {}),
      ...(configuredValues.robotCode ? { robotCodeDisplay: configuredValues.robotCode } : {}),
      running,
      online,
      retiring: rt?.retiring === true,
      phase,
      ...(summary?.transportState ? { transportState: summary.transportState } : {}),
      ...(summary?.transportLabel ? { transportLabel: summary.transportLabel } : {}),
      ...(summary?.lastError?.message || rt?.startFailure?.message
        ? { lastErrorMessage: summary?.lastError?.message || rt?.startFailure?.message }
        : {}),
      ...(summary?.messageStats ? { messageStats: summary.messageStats } : {}),
    });
  }
  return list;
}

export function emptyDingtalkFormValues(): DingtalkFormValues {
  return {
    id: '',
    mode: 'stream',
    appKey: '',
    appSecret: '',
    robotCode: '',
    webhookPath: DEFAULT_WEBHOOK_PATH,
    apiBaseUrl: DEFAULT_API_BASE_URL,
    cardTemplateId: '',
    cardButtonCount: '',
    commandPrefix: '',
    autoStart: true,
  };
}

export function isEnvReference(value: string | undefined): boolean {
  if (!value) return false;
  return /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/u.test(value.trim());
}

export function prefillDingtalkForm(
  account: DingtalkAccountView,
  fields: readonly AdapterConsoleFieldView[] = [],
): { readonly values: DingtalkFormValues; readonly initialValues: Record<string, string> } {
  const src = account.configuredValues ?? {};
  const fieldMap = new Map(fields.map((f) => [f.key, f]));
  const pickNonSecret = (key: string): string => {
    const raw = src[key];
    const meta = fieldMap.get(key);
    if (meta?.secret || meta?.env || key === 'appSecret' || key === 'appKey' || key === 'robotCode') {
      return isEnvReference(raw) ? raw! : '';
    }
    return typeof raw === 'string' ? raw : '';
  };

  const values: DingtalkFormValues = {
    id: account.id,
    mode: account.mode,
    appKey: pickNonSecret('appKey'),
    appSecret: pickNonSecret('appSecret'),
    robotCode: pickNonSecret('robotCode'),
    webhookPath: pickNonSecret('webhookPath') || account.webhookPath || DEFAULT_WEBHOOK_PATH,
    apiBaseUrl: pickNonSecret('apiBaseUrl') || account.apiBaseUrl || DEFAULT_API_BASE_URL,
    cardTemplateId: pickNonSecret('cardTemplateId'),
    cardButtonCount: pickNonSecret('cardButtonCount'),
    commandPrefix: Object.hasOwn(src, 'commandPrefix') ? (src.commandPrefix ?? '') : '',
    autoStart: false,
  };

  const initialValues: Record<string, string> = {
    mode: values.mode,
    appKey: values.appKey,
    robotCode: values.robotCode,
    webhookPath: values.webhookPath,
    apiBaseUrl: values.apiBaseUrl,
    cardTemplateId: values.cardTemplateId,
    cardButtonCount: values.cardButtonCount,
    ...(Object.hasOwn(src, 'commandPrefix') ? { commandPrefix: values.commandPrefix } : {}),
  };

  return { values, initialValues };
}

export function accountChatHref(endpointId: string): string {
  return `/scope/${DINGTALK_ADAPTER_KEY}/${encodeURIComponent(endpointId)}`;
}

export function navigateTo(href: string): void {
  if (typeof window === 'undefined') return;
  window.history.pushState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function errorText(error: unknown, fallback: string): string {
  if (error instanceof PluginRpcError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
