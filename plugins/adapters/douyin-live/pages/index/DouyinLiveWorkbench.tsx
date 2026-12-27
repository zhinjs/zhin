import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { DouyinLiveAccountForm, validateDouyinLiveForm } from './DouyinLiveAccountForm.js';
import {
  ActivityIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  MessageCircleIcon,
  PencilIcon,
  PlayIcon,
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

function roomCardState(room: DouyinLiveMergedRoom): AdapterAccountCardState {
  const status = roomConsoleStatus(room);
  if (status === 'danger') return 'error';
  if (status === 'ok') return 'online';
  if (status === 'progress') return 'connecting';
  return 'stopped';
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
  const clientLocale = useCurrentLocale();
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
  const configuredImport = useConfiguredEndpointImport();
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

  const handleToggleRoom = async (room: DouyinLiveMergedRoom, nextEnabled?: boolean) => {
    if (!room.instanceId) return;
    const cas = casSnapshot();
    if (!cas) {
      setRowError(msg.unavailableHint);
      return;
    }
    const key = roomKey(room);
    const enabling = nextEnabled ?? !room.desiredEnabled;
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
        const { imported, failed } = await configuredImport.run({
          targets: targets.map((entry) => ({ id: entry.id, start: entry.desiredEnabled ?? false })),
          expectedGeneration: cas.generation,
          expectedRevision: cas.revision,
          confirmMigration,
          importOne: (input) => importDouyinLiveEndpoint(pluginId, input),
        });
        if (failed) {
          if (imported.length === 0) throw failed.error;
          const reason = describeDouyinLiveError(failed.error, locale, msg.driftImportBtn);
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

  const liveCount = rooms.filter((room) => room.summary?.connected || (room.started && room.open)).length;
  const alertCount = rooms.filter(
    (room) => Boolean(room.startFailure || room.summary?.lastError || room.summary?.startFailure),
  ).length;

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

  const hasDriftImportTargets = drift.entries.some((e) => e.kind === 'config_only' || e.kind === 'changed');
  const canAddRoom = Boolean(status.canAdd && status.canManage);

  const statusSummary = rooms.length > 0
    ? alertCount > 0
      ? `${liveCount} / ${rooms.length} · ${alertCount} ${msg.metricAlerts}`
      : `${liveCount} / ${rooms.length} ${msg.statusOnline}`
    : msg.heroStatusIdle;

  const topAlert: AdapterWorkbenchAlert | null = loadError
    ? {
        tone: 'destructive',
        message: loadError,
        actionLabel: msg.heroRefreshBtn,
        onAction: () => void loadAll({ silent: true }),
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
      : status.needsMigration && status.canMigrate
        ? {
            tone: 'warning',
            message: msg.migrationBanner,
            actionLabel: status.canManage ? msg.migrationConfirmAction : undefined,
            onAction: status.canManage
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
          : !status.canManage && rooms.length === 0
            ? {
                tone: 'warning',
                message: msg.unavailableBanner,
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
      icon={<TvIcon />}
      title={msg.heroTitle}
      statusSummary={statusSummary}
      addLabel={msg.heroConnectBtn}
      onAdd={canAddRoom ? openAddDrawer : undefined}
      addDisabled={!canAddRoom}
      onRefresh={() => void loadAll({ silent: true })}
      refreshing={refreshing}
      refreshLabel={msg.heroRefreshBtn}
      alert={topAlert}
      notice={topNotice}
      isEmpty={rooms.length === 0}
      emptyGuide={
        <AdapterEmptyGuide
          icon={<TvIcon />}
          title={msg.emptyTitle}
          description={msg.emptyDesc}
          actionLabel={canAddRoom ? msg.heroConnectBtn : undefined}
          onAction={canAddRoom ? openAddDrawer : undefined}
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
                          {drift.canImport && hasDriftImportTargets ? (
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
          </>
        ) : undefined
      }
      overlays={
        <>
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
        </>
      }
    >
      {rooms.map((room) => {
        const key = roomKey(room);
        const cardState = roomCardState(room);
        const busy = Boolean(rowBusyKey && rowBusyKey === key);
        const probing = Boolean(probeBusyKey && probeBusyKey === key);
        const isSelected = selectedKeyResolved === key;
        const roomSubtitle = room.internalRoomId && room.internalRoomId !== room.roomId
          ? `${room.roomId ?? '—'} → ${room.internalRoomId}`
          : (room.roomId ?? msg.railRoomUnset);

        const metrics: AdapterAccountMetric[] = [
          {
            label: msg.fieldSendMode,
            value: room.sendMode === 'direct' ? msg.railBadgeReserved : msg.railBadgeReadonly,
          },
          {
            label: msg.fieldSignerState,
            value: room.canSign ? msg.heroSignedBadge : msg.heroGuestBadge,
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
            disabled: probing || busy,
            onSelect: () => {
              setSelectedKey(key);
              setStageTab('runtime');
              void handleTestEndpoint(room);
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

        const roomErr = room.startFailure?.message
          ?? room.summary?.lastError?.message
          ?? (room.startFailure?.code ? `${msg.statusFailed}: ${room.startFailure.code}` : undefined);

        return (
          <AdapterAccountCard
            key={key}
            name={room.id}
            subtitle={roomSubtitle}
            avatarFallback="DY"
            state={cardState}
            statusLabel={roomStatusLabel(room, msg)}
            selected={isSelected}
            enabled={room.desiredEnabled}
            toggleDisabled={busy || !status.canManage || !room.instanceId}
            toggleLabel={msg.railSwitchAria.replace('{id}', room.id)}
            onToggleEnabled={(checked) => void handleToggleRoom(room, checked)}
            menuItems={menuItems}
            metrics={metrics}
            healthySummary={room.canSign ? msg.heroSignedBadge : msg.heroGuestBadge}
            errorMessage={roomErr}
            footerMeta={`${room.hasCookie ? msg.diagAuthCookieBadge : msg.diagAuthGuestBadge} · ${room.signerHost ?? msg.heroGuestBadge}`}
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

