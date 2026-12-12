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
  ActivityIcon,
  AlertTriangleIcon,
  CookieIcon,
  MessageCircleIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  ShieldCheckIcon,
  SignatureIcon,
  SquareIcon,
  TrashIcon,
  TvIcon,
} from './icons.js';
import {
  callPluginRpc,
  describeDouyinLiveError,
  resolveDouyinLivePluginId,
} from './rpc.js';
import { douyinLiveWorkbenchStyles } from './styles.js';
import type {
  AccountEditorState,
  AdapterConsoleStatusResponse,
  AdapterDriftReport,
  AdapterMutationResult,
  AdapterRuntimeEndpointView,
  AdapterTestResult,
  DouyinLiveWorkbenchDefaults,
  DouyinLiveWorkbenchResponse,
} from './types.js';

export const meta = definePage({
  title: '抖音直播弹幕',
  titleI18n: { en: 'Douyin Live' },
  icon: 'Tv',
  order: 79,
  requiredPermissions: ['douyin-live:read'],
  keywords: {
    'zh-CN': ['抖音直播', 'web_rid', '弹幕', '直播间', '签名服务'],
    en: ['douyin', 'live stream', 'danmaku', 'web_rid'],
  },
  fullWidth: true,
});

export interface DouyinLiveWorkbenchPageProps {
  readonly refreshKey?: string | number;
  readonly initialStatus?: Partial<AdapterConsoleStatusResponse> | null;
  readonly initialWorkbench?: Partial<DouyinLiveWorkbenchResponse> | null;
  readonly initialDrift?: Partial<AdapterDriftReport> | null;
}

type ConfirmAction =
  | { readonly kind: 'remove'; readonly id: string; readonly instanceId: string }
  | { readonly kind: 'migration'; readonly ids: readonly string[] };

const PAGE_DICT: Readonly<Record<string, string>> = {
  '抖音直播间弹幕监听工作台': 'Douyin Live Danmaku Workbench',
  '管理直播间 web_rid 与内部 room_id 映射、游客 ttwid 与外部签名状态及弹幕监听连接。':
    'Manage room web_rid resolution, ttwid guest state, external signer, and danmaku stream.',
  '添加直播间': 'Add Room',
  '直播间列表': 'Live Rooms',
  '接入与签名指南': 'Setup & Signer Guide',
  '直播间总览': 'Douyin Live Overview',
  '直播间数': 'Rooms',
  '监听运行中': 'Active',
  '外部签名已配': 'Signed',
  '启动异常': 'Alerts',
  '尚未添加抖音直播间': 'No Douyin live room configured',
  '填入 live.douyin.com/ 后面的数字 web_rid 即可建立轻量 protobuf 弹幕 WebSocket 连接；默认仅监听不发言。':
    'Enter the numeric web_rid from live.douyin.com to stream protobuf danmaku (listen-only by default).',
  '查看接入指南': 'View Setup Guide',
  '抖音直播间监听与外部签名说明': 'Douyin Live Stream & Signer Reference',
  '非官方 WebSocket 推送协议说明与浏览器地址提取方式。':
    'Unofficial protobuf WebSocket stream details and room URL extraction.',
  '1. 提取直播间 web_rid': '1. Extract web_rid',
  '打开直播间页面 https://live.douyin.com/<数字>，路径末尾这串数字即 web_rid，连接后自动解析内部 room_id。':
    'Copy the trailing digits from https://live.douyin.com/<digits> as web_rid; internal room_id resolves at connect.',
  '2. Cookie 与游客 ttwid': '2. Cookie & Guest ttwid',
  '不填 Cookie 时将在启动阶段自动申请游客 ttwid；若更换 Cookie 须通过「替换账号」重建连接。':
    'Guest ttwid is requested automatically if Cookie is omitted; updating Cookie triggers endpoint-replace.',
  '3. 外部签名与只读出站': '3. Signer & Listen-Only',
  '配置 signerUrl 后通过 GET ?stub=<X-MS-STUB> 获取签名；默认 sendMode=off 只听不说，只解 WebcastChatMessage。':
    'With signerUrl configured, signature is fetched via GET ?stub=<X-MS-STUB>; default mode is listen-only.',
  '已启动': 'Running',
  '已停止': 'Stopped',
  '启动中': 'Starting',
  '仅监听': 'Listen Only',
  'direct 预留': 'Direct Rsv',
  'Cookie 已配': 'Cookie Set',
  '游客模式': 'Guest Mode',
  'ttwid 就绪': 'ttwid Ready',
  '待申请 ttwid': 'Pending ttwid',
  '外部签名': 'External Sign',
  '无签名直连': 'Unsigned',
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
  '确定移除直播间 {0} 吗？移除后将停止监听该直播间的弹幕推送。':
    'Remove Douyin room {0}? Danmaku streaming for this room will stop.',
  '确认迁移账号目录': 'Confirm Account Store Migration',
  '检测到旧配置尚未纳入存储目录，确认将其导入托管存储并继续吗？':
    'Legacy config endpoints are not yet imported into managed storage. Confirm migration?',
  '加载抖音直播工作台': 'Load Douyin Live workbench',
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

const EMPTY_DEFAULTS: DouyinLiveWorkbenchDefaults = {
  sendMode: 'off',
  maxLength: 50,
  maxChunks: 2,
  minSendIntervalSec: 5,
  signerUrl: null,
};

export default function DouyinLiveWorkbenchPage({
  refreshKey,
  initialStatus,
  initialWorkbench,
  initialDrift,
}: DouyinLiveWorkbenchPageProps) {
  const { locale, t } = useLocale(PAGE_DICT);

  const [pluginId, setPluginId] = useState('douyin-live');
  const [pluginIdReady, setPluginIdReady] = useState(false);

  const hasInitial =
    initialStatus !== undefined || initialWorkbench !== undefined || initialDrift !== undefined;

  const [status, setStatus] = useState<AdapterConsoleStatusResponse>(
    () => (initialStatus as AdapterConsoleStatusResponse) ?? {},
  );
  const [workbench, setWorkbench] = useState<DouyinLiveWorkbenchResponse>(
    () => (initialWorkbench as DouyinLiveWorkbenchResponse) ?? {},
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
    void resolveDouyinLivePluginId(controller.signal).then((resolved) => {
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
          callPluginRpc<DouyinLiveWorkbenchResponse>(pluginId, 'workbench', {}),
          callPluginRpc<AdapterDriftReport>(pluginId, 'endpoint-drift', {}).catch(() => ({})),
        ]);
        setStatus(statusRes ?? {});
        setWorkbench(wbRes ?? {});
        setDrift(driftRes ?? {});
        setLoadError(null);
        setUpdatedAt(Date.now());
      } catch (err) {
        setLoadError(describeDouyinLiveError(err, locale, t('加载抖音直播工作台')));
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

  const defaults: DouyinLiveWorkbenchDefaults = useMemo(
    () => ({
      sendMode: workbench?.defaults?.sendMode ?? EMPTY_DEFAULTS.sendMode,
      maxLength: workbench?.defaults?.maxLength ?? EMPTY_DEFAULTS.maxLength,
      maxChunks: workbench?.defaults?.maxChunks ?? EMPTY_DEFAULTS.maxChunks,
      minSendIntervalSec: workbench?.defaults?.minSendIntervalSec ?? EMPTY_DEFAULTS.minSendIntervalSec,
      signerUrl: workbench?.defaults?.signerUrl ?? EMPTY_DEFAULTS.signerUrl,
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
      const signerUrl = wb?.signerUrl ?? (rtVals.signerUrl || defaults.signerUrl || null);
      const hasCookie = wb?.hasCookie ?? Boolean(rtVals.cookie);
      return {
        id,
        instanceId: wb?.instanceId ?? rt?.instanceId ?? id,
        desiredEnabled: wb?.desiredEnabled ?? rt?.desiredEnabled ?? false,
        started: wb?.started ?? rt?.started ?? false,
        open: wb?.open ?? rt?.open ?? false,
        stopped: wb?.stopped ?? rt?.stopped ?? true,
        startFailure: wb?.startFailure ?? rt?.startFailure ?? null,
        roomId,
        internalRoomId: wb?.internalRoomId ?? null,
        hasCookie,
        hasTtwid: wb?.hasTtwid ?? false,
        canSign: wb?.canSign ?? Boolean(signerUrl),
        signerUrl,
        signerHost: wb?.signerHost ?? null,
        sendMode: wb?.sendMode ?? (rtVals.sendMode === 'direct' ? 'direct' : defaults.sendMode),
        maxLength: wb?.maxLength ?? (Number(rtVals.maxLength) || defaults.maxLength),
        maxChunks: wb?.maxChunks ?? (Number(rtVals.maxChunks) || defaults.maxChunks),
        minSendIntervalSec: wb?.minSendIntervalSec ?? (Number(rtVals.minSendIntervalSec) || defaults.minSendIntervalSec),
        commandPrefix: wb?.commandPrefix ?? rtVals.commandPrefix ?? '',
        rawValues: rtVals,
      };
    });
  }, [workbenchEndpoints, runtimeEndpoints, defaults]);

  const activeCount = useMemo(
    () => mergedRooms.filter((item) => item.started || item.open).length,
    [mergedRooms],
  );
  const signedCount = useMemo(
    () => mergedRooms.filter((item) => item.canSign).length,
    [mergedRooms],
  );
  const failedCount = useMemo(
    () => mergedRooms.filter((item) => Boolean(item.startFailure)).length,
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
        ...(defaults.signerUrl ? { signerUrl: defaults.signerUrl } : {}),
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
        ...(room.signerUrl ? { signerUrl: room.signerUrl } : {}),
        sendMode: room.sendMode,
        maxLength: String(room.maxLength),
        maxChunks: String(room.maxChunks),
        minSendIntervalSec: String(room.minSendIntervalSec),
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
              message: describeDouyinLiveError(startErr, locale, t('启动')),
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
        message: describeDouyinLiveError(err, locale, start ? t('启动') : t('停止')),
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
        message: describeDouyinLiveError(err, locale, t('测试直播间连通性')),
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
      setNotice({ kind: 'error', message: describeDouyinLiveError(err, locale, t('从配置导入')) });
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
      setNotice({ kind: 'error', message: describeDouyinLiveError(err, locale, t('写回配置')) });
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
    title: t('抖音直播间弹幕监听工作台'),
    description: t('管理直播间 web_rid 与内部 room_id 映射、游客 ttwid 与外部签名状态及弹幕监听连接。'),
    actions: headerActions,
    refresh: refreshConfig,
  });

  return (
    <div className="zhin-dylive-wb">
      <style>{douyinLiveWorkbenchStyles}</style>

      {!inShell && (
        <PageHeader
          title={t('抖音直播间弹幕监听工作台')}
          description={t('管理直播间 web_rid 与内部 room_id 映射、游客 ttwid 与外部签名状态及弹幕监听连接。')}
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
          <StatCard icon={<TvIcon />} label={t('直播间数')} value={mergedRooms.length} />
          <StatCard icon={<ActivityIcon />} label={t('监听运行中')} value={activeCount} />
          <StatCard icon={<SignatureIcon />} label={t('外部签名已配')} value={signedCount} />
          <StatCard
            icon={<AlertTriangleIcon />}
            label={t('启动异常')}
            value={failedCount}
            tone={failedCount > 0 ? 'danger' : undefined}
          />
        </StatGrid>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList>
            <TabsTrigger value="rooms">{t('直播间列表')}</TabsTrigger>
            <TabsTrigger value="guide">{t('接入与签名指南')}</TabsTrigger>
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
                  title={t('尚未添加抖音直播间')}
                  description={t('填入 live.douyin.com/ 后面的数字 web_rid 即可建立轻量 protobuf 弹幕 WebSocket 连接；默认仅监听不发言。')}
                  action={{
                    label: t('添加直播间'),
                    onSelect: openAddDialog,
                    variant: 'primary',
                  }}
                  presets={
                    <Button variant="ghost" size="sm" onClick={() => setActiveTab('guide')}>
                      {t('查看接入指南')}
                    </Button>
                  }
                />
              ) : (
                <Grid min="20rem">
                  {mergedRooms.map((room) => {
                    const testState = testResults[room.id];
                    const chatHref = `/scope/douyin-live/${encodeURIComponent(room.id)}`;
                    const tone = room.startFailure
                      ? 'danger'
                      : room.started && room.open
                        ? 'ok'
                        : room.started
                          ? 'progress'
                          : 'neutral';
                    const stateLabel = room.startFailure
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
                                    web_rid: <CodeText>{room.roomId}</CodeText>
                                  </span>
                                )}
                                {room.internalRoomId && (
                                  <span>
                                    → <CodeText>{room.internalRoomId}</CodeText>
                                  </span>
                                )}
                              </CardDescription>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant={room.sendMode === 'off' ? 'secondary' : 'outline'}>
                                {room.sendMode === 'off' ? t('仅监听') : t('direct 预留')}
                              </Badge>
                              <Badge variant={room.canSign ? 'default' : 'outline'}>
                                {room.canSign ? t('外部签名') : t('无签名直连')}
                              </Badge>
                            </div>
                          </div>
                        </CardHeader>

                        <CardContent>
                          <ContentStack gap="tight">
                            <div className="dy-status-box">
                              <div className="flex flex-wrap items-center gap-2 text-sm">
                                <CookieIcon />
                                <Badge variant="outline">
                                  {room.hasCookie ? t('Cookie 已配') : t('游客模式')}
                                </Badge>
                                <Badge variant={room.hasTtwid ? 'default' : 'secondary'}>
                                  {room.hasTtwid ? t('ttwid 就绪') : t('待申请 ttwid')}
                                </Badge>
                              </div>
                              {room.signerHost && (
                                <CodeText>{room.signerHost}</CodeText>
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
              title={t('抖音直播间监听与外部签名说明')}
              description={t('非官方 WebSocket 推送协议说明与浏览器地址提取方式。')}
            >
              <div className="dy-hero-card">
                <div className="dy-step-grid">
                  <div className="dy-step-card">
                    <ContentStack gap="tight">
                      <Badge className="dy-brand-pill w-fit">{t('1. 提取直播间 web_rid')}</Badge>
                      <p className="text-sm text-muted-foreground">
                        {t('打开直播间页面 https://live.douyin.com/<数字>，路径末尾这串数字即 web_rid，连接后自动解析内部 room_id。')}
                      </p>
                    </ContentStack>
                  </div>

                  <div className="dy-step-card">
                    <ContentStack gap="tight">
                      <Badge className="dy-brand-pill w-fit">{t('2. Cookie 与游客 ttwid')}</Badge>
                      <p className="text-sm text-muted-foreground">
                        {t('不填 Cookie 时将在启动阶段自动申请游客 ttwid；若更换 Cookie 须通过「替换账号」重建连接。')}
                      </p>
                    </ContentStack>
                  </div>

                  <div className="dy-step-card">
                    <ContentStack gap="tight">
                      <Badge className="dy-brand-pill w-fit">{t('3. 外部签名与只读出站')}</Badge>
                      <p className="text-sm text-muted-foreground">
                        {t('配置 signerUrl 后通过 GET ?stub=<X-MS-STUB> 获取签名；默认 sendMode=off 只听不说，只解 WebcastChatMessage。')}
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
            : t('确定移除直播间 {0} 吗？移除后将停止监听该直播间的弹幕推送。', confirmAction?.id ?? '')
        }
        variant={confirmAction?.kind === 'remove' ? 'destructive' : 'default'}
        onConfirm={handleConfirmExecute}
      />
    </div>
  );
}
