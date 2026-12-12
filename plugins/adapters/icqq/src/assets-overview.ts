import type { AdapterInstance, EndpointMetadata } from 'zhin.js/adapter';
import type { IcqqEndpoint } from './endpoint.js';
import {
  icqqPlatformLabel,
  type IcqqAssetAccount,
  type IcqqAssetsOverview,
  type IcqqEndpointOpsSnapshot,
  type IcqqProtocolSummary,
} from './ops-types.js';
import { resolveIcqqConfig, type IcqqEndpointConfig } from './protocol.js';

export interface IcqqOpsOverviewAccount extends IcqqEndpointOpsSnapshot {
  readonly instanceId?: string;
  readonly desiredEnabled: boolean;
  readonly started: boolean;
  readonly admitted: boolean;
  readonly startFailureMessage?: string;
  readonly nextRetryAt?: number;
  readonly pendingChallenge?: {
    readonly kind: string;
    readonly title: string;
    readonly taskId?: string;
    readonly expiresAt?: number;
  };
  readonly scopeUrl: string;
  readonly chatUrl: string;
  readonly approvalUrl: string;
}

export interface IcqqOpsOverview {
  readonly generatedAt: number;
  readonly summary: {
    readonly totalAccounts: number;
    readonly onlineCount: number;
    readonly offlineCount: number;
    readonly connectingCount: number;
    readonly challengeCount: number;
    readonly totalReloginAttempts: number;
    readonly offlineOrRiskCount: number;
    readonly qsignConfiguredCount: number;
    readonly totalFriends: number;
    readonly totalGroups: number;
  };
  readonly accounts: readonly IcqqOpsOverviewAccount[];
}

export interface ConfiguredEndpointRecord {
  readonly id: string;
  readonly config: Partial<IcqqEndpointConfig>;
}

export function extractConfiguredIcqqEntries(config: unknown): readonly ConfiguredEndpointRecord[] {
  if (!config || typeof config !== 'object') return [];
  const root = config as Record<string, unknown>;
  const list = Array.isArray(root.endpoints) ? root.endpoints : [];
  const result: ConfiguredEndpointRecord[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== 'string' || !record.id.trim()) continue;
    result.push({ id: record.id.trim(), config: record as Partial<IcqqEndpointConfig> });
  }
  if (result.length === 0 && typeof root.id === 'string' && root.id.trim()) {
    result.push({ id: root.id.trim(), config: root as Partial<IcqqEndpointConfig> });
  }
  return result;
}

function asIcqqEndpoint(endpoint: unknown): IcqqEndpoint | undefined {
  if (!endpoint || typeof endpoint !== 'object') return undefined;
  const candidate = endpoint as Partial<IcqqEndpoint>;
  if (typeof candidate.getOpsSnapshot === 'function' && typeof candidate.getAssetsSnapshot === 'function') {
    return candidate as IcqqEndpoint;
  }
  return undefined;
}

function parseBool(raw: unknown, fallback: boolean): boolean {
  if (typeof raw === 'boolean') return raw;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return fallback;
}

function parseIntOr(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function safeHostFromValue(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '••••••' || trimmed.includes('${')) return undefined;
  try {
    return new URL(trimmed).host || undefined;
  } catch {
    return undefined;
  }
}

export function buildProtocolSummaryFromValues(
  endpointId: string,
  values: Readonly<Record<string, string>> | undefined,
  fallbackConfig?: Partial<IcqqEndpointConfig>,
): IcqqProtocolSummary {
  const resolved = resolveIcqqConfig({ ...(fallbackConfig ?? {}), id: endpointId } as IcqqEndpointConfig);
  const platform = parseIntOr(values?.platform, resolved.platform ?? 2);
  const ver = typeof values?.ver === 'string' && values.ver.trim() ? values.ver.trim() : (resolved.ver ?? '9.1.70');
  const qqnt = parseBool(values?.qqnt, Boolean(resolved.qqnt));
  const ntLogin = parseBool(values?.ntLogin, Boolean(resolved.ntLogin));
  const autoReconnect = parseBool(values?.autoReconnect, resolved.autoReconnect);
  const autoServer = parseBool(values?.autoServer, resolved.autoServer ?? true);
  const logLevel = typeof values?.logLevel === 'string' && values.logLevel.trim() ? values.logLevel.trim() : resolved.logLevel;
  const rawSign = values?.signApiAddr ?? fallbackConfig?.signApiAddr;
  const signConfigured = typeof rawSign === 'string' && rawSign.trim().length > 0;
  const signHost = safeHostFromValue(values?.signApiAddr) ?? safeHostFromValue(fallbackConfig?.signApiAddr);
  return {
    platform,
    platformLabel: icqqPlatformLabel(platform),
    ver,
    qqnt,
    ntLogin,
    autoReconnect,
    autoServer,
    logLevel,
    signConfigured,
    ...(signHost ? { signHost } : {}),
  };
}

function scopeLinks(endpointId: string) {
  const encoded = encodeURIComponent(endpointId);
  return {
    scopeUrl: `/scope/icqq/${encoded}`,
    chatUrl: `/scope/icqq/${encoded}?tab=chat`,
    approvalUrl: `/scope/icqq/${encoded}?tab=chat&inbox=requests`,
  };
}

function hasRiskEvent(snapshot: IcqqEndpointOpsSnapshot): boolean {
  const latest = snapshot.recentEvents[0];
  if (!latest) return false;
  return latest.kind === 'offline.kickoff' || latest.kind === 'login.error' || latest.kind === 'relogin.exhausted';
}

export function buildIcqqOpsOverview(input: {
  readonly adapter?: AdapterInstance;
  readonly configuredFields?: ReadonlyMap<string, Readonly<Record<string, string>>>;
  readonly staticConfig?: unknown;
}): IcqqOpsOverview {
  const generatedAt = Date.now();
  const staticEntries = extractConfiguredIcqqEntries(input.staticConfig);
  const staticById = new Map(staticEntries.map((item) => [item.id, item.config] as const));
  const accounts: IcqqOpsOverviewAccount[] = [];

  if (input.adapter) {
    const entries: readonly EndpointMetadata[] = input.adapter.list();
    for (const meta of entries) {
      const endpoint = asIcqqEndpoint(input.adapter.getEndpoint(meta.instanceId));
      const links = scopeLinks(meta.endpointId);
      if (endpoint) {
        const snap = endpoint.getOpsSnapshot();
        const flow = endpoint.loginControl.flow();
        const activeStep = flow?.steps.find((step) => step.status === 'active' && step.challenge);
        const challenge = activeStep?.challenge;
        accounts.push({
          ...snap,
          instanceId: meta.instanceId,
          desiredEnabled: meta.desiredEnabled,
          started: meta.started,
          admitted: meta.admitted,
          ...(meta.startFailure?.message ? { startFailureMessage: meta.startFailure.message } : {}),
          ...(meta.nextRetryAt ? { nextRetryAt: meta.nextRetryAt } : {}),
          ...(challenge
            ? {
                pendingChallenge: {
                  kind: challenge.kind,
                  title: challenge.title,
                  ...(flow?.activeTaskId ? { taskId: flow.activeTaskId } : {}),
                  ...(challenge.expiresAt ? { expiresAt: challenge.expiresAt } : {}),
                },
              }
            : {}),
          ...links,
        });
        continue;
      }

      const values = input.configuredFields?.get(meta.instanceId) ?? input.configuredFields?.get(meta.endpointId);
      const fallback = staticById.get(meta.endpointId);
      const protocol = buildProtocolSummaryFromValues(meta.endpointId, values, fallback);
      accounts.push({
        endpointId: meta.endpointId,
        instanceId: meta.instanceId,
        online: false,
        transportState: meta.desiredEnabled && meta.started ? 'connecting' : 'stopped',
        everOnline: false,
        reloginAttempts: meta.startAttempt ?? 0,
        reloginMaxAttempts: 8,
        reloginPending: Boolean(meta.nextRetryAt),
        reloginInFlight: false,
        lastAutoFailure: 'network',
        dataDirDisplay: values?.dataDir && values.dataDir !== '••••••' ? values.dataDir : `data/icqq/${meta.endpointId}`,
        friendCount: 0,
        groupCount: 0,
        stat: {
          startTime: 0,
          uptimeMs: 0,
          lostTimes: 0,
          recvMsgCnt: 0,
          sentMsgCnt: 0,
          recvPktCnt: 0,
          sentPktCnt: 0,
          msgCntPerMin: 0,
        },
        protocol,
        recentEvents: meta.startFailure?.message
          ? [{
              id: `${meta.endpointId}-start-failure`,
              kind: 'login.error',
              level: 'warn',
              timestamp: generatedAt,
              message: meta.startFailure.message,
            }]
          : [],
        desiredEnabled: meta.desiredEnabled,
        started: meta.started,
        admitted: meta.admitted,
        ...(meta.startFailure?.message ? { startFailureMessage: meta.startFailure.message } : {}),
        ...(meta.nextRetryAt ? { nextRetryAt: meta.nextRetryAt } : {}),
        ...links,
      });
    }
  } else {
    for (const entry of staticEntries) {
      const links = scopeLinks(entry.id);
      accounts.push({
        endpointId: entry.id,
        desiredEnabled: true,
        started: false,
        admitted: false,
        online: false,
        transportState: 'idle',
        everOnline: false,
        reloginAttempts: 0,
        reloginMaxAttempts: 8,
        reloginPending: false,
        reloginInFlight: false,
        lastAutoFailure: 'network',
        dataDirDisplay: typeof entry.config.dataDir === 'string' && entry.config.dataDir ? entry.config.dataDir : `data/icqq/${entry.id}`,
        friendCount: 0,
        groupCount: 0,
        stat: {
          startTime: 0,
          uptimeMs: 0,
          lostTimes: 0,
          recvMsgCnt: 0,
          sentMsgCnt: 0,
          recvPktCnt: 0,
          sentPktCnt: 0,
          msgCntPerMin: 0,
        },
        protocol: buildProtocolSummaryFromValues(entry.id, undefined, entry.config),
        recentEvents: [],
        ...links,
      });
    }
  }

  let onlineCount = 0;
  let offlineCount = 0;
  let connectingCount = 0;
  let challengeCount = 0;
  let totalReloginAttempts = 0;
  let offlineOrRiskCount = 0;
  let qsignConfiguredCount = 0;
  let totalFriends = 0;
  let totalGroups = 0;

  for (const account of accounts) {
    if (account.online) onlineCount += 1;
    else if (account.transportState === 'connecting' || account.transportState === 'reconnecting') connectingCount += 1;
    else offlineCount += 1;

    if (account.pendingChallenge) challengeCount += 1;
    totalReloginAttempts += account.reloginAttempts;
    if ((account.desiredEnabled && !account.online) || hasRiskEvent(account) || Boolean(account.startFailureMessage)) {
      offlineOrRiskCount += 1;
    }
    if (account.protocol.signConfigured) qsignConfiguredCount += 1;
    totalFriends += account.friendCount;
    totalGroups += account.groupCount;
  }

  return {
    generatedAt,
    summary: {
      totalAccounts: accounts.length,
      onlineCount,
      offlineCount,
      connectingCount,
      challengeCount,
      totalReloginAttempts,
      offlineOrRiskCount,
      qsignConfiguredCount,
      totalFriends,
      totalGroups,
    },
    accounts,
  };
}

export function buildIcqqAssetsOverview(adapter?: AdapterInstance, staticConfig?: unknown): IcqqAssetsOverview {
  const generatedAt = Date.now();
  const accounts: IcqqAssetAccount[] = [];
  let onlineAccounts = 0;
  let totalFriends = 0;
  let totalGroups = 0;

  if (adapter) {
    for (const meta of adapter.list()) {
      const endpoint = asIcqqEndpoint(adapter.getEndpoint(meta.instanceId));
      const links = scopeLinks(meta.endpointId);
      if (endpoint) {
        const snap = endpoint.getAssetsSnapshot();
        if (snap.online) onlineAccounts += 1;
        totalFriends += snap.friendCount;
        totalGroups += snap.groupCount;
        accounts.push({
          endpointId: meta.endpointId,
          instanceId: meta.instanceId,
          online: snap.online,
          ...(snap.nickname ? { nickname: snap.nickname } : {}),
          ...(snap.uin ? { uin: snap.uin } : {}),
          friendCount: snap.friendCount,
          groupCount: snap.groupCount,
          ...links,
          groups: snap.groups,
        });
      } else {
        accounts.push({
          endpointId: meta.endpointId,
          instanceId: meta.instanceId,
          online: false,
          friendCount: 0,
          groupCount: 0,
          ...links,
          groups: [],
        });
      }
    }
  } else {
    for (const entry of extractConfiguredIcqqEntries(staticConfig)) {
      const links = scopeLinks(entry.id);
      accounts.push({
        endpointId: entry.id,
        online: false,
        friendCount: 0,
        groupCount: 0,
        ...links,
        groups: [],
      });
    }
  }

  return {
    generatedAt,
    totalAccounts: accounts.length,
    onlineAccounts,
    totalFriends,
    totalGroups,
    accounts,
  };
}
