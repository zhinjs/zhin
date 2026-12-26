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
import type { TelegramEndpointConfig } from '../../src/protocol.js';

export interface WorkbenchI18n {
  readonly locale: ConsoleLocale;
  readonly t: IntlTranslator;
}

const translatorFactory = createTranslator({ 'zh-CN': { ...KIT_MESSAGES['zh-CN'], ...localeZhCN }, en: { ...KIT_MESSAGES.en, ...localeEn } });

export function createTelegramTranslator(locale: ConsoleLocale): WorkbenchI18n {
  const t = translatorFactory(locale) as IntlTranslator;
  return { locale: t.locale, t };
}

export const TELEGRAM_ADAPTER_KEY = 'telegram';
export const DEFAULT_WEBHOOK_PATH = '/telegram/webhook';
export const DEFAULT_API_BASE_URL = 'https://api.telegram.org';
export const DEFAULT_STREAMING_INTERVAL_MS = 500;

export const TELEGRAM_DICTIONARY: Readonly<Record<string, string>> = localeEn;

export type TelegramMode = 'polling' | 'webhook';

export interface TelegramAccountView {
  readonly id: string;
  readonly instanceId?: string;
  readonly desiredEnabled: boolean;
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

export interface TelegramDriftEntry {
  readonly id: string;
  readonly state: string;
  readonly origin?: string;
}

export interface TelegramDriftInfo {
  readonly hasDrift: boolean;
  readonly entries: readonly TelegramDriftEntry[];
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
    readonly expectedGeneration?: number;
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
    .map((entry): TelegramDriftEntry | null => {
      const id = typeof entry.id === 'string' ? entry.id : '';
      const state = typeof entry.kind === 'string'
        ? entry.kind
        : typeof entry.state === 'string'
          ? entry.state
          : '';
      if (!id || !state) return null;
      return { id, state, ...(typeof entry.origin === 'string' ? { origin: entry.origin } : {}) };
    })
    .filter((entry): entry is TelegramDriftEntry => entry !== null);
  return {
    hasDrift: r.hasDrift === true
      || entries.some((entry) => !(entry.state === 'snapshot_only' && entry.origin === 'console')),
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

/** Address of the bot Host the Console is connected to; the Console page itself may be served from another site. */
export function defaultPreviewOrigin(): string {
  return getApiBase() || 'https://your-bot-domain.com';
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
      desiredEnabled: rt?.desiredEnabled ?? running,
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
