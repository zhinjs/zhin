import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  PluginRpcError,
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
  type ConsoleStatus,
  type KeyValueItem,
  type PipelineStep,
  type PipelineStepStatus,
  type WorkbenchStatusTone,
} from '@zhin.js/console-ui';
import {
  DingtalkAccountForm,
  validateDingtalkForm,
  type DingtalkEditorSubmitPayload,
} from './DingtalkAccountForm.js';
import {
  IconActivity,
  IconCheck,
  IconCloud,
  IconCopy,
  IconDingtalk,
  IconExternalLink,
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
import { DINGTALK_WORKBENCH_MESSAGES, type DingtalkWorkbenchMessages } from './messages.js';
import type {
  DingtalkAccountView,
  DingtalkConnectionMode,
  DingtalkDriftStatus,
  DingtalkFormValues,
  DingtalkTestFeedback,
  DingtalkWorkbenchProps,
} from './types.js';
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_WEBHOOK_PATH,
  DINGTALK_ADAPTER_KEY,
  DINGTALK_OPEN_PLATFORM_URL,
  accountChatHref,
  buildAccountViews,
  buildWebhookUrl,
  callConsoleRpc,
  callDingtalkPluginRpc,
  defaultPreviewOrigin,
  emptyDingtalkFormValues,
  errorText,
  formatHostLabel,
  importDingtalkEndpoint,
  isLocalOrPrivateOrigin,
  navigateTo,
  normalizeDingtalkDrift,
  normalizeEndpointSummaries,
  normalizeStatus,
  prefillDingtalkForm,
  resolveDingtalkPluginId,
  testDingtalkEndpoint,
  writebackDingtalkEndpoints,
} from './workbench.js';

function accountKey(account: Pick<DingtalkAccountView, 'id' | 'instanceId'>): string {
  return account.instanceId ?? account.id;
}

function accountConsoleStatus(account: DingtalkAccountView): ConsoleStatus {
  if (account.online) return 'ok';
  if (account.phase === 'failed') return 'danger';
  if (account.phase === 'reconnecting' || account.phase === 'retrying') return 'warn';
  if (account.phase === 'starting' || account.running) return 'progress';
  return 'neutral';
}

function railStatusTone(account: DingtalkAccountView): WorkbenchStatusTone {
  if (account.online) return 'online';
  if (account.phase === 'failed') return 'danger';
  if (account.running || account.desiredEnabled || account.phase === 'starting' || account.phase === 'retrying' || account.phase === 'reconnecting') {
    return 'warning';
  }
  return 'idle';
}

function railStatusPulse(account: DingtalkAccountView): boolean {
  return Boolean(account.online || account.desiredEnabled || account.phase === 'starting' || account.phase === 'retrying');
}

function accountStatusLabel(account: DingtalkAccountView, msg: DingtalkWorkbenchMessages): string {
  if (account.online) return msg.statusOnline;
  if (account.phase === 'starting') return msg.statusStarting;
  if (account.phase === 'reconnecting') return msg.statusReconnecting;
  if (account.phase === 'retrying') return msg.statusRetrying;
  if (account.phase === 'failed') return msg.statusFailed;
  if (account.running) return msg.statusPending;
  return msg.statusStopped;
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
  navigateTo(href);
}

function formatSyncTime(ts: number | null, locale: 'zh-CN' | 'en'): string {
  if (!ts) return '';
  try {
    return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export function DingtalkWorkbench({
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
}: DingtalkWorkbenchProps = {}) {
  const { locale: detectedLocale } = useLocale();
  const locale = localeOverride ?? detectedLocale;
  const msg = DINGTALK_WORKBENCH_MESSAGES[locale];
  const guideFieldId = useId();

  const hasInitialSnapshot = initialStatus !== undefined
    || initialEndpoints !== undefined
    || initialDrift !== undefined;

  const [pluginId, setPluginId] = useState<string>(pluginIdOverride || propPluginId || DINGTALK_ADAPTER_KEY);
  const [status, setStatus] = useState<AdapterConsoleStatus>(() => normalizeStatus(initialStatus ?? {}));
  const [summaries, setSummaries] = useState<readonly ConsoleEndpointSummary[]>(() =>
    normalizeEndpointSummaries(initialEndpoints ?? {}),
  );
  const [drift, setDrift] = useState<DingtalkDriftStatus>(() => normalizeDingtalkDrift(initialDrift ?? {}));
  const [loading, setLoading] = useState<boolean>(!hasInitialSnapshot);
  const [hasLoaded, setHasLoaded] = useState<boolean>(hasInitialSnapshot);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [stageTab, setStageTab] = useState<'runtime' | 'guide'>(initialTab);
  const [previewMode, setPreviewMode] = useState<DingtalkConnectionMode>('stream');
  const [guideMode, setGuideMode] = useState<DingtalkConnectionMode>('stream');
  const [previewOrigin, setPreviewOrigin] = useState<string>(defaultPreviewOrigin);
  const [previewPath, setPreviewPath] = useState<string>(DEFAULT_WEBHOOK_PATH);
  const [copiedTarget, setCopiedTarget] = useState<string | null>(null);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [probeBusyKey, setProbeBusyKey] = useState<string | null>(null);
  const [driftBusy, setDriftBusy] = useState<boolean>(false);
  const [testFeedback, setTestFeedback] = useState<Readonly<Record<string, DingtalkTestFeedback>>>(
    () => initialTestFeedback ?? {},
  );

  const [drawerState, setDrawerState] = useState<{
    readonly mode: 'add' | 'edit';
    readonly account?: DingtalkAccountView;
    readonly initialValues: Record<string, string>;
  } | null>(null);
  const [drawerValues, setDrawerValues] = useState<DingtalkFormValues>(() => emptyDingtalkFormValues());
  const [drawerSubmitting, setDrawerSubmitting] = useState<boolean>(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<DingtalkAccountView | null>(null);
  const [migrationPrompt, setMigrationPrompt] = useState<{
    readonly run: () => Promise<void>;
  } | null>(null);

  const mountedRef = useRef(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  usePageChrome({
    title: status.displayName || msg.heroTitle,
  });

  const fetchAll = useCallback(async (opts?: { readonly silent?: boolean }) => {
    if (!opts?.silent) setRefreshing(true);
    try {
      const targetPluginId = pluginIdOverride || (await resolveDingtalkPluginId(propPluginId));
      if (!mountedRef.current) return;
      setPluginId(targetPluginId);

      const [statusRes, endpointsRes, driftRes] = await Promise.allSettled([
        callDingtalkPluginRpc<unknown>(targetPluginId, 'status'),
        callConsoleRpc<unknown>('endpoint.list'),
        callDingtalkPluginRpc<unknown>(targetPluginId, 'endpoint-drift'),
      ]);

      if (!mountedRef.current) return;

      if (statusRes.status === 'rejected') {
        setLoadError(errorText(statusRes.reason, msg.genericError));
      } else {
        setLoadError(null);
        setStatus(normalizeStatus(statusRes.value));
        setHasLoaded(true);
        if (endpointsRes.status === 'fulfilled') {
          setSummaries(normalizeEndpointSummaries(endpointsRes.value));
        }
        if (driftRes.status === 'fulfilled') {
          setDrift(normalizeDingtalkDrift(driftRes.value));
        }
        setUpdatedAt(Date.now());
      }
    } catch (error) {
      if (mountedRef.current) setLoadError(errorText(error, msg.genericError));
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [msg.genericError, pluginIdOverride, propPluginId]);

  useEffect(() => {
    if (hasInitialSnapshot && refreshKey === undefined) return;
    void fetchAll();
  }, [fetchAll, hasInitialSnapshot, refreshKey]);

  const accounts = useMemo(
    () => buildAccountViews(status, summaries),
    [status, summaries],
  );

  const selectedAccount = useMemo(() => {
    if (accounts.length === 0) return undefined;
    if (selectedKey) {
      const matched = accounts.find((acc) => accountKey(acc) === selectedKey || acc.id === selectedKey);
      if (matched) return matched;
    }
    return accounts[0];
  }, [accounts, selectedKey]);

  useEffect(() => {
    if (selectedAccount?.webhookPath) {
      setPreviewPath(selectedAccount.webhookPath);
    }
  }, [selectedAccount?.webhookPath]);

  const runtime = status.runtime;
  const canWrite = Boolean(status.configStore && runtime?.canManage !== false);
  const canAdd = status.canAdd && canWrite;
  const canRemove = status.canRemove && canWrite;
  const needsMigration = Boolean(runtime?.needsMigration && runtime?.canMigrate);

  const stats = useMemo(() => {
    let online = 0;
    let stream = 0;
    let webhook = 0;
    let cardReady = 0;
    let failed = 0;
    let starting = 0;
    for (const acc of accounts) {
      if (acc.mode === 'stream') stream += 1;
      else webhook += 1;
      if (acc.cardTemplateId) cardReady += 1;
      if (acc.online) online += 1;
      else if (acc.phase === 'failed') failed += 1;
      else if (acc.desiredEnabled || acc.running) starting += 1;
    }
    return { online, stream, webhook, cardReady, failed, starting };
  }, [accounts]);

  const copyUrl = useCallback(async (target: string, value: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        setCopiedTarget(target);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          if (mountedRef.current) setCopiedTarget((prev) => (prev === target ? null : prev));
        }, 1800);
      }
    } catch {
      setCopiedTarget(null);
    }
  }, []);

  const runCasMutation = useCallback(
    async (
      method: string,
      payload: Readonly<Record<string, unknown>>,
      confirmMigration = false,
    ) => {
      const exec = async (confirmed: boolean) => {
        const res = await callDingtalkPluginRpc<unknown>(pluginId, method, {
          ...payload,
          expectedGeneration: runtime?.generation ?? 0,
          expectedRevision: runtime?.revision ?? null,
          ...(confirmed ? { confirmMigration: true } : {}),
        });
        await fetchAll({ silent: true });
        return res;
      };

      try {
        return await exec(confirmMigration);
      } catch (error) {
        if (
          !confirmMigration
          && error instanceof PluginRpcError
          && error.code === 'conflict'
          && error.message.includes('迁移')
        ) {
          setMigrationPrompt({
            run: async () => {
              await exec(true);
            },
          });
          throw error;
        }
        throw error;
      }
    },
    [fetchAll, pluginId, runtime?.generation, runtime?.revision],
  );

  const openAddDrawer = () => {
    setDrawerValues(emptyDingtalkFormValues());
    setDrawerError(null);
    setDrawerState({ mode: 'add', initialValues: {} });
  };

  const openEditDrawer = (account: DingtalkAccountView) => {
    const prefilled = prefillDingtalkForm(account, status.fields ?? []);
    setDrawerValues(prefilled.values);
    setDrawerError(null);
    setDrawerState({ mode: 'edit', account, initialValues: prefilled.initialValues });
  };

  const handleDrawerSubmit = async (payload: DingtalkEditorSubmitPayload) => {
    setDrawerError(null);
    setActionError(null);
    setActionNotice(null);

    const validationError = validateDingtalkForm(drawerValues, payload.kind, msg);
    if (validationError) {
      setDrawerError(validationError);
      return;
    }

    setDrawerSubmitting(true);
    try {
      if (payload.kind === 'add') {
        const addResult = (await runCasMutation('endpoint-add', {
          id: payload.id,
          values: payload.values,
        })) as {
          readonly instanceId?: string;
          readonly runtime?: {
            readonly generation?: number;
            readonly revision?: number | null;
            readonly endpoints?: readonly {
              readonly endpointId?: string;
              readonly instanceId?: string;
              readonly removed?: boolean;
              readonly retiring?: boolean;
            }[];
          };
        } | undefined;

        const created = addResult?.runtime?.endpoints?.find(
          (ep) => ep.endpointId === payload.id && !ep.removed && !ep.retiring,
        );
        const createdInstanceId = created?.instanceId ?? addResult?.instanceId;

        setSelectedKey(createdInstanceId ?? payload.id);

        if (payload.autoStart) {
          const nextGen = addResult?.runtime?.generation ?? runtime?.generation ?? 0;
          const nextRev = addResult?.runtime?.revision ?? runtime?.revision ?? null;
          await callDingtalkPluginRpc(pluginId, 'endpoint-start', {
            ...(createdInstanceId ? { instanceId: createdInstanceId } : {}),
            id: payload.id,
            expectedGeneration: nextGen,
            expectedRevision: nextRev,
          });
          await fetchAll({ silent: true });
        }
      } else if (payload.kind === 'replace') {
        await runCasMutation('endpoint-replace', {
          instanceId: payload.instanceId,
          id: payload.id,
          values: payload.values,
        });
        setSelectedKey(payload.id);
      } else {
        await runCasMutation('endpoint-update', {
          instanceId: payload.instanceId,
          id: payload.id,
          values: payload.values,
        });
      }
      if (mountedRef.current) setDrawerState(null);
    } catch (error) {
      if (mountedRef.current) setDrawerError(errorText(error, msg.genericError));
    } finally {
      if (mountedRef.current) setDrawerSubmitting(false);
    }
  };

  const handleToggleStart = async (account: DingtalkAccountView, start: boolean) => {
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
    } catch (error) {
      setActionError(errorText(error, msg.genericError));
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const handleTestAccount = async (account: DingtalkAccountView) => {
    const key = accountKey(account);
    const endpointKey = account.canonicalId ?? account.id;
    setActionError(null);
    setProbeBusyKey(key);
    try {
      const res = await testDingtalkEndpoint(propAdapterKey || status.adapterKey || DINGTALK_ADAPTER_KEY, endpointKey);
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
          ...(typeof res?.phase === 'string' ? { phase: res.phase } : {}),
          ...(typeof res?.transportState === 'string' ? { transportState: res.transportState } : {}),
          message,
          testedAt: Date.now(),
        },
      }));
    } catch (error) {
      if (!mountedRef.current) return;
      setTestFeedback((prev) => ({
        ...prev,
        [key]: {
          accountKey: key,
          ...(account.instanceId ? { instanceId: account.instanceId } : {}),
          endpointKey,
          ok: false,
          reachable: false,
          connected: false,
          message: errorText(error, msg.testFailed),
          testedAt: Date.now(),
        },
      }));
    } finally {
      if (mountedRef.current) setProbeBusyKey(null);
    }
  };

  const handleDeleteAccount = async () => {
    if (!deleteTarget) return;
    setActionError(null);
    const key = accountKey(deleteTarget);
    await runCasMutation('endpoint-remove', {
      ...(deleteTarget.instanceId ? { instanceId: deleteTarget.instanceId } : {}),
      id: deleteTarget.id,
    });
    setDeleteTarget(null);
    if (selectedKey === key || selectedKey === deleteTarget.id) setSelectedKey(null);
  };

  const handleImportDrifted = async () => {
    const targets = drift.entries.filter((entry) => entry.kind === 'config_only' || entry.kind === 'changed');
    if (targets.length === 0) return;
    setActionError(null);
    setActionNotice(null);
    setDriftBusy(true);
    try {
      let currentGen = runtime?.generation ?? 0;
      let currentRev = runtime?.revision ?? null;
      for (const entry of targets) {
        const res = (await importDingtalkEndpoint(pluginId, {
          id: entry.id,
          start: entry.desiredEnabled ?? false,
          expectedGeneration: currentGen,
          expectedRevision: currentRev,
        })) as { runtime?: { generation?: number; revision?: number | null } } | undefined;
        if (typeof res?.runtime?.generation === 'number') currentGen = res.runtime.generation;
        if (res?.runtime?.revision !== undefined) currentRev = res.runtime.revision;
      }
      setActionNotice(msg.driftImportSuccess);
      await fetchAll({ silent: true });
    } catch (error) {
      if (
        error instanceof PluginRpcError
        && error.code === 'conflict'
        && error.message.includes('迁移')
      ) {
        setMigrationPrompt({
          run: async () => {
            const first = targets[0];
            if (!first) return;
            await importDingtalkEndpoint(pluginId, {
              id: first.id,
              start: first.desiredEnabled ?? false,
              expectedGeneration: runtime?.generation ?? 0,
              expectedRevision: runtime?.revision ?? null,
              confirmMigration: true,
            });
            await fetchAll({ silent: true });
          },
        });
        return;
      }
      setActionError(errorText(error, msg.genericError));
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
      const res = await writebackDingtalkEndpoints(pluginId, {
        ids: accounts.map((acc) => acc.id),
        ...(runtime?.generation !== undefined ? { expectedGeneration: runtime.generation } : {}),
      });
      setActionNotice(res?.message ?? msg.driftWritebackSuccess);
      await fetchAll({ silent: true });
    } catch (error) {
      setActionError(errorText(error, msg.genericError));
    } finally {
      if (mountedRef.current) setDriftBusy(false);
    }
  };

  const heroStatus = useMemo(() => {
    if (stats.online > 0) return { label: msg.heroStatusOnline, tone: 'online' as const, pulse: true };
    if (stats.failed > 0) return { label: msg.heroStatusAttention, tone: 'warning' as const, pulse: true };
    if (stats.starting > 0) return { label: msg.heroStatusConnecting, tone: 'warning' as const, pulse: true };
    return { label: msg.heroStatusIdle, tone: 'idle' as const, pulse: false };
  }, [msg, stats.failed, stats.online, stats.starting]);

  const activeMode: DingtalkConnectionMode = selectedAccount ? selectedAccount.mode : previewMode;
  const activeApiHost = formatHostLabel(
    selectedAccount?.apiBaseUrl,
    'oapi.dingtalk.com',
  );
  const activeWebhookPath = selectedAccount?.webhookPath || DEFAULT_WEBHOOK_PATH;
  const activeWebhookUrl = buildWebhookUrl(defaultPreviewOrigin(), activeWebhookPath);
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
    const hasAppKey = Boolean(selectedAccount?.appKeyDisplay);
    const authStatus: PipelineStepStatus = hasAppKey
      ? (activeOnline ? 'ready' : 'active')
      : 'idle';
    const dispatchStatus: PipelineStepStatus = activeOnline ? 'ready' : activeDesired ? 'active' : 'idle';

    return [
      {
        id: 'platform',
        icon: <IconCloud />,
        title: msg.pipePlatformTitle,
        subtitle: msg.pipePlatformSub,
        value: <CodeText>{activeApiHost}</CodeText>,
        status: platformStatus,
      },
      {
        id: 'transport',
        icon: activeMode === 'webhook' ? <IconWebhook /> : <IconRadio />,
        title: activeMode === 'webhook' ? msg.pipeTransportWebhookTitle : msg.pipeTransportStreamTitle,
        subtitle: activeMode === 'webhook' ? msg.pipeTransportWebhookSub : msg.pipeTransportStreamSub,
        value: activeMode === 'webhook' ? (
          <CodeText className="break-all">{activeWebhookUrl}</CodeText>
        ) : (
          msg.pipeTransportStreamValue
        ),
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
        subtitle: activeMode === 'webhook' ? msg.pipeAuthWebhookSub : msg.pipeAuthStreamSub,
        value: selectedAccount?.appKeyDisplay
          ? <CodeText>{selectedAccount.appKeyDisplay}</CodeText>
          : msg.pipeAuthUnset,
        status: authStatus,
      },
      {
        id: 'dispatch',
        icon: <IconMessage />,
        title: msg.pipeDispatchTitle,
        subtitle: msg.pipeDispatchSub,
        value: selectedAccount?.cardTemplateId ? msg.pipeDispatchCard : msg.pipeDispatchText,
        status: dispatchStatus,
      },
    ];
  }, [
    activeApiHost,
    activeDesired,
    activeFailed,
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
  const selectedWebhookUrl = buildWebhookUrl(
    defaultPreviewOrigin(),
    selectedAccount?.webhookPath || DEFAULT_WEBHOOK_PATH,
  );
  const guidePreviewFullUrl = buildWebhookUrl(previewOrigin, previewPath);
  const guideIsPrivateOrigin = isLocalOrPrivateOrigin(guidePreviewFullUrl);
  const syncedText = formatSyncTime(updatedAt, locale);

  const stageKvItems: KeyValueItem[] = selectedAccount
    ? [
        {
          key: 'mode',
          label: msg.fieldMode,
          value: selectedAccount.mode === 'stream' ? msg.pipelineModeStream : msg.pipelineModeWebhook,
        },
        {
          key: 'appKey',
          label: msg.fieldAppKey,
          value: selectedAccount.appKeyDisplay
            ? (selectedAccount.appKeyDisplay === '••••••'
                ? msg.maskedSet
                : <CodeText>{selectedAccount.appKeyDisplay}</CodeText>)
            : msg.notConfigured,
          muted: !selectedAccount.appKeyDisplay,
        },
        {
          key: 'robotCode',
          label: msg.fieldRobotCode,
          value: selectedAccount.robotCodeDisplay
            ? (selectedAccount.robotCodeDisplay === '••••••'
                ? msg.maskedSet
                : <CodeText>{selectedAccount.robotCodeDisplay}</CodeText>)
            : msg.notConfigured,
          muted: !selectedAccount.robotCodeDisplay,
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
          key: 'apiBase',
          label: msg.fieldApiBase,
          value: <CodeText className="break-all">{selectedAccount.apiBaseUrl || DEFAULT_API_BASE_URL}</CodeText>,
        },
        {
          key: 'cardTemplate',
          label: msg.fieldCardTemplate,
          value: selectedAccount.cardTemplateId
            ? <CodeText>{selectedAccount.cardTemplateId}</CodeText>
            : msg.notConfigured,
          muted: !selectedAccount.cardTemplateId,
        },
      ]
    : [];

  if (selectedAccount?.cardButtonCount) {
    stageKvItems.push({
      key: 'cardButtons',
      label: msg.fieldCardButtons,
      value: <span className="tabular-nums">{`${selectedAccount.cardButtonCount} ${msg.cardSlotSuffix}`}</span>,
    });
  }

  if (selectedAccount?.messageStats) {
    stageKvItems.push({
      key: 'stats',
      label: msg.fieldStats,
      value: (
        <span className="tabular-nums">
          {`↑ ${selectedAccount.messageStats.sent} · ↓ ${selectedAccount.messageStats.received}`}
        </span>
      ),
    });
  }

  if (selectedAccount && selectedAccount.mode === 'webhook') {
    stageKvItems.push({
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
    });
  }

  const hasImportableDrift = drift.entries.some((entry) => entry.kind === 'config_only' || entry.kind === 'changed');

  return (
    <ContentStack gap="section">
      <WorkbenchHero
        tone="cyan"
        icon={<IconDingtalk />}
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
                onClick={openAddDrawer}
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
            label: msg.metricStream,
            value: stats.stream,
            hint: msg.metricStreamHint,
            tone: stats.stream > 0 ? 'primary' : 'default',
          },
          {
            label: msg.metricWebhook,
            value: stats.webhook,
            hint: msg.metricWebhookHint,
            tone: stats.webhook > 0 ? 'primary' : 'default',
          },
          {
            label: msg.metricCards,
            value: stats.cardReady,
            hint: stats.failed > 0
              ? `${stats.failed} ${msg.metricFailedHint}`
              : stats.cardReady > 0
                ? msg.metricCardsHintReady
                : msg.metricCardsHintText,
            tone: stats.failed > 0 ? 'danger' : stats.cardReady > 0 ? 'success' : 'default',
          },
        ]}
      />

      {loadError ? (
        <ErrorAlert error={loadError} onRetry={() => void fetchAll()} />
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
                  run: async () => {
                    await importDingtalkEndpoint(pluginId, {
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
            ? `${selectedAccount.id} · ${selectedAccount.mode === 'stream' ? msg.pipelineModeStream : msg.pipelineModeWebhook}`
            : msg.pipelineDefaultDesc
        }
        actions={(
          <ContentStack direction="row" gap="tight" align="center" wrap>
            {!selectedAccount ? (
              <>
                <Chip
                  pressed={previewMode === 'stream'}
                  onPressedChange={() => setPreviewMode('stream')}
                >
                  {msg.pipelinePreviewStream}
                </Chip>
                <Chip
                  pressed={previewMode === 'webhook'}
                  onPressedChange={() => setPreviewMode('webhook')}
                >
                  {msg.pipelinePreviewWebhook}
                </Chip>
              </>
            ) : null}
            <Badge variant={activeMode === 'stream' ? 'success' : 'info'}>
              {activeMode === 'stream' ? msg.pipelineModeStream : msg.pipelineModeWebhook}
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
                const appKeyLabel = account.appKeyDisplay && account.appKeyDisplay !== '••••••'
                  ? account.appKeyDisplay
                  : msg.railAppKeyUnset;

                return (
                  <BotRailItem
                    key={key}
                    icon={<IconDingtalk />}
                    title={account.id}
                    subtitle={appKeyLabel}
                    status={{
                      tone: railStatusTone(account),
                      pulse: railStatusPulse(account),
                      label: accountStatusLabel(account, msg),
                    }}
                    badge={(
                      <Badge variant={account.mode === 'stream' ? 'success' : 'info'}>
                        {account.mode === 'stream' ? 'Stream' : 'Webhook'}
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
              onClick={openAddDrawer}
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
                          <Badge variant={selectedAccount.mode === 'stream' ? 'success' : 'info'}>
                            {selectedAccount.mode === 'stream' ? 'Stream' : 'Webhook'}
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
                              href={accountChatHref(selectedAccount.id)}
                              onClick={(event) => handleScopeLinkClick(accountChatHref(selectedAccount.id), event)}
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
                        ? { label: msg.stageEmptyCta, variant: 'primary', onSelect: openAddDrawer }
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
                    <CardTitle>{msg.guidePreviewTitle}</CardTitle>
                    <CardDescription>{msg.guidePreviewDesc}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="stack">
                      {guideMode === 'stream' ? (
                        <Alert>
                          <AlertDescription>{msg.guideStreamTip}</AlertDescription>
                        </Alert>
                      ) : null}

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
                            placeholder={DEFAULT_WEBHOOK_PATH}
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

                      {guideMode === 'webhook' && guideIsPrivateOrigin ? (
                        <Alert variant="warning">
                          <AlertDescription>{msg.guidePrivateWarn}</AlertDescription>
                        </Alert>
                      ) : null}
                    </ContentStack>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                      <CardTitle>{msg.guideStepsTitle}</CardTitle>
                      <Segmented
                        aria-label={msg.guideModeLabel}
                        value={guideMode}
                        onValueChange={(next) => setGuideMode(next === 'webhook' ? 'webhook' : 'stream')}
                        options={[
                          { value: 'stream', label: msg.pipelineModeStream },
                          { value: 'webhook', label: msg.pipelineModeWebhook },
                        ]}
                      />
                    </ContentStack>
                  </CardHeader>
                  <CardContent>
                    <Grid min="15rem">
                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <span className="text-md font-medium text-foreground">{msg.guideStep1Title}</span>
                        <span className="text-sm text-muted-foreground">{msg.guideStep1Desc}</span>
                      </div>
                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <span className="text-md font-medium text-foreground">
                          {guideMode === 'stream' ? msg.guideStep2StreamTitle : msg.guideStep2WebhookTitle}
                        </span>
                        <span className="text-sm text-muted-foreground">
                          {guideMode === 'stream' ? msg.guideStep2StreamDesc : msg.guideStep2WebhookDesc}
                        </span>
                      </div>
                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <span className="text-md font-medium text-foreground">{msg.guideStep3Title}</span>
                        <span className="text-sm text-muted-foreground">{msg.guideStep3Desc}</span>
                      </div>
                    </Grid>
                  </CardContent>
                  <CardFooter>
                    <ContentStack direction="row" gap="tight" wrap>
                      <Button asChild variant="secondary" size="sm">
                        <a
                          href={DINGTALK_OPEN_PLATFORM_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="console-touch"
                        >
                          <IconExternalLink />
                          {msg.guideOpenPlatformLink}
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
                    {drift.entries.length === 0 ? (
                      <span className="text-sm text-muted-foreground">{msg.driftSynced}</span>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {drift.entries.map((entry) => (
                          <div key={`${entry.kind}:${entry.id}`} className="rounded-sub bg-sunken p-3 flex items-center justify-between gap-2">
                            <CodeText>{entry.id}</CodeText>
                            <Badge variant={entry.kind === 'changed' ? 'warning' : 'outline'}>
                              {entry.kind}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    )}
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
          <DingtalkAccountForm
            mode={drawerState.mode}
            values={drawerValues}
            initialValues={drawerState.initialValues}
            originalId={drawerState.account?.id}
            instanceId={drawerState.account?.instanceId}
            status={status}
            locale={locale}
            msg={msg}
            submitting={drawerSubmitting}
            error={drawerError}
            onChange={setDrawerValues}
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
