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
  type WorkbenchHeroMetric,
  type WorkbenchHeroStatus,
  type WorkbenchStatusTone,
} from '@zhin.js/console-ui';
import { useLocale } from '@zhin.js/client';
import { BilibiliLiveAccountForm, validateBilibiliLiveForm } from './BilibiliLiveAccountForm.js';
import {
  ActivityIcon,
  CookieIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  MessageCircleIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RadioIcon,
  RefreshIcon,
  ShieldCheckIcon,
  SquareIcon,
  TrashIcon,
  TvIcon,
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

function railStatusTone(room: BilibiliLiveMergedRoom): WorkbenchStatusTone {
  if (room.circuitBreaker || room.startFailure || room.summary?.lastError || room.summary?.startFailure) {
    return 'danger';
  }
  if (room.summary?.connected || (room.started && room.open)) return 'online';
  if (room.started || room.desiredEnabled) return 'warning';
  return 'idle';
}

function railStatusPulse(room: BilibiliLiveMergedRoom): boolean {
  return Boolean(room.summary?.connected || (room.started && room.open) || room.desiredEnabled);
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
  const { locale: detectedLocale } = useLocale();
  const locale = localeOverride ?? detectedLocale;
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

  const handleToggleRoom = async (room: BilibiliLiveMergedRoom) => {
    const cas = casSnapshot();
    if (!cas || !room.instanceId) return;
    const key = roomKey(room);
    setRowError(null);
    setActionNotice(null);
    const starting = !room.desiredEnabled;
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
        let expectedGeneration = cas.generation;
        let expectedRevision = cas.revision;
        for (const [idx, entry] of targets.entries()) {
          const res = await importBilibiliLiveEndpoint(pluginId, {
            id: entry.id,
            start: entry.desiredEnabled ?? false,
            expectedGeneration,
            expectedRevision,
            ...(confirmMigration && idx === 0 ? { confirmMigration: true } : {}),
          });
          if (res.runtime) {
            expectedGeneration = res.runtime.generation;
            expectedRevision = res.runtime.revision;
          }
        }
        setActionNotice(msg.driftImportSuccess);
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

  const heroStatus = useMemo<WorkbenchHeroStatus>(() => {
    if (stats.alerts > 0) {
      return { label: msg.heroStatusAttention, tone: 'danger', pulse: true };
    }
    if (stats.active > 0) {
      return { label: msg.heroStatusOnline, tone: 'online', pulse: true };
    }
    if (stats.starting > 0) {
      return { label: msg.heroStatusStarting, tone: 'warning', pulse: true };
    }
    return { label: msg.heroStatusIdle, tone: 'idle', pulse: false };
  }, [msg, stats.active, stats.alerts, stats.starting]);

  const heroMetrics = useMemo<readonly WorkbenchHeroMetric[]>(() => [
    {
      label: msg.metricRooms,
      value: rooms.length,
      hint: `${msg.metricEnabledPrefix} ${stats.enabled} ${msg.metricEnabledSuffix}`.trim(),
      tone: rooms.length > 0 ? 'primary' : 'default',
    },
    {
      label: msg.metricActive,
      value: stats.active,
      hint: msg.metricHeartbeatHint,
      tone: stats.active > 0 ? 'success' : 'default',
    },
    {
      label: msg.metricWritable,
      value: stats.writable,
      hint: msg.metricCookieHint,
      tone: stats.writable > 0 ? 'primary' : 'default',
    },
    {
      label: msg.metricAlert,
      value: stats.alerts,
      hint: msg.metricBreakerHint,
      tone: stats.alerts > 0 ? 'danger' : 'default',
    },
  ], [msg, rooms.length, stats.active, stats.alerts, stats.enabled, stats.writable]);

  const activeConnected = Boolean(selectedRoom?.summary?.connected || (selectedRoom?.started && selectedRoom?.open));
  const activeFailed = Boolean(
    selectedRoom?.startFailure || selectedRoom?.summary?.lastError || selectedRoom?.summary?.startFailure,
  );
  const activeBreaker = selectedRoom?.circuitBreaker ?? null;
  const activeCanWrite = selectedRoom?.canWrite ?? false;
  const activeSendMode = selectedRoom?.sendMode ?? workbench.defaults.sendMode;
  const activeMaxLength = selectedRoom?.maxLength ?? workbench.defaults.maxLength;
  const activeMaxChunks = selectedRoom?.maxChunks ?? workbench.defaults.maxChunks;
  const activeCooldownSec = selectedRoom?.minSendIntervalSec ?? workbench.defaults.minSendIntervalSec;

  const pipelineSteps = useMemo<readonly PipelineStep[]>(() => {
    const roomStepStatus: PipelineStepStatus = activeConnected
      ? 'ready'
      : activeFailed
        ? 'danger'
        : selectedRoom?.roomId
          ? 'active'
          : 'idle';
    const authStepStatus: PipelineStepStatus = activeCanWrite
      ? 'ready'
      : selectedRoom?.hasSessdata !== selectedRoom?.hasBiliJct
        ? 'warning'
        : 'idle';
    const streamStepStatus: PipelineStepStatus = activeBreaker
      ? 'danger'
      : activeConnected
        ? 'active'
        : 'idle';
    const dispatchStepStatus: PipelineStepStatus = activeBreaker
      ? 'danger'
      : activeSendMode === 'direct' && !activeCanWrite
        ? 'warning'
        : activeConnected
          ? 'ready'
          : 'idle';

    const roomValue = selectedRoom?.resolvedRoomId && selectedRoom.resolvedRoomId !== selectedRoom.roomId
      ? `${selectedRoom.roomId ?? '—'} → ${selectedRoom.resolvedRoomId}`
      : (selectedRoom?.roomId ?? msg.pipeRoomUnset);

    const authValue = activeCanWrite
      ? (selectedRoom?.selfUid ? `UID ${selectedRoom.selfUid}` : msg.pipeAuthReady)
      : msg.pipeAuthAnonymous;

    const streamValue = activeBreaker
      ? msg.pipeBreakerTripped.replace('{code}', String(activeBreaker.code))
      : `${activeMaxLength}×${activeMaxChunks} · ${activeCooldownSec}s`;

    const dispatchValue = activeSendMode === 'direct'
      ? (activeCanWrite ? msg.pipeDispatchWritable : msg.pipeDispatchNoCookie)
      : msg.pipeDispatchListenOnly;

    return [
      {
        id: 'room',
        icon: <TvIcon />,
        title: msg.pipeRoomTitle,
        subtitle: msg.pipeRoomSub,
        value: roomValue,
        status: roomStepStatus,
      },
      {
        id: 'auth',
        icon: <CookieIcon />,
        title: msg.pipeAuthTitle,
        subtitle: msg.pipeAuthSub,
        value: authValue,
        status: authStepStatus,
      },
      {
        id: 'stream',
        icon: <ShieldCheckIcon />,
        title: msg.pipeStreamTitle,
        subtitle: msg.pipeStreamSub,
        value: streamValue,
        status: streamStepStatus,
      },
      {
        id: 'dispatch',
        icon: <MessageCircleIcon />,
        title: msg.pipeDispatchTitle,
        subtitle: msg.pipeDispatchSub,
        value: dispatchValue,
        status: dispatchStepStatus,
      },
    ];
  }, [
    activeBreaker,
    activeCanWrite,
    activeConnected,
    activeCooldownSec,
    activeFailed,
    activeMaxChunks,
    activeMaxLength,
    activeSendMode,
    msg,
    selectedRoom?.hasBiliJct,
    selectedRoom?.hasSessdata,
    selectedRoom?.resolvedRoomId,
    selectedRoom?.roomId,
    selectedRoom?.selfUid,
  ]);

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

  return (
    <ContentStack gap="section">
      <WorkbenchHero
        tone="cyan"
        icon={<RadioIcon />}
        title={msg.heroTitle}
        subtitle={msg.heroSubtitle}
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">{msg.heroProtocolBadge}</Badge>
            <Badge variant={stats.tripped > 0 ? 'destructive' : stats.writable > 0 ? 'success' : 'secondary'}>
              {stats.tripped > 0
                ? msg.heroTrippedBadge
                : stats.writable > 0
                  ? msg.heroWritableBadge
                  : msg.heroAnonymousBadge}
            </Badge>
          </>
        )}
        actions={(
          <>
            <Button
              type="button"
              variant="white"
              size="sm"
              loading={refreshing}
              onClick={() => void loadAll()}
              className="console-touch"
            >
              <RefreshIcon />
              {msg.heroRefreshBtn}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={openAddDrawer}
              className="console-touch"
            >
              <PlusIcon />
              {msg.heroConnectBtn}
            </Button>
          </>
        )}
        metrics={heroMetrics}
      />

      {pageError ? (
        <ErrorAlert error={pageError} onRetry={() => void loadAll()} />
      ) : null}

      {rowError ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{rowError}</AlertDescription>
        </Alert>
      ) : null}

      {actionNotice ? (
        <Banner tone="neutral">{actionNotice}</Banner>
      ) : null}

      {status.needsMigration ? (
        <Banner
          tone="warn"
          action={
            status.canMigrate ? (
              <Button
                type="button"
                variant="white"
                size="sm"
                onClick={() => promptMigrationConfirm(handleDefaultMigrationConfirm)}
                className="console-touch"
              >
                {msg.migrationConfirmAction}
              </Button>
            ) : undefined
          }
        >
          {msg.migrationBanner}
        </Banner>
      ) : null}

      {drift.hasDivergence && status.canManage ? (
        <Banner
          tone="warn"
          action={(
            <ContentStack direction="row" gap="tight" wrap>
              {drift.canImport && drift.entries.some((e) => e.kind === 'config_only' || e.kind === 'changed') ? (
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
          )}
        >
          {msg.driftBanner}
        </Banner>
      ) : null}

      <PipelineFlow
        title={msg.pipelineTitle}
        description={
          selectedRoom
            ? `${selectedRoom.id} · ${selectedRoom.resolvedRoomId ?? selectedRoom.roomId ?? '—'}`
            : msg.pipelineDefaultDesc
        }
        actions={(
          <Badge variant={activeBreaker ? 'destructive' : activeSendMode === 'direct' ? 'info' : 'secondary'}>
            {activeBreaker
              ? msg.statusTripped
              : activeSendMode === 'direct'
                ? msg.sendModeDirect
                : msg.sendModeOff}
          </Badge>
        )}
        steps={pipelineSteps}
      />

      <MasterDetailWorkbench
        railWidth="default"
        railHeader={(
          <div className="flex items-center justify-between gap-2">
            <span className="text-md font-medium text-foreground">{msg.railHeading}</span>
            <Badge variant="neutral">
              <span className="tabular-nums">{rooms.length}</span>
            </Badge>
          </div>
        )}
        rail={
          rooms.length === 0 ? (
            <EmptyState
              compact
              illustration="messages"
              title={msg.railEmptyTitle}
              description={msg.railEmptyDesc}
            />
          ) : (
            <div className="flex flex-col gap-1">
              {rooms.map((room) => {
                const key = roomKey(room);
                const busy = Boolean(rowBusyKey && rowBusyKey === key);
                const isSelected = selectedKeyResolved === key;
                const roomSubtitle = room.resolvedRoomId && room.resolvedRoomId !== room.roomId
                  ? `${room.roomId ?? '—'} → ${room.resolvedRoomId}`
                  : (room.roomId ?? msg.railRoomUnset);

                return (
                  <BotRailItem
                    key={key}
                    icon={<RadioIcon />}
                    title={room.id}
                    subtitle={roomSubtitle}
                    status={{
                      tone: railStatusTone(room),
                      pulse: railStatusPulse(room),
                      label: roomStatusLabel(room, msg),
                    }}
                    badge={(
                      <Badge variant={room.circuitBreaker ? 'destructive' : room.sendMode === 'direct' ? 'info' : 'neutral'}>
                        {room.circuitBreaker
                          ? msg.railBadgeTripped
                          : room.sendMode === 'direct'
                            ? msg.railBadgeDirect
                            : msg.railBadgeOff}
                      </Badge>
                    )}
                    actions={
                      <Switch
                        checked={room.desiredEnabled}
                        disabled={busy || !status.canManage || !room.instanceId}
                        aria-label={msg.railSwitchAria.replace('{id}', room.id)}
                        onCheckedChange={() => void handleToggleRoom(room)}
                      />
                    }
                    selected={isSelected}
                    onClick={() => setSelectedKey(key)}
                  />
                );
              })}
            </div>
          )
        }
        railFooter={(
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={openAddDrawer}
            className="w-full console-touch"
          >
            <PlusIcon />
            {msg.railAddBtn}
          </Button>
        )}
        stage={(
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

                          {selectedRoom.circuitBreaker ? (
                            <Alert variant="destructive">
                              <AlertDescription>
                                {msg.diagBreakerTrippedDesc
                                  .replace('{code}', String(selectedRoom.circuitBreaker.code))
                                  .replace('{message}', selectedRoom.circuitBreaker.message)}
                              </AlertDescription>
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
                ) : (
                  <EmptyState
                    illustration="messages"
                    title={msg.emptyTitle}
                    description={msg.emptyDesc}
                    action={{
                      label: msg.heroConnectBtn,
                      onSelect: openAddDrawer,
                      variant: 'primary',
                    }}
                    presets={(
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setStageTab('guide')}
                        className="console-touch"
                      >
                        {msg.emptyGuideBtn}
                      </Button>
                    )}
                  />
                )}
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
                      {drift.canImport && status.canManage && drift.entries.some((e) => e.kind === 'config_only' || e.kind === 'changed') ? (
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
        )}
      />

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
    </ContentStack>
  );
}
