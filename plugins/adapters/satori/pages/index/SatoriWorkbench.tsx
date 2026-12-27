import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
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
  Grid,
  KeyValueList,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  WorkbenchDrawer,
  type ConsoleStatus,
  type KeyValueItem,
} from '@zhin.js/ui';
import {
  AdapterAccountCard,
  AdapterEmptyGuide,
  AdapterWorkbenchShell,
  useCurrentLocale,
  type AdapterAccountCardState,
  type AdapterAccountMenuItem,
  type AdapterAccountMetric,
  type AdapterWorkbenchAlert,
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
  IconPencil,
  IconPlay,
  IconSatori,
  IconSquare,
  IconTrash,
  IconUpload,
} from './icons.js';
import { SATORI_WORKBENCH_MESSAGES, type SatoriWorkbenchMessageSet } from './messages.js';
import { SatoriAccountForm } from './SatoriAccountForm.js';
import {
  SATORI_PLATFORM_PRESETS,
  buildSatoriAccountRows,
  buildSatoriApiPreview,
  buildSatoriWebhookPreview,
  buildSatoriWsPreview,
  copyTextToClipboard,
  createEditSatoriForm,
  createEmptySatoriForm,
  defaultSatoriHeartbeat,
  fetchSatoriDrift,
  fetchSatoriEndpoints,
  fetchSatoriStatus,
  formatSatoriRpcError,
  isMigrationConflict,
  mutateSatoriAccount,
  normalizeSatoriDrift,
  normalizeSatoriEndpoints,
  normalizeSatoriStatus,
  resolveSatoriPluginId,
  testSatoriEndpoint,
  writebackSatoriConfig,
} from './rpc.js';
import type {
  SatoriAccountFormState,
  SatoriAccountRow,
  SatoriBannerNotice,
  SatoriDriftView,
  SatoriStatusView,
  SatoriTestFeedback,
  SatoriWorkbenchProps,
} from './types.js';

function accountKey(account: Pick<SatoriAccountRow, 'id' | 'instanceId'>): string {
  return account.instanceId ?? account.id;
}

function accountConsoleStatus(account: SatoriAccountRow): ConsoleStatus {
  if (account.error) return 'danger';
  if (account.connected) return 'ok';
  if (account.started || account.enabled) return 'progress';
  return 'neutral';
}

function accountCardState(account: SatoriAccountRow): AdapterAccountCardState {
  if (account.error) return 'error';
  if (account.connected) return 'online';
  if (account.started || account.enabled) return 'connecting';
  return 'stopped';
}

function accountStatusLabel(account: SatoriAccountRow, msg: SatoriWorkbenchMessageSet): string {
  if (account.error) return msg.statusError;
  if (account.connected) return msg.statusOnline;
  if (account.nextRetryAt) return msg.statusRetrying;
  if (account.started || account.enabled) return msg.statusConnecting;
  return msg.statusStopped;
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

const POLL_INTERVAL_MS = 8_000;

export function SatoriWorkbench({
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
}: SatoriWorkbenchProps = {}) {
  const detectedLocale = useCurrentLocale();
  const locale = (localeOverride ?? initialLocale ?? detectedLocale) === 'en' ? 'en' : 'zh-CN';
  const msg = SATORI_WORKBENCH_MESSAGES[locale];

  const hasInitialSnapshot = initialStatus !== undefined
    || initialEndpoints !== undefined
    || initialDrift !== undefined;

  const [pluginId, setPluginId] = useState<string>(pluginIdOverride || initialPluginId || 'root/satori');
  const [status, setStatus] = useState<SatoriStatusView>(() => normalizeSatoriStatus(initialStatus));
  const [endpoints, setEndpoints] = useState<readonly ConsoleEndpointSummary[]>(() =>
    normalizeSatoriEndpoints(initialEndpoints),
  );
  const [drift, setDrift] = useState<SatoriDriftView>(() => normalizeSatoriDrift(initialDrift));
  const [loading, setLoading] = useState<boolean>(!hasInitialSnapshot);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [notice, setNotice] = useState<SatoriBannerNotice | null>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(initialSelectedKey ?? null);
  const [stageTab, setStageTab] = useState<'runtime' | 'guide'>(initialStageTab ?? 'runtime');
  const [samplePath, setSamplePath] = useState<string>('/satori/webhook');
  const [copiedTarget, setCopiedTarget] = useState<'pipeline' | 'stage' | 'guide' | null>(null);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [probeBusyKey, setProbeBusyKey] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<Readonly<Record<string, SatoriTestFeedback>>>(
    () => initialTestFeedback ?? {},
  );

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerForm, setDrawerForm] = useState<SatoriAccountFormState>(() =>
    createEmptySatoriForm(normalizeSatoriStatus(initialStatus)),
  );
  const [drawerSubmitting, setDrawerSubmitting] = useState<boolean>(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [removeTarget, setRemoveTarget] = useState<SatoriAccountRow | null>(null);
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
        const targetPluginId = await resolveSatoriPluginId(explicitPluginId || pluginIdOverride || pluginId);
        const [nextStatus, nextEndpoints, nextDrift] = await Promise.all([
          fetchSatoriStatus(targetPluginId),
          fetchSatoriEndpoints().catch(() => [] as ConsoleEndpointSummary[]),
          fetchSatoriDrift(targetPluginId).catch(() => ({} as SatoriDriftView)),
        ]);
        if (!mountedRef.current) return;
        setPluginId(targetPluginId);
        setStatus(normalizeSatoriStatus(nextStatus));
        setEndpoints(normalizeSatoriEndpoints(nextEndpoints));
        setDrift(normalizeSatoriDrift(nextDrift));
        setPageError(null);
      } catch (error) {
        if (!mountedRef.current) return;
        setPageError(formatSatoriRpcError(error, locale));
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

  // Connections come up (and drop) on their own; keep the cards current without a click.
  useEffect(() => {
    if (hasInitialSnapshot) return;
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) void refreshAll(undefined, { silent: true });
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [hasInitialSnapshot, refreshAll]);

  const rows = useMemo(
    () => buildSatoriAccountRows(status, endpoints, drift),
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
  const docsUrl = status.docsUrl || 'https://zhin.js.org/adapters/satori';

  const stats = useMemo(() => {
    let online = 0;
    let ws = 0;
    let webhook = 0;
    let failed = 0;
    let starting = 0;
    const platformSet = new Set<string>();
    for (const item of rows) {
      if (item.connection === 'webhook') webhook += 1;
      else ws += 1;
      if (item.platform) platformSet.add(item.platform);
      if (item.connected) online += 1;
      else if (item.error) failed += 1;
      else if (item.started || item.enabled) starting += 1;
    }
    return {
      online,
      ws,
      webhook,
      failed,
      starting,
      platforms: platformSet.size,
    };
  }, [rows]);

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
    setDrawerForm(createEmptySatoriForm(status));
    setDrawerOpen(true);
  }, [status]);

  const openEditDrawer = useCallback(
    (account: SatoriAccountRow) => {
      setDrawerError(null);
      setDrawerForm(createEditSatoriForm(account, status));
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
        const targetPluginId = await resolveSatoriPluginId(pluginIdOverride || pluginId);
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
            await mutateSatoriAccount(targetPluginId, 'start', {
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
          const addRes = await mutateSatoriAccount(targetPluginId, 'add', {
            id: request.id,
            values: request.values,
            ...casPayload,
          });
          try {
            const startedId = await startCreatedAccount(addRes);
            if (startedId) nextSelectedKey = startedId;
            setNotice({ tone: 'success', message: msg.noticeStarted.replace('{0}', request.id) });
          } catch (startErr) {
            setNotice({ tone: 'destructive', message: formatSatoriRpcError(startErr, locale) });
          }
        } else if (request.action === 'replace') {
          if (!drawerForm.instanceId) {
            throw new Error('Missing instanceId for endpoint-replace');
          }
          const prevAccount = rows.find(
            (item) => item.instanceId === drawerForm.instanceId || item.id === drawerForm.originalId,
          );
          const wasRunning = Boolean(prevAccount?.enabled || prevAccount?.started || prevAccount?.connected);
          const replaceRes = await mutateSatoriAccount(targetPluginId, 'replace', {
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
              setNotice({ tone: 'destructive', message: formatSatoriRpcError(startErr, locale) });
            }
          } else {
            setNotice({ tone: 'success', message: msg.noticeReplaced.replace('{0}', request.id) });
          }
        } else {
          if (!drawerForm.instanceId) {
            throw new Error('Missing instanceId for endpoint-update');
          }
          await mutateSatoriAccount(targetPluginId, 'update', {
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
      setDrawerError(formatSatoriRpcError(error, locale));
      if (error instanceof Error && error.name === 'SatoriRpcError') {
        const rpcErr = error as { readonly code?: string };
        if (rpcErr.code === 'conflict') {
          await refreshAll(undefined, { silent: true });
        }
      }
    }
  };

  const handleToggleStartStop = async (account: SatoriAccountRow, nextEnabled: boolean) => {
    if (!canManage || !account.instanceId) return;
    const action = nextEnabled ? 'start' : 'stop';
    const key = accountKey(account);
    setNotice(null);
    const execute = async (confirmMigration: boolean) => {
      setBusyKey(`${action}:${key}`);
      try {
        const targetPluginId = await resolveSatoriPluginId(pluginIdOverride || pluginId);
        const cas = casSnapshot();
        await mutateSatoriAccount(targetPluginId, action, {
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
      setNotice({ tone: 'destructive', message: formatSatoriRpcError(error, locale) });
      await refreshAll(undefined, { silent: true });
    }
  };

  const handleTestConnection = async (account: SatoriAccountRow) => {
    const key = accountKey(account);
    setProbeBusyKey(key);
    setNotice(null);
    try {
      const result = await testSatoriEndpoint(account.canonicalId || account.id);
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
          message: formatSatoriRpcError(error, locale),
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
      const targetPluginId = await resolveSatoriPluginId(pluginIdOverride || pluginId);
      const cas = casSnapshot();
      await mutateSatoriAccount(targetPluginId, 'remove', {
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
    const targetPluginId = await resolveSatoriPluginId(pluginIdOverride || pluginId);
    const cas = casSnapshot();
    await mutateSatoriAccount(targetPluginId, 'update', {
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
        const targetPluginId = await resolveSatoriPluginId(pluginIdOverride || pluginId);
        const cas = casSnapshot();
        await mutateSatoriAccount(targetPluginId, 'import', {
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
      setNotice({ tone: 'destructive', message: formatSatoriRpcError(error, locale) });
    }
  };

  const handleWriteback = async (ids: readonly string[]) => {
    if (!ids.length) return;
    setBusyKey('writeback');
    setNotice(null);
    try {
      const targetPluginId = await resolveSatoriPluginId(pluginIdOverride || pluginId);
      const res = await writebackSatoriConfig(targetPluginId, ids, runtime?.generation);
      setNotice({ tone: 'success', message: res.message || msg.driftWritebackSuccess });
      await refreshAll(targetPluginId, { silent: true });
    } catch (error) {
      setNotice({ tone: 'destructive', message: formatSatoriRpcError(error, locale) });
    } finally {
      if (mountedRef.current) setBusyKey(null);
    }
  };

  const activeBaseUrl = selectedAccount?.baseUrl || 'http://127.0.0.1:5140';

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

  const selectedWebhookPreview = selectedAccount
    ? buildSatoriWebhookPreview(selectedAccount.path || '/satori/webhook')
    : '';

  const stageKvItems: KeyValueItem[] = selectedAccount
    ? [
        {
          key: 'platform',
          label: msg.fieldPlatform,
          value: <Badge variant="outline">{selectedAccount.platform || '—'}</Badge>,
        },
        {
          key: 'userId',
          label: msg.fieldUserId,
          value: <CodeText>{selectedAccount.userId || '—'}</CodeText>,
        },
        {
          key: 'baseUrl',
          label: msg.fieldBaseUrl,
          value: <CodeText className="break-all">{selectedAccount.baseUrl || '—'}</CodeText>,
        },
        {
          key: 'transport',
          label: msg.fieldTransport,
          value: selectedAccount.connection === 'webhook' ? msg.modeWebhookFull : msg.modeWsFull,
        },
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
        ...(selectedAccount.connection === 'ws'
          ? [
              {
                key: 'heartbeat',
                label: msg.fieldHeartbeat,
                value: <CodeText>{`${selectedAccount.heartbeatInterval || defaultSatoriHeartbeat(status)} ms`}</CodeText>,
              },
            ]
          : [
              {
                key: 'webhookPreview',
                label: msg.fieldWebhookPreview,
                value: (
                  <ContentStack direction="row" gap="tight" align="center" wrap>
                    <CodeText className="break-all">{selectedWebhookPreview}</CodeText>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleCopy(selectedWebhookPreview, 'stage')}
                      className="console-touch"
                    >
                      {copiedTarget === 'stage' ? <IconCheck /> : <IconCopy />}
                      {copiedTarget === 'stage' ? msg.pipeCopied : msg.copyUrl}
                    </Button>
                  </ContentStack>
                ),
              },
            ]),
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
    { id: 'login', title: msg.capLoginFilterTitle, code: msg.capLoginFilterCode, badge: msg.capBadgeSupported, variant: 'success' as const },
    { id: 'recall', title: msg.capRecallTitle, code: msg.capRecallCode, badge: msg.capBadgeSupported, variant: 'success' as const },
    { id: 'reaction', title: msg.capReactionTitle, code: msg.capReactionCode, badge: msg.capBadgeSupported, variant: 'success' as const },
    { id: 'media', title: msg.capMediaTitle, code: msg.capMediaCode, badge: msg.capBadgeMedia, variant: 'info' as const },
    { id: 'referrer', title: msg.capReferrerTitle, code: msg.capReferrerCode, badge: msg.capBadgeContext, variant: 'info' as const },
    { id: 'directory', title: msg.capDirectoryTitle, code: msg.capDirectoryCode, badge: msg.capBadgeSupported, variant: 'success' as const },
  ] as const;

  const sampleApiUrl = buildSatoriApiPreview(activeBaseUrl);
  const sampleWsUrl = buildSatoriWsPreview(activeBaseUrl);
  const sampleWebhookUrl = buildSatoriWebhookPreview(samplePath);

  const statusSummary = rows.length > 0
    ? stats.failed > 0
      ? `${stats.online} / ${rows.length} ${msg.statusOnline} · ${stats.failed} ${msg.statusError}`
      : `${stats.online} / ${rows.length} ${msg.statusOnline}`
    : msg.railEmptyTitle;

  const topAlert: AdapterWorkbenchAlert | null = pageError
    ? {
        tone: 'destructive',
        message: pageError,
        actionLabel: msg.refresh,
        onAction: () => void refreshAll(),
      }
    : notice && notice.tone === 'destructive'
      ? {
          tone: 'destructive',
          message: notice.message,
        }
      : runtime?.needsMigration
        ? {
            tone: 'warning',
            message: msg.migrationBanner,
            actionLabel: canMigrate ? msg.migrationConfirmBtn : undefined,
            onAction: canMigrate ? () => setMigrationPrompt({ run: handleConfirmMigrationNow }) : undefined,
          }
        : driftEntries.length > 0 && canManage
          ? {
              tone: 'warning',
              message: msg.driftBannerText,
              actionLabel: drift.canWriteback && rows.length > 0 ? msg.driftWritebackBtn : undefined,
              actionDisabled: busyKey === 'writeback',
              onAction: drift.canWriteback && rows.length > 0
                ? () => void handleWriteback(rows.map((item) => item.id))
                : undefined,
            }
          : !canManage && rows.length > 0
            ? {
                tone: 'default',
                message: msg.readOnlyNotice,
              }
            : null;

  const topNotice: AdapterWorkbenchAlert | null = notice && notice.tone !== 'destructive'
    ? {
        tone: notice.tone,
        message: notice.message,
      }
    : null;

  const guideSection = (
    <ContentStack gap="stack">
      <Card>
        <CardHeader>
          <CardTitle>{msg.guideTitle}</CardTitle>
        </CardHeader>
        <CardContent>
          <Grid min="16rem">
            <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
              <span className="text-md font-medium text-foreground">{msg.guideStep1Title}</span>
              <span className="text-sm text-muted-foreground">{msg.guideStep1Desc}</span>
              <CodeText>http://127.0.0.1:5140</CodeText>
            </div>

            <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
              <span className="text-md font-medium text-foreground">{msg.guideStep2Title}</span>
              <span className="text-sm text-muted-foreground">{msg.guideStep2Desc}</span>
              <div className="flex flex-wrap gap-1">
                {SATORI_PLATFORM_PRESETS.map((platform) => (
                  <Badge key={platform} variant="secondary">
                    {platform}
                  </Badge>
                ))}
              </div>
            </div>

            <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
              <span className="text-md font-medium text-foreground">{msg.guideStep3Title}</span>
              <span className="text-sm text-muted-foreground">{msg.guideStep3Desc}</span>
              <CodeText>ws / webhook</CodeText>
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
              <span className="text-label font-medium text-muted-foreground">{msg.guideWebhookPathSample}</span>
              <Chip
                pressed={samplePath === '/satori/webhook'}
                onPressedChange={() => setSamplePath('/satori/webhook')}
                className="console-touch"
              >
                /satori/webhook
              </Chip>
              <Chip
                pressed={samplePath === '/satori/events'}
                onPressedChange={() => setSamplePath('/satori/events')}
                className="console-touch"
              >
                /satori/events
              </Chip>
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
                  key: 'ws',
                  label: msg.guideWsLabel,
                  value: <CodeText className="break-all">{sampleWsUrl}</CodeText>,
                },
                {
                  key: 'webhook',
                  label: msg.guideWebhookLabel,
                  value: (
                    <ContentStack direction="row" gap="tight" align="center" wrap>
                      <CodeText className="break-all">{sampleWebhookUrl}</CodeText>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleCopy(sampleWebhookUrl, 'guide')}
                        className="console-touch"
                      >
                        {copiedTarget === 'guide' ? <IconCheck /> : <IconCopy />}
                        {copiedTarget === 'guide' ? msg.pipeCopied : msg.copyUrl}
                      </Button>
                    </ContentStack>
                  ),
                },
                {
                  key: 'headers',
                  label: msg.guideHeaderRuleLabel,
                  value: <span className="text-sm text-muted-foreground">{msg.guideHeaderRuleDesc}</span>,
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
  );

  return (
    <AdapterWorkbenchShell
      icon={<IconSatori />}
      title="Satori"
      statusSummary={statusSummary}
      addLabel={msg.heroConnectButton}
      onAdd={canAdd ? openAddDrawer : undefined}
      onRefresh={() => void refreshAll()}
      refreshing={refreshing || loading}
      refreshLabel={msg.refresh}
      alert={topAlert}
      notice={topNotice}
      isEmpty={rows.length === 0}
      emptyGuide={(
        <AdapterEmptyGuide
          icon={<IconSatori />}
          title={msg.emptyTitle}
          description={msg.emptyDesc}
          actionLabel={canAdd ? msg.emptyAddBtn : undefined}
          onAction={canAdd ? openAddDrawer : undefined}
        />
      )}
      extraSlot={
        rows.length > 0 ? (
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
                            {selectedAccount.platform ? (
                              <Badge variant="outline">{selectedAccount.platform}</Badge>
                            ) : null}
                            <Badge variant="info">
                              {selectedAccount.connection === 'webhook' ? msg.modeShortWebhook : msg.modeShortWs}
                            </Badge>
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
                ) : null}
              </ContentStack>
            </TabsContent>

            <TabsContent value="guide">
              {guideSection}
            </TabsContent>
          </Tabs>
        ) : (
          guideSection
        )
      }
      overlays={(
        <>
          <WorkbenchDrawer
            open={drawerOpen}
            onOpenChange={(open) => {
              if (!open && !drawerSubmitting) setDrawerOpen(false);
            }}
            size="wide"
            title={drawerForm.mode === 'add' ? msg.drawerAddTitle : msg.drawerEditTitle}
            description={drawerForm.mode === 'add' ? msg.drawerAddDesc : msg.drawerEditDesc}
          >
            <SatoriAccountForm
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
        </>
      )}
    >
      {rows.map((account) => {
        const key = accountKey(account);
        const cardState = accountCardState(account);
        const busy = busyKey === `start:${key}` || busyKey === `stop:${key}`;
        const isProbing = probeBusyKey === key;
        const isSelected = selectedKeyResolved === key;
        const hostLabel = formatHostLabel(account.baseUrl, '');
        const subtitleText = account.userId
          ? (hostLabel ? `${account.userId} · ${hostLabel}` : account.userId)
          : (hostLabel || msg.railIdentityUnset);

        const metrics: AdapterAccountMetric[] = [
          {
            label: msg.fieldTransport,
            value: account.connection === 'webhook' ? msg.modeShortWebhook : msg.modeShortWs,
          },
          ...(account.platform ? [{ label: msg.fieldPlatform, value: account.platform }] : []),
          ...(account.messageStats
            ? [{
                label: msg.fieldTraffic,
                value: `↑ ${account.messageStats.sent} · ↓ ${account.messageStats.received}`,
              }]
            : []),
        ];

        const menuItems: AdapterAccountMenuItem[] = [
          {
            key: 'inspect',
            label: msg.actionInspect,
            onSelect: () => {
              setSelectedKey(key);
              setStageTab('runtime');
            },
          },
          ...(canUpdate && account.instanceId
            ? [{
                key: 'edit',
                label: msg.actionEdit,
                disabled: busy,
                onSelect: () => {
                  setSelectedKey(key);
                  openEditDrawer(account);
                },
              }]
            : []),
          {
            key: 'probe',
            label: msg.actionTest,
            disabled: isProbing,
            onSelect: () => {
              setSelectedKey(key);
              setStageTab('runtime');
              void handleTestConnection(account);
            },
          },
          ...(canManage && account.instanceId
            ? [{
                key: 'toggle',
                label: account.enabled ? msg.actionStop : msg.actionStart,
                disabled: busy,
                onSelect: () => void handleToggleStartStop(account, !account.enabled),
              }]
            : []),
          ...(canRemove && account.instanceId
            ? [{
                key: 'delete',
                label: msg.actionDelete,
                variant: 'danger' as const,
                disabled: busy,
                onSelect: () => setRemoveTarget(account),
              }]
            : []),
        ];

        return (
          <AdapterAccountCard
            key={key}
            name={account.id}
            subtitle={subtitleText}
            avatarFallback="SA"
            state={cardState}
            statusLabel={accountStatusLabel(account, msg)}
            selected={isSelected}
            enabled={account.enabled}
            toggleDisabled={busy}
            toggleLabel={msg.railSwitchAria.replace('{id}', account.id)}
            onToggleEnabled={
              canManage && account.instanceId
                ? (checked) => void handleToggleStartStop(account, checked)
                : undefined
            }
            menuItems={menuItems}
            metrics={metrics}
            errorMessage={account.error || msg.statusError}
            footerMeta={
              account.connection === 'webhook'
                ? (account.path || '/satori/webhook')
                : (account.baseUrl || 'http://127.0.0.1:5140')
            }
            secondaryAction={
              cardState === 'error' && canUpdate && account.instanceId
                ? {
                    label: msg.actionEdit,
                    variant: 'soft',
                    disabled: busy,
                    onClick: () => {
                      setSelectedKey(key);
                      openEditDrawer(account);
                    },
                  }
                : !isSelected
                  ? {
                      label: msg.actionInspect,
                      variant: 'soft',
                      onClick: () => {
                        setSelectedKey(key);
                        setStageTab('runtime');
                      },
                    }
                  : undefined
            }
            primaryAction={
              cardState === 'online'
                ? {
                    label: msg.actionOpenChat,
                    variant: 'secondary',
                    onClick: () => {
                      setSelectedKey(key);
                      if (typeof window !== 'undefined') {
                        window.history.pushState(null, '', account.chatUrl);
                        window.dispatchEvent(new PopStateEvent('popstate'));
                      }
                    },
                  }
                : (cardState === 'error' || cardState === 'stopped') && canManage && account.instanceId
                  ? {
                      label: cardState === 'error' ? msg.actionRetry : msg.actionStart,
                      variant: 'primary',
                      disabled: busy,
                      loading: busy,
                      onClick: () => void handleToggleStartStop(account, true),
                    }
                  : undefined
            }
          />
        );
      })}
    </AdapterWorkbenchShell>
  );
}
