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
  BilibiliLiveAccountFormValues,
  BilibiliLiveDriftEntry,
  BilibiliLiveDriftKind,
  BilibiliLiveDriftStatus,
  BilibiliLiveEndpointWorkbenchView,
  BilibiliLiveMergedRoom,
  BilibiliLiveNormalizedStatus,
  BilibiliLiveNormalizedWorkbench,
  BilibiliLiveSendMode,
  BilibiliLiveWorkbenchDefaults,
  BilibiliLiveWorkbenchResponse,
  ConsoleEndpointSummary,
  WorkbenchLocale,
} from './types.js';

const DRIFT_KINDS: ReadonlySet<BilibiliLiveDriftKind> = new Set(['config_only', 'snapshot_only', 'changed']);

export const EMPTY_BILIBILI_LIVE_DEFAULTS: BilibiliLiveWorkbenchDefaults = {
  sendMode: 'direct',
  maxLength: 20,
  maxChunks: 2,
  minSendIntervalSec: 5,
  apiBaseUrl: 'https://api.bilibili.com',
  liveApiBaseUrl: 'https://api.live.bilibili.com',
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

export async function resolveBilibiliLivePluginId(signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) return 'bilibili-live';
  try {
    const resolved = await resolvePluginId({ adapter: 'bilibili-live', fallback: 'bilibili-live' });
    return resolved || 'bilibili-live';
  } catch {
    return 'bilibili-live';
  }
}

export async function testBilibiliLiveEndpoint(
  adapterKey: string,
  endpointKey: string,
): Promise<AdapterConsoleConnectionTest> {
  return callConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
    adapter: adapterKey || 'bilibili-live',
    endpointKey,
  });
}

export async function importBilibiliLiveEndpoint(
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

export async function writebackBilibiliLiveEndpoints(
  pluginId: string,
  input: {
    readonly ids: readonly string[];
    readonly expectedGeneration?: number;
  },
): Promise<{ readonly message?: string }> {
  return callPluginRpc(pluginId, 'endpoint-writeback', input);
}

/** 从直播间 URL 或纯数字文本中提取 B 站直播间房号。 */
export function extractRoomIdInput(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d+$/u.test(trimmed)) return trimmed;
  const match = /live\.bilibili\.com\/(\d+)/iu.exec(trimmed);
  if (match?.[1]) return match[1];
  return trimmed;
}

/** 从浏览器 Cookie 整串中解析 SESSDATA、bili_jct、buvid3（仅解析需要的键）。 */
export function extractBilibiliCookieParts(rawCookie: string): {
  readonly sessdata?: string;
  readonly biliJct?: string;
  readonly buvid3?: string;
} {
  let sessdata: string | undefined;
  let biliJct: string | undefined;
  let buvid3: string | undefined;
  for (const part of rawCookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!val) continue;
    if (name === 'SESSDATA') sessdata = val;
    else if (name === 'bili_jct') biliJct = val;
    else if (name === 'buvid3') buvid3 = val;
  }
  return {
    ...(sessdata ? { sessdata } : {}),
    ...(biliJct ? { biliJct } : {}),
    ...(buvid3 ? { buvid3 } : {}),
  };
}

function intInRange(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function parseSendMode(raw: unknown, fallback: BilibiliLiveSendMode): BilibiliLiveSendMode {
  if (raw === 'off') return 'off';
  if (raw === 'direct') return 'direct';
  return fallback;
}

export function normalizeBilibiliLiveStatus(rawInput: unknown): BilibiliLiveNormalizedStatus {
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
    adapterKey: typeof raw.adapterKey === 'string' && raw.adapterKey ? raw.adapterKey : 'bilibili-live',
    displayName:
      typeof raw.displayName === 'string' && raw.displayName
        ? raw.displayName
        : typeof raw.adapterDisplayName === 'string' && raw.adapterDisplayName
          ? raw.adapterDisplayName
          : 'Bilibili 直播弹幕',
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

export function normalizeBilibiliLiveWorkbench(rawInput: unknown): BilibiliLiveNormalizedWorkbench {
  if (!rawInput || typeof rawInput !== 'object') {
    return { defaults: EMPTY_BILIBILI_LIVE_DEFAULTS, endpoints: [] };
  }
  const rec = rawInput as BilibiliLiveWorkbenchResponse;
  const rawDefaults = rec.defaults && typeof rec.defaults === 'object' ? rec.defaults : {};
  const defaults: BilibiliLiveWorkbenchDefaults = {
    sendMode: parseSendMode(rawDefaults.sendMode, EMPTY_BILIBILI_LIVE_DEFAULTS.sendMode),
    maxLength: intInRange(rawDefaults.maxLength, EMPTY_BILIBILI_LIVE_DEFAULTS.maxLength, 10, 100),
    maxChunks: intInRange(rawDefaults.maxChunks, EMPTY_BILIBILI_LIVE_DEFAULTS.maxChunks, 1, 5),
    minSendIntervalSec: intInRange(
      rawDefaults.minSendIntervalSec,
      EMPTY_BILIBILI_LIVE_DEFAULTS.minSendIntervalSec,
      2,
      3600,
    ),
    apiBaseUrl: typeof rawDefaults.apiBaseUrl === 'string' && rawDefaults.apiBaseUrl
      ? rawDefaults.apiBaseUrl
      : EMPTY_BILIBILI_LIVE_DEFAULTS.apiBaseUrl,
    liveApiBaseUrl: typeof rawDefaults.liveApiBaseUrl === 'string' && rawDefaults.liveApiBaseUrl
      ? rawDefaults.liveApiBaseUrl
      : EMPTY_BILIBILI_LIVE_DEFAULTS.liveApiBaseUrl,
  };
  const endpoints = Array.isArray(rec.endpoints)
    ? rec.endpoints.filter(
        (item): item is BilibiliLiveEndpointWorkbenchView => Boolean(item && typeof item === 'object' && typeof item.id === 'string'),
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

export function normalizeBilibiliLiveDrift(rawInput: unknown): BilibiliLiveDriftStatus {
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
  const entries: BilibiliLiveDriftEntry[] = [];
  if (Array.isArray(rec.entries)) {
    for (const item of rec.entries) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      if (typeof entry.id !== 'string' || !entry.id) continue;
      if (!DRIFT_KINDS.has(entry.kind as BilibiliLiveDriftKind)) continue;
      const fields = Array.isArray(entry.fields)
        ? entry.fields
            .map((field) => (field && typeof field === 'object' ? (field as { path?: unknown }).path : undefined))
            .filter((path): path is string => typeof path === 'string' && path.length > 0)
        : [];
      entries.push({
        id: entry.id,
        kind: entry.kind as BilibiliLiveDriftKind,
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

export function mergeBilibiliLiveRooms(
  status: BilibiliLiveNormalizedStatus,
  workbench: BilibiliLiveNormalizedWorkbench,
  summaries: readonly ConsoleEndpointSummary[],
): readonly BilibiliLiveMergedRoom[] {
  const defaults = workbench.defaults;
  const configuredByInstance = new Map<string, AdapterConsoleConfiguredEndpoint>();
  const configuredById = new Map<string, AdapterConsoleConfiguredEndpoint>();
  for (const cfg of status.configured) {
    if (cfg.instanceId) configuredByInstance.set(cfg.instanceId, cfg);
    configuredById.set(cfg.id, cfg);
  }

  const wbByInstance = new Map<string, BilibiliLiveEndpointWorkbenchView>();
  const wbById = new Map<string, BilibiliLiveEndpointWorkbenchView>();
  for (const item of workbench.endpoints) {
    if (item.instanceId) wbByInstance.set(item.instanceId, item);
    wbById.set(item.id, item);
  }

  const blSummaries = summaries.filter((item) => {
    const adapter = item.endpoint?.adapter ?? item.adapter;
    return adapter === 'bilibili-live' || adapter.startsWith('bilibili-live~') || adapter.startsWith('bilibili-live\0');
  });
  const summaryById = new Map<string, ConsoleEndpointSummary>();
  for (const item of blSummaries) {
    const id = item.endpoint?.id ?? item.name;
    if (id) summaryById.set(id, item);
  }

  const buildRoom = (params: {
    readonly id: string;
    readonly instanceId?: string;
    readonly canonicalId?: string;
    readonly rt?: AdapterRuntimeEndpointView;
    readonly wb?: BilibiliLiveEndpointWorkbenchView;
    readonly cfg?: AdapterConsoleConfiguredEndpoint;
  }): BilibiliLiveMergedRoom => {
    const { id, instanceId, canonicalId, rt, wb, cfg } = params;
    const rawValues: Record<string, string> = {
      ...(cfg?.values ?? {}),
      ...(rt?.values ?? {}),
    };
    const summary = summaryById.get(id) ?? (canonicalId ? summaryById.get(canonicalId) : undefined);
    const roomIdRaw = wb?.roomId ?? rawValues.roomId;
    const roomId = roomIdRaw && roomIdRaw !== '••••••' ? roomIdRaw : null;
    const hasSessdata = wb?.hasSessdata ?? Boolean(rawValues.sessdata);
    const hasBiliJct = wb?.hasBiliJct ?? Boolean(rawValues.biliJct);
    const hasBuvid3 = wb?.hasBuvid3 ?? Boolean(rawValues.buvid3);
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
      roomId,
      resolvedRoomId: wb?.resolvedRoomId ?? null,
      selfUid: wb?.selfUid ?? null,
      selfNickname: wb?.selfNickname ?? null,
      selfAvatar: wb?.selfAvatar ?? null,
      canWrite: wb?.canWrite ?? (hasSessdata && hasBiliJct),
      hasSessdata,
      hasBiliJct,
      hasBuvid3,
      sendMode: wb?.sendMode ?? parseSendMode(rawValues.sendMode, defaults.sendMode),
      maxLength: wb?.maxLength ?? intInRange(rawValues.maxLength, defaults.maxLength, 10, 100),
      maxChunks: wb?.maxChunks ?? intInRange(rawValues.maxChunks, defaults.maxChunks, 1, 5),
      minSendIntervalSec: wb?.minSendIntervalSec
        ?? intInRange(rawValues.minSendIntervalSec, defaults.minSendIntervalSec, 2, 3600),
      commandPrefix: wb?.commandPrefix ?? rawValues.commandPrefix ?? '',
      apiBaseUrl: wb?.apiBaseUrl ?? (rawValues.apiBaseUrl || defaults.apiBaseUrl),
      liveApiBaseUrl: wb?.liveApiBaseUrl ?? (rawValues.liveApiBaseUrl || defaults.liveApiBaseUrl),
      circuitBreaker: wb?.circuitBreaker ?? null,
      rawValues,
      ...(summary ? { summary } : {}),
    };
  };

  const results: BilibiliLiveMergedRoom[] = [];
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
      buildRoom({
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
      buildRoom({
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
        buildRoom({
          id: cfg.id,
          ...(cfg.instanceId ? { instanceId: cfg.instanceId } : {}),
          cfg,
        }),
      );
    }
  }

  return results;
}

export function emptyBilibiliLiveFormValues(
  defaults: BilibiliLiveWorkbenchDefaults = EMPTY_BILIBILI_LIVE_DEFAULTS,
): BilibiliLiveAccountFormValues {
  return {
    id: '',
    roomId: '',
    sessdata: '',
    biliJct: '',
    buvid3: '',
    sendMode: defaults.sendMode,
    maxLength: String(defaults.maxLength),
    maxChunks: String(defaults.maxChunks),
    minSendIntervalSec: String(defaults.minSendIntervalSec),
    commandPrefix: '',
    apiBaseUrl: defaults.apiBaseUrl,
    liveApiBaseUrl: defaults.liveApiBaseUrl,
    startAfterAdd: true,
  };
}

export function formValuesFromBilibiliLiveRoom(room: BilibiliLiveMergedRoom): BilibiliLiveAccountFormValues {
  return {
    id: room.id,
    roomId: room.roomId ?? '',
    sessdata: '',
    biliJct: '',
    buvid3: '',
    sendMode: room.sendMode,
    maxLength: String(room.maxLength),
    maxChunks: String(room.maxChunks),
    minSendIntervalSec: String(room.minSendIntervalSec),
    commandPrefix: room.commandPrefix,
    apiBaseUrl: room.apiBaseUrl,
    liveApiBaseUrl: room.liveApiBaseUrl,
    startAfterAdd: false,
  };
}

export function buildBilibiliLiveSaveValues(
  values: BilibiliLiveAccountFormValues,
  defaults: BilibiliLiveWorkbenchDefaults = EMPTY_BILIBILI_LIVE_DEFAULTS,
): Record<string, string> {
  const cleanedRoom = extractRoomIdInput(values.roomId);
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
  };
  if (values.sessdata.trim()) out.sessdata = values.sessdata.trim();
  if (values.biliJct.trim()) out.biliJct = values.biliJct.trim();
  if (values.buvid3.trim()) out.buvid3 = values.buvid3.trim();
  if (values.apiBaseUrl.trim()) out.apiBaseUrl = values.apiBaseUrl.trim();
  if (values.liveApiBaseUrl.trim()) out.liveApiBaseUrl = values.liveApiBaseUrl.trim();
  return out;
}

export function describeBilibiliLiveError(error: unknown, locale: WorkbenchLocale, action: string): string {
  if (error instanceof ConsoleRpcError) {
    if (error.code === 'forbidden') {
      return locale === 'en'
        ? `${action}: permission denied.`
        : `${action}：权限不足，请确认令牌包含 bilibili-live 读写权限。`;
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
