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
  const text = await res.text();
  let parsed: ConsoleEnvelope | null = null;
  if (text.trim()) {
    try {
      parsed = JSON.parse(text) as ConsoleEnvelope;
    } catch {
      throw new PluginRpcError(
        res.ok ? '服务端返回了非 JSON 响应' : `HTTP ${res.status}`,
        'invalid_response',
        res.status,
      );
    }
  }
  if (!res.ok || !parsed?.success) {
    const message = typeof parsed?.error === 'string' && parsed.error.trim()
      ? parsed.error
      : `HTTP ${res.status}`;
    const code = typeof parsed?.code === 'string' && parsed.code.trim()
      ? parsed.code
      : 'failed';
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
    canUpdate: runtime?.canUpdate === true,
    canReplace: runtime?.canReplace === true,
    ...(typeof runtime?.generation === 'number' ? { generation: runtime.generation } : {}),
    revision: typeof runtime?.revision === 'number' ? runtime.revision : null,
    runtimeEndpoints,
    qr,
    raw,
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
  const configuredByInstance = new Map<string, AdapterConsoleConfiguredEndpoint>();
  const configuredById = new Map<string, AdapterConsoleConfiguredEndpoint>();
  for (const cfg of status.configured) {
    if (cfg.instanceId) configuredByInstance.set(cfg.instanceId, cfg);
    configuredById.set(cfg.id, cfg);
  }

  const ilinkSummaries = summaries.filter((item) => {
    const adapter = item.endpoint?.adapter ?? item.adapter;
    return adapter === 'weixin-ilink' || adapter.startsWith('weixin-ilink~') || adapter.startsWith('weixin-ilink\0');
  });
  const summaryById = new Map<string, ConsoleEndpointSummary>();
  for (const item of ilinkSummaries) {
    const id = item.endpoint?.id ?? item.name;
    if (id) summaryById.set(id, item);
  }

  const flowByKey = new Map<string, ConsoleLoginFlow>();
  for (const flow of flows) {
    const prev = flowByKey.get(flow.endpointKey);
    if (!prev || flow.revision > prev.revision) flowByKey.set(flow.endpointKey, flow);
  }

  if (status.runtimeEndpoints.length > 0) {
    return status.runtimeEndpoints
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
          health: healthMap[ep.instanceId],
          summary: summaryById.get(ep.endpointId) ?? summaryById.get(ep.canonicalId),
          loginFlow: flowByKey.get(ep.endpointId) ?? flowByKey.get(ep.canonicalId),
        };
      });
  }

  return status.configured.map(cfg => ({
    id: cfg.id,
    ...(cfg.instanceId ? { instanceId: cfg.instanceId } : {}),
    desiredEnabled: Boolean(summaryById.get(cfg.id)?.connected),
    started: Boolean(summaryById.get(cfg.id)?.connected),
    admitted: true,
    values: cfg.values ?? {},
    ...(cfg.instanceId ? { health: healthMap[cfg.instanceId] } : {}),
    summary: summaryById.get(cfg.id),
    loginFlow: flowByKey.get(cfg.id),
  }));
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
  operation: 'add' | 'update' | 'replace',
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
  pluginId: string,
  instanceId: string,
): Promise<AdapterConsoleConnectionTest> {
  return callPluginRpc<AdapterConsoleConnectionTest>(pluginId, 'endpoint-test', { instanceId });
}
