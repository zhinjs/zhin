import type { MouseEvent } from 'react';
import {
  apiFetch,
  getApiBase,
  getToken,
  handleUnauthorized,
  PluginRpcError,
  resolvePluginId,
  type AdapterConsoleConfiguredEndpoint,
  type AdapterConsoleConnectionTest,
  type AdapterConsoleFieldView,
  type AdapterConsoleStatus,
  type IntlMessageValues,
} from '@zhin.js/client';
import type { ConsoleEndpointSummary, ConsoleLocale } from '@zhin.js/console';
import type { KookEndpointConfig, LogLevel as KookSdkLogLevel } from '../../src/protocol.js';

export type AdapterConsoleRuntimeView = NonNullable<AdapterConsoleStatus['runtime']>;
export type AdapterConsoleRuntimeEndpoint = AdapterConsoleRuntimeView['endpoints'][number];

export interface AdapterConsoleMutationResult {
  readonly saved: true;
  readonly restartRequired: false;
  readonly execution: { readonly status: 'pending' | 'applied' | 'failed'; readonly code?: string };
  readonly operation?: AdapterConsoleRuntimeView['lastMutation'];
  readonly runtime: AdapterConsoleRuntimeView;
}

export { PluginRpcError };

export type { KookEndpointConfig, KookSdkLogLevel };

export interface KookLogLevelOption {
  readonly value: KookSdkLogLevel;
  readonly zhLabel: string;
  readonly enLabel: string;
  readonly zhHint: string;
  readonly enHint: string;
}

export const KOOK_LOG_LEVEL_OPTIONS: readonly KookLogLevelOption[] = [
  { value: 'trace', zhLabel: '跟踪 (trace)', enLabel: 'Trace (trace)', zhHint: '最细粒度帧与心跳日志', enHint: 'Finest frame and heartbeat logs' },
  { value: 'debug', zhLabel: '调试 (debug)', enLabel: 'Debug (debug)', zhHint: '含收发消息详情，排障用', enHint: 'Includes message dumps for debugging' },
  { value: 'info', zhLabel: '信息 (info，默认)', enLabel: 'Info (info, default)', zhHint: '标准生命周期与连接事件', enHint: 'Standard lifecycle and connection events' },
  { value: 'warn', zhLabel: '警告 (warn)', enLabel: 'Warn (warn)', zhHint: '仅警告及以上', enHint: 'Warnings and above' },
  { value: 'error', zhLabel: '错误 (error)', enLabel: 'Error (error)', zhHint: '仅错误事件', enHint: 'Errors only' },
  { value: 'fatal', zhLabel: '致命 (fatal)', enLabel: 'Fatal (fatal)', zhHint: '仅致命故障', enHint: 'Fatal failures only' },
  { value: 'mark', zhLabel: '标记 (mark)', enLabel: 'Mark (mark)', zhHint: '仅关键审计标记', enHint: 'Marker logs only' },
  { value: 'off', zhLabel: '关闭 (off)', enLabel: 'Off (off)', zhHint: '静默 KOOK SDK 自身日志', enHint: 'Silence KOOK SDK logs' },
];

export interface KookDriftEntry {
  readonly id: string;
  readonly kind?: 'config_only' | 'snapshot_only' | 'changed';
  readonly desiredEnabled?: boolean;
  readonly origin?: string;
  readonly path?: string;
}

export interface KookDriftSummary {
  readonly configOnly: readonly KookDriftEntry[];
  readonly persistedOnly: readonly KookDriftEntry[];
  readonly changed: readonly KookDriftEntry[];
  readonly entries: readonly KookDriftEntry[];
  readonly authority: 'snapshot' | 'config';
  readonly canImport: boolean;
  readonly canWriteback: boolean;
  readonly hasDivergence: boolean;
}

interface RpcEnvelope<T> {
  readonly success?: boolean;
  readonly data?: T;
  readonly error?: string;
  readonly code?: string;
}

async function postConsoleRequest<T>(
  payload: Readonly<Record<string, unknown>>,
): Promise<T> {
  const auth = { apiBase: getApiBase(), token: getToken() };
  const res = await apiFetch('/api/console/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) {
    handleUnauthorized(auth);
    throw new PluginRpcError('Unauthorized', 'unauthorized', 401);
  }
  const rawText = await res.text();
  let parsed: RpcEnvelope<T> | null = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as RpcEnvelope<T>;
    } catch {
      parsed = null;
    }
  }
  if (!res.ok || !parsed?.success) {
    throw new PluginRpcError(
      typeof parsed?.error === 'string' && parsed.error ? parsed.error : `HTTP ${res.status}`,
      typeof parsed?.code === 'string' && parsed.code ? parsed.code : 'failed',
      res.status,
    );
  }
  return parsed.data as T;
}

export async function resolveKookPluginId(): Promise<string | undefined> {
  try {
    return await resolvePluginId({ adapter: 'kook', localName: 'index' });
  } catch {
    return undefined;
  }
}

export async function callKookPluginRpc<T>(
  pluginId: string,
  method: string,
  data?: Readonly<Record<string, unknown>>,
): Promise<T> {
  return postConsoleRequest<T>({
    type: `plugin.${pluginId}.${method}`,
    requestId: Date.now(),
    ...(data === undefined ? {} : { data }),
  });
}

export async function callKookConsoleRpc<T>(
  type: string,
  data: Readonly<Record<string, unknown>> = {},
): Promise<T> {
  return postConsoleRequest<T>({
    type,
    requestId: Date.now(),
    ...data,
  });
}

export async function testKookEndpoint(endpointKey: string): Promise<AdapterConsoleConnectionTest> {
  return callKookConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
    adapter: 'kook',
    endpointKey,
  });
}

export async function importKookEndpoint(
  pluginId: string,
  input: {
    readonly id: string;
    readonly start?: boolean;
    readonly expectedGeneration?: number;
    readonly expectedRevision: number | null;
    readonly confirmMigration?: boolean;
  },
): Promise<{ readonly message?: string }> {
  return callKookPluginRpc<{ readonly message?: string }>(pluginId, 'endpoint-import', input);
}

export async function writebackKookEndpoints(
  pluginId: string,
  input: {
    readonly ids: readonly string[];
    readonly expectedGeneration?: number;
  },
): Promise<{ readonly message?: string }> {
  return callKookPluginRpc<{ readonly message?: string }>(pluginId, 'endpoint-writeback', input);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function normalizeField(raw: unknown): AdapterConsoleFieldView | null {
  const rec = asRecord(raw);
  const key = asString(rec.key);
  if (!key) return null;
  const fieldType = rec.type === 'number' || rec.type === 'boolean' || rec.type === 'string' ? rec.type : undefined;
  const options = Array.isArray(rec.options)
    ? rec.options
      .map((item) => {
        const opt = asRecord(item);
        const value = asString(opt.value);
        const label = asString(opt.label);
        if (!value || !label) return null;
        return {
          value,
          label,
          ...(opt.labelI18n && typeof opt.labelI18n === 'object' ? { labelI18n: opt.labelI18n as Record<string, string> } : {}),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
    : undefined;
  return {
    key,
    ...(fieldType ? { type: fieldType } : {}),
    required: Boolean(rec.required),
    env: Boolean(rec.env),
    secret: Boolean(rec.secret),
    ...(typeof rec.label === 'string' ? { label: rec.label } : {}),
    ...(rec.labelI18n && typeof rec.labelI18n === 'object' ? { labelI18n: rec.labelI18n as Record<string, string> } : {}),
    ...(typeof rec.group === 'string' ? { group: rec.group } : {}),
    ...(rec.groupI18n && typeof rec.groupI18n === 'object' ? { groupI18n: rec.groupI18n as Record<string, string> } : {}),
    ...(typeof rec.placeholder === 'string' ? { placeholder: rec.placeholder } : {}),
    ...(rec.placeholderI18n && typeof rec.placeholderI18n === 'object' ? { placeholderI18n: rec.placeholderI18n as Record<string, string> } : {}),
    ...(typeof rec.description === 'string' ? { description: rec.description } : {}),
    ...(rec.descriptionI18n && typeof rec.descriptionI18n === 'object' ? { descriptionI18n: rec.descriptionI18n as Record<string, string> } : {}),
    ...(options && options.length > 0 ? { options } : {}),
  };
}

function normalizeRuntimeEndpoint(raw: unknown): AdapterConsoleRuntimeEndpoint | null {
  const rec = asRecord(raw);
  const instanceId = asString(rec.instanceId);
  const canonicalId = asString(rec.canonicalId);
  const endpointId = asString(rec.endpointId);
  if (!instanceId || !endpointId) return null;
  const execRec = asRecord(rec.execution);
  return {
    instanceId,
    canonicalId: canonicalId || instanceId,
    endpointId,
    revision: typeof rec.revision === 'number' ? rec.revision : 1,
    desiredEnabled: Boolean(rec.desiredEnabled),
    epoch: typeof rec.epoch === 'number' ? rec.epoch : 0,
    started: Boolean(rec.started),
    admitted: Boolean(rec.admitted),
    ...(typeof rec.incarnationId === 'string' ? { incarnationId: rec.incarnationId } : {}),
    ...(typeof rec.retiring === 'boolean' ? { retiring: rec.retiring } : {}),
    ...(typeof rec.removed === 'boolean' ? { removed: rec.removed } : {}),
    ...(typeof execRec.instanceId === 'string' && typeof execRec.action === 'string' && typeof execRec.status === 'string'
      ? { execution: execRec as unknown as AdapterConsoleRuntimeEndpoint['execution'] }
      : {}),
  };
}

function normalizeRuntime(raw: unknown): AdapterConsoleRuntimeView | undefined {
  const rec = asRecord(raw);
  if (typeof rec.generation !== 'number') return undefined;
  const endpointsRaw = Array.isArray(rec.endpoints) ? rec.endpoints : [];
  const lastRec = asRecord(rec.lastMutation);
  return {
    adapterId: asString(rec.adapterId, 'kook'),
    generation: rec.generation,
    revision: typeof rec.revision === 'number' ? rec.revision : null,
    needsMigration: Boolean(rec.needsMigration),
    canManage: Boolean(rec.canManage),
    canMigrate: Boolean(rec.canMigrate),
    canUpdate: Boolean(rec.canUpdate),
    canReplace: Boolean(rec.canReplace),
    mutableFields: asStringArray(rec.mutableFields),
    identityFields: asStringArray(rec.identityFields),
    endpoints: endpointsRaw
      .map(normalizeRuntimeEndpoint)
      .filter((item): item is AdapterConsoleRuntimeEndpoint => item !== null),
    ...(typeof lastRec.instanceId === 'string' && typeof lastRec.action === 'string' && typeof lastRec.status === 'string'
      ? { lastMutation: lastRec as unknown as AdapterConsoleRuntimeView['lastMutation'] }
      : {}),
  };
}

export function normalizeKookStatus(raw: unknown): AdapterConsoleStatus {
  const rec = asRecord(raw);
  const fieldsRaw = Array.isArray(rec.fields) ? rec.fields : [];
  const runningRaw = Array.isArray(rec.running) ? rec.running : [];
  const configuredRaw = Array.isArray(rec.configured) ? rec.configured : [];
  const actionsRaw = Array.isArray(rec.actions) ? rec.actions : [];
  return {
    adapterKey: asString(rec.adapterKey, 'kook'),
    displayName: asString(rec.displayName, 'KOOK'),
    page: asString(rec.page, 'index'),
    fields: fieldsRaw.map(normalizeField).filter((item): item is AdapterConsoleFieldView => item !== null),
    canAdd: Boolean(rec.canAdd),
    canRemove: Boolean(rec.canRemove),
    configStore: Boolean(rec.configStore),
    running: runningRaw
      .map((item) => {
        const entry = asRecord(item);
        const id = asString(entry.id);
        return id ? { id, ...(typeof entry.mode === 'string' ? { mode: entry.mode } : {}) } : null;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null),
    configured: configuredRaw
      .map((item): AdapterConsoleConfiguredEndpoint | null => {
        const entry = asRecord(item);
        const id = asString(entry.id);
        if (!id) return null;
        const valuesRec = asRecord(entry.values);
        const values: Record<string, string> = {};
        for (const [k, v] of Object.entries(valuesRec)) {
          if (typeof v === 'string') values[k] = v;
        }
        return {
          id,
          ...(typeof entry.instanceId === 'string' ? { instanceId: entry.instanceId } : {}),
          values,
        };
      })
      .filter((item): item is AdapterConsoleConfiguredEndpoint => item !== null),
    actions: actionsRaw as AdapterConsoleStatus['actions'],
    ...(rec.runtime ? { runtime: normalizeRuntime(rec.runtime) } : {}),
    ...(rec.extra && typeof rec.extra === 'object' ? { extra: rec.extra as Record<string, string | number | boolean> } : {}),
    ...(typeof rec.docsUrl === 'string' ? { docsUrl: rec.docsUrl } : {}),
    ...(typeof rec.idPattern === 'string' ? { idPattern: rec.idPattern } : {}),
    ...(typeof rec.idHint === 'string' ? { idHint: rec.idHint } : {}),
  };
}

export function normalizeEndpointSummaries(raw: unknown): ConsoleEndpointSummary[] {
  const rec = asRecord(raw);
  const list = Array.isArray(rec.endpoints) ? rec.endpoints : [];
  return list.filter((item): item is ConsoleEndpointSummary => Boolean(item) && typeof item === 'object');
}

export function normalizeDriftSummary(raw: unknown): KookDriftSummary | undefined {
  const rec = asRecord(raw);
  const mapEntries = (items: unknown): KookDriftEntry[] => {
    if (!Array.isArray(items)) return [];
    return items
      .map((item) => {
        if (typeof item === 'string' && item) return { id: item };
        const entry = asRecord(item);
        const id = asString(entry.id);
        if (!id) return null;
        return { id, ...(typeof entry.path === 'string' ? { path: entry.path } : {}) };
      })
      .filter((item): item is KookDriftEntry => item !== null);
  };
  if (Array.isArray(rec.entries)) {
    const configOnly: KookDriftEntry[] = [];
    const persistedOnly: KookDriftEntry[] = [];
    const changed: KookDriftEntry[] = [];
    const entries: KookDriftEntry[] = [];
    for (const rawEntry of rec.entries) {
      const entry = asRecord(rawEntry);
      const id = asString(entry.id);
      if (!id) continue;
      const kind = entry.kind === 'config_only' || entry.kind === 'snapshot_only' || entry.kind === 'changed'
        ? entry.kind
        : undefined;
      const normalized: KookDriftEntry = {
        id,
        ...(kind ? { kind } : {}),
        ...(typeof entry.desiredEnabled === 'boolean' ? { desiredEnabled: entry.desiredEnabled } : {}),
        ...(typeof entry.origin === 'string' ? { origin: entry.origin } : {}),
      };
      entries.push(normalized);
      if (kind === 'config_only') configOnly.push(normalized);
      else if (kind === 'snapshot_only') persistedOnly.push(normalized);
      else if (kind === 'changed') changed.push(normalized);
    }
    const hasDivergence = entries.some(
      (entry) => !(entry.kind === 'snapshot_only' && entry.origin === 'console'),
    );
    return {
      configOnly,
      persistedOnly,
      changed,
      entries,
      authority: rec.authority === 'snapshot' ? 'snapshot' : 'config',
      canImport: Boolean(rec.canImport),
      canWriteback: Boolean(rec.canWriteback),
      hasDivergence,
    };
  }
  if (!Array.isArray(rec.configOnly) && !Array.isArray(rec.persistedOnly)) return undefined;
  const configOnly = mapEntries(rec.configOnly);
  const persistedOnly = mapEntries(rec.persistedOnly);
  return {
    configOnly,
    persistedOnly,
    changed: [],
    entries: [...configOnly, ...persistedOnly],
    authority: rec.authority === 'snapshot' ? 'snapshot' : 'config',
    canImport: Boolean(rec.canImport),
    canWriteback: Boolean(rec.canWriteback),
    hasDivergence: configOnly.length > 0 || persistedOnly.length > 0,
  };
}

/** Cryptographically random hex token using Web Crypto API CSPRNG. */
export function generateCryptoSecret(byteLength = 24): string {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('Secure random generator is unavailable in this environment');
  }
  const bytes = new Uint8Array(byteLength);
  cryptoObj.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function buildWebhookPreviewUrl(rawPath?: string): string {
  const trimmed = (rawPath ?? '').trim() || '/kook/webhook';
  const normalizedPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const apiBase = getApiBase().trim().replace(/\/+$/u, '');
  if (apiBase) return `${apiBase}${normalizedPath}`;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin.replace(/\/+$/u, '')}${normalizedPath}`;
  }
  return `http://127.0.0.1:8086${normalizedPath}`;
}

export function kookScopeHref(endpointId: string): string {
  return `/scope/kook/${encodeURIComponent(endpointId)}`;
}

export function navigateSpa(href: string, event?: MouseEvent<HTMLAnchorElement>): void {
  if (
    event &&
    (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
  ) {
    return;
  }
  if (typeof window === 'undefined' || typeof window.history?.pushState !== 'function' || typeof PopStateEvent !== 'function') {
    return;
  }
  event?.preventDefault();
  window.history.pushState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function formatOnlineDuration(connectedAt: number | undefined, online: boolean, now: number, locale: ConsoleLocale): string | undefined {
  if (!online || typeof connectedAt !== 'number' || !Number.isFinite(connectedAt)) return undefined;
  const elapsedSec = Math.max(0, Math.floor((now - connectedAt) / 1000));
  const mins = Math.floor(elapsedSec / 60);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return locale === 'en' ? `${days}d ${hours % 24}h` : `${days}天${hours % 24}时`;
  if (hours > 0) return locale === 'en' ? `${hours}h ${mins % 60}m` : `${hours}小时${mins % 60}分`;
  if (mins > 0) return locale === 'en' ? `${mins}m` : `${mins}分钟`;
  return locale === 'en' ? '<1m' : '<1分钟';
}

export interface KookFormValidationInput {
  readonly isEdit: boolean;
  readonly isReplace: boolean;
  readonly id: string;
  readonly values: Readonly<Record<string, string>>;
  readonly originalValues?: Readonly<Record<string, string>>;
  readonly disablePrefix: boolean;
  readonly t: (zh: string, values?: IntlMessageValues) => string;
}

const VALID_PORT = (raw: string): boolean => {
  if (!/^\d+$/u.test(raw)) return false;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
};

const VALID_NON_NEG_INT = (raw: string): boolean => {
  if (!/^\d+$/u.test(raw)) return false;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0;
};

export function prepareKookSubmission(input: KookFormValidationInput): {
  readonly ok: true;
  readonly values: Record<string, string>;
} | {
  readonly ok: false;
  readonly error: string;
} {
  const { isEdit, isReplace, id, values, originalValues = {}, disablePrefix, t } = input;
  const trimmedId = id.trim();
  if (!trimmedId) return { ok: false, error: t('请填写账号 ID。') };

  const connection = (values.connection ?? originalValues.connection ?? 'websocket').trim() || 'websocket';
  const requireAll = !isEdit || isReplace;

  if (!isEdit && !(values.token ?? '').trim()) {
    return { ok: false, error: t('请填写 Bot Token。') };
  }
  if (connection === 'webhook') {
    const hasExistingVerify = isEdit && originalValues.verify_token === '••••••';
    if (!(values.verify_token ?? '').trim() && !hasExistingVerify) {
      return { ok: false, error: t('Webhook 模式必须填写 Verify Token。') };
    }
  }

  for (const portKey of ['apiProxy.port', 'streamProxy.port'] as const) {
    const rawPort = (values[portKey] ?? '').trim();
    if (!rawPort) {
      if (isEdit && !isReplace && (originalValues[portKey] ?? '').trim()) {
        return { ok: false, error: t('可选数字字段清空时请通过「仅保存 / 替换」或保留有效数字。') };
      }
      continue;
    }
    if (!VALID_PORT(rawPort)) return { ok: false, error: t('端口必须是 1 到 65535 的整数。') };
  }

  for (const numKey of ['timeout', 'max_retry'] as const) {
    const rawNum = (values[numKey] ?? '').trim();
    if (!rawNum) {
      if (isEdit && !isReplace && (originalValues[numKey] ?? '').trim()) {
        return { ok: false, error: t('可选数字字段清空时请通过「仅保存 / 替换」或保留有效数字。') };
      }
      continue;
    }
    if (!VALID_NON_NEG_INT(rawNum)) return { ok: false, error: t('超时与重试次数必须是有效非负整数。') };
  }

  const streamPort = (values['streamProxy.port'] ?? '').trim();
  let streamHost = (values['streamProxy.serverName'] ?? '').trim();
  if (streamPort && !streamHost) {
    streamHost = 'gateway.kookapp.cn';
  }
  if (streamHost && /[\s/:@?#]/u.test(streamHost)) {
    return { ok: false, error: t('Gateway 代理主机名不能包含空格或 URL 协议字符。') };
  }

  const candidate: Record<string, string> = { ...values };
  if (streamHost) candidate['streamProxy.serverName'] = streamHost;
  if (disablePrefix) {
    candidate.commandPrefix = '';
  }

  const allowedKeys = new Set([
    'token', 'connection', 'encrypt_key', 'verify_token', 'webhookPath',
    'ignore', 'timeout', 'max_retry', 'data_dir', 'logLevel',
    'apiProxy.port', 'streamProxy.port', 'streamProxy.serverName', 'commandPrefix',
  ]);
  const secretKeys = new Set(['token', 'encrypt_key', 'verify_token']);

  const out: Record<string, string> = {};
  if (requireAll) {
    for (const [k, rawVal] of Object.entries(candidate)) {
      if (!allowedKeys.has(k)) continue;
      if (k === 'commandPrefix') {
        if (disablePrefix || rawVal.trim() !== '') out[k] = disablePrefix ? '' : rawVal;
        continue;
      }
      if (rawVal.trim() === '') continue;
      if (secretKeys.has(k) && rawVal.trim() === '••••••') continue;
      out[k] = rawVal.trim();
    }
    return { ok: true, values: out };
  }

  for (const k of allowedKeys) {
    const nextVal = candidate[k] ?? '';
    if (secretKeys.has(k)) {
      if (nextVal.trim() && nextVal.trim() !== '••••••') {
        out[k] = nextVal.trim();
      }
      continue;
    }
    if (k === 'commandPrefix') {
      const origPrefix = originalValues.commandPrefix;
      const desired = disablePrefix ? '' : nextVal;
      if (disablePrefix) {
        if (origPrefix !== '') out.commandPrefix = '';
      } else if (desired !== (origPrefix ?? '')) {
        if (desired.trim() !== '' || origPrefix !== undefined) {
          out.commandPrefix = desired.trim() === '' ? '' : desired;
        }
      }
      continue;
    }
    const origVal = originalValues[k] ?? '';
    if (nextVal.trim() !== origVal.trim()) {
      out[k] = nextVal.trim();
    }
  }
  return { ok: true, values: out };
}

export type {
  AdapterConsoleStatus,
  AdapterConsoleConnectionTest,
  AdapterConsoleConfiguredEndpoint,
  ConsoleEndpointSummary,
  ConsoleLocale,
};
