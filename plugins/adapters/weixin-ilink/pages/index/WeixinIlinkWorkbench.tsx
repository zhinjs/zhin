import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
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
  ErrorAlert,
  FormField,
  Input,
  KeyValueList,
  LoadingBlock,
  MasterDetailWorkbench,
  QrStageCard,
  RefreshControl,
  StatusBadge,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Timeline,
  WorkbenchHero,
  usePageChrome,
  type ConsoleStatus,
  type KeyValueItem,
  type QrStageStatus,
  type TimelineItem,
  type WorkbenchHeroMetric,
  type WorkbenchHeroStatus,
  type WorkbenchStatusTone,
} from '@zhin.js/console-ui';
import { PluginRpcError, resolvePluginId, useLocale } from '@zhin.js/client';
import {
  IconCheckCircle,
  IconExternalLink,
  IconMessage,
  IconPlay,
  IconPlus,
  IconQrCode,
  IconRefresh,
  IconShield,
  IconSquare,
  IconTrash,
  IconWechatBrand,
  IconWifi,
  IconWrench,
} from './icons.js';
import { WEIXIN_WORKBENCH_MESSAGES } from './messages.js';
import { resolveQrPreviewSrc } from './qr-code.js';
import {
  activeChallengeOfFlow,
  buildWeixinEndpointValues,
  callConsoleRpc,
  callPluginRpc,
  emptyWeixinFormValues,
  extractChallengeQrUrl,
  formatCountdownSec,
  formValuesFromWeixinAccount,
  mergeWeixinAccounts,
  navigateSpa,
  normalizeEndpointSummaries,
  normalizeIlinkHealth,
  normalizeLoginFlows,
  normalizeWeixinDrift,
  normalizeWeixinStatus,
  sortWeixinAccountsForRail,
  testWeixinEndpoint,
} from './rpc.js';
import { weixinIlinkWorkbenchStyles } from './styles.js';
import type {
  ConsoleLoginFlow,
  WeixinAccountFormValues,
  WeixinAccountHealthProfile,
  WeixinConfigDriftView,
  WeixinMergedAccount,
  WeixinNormalizedStatus,
  WeixinPageNotice,
  WeixinTestFeedback,
} from './types.js';
import { WeixinAccountForm, validateWeixinForm } from './WeixinAccountForm.js';

function formatError(error: unknown): string {
  if (error instanceof PluginRpcError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

function formatTimestamp(ts: number | undefined): string {
  if (ts === undefined || !Number.isFinite(ts)) return '—';
  try {
    return new Date(ts).toLocaleTimeString();
  } catch {
    return String(ts);
  }
}

function accountStatusInfo(
  account: WeixinMergedAccount,
  hasActiveQr: boolean,
  msg: typeof WEIXIN_WORKBENCH_MESSAGES['zh-CN'] | typeof WEIXIN_WORKBENCH_MESSAGES['en'],
): {
  readonly kind: ConsoleStatus;
  readonly railTone: WorkbenchStatusTone;
  readonly pulse: boolean;
  readonly label: string;
} {
  if (account.summary?.connected) {
    return { kind: 'ok', railTone: 'online', pulse: true, label: msg.statusOnline };
  }
  if (hasActiveQr || account.health?.pollingState === 'logging_in' || account.loginFlow?.state === 'active') {
    return { kind: 'progress', railTone: 'warning', pulse: true, label: msg.statusLoggingIn };
  }
  if (account.health?.pollingState === 'paused') {
    return { kind: 'warn', railTone: 'warning', pulse: true, label: msg.statusPaused };
  }
  if (account.summary?.lastError || account.summary?.startFailure || (account.health?.consecutivePollFailures ?? 0) > 0) {
    return { kind: 'danger', railTone: 'danger', pulse: false, label: msg.statusFailed };
  }
  if (account.desiredEnabled) {
    return { kind: 'progress', railTone: 'warning', pulse: true, label: msg.statusStarting };
  }
  return { kind: 'neutral', railTone: 'idle', pulse: false, label: msg.statusStopped };
}

function pollingLabel(
  state: string | undefined,
  msg: typeof WEIXIN_WORKBENCH_MESSAGES['zh-CN'] | typeof WEIXIN_WORKBENCH_MESSAGES['en'],
): string {
  switch (state) {
    case 'polling': return msg.pollingLabelPolling;
    case 'logging_in': return msg.pollingLabelLoggingIn;
    case 'paused': return msg.pollingLabelPaused;
    case 'stopped': return msg.pollingLabelStopped;
    default: return msg.pollingLabelIdle;
  }
}

function buildScopeChatHref(endpointId: string): string {
  return `/scope/weixin-ilink/${encodeURIComponent(endpointId)}`;
}

function handleScopeLinkClick(href: string, event: MouseEvent<HTMLAnchorElement>): void {
  if (
    event.defaultPrevented
    || event.button !== 0
    || event.metaKey
    || event.ctrlKey
    || event.shiftKey
    || event.altKey
  ) {
    return;
  }
  event.preventDefault();
  navigateSpa(href);
}

export function WeixinIlinkWorkbench() {
  const { locale } = useLocale();
  const msg = WEIXIN_WORKBENCH_MESSAGES[locale];

  const [pluginId, setPluginId] = useState<string>('weixin-ilink');
  const [status, setStatus] = useState<WeixinNormalizedStatus>(() => normalizeWeixinStatus({}));
  const [healthMap, setHealthMap] = useState<Readonly<Record<string, WeixinAccountHealthProfile>>>({});
  const [summaries, setSummaries] = useState<ReturnType<typeof normalizeEndpointSummaries>>([]);
  const [flows, setFlows] = useState<readonly ConsoleLoginFlow[]>([]);
  const [drift, setDrift] = useState<WeixinConfigDriftView>(() => normalizeWeixinDrift(null));

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | undefined>(undefined);
  const [intervalMs, setIntervalMs] = useState<number>(15_000);
  const [pageError, setPageError] = useState<string | null>(null);
  const [notice, setNotice] = useState<WeixinPageNotice | null>(null);

  const [stageTab, setStageTab] = useState<'stage' | 'guide'>('stage');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [qrFocusGlobal, setQrFocusGlobal] = useState<boolean>(false);
  const [railFilter, setRailFilter] = useState<'all' | 'online' | 'pending'>('all');
  const [railQuery, setRailQuery] = useState<string>('');

  const [qrRequestedId, setQrRequestedId] = useState<string>('');
  const [qrBusy, setQrBusy] = useState<boolean>(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [qrNotice, setQrNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [flowBusyId, setFlowBusyId] = useState<string | null>(null);

  const [drawerState, setDrawerState] = useState<{
    readonly mode: 'add' | 'edit' | 'replace';
    readonly account?: WeixinMergedAccount;
  } | null>(null);
  const [drawerValues, setDrawerValues] = useState<WeixinAccountFormValues>(() => emptyWeixinFormValues());
  const [drawerSubmitting, setDrawerSubmitting] = useState<boolean>(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<WeixinMergedAccount | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<Readonly<Record<string, WeixinTestFeedback>>>({});
  const [migrationConfirmed, setMigrationConfirmed] = useState<boolean>(false);

  const mountedRef = useRef(true);
  const seqRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const pushNotice = useCallback((kind: WeixinPageNotice['kind'], text: string) => {
    setNotice({ id: Date.now(), kind, text });
  }, []);

  const loadAll = useCallback(async (opts?: { readonly silent?: boolean }) => {
    const seq = ++seqRef.current;
    if (!opts?.silent) setRefreshing(true);
    try {
      const resolvedId = (await resolvePluginId({ adapter: 'weixin-ilink' }).catch(() => undefined)) || 'weixin-ilink';
      const [statusRes, healthRes, endpointsRes, flowsRes, driftRes] = await Promise.allSettled([
        callPluginRpc<unknown>(resolvedId, 'status'),
        callPluginRpc<unknown>(resolvedId, 'ilink-health'),
        callConsoleRpc<unknown>('endpoint.list'),
        callConsoleRpc<unknown>('login.flow.list', { adapter: 'weixin-ilink' }),
        callPluginRpc<unknown>(resolvedId, 'endpoint-drift'),
      ]);

      const rawFlows = flowsRes.status === 'fulfilled' ? normalizeLoginFlows(flowsRes.value) : [];
      const hydratedFlows = await Promise.all(
        rawFlows.map(async (flow) => {
          if (flow.state !== 'active') return flow;
          try {
            const detail = await callConsoleRpc<{ flow?: ConsoleLoginFlow }>('login.flow.get', {
              flowId: flow.id,
              adapter: flow.adapter,
              endpointKey: flow.endpointKey,
            });
            return detail?.flow ?? flow;
          } catch {
            return flow;
          }
        }),
      );

      if (!mountedRef.current || seq !== seqRef.current) return;

      setPluginId(resolvedId);
      if (statusRes.status === 'fulfilled') {
        setStatus(normalizeWeixinStatus(statusRes.value));
        setPageError(null);
      } else {
        setPageError(formatError(statusRes.reason));
      }
      if (healthRes.status === 'fulfilled' && healthRes.value) {
        setHealthMap(normalizeIlinkHealth(healthRes.value));
      }
      if (endpointsRes.status === 'fulfilled' && endpointsRes.value) {
        setSummaries(normalizeEndpointSummaries(endpointsRes.value));
      }
      if (driftRes.status === 'fulfilled') {
        setDrift(normalizeWeixinDrift(driftRes.value));
      }
      setFlows(hydratedFlows);
      setLastUpdatedAt(Date.now());
    } catch (error) {
      if (!mountedRef.current || seq !== seqRef.current) return;
      setPageError(formatError(error));
    } finally {
      if (mountedRef.current && seq === seqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeLoginFlows = useMemo(
    () => flows.filter(f => f.state === 'active'),
    [flows],
  );

  const isConsoleQrActive = status.qr.state === 'waiting'
    || status.qr.state === 'scanned'
    || status.qr.state === 'needs_save';

  const isQrPollingActive = status.qr.state === 'waiting'
    || status.qr.state === 'scanned'
    || activeLoginFlows.length > 0;

  useEffect(() => {
    if (!isQrPollingActive) return;
    const pollTimer = setInterval(() => {
      void loadAll({ silent: true });
    }, 1_500);
    const tickTimer = setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => {
      clearInterval(pollTimer);
      clearInterval(tickTimer);
    };
  }, [isQrPollingActive, loadAll]);

  const accounts = useMemo(
    () => mergeWeixinAccounts(status, healthMap, summaries, flows),
    [status, healthMap, summaries, flows],
  );

  const sortedAccounts = useMemo(
    () => sortWeixinAccountsForRail(accounts, status.qr.targetInstanceId, isConsoleQrActive),
    [accounts, status.qr.targetInstanceId, isConsoleQrActive],
  );

  const isAccountPendingQr = useCallback((account: WeixinMergedAccount): boolean => {
    if (isConsoleQrActive && status.qr.targetInstanceId && account.instanceId === status.qr.targetInstanceId) {
      return true;
    }
    if (account.loginFlow?.state === 'active') return true;
    return !account.summary?.connected && account.health?.pollingState === 'logging_in';
  }, [isConsoleQrActive, status.qr.targetInstanceId]);

  const stats = useMemo(() => {
    let online = 0;
    let polling = 0;
    let traffic = 0;
    let pendingFromAccounts = 0;
    for (const acc of accounts) {
      if (acc.summary?.connected) online += 1;
      if (acc.health?.pollingState === 'polling') polling += 1;
      if (isAccountPendingQr(acc)) pendingFromAccounts += 1;
      if (acc.summary?.messageStats) {
        traffic += acc.summary.messageStats.sent + acc.summary.messageStats.received;
      }
    }
    const globalPending = isConsoleQrActive && !status.qr.targetInstanceId ? 1 : 0;
    return {
      online,
      configured: accounts.length,
      polling,
      traffic,
      pendingQr: pendingFromAccounts + globalPending,
    };
  }, [accounts, isAccountPendingQr, isConsoleQrActive, status.qr.targetInstanceId]);

  const filteredRailAccounts = useMemo(() => {
    const q = railQuery.trim().toLowerCase();
    return sortedAccounts.filter((account) => {
      if (railFilter === 'online' && !account.summary?.connected) return false;
      if (railFilter === 'pending' && !isAccountPendingQr(account)) return false;
      if (q) {
        const uid = account.health?.ilinkUserId?.toLowerCase() ?? '';
        if (!account.id.toLowerCase().includes(q) && !uid.includes(q)) return false;
      }
      return true;
    });
  }, [sortedAccounts, railFilter, railQuery, isAccountPendingQr]);

  const selectedAccount = useMemo(() => {
    if (sortedAccounts.length === 0) return null;
    if (selectedId) {
      const matched = sortedAccounts.find(a => a.id === selectedId);
      if (matched) return matched;
    }
    return sortedAccounts[0] ?? null;
  }, [sortedAccounts, selectedId]);

  useEffect(() => {
    if (sortedAccounts.length === 0) {
      if (selectedId !== null) setSelectedId(null);
      return;
    }
    if (!selectedId || !sortedAccounts.some(a => a.id === selectedId)) {
      setSelectedId(sortedAccounts[0]!.id);
    }
  }, [sortedAccounts, selectedId]);

  // When global QR scan finishes saving, focus the newly created account.
  useEffect(() => {
    if (status.qr.state === 'saved' && status.qr.savedEndpointId) {
      if (sortedAccounts.some(a => a.id === status.qr.savedEndpointId)) {
        setSelectedId(status.qr.savedEndpointId);
        setQrFocusGlobal(false);
      }
    }
  }, [status.qr.state, status.qr.savedEndpointId, sortedAccounts]);

  const refreshConfig = useMemo(() => ({
    onRefresh: () => { void loadAll(); },
    onAutoRefresh: () => { void loadAll({ silent: true }); },
    refreshing,
    updatedAt: lastUpdatedAt,
    intervalMs,
    onIntervalChange: setIntervalMs,
  }), [loadAll, refreshing, lastUpdatedAt, intervalMs]);

  const chromeAttached = usePageChrome({
    title: msg.chromeTitle,
    refresh: refreshConfig,
  });

  const casFields = useCallback((): Record<string, unknown> | null => {
    if (status.generation === undefined) return null;
    return {
      expectedGeneration: status.generation,
      expectedRevision: status.revision,
      ...(status.needsMigration && migrationConfirmed ? { confirmMigration: true } : {}),
    };
  }, [status.generation, status.revision, status.needsMigration, migrationConfirmed]);

  const handleStartQr = async (targetInstanceId?: string) => {
    const cas = casFields();
    setQrError(null);
    setQrNotice(null);
    if (!cas || !status.canManage) {
      setQrError(msg.qrUnavailableHint);
      return;
    }
    setStageTab('stage');
    if (!targetInstanceId) setQrFocusGlobal(true);
    setQrBusy(true);
    try {
      const res = await callPluginRpc<{ message?: string }>(pluginId, 'ilink-qr-start', {
        ...cas,
        ...(targetInstanceId ? { instanceId: targetInstanceId } : {}),
        ...(!targetInstanceId && qrRequestedId.trim() ? { id: qrRequestedId.trim() } : {}),
      });
      if (res?.message) setQrNotice(res.message);
      await loadAll({ silent: true });
    } catch (error) {
      const errMsg = formatError(error);
      setQrError(errMsg);
      if (targetInstanceId && selectedAccount?.summary?.connected) {
        pushNotice('error', errMsg);
      }
    } finally {
      if (mountedRef.current) setQrBusy(false);
    }
  };

  const handleRefreshQr = async () => {
    setQrError(null);
    setQrBusy(true);
    try {
      const res = await callPluginRpc<{ message?: string }>(pluginId, 'ilink-qr-refresh', {});
      if (res?.message) setQrNotice(res.message);
      await loadAll({ silent: true });
    } catch (error) {
      setQrError(formatError(error));
    } finally {
      if (mountedRef.current) setQrBusy(false);
    }
  };

  const handleCommitQr = async () => {
    const cas = casFields();
    if (!cas) return;
    setQrError(null);
    setQrBusy(true);
    try {
      const res = await callPluginRpc<{ message?: string }>(pluginId, 'ilink-qr-commit', cas);
      if (res?.message) setQrNotice(res.message);
      await loadAll({ silent: true });
    } catch (error) {
      setQrError(formatError(error));
    } finally {
      if (mountedRef.current) setQrBusy(false);
    }
  };

  const handleCancelQr = async () => {
    setQrError(null);
    setQrBusy(true);
    try {
      const res = await callPluginRpc<{ message?: string }>(pluginId, 'ilink-qr-cancel', {});
      setQrNotice(res?.message ?? msg.qrCancelledBanner);
      await loadAll({ silent: true });
    } catch (error) {
      setQrError(formatError(error));
    } finally {
      if (mountedRef.current) setQrBusy(false);
    }
  };

  const handleFlowRefresh = async (flow: ConsoleLoginFlow) => {
    setFlowBusyId(flow.id);
    setQrError(null);
    try {
      await callConsoleRpc<unknown>('login.refresh', {
        adapter: flow.adapter,
        endpointKey: flow.endpointKey,
      });
      await loadAll({ silent: true });
    } catch (error) {
      pushNotice('error', formatError(error));
    } finally {
      if (mountedRef.current) setFlowBusyId(null);
    }
  };

  const handleFlowCancel = async (flow: ConsoleLoginFlow) => {
    setFlowBusyId(flow.id);
    setQrError(null);
    try {
      await callConsoleRpc<unknown>('login.cancel', {
        ...(flow.activeTaskId ? { taskId: flow.activeTaskId } : {}),
        reason: 'console_cancelled',
        ...(flow.endpointIdentity ? { endpointIdentity: flow.endpointIdentity } : {}),
      });
      await loadAll({ silent: true });
    } catch (error) {
      pushNotice('error', formatError(error));
    } finally {
      if (mountedRef.current) setFlowBusyId(null);
    }
  };

  const openAddDrawer = useCallback(() => {
    setDrawerValues(emptyWeixinFormValues());
    setDrawerError(null);
    setDrawerState({ mode: 'add' });
  }, []);

  const openEditDrawer = useCallback((account: WeixinMergedAccount, mode: 'edit' | 'replace') => {
    setDrawerValues(formValuesFromWeixinAccount(account));
    setDrawerError(null);
    setDrawerState({ mode, account });
  }, []);

  const handleDrawerSubmit = async (effectiveMode: 'add' | 'update' | 'replace') => {
    if (!drawerState) return;
    setDrawerError(null);
    const checkMode = effectiveMode === 'add' ? 'add' : effectiveMode === 'replace' ? 'replace' : 'edit';
    const invalid = validateWeixinForm(drawerValues, checkMode, msg);
    if (invalid) {
      setDrawerError(invalid);
      return;
    }
    const cas = casFields();
    if (!cas || !status.canManage || (effectiveMode !== 'add' && !drawerState.account?.instanceId)) {
      setDrawerError(msg.qrUnavailableHint);
      return;
    }

    setDrawerSubmitting(true);
    try {
      const targetId = drawerValues.id.trim();
      if (effectiveMode === 'add') {
        await callPluginRpc<unknown>(pluginId, 'endpoint-add', {
          id: targetId,
          ...cas,
          values: buildWeixinEndpointValues(drawerValues, 'add'),
        });
        setSelectedId(targetId);
        setQrFocusGlobal(false);
        setStageTab('stage');
      } else {
        const op = effectiveMode === 'replace' ? 'endpoint-replace' : 'endpoint-update';
        await callPluginRpc<unknown>(pluginId, op, {
          instanceId: drawerState.account!.instanceId,
          ...(op === 'endpoint-replace' ? { id: targetId } : {}),
          ...cas,
          values: buildWeixinEndpointValues(drawerValues, op === 'endpoint-replace' ? 'replace' : 'update'),
        });
        if (op === 'endpoint-replace') setSelectedId(targetId);
      }
      setDrawerState(null);
      await loadAll({ silent: true });
    } catch (error) {
      setDrawerError(formatError(error));
    } finally {
      if (mountedRef.current) setDrawerSubmitting(false);
    }
  };

  const handleToggleAccount = async (account: WeixinMergedAccount, nextEnabled?: boolean) => {
    const cas = casFields();
    if (!cas || !account.instanceId) return;
    const shouldStart = nextEnabled ?? !account.desiredEnabled;
    setBusyKey(`toggle:${account.id}`);
    try {
      await callPluginRpc<unknown>(pluginId, shouldStart ? 'endpoint-start' : 'endpoint-stop', {
        instanceId: account.instanceId,
        ...cas,
      });
      await loadAll({ silent: true });
    } catch (error) {
      pushNotice('error', formatError(error));
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const handleTestAccount = async (account: WeixinMergedAccount) => {
    setBusyKey(`test:${account.id}`);
    try {
      const res = await testWeixinEndpoint(account.id);
      const ok = Boolean(res?.reachable || res?.connected);
      const latency = typeof res?.latencyMs === 'number' ? ` (${res.latencyMs}ms)` : '';
      const message = res?.message
        ? `${res.message}${latency}`
        : `${ok ? msg.testPassed : msg.testFailed}${latency}`;
      setTestFeedback(prev => ({
        ...prev,
        [account.id]: { endpointId: account.id, ok, message },
      }));
    } catch (error) {
      setTestFeedback(prev => ({
        ...prev,
        [account.id]: { endpointId: account.id, ok: false, message: formatError(error) },
      }));
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget?.instanceId) return;
    const cas = casFields();
    if (!cas) throw new Error(msg.qrUnavailableHint);
    await callPluginRpc<unknown>(pluginId, 'endpoint-remove', {
      instanceId: deleteTarget.instanceId,
      ...cas,
    });
    setDeleteTarget(null);
    await loadAll({ silent: true });
  };

  const handleImportDrift = async (id: string) => {
    const cas = casFields();
    if (!cas) return;
    setBusyKey(`import:${id}`);
    try {
      await callPluginRpc<unknown>(pluginId, 'endpoint-import', {
        id,
        start: true,
        ...cas,
      });
      pushNotice('ok', `${msg.driftImport}: ${id}`);
      await loadAll({ silent: true });
    } catch (error) {
      pushNotice('error', formatError(error));
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const handleWritebackDrift = async (ids: readonly string[]) => {
    if (ids.length === 0) return;
    setBusyKey(ids.length === 1 ? `writeback:${ids[0]}` : 'writeback:all');
    try {
      const res = await callPluginRpc<{ message?: string }>(pluginId, 'endpoint-writeback', {
        ids: [...ids],
        ...(status.generation !== undefined ? { expectedGeneration: status.generation } : {}),
      });
      pushNotice('ok', res?.message ?? `${msg.driftWriteback}: ${ids.join(', ')}`);
      await loadAll({ silent: true });
    } catch (error) {
      pushNotice('error', formatError(error));
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const handleJumpToPending = () => {
    setStageTab('stage');
    if (isConsoleQrActive && !status.qr.targetInstanceId) {
      setQrFocusGlobal(true);
      return;
    }
    const target = sortedAccounts.find(isAccountPendingQr);
    if (target) {
      setSelectedId(target.id);
      setQrFocusGlobal(false);
    }
  };

  const writebackCandidateIds = useMemo(
    () => drift.entries
      .filter(entry => entry.kind === 'missing_in_config' || entry.kind === 'changed')
      .map(entry => entry.id),
    [drift.entries],
  );

  const heroStatus = useMemo<WorkbenchHeroStatus>(() => {
    if (stats.pendingQr > 0) {
      return {
        label: msg.heroStatusPending.replace('{count}', String(stats.pendingQr)),
        tone: 'warning',
        pulse: true,
      };
    }
    if (stats.online > 0) {
      return {
        label: msg.heroStatusOnline.replace('{count}', String(stats.online)),
        tone: 'online',
        pulse: true,
      };
    }
    if (accounts.length > 0) {
      return {
        label: msg.heroStatusOffline.replace('{count}', String(accounts.length)),
        tone: 'danger',
        pulse: false,
      };
    }
    return {
      label: msg.heroStatusIdle,
      tone: 'idle',
      pulse: false,
    };
  }, [stats.pendingQr, stats.online, accounts.length, msg]);

  const heroMetrics = useMemo<readonly WorkbenchHeroMetric[]>(() => [
    {
      label: msg.metricOnline,
      value: `${stats.online} / ${stats.configured}`,
      tone: stats.online > 0 ? 'success' : 'default',
    },
    {
      label: msg.metricPendingQr,
      value: stats.pendingQr,
      tone: stats.pendingQr > 0 ? 'warning' : 'default',
    },
    {
      label: msg.metricPolling,
      value: stats.polling,
      tone: 'primary',
    },
    {
      label: msg.metricTotal,
      value: stats.configured,
      hint: msg.metricTrafficHint.replace('{count}', String(stats.traffic)),
      tone: 'default',
    },
  ], [stats, msg]);

  const consoleQrSrc = status.qr.url ? resolveQrPreviewSrc(status.qr.url) : null;
  const qrRemainingSec = formatCountdownSec(status.qr.expiresAt, nowMs);
  const qrExpired = qrRemainingSec !== undefined && qrRemainingSec === 0;

  const renderConsoleQrStage = (targetAccount?: WeixinMergedAccount) => {
    const isWaitingOrScanned = status.qr.state === 'waiting' || status.qr.state === 'scanned';
    const isNeedsSave = status.qr.state === 'needs_save';
    const isTargetMatch = targetAccount
      ? Boolean(targetAccount.instanceId && status.qr.targetInstanceId === targetAccount.instanceId)
      : !status.qr.targetInstanceId;

    const showLiveQr = isTargetMatch && (isWaitingOrScanned || isNeedsSave || status.qr.state === 'expired' || status.qr.state === 'failed');

    const stageStatus: QrStageStatus = showLiveQr
      ? status.qr.state === 'scanned'
        ? { label: msg.qrScannedTitle, tone: 'warning', pulse: true }
        : status.qr.state === 'waiting'
          ? { label: qrExpired ? msg.qrCountdownExpired : msg.qrWaitingTitle, tone: qrExpired ? 'danger' : 'warning', pulse: !qrExpired }
          : status.qr.state === 'needs_save'
            ? { label: msg.qrNeedsSaveTitle, tone: 'warning', pulse: true }
            : { label: msg.statusFailed, tone: 'danger', pulse: false }
      : targetAccount
        ? {
            label: accountStatusInfo(targetAccount, false, msg).label,
            tone: accountStatusInfo(targetAccount, false, msg).railTone,
            pulse: accountStatusInfo(targetAccount, false, msg).pulse,
          }
        : { label: msg.qrPlaceholderLabel, tone: 'idle', pulse: false };

    const stageTitle = targetAccount
      ? (showLiveQr
          ? msg.qrRescanStageTitle.replace('{id}', targetAccount.id)
          : msg.qrStandbyTitle.replace('{id}', targetAccount.id))
      : msg.qrStageOnboardingTitle;

    const stageDescription = showLiveQr
      ? (status.qr.state === 'scanned'
          ? msg.qrScannedDesc
          : status.qr.state === 'needs_save'
            ? msg.qrNeedsSaveDesc
            : isWaitingOrScanned
              ? msg.qrWaitingDesc
              : msg.qrExpiredBanner)
      : targetAccount
        ? msg.qrStandbyDesc
        : msg.qrStageOnboardingDesc;

    const countdownText = showLiveQr && isWaitingOrScanned
      ? (qrRemainingSec !== undefined
          ? (qrExpired ? msg.qrCountdownExpired : msg.qrCountdownRemaining.replace('{sec}', String(qrRemainingSec)))
          : msg.qrCountdownIdle)
      : msg.qrCountdownIdle;

    const lastErr = targetAccount
      ? (targetAccount.health?.lastPollError ?? targetAccount.summary?.lastError?.message)
      : undefined;
    const feedback = targetAccount ? testFeedback[targetAccount.id] : undefined;
    const targetBusy = Boolean(targetAccount && (busyKey === `toggle:${targetAccount.id}` || busyKey === `test:${targetAccount.id}`));

    return (
      <QrStageCard
        status={stageStatus}
        title={stageTitle}
        description={stageDescription}
        qrContent={
          showLiveQr && isWaitingOrScanned && consoleQrSrc ? (
            <img src={consoleQrSrc} alt={msg.qrAlt} />
          ) : (
            <div className="zhin-ilink-qr-non-qr">
              <IconQrCode />
              <span className="zhin-ilink-qr-non-qr-label">{stageStatus.label}</span>
              <span className="zhin-ilink-qr-non-qr-sub">{msg.qrPlaceholderSub}</span>
            </div>
          )
        }
        countdown={countdownText}
        actions={
          <div className="zhin-ilink-qr-form">
            {qrError || (showLiveQr && status.qr.error) ? (
              <Alert variant="destructive">
                <AlertDescription>{qrError ?? status.qr.error}</AlertDescription>
              </Alert>
            ) : null}

            {qrNotice ? (
              <Alert variant={status.qr.state === 'saved' ? 'success' : 'default'}>
                <AlertDescription>{qrNotice}</AlertDescription>
              </Alert>
            ) : null}

            {!targetAccount && status.qr.state === 'saved' && status.qr.savedEndpointId ? (
              <Alert variant="success">
                <AlertDescription>
                  {msg.qrSavedBanner.replace('{endpoint}', status.qr.savedEndpointId)}
                </AlertDescription>
              </Alert>
            ) : null}

            {showLiveQr && isWaitingOrScanned ? (
              <div className="zhin-ilink-qr-btn-row">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={qrBusy}
                  aria-busy={qrBusy || undefined}
                  onClick={() => void handleRefreshQr()}
                >
                  <IconRefresh />
                  {msg.qrRefreshButton}
                </Button>
                {status.qr.url ? (
                  <Button asChild variant="soft" size="sm">
                    <a
                      href={status.qr.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="console-touch"
                    >
                      <IconExternalLink />
                      {msg.qrOpenLink}
                    </a>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="destructive-outline"
                  size="sm"
                  disabled={qrBusy}
                  onClick={() => void handleCancelQr()}
                >
                  {msg.qrCancelButton}
                </Button>
              </div>
            ) : showLiveQr && isNeedsSave ? (
              <div className="zhin-ilink-qr-btn-row">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={qrBusy}
                  aria-busy={qrBusy || undefined}
                  onClick={() => void handleCommitQr()}
                >
                  {msg.qrCommitButton}
                </Button>
                <Button
                  type="button"
                  variant="destructive-outline"
                  size="sm"
                  disabled={qrBusy}
                  onClick={() => void handleCancelQr()}
                >
                  {msg.qrCancelButton}
                </Button>
              </div>
            ) : (
              <>
                {!targetAccount ? (
                  <FormField label={msg.qrNewEndpointIdLabel} htmlFor="ilink-qr-new-id">
                    <Input
                      id="ilink-qr-new-id"
                      value={qrRequestedId}
                      onChange={(event) => setQrRequestedId(event.target.value)}
                      placeholder={msg.qrNewEndpointIdPlaceholder}
                      disabled={qrBusy}
                      autoComplete="off"
                    />
                  </FormField>
                ) : null}
                <div className="zhin-ilink-qr-btn-row">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={qrBusy || !status.canManage}
                    aria-busy={qrBusy || undefined}
                    onClick={() => void handleStartQr(targetAccount?.instanceId)}
                  >
                    <IconQrCode />
                    {qrBusy
                      ? msg.qrStartingButton
                      : targetAccount
                        ? msg.actionRescan
                        : msg.qrStartButton}
                  </Button>
                  {targetAccount ? (
                    <>
                      {targetAccount.instanceId && status.canManage ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={targetBusy}
                          aria-busy={busyKey === `toggle:${targetAccount.id}` || undefined}
                          onClick={() => void handleToggleAccount(targetAccount)}
                        >
                          {targetAccount.desiredEnabled ? <IconSquare /> : <IconPlay />}
                          {targetAccount.desiredEnabled ? msg.actionStop : msg.actionStart}
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant="soft"
                        size="sm"
                        disabled={targetBusy}
                        aria-busy={busyKey === `test:${targetAccount.id}` || undefined}
                        onClick={() => void handleTestAccount(targetAccount)}
                      >
                        <IconWifi />
                        {busyKey === `test:${targetAccount.id}` ? msg.actionTesting : msg.actionTest}
                      </Button>
                      {targetAccount.instanceId && status.canUpdate ? (
                        <Button
                          type="button"
                          variant="soft"
                          size="sm"
                          onClick={() => openEditDrawer(targetAccount, 'edit')}
                        >
                          <IconWrench />
                          {msg.actionEdit}
                        </Button>
                      ) : null}
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!status.canManage || !status.canAdd}
                      onClick={openAddDrawer}
                    >
                      <IconPlus />
                      {msg.heroAddManual}
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        }
        footer={
          showLiveQr || lastErr || feedback || targetAccount ? (
            <div className="zhin-ilink-stage-footer">
              {lastErr ? (
                <Alert variant="destructive">
                  <AlertDescription>{lastErr}</AlertDescription>
                </Alert>
              ) : null}
              {feedback ? (
                <Alert variant={feedback.ok ? 'success' : 'destructive'}>
                  <AlertDescription>{feedback.message}</AlertDescription>
                </Alert>
              ) : null}
              <div className="zhin-ilink-pills">
                {showLiveQr && status.qr.targetInstanceId ? (
                  <Badge variant="outline">
                    {msg.qrTargetRescanBadge.replace('{id}', status.qr.endpointId ?? targetAccount?.id ?? status.qr.targetInstanceId)}
                  </Badge>
                ) : null}
                {showLiveQr && status.qr.refreshCount > 0 ? (
                  <Badge variant="secondary">
                    {msg.qrAutoRefreshBadge.replace('{count}', String(status.qr.refreshCount))}
                  </Badge>
                ) : null}
                {targetAccount ? (
                  <>
                    <Badge variant="info">
                      {pollingLabel(targetAccount.health?.pollingState, msg)}
                    </Badge>
                    <Badge variant="neutral">
                      {`log:${targetAccount.health?.logLevel ?? targetAccount.values.logLevel ?? 'warn'}`}
                    </Badge>
                    {targetAccount.health?.botAgent ?? targetAccount.values.botAgent ? (
                      <Badge variant="outline">
                        {targetAccount.health?.botAgent ?? targetAccount.values.botAgent}
                      </Badge>
                    ) : null}
                  </>
                ) : null}
              </div>
            </div>
          ) : undefined
        }
      />
    );
  };

  const renderFlowStage = (flow: ConsoleLoginFlow, account: WeixinMergedAccount) => {
    const challenge = activeChallengeOfFlow(flow);
    const challengeUrl = extractChallengeQrUrl(challenge);
    const challengePreview = challengeUrl ? resolveQrPreviewSrc(challengeUrl) : null;
    const remainingSec = formatCountdownSec(challenge?.expiresAt ?? challenge?.media?.expiresAt, nowMs);
    const expired = remainingSec !== undefined && remainingSec === 0;
    const flowBusy = flowBusyId === flow.id;
    const items: TimelineItem[] = (flow.steps ?? []).map(step => ({
      id: step.id,
      title: step.title,
      description: step.detail,
      time: formatTimestamp(step.at),
      tone: step.status === 'failed' ? 'danger' : step.status === 'done' ? 'success' : 'primary',
    }));

    return (
      <QrStageCard
        status={{
          label: expired ? msg.qrCountdownExpired : msg.qrWaitingTitle,
          tone: expired ? 'danger' : 'warning',
          pulse: !expired,
        }}
        title={msg.qrFlowStageTitle.replace('{id}', account.id)}
        description={challenge?.help?.short ?? msg.qrFlowStageDesc}
        qrContent={
          challengePreview ? (
            <img src={challengePreview} alt={challenge?.title ?? msg.qrAlt} />
          ) : (
            <div className="zhin-ilink-qr-non-qr">
              <IconQrCode />
              <span className="zhin-ilink-qr-non-qr-label">{msg.statusLoggingIn}</span>
              <span className="zhin-ilink-qr-non-qr-sub">{msg.qrPlaceholderSub}</span>
            </div>
          )
        }
        countdown={
          remainingSec !== undefined
            ? (expired ? msg.qrCountdownExpired : msg.qrCountdownRemaining.replace('{sec}', String(remainingSec)))
            : msg.qrCountdownIdle
        }
        actions={
          <div className="zhin-ilink-qr-btn-row">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={flowBusy}
              aria-busy={flowBusy || undefined}
              onClick={() => void handleFlowRefresh(flow)}
            >
              <IconRefresh />
              {msg.loginFlowRefresh}
            </Button>
            {challengeUrl ? (
              <Button asChild variant="soft" size="sm">
                <a
                  href={challengeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="console-touch"
                >
                  <IconExternalLink />
                  {msg.qrOpenLink}
                </a>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="destructive-outline"
              size="sm"
              disabled={flowBusy}
              onClick={() => void handleFlowCancel(flow)}
            >
              {msg.loginFlowCancel}
            </Button>
          </div>
        }
        footer={
          items.length > 0 ? (
            <div className="zhin-ilink-stage-footer">
              <Timeline items={items} />
            </div>
          ) : undefined
        }
      />
    );
  };

  const renderOnlineIdentityCard = (account: WeixinMergedAccount) => {
    const health = account.health;
    const effectivePrefix = health?.commandPrefix !== undefined
      ? health.commandPrefix
      : account.values.commandPrefix;
    const prefixText = effectivePrefix === undefined
      ? msg.prefixInherited
      : effectivePrefix === ''
        ? msg.prefixDisabled
        : effectivePrefix;
    const logLevel = health?.logLevel ?? account.values.logLevel ?? 'warn';
    const baseUrl = health?.baseUrl ?? account.values.baseUrl ?? 'https://ilinkai.weixin.qq.com';
    const botAgent = health?.botAgent ?? account.values.botAgent ?? 'clawbot';
    const statsText = account.summary?.messageStats
      ? `↑ ${account.summary.messageStats.sent} · ↓ ${account.summary.messageStats.received}`
      : '—';
    const chatHref = buildScopeChatHref(account.id);
    const feedback = testFeedback[account.id];
    const lastErr = health?.lastPollError ?? account.summary?.lastError?.message;
    const testing = busyKey === `test:${account.id}`;

    const kvItems: KeyValueItem[] = [
      { key: 'id', label: msg.fieldAccountId, value: <CodeText>{account.id}</CodeText> },
      { key: 'userId', label: msg.fieldUserId, value: <CodeText>{health?.ilinkUserId ?? '—'}</CodeText> },
      { key: 'polling', label: msg.fieldPollingHealth, value: pollingLabel(health?.pollingState, msg) },
      { key: 'lastPoll', label: msg.fieldLastPoll, value: formatTimestamp(health?.lastSuccessPollAt) },
      { key: 'failures', label: msg.fieldFailures, value: String(health?.consecutivePollFailures ?? 0) },
      { key: 'prefix', label: msg.fieldPrefix, value: <CodeText>{prefixText}</CodeText>, muted: effectivePrefix === undefined },
      { key: 'logLevel', label: msg.fieldLogLevel, value: <CodeText>{logLevel}</CodeText> },
      { key: 'agent', label: msg.fieldBotAgent, value: <CodeText>{botAgent}</CodeText> },
      { key: 'stats', label: msg.fieldStats, value: statsText },
      { key: 'baseUrl', label: msg.fieldBaseUrl, value: <CodeText className="zhin-ilink-break-all">{baseUrl}</CodeText> },
    ];

    return (
      <Card>
        <CardHeader>
          <div className="zhin-ilink-toolbar">
            <CardTitle>
              <span className="zhin-ilink-pills">
                <IconCheckCircle />
                <span>{msg.onlineCardTitle}</span>
              </span>
            </CardTitle>
            <div className="zhin-ilink-pills">
              <StatusBadge status="ok">{msg.onlineCardBadge}</StatusBadge>
              {health ? (
                <Badge variant={health.pollingState === 'polling' ? 'success' : 'neutral'}>
                  {pollingLabel(health.pollingState, msg)}
                </Badge>
              ) : null}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <ContentStack gap="stack">
            <KeyValueList items={kvItems} columns={3} />
            {lastErr ? (
              <Alert variant="destructive">
                <AlertDescription>{lastErr}</AlertDescription>
              </Alert>
            ) : null}
            {feedback ? (
              <Alert variant={feedback.ok ? 'success' : 'destructive'}>
                <AlertDescription>{feedback.message}</AlertDescription>
              </Alert>
            ) : null}
          </ContentStack>
        </CardContent>
        <CardFooter>
          <div className="zhin-ilink-row-actions">
            <Button asChild variant="outline" size="sm">
              <a
                href={chatHref}
                onClick={(event) => handleScopeLinkClick(chatHref, event)}
                className="console-touch"
              >
                <IconMessage />
                {msg.actionOpenChat}
              </a>
            </Button>
            <Button
              type="button"
              variant="soft"
              size="sm"
              disabled={testing}
              aria-busy={testing || undefined}
              onClick={() => void handleTestAccount(account)}
            >
              <IconWifi />
              {testing ? msg.actionTesting : msg.actionTest}
            </Button>
            {account.instanceId && status.canManage ? (
              <Button
                type="button"
                variant="soft"
                size="sm"
                disabled={qrBusy}
                onClick={() => void handleStartQr(account.instanceId)}
              >
                <IconQrCode />
                {msg.actionRescan}
              </Button>
            ) : null}
            {account.instanceId && status.canUpdate ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openEditDrawer(account, 'edit')}
              >
                <IconWrench />
                {msg.actionEdit}
              </Button>
            ) : null}
            {account.instanceId && status.canReplace ? (
              <Button
                type="button"
                variant="soft"
                size="sm"
                onClick={() => openEditDrawer(account, 'replace')}
              >
                {msg.actionReplace}
              </Button>
            ) : null}
          </div>
        </CardFooter>
      </Card>
    );
  };

  const renderSelectedStage = () => {
    const showGlobalOnboarding = qrFocusGlobal
      || !selectedAccount
      || (!status.qr.targetInstanceId && isConsoleQrActive);

    const accountBody = (() => {
      if (showGlobalOnboarding) {
        return renderConsoleQrStage(undefined);
      }

      const info = accountStatusInfo(selectedAccount, isAccountPendingQr(selectedAccount), msg);
      const isTargetingThis = Boolean(
        selectedAccount.instanceId
        && status.qr.targetInstanceId === selectedAccount.instanceId
        && (status.qr.state === 'waiting'
          || status.qr.state === 'scanned'
          || status.qr.state === 'needs_save'
          || status.qr.state === 'expired'
          || status.qr.state === 'failed'),
      );
      const activeFlow = selectedAccount.loginFlow?.state === 'active' ? selectedAccount.loginFlow : undefined;
      const toggleBusy = busyKey === `toggle:${selectedAccount.id}`;
      const effectivePrefix = selectedAccount.health?.commandPrefix ?? selectedAccount.values.commandPrefix;
      const logLevel = selectedAccount.health?.logLevel ?? selectedAccount.values.logLevel ?? 'warn';
      const botAgent = selectedAccount.health?.botAgent ?? selectedAccount.values.botAgent ?? 'clawbot';

      return (
        <ContentStack gap="stack">
          <Card>
            <CardContent>
              <div className="zhin-ilink-toolbar">
                <div className="zhin-ilink-stage-identity">
                  <span className="zhin-ilink-stage-avatar" aria-hidden="true">
                    <IconWechatBrand />
                  </span>
                  <div className="zhin-ilink-stage-title-wrap">
                    <div className="zhin-ilink-pills">
                      <h2 className="zhin-ilink-stage-title">{selectedAccount.id}</h2>
                      {selectedAccount.health?.ilinkUserId ? (
                        <CodeText>{selectedAccount.health.ilinkUserId}</CodeText>
                      ) : null}
                      <StatusBadge status={info.kind}>{info.label}</StatusBadge>
                    </div>
                    <span className="zhin-ilink-muted-meta">
                      {`${botAgent} · ${effectivePrefix === '' ? msg.prefixDisabled : effectivePrefix ?? msg.prefixInherited} · log:${logLevel}`}
                    </span>
                  </div>
                </div>

                <div className="zhin-ilink-row-actions">
                  {selectedAccount.instanceId && status.canManage ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={toggleBusy}
                      aria-busy={toggleBusy || undefined}
                      onClick={() => void handleToggleAccount(selectedAccount)}
                    >
                      {selectedAccount.desiredEnabled ? <IconSquare /> : <IconPlay />}
                      {selectedAccount.desiredEnabled ? msg.actionStop : msg.actionStart}
                    </Button>
                  ) : null}
                  {selectedAccount.instanceId && status.canUpdate ? (
                    <Button
                      type="button"
                      variant="soft"
                      size="sm"
                      onClick={() => openEditDrawer(selectedAccount, 'edit')}
                    >
                      <IconWrench />
                      {msg.actionEdit}
                    </Button>
                  ) : null}
                  {selectedAccount.instanceId && status.canRemove && status.canManage ? (
                    <Button
                      type="button"
                      variant="destructive-outline"
                      size="sm"
                      onClick={() => setDeleteTarget(selectedAccount)}
                    >
                      <IconTrash />
                      {msg.actionDelete}
                    </Button>
                  ) : null}
                </div>
              </div>
            </CardContent>
          </Card>

          {isTargetingThis
            ? renderConsoleQrStage(selectedAccount)
            : activeFlow
              ? renderFlowStage(activeFlow, selectedAccount)
              : selectedAccount.summary?.connected
                ? renderOnlineIdentityCard(selectedAccount)
                : renderConsoleQrStage(selectedAccount)}
        </ContentStack>
      );
    })();

    return (
      <Tabs value={stageTab} onValueChange={(next) => setStageTab(next === 'guide' ? 'guide' : 'stage')}>
        <TabsList>
          <TabsTrigger value="stage">{msg.tabStage}</TabsTrigger>
          <TabsTrigger value="guide">{msg.tabGuide}</TabsTrigger>
        </TabsList>

        <TabsContent value="stage">
          {accountBody}
        </TabsContent>

        <TabsContent value="guide">
          <ContentStack gap="stack">
            <Card>
              <CardHeader>
                <CardTitle>{msg.guideFlowTitle}</CardTitle>
              </CardHeader>
              <CardContent>
                <ContentStack gap="stack">
                  <p className="zhin-ilink-muted-meta">{msg.guideFlowDesc}</p>
                  <ol className="zhin-ilink-steps">
                    {msg.guideFlowSteps.map((step, index) => (
                      <li key={index}>{step}</li>
                    ))}
                  </ol>
                </ContentStack>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>
                  <span className="zhin-ilink-pills">
                    <IconShield />
                    <span>{msg.guideRiskTitle}</span>
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ContentStack gap="stack">
                  <p className="zhin-ilink-muted-meta">{msg.guideRiskDesc}</p>
                  <ol className="zhin-ilink-steps">
                    {msg.guideRiskItems.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ol>
                </ContentStack>
              </CardContent>
            </Card>
          </ContentStack>
        </TabsContent>
      </Tabs>
    );
  };

  return (
    <div className="zhin-ilink">
      <style>{weixinIlinkWorkbenchStyles}</style>

      <WorkbenchHero
        tone="emerald"
        icon={<IconWechatBrand />}
        title={msg.heroTitle}
        subtitle={msg.heroSubtitle}
        status={heroStatus}
        actions={
          <div className="zhin-ilink-row-actions">
            {stats.pendingQr > 0 ? (
              <Button type="button" variant="white" size="sm" onClick={handleJumpToPending}>
                <IconQrCode />
                {msg.heroJumpPending.replace('{count}', String(stats.pendingQr))}
              </Button>
            ) : null}
            {!chromeAttached ? (
              <RefreshControl {...refreshConfig} />
            ) : (
              <Button
                type="button"
                variant="white"
                size="sm"
                disabled={refreshing}
                aria-busy={refreshing || undefined}
                onClick={() => void loadAll()}
              >
                <IconRefresh />
                {refreshing ? msg.refreshing : msg.refresh}
              </Button>
            )}
            <Button
              type="button"
              variant="white"
              size="sm"
              disabled={!status.canManage || !status.canAdd}
              onClick={openAddDrawer}
            >
              <IconPlus />
              {msg.heroAddManual}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={qrBusy || !status.canManage}
              aria-busy={qrBusy || undefined}
              onClick={() => void handleStartQr()}
            >
              <IconQrCode />
              {qrBusy ? msg.qrStartingButton : msg.heroAddQr}
            </Button>
          </div>
        }
        metrics={heroMetrics}
      />

      {notice ? (
        <Alert variant={notice.kind === 'error' ? 'destructive' : notice.kind === 'warn' ? 'warning' : 'success'}>
          <AlertDescription>{notice.text}</AlertDescription>
        </Alert>
      ) : null}

      {pageError ? (
        <ErrorAlert error={pageError} onRetry={() => void loadAll()} />
      ) : null}

      {status.needsMigration && !migrationConfirmed ? (
        <Alert variant="warning">
          <AlertDescription>
            <div className="zhin-ilink-toolbar">
              <span>{msg.migrationBanner}</span>
              {status.canMigrate ? (
                <Button type="button" variant="white" size="sm" onClick={() => setMigrationConfirmed(true)}>
                  {msg.migrationConfirmBtn}
                </Button>
              ) : null}
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      {!drift.inSync && drift.entries.length > 0 ? (
        <Disclosure
          summary={msg.driftSummary.replace('{count}', String(drift.entries.length))}
          description={drift.configPath ? msg.driftConfigPath.replace('{path}', drift.configPath) : undefined}
          badge={<Badge variant="warning">{drift.entries.length}</Badge>}
        >
          <ContentStack gap="tight">
            {drift.entries.map((item) => (
              <div key={`${item.kind}:${item.id}`} className="zhin-ilink-toolbar">
                <div className="zhin-ilink-pills">
                  <CodeText>{item.id}</CodeText>
                  <Badge variant="warning">
                    {item.kind === 'missing_in_directory'
                      ? msg.driftOnlyConfig
                      : item.kind === 'missing_in_config'
                        ? msg.driftOnlyDir
                        : msg.driftChangedFields.replace('{fields}', item.fields?.join(', ') ?? '')}
                  </Badge>
                </div>
                <div className="zhin-ilink-row-actions">
                  {(item.kind === 'missing_in_directory' || item.kind === 'changed') && (status.canManage || drift.canImport) ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busyKey === `import:${item.id}`}
                      aria-busy={busyKey === `import:${item.id}` || undefined}
                      onClick={() => void handleImportDrift(item.id)}
                    >
                      {msg.driftImport}
                    </Button>
                  ) : null}
                  {(item.kind === 'missing_in_config' || item.kind === 'changed') && (status.canManage || drift.canWriteback) ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="soft"
                      disabled={busyKey === `writeback:${item.id}` || busyKey === 'writeback:all'}
                      aria-busy={busyKey === `writeback:${item.id}` || undefined}
                      onClick={() => void handleWritebackDrift([item.id])}
                    >
                      {msg.driftWriteback}
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
            {writebackCandidateIds.length > 1 && status.canManage ? (
              <div className="zhin-ilink-row-actions">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busyKey === 'writeback:all'}
                  aria-busy={busyKey === 'writeback:all' || undefined}
                  onClick={() => void handleWritebackDrift(writebackCandidateIds)}
                >
                  {msg.driftWritebackAll.replace('{count}', String(writebackCandidateIds.length))}
                </Button>
              </div>
            ) : null}
          </ContentStack>
        </Disclosure>
      ) : null}

      {loading && accounts.length === 0 ? (
        <LoadingBlock label={msg.loadingLabel} lines={4} />
      ) : (
        <MasterDetailWorkbench
          railWidth="default"
          railHeader={
            <div className="zhin-ilink-rail-head">
              <div className="zhin-ilink-rail-title-row">
                <div className="zhin-ilink-rail-title-group">
                  <h2 className="zhin-ilink-rail-title">{msg.railTitle}</h2>
                  <Badge variant="neutral">{accounts.length}</Badge>
                </div>
                <Button
                  type="button"
                  variant="soft"
                  size="sm"
                  disabled={!status.canManage || !status.canAdd}
                  onClick={openAddDrawer}
                >
                  <IconPlus />
                  {msg.railAddButton}
                </Button>
              </div>

              {accounts.length > 1 ? (
                <div className="zhin-ilink-rail-filters">
                  <Button
                    type="button"
                    size="sm"
                    variant={railFilter === 'all' ? 'outline' : 'ghost'}
                    aria-pressed={railFilter === 'all'}
                    onClick={() => setRailFilter('all')}
                  >
                    {msg.railFilterAll}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={railFilter === 'online' ? 'outline' : 'ghost'}
                    aria-pressed={railFilter === 'online'}
                    onClick={() => setRailFilter('online')}
                  >
                    {msg.railFilterOnline.replace('{count}', String(stats.online))}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={railFilter === 'pending' ? 'outline' : 'ghost'}
                    aria-pressed={railFilter === 'pending'}
                    onClick={() => setRailFilter('pending')}
                  >
                    {msg.railFilterPending.replace('{count}', String(stats.pendingQr))}
                  </Button>
                </div>
              ) : null}

              {accounts.length > 3 ? (
                <Input
                  aria-label={msg.railSearchAria}
                  value={railQuery}
                  placeholder={msg.railSearchPlaceholder}
                  onChange={(event) => setRailQuery(event.target.value)}
                />
              ) : null}
            </div>
          }
          rail={
            accounts.length === 0 ? (
              <div className="zhin-ilink-rail-empty">
                <p className="zhin-ilink-rail-empty-title">{msg.railEmptyTitle}</p>
                <p className="zhin-ilink-rail-empty-desc">{msg.railEmptyDesc}</p>
              </div>
            ) : filteredRailAccounts.length === 0 ? (
              <div className="zhin-ilink-rail-empty">
                <p className="zhin-ilink-rail-empty-title">{msg.railFilteredEmptyTitle}</p>
                <p className="zhin-ilink-rail-empty-desc">{msg.railFilteredEmptyDesc}</p>
                <Button
                  type="button"
                  variant="soft"
                  size="sm"
                  onClick={() => { setRailFilter('all'); setRailQuery(''); }}
                >
                  {msg.railResetFilter}
                </Button>
              </div>
            ) : (
              filteredRailAccounts.map((account) => {
                const pending = isAccountPendingQr(account);
                const info = accountStatusInfo(account, pending, msg);
                const toggleBusy = busyKey === `toggle:${account.id}`;

                return (
                  <BotRailItem
                    key={account.instanceId ?? account.id}
                    icon={<IconWechatBrand />}
                    title={account.id}
                    subtitle={account.health?.ilinkUserId || pollingLabel(account.health?.pollingState, msg)}
                    status={{ tone: info.railTone, pulse: info.pulse, label: info.label }}
                    badgeCount={pending ? 1 : 0}
                    selected={!qrFocusGlobal && selectedAccount?.id === account.id}
                    onClick={() => {
                      setSelectedId(account.id);
                      setQrFocusGlobal(false);
                      if (pending) setStageTab('stage');
                    }}
                    actions={
                      <Switch
                        aria-label={`${account.desiredEnabled ? msg.actionStop : msg.actionStart} ${account.id}`}
                        checked={account.desiredEnabled}
                        disabled={!account.instanceId || !status.canManage || toggleBusy}
                        onClick={(event) => event.stopPropagation()}
                        onCheckedChange={(checked) => {
                          void handleToggleAccount(account, checked);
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
              <div className="zhin-ilink-rail-footer">
                <span>
                  {msg.railFooterSummary
                    .replace('{online}', String(stats.online))
                    .replace('{pending}', String(stats.pendingQr))}
                </span>
                {stats.pendingQr > 0 ? (
                  <Button type="button" variant="ghost" size="sm" onClick={handleJumpToPending}>
                    {msg.railJumpPending}
                  </Button>
                ) : null}
              </div>
            ) : undefined
          }
          stage={renderSelectedStage()}
        />
      )}

      <WeixinAccountForm
        open={drawerState !== null}
        mode={drawerState?.mode ?? 'add'}
        values={drawerValues}
        onChange={setDrawerValues}
        onSubmit={handleDrawerSubmit}
        onOpenChange={(open) => { if (!open) setDrawerState(null); }}
        submitting={drawerSubmitting}
        error={drawerError}
        originalId={drawerState?.account?.id}
        originalBaseUrl={drawerState?.account?.health?.baseUrl ?? drawerState?.account?.values.baseUrl}
        tokenConfigured={Boolean(drawerState?.account?.values.botToken)}
        idPrefix="ilink-drawer"
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        title={msg.deleteTitle.replace('{id}', deleteTarget?.id ?? '')}
        description={msg.deleteDesc.replace('{id}', deleteTarget?.id ?? '')}
        confirmLabel={msg.deleteConfirm}
        cancelLabel={msg.dialogCancel}
        variant="destructive"
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
