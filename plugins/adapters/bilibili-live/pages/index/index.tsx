import { definePage } from '@zhin.js/console-contract';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CodeText,
  ConfirmDialog,
  ContentStack,
  EmptyState,
  ErrorAlert,
  Grid,
  PageHeader,
  RefreshControl,
  Section,
  Skeleton,
  StatCard,
  StatGrid,
  StatusDot,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  usePageChrome,
} from '@zhin.js/console-ui';
import { useLocale } from '@zhin.js/client';
import { AccountDialog } from './AccountDialog.js';
import {
  AlertTriangleIcon,
  CookieIcon,
  GiftIcon,
  MessageCircleIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RadioIcon,
  ShieldCheckIcon,
  SquareIcon,
  TrashIcon,
} from './icons.js';
import {
  callPluginRpc,
  describeBilibiliLiveError,
  resolveBilibiliLivePluginId,
} from './rpc.js';
import { bilibiliLiveWorkbenchStyles } from './styles.js';
import type {
  AccountEditorState,
  AdapterConsoleStatusResponse,
  AdapterDriftReport,
  AdapterMutationResult,
  AdapterRuntimeEndpointView,
  AdapterTestResult,
  BilibiliLiveWorkbenchDefaults,
  BilibiliLiveWorkbenchResponse,
} from './types.js';

export const meta = definePage({
  title: 'Bilibili 直播弹幕',
  titleI18n: { en: 'Bilibili Live' },
  icon: 'Radio',
  order: 78,
  requiredPermissions: ['bilibili-live:read'],
  keywords: {
    'zh-CN': ['B站直播', '哔哩哔哩', '弹幕', '直播间', 'SESSDATA'],
    en: ['bilibili', 'live stream', 'danmaku', 'room'],
  },
  fullWidth: true,
});

export interface BilibiliLiveWorkbenchPageProps {
  readonly refreshKey?: string | number;
  readonly initialStatus?: Partial<AdapterConsoleStatusResponse> | null;
  readonly initialWorkbench?: Partial<BilibiliLiveWorkbenchResponse> | null;
  readonly initialDrift?: Partial<AdapterDriftReport> | null;
}

type ConfirmAction =
  | { readonly kind: 'remove'; readonly id: string; readonly instanceId: string }
  | { readonly kind: 'migration'; readonly ids: readonly string[] };

const PAGE_DICT: Readonly<Record<string, string>> = {
  'B 站直播间弹幕监听工作台': 'Bilibili Live Danmaku Workbench',
  '管理直播间房号、Cookie 鉴权与遮蔽状态、弹幕窗口回复限流及风控熔断健康度。':
    'Manage live room IDs, masked cookies, danmaku reply throttling, and circuit breaker health.',
  '添加直播间': 'Add Room',
  '直播间列表': 'Live Rooms',
  '鉴权与弹幕指南': 'Auth & Stream Guide',
  '直播间总览': 'Live Fleet Overview',
  '直播间数': 'Rooms',
  '监听运行中': 'Active',
  '可发弹幕': 'Writable',
  '熔断/异常': 'Alerts',
  '尚未添加直播间监听': 'No live room configured',
  '输入 B 站直播间房号即可匿名接收弹幕流；如需发弹幕互动，再填入 SESSDATA 与 bili_jct Cookie。':
    'Add a Bilibili room ID to receive danmaku anonymously, or provide SESSDATA and bili_jct to send replies.',
  '查看鉴权指南': 'View Auth Guide',
  '直播间接入与弹幕风控策略说明': 'Room Setup & Danmaku Safety Rules',
  '以下机制由 Runtime 自动维护，用于降低账号风控与刷屏风险。':
    'Runtime handles room resolution, window aggregation, and risk circuit breaking automatically.',
  '1. 房号与长号解析': '1. Room Resolution',
  '支持填短号或长号，启动时自动请求 room_init 解析真实长号并建立 30s 心跳弹幕 WebSocket。':
    'Supports short or full room IDs; resolves true room ID at startup with 30s WebSocket heartbeat.',
  '2. Cookie 遮蔽鉴权': '2. Masked Cookie Auth',
  'SESSDATA 与 bili_jct 由持久库加密/遮蔽保存；未登录可匿名收弹幕（昵称脱敏），不可发送。':
    'Cookies stay masked at rest. Without SESSDATA/bili_jct, the endpoint listens anonymously read-only.',
  '3. 礼物降噪与窗口聚合': '3. Danmaku Window & Gifts',
  'DANMU_MSG 进入只读聚合窗口每窗回一次；礼物/入场等非对话帧不主动触发发言，风控码触发熔断。':
    'DANMU_MSG feeds a read-only aggregation window (one reply per window); risk codes trip circuit breaker.',
  '已启动': 'Running',
  '已停止': 'Stopped',
  '启动中': 'Starting',
  '直接发弹幕': 'Direct Send',
  '仅监听': 'Listen Only',
  '匿名只读': 'Anonymous',
  '可发弹幕 (UID)': 'Auth Ready',
  'SESSDATA 已配': 'SESSDATA Set',
  'bili_jct 已配': 'CSRF Set',
  'buvid3 已配': 'buvid3 Set',
  '已熔断': 'Tripped',
  '启动': 'Start',
  '停止': 'Stop',
  '测试': 'Test',
  '编辑': 'Edit',
  '删除': 'Remove',
  '对话': 'Chat',
  '从配置导入': 'Import from Config',
  '写回配置': 'Write Back Config',
  '检测到配置文件与运行库存在漂移': 'Config file drift detected',
  '确认删除直播间': 'Confirm Room Removal',
  '确定移除直播间 {0} 吗？移除后将断开该房间的弹幕 WebSocket 连接。':
    'Remove live room {0}? The danmaku WebSocket connection will be closed.',
  '确认迁移账号目录': 'Confirm Account Store Migration',
  '检测到旧配置尚未纳入存储目录，确认将其导入托管存储并继续吗？':
    'Legacy config endpoints are not yet imported into managed storage. Confirm migration?',
  '加载直播间工作台': 'Load Bilibili Live workbench',
  '测试直播间连通性': 'Test live room connectivity',
  '已启动 {0}': 'Started {0}',
  '已停止 {0}': 'Stopped {0}',
  '已移除 {0}': 'Removed {0}',
  '连通性正常（{0}）': 'Connectivity OK ({0})',
  '连通性异常（{0}）：{1}': 'Connectivity failed ({0}): {1}',
  '已保存直播间 {0}': 'Saved room {0}',
  '已从配置文件导入 {0} 个账号': 'Imported {0} room(s) from config',
  '已将存储账号写回配置文件': 'Wrote managed endpoints back to config',
};

const EMPTY_DEFAULTS: BilibiliLiveWorkbenchDefaults = {
  sendMode: 'direct',
  maxLength: 20,
  maxChunks: 2,
  minSendIntervalSec: 5,
  apiBaseUrl: 'https://api.bilibili.com',
  liveApiBaseUrl: 'https://api.live.bilibili.com',
};

export default function BilibiliLiveWorkbenchPage({
  refreshKey,
  initialStatus,
  initialWorkbench,
  initialDrift,
}: BilibiliLiveWorkbenchPageProps) {
  const { locale, t } = useLocale(PAGE_DICT);

  const [pluginId, setPluginId] = useState('bilibili-live');
  const [pluginIdReady, setPluginIdReady] = useState(false);

  const hasInitial =
    initialStatus !== undefined || initialWorkbench !== undefined || initialDrift !== undefined;

  const [status, setStatus] = useState<AdapterConsoleStatusResponse>(
    () => (initialStatus as AdapterConsoleStatusResponse) ?? {},
  );
  const [workbench, setWorkbench] = useState<BilibiliLiveWorkbenchResponse>(
    () => (initialWorkbench as BilibiliLiveWorkbenchResponse) ?? {},
  );
  const [drift, setDrift] = useState<AdapterDriftReport>(
    () => (initialDrift as AdapterDriftReport) ?? {},
  );
  const [loading, setLoading] = useState(!hasInitial);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [pollInterval, setPollInterval] = useState(0);

  const [activeTab, setActiveTab] = useState('rooms');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, AdapterTestResult>>({});

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editor, setEditor] = useState<AccountEditorState | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);

  const latestStatusRef = useRef<AdapterConsoleStatusResponse>(status);
  latestStatusRef.current = status;

  useEffect(() => {
    const controller = new AbortController();
    void resolveBilibiliLivePluginId(controller.signal).then((resolved) => {
      if (!controller.signal.aborted) {
        setPluginId(resolved);
        setPluginIdReady(true);
      }
    });
    return () => controller.abort();
  }, []);

  const loadAll = useCallback(
    async (explicit = false) => {
      if (!pluginIdReady) return;
      if (explicit || !latestStatusRef.current?.runtime) setRefreshing(true);
      try {
        const [statusRes, wbRes, driftRes] = await Promise.all([
          callPluginRpc<AdapterConsoleStatusResponse>(pluginId, 'status', {}),
          callPluginRpc<BilibiliLiveWorkbenchResponse>(pluginId, 'workbench', {}),
          callPluginRpc<AdapterDriftReport>(pluginId, 'endpoint-drift', {}).catch(() => ({})),
        ]);
        setStatus(statusRes ?? {});
        setWorkbench(wbRes ?? {});
        setDrift(driftRes ?? {});
        setLoadError(null);
        setUpdatedAt(Date.now());
      } catch (err) {
        setLoadError(describeBilibiliLiveError(err, locale, t('加载直播间工作台')));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [pluginId, pluginIdReady, locale, t],
  );

  useEffect(() => {
    if (pluginIdReady) void loadAll(false);
  }, [pluginIdReady, loadAll]);

  const seenRefreshKey = useRef(refreshKey);
  useEffect(() => {
    if (Object.is(seenRefreshKey.current, refreshKey)) return;
    seenRefreshKey.current = refreshKey;
    void loadAll(true);
  }, [refreshKey, loadAll]);

  useEffect(() => {
    if (!notice || notice.kind === 'error') return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const defaults: BilibiliLiveWorkbenchDefaults = useMemo(
    () => ({
      sendMode: workbench?.defaults?.sendMode ?? EMPTY_DEFAULTS.sendMode,
      maxLength: workbench?.defaults?.maxLength ?? EMPTY_DEFAULTS.maxLength,
      maxChunks: workbench?.defaults?.maxChunks ?? EMPTY_DEFAULTS.maxChunks,
      minSendIntervalSec: workbench?.defaults?.minSendIntervalSec ?? EMPTY_DEFAULTS.minSendIntervalSec,
      apiBaseUrl: workbench?.defaults?.apiBaseUrl || EMPTY_DEFAULTS.apiBaseUrl,
      liveApiBaseUrl: workbench?.defaults?.liveApiBaseUrl || EMPTY_DEFAULTS.liveApiBaseUrl,
    }),
    [workbench],
  );

  const runtime = status?.runtime;
  const runtimeEndpoints = useMemo(
    () => (Array.isArray(runtime?.endpoints) ? runtime.endpoints : []),
    [runtime],
  );
  const workbenchEndpoints = useMemo(
    () => (Array.isArray(workbench?.endpoints) ? workbench.endpoints : []),
    [workbench],
  );

  const mergedRooms = useMemo(() => {
    const wbMap = new Map(workbenchEndpoints.map((item) => [item.id, item]));
    const rtMap = new Map(runtimeEndpoints.map((item) => [item.id, item]));
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const item of workbenchEndpoints) {
      if (item?.id && !seen.has(item.id)) {
        seen.add(item.id);
        ids.push(item.id);
      }
    }
    for (const item of runtimeEndpoints) {
      if (item?.id && !seen.has(item.id)) {
        seen.add(item.id);
        ids.push(item.id);
      }
    }
    return ids.map((id) => {
      const wb = wbMap.get(id);
      const rt: AdapterRuntimeEndpointView | undefined = rtMap.get(id);
      const rtVals = rt?.values ?? {};
      const roomId = wb?.roomId ?? (rtVals.roomId && rtVals.roomId !== '••••••' ? rtVals.roomId : null);
      const hasSessdata = wb?.hasSessdata ?? Boolean(rtVals.sessdata);
      const hasBiliJct = wb?.hasBiliJct ?? Boolean(rtVals.biliJct);
      const hasBuvid3 = wb?.hasBuvid3 ?? Boolean(rtVals.buvid3);
      return {
        id,
        instanceId: wb?.instanceId ?? rt?.instanceId ?? id,
        desiredEnabled: wb?.desiredEnabled ?? rt?.desiredEnabled ?? false,
        started: wb?.started ?? rt?.started ?? false,
        open: wb?.open ?? rt?.open ?? false,
        stopped: wb?.stopped ?? rt?.stopped ?? true,
        startFailure: wb?.startFailure ?? rt?.startFailure ?? null,
        roomId,
        resolvedRoomId: wb?.resolvedRoomId ?? null,
        selfUid: wb?.selfUid ?? null,
        selfNickname: wb?.selfNickname ?? null,
        canWrite: wb?.canWrite ?? (hasSessdata && hasBiliJct),
        hasSessdata,
        hasBiliJct,
        hasBuvid3,
        sendMode: wb?.sendMode ?? (rtVals.sendMode === 'off' ? 'off' : defaults.sendMode),
        maxLength: wb?.maxLength ?? (Number(rtVals.maxLength) || defaults.maxLength),
        maxChunks: wb?.maxChunks ?? (Number(rtVals.maxChunks) || defaults.maxChunks),
        minSendIntervalSec: wb?.minSendIntervalSec ?? (Number(rtVals.minSendIntervalSec) || defaults.minSendIntervalSec),
        commandPrefix: wb?.commandPrefix ?? rtVals.commandPrefix ?? '',
        apiBaseUrl: wb?.apiBaseUrl ?? (rtVals.apiBaseUrl || defaults.apiBaseUrl),
        liveApiBaseUrl: wb?.liveApiBaseUrl ?? (rtVals.liveApiBaseUrl || defaults.liveApiBaseUrl),
        circuitBreaker: wb?.circuitBreaker ?? null,
        rawValues: rtVals,
      };
    });
  }, [workbenchEndpoints, runtimeEndpoints, defaults]);

  const activeCount = useMemo(
    () => mergedRooms.filter((item) => item.started || item.open).length,
    [mergedRooms],
  );
  const writableCount = useMemo(
    () => mergedRooms.filter((item) => item.canWrite && item.sendMode === 'direct').length,
    [mergedRooms],
  );
  const alertCount = useMemo(
    () => mergedRooms.filter((item) => Boolean(item.startFailure || item.circuitBreaker)).length,
    [mergedRooms],
  );

  const missingFromStore = useMemo(
    () => (Array.isArray(drift?.missingFromStore) ? drift.missingFromStore : []),
    [drift],
  );
  const missingFromConfig = useMemo(
    () => (Array.isArray(drift?.missingFromConfig) ? drift.missingFromConfig : []),
    [drift],
  );
  const modifiedDrift = useMemo(
    () => (Array.isArray(drift?.modified) ? drift.modified : []),
    [drift],
  );
  const hasDrift =
    Boolean(drift?.hasDrift) ||
    missingFromStore.length > 0 ||
    missingFromConfig.length > 0 ||
    modifiedDrift.length > 0;

  const openAddDialog = useCallback(() => {
    setEditor({
      mode: 'add',
      id: '',
      values: {
        sendMode: defaults.sendMode,
        maxLength: String(defaults.maxLength),
        maxChunks: String(defaults.maxChunks),
        minSendIntervalSec: String(defaults.minSendIntervalSec),
        apiBaseUrl: defaults.apiBaseUrl,
        liveApiBaseUrl: defaults.liveApiBaseUrl,
        commandPrefix: '',
      },
    });
    setDialogOpen(true);
  }, [defaults]);

  const openEditDialog = useCallback((room: (typeof mergedRooms)[number]) => {
    setEditor({
      mode: 'edit',
      id: room.id,
      originalId: room.id,
      instanceId: room.instanceId,
      values: {
        ...room.rawValues,
        ...(room.roomId ? { roomId: room.roomId } : {}),
        sendMode: room.sendMode,
        maxLength: String(room.maxLength),
        maxChunks: String(room.maxChunks),
        minSendIntervalSec: String(room.minSendIntervalSec),
        apiBaseUrl: room.apiBaseUrl,
        liveApiBaseUrl: room.liveApiBaseUrl,
        commandPrefix: room.commandPrefix,
      },
    });
    setDialogOpen(true);
  }, []);

  const handleMutateAccount = async (params: {
    readonly mode: 'add' | 'edit';
    readonly replace: boolean;
    readonly startAfterAdd: boolean;
    readonly id: string;
    readonly instanceId?: string;
    readonly values: Record<string, string>;
  }) => {
    const current = latestStatusRef.current?.runtime;
    const expectedRevision = current?.revision ?? 0;
    const expectedGeneration = current?.generation ?? 0;
    setBusyKey(params.mode === 'add' ? 'add' : params.id);
    try {
      let result: AdapterMutationResult;
      if (params.mode === 'add') {
        result = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-add', {
          id: params.id,
          expectedGeneration,
          expectedRevision,
          values: params.values,
        });
        setDialogOpen(false);
        if (params.startAfterAdd) {
          try {
            await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-start', {
              id: result.endpointId ?? params.id,
              ...(result.instanceId ? { instanceId: result.instanceId } : {}),
              expectedGeneration: result.runtime.generation,
              expectedRevision: result.runtime.revision,
            });
          } catch (startErr) {
            setNotice({
              kind: 'error',
              message: describeBilibiliLiveError(startErr, locale, t('启动')),
            });
            await loadAll(false);
            return;
          }
        }
      } else if (params.replace && params.instanceId) {
        result = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-replace', {
          instanceId: params.instanceId,
          id: params.id,
          expectedGeneration,
          expectedRevision,
          values: params.values,
        });
        setDialogOpen(false);
      } else {
        result = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-update', {
          id: params.id,
          ...(params.instanceId ? { instanceId: params.instanceId } : {}),
          expectedGeneration,
          expectedRevision,
          values: params.values,
        });
        setDialogOpen(false);
      }
      setNotice({ kind: 'ok', message: t('已保存直播间 {0}', result.endpointId ?? params.id) });
      await loadAll(false);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleStart = async (id: string, instanceId: string, start: boolean) => {
    const current = latestStatusRef.current?.runtime;
    const method = start ? 'endpoint-start' : 'endpoint-stop';
    setBusyKey(`${method}:${id}`);
    try {
      await callPluginRpc<AdapterMutationResult>(pluginId, method, {
        id,
        instanceId,
        expectedGeneration: current?.generation ?? 0,
        expectedRevision: current?.revision ?? 0,
      });
      setNotice({ kind: 'ok', message: start ? t('已启动 {0}', id) : t('已停止 {0}', id) });
      await loadAll(false);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: describeBilibiliLiveError(err, locale, start ? t('启动') : t('停止')),
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTest = async (id: string) => {
    setBusyKey(`test:${id}`);
    try {
      const res = await callPluginRpc<AdapterTestResult>(pluginId, 'endpoint-test', { id });
      setTestResults((prev) => ({ ...prev, [id]: res }));
      setNotice({
        kind: res.ok ? 'ok' : 'error',
        message: res.ok
          ? t('连通性正常（{0}）', id)
          : t('连通性异常（{0}）：{1}', id, res.message ?? 'Error'),
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: describeBilibiliLiveError(err, locale, t('测试直播间连通性')),
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmExecute = async () => {
    if (!confirmAction) return;
    const current = latestStatusRef.current?.runtime;
    if (confirmAction.kind === 'remove') {
      await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-remove', {
        id: confirmAction.id,
        instanceId: confirmAction.instanceId,
        expectedGeneration: current?.generation ?? 0,
        expectedRevision: current?.revision ?? 0,
      });
      setNotice({ kind: 'ok', message: t('已移除 {0}', confirmAction.id) });
      setConfirmAction(null);
      await loadAll(false);
      return;
    }
    let expectedGeneration = current?.generation ?? 0;
    let expectedRevision = current?.revision ?? 0;
    for (const [idx, importId] of confirmAction.ids.entries()) {
      const res = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-import', {
        id: importId,
        start: false,
        expectedGeneration,
        expectedRevision,
        ...(idx === 0 ? { confirmMigration: true } : {}),
      });
      expectedGeneration = res.runtime.generation;
      expectedRevision = res.runtime.revision;
    }
    setNotice({ kind: 'ok', message: t('已从配置文件导入 {0} 个账号', confirmAction.ids.length) });
    setConfirmAction(null);
    await loadAll(false);
  };

  const handleImportDrift = async () => {
    if (missingFromStore.length === 0) return;
    const current = latestStatusRef.current?.runtime;
    if (current?.needsMigration) {
      setConfirmAction({ kind: 'migration', ids: missingFromStore });
      return;
    }
    setBusyKey('drift-import');
    try {
      let expectedGeneration = current?.generation ?? 0;
      let expectedRevision = current?.revision ?? 0;
      for (const importId of missingFromStore) {
        const res = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-import', {
          id: importId,
          start: false,
          expectedGeneration,
          expectedRevision,
        });
        expectedGeneration = res.runtime.generation;
        expectedRevision = res.runtime.revision;
      }
      setNotice({ kind: 'ok', message: t('已从配置文件导入 {0} 个账号', missingFromStore.length) });
      await loadAll(false);
    } catch (err) {
      setNotice({ kind: 'error', message: describeBilibiliLiveError(err, locale, t('从配置导入')) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleWritebackDrift = async () => {
    const current = latestStatusRef.current?.runtime;
    const ids = Array.from(new Set([...missingFromConfig, ...modifiedDrift]));
    if (ids.length === 0) return;
    setBusyKey('drift-writeback');
    try {
      await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-writeback', {
        ids,
        expectedGeneration: current?.generation ?? 0,
      });
      setNotice({ kind: 'ok', message: t('已将存储账号写回配置文件') });
      await loadAll(false);
    } catch (err) {
      setNotice({ kind: 'error', message: describeBilibiliLiveError(err, locale, t('写回配置')) });
    } finally {
      setBusyKey(null);
    }
  };

  const headerActions = useMemo(
    () => (
      <Button size="sm" onClick={openAddDialog}>
        <PlusIcon />
        {t('添加直播间')}
      </Button>
    ),
    [openAddDialog, t],
  );

  const refreshConfig = useMemo(
    () => ({
      onRefresh: () => void loadAll(true),
      loading: refreshing,
      lastUpdated: updatedAt,
      intervalSec: pollInterval,
      onIntervalChange: setPollInterval,
    }),
    [loadAll, refreshing, updatedAt, pollInterval],
  );

  const inShell = usePageChrome({
    title: t('B 站直播间弹幕监听工作台'),
    description: t('管理直播间房号、Cookie 鉴权与遮蔽状态、弹幕窗口回复限流及风控熔断健康度。'),
    actions: headerActions,
    refresh: refreshConfig,
  });

  return (
    <div className="zhin-blive-wb">
      <style>{bilibiliLiveWorkbenchStyles}</style>

      {!inShell && (
        <PageHeader
          title={t('B 站直播间弹幕监听工作台')}
          description={t('管理直播间房号、Cookie 鉴权与遮蔽状态、弹幕窗口回复限流及风控熔断健康度。')}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <RefreshControl {...refreshConfig} />
              {headerActions}
            </div>
          }
        />
      )}

      <ContentStack gap="section">
        {loadError && (
          <ErrorAlert error={loadError} onRetry={() => void loadAll(true)} />
        )}

        {notice && (
          <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'}>
            <AlertDescription>{notice.message}</AlertDescription>
          </Alert>
        )}

        {hasDrift && (
          <Banner
            tone="warn"
            icon={<AlertTriangleIcon />}
            action={
              <div className="flex flex-wrap items-center gap-2">
                {missingFromStore.length > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busyKey !== null}
                    onClick={() => void handleImportDrift()}
                  >
                    {t('从配置导入')} ({missingFromStore.length})
                  </Button>
                )}
                {(missingFromConfig.length > 0 || modifiedDrift.length > 0) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyKey !== null}
                    onClick={() => void handleWritebackDrift()}
                  >
                    {t('写回配置')}
                  </Button>
                )}
              </div>
            }
          >
            {t('检测到配置文件与运行库存在漂移')}
          </Banner>
        )}

        <StatGrid label={t('直播间总览')}>
          <StatCard icon={<RadioIcon />} label={t('直播间数')} value={mergedRooms.length} />
          <StatCard icon={<MessageCircleIcon />} label={t('监听运行中')} value={activeCount} />
          <StatCard icon={<GiftIcon />} label={t('可发弹幕')} value={writableCount} />
          <StatCard
            icon={<AlertTriangleIcon />}
            label={t('熔断/异常')}
            value={alertCount}
            tone={alertCount > 0 ? 'danger' : undefined}
          />
        </StatGrid>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList>
            <TabsTrigger value="rooms">{t('直播间列表')}</TabsTrigger>
            <TabsTrigger value="guide">{t('鉴权与弹幕指南')}</TabsTrigger>
          </TabsList>

          <TabsContent value="rooms">
            <ContentStack gap="stack">
              {loading ? (
                <Grid min="18rem">
                  <Skeleton className="h-32 w-full" />
                  <Skeleton className="h-32 w-full" />
                </Grid>
              ) : mergedRooms.length === 0 ? (
                <EmptyState
                  illustration="messages"
                  title={t('尚未添加直播间监听')}
                  description={t('输入 B 站直播间房号即可匿名接收弹幕流；如需发弹幕互动，再填入 SESSDATA 与 bili_jct Cookie。')}
                  action={{
                    label: t('添加直播间'),
                    onSelect: openAddDialog,
                    variant: 'primary',
                  }}
                  presets={
                    <Button variant="ghost" size="sm" onClick={() => setActiveTab('guide')}>
                      {t('查看鉴权指南')}
                    </Button>
                  }
                />
              ) : (
                <Grid min="20rem">
                  {mergedRooms.map((room) => {
                    const testState = testResults[room.id];
                    const chatHref = `/scope/bilibili-live/${encodeURIComponent(room.id)}`;
                    const tone = room.circuitBreaker || room.startFailure
                      ? 'danger'
                      : room.started && room.open
                        ? 'ok'
                        : room.started
                          ? 'progress'
                          : 'neutral';
                    const stateLabel = room.circuitBreaker
                      ? t('已熔断')
                      : room.startFailure
                        ? room.startFailure.code
                        : room.started && room.open
                          ? t('已启动')
                          : room.started
                            ? t('启动中')
                            : t('已停止');

                    return (
                      <Card key={room.id}>
                        <CardHeader>
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <CardTitle className="flex flex-wrap items-center gap-2">
                                <span>{room.id}</span>
                                <StatusDot tone={tone}>{stateLabel}</StatusDot>
                              </CardTitle>
                              <CardDescription className="flex flex-wrap items-center gap-2">
                                {room.roomId && (
                                  <span>
                                    Room: <CodeText>{room.roomId}</CodeText>
                                  </span>
                                )}
                                {room.resolvedRoomId && room.resolvedRoomId !== room.roomId && (
                                  <span>
                                    → <CodeText>{room.resolvedRoomId}</CodeText>
                                  </span>
                                )}
                              </CardDescription>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant={room.sendMode === 'direct' ? 'default' : 'secondary'}>
                                {room.sendMode === 'direct' ? t('直接发弹幕') : t('仅监听')}
                              </Badge>
                              <Badge variant={room.canWrite ? 'outline' : 'secondary'}>
                                {room.canWrite ? t('可发弹幕 (UID)') : t('匿名只读')}
                              </Badge>
                            </div>
                          </div>
                        </CardHeader>

                        <CardContent>
                          <ContentStack gap="tight">
                            <div className="bl-status-box">
                              <div className="flex flex-wrap items-center gap-2 text-sm">
                                <CookieIcon />
                                {room.hasSessdata && <Badge variant="outline">{t('SESSDATA 已配')}</Badge>}
                                {room.hasBiliJct && <Badge variant="outline">{t('bili_jct 已配')}</Badge>}
                                {room.hasBuvid3 && <Badge variant="outline">{t('buvid3 已配')}</Badge>}
                                {!room.hasSessdata && !room.hasBiliJct && (
                                  <span className="text-muted-foreground">{t('匿名只读')}</span>
                                )}
                              </div>
                              {(room.selfNickname || room.selfUid) && (
                                <span className="text-sm text-muted-foreground">
                                  {room.selfNickname ?? ''} {room.selfUid ? `(${room.selfUid})` : ''}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                              <span>
                                Limit: <CodeText>{room.maxLength}×{room.maxChunks}</CodeText>
                              </span>
                              <span>
                                Cooldown: <CodeText>{room.minSendIntervalSec}s</CodeText>
                              </span>
                              <span>
                                Prefix: <CodeText>{room.commandPrefix || '""'}</CodeText>
                              </span>
                            </div>

                            {room.circuitBreaker && (
                              <Alert variant="destructive">
                                <AlertDescription>
                                  #{room.circuitBreaker.code}: {room.circuitBreaker.message}
                                </AlertDescription>
                              </Alert>
                            )}

                            {room.startFailure?.message && (
                              <Alert variant="destructive">
                                <AlertDescription>{room.startFailure.message}</AlertDescription>
                              </Alert>
                            )}

                            {testState && (
                              <Alert variant={testState.ok ? 'success' : 'destructive'}>
                                <AlertDescription>
                                  {testState.ok
                                    ? `${t('测试')}: OK${testState.latencyMs ? ` (${testState.latencyMs}ms)` : ''}`
                                    : `${t('测试')}: ${testState.message ?? 'Failed'}`}
                                </AlertDescription>
                              </Alert>
                            )}

                            <div className="flex flex-wrap items-center gap-2 pt-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="console-touch"
                                disabled={busyKey !== null}
                                onClick={() => void handleToggleStart(room.id, room.instanceId, !room.started)}
                              >
                                {room.started ? <SquareIcon /> : <PlayIcon />}
                                {room.started ? t('停止') : t('启动')}
                              </Button>

                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="console-touch"
                                disabled={busyKey !== null}
                                onClick={() => void handleTest(room.id)}
                              >
                                <ShieldCheckIcon />
                                {t('测试')}
                              </Button>

                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="console-touch"
                                disabled={busyKey !== null}
                                onClick={() => openEditDialog(room)}
                              >
                                <PencilIcon />
                                {t('编辑')}
                              </Button>

                              <Button asChild variant="outline" size="sm">
                                <a className="console-touch" href={chatHref}>
                                  <MessageCircleIcon />
                                  {t('对话')}
                                </a>
                              </Button>

                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="console-touch"
                                disabled={busyKey !== null}
                                onClick={() =>
                                  setConfirmAction({
                                    kind: 'remove',
                                    id: room.id,
                                    instanceId: room.instanceId,
                                  })
                                }
                              >
                                <TrashIcon />
                                {t('删除')}
                              </Button>
                            </div>
                          </ContentStack>
                        </CardContent>
                      </Card>
                    );
                  })}
                </Grid>
              )}
            </ContentStack>
          </TabsContent>

          <TabsContent value="guide">
            <Section
              title={t('直播间接入与弹幕风控策略说明')}
              description={t('以下机制由 Runtime 自动维护，用于降低账号风控与刷屏风险。')}
            >
              <div className="bl-hero-card">
                <div className="bl-step-grid">
                  <div className="bl-step-card">
                    <ContentStack gap="tight">
                      <Badge className="bl-brand-pill w-fit">{t('1. 房号与长号解析')}</Badge>
                      <p className="text-sm text-muted-foreground">
                        {t('支持填短号或长号，启动时自动请求 room_init 解析真实长号并建立 30s 心跳弹幕 WebSocket。')}
                      </p>
                    </ContentStack>
                  </div>

                  <div className="bl-step-card">
                    <ContentStack gap="tight">
                      <Badge className="bl-brand-pill w-fit">{t('2. Cookie 遮蔽鉴权')}</Badge>
                      <p className="text-sm text-muted-foreground">
                        {t('SESSDATA 与 bili_jct 由持久库加密/遮蔽保存；未登录可匿名收弹幕（昵称脱敏），不可发送。')}
                      </p>
                    </ContentStack>
                  </div>

                  <div className="bl-step-card">
                    <ContentStack gap="tight">
                      <Badge className="bl-brand-pill w-fit">{t('3. 礼物降噪与窗口聚合')}</Badge>
                      <p className="text-sm text-muted-foreground">
                        {t('DANMU_MSG 进入只读聚合窗口每窗回一次；礼物/入场等非对话帧不主动触发发言，风控码触发熔断。')}
                      </p>
                    </ContentStack>
                  </div>
                </div>
              </div>
            </Section>
          </TabsContent>
        </Tabs>
      </ContentStack>

      <AccountDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        defaults={defaults}
        editor={editor}
        busy={busyKey !== null}
        onSubmit={handleMutateAccount}
      />

      <ConfirmDialog
        open={confirmAction !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
        title={
          confirmAction?.kind === 'migration' ? t('确认迁移账号目录') : t('确认删除直播间')
        }
        description={
          confirmAction?.kind === 'migration'
            ? t('检测到旧配置尚未纳入存储目录，确认将其导入托管存储并继续吗？')
            : t('确定移除直播间 {0} 吗？移除后将断开该房间的弹幕 WebSocket 连接。', confirmAction?.id ?? '')
        }
        variant={confirmAction?.kind === 'remove' ? 'destructive' : 'default'}
        onConfirm={handleConfirmExecute}
      />
    </div>
  );
}
