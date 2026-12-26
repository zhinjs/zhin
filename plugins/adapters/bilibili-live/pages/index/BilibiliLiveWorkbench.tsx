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
  CodeText,
  ConfirmDialog,
  ContentStack,
  Disclosure,
  Grid,
  KeyValueList,
  LoadingBlock,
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
  describePartialEndpointImport,
  useConfiguredEndpointImport,
  useCurrentLocale,
  type AdapterAccountCardState,
  type AdapterAccountMenuItem,
  type AdapterAccountMetric,
  type AdapterWorkbenchAlert,
} from '@zhin.js/client';
import { BilibiliLiveAccountForm, validateBilibiliLiveForm } from './BilibiliLiveAccountForm.js';
import {
  ActivityIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  MessageCircleIcon,
  PencilIcon,
  PlayIcon,
  RadioIcon,
  ShieldCheckIcon,
  SquareIcon,
  TrashIcon,
} from './icons.js';
import { BILIBILI_LIVE_WORKBENCH_MESSAGES } from './messages.js';
import {
  buildBilibiliLiveSaveValues,
  callConsoleRpc,
  callPluginRpc,
  ConsoleRpcError,
  describeBilibiliLiveError,
  emptyBilibiliLiveFormValues,
  formValuesFromBilibiliLiveRoom,
  importBilibiliLiveEndpoint,
  mergeBilibiliLiveRooms,
  normalizeBilibiliLiveDrift,
  normalizeBilibiliLiveStatus,
  normalizeBilibiliLiveWorkbench,
  normalizeEndpointSummaries,
  resolveBilibiliLivePluginId,
  testBilibiliLiveEndpoint,
  writebackBilibiliLiveEndpoints,
} from './rpc.js';
import type {
  AdapterConsoleStatusResponse,
  AdapterDriftReport,
  AdapterMutationResult,
  BilibiliLiveAccountFormValues,
  BilibiliLiveDriftStatus,
  BilibiliLiveMergedRoom,
  BilibiliLiveNormalizedStatus,
  BilibiliLiveNormalizedWorkbench,
  BilibiliLiveTestFeedback,
  BilibiliLiveWorkbenchResponse,
  ConsoleEndpointSummary,
} from './types.js';

export interface BilibiliLiveWorkbenchProps {
  readonly refreshKey?: string | number;
  readonly initialStatus?: Partial<AdapterConsoleStatusResponse> | null;
  readonly initialWorkbench?: Partial<BilibiliLiveWorkbenchResponse> | null;
  readonly initialEndpoints?: unknown;
  readonly initialDrift?: Partial<AdapterDriftReport> | null;
  readonly initialTestFeedback?: Readonly<Record<string, BilibiliLiveTestFeedback>>;
  readonly pluginIdOverride?: string;
  readonly localeOverride?: 'zh-CN' | 'en';
}

type BilibiliMessages =
  | typeof BILIBILI_LIVE_WORKBENCH_MESSAGES['zh-CN']
  | typeof BILIBILI_LIVE_WORKBENCH_MESSAGES['en'];

function roomKey(room: Pick<BilibiliLiveMergedRoom, 'id' | 'instanceId'>): string {
  return room.instanceId ?? room.id;
}

function roomConsoleStatus(room: BilibiliLiveMergedRoom): ConsoleStatus {
  if (room.circuitBreaker || room.startFailure || room.summary?.lastError || room.summary?.startFailure) {
    return 'danger';
  }
  if (room.summary?.connected || (room.started && room.open)) return 'ok';
  if (room.started || room.desiredEnabled) return 'progress';
  return 'neutral';
}

function roomCardState(room: BilibiliLiveMergedRoom): AdapterAccountCardState {
  if (room.circuitBreaker || room.startFailure || room.summary?.lastError || room.summary?.startFailure) {
    return 'error';
  }
  if (room.summary?.connected || (room.started && room.open)) return 'online';
  if (room.started || room.desiredEnabled) return 'connecting';
  return 'stopped';
}

function roomStatusLabel(room: BilibiliLiveMergedRoom, msg: BilibiliMessages): string {
  if (room.circuitBreaker) return msg.statusTripped;
  if (room.startFailure || room.summary?.lastError || room.summary?.startFailure) return msg.statusFailed;
  if (room.summary?.connected || (room.started && room.open)) return msg.statusOnline;
  if (room.summary?.nextRetryAt || room.startPhase === 'retrying') return msg.statusRetrying;
  if (room.started || room.desiredEnabled) return msg.statusStarting;
  return msg.statusStopped;
}

function buildScopeChatHref(endpointId: string): string {
  return `/scope/bilibili-live/${encodeURIComponent(endpointId)}`;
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

function isMigrationConflict(error: unknown): boolean {
  return error instanceof ConsoleRpcError
    && error.code === 'conflict'
    && error.message.includes('迁移');
}

export function BilibiliLiveWorkbench({
  refreshKey,
  initialStatus,
  initialWorkbench,
  initialEndpoints,
  initialDrift,
  initialTestFeedback,
  pluginIdOverride,
  localeOverride,
}: BilibiliLiveWorkbenchProps = {}) {
  const detectedLocale = useCurrentLocale();
  const locale = localeOverride ?? (detectedLocale === 'en' ? 'en' : 'zh-CN');
  const msg = BILIBILI_LIVE_WORKBENCH_MESSAGES[locale];

  const hasInitialSnapshot = initialStatus !== undefined
    || initialWorkbench !== undefined
    || initialEndpoints !== undefined
    || initialDrift !== undefined;

  const [pluginId, setPluginId] = useState<string>(pluginIdOverride || 'bilibili-live');
  const [status, setStatus] = useState<BilibiliLiveNormalizedStatus>(() =>
    normalizeBilibiliLiveStatus(initialStatus ?? {}),
  );
  const [workbench, setWorkbench] = useState<BilibiliLiveNormalizedWorkbench>(() =>
    normalizeBilibiliLiveWorkbench(initialWorkbench ?? {}),
  );
  const [summaries, setSummaries] = useState<readonly ConsoleEndpointSummary[]>(() =>
    normalizeEndpointSummaries(initialEndpoints ?? {}),
  );
  const [drift, setDrift] = useState<BilibiliLiveDriftStatus>(() =>
    normalizeBilibiliLiveDrift(initialDrift ?? {}),
  );
  const [loading, setLoading] = useState<boolean>(!hasInitialSnapshot);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [stageTab, setStageTab] = useState<'runtime' | 'guide'>('runtime');

  const [drawerState, setDrawerState] = useState<{
    readonly mode: 'add' | 'edit' | 'replace';
    readonly room?: BilibiliLiveMergedRoom;
  } | null>(null);
  const [drawerValues, setDrawerValues] = useState<BilibiliLiveAccountFormValues>(() =>
    emptyBilibiliLiveFormValues(),
  );
  const [drawerSubmitting, setDrawerSubmitting] = useState<boolean>(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<BilibiliLiveMergedRoom | null>(null);
  const [migrationPrompt, setMigrationPrompt] = useState<{
    readonly run: () => Promise<void>;
  } | null>(null);

  const [rowBusyKey, setRowBusyKey] = useState<string | null>(null);
  const [probeBusyKey, setProbeBusyKey] = useState<string | null>(null);
  const [driftBusy, setDriftBusy] = useState<boolean>(false);
  const [testFeedback, setTestFeedback] = useState<Readonly<Record<string, BilibiliLiveTestFeedback>>>(
    () => initialTestFeedback ?? {},
  );

  const mountedRef = useRef(true);
  const configuredImport = useConfiguredEndpointImport();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadAll = useCallback(async (opts?: { readonly silent?: boolean }) => {
    if (!opts?.silent) setRefreshing(true);
    try {
      const resolvedId = pluginIdOverride
        || (await resolveBilibiliLivePluginId().catch(() => 'bilibili-live'))
        || 'bilibili-live';
      const [rawStatus, rawWorkbench, rawEndpoints, rawDrift] = await Promise.all([
        callPluginRpc<unknown>(resolvedId, 'status'),
        callPluginRpc<unknown>(resolvedId, 'workbench').catch(() => null),
        callConsoleRpc<unknown>('endpoint.list').catch(() => null),
        callPluginRpc<unknown>(resolvedId, 'endpoint-drift').catch(() => null),
      ]);
      if (!mountedRef.current) return;
      setPluginId(resolvedId);
      setStatus(normalizeBilibiliLiveStatus(rawStatus));
      if (rawWorkbench) setWorkbench(normalizeBilibiliLiveWorkbench(rawWorkbench));
      if (rawEndpoints) setSummaries(normalizeEndpointSummaries(rawEndpoints));
      if (rawDrift) setDrift(normalizeBilibiliLiveDrift(rawDrift));
      setPageError(null);
    } catch (error) {
      if (!mountedRef.current) return;
      setPageError(describeBilibiliLiveError(error, locale, msg.loadingLabel));
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [locale, msg.loadingLabel, pluginIdOverride]);

  useEffect(() => {
    if (hasInitialSnapshot) return;
    void loadAll();
  }, [hasInitialSnapshot, loadAll]);

  const seenRefreshKey = useRef(refreshKey);
  useEffect(() => {
    if (Object.is(seenRefreshKey.current, refreshKey)) return;
    seenRefreshKey.current = refreshKey;
    void loadAll();
  }, [refreshKey, loadAll]);

  const rooms = useMemo(
    () => mergeBilibiliLiveRooms(status, workbench, summaries),
    [status, workbench, summaries],
  );

  const selectedRoom = useMemo(() => {
    if (rooms.length === 0) return undefined;
    if (selectedKey) {
      const matched = rooms.find((room) => roomKey(room) === selectedKey || room.id === selectedKey);
      if (matched) return matched;
    }
    return rooms[0];
  }, [rooms, selectedKey]);

  const stats = useMemo(() => {
    let active = 0;
    let writable = 0;
    let alerts = 0;
    let tripped = 0;
    let enabled = 0;
    let starting = 0;
    for (const room of rooms) {
      if (room.desiredEnabled) enabled += 1;
      if (room.circuitBreaker) tripped += 1;
      if (room.circuitBreaker || room.startFailure || room.summary?.lastError || room.summary?.startFailure) {
        alerts += 1;
      } else if (room.summary?.connected || (room.started && room.open)) {
        active += 1;
      } else if (room.started || room.desiredEnabled) {
        starting += 1;
      }
      if (room.canWrite && room.sendMode === 'direct') writable += 1;
    }
    return { active, writable, alerts, tripped, enabled, starting };
  }, [rooms]);

  const casSnapshot = useCallback((): { readonly generation: number; readonly revision: number | null } | null => {
    if (status.generation === undefined) return null;
    return { generation: status.generation, revision: status.revision };
  }, [status.generation, status.revision]);

  const promptMigrationConfirm = useCallback((runAction: () => Promise<void>) => {
    setMigrationPrompt({ run: runAction });
  }, []);

  const openAddDrawer = () => {
    setDrawerValues(emptyBilibiliLiveFormValues(workbench.defaults));
    setDrawerError(null);
    setDrawerState({ mode: 'add' });
  };

  const openEditDrawer = (room: BilibiliLiveMergedRoom, mode: 'edit' | 'replace') => {
    setDrawerValues(formValuesFromBilibiliLiveRoom(room));
    setDrawerError(null);
    setDrawerState({ mode, room });
  };

  const handleDrawerSubmit = async (effectiveOp: 'add' | 'update' | 'replace') => {
    if (!drawerState) return;
    setDrawerError(null);
    setActionNotice(null);
    const invalid = validateBilibiliLiveForm(drawerValues, msg, workbench.defaults);
    if (invalid) {
      setDrawerError(invalid);
      return;
    }
    const cas = casSnapshot();
    const targetInstanceId = drawerState.room?.instanceId;
    if (!cas || !status.canManage || (effectiveOp !== 'add' && !targetInstanceId)) {
      setDrawerError(msg.unavailableHint);
      return;
    }

    const values = buildBilibiliLiveSaveValues(drawerValues, workbench.defaults);
    const targetId = drawerValues.id.trim();

    const execute = async (confirmMigration: boolean) => {
      setDrawerSubmitting(true);
      try {
        let res: AdapterMutationResult;
        if (effectiveOp === 'add') {
          res = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-add', {
            id: targetId,
            expectedGeneration: cas.generation,
            expectedRevision: cas.revision,
            ...(confirmMigration ? { confirmMigration: true } : {}),
            values,
          });
          if (drawerValues.startAfterAdd) {
            await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-start', {
              id: res.endpointId ?? targetId,
              ...(res.instanceId ? { instanceId: res.instanceId } : {}),
              expectedGeneration: res.runtime.generation,
              expectedRevision: res.runtime.revision,
            });
          }
        } else if (effectiveOp === 'replace') {
          res = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-replace', {
            instanceId: targetInstanceId,
            id: targetId,
            expectedGeneration: cas.generation,
            expectedRevision: cas.revision,
            ...(confirmMigration ? { confirmMigration: true } : {}),
            values,
          });
        } else {
          res = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-update', {
            id: targetId,
            instanceId: targetInstanceId,
            expectedGeneration: cas.generation,
            expectedRevision: cas.revision,
            ...(confirmMigration ? { confirmMigration: true } : {}),
            values,
          });
        }
        setActionNotice(msg.savedNotice.replace('{id}', res.endpointId ?? targetId));
        setSelectedKey(res.instanceId ?? targetInstanceId ?? targetId);
        setDrawerState(null);
        await loadAll({ silent: true });
      } finally {
        if (mountedRef.current) setDrawerSubmitting(false);
      }
    };

    try {
      await execute(false);
    } catch (error) {
      if (isMigrationConflict(error) && status.canMigrate) {
        promptMigrationConfirm(() => execute(true));
        return;
      }
      setDrawerError(describeBilibiliLiveError(error, locale, msg.submitEdit));
    }
  };

  const handleToggleRoom = async (room: BilibiliLiveMergedRoom, nextEnabled?: boolean) => {
    const cas = casSnapshot();
    if (!cas || !room.instanceId) return;
    const key = roomKey(room);
    setRowError(null);
    setActionNotice(null);
    const starting = nextEnabled ?? !room.desiredEnabled;
    const action = starting ? 'endpoint-start' : 'endpoint-stop';

    const execute = async (confirmMigration: boolean) => {
      setRowBusyKey(key);
      try {
        await callPluginRpc<AdapterMutationResult>(pluginId, action, {
          id: room.id,
          instanceId: room.instanceId,
          expectedGeneration: cas.generation,
          expectedRevision: cas.revision,
          ...(confirmMigration ? { confirmMigration: true } : {}),
        });
        setActionNotice((starting ? msg.startedNotice : msg.stoppedNotice).replace('{id}', room.id));
        await loadAll({ silent: true });
      } finally {
        if (mountedRef.current) setRowBusyKey(null);
      }
    };

    try {
      await execute(false);
    } catch (error) {
      if (isMigrationConflict(error) && status.canMigrate) {
        promptMigrationConfirm(() => execute(true));
        return;
      }
      setRowError(describeBilibiliLiveError(error, locale, starting ? msg.actionStart : msg.actionStop));
    }
  };

  const handleTestRoom = async (room: BilibiliLiveMergedRoom) => {
    const key = roomKey(room);
    const endpointKey = room.canonicalId ?? room.id;
    setRowError(null);
    setProbeBusyKey(key);
    try {
      const res = await testBilibiliLiveEndpoint(status.adapterKey || 'bilibili-live', endpointKey);
      const reachable = Boolean(res?.reachable);
      const connected = Boolean(res?.connected);
      const ok = reachable || connected;
      const message = res?.message || (ok ? msg.probeHealthyMsg : msg.probeFailedMsg);
      if (!mountedRef.current) return;
      setTestFeedback((prev) => ({
        ...prev,
        [key]: {
          accountKey: key,
          ...(room.instanceId ? { instanceId: room.instanceId } : {}),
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
      setActionNotice(
        ok
          ? msg.testPassNotice.replace('{id}', room.id)
          : msg.testFailNotice.replace('{id}', room.id).replace('{msg}', message),
      );
    } catch (error) {
      if (!mountedRef.current) return;
      const errText = describeBilibiliLiveError(error, locale, msg.actionTest);
      setTestFeedback((prev) => ({
        ...prev,
        [key]: {
          accountKey: key,
          ...(room.instanceId ? { instanceId: room.instanceId } : {}),
          endpointKey,
          ok: false,
          reachable: false,
          connected: false,
          message: errText,
          testedAt: Date.now(),
        },
      }));
      setRowError(errText);
    } finally {
      if (mountedRef.current) setProbeBusyKey(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget?.instanceId) return;
    const cas = casSnapshot();
    if (!cas) throw new Error(msg.unavailableHint);
    const removedKey = roomKey(deleteTarget);
    const execute = async (confirmMigration: boolean) => {
      await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-remove', {
        id: deleteTarget.id,
        instanceId: deleteTarget.instanceId,
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
        ...(confirmMigration ? { confirmMigration: true } : {}),
      });
      setActionNotice(msg.removedNotice.replace('{id}', deleteTarget.id));
      setDeleteTarget(null);
      if (selectedKey === removedKey) setSelectedKey(null);
      await loadAll({ silent: true });
    };
    try {
      await execute(false);
    } catch (error) {
      if (isMigrationConflict(error) && status.canMigrate) {
        setDeleteTarget(null);
        promptMigrationConfirm(() => execute(true));
        return;
      }
      throw error;
    }
  };

  const handleImportDrifted = async () => {
    const cas = casSnapshot();
    if (!cas) return;
    const targets = drift.entries.filter((entry) => entry.kind === 'config_only' || entry.kind === 'changed');
    if (targets.length === 0) return;
    setRowError(null);
    setActionNotice(null);

    const execute = async (confirmMigration: boolean) => {
      setDriftBusy(true);
      try {
        const { imported, failed } = await configuredImport.run({
          targets: targets.map((entry) => ({ id: entry.id, start: entry.desiredEnabled ?? false })),
          expectedGeneration: cas.generation,
          expectedRevision: cas.revision,
          confirmMigration,
          importOne: (input) => importBilibiliLiveEndpoint(pluginId, input),
        });
        if (failed) {
          if (imported.length === 0) throw failed.error;
          const reason = describeBilibiliLiveError(failed.error, locale, msg.driftImportBtn);
          setRowError(describePartialEndpointImport(locale, imported, failed.id, reason));
        } else {
          setActionNotice(msg.driftImportSuccess);
        }
        await loadAll({ silent: true });
      } finally {
        if (mountedRef.current) setDriftBusy(false);
      }
    };

    try {
      await execute(false);
    } catch (error) {
      if (isMigrationConflict(error) && status.canMigrate) {
        promptMigrationConfirm(() => execute(true));
        return;
      }
      setRowError(describeBilibiliLiveError(error, locale, msg.driftImportBtn));
    }
  };

  const handleWriteback = async () => {
    if (rooms.length === 0) return;
    setRowError(null);
    setActionNotice(null);
    setDriftBusy(true);
    try {
      const res = await writebackBilibiliLiveEndpoints(pluginId, {
        ids: rooms.map((room) => room.id),
        ...(status.generation !== undefined ? { expectedGeneration: status.generation } : {}),
      });
      setActionNotice(res?.message ?? msg.driftWritebackSuccess);
      await loadAll({ silent: true });
    } catch (error) {
      setRowError(describeBilibiliLiveError(error, locale, msg.driftWritebackBtn));
    } finally {
      if (mountedRef.current) setDriftBusy(false);
    }
  };

  const handleDefaultMigrationConfirm = async () => {
    const cas = casSnapshot();
    if (!cas) return;
    const firstRoom = rooms[0];
    if (firstRoom?.instanceId) {
      await callPluginRpc<unknown>(pluginId, 'endpoint-update', {
        id: firstRoom.id,
        instanceId: firstRoom.instanceId,
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
        confirmMigration: true,
        values: {},
      });
      await loadAll({ silent: true });
      return;
    }
    if (status.configured[0]) {
      await importBilibiliLiveEndpoint(pluginId, {
        id: status.configured[0].id,
        start: false,
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
        confirmMigration: true,
      });
      await loadAll({ silent: true });
    }
  };

  if (loading) {
    return <LoadingBlock label={msg.loadingLabel} lines={4} />;
  }

  const selectedKeyResolved = selectedRoom ? roomKey(selectedRoom) : '';
  const selectedBusy = Boolean(selectedKeyResolved && rowBusyKey === selectedKeyResolved);
  const selectedProbeBusy = Boolean(selectedKeyResolved && probeBusyKey === selectedKeyResolved);
  const selectedFeedback = selectedKeyResolved ? testFeedback[selectedKeyResolved] : undefined;
  const selectedLastError = selectedRoom?.startFailure?.message
    ?? selectedRoom?.summary?.lastError?.message
    ?? (selectedRoom?.startFailure?.code
      ? `${msg.statusFailed}: ${selectedRoom.startFailure.code}`
      : selectedRoom?.summary?.startFailure?.code
        ? `${msg.statusFailed}: ${selectedRoom.summary.startFailure.code}`
        : undefined);
  const selectedChatHref = selectedRoom ? buildScopeChatHref(selectedRoom.id) : '/scope/bilibili-live';
  const selectedStatsText = selectedRoom?.summary?.messageStats
    ? `↑ ${selectedRoom.summary.messageStats.sent} · ↓ ${selectedRoom.summary.messageStats.received}`
    : '—';

  const cookieParts: string[] = [];
  if (selectedRoom?.hasSessdata) cookieParts.push(msg.cookieSessdata);
  if (selectedRoom?.hasBiliJct) cookieParts.push(msg.cookieBiliJct);
  if (selectedRoom?.hasBuvid3) cookieParts.push(msg.cookieBuvid3);

  const stageKvItems: KeyValueItem[] = selectedRoom
    ? [
        { key: 'roomId', label: msg.fieldConfigRoomId, value: <CodeText>{selectedRoom.roomId ?? '—'}</CodeText> },
        {
          key: 'resolvedRoomId',
          label: msg.fieldResolvedRoomId,
          value: <CodeText>{selectedRoom.resolvedRoomId ?? '—'}</CodeText>,
          muted: !selectedRoom.resolvedRoomId,
        },
        {
          key: 'identity',
          label: msg.fieldIdentity,
          value: selectedRoom.selfNickname || selectedRoom.selfUid
            ? `${selectedRoom.selfNickname ?? ''} ${selectedRoom.selfUid ? `(${selectedRoom.selfUid})` : ''}`.trim()
            : msg.identityAnonymous,
          muted: !selectedRoom.selfNickname && !selectedRoom.selfUid,
        },
        {
          key: 'cookies',
          label: msg.fieldAuthState,
          value: cookieParts.length > 0 ? cookieParts.join(' · ') : msg.cookieNone,
          muted: cookieParts.length === 0,
        },
        {
          key: 'sendMode',
          label: msg.fieldSendMode,
          value: selectedRoom.sendMode === 'direct' ? msg.sendModeDirect : msg.sendModeOff,
        },
        {
          key: 'limit',
          label: msg.fieldDanmakuLimit,
          value: <span className="tabular-nums"><CodeText>{`${selectedRoom.maxLength} × ${selectedRoom.maxChunks}`}</CodeText></span>,
        },
        {
          key: 'cooldown',
          label: msg.fieldCooldown,
          value: <span className="tabular-nums"><CodeText>{`${selectedRoom.minSendIntervalSec}s`}</CodeText></span>,
        },
        {
          key: 'prefix',
          label: msg.fieldPrefix,
          value: <CodeText>{selectedRoom.commandPrefix || msg.prefixUnrestricted}</CodeText>,
          muted: !selectedRoom.commandPrefix,
        },
        {
          key: 'apiBase',
          label: msg.fieldApiBase,
          value: <CodeText className="break-all">{selectedRoom.liveApiBaseUrl}</CodeText>,
        },
        { key: 'stats', label: msg.fieldStats, value: selectedStatsText },
      ]
    : [];

  const hasDriftImportTargets = drift.entries.some((e) => e.kind === 'config_only' || e.kind === 'changed');

  const statusSummary = rooms.length > 0
    ? stats.alerts > 0
      ? `${stats.active} / ${rooms.length} · ${stats.alerts} ${msg.metricAlert}`
      : `${stats.active} / ${rooms.length} ${msg.statusOnline}`
    : msg.heroStatusIdle;

  const topAlert: AdapterWorkbenchAlert | null = pageError
    ? {
        tone: 'destructive',
        message: pageError,
        actionLabel: msg.heroRefreshBtn,
        onAction: () => void loadAll(),
      }
    : rowError
      ? {
          tone: 'destructive',
          message: rowError,
          actionLabel: msg.cancelBtn,
          onAction: () => {
            setRowError(null);
            configuredImport.acknowledge();
          },
        }
      : status.needsMigration
        ? {
            tone: 'warning',
            message: msg.migrationBanner,
            actionLabel: status.canMigrate ? msg.migrationConfirmAction : undefined,
            onAction: status.canMigrate
              ? () => promptMigrationConfirm(handleDefaultMigrationConfirm)
              : undefined,
          }
        : drift.hasDivergence && status.canManage
          ? {
              tone: 'warning',
              message: msg.driftBanner,
              actionLabel: drift.canImport && hasDriftImportTargets
                ? msg.driftImportBtn
                : drift.canWriteback && rooms.length > 0
                  ? msg.driftWritebackBtn
                  : undefined,
              actionDisabled: driftBusy,
              onAction: drift.canImport && hasDriftImportTargets
                ? () => void handleImportDrifted()
                : drift.canWriteback && rooms.length > 0
                  ? () => void handleWriteback()
                  : undefined,
            }
          : null;

  const topNotice: AdapterWorkbenchAlert | null = actionNotice
    ? {
        tone: 'success',
        message: actionNotice,
        actionLabel: msg.cancelBtn,
        onAction: () => setActionNotice(null),
      }
    : null;

  return (
    <AdapterWorkbenchShell
      icon={<RadioIcon />}
      title={msg.heroTitle}
      statusSummary={statusSummary}
      addLabel={msg.heroConnectBtn}
      onAdd={openAddDrawer}
      onRefresh={() => void loadAll()}
      refreshing={refreshing}
      refreshLabel={msg.heroRefreshBtn}
      alert={topAlert}
      notice={topNotice}
      isEmpty={rooms.length === 0}
      emptyGuide={
        <AdapterEmptyGuide
          icon={<RadioIcon />}
          title={msg.emptyTitle}
          description={msg.emptyDesc}
          actionLabel={msg.heroConnectBtn}
          onAction={openAddDrawer}
        />
      }
      extraSlot={
        rooms.length > 0 ? (
          <>
            {drift.hasDivergence && status.canManage ? (
              <Disclosure
                summary={msg.driftCardTitle}
                description={msg.driftBanner}
                badge={<Badge variant="warning">{drift.entries.length}</Badge>}
              >
                <ContentStack gap="tight">
                  <ContentStack direction="row" gap="tight" wrap>
                    {drift.canImport && hasDriftImportTargets ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={driftBusy}
                        onClick={() => void handleImportDrifted()}
                        className="console-touch"
                      >
                        <ShieldCheckIcon />
                        {msg.driftImportBtn}
                      </Button>
                    ) : null}
                    {drift.canWriteback && rooms.length > 0 ? (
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
                </ContentStack>
              </Disclosure>
            ) : null}

            <Tabs value={stageTab} onValueChange={(next) => setStageTab(next === 'guide' ? 'guide' : 'runtime')}>
              <TabsList>
                <TabsTrigger value="runtime">{msg.stageTabRuntime}</TabsTrigger>
                <TabsTrigger value="guide">{msg.stageTabGuide}</TabsTrigger>
              </TabsList>

              <TabsContent value="runtime">
                <ContentStack gap="stack">
                  {selectedRoom ? (
                    <>
                      <Card>
                        <CardHeader>
                          <ContentStack direction="row" gap="stack" align="center" justify="between" wrap>
                            <ContentStack direction="row" gap="tight" align="center" wrap>
                              <CardTitle>
                                <CodeText>{selectedRoom.id}</CodeText>
                              </CardTitle>
                              <StatusBadge status={roomConsoleStatus(selectedRoom)}>
                                {roomStatusLabel(selectedRoom, msg)}
                              </StatusBadge>
                              <Badge variant={selectedRoom.sendMode === 'direct' ? 'info' : 'secondary'}>
                                {selectedRoom.sendMode === 'direct' ? msg.sendModeDirect : msg.sendModeOff}
                              </Badge>
                              <Badge variant={selectedRoom.canWrite ? 'success' : 'outline'}>
                                {selectedRoom.canWrite ? msg.heroWritableBadge : msg.heroAnonymousBadge}
                              </Badge>
                            </ContentStack>

                            <ContentStack direction="row" gap="tight" align="center" wrap>
                              {selectedRoom.instanceId && status.canManage ? (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  loading={selectedBusy}
                                  disabled={selectedBusy}
                                  onClick={() => void handleToggleRoom(selectedRoom)}
                                  className="console-touch"
                                >
                                  {selectedRoom.desiredEnabled ? <SquareIcon /> : <PlayIcon />}
                                  {selectedRoom.desiredEnabled ? msg.actionStop : msg.actionStart}
                                </Button>
                              ) : null}

                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                loading={selectedProbeBusy}
                                disabled={selectedProbeBusy}
                                onClick={() => void handleTestRoom(selectedRoom)}
                                className="console-touch"
                              >
                                <ActivityIcon />
                                {msg.actionTest}
                              </Button>

                              <Button asChild variant="white" size="sm">
                                <a
                                  href={selectedChatHref}
                                  onClick={(event) => handleScopeLinkClick(selectedChatHref, event)}
                                  className="console-touch"
                                >
                                  <MessageCircleIcon />
                                  {msg.actionOpenChat}
                                </a>
                              </Button>

                              {selectedRoom.instanceId && status.canUpdate ? (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  disabled={selectedBusy}
                                  onClick={() => openEditDrawer(selectedRoom, 'edit')}
                                  className="console-touch"
                                >
                                  <PencilIcon />
                                  {msg.actionEdit}
                                </Button>
                              ) : null}

                              {selectedRoom.instanceId && status.canReplace ? (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  disabled={selectedBusy}
                                  onClick={() => openEditDrawer(selectedRoom, 'replace')}
                                  className="console-touch"
                                >
                                  <KeyRoundIcon />
                                  {msg.actionReplace}
                                </Button>
                              ) : null}

                              {selectedRoom.instanceId && status.canRemove && status.canManage ? (
                                <Button
                                  type="button"
                                  variant="destructive-outline"
                                  size="sm"
                                  disabled={selectedBusy}
                                  onClick={() => setDeleteTarget(selectedRoom)}
                                  className="console-touch"
                                >
                                  <TrashIcon />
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

                            {selectedLastError ? (
                              <Alert variant="destructive">
                                <AlertDescription>{selectedLastError}</AlertDescription>
                              </Alert>
                            ) : null}

                            <KeyValueList items={stageKvItems} columns={2} />
                          </ContentStack>
                        </CardContent>
                      </Card>

                      <Card>
                        <CardHeader>
                          <CardTitle>{msg.diagCardTitle}</CardTitle>
                        </CardHeader>
                        <CardContent>
                          <Grid min="15rem">
                            <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-medium text-foreground">{msg.diagBreakerTitle}</span>
                                <Badge variant={selectedRoom.circuitBreaker ? 'destructive' : 'success'}>
                                  {selectedRoom.circuitBreaker ? msg.diagBreakerTrippedBadge : msg.diagBreakerHealthyBadge}
                                </Badge>
                              </div>
                              <span className="text-xs text-muted-foreground">
                                {selectedRoom.circuitBreaker
                                  ? msg.diagBreakerTrippedDesc
                                      .replace('{code}', String(selectedRoom.circuitBreaker.code))
                                      .replace('{message}', selectedRoom.circuitBreaker.message)
                                  : msg.diagBreakerHealthyDesc}
                              </span>
                            </div>

                            <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-medium text-foreground">{msg.diagCookieTitle}</span>
                                <Badge variant={selectedRoom.canWrite ? 'success' : 'secondary'}>
                                  {selectedRoom.canWrite ? msg.heroWritableBadge : msg.heroAnonymousBadge}
                                </Badge>
                              </div>
                              <span className="text-xs text-muted-foreground">
                                {selectedRoom.canWrite ? msg.diagCookieWritableDesc : msg.diagCookieReadonlyDesc}
                              </span>
                            </div>

                            <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-medium text-foreground">{msg.diagWindowTitle}</span>
                                <Badge variant="info">
                                  <span className="tabular-nums">{`${selectedRoom.maxLength}×${selectedRoom.maxChunks}`}</span>
                                </Badge>
                              </div>
                              <span className="text-xs text-muted-foreground">
                                {msg.diagWindowDesc
                                  .replace('{len}', String(selectedRoom.maxLength))
                                  .replace('{chunks}', String(selectedRoom.maxChunks))
                                  .replace('{sec}', String(selectedRoom.minSendIntervalSec))}
                              </span>
                            </div>
                          </Grid>
                        </CardContent>
                      </Card>
                    </>
                  ) : null}
                </ContentStack>
              </TabsContent>

              <TabsContent value="guide">
                <ContentStack gap="stack">
                  <Card>
                    <CardHeader>
                      <CardTitle>{msg.guideCardTitle}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <Grid min="15rem">
                        <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                          <span className="text-md font-medium text-foreground">{msg.guideStep1Title}</span>
                          <span className="text-sm text-muted-foreground">{msg.guideStep1Desc}</span>
                        </div>
                        <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                          <span className="text-md font-medium text-foreground">{msg.guideStep2Title}</span>
                          <span className="text-sm text-muted-foreground">{msg.guideStep2Desc}</span>
                        </div>
                        <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                          <span className="text-md font-medium text-foreground">{msg.guideStep3Title}</span>
                          <span className="text-sm text-muted-foreground">{msg.guideStep3Desc}</span>
                        </div>
                      </Grid>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                        <CardTitle>{msg.driftCardTitle}</CardTitle>
                        <Badge variant={drift.hasDivergence ? 'warning' : 'success'}>
                          {`${msg.driftAuthorityLabel}: ${
                            drift.authority === 'snapshot' ? msg.driftAuthoritySnapshot : msg.driftAuthorityConfig
                          }`}
                        </Badge>
                      </ContentStack>
                    </CardHeader>
                    <CardContent>
                      <ContentStack gap="tight">
                        <p className="text-sm text-muted-foreground">
                          {drift.hasDivergence ? msg.driftCardDescDiverged : msg.driftInSync}
                        </p>
                        {drift.entries.length > 0 ? (
                          <Grid min="14rem">
                            {drift.entries.map((entry) => (
                              <div
                                key={`${entry.kind}-${entry.id}`}
                                className="rounded-sub bg-sunken p-3 flex items-center justify-between gap-2"
                              >
                                <CodeText className="truncate">{entry.id}</CodeText>
                                <Badge variant={entry.kind === 'changed' ? 'warning' : 'outline'}>
                                  {entry.kind === 'config_only'
                                    ? msg.driftEntryConfigOnly
                                    : entry.kind === 'snapshot_only'
                                      ? msg.driftEntrySnapshotOnly
                                      : msg.driftEntryChanged}
                                </Badge>
                              </div>
                            ))}
                          </Grid>
                        ) : null}
                      </ContentStack>
                    </CardContent>
                    <CardFooter>
                      <ContentStack direction="row" gap="tight" wrap>
                        {drift.canImport && status.canManage && hasDriftImportTargets ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            loading={driftBusy}
                            onClick={() => void handleImportDrifted()}
                            className="console-touch"
                          >
                            <ShieldCheckIcon />
                            {msg.driftImportBtn}
                          </Button>
                        ) : null}
                        {drift.canWriteback && status.canManage && rooms.length > 0 ? (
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
                        {status.docsUrl ? (
                          <Button asChild variant="secondary" size="sm">
                            <a
                              href={status.docsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="console-touch"
                            >
                              <ExternalLinkIcon />
                              {msg.guideDocsLink}
                            </a>
                          </Button>
                        ) : null}
                      </ContentStack>
                    </CardFooter>
                  </Card>
                </ContentStack>
              </TabsContent>
            </Tabs>
          </>
        ) : undefined
      }
      overlays={
        <>
          <WorkbenchDrawer
            open={Boolean(drawerState)}
            onOpenChange={(open) => {
              if (!open && !drawerSubmitting) setDrawerState(null);
            }}
            size="wide"
            title={
              drawerState?.mode === 'add'
                ? msg.drawerAddTitle
                : drawerState?.mode === 'replace'
                  ? msg.drawerReplaceTitle
                  : msg.drawerEditTitle
            }
            description={
              drawerState?.mode === 'add'
                ? msg.drawerAddDesc
                : drawerState?.mode === 'replace'
                  ? msg.drawerReplaceDesc
                  : msg.drawerEditDesc
            }
          >
            {drawerState ? (
              <BilibiliLiveAccountForm
                mode={drawerState.mode}
                values={drawerValues}
                defaults={workbench.defaults}
                onChange={setDrawerValues}
                onSubmit={handleDrawerSubmit}
                onCancel={() => setDrawerState(null)}
                submitting={drawerSubmitting}
                error={drawerError}
                {...(drawerState.room?.id ? { originalId: drawerState.room.id } : {})}
                submitLabel={
                  drawerState.mode === 'add'
                    ? msg.submitAdd
                    : drawerState.mode === 'replace'
                      ? msg.submitReplace
                      : msg.submitEdit
                }
                replaceLabel={msg.submitReplace}
                idPrefix={drawerState.mode === 'add' ? 'bl-add' : 'bl-edit'}
                {...(localeOverride ? { localeOverride } : {})}
              />
            ) : null}
          </WorkbenchDrawer>

          <ConfirmDialog
            open={Boolean(deleteTarget)}
            onOpenChange={(open) => {
              if (!open) setDeleteTarget(null);
            }}
            title={msg.deleteTitle}
            description={msg.deleteDesc.replace('{id}', deleteTarget?.id ?? '')}
            confirmLabel={msg.deleteConfirm}
            cancelLabel={msg.cancelBtn}
            variant="destructive"
            onConfirm={handleConfirmDelete}
          />

          <ConfirmDialog
            open={Boolean(migrationPrompt)}
            onOpenChange={(open) => {
              if (!open) setMigrationPrompt(null);
            }}
            title={msg.migrationDialogTitle}
            description={msg.migrationDialogDesc}
            confirmLabel={msg.migrationDialogConfirm}
            cancelLabel={msg.cancelBtn}
            onConfirm={async () => {
              if (migrationPrompt) {
                await migrationPrompt.run();
              }
            }}
          />
        </>
      }
    >
      {rooms.map((room) => {
        const key = roomKey(room);
        const cardState = roomCardState(room);
        const busy = Boolean(rowBusyKey && rowBusyKey === key);
        const probing = Boolean(probeBusyKey && probeBusyKey === key);
        const isSelected = selectedKeyResolved === key;
        const roomSubtitle = room.resolvedRoomId && room.resolvedRoomId !== room.roomId
          ? `${room.roomId ?? '—'} → ${room.resolvedRoomId}`
          : (room.roomId ?? msg.railRoomUnset);

        const metrics: AdapterAccountMetric[] = [
          {
            label: msg.fieldSendMode,
            value: room.sendMode === 'direct' ? msg.railBadgeDirect : msg.railBadgeOff,
          },
          {
            label: msg.fieldDanmakuLimit,
            value: `${room.maxLength}×${room.maxChunks}`,
          },
          ...(room.summary?.messageStats
            ? [
                {
                  label: msg.fieldStats,
                  value: `↑${room.summary.messageStats.sent} ↓${room.summary.messageStats.received}`,
                },
              ]
            : []),
        ];

        const menuItems: AdapterAccountMenuItem[] = [
          {
            key: 'inspect',
            label: msg.stageTabRuntime,
            onSelect: () => {
              setSelectedKey(key);
              setStageTab('runtime');
            },
          },
          {
            key: 'test',
            label: msg.actionTest,
            disabled: probing,
            onSelect: () => {
              setSelectedKey(key);
              setStageTab('runtime');
              void handleTestRoom(room);
            },
          },
          ...(room.instanceId && status.canUpdate
            ? [
                {
                  key: 'edit',
                  label: msg.actionEdit,
                  disabled: busy,
                  onSelect: () => {
                    setSelectedKey(key);
                    openEditDrawer(room, 'edit');
                  },
                },
              ]
            : []),
          ...(room.instanceId && status.canReplace
            ? [
                {
                  key: 'replace',
                  label: msg.actionReplace,
                  disabled: busy,
                  onSelect: () => {
                    setSelectedKey(key);
                    openEditDrawer(room, 'replace');
                  },
                },
              ]
            : []),
          ...(room.instanceId && status.canManage
            ? [
                {
                  key: 'toggle',
                  label: room.desiredEnabled ? msg.actionStop : msg.actionStart,
                  disabled: busy,
                  onSelect: () => void handleToggleRoom(room),
                },
              ]
            : []),
          ...(room.instanceId && status.canRemove && status.canManage
            ? [
                {
                  key: 'delete',
                  label: msg.actionDelete,
                  variant: 'danger' as const,
                  disabled: busy,
                  onSelect: () => setDeleteTarget(room),
                },
              ]
            : []),
        ];

        const roomErr = room.circuitBreaker
          ? `${msg.statusTripped} (${room.circuitBreaker.code})`
          : (room.startFailure?.message
              ?? room.summary?.lastError?.message
              ?? (room.startFailure?.code ? `${msg.statusFailed}: ${room.startFailure.code}` : undefined));

        return (
          <AdapterAccountCard
            key={key}
            name={room.selfNickname || room.id}
            subtitle={room.selfNickname ? `${room.id} · ${roomSubtitle}` : roomSubtitle}
            avatarUrl={room.selfAvatar ?? undefined}
            avatarFallback="BL"
            state={cardState}
            statusLabel={roomStatusLabel(room, msg)}
            selected={isSelected}
            enabled={room.desiredEnabled}
            toggleDisabled={busy || !status.canManage || !room.instanceId}
            toggleLabel={msg.railSwitchAria.replace('{id}', room.id)}
            onToggleEnabled={(checked) => void handleToggleRoom(room, checked)}
            menuItems={menuItems}
            metrics={metrics}
            healthySummary={room.canWrite ? msg.heroWritableBadge : msg.heroAnonymousBadge}
            errorMessage={roomErr}
            footerMeta={`${room.canWrite ? msg.heroWritableBadge : msg.heroAnonymousBadge} · ${room.minSendIntervalSec}s`}
            secondaryAction={
              cardState === 'error' && room.instanceId && status.canUpdate
                ? {
                    label: msg.actionEdit,
                    variant: 'soft',
                    disabled: busy,
                    onClick: () => {
                      setSelectedKey(key);
                      openEditDrawer(room, 'edit');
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
                      const href = buildScopeChatHref(room.id);
                      if (typeof window !== 'undefined') window.location.assign(href);
                    },
                  }
                : cardState === 'error' && room.instanceId && status.canManage
                  ? {
                      label: msg.actionStart,
                      variant: 'primary',
                      disabled: busy,
                      loading: busy,
                      onClick: () => void handleToggleRoom(room, true),
                    }
                  : cardState === 'stopped' && room.instanceId && status.canManage
                    ? {
                        label: msg.actionStart,
                        variant: 'primary',
                        disabled: busy,
                        loading: busy,
                        onClick: () => void handleToggleRoom(room, true),
                      }
                    : undefined
            }
          />
        );
      })}
    </AdapterWorkbenchShell>
  );
}
