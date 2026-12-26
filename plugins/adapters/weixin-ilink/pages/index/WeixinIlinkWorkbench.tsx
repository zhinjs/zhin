import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
  CodeText,
  ConfirmDialog,
  ContentStack,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Disclosure,
  FormField,
  Input,
  KeyValueList,
  LoadingBlock,
  QrStageCard,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Timeline,
  usePageChrome,
  type ConsoleStatus,
  type KeyValueItem,
  type QrStageStatus,
  type TimelineItem,
  type WorkbenchStatusTone,
} from '@zhin.js/ui';
import {
  AdapterAccountCard,
  AdapterEmptyGuide,
  AdapterWorkbenchShell,
  PluginRpcError,
  resolvePluginId,
  useCurrentLocale,
  type AdapterAccountCardState,
  type AdapterAccountMenuItem,
  type AdapterAccountMetric,
  type AdapterWorkbenchAlert,
} from '@zhin.js/client';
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
  const locale = useCurrentLocale() === 'en' ? 'en' : 'zh-CN';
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
  const [qrModalOpen, setQrModalOpen] = useState<boolean>(false);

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

  usePageChrome({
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

  /** `start: false` keeps the saved enabled state of an account that already exists. */
  const handleImportDrift = async (id: string, start: boolean) => {
    const cas = casFields();
    if (!cas) return;
    setBusyKey(`import:${id}`);
    try {
      await callPluginRpc<unknown>(pluginId, 'endpoint-import', {
        id,
        start,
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
      setQrModalOpen(true);
      return;
    }
    const target = sortedAccounts.find(isAccountPendingQr);
    if (target) {
      setSelectedId(target.id);
      setQrFocusGlobal(false);
    }
    setQrModalOpen(true);
  };

  const writebackCandidateIds = useMemo(
    () => drift.entries
      .filter(entry => entry.kind === 'snapshot_only' || entry.kind === 'changed')
      .map(entry => entry.id),
    [drift.entries],
  );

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
    const feedback = testFeedback[account.id];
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
          items.length > 0 || feedback ? (
            <div className="zhin-ilink-stage-footer">
              {feedback ? (
                <Alert variant={feedback.ok ? 'success' : 'destructive'}>
                  <AlertDescription>{feedback.message}</AlertDescription>
                </Alert>
              ) : null}
              {items.length > 0 ? <Timeline items={items} /> : null}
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

  const isConsoleQrTargeting = (account: WeixinMergedAccount): boolean => Boolean(
    account.instanceId
    && status.qr.targetInstanceId === account.instanceId
    && (status.qr.state === 'waiting'
      || status.qr.state === 'scanned'
      || status.qr.state === 'needs_save'
      || status.qr.state === 'expired'
      || status.qr.state === 'failed'),
  );

  /** QR stage of an account waiting for a scan: its own login flow, unless the Console QR targets it. */
  const renderPendingQrStage = (account: WeixinMergedAccount) => (
    account.loginFlow?.state === 'active' && !isConsoleQrTargeting(account)
      ? renderFlowStage(account.loginFlow, account)
      : renderConsoleQrStage(account)
  );

  const renderSelectedStage = () => {
    const showGlobalOnboarding = qrFocusGlobal
      || !selectedAccount
      || (!status.qr.targetInstanceId && isConsoleQrActive);

    const accountBody = (() => {
      if (showGlobalOnboarding) {
        return renderConsoleQrStage(undefined);
      }

      const info = accountStatusInfo(selectedAccount, isAccountPendingQr(selectedAccount), msg);
      const isTargetingThis = isConsoleQrTargeting(selectedAccount);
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

  const toWeixinCardState = (account: WeixinMergedAccount, pending: boolean): AdapterAccountCardState => {
    if (pending) return 'verify';
    if (account.summary?.connected) return 'online';
    if (account.summary?.lastError || account.summary?.startFailure) return 'error';
    if (account.desiredEnabled || account.started) return 'connecting';
    return 'stopped';
  };

  const failedCount = accounts.filter(
    (a) => !a.summary?.connected && !isAccountPendingQr(a) && Boolean(a.summary?.lastError || a.summary?.startFailure),
  ).length;
  const pendingCount = stats.pendingQr + failedCount;
  const statusSummary = accounts.length > 0
    ? pendingCount > 0
      ? msg.summaryPending.replace('{online}', String(stats.online)).replace('{pending}', String(pendingCount))
      : msg.summaryOnline.replace('{online}', String(stats.online)).replace('{total}', String(accounts.length))
    : msg.heroStatusIdle;

  const topAlert: AdapterWorkbenchAlert | null = pageError
    ? {
        tone: 'destructive',
        message: pageError,
        actionLabel: msg.refresh,
        onAction: () => void loadAll(),
      }
    : stats.pendingQr > 0
      ? {
          tone: 'warning',
          message: msg.heroStatusPending.replace('{count}', String(stats.pendingQr)),
          actionLabel: msg.qrLogin,
          onAction: handleJumpToPending,
        }
      : status.needsMigration && !migrationConfirmed
        ? {
            tone: 'warning',
            message: msg.migrationBanner,
            actionLabel: status.canMigrate ? msg.migrationConfirmBtn : undefined,
            onAction: status.canMigrate ? () => setMigrationConfirmed(true) : undefined,
          }
        : null;

  const topNotice: AdapterWorkbenchAlert | null = notice
    ? {
        tone: notice.kind === 'error' ? 'destructive' : notice.kind === 'warn' ? 'warning' : 'success',
        message: notice.text,
        actionLabel: msg.dismiss,
        onAction: () => setNotice(null),
      }
    : null;

  if (loading && accounts.length === 0) {
    return (
      <div className="zhin-ilink">
        <style>{weixinIlinkWorkbenchStyles}</style>
        <LoadingBlock label={msg.loadingLabel} lines={4} />
      </div>
    );
  }

  return (
    <div className="zhin-ilink">
      <style>{weixinIlinkWorkbenchStyles}</style>
      <AdapterWorkbenchShell
        icon={<IconWechatBrand />}
        title={msg.shellTitle}
        statusSummary={statusSummary}
        addLabel={qrBusy ? msg.qrStartingButton : msg.shellAddQr}
        onAdd={status.canManage ? () => { setQrFocusGlobal(true); setQrModalOpen(true); void handleStartQr(); } : undefined}
        addDisabled={qrBusy || !status.canManage}
        secondaryAction={
          status.canManage && status.canAdd ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={openAddDrawer}
            >
              {msg.heroAddManual}
            </Button>
          ) : undefined
        }
        onRefresh={() => void loadAll()}
        refreshing={refreshing}
        refreshLabel={msg.refresh}
        alert={topAlert}
        notice={topNotice}
        isEmpty={accounts.length === 0}
        emptyGuide={
          <AdapterEmptyGuide
            icon={<IconWechatBrand />}
            title={msg.railEmptyTitle}
            description={msg.railEmptyDesc}
            actionLabel={status.canManage ? msg.emptyAddQr : undefined}
            onAction={status.canManage ? () => { setQrFocusGlobal(true); setQrModalOpen(true); void handleStartQr(); } : undefined}
            actionDisabled={qrBusy || !status.canManage}
            secondaryAction={
              status.canManage && status.canAdd ? (
                <Button type="button" variant="secondary" size="sm" onClick={openAddDrawer}>
                  {msg.heroAddManual}
                </Button>
              ) : undefined
            }
          />
        }
        extraSlot={
          <>
            {drift.entries.length > 0 ? (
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
                          {item.kind === 'config_only'
                            ? msg.driftOnlyConfig
                            : item.kind === 'snapshot_only'
                              ? msg.driftOnlyDir
                              : msg.driftChangedFields.replace('{fields}', item.fields?.join(', ') ?? '')}
                        </Badge>
                      </div>
                      <div className="zhin-ilink-row-actions">
                        {(item.kind === 'config_only' || item.kind === 'changed') && (status.canManage || drift.canImport) ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busyKey === `import:${item.id}`}
                            aria-busy={busyKey === `import:${item.id}` || undefined}
                            onClick={() => void handleImportDrift(item.id, item.kind === 'config_only')}
                          >
                            {msg.driftImport}
                          </Button>
                        ) : null}
                        {(item.kind === 'snapshot_only' || item.kind === 'changed') && (status.canManage || drift.canWriteback) ? (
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

            {accounts.length > 0 ? renderSelectedStage() : null}
          </>
        }
        overlays={
          <>
            <Dialog open={qrModalOpen} onOpenChange={setQrModalOpen}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{msg.qrDialogTitle}</DialogTitle>
                  <DialogDescription>
                    {msg.qrDialogDesc}
                  </DialogDescription>
                </DialogHeader>
                {qrFocusGlobal || !selectedAccount || !isAccountPendingQr(selectedAccount)
                  ? renderConsoleQrStage(qrFocusGlobal ? undefined : selectedAccount ?? undefined)
                  : renderPendingQrStage(selectedAccount)}
              </DialogContent>
            </Dialog>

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
          </>
        }
      >
        {sortedAccounts.map((account) => {
          const pending = isAccountPendingQr(account);
          const info = accountStatusInfo(account, pending, msg);
          const cardState = toWeixinCardState(account, pending);
          const toggleBusy = busyKey === `toggle:${account.id}`;
          const probeBusy = busyKey === `test:${account.id}`;
          const statsObj = account.summary?.messageStats;

          const metrics: AdapterAccountMetric[] = [
            ...(statsObj
              ? [
                  { label: msg.metricSent, value: statsObj.sent },
                  { label: msg.metricReceived, value: statsObj.received },
                ]
              : []),
            ...(account.health?.pollingState
              ? [{ label: msg.cardPolling, value: pollingLabel(account.health.pollingState, msg) }]
              : []),
          ];

          const menuItems: AdapterAccountMenuItem[] = [
            ...(status.canManage
              ? [
                  {
                    key: 'edit',
                    label: msg.actionEdit,
                    disabled: toggleBusy,
                    onSelect: () => {
                      setSelectedId(account.id);
                      openEditDrawer(account, 'edit');
                    },
                  },
                ]
              : []),
            ...(status.canManage
              ? [
                  {
                    key: 'qr',
                    label: msg.qrLoginOrRebind,
                    onSelect: () => {
                      setSelectedId(account.id);
                      setQrFocusGlobal(false);
                      setQrModalOpen(true);
                      if (!pending) void handleStartQr(account.instanceId);
                    },
                  },
                ]
              : []),
            {
              key: 'probe',
              label: probeBusy ? msg.actionTesting : msg.actionTest,
              disabled: probeBusy,
              onSelect: () => {
                setSelectedId(account.id);
                setQrFocusGlobal(false);
                setStageTab('stage');
                void handleTestAccount(account);
              },
            },
            ...(account.instanceId && status.canManage
              ? [
                  {
                    key: 'delete',
                    label: msg.actionDelete,
                    variant: 'danger' as const,
                    disabled: toggleBusy,
                    onSelect: () => setDeleteTarget(account),
                  },
                ]
              : []),
          ];

          const errorMsg = account.summary?.lastError?.message
            || (account.summary?.startFailure ? account.summary.startFailure.code : undefined);

          return (
            <AdapterAccountCard
              key={account.instanceId ?? account.id}
              name={account.summary?.nickname || account.id}
              subtitle={account.health?.ilinkUserId || pollingLabel(account.health?.pollingState, msg)}
              avatarUrl={account.summary?.avatarUrl}
              avatarFallback="WX"
              state={cardState}
              statusLabel={info.label}
              selected={!qrFocusGlobal && selectedAccount?.id === account.id}
              enabled={account.desiredEnabled}
              toggleDisabled={!account.instanceId || !status.canManage || toggleBusy}
              toggleLabel={`${account.desiredEnabled ? msg.actionStop : msg.actionStart} ${account.id}`}
              onToggleEnabled={(checked) => {
                void handleToggleAccount(account, checked);
              }}
              menuItems={menuItems}
              metrics={metrics}
              healthySummary={msg.cardHealthy}
              verifyMessage={msg.cardVerify}
              errorMessage={errorMsg}
              footerMeta={account.health?.baseUrl || 'iLink Bot API'}
              secondaryAction={
                cardState === 'error' && status.canManage
                  ? {
                      label: msg.actionEdit,
                      variant: 'soft',
                      disabled: toggleBusy,
                      onClick: () => openEditDrawer(account, 'edit'),
                    }
                  : undefined
              }
              primaryAction={
                cardState === 'verify'
                  ? {
                      label: msg.qrLogin,
                      variant: 'primary',
                      onClick: () => {
                        setSelectedId(account.id);
                        setQrFocusGlobal(false);
                        setQrModalOpen(true);
                      },
                    }
                  : cardState === 'online'
                    ? {
                        label: msg.actionOpenChat,
                        variant: 'secondary',
                        onClick: () => {
                          setSelectedId(account.id);
                          const href = buildScopeChatHref(account.id);
                          if (typeof window !== 'undefined') window.location.assign(href);
                        },
                      }
                    : cardState === 'error' && account.instanceId && status.canManage
                      ? {
                          label: msg.retry,
                          variant: 'primary',
                          disabled: toggleBusy,
                          loading: toggleBusy,
                          onClick: () => void handleToggleAccount(account, true),
                        }
                      : cardState === 'stopped' && account.instanceId && status.canManage
                        ? {
                            label: msg.actionStart,
                            variant: 'primary',
                            disabled: toggleBusy,
                            loading: toggleBusy,
                            onClick: () => void handleToggleAccount(account, true),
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
