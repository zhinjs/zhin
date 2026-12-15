import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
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
  CardFooter,
  CardHeader,
  CardTitle,
  Chip,
  CodeText,
  ConfirmDialog,
  ContentStack,
  EmptyState,
  ErrorAlert,
  Grid,
  KeyValueList,
  LoadingBlock,
  MasterDetailWorkbench,
  PipelineFlow,
  StatusBadge,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  WorkbenchDrawer,
  WorkbenchHero,
  type ConsoleStatus,
  type KeyValueItem,
  type PipelineStep,
  type PipelineStepStatus,
  type WorkbenchHeroStatus,
  type WorkbenchStatusTone,
} from '@zhin.js/console-ui';
import {
  useLocale,
  type ConsoleEndpointSummary,
  type ConsoleLocale,
} from '@zhin.js/client';
import {
  IconActivity,
  IconCheck,
  IconCopy,
  IconDownload,
  IconExternalLink,
  IconMessage,
  IconMilky,
  IconPencil,
  IconPlay,
  IconPlus,
  IconRadio,
  IconRefresh,
  IconServer,
  IconShield,
  IconSquare,
  IconTrash,
  IconUpload,
  IconWebhook,
} from './icons.js';
import { MILKY_WORKBENCH_MESSAGES, type MilkyWorkbenchMessageSet } from './messages.js';
import { MilkyAccountForm } from './MilkyAccountForm.js';
import {
  MILKY_CONNECTION_MODES,
  buildMilkyAccountRows,
  buildMilkyApiPreview,
  buildMilkyEventPreview,
  copyTextToClipboard,
  createEditMilkyForm,
  createEmptyMilkyForm,
  fetchMilkyDrift,
  fetchMilkyEndpoints,
  fetchMilkyStatus,
  formatMilkyRpcError,
  isMigrationConflict,
  mutateMilkyAccount,
  normalizeMilkyConnection,
  normalizeMilkyDrift,
  normalizeMilkyEndpoints,
  normalizeMilkyStatus,
  resolveMilkyPluginId,
  testMilkyEndpoint,
  writebackMilkyConfig,
} from './rpc.js';
import type {
  MilkyAccountFormState,
  MilkyAccountRow,
  MilkyBannerNotice,
  MilkyConnectionMode,
  MilkyDriftView,
  MilkyStatusView,
  MilkyTestFeedback,
  MilkyWorkbenchProps,
} from './types.js';

function accountKey(account: Pick<MilkyAccountRow, 'id' | 'instanceId'>): string {
  return account.instanceId ?? account.id;
}

function accountConsoleStatus(account: MilkyAccountRow): ConsoleStatus {
  if (account.error) return 'danger';
  if (account.connected) return 'ok';
  if (account.started || account.enabled) return 'progress';
  return 'neutral';
}

function railStatusTone(account: MilkyAccountRow): WorkbenchStatusTone {
  if (account.error) return 'danger';
  if (account.connected) return 'online';
  if (account.started || account.enabled) return 'warning';
  return 'idle';
}

function railStatusPulse(account: MilkyAccountRow): boolean {
  return Boolean(account.connected || account.enabled);
}

function accountStatusLabel(account: MilkyAccountRow, msg: MilkyWorkbenchMessageSet): string {
  if (account.error) return msg.statusError;
  if (account.connected) return msg.statusOnline;
  if (account.nextRetryAt) return msg.statusRetrying;
  if (account.started || account.enabled) return msg.statusConnecting;
  return msg.statusStopped;
}

function modeFullLabel(mode: MilkyConnectionMode, msg: MilkyWorkbenchMessageSet): string {
  switch (mode) {
    case 'sse':
      return msg.modeSseFull;
    case 'webhook':
      return msg.modeWebhookFull;
    case 'wss':
      return msg.modeWssFull;
    case 'ws':
      return msg.modeWsFull;
  }
}

function modeShortLabel(mode: MilkyConnectionMode, msg: MilkyWorkbenchMessageSet): string {
  switch (mode) {
    case 'sse':
      return msg.modeShortSse;
    case 'webhook':
      return msg.modeShortWebhook;
    case 'wss':
      return msg.modeShortWss;
    case 'ws':
      return msg.modeShortWs;
  }
}

function pipeTransportSubtitle(mode: MilkyConnectionMode, msg: MilkyWorkbenchMessageSet): string {
  switch (mode) {
    case 'sse':
      return msg.pipeTransportSubSse;
    case 'webhook':
      return msg.pipeTransportSubWebhook;
    case 'wss':
      return msg.pipeTransportSubWss;
    case 'ws':
      return msg.pipeTransportSubWs;
  }
}

function formatHostLabel(urlValue: string | undefined, fallback: string): string {
  if (!urlValue?.trim()) return fallback;
  try {
    return new URL(urlValue.trim()).host || urlValue.trim();
  } catch {
    return urlValue.trim();
  }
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
  if (typeof window === 'undefined') return;
  event.preventDefault();
  window.history.pushState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function MilkyWorkbench({
  initialStatus,
  initialEndpoints,
  initialDrift,
  initialTestFeedback,
  initialPluginId,
  pluginIdOverride,
  initialLocale,
  localeOverride,
  initialSelectedKey,
  initialStageTab,
}: MilkyWorkbenchProps = {}) {
  const { locale: detectedLocale } = useLocale();
  const locale: ConsoleLocale = localeOverride ?? initialLocale ?? detectedLocale;
  const msg = MILKY_WORKBENCH_MESSAGES[locale];

  const hasInitialSnapshot = initialStatus !== undefined
    || initialEndpoints !== undefined
    || initialDrift !== undefined;

  const [pluginId, setPluginId] = useState<string>(pluginIdOverride || initialPluginId || 'root/milky');
  const [status, setStatus] = useState<MilkyStatusView>(() => normalizeMilkyStatus(initialStatus));
  const [endpoints, setEndpoints] = useState<readonly ConsoleEndpointSummary[]>(() =>
    normalizeMilkyEndpoints(initialEndpoints),
  );
  const [drift, setDrift] = useState<MilkyDriftView>(() => normalizeMilkyDrift(initialDrift));
  const [loading, setLoading] = useState<boolean>(!hasInitialSnapshot);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [notice, setNotice] = useState<MilkyBannerNotice | null>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(initialSelectedKey ?? null);
  const [stageTab, setStageTab] = useState<'runtime' | 'guide'>(initialStageTab ?? 'runtime');
  const [previewMode, setPreviewMode] = useState<MilkyConnectionMode>('ws');
  const [copiedTarget, setCopiedTarget] = useState<'pipeline' | 'stage' | 'guide' | null>(null);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [probeBusyKey, setProbeBusyKey] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<Readonly<Record<string, MilkyTestFeedback>>>(
    () => initialTestFeedback ?? {},
  );

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerForm, setDrawerForm] = useState<MilkyAccountFormState>(() =>
    createEmptyMilkyForm(normalizeMilkyStatus(initialStatus)),
  );
  const [drawerSubmitting, setDrawerSubmitting] = useState<boolean>(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [removeTarget, setRemoveTarget] = useState<MilkyAccountRow | null>(null);
  const [migrationPrompt, setMigrationPrompt] = useState<{ readonly run: () => Promise<void> } | null>(null);

  const mountedRef = useRef(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const refreshAll = useCallback(
    async (explicitPluginId?: string, opts?: { readonly silent?: boolean }) => {
      if (!opts?.silent) setRefreshing(true);
      try {
        const targetPluginId = await resolveMilkyPluginId(explicitPluginId || pluginIdOverride || pluginId);
        const [nextStatus, nextEndpoints, nextDrift] = await Promise.all([
          fetchMilkyStatus(targetPluginId),
          fetchMilkyEndpoints().catch(() => [] as ConsoleEndpointSummary[]),
          fetchMilkyDrift(targetPluginId).catch(() => ({} as MilkyDriftView)),
        ]);
        if (!mountedRef.current) return;
        setPluginId(targetPluginId);
        setStatus(normalizeMilkyStatus(nextStatus));
        setEndpoints(normalizeMilkyEndpoints(nextEndpoints));
        setDrift(normalizeMilkyDrift(nextDrift));
        setPageError(null);
      } catch (error) {
        if (!mountedRef.current) return;
        setPageError(formatMilkyRpcError(error, locale));
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [locale, pluginId, pluginIdOverride],
  );

  useEffect(() => {
    if (!hasInitialSnapshot) {
      void refreshAll(undefined, { silent: true });
    }
  }, [hasInitialSnapshot, refreshAll]);

  const rows = useMemo(
    () => buildMilkyAccountRows(status, endpoints, drift),
    [status, endpoints, drift],
  );

  const selectedAccount = useMemo(() => {
    if (rows.length === 0) return undefined;
    if (selectedKey) {
      const matched = rows.find((item) => accountKey(item) === selectedKey);
      if (matched) return matched;
    }
    return rows[0];
  }, [rows, selectedKey]);

  const runtime = status.runtime;
  const canManage = Boolean(runtime?.canManage ?? status.canAdd);
  const canAdd = Boolean(status.canAdd !== false && canManage);
  const canRemove = Boolean(status.canRemove !== false && canManage);
  const canUpdate = Boolean(runtime?.canUpdate ?? canManage);
  const canMigrate = Boolean(runtime?.canMigrate ?? canManage);
  const docsUrl = status.docsUrl || 'https://zhin.js.org/adapters/milky';

  const stats = useMemo(() => {
    let online = 0;
    let ws = 0;
    let sse = 0;
    let webhook = 0;
    let wss = 0;
    let failed = 0;
    let starting = 0;
    for (const item of rows) {
      if (item.connection === 'sse') sse += 1;
      else if (item.connection === 'webhook') webhook += 1;
      else if (item.connection === 'wss') wss += 1;
      else ws += 1;

      if (item.connected) online += 1;
      else if (item.error) failed += 1;
      else if (item.started || item.enabled) starting += 1;
    }
    return {
      online,
      ws,
      sse,
      webhook,
      wss,
      failed,
      starting,
    };
  }, [rows]);

  const heroStatus = useMemo<WorkbenchHeroStatus>(() => {
    if (stats.online > 0) {
      return { label: msg.heroStatusOnline, tone: 'online', pulse: true };
    }
    if (stats.failed > 0) {
      return { label: msg.heroStatusAttention, tone: 'danger', pulse: false };
    }
    if (stats.starting > 0) {
      return { label: msg.heroStatusConnecting, tone: 'warning', pulse: true };
    }
    return { label: msg.heroStatusIdle, tone: 'idle', pulse: false };
  }, [msg, stats.failed, stats.online, stats.starting]);

  const defaultMode = normalizeMilkyConnection(status.extra?.connection);
  const defaultPrefix = typeof status.extra?.defaultCommandPrefix === 'string' && status.extra.defaultCommandPrefix
    ? status.extra.defaultCommandPrefix
    : msg.metricPrefixNone;
  const defaultReconnect = typeof status.extra?.reconnect_interval === 'number'
    ? String(status.extra.reconnect_interval)
    : '5000';
  const defaultHeartbeat = typeof status.extra?.heartbeat_interval === 'number'
    ? String(status.extra.heartbeat_interval)
    : '30000';

  const driftEntries = useMemo(
    () =>
      Array.isArray(drift.entries)
        ? drift.entries.filter(
            (item) => item && item.kind !== 'in_sync' && !(item.kind === 'snapshot_only' && item.origin === 'console'),
          )
        : [],
    [drift.entries],
  );

  const handleCopy = useCallback(async (text: string, target: 'pipeline' | 'stage' | 'guide') => {
    const ok = await copyTextToClipboard(text);
    if (ok && mountedRef.current) {
      setCopiedTarget(target);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedTarget(null);
      }, 1800);
    }
  }, []);

  const casSnapshot = useCallback(
    (): { readonly generation: number; readonly revision: number | null } => ({
      generation: runtime?.generation ?? 0,
      revision: runtime?.revision ?? null,
    }),
    [runtime?.generation, runtime?.revision],
  );

  const openAddDrawer = useCallback(() => {
    setDrawerError(null);
    setDrawerForm(createEmptyMilkyForm(status));
    setDrawerOpen(true);
  }, [status]);

  const openEditDrawer = useCallback(
    (account: MilkyAccountRow) => {
      setDrawerError(null);
      setDrawerForm(createEditMilkyForm(account, status));
      setDrawerOpen(true);
    },
    [status],
  );

  const handleDrawerSubmit = async (request: {
    readonly action: 'add' | 'update' | 'replace';
    readonly id: string;
    readonly values: Record<string, string>;
    readonly confirmMigration: boolean;
  }) => {
    setDrawerError(null);
    setNotice(null);
    const execute = async (confirmMigration: boolean) => {
      setDrawerSubmitting(true);
      try {
        const targetPluginId = await resolveMilkyPluginId(pluginIdOverride || pluginId);
        const cas = casSnapshot();
        const casPayload = {
          expectedGeneration: cas.generation,
          expectedRevision: cas.revision,
          ...(confirmMigration || request.confirmMigration ? { confirmMigration: true } : {}),
        };

        const startCreatedAccount = async (
          mutationRes: {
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
          } | undefined,
        ) => {
          if (mutationRes?.execution?.status === 'failed') return undefined;
          const created = mutationRes?.runtime?.endpoints?.find(
            (ep) => ep.endpointId === request.id && !ep.removed && !ep.retiring,
          );
          if (!created?.desiredEnabled) {
            await mutateMilkyAccount(targetPluginId, 'start', {
              ...(created?.instanceId ? { instanceId: created.instanceId } : {}),
              id: request.id,
              expectedGeneration: mutationRes?.runtime?.generation ?? cas.generation,
              expectedRevision: mutationRes?.runtime?.revision ?? cas.revision,
            });
          }
          return created?.instanceId;
        };

        let nextSelectedKey = drawerForm.instanceId ?? request.id;

        if (request.action === 'add') {
          const addRes = await mutateMilkyAccount(targetPluginId, 'add', {
            id: request.id,
            values: request.values,
            ...casPayload,
          });
          try {
            const startedId = await startCreatedAccount(addRes);
            if (startedId) nextSelectedKey = startedId;
            setNotice({ tone: 'success', message: msg.noticeStarted.replace('{0}', request.id) });
          } catch (startErr) {
            setNotice({ tone: 'destructive', message: formatMilkyRpcError(startErr, locale) });
          }
        } else if (request.action === 'replace') {
          if (!drawerForm.instanceId) {
            throw new Error('Missing instanceId for endpoint-replace');
          }
          const prevAccount = rows.find(
            (item) => item.instanceId === drawerForm.instanceId || item.id === drawerForm.originalId,
          );
          const wasRunning = Boolean(prevAccount?.enabled || prevAccount?.started || prevAccount?.connected);
          const replaceRes = await mutateMilkyAccount(targetPluginId, 'replace', {
            instanceId: drawerForm.instanceId,
            id: request.id,
            values: request.values,
            ...casPayload,
          });
          const created = replaceRes?.runtime?.endpoints?.find(
            (ep) => ep.endpointId === request.id && !ep.removed && !ep.retiring,
          );
          if (created?.instanceId) nextSelectedKey = created.instanceId;
          if (wasRunning) {
            try {
              await startCreatedAccount(replaceRes);
              setNotice({ tone: 'success', message: msg.noticeReplaced.replace('{0}', request.id) });
            } catch (startErr) {
              setNotice({ tone: 'destructive', message: formatMilkyRpcError(startErr, locale) });
            }
          } else {
            setNotice({ tone: 'success', message: msg.noticeReplaced.replace('{0}', request.id) });
          }
        } else {
          if (!drawerForm.instanceId) {
            throw new Error('Missing instanceId for endpoint-update');
          }
          await mutateMilkyAccount(targetPluginId, 'update', {
            instanceId: drawerForm.instanceId,
            values: request.values,
            ...casPayload,
          });
          setNotice({ tone: 'success', message: msg.noticeUpdated.replace('{0}', request.id) });
        }

        setSelectedKey(nextSelectedKey);
        setDrawerOpen(false);
        await refreshAll(targetPluginId, { silent: true });
      } finally {
        if (mountedRef.current) setDrawerSubmitting(false);
      }
    };

    try {
      await execute(false);
    } catch (error) {
      if (isMigrationConflict(error) && canMigrate) {
        setMigrationPrompt({ run: () => execute(true) });
        return;
      }
      setDrawerError(formatMilkyRpcError(error, locale));
      if (error instanceof Error && error.name === 'MilkyRpcError') {
        const rpcErr = error as { readonly code?: string };
        if (rpcErr.code === 'conflict') {
          await refreshAll(undefined, { silent: true });
        }
      }
    }
  };

  const handleToggleStartStop = async (account: MilkyAccountRow, nextEnabled: boolean) => {
    if (!canManage || !account.instanceId) return;
    const action = nextEnabled ? 'start' : 'stop';
    const key = accountKey(account);
    setNotice(null);
    const execute = async (confirmMigration: boolean) => {
      setBusyKey(`${action}:${key}`);
      try {
        const targetPluginId = await resolveMilkyPluginId(pluginIdOverride || pluginId);
        const cas = casSnapshot();
        await mutateMilkyAccount(targetPluginId, action, {
          instanceId: account.instanceId,
          expectedGeneration: cas.generation,
          expectedRevision: cas.revision,
          ...(confirmMigration || runtime?.needsMigration ? { confirmMigration: true } : {}),
        });
        setNotice({
          tone: 'success',
          message: (nextEnabled ? msg.noticeStarted : msg.noticeStopped).replace('{0}', account.id),
        });
        await refreshAll(targetPluginId, { silent: true });
      } finally {
        if (mountedRef.current) setBusyKey(null);
      }
    };

    try {
      await execute(false);
    } catch (error) {
      if (isMigrationConflict(error) && canMigrate) {
        setMigrationPrompt({ run: () => execute(true) });
        return;
      }
      setNotice({ tone: 'destructive', message: formatMilkyRpcError(error, locale) });
      await refreshAll(undefined, { silent: true });
    }
  };

  const handleTestConnection = async (account: MilkyAccountRow) => {
    const key = accountKey(account);
    setProbeBusyKey(key);
    setNotice(null);
    try {
      const result = await testMilkyEndpoint(account.canonicalId || account.id);
      const reachable = Boolean(result.reachable);
      const connected = Boolean(result.connected);
      const ok = reachable || connected;
      const message = result.message || (ok ? msg.probePassedDefault : msg.probeFailedDefault);
      if (!mountedRef.current) return;
      setTestFeedback((prev) => ({
        ...prev,
        [key]: {
          accountKey: key,
          ok,
          reachable,
          connected,
          ...(typeof result.latencyMs === 'number' ? { latencyMs: result.latencyMs } : {}),
          ...(typeof result.phase === 'string' ? { phase: result.phase } : {}),
          ...(typeof result.transportState === 'string' ? { transportState: result.transportState } : {}),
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
          ok: false,
          reachable: false,
          connected: false,
          message: formatMilkyRpcError(error, locale),
          testedAt: Date.now(),
        },
      }));
    } finally {
      if (mountedRef.current) setProbeBusyKey(null);
    }
  };

  const handleRemoveConfirm = async () => {
    if (!removeTarget?.instanceId) return;
    const removedKey = accountKey(removeTarget);
    const execute = async (confirmMigration: boolean) => {
      const targetPluginId = await resolveMilkyPluginId(pluginIdOverride || pluginId);
      const cas = casSnapshot();
      await mutateMilkyAccount(targetPluginId, 'remove', {
        instanceId: removeTarget.instanceId,
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
        ...(confirmMigration || runtime?.needsMigration ? { confirmMigration: true } : {}),
      });
      setNotice({ tone: 'success', message: msg.noticeRemoved.replace('{0}', removeTarget.id) });
      setRemoveTarget(null);
      if (selectedKey === removedKey) setSelectedKey(null);
      await refreshAll(targetPluginId, { silent: true });
    };
    try {
      await execute(false);
    } catch (error) {
      if (isMigrationConflict(error) && canMigrate) {
        setRemoveTarget(null);
        setMigrationPrompt({ run: () => execute(true) });
        return;
      }
      throw error;
    }
  };

  const handleConfirmMigrationNow = async () => {
    const first = rows.find((item) => Boolean(item.instanceId));
    if (!first?.instanceId) return;
    const targetPluginId = await resolveMilkyPluginId(pluginIdOverride || pluginId);
    const cas = casSnapshot();
    await mutateMilkyAccount(targetPluginId, 'update', {
      instanceId: first.instanceId,
      values: {},
      expectedGeneration: cas.generation,
      expectedRevision: cas.revision,
      confirmMigration: true,
    });
    await refreshAll(targetPluginId, { silent: true });
  };

  const handleImportDrift = async (id: string) => {
    setNotice(null);
    const execute = async (confirmMigration: boolean) => {
      setBusyKey(`import:${id}`);
      try {
        const targetPluginId = await resolveMilkyPluginId(pluginIdOverride || pluginId);
        const cas = casSnapshot();
        await mutateMilkyAccount(targetPluginId, 'import', {
          id,
          start: false,
          expectedGeneration: cas.generation,
          expectedRevision: cas.revision,
          ...(confirmMigration || runtime?.needsMigration ? { confirmMigration: true } : {}),
        });
        setNotice({ tone: 'success', message: msg.driftImportSuccess.replace('{0}', id) });
        await refreshAll(targetPluginId, { silent: true });
      } finally {
        if (mountedRef.current) setBusyKey(null);
      }
    };

    try {
      await execute(false);
    } catch (error) {
      if (isMigrationConflict(error) && canMigrate) {
        setMigrationPrompt({ run: () => execute(true) });
        return;
      }
      setNotice({ tone: 'destructive', message: formatMilkyRpcError(error, locale) });
    }
  };

  const handleWriteback = async (ids: readonly string[]) => {
    if (!ids.length) return;
    setBusyKey('writeback');
    setNotice(null);
    try {
      const targetPluginId = await resolveMilkyPluginId(pluginIdOverride || pluginId);
      const res = await writebackMilkyConfig(targetPluginId, ids, runtime?.generation);
      setNotice({ tone: 'success', message: res.message || msg.driftWritebackSuccess });
      await refreshAll(targetPluginId, { silent: true });
    } catch (error) {
      setNotice({ tone: 'destructive', message: formatMilkyRpcError(error, locale) });
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const activeConnection: MilkyConnectionMode = selectedAccount?.connection ?? defaultMode;
  const activeBaseUrl = selectedAccount?.baseUrl || 'http://127.0.0.1:3000';
  const activePath = selectedAccount?.path || '/milky/event';
  const activeEventPreview = useMemo(
    () => buildMilkyEventPreview(activeConnection, activeBaseUrl, activePath),
    [activeConnection, activeBaseUrl, activePath],
  );
  const activeIsIngressCallback = activeConnection === 'webhook' || activeConnection === 'wss';

  const activeTokenPipeValue = selectedAccount
    ? selectedAccount.tokenState === 'env'
      ? `${msg.tokenPipeEnv} ${selectedAccount.rawTokenPreview}`
      : selectedAccount.tokenState === 'masked'
        ? msg.tokenPipeMasked
        : msg.tokenPipeEmpty
    : msg.tokenPipeMasked;

  const pipelineSteps = useMemo<readonly PipelineStep[]>(() => {
    const connected = Boolean(selectedAccount?.connected);
    const failed = Boolean(selectedAccount?.error);
    const starting = Boolean(selectedAccount?.started || selectedAccount?.enabled);

    const serverStatus: PipelineStepStatus = connected ? 'ready' : failed ? 'danger' : starting ? 'active' : 'idle';
    const transportStatus: PipelineStepStatus = connected ? 'active' : failed ? 'danger' : starting ? 'warning' : 'idle';
    const authStatus: PipelineStepStatus = selectedAccount
      ? (selectedAccount.tokenState === 'empty' ? 'warning' : connected ? 'ready' : 'active')
      : 'idle';
    const dispatchStatus: PipelineStepStatus = connected ? 'ready' : starting ? 'active' : 'idle';

    return [
      {
        id: 'server',
        icon: <IconServer />,
        title: msg.pipeServerTitle,
        subtitle: msg.pipeServerSub,
        value: activeBaseUrl,
        status: serverStatus,
      },
      {
        id: 'transport',
        icon: activeIsIngressCallback ? <IconWebhook /> : <IconRadio />,
        title: msg.pipeTransportTitle,
        subtitle: pipeTransportSubtitle(activeConnection, msg),
        value: activeEventPreview,
        status: transportStatus,
        action: (
          <Button
            type="button"
            variant="white"
            size="sm"
            onClick={() => void handleCopy(activeEventPreview, 'pipeline')}
            className="console-touch"
          >
            {copiedTarget === 'pipeline' ? <IconCheck /> : <IconCopy />}
            {copiedTarget === 'pipeline'
              ? msg.pipeCopied
              : activeIsIngressCallback
                ? msg.pipeCopyCallback
                : msg.pipeCopyEndpoint}
          </Button>
        ),
      },
      {
        id: 'auth',
        icon: <IconShield />,
        title: msg.pipeAuthTitle,
        subtitle: msg.pipeAuthSub,
        value: activeTokenPipeValue,
        status: authStatus,
      },
      {
        id: 'dispatch',
        icon: <IconMessage />,
        title: msg.pipeDispatchTitle,
        subtitle: msg.pipeDispatchSub,
        value: msg.pipeDispatchValue,
        status: dispatchStatus,
      },
    ];
  }, [
    activeBaseUrl,
    activeConnection,
    activeEventPreview,
    activeIsIngressCallback,
    activeTokenPipeValue,
    copiedTarget,
    handleCopy,
    msg,
    selectedAccount,
  ]);

  if (loading) {
    return <LoadingBlock label={msg.loadingLabel} lines={4} />;
  }

  const selectedKeyResolved = selectedAccount ? accountKey(selectedAccount) : '';
  const selectedToggleBusy = Boolean(
    selectedKeyResolved
    && (busyKey === `start:${selectedKeyResolved}` || busyKey === `stop:${selectedKeyResolved}`),
  );
  const selectedProbeBusy = Boolean(selectedKeyResolved && probeBusyKey === selectedKeyResolved);
  const selectedFeedback = selectedKeyResolved ? testFeedback[selectedKeyResolved] : undefined;

  const selectedTokenLabel = selectedAccount
    ? selectedAccount.tokenState === 'env'
      ? `${msg.tokenEnv} (${selectedAccount.rawTokenPreview})`
      : selectedAccount.tokenState === 'masked'
        ? msg.tokenConfigured
        : msg.tokenUnset
    : msg.tokenUnset;

  const selectedPrefixText = selectedAccount
    ? selectedAccount.hasCommandPrefixOverride
      ? selectedAccount.commandPrefix || msg.prefixDisabled
      : status.extra?.defaultCommandPrefix
        ? String(status.extra.defaultCommandPrefix)
        : msg.prefixInherited
    : msg.prefixInherited;

  const selectedStatsText = selectedAccount?.messageStats
    ? `↑ ${selectedAccount.messageStats.sent} · ↓ ${selectedAccount.messageStats.received}`
    : '—';

  const selectedEventPreview = selectedAccount
    ? buildMilkyEventPreview(selectedAccount.connection, selectedAccount.baseUrl, selectedAccount.path)
    : '';
  const showReconnect = selectedAccount
    ? selectedAccount.connection === 'ws' || selectedAccount.connection === 'sse'
    : false;
  const showHeartbeat = selectedAccount
    ? selectedAccount.connection === 'ws' || selectedAccount.connection === 'wss'
    : false;

  const stageKvItems: KeyValueItem[] = selectedAccount
    ? [
        {
          key: 'baseUrl',
          label: msg.fieldBaseUrl,
          value: <CodeText className="break-all">{selectedAccount.baseUrl || '—'}</CodeText>,
        },
        {
          key: 'transport',
          label: msg.fieldTransport,
          value: modeFullLabel(selectedAccount.connection, msg),
        },
        {
          key: 'eventUrl',
          label: msg.fieldEventUrl,
          value: (
            <ContentStack direction="row" gap="tight" align="center" wrap>
              <CodeText className="break-all">{selectedEventPreview}</CodeText>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleCopy(selectedEventPreview, 'stage')}
                className="console-touch"
              >
                {copiedTarget === 'stage' ? <IconCheck /> : <IconCopy />}
                {copiedTarget === 'stage' ? msg.pipeCopied : msg.copyUrl}
              </Button>
            </ContentStack>
          ),
        },
        ...(selectedAccount.identityLabel
          ? [
              {
                key: 'identity',
                label: msg.fieldIdentity,
                value: <CodeText>{selectedAccount.identityLabel}</CodeText>,
              },
            ]
          : []),
        {
          key: 'token',
          label: msg.fieldTokenState,
          value: (
            <Badge variant={selectedAccount.tokenState === 'empty' ? 'warning' : 'success'}>
              {selectedTokenLabel}
            </Badge>
          ),
        },
        {
          key: 'prefix',
          label: msg.fieldPrefix,
          value: <CodeText>{selectedPrefixText}</CodeText>,
          muted: !selectedAccount.hasCommandPrefixOverride && !status.extra?.defaultCommandPrefix,
        },
        ...(showReconnect
          ? [
              {
                key: 'reconnect',
                label: msg.fieldReconnect,
                value: <CodeText>{`${selectedAccount.reconnectInterval || defaultReconnect} ms`}</CodeText>,
              },
            ]
          : []),
        ...(showHeartbeat
          ? [
              {
                key: 'heartbeat',
                label: msg.fieldHeartbeat,
                value: <CodeText>{`${selectedAccount.heartbeatInterval || defaultHeartbeat} ms`}</CodeText>,
              },
            ]
          : []),
        {
          key: 'traffic',
          label: msg.fieldTraffic,
          value: <span className="tabular-nums">{selectedStatsText}</span>,
        },
        ...(selectedAccount.transportLabel || selectedAccount.transportState
          ? [
              {
                key: 'transportState',
                label: msg.fieldTransportState,
                value: selectedAccount.transportLabel ?? selectedAccount.transportState,
              },
            ]
          : []),
      ]
    : [];

  const capabilityCards = [
    { id: 'transport', title: msg.capTransportTitle, code: msg.capTransportCode, badge: msg.capBadgeSupported, variant: 'success' as const },
    { id: 'quote', title: msg.capQuoteTitle, code: msg.capQuoteCode, badge: msg.capBadgeSupported, variant: 'success' as const },
    { id: 'recall', title: msg.capRecallTitle, code: msg.capRecallCode, badge: msg.capBadgeSupported, variant: 'success' as const },
    { id: 'standing', title: msg.capStandingTitle, code: msg.capStandingCode, badge: msg.capBadgeStanding, variant: 'info' as const },
    { id: 'media', title: msg.capMediaTitle, code: msg.capMediaCode, badge: msg.capBadgeMedia, variant: 'info' as const },
    { id: 'directory', title: msg.capDirectoryTitle, code: msg.capDirectoryCode, badge: msg.capBadgeSupported, variant: 'success' as const },
  ] as const;

  const sampleApiUrl = buildMilkyApiPreview(activeBaseUrl);
  const sampleEventUrl = buildMilkyEventPreview(previewMode, activeBaseUrl, '/milky/event');

  return (
    <ContentStack gap="section">
      <WorkbenchHero
        tone="cyan"
        icon={<IconMilky />}
        title={msg.heroTitle}
        subtitle={msg.heroSubtitle}
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">Milky v1</Badge>
            <Badge variant="secondary">{`${modeShortLabel(defaultMode, msg)} · ${msg.fieldPrefix} ${defaultPrefix}`}</Badge>
            {!canManage && rows.length > 0 ? <Badge variant="warning">{msg.heroReadOnlyBadge}</Badge> : null}
          </>
        )}
        actions={(
          <>
            <Button
              type="button"
              variant="white"
              size="sm"
              loading={refreshing}
              onClick={() => void refreshAll()}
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
                {msg.heroConnectButton}
              </Button>
            ) : null}
          </>
        )}
        metrics={[
          {
            label: msg.metricOnline,
            value: stats.online,
            hint: `${msg.metricTotalPrefix} ${rows.length} ${msg.metricTotalSuffix}`.trim(),
            tone: stats.online > 0 ? 'success' : 'default',
          },
          {
            label: msg.metricClient,
            value: stats.ws + stats.sse,
            hint: `WS ${stats.ws} · SSE ${stats.sse}`,
            tone: stats.ws + stats.sse > 0 ? 'primary' : 'default',
          },
          {
            label: msg.metricIngress,
            value: stats.webhook + stats.wss,
            hint: `Hook ${stats.webhook} · WSS ${stats.wss}`,
            tone: stats.webhook + stats.wss > 0 ? 'primary' : 'default',
          },
          {
            label: msg.metricAlerts,
            value: stats.failed,
            hint: `${msg.metricDefaultPrefix} ${defaultMode.toUpperCase()}`,
            tone: stats.failed > 0 ? 'danger' : 'default',
          },
        ]}
      />

      {pageError ? <ErrorAlert error={pageError} onRetry={() => void refreshAll()} /> : null}

      {notice ? (
        <Alert variant={notice.tone} role={notice.tone === 'destructive' ? 'alert' : undefined}>
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      ) : null}

      {!canManage && rows.length > 0 ? (
        <Alert>
          <AlertDescription>{msg.readOnlyNotice}</AlertDescription>
        </Alert>
      ) : null}

      {runtime?.needsMigration ? (
        <Banner
          tone="warn"
          action={
            canMigrate ? (
              <Button
                type="button"
                variant="white"
                size="sm"
                onClick={() => setMigrationPrompt({ run: handleConfirmMigrationNow })}
                className="console-touch"
              >
                {msg.migrationConfirmBtn}
              </Button>
            ) : undefined
          }
        >
          {msg.migrationBanner}
        </Banner>
      ) : null}

      {driftEntries.length > 0 && canManage ? (
        <Banner
          tone="warn"
          action={
            drift.canWriteback && rows.length > 0 ? (
              <Button
                type="button"
                variant="white"
                size="sm"
                loading={busyKey === 'writeback'}
                onClick={() => void handleWriteback(rows.map((item) => item.id))}
                className="console-touch"
              >
                <IconUpload />
                {msg.driftWritebackBtn}
              </Button>
            ) : undefined
          }
        >
          {msg.driftBannerText}
        </Banner>
      ) : null}

      <PipelineFlow
        title={msg.pipelineTitle}
        description={
          selectedAccount
            ? `${selectedAccount.id} · ${modeFullLabel(activeConnection, msg)}${selectedAccount.identityLabel ? ` · ${selectedAccount.identityLabel}` : ''}`
            : msg.pipelineDefaultDesc
        }
        actions={(
          <Badge variant={selectedAccount?.connected ? 'success' : 'secondary'}>
            {`${modeShortLabel(activeConnection, msg)} · ${selectedAccount?.connected ? msg.pipelineStatusLive : msg.pipelineStatusStandby}`}
          </Badge>
        )}
        steps={pipelineSteps}
      />

      <MasterDetailWorkbench
        railWidth="default"
        railHeader={(
          <ContentStack direction="row" align="center" justify="between">
            <span className="text-md font-medium text-foreground">{msg.railHeading}</span>
            <Badge variant="neutral">
              <span className="tabular-nums">{rows.length}</span>
            </Badge>
          </ContentStack>
        )}
        rail={
          rows.length === 0 ? (
            <EmptyState
              compact
              illustration="generic"
              title={msg.railEmptyTitle}
              description={msg.railEmptyDesc}
            />
          ) : (
            <div className="flex flex-col gap-1">
              {rows.map((account) => {
                const key = accountKey(account);
                const busy = busyKey === `start:${key}` || busyKey === `stop:${key}`;
                const isSelected = selectedKeyResolved === key;
                const hostLabel = formatHostLabel(account.baseUrl, '');
                const subtitleText = account.identityLabel
                  ? (hostLabel ? `${account.identityLabel} · ${hostLabel}` : account.identityLabel)
                  : (hostLabel || msg.railIdentityUnset);

                return (
                  <BotRailItem
                    key={key}
                    icon={<IconMilky />}
                    title={account.id}
                    subtitle={subtitleText}
                    status={{
                      tone: railStatusTone(account),
                      pulse: railStatusPulse(account),
                      label: accountStatusLabel(account, msg),
                    }}
                    badge={<Badge variant="neutral">{modeShortLabel(account.connection, msg)}</Badge>}
                    actions={
                      canManage && account.instanceId ? (
                        <Switch
                          checked={account.enabled}
                          disabled={busy}
                          aria-label={msg.railSwitchAria.replace('{id}', account.id)}
                          onCheckedChange={(checked) => void handleToggleStartStop(account, checked)}
                        />
                      ) : (
                        <Badge variant="outline">{msg.readOnlyTag}</Badge>
                      )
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
                  <>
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
                            <Badge variant="info">{modeShortLabel(selectedAccount.connection, msg)}</Badge>
                            {selectedAccount.identityLabel ? (
                              <Badge variant="outline">{selectedAccount.identityLabel}</Badge>
                            ) : null}
                          </ContentStack>

                          <ContentStack direction="row" gap="tight" align="center" wrap>
                            {canManage && selectedAccount.instanceId ? (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                loading={selectedToggleBusy}
                                disabled={selectedToggleBusy}
                                onClick={() => void handleToggleStartStop(selectedAccount, !selectedAccount.enabled)}
                                className="console-touch"
                              >
                                {selectedAccount.enabled ? <IconSquare /> : <IconPlay />}
                                {selectedAccount.enabled ? msg.actionStop : msg.actionStart}
                              </Button>
                            ) : null}

                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              loading={selectedProbeBusy}
                              disabled={selectedProbeBusy}
                              onClick={() => void handleTestConnection(selectedAccount)}
                              className="console-touch"
                            >
                              <IconActivity />
                              {msg.actionTest}
                            </Button>

                            <Button asChild variant="white" size="sm">
                              <a
                                href={selectedAccount.chatUrl}
                                onClick={(event) => handleScopeLinkClick(selectedAccount.chatUrl, event)}
                                className="console-touch"
                              >
                                <IconMessage />
                                {msg.actionOpenChat}
                              </a>
                            </Button>

                            {canUpdate && selectedAccount.instanceId ? (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={selectedToggleBusy}
                                onClick={() => openEditDrawer(selectedAccount)}
                                className="console-touch"
                              >
                                <IconPencil />
                                {msg.actionEdit}
                              </Button>
                            ) : null}

                            {canRemove && selectedAccount.instanceId ? (
                              <Button
                                type="button"
                                variant="destructive-outline"
                                size="sm"
                                disabled={selectedToggleBusy}
                                onClick={() => setRemoveTarget(selectedAccount)}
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
                                  <span>{selectedFeedback.ok ? msg.probeResultPass : msg.probeResultFail}</span>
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

                          {selectedAccount.error ? (
                            <Alert variant="destructive" role="alert">
                              <AlertDescription>{selectedAccount.error}</AlertDescription>
                            </Alert>
                          ) : null}

                          <KeyValueList items={stageKvItems} columns={2} />
                        </ContentStack>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader>
                        <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                          <CardTitle>{msg.capTitle}</CardTitle>
                          <Badge variant="info">
                            <span className="tabular-nums">{`${capabilityCards.length} / ${capabilityCards.length}`}</span>
                          </Badge>
                        </ContentStack>
                      </CardHeader>

                      <CardContent>
                        <Grid min="15rem">
                          {capabilityCards.map((cap) => (
                            <div
                              key={cap.id}
                              className="rounded-sub bg-sunken p-3 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0 flex flex-col gap-1">
                                <span className="text-sm font-medium text-foreground truncate">{cap.title}</span>
                                <CodeText className="text-xs truncate">{cap.code}</CodeText>
                              </div>
                              <Badge variant={cap.variant}>{cap.badge}</Badge>
                            </div>
                          ))}
                        </Grid>
                      </CardContent>
                    </Card>
                  </>
                ) : (
                  <Card>
                    <CardContent className="py-8">
                      <EmptyState
                        illustration="generic"
                        title={msg.emptyTitle}
                        description={msg.emptyDesc}
                        action={
                          canAdd ? (
                            <Button
                              type="button"
                              variant="primary"
                              onClick={openAddDrawer}
                              className="console-touch"
                            >
                              <IconPlus />
                              {msg.emptyAddBtn}
                            </Button>
                          ) : undefined
                        }
                      />
                    </CardContent>
                  </Card>
                )}
              </ContentStack>
            </TabsContent>

            <TabsContent value="guide">
              <ContentStack gap="stack">
                <Card>
                  <CardHeader>
                    <CardTitle>{msg.guideTitle}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <Grid min="15rem">
                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-md font-medium text-foreground">{msg.guideWsTitle}</span>
                          <Badge tone={1}>ws</Badge>
                        </div>
                        <span className="text-sm text-muted-foreground">{msg.guideWsDesc}</span>
                        <CodeText>ws://127.0.0.1:3000/event</CodeText>
                      </div>

                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-md font-medium text-foreground">{msg.guideSseTitle}</span>
                          <Badge tone={2}>sse</Badge>
                        </div>
                        <span className="text-sm text-muted-foreground">{msg.guideSseDesc}</span>
                        <CodeText>GET /event</CodeText>
                      </div>

                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-md font-medium text-foreground">{msg.guideWebhookTitle}</span>
                          <Badge tone={3}>webhook</Badge>
                        </div>
                        <span className="text-sm text-muted-foreground">{msg.guideWebhookDesc}</span>
                        <CodeText>POST /milky/event</CodeText>
                      </div>

                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-md font-medium text-foreground">{msg.guideWssTitle}</span>
                          <Badge tone={4}>wss</Badge>
                        </div>
                        <span className="text-sm text-muted-foreground">{msg.guideWssDesc}</span>
                        <CodeText>WS /milky/event</CodeText>
                      </div>
                    </Grid>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>{msg.guidePreviewTitle}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="stack">
                      <ContentStack direction="row" gap="tight" align="center" wrap>
                        <span className="text-label font-medium text-muted-foreground">{msg.guideModePreviewLabel}</span>
                        {MILKY_CONNECTION_MODES.map((mode) => (
                          <Chip
                            key={mode}
                            tone={mode === 'ws' ? 1 : mode === 'sse' ? 2 : mode === 'webhook' ? 3 : 4}
                            pressed={previewMode === mode}
                            onPressedChange={() => setPreviewMode(mode)}
                            className="console-touch"
                          >
                            {mode.toUpperCase()}
                          </Chip>
                        ))}
                      </ContentStack>

                      <KeyValueList
                        columns={1}
                        items={[
                          {
                            key: 'api',
                            label: msg.guideApiLabel,
                            value: <CodeText className="break-all">{`POST ${sampleApiUrl}`}</CodeText>,
                          },
                          {
                            key: 'event',
                            label: msg.guideEventLabel,
                            value: (
                              <ContentStack direction="row" gap="tight" align="center" wrap>
                                <CodeText className="break-all">{sampleEventUrl}</CodeText>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => void handleCopy(sampleEventUrl, 'guide')}
                                  className="console-touch"
                                >
                                  {copiedTarget === 'guide' ? <IconCheck /> : <IconCopy />}
                                  {copiedTarget === 'guide' ? msg.pipeCopied : msg.copyUrl}
                                </Button>
                              </ContentStack>
                            ),
                          },
                          {
                            key: 'auth',
                            label: msg.guideAuthRuleLabel,
                            value: <span className="text-sm text-muted-foreground">{msg.guideAuthRuleDesc}</span>,
                          },
                        ]}
                      />
                    </ContentStack>
                  </CardContent>
                  <CardFooter>
                    <Button asChild variant="secondary" size="sm">
                      <a href={docsUrl} target="_blank" rel="noopener noreferrer" className="console-touch">
                        <IconExternalLink />
                        {msg.guideDocsLink}
                      </a>
                    </Button>
                  </CardFooter>
                </Card>

                <Card>
                  <CardHeader>
                    <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                      <CardTitle>{msg.driftTitle}</CardTitle>
                      <Badge variant={driftEntries.length > 0 ? 'warning' : 'success'}>
                        {driftEntries.length > 0 ? `${driftEntries.length}` : msg.driftInSync}
                      </Badge>
                    </ContentStack>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="stack">
                      <p className="text-sm text-muted-foreground">
                        {driftEntries.length > 0 ? msg.driftDescDiverged : msg.driftDescInSync}
                      </p>
                      {driftEntries.map((entry) => {
                        const kindLabel = entry.kind === 'config_only'
                          ? msg.driftKindConfigOnly
                          : entry.kind === 'changed'
                            ? msg.driftKindChanged
                            : msg.driftKindSnapshotOnly;
                        const kindVariant = entry.kind === 'changed'
                          ? 'warning'
                          : entry.kind === 'config_only'
                            ? 'info'
                            : 'secondary';
                        const changedKeys = Array.isArray(entry.fields)
                          ? entry.fields.map((item: { readonly path: string }) => item.path).join(', ')
                          : '';
                        return (
                          <div
                            key={entry.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-sub bg-sunken p-3"
                          >
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <CodeText>{entry.id}</CodeText>
                              <Badge variant={kindVariant}>{kindLabel}</Badge>
                              {changedKeys ? <CodeText>{changedKeys}</CodeText> : null}
                            </div>
                            {drift.canImport && (entry.kind === 'config_only' || entry.kind === 'changed') ? (
                              <Button
                                type="button"
                                variant="white"
                                size="sm"
                                loading={busyKey === `import:${entry.id}`}
                                onClick={() => void handleImportDrift(entry.id)}
                                className="console-touch"
                              >
                                <IconDownload />
                                {msg.driftImportBtn}
                              </Button>
                            ) : null}
                          </div>
                        );
                      })}
                    </ContentStack>
                  </CardContent>
                  {drift.canWriteback && canManage && rows.length > 0 ? (
                    <CardFooter>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={busyKey === 'writeback'}
                        onClick={() => void handleWriteback(rows.map((item) => item.id))}
                        className="console-touch"
                      >
                        <IconUpload />
                        {msg.driftWritebackBtn}
                      </Button>
                    </CardFooter>
                  ) : null}
                </Card>
              </ContentStack>
            </TabsContent>
          </Tabs>
        )}
      />

      <WorkbenchDrawer
        open={drawerOpen}
        onOpenChange={(open) => {
          if (!open && !drawerSubmitting) setDrawerOpen(false);
        }}
        size="wide"
        title={drawerForm.mode === 'add' ? msg.drawerAddTitle : msg.drawerEditTitle}
        description={drawerForm.mode === 'add' ? msg.drawerAddDesc : msg.drawerEditDesc}
      >
        <MilkyAccountForm
          initialForm={drawerForm}
          submitting={drawerSubmitting}
          submitError={drawerError}
          requiresMigrationConfirm={Boolean(runtime?.needsMigration)}
          localeOverride={locale}
          onCancel={() => setDrawerOpen(false)}
          onSubmit={handleDrawerSubmit}
        />
      </WorkbenchDrawer>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null);
        }}
        title={msg.deleteTitle}
        description={msg.deleteDesc.replace('{id}', removeTarget?.id ?? '')}
        confirmLabel={msg.deleteConfirm}
        cancelLabel={msg.formCancel}
        variant="destructive"
        confirmText={removeTarget?.id}
        onConfirm={handleRemoveConfirm}
      />

      <ConfirmDialog
        open={Boolean(migrationPrompt)}
        onOpenChange={(open) => {
          if (!open) setMigrationPrompt(null);
        }}
        title={msg.migrationDialogTitle}
        description={msg.migrationDialogDesc}
        confirmLabel={msg.migrationDialogConfirm}
        cancelLabel={msg.formCancel}
        onConfirm={async () => {
          if (migrationPrompt) {
            await migrationPrompt.run();
          }
        }}
      />
    </ContentStack>
  );
}
