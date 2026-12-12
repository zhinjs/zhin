import {
  apiFetch,
  handleUnauthorized,
  resolvePluginId,
  resolveSyncPluginId,
  type ConsoleEndpointSummary,
  type ConsoleLocale,
} from '@zhin.js/client';
import type {
  MilkyAccountFormState,
  MilkyAccountRow,
  MilkyConfiguredEntry,
  MilkyConnectionMode,
  MilkyConnectionTestResult,
  MilkyDriftEntry,
  MilkyDriftView,
  MilkyMutationResponse,
  MilkyRuntimeEndpoint,
  MilkyStatusView,
  MilkyWritebackResponse,
} from './types.js';

type AuthRequestSnapshot = Parameters<typeof handleUnauthorized>[0];

export const MILKY_CONNECTION_MODES: readonly MilkyConnectionMode[] = ['ws', 'sse', 'webhook', 'wss'] as const;

export class MilkyRpcError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(code: string, message: string, status?: number) {
    super(message);
    this.name = 'MilkyRpcError';
    this.code = code;
    this.status = status;
  }
}

interface ConsoleRequestEnvelope<T = unknown> {
  readonly success?: boolean;
  readonly ok?: boolean;
  readonly data?: T;
  readonly result?: T;
  readonly code?: string;
  readonly error?:
    | {
        readonly code?: string;
        readonly message?: string;
      }
    | string;
}

function nextRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return String(Date.now());
}

function captureAuthSnapshot(): NonNullable<AuthRequestSnapshot> {
  const apiBase = typeof window !== 'undefined' ? window.location.origin : '';
  let token: string | null = null;
  if (typeof localStorage !== 'undefined') {
    token = localStorage.getItem('zhin_api_token')?.trim() || null;
  }
  if (!token && typeof sessionStorage !== 'undefined') {
    token = sessionStorage.getItem('zhin_api_token')?.trim() || null;
  }
  return { apiBase, token };
}

function extractErrorDetails(
  payload: ConsoleRequestEnvelope<unknown> | null,
  status: number,
): { code: string; message: string } {
  if (payload?.error) {
    if (typeof payload.error === 'string') {
      return {
        code: typeof payload.code === 'string' && payload.code ? payload.code : 'rpc_error',
        message: payload.error,
      };
    }
    return {
      code: payload.error.code || (typeof payload.code === 'string' ? payload.code : '') || `http_${status}`,
      message: payload.error.message || `Request failed (${status})`,
    };
  }
  return {
    code:
      (typeof payload?.code === 'string' && payload.code)
      || (status === 409 ? 'conflict' : status === 403 ? 'forbidden' : `http_${status}`),
    message: `Request failed (${status})`,
  };
}

async function sendConsoleEnvelope<T>(body: Readonly<Record<string, unknown>>): Promise<T> {
  const authSnapshot = captureAuthSnapshot();
  const res = await apiFetch('/api/console/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (res.status === 401) {
    handleUnauthorized(authSnapshot);
    throw new MilkyRpcError('unauthorized', 'Authentication required', 401);
  }

  const rawText = await res.text();
  let parsed: ConsoleRequestEnvelope<T> | null = null;
  if (rawText.trim()) {
    try {
      parsed = JSON.parse(rawText) as ConsoleRequestEnvelope<T>;
    } catch {
      throw new MilkyRpcError(
        'invalid_json',
        rawText.slice(0, 180) || `Invalid JSON (${res.status})`,
        res.status,
      );
    }
  }

  const explicitFailure = parsed?.success === false || parsed?.ok === false || Boolean(parsed?.error);
  if (!res.ok || explicitFailure) {
    const details = extractErrorDetails(parsed, res.status);
    throw new MilkyRpcError(details.code, details.message, res.status);
  }

  if (parsed && 'data' in parsed && parsed.data !== undefined) {
    return parsed.data;
  }
  if (parsed && 'result' in parsed && parsed.result !== undefined) {
    return parsed.result;
  }
  return (parsed ?? {}) as T;
}

export async function callConsoleRpc<T>(
  type: string,
  payload: Readonly<Record<string, unknown>> = {},
): Promise<T> {
  if (type.startsWith('plugin.')) {
    return sendConsoleEnvelope<T>({
      type,
      requestId: nextRequestId(),
      ...(Object.keys(payload).length > 0 ? { data: payload } : {}),
    });
  }
  return sendConsoleEnvelope<T>({
    type,
    requestId: nextRequestId(),
    ...payload,
  });
}

export async function callPluginRpc<T>(
  pluginId: string,
  method: string,
  data?: Readonly<Record<string, unknown>>,
): Promise<T> {
  return sendConsoleEnvelope<T>({
    type: `plugin.${pluginId}.${method}`,
    requestId: nextRequestId(),
    ...(data === undefined ? {} : { data }),
  });
}

export async function resolveMilkyPluginId(explicit?: string): Promise<string> {
  if (explicit?.trim()) return explicit.trim();
  const sync = resolveSyncPluginId();
  if (sync) return sync;
  return (await resolvePluginId({ adapter: 'milky', fallback: 'root/milky' })) || 'root/milky';
}

export function fetchMilkyStatus(pluginId: string): Promise<MilkyStatusView> {
  return callPluginRpc<MilkyStatusView>(pluginId, 'status');
}

export function fetchMilkyDrift(pluginId: string): Promise<MilkyDriftView> {
  return callPluginRpc<MilkyDriftView>(pluginId, 'endpoint-drift');
}

export async function fetchMilkyEndpoints(): Promise<readonly ConsoleEndpointSummary[]> {
  const res = await callConsoleRpc<{ readonly endpoints?: readonly ConsoleEndpointSummary[] }>('endpoint.list', {});
  return Array.isArray(res?.endpoints) ? res.endpoints : [];
}

export function testMilkyEndpoint(endpointKey: string): Promise<MilkyConnectionTestResult> {
  return callConsoleRpc<MilkyConnectionTestResult>('endpoint.test', {
    adapter: 'milky',
    endpointKey,
  });
}

export function mutateMilkyAccount(
  pluginId: string,
  action: 'add' | 'update' | 'replace' | 'start' | 'stop' | 'remove' | 'import',
  payload: Readonly<Record<string, unknown>>,
): Promise<MilkyMutationResponse> {
  return callPluginRpc<MilkyMutationResponse>(pluginId, `endpoint-${action}`, payload);
}

export function writebackMilkyConfig(
  pluginId: string,
  ids: readonly string[],
  expectedGeneration?: number,
): Promise<MilkyWritebackResponse> {
  return callPluginRpc<MilkyWritebackResponse>(pluginId, 'endpoint-writeback', {
    ids: [...ids],
    ...(expectedGeneration !== undefined ? { expectedGeneration } : {}),
  });
}

export function isMigrationConflict(error: unknown): boolean {
  return error instanceof MilkyRpcError
    && error.code === 'conflict'
    && error.message.includes('迁移');
}

export function normalizeMilkyStatus(rawInput: unknown): MilkyStatusView {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    return {};
  }
  return rawInput as MilkyStatusView;
}

export function normalizeMilkyEndpoints(rawInput: unknown): readonly ConsoleEndpointSummary[] {
  if (Array.isArray(rawInput)) {
    return rawInput.filter((item): item is ConsoleEndpointSummary => Boolean(item && typeof item === 'object'));
  }
  if (rawInput && typeof rawInput === 'object') {
    const list = (rawInput as { readonly endpoints?: unknown }).endpoints;
    if (Array.isArray(list)) {
      return list.filter((item): item is ConsoleEndpointSummary => Boolean(item && typeof item === 'object'));
    }
  }
  return [];
}

export function normalizeMilkyDrift(rawInput: unknown): MilkyDriftView {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    return {};
  }
  return rawInput as MilkyDriftView;
}

/** Generate a cryptographically random hex token using Web Crypto CSPRNG. */
export function generateMilkyToken(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('crypto.getRandomValues is unavailable');
}

export function normalizeMilkyConnection(raw: unknown): MilkyConnectionMode {
  if (raw === 'sse' || raw === 'webhook' || raw === 'wss') return raw;
  return 'ws';
}

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/u, '');
}

export function normalizeIngressPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '/milky/event';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function buildMilkyApiPreview(baseUrl: string): string {
  const clean = normalizeBaseUrl(baseUrl) || 'http://127.0.0.1:3000';
  return `${clean}/api/{action}`;
}

export function buildMilkyEventPreview(
  mode: MilkyConnectionMode,
  baseUrl: string,
  path: string,
  origin?: string,
): string {
  const cleanBase = normalizeBaseUrl(baseUrl) || 'http://127.0.0.1:3000';
  const cleanOrigin = (origin || (typeof window !== 'undefined' ? window.location.origin : 'https://your-bot-host'))
    .replace(/\/+$/u, '');
  const cleanPath = normalizeIngressPath(path);

  switch (mode) {
    case 'ws': {
      const wsBase = /^https?:\/\//iu.test(cleanBase)
        ? cleanBase.replace(/^http/iu, 'ws')
        : /^wss?:\/\//iu.test(cleanBase)
          ? cleanBase
          : `ws://${cleanBase}`;
      return `${wsBase}/event`;
    }
    case 'sse':
      return `${cleanBase}/event`;
    case 'webhook':
      return `${cleanOrigin}${cleanPath}`;
    case 'wss': {
      const wsOrigin = /^https?:\/\//iu.test(cleanOrigin)
        ? cleanOrigin.replace(/^http/iu, 'ws')
        : cleanOrigin;
      return `${wsOrigin}${cleanPath}`;
    }
  }
}

export function buildMilkyScopeUrl(id: string): string {
  return `/scope/milky/${encodeURIComponent(id)}`;
}

export function navigateSpa(href: string): void {
  if (typeof window === 'undefined') return;
  if (href.startsWith('http://') || href.startsWith('https://')) {
    window.open(href, '_blank', 'noopener,noreferrer');
    return;
  }
  try {
    window.history.pushState(null, '', href);
    window.dispatchEvent(new PopStateEvent('popstate'));
  } catch {
    window.location.assign(href);
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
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

function readStringField(entry: MilkyConfiguredEntry, key: string): string {
  const fromValues = entry.values && typeof entry.values === 'object'
    ? (entry.values as Record<string, unknown>)[key]
    : undefined;
  const direct = (entry as Record<string, unknown>)[key];
  const candidate = fromValues !== undefined ? fromValues : direct;
  if (candidate === undefined || candidate === null) return '';
  return String(candidate);
}

function hasFieldKey(entry: MilkyConfiguredEntry, key: string): boolean {
  if (entry.values && typeof entry.values === 'object' && Object.hasOwn(entry.values, key)) {
    return (entry.values as Record<string, unknown>)[key] !== undefined;
  }
  return Object.hasOwn(entry, key) && (entry as Record<string, unknown>)[key] !== undefined;
}

function detectTokenState(rawToken: string): { state: MilkyAccountRow['tokenState']; preview: string } {
  const trimmed = rawToken.trim();
  if (!trimmed) return { state: 'empty', preview: '' };
  if (/^\$\{[A-Z0-9_]+\}$/u.test(trimmed)) {
    return { state: 'env', preview: trimmed };
  }
  return { state: 'masked', preview: trimmed };
}

function resolveRuntimeError(
  rt: MilkyRuntimeEndpoint | undefined,
  summary: ConsoleEndpointSummary | undefined,
): string | undefined {
  if (rt?.error) return rt.error;
  if (summary?.lastError?.message) return summary.lastError.message;
  if (rt?.startFailure?.message) return rt.startFailure.message;
  if (rt?.startFailure?.code) return rt.startFailure.code;
  return undefined;
}

export function buildMilkyAccountRows(
  status: MilkyStatusView | undefined,
  endpoints: readonly ConsoleEndpointSummary[] | undefined,
  drift: MilkyDriftView | undefined,
): MilkyAccountRow[] {
  const safeStatus = normalizeMilkyStatus(status);
  const configuredList = Array.isArray(safeStatus.configured) ? safeStatus.configured : [];
  const runtimeEndpoints = Array.isArray(safeStatus.runtime?.endpoints) ? safeStatus.runtime.endpoints : [];
  const runningList = Array.isArray(safeStatus.running) ? safeStatus.running : [];
  const summaryList = normalizeMilkyEndpoints(endpoints);
  const driftEntries = Array.isArray(drift?.entries) ? drift.entries : [];

  const runtimeById = new Map<string, MilkyRuntimeEndpoint>();
  const runtimeByInstanceId = new Map<string, MilkyRuntimeEndpoint>();
  for (const rt of runtimeEndpoints) {
    if (!rt || rt.removed) continue;
    if (rt.endpointId) runtimeById.set(rt.endpointId, rt);
    if (rt.instanceId) runtimeByInstanceId.set(rt.instanceId, rt);
  }

  const runningById = new Map<string, { mode?: string }>();
  for (const r of runningList) {
    if (r?.id) runningById.set(r.id, r);
  }

  const summaryById = new Map<string, ConsoleEndpointSummary>();
  for (const item of summaryList) {
    if (!item) continue;
    const adapter = item.endpoint?.adapter ?? item.adapter;
    if (adapter && adapter !== 'milky' && !adapter.startsWith('milky~') && !adapter.startsWith('milky\0')) {
      continue;
    }
    if (item.endpoint?.id) summaryById.set(item.endpoint.id, item);
    if (item.name) summaryById.set(item.name, item);
  }

  const driftById = new Map<string, MilkyDriftEntry>();
  for (const entry of driftEntries) {
    if (entry?.id) driftById.set(entry.id, entry);
  }

  const defaultMode = normalizeMilkyConnection(safeStatus.extra?.connection);
  const rows: MilkyAccountRow[] = [];
  const seen = new Set<string>();

  for (const entry of configuredList) {
    if (!entry) continue;
    const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : '';
    if (!id) continue;
    seen.add(id);

    const rt = (entry.instanceId ? runtimeByInstanceId.get(entry.instanceId) : undefined) ?? runtimeById.get(id);
    const summary = (rt?.canonicalId ? summaryById.get(rt.canonicalId) : undefined) ?? summaryById.get(id);
    const runInfo = runningById.get(id);
    const driftEntry = driftById.get(id);

    const connection = normalizeMilkyConnection(readStringField(entry, 'connection') || runInfo?.mode || rt?.mode || defaultMode);
    const rawToken = readStringField(entry, 'access_token');
    const tokenMeta = detectTokenState(rawToken);
    const hasPrefix = hasFieldKey(entry, 'commandPrefix');

    const started = Boolean(rt?.started ?? runInfo);
    const enabled = rt?.desiredEnabled ?? rt?.enabled ?? true;
    const error = resolveRuntimeError(rt, summary);
    const connected = Boolean(summary?.connected ?? rt?.connected ?? (started && !error && !rt?.startPhase));

    rows.push({
      id,
      instanceId: entry.instanceId ?? rt?.instanceId,
      canonicalId: rt?.canonicalId || summary?.endpoint?.id || id,
      identityLabel: rt?.identity || '',
      connection,
      baseUrl: readStringField(entry, 'baseUrl'),
      path: readStringField(entry, 'path'),
      reconnectInterval: readStringField(entry, 'reconnect_interval'),
      heartbeatInterval: readStringField(entry, 'heartbeat_interval'),
      commandPrefix: hasPrefix ? readStringField(entry, 'commandPrefix') : '',
      hasCommandPrefixOverride: hasPrefix,
      tokenState: tokenMeta.state,
      rawTokenPreview: tokenMeta.preview,
      enabled,
      started,
      connected,
      statusLabel: summary?.status ?? rt?.status ?? (connected ? 'online' : started ? 'connecting' : 'offline'),
      ...(summary?.transportState ? { transportState: summary.transportState } : {}),
      ...(summary?.transportLabel ? { transportLabel: summary.transportLabel } : {}),
      ...(rt?.nextRetryAt ? { nextRetryAt: rt.nextRetryAt } : {}),
      ...(summary?.messageStats ? { messageStats: summary.messageStats } : {}),
      ...(error ? { error } : {}),
      driftKind: driftEntry?.kind,
      driftFields: Array.isArray(driftEntry?.fields) ? driftEntry.fields.map((item) => item.path) : [],
      chatUrl: buildMilkyScopeUrl(id),
    });
  }

  for (const rt of runtimeEndpoints) {
    if (!rt || rt.removed || !rt.endpointId || seen.has(rt.endpointId)) continue;
    seen.add(rt.endpointId);
    const summary = (rt.canonicalId ? summaryById.get(rt.canonicalId) : undefined) ?? summaryById.get(rt.endpointId);
    const driftEntry = driftById.get(rt.endpointId);
    const error = resolveRuntimeError(rt, summary);
    rows.push({
      id: rt.endpointId,
      instanceId: rt.instanceId,
      canonicalId: rt.canonicalId || summary?.endpoint?.id || rt.endpointId,
      identityLabel: rt.identity || '',
      connection: normalizeMilkyConnection(rt.mode ?? defaultMode),
      baseUrl: '',
      path: '',
      reconnectInterval: '',
      heartbeatInterval: '',
      commandPrefix: '',
      hasCommandPrefixOverride: false,
      tokenState: 'empty',
      rawTokenPreview: '',
      enabled: rt.desiredEnabled ?? rt.enabled ?? true,
      started: Boolean(rt.started),
      connected: Boolean(summary?.connected ?? rt.connected),
      statusLabel: summary?.status ?? rt.status ?? 'offline',
      ...(summary?.transportState ? { transportState: summary.transportState } : {}),
      ...(summary?.transportLabel ? { transportLabel: summary.transportLabel } : {}),
      ...(rt.nextRetryAt ? { nextRetryAt: rt.nextRetryAt } : {}),
      ...(summary?.messageStats ? { messageStats: summary.messageStats } : {}),
      ...(error ? { error } : {}),
      driftKind: driftEntry?.kind,
      driftFields: Array.isArray(driftEntry?.fields) ? driftEntry.fields.map((item) => item.path) : [],
      chatUrl: buildMilkyScopeUrl(rt.endpointId),
    });
  }

  return rows;
}

export function createEmptyMilkyForm(status?: MilkyStatusView): MilkyAccountFormState {
  const defaultConnection = normalizeMilkyConnection(status?.extra?.connection);
  const defaultReconnect = typeof status?.extra?.reconnect_interval === 'number'
    ? String(status.extra.reconnect_interval)
    : '5000';
  const defaultHeartbeat = typeof status?.extra?.heartbeat_interval === 'number'
    ? String(status.extra.heartbeat_interval)
    : '30000';
  const defaultPrefix = typeof status?.extra?.defaultCommandPrefix === 'string'
    ? status.extra.defaultCommandPrefix
    : '';
  return {
    mode: 'add',
    id: '',
    connection: defaultConnection,
    baseUrl: 'http://127.0.0.1:3000',
    path: '/milky/event',
    reconnectInterval: defaultReconnect,
    heartbeatInterval: defaultHeartbeat,
    accessToken: '',
    commandPrefix: defaultPrefix,
  };
}

export function createEditMilkyForm(account: MilkyAccountRow, status?: MilkyStatusView): MilkyAccountFormState {
  const fallbackPrefix = typeof status?.extra?.defaultCommandPrefix === 'string'
    ? status.extra.defaultCommandPrefix
    : '';
  return {
    mode: 'edit',
    instanceId: account.instanceId,
    originalId: account.id,
    id: account.id,
    connection: account.connection,
    baseUrl: account.baseUrl,
    path: account.path || '/milky/event',
    reconnectInterval: account.reconnectInterval,
    heartbeatInterval: account.heartbeatInterval,
    accessToken: account.tokenState === 'env'
      ? account.rawTokenPreview
      : account.tokenState === 'masked'
        ? '••••••'
        : '',
    commandPrefix: account.hasCommandPrefixOverride ? account.commandPrefix : fallbackPrefix,
  };
}

export function isMilkyIdentityReplaced(form: MilkyAccountFormState): boolean {
  if (form.mode !== 'edit') return false;
  return form.id.trim() !== (form.originalId ?? '').trim();
}

export function validateAndBuildMilkyPayload(
  form: MilkyAccountFormState,
  locale: ConsoleLocale,
): { ok: true; replacing: boolean; id: string; values: Record<string, string> } | { ok: false; error: string } {
  const id = form.id.trim();
  const baseUrl = form.baseUrl.trim();
  const replacing = isMilkyIdentityReplaced(form);
  const en = locale === 'en';
  const needsPath = form.connection === 'webhook' || form.connection === 'wss';
  const needsReconnect = form.connection === 'ws' || form.connection === 'sse';
  const needsHeartbeat = form.connection === 'ws' || form.connection === 'wss';

  if (!id) {
    return { ok: false, error: en ? 'Account ID is required.' : '请填写账号 ID。' };
  }
  if (!baseUrl || !/^https?:\/\//iu.test(baseUrl)) {
    return {
      ok: false,
      error: en ? 'Milky Base URL must start with http:// or https://.' : 'Milky HTTP 服务地址需以 http:// 或 https:// 开头。',
    };
  }
  if (needsPath && !form.path.trim()) {
    return {
      ok: false,
      error: en
        ? 'Webhook and Reverse WSS modes require a callback path (e.g. /milky/event).'
        : 'Webhook 与反向 WSS 模式必须填写回调路径（如 /milky/event）。',
    };
  }

  const reconnectRaw = form.reconnectInterval.trim();
  if (needsReconnect && reconnectRaw) {
    const val = Number(reconnectRaw);
    if (!Number.isFinite(val) || val < 500) {
      return {
        ok: false,
        error: en ? 'Reconnect interval must be ≥ 500 ms.' : '重连间隔需为不小于 500 的有效毫秒数。',
      };
    }
  }

  const heartbeatRaw = form.heartbeatInterval.trim();
  if (needsHeartbeat && heartbeatRaw) {
    const val = Number(heartbeatRaw);
    if (!Number.isFinite(val) || val < 500) {
      return {
        ok: false,
        error: en ? 'Heartbeat interval must be ≥ 500 ms.' : '心跳间隔需为不小于 500 的有效毫秒数。',
      };
    }
  }

  if ((form.mode === 'add' || replacing) && form.accessToken.trim() === '••••••') {
    return {
      ok: false,
      error: en
        ? 'Re-enter the real Access Token when replacing ID or creating an account.'
        : '新增或替换账号 ID 时不能提交遮蔽占位符，请重新填写 Access Token。',
    };
  }

  const values: Record<string, string> = {
    connection: form.connection,
    baseUrl,
    commandPrefix: form.commandPrefix,
  };

  if (needsPath) {
    values.path = normalizeIngressPath(form.path);
  }
  if (needsReconnect && reconnectRaw) {
    values.reconnect_interval = String(Math.round(Number(reconnectRaw)));
  }
  if (needsHeartbeat && heartbeatRaw) {
    values.heartbeat_interval = String(Math.round(Number(heartbeatRaw)));
  }
  const trimmedToken = form.accessToken.trim();
  if (trimmedToken && trimmedToken !== '••••••') {
    values.access_token = trimmedToken;
  }

  return { ok: true, replacing, id, values };
}

export function formatMilkyRpcError(error: unknown, locale: ConsoleLocale): string {
  const en = locale === 'en';
  if (error instanceof MilkyRpcError) {
    if (error.code === 'conflict') {
      return error.message.includes('迁移')
        ? error.message
        : en
          ? 'Account state changed concurrently; refreshed automatically. Please verify and retry.'
          : '账号清单已被其他操作更新，已自动刷新，请核对后重试。';
    }
    if (error.code === 'commit_unknown') {
      return en
        ? 'Submission result is unconfirmed; refresh before retrying to avoid duplicate mutations.'
        : '提交结果尚未确认，请先刷新核实状态后再操作，勿重复提交。';
    }
    if (error.code === 'forbidden') {
      return en ? 'Permission denied for Milky write operation.' : '当前账号缺少 Milky 管理写入权限。';
    }
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}
