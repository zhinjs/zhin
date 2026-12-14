import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  useLocale,
  type AdapterConsoleStatus,
  type ConsoleEndpointSummary,
} from '@zhin.js/client';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Banner,
  BotRailItem,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Chip,
  CodeText,
  ConfirmDialog,
  ContentStack,
  EmptyState,
  ErrorAlert,
  FormField,
  Grid,
  Input,
  KeyValueList,
  LoadingBlock,
  MasterDetailWorkbench,
  PipelineFlow,
  Segmented,
  StatusBadge,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  WorkbenchDrawer,
  WorkbenchHero,
  usePageChrome,
  type KeyValueItem,
  type PipelineStep,
  type PipelineStepStatus,
} from '@zhin.js/console-ui';
import {
  IconActivity,
  IconCheck,
  IconCloud,
  IconCopy,
  IconExternalLink,
  IconLark,
  IconMessage,
  IconPencil,
  IconPlay,
  IconPlus,
  IconRadio,
  IconRefresh,
  IconShield,
  IconSquare,
  IconTrash,
  IconWebhook,
} from './icons.js';
import { LARK_WORKBENCH_MESSAGES, type LarkWorkbenchMessages } from './messages.js';
import { LarkAccountForm, createLarkDictionaryTranslator } from './LarkAccountForm.js';
import {
  callLarkPluginRpc,
  describeLarkRpcError,
  fetchLarkEndpoints,
  importLarkEndpoint,
  navigateTo,
  resolveLarkPluginId,
  testLarkEndpointConnection,
  writebackLarkEndpoints,
} from './workbench.js';
import {
  DEFAULT_LARK_WEBHOOK_PATH,
  FEISHU_OPEN_PLATFORM_URL,
  LARK_ADAPTER_KEY,
  LARK_OPEN_PLATFORM_URL,
  buildLarkAccountViews,
  buildLarkWebhookUrl,
  createEmptyLarkForm,
  createLarkEditBaseline,
  formatLarkHostLabel,
  isLocalOrPrivateOrigin,
  larkChatHref,
  normalizeLarkDrift,
  normalizeLarkEndpointSummaries,
  normalizeLarkStatus,
  resolveCurrentOrigin,
  type LarkAccountView,
  type LarkConnectionMode,
  type LarkDriftStatus,
  type LarkEditBaseline,
  type LarkFormState,
  type LarkMutationResult,
  type LarkSavePayload,
  type LarkTestFeedback,
  type LarkWorkbenchProps,
} from './workbench-model.js';

function accountKey(account: Pick<LarkAccountView, 'id' | 'instanceId'>): string {
  return account.instanceId ?? account.id;
}

function accountStatusLabel(account: LarkAccountView, msg: LarkWorkbenchMessages): string {
  if (account.retiring) return msg.statusRetiring;
  if (account.online) return msg.statusOnline;
  if (account.phase === 'failed') return msg.statusFailed;
  if (account.phase === 'retrying') return msg.statusRetrying;
  if (account.running || account.desiredEnabled) return msg.statusStarting;
  return msg.statusStopped;
}

function accountConsoleStatus(
  account: LarkAccountView,
): 'ok' | 'warn' | 'error' | 'progress' | 'neutral' {
  if (account.retiring) return 'progress';
  if (account.online) return 'ok';
  if (account.phase === 'failed') return 'error';
  if (account.phase === 'retrying' || account.running || account.desiredEnabled) return 'warn';
  return 'neutral';
}

function railStatusTone(account: LarkAccountView): 'online' | 'warning' | 'danger' | 'idle' {
  if (account.online) return 'online';
  if (account.phase === 'failed') return 'danger';
  if (account.retiring || account.running || account.desiredEnabled) return 'warning';
  return 'idle';
}

function railStatusPulse(account: LarkAccountView): boolean {
  return account.online || account.retiring || account.running || account.phase === 'retrying';
}

function formatSyncTime(ts: number | null, locale: 'zh-CN' | 'en'): string | null {
  if (!ts) return null;
  try {
    return new Date(ts).toLocaleTimeString(locale === 'en' ? 'en-US' : 'zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return null;
  }
}

export function LarkWorkbench({
  pluginId: propPluginId,
  pluginIdOverride,
  adapterKey: propAdapterKey,
  refreshKey,
  initialStatus,
  initialEndpoints,
  initialDrift,
  initialTestFeedback,
  initialTab = 'runtime',
  localeOverride,
}: LarkWorkbenchProps = {}) {
  const { locale: detectedLocale } = useLocale();
  const locale: 'zh-CN' | 'en' = localeOverride ?? (detectedLocale === 'en' ? 'en' : 'zh-CN');
  const msg = LARK_WORKBENCH_MESSAGES[locale];
  const translator = useMemo(() => createLarkDictionaryTranslator(locale), [locale]);
  usePageChrome({ title: msg.heroTitle });

  const guideFieldId = useId();
  const mountedRef = useRef(true);
  const fetchSeqRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const hasInitialSnapshot =
    initialStatus !== undefined || initialEndpoints !== undefined || initialDrift !== undefined;

  const [pluginId, setPluginId] = useState<string>(
    pluginIdOverride || propPluginId || LARK_ADAPTER_KEY,
  );
  const [status, setStatus] = useState<AdapterConsoleStatus>(() =>
    normalizeLarkStatus(initialStatus),
  );
  const [summaries, setSummaries] = useState<readonly ConsoleEndpointSummary[]>(() =>
    normalizeLarkEndpointSummaries(initialEndpoints),
  );
  const [drift, setDrift] = useState<LarkDriftStatus>(() =>
    normalizeLarkDrift(initialDrift),
  );
  const [loading, setLoading] = useState(!hasInitialSnapshot);
  const [hasLoaded, setHasLoaded] = useState(hasInitialSnapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(() =>
    hasInitialSnapshot ? Date.now() : null,
  );

  const [selectedKey, setSelectedKey] = useState<string>('');
  const [previewMode, setPreviewMode] = useState<LarkConnectionMode>('websocket');
  const [stageTab, setStageTab] = useState<'runtime' | 'guide'>(initialTab);
  const [guideMode, setGuideMode] = useState<LarkConnectionMode>('websocket');
  const [guideIsFeishu, setGuideIsFeishu] = useState<boolean>(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [probeBusyKey, setProbeBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [staleGeneration, setStaleGeneration] = useState(false);
  const [driftBusy, setDriftBusy] = useState(false);
  const [testFeedback, setTestFeedback] = useState<Readonly<Record<string, LarkTestFeedback>>>(
    () => initialTestFeedback ?? {},
  );

  const [copiedTarget, setCopiedTarget] = useState<'pipeline' | 'stage' | 'guide' | null>(null);
  const [previewOrigin, setPreviewOrigin] = useState<string>(() => resolveCurrentOrigin());
  const [previewPath, setPreviewPath] = useState<string>(DEFAULT_LARK_WEBHOOK_PATH);

  const [drawerState, setDrawerState] = useState<{
    readonly mode: 'add' | 'edit';
    readonly account?: LarkAccountView;
    readonly baseline?: LarkEditBaseline;
  } | null>(null);
  const [drawerValues, setDrawerValues] = useState<LarkFormState>(() => createEmptyLarkForm([]));
  const [drawerAutoStart, setDrawerAutoStart] = useState(true);
  const [drawerSubmitting, setDrawerSubmitting] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<LarkAccountView | null>(null);
  const [migrationPrompt, setMigrationPrompt] = useState<{
    readonly ids: readonly string[];
    readonly run: () => Promise<void>;
  } | null>(null);

  const accounts = useMemo(
    () => buildLarkAccountViews(status, summaries),
    [status, summaries],
  );

  const selectedAccount = useMemo(() => {
    if (accounts.length === 0) return undefined;
    return accounts.find((acc) => accountKey(acc) === selectedKey) ?? accounts[0];
  }, [accounts, selectedKey]);

  useEffect(() => {
    if (!selectedAccount) {
      if (selectedKey !== '') setSelectedKey('');
      return;
    }
    const nextKey = accountKey(selectedAccount);
    if (!accounts.some((acc) => accountKey(acc) === selectedKey)) {
      setSelectedKey(nextKey);
    }
  }, [accounts, selectedAccount, selectedKey]);

  useEffect(() => {
    if (selectedAccount?.webhookPath) {
      setPreviewPath(selectedAccount.webhookPath);
    }
    if (selectedAccount) {
      setGuideMode(selectedAccount.mode);
      setGuideIsFeishu(selectedAccount.isFeishu);
    }
  }, [selectedAccount]);

  useEffect(() => {
    if (!copiedTarget) return undefined;
    const timer = window.setTimeout(() => setCopiedTarget(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedTarget]);

  const fetchAll = useCallback(async (opts?: { readonly silent?: boolean }) => {
    const seq = ++fetchSeqRef.current;
    if (!opts?.silent) setRefreshing(true);
    try {
      const targetId = await resolveLarkPluginId(pluginIdOverride || propPluginId);
      const [rawStatus, rawEndpoints, rawDrift] = await Promise.all([
        callLarkPluginRpc<unknown>(targetId, 'status'),
        fetchLarkEndpoints().catch(() => ({ endpoints: [] })),
        callLarkPluginRpc<unknown>(targetId, 'endpoint-drift').catch(() => null),
      ]);
      if (!mountedRef.current || seq !== fetchSeqRef.current) return;
      setPluginId(targetId);
      setStatus(normalizeLarkStatus(rawStatus));
      setHasLoaded(true);
      setSummaries(normalizeLarkEndpointSummaries(rawEndpoints));
      setDrift(normalizeLarkDrift(rawDrift));
      setLoadError(null);
      setStaleGeneration(false);
      setUpdatedAt(Date.now());
    } catch (error) {
      if (!mountedRef.current || seq !== fetchSeqRef.current) return;
      setLoadError(error);
    } finally {
      if (mountedRef.current && seq === fetchSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [pluginIdOverride, propPluginId]);

  useEffect(() => {
    if (hasInitialSnapshot) return;
    void fetchAll();
  }, [fetchAll, hasInitialSnapshot]);

  const prevRefreshKeyRef = useRef<number | undefined>(refreshKey);
  useEffect(() => {
    if (prevRefreshKeyRef.current === refreshKey) return;
    prevRefreshKeyRef.current = refreshKey;
    void fetchAll({ silent: true });
  }, [fetchAll, refreshKey]);

  const runtime = status.runtime;
  const canManage = runtime?.canManage ?? true;
  const canWrite = canManage && status.configStore !== false;
  const canAdd = canWrite && (status.canAdd || Boolean(runtime));
  const canRemove = canWrite && (status.canRemove || Boolean(runtime));
  const needsMigration = Boolean(runtime?.needsMigration && runtime?.canMigrate);

  const runCasMutation = useCallback(
    async (method: string, payload: Record<string, unknown>) => {
      try {
        const res = await callLarkPluginRpc<LarkMutationResult>(pluginId, method, {
          ...payload,
          ...(runtime?.generation !== undefined ? { expectedGeneration: runtime.generation } : {}),
          expectedRevision: runtime?.revision ?? null,
        });
        await fetchAll({ silent: true });
        return res;
      } catch (error) {
        const desc = describeLarkRpcError(error, translator);
        if (desc.blockRuntime) setStaleGeneration(true);
        throw error;
      }
    },
    [fetchAll, pluginId, runtime?.generation, runtime?.revision, translator],
  );

  const copyUrl = useCallback(async (target: 'pipeline' | 'stage' | 'guide', text: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedTarget(target);
      }
    } catch {
      // Ignore clipboard failures
    }
  }, []);

  const openAddDrawer = (modeOverride?: LarkConnectionMode, regionOverride?: boolean) => {
    const empty = createEmptyLarkForm(
      accounts.map((acc) => acc.id),
      modeOverride ?? 'websocket',
      regionOverride ?? true,
    );
    setDrawerValues(empty);
    setDrawerAutoStart(true);
    setDrawerError(null);
    setDrawerState({ mode: 'add' });
  };

  const openEditDrawer = (account: LarkAccountView) => {
    const epFallback = account.endpoint ?? {
      endpointId: account.id,
      canonicalId: account.canonicalId ?? account.id,
      instanceId: account.instanceId ?? account.id,
      adapterId: status.adapterKey || LARK_ADAPTER_KEY,
      started: account.running,
      desiredEnabled: account.desiredEnabled,
      admitted: account.online,
      removed: false,
      retiring: account.retiring,
    };
    const baseline = createLarkEditBaseline(epFallback, account.configured);
    setDrawerValues(baseline.original);
    setDrawerAutoStart(account.desiredEnabled);
    setDrawerError(null);
    setDrawerState({ mode: 'edit', account, baseline });
  };

  const handleDrawerSubmit = async (payload: LarkSavePayload, autoStart: boolean) => {
    setDrawerError(null);
    setActionError(null);
    setActionNotice(null);

    if (needsMigration) {
      const ids = accounts.map((acc) => acc.id);
      setMigrationPrompt({
        ids,
        run: async () => {
          setDrawerSubmitting(true);
          try {
            await callLarkPluginRpc(
              pluginId,
              payload.action === 'add'
                ? 'endpoint-add'
                : payload.action === 'replace'
                  ? 'endpoint-replace'
                  : 'endpoint-update',
              {
                ...payload,
                ...(runtime?.generation !== undefined ? { expectedGeneration: runtime.generation } : {}),
                expectedRevision: runtime?.revision ?? null,
                confirmMigration: true,
              },
            );
            await fetchAll({ silent: true });
            if (mountedRef.current) setDrawerState(null);
          } finally {
            if (mountedRef.current) setDrawerSubmitting(false);
          }
        },
      });
      return;
    }

    setDrawerSubmitting(true);
    try {
      if (payload.action === 'add') {
        const res = await runCasMutation('endpoint-add', {
          id: payload.id,
          values: payload.values,
        });
        setSelectedKey(payload.id);
        if (autoStart) {
          await callLarkPluginRpc(pluginId, 'endpoint-start', {
            id: payload.id,
            expectedGeneration: res?.runtime?.generation ?? runtime?.generation ?? 0,
            expectedRevision: res?.runtime?.revision ?? runtime?.revision ?? null,
          });
          await fetchAll({ silent: true });
        }
        setActionNotice(translator(autoStart ? '已保存并启动账号。' : '已保存修改。'));
      } else if (payload.action === 'replace') {
        await runCasMutation('endpoint-replace', {
          instanceId: payload.instanceId,
          id: payload.id,
          values: payload.values,
        });
        setSelectedKey(payload.id);
        setActionNotice(translator('已保存修改。'));
      } else {
        await runCasMutation('endpoint-update', {
          instanceId: payload.instanceId,
          values: payload.values,
        });
        setActionNotice(translator('已保存修改。'));
      }
      if (mountedRef.current) setDrawerState(null);
    } catch (error) {
      const desc = describeLarkRpcError(error, translator);
      if (mountedRef.current) setDrawerError(desc.message);
    } finally {
      if (mountedRef.current) setDrawerSubmitting(false);
    }
  };

  const handleToggleStart = async (account: LarkAccountView, start: boolean) => {
    const key = accountKey(account);
    setActionError(null);
    setActionNotice(null);
    setBusyKey(key);
    try {
      await runCasMutation(start ? 'endpoint-start' : 'endpoint-stop', {
        ...(account.instanceId ? { instanceId: account.instanceId } : {}),
        id: account.id,
      });
      setSelectedKey(key);
      setActionNotice(translator(start ? '已启用账号。' : '已停用账号。'));
    } catch (error) {
      const desc = describeLarkRpcError(error, translator);
      if (mountedRef.current) setActionError(desc.message);
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const handleTestAccount = async (account: LarkAccountView) => {
    const key = accountKey(account);
    const endpointKey = account.canonicalId ?? account.id;
    setActionError(null);
    setProbeBusyKey(key);
    try {
      const res = await testLarkEndpointConnection(
        propAdapterKey || status.adapterKey || LARK_ADAPTER_KEY,
        endpointKey,
      );
      const reachable = Boolean(res?.reachable);
      const connected = Boolean(res?.connected);
      const ok = reachable || connected;
      const message = res?.message || (ok ? msg.testPassed : msg.testFailed);
      if (!mountedRef.current) return;
      setTestFeedback((prev) => ({
        ...prev,
        [key]: {
          accountKey: key,
          ...(account.instanceId ? { instanceId: account.instanceId } : {}),
          endpointKey,
          ok,
          reachable,
          connected,
          ...(typeof res?.latencyMs === 'number' ? { latencyMs: res.latencyMs } : {}),
          ...(res?.phase ? { phase: res.phase } : {}),
          ...(res?.transportState ? { transportState: res.transportState } : {}),
          message,
          testedAt: Date.now(),
        },
      }));
    } catch (error) {
      if (!mountedRef.current) return;
      const desc = describeLarkRpcError(error, translator);
      setTestFeedback((prev) => ({
        ...prev,
        [key]: {
          accountKey: key,
          ...(account.instanceId ? { instanceId: account.instanceId } : {}),
          endpointKey,
          ok: false,
          reachable: false,
          connected: false,
          message: desc.message,
          testedAt: Date.now(),
        },
      }));
    } finally {
      if (mountedRef.current) setProbeBusyKey(null);
    }
  };

  const handleDeleteAccount = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    const key = accountKey(target);
    setActionError(null);
    setBusyKey(key);
    try {
      await runCasMutation('endpoint-remove', {
        ...(target.instanceId ? { instanceId: target.instanceId } : {}),
        id: target.id,
      });
      setDeleteTarget(null);
      setActionNotice(translator('已删除账号 {0}。', target.id));
    } catch (error) {
      const desc = describeLarkRpcError(error, translator);
      if (mountedRef.current) setActionError(desc.message);
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const handleImportDrifted = async () => {
    const candidates = drift.entries.filter(
      (entry) => entry.kind === 'config_only' || entry.kind === 'changed',
    );
    if (candidates.length === 0) return;
    setActionError(null);
    setActionNotice(null);
    setDriftBusy(true);
    try {
      for (const entry of candidates) {
        await importLarkEndpoint(pluginId, {
          id: entry.id,
          start: entry.desiredEnabled ?? true,
          ...(runtime?.generation !== undefined ? { expectedGeneration: runtime.generation } : {}),
          expectedRevision: runtime?.revision ?? null,
          confirmMigration: needsMigration,
        });
      }
      setActionNotice(msg.driftImportSuccess);
      await fetchAll({ silent: true });
    } catch (error) {
      const desc = describeLarkRpcError(error, translator);
      if (mountedRef.current) setActionError(desc.message);
    } finally {
      if (mountedRef.current) setDriftBusy(false);
    }
  };

  const handleWriteback = async () => {
    if (accounts.length === 0) return;
    setActionError(null);
    setActionNotice(null);
    setDriftBusy(true);
    try {
      const res = await writebackLarkEndpoints(pluginId, {
        ids: accounts.map((acc) => acc.id),
        ...(runtime?.generation !== undefined ? { expectedGeneration: runtime.generation } : {}),
      });
      setActionNotice(res?.message ?? msg.driftWritebackSuccess);
      await fetchAll({ silent: true });
    } catch (error) {
      const desc = describeLarkRpcError(error, translator);
      if (mountedRef.current) setActionError(desc.message);
    } finally {
      if (mountedRef.current) setDriftBusy(false);
    }
  };

  const handleScopeLinkClick = (href: string, event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    navigateTo(href);
  };

  const stats = useMemo(() => {
    let online = 0;
    let ws = 0;
    let webhook = 0;
    let streaming = 0;
    let failed = 0;
    let starting = 0;
    for (const acc of accounts) {
      if (acc.online) online += 1;
      if (acc.mode === 'websocket') ws += 1;
      else webhook += 1;
      if (acc.streaming) streaming += 1;
      if (acc.phase === 'failed') failed += 1;
      if (acc.running && !acc.online && acc.phase !== 'failed') starting += 1;
    }
    return { online, ws, webhook, streaming, failed, starting };
  }, [accounts]);

  const heroStatus = useMemo(() => {
    if (stats.online > 0) return { label: msg.heroStatusOnline, tone: 'online' as const, pulse: true };
    if (stats.failed > 0) return { label: msg.heroStatusAttention, tone: 'warning' as const, pulse: true };
    if (stats.starting > 0) return { label: msg.heroStatusConnecting, tone: 'warning' as const, pulse: true };
    return { label: msg.heroStatusIdle, tone: 'idle' as const, pulse: false };
  }, [msg, stats.failed, stats.online, stats.starting]);

  const activeMode: LarkConnectionMode = selectedAccount ? selectedAccount.mode : previewMode;
  const activeIsFeishu = selectedAccount ? selectedAccount.isFeishu : true;
  const activeApiHost = formatLarkHostLabel(
    selectedAccount?.apiBaseUrl,
    activeIsFeishu ? 'open.feishu.cn' : 'open.larksuite.com',
  );
  const activeWebhookUrl = buildLarkWebhookUrl(selectedAccount?.webhookPath || DEFAULT_LARK_WEBHOOK_PATH);
  const activeOnline = Boolean(selectedAccount?.online);
  const activeFailed = selectedAccount?.phase === 'failed';
  const activeDesired = Boolean(selectedAccount?.desiredEnabled || selectedAccount?.running);

  const pipelineSteps = useMemo<readonly PipelineStep[]>(() => {
    const platformStatus: PipelineStepStatus = activeOnline ? 'ready' : activeFailed ? 'danger' : 'idle';
    const transportStatus: PipelineStepStatus = activeOnline
      ? 'active'
      : activeFailed
        ? 'danger'
        : activeDesired
          ? 'warning'
          : 'idle';
    const hasAppId = Boolean(selectedAccount?.appIdDisplay);
    const authStatus: PipelineStepStatus = hasAppId
      ? (activeOnline ? 'ready' : 'active')
      : 'idle';
    const dispatchStatus: PipelineStepStatus = activeOnline ? 'ready' : activeDesired ? 'active' : 'idle';

    return [
      {
        id: 'platform',
        icon: <IconCloud />,
        title: msg.pipePlatformTitle,
        subtitle: activeIsFeishu ? msg.pipePlatformCnSub : msg.pipePlatformGlobalSub,
        value: <CodeText>{activeApiHost}</CodeText>,
        status: platformStatus,
      },
      {
        id: 'transport',
        icon: activeMode === 'webhook' ? <IconWebhook /> : <IconRadio />,
        title: activeMode === 'webhook' ? msg.pipeTransportWebhookTitle : msg.pipeTransportWsTitle,
        subtitle: activeMode === 'webhook' ? msg.pipeTransportWebhookSub : msg.pipeTransportWsSub,
        value: activeMode === 'webhook'
          ? <CodeText className="break-all">{activeWebhookUrl}</CodeText>
          : msg.pipeTransportWsValue,
        status: transportStatus,
        action: activeMode === 'webhook' ? (
          <Button
            type="button"
            variant="white"
            size="sm"
            onClick={() => void copyUrl('pipeline', activeWebhookUrl)}
            className="console-touch"
          >
            {copiedTarget === 'pipeline' ? <IconCheck /> : <IconCopy />}
            {copiedTarget === 'pipeline' ? msg.pipeCopied : msg.pipeCopyCallback}
          </Button>
        ) : undefined,
      },
      {
        id: 'auth',
        icon: <IconShield />,
        title: msg.pipeAuthTitle,
        subtitle: activeMode === 'webhook' ? msg.pipeAuthWebhookSub : msg.pipeAuthWsSub,
        value: selectedAccount?.appIdDisplay && selectedAccount.appIdDisplay !== '••••••'
          ? <CodeText>{selectedAccount.appIdDisplay}</CodeText>
          : msg.pipeAuthUnset,
        status: authStatus,
      },
      {
        id: 'dispatch',
        icon: <IconMessage />,
        title: msg.pipeDispatchTitle,
        subtitle: msg.pipeDispatchSub,
        value: selectedAccount?.streaming ? msg.pipeDispatchStreaming : msg.pipeDispatchStatic,
        status: dispatchStatus,
      },
    ];
  }, [
    activeApiHost,
    activeDesired,
    activeFailed,
    activeIsFeishu,
    activeMode,
    activeOnline,
    activeWebhookUrl,
    copiedTarget,
    copyUrl,
    msg,
    selectedAccount,
  ]);

  if (loading) {
    return <LoadingBlock label={msg.loadingLabel} lines={4} />;
  }

  const selectedKeyResolved = selectedAccount ? accountKey(selectedAccount) : '';
  const selectedBusy = Boolean(selectedKeyResolved && busyKey === selectedKeyResolved);
  const selectedProbeBusy = Boolean(selectedKeyResolved && probeBusyKey === selectedKeyResolved);
  const selectedFeedback = selectedKeyResolved ? testFeedback[selectedKeyResolved] : undefined;
  const selectedWebhookUrl = buildLarkWebhookUrl(
    selectedAccount?.webhookPath || DEFAULT_LARK_WEBHOOK_PATH,
  );
  const guidePreviewFullUrl = buildLarkWebhookUrl(previewPath, previewOrigin);
  const guideIsPrivateOrigin = isLocalOrPrivateOrigin(guidePreviewFullUrl);
  const syncedText = formatSyncTime(updatedAt, locale);

  const stageKvItems: KeyValueItem[] = selectedAccount
    ? [
        {
          key: 'region',
          label: msg.fieldRegion,
          value: selectedAccount.isFeishu ? msg.regionCn : msg.regionGlobal,
        },
        {
          key: 'mode',
          label: msg.fieldMode,
          value: selectedAccount.mode === 'websocket' ? msg.pipelineModeWs : msg.pipelineModeWebhook,
        },
        {
          key: 'appId',
          label: msg.fieldAppId,
          value: selectedAccount.appIdDisplay
            ? (selectedAccount.appIdDisplay === '••••••'
                ? msg.maskedSet
                : <CodeText>{selectedAccount.appIdDisplay}</CodeText>)
            : msg.notConfigured,
          muted: !selectedAccount.appIdDisplay,
        },
        {
          key: 'logLevel',
          label: msg.fieldLogLevel,
          value: <CodeText>{selectedAccount.logLevel}</CodeText>,
        },
        {
          key: 'streaming',
          label: msg.fieldStreaming,
          value: selectedAccount.streaming
            ? <span className="tabular-nums">{`${msg.streamingOnPrefix} (${selectedAccount.streamingIntervalMs} ms)`}</span>
            : msg.streamingOff,
          muted: !selectedAccount.streaming,
        },
        {
          key: 'crypto',
          label: msg.fieldCrypto,
          value: (selectedAccount.hasEncryptKey && selectedAccount.hasVerificationToken)
            ? msg.cryptoBoth
            : (selectedAccount.hasEncryptKey || selectedAccount.hasVerificationToken)
              ? msg.cryptoPartial
              : msg.cryptoNone,
          muted: !selectedAccount.hasEncryptKey && !selectedAccount.hasVerificationToken,
        },
        {
          key: 'prefix',
          label: msg.fieldPrefix,
          value: selectedAccount.commandPrefix === undefined
            ? msg.prefixInherited
            : selectedAccount.commandPrefix === ''
              ? msg.prefixDisabled
              : <CodeText>{selectedAccount.commandPrefix}</CodeText>,
          muted: selectedAccount.commandPrefix === undefined,
        },
        {
          key: 'apiBaseUrl',
          label: msg.fieldApiBaseUrl,
          value: <CodeText className="break-all">{selectedAccount.apiBaseUrl}</CodeText>,
        },
        ...(selectedAccount.messageStats
          ? [
              {
                key: 'stats',
                label: msg.fieldStats,
                value: (
                  <span className="tabular-nums">
                    {`↑ ${selectedAccount.messageStats.sent} · ↓ ${selectedAccount.messageStats.received}`}
                  </span>
                ),
              },
            ]
          : []),
        ...(selectedAccount.mode === 'webhook'
          ? [
              {
                key: 'webhook',
                label: msg.fieldWebhookUrl,
                value: (
                  <ContentStack direction="row" gap="tight" align="center" wrap>
                    <CodeText className="break-all">{selectedWebhookUrl}</CodeText>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void copyUrl('stage', selectedWebhookUrl)}
                      className="console-touch"
                    >
                      {copiedTarget === 'stage' ? <IconCheck /> : <IconCopy />}
                      {copiedTarget === 'stage' ? msg.pipeCopied : msg.guideCopyUrl}
                    </Button>
                  </ContentStack>
                ),
              },
            ]
          : []),
      ]
    : [];

  const hasImportableDrift = drift.entries.some(
    (entry) => entry.kind === 'config_only' || entry.kind === 'changed',
  );

  return (
    <ContentStack gap="section">
      <WorkbenchHero
        tone="indigo"
        icon={<IconLark />}
        title={msg.heroTitle}
        subtitle={msg.heroSubtitle}
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">{msg.heroProtoBadge}</Badge>
            {syncedText ? (
              <Badge variant="secondary" className="tabular-nums">
                {`${msg.heroSyncedPrefix} ${syncedText}`}
              </Badge>
            ) : null}
          </>
        )}
        actions={(
          <>
            <Button
              type="button"
              variant="white"
              size="sm"
              loading={refreshing}
              onClick={() => void fetchAll()}
              className="console-touch"
            >
              <IconRefresh />
              {msg.refresh}
            </Button>
            {canAdd ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => openAddDrawer()}
                className="console-touch"
              >
                <IconPlus />
                {msg.heroAddButton}
              </Button>
            ) : null}
          </>
        )}
        metrics={[
          {
            label: msg.metricOnline,
            value: `${stats.online} / ${accounts.length}`,
            hint: `${msg.metricTotalPrefix} ${accounts.length} ${msg.metricTotalSuffix}`,
            tone: stats.online > 0 ? 'success' : stats.failed > 0 ? 'warning' : 'default',
          },
          {
            label: msg.metricWs,
            value: stats.ws,
            hint: msg.metricWsHint,
            tone: stats.ws > 0 ? 'primary' : 'default',
          },
          {
            label: msg.metricWebhook,
            value: stats.webhook,
            hint: msg.metricWebhookHint,
            tone: stats.webhook > 0 ? 'primary' : 'default',
          },
          {
            label: msg.metricStreaming,
            value: stats.streaming,
            hint: stats.failed > 0
              ? `${stats.failed} ${msg.metricFailedHint}`
              : msg.metricStreamingHint,
            tone: stats.failed > 0 ? 'danger' : stats.streaming > 0 ? 'success' : 'default',
          },
        ]}
      />

      {loadError ? (
        <ErrorAlert error={loadError} onRetry={() => void fetchAll()} />
      ) : null}

      {staleGeneration ? (
        <Banner
          tone="warn"
          action={(
            <Button
              type="button"
              variant="white"
              size="sm"
              onClick={() => void fetchAll()}
              className="console-touch"
            >
              {msg.refresh}
            </Button>
          )}
        >
          {msg.staleGenerationWarn}
        </Banner>
      ) : null}

      {actionError ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}

      {actionNotice ? (
        <Banner tone="neutral">{actionNotice}</Banner>
      ) : null}

      {hasLoaded && !loadError && !canWrite && status.configStore === false ? (
        <Banner tone="neutral">{msg.readOnlyBanner}</Banner>
      ) : null}

      {needsMigration ? (
        <Banner
          tone="warn"
          action={(
            <Button
              type="button"
              variant="white"
              size="sm"
              onClick={() => {
                if (accounts.length === 0) {
                  openAddDrawer();
                  return;
                }
                const first = accounts[0]!;
                setMigrationPrompt({
                  ids: accounts.map((acc) => acc.id),
                  run: async () => {
                    await importLarkEndpoint(pluginId, {
                      id: first.id,
                      start: first.running,
                      expectedGeneration: runtime?.generation ?? 0,
                      expectedRevision: runtime?.revision ?? null,
                      confirmMigration: true,
                    });
                    await fetchAll({ silent: true });
                  },
                });
              }}
              className="console-touch"
            >
              {msg.migrationConfirmAction}
            </Button>
          )}
        >
          {msg.migrationBanner}
        </Banner>
      ) : null}

      {drift.hasDivergence && canWrite ? (
        <Banner
          tone="warn"
          action={(
            <ContentStack direction="row" gap="tight" wrap>
              {drift.canImport && hasImportableDrift ? (
                <Button
                  type="button"
                  variant="white"
                  size="sm"
                  loading={driftBusy}
                  onClick={() => void handleImportDrifted()}
                  className="console-touch"
                >
                  {msg.driftImportBtn}
                </Button>
              ) : null}
              {drift.canWriteback && accounts.length > 0 ? (
                <Button
                  type="button"
                  variant="white"
                  size="sm"
                  loading={driftBusy}
                  onClick={() => void handleWriteback()}
                  className="console-touch"
                >
                  {msg.driftWritebackBtn}
                </Button>
              ) : null}
            </ContentStack>
          )}
        >
          {msg.driftBanner}
        </Banner>
      ) : null}

      <PipelineFlow
        title={msg.pipelineTitle}
        description={
          selectedAccount
            ? `${selectedAccount.id} · ${selectedAccount.mode === 'websocket' ? msg.pipelineModeWs : msg.pipelineModeWebhook}`
            : msg.pipelineDefaultDesc
        }
        actions={(
          <ContentStack direction="row" gap="tight" align="center" wrap>
            {!selectedAccount ? (
              <>
                <Chip
                  pressed={previewMode === 'websocket'}
                  onPressedChange={() => setPreviewMode('websocket')}
                >
                  {msg.pipelinePreviewWs}
                </Chip>
                <Chip
                  pressed={previewMode === 'webhook'}
                  onPressedChange={() => setPreviewMode('webhook')}
                >
                  {msg.pipelinePreviewWebhook}
                </Chip>
              </>
            ) : null}
            <Badge variant={activeMode === 'websocket' ? 'success' : 'info'}>
              {activeMode === 'websocket' ? msg.pipelineModeWs : msg.pipelineModeWebhook}
            </Badge>
          </ContentStack>
        )}
        steps={pipelineSteps}
      />

      <MasterDetailWorkbench
        railWidth="default"
        railHeader={(
          <div className="flex items-center justify-between gap-2">
            <span className="text-md font-medium text-foreground">{msg.railHeading}</span>
            <Badge variant="neutral" className="tabular-nums">{accounts.length}</Badge>
          </div>
        )}
        rail={
          accounts.length === 0 ? (
            <EmptyState
              compact
              illustration="generic"
              title={msg.railEmptyTitle}
              description={msg.railEmptyDesc}
            />
          ) : (
            <div className="flex flex-col gap-1">
              {accounts.map((account) => {
                const key = accountKey(account);
                const busy = Boolean(busyKey && busyKey === key);
                const isSelected = selectedKeyResolved === key;
                const appIdSub = account.appIdDisplay && account.appIdDisplay !== '••••••'
                  ? <CodeText>{account.appIdDisplay}</CodeText>
                  : msg.railUnsetSubtitle;

                return (
                  <BotRailItem
                    key={key}
                    icon={<IconLark />}
                    title={account.id}
                    subtitle={appIdSub}
                    status={{
                      tone: railStatusTone(account),
                      pulse: railStatusPulse(account),
                      label: accountStatusLabel(account, msg),
                    }}
                    badge={(
                      <Badge variant={account.mode === 'websocket' ? 'success' : 'info'}>
                        {account.mode === 'websocket' ? 'WS' : 'Webhook'}
                      </Badge>
                    )}
                    actions={
                      canWrite ? (
                        <Switch
                          checked={account.desiredEnabled}
                          disabled={busy || account.retiring}
                          aria-label={msg.railSwitchAria.replace('{id}', account.id)}
                          onCheckedChange={(checked) => void handleToggleStart(account, checked)}
                        />
                      ) : undefined
                    }
                    selected={isSelected}
                    onClick={() => setSelectedKey(key)}
                  />
                );
              })}
            </div>
          )
        }
        railFooter={
          canAdd ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => openAddDrawer()}
              className="w-full console-touch"
            >
              <IconPlus />
              {msg.railAddButton}
            </Button>
          ) : undefined
        }
        stage={(
          <Tabs value={stageTab} onValueChange={(next) => setStageTab(next === 'guide' ? 'guide' : 'runtime')}>
            <TabsList>
              <TabsTrigger value="runtime">{msg.stageTabRuntime}</TabsTrigger>
              <TabsTrigger value="guide">{msg.stageTabGuide}</TabsTrigger>
            </TabsList>

            <TabsContent value="runtime">
              <ContentStack gap="stack">
                {selectedAccount ? (
                  <Card>
                    <CardHeader>
                      <ContentStack direction="row" gap="stack" align="center" justify="between" wrap>
                        <ContentStack direction="row" gap="tight" align="center" wrap>
                          <CardTitle>
                            <CodeText>{selectedAccount.id}</CodeText>
                          </CardTitle>
                          <StatusBadge status={accountConsoleStatus(selectedAccount)}>
                            {accountStatusLabel(selectedAccount, msg)}
                          </StatusBadge>
                          <Badge variant={selectedAccount.mode === 'websocket' ? 'success' : 'info'}>
                            {selectedAccount.mode === 'websocket' ? msg.modeWsShort : msg.modeWebhookShort}
                          </Badge>
                          <Badge variant="outline">
                            {selectedAccount.isFeishu ? msg.regionCn : msg.regionGlobal}
                          </Badge>
                        </ContentStack>

                        <ContentStack direction="row" gap="tight" align="center" wrap>
                          {canWrite ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              loading={selectedBusy}
                              disabled={selectedBusy || selectedAccount.retiring}
                              onClick={() => void handleToggleStart(selectedAccount, !selectedAccount.desiredEnabled)}
                              className="console-touch"
                            >
                              {selectedAccount.desiredEnabled ? <IconSquare /> : <IconPlay />}
                              {selectedAccount.desiredEnabled ? msg.actionStop : msg.actionStart}
                            </Button>
                          ) : null}

                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            loading={selectedProbeBusy}
                            disabled={selectedProbeBusy}
                            onClick={() => void handleTestAccount(selectedAccount)}
                            className="console-touch"
                          >
                            <IconActivity />
                            {msg.actionTest}
                          </Button>

                          <Button asChild variant="white" size="sm">
                            <a
                              href={larkChatHref(selectedAccount.id)}
                              onClick={(event) => handleScopeLinkClick(larkChatHref(selectedAccount.id), event)}
                              className="console-touch"
                            >
                              <IconMessage />
                              {msg.actionOpenChat}
                            </a>
                          </Button>

                          {canWrite ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={selectedBusy}
                              onClick={() => openEditDrawer(selectedAccount)}
                              className="console-touch"
                            >
                              <IconPencil />
                              {msg.actionEdit}
                            </Button>
                          ) : null}

                          {canRemove ? (
                            <Button
                              type="button"
                              variant="destructive-outline"
                              size="sm"
                              disabled={selectedBusy}
                              onClick={() => setDeleteTarget(selectedAccount)}
                              className="console-touch"
                            >
                              <IconTrash />
                              {msg.actionDelete}
                            </Button>
                          ) : null}
                        </ContentStack>
                      </ContentStack>
                    </CardHeader>

                    <CardContent>
                      <ContentStack gap="stack">
                        {selectedFeedback ? (
                          <Alert variant={selectedFeedback.ok ? 'success' : 'destructive'}>
                            <AlertTitle>
                              <span className="inline-flex flex-wrap items-center gap-2">
                                <span>{selectedFeedback.ok ? msg.probePass : msg.probeFail}</span>
                                {typeof selectedFeedback.latencyMs === 'number' ? (
                                  <Badge variant={selectedFeedback.ok ? 'success' : 'destructive'}>
                                    <span className="tabular-nums">{`${selectedFeedback.latencyMs} ms`}</span>
                                  </Badge>
                                ) : null}
                                {selectedFeedback.phase ? (
                                  <Badge variant="outline">
                                    {`${msg.probePhaseLabel}: ${selectedFeedback.phase}`}
                                  </Badge>
                                ) : null}
                                {selectedFeedback.transportState ? (
                                  <Badge variant="neutral">
                                    {`${msg.probeTransportLabel}: ${selectedFeedback.transportState}`}
                                  </Badge>
                                ) : null}
                              </span>
                            </AlertTitle>
                            <AlertDescription>{selectedFeedback.message}</AlertDescription>
                          </Alert>
                        ) : null}

                        {selectedAccount.lastErrorMessage ? (
                          <Alert variant="destructive">
                            <AlertDescription>{selectedAccount.lastErrorMessage}</AlertDescription>
                          </Alert>
                        ) : null}

                        <KeyValueList items={stageKvItems} columns={2} />
                      </ContentStack>
                    </CardContent>
                  </Card>
                ) : (
                  <EmptyState
                    illustration="generic"
                    title={msg.stageEmptyTitle}
                    description={msg.stageEmptyDesc}
                    action={
                      canAdd
                        ? { label: msg.stageEmptyCta, variant: 'primary', onSelect: () => openAddDrawer() }
                        : undefined
                    }
                  />
                )}
              </ContentStack>
            </TabsContent>

            <TabsContent value="guide">
              <ContentStack gap="stack">
                <Card>
                  <CardHeader>
                    <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                      <ContentStack gap="tight">
                        <CardTitle>{msg.guideTitle}</CardTitle>
                        <CardDescription>{msg.guideDesc}</CardDescription>
                      </ContentStack>
                      <ContentStack direction="row" gap="tight" wrap>
                        <Segmented
                          aria-label={msg.guideRegionLabel}
                          value={guideIsFeishu ? 'feishu' : 'lark'}
                          onValueChange={(next) => setGuideIsFeishu(next !== 'lark')}
                          options={[
                            { value: 'feishu', label: msg.regionCn },
                            { value: 'lark', label: msg.regionGlobal },
                          ]}
                        />
                        <Segmented
                          aria-label={msg.guideTrackLabel}
                          value={guideMode}
                          onValueChange={(next) => setGuideMode(next === 'webhook' ? 'webhook' : 'websocket')}
                          options={[
                            { value: 'websocket', label: msg.modeWsShort },
                            { value: 'webhook', label: msg.modeWebhookShort },
                          ]}
                        />
                      </ContentStack>
                    </ContentStack>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="stack">
                      {guideMode === 'websocket' ? (
                        <>
                          <Alert>
                            <AlertDescription>{msg.guideWsDesc}</AlertDescription>
                          </Alert>
                          <Grid min="15rem">
                            <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                              <span className="text-md font-medium text-foreground">{msg.guideWsStep1Title}</span>
                              <span className="text-sm text-muted-foreground">{msg.guideWsStep1Desc}</span>
                            </div>
                            <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                              <span className="text-md font-medium text-foreground">{msg.guideWsStep2Title}</span>
                              <span className="text-sm text-muted-foreground">{msg.guideWsStep2Desc}</span>
                            </div>
                            <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                              <span className="text-md font-medium text-foreground">{msg.guideWsStep3Title}</span>
                              <span className="text-sm text-muted-foreground">{msg.guideWsStep3Desc}</span>
                            </div>
                          </Grid>
                        </>
                      ) : (
                        <>
                          <Alert>
                            <AlertDescription>{msg.guideWebhookDesc}</AlertDescription>
                          </Alert>
                          <Grid min="14rem">
                            <FormField label={msg.guideOriginLabel} htmlFor={`${guideFieldId}-origin`}>
                              <Input
                                id={`${guideFieldId}-origin`}
                                value={previewOrigin}
                                placeholder="https://bot.example.com"
                                onChange={(event) => setPreviewOrigin(event.target.value)}
                              />
                            </FormField>
                            <FormField label={msg.guidePathLabel} htmlFor={`${guideFieldId}-path`}>
                              <Input
                                id={`${guideFieldId}-path`}
                                value={previewPath}
                                placeholder={DEFAULT_LARK_WEBHOOK_PATH}
                                onChange={(event) => setPreviewPath(event.target.value)}
                              />
                            </FormField>
                          </Grid>
                          <div className="rounded-sub bg-sunken p-3 flex flex-wrap items-center justify-between gap-2">
                            <CodeText className="min-w-0 flex-1 break-all">{guidePreviewFullUrl}</CodeText>
                            <Button
                              type="button"
                              variant="white"
                              size="sm"
                              onClick={() => void copyUrl('guide', guidePreviewFullUrl)}
                              className="console-touch"
                            >
                              {copiedTarget === 'guide' ? <IconCheck /> : <IconCopy />}
                              {copiedTarget === 'guide' ? msg.pipeCopied : msg.guideCopyUrl}
                            </Button>
                          </div>
                          {guideIsPrivateOrigin ? (
                            <Alert variant="warning">
                              <AlertDescription>{msg.guidePrivateWarn}</AlertDescription>
                            </Alert>
                          ) : null}
                        </>
                      )}
                    </ContentStack>
                  </CardContent>
                  <CardFooter>
                    <ContentStack direction="row" gap="tight" wrap>
                      {canAdd ? (
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          onClick={() => openAddDrawer(guideMode, guideIsFeishu)}
                          className="console-touch"
                        >
                          <IconPlus />
                          {guideMode === 'websocket' ? msg.guideQuickAddWs : msg.guideQuickAddWebhook}
                        </Button>
                      ) : null}
                      <Button asChild variant="secondary" size="sm">
                        <a
                          href={guideIsFeishu ? FEISHU_OPEN_PLATFORM_URL : LARK_OPEN_PLATFORM_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="console-touch"
                        >
                          <IconExternalLink />
                          {guideIsFeishu ? msg.guideOpenFeishuLink : msg.guideOpenLarkLink}
                        </a>
                      </Button>
                      {status.docsUrl ? (
                        <Button asChild variant="secondary" size="sm">
                          <a
                            href={status.docsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="console-touch"
                          >
                            <IconExternalLink />
                            {msg.guideDocsLink}
                          </a>
                        </Button>
                      ) : null}
                    </ContentStack>
                  </CardFooter>
                </Card>

                <Card>
                  <CardHeader>
                    <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                      <ContentStack gap="tight">
                        <CardTitle>{msg.driftTitle}</CardTitle>
                        <CardDescription>{msg.driftDesc}</CardDescription>
                      </ContentStack>
                      <Badge variant={drift.authority === 'snapshot' ? 'info' : 'neutral'}>
                        {drift.authority === 'snapshot' ? msg.driftAuthoritySnapshot : msg.driftAuthorityConfig}
                      </Badge>
                    </ContentStack>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="tight">
                      {drift.entries.length === 0 ? (
                        <span className="text-sm text-muted-foreground">{msg.driftSynced}</span>
                      ) : (
                        <div className="flex flex-col gap-2">
                          {drift.entries.map((entry) => (
                            <div
                              key={`${entry.kind}:${entry.id}`}
                              className="rounded-sub bg-sunken p-3 flex items-center justify-between gap-2"
                            >
                              <CodeText>{entry.id}</CodeText>
                              <Badge variant={entry.kind === 'changed' ? 'warning' : 'outline'}>
                                {entry.kind}
                              </Badge>
                            </div>
                          ))}
                        </div>
                      )}
                      {drift.unverifiedIds.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-2 pt-2">
                          <span className="text-xs text-muted-foreground">{msg.driftUnverifiedPrefix}</span>
                          {drift.unverifiedIds.map((uid) => (
                            <CodeText key={uid}>{uid}</CodeText>
                          ))}
                        </div>
                      ) : null}
                    </ContentStack>
                  </CardContent>
                  {canWrite ? (
                    <CardFooter>
                      <ContentStack direction="row" gap="tight" wrap>
                        {drift.canImport && hasImportableDrift ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            loading={driftBusy}
                            onClick={() => void handleImportDrifted()}
                            className="console-touch"
                          >
                            {msg.driftImportBtn}
                          </Button>
                        ) : null}
                        {drift.canWriteback && accounts.length > 0 ? (
                          <Button
                            type="button"
                            variant="white"
                            size="sm"
                            loading={driftBusy}
                            onClick={() => void handleWriteback()}
                            className="console-touch"
                          >
                            {msg.driftWritebackBtn}
                          </Button>
                        ) : null}
                      </ContentStack>
                    </CardFooter>
                  ) : null}
                </Card>
              </ContentStack>
            </TabsContent>
          </Tabs>
        )}
      />

      <WorkbenchDrawer
        open={Boolean(drawerState)}
        onOpenChange={(open) => {
          if (!open && !drawerSubmitting) setDrawerState(null);
        }}
        size="wide"
        title={drawerState?.mode === 'edit' ? msg.drawerEditTitle : msg.drawerAddTitle}
        description={drawerState?.mode === 'edit' ? msg.drawerEditDesc : msg.drawerAddDesc}
      >
        {drawerState ? (
          <LarkAccountForm
            mode={drawerState.mode}
            values={drawerValues}
            baseline={drawerState.baseline}
            autoStart={drawerAutoStart}
            idPattern={status.idPattern}
            idHint={locale === 'en' ? status.idHintI18n?.en ?? status.idHint : status.idHint}
            locale={locale}
            msg={msg}
            submitting={drawerSubmitting}
            error={drawerError}
            onChange={setDrawerValues}
            onAutoStartChange={setDrawerAutoStart}
            onValidationError={setDrawerError}
            onSubmit={handleDrawerSubmit}
            onCancel={() => setDrawerState(null)}
          />
        ) : null}
      </WorkbenchDrawer>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        variant="destructive"
        title={msg.deleteTitle}
        description={deleteTarget ? msg.deleteDesc.replace('{id}', deleteTarget.id) : ''}
        confirmLabel={msg.deleteConfirm}
        cancelLabel={msg.cancel}
        onConfirm={handleDeleteAccount}
      />

      <ConfirmDialog
        open={Boolean(migrationPrompt)}
        onOpenChange={(open) => {
          if (!open) setMigrationPrompt(null);
        }}
        title={msg.migrationDialogTitle}
        description={msg.migrationDialogDesc}
        confirmLabel={msg.migrationDialogConfirm}
        cancelLabel={msg.cancel}
        onConfirm={async () => {
          if (migrationPrompt) {
            await migrationPrompt.run();
            setMigrationPrompt(null);
          }
        }}
      />
    </ContentStack>
  );
}
