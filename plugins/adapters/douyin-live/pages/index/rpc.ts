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
  DouyinLiveAccountFormValues,
  DouyinLiveDriftEntry,
  DouyinLiveDriftKind,
  DouyinLiveDriftStatus,
  DouyinLiveEndpointWorkbenchView,
  DouyinLiveMergedRoom,
  DouyinLiveNormalizedStatus,
  DouyinLiveNormalizedWorkbench,
  DouyinLiveSendMode,
  DouyinLiveWorkbenchDefaults,
  DouyinLiveWorkbenchResponse,
  WorkbenchLocale,
} from './types.js';

const DRIFT_KINDS: ReadonlySet<DouyinLiveDriftKind> = new Set(['config_only', 'snapshot_only', 'changed']);

export const EMPTY_DOUYIN_LIVE_DEFAULTS: DouyinLiveWorkbenchDefaults = {
  sendMode: 'off',
  maxLength: 50,
  maxChunks: 2,
  minSendIntervalSec: 5,
  signerUrl: null,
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

export async function resolveDouyinLivePluginId(signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) return 'douyin-live';
  try {
    const resolved = await resolvePluginId({ adapter: 'douyin-live', fallback: 'douyin-live' });
    return resolved || 'douyin-live';
  } catch {
    return 'douyin-live';
  }
}

export async function testDouyinLiveEndpoint(
  adapterKey: string,
  endpointKey: string,
): Promise<AdapterConsoleConnectionTest> {
  return callConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
    adapter: adapterKey || 'douyin-live',
    endpointKey,
  });
}

export async function importDouyinLiveEndpoint(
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

export async function writebackDouyinLiveEndpoints(
  pluginId: string,
  input: {
    readonly ids: readonly string[];
    readonly expectedGeneration?: number;
  },
): Promise<{ readonly message?: string }> {
  return callPluginRpc(pluginId, 'endpoint-writeback', input);
}

/** 从直播间 URL 或纯数字文本中提取抖音直播间 web_rid。 */
export function extractDouyinWebRid(raw: string): string {
  const trimmed = raw.trim();
  if (/^[1-9]\d*$/u.test(trimmed)) return trimmed;
  const match = /live\.douyin\.com\/([1-9]\d*)/iu.exec(trimmed);
  if (match?.[1]) return match[1];
  return trimmed;
}

function intInRange(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function parseSendMode(raw: unknown, fallback: DouyinLiveSendMode): DouyinLiveSendMode {
  if (raw === 'direct') return 'direct';
  if (raw === 'off') return 'off';
  return fallback;
}

export function normalizeDouyinLiveStatus(rawInput: unknown): DouyinLiveNormalizedStatus {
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
    adapterKey: typeof raw.adapterKey === 'string' && raw.adapterKey ? raw.adapterKey : 'douyin-live',
    displayName:
      typeof raw.displayName === 'string' && raw.displayName
        ? raw.displayName
        : typeof raw.adapterDisplayName === 'string' && raw.adapterDisplayName
          ? raw.adapterDisplayName
          : '抖音直播弹幕',
    ...(typeof raw.docsUrl === 'string' && raw.docsUrl ? { docsUrl: raw.docsUrl } : {}),
    canAdd: raw.canAdd !== false,
    canRemove: raw.canRemove !== false,
    generation: typeof runtime?.generation === 'number' ? runtime.generation : undefined,
    revision: typeof runtime?.revision === 'number' || runtime?.revision === null ? runtime.revision : null,
    needsMigration: runtime?.needsMigration === true,
    canManage: runtime?.canManage ?? Boolean(runtime),
    canMigrate: runtime?.canMigrate === true,
    canUpdate: runtime?.canUpdate !== false,
    canReplace: runtime?.canReplace !== false,
    configured,
    runtimeEndpoints,
  };
}

export function normalizeDouyinLiveWorkbench(rawInput: unknown): DouyinLiveNormalizedWorkbench {
  const raw = rawInput && typeof rawInput === 'object'
    ? (rawInput as DouyinLiveWorkbenchResponse)
    : ({} as DouyinLiveWorkbenchResponse);
  const rawDefaults = raw.defaults && typeof raw.defaults === 'object' ? raw.defaults : {};
  const defaults: DouyinLiveWorkbenchDefaults = {
    sendMode: parseSendMode(rawDefaults.sendMode, EMPTY_DOUYIN_LIVE_DEFAULTS.sendMode),
    maxLength: intInRange(rawDefaults.maxLength, EMPTY_DOUYIN_LIVE_DEFAULTS.maxLength, 10, 100),
    maxChunks: intInRange(rawDefaults.maxChunks, EMPTY_DOUYIN_LIVE_DEFAULTS.maxChunks, 1, 5),
    minSendIntervalSec: intInRange(rawDefaults.minSendIntervalSec, EMPTY_DOUYIN_LIVE_DEFAULTS.minSendIntervalSec, 2, 3600),
    signerUrl: typeof rawDefaults.signerUrl === 'string' && rawDefaults.signerUrl ? rawDefaults.signerUrl : null,
  };
  const endpoints = Array.isArray(raw.endpoints)
    ? raw.endpoints.filter((item): item is DouyinLiveEndpointWorkbenchView => Boolean(item && typeof item === 'object'))
    : [];
  return {
    defaults,
    endpoints,
    generatedAt: typeof raw.generatedAt === 'number' ? raw.generatedAt : null,
  };
}

export function normalizeEndpointSummaries(rawInput: unknown): readonly ConsoleEndpointSummary[] {
  if (Array.isArray(rawInput)) {
    return rawInput.filter((item): item is ConsoleEndpointSummary => Boolean(item && typeof item === 'object'));
  }
  if (!rawInput || typeof rawInput !== 'object') return [];
  const rec = rawInput as { readonly endpoints?: unknown; readonly items?: unknown; readonly list?: unknown };
  const candidate = rec.endpoints ?? rec.items ?? rec.list;
  return Array.isArray(candidate)
    ? candidate.filter((item): item is ConsoleEndpointSummary => Boolean(item && typeof item === 'object'))
    : [];
}

export function normalizeDouyinLiveDrift(rawInput: unknown): DouyinLiveDriftStatus {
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
  const entries: DouyinLiveDriftEntry[] = [];
  if (Array.isArray(rec.entries)) {
    for (const item of rec.entries) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      if (typeof entry.id !== 'string' || !entry.id) continue;
      if (!DRIFT_KINDS.has(entry.kind as DouyinLiveDriftKind)) continue;
      const fields = Array.isArray(entry.fields)
        ? entry.fields
            .map((field) => (field && typeof field === 'object' ? (field as { path?: unknown }).path : undefined))
            .filter((path): path is string => typeof path === 'string' && path.length > 0)
        : [];
      entries.push({
        id: entry.id,
        kind: entry.kind as DouyinLiveDriftKind,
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

export function mergeDouyinLiveRooms(
  status: DouyinLiveNormalizedStatus,
  workbench: DouyinLiveNormalizedWorkbench,
  summaries: readonly ConsoleEndpointSummary[],
): readonly DouyinLiveMergedRoom[] {
  const defaults = workbench.defaults;
  const configuredByInstance = new Map<string, AdapterConsoleConfiguredEndpoint>();
  const configuredById = new Map<string, AdapterConsoleConfiguredEndpoint>();
  for (const cfg of status.configured) {
    if (cfg.instanceId) configuredByInstance.set(cfg.instanceId, cfg);
    configuredById.set(cfg.id, cfg);
  }

  const wbByInstance = new Map<string, DouyinLiveEndpointWorkbenchView>();
  const wbById = new Map<string, DouyinLiveEndpointWorkbenchView>();
  for (const item of workbench.endpoints) {
    if (item.instanceId) wbByInstance.set(item.instanceId, item);
    wbById.set(item.id, item);
  }

  const dySummaries = summaries.filter((item) => {
    const adapter = item.endpoint?.adapter ?? item.adapter;
    return adapter === 'douyin-live' || adapter.startsWith('douyin-live~') || adapter.startsWith('douyin-live\0');
  });
  const summaryById = new Map<string, ConsoleEndpointSummary>();
  for (const item of dySummaries) {
    const id = item.endpoint?.id ?? item.name;
    if (id) summaryById.set(id, item);
  }

  const buildRoom = (params: {
    readonly id: string;
    readonly instanceId?: string;
    readonly canonicalId?: string;
    readonly rt?: AdapterRuntimeEndpointView;
    readonly wb?: DouyinLiveEndpointWorkbenchView;
    readonly cfg?: AdapterConsoleConfiguredEndpoint;
  }): DouyinLiveMergedRoom => {
    const { id, instanceId, canonicalId, rt, wb, cfg } = params;
    const rawValues: Record<string, string> = {
      ...(cfg?.values ?? {}),
      ...(rt?.values ?? {}),
    };
    const summary = summaryById.get(id) ?? (canonicalId ? summaryById.get(canonicalId) : undefined);
    const roomIdRaw = wb?.roomId ?? rawValues.roomId;
    const roomId = roomIdRaw && roomIdRaw !== '••••••' ? roomIdRaw : null;
    const signerRaw = wb?.signerUrl ?? (rawValues.signerUrl && rawValues.signerUrl !== '••••••' ? rawValues.signerUrl : defaults.signerUrl);
    const signerUrl = typeof signerRaw === 'string' && signerRaw ? signerRaw : null;
    let signerHost = wb?.signerHost ?? null;
    if (!signerHost && signerUrl) {
      try {
        signerHost = new URL(signerUrl).host;
      } catch {
        signerHost = null;
      }
    }
    const hasCookie = wb?.hasCookie ?? Boolean(rawValues.cookie);
    const canSign = wb?.canSign ?? Boolean(signerUrl);

    return {
      id,
      ...(instanceId ? { instanceId } : {}),
      ...(canonicalId ? { canonicalId } : {}),
      desiredEnabled: wb?.desiredEnabled ?? rt?.desiredEnabled ?? false,
      started: wb?.started ?? rt?.started ?? summary?.connected ?? false,
      open: wb?.open ?? rt?.open ?? summary?.connected ?? false,
      stopped: wb?.stopped ?? rt?.stopped ?? !(wb?.started ?? rt?.started ?? false),
      startPhase: wb?.startPhase ?? rt?.startPhase ?? null,
      startAttempt: wb?.startAttempt ?? rt?.startAttempt ?? 0,
      startFailure: wb?.startFailure ?? rt?.startFailure ?? null,
      roomId,
      internalRoomId: wb?.internalRoomId ?? null,
      hasCookie,
      hasTtwid: wb?.hasTtwid ?? false,
      canSign,
      signerUrl,
      signerHost,
      sendMode: parseSendMode(wb?.sendMode ?? rawValues.sendMode, defaults.sendMode),
      maxLength: intInRange(wb?.maxLength ?? rawValues.maxLength, defaults.maxLength, 10, 100),
      maxChunks: intInRange(wb?.maxChunks ?? rawValues.maxChunks, defaults.maxChunks, 1, 5),
      minSendIntervalSec: intInRange(wb?.minSendIntervalSec ?? rawValues.minSendIntervalSec, defaults.minSendIntervalSec, 2, 3600),
      commandPrefix: wb?.commandPrefix ?? rawValues.commandPrefix ?? '',
      ...(summary ? { summary } : {}),
      inRuntime: Boolean(rt || wb),
      inConfigured: Boolean(cfg),
      rawValues,
    };
  };

  const results: DouyinLiveMergedRoom[] = [];
  const seenInstances = new Set<string>();
  const seenIds = new Set<string>();

  for (const rt of status.runtimeEndpoints) {
    if (rt.removed) continue;
    const id = rt.endpointId || rt.id || rt.instanceId;
    const wb = wbByInstance.get(rt.instanceId) ?? wbById.get(id);
    const cfg = configuredByInstance.get(rt.instanceId) ?? configuredById.get(id);
    results.push(
      buildRoom({
        id: wb?.id ?? id,
        instanceId: rt.instanceId,
        ...(rt.canonicalId ? { canonicalId: rt.canonicalId } : {}),
        rt,
        ...(wb ? { wb } : {}),
        ...(cfg ? { cfg } : {}),
      }),
    );
    seenInstances.add(rt.instanceId);
    seenIds.add(wb?.id ?? id);
  }

  for (const wb of workbench.endpoints) {
    if (seenInstances.has(wb.instanceId) || seenIds.has(wb.id)) continue;
    const cfg = configuredByInstance.get(wb.instanceId) ?? configuredById.get(wb.id);
    results.push(
      buildRoom({
        id: wb.id,
        instanceId: wb.instanceId,
        wb,
        ...(cfg ? { cfg } : {}),
      }),
    );
    seenInstances.add(wb.instanceId);
    seenIds.add(wb.id);
  }

  for (const cfg of status.configured) {
    if ((cfg.instanceId && seenInstances.has(cfg.instanceId)) || seenIds.has(cfg.id)) continue;
    results.push(
      buildRoom({
        id: cfg.id,
        ...(cfg.instanceId ? { instanceId: cfg.instanceId } : {}),
        cfg,
      }),
    );
    seenIds.add(cfg.id);
  }

  return results;
}

export function emptyDouyinLiveFormValues(
  defaults: DouyinLiveWorkbenchDefaults = EMPTY_DOUYIN_LIVE_DEFAULTS,
): DouyinLiveAccountFormValues {
  return {
    id: '',
    roomId: '',
    cookie: '',
    signerUrl: defaults.signerUrl ?? '',
    sendMode: defaults.sendMode,
    maxLength: String(defaults.maxLength),
    maxChunks: String(defaults.maxChunks),
    minSendIntervalSec: String(defaults.minSendIntervalSec),
    commandPrefix: '',
    startAfterAdd: true,
  };
}

export function formValuesFromDouyinLiveRoom(room: DouyinLiveMergedRoom): DouyinLiveAccountFormValues {
  return {
    id: room.id,
    roomId: room.roomId ?? '',
    cookie: '',
    signerUrl: room.signerUrl ?? '',
    sendMode: room.sendMode,
    maxLength: String(room.maxLength),
    maxChunks: String(room.maxChunks),
    minSendIntervalSec: String(room.minSendIntervalSec),
    commandPrefix: room.commandPrefix,
    startAfterAdd: false,
  };
}

export function buildDouyinLiveSaveValues(
  values: DouyinLiveAccountFormValues,
  defaults: DouyinLiveWorkbenchDefaults = EMPTY_DOUYIN_LIVE_DEFAULTS,
): Record<string, string> {
  const cleanedRoom = extractDouyinWebRid(values.roomId);
  const lenNum = Number(values.maxLength.trim() || String(defaults.maxLength));
  const chunksNum = Number(values.maxChunks.trim() || String(defaults.maxChunks));
  const intervalNum = Number(values.minSendIntervalSec.trim() || String(defaults.minSendIntervalSec));
  const out: Record<string, string> = {
    roomId: cleanedRoom,
    sendMode: values.sendMode,
    maxLength: String(Math.floor(lenNum)),
    maxChunks: String(Math.floor(chunksNum)),
    minSendIntervalSec: String(Math.floor(intervalNum)),
    commandPrefix: values.commandPrefix,
    signerUrl: values.signerUrl.trim(),
  };
  if (values.cookie.trim()) {
    out.cookie = values.cookie.trim();
  }
  return out;
}

export function describeDouyinLiveError(error: unknown, locale: WorkbenchLocale, action: string): string {
  if (error instanceof ConsoleRpcError) {
    if (error.code === 'forbidden') {
      return locale === 'en'
        ? `${action}: permission denied.`
        : `${action}：权限不足，请确认令牌包含 douyin-live 读写权限。`;
    }
    if (error.code === 'conflict') {
      return locale === 'en'
        ? `${action}: account state changed, please refresh and retry.`
        : `${action}：账号清单或配置版本已变化，请刷新后再试。`;
    }
    if (error.code === 'commit_unknown') {
      return locale === 'en'
        ? `${action}: commit status unknown, please refresh first.`
        : `${action}：提交结果尚未确认，请先刷新核实，切勿重复提交。`;
    }
    return `${action}：${error.message}`;
  }
  if (error instanceof Error && error.message) {
    return `${action}：${error.message}`;
  }
  return locale === 'en' ? `${action}: unknown error` : `${action}：发生未知错误`;
}
