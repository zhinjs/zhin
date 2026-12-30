import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { definePage } from '@zhin.js/console/plugin';
import {
  AdapterAccountCard,
  AdapterEmptyGuide,
  AdapterWorkbenchShell,
  type AdapterAccountCardState,
  type AdapterAccountMenuItem,
  type AdapterAccountMetric,
  type AdapterWorkbenchAlert,
} from '@zhin.js/client';
import {
  Badge,
  Button,
  CodeText,
  ConfirmDialog,
  ContentStack,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Disclosure,
  LoadingBlock,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  usePageChrome,
  type QrStageStatus,
  type WorkbenchStatusTone,
} from '@zhin.js/ui';
import { AccountFormDialog } from './AccountFormDialog.js';
import { AssetsPanel } from './AssetsPanel.js';
import { ProtocolQsignPanel, RiskReconnectPanel } from './DiagnosticsPanel.js';
import { icqqSourceText, useIcqqText, type IcqqText } from './i18n.js';
import {
  IconQqBrand,
} from './icons.js';
import { LoginChallengeWorkbench } from './LoginChallengeWorkbench.js';
import {
  consoleRpc,
  describeError,
  formatDurationMs,
  navigateSpa,
  normalizeIcqqDrift,
  pluginRpc,
  resolveIcqqPluginId,
} from './rpc.js';
import { icqqWorkbenchStyles } from './styles.js';
import type {
  ConsoleEndpointSummary,
  IcqqAccountFormValues,
  IcqqAssetsOverview,
  IcqqConfigDriftView,
  IcqqConfiguredEndpoint,
  IcqqOpsAccount,
  IcqqOpsOverview,
  IcqqRuntimeEndpoint,
  IcqqStatusView,
  LegacyLoginTask,
  LoginFlow,
  PageNotice,
  QsignCheckResponse,
  QsignProbeItem,
} from './types.js';

export const meta = definePage({
  title: 'ICQQ',
  titleI18n: { en: 'ICQQ' },
  icon: 'MessageCircle',
  order: 64,
  requiredPermissions: ['icqq:read'],
  keywords: {
    'zh-CN': ['QQ', '扫码登录', '适配器', 'QSign', '风控'],
    en: ['qq', 'qr login', 'adapter', 'qsign'],
  },
});

const DEFAULT_FORM_VALUES: IcqqAccountFormValues = {
  id: '',
  password: '',
  platform: '5',
  ver: '9.1.70',
  signApiAddr: '',
  qqnt: false,
  ntLogin: false,
  dataDir: '',
  autoReconnect: true,
  autoServer: true,
  logLevel: 'warn',
  commandPrefix: '',
};

const PLATFORM_NAMES: readonly { readonly platform: number; readonly messageKey: string }[] = [
  { platform: 1, messageKey: 'Android 手机' },
  { platform: 2, messageKey: 'aPad 平板' },
  { platform: 3, messageKey: 'Android 手表' },
  { platform: 4, messageKey: 'macOS 桌面' },
  { platform: 5, messageKey: 'iPad 平板' },
  { platform: 6, messageKey: 'Android Pad' },
];

function asBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return fallback;
}

function safeHost(raw: string | undefined): string | undefined {
  if (!raw || raw === '••••••' || raw.includes('${')) return undefined;
  try {
    return new URL(raw).host || undefined;
  } catch {
    return undefined;
  }
}

function formValuesFromConfigured(
  id: string,
  configured: IcqqConfiguredEndpoint,
): IcqqAccountFormValues {
  const v = configured.values;
  return {
    id,
    password: '',
    platform: v.platform || '2',
    ver: v.ver || '9.1.70',
    signApiAddr: v.signApiAddr || '',
    qqnt: asBoolean(v.qqnt, false),
    ntLogin: asBoolean(v.ntLogin, false),
    dataDir: v.dataDir || '',
    autoReconnect: asBoolean(v.autoReconnect, true),
    autoServer: asBoolean(v.autoServer, true),
    logLevel: v.logLevel || 'warn',
    commandPrefix: v.commandPrefix || '',
  };
}

export function deriveMergedAccounts(
  status: IcqqStatusView | null,
  ops: IcqqOpsOverview | null,
  endpoints: readonly ConsoleEndpointSummary[],
  t: IcqqText = icqqSourceText,
): readonly IcqqOpsAccount[] {
  if (Array.isArray(ops?.accounts) && ops.accounts.length > 0) {
    return ops.accounts;
  }
  const configured = Array.isArray(status?.configured) ? status.configured : [];
  const runtimeEndpoints = Array.isArray(status?.runtime?.endpoints) ? status.runtime.endpoints : [];
  const byRuntimeId = new Map<string, IcqqRuntimeEndpoint>(
    runtimeEndpoints.map((ep) => [ep.endpointId, ep]),
  );
  const byEndpointId = new Map<string, ConsoleEndpointSummary>();
  for (const ep of endpoints) {
    if (ep.adapter && ep.adapter !== 'icqq') continue;
    if (ep.name) byEndpointId.set(ep.name, ep);
    if (ep.endpoint?.id) byEndpointId.set(ep.endpoint.id, ep);
  }

  return configured.map((entry) => {
    const rt = byRuntimeId.get(entry.id);
    const ce = byEndpointId.get(entry.id) ?? (rt ? byEndpointId.get(rt.canonicalId) : undefined);
    const v = entry.values ?? {};
    const platform = Number.parseInt(v.platform || '2', 10) || 2;
    const encoded = encodeURIComponent(entry.id);
    const online = Boolean(ce?.connected || ce?.status === 'online');
    return {
      endpointId: entry.id,
      ...(entry.instanceId ?? rt?.instanceId ? { instanceId: entry.instanceId ?? rt?.instanceId } : {}),
      desiredEnabled: rt?.desiredEnabled ?? true,
      started: rt?.started ?? online,
      admitted: rt?.admitted ?? online,
      online,
      transportState: online ? 'open' : rt?.started ? 'connecting' : 'stopped',
      everOnline: online,
      reloginAttempts: rt?.startAttempt ?? 0,
      reloginMaxAttempts: 8,
      reloginPending: Boolean(rt?.nextRetryAt),
      reloginInFlight: false,
      lastAutoFailure: 'network',
      dataDirDisplay: v.dataDir && v.dataDir !== '••••••' ? v.dataDir : `data/icqq/${entry.id}`,
      friendCount: 0,
      groupCount: 0,
      ...(rt?.startFailure?.message ? { startFailureMessage: rt.startFailure.message } : {}),
      ...(rt?.nextRetryAt ? { nextRetryAt: rt.nextRetryAt } : {}),
      stat: {
        startTime: ce?.connectedAt ?? 0,
        uptimeMs: online && ce?.connectedAt ? Math.max(0, Date.now() - ce.connectedAt) : 0,
        lostTimes: 0,
        recvMsgCnt: 0,
        sentMsgCnt: 0,
        recvPktCnt: 0,
        sentPktCnt: 0,
        msgCntPerMin: 0,
      },
      protocol: {
        platform,
        platformLabel: PLATFORM_NAMES.find((entry) => entry.platform === platform)?.messageKey ?? t('协议 {0}', platform),
        ver: v.ver || '9.1.70',
        qqnt: asBoolean(v.qqnt, false),
        ntLogin: asBoolean(v.ntLogin, false),
        autoReconnect: asBoolean(v.autoReconnect, true),
        autoServer: asBoolean(v.autoServer, true),
        logLevel: v.logLevel || 'warn',
        signConfigured: Boolean(v.signApiAddr),
        ...(safeHost(v.signApiAddr) ? { signHost: safeHost(v.signApiAddr) } : {}),
      },
      recentEvents: [],
      scopeUrl: `/scope/icqq/${encoded}`,
      chatUrl: `/scope/icqq/${encoded}?tab=chat`,
      approvalUrl: `/scope/icqq/${encoded}?tab=chat&inbox=requests`,
    };
  });
}

function accountPayloadFromForm(
  form: IcqqAccountFormValues,
  mode: 'add' | 'edit',
  previous?: IcqqConfiguredEndpoint,
): Record<string, string> {
  const payload: Record<string, string> = {
    platform: String(Number.parseInt(form.platform, 10) || 2),
    ver: form.ver.trim() || '9.1.70',
    qqnt: String(Boolean(form.qqnt)),
    ntLogin: String(Boolean(form.ntLogin)),
    autoReconnect: String(Boolean(form.autoReconnect)),
    autoServer: String(Boolean(form.autoServer)),
    logLevel: form.logLevel || 'warn',
  };
  if (form.commandPrefix.trim()) {
    payload.commandPrefix = form.commandPrefix.trim();
  } else if (mode === 'edit' && previous?.values.commandPrefix) {
    payload.commandPrefix = '';
  }
  if (form.dataDir.trim()) {
    payload.dataDir = form.dataDir.trim();
  }
  if (form.password.trim()) {
    payload.password = form.password.trim();
  }
  if (form.signApiAddr.trim() && form.signApiAddr.trim() !== '••••••') {
    payload.signApiAddr = form.signApiAddr.trim();
  } else if (mode === 'edit' && !form.signApiAddr.trim() && previous?.values.signApiAddr && previous.values.signApiAddr !== '••••••') {
    payload.signApiAddr = '';
  }
  return payload;
}

export function accountCardBadge(account: IcqqOpsAccount, hasChallenge: boolean, t: IcqqText = icqqSourceText): {
  readonly status: 'ok' | 'warn' | 'danger' | 'progress' | 'neutral';
  readonly railTone: WorkbenchStatusTone;
  readonly pulse: boolean;
  readonly label: string;
} {
  if (account.online) {
    return { status: 'ok', railTone: 'online', pulse: true, label: t('在线') };
  }
  if (hasChallenge || account.pendingChallenge) {
    return { status: 'warn', railTone: 'warning', pulse: true, label: t('待验证') };
  }
  if (!account.desiredEnabled || account.transportState === 'stopped') {
    return { status: 'neutral', railTone: 'idle', pulse: false, label: t('已停止') };
  }
  if (account.startFailureMessage || account.recentEvents?.[0]?.kind === 'offline.kickoff') {
    return {
      status: 'danger',
      railTone: 'danger',
      pulse: false,
      label: account.recentEvents?.[0]?.kind === 'offline.kickoff' ? t('踢线告警') : t('异常'),
    };
  }
  if (account.transportState === 'connecting' || account.transportState === 'reconnecting') {
    return {
      status: 'progress',
      railTone: 'warning',
      pulse: true,
      label: account.transportState === 'reconnecting' ? t('重连中') : t('连接中'),
    };
  }
  return { status: 'warn', railTone: 'warning', pulse: false, label: t('离线') };
}

export function resolveStandbyQrStatus(account: IcqqOpsAccount, t: IcqqText = icqqSourceText): QrStageStatus {
  if (!account.desiredEnabled || account.transportState === 'stopped') {
    return { label: t('连接已停止'), tone: 'idle', pulse: false };
  }
  if (account.transportState === 'reconnecting') {
    return { label: t('退避重连中'), tone: 'warning', pulse: true };
  }
  if (account.transportState === 'connecting') {
    return { label: t('正在握手连接'), tone: 'warning', pulse: true };
  }
  if (account.startFailureMessage || account.recentEvents?.[0]?.kind === 'offline.kickoff') {
    return { label: t('登录或连接受阻'), tone: 'danger', pulse: false };
  }
  return { label: t('等待扫码或上线'), tone: 'warning', pulse: false };
}

export function sortAccountsForRail(
  accounts: readonly IcqqOpsAccount[],
  challengeEndpointKeys: ReadonlySet<string>,
): readonly IcqqOpsAccount[] {
  return [...accounts].sort((a, b) => {
    const aChallenge = challengeEndpointKeys.has(a.endpointId) ? 1 : 0;
    const bChallenge = challengeEndpointKeys.has(b.endpointId) ? 1 : 0;
    if (aChallenge !== bChallenge) return bChallenge - aChallenge;
    const aOnline = a.online ? 1 : 0;
    const bOnline = b.online ? 1 : 0;
    if (aOnline !== bOnline) return bOnline - aOnline;
    return 0;
  });
}

function qqAvatarUrl(uin?: string): string | undefined {
  const cleanUin = typeof uin === 'string' ? uin.trim() : '';
  return /^\d{5,15}$/u.test(cleanUin)
    ? `https://q1.qlogo.cn/g?b=qq&nk=${cleanUin}&s=100`
    : undefined;
}

function toIcqqCardState(account: IcqqOpsAccount, hasChallenge: boolean): AdapterAccountCardState {
  if (hasChallenge || account.pendingChallenge) return 'verify';
  if (account.online) return 'online';
  if (account.startFailureMessage) return 'error';
  if (account.desiredEnabled || account.transportState === 'connecting' || account.transportState === 'reconnecting') {
    return 'connecting';
  }
  return 'stopped';
}

export default function IcqqWorkbenchPage() {
  const t = useIcqqText();
  const [pluginId, setPluginId] = useState<string>('root/icqq');
  const [stageTab, setStageTab] = useState<string>('assets');
  const [selectedEndpointId, setSelectedEndpointId] = useState<string | null>(null);
  const [verifyEndpointId, setVerifyEndpointId] = useState<string | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [intervalMs, setIntervalMs] = useState<number>(15_000);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [status, setStatus] = useState<IcqqStatusView | null>(null);
  const [ops, setOps] = useState<IcqqOpsOverview | null>(null);
  const [assets, setAssets] = useState<IcqqAssetsOverview | null>(null);
  const [endpoints, setEndpoints] = useState<readonly ConsoleEndpointSummary[]>([]);
  const [flows, setFlows] = useState<readonly LoginFlow[]>([]);
  const [legacyTasks, setLegacyTasks] = useState<readonly LegacyLoginTask[]>([]);
  const [drift, setDrift] = useState<IcqqConfigDriftView>(() => normalizeIcqqDrift(null));
  const [probeByEndpoint, setProbeByEndpoint] = useState<Readonly<Record<string, QsignProbeItem>>>({});
  const [fullFlowsById, setFullFlowsById] = useState<Readonly<Record<string, LoginFlow>>>({});

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<PageNotice | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [dialogMode, setDialogMode] = useState<'add' | 'edit' | null>(null);
  const [editTarget, setEditTarget] = useState<{
    readonly id: string;
    readonly instanceId?: string;
    readonly values: IcqqAccountFormValues;
    readonly configured?: IcqqConfiguredEndpoint;
  } | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<IcqqOpsAccount | null>(null);
  const [migrationConfirmed, setMigrationConfirmed] = useState<boolean>(false);

  const generationRef = useRef(0);
  const mountedRef = useRef(true);
  const pluginIdRef = useRef(pluginId);
  pluginIdRef.current = pluginId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
    };
  }, []);

  const pushNotice = useCallback((kind: PageNotice['kind'], text: string) => {
    setNotice({ id: Date.now(), kind, text });
  }, []);

  const refreshAll = useCallback(async (targetPluginId = pluginIdRef.current, background = false) => {
    const seq = ++generationRef.current;
    if (background) setRefreshing(true);
    else setLoading(true);

    try {
      const results = await Promise.allSettled([
        pluginRpc<IcqqStatusView>(targetPluginId, 'status'),
        pluginRpc<IcqqOpsOverview>(targetPluginId, 'ops-overview'),
        pluginRpc<IcqqAssetsOverview>(targetPluginId, 'assets-overview'),
        consoleRpc<{ endpoints?: readonly ConsoleEndpointSummary[] }>('endpoint.list'),
        consoleRpc<{ flows?: readonly LoginFlow[] }>('login.flow.list', { adapter: 'icqq' }),
        consoleRpc<{ tasks?: readonly LegacyLoginTask[] }>('login.list'),
        pluginRpc<unknown>(targetPluginId, 'endpoint-drift'),
      ]);
      if (!mountedRef.current || seq !== generationRef.current) return;

      const [statusRes, opsRes, assetsRes, epRes, flowRes, legacyRes, driftRes] = results;
      if (statusRes.status === 'fulfilled' && statusRes.value) setStatus(statusRes.value);
      if (opsRes.status === 'fulfilled' && opsRes.value) setOps(opsRes.value);
      if (assetsRes.status === 'fulfilled' && assetsRes.value) setAssets(assetsRes.value);
      if (epRes.status === 'fulfilled' && Array.isArray(epRes.value?.endpoints)) {
        setEndpoints(epRes.value.endpoints);
      }
      if (flowRes.status === 'fulfilled' && Array.isArray(flowRes.value?.flows)) {
        setFlows(flowRes.value.flows.filter((f) => f.adapter === 'icqq'));
      }
      if (legacyRes.status === 'fulfilled' && Array.isArray(legacyRes.value?.tasks)) {
        setLegacyTasks(legacyRes.value.tasks.filter((t) => t.adapter === 'icqq'));
      }
      if (driftRes.status === 'fulfilled') {
        setDrift(normalizeIcqqDrift(driftRes.value));
      }

      if (statusRes.status === 'rejected') {
        setLoadError(describeError(statusRes.reason, t('读取 ICQQ 适配器状态失败'), t));
      } else {
        setLoadError(null);
      }
      setLastUpdated(Date.now());
    } finally {
      if (mountedRef.current && seq === generationRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [t]);

  useEffect(() => {
    let active = true;
    void resolveIcqqPluginId().then((resolved) => {
      if (!active || !mountedRef.current) return;
      pluginIdRef.current = resolved;
      setPluginId(resolved);
      void refreshAll(resolved, false);
    });
    return () => { active = false; };
  }, [refreshAll]);

  const mergedFlows = useMemo(() => {
    return flows.map((flow) => {
      const full = fullFlowsById[flow.id];
      if (!full || full.revision < flow.revision) return flow;
      return full;
    });
  }, [flows, fullFlowsById]);

  const activeLoginCount = useMemo(() => {
    const flowCount = mergedFlows.filter((f) => f.state === 'active').length;
    const taskIds = new Set(mergedFlows.map((f) => f.activeTaskId).filter(Boolean));
    const extraLegacy = legacyTasks.filter((t) => !taskIds.has(t.id)).length;
    return flowCount + extraLegacy;
  }, [mergedFlows, legacyTasks]);

  // Poll faster during interactive QR / slider / SMS login challenges.
  // Regular polling when idle is owned by RefreshControl / usePageChrome.
  useEffect(() => {
    if (activeLoginCount === 0) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void refreshAll(pluginId, true);
    }, 3_000);
    return () => clearInterval(timer);
  }, [activeLoginCount, pluginId, refreshAll]);

  useEffect(() => {
    if (activeLoginCount === 0) return;
    const ticker = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(ticker);
  }, [activeLoginCount]);

  const accounts = useMemo(
    () => deriveMergedAccounts(status, ops, endpoints, t),
    [status, ops, endpoints, t],
  );

  const configuredById = useMemo(() => {
    const map = new Map<string, IcqqConfiguredEndpoint>();
    for (const entry of status?.configured ?? []) {
      map.set(entry.id, entry);
    }
    return map;
  }, [status]);

  const challengeCountByEndpoint = useMemo(() => {
    const counts = new Map<string, number>();
    const seenTaskIds = new Set<string>();
    for (const flow of mergedFlows) {
      if (flow.state === 'active' || (flow.state === 'failed' && flow.lastOutcome?.next && flow.lastOutcome.next !== 'none')) {
        counts.set(flow.endpointKey, (counts.get(flow.endpointKey) ?? 0) + 1);
        if (flow.activeTaskId) seenTaskIds.add(flow.activeTaskId);
      }
    }
    for (const task of legacyTasks) {
      if (seenTaskIds.has(task.id)) continue;
      counts.set(task.endpointKey, (counts.get(task.endpointKey) ?? 0) + 1);
    }
    return counts;
  }, [mergedFlows, legacyTasks]);

  const challengeEndpointKeys = useMemo(() => {
    const set = new Set<string>(challengeCountByEndpoint.keys());
    for (const account of accounts) {
      if (account.pendingChallenge) set.add(account.endpointId);
    }
    return set;
  }, [challengeCountByEndpoint, accounts]);

  const sortedAccounts = useMemo(
    () => sortAccountsForRail(accounts, challengeEndpointKeys),
    [accounts, challengeEndpointKeys],
  );

  const selectedAccount = useMemo(() => {
    if (sortedAccounts.length === 0) return null;
    if (selectedEndpointId) {
      const matched = sortedAccounts.find((a) => a.endpointId === selectedEndpointId);
      if (matched) return matched;
    }
    return sortedAccounts[0] ?? null;
  }, [sortedAccounts, selectedEndpointId]);

  useEffect(() => {
    if (sortedAccounts.length === 0) {
      if (selectedEndpointId !== null) setSelectedEndpointId(null);
      return;
    }
    if (!selectedEndpointId || !sortedAccounts.some((a) => a.endpointId === selectedEndpointId)) {
      setSelectedEndpointId(sortedAccounts[0]!.endpointId);
    }
  }, [sortedAccounts, selectedEndpointId]);

  const canManage = Boolean(status?.runtime?.canManage ?? status?.configStore);
  const canAdd = Boolean(status?.canAdd ?? true);
  const canRemove = Boolean(status?.canRemove ?? canManage);
  const expectedGeneration = status?.runtime?.generation;
  const expectedRevision = status?.runtime?.revision;

  const casFields = () => ({
    ...(expectedGeneration !== undefined ? { expectedGeneration } : {}),
    ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    ...(status?.runtime?.needsMigration && migrationConfirmed ? { confirmMigration: true } : {}),
  });

  const handleJumpToChallenge = () => {
    const target = sortedAccounts.find((a) => challengeEndpointKeys.has(a.endpointId));
    if (target) {
      setSelectedEndpointId(target.endpointId);
      setVerifyEndpointId(target.endpointId);
    }
  };

  const handleOpenAdd = useCallback(() => {
    setDialogError(null);
    setEditTarget(null);
    setDialogMode('add');
  }, []);

  const handleOpenEdit = async (account: IcqqOpsAccount) => {
    let cfg = configuredById.get(account.endpointId);
    if (!cfg) {
      setBusyKey(`edit:${account.endpointId}`);
      try {
        const freshStatus = await pluginRpc<IcqqStatusView>(pluginId, 'status');
        setStatus(freshStatus);
        cfg = freshStatus.configured?.find((entry) => entry.id === account.endpointId);
      } catch {
        cfg = undefined;
      } finally {
        setBusyKey(null);
      }
    }
    if (!cfg) {
      pushNotice('error', t('未找到账号 {0} 的实际配置，已阻止打开编辑抽屉', account.endpointId));
      return;
    }
    setDialogError(null);
    setEditTarget({
      id: account.endpointId,
      instanceId: account.instanceId ?? cfg.instanceId,
      values: formValuesFromConfigured(account.endpointId, cfg),
      configured: cfg,
    });
    setDialogMode('edit');
  };

  const handleSaveAccount = async (form: IcqqAccountFormValues) => {
    setBusyKey('dialog:save');
    setDialogError(null);
    type IcqqMutationResponse = {
      readonly execution?: { readonly status?: string };
      readonly runtime?: {
        readonly generation?: number;
        readonly revision?: number | null;
        readonly endpoints?: readonly {
          readonly instanceId?: string;
          readonly endpointId?: string;
          readonly desiredEnabled?: boolean;
          readonly removed?: boolean;
          readonly retiring?: boolean;
        }[];
      };
    };
    const startCreatedEndpoint = async (res: IcqqMutationResponse | undefined, targetId: string) => {
      if (res?.execution?.status === 'failed') return;
      const created = res?.runtime?.endpoints?.find(
        (ep) => ep.endpointId === targetId && !ep.removed && !ep.retiring,
      );
      if (created?.desiredEnabled) return;
      const nextGen = res?.runtime?.generation ?? expectedGeneration;
      const nextRev = res?.runtime?.revision ?? expectedRevision;
      await pluginRpc(pluginId, 'endpoint-start', {
        ...(created?.instanceId ? { instanceId: created.instanceId } : {}),
        id: targetId,
        ...(nextGen !== undefined ? { expectedGeneration: nextGen } : {}),
        ...(nextRev !== undefined ? { expectedRevision: nextRev } : {}),
      });
    };
    try {
      if (dialogMode === 'add') {
        const values = accountPayloadFromForm(form, 'add');
        const addRes = await pluginRpc<IcqqMutationResponse>(pluginId, 'endpoint-add', {
          id: form.id,
          values,
          ...casFields(),
        });
        setSelectedEndpointId(form.id);
        setStageTab('stage');
        try {
          await startCreatedEndpoint(addRes, form.id);
          pushNotice('ok', t('已创建并正在启动 ICQQ 账号 {0}…', form.id));
        } catch (startErr) {
          pushNotice('warn', t('已创建 ICQQ 账号 {0}，但自动启动失败：{1}', form.id, describeError(startErr, t('请手动启动'), t)));
        }
      } else if (dialogMode === 'edit' && editTarget) {
        const values = accountPayloadFromForm(form, 'edit', editTarget.configured);
        const identityChanged = form.id !== editTarget.id;
        if (identityChanged) {
          const prevAccount = accounts.find(
            (a) => (editTarget.instanceId && a.instanceId === editTarget.instanceId) || a.endpointId === editTarget.id,
          );
          const wasRunning = Boolean(
            prevAccount?.desiredEnabled
            || prevAccount?.online
            || prevAccount?.transportState === 'connecting'
            || prevAccount?.transportState === 'reconnecting',
          );
          const replaceRes = await pluginRpc<IcqqMutationResponse>(pluginId, 'endpoint-replace', {
            instanceId: editTarget.instanceId,
            id: form.id,
            values,
            ...casFields(),
          });
          setSelectedEndpointId(form.id);
          if (wasRunning) {
            try {
              await startCreatedEndpoint(replaceRes, form.id);
              pushNotice('ok', t('已将账号 {0} 替换为 {1} 并重新启动', editTarget.id, form.id));
            } catch (startErr) {
              pushNotice('warn', t('已将账号 {0} 替换为 {1}，但自动启动失败：{2}', editTarget.id, form.id, describeError(startErr, t('请手动启动'), t)));
            }
          } else {
            pushNotice('ok', t('已将账号 {0} 替换为 {1}', editTarget.id, form.id));
          }
        } else {
          await pluginRpc(pluginId, 'endpoint-update', {
            instanceId: editTarget.instanceId,
            id: form.id,
            values,
            ...casFields(),
          });
          pushNotice('ok', t('已保存账号 {0} 的协议与配置', form.id));
        }
      }
      setDialogMode(null);
      await refreshAll(pluginId, true);
    } catch (caught) {
      setDialogError(describeError(caught, t('保存账号失败'), t));
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleStartStop = async (account: IcqqOpsAccount, action: 'start' | 'stop') => {
    const key = `${action}:${account.endpointId}`;
    setBusyKey(key);
    try {
      await pluginRpc(pluginId, action === 'start' ? 'endpoint-start' : 'endpoint-stop', {
        instanceId: account.instanceId,
        id: account.endpointId,
        ...casFields(),
      });
      pushNotice('ok', action === 'start' ? t('正在启动账号 {0}…', account.endpointId) : t('已停止账号 {0}', account.endpointId));
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, action === 'start' ? t('启动账号失败') : t('停止账号失败'), t));
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestConnection = async (account: IcqqOpsAccount) => {
    setBusyKey(`test:${account.endpointId}`);
    try {
      const res = await consoleRpc<{ connected?: boolean; latencyMs?: number; message?: string }>('endpoint.test', {
        adapter: 'icqq',
        endpointKey: account.endpointId,
      });
      pushNotice(
        res?.connected ? 'ok' : 'warn',
        t('账号 {0} 连接检查：{1}{2}', account.endpointId, res?.message ?? (res?.connected ? t('正常') : t('未连通')), res?.latencyMs !== undefined ? ` (${res.latencyMs}ms)` : ''),
      );
    } catch (caught) {
      pushNotice('error', describeError(caught, t('测试连接失败'), t));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveAccount = async (account: IcqqOpsAccount) => {
    setBusyKey(`remove:${account.endpointId}`);
    try {
      await pluginRpc(pluginId, 'endpoint-remove', {
        instanceId: account.instanceId,
        id: account.endpointId,
        ...casFields(),
      });
      pushNotice('ok', t('已删除 ICQQ 账号 {0}', account.endpointId));
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, t('删除账号失败'), t));
    } finally {
      setBusyKey(null);
    }
  };

  const handleCheckQsignAll = async () => {
    setBusyKey('qsign:all');
    try {
      const res = await pluginRpc<QsignCheckResponse>(pluginId, 'qsign-check', {});
      const next: Record<string, QsignProbeItem> = { ...probeByEndpoint };
      for (const item of res?.results ?? []) {
        if (item.endpointId) next[item.endpointId] = item;
      }
      setProbeByEndpoint(next);
      pushNotice(res?.ok ? 'ok' : 'warn', res?.message ?? t('QSign 全量诊断已完成'));
    } catch (caught) {
      pushNotice('error', describeError(caught, t('QSign 诊断失败'), t));
    } finally {
      setBusyKey(null);
    }
  };

  const handleCheckQsignOne = async (endpointId: string) => {
    setBusyKey(`qsign:${endpointId}`);
    try {
      const res = await pluginRpc<QsignCheckResponse>(pluginId, 'qsign-check', { endpointId });
      const first = res?.results?.[0];
      if (first) {
        setProbeByEndpoint((prev) => ({ ...prev, [endpointId]: first }));
      }
      pushNotice(res?.ok ? 'ok' : 'warn', t('账号 {0}：{1}', endpointId, res?.message ?? t('探测完成')));
    } catch (caught) {
      pushNotice('error', describeError(caught, t('QSign 测速失败'), t));
    } finally {
      setBusyKey(null);
    }
  };

  const handleResetRelogin = async (account: IcqqOpsAccount) => {
    setBusyKey(`reset:${account.endpointId}`);
    try {
      const res = await pluginRpc<{ message?: string }>(pluginId, 'reset-relogin', {
        endpointId: account.endpointId,
        ...(account.instanceId ? { instanceId: account.instanceId } : {}),
        ...casFields(),
      });
      pushNotice('ok', res?.message ?? t('已为 {0} 重置退避并重连', account.endpointId));
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, t('重置重连失败'), t));
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearSessionCache = async (account: IcqqOpsAccount) => {
    setBusyKey(`clear:${account.endpointId}`);
    try {
      const res = await pluginRpc<{ message?: string }>(pluginId, 'clear-session-cache', {
        endpointId: account.endpointId,
        ...(account.instanceId ? { instanceId: account.instanceId } : {}),
        confirm: true,
        ...casFields(),
      });
      pushNotice('ok', res?.message ?? t('已清理 {0} 的缓存并触发重登', account.endpointId));
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, t('清理缓存重登失败'), t));
    } finally {
      setBusyKey(null);
    }
  };

  const handleLoadFullFlow = useCallback(async (flowId: string, endpointKey: string) => {
    try {
      const res = await consoleRpc<{ flow?: LoginFlow }>('login.flow.get', {
        flowId,
        adapter: 'icqq',
        endpointKey,
      });
      if (mountedRef.current && res?.flow) {
        setFullFlowsById((prev) => ({ ...prev, [res.flow!.id]: res.flow! }));
      }
    } catch {
      // Ignore transient flow fetch errors
    }
  }, []);

  const handleSubmitLoginAction = async (params: {
    readonly taskId: string;
    readonly endpointKey: string;
    readonly endpointIdentity?: LoginFlow['endpointIdentity'];
    readonly actionId: string;
    readonly inputValue?: string;
    readonly inputKind?: 'code' | 'ticket' | 'text';
    readonly legacyType?: LegacyLoginTask['type'];
  }) => {
    setBusyKey(`submit:${params.taskId}`);
    try {
      const value = params.legacyType
        ? (params.inputValue ?? 'done')
        : {
            action: params.actionId,
            ...(params.inputValue !== undefined
              ? {
                  values: {
                    [params.inputKind === 'ticket' ? 'ticket' : params.inputKind === 'code' ? 'code' : 'value']: params.inputValue,
                  },
                }
              : {}),
          };
      const reply = await consoleRpc<{
        accepted?: boolean;
        pending?: boolean;
        outcome?: { readonly result?: string; readonly message?: string };
        flow?: LoginFlow;
      }>('login.submit', {
        taskId: params.taskId,
        value,
        adapter: 'icqq',
        endpointKey: params.endpointKey,
        ...(params.endpointIdentity ? { endpointIdentity: params.endpointIdentity } : {}),
        wait: true,
      });
      if (reply?.flow) {
        setFullFlowsById((prev) => ({ ...prev, [reply.flow!.id]: reply.flow! }));
      }
      if (reply?.outcome?.message) {
        pushNotice(reply.outcome.result === 'online' || reply.outcome.result === 'accepted' ? 'ok' : 'warn', reply.outcome.message);
      } else {
        pushNotice('ok', t('账号 {0} 登录响应已提交', params.endpointKey));
      }
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, t('提交登录验证失败'), t));
    } finally {
      setBusyKey(null);
    }
  };

  const handleCancelLogin = async (params: {
    readonly taskId: string;
    readonly endpointIdentity?: LoginFlow['endpointIdentity'];
  }) => {
    setBusyKey(`cancel:${params.taskId}`);
    try {
      await consoleRpc('login.cancel', {
        taskId: params.taskId,
        reason: 'console_cancelled',
        ...(params.endpointIdentity ? { endpointIdentity: params.endpointIdentity } : {}),
      });
      pushNotice('ok', t('已取消该登录验证任务'));
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, t('取消登录验证失败'), t));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRefreshChallenge = async (endpointKey: string) => {
    setBusyKey(`refresh:${endpointKey}`);
    try {
      await consoleRpc('login.refresh', { adapter: 'icqq', endpointKey });
      pushNotice('ok', t('已刷新账号 {0} 的登录二维码', endpointKey));
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, t('刷新二维码失败'), t));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRelogin = async (endpointKey: string) => {
    setBusyKey(`relogin:${endpointKey}`);
    try {
      await consoleRpc('login.relogin', { adapter: 'icqq', endpointKey });
      pushNotice('ok', t('已向账号 {0} 重新发起登录请求', endpointKey));
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, t('重新登录失败'), t));
    } finally {
      setBusyKey(null);
    }
  };

  /** `start: false` keeps the saved enabled state of an account that already exists. */
  const handleImportDrift = async (id: string, start: boolean) => {
    setBusyKey(`import:${id}`);
    try {
      await pluginRpc(pluginId, 'endpoint-import', {
        id,
        start,
        ...casFields(),
      });
      pushNotice('ok', t('已将配置文件中的账号 {0} 导入运行目录', id));
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, t('导入配置账号失败'), t));
    } finally {
      setBusyKey(null);
    }
  };

  const handleWritebackDrift = async (ids: readonly string[]) => {
    if (ids.length === 0) return;
    setBusyKey(ids.length === 1 ? `writeback:${ids[0]}` : 'writeback:all');
    try {
      const res = await pluginRpc<{ message?: string }>(pluginId, 'endpoint-writeback', {
        ids: [...ids],
        ...(expectedGeneration !== undefined ? { expectedGeneration } : {}),
      });
      pushNotice('ok', res?.message ?? t('已将 {0} 个账号配置写回 zhin.config.yml', ids.length));
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, t('写回配置文件失败'), t));
    } finally {
      setBusyKey(null);
    }
  };

  const writebackCandidateIds = useMemo(
    () => drift.entries
      .filter((entry) => entry.kind === 'snapshot_only' || entry.kind === 'changed')
      .map((entry) => entry.id),
    [drift.entries],
  );

  const summary = useMemo(() => {
    const rawSummary = ops?.summary;
    const hasOpsSummary = rawSummary && typeof rawSummary.totalAccounts === 'number';
    if (hasOpsSummary) return rawSummary;
    const onlineCount = accounts.filter((a) => a.online).length;
    const totalReloginAttempts = accounts.reduce((acc, a) => acc + (a.reloginAttempts ?? 0), 0);
    const offlineOrRiskCount = accounts.filter((a) => (a.desiredEnabled && !a.online) || Boolean(a.startFailureMessage)).length;
    const qsignConfiguredCount = accounts.filter((a) => a.protocol?.signConfigured).length;
    const totalFriends = typeof assets?.totalFriends === 'number'
      ? assets.totalFriends
      : accounts.reduce((acc, a) => acc + (a.friendCount ?? 0), 0);
    const totalGroups = typeof assets?.totalGroups === 'number'
      ? assets.totalGroups
      : accounts.reduce((acc, a) => acc + (a.groupCount ?? 0), 0);
    return {
      totalAccounts: accounts.length,
      onlineCount,
      offlineCount: Math.max(0, accounts.length - onlineCount),
      connectingCount: 0,
      challengeCount: Math.max(activeLoginCount, challengeEndpointKeys.size),
      totalReloginAttempts,
      offlineOrRiskCount,
      qsignConfiguredCount,
      totalFriends,
      totalGroups,
    };
  }, [ops, accounts, assets, activeLoginCount, challengeEndpointKeys]);

  const refreshConfig = useMemo(
    () => ({
      onRefresh: () => { void refreshAll(pluginId, true); },
      onAutoRefresh: () => { void refreshAll(pluginId, true); },
      refreshing,
      updatedAt: lastUpdated,
      intervalMs,
      onIntervalChange: setIntervalMs,
    }),
    [pluginId, refreshAll, refreshing, lastUpdated, intervalMs],
  );

  usePageChrome({
    title: 'ICQQ',
    refresh: refreshConfig,
  });

  const assetAccounts = useMemo(() => {
    if (Array.isArray(assets?.accounts) && assets.accounts.length > 0) return assets.accounts;
    return accounts.map((a) => ({
      endpointId: a.endpointId,
      instanceId: a.instanceId,
      online: a.online,
      nickname: a.nickname,
      uin: a.uin,
      friendCount: a.friendCount,
      groupCount: a.groupCount,
      scopeUrl: a.scopeUrl,
      chatUrl: a.chatUrl,
      approvalUrl: a.approvalUrl,
      groups: [],
    }));
  }, [assets, accounts]);

  const verifyFlows = useMemo(() => {
    if (!verifyEndpointId) return mergedFlows;
    return mergedFlows.filter((f) => f.endpointKey === verifyEndpointId);
  }, [mergedFlows, verifyEndpointId]);

  const verifyLegacyTasks = useMemo(() => {
    if (!verifyEndpointId) return legacyTasks;
    return legacyTasks.filter((t) => t.endpointKey === verifyEndpointId);
  }, [legacyTasks, verifyEndpointId]);

  const failedCount = accounts.filter((a) => !a.online && !challengeEndpointKeys.has(a.endpointId) && Boolean(a.startFailureMessage)).length;
  const pendingCount = activeLoginCount + failedCount;
  const statusSummary = accounts.length > 0
    ? pendingCount > 0
      ? t('{0} 在线 · {1} 待处理', summary.onlineCount, pendingCount)
      : t('{0} / {1} 在线', summary.onlineCount, accounts.length)
    : t('未接入账号');

  const topAlert: AdapterWorkbenchAlert | null = loadError
    ? {
        tone: 'destructive',
        message: loadError,
        actionLabel: t('重试'),
        onAction: () => { void refreshAll(pluginId, true); },
      }
    : activeLoginCount > 0
      ? {
          tone: 'warning',
          message: t('有 {0} 个 QQ 账号需要完成扫码 / 滑块 / 设备锁验证', activeLoginCount),
          actionLabel: t('立即验证'),
          onAction: handleJumpToChallenge,
        }
      : status?.runtime?.needsMigration && !migrationConfirmed
        ? {
            tone: 'warning',
            message: t('当前账号清单尚未迁移至持久化目录，变更前需由管理员确认迁移'),
            actionLabel: status.runtime.canMigrate ? t('确认迁移模式') : undefined,
            onAction: status.runtime.canMigrate ? () => setMigrationConfirmed(true) : undefined,
          }
        : null;

  const topNotice: AdapterWorkbenchAlert | null = notice
    ? {
        tone: notice.kind === 'error' ? 'destructive' : notice.kind === 'warn' ? 'warning' : 'success',
        message: notice.text,
        actionLabel: t('知道了'),
        onAction: () => setNotice(null),
      }
    : null;

  if (loading && accounts.length === 0) {
    return (
      <div className="zhin-icqq">
        <style>{icqqWorkbenchStyles}</style>
        <LoadingBlock label={t('正在加载 ICQQ 运维状态…')} lines={4} />
      </div>
    );
  }

  return (
    <div className="zhin-icqq">
      <style>{icqqWorkbenchStyles}</style>
      <AdapterWorkbenchShell
        icon={<IconQqBrand />}
        title="ICQQ"
        statusSummary={statusSummary}
        addLabel={t('添加账号')}
        onAdd={canAdd ? handleOpenAdd : undefined}
        onRefresh={() => { void refreshAll(pluginId, true); }}
        refreshing={refreshing}
        refreshLabel={t('刷新状态')}
        alert={topAlert}
        notice={topNotice}
        isEmpty={accounts.length === 0}
        emptyGuide={
          <AdapterEmptyGuide
            icon={<IconQqBrand />}
            title={t('尚未接入 QQ 账号')}
            description={t('添加 QQ 号并配置协议与 QSign 签名节点后，可在此完成扫码/滑块验证并管理在线会话。')}
            actionLabel={canAdd ? t('添加 QQ 账号') : undefined}
            onAction={canAdd ? handleOpenAdd : undefined}
          />
        }
        extraSlot={
          <>
            {drift.entries.length > 0 && (
              <Disclosure
                summary={t('检测到配置文件与持久化账号目录存在 {0} 项差异', drift.entries.length)}
                description={drift.configPath ? t('配置路径：{0}', drift.configPath) : undefined}
                badge={<Badge variant="warning">{drift.entries.length}</Badge>}
              >
                <ContentStack gap="tight">
                  {drift.entries.map((item) => (
                    <div key={`${item.kind}:${item.id}`} className="zhin-icqq-toolbar">
                      <div className="zhin-icqq-pills">
                        <CodeText>{item.id}</CodeText>
                        <Badge variant="warning">
                          {item.kind === 'config_only'
                            ? t('仅在配置文件中存在')
                            : item.kind === 'snapshot_only'
                              ? t('仅在运行目录中存在')
                              : t('字段差异：{0}', item.fields?.join(', ') ?? '')}
                        </Badge>
                      </div>
                      <div className="zhin-icqq-row-actions">
                        {(item.kind === 'config_only' || item.kind === 'changed') && (canManage || drift.canImport) && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busyKey === `import:${item.id}`}
                            aria-busy={busyKey === `import:${item.id}` || undefined}
                            onClick={() => { void handleImportDrift(item.id, item.kind === 'config_only'); }}
                          >
                            {t('导入运行目录')}
                          </Button>
                        )}
                        {(item.kind === 'snapshot_only' || item.kind === 'changed') && (canManage || drift.canWriteback) && (
                          <Button
                            type="button"
                            size="sm"
                            variant="soft"
                            disabled={busyKey === `writeback:${item.id}` || busyKey === 'writeback:all'}
                            aria-busy={busyKey === `writeback:${item.id}` || undefined}
                            onClick={() => { void handleWritebackDrift([item.id]); }}
                          >
                            {t('写回配置文件')}
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                  {writebackCandidateIds.length > 1 && canManage && (
                    <div className="zhin-icqq-row-actions">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busyKey === 'writeback:all'}
                        aria-busy={busyKey === 'writeback:all' || undefined}
                        onClick={() => { void handleWritebackDrift(writebackCandidateIds); }}
                      >
                        {t('全部写回配置文件 ({0})', writebackCandidateIds.length)}
                      </Button>
                    </div>
                  )}
                </ContentStack>
              </Disclosure>
            )}

            {selectedAccount ? (
              <Tabs value={stageTab} onValueChange={setStageTab}>
                <TabsList>
                  <TabsTrigger value="assets">
                    {t('资产与群组 ({0} 群 · {1} 友)', summary.totalGroups, summary.totalFriends)}
                  </TabsTrigger>
                  <TabsTrigger value="qsign">
                    {t('协议与 QSign 诊断')}
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="assets">
                  <AssetsPanel
                    accounts={assetAccounts}
                    totalFriends={summary.totalFriends}
                    totalGroups={summary.totalGroups}
                    selectedEndpointId={selectedAccount.endpointId}
                  />
                </TabsContent>

                <TabsContent value="qsign">
                  <ContentStack gap="section">
                    <ProtocolQsignPanel
                      accounts={accounts}
                      probeByEndpoint={probeByEndpoint}
                      busyKey={busyKey}
                      selectedEndpointId={selectedAccount.endpointId}
                      onCheckAll={handleCheckQsignAll}
                      onCheckOne={handleCheckQsignOne}
                    />

                    <RiskReconnectPanel
                      accounts={accounts}
                      canManage={canManage}
                      busyKey={busyKey}
                      selectedEndpointId={selectedAccount.endpointId}
                      onResetRelogin={handleResetRelogin}
                      onClearSessionCache={handleClearSessionCache}
                    />
                  </ContentStack>
                </TabsContent>
              </Tabs>
            ) : null}
          </>
        }
        overlays={
          <>
            <Dialog
              open={verifyEndpointId !== null}
              onOpenChange={(open) => { if (!open) setVerifyEndpointId(null); }}
            >
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{t('QQ 登录验证 · {0}', verifyEndpointId ?? '')}</DialogTitle>
                  <DialogDescription>
                    {t('完成扫码、滑块 Ticket 或短信验证码校验后，账号将自动上线。')}
                  </DialogDescription>
                </DialogHeader>
                <LoginChallengeWorkbench
                  flows={verifyFlows}
                  legacyTasks={verifyLegacyTasks}
                  busyKey={busyKey}
                  nowMs={nowMs}
                  onSubmitAction={handleSubmitLoginAction}
                  onCancelLogin={handleCancelLogin}
                  onRefreshChallenge={handleRefreshChallenge}
                  onRelogin={handleRelogin}
                  onLoadFullFlow={handleLoadFullFlow}
                />
              </DialogContent>
            </Dialog>

            <AccountFormDialog
              open={dialogMode !== null}
              mode={dialogMode ?? 'add'}
              initialValues={editTarget?.values ?? DEFAULT_FORM_VALUES}
              initialId={editTarget?.id}
              submitting={busyKey === 'dialog:save'}
              error={dialogError}
              onOpenChange={(open) => { if (!open) setDialogMode(null); }}
              onSubmit={handleSaveAccount}
              onTestSignUrl={(url) => pluginRpc<QsignCheckResponse>(pluginId, 'qsign-check', { signApiAddr: url })}
            />

            <ConfirmDialog
              open={removeTarget !== null}
              onOpenChange={(open) => { if (!open) setRemoveTarget(null); }}
              variant="destructive"
              title={removeTarget ? t('确认移除 ICQQ 账号 {0}？', removeTarget.endpointId) : t('确认移除账号？')}
              description={t('将从账号目录移除该 QQ 配置并停止对应在线连接；本地设备缓存目录保留。')}
              confirmText={removeTarget?.endpointId}
              confirmLabel={t('确认移除')}
              onConfirm={async () => {
                if (!removeTarget) return;
                await handleRemoveAccount(removeTarget);
              }}
            />
          </>
        }
      >
        {sortedAccounts.map((account) => {
          const hasChallenge = challengeEndpointKeys.has(account.endpointId);
          const badge = accountCardBadge(account, hasChallenge, t);
          const cardState = toIcqqCardState(account, hasChallenge);
          const startBusy = busyKey === `start:${account.endpointId}`;
          const stopBusy = busyKey === `stop:${account.endpointId}`;
          const testBusy = busyKey === `test:${account.endpointId}`;
          const reloginBusy = busyKey === `relogin:${account.endpointId}`;
          const desiredRunning = Boolean(account.desiredEnabled && account.started);
          const cfg = configuredById.get(account.endpointId);

          const metrics: AdapterAccountMetric[] = [
            { label: t('发送 ↑'), value: account.stat.sentMsgCnt },
            { label: t('接收 ↓'), value: account.stat.recvMsgCnt },
            { label: t('好友'), value: account.friendCount },
            { label: t('群聊'), value: account.groupCount },
          ];

          const menuItems: AdapterAccountMenuItem[] = [
            ...(canManage && cfg
              ? [
                  {
                    key: 'edit',
                    label: t('编辑配置'),
                    disabled: busyKey === `edit:${account.endpointId}`,
                    onSelect: () => {
                      setSelectedEndpointId(account.endpointId);
                      void handleOpenEdit(account);
                    },
                  },
                ]
              : []),
            {
              key: 'relogin',
              label: reloginBusy ? t('发起中…') : t('重新登录'),
              disabled: reloginBusy,
              onSelect: () => {
                setSelectedEndpointId(account.endpointId);
                void handleRelogin(account.endpointId);
              },
            },
            {
              key: 'test',
              label: testBusy ? t('测试中…') : t('连通诊断'),
              disabled: testBusy,
              onSelect: () => {
                setSelectedEndpointId(account.endpointId);
                void handleTestConnection(account);
              },
            },
            {
              key: 'qsign',
              label: t('协议与 QSign 诊断'),
              onSelect: () => {
                setSelectedEndpointId(account.endpointId);
                setStageTab('qsign');
              },
            },
            ...(canRemove && account.instanceId
              ? [
                  {
                    key: 'remove',
                    label: t('删除账号'),
                    variant: 'danger' as const,
                    disabled: !canManage,
                    onSelect: () => setRemoveTarget(account),
                  },
                ]
              : []),
          ];

          return (
            <AdapterAccountCard
              key={account.endpointId}
              name={account.nickname || `QQ ${account.endpointId}`}
              subtitle={account.uin || account.endpointId}
              avatarUrl={qqAvatarUrl(account.uin || account.endpointId)}
              avatarFallback="QQ"
              state={cardState}
              statusLabel={badge.label}
              selected={selectedAccount?.endpointId === account.endpointId}
              enabled={desiredRunning}
              toggleDisabled={!canManage || startBusy || stopBusy}
              toggleLabel={desiredRunning ? t('停止账号 {0}', account.endpointId) : t('启动账号 {0}', account.endpointId)}
              onToggleEnabled={(checked) => {
                void handleToggleStartStop(account, checked ? 'start' : 'stop');
              }}
              menuItems={menuItems}
              metrics={metrics}
              healthySummary={t('在线 {0} · {1} 群 · {2} 好友', formatDurationMs(account.stat.uptimeMs, t), account.groupCount, account.friendCount)}
              verifyMessage={t('需要完成扫码、滑块 Ticket 或设备锁验证才能上线。')}
              errorMessage={account.startFailureMessage || t('登录失败，请检查密码、协议或 QSign 签名服务。')}
              footerMeta={`${t(account.protocol.platformLabel)} · ${account.protocol.signConfigured ? (account.protocol.signHost ?? 'QSign') : t('直连')}`}
              secondaryAction={
                cardState === 'error' && canManage && cfg
                  ? {
                      label: t('修改配置'),
                      variant: 'soft',
                      onClick: () => { void handleOpenEdit(account); },
                    }
                  : undefined
              }
              primaryAction={
                cardState === 'verify'
                  ? {
                      label: t('立即验证'),
                      variant: 'primary',
                      onClick: () => {
                        setSelectedEndpointId(account.endpointId);
                        setVerifyEndpointId(account.endpointId);
                      },
                    }
                  : cardState === 'online'
                    ? {
                        label: t('进入聊天'),
                        variant: 'secondary',
                        onClick: () => {
                          setSelectedEndpointId(account.endpointId);
                          navigateSpa(account.scopeUrl);
                        },
                      }
                    : cardState === 'error' && canManage
                      ? {
                          label: t('重试'),
                          variant: 'primary',
                          disabled: startBusy,
                          loading: startBusy,
                          onClick: () => { void handleToggleStartStop(account, 'start'); },
                        }
                      : cardState === 'stopped' && canManage
                        ? {
                            label: t('启动账号'),
                            variant: 'primary',
                            disabled: startBusy,
                            loading: startBusy,
                            onClick: () => { void handleToggleStartStop(account, 'start'); },
                          }
                        : undefined
              }
            />
          );
        })}
      </AdapterWorkbenchShell>
    </div>
  );
}
