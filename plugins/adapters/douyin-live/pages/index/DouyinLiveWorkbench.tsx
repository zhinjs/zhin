import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { DouyinLiveAccountForm, validateDouyinLiveForm } from './DouyinLiveAccountForm.js';
import {
  ActivityIcon,
  CookieIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  MessageCircleIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshIcon,
  ShieldCheckIcon,
  SignatureIcon,
  SquareIcon,
  TrashIcon,
  TvIcon,
} from './icons.js';
import { DOUYIN_LIVE_WORKBENCH_MESSAGES } from './messages.js';
import {
  buildDouyinLiveSaveValues,
  callConsoleRpc,
  callPluginRpc,
  ConsoleRpcError,
  describeDouyinLiveError,
  emptyDouyinLiveFormValues,
  formValuesFromDouyinLiveRoom,
  importDouyinLiveEndpoint,
  mergeDouyinLiveRooms,
  normalizeDouyinLiveDrift,
  normalizeDouyinLiveStatus,
  normalizeDouyinLiveWorkbench,
  normalizeEndpointSummaries,
  resolveDouyinLivePluginId,
  testDouyinLiveEndpoint,
  writebackDouyinLiveEndpoints,
} from './rpc.js';
import type {
  AdapterConsoleStatusResponse,
  AdapterDriftReport,
  AdapterMutationResult,
  DouyinLiveAccountFormValues,
  DouyinLiveDriftStatus,
  DouyinLiveMergedRoom,
  DouyinLiveNormalizedStatus,
  DouyinLiveNormalizedWorkbench,
  DouyinLiveTestFeedback,
  DouyinLiveWorkbenchResponse,
} from './types.js';

export interface DouyinLiveWorkbenchProps {
  readonly refreshKey?: string | number;
  readonly initialStatus?: Partial<AdapterConsoleStatusResponse> | null;
  readonly initialWorkbench?: Partial<DouyinLiveWorkbenchResponse> | null;
  readonly initialEndpoints?: unknown;
  readonly initialDrift?: Partial<AdapterDriftReport> | null;
  readonly initialTestFeedback?: Readonly<Record<string, DouyinLiveTestFeedback>>;
  readonly pluginIdOverride?: string;
  readonly localeOverride?: 'zh-CN' | 'en';
}

type DouyinMessages =
  | typeof DOUYIN_LIVE_WORKBENCH_MESSAGES['zh-CN']
  | typeof DOUYIN_LIVE_WORKBENCH_MESSAGES['en'];

function roomKey(room: Pick<DouyinLiveMergedRoom, 'id' | 'instanceId'>): string {
  return room.instanceId ?? room.id;
}

function roomConsoleStatus(room: DouyinLiveMergedRoom): ConsoleStatus {
  if (room.startFailure || room.summary?.lastError || room.summary?.startFailure) {
    return 'danger';
  }
  if (room.summary?.connected || (room.started && room.open)) return 'ok';
  if (room.started || room.desiredEnabled) return 'progress';
  return 'neutral';
}

function railStatusTone(room: DouyinLiveMergedRoom): WorkbenchStatusTone {
  const status = roomConsoleStatus(room);
  if (status === 'danger') return 'danger';
  if (status === 'ok') return 'online';
  if (status === 'progress') return 'warning';
  return 'idle';
}

function railStatusPulse(room: DouyinLiveMergedRoom): boolean {
  const tone = railStatusTone(room);
  return tone === 'online' || tone === 'warning' || tone === 'danger';
}

function roomStatusLabel(room: DouyinLiveMergedRoom, msg: DouyinMessages): string {
  if (room.startFailure || room.summary?.lastError || room.summary?.startFailure) {
    return msg.statusFailed;
  }
  if (room.summary?.connected || (room.started && room.open)) return msg.statusOnline;
  if (room.startPhase === 'retrying') return msg.statusRetrying;
  if (room.started || room.desiredEnabled) return msg.statusStarting;
  return msg.statusStopped;
}

function isMigrationConflict(error: unknown): boolean {
  return error instanceof ConsoleRpcError && error.code === 'conflict';
}

function buildScopeChatHref(roomId: string): string {
  return `/scope/douyin-live/${encodeURIComponent(roomId)}`;
}

export function DouyinLiveWorkbench({
  refreshKey,
  initialStatus,
  initialWorkbench,
  initialEndpoints,
  initialDrift,
  initialTestFeedback,
  pluginIdOverride,
  localeOverride,
}: DouyinLiveWorkbenchProps) {
  const { locale: clientLocale } = useLocale();
  const locale = localeOverride ?? (clientLocale === 'en' ? 'en' : 'zh-CN');
  const msg = DOUYIN_LIVE_WORKBENCH_MESSAGES[locale];

  const [pluginId, setPluginId] = useState<string>(pluginIdOverride ?? 'douyin-live');
  const [status, setStatus] = useState<DouyinLiveNormalizedStatus>(() =>
    normalizeDouyinLiveStatus(initialStatus),
  );
  const [workbench, setWorkbench] = useState<DouyinLiveNormalizedWorkbench>(() =>
    normalizeDouyinLiveWorkbench(initialWorkbench),
  );
  const [summaries, setSummaries] = useState(() => normalizeEndpointSummaries(initialEndpoints));
  const [drift, setDrift] = useState<DouyinLiveDriftStatus>(() =>
    normalizeDouyinLiveDrift(initialDrift),
  );
  const [loading, setLoading] = useState<boolean>(
    initialStatus === undefined && initialWorkbench === undefined,
  );
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [stageTab, setStageTab] = useState<'runtime' | 'guide'>('runtime');
  const [rowBusyKey, setRowBusyKey] = useState<string | null>(null);
  const [probeBusyKey, setProbeBusyKey] = useState<string | null>(null);
  const [driftBusy, setDriftBusy] = useState(false);
  const [testFeedback, setTestFeedback] = useState<Readonly<Record<string, DouyinLiveTestFeedback>>>(
    () => initialTestFeedback ?? {},
  );

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<'add' | 'edit' | 'replace'>('add');
  const [editingRoom, setEditingRoom] = useState<DouyinLiveMergedRoom | null>(null);
  const [formValues, setFormValues] = useState<DouyinLiveAccountFormValues>(() =>
    emptyDouyinLiveFormValues(normalizeDouyinLiveWorkbench(initialWorkbench).defaults),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [formSubmitting, setFormSubmitting] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<DouyinLiveMergedRoom | null>(null);
  const [migrationPending, setMigrationPending] = useState<(() => Promise<void>) | null>(null);

  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const rooms = useMemo(
    () => mergeDouyinLiveRooms(status, workbench, summaries),
    [status, workbench, summaries],
  );

  const selectedRoom = useMemo(() => {
    if (rooms.length === 0) return null;
    if (selectedKey) {
      const matched = rooms.find((room) => roomKey(room) === selectedKey || room.id === selectedKey);
      if (matched) return matched;
    }
    return rooms[0] ?? null;
  }, [rooms, selectedKey]);

  useEffect(() => {
    if (rooms.length === 0) {
      if (selectedKey !== null) setSelectedKey(null);
      return;
    }
    if (!selectedKey || !rooms.some((room) => roomKey(room) === selectedKey)) {
      setSelectedKey(roomKey(rooms[0]!));
    }
  }, [rooms, selectedKey]);

  const loadAll = useCallback(
    async (opts?: { readonly silent?: boolean; readonly signal?: AbortSignal }) => {
      const seq = ++requestSeqRef.current;
      if (opts?.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setLoadError(null);

      try {
        const resolvedId = pluginIdOverride ?? (await resolveDouyinLivePluginId(opts?.signal));
        if (!mountedRef.current || requestSeqRef.current !== seq) return;
        setPluginId(resolvedId);

        const [statusRes, wbRes, endpointRes, driftRes] = await Promise.all([
          callPluginRpc<AdapterConsoleStatusResponse>(resolvedId, 'status', {}, opts?.signal),
          callPluginRpc<DouyinLiveWorkbenchResponse>(resolvedId, 'workbench', {}, opts?.signal).catch(
            () => null,
          ),
          callConsoleRpc<unknown>('endpoint.list', undefined, opts?.signal).catch(() => null),
          callPluginRpc<AdapterDriftReport>(resolvedId, 'endpoint-drift', {}, opts?.signal).catch(
            () => null,
          ),
        ]);
        if (!mountedRef.current || requestSeqRef.current !== seq) return;

        setStatus(normalizeDouyinLiveStatus(statusRes));
        if (wbRes) setWorkbench(normalizeDouyinLiveWorkbench(wbRes));
        if (endpointRes !== null) setSummaries(normalizeEndpointSummaries(endpointRes));
        if (driftRes) setDrift(normalizeDouyinLiveDrift(driftRes));
      } catch (error) {
        if (!mountedRef.current || requestSeqRef.current !== seq) return;
        if (opts?.signal?.aborted) return;
        setLoadError(describeDouyinLiveError(error, locale, msg.heroRefreshBtn));
      } finally {
        if (mountedRef.current && requestSeqRef.current === seq) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [locale, msg.heroRefreshBtn, pluginIdOverride],
  );

  useEffect(() => {
    const hasInitial = initialStatus !== undefined || initialWorkbench !== undefined;
    if (hasInitial && refreshKey === undefined) return;
    const controller = new AbortController();
    void loadAll({ silent: hasInitial, signal: controller.signal });
    return () => {
      controller.abort();
    };
  }, [initialStatus, initialWorkbench, loadAll, refreshKey]);

  const casSnapshot = (): { readonly generation: number; readonly revision: number | null } | null => {
    if (status.generation === undefined) return null;
    return { generation: status.generation, revision: status.revision };
  };

  const promptMigrationConfirm = (action: () => Promise<void>) => {
    setMigrationPending(() => action);
  };

  const openAddDrawer = () => {
    setDrawerMode('add');
    setEditingRoom(null);
    setFormValues(emptyDouyinLiveFormValues(workbench.defaults));
    setFormError(null);
    setDrawerOpen(true);
  };

  const openEditDrawer = (room: DouyinLiveMergedRoom, mode: 'edit' | 'replace' = 'edit') => {
    setDrawerMode(mode);
    setEditingRoom(room);
    setFormValues(formValuesFromDouyinLiveRoom(room));
    setFormError(null);
    setDrawerOpen(true);
  };

  const handleDrawerSubmit = async (effectiveOp: 'add' | 'update' | 'replace') => {
    const validationErr = validateDouyinLiveForm(formValues, msg, workbench.defaults);
    if (validationErr) {
      setFormError(validationErr);
      return;
    }

    const cas = casSnapshot();
    if (!cas) {
      setFormError(msg.unavailableHint);
      return;
    }

    const id = formValues.id.trim();
    const values = buildDouyinLiveSaveValues(formValues, workbench.defaults);
    setFormSubmitting(true);
    setFormError(null);
    setRowError(null);
    setActionNotice(null);

    const wasRunning = Boolean(
      editingRoom?.desiredEnabled
      || editingRoom?.started
      || editingRoom?.open
      || editingRoom?.summary?.connected,
    );

    const resolveCreatedEndpoint = (mutationRes: AdapterMutationResult) =>
      mutationRes.runtime?.endpoints?.find(
        (ep) => (ep.endpointId ?? ep.id) === id && !ep.removed && !ep.retiring,
      );

    const runMutation = async (confirmMigration: boolean) => {
      if (effectiveOp === 'add') {
        const res = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-add', {
          id,
          expectedGeneration: cas.generation,
          expectedRevision: cas.revision,
          values,
          ...(confirmMigration ? { confirmMigration: true } : {}),
        });
        if (formValues.startAfterAdd) {
          const created = resolveCreatedEndpoint(res);
          const startInstanceId = created?.instanceId ?? res.instanceId;
          if (!created?.desiredEnabled) {
            await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-start', {
              id: created?.endpointId ?? res.endpointId ?? id,
              ...(startInstanceId ? { instanceId: startInstanceId } : {}),
              expectedGeneration: res.runtime.generation,
              expectedRevision: res.runtime.revision,
            });
          }
        }
        setActionNotice(msg.addedNotice.replace('{id}', id));
      } else if (effectiveOp === 'replace') {
        if (!editingRoom?.instanceId) throw new Error(msg.unavailableHint);
        const res = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-replace', {
          id,
          instanceId: editingRoom.instanceId,
          expectedGeneration: cas.generation,
          expectedRevision: cas.revision,
          values,
          ...(confirmMigration ? { confirmMigration: true } : {}),
        });
        if (wasRunning) {
          const created = resolveCreatedEndpoint(res);
          const startInstanceId = created?.instanceId ?? res.instanceId;
          if (!created?.desiredEnabled) {
            await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-start', {
              id: created?.endpointId ?? res.endpointId ?? id,
              ...(startInstanceId ? { instanceId: startInstanceId } : {}),
              expectedGeneration: res.runtime.generation,
              expectedRevision: res.runtime.revision,
            });
          }
        }
        setActionNotice(msg.replacedNotice.replace('{id}', id));
      } else {
        if (!editingRoom?.instanceId) throw new Error(msg.unavailableHint);
        await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-update', {
          id,
          instanceId: editingRoom.instanceId,
          expectedGeneration: cas.generation,
          expectedRevision: cas.revision,
          values,
          ...(confirmMigration ? { confirmMigration: true } : {}),
        });
        setActionNotice(msg.updatedNotice.replace('{id}', id));
      }

      if (!mountedRef.current) return;
      setDrawerOpen(false);
      await loadAll({ silent: true });
    };

    try {
      await runMutation(false);
    } catch (error) {
      if (!mountedRef.current) return;
      if (isMigrationConflict(error) && status.canMigrate) {
        setDrawerOpen(false);
        promptMigrationConfirm(() => runMutation(true));
        return;
      }
      setFormError(describeDouyinLiveError(error, locale, msg.formSubmitEdit));
    } finally {
      if (mountedRef.current) setFormSubmitting(false);
    }
  };

  const handleToggleRoom = async (room: DouyinLiveMergedRoom) => {
    if (!room.instanceId) return;
    const cas = casSnapshot();
    if (!cas) {
      setRowError(msg.unavailableHint);
      return;
    }
    const key = roomKey(room);
    const enabling = !room.desiredEnabled;
    const method = enabling ? 'endpoint-start' : 'endpoint-stop';

    setRowBusyKey(key);
    setRowError(null);
    setActionNotice(null);

    const execute = async (confirmMigration: boolean) => {
      await callPluginRpc<AdapterMutationResult>(pluginId, method, {
        id: room.id,
        instanceId: room.instanceId,
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
        ...(confirmMigration ? { confirmMigration: true } : {}),
      });
      setActionNotice(
        (enabling ? msg.startedNotice : msg.stoppedNotice).replace('{id}', room.id),
      );
      await loadAll({ silent: true });
    };

    try {
      await execute(false);
    } catch (error) {
      if (!mountedRef.current) return;
      if (isMigrationConflict(error) && status.canMigrate) {
        promptMigrationConfirm(() => execute(true));
        return;
      }
      setRowError(describeDouyinLiveError(error, locale, enabling ? msg.actionStart : msg.actionStop));
    } finally {
      if (mountedRef.current) setRowBusyKey(null);
    }
  };

  const handleTestEndpoint = async (room: DouyinLiveMergedRoom) => {
    const key = roomKey(room);
    const endpointKey = room.canonicalId ?? room.id;
    setProbeBusyKey(key);
    setRowError(null);
    setActionNotice(null);
    try {
      const res = await testDouyinLiveEndpoint(status.adapterKey, endpointKey);
      if (!mountedRef.current) return;
      const ok = Boolean(res.reachable ?? res.connected);
      const message = res.message || (ok ? msg.probeHealthyMsg : msg.probeFailedMsg);
      setTestFeedback((prev) => ({
        ...prev,
        [key]: {
          accountKey: key,
          ...(room.instanceId ? { instanceId: room.instanceId } : {}),
          endpointKey,
          ok,
          reachable: Boolean(res.reachable),
          connected: Boolean(res.connected),
          ...(typeof res.latencyMs === 'number' ? { latencyMs: res.latencyMs } : {}),
          ...(res.phase ? { phase: res.phase } : {}),
          ...(res.transportState ? { transportState: res.transportState } : {}),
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
      const errText = describeDouyinLiveError(error, locale, msg.actionTest);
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
          const res = await importDouyinLiveEndpoint(pluginId, {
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
      setRowError(describeDouyinLiveError(error, locale, msg.driftImportBtn));
    }
  };

  const handleWriteback = async () => {
    if (rooms.length === 0) return;
    setRowError(null);
    setActionNotice(null);
    setDriftBusy(true);
    try {
      const res = await writebackDouyinLiveEndpoints(pluginId, {
        ids: rooms.map((room) => room.id),
        ...(status.generation !== undefined ? { expectedGeneration: status.generation } : {}),
      });
      setActionNotice(res?.message ?? msg.driftWritebackSuccess);
      await loadAll({ silent: true });
    } catch (error) {
      setRowError(describeDouyinLiveError(error, locale, msg.driftWritebackBtn));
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
      await importDouyinLiveEndpoint(pluginId, {
        id: status.configured[0].id,
        start: false,
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
        confirmMigration: true,
      });
      await loadAll({ silent: true });
    }
  };

  const enabledCount = rooms.filter((room) => room.desiredEnabled).length;
  const liveCount = rooms.filter((room) => room.summary?.connected || (room.started && room.open)).length;
  const signedCount = rooms.filter((room) => room.canSign).length;
  const alertCount = rooms.filter(
    (room) => Boolean(room.startFailure || room.summary?.lastError || room.summary?.startFailure),
  ).length;

  const heroStatus: WorkbenchHeroStatus = useMemo(() => {
    if (alertCount > 0) return { tone: 'danger', pulse: true, label: msg.heroStatusAttention };
    if (liveCount > 0) return { tone: 'online', pulse: true, label: msg.heroStatusOnline };
    if (enabledCount > 0) return { tone: 'warning', pulse: true, label: msg.heroStatusStarting };
    return { tone: 'idle', label: msg.heroStatusIdle };
  }, [alertCount, enabledCount, liveCount, msg]);

  const heroMetrics: readonly WorkbenchHeroMetric[] = useMemo(
    () => [
      {
        label: msg.metricRooms,
        value: rooms.length,
        hint: `${msg.metricEnabledPrefix} ${enabledCount}${msg.metricEnabledSuffix ? ` ${msg.metricEnabledSuffix}` : ''}`,
        tone: rooms.length > 0 ? 'primary' : 'default',
      },
      {
        label: msg.metricActive,
        value: liveCount,
        hint: msg.metricListenHint,
        tone: liveCount > 0 ? 'success' : 'default',
      },
      {
        label: msg.metricSigned,
        value: signedCount,
        hint: msg.metricSignerHint,
        tone: signedCount > 0 ? 'primary' : 'default',
      },
      {
        label: msg.metricAlerts,
        value: alertCount,
        hint: msg.metricFailureHint,
        tone: alertCount > 0 ? 'danger' : 'default',
      },
    ],
    [alertCount, enabledCount, liveCount, msg, rooms.length, signedCount],
  );

  const activeConnected = Boolean(
    selectedRoom?.summary?.connected || (selectedRoom?.started && selectedRoom?.open),
  );
  const activeFailed = Boolean(
    selectedRoom?.startFailure || selectedRoom?.summary?.lastError || selectedRoom?.summary?.startFailure,
  );
  const activeSendMode = selectedRoom?.sendMode ?? workbench.defaults.sendMode;
  const activeSigned = selectedRoom?.canSign ?? Boolean(workbench.defaults.signerUrl);

  const pipelineSteps: readonly PipelineStep[] = useMemo(() => {
    const roomStepStatus: PipelineStepStatus = selectedRoom?.roomId ? 'ready' : 'idle';
    const roomValue = selectedRoom?.roomId
      ? selectedRoom.internalRoomId && selectedRoom.internalRoomId !== selectedRoom.roomId
        ? `${selectedRoom.roomId} → ${selectedRoom.internalRoomId}`
        : selectedRoom.roomId
      : msg.pipeRoomUnset;

    const hasCred = Boolean(selectedRoom?.hasCookie || selectedRoom?.hasTtwid);
    const authStepStatus: PipelineStepStatus = activeSigned || hasCred ? 'ready' : 'warning';
    const authValue = selectedRoom
      ? selectedRoom.hasCookie
        ? selectedRoom.canSign
          ? msg.pipeAuthCookieSigned
          : msg.pipeAuthCookieOnly
        : selectedRoom.canSign
          ? msg.pipeAuthGuestSigned
          : msg.pipeAuthGuestOnly
      : msg.pipeAuthGuestOnly;

    const streamStepStatus: PipelineStepStatus = activeFailed
      ? 'danger'
      : activeConnected
        ? 'ready'
        : selectedRoom?.desiredEnabled
          ? 'active'
          : 'idle';
    const streamValue = activeFailed
      ? msg.statusFailed
      : activeConnected
        ? msg.pipeStreamOpen
        : msg.pipeStreamIdle;

    const dispatchStepStatus: PipelineStepStatus = activeSendMode === 'direct'
      ? 'warning'
      : activeConnected
        ? 'ready'
        : 'idle';
    const dispatchValue = activeSendMode === 'direct'
      ? msg.pipeDispatchReserved
      : msg.pipeDispatchReadonly;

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
        icon: activeSigned ? <SignatureIcon /> : <CookieIcon />,
        title: msg.pipeAuthTitle,
        subtitle: msg.pipeAuthSub,
        value: authValue,
        status: authStepStatus,
      },
      {
        id: 'stream',
        icon: <ActivityIcon />,
        title: msg.pipeStreamTitle,
        subtitle: msg.pipeStreamSub,
        value: streamValue,
        status: streamStepStatus,
      },
      {
        id: 'dispatch',
        icon: <ShieldCheckIcon />,
        title: msg.pipeDispatchTitle,
        subtitle: msg.pipeDispatchSub,
        value: dispatchValue,
        status: dispatchStepStatus,
      },
    ];
  }, [activeConnected, activeFailed, activeSendMode, activeSigned, msg, selectedRoom]);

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
  const selectedChatHref = selectedRoom ? buildScopeChatHref(selectedRoom.id) : '/scope/douyin-live';
  const selectedStatsText = selectedRoom?.summary?.messageStats
    ? `↑ ${selectedRoom.summary.messageStats.sent} · ↓ ${selectedRoom.summary.messageStats.received}`
    : '—';

  const cookieStateText = selectedRoom
    ? selectedRoom.hasCookie
      ? selectedRoom.hasTtwid
        ? msg.cookieConfiguredTtwidReady
        : msg.cookieConfiguredNoTtwid
      : selectedRoom.hasTtwid
        ? msg.cookieGuestTtwidReady
        : msg.cookieGuestPending
    : '—';

  const signerText = selectedRoom?.signerUrl ?? selectedRoom?.signerHost ?? msg.signerNotConfigured;

  const stageKvItems: KeyValueItem[] = selectedRoom
    ? [
        { key: 'roomId', label: msg.fieldWebRid, value: <CodeText>{selectedRoom.roomId ?? '—'}</CodeText> },
        {
          key: 'internalRoomId',
          label: msg.fieldInternalRoomId,
          value: selectedRoom.internalRoomId
            ? <CodeText>{selectedRoom.internalRoomId}</CodeText>
            : msg.internalRoomUnresolved,
          muted: !selectedRoom.internalRoomId,
        },
        {
          key: 'cookie',
          label: msg.fieldCookieState,
          value: cookieStateText,
          muted: !selectedRoom.hasCookie && !selectedRoom.hasTtwid,
        },
        {
          key: 'signer',
          label: msg.fieldSignerState,
          value: selectedRoom.canSign
            ? <CodeText className="break-all">{signerText}</CodeText>
            : signerText,
          muted: !selectedRoom.canSign,
        },
        {
          key: 'sendMode',
          label: msg.fieldSendMode,
          value: selectedRoom.sendMode === 'direct' ? msg.sendModeDirect : msg.sendModeOff,
        },
        {
          key: 'limit',
          label: msg.fieldDanmakuLimit,
          value: (
            <span className="tabular-nums">
              <CodeText>{`${selectedRoom.maxLength} × ${selectedRoom.maxChunks} / ${selectedRoom.minSendIntervalSec}s`}</CodeText>
            </span>
          ),
        },
        {
          key: 'prefix',
          label: msg.fieldPrefix,
          value: <CodeText>{selectedRoom.commandPrefix || msg.prefixUnrestricted}</CodeText>,
          muted: !selectedRoom.commandPrefix,
        },
        { key: 'stats', label: msg.fieldStats, value: selectedStatsText },
      ]
    : [];

  return (
    <ContentStack gap="section">
      <WorkbenchHero
        tone="amber"
        icon={<TvIcon />}
        title={msg.heroTitle}
        subtitle={msg.heroSubtitle}
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">{msg.heroProtocolBadge}</Badge>
            <Badge variant="info">{msg.heroListenOnlyBadge}</Badge>
            {signedCount > 0 ? (
              <Badge variant="success">{msg.heroSignedBadge}</Badge>
            ) : rooms.length > 0 ? (
              <Badge variant="neutral">{msg.heroGuestBadge}</Badge>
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
              onClick={() => void loadAll({ silent: true })}
              className="console-touch"
            >
              <RefreshIcon />
              {msg.heroRefreshBtn}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!status.canAdd || !status.canManage}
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

      {loadError ? (
        <ErrorAlert
          error={loadError}
          onRetry={() => void loadAll({ silent: true })}
        />
      ) : null}

      {rowError ? <ErrorAlert error={rowError} /> : null}

      {actionNotice ? (
        <Banner tone="neutral">{actionNotice}</Banner>
      ) : null}

      {!status.canManage && rooms.length === 0 ? (
        <Banner tone="warn">{msg.unavailableBanner}</Banner>
      ) : null}

      {status.needsMigration && status.canMigrate ? (
        <Banner
          tone="warn"
          action={
            status.canManage ? (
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
            ? `${selectedRoom.id} · ${selectedRoom.internalRoomId ?? selectedRoom.roomId ?? '—'}`
            : msg.pipelineDefaultDesc
        }
        actions={(
          <Badge variant={activeSendMode === 'direct' ? 'warning' : 'success'}>
            {activeSendMode === 'direct' ? msg.railBadgeReserved : msg.railBadgeReadonly}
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
                const roomSubtitle = room.internalRoomId && room.internalRoomId !== room.roomId
                  ? `${room.roomId ?? '—'} → ${room.internalRoomId}`
                  : (room.roomId ?? msg.railRoomUnset);

                return (
                  <BotRailItem
                    key={key}
                    icon={<TvIcon />}
                    title={room.id}
                    subtitle={roomSubtitle}
                    status={{
                      tone: railStatusTone(room),
                      pulse: railStatusPulse(room),
                      label: roomStatusLabel(room, msg),
                    }}
                    badge={(
                      <Badge variant={room.sendMode === 'direct' ? 'warning' : 'neutral'}>
                        {room.sendMode === 'direct' ? msg.railBadgeReserved : msg.railBadgeReadonly}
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
            disabled={!status.canAdd || !status.canManage}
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
                            <Badge variant={selectedRoom.sendMode === 'direct' ? 'warning' : 'success'}>
                              {selectedRoom.sendMode === 'direct' ? msg.sendModeDirect : msg.sendModeOff}
                            </Badge>
                            <Badge variant={selectedRoom.canSign ? 'info' : 'neutral'}>
                              {selectedRoom.canSign ? msg.heroSignedBadge : msg.heroGuestBadge}
                            </Badge>
                          </ContentStack>

                          <ContentStack direction="row" gap="tight" align="center" wrap>
                            {selectedRoom.instanceId && status.canManage ? (
                              <Button
                                type="button"
                                variant={selectedRoom.desiredEnabled ? 'secondary' : 'primary'}
                                size="sm"
                                loading={selectedBusy}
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
                              disabled={selectedBusy}
                              onClick={() => void handleTestEndpoint(selectedRoom)}
                              className="console-touch"
                            >
                              <ActivityIcon />
                              {msg.actionTest}
                            </Button>

                            <Button
                              asChild
                              variant="white"
                              size="sm"
                              className="console-touch"
                            >
                              <a href={selectedChatHref}>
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

                          {selectedRoom.sendMode === 'direct' ? (
                            <Alert variant="warning">
                              <AlertDescription>{msg.diagOutboundReservedDesc}</AlertDescription>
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
                              <span className="text-sm font-medium text-foreground">{msg.diagOutboundTitle}</span>
                              <Badge variant={selectedRoom.sendMode === 'direct' ? 'warning' : 'success'}>
                                {selectedRoom.sendMode === 'direct' ? msg.diagOutboundReservedBadge : msg.diagOutboundSafeBadge}
                              </Badge>
                            </div>
                            <span className="text-xs text-muted-foreground">
                              {selectedRoom.sendMode === 'direct'
                                ? msg.diagOutboundReservedDesc
                                : msg.diagOutboundSafeDesc}
                            </span>
                          </div>

                          <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-medium text-foreground">{msg.diagSignerTitle}</span>
                              <Badge variant={selectedRoom.canSign ? 'success' : 'secondary'}>
                                {selectedRoom.canSign ? msg.diagSignerReadyBadge : msg.diagSignerMissingBadge}
                              </Badge>
                            </div>
                            <span className="text-xs text-muted-foreground">
                              {selectedRoom.canSign
                                ? msg.diagSignerReadyDesc.replace('{host}', selectedRoom.signerHost ?? selectedRoom.signerUrl ?? '—')
                                : msg.diagSignerMissingDesc}
                            </span>
                          </div>

                          <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-medium text-foreground">{msg.diagAuthTitle}</span>
                              <Badge variant={selectedRoom.hasCookie ? 'info' : 'neutral'}>
                                {selectedRoom.hasCookie ? msg.diagAuthCookieBadge : msg.diagAuthGuestBadge}
                              </Badge>
                            </div>
                            <span className="text-xs text-muted-foreground">
                              {selectedRoom.hasCookie ? msg.diagAuthDescWithCookie : msg.diagAuthDescGuest}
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
                        <span className="text-sm font-strong text-foreground">{msg.guideStep1Title}</span>
                        <span className="text-xs text-muted-foreground">{msg.guideStep1Desc}</span>
                      </div>
                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <span className="text-sm font-strong text-foreground">{msg.guideStep2Title}</span>
                        <span className="text-xs text-muted-foreground">{msg.guideStep2Desc}</span>
                      </div>
                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <span className="text-sm font-strong text-foreground">{msg.guideStep3Title}</span>
                        <span className="text-xs text-muted-foreground">{msg.guideStep3Desc}</span>
                      </div>
                    </Grid>
                  </CardContent>
                  {status.docsUrl ? (
                    <CardFooter>
                      <Button asChild variant="secondary" size="sm" className="console-touch">
                        <a href={status.docsUrl} target="_blank" rel="noreferrer">
                          <ExternalLinkIcon />
                          {msg.guideDocsLink}
                        </a>
                      </Button>
                    </CardFooter>
                  ) : null}
                </Card>

                <Card>
                  <CardHeader>
                    <ContentStack direction="row" gap="stack" align="center" justify="between" wrap>
                      <CardTitle>{msg.driftCardTitle}</CardTitle>
                      <Badge variant={drift.authority === 'snapshot' ? 'info' : 'secondary'}>
                        {`${msg.driftAuthorityLabel}: ${
                          drift.authority === 'snapshot'
                            ? msg.driftAuthoritySnapshot
                            : msg.driftAuthorityConfig
                        }`}
                      </Badge>
                    </ContentStack>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="stack">
                      <p className="text-sm text-muted-foreground">
                        {drift.hasDivergence ? msg.driftCardDescDiverged : msg.driftInSync}
                      </p>

                      {drift.entries.length > 0 ? (
                        <div className="flex flex-col gap-2">
                          {drift.entries.map((entry) => (
                            <div
                              key={`${entry.kind}:${entry.id}`}
                              className="flex items-center justify-between gap-2 rounded-sub bg-sunken p-3"
                            >
                              <CodeText>{entry.id}</CodeText>
                              <Badge variant={entry.kind === 'changed' ? 'warning' : 'neutral'}>
                                {entry.kind === 'config_only'
                                  ? msg.driftEntryConfigOnly
                                  : entry.kind === 'snapshot_only'
                                    ? msg.driftEntrySnapshotOnly
                                    : msg.driftEntryChanged}
                              </Badge>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </ContentStack>
                  </CardContent>
                  {status.canManage && (drift.canImport || drift.canWriteback) ? (
                    <CardFooter>
                      <ContentStack direction="row" gap="tight" wrap>
                        {drift.canImport &&
                        drift.entries.some((e) => e.kind === 'config_only' || e.kind === 'changed') ? (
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
                        {drift.canWriteback && rooms.length > 0 ? (
                          <Button
                            type="button"
                            variant="secondary"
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
        open={drawerOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && formSubmitting) return;
          setDrawerOpen(nextOpen);
        }}
        size="wide"
        title={
          drawerMode === 'add'
            ? msg.drawerAddTitle
            : drawerMode === 'replace'
              ? msg.drawerReplaceTitle
              : msg.drawerEditTitle
        }
        description={
          drawerMode === 'add'
            ? msg.drawerAddDesc
            : drawerMode === 'replace'
              ? msg.drawerReplaceDesc
              : msg.drawerEditDesc
        }
      >
        <DouyinLiveAccountForm
          mode={drawerMode}
          values={formValues}
          defaults={workbench.defaults}
          onChange={setFormValues}
          onSubmit={handleDrawerSubmit}
          onCancel={() => setDrawerOpen(false)}
          submitting={formSubmitting}
          error={formError}
          {...(editingRoom ? { originalId: editingRoom.id } : {})}
          submitLabel={
            drawerMode === 'add'
              ? msg.formSubmitAdd
              : drawerMode === 'replace'
                ? msg.formSubmitReplace
                : msg.formSubmitEdit
          }
          replaceLabel={msg.formSubmitReplace}
          idPrefix="douyin-live-drawer"
          {...(localeOverride ? { localeOverride } : {})}
        />
      </WorkbenchDrawer>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDeleteTarget(null);
        }}
        title={msg.deleteConfirmTitle}
        description={msg.deleteConfirmDesc.replace('{id}', deleteTarget?.id ?? '')}
        confirmLabel={msg.deleteConfirmBtn}
        cancelLabel={msg.cancelBtn}
        variant="destructive"
        onConfirm={handleConfirmDelete}
      />

      <ConfirmDialog
        open={Boolean(migrationPending)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setMigrationPending(null);
        }}
        title={msg.migrationConfirmTitle}
        description={msg.migrationConfirmDesc}
        confirmLabel={msg.migrationConfirmAction}
        cancelLabel={msg.cancelBtn}
        onConfirm={async () => {
          if (!migrationPending) return;
          const fn = migrationPending;
          setMigrationPending(null);
          await fn();
        }}
      />
    </ContentStack>
  );
}

