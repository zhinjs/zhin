import {
  apiFetch,
  handleUnauthorized,
  resolvePluginId,
  resolveSyncPluginId,
  type ConsoleEndpointSummary,
  type ConsoleLocale,
  getApiBase,
} from '@zhin.js/client';
import type {
  SatoriAccountFormState,
  SatoriAccountRow,
  SatoriConfiguredEntry,
  SatoriConnectionMode,
  SatoriConnectionTestResult,
  SatoriDriftEntry,
  SatoriDriftView,
  SatoriMutationResponse,
  SatoriRuntimeEndpoint,
  SatoriStatusView,
  SatoriWritebackResponse,
} from './types.js';

type AuthRequestSnapshot = Parameters<typeof handleUnauthorized>[0];

export const SATORI_IDENTITY_FIELDS = ['id', 'platform', 'userId'] as const;

export const SATORI_PLATFORM_PRESETS = [
  'chronocat',
  'qq',
  'onebot',
  'discord',
  'telegram',
  'kook',
] as const;

export class SatoriRpcError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(code: string, message: string, status?: number) {
    super(message);
    this.name = 'SatoriRpcError';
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
  const apiBase = getApiBase();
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
    throw new SatoriRpcError('unauthorized', 'Authentication required', 401);
  }

  const rawText = await res.text();
  let parsed: ConsoleRequestEnvelope<T> | null = null;
  if (rawText.trim()) {
    try {
      parsed = JSON.parse(rawText) as ConsoleRequestEnvelope<T>;
    } catch {
      throw new SatoriRpcError(
        'invalid_json',
        rawText.slice(0, 180) || `Invalid JSON (${res.status})`,
        res.status,
      );
    }
  }

  const explicitFailure = parsed?.success === false || parsed?.ok === false || Boolean(parsed?.error);
  if (!res.ok || explicitFailure) {
    const details = extractErrorDetails(parsed, res.status);
    throw new SatoriRpcError(details.code, details.message, res.status);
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

export async function resolveSatoriPluginId(explicit?: string): Promise<string> {
  if (explicit?.trim()) return explicit.trim();
  const sync = resolveSyncPluginId();
  if (sync) return sync;
  return (await resolvePluginId({ adapter: 'satori', fallback: 'root/satori' })) || 'root/satori';
}

export function fetchSatoriStatus(pluginId: string): Promise<SatoriStatusView> {
  return callPluginRpc<SatoriStatusView>(pluginId, 'status');
}

export function fetchSatoriDrift(pluginId: string): Promise<SatoriDriftView> {
  return callPluginRpc<SatoriDriftView>(pluginId, 'endpoint-drift');
}

export async function fetchSatoriEndpoints(): Promise<readonly ConsoleEndpointSummary[]> {
  const res = await callConsoleRpc<{ readonly endpoints?: readonly ConsoleEndpointSummary[] }>('endpoint.list', {});
  return Array.isArray(res?.endpoints) ? res.endpoints : [];
}

export function testSatoriEndpoint(endpointKey: string): Promise<SatoriConnectionTestResult> {
  return callConsoleRpc<SatoriConnectionTestResult>('endpoint.test', {
    adapter: 'satori',
    endpointKey,
  });
}

export function mutateSatoriAccount(
  pluginId: string,
  action: 'add' | 'update' | 'replace' | 'start' | 'stop' | 'remove' | 'import',
  payload: Readonly<Record<string, unknown>>,
): Promise<SatoriMutationResponse> {
  return callPluginRpc<SatoriMutationResponse>(pluginId, `endpoint-${action}`, payload);
}

export function writebackSatoriConfig(
  pluginId: string,
  ids: readonly string[],
  expectedGeneration?: number,
): Promise<SatoriWritebackResponse> {
  return callPluginRpc<SatoriWritebackResponse>(pluginId, 'endpoint-writeback', {
    ids: [...ids],
    ...(expectedGeneration !== undefined ? { expectedGeneration } : {}),
  });
}

export function isMigrationConflict(error: unknown): boolean {
  return error instanceof SatoriRpcError
    && error.code === 'conflict'
    && error.message.includes('迁移');
}

export function normalizeSatoriStatus(rawInput: unknown): SatoriStatusView {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    return {};
  }
  return rawInput as SatoriStatusView;
}

export function normalizeSatoriEndpoints(rawInput: unknown): readonly ConsoleEndpointSummary[] {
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

export function normalizeSatoriDrift(rawInput: unknown): SatoriDriftView {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    return {};
  }
  return rawInput as SatoriDriftView;
}

/** Generate a cryptographically random hex token using Web Crypto CSPRNG. */
export function generateSatoriToken(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('crypto.getRandomValues is unavailable');
}

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/u, '');
}

export function normalizeWebhookPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '/satori/webhook';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function buildSatoriApiPreview(baseUrl: string): string {
  const clean = normalizeBaseUrl(baseUrl) || 'http://127.0.0.1:5140';
  return `${clean}/v1/{resource}.{method}`;
}

export function buildSatoriWsPreview(baseUrl: string): string {
  const clean = normalizeBaseUrl(baseUrl) || 'http://127.0.0.1:5140';
  if (/^https?:\/\//iu.test(clean)) {
    return clean.replace(/^http/iu, 'ws');
  }
  if (/^wss?:\/\//iu.test(clean)) {
    return clean;
  }
  return `ws://${clean}`;
}

export function buildSatoriWebhookPreview(path: string, origin?: string): string {
  const resolvedOrigin = origin || getApiBase() || 'https://your-bot-host';
  return `${resolvedOrigin.replace(/\/+$/u, '')}${normalizeWebhookPath(path)}`;
}

export function buildSatoriScopeUrl(id: string): string {
  return `/scope/satori/${encodeURIComponent(id)}`;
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

function readStringField(entry: SatoriConfiguredEntry, key: string): string {
  const fromValues = entry.values && typeof entry.values === 'object'
    ? (entry.values as Record<string, unknown>)[key]
    : undefined;
  const direct = (entry as Record<string, unknown>)[key];
  const candidate = fromValues !== undefined ? fromValues : direct;
  if (candidate === undefined || candidate === null) return '';
  return String(candidate);
}

function hasFieldKey(entry: SatoriConfiguredEntry, key: string): boolean {
  if (entry.values && typeof entry.values === 'object' && Object.hasOwn(entry.values, key)) {
    return (entry.values as Record<string, unknown>)[key] !== undefined;
  }
  return Object.hasOwn(entry, key) && (entry as Record<string, unknown>)[key] !== undefined;
}

function detectTokenState(rawToken: string): { state: SatoriAccountRow['tokenState']; preview: string } {
  const trimmed = rawToken.trim();
  if (!trimmed) return { state: 'empty', preview: '' };
  if (/^\$\{[A-Z0-9_]+\}$/u.test(trimmed)) {
    return { state: 'env', preview: trimmed };
  }
  return { state: 'masked', preview: trimmed };
}

function resolveRuntimeError(
  rt: SatoriRuntimeEndpoint | undefined,
  summary: ConsoleEndpointSummary | undefined,
): string | undefined {
  if (rt?.error) return rt.error;
  if (summary?.lastError?.message) return summary.lastError.message;
  if (rt?.startFailure?.message) return rt.startFailure.message;
  if (rt?.startFailure?.code) return rt.startFailure.code;
  return undefined;
}

export function buildSatoriAccountRows(
  status: SatoriStatusView | undefined,
  endpoints: readonly ConsoleEndpointSummary[] | undefined,
  drift: SatoriDriftView | undefined,
): SatoriAccountRow[] {
  const safeStatus = normalizeSatoriStatus(status);
  const configuredList = Array.isArray(safeStatus.configured) ? safeStatus.configured : [];
  const runtimeEndpoints = Array.isArray(safeStatus.runtime?.endpoints) ? safeStatus.runtime.endpoints : [];
  const runningList = Array.isArray(safeStatus.running) ? safeStatus.running : [];
  const summaryList = normalizeSatoriEndpoints(endpoints);
  const driftEntries = Array.isArray(drift?.entries) ? drift.entries : [];

  const runtimeById = new Map<string, SatoriRuntimeEndpoint>();
  const runtimeByInstanceId = new Map<string, SatoriRuntimeEndpoint>();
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
    if (adapter && adapter !== 'satori' && !adapter.startsWith('satori~') && !adapter.startsWith('satori\0')) {
      continue;
    }
    if (item.endpoint?.id) summaryById.set(item.endpoint.id, item);
    if (item.name) summaryById.set(item.name, item);
  }

  const driftById = new Map<string, SatoriDriftEntry>();
  for (const entry of driftEntries) {
    if (entry?.id) driftById.set(entry.id, entry);
  }

  const defaultMode: SatoriConnectionMode = safeStatus.extra?.connection === 'webhook' ? 'webhook' : 'ws';
  const rows: SatoriAccountRow[] = [];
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

    const modeRaw = readStringField(entry, 'connection') || runInfo?.mode || rt?.mode || defaultMode;
    const connection: SatoriConnectionMode = modeRaw === 'webhook' ? 'webhook' : 'ws';
    const rawToken = readStringField(entry, 'token');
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
      platform: readStringField(entry, 'platform'),
      userId: readStringField(entry, 'userId'),
      connection,
      baseUrl: readStringField(entry, 'baseUrl'),
      path: readStringField(entry, 'path'),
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
      chatUrl: buildSatoriScopeUrl(id),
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
      platform: '',
      userId: '',
      connection: rt.mode === 'webhook' ? 'webhook' : defaultMode,
      baseUrl: '',
      path: '',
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
      chatUrl: buildSatoriScopeUrl(rt.endpointId),
    });
  }

  return rows;
}

/** Heartbeat interval (ms) shown for an account that does not set its own. */
export function defaultSatoriHeartbeat(status?: SatoriStatusView): string {
  return typeof status?.extra?.heartbeat_interval === 'number'
    ? String(status.extra.heartbeat_interval)
    : '10000';
}

export function createEmptySatoriForm(status?: SatoriStatusView): SatoriAccountFormState {
  const defaultConnection: SatoriConnectionMode = status?.extra?.connection === 'webhook' ? 'webhook' : 'ws';
  const defaultPrefix = typeof status?.extra?.defaultCommandPrefix === 'string'
    ? status.extra.defaultCommandPrefix
    : '';
  return {
    mode: 'add',
    id: '',
    platform: 'chronocat',
    userId: '',
    connection: defaultConnection,
    baseUrl: 'http://127.0.0.1:5140',
    path: '/satori/webhook',
    heartbeatInterval: defaultSatoriHeartbeat(status),
    token: '',
    commandPrefix: defaultPrefix,
  };
}

export function createEditSatoriForm(account: SatoriAccountRow, status?: SatoriStatusView): SatoriAccountFormState {
  const fallbackPrefix = typeof status?.extra?.defaultCommandPrefix === 'string'
    ? status.extra.defaultCommandPrefix
    : '';
  return {
    mode: 'edit',
    instanceId: account.instanceId,
    originalId: account.id,
    originalPlatform: account.platform,
    originalUserId: account.userId,
    id: account.id,
    platform: account.platform,
    userId: account.userId,
    connection: account.connection,
    baseUrl: account.baseUrl,
    path: account.path || '/satori/webhook',
    heartbeatInterval: account.heartbeatInterval,
    token: account.tokenState === 'env' ? account.rawTokenPreview : account.tokenState === 'masked' ? '••••••' : '',
    commandPrefix: account.hasCommandPrefixOverride ? account.commandPrefix : fallbackPrefix,
  };
}

export function isSatoriIdentityReplaced(form: SatoriAccountFormState): boolean {
  if (form.mode !== 'edit') return false;
  return (
    form.id.trim() !== (form.originalId ?? '').trim()
    || form.platform.trim() !== (form.originalPlatform ?? '').trim()
    || form.userId.trim() !== (form.originalUserId ?? '').trim()
  );
}

export function validateAndBuildSatoriPayload(
  form: SatoriAccountFormState,
  locale: ConsoleLocale,
): { ok: true; replacing: boolean; id: string; values: Record<string, string> } | { ok: false; error: string } {
  const id = form.id.trim();
  const platform = form.platform.trim();
  const userId = form.userId.trim();
  const baseUrl = form.baseUrl.trim();
  const replacing = isSatoriIdentityReplaced(form);
  const en = locale === 'en';

  if (!id) {
    return { ok: false, error: en ? 'Account ID is required.' : '请填写账号 ID。' };
  }
  if (!platform) {
    return { ok: false, error: en ? 'Satori platform identifier is required.' : '请填写 Satori 登录平台（platform）。' };
  }
  if (!userId) {
    return { ok: false, error: en ? 'Bot User ID is required.' : '请填写机器人 User ID。' };
  }
  if (!baseUrl || !/^https?:\/\//iu.test(baseUrl)) {
    return {
      ok: false,
      error: en ? 'Base URL must start with http:// or https://.' : 'Satori 服务地址需以 http:// 或 https:// 开头。',
    };
  }
  if (form.connection === 'webhook' && !form.path.trim()) {
    return {
      ok: false,
      error: en ? 'Webhook mode requires a callback path (e.g. /satori/webhook).' : 'Webhook 模式必须填写回调路径（如 /satori/webhook）。',
    };
  }
  const hbRaw = form.heartbeatInterval.trim();
  if (hbRaw) {
    const hb = Number(hbRaw);
    if (!Number.isFinite(hb) || hb < 500) {
      return {
        ok: false,
        error: en ? 'Heartbeat interval must be a number ≥ 500 ms.' : '心跳间隔需为不小于 500 的有效毫秒数。',
      };
    }
  }
  if ((form.mode === 'add' || replacing) && form.token.trim() === '••••••') {
    return {
      ok: false,
      error: en
        ? 'Re-enter the real Satori Token when replacing identity or adding an account.'
        : '新增或替换账号标识时不能提交遮蔽占位符，请重新填写 Satori Token。',
    };
  }

  const values: Record<string, string> = {
    connection: form.connection,
    baseUrl,
    commandPrefix: form.commandPrefix,
  };

  if (form.mode === 'add' || replacing) {
    values.platform = platform;
    values.userId = userId;
  }

  if (form.connection === 'webhook') {
    values.path = normalizeWebhookPath(form.path);
  }
  if (hbRaw) {
    values.heartbeat_interval = String(Math.round(Number(hbRaw)));
  }
  const trimmedToken = form.token.trim();
  if (trimmedToken && trimmedToken !== '••••••') {
    values.token = trimmedToken;
  }

  return { ok: true, replacing, id, values };
}

export function formatSatoriRpcError(error: unknown, locale: ConsoleLocale): string {
  const en = locale === 'en';
  if (error instanceof SatoriRpcError) {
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
      return en ? 'Permission denied for Satori write operation.' : '当前账号缺少 Satori 管理写入权限。';
    }
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}
