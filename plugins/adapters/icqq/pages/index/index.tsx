import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { definePage } from '@zhin.js/console-contract';
import {
  Alert,
  AlertDescription,
  Badge,
  BotRailItem,
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
  CodeText,
  ConfirmDialog,
  ContentStack,
  Disclosure,
  EmptyState,
  Input,
  KeyValueList,
  LoadingBlock,
  MasterDetailWorkbench,
  PipelineFlow,
  QrStageCard,
  RefreshControl,
  StatusBadge,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  WorkbenchHero,
  usePageChrome,
  type PipelineStep,
  type QrStageStatus,
  type WorkbenchHeroMetric,
  type WorkbenchHeroStatus,
  type WorkbenchStatusTone,
} from '@zhin.js/console-ui';
import { AccountFormDialog } from './AccountFormDialog.js';
import { AssetsPanel } from './AssetsPanel.js';
import { ProtocolQsignPanel, RiskReconnectPanel } from './DiagnosticsPanel.js';
import {
  IconCheckCircle,
  IconMessage,
  IconPlay,
  IconPlus,
  IconQqBrand,
  IconQrCode,
  IconRefresh,
  IconServer,
  IconShield,
  IconSquare,
  IconTrash,
  IconWrench,
  IconZap,
} from './icons.js';
import { LoginChallengeWorkbench } from './LoginChallengeWorkbench.js';
import {
  consoleRpc,
  describeError,
  formatDurationMs,
  navigateSpa,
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

const PLATFORM_NAMES: Readonly<Record<string, string>> = {
  '1': 'Android 手机',
  '2': 'aPad 平板',
  '3': 'Android 手表',
  '4': 'macOS 桌面',
  '5': 'iPad 平板',
  '6': 'Android Pad',
};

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
        platformLabel: PLATFORM_NAMES[String(platform)] ?? `协议 ${platform}`,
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
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    platform: Number.parseInt(form.platform, 10) || 2,
    ver: form.ver.trim() || '9.1.70',
    qqnt: form.qqnt,
    ntLogin: form.ntLogin,
    autoReconnect: form.autoReconnect,
    autoServer: form.autoServer,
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

export function accountCardBadge(account: IcqqOpsAccount, hasChallenge: boolean): {
  readonly status: 'ok' | 'warn' | 'danger' | 'progress' | 'neutral';
  readonly railTone: WorkbenchStatusTone;
  readonly pulse: boolean;
  readonly label: string;
} {
  if (account.online) {
    return { status: 'ok', railTone: 'online', pulse: true, label: '在线' };
  }
  if (hasChallenge || account.pendingChallenge) {
    return { status: 'warn', railTone: 'warning', pulse: true, label: '待验证' };
  }
  if (!account.desiredEnabled || account.transportState === 'stopped') {
    return { status: 'neutral', railTone: 'idle', pulse: false, label: '已停止' };
  }
  if (account.startFailureMessage || account.recentEvents?.[0]?.kind === 'offline.kickoff') {
    return {
      status: 'danger',
      railTone: 'danger',
      pulse: false,
      label: account.recentEvents?.[0]?.kind === 'offline.kickoff' ? '踢线告警' : '异常',
    };
  }
  if (account.transportState === 'connecting' || account.transportState === 'reconnecting') {
    return {
      status: 'progress',
      railTone: 'warning',
      pulse: true,
      label: account.transportState === 'reconnecting' ? '重连中' : '连接中',
    };
  }
  return { status: 'warn', railTone: 'warning', pulse: false, label: '离线' };
}

export function resolveStandbyQrStatus(account: IcqqOpsAccount): QrStageStatus {
  if (!account.desiredEnabled || account.transportState === 'stopped') {
    return { label: '连接已停止', tone: 'idle', pulse: false };
  }
  if (account.transportState === 'reconnecting') {
    return { label: '退避重连中', tone: 'warning', pulse: true };
  }
  if (account.transportState === 'connecting') {
    return { label: '正在握手连接', tone: 'warning', pulse: true };
  }
  if (account.startFailureMessage || account.recentEvents?.[0]?.kind === 'offline.kickoff') {
    return { label: '登录或连接受阻', tone: 'danger', pulse: false };
  }
  return { label: '等待扫码或上线', tone: 'warning', pulse: false };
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

function QqAccountAvatar({ uin, label }: { uin?: string; label: string }) {
  const [failed, setFailed] = useState(false);
  const cleanUin = typeof uin === 'string' ? uin.trim() : '';
  useEffect(() => {
    setFailed(false);
  }, [cleanUin]);
  if (!/^\d{5,15}$/u.test(cleanUin) || failed) {
    return <IconQqBrand />;
  }
  return (
    <img
      src={`https://q1.qlogo.cn/g?b=qq&nk=${cleanUin}&s=100`}
      alt={label}
      className="zhin-icqq-rail-avatar"
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

export default function IcqqWorkbenchPage() {
  const [pluginId, setPluginId] = useState<string>('root/icqq');
  const [stageTab, setStageTab] = useState<string>('stage');
  const [selectedEndpointId, setSelectedEndpointId] = useState<string | null>(null);
  const [railFilter, setRailFilter] = useState<'all' | 'online' | 'challenge'>('all');
  const [railQuery, setRailQuery] = useState<string>('');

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
  const [drift, setDrift] = useState<IcqqConfigDriftView | null>(null);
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
        pluginRpc<IcqqConfigDriftView>(targetPluginId, 'endpoint-drift'),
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
      if (driftRes.status === 'fulfilled' && driftRes.value) {
        setDrift(driftRes.value);
      }

      if (statusRes.status === 'rejected') {
        setLoadError(describeError(statusRes.reason, '读取 ICQQ 适配器状态失败'));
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
  }, []);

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
    () => deriveMergedAccounts(status, ops, endpoints),
    [status, ops, endpoints],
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

  const filteredRailAccounts = useMemo(() => {
    const q = railQuery.trim().toLowerCase();
    return sortedAccounts.filter((account) => {
      if (railFilter === 'online' && !account.online) return false;
      if (railFilter === 'challenge' && !challengeEndpointKeys.has(account.endpointId)) return false;
      if (q) {
        const nick = account.nickname?.toLowerCase() ?? '';
        if (!account.endpointId.toLowerCase().includes(q) && !nick.includes(q)) return false;
      }
      return true;
    });
  }, [sortedAccounts, railFilter, railQuery, challengeEndpointKeys]);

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

  const handleSelectAccount = (endpointId: string) => {
    setSelectedEndpointId(endpointId);
    if (challengeEndpointKeys.has(endpointId)) {
      setStageTab('stage');
    }
  };

  const handleJumpToChallenge = () => {
    const target = sortedAccounts.find((a) => challengeEndpointKeys.has(a.endpointId));
    if (target) {
      setSelectedEndpointId(target.endpointId);
    }
    setStageTab('stage');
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
      pushNotice('error', `未找到账号 ${account.endpointId} 的实际配置，已阻止打开编辑抽屉`);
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
    try {
      if (dialogMode === 'add') {
        const values = accountPayloadFromForm(form, 'add');
        await pluginRpc(pluginId, 'endpoint-add', {
          id: form.id,
          values,
          ...casFields(),
        });
        setSelectedEndpointId(form.id);
        setStageTab('stage');
        pushNotice('ok', `已创建 ICQQ 账号 ${form.id}`);
      } else if (dialogMode === 'edit' && editTarget) {
        const values = accountPayloadFromForm(form, 'edit', editTarget.configured);
        const identityChanged = form.id !== editTarget.id;
        if (identityChanged) {
          await pluginRpc(pluginId, 'endpoint-replace', {
            instanceId: editTarget.instanceId,
            id: form.id,
            values,
            ...casFields(),
          });
          setSelectedEndpointId(form.id);
          pushNotice('ok', `已将账号 ${editTarget.id} 替换为 ${form.id}`);
        } else {
          await pluginRpc(pluginId, 'endpoint-update', {
            instanceId: editTarget.instanceId,
            id: form.id,
            values,
            ...casFields(),
          });
          pushNotice('ok', `已保存账号 ${form.id} 的协议与配置`);
        }
      }
      setDialogMode(null);
      await refreshAll(pluginId, true);
    } catch (caught) {
      setDialogError(describeError(caught, '保存账号失败'));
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
      pushNotice('ok', action === 'start' ? `正在启动账号 ${account.endpointId}…` : `已停止账号 ${account.endpointId}`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, action === 'start' ? '启动账号失败' : '停止账号失败'));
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
        `账号 ${account.endpointId} 连接检查：${res?.message ?? (res?.connected ? '正常' : '未连通')}${res?.latencyMs !== undefined ? ` (${res.latencyMs}ms)` : ''}`,
      );
    } catch (caught) {
      pushNotice('error', describeError(caught, '测试连接失败'));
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
      pushNotice('ok', `已删除 ICQQ 账号 ${account.endpointId}`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '删除账号失败'));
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
      pushNotice(res?.ok ? 'ok' : 'warn', res?.message ?? 'QSign 全量诊断已完成');
    } catch (caught) {
      pushNotice('error', describeError(caught, 'QSign 诊断失败'));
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
      pushNotice(res?.ok ? 'ok' : 'warn', `账号 ${endpointId}：${res?.message ?? '探测完成'}`);
    } catch (caught) {
      pushNotice('error', describeError(caught, 'QSign 测速失败'));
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
      pushNotice('ok', res?.message ?? `已为 ${account.endpointId} 重置退避并重连`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '重置重连失败'));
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
      pushNotice('ok', res?.message ?? `已清理 ${account.endpointId} 的缓存并触发重登`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '清理缓存重登失败'));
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
        pushNotice('ok', `账号 ${params.endpointKey} 登录响应已提交`);
      }
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '提交登录验证失败'));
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
      pushNotice('ok', '已取消该登录验证任务');
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '取消登录验证失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRefreshChallenge = async (endpointKey: string) => {
    setBusyKey(`refresh:${endpointKey}`);
    try {
      await consoleRpc('login.refresh', { adapter: 'icqq', endpointKey });
      pushNotice('ok', `已刷新账号 ${endpointKey} 的登录二维码`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '刷新二维码失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRelogin = async (endpointKey: string) => {
    setBusyKey(`relogin:${endpointKey}`);
    try {
      await consoleRpc('login.relogin', { adapter: 'icqq', endpointKey });
      pushNotice('ok', `已向账号 ${endpointKey} 重新发起登录请求`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '重新登录失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleImportDrift = async (id: string) => {
    setBusyKey(`import:${id}`);
    try {
      await pluginRpc(pluginId, 'endpoint-import', {
        id,
        start: true,
        ...casFields(),
      });
      pushNotice('ok', `已将配置文件中的账号 ${id} 导入运行目录`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '导入配置账号失败'));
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
      pushNotice('ok', res?.message ?? `已将 ${ids.length} 个账号配置写回 zhin.config.yml`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '写回配置文件失败'));
    } finally {
      setBusyKey(null);
    }
  };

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

  const hasChrome = usePageChrome({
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

  const heroStatus = useMemo<WorkbenchHeroStatus>(() => {
    if (summary.challengeCount > 0 || activeLoginCount > 0) {
      return {
        label: `有待处理登录验证 (${Math.max(summary.challengeCount, activeLoginCount)})`,
        tone: 'warning',
        pulse: true,
      };
    }
    if (summary.onlineCount > 0) {
      return {
        label: `${summary.onlineCount} 个账号在线`,
        tone: 'online',
        pulse: true,
      };
    }
    if (accounts.length > 0) {
      return {
        label: `${accounts.length} 个账号待上线`,
        tone: 'danger',
        pulse: false,
      };
    }
    return {
      label: '等待接入账号',
      tone: 'idle',
      pulse: false,
    };
  }, [summary.challengeCount, summary.onlineCount, activeLoginCount, accounts.length]);

  const heroMetrics = useMemo<readonly WorkbenchHeroMetric[]>(() => [
    {
      label: '在线账号',
      value: `${summary.onlineCount} / ${summary.totalAccounts}`,
      tone: summary.onlineCount > 0 ? 'success' : 'default',
    },
    {
      label: '群聊总数',
      value: summary.totalGroups,
      tone: 'primary',
    },
    {
      label: '好友总数',
      value: summary.totalFriends,
      tone: 'default',
    },
    {
      label: '待处理挑战',
      value: summary.challengeCount,
      tone: summary.challengeCount > 0 ? 'warning' : 'default',
    },
  ], [summary]);

  const selectedHasChallenge = selectedAccount ? challengeEndpointKeys.has(selectedAccount.endpointId) : false;

  const selectedFlows = useMemo(() => {
    if (!selectedAccount) return mergedFlows;
    return mergedFlows.filter((f) => f.endpointKey === selectedAccount.endpointId);
  }, [mergedFlows, selectedAccount]);

  const selectedLegacyTasks = useMemo(() => {
    if (!selectedAccount) return legacyTasks;
    return legacyTasks.filter((t) => t.endpointKey === selectedAccount.endpointId);
  }, [legacyTasks, selectedAccount]);

  const selectedConfigured = selectedAccount ? configuredById.get(selectedAccount.endpointId) : undefined;
  const selectedAssetAccount = selectedAccount
    ? assetAccounts.find((a) => a.endpointId === selectedAccount.endpointId)
    : undefined;

  const selectedPipelineSteps = useMemo<readonly PipelineStep[]>(() => {
    if (!selectedAccount) return [];
    const probe = probeByEndpoint[selectedAccount.endpointId];
    const qsignStatus = probe
      ? (probe.reachable ? 'ready' : probe.blocked ? 'warning' : 'danger')
      : selectedAccount.protocol.signConfigured
        ? 'active'
        : 'idle';
    const gatewayStatus = selectedAccount.online
      ? 'ready'
      : selectedHasChallenge || selectedAccount.transportState === 'connecting' || selectedAccount.transportState === 'reconnecting'
        ? 'warning'
        : selectedAccount.startFailureMessage || selectedAccount.recentEvents?.[0]?.kind === 'offline.kickoff'
          ? 'danger'
          : 'idle';

    return [
      {
        id: 'protocol',
        icon: <IconServer />,
        title: 'ICQQ 协议端',
        subtitle: `${selectedAccount.protocol.platformLabel} · ver ${selectedAccount.protocol.ver}`,
        value: `${selectedAccount.protocol.qqnt ? 'QQNT' : 'Classic'}${selectedAccount.protocol.ntLogin ? ' + NTLogin' : ''} · log:${selectedAccount.protocol.logLevel}`,
        status: !selectedAccount.desiredEnabled
          ? 'idle'
          : selectedAccount.startFailureMessage
            ? 'danger'
            : selectedAccount.online
              ? 'ready'
              : 'active',
        action: (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!canManage || !selectedConfigured || busyKey === `edit:${selectedAccount.endpointId}`}
            onClick={() => { void handleOpenEdit(selectedAccount); }}
          >
            调整协议
          </Button>
        ),
      },
      {
        id: 'qsign',
        icon: <IconZap />,
        title: 'QSign 签名服务',
        subtitle: probe
          ? (probe.reachable
              ? `HTTP ${probe.statusCode ?? 200} · ${probe.latencyMs ?? 0}ms`
              : probe.blocked
                ? 'SSRF 已拦截'
                : probe.timedOut
                  ? '探测超时'
                  : '不可达')
          : (selectedAccount.protocol.signConfigured ? '已配节点 · 待测速' : '未配置签名节点'),
        value: probe?.urlDisplay
          ?? selectedAccount.protocol.signHost
          ?? (selectedAccount.protocol.signConfigured ? '主机受保护' : '未设置 signApiAddr'),
        status: qsignStatus,
        action: (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busyKey === `qsign:${selectedAccount.endpointId}` || busyKey === 'qsign:all'}
            aria-busy={busyKey === `qsign:${selectedAccount.endpointId}` || undefined}
            onClick={() => { void handleCheckQsignOne(selectedAccount.endpointId); }}
          >
            {busyKey === `qsign:${selectedAccount.endpointId}` ? '测速中…' : '单点测速'}
          </Button>
        ),
      },
      {
        id: 'gateway',
        icon: <IconShield />,
        title: '腾讯网关',
        subtitle: selectedAccount.online
          ? '长连接通道正常'
          : selectedHasChallenge
            ? '等待人机/扫码校验'
            : selectedAccount.transportState === 'reconnecting'
              ? `退避第 ${selectedAccount.reloginAttempts}/${selectedAccount.reloginMaxAttempts} 次`
              : selectedAccount.transportState === 'connecting'
                ? '正在建立握手'
                : '未连接接入点',
        value: selectedAccount.protocol.autoServer ? '自动优选接入点' : '固定网关节点',
        status: gatewayStatus,
        action: (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busyKey === `test:${selectedAccount.endpointId}`}
            aria-busy={busyKey === `test:${selectedAccount.endpointId}` || undefined}
            onClick={() => { void handleTestConnection(selectedAccount); }}
          >
            {busyKey === `test:${selectedAccount.endpointId}` ? '测试中…' : '连通测试'}
          </Button>
        ),
      },
      {
        id: 'session',
        icon: <IconMessage />,
        title: 'Zhin 在线会话',
        subtitle: selectedAccount.online
          ? `在线 ${formatDurationMs(selectedAccount.stat.uptimeMs)} · ${selectedAccount.groupCount} 群`
          : `累计掉线 ${selectedAccount.stat.lostTimes} 次`,
        value: `收 ${selectedAccount.stat.recvMsgCnt} · 发 ${selectedAccount.stat.sentMsgCnt}`,
        status: selectedAccount.online ? 'ready' : selectedAccount.desiredEnabled ? 'active' : 'idle',
        action: (
          <Button asChild variant="outline" size="sm">
            <a
              className="console-touch"
              href={selectedAccount.scopeUrl}
              onClick={(e) => { e.preventDefault(); navigateSpa(selectedAccount.scopeUrl); }}
            >
              进入对话
            </a>
          </Button>
        ),
      },
    ];
  }, [selectedAccount, selectedHasChallenge, probeByEndpoint, canManage, selectedConfigured, busyKey]);

  const writebackCandidateIds = useMemo(
    () => (drift?.entries ?? [])
      .filter((entry) => entry.kind === 'missing_in_config' || entry.kind === 'changed')
      .map((entry) => entry.id),
    [drift],
  );

  const renderSelectedStage = () => {
    if (!selectedAccount) {
      if (mergedFlows.some((f) => f.state === 'active') || legacyTasks.length > 0) {
        return (
          <LoginChallengeWorkbench
            flows={mergedFlows}
            legacyTasks={legacyTasks}
            busyKey={busyKey}
            nowMs={nowMs}
            onSubmitAction={handleSubmitLoginAction}
            onCancelLogin={handleCancelLogin}
            onRefreshChallenge={handleRefreshChallenge}
            onRelogin={handleRelogin}
            onLoadFullFlow={handleLoadFullFlow}
          />
        );
      }
      return (
        <EmptyState
          illustration="messages"
          title="等待接入首个 QQ 账号"
          description="新增账号后，这里将居中展示扫码取景框、滑块验证码回填与实时会话通道。"
          action={
            <Button type="button" variant="soft" disabled={!canAdd} onClick={handleOpenAdd}>
              <IconPlus />
              立即创建 QQ 账号
            </Button>
          }
        />
      );
    }

    const badge = accountCardBadge(selectedAccount, selectedHasChallenge);
    const startBusy = busyKey === `start:${selectedAccount.endpointId}`;
    const stopBusy = busyKey === `stop:${selectedAccount.endpointId}`;
    const testBusy = busyKey === `test:${selectedAccount.endpointId}`;
    const reloginBusy = busyKey === `relogin:${selectedAccount.endpointId}`;
    const selectedPrefix = selectedConfigured?.values.commandPrefix;
    const hasActiveChallenge = selectedFlows.some(
      (f) => f.state === 'active' || (f.state === 'failed' && f.lastOutcome?.next && f.lastOutcome.next !== 'none'),
    ) || selectedLegacyTasks.length > 0;
    const standbyStatus = resolveStandbyQrStatus(selectedAccount);

    return (
      <ContentStack gap="stack">
        <Card>
          <CardContent>
            <div className="zhin-icqq-toolbar">
              <div className="zhin-icqq-stage-identity">
                <span className="zhin-icqq-stage-avatar" aria-hidden="true">
                  <IconQqBrand />
                </span>
                <div className="zhin-icqq-stage-title-wrap">
                  <div className="zhin-icqq-pills">
                    <h2 className="zhin-icqq-stage-title">
                      {selectedAccount.nickname ? `会话台 · ${selectedAccount.nickname}` : `会话台 · QQ ${selectedAccount.endpointId}`}
                    </h2>
                    <CodeText>{selectedAccount.endpointId}</CodeText>
                    <StatusBadge status={badge.status}>{badge.label}</StatusBadge>
                    {selectedHasChallenge && <Badge variant="warning">待完成人机/扫码</Badge>}
                  </div>
                  <span className="zhin-icqq-muted-meta">
                    {selectedAccount.protocol.platformLabel} · ver {selectedAccount.protocol.ver} · 前缀 {selectedPrefix || '默认'} · 日志 {selectedAccount.protocol.logLevel}
                  </span>
                </div>
              </div>

              <div className="zhin-icqq-row-actions">
                {!selectedAccount.desiredEnabled || !selectedAccount.started ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!canManage || startBusy}
                    aria-busy={startBusy || undefined}
                    onClick={() => { void handleToggleStartStop(selectedAccount, 'start'); }}
                  >
                    <IconPlay />
                    启动账号
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!canManage || stopBusy}
                    aria-busy={stopBusy || undefined}
                    onClick={() => { void handleToggleStartStop(selectedAccount, 'stop'); }}
                  >
                    <IconSquare />
                    停止账号
                  </Button>
                )}

                <Button
                  type="button"
                  variant="soft"
                  size="sm"
                  disabled={!canManage || !selectedConfigured || busyKey === `edit:${selectedAccount.endpointId}`}
                  aria-busy={busyKey === `edit:${selectedAccount.endpointId}` || undefined}
                  onClick={() => { void handleOpenEdit(selectedAccount); }}
                >
                  <IconWrench />
                  编辑配置
                </Button>

                {canRemove && (
                  <Button
                    type="button"
                    variant="destructive-outline"
                    size="sm"
                    onClick={() => setRemoveTarget(selectedAccount)}
                  >
                    <IconTrash />
                    删除
                  </Button>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <Tabs value={stageTab} onValueChange={setStageTab}>
          <TabsList>
            <TabsTrigger value="stage">
              登录舞台 & 实时状态
              {selectedHasChallenge ? ` (${challengeCountByEndpoint.get(selectedAccount.endpointId) ?? 1})` : ''}
            </TabsTrigger>
            <TabsTrigger value="assets">
              群聊与好友资产 ({selectedAssetAccount?.groupCount ?? selectedAccount.groupCount})
            </TabsTrigger>
            <TabsTrigger value="qsign">QSign 签名链路 & 诊断</TabsTrigger>
          </TabsList>

          <TabsContent value="stage">
            <ContentStack gap="stack">
              {hasActiveChallenge && (
                <LoginChallengeWorkbench
                  flows={selectedFlows}
                  legacyTasks={selectedLegacyTasks}
                  busyKey={busyKey}
                  nowMs={nowMs}
                  onSubmitAction={handleSubmitLoginAction}
                  onCancelLogin={handleCancelLogin}
                  onRefreshChallenge={handleRefreshChallenge}
                  onRelogin={handleRelogin}
                  onLoadFullFlow={handleLoadFullFlow}
                />
              )}

              {!selectedAccount.online && !hasActiveChallenge && (
                <QrStageCard
                  status={standbyStatus}
                  title={`QQ ${selectedAccount.endpointId} · 登录准备舞台`}
                  description={
                    !selectedAccount.desiredEnabled || selectedAccount.transportState === 'stopped'
                      ? '账号当前已停止。点击「启动并登录」后，如需扫码、滑块或短信验证，挑战界面将自动在此居中呈现。'
                      : selectedAccount.transportState === 'connecting' || selectedAccount.transportState === 'reconnecting'
                        ? '正在与腾讯网关建立会话握手；若下发二维码或风控挑战，取景框将实时自动切换。'
                        : '账号尚未在线，请重新发起登录获取最新二维码，或先检查 QSign 签名节点状态。'
                  }
                  qrContent={
                    <div className="zhin-icqq-qr-non-qr">
                      <IconQrCode />
                      <span className="zhin-icqq-qr-non-qr-label">{standbyStatus.label}</span>
                      <span className="zhin-icqq-qr-non-qr-sub">触发登录挑战后将展示实时二维码</span>
                    </div>
                  }
                  countdown={`退避计数 ${selectedAccount.reloginAttempts} / ${selectedAccount.reloginMaxAttempts} · 掉线 ${selectedAccount.stat.lostTimes} 次`}
                  actions={
                    <div className="zhin-icqq-qr-btn-row">
                      {!selectedAccount.desiredEnabled || !selectedAccount.started ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={!canManage || startBusy}
                          aria-busy={startBusy || undefined}
                          onClick={() => { void handleToggleStartStop(selectedAccount, 'start'); }}
                        >
                          <IconPlay />
                          启动并登录
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={reloginBusy}
                          aria-busy={reloginBusy || undefined}
                          onClick={() => { void handleRelogin(selectedAccount.endpointId); }}
                        >
                          <IconRefresh />
                          {reloginBusy ? '发起中…' : '重新发起登录'}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="soft"
                        size="sm"
                        disabled={testBusy}
                        aria-busy={testBusy || undefined}
                        onClick={() => { void handleTestConnection(selectedAccount); }}
                      >
                        <IconShield />
                        {testBusy ? '测试中…' : '连通测试'}
                      </Button>
                      <Button
                        type="button"
                        variant="soft"
                        size="sm"
                        disabled={!canManage || !selectedConfigured}
                        onClick={() => { void handleOpenEdit(selectedAccount); }}
                      >
                        <IconWrench />
                        修改协议参数
                      </Button>
                    </div>
                  }
                  footer={
                    <div className="zhin-icqq-stage-footer">
                      {selectedAccount.startFailureMessage && (
                        <Alert variant="destructive">
                          <AlertDescription>{selectedAccount.startFailureMessage}</AlertDescription>
                        </Alert>
                      )}
                      <div className="zhin-icqq-pills">
                        <Badge variant="info">{selectedAccount.protocol.platformLabel}</Badge>
                        <Badge variant="neutral">ver {selectedAccount.protocol.ver}</Badge>
                        {selectedAccount.protocol.qqnt && <Badge variant="success">QQNT</Badge>}
                        {selectedAccount.protocol.ntLogin && <Badge variant="outline">NTLogin</Badge>}
                        <Badge variant={selectedAccount.protocol.signConfigured ? 'success' : 'neutral'}>
                          {selectedAccount.protocol.signConfigured ? (selectedAccount.protocol.signHost ?? 'QSign 已配') : '未配 QSign'}
                        </Badge>
                      </div>
                    </div>
                  }
                />
              )}

              {selectedAccount.online && (
                <Card>
                  <CardHeader>
                    <div className="zhin-icqq-toolbar">
                      <CardTitle>
                        <span className="zhin-icqq-pills">
                          <IconCheckCircle />
                          <span>在线身份与会话运行态</span>
                        </span>
                      </CardTitle>
                      <div className="zhin-icqq-pills">
                        <StatusBadge status="ok">已连接在线</StatusBadge>
                        <Badge variant="info">{selectedAccount.protocol.platformLabel}</Badge>
                        <Badge variant="neutral">ver {selectedAccount.protocol.ver}</Badge>
                        {selectedAccount.protocol.qqnt && <Badge variant="success">QQNT</Badge>}
                        {selectedAccount.protocol.ntLogin && <Badge variant="outline">NTLogin</Badge>}
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <KeyValueList
                      columns={3}
                      items={[
                        {
                          key: 'identity',
                          label: '在线账号身份',
                          value: (
                            <span className="zhin-icqq-pills">
                              <CodeText>{selectedAccount.uin || selectedAccount.endpointId}</CodeText>
                              {selectedAccount.nickname && <span>{selectedAccount.nickname}</span>}
                            </span>
                          ),
                        },
                        {
                          key: 'uptime',
                          label: '本次在线时长',
                          value: formatDurationMs(selectedAccount.stat.uptimeMs),
                        },
                        {
                          key: 'protocol',
                          label: '协议与签名节点',
                          value: `${selectedAccount.protocol.platformLabel} · ${selectedAccount.protocol.signHost ?? (selectedAccount.protocol.signConfigured ? 'QSign 已配置' : '直连无签名')}`,
                        },
                        {
                          key: 'prefix',
                          label: '指令前缀与日志',
                          value: `前缀 ${selectedPrefix || '默认'} · 日志 ${selectedAccount.protocol.logLevel}`,
                        },
                        {
                          key: 'assets',
                          label: '实时通讯录规模',
                          value: `${selectedAccount.groupCount} 个群聊 · ${selectedAccount.friendCount} 位好友`,
                        },
                        {
                          key: 'traffic',
                          label: '收发吞吐计数',
                          value: `收 ${selectedAccount.stat.recvMsgCnt} · 发 ${selectedAccount.stat.sentMsgCnt}`,
                          hint: `掉线 ${selectedAccount.stat.lostTimes} 次`,
                        },
                      ]}
                    />
                  </CardContent>
                  <CardFooter>
                    <div className="zhin-icqq-row-actions">
                      <Button asChild variant="outline" size="sm">
                        <a
                          className="console-touch"
                          href={selectedAccount.scopeUrl}
                          onClick={(e) => { e.preventDefault(); navigateSpa(selectedAccount.scopeUrl); }}
                        >
                          <IconMessage />
                          进入聊天
                        </a>
                      </Button>
                      <Button asChild variant="soft" size="sm">
                        <a
                          className="console-touch"
                          href={selectedAccount.approvalUrl}
                          onClick={(e) => { e.preventDefault(); navigateSpa(selectedAccount.approvalUrl); }}
                        >
                          <IconShield />
                          入站审批
                        </a>
                      </Button>
                      <Button
                        type="button"
                        variant="soft"
                        size="sm"
                        disabled={testBusy}
                        aria-busy={testBusy || undefined}
                        onClick={() => { void handleTestConnection(selectedAccount); }}
                      >
                        {testBusy ? '测试中…' : '连通测试'}
                      </Button>
                      <Button
                        type="button"
                        variant="soft"
                        size="sm"
                        disabled={reloginBusy}
                        aria-busy={reloginBusy || undefined}
                        onClick={() => { void handleRelogin(selectedAccount.endpointId); }}
                      >
                        <IconRefresh />
                        {reloginBusy ? '重登中…' : '重新登录'}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!canManage || !selectedConfigured}
                        onClick={() => { void handleOpenEdit(selectedAccount); }}
                      >
                        <IconWrench />
                        编辑配置抽屉
                      </Button>
                    </div>
                  </CardFooter>
                </Card>
              )}
            </ContentStack>
          </TabsContent>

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
              <PipelineFlow
                title="签名与登录全链路拓扑"
                description={`实时追踪 QQ ${selectedAccount.endpointId} 从协议层、QSign 签名节点到腾讯网关及 Zhin 会话的健康度。`}
                steps={selectedPipelineSteps}
                actions={
                  <Button
                    type="button"
                    variant="soft"
                    size="sm"
                    disabled={busyKey === `qsign:${selectedAccount.endpointId}` || busyKey === 'qsign:all'}
                    aria-busy={busyKey === `qsign:${selectedAccount.endpointId}` || undefined}
                    onClick={() => { void handleCheckQsignOne(selectedAccount.endpointId); }}
                  >
                    <IconZap />
                    {busyKey === `qsign:${selectedAccount.endpointId}` ? '探测中…' : '诊断当前账号链路'}
                  </Button>
                }
              />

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
      </ContentStack>
    );
  };

  return (
    <div className="zhin-icqq">
      <style>{icqqWorkbenchStyles}</style>

      <WorkbenchHero
        tone="cyan"
        icon={<IconQqBrand />}
        title="ICQQ 登录与运维舞台"
        subtitle="扫码取景框、滑块/短信人机校验、QSign 签名链路与多账号实时调度。"
        status={heroStatus}
        badges={
          summary.qsignConfiguredCount > 0
            ? <Badge variant="outline">QSign 已配 {summary.qsignConfiguredCount}</Badge>
            : undefined
        }
        actions={
          <div className="zhin-icqq-row-actions">
            {activeLoginCount > 0 && (
              <Button type="button" variant="white" size="sm" onClick={handleJumpToChallenge}>
                <IconQrCode />
                处理待验证 ({activeLoginCount})
              </Button>
            )}
            {!hasChrome ? (
              <RefreshControl {...refreshConfig} />
            ) : (
              <Button
                type="button"
                variant="white"
                size="sm"
                disabled={refreshing}
                aria-busy={refreshing || undefined}
                onClick={() => { void refreshAll(pluginId, true); }}
              >
                <IconRefresh />
                {refreshing ? '同步中…' : '立即刷新'}
              </Button>
            )}
            <Button type="button" variant="primary" size="sm" disabled={!canAdd} onClick={handleOpenAdd}>
              <IconPlus />
              添加 QQ 账号
            </Button>
          </div>
        }
        metrics={heroMetrics}
      />

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : notice.kind === 'warn' ? 'warning' : 'success'}>
          <AlertDescription>{notice.text}</AlertDescription>
        </Alert>
      )}

      {loadError && (
        <Alert variant="destructive">
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
      )}

      {status?.runtime?.needsMigration && !migrationConfirmed && (
        <Alert variant="warning">
          <AlertDescription>
            <div className="zhin-icqq-toolbar">
              <span>当前账号清单尚未迁移至持久化目录，变更前需由管理员确认迁移（保留原账号与会话历史）。</span>
              {status.runtime.canMigrate && (
                <Button type="button" variant="white" size="sm" onClick={() => setMigrationConfirmed(true)}>
                  确认迁移模式
                </Button>
              )}
            </div>
          </AlertDescription>
        </Alert>
      )}

      {drift && drift.inSync === false && Array.isArray(drift.entries) && drift.entries.length > 0 && (
        <Disclosure
          summary={`检测到配置文件与持久化账号目录存在 ${drift.entries.length} 项差异`}
          description={drift.configPath ? `配置路径：${drift.configPath}` : undefined}
          badge={<Badge variant="warning">{drift.entries.length}</Badge>}
        >
          <ContentStack gap="tight">
            {drift.entries.map((item) => (
              <div key={`${item.kind}:${item.id}`} className="zhin-icqq-toolbar">
                <div className="zhin-icqq-pills">
                  <CodeText>{item.id}</CodeText>
                  <Badge variant="warning">
                    {item.kind === 'missing_in_directory'
                      ? '仅在配置文件中存在'
                      : item.kind === 'missing_in_config'
                        ? '仅在运行目录中存在'
                        : `字段差异：${item.fields?.join(', ') ?? ''}`}
                  </Badge>
                </div>
                <div className="zhin-icqq-row-actions">
                  {(item.kind === 'missing_in_directory' || item.kind === 'changed') && (canManage || drift.canImport) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busyKey === `import:${item.id}`}
                      aria-busy={busyKey === `import:${item.id}` || undefined}
                      onClick={() => { void handleImportDrift(item.id); }}
                    >
                      导入运行目录
                    </Button>
                  )}
                  {(item.kind === 'missing_in_config' || item.kind === 'changed') && (canManage || drift.canWriteback) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="soft"
                      disabled={busyKey === `writeback:${item.id}` || busyKey === 'writeback:all'}
                      aria-busy={busyKey === `writeback:${item.id}` || undefined}
                      onClick={() => { void handleWritebackDrift([item.id]); }}
                    >
                      写回配置文件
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
                  全部写回配置文件 ({writebackCandidateIds.length})
                </Button>
              </div>
            )}
          </ContentStack>
        </Disclosure>
      )}

      {loading && accounts.length === 0 ? (
        <LoadingBlock label="正在加载 ICQQ 运维状态…" lines={4} />
      ) : (
        <MasterDetailWorkbench
          railWidth="default"
          railHeader={
            <div className="zhin-icqq-rail-head">
              <div className="zhin-icqq-rail-title-row">
                <div className="zhin-icqq-rail-title-group">
                  <h2 className="zhin-icqq-rail-title">账号队列</h2>
                  <Badge variant="neutral">{accounts.length}</Badge>
                </div>
                <Button
                  type="button"
                  variant="soft"
                  size="sm"
                  disabled={!canAdd}
                  onClick={handleOpenAdd}
                >
                  <IconPlus />
                  新增
                </Button>
              </div>

              {accounts.length > 1 && (
                <div className="zhin-icqq-rail-filters">
                  <Button
                    type="button"
                    size="sm"
                    variant={railFilter === 'all' ? 'outline' : 'ghost'}
                    aria-pressed={railFilter === 'all'}
                    onClick={() => setRailFilter('all')}
                  >
                    全部
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={railFilter === 'online' ? 'outline' : 'ghost'}
                    aria-pressed={railFilter === 'online'}
                    onClick={() => setRailFilter('online')}
                  >
                    在线 ({summary.onlineCount})
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={railFilter === 'challenge' ? 'outline' : 'ghost'}
                    aria-pressed={railFilter === 'challenge'}
                    onClick={() => setRailFilter('challenge')}
                  >
                    待验证 ({challengeEndpointKeys.size})
                  </Button>
                </div>
              )}

              {accounts.length > 3 && (
                <Input
                  aria-label="筛选 QQ 账号"
                  value={railQuery}
                  placeholder="搜索 QQ 号或昵称…"
                  onChange={(e) => setRailQuery(e.target.value)}
                />
              )}
            </div>
          }
          rail={
            accounts.length === 0 ? (
              <div className="zhin-icqq-rail-empty">
                <p className="zhin-icqq-rail-empty-title">队列空闲</p>
                <p className="zhin-icqq-rail-empty-desc">接入 QQ 号后，账号将在此列队并支持一键启停。</p>
              </div>
            ) : filteredRailAccounts.length === 0 ? (
              <div className="zhin-icqq-rail-empty">
                <p className="zhin-icqq-rail-empty-title">无匹配账号</p>
                <p className="zhin-icqq-rail-empty-desc">当前过滤条件下没有账号，可重置筛选条件查看全部。</p>
                <Button
                  type="button"
                  variant="soft"
                  size="sm"
                  onClick={() => { setRailFilter('all'); setRailQuery(''); }}
                >
                  重置筛选
                </Button>
              </div>
            ) : (
              filteredRailAccounts.map((account) => {
                const hasChallenge = challengeEndpointKeys.has(account.endpointId);
                const badge = accountCardBadge(account, hasChallenge);
                const challengeCount = challengeCountByEndpoint.get(account.endpointId)
                  ?? (account.pendingChallenge ? 1 : 0);
                const startBusy = busyKey === `start:${account.endpointId}`;
                const stopBusy = busyKey === `stop:${account.endpointId}`;
                const desiredRunning = Boolean(account.desiredEnabled && account.started);

                return (
                  <BotRailItem
                    key={account.endpointId}
                    icon={
                      <QqAccountAvatar
                        uin={account.uin || account.endpointId}
                        label={account.nickname || `QQ ${account.endpointId}`}
                      />
                    }
                    title={account.nickname || `QQ ${account.endpointId}`}
                    subtitle={account.endpointId}
                    status={{ tone: badge.railTone, pulse: badge.pulse, label: badge.label }}
                    badgeCount={challengeCount}
                    selected={selectedAccount?.endpointId === account.endpointId}
                    onClick={() => handleSelectAccount(account.endpointId)}
                    actions={
                      <Switch
                        aria-label={desiredRunning ? `停止账号 ${account.endpointId}` : `启动账号 ${account.endpointId}`}
                        checked={desiredRunning}
                        disabled={!canManage || startBusy || stopBusy}
                        onClick={(e) => e.stopPropagation()}
                        onCheckedChange={(checked) => {
                          void handleToggleStartStop(account, checked ? 'start' : 'stop');
                        }}
                      />
                    }
                  />
                );
              })
            )
          }
          railFooter={
            accounts.length > 0 ? (
              <div className="zhin-icqq-rail-footer">
                <span>{summary.onlineCount} 在线 · {challengeEndpointKeys.size} 待验证</span>
                {challengeEndpointKeys.size > 0 && !selectedHasChallenge && (
                  <Button type="button" variant="ghost" size="sm" onClick={handleJumpToChallenge}>
                    定位待验证
                  </Button>
                )}
              </div>
            ) : undefined
          }
          stage={renderSelectedStage()}
        />
      )}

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
        title={removeTarget ? `确认移除 ICQQ 账号 ${removeTarget.endpointId}？` : '确认移除账号？'}
        description="将从账号目录移除该 QQ 配置并停止对应在线连接；本地设备缓存目录保留。"
        confirmText={removeTarget?.endpointId}
        confirmLabel="确认移除"
        onConfirm={async () => {
          if (!removeTarget) return;
          await handleRemoveAccount(removeTarget);
        }}
      />
    </div>
  );
}
