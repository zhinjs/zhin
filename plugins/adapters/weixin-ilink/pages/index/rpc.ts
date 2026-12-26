import { apiFetch, PluginRpcError } from '@zhin.js/client';
import type {
  AdapterConsoleActionView,
  AdapterConsoleConfiguredEndpoint,
  AdapterConsoleConnectionTest,
  AdapterConsoleFieldView,
  AdapterConsoleRuntimeEndpoint,
  AdapterConsoleStatus,
  ConsoleEndpointSummary,
  ConsoleLoginChallenge,
  ConsoleLoginFlow,
  IlinkConsoleQrPhase,
  WeixinAccountFormValues,
  WeixinAccountHealthProfile,
  WeixinCommandPrefixMode,
  WeixinConfigDriftEntry,
  WeixinConfigDriftView,
  WeixinConsoleQrStatus,
  WeixinIlinkHealthSnapshot,
  WeixinIlinkSdkLogLevel,
  WeixinMergedAccount,
  WeixinNormalizedStatus,
} from './types.js';

const QR_PHASES: ReadonlySet<IlinkConsoleQrPhase> = new Set([
  'idle',
  'waiting',
  'scanned',
  'saved',
  'needs_save',
  'expired',
  'cancelled',
  'failed',
]);

const POLL_STATES: ReadonlySet<WeixinIlinkHealthSnapshot['pollingState']> = new Set([
  'idle',
  'logging_in',
  'polling',
  'paused',
  'stopped',
]);

const LOG_LEVELS: ReadonlySet<WeixinIlinkSdkLogLevel> = new Set([
  'off',
  'error',
  'warn',
  'info',
  'debug',
]);

const DRIFT_KINDS: ReadonlySet<WeixinConfigDriftEntry['kind']> = new Set([
  'config_only',
  'snapshot_only',
  'changed',
]);

interface ConsoleEnvelope {
  readonly success?: boolean;
  readonly error?: unknown;
  readonly code?: unknown;
  readonly data?: unknown;
}

function nextRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return String(Date.now());
}

async function sendConsoleRequest<T>(payload: Readonly<Record<string, unknown>>): Promise<T> {
  const res = await apiFetch('/api/console/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const text = await res.text().catch(() => '');
  let parsed: ConsoleEnvelope | null = null;
  if (text.trim()) {
    try {
      const candidate = JSON.parse(text) as unknown;
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate as ConsoleEnvelope;
      }
    } catch {
      parsed = null;
    }
  }
  if (!res.ok || !parsed?.success) {
    const trimmed = text.trim();
    const fallbackText = !parsed && trimmed && !trimmed.startsWith('<') ? trimmed.slice(0, 200) : '';
    const message = (typeof parsed?.error === 'string' && parsed.error.trim())
      || (res.status === 401 ? '登录凭证已失效，请重新登录' : '')
      || fallbackText
      || `HTTP ${res.status}`;
    const code = (typeof parsed?.code === 'string' && parsed.code.trim())
      || (res.status === 401
        ? 'unauthorized'
        : res.status === 403
          ? 'forbidden'
          : res.ok && !parsed
            ? 'invalid_response'
            : 'failed');
    throw new PluginRpcError(message, code, res.status);
  }
  return parsed.data as T;
}

export async function callConsoleRpc<T>(
  type: string,
  data?: Readonly<Record<string, unknown>>,
): Promise<T> {
  return sendConsoleRequest<T>({
    type,
    requestId: nextRequestId(),
    ...(data ?? {}),
  });
}

export async function callPluginRpc<T>(
  pluginId: string,
  method: string,
  data?: Readonly<Record<string, unknown>>,
): Promise<T> {
  return sendConsoleRequest<T>({
    type: `plugin.${pluginId}.${method}`,
    requestId: nextRequestId(),
    ...(data === undefined ? {} : { data }),
  });
}

export function normalizeWeixinStatus(rawInput: unknown): WeixinNormalizedStatus {
  const raw = rawInput && typeof rawInput === 'object' ? (rawInput as AdapterConsoleStatus) : ({} as AdapterConsoleStatus);
  const runtime = raw.runtime && typeof raw.runtime === 'object' ? raw.runtime : undefined;
  const extra = raw.extra && typeof raw.extra === 'object' ? (raw.extra as Record<string, unknown>) : {};
  const runtimeEndpoints: readonly AdapterConsoleRuntimeEndpoint[] = Array.isArray(runtime?.endpoints)
    ? runtime.endpoints
    : [];
  const configured: readonly AdapterConsoleConfiguredEndpoint[] = Array.isArray(raw.configured)
    ? raw.configured
    : [];
  const fields: readonly AdapterConsoleFieldView[] = Array.isArray(raw.fields) ? raw.fields : [];
  const actions: readonly AdapterConsoleActionView[] = Array.isArray(raw.actions) ? raw.actions : [];

  const qrState = typeof extra.qrState === 'string' && QR_PHASES.has(extra.qrState as IlinkConsoleQrPhase)
    ? (extra.qrState as IlinkConsoleQrPhase)
    : 'idle';

  const qr: WeixinConsoleQrStatus = {
    state: qrState,
    ...(typeof extra.qrUrl === 'string' && extra.qrUrl ? { url: extra.qrUrl } : {}),
    ...(typeof extra.qrStartedAt === 'number' && Number.isFinite(extra.qrStartedAt) ? { startedAt: extra.qrStartedAt } : {}),
    ...(typeof extra.qrExpiresAt === 'number' && Number.isFinite(extra.qrExpiresAt) ? { expiresAt: extra.qrExpiresAt } : {}),
    refreshCount: typeof extra.qrRefreshCount === 'number' && Number.isFinite(extra.qrRefreshCount)
      ? extra.qrRefreshCount
      : 0,
    ...(typeof extra.qrTargetInstanceId === 'string' && extra.qrTargetInstanceId ? { targetInstanceId: extra.qrTargetInstanceId } : {}),
    ...(typeof extra.qrEndpointId === 'string' && extra.qrEndpointId ? { endpointId: extra.qrEndpointId } : {}),
    ...(typeof extra.qrSavedEndpointId === 'string' && extra.qrSavedEndpointId ? { savedEndpointId: extra.qrSavedEndpointId } : {}),
    ...(typeof extra.qrError === 'string' && extra.qrError ? { error: extra.qrError } : {}),
    needsSave: extra.qrNeedsSave === true,
  };

  return {
    adapterKey: typeof raw.adapterKey === 'string' && raw.adapterKey ? raw.adapterKey : 'weixin-ilink',
    displayName: typeof raw.displayName === 'string' && raw.displayName ? raw.displayName : '微信 iLink',
    ...(typeof raw.docsUrl === 'string' ? { docsUrl: raw.docsUrl } : {}),
    fields,
    actions,
    canAdd: raw.canAdd === true,
    canRemove: raw.canRemove === true,
    configured,
    needsMigration: runtime?.needsMigration === true,
    canManage: runtime?.canManage === true,
    canMigrate: runtime?.canMigrate === true,
    canUpdate: runtime?.canUpdate === true,
    canReplace: runtime?.canReplace === true,
    ...(typeof runtime?.generation === 'number' ? { generation: runtime.generation } : {}),
    revision: typeof runtime?.revision === 'number' ? runtime.revision : null,
    runtimeEndpoints,
    qr,
    raw,
  };
}

export function normalizeWeixinDrift(rawInput: unknown): WeixinConfigDriftView {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    return { canImport: false, canWriteback: false, entries: [] };
  }
  const rec = rawInput as Record<string, unknown>;
  const rawEntries = Array.isArray(rec.entries) ? rec.entries : [];
  const entries: WeixinConfigDriftEntry[] = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.id !== 'string' || !entry.id) continue;
    const kind = typeof entry.kind === 'string' && DRIFT_KINDS.has(entry.kind as WeixinConfigDriftEntry['kind'])
      ? (entry.kind as WeixinConfigDriftEntry['kind'])
      : undefined;
    if (!kind) continue;
    // Added in the Console and never in the file: runs as intended, not a difference.
    if (kind === 'snapshot_only' && entry.origin === 'console') continue;
    const fields = Array.isArray(entry.fields)
      ? entry.fields
          .map((field) => (field && typeof field === 'object' ? (field as { path?: unknown }).path : undefined))
          .filter((path): path is string => typeof path === 'string' && path !== '')
      : undefined;
    entries.push({
      id: entry.id,
      kind,
      ...(typeof entry.desiredEnabled === 'boolean' ? { desiredEnabled: entry.desiredEnabled } : {}),
      ...(fields?.length ? { fields } : {}),
    });
  }
  return {
    ...(typeof rec.configPath === 'string' && rec.configPath ? { configPath: rec.configPath } : {}),
    canImport: rec.canImport === true,
    canWriteback: rec.canWriteback === true,
    entries,
  };
}

export function normalizeIlinkHealth(rawInput: unknown): Readonly<Record<string, WeixinAccountHealthProfile>> {
  if (!rawInput || typeof rawInput !== 'object') return {};
  const mapObj = (rawInput as { endpoints?: unknown }).endpoints;
  if (!mapObj || typeof mapObj !== 'object' || Array.isArray(mapObj)) return {};
  const out: Record<string, WeixinAccountHealthProfile> = {};
  for (const [instanceId, item] of Object.entries(mapObj as Record<string, unknown>)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const pollingState = POLL_STATES.has(rec.pollingState as WeixinIlinkHealthSnapshot['pollingState'])
      ? (rec.pollingState as WeixinIlinkHealthSnapshot['pollingState'])
      : 'idle';
    const logLevel = LOG_LEVELS.has(rec.logLevel as WeixinIlinkSdkLogLevel)
      ? (rec.logLevel as WeixinIlinkSdkLogLevel)
      : undefined;
    out[instanceId] = {
      id: typeof rec.id === 'string' ? rec.id : instanceId,
      instanceId,
      pollingState,
      consecutivePollFailures: typeof rec.consecutivePollFailures === 'number' && Number.isFinite(rec.consecutivePollFailures)
        ? rec.consecutivePollFailures
        : 0,
      ...(typeof rec.lastPollAt === 'number' && Number.isFinite(rec.lastPollAt) ? { lastPollAt: rec.lastPollAt } : {}),
      ...(typeof rec.lastSuccessPollAt === 'number' && Number.isFinite(rec.lastSuccessPollAt) ? { lastSuccessPollAt: rec.lastSuccessPollAt } : {}),
      ...(typeof rec.sessionPausedUntil === 'number' && Number.isFinite(rec.sessionPausedUntil) ? { sessionPausedUntil: rec.sessionPausedUntil } : {}),
      ...(typeof rec.lastPollError === 'string' ? { lastPollError: rec.lastPollError } : {}),
      ...(typeof rec.ilinkUserId === 'string' ? { ilinkUserId: rec.ilinkUserId } : {}),
      ...(typeof rec.botAgent === 'string' ? { botAgent: rec.botAgent } : {}),
      ...(typeof rec.baseUrl === 'string' ? { baseUrl: rec.baseUrl } : {}),
      ...(typeof rec.cdnBaseUrl === 'string' ? { cdnBaseUrl: rec.cdnBaseUrl } : {}),
      ...(typeof rec.longPollTimeoutMs === 'number' && Number.isFinite(rec.longPollTimeoutMs) ? { longPollTimeoutMs: rec.longPollTimeoutMs } : {}),
      ...(logLevel ? { logLevel } : {}),
      ...(typeof rec.commandPrefix === 'string' ? { commandPrefix: rec.commandPrefix } : {}),
    };
  }
  return out;
}

export function normalizeEndpointSummaries(rawInput: unknown): readonly ConsoleEndpointSummary[] {
  if (!rawInput || typeof rawInput !== 'object') return [];
  const list = (rawInput as { endpoints?: unknown }).endpoints;
  if (!Array.isArray(list)) return [];
  return list.filter((item): item is ConsoleEndpointSummary => Boolean(item && typeof item === 'object'));
}

export function normalizeLoginFlows(rawInput: unknown): readonly ConsoleLoginFlow[] {
  if (!rawInput || typeof rawInput !== 'object') return [];
  const list = (rawInput as { flows?: unknown }).flows;
  if (!Array.isArray(list)) return [];
  return list.filter((flow): flow is ConsoleLoginFlow => {
    if (!flow || typeof flow !== 'object') return false;
    const item = flow as ConsoleLoginFlow;
    return item.adapter === 'weixin-ilink'
      || (typeof item.adapter === 'string' && item.adapter.startsWith('weixin-ilink~'));
  });
}

export function extractChallengeQrUrl(challenge: ConsoleLoginChallenge | undefined): string | null {
  if (!challenge) return null;
  if (challenge.media?.qrImage) return challenge.media.qrImage;
  if (challenge.media?.link?.url) return challenge.media.link.url;
  if (Array.isArray(challenge.blocks)) {
    for (const block of challenge.blocks) {
      if (block.kind === 'link' && block.url) return block.url;
    }
  }
  return null;
}

export function activeChallengeOfFlow(flow: ConsoleLoginFlow | undefined): ConsoleLoginChallenge | undefined {
  if (!flow || !Array.isArray(flow.steps)) return undefined;
  for (let i = flow.steps.length - 1; i >= 0; i -= 1) {
    const step = flow.steps[i];
    if (step?.status === 'active' && step.challenge) return step.challenge;
  }
  return undefined;
}

export function mergeWeixinAccounts(
  status: WeixinNormalizedStatus,
  healthMap: Readonly<Record<string, WeixinAccountHealthProfile>>,
  summaries: readonly ConsoleEndpointSummary[],
  flows: readonly ConsoleLoginFlow[],
): readonly WeixinMergedAccount[] {
  if (!status || typeof status !== 'object') return [];
  const safeHealth = healthMap && typeof healthMap === 'object' ? healthMap : {};
  const safeSummaries = Array.isArray(summaries) ? summaries : [];
  const safeFlows = Array.isArray(flows) ? flows : [];

  const configuredByInstance = new Map<string, AdapterConsoleConfiguredEndpoint>();
  const configuredById = new Map<string, AdapterConsoleConfiguredEndpoint>();
  for (const cfg of status.configured ?? []) {
    if (!cfg || typeof cfg.id !== 'string') continue;
    if (cfg.instanceId) configuredByInstance.set(cfg.instanceId, cfg);
    configuredById.set(cfg.id, cfg);
  }

  const ilinkSummaries = safeSummaries.filter((item) => {
    const adapter = item.endpoint?.adapter ?? item.adapter;
    return adapter === 'weixin-ilink'
      || (typeof adapter === 'string' && (adapter.startsWith('weixin-ilink~') || adapter.startsWith('weixin-ilink\0')));
  });
  const summaryById = new Map<string, ConsoleEndpointSummary>();
  for (const item of ilinkSummaries) {
    const id = item.endpoint?.id ?? item.name;
    if (id) summaryById.set(id, item);
  }

  const flowByKey = new Map<string, ConsoleLoginFlow>();
  for (const flow of safeFlows) {
    const prev = flowByKey.get(flow.endpointKey);
    if (!prev || flow.revision > prev.revision) flowByKey.set(flow.endpointKey, flow);
  }

  const runtimeEndpoints = Array.isArray(status.runtimeEndpoints) ? status.runtimeEndpoints : [];
  if (runtimeEndpoints.length > 0) {
    return runtimeEndpoints
      .filter(ep => !ep.removed)
      .map((ep) => {
        const cfg = configuredByInstance.get(ep.instanceId) ?? configuredById.get(ep.endpointId);
        return {
          id: ep.endpointId,
          instanceId: ep.instanceId,
          canonicalId: ep.canonicalId,
          desiredEnabled: ep.desiredEnabled,
          started: ep.started,
          admitted: ep.admitted,
          values: cfg?.values ?? {},
          health: safeHealth[ep.instanceId],
          summary: summaryById.get(ep.endpointId) ?? summaryById.get(ep.canonicalId),
          loginFlow: flowByKey.get(ep.endpointId) ?? flowByKey.get(ep.canonicalId),
        };
      });
  }

  return (status.configured ?? []).map(cfg => ({
    id: cfg.id,
    ...(cfg.instanceId ? { instanceId: cfg.instanceId } : {}),
    desiredEnabled: Boolean(summaryById.get(cfg.id)?.connected),
    started: Boolean(summaryById.get(cfg.id)?.connected),
    admitted: true,
    values: cfg.values ?? {},
    ...(cfg.instanceId ? { health: safeHealth[cfg.instanceId] } : {}),
    summary: summaryById.get(cfg.id),
    loginFlow: flowByKey.get(cfg.id),
  }));
}

export function sortWeixinAccountsForRail(
  accounts: readonly WeixinMergedAccount[],
  qrTargetInstanceId?: string,
  qrActive?: boolean,
): readonly WeixinMergedAccount[] {
  return [...accounts].sort((a, b) => {
    const aPending = (qrActive && qrTargetInstanceId && a.instanceId === qrTargetInstanceId)
      || a.loginFlow?.state === 'active'
      || a.health?.pollingState === 'logging_in'
      ? 1
      : 0;
    const bPending = (qrActive && qrTargetInstanceId && b.instanceId === qrTargetInstanceId)
      || b.loginFlow?.state === 'active'
      || b.health?.pollingState === 'logging_in'
      ? 1
      : 0;
    if (aPending !== bPending) return bPending - aPending;
    const aOnline = a.summary?.connected ? 1 : 0;
    const bOnline = b.summary?.connected ? 1 : 0;
    if (aOnline !== bOnline) return bOnline - aOnline;
    return 0;
  });
}

export function emptyWeixinFormValues(): WeixinAccountFormValues {
  return {
    id: '',
    botToken: '',
    prefixMode: 'inherit',
    commandPrefix: '',
    logLevel: 'warn',
    botAgent: '',
    baseUrl: 'https://ilinkai.weixin.qq.com',
    cdnBaseUrl: 'https://novac2c.cdn.weixin.qq.com/c2c',
    longPollTimeoutMs: '35000',
  };
}

export function formValuesFromWeixinAccount(account: WeixinMergedAccount): WeixinAccountFormValues {
  const health = account.health;
  const values = account.values ?? {};
  const rawLogLevel = health?.logLevel ?? values.logLevel;
  const logLevel: WeixinIlinkSdkLogLevel = LOG_LEVELS.has(rawLogLevel as WeixinIlinkSdkLogLevel)
    ? (rawLogLevel as WeixinIlinkSdkLogLevel)
    : 'warn';

  const effectivePrefix = health?.commandPrefix !== undefined
    ? health.commandPrefix
    : typeof values.commandPrefix === 'string'
      ? values.commandPrefix
      : undefined;
  let prefixMode: WeixinCommandPrefixMode = 'inherit';
  let commandPrefix = '';
  if (effectivePrefix === '') {
    prefixMode = 'none';
  } else if (typeof effectivePrefix === 'string' && effectivePrefix.length > 0) {
    prefixMode = 'custom';
    commandPrefix = effectivePrefix;
  }

  return {
    id: account.id,
    botToken: '',
    prefixMode,
    commandPrefix,
    logLevel,
    botAgent: health?.botAgent ?? (typeof values.botAgent === 'string' ? values.botAgent : ''),
    baseUrl: health?.baseUrl ?? (typeof values.baseUrl === 'string' && values.baseUrl ? values.baseUrl : 'https://ilinkai.weixin.qq.com'),
    cdnBaseUrl: health?.cdnBaseUrl ?? (typeof values.cdnBaseUrl === 'string' && values.cdnBaseUrl ? values.cdnBaseUrl : 'https://novac2c.cdn.weixin.qq.com/c2c'),
    longPollTimeoutMs: health?.longPollTimeoutMs !== undefined
      ? String(health.longPollTimeoutMs)
      : (typeof values.longPollTimeoutMs === 'string' && values.longPollTimeoutMs ? values.longPollTimeoutMs : '35000'),
  };
}

export function buildWeixinEndpointValues(
  form: WeixinAccountFormValues,
  _operation: 'add' | 'update' | 'replace',
): Record<string, unknown> {
  const values: Record<string, unknown> = {
    logLevel: form.logLevel,
    ...(form.botAgent.trim() ? { botAgent: form.botAgent.trim() } : {}),
    ...(form.baseUrl.trim() ? { baseUrl: form.baseUrl.trim() } : {}),
    ...(form.cdnBaseUrl.trim() ? { cdnBaseUrl: form.cdnBaseUrl.trim() } : {}),
    ...(form.longPollTimeoutMs.trim() ? { longPollTimeoutMs: Number(form.longPollTimeoutMs.trim()) } : {}),
  };
  if (form.botToken.trim()) {
    values.botToken = form.botToken.trim();
  }
  if (form.prefixMode === 'none') {
    values.commandPrefix = '';
  } else if (form.prefixMode === 'custom') {
    values.commandPrefix = form.commandPrefix.trim();
  }
  return values;
}

export async function testWeixinEndpoint(
  endpointId: string,
): Promise<AdapterConsoleConnectionTest> {
  return callConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
    adapter: 'weixin-ilink',
    endpointKey: endpointId,
  });
}

export function formatCountdownSec(expiresAt: number | undefined, nowMs: number): number | undefined {
  if (!expiresAt || !Number.isFinite(expiresAt)) return undefined;
  return Math.max(0, Math.ceil((expiresAt - nowMs) / 1000));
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
