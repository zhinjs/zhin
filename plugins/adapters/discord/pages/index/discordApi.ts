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

export type AdapterConsoleRuntimeView = NonNullable<AdapterConsoleStatus['runtime']>;
export type AdapterConsoleRuntimeEndpoint = AdapterConsoleRuntimeView['endpoints'][number];

export interface AdapterConsoleMutationResult {
  readonly saved: true;
  readonly restartRequired: false;
  readonly execution: { readonly status: 'pending' | 'applied' | 'failed'; readonly code?: string };
  readonly operation?: AdapterConsoleRuntimeView['lastMutation'];
  readonly runtime: AdapterConsoleRuntimeView;
}
import type { ConsoleEndpointSummary, ConsoleLocale } from '@zhin.js/console';
import type { DiscordActivity, DiscordEndpointConfig } from '../../src/protocol.js';
import type { DiscordSdkLogLevel } from '../../src/sdk-logger.js';

export { PluginRpcError };

export type { DiscordActivity, DiscordEndpointConfig, DiscordSdkLogLevel };

export interface DiscordLogLevelOption {
  readonly value: DiscordSdkLogLevel;
  readonly zhLabel: string;
  readonly enLabel: string;
}

export const DISCORD_LOG_LEVEL_OPTIONS: readonly DiscordLogLevelOption[] = [
  { value: 'off', zhLabel: '关闭 (off)', enLabel: 'Off (off)' },
  { value: 'error', zhLabel: '错误 (error)', enLabel: 'Error (error)' },
  { value: 'warn', zhLabel: '警告 (warn，默认)', enLabel: 'Warn (warn, default)' },
  { value: 'debug', zhLabel: '调试 (debug)', enLabel: 'Debug (debug)' },
];

export interface DiscordIntentOption {
  readonly bit: number;
  readonly key: string;
  readonly messageKey: string;
  readonly privileged?: boolean;
}

export const DISCORD_MESSAGE_CONTENT_BIT = 32768;

export const DISCORD_INTENT_OPTIONS: readonly DiscordIntentOption[] = [
  { bit: 1, key: 'GUILDS', messageKey: 'GUILDS (1) · 服务器与频道结构' },
  { bit: 512, key: 'GUILD_MESSAGES', messageKey: 'GUILD_MESSAGES (512) · 服务器频道消息' },
  { bit: 32768, key: 'MESSAGE_CONTENT', messageKey: 'MESSAGE_CONTENT (32768) · 消息正文 [特权意图]', privileged: true },
  { bit: 4096, key: 'DIRECT_MESSAGES', messageKey: 'DIRECT_MESSAGES (4096) · 私信消息' },
  { bit: 2, key: 'GUILD_MEMBERS', messageKey: 'GUILD_MEMBERS (2) · 成员变动 [特权意图]', privileged: true },
  { bit: 1024, key: 'GUILD_MESSAGE_REACTIONS', messageKey: 'GUILD_MESSAGE_REACTIONS (1024) · 频道表情反应' },
  { bit: 128, key: 'GUILD_VOICE_STATES', messageKey: 'GUILD_VOICE_STATES (128) · 语音频道状态' },
  { bit: 256, key: 'GUILD_PRESENCES', messageKey: 'GUILD_PRESENCES (256) · 在线状态 [特权意图]', privileged: true },
  { bit: 8192, key: 'DIRECT_MESSAGE_REACTIONS', messageKey: 'DIRECT_MESSAGE_REACTIONS (8192) · 私信表情反应' },
];

/** Mirrors `DEFAULT_INTENTS` in `src/endpoint.ts`. */
export const DEFAULT_DISCORD_INTENT_BITS: readonly number[] = [1, 512, 32768, 4096, 2, 1024];
export const BASIC_DISCORD_INTENT_BITS: readonly number[] = [1, 512, 32768, 4096];

export const DISCORD_PERMISSION_PRESETS = {
  // VIEW_CHANNEL (1024) + SEND_MESSAGES (2048) + EMBED_LINKS (16384) + ATTACH_FILES (32768)
  // + READ_MESSAGE_HISTORY (65536) + ADD_REACTIONS (64) + USE_EXTERNAL_EMOJIS (262144)
  // + SEND_MESSAGES_IN_THREADS (274877906944) = 274878286912
  standard: '274878286912',
  // VIEW_CHANNEL (1024) + SEND_MESSAGES (2048) + READ_MESSAGE_HISTORY (65536) + ADD_REACTIONS (64)
  minimal: '68672',
  // ADMINISTRATOR (8)
  admin: '8',
} as const;

export type DiscordPermissionPreset = keyof typeof DISCORD_PERMISSION_PRESETS;

export interface DiscordDriftEntry {
  readonly id: string;
  readonly kind?: 'config_only' | 'snapshot_only' | 'changed';
  readonly origin?: string;
  readonly fields?: readonly string[];
  readonly path?: string;
}

export interface DiscordDriftSummary {
  readonly configOnly: readonly DiscordDriftEntry[];
  readonly persistedOnly: readonly DiscordDriftEntry[];
  readonly changed: readonly DiscordDriftEntry[];
  readonly entries: readonly DiscordDriftEntry[];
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

export async function resolveDiscordPluginId(): Promise<string | undefined> {
  try {
    return await resolvePluginId({ adapter: 'discord', localName: 'index' });
  } catch {
    return undefined;
  }
}

export async function callDiscordPluginRpc<T>(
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

export async function callDiscordConsoleRpc<T>(
  type: string,
  data: Readonly<Record<string, unknown>> = {},
): Promise<T> {
  return postConsoleRequest<T>({
    type,
    requestId: Date.now(),
    ...data,
  });
}

export async function testDiscordEndpoint(endpointKey: string): Promise<AdapterConsoleConnectionTest> {
  return callDiscordConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
    adapter: 'discord',
    endpointKey,
  });
}

export async function importDiscordEndpoint(
  pluginId: string,
  params: {
    readonly id: string;
    readonly start?: boolean;
    readonly expectedGeneration: number;
    readonly expectedRevision: number | null;
    readonly confirmMigration?: boolean;
  },
): Promise<AdapterConsoleMutationResult> {
  return callDiscordPluginRpc<AdapterConsoleMutationResult>(pluginId, 'endpoint-import', params);
}

export async function writebackDiscordEndpoints(
  pluginId: string,
  params: {
    readonly ids?: readonly string[];
    readonly expectedGeneration?: number;
  } = {},
): Promise<{ readonly writtenIds?: readonly string[]; readonly message?: string }> {
  return callDiscordPluginRpc(pluginId, 'endpoint-writeback', params);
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
    adapterId: asString(rec.adapterId, 'discord'),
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

export function normalizeDiscordStatus(raw: unknown): AdapterConsoleStatus {
  const rec = asRecord(raw);
  const fieldsRaw = Array.isArray(rec.fields) ? rec.fields : [];
  const runningRaw = Array.isArray(rec.running) ? rec.running : [];
  const configuredRaw = Array.isArray(rec.configured) ? rec.configured : [];
  const actionsRaw = Array.isArray(rec.actions) ? rec.actions : [];
  return {
    adapterKey: asString(rec.adapterKey, 'discord'),
    displayName: asString(rec.displayName, 'Discord'),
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

export function normalizeDriftSummary(raw: unknown): DiscordDriftSummary | undefined {
  const rec = asRecord(raw);
  const mapEntries = (
    items: unknown,
    kind: DiscordDriftEntry['kind'],
  ): DiscordDriftEntry[] => {
    if (!Array.isArray(items)) return [];
    return items
      .map((item): DiscordDriftEntry | null => {
        if (typeof item === 'string' && item) return { id: item, kind };
        const entry = asRecord(item);
        const id = asString(entry.id);
        if (!id) return null;
        return {
          id,
          kind,
          ...(Array.isArray(entry.fields)
            ? { fields: entry.fields.filter((f): f is string => typeof f === 'string') }
            : {}),
          ...(typeof entry.path === 'string' ? { path: entry.path } : {}),
        };
      })
      .filter((item): item is DiscordDriftEntry => item !== null);
  };
  if (Array.isArray(rec.entries)) {
    const entries: DiscordDriftEntry[] = [];
    const configOnly: DiscordDriftEntry[] = [];
    const persistedOnly: DiscordDriftEntry[] = [];
    const changed: DiscordDriftEntry[] = [];
    for (const rawEntry of rec.entries) {
      const entry = asRecord(rawEntry);
      const id = asString(entry.id);
      if (!id) continue;
      const kind = entry.kind === 'config_only' || entry.kind === 'snapshot_only' || entry.kind === 'changed'
        ? entry.kind
        : undefined;
      const parsed: DiscordDriftEntry = {
        id,
        ...(kind ? { kind } : {}),
        ...(typeof entry.origin === 'string' ? { origin: entry.origin } : {}),
        ...(Array.isArray(entry.fields)
          ? { fields: entry.fields.filter((f): f is string => typeof f === 'string') }
          : {}),
        ...(typeof entry.path === 'string' ? { path: entry.path } : {}),
      };
      entries.push(parsed);
      if (kind === 'config_only') configOnly.push(parsed);
      else if (kind === 'snapshot_only') persistedOnly.push(parsed);
      else if (kind === 'changed') changed.push(parsed);
    }
    const authority = rec.authority === 'snapshot' ? 'snapshot' : 'config';
    const hasDivergence = typeof rec.hasDivergence === 'boolean'
      ? rec.hasDivergence
      : entries.some((entry) => !(entry.kind === 'snapshot_only' && entry.origin === 'console'));
    return {
      configOnly,
      persistedOnly,
      changed,
      entries,
      authority,
      canImport: Boolean(rec.canImport),
      canWriteback: typeof rec.canWriteback === 'boolean' ? rec.canWriteback : authority === 'snapshot',
      hasDivergence,
    };
  }
  if (!Array.isArray(rec.configOnly) && !Array.isArray(rec.persistedOnly)) return undefined;
  const configOnly = mapEntries(rec.configOnly, 'config_only');
  const persistedOnly = mapEntries(rec.persistedOnly, 'snapshot_only');
  const changed = mapEntries(rec.changed, 'changed');
  const entries = [...configOnly, ...changed, ...persistedOnly];
  const authority = rec.authority === 'snapshot' ? 'snapshot' : 'config';
  return {
    configOnly,
    persistedOnly,
    changed,
    entries,
    authority,
    canImport: Boolean(rec.canImport),
    canWriteback: typeof rec.canWriteback === 'boolean' ? rec.canWriteback : authority === 'snapshot',
    hasDivergence: entries.length > 0,
  };
}

export function parseIntentBitsText(raw: string | undefined): number[] {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) {
    try {
      const arr = JSON.parse(trimmed) as unknown;
      if (Array.isArray(arr)) {
        const out: number[] = [];
        for (const v of arr) {
          if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && !out.includes(v)) {
            out.push(v);
          }
        }
        return out;
      }
    } catch {
      return [];
    }
  }
  const parts = trimmed.split(/[\s,]+/u).filter(Boolean);
  const out: number[] = [];
  for (const part of parts) {
    if (/^\d+$/u.test(part)) {
      const n = Number(part);
      if (Number.isSafeInteger(n) && n >= 0 && !out.includes(n)) out.push(n);
    }
  }
  return out;
}

export function formatIntentBitsText(bits: readonly number[]): string {
  const unique: number[] = [];
  for (const b of bits) {
    if (Number.isSafeInteger(b) && b >= 0 && !unique.includes(b)) unique.push(b);
  }
  return unique.join(',');
}

export function isValidSnowflakeId(raw: string): boolean {
  return /^\d{15,22}$/u.test(raw.trim());
}

export function buildDiscordInviteUrl(options: {
  readonly applicationId: string;
  readonly preset: DiscordPermissionPreset;
  readonly includeSlashCommands: boolean;
}): { readonly url: string; readonly hasValidClientId: boolean } {
  const trimmed = options.applicationId.trim();
  const hasValidClientId = isValidSnowflakeId(trimmed);
  const clientId = hasValidClientId ? trimmed : 'YOUR_APPLICATION_ID';
  const permissions = DISCORD_PERMISSION_PRESETS[options.preset];
  const scope = options.includeSlashCommands ? 'bot%20applications.commands' : 'bot';
  return {
    url: `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(clientId)}&permissions=${permissions}&scope=${scope}`,
    hasValidClientId,
  };
}

export function buildInteractionsPreviewUrl(rawPath?: string): string {
  const trimmed = (rawPath ?? '').trim() || '/discord/interactions';
  const normalizedPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const apiBase = getApiBase().trim().replace(/\/+$/u, '');
  if (apiBase) return `${apiBase}${normalizedPath}`;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin.replace(/\/+$/u, '')}${normalizedPath}`;
  }
  return `http://127.0.0.1:8086${normalizedPath}`;
}

export function discordScopeHref(endpointId: string): string {
  return `/scope/discord/${encodeURIComponent(endpointId)}`;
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

export interface DiscordFormValidationInput {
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

const VALID_INTENTS_LIST = (raw: string): boolean => {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      return Array.isArray(parsed) && parsed.every((n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0);
    } catch {
      return false;
    }
  }
  return trimmed.split(/[\s,]+/u).filter(Boolean).every((part) => /^\d+$/u.test(part) && Number.isSafeInteger(Number(part)));
};

export function prepareDiscordSubmission(input: DiscordFormValidationInput): {
  readonly ok: true;
  readonly values: Record<string, string>;
} | {
  readonly ok: false;
  readonly error: string;
} {
  const { isEdit, isReplace, id, values, originalValues = {}, disablePrefix, t } = input;
  const trimmedId = id.trim();
  if (!trimmedId) return { ok: false, error: t('请填写账号 ID。') };

  const connection = (values.connection ?? originalValues.connection ?? 'gateway').trim() || 'gateway';
  const requireAll = !isEdit || isReplace;

  if (!isEdit && !(values.token ?? '').trim()) {
    return { ok: false, error: t('请填写 Bot Token。') };
  }

  if (connection === 'interactions') {
    const appId = (values.applicationId ?? originalValues.applicationId ?? '').trim();
    const pubKey = (values.publicKey ?? '').trim();
    const origPubKey = (originalValues.publicKey ?? '').trim();
    const hasStoredPubKey = isEdit && Boolean(origPubKey);
    if (!appId || (!pubKey && !hasStoredPubKey)) {
      return { ok: false, error: t('Interactions 模式必须填写 Application ID 与 Public Key。') };
    }
    if (pubKey && pubKey !== '••••••' && !/^[0-9a-fA-F]{64}$/u.test(pubKey)) {
      return { ok: false, error: t('Public Key 应为 64 位十六进制字符串。') };
    }
    if ((values['restApiProxy.port'] ?? '').trim()) {
      return { ok: false, error: t('Interactions 模式不支持配置 REST API 代理端口。') };
    }
  }

  const rawRestPort = (values['restApiProxy.port'] ?? '').trim();
  if (!rawRestPort) {
    if (isEdit && !isReplace && (originalValues['restApiProxy.port'] ?? '').trim()) {
      return { ok: false, error: t('可选数字字段清空时请通过「仅保存 / 替换」或保留有效数字。') };
    }
  } else if (!VALID_PORT(rawRestPort)) {
    return { ok: false, error: t('REST 代理端口必须是 1 到 65535 的整数。') };
  }

  const rawGatewayProxy = (values.gatewayFaultProxyUrl ?? '').trim();
  if (rawGatewayProxy && !/^wss?:\/\/[^\s/]+/iu.test(rawGatewayProxy)) {
    return { ok: false, error: t('Gateway 代理地址必须以 ws:// 或 wss:// 开头。') };
  }

  const rawIntents = (values.intents ?? '').trim();
  if (rawIntents && !VALID_INTENTS_LIST(rawIntents)) {
    return { ok: false, error: t('Intents 必须是逗号分隔的非负整数。') };
  }

  const candidate: Record<string, string> = { ...values };
  if ((candidate['defaultActivity.name'] ?? '').trim() && !(candidate['defaultActivity.type'] ?? '').trim()) {
    candidate['defaultActivity.type'] = 'PLAYING';
  }
  if (disablePrefix) {
    candidate.commandPrefix = '';
  }

  const allowedKeys = new Set([
    'token', 'connection', 'applicationId', 'publicKey', 'clientSecret', 'interactionsPath',
    'intents', 'defaultActivity.name', 'defaultActivity.type', 'defaultActivity.url',
    'restApiProxy.port', 'gatewayFaultProxyUrl', 'logLevel', 'commandPrefix',
  ]);
  const secretKeys = new Set(['token', 'publicKey', 'clientSecret']);

  const out: Record<string, string> = {};
  if (requireAll) {
    for (const [k, rawVal] of Object.entries(candidate)) {
      if (!allowedKeys.has(k)) continue;
      if (secretKeys.has(k)) {
        const trimmedSecret = rawVal.trim();
        if (trimmedSecret && trimmedSecret !== '••••••') {
          out[k] = trimmedSecret;
        }
        continue;
      }
      if (k === 'commandPrefix') {
        if (disablePrefix || rawVal.trim() !== '') out[k] = disablePrefix ? '' : rawVal;
        continue;
      }
      if (k === 'intents') {
        const parsed = parseIntentBitsText(rawVal);
        if (parsed.length > 0) out[k] = formatIntentBitsText(parsed);
        continue;
      }
      if (rawVal.trim() === '') continue;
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
    if (k === 'intents') {
      const origNormalized = formatIntentBitsText(parseIntentBitsText(originalValues.intents));
      const nextNormalized = formatIntentBitsText(parseIntentBitsText(nextVal));
      if (nextNormalized !== origNormalized) {
        out.intents = nextNormalized;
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
