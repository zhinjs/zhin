import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  Download,
  MessageSquare,
  Milk,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Chip,
  CodeText,
  ConfirmDialog,
  EmptyState,
  Grid,
  KeyValueList,
  PageHeader,
  RecordCard,
  Section,
  StatCard,
  StatGrid,
  StatusBadge,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  usePageChrome,
} from '@zhin.js/console-ui';
import {
  useLocale,
  type ConsoleEndpointSummary,
  type ConsoleLocale,
} from '@zhin.js/client';
import { definePage } from '@zhin.js/console-contract';
import { MilkyAccountDialog } from './AccountDialog.js';
import {
  MILKY_CARD_GRID_MIN,
  resolveAccountStatusPresentation,
  resolveConnectionBadgeTone,
  resolveDriftBadgeVariant,
} from './styles.js';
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
  mutateMilkyAccount,
  navigateSpa,
  normalizeMilkyConnection,
  resolveMilkyPluginId,
  testMilkyEndpoint,
  writebackMilkyConfig,
} from './rpc.js';
import type {
  MilkyAccountFormState,
  MilkyAccountRow,
  MilkyBannerNotice,
  MilkyConnectionMode,
  MilkyConnectionTestResult,
  MilkyDriftView,
  MilkyStatusView,
  MilkyWorkbenchProps,
} from './types.js';

export const meta = definePage({
  title: 'Milky',
  titleI18n: { en: 'Milky' },
  icon: 'Milk',
  order: 68,
  requiredPermissions: ['milky:read'],
  keywords: {
    'zh-CN': ['QQ 协议', 'WebSocket', 'SSE', 'Webhook', '反向 WS', '消息接入', '事件流'],
    en: ['qq-protocol', 'websocket', 'sse', 'webhook', 'reverse-ws', 'access-token', 'sse-stream'],
  },
});

const MILKY_PAGE_EN: Readonly<Record<string, string>> = {
  '管理 Milky 协议多通道连接、Access Token 鉴权与事件流回调。': 'Manage Milky transport modes, Access Token auth, and event callbacks.',
  '添加 Milky 账号': 'Add Milky Bot',
  '官方文档': 'Protocol Docs',
  '刷新': 'Refresh',
  'Milky 统计概览': 'Milky Metrics Overview',
  '已配置账号': 'Configured Bots',
  '持久化与配置清单': 'Snapshot & config registry',
  '在线连接': 'Online Sessions',
  '实时事件通道': 'Live event streams',
  '默认传输模式': 'Default Mode',
  '新连接缺省模式': 'Default transport mode',
  '默认指令前缀': 'Default Prefix',
  '缺省触发词设置': 'Fallback trigger rule',
  '不限': 'None',
  '需要确认账号迁移': 'Account Migration Pending',
  '当前账号仍由 zhin.config.yml 提供初始引导；确认迁入持久化快照后，后续新增、编辑和写回将由控制台统一管理。': 'Endpoints are seeded from zhin.config.yml; confirm migrating into persistent snapshots to manage changes in console.',
  '确认迁移': 'Confirm Migration',
  '正在迁移…': 'Migrating…',
  '配置文件差异': 'Config Drift Detected',
  '发现持久化账号与 zhin.config.yml 不一致，可按需导入配置或写回 YAML。': 'Persisted accounts differ from zhin.config.yml; import entries or write back changes.',
  '导入': 'Import',
  '写回配置': 'Write Back',
  '已写回配置，实例将在重载后重连。': 'Config written back; instance will reconnect on reload.',
  '已导入账号 {0}。': 'Imported account {0}.',
  '账号列表': 'Bot Connections',
  '支持正向 WS、SSE 事件流、Webhook POST 与反向 WSS 四种模式，可在线启停、探活并直达对话。': 'Supports forward WS, SSE stream, Webhook POST, and reverse WSS with live toggle, health probes, and chat links.',
  '尚未连接 Milky 实例': 'No Milky Instances Yet',
  '填好协议端的 HTTP Base URL 与事件通道模式后，即可一键探测登录态并开始聊天。': 'Provide your Milky server Base URL and event transport to probe login status and open chat.',
  '新增连接': 'New Connection',
  '服务地址': 'Server URL',
  '传输方式': 'Transport',
  'Access Token': 'Access Token',
  '命令前缀': 'Prefix',
  '重连周期': 'Reconnect',
  '心跳周期': 'Heartbeat',
  '测试连接': 'Test link',
  '进入对话': 'Open chat',
  '编辑': 'Edit',
  '移除': 'Remove',
  '环境变量': 'Env var',
  '已配置': 'Configured',
  '未设置': 'Not set',
  '不限前缀': 'No prefix',
  '继承默认': 'Inherited',
  '只读': 'Read-only',
  '只读预览模式：当前运行环境未挂载可写账号目录，增删改写功能已自动锁定。': 'Read-only view: writable adapter repository is unavailable in this environment.',
  '确认移除账号': 'Confirm Account Removal',
  '移除后将停止该 Milky 连接并从持久化清单删除，历史会话消息不受影响。': 'Removing stops this Milky endpoint and deletes it from persisted storage while keeping history.',
  '协议接入与能力矩阵': 'Protocol Modes & Capabilities',
  '切换传输模式即时生成 Milky HTTP API 与事件订阅地址，并查看适配器原生 IM 能力。': 'Switch transport modes to inspect live API and event URLs alongside native IM capabilities.',
  '四种接入模式': 'Transport Modes',
  '端点预览与鉴权': 'URLs & Auth',
  '原生能力徽标': 'Capabilities',
  '正向 WS 客户端': 'Forward WebSocket Client',
  '主动连接协议端 ws(s)://baseUrl/event，内置重连与心跳保活，适合本地及内网部署。': 'Connects outbound to ws(s)://baseUrl/event with built-in backoff and heartbeat; ideal for local servers.',
  'SSE 流式订阅': 'SSE Event Stream',
  '通过 HTTP GET /event 接收 text/event-stream 单向事件流，对标准 HTTP 代理兼容性极佳。': 'Consumes text/event-stream over HTTP GET /event for effortless traversal through HTTP proxies.',
  'Webhook HTTP POST': 'Webhook HTTP POST',
  '由 Zhin HTTP Host 挂载 POST 回调入口，协议端推送事件并回传 HTTP /api/{action}。': 'Zhin HTTP Host mounts the POST callback route while sending outbound replies over /api/{action}.',
  '反向 WebSocket 服务': 'Reverse WebSocket Server',
  'Zhin 暴露反向 WS 升级端点，兼容内网穿透协议端主动连入并按 Token 鉴权。': 'Zhin hosts the WS upgrade endpoint so remote Milky nodes connect inbound using token authentication.',
  '模式选择预览': 'Preview Transport',
  'HTTP API 出站模板': 'HTTP API Outbound',
  '事件流 / 回调地址': 'Event / Callback URL',
  '鉴权校验说明': 'Token Verification',
  '所有模式统一使用 Authorization: Bearer 或 access_token 查询参数鉴权，回调路径均受统一协议校验保护。': 'All modes verify credentials via Bearer Authorization header or access_token query parameters.',
  '引用回复 (quoteReply)': 'Quote Reply',
  '原生构造 reply 消息段与 message_seq 引用定位，还原完整上下文回复体验。': 'Builds native reply segments with message_seq indexing for threaded replies.',
  '消息撤回 (recall)': 'Message Recall',
  '同时支持私聊 recall_private_message 与群聊 recall_group_message 精准撤回。': 'Dispatches recall_private_message and recall_group_message natively by scene.',
  '群角色识别 (platformStanding)': 'Group Standing',
  '解析 owner、admin、member 等群身份并向核心权限/上下文层注入平台站位信息。': 'Extracts owner, admin, and member roles into core platform standing metadata.',
  '多格式媒体收发': 'Rich Media Delivery',
  '兼容 URL 与 Base64 编码的图片、语音及视频段投递，入站自动解析媒体引用。': 'Delivers and decodes URL and Base64 image, audio, and video segments automatically.',
  '复制': 'Copy',
  '已复制': 'Copied',
  '测试结果：{0}': 'Probe: {0}',
  '在线': 'Online',
  '离线': 'Offline',
  '已启动账号 {0}。': 'Started endpoint {0}.',
  '已停止账号 {0}。': 'Stopped endpoint {0}.',
  '已删除账号 {0}。': 'Removed endpoint {0}.',
  '账号 {0} 已保存，请切换右侧开关启动连接。': 'Saved {0}; toggle the switch on the card to connect.',
  '账号 {0} 配置已更新。': 'Updated settings for {0}.',
  '账号 {0} 标识替换完成，请手动启动。': 'Replaced identity for {0}; toggle switch to start.',
  '仅配置文件': 'Config Only',
  '配置差异': 'Changed',
  '仅快照库': 'Snapshot Only',
  '已同步': 'In Sync',
};

export function MilkyWorkbench({
  initialStatus,
  initialEndpoints,
  initialDrift,
  initialPluginId,
  initialLocale,
}: MilkyWorkbenchProps) {
  const { locale: detectedLocale, t: localeT } = useLocale(MILKY_PAGE_EN);
  const locale: ConsoleLocale = initialLocale ?? detectedLocale;
  const t = useCallback(
    (zh: string, ...values: readonly (string | number)[]) => {
      if (initialLocale === undefined) {
        return localeT(zh, ...values);
      }
      const template = initialLocale === 'en' ? (MILKY_PAGE_EN[zh] ?? zh) : zh;
      return template.replace(/\{(\d+)\}/g, (match, index) => {
        const val = values[Number(index)];
        return val === undefined ? match : String(val);
      });
    },
    [initialLocale, localeT],
  );

  const hasInitialSnapshot = initialStatus !== undefined;
  const [pluginId, setPluginId] = useState<string>(initialPluginId || 'root/milky');
  const [status, setStatus] = useState<MilkyStatusView>(initialStatus ?? {});
  const [endpoints, setEndpoints] = useState<readonly ConsoleEndpointSummary[]>(initialEndpoints ?? []);
  const [drift, setDrift] = useState<MilkyDriftView>(initialDrift ?? {});
  const [loading, setLoading] = useState(!hasInitialSnapshot);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<MilkyBannerNotice | null>(null);
  const [probeResults, setProbeResults] = useState<Readonly<Record<string, MilkyConnectionTestResult>>>({});

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogForm, setDialogForm] = useState<MilkyAccountFormState>(() => createEmptyMilkyForm(initialStatus));
  const [dialogSubmitting, setDialogSubmitting] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const [removeTarget, setRemoveTarget] = useState<MilkyAccountRow | null>(null);
  const [previewMode, setPreviewMode] = useState<MilkyConnectionMode>('ws');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const refreshAll = useCallback(async (explicitPluginId?: string) => {
    setBusyKey('refresh');
    try {
      const targetPluginId = await resolveMilkyPluginId(explicitPluginId || pluginId);
      setPluginId(targetPluginId);
      const [nextStatus, nextEndpoints, nextDrift] = await Promise.all([
        fetchMilkyStatus(targetPluginId).catch(() => ({} as MilkyStatusView)),
        fetchMilkyEndpoints().catch(() => [] as ConsoleEndpointSummary[]),
        fetchMilkyDrift(targetPluginId).catch(() => ({} as MilkyDriftView)),
      ]);
      setStatus(nextStatus && typeof nextStatus === 'object' ? nextStatus : {});
      setEndpoints(Array.isArray(nextEndpoints) ? nextEndpoints : []);
      setDrift(nextDrift && typeof nextDrift === 'object' ? nextDrift : {});
    } catch (error) {
      setNotice({ tone: 'destructive', message: formatMilkyRpcError(error, locale) });
    } finally {
      setLoading(false);
      setBusyKey(null);
    }
  }, [locale, pluginId]);

  useEffect(() => {
    if (!hasInitialSnapshot) {
      void refreshAll();
    }
  }, [hasInitialSnapshot, refreshAll]);

  const rows = useMemo(
    () => buildMilkyAccountRows(status, endpoints, drift),
    [status, endpoints, drift],
  );

  const runtime = status?.runtime;
  const canManage = Boolean(runtime?.canManage ?? status?.canAdd);
  const canAdd = Boolean(status?.canAdd !== false && canManage);
  const canRemove = Boolean(status?.canRemove !== false && canManage);
  const onlineCount = rows.filter((item) => item.connected).length;
  const defaultMode = normalizeMilkyConnection(status?.extra?.connection);
  const defaultPrefix = typeof status?.extra?.defaultCommandPrefix === 'string' && status.extra.defaultCommandPrefix
    ? status.extra.defaultCommandPrefix
    : t('不限');

  const driftEntries = useMemo(
    () => (Array.isArray(drift?.entries) ? drift.entries.filter((item) => item && item.kind !== 'in_sync') : []),
    [drift],
  );

  const openAddDialog = useCallback(() => {
    setDialogError(null);
    setDialogForm(createEmptyMilkyForm(status));
    setDialogOpen(true);
  }, [status]);

  const openEditDialog = (account: MilkyAccountRow) => {
    setDialogError(null);
    setDialogForm(createEditMilkyForm(account, status));
    setDialogOpen(true);
  };

  const handleDialogSubmit = async (request: {
    readonly action: 'add' | 'update' | 'replace';
    readonly id: string;
    readonly values: Record<string, string>;
    readonly confirmMigration: boolean;
  }) => {
    setDialogSubmitting(true);
    setDialogError(null);
    try {
      const targetPluginId = await resolveMilkyPluginId(pluginId);
      const casPayload = {
        expectedGeneration: runtime?.generation ?? 0,
        expectedRevision: runtime?.revision ?? null,
        ...(request.confirmMigration ? { confirmMigration: true } : {}),
      };

      if (request.action === 'add') {
        await mutateMilkyAccount(targetPluginId, 'add', {
          id: request.id,
          values: request.values,
          ...casPayload,
        });
        setNotice({ tone: 'success', message: t('账号 {0} 已保存，请切换右侧开关启动连接。', request.id) });
      } else if (request.action === 'replace') {
        if (!dialogForm.instanceId) {
          throw new Error('Missing instanceId for endpoint-replace');
        }
        await mutateMilkyAccount(targetPluginId, 'replace', {
          instanceId: dialogForm.instanceId,
          id: request.id,
          values: request.values,
          ...casPayload,
        });
        setNotice({ tone: 'success', message: t('账号 {0} 标识替换完成，请手动启动。', request.id) });
      } else {
        if (!dialogForm.instanceId) {
          throw new Error('Missing instanceId for endpoint-update');
        }
        await mutateMilkyAccount(targetPluginId, 'update', {
          instanceId: dialogForm.instanceId,
          values: request.values,
          ...casPayload,
        });
        setNotice({ tone: 'success', message: t('账号 {0} 配置已更新。', request.id) });
      }

      setDialogOpen(false);
      await refreshAll(targetPluginId);
    } catch (error) {
      const msg = formatMilkyRpcError(error, locale);
      setDialogError(msg);
      if (error instanceof Error && error.name === 'MilkyRpcError') {
        const rpcErr = error as { readonly code?: string };
        if (rpcErr.code === 'conflict') {
          await refreshAll();
        }
      }
    } finally {
      setDialogSubmitting(false);
    }
  };

  const handleToggleStartStop = async (account: MilkyAccountRow, nextEnabled: boolean) => {
    if (!canManage || !account.instanceId) return;
    const action = nextEnabled ? 'start' : 'stop';
    setBusyKey(`${action}:${account.id}`);
    setNotice(null);
    try {
      const targetPluginId = await resolveMilkyPluginId(pluginId);
      await mutateMilkyAccount(targetPluginId, action, {
        instanceId: account.instanceId,
        expectedGeneration: runtime?.generation ?? 0,
        expectedRevision: runtime?.revision ?? null,
        ...(runtime?.needsMigration ? { confirmMigration: true } : {}),
      });
      setNotice({
        tone: 'success',
        message: nextEnabled ? t('已启动账号 {0}。', account.id) : t('已停止账号 {0}。', account.id),
      });
      await refreshAll(targetPluginId);
    } catch (error) {
      setNotice({ tone: 'destructive', message: formatMilkyRpcError(error, locale) });
      await refreshAll();
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestConnection = async (account: MilkyAccountRow) => {
    setBusyKey(`test:${account.id}`);
    setNotice(null);
    try {
      const result = await testMilkyEndpoint(account.canonicalId || account.id);
      setProbeResults((prev) => ({ ...prev, [account.id]: result }));
      const detail = result.message || (result.connected ? t('在线') : t('离线'));
      setNotice({
        tone: result.connected ? 'success' : 'warning',
        message: `${t('测试结果：{0}', detail)}${result.latencyMs !== undefined ? ` (${result.latencyMs} ms)` : ''}`,
      });
    } catch (error) {
      setNotice({ tone: 'destructive', message: formatMilkyRpcError(error, locale) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveConfirm = async () => {
    if (!removeTarget?.instanceId) return;
    const targetPluginId = await resolveMilkyPluginId(pluginId);
    await mutateMilkyAccount(targetPluginId, 'remove', {
      instanceId: removeTarget.instanceId,
      expectedGeneration: runtime?.generation ?? 0,
      expectedRevision: runtime?.revision ?? null,
      ...(runtime?.needsMigration ? { confirmMigration: true } : {}),
    });
    setNotice({ tone: 'success', message: t('已删除账号 {0}。', removeTarget.id) });
    setRemoveTarget(null);
    await refreshAll(targetPluginId);
  };

  const handleConfirmMigrationNow = async () => {
    const first = rows.find((item) => Boolean(item.instanceId));
    if (!first?.instanceId) return;
    setBusyKey('migrate');
    setNotice(null);
    try {
      const targetPluginId = await resolveMilkyPluginId(pluginId);
      await mutateMilkyAccount(targetPluginId, 'update', {
        instanceId: first.instanceId,
        values: {},
        expectedGeneration: runtime?.generation ?? 0,
        expectedRevision: runtime?.revision ?? null,
        confirmMigration: true,
      });
      await refreshAll(targetPluginId);
    } catch (error) {
      setNotice({ tone: 'destructive', message: formatMilkyRpcError(error, locale) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleImportDrift = async (id: string) => {
    setBusyKey(`import:${id}`);
    setNotice(null);
    try {
      const targetPluginId = await resolveMilkyPluginId(pluginId);
      await mutateMilkyAccount(targetPluginId, 'import', {
        id,
        start: false,
        expectedGeneration: runtime?.generation ?? 0,
        expectedRevision: runtime?.revision ?? null,
        ...(runtime?.needsMigration ? { confirmMigration: true } : {}),
      });
      setNotice({ tone: 'success', message: t('已导入账号 {0}。', id) });
      await refreshAll(targetPluginId);
    } catch (error) {
      setNotice({ tone: 'destructive', message: formatMilkyRpcError(error, locale) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleWriteback = async (ids: readonly string[]) => {
    if (!ids.length) return;
    setBusyKey('writeback');
    setNotice(null);
    try {
      const targetPluginId = await resolveMilkyPluginId(pluginId);
      const res = await writebackMilkyConfig(targetPluginId, ids, runtime?.generation);
      setNotice({ tone: 'success', message: res.message || t('已写回配置，实例将在重载后重连。') });
      await refreshAll(targetPluginId);
    } catch (error) {
      setNotice({ tone: 'destructive', message: formatMilkyRpcError(error, locale) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCopyPreview = async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(key);
      setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1800);
    }
  };

  const docsUrl = status?.docsUrl || 'https://zhin.js.org/adapters/milky';

  const chromeActions = useMemo(
    () => (
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="outline" size="sm">
          <a href={docsUrl} target="_blank" rel="noopener noreferrer">
            <BookOpen />
            {t('官方文档')}
          </a>
        </Button>
        {canAdd ? (
          <Button type="button" variant="primary" size="sm" onClick={openAddDialog}>
            <Plus />
            {t('添加 Milky 账号')}
          </Button>
        ) : null}
      </div>
    ),
    [canAdd, docsUrl, openAddDialog, t],
  );

  const inShell = usePageChrome({
    title: 'Milky',
    description: t('管理 Milky 协议多通道连接、Access Token 鉴权与事件流回调。'),
    actions: chromeActions,
    refresh: {
      refreshing: busyKey === 'refresh' || loading,
      onRefresh: () => void refreshAll(),
    },
  });

  const sampleApiUrl = useMemo(() => buildMilkyApiPreview('http://127.0.0.1:3000'), []);
  const sampleEventUrl = useMemo(
    () => buildMilkyEventPreview(previewMode, 'http://127.0.0.1:3000', '/milky/event'),
    [previewMode],
  );

  return (
    <div className="space-y-6">
      {!inShell ? (
        <PageHeader
          title="Milky"
          description={t('管理 Milky 协议多通道连接、Access Token 鉴权与事件流回调。')}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={busyKey === 'refresh'}
                onClick={() => void refreshAll()}
              >
                <RefreshCw />
                {t('刷新')}
              </Button>
              {chromeActions}
            </div>
          }
        />
      ) : null}

      {notice ? (
        <Alert variant={notice.tone}>
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      ) : null}

      {!loading && !canManage && rows.length > 0 ? (
        <Alert>
          <AlertDescription>
            {t('只读预览模式：当前运行环境未挂载可写账号目录，增删改写功能已自动锁定。')}
          </AlertDescription>
        </Alert>
      ) : null}

      <StatGrid label={t('Milky 统计概览')}>
        <StatCard
          icon={Milk}
          label={t('已配置账号')}
          value={rows.length}
          sub={t('持久化与配置清单')}
        />
        <StatCard
          icon={Activity}
          label={t('在线连接')}
          value={onlineCount}
          tone={rows.length > 0 && onlineCount === 0 ? 'warning' : undefined}
          sub={t('实时事件通道')}
        />
        <StatCard
          icon={PlugZap}
          label={t('默认传输模式')}
          value={defaultMode.toUpperCase()}
          sub={t('新连接缺省模式')}
        />
        <StatCard
          icon={ShieldCheck}
          label={t('默认指令前缀')}
          value={defaultPrefix}
          sub={t('缺省触发词设置')}
        />
      </StatGrid>

      {runtime?.needsMigration ? (
        <Alert variant="warning">
          <AlertTitle>{t('需要确认账号迁移')}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {t('当前账号仍由 zhin.config.yml 提供初始引导；确认迁入持久化快照后，后续新增、编辑和写回将由控制台统一管理。')}
            </span>
            {runtime.canMigrate ? (
              <Button
                type="button"
                variant="white"
                size="sm"
                loading={busyKey === 'migrate'}
                onClick={() => void handleConfirmMigrationNow()}
              >
                {busyKey === 'migrate' ? t('正在迁移…') : t('确认迁移')}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      {driftEntries.length > 0 ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <CardTitle>{t('配置文件差异')}</CardTitle>
                <CardDescription>
                  {t('发现持久化账号与 zhin.config.yml 不一致，可按需导入配置或写回 YAML。')}
                </CardDescription>
              </div>
              {drift.canWriteback ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={busyKey === 'writeback'}
                  onClick={() =>
                    void handleWriteback(
                      driftEntries
                        .filter((entry) => entry.kind !== 'config_only')
                        .map((entry) => entry.id),
                    )
                  }
                >
                  <Upload />
                  {t('写回配置')}
                </Button>
              ) : null}
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {driftEntries.map((entry) => {
              const kindLabel = entry.kind === 'config_only'
                ? t('仅配置文件')
                : entry.kind === 'changed'
                  ? t('配置差异')
                  : t('仅快照库');
              const changedKeys = Array.isArray(entry.fields)
                ? entry.fields.map((item: { readonly path: string }) => item.path).join(', ')
                : '';
              return (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-sunken p-3"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <CodeText>{entry.id}</CodeText>
                    <Badge variant={resolveDriftBadgeVariant(entry.kind)}>{kindLabel}</Badge>
                    {changedKeys ? <CodeText>{changedKeys}</CodeText> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {drift.canImport && (entry.kind === 'config_only' || entry.kind === 'changed') ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        loading={busyKey === `import:${entry.id}`}
                        onClick={() => void handleImportDrift(entry.id)}
                      >
                        <Download />
                        {t('导入')}
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      <Section
        title={t('账号列表')}
        description={t('支持正向 WS、SSE 事件流、Webhook POST 与反向 WSS 四种模式，可在线启停、探活并直达对话。')}
      >
        {rows.length === 0 ? (
          <Card>
            <CardContent className="py-8">
              <EmptyState
                icon={Milk}
                title={t('尚未连接 Milky 实例')}
                description={t('填好协议端的 HTTP Base URL 与事件通道模式后，即可一键探测登录态并开始聊天。')}
                action={
                  canAdd
                    ? {
                        label: t('新增连接'),
                        icon: Plus,
                        variant: 'soft',
                        onSelect: openAddDialog,
                      }
                    : undefined
                }
              />
            </CardContent>
          </Card>
        ) : (
          <Grid min={MILKY_CARD_GRID_MIN}>
            {rows.map((account) => {
              const statusPresentation = resolveAccountStatusPresentation(account);
              const probe = probeResults[account.id];
              const isStartingOrStopping =
                busyKey === `start:${account.id}` || busyKey === `stop:${account.id}`;
              const tokenLabel = account.tokenState === 'env'
                ? t('环境变量')
                : account.tokenState === 'masked'
                  ? t('已配置')
                  : t('未设置');
              const prefixDisplay = account.hasCommandPrefixOverride
                ? account.commandPrefix || t('不限前缀')
                : status?.extra?.defaultCommandPrefix
                  ? String(status.extra.defaultCommandPrefix)
                  : t('继承默认');
              const showReconnect = account.connection === 'ws' || account.connection === 'sse';
              const showHeartbeat = account.connection === 'ws' || account.connection === 'wss';

              return (
                <RecordCard
                  key={account.id}
                  title={
                    <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-semibold text-md break-all">{account.id}</span>
                        {account.identityLabel ? <CodeText>{account.identityLabel}</CodeText> : null}
                      </div>
                      <StatusBadge status={statusPresentation.tone}>
                        {locale === 'en' ? statusPresentation.en : statusPresentation.zh}
                      </StatusBadge>
                    </div>
                  }
                  leading={
                    canManage && account.instanceId ? (
                      <Switch
                        checked={account.enabled}
                        disabled={isStartingOrStopping}
                        aria-label={account.id}
                        onCheckedChange={(checked) => void handleToggleStartStop(account, checked)}
                      />
                    ) : (
                      <Badge variant="outline">{t('只读')}</Badge>
                    )
                  }
                  fields={[
                    {
                      key: 'baseUrl',
                      label: t('服务地址'),
                      value: <CodeText className="break-all">{account.baseUrl || '-'}</CodeText>,
                    },
                    {
                      key: 'mode',
                      label: t('传输方式'),
                      value: (
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={resolveConnectionBadgeTone(account.connection)}>
                            {account.connection.toUpperCase()}
                          </Badge>
                          {(account.connection === 'webhook' || account.connection === 'wss') && account.path ? (
                            <CodeText className="break-all">{account.path}</CodeText>
                          ) : null}
                        </div>
                      ),
                    },
                    {
                      key: 'token',
                      label: t('Access Token'),
                      value: (
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={account.tokenState === 'empty' ? 'warning' : 'success'}>
                            {tokenLabel}
                          </Badge>
                          {account.tokenState === 'env' ? (
                            <CodeText>{account.rawTokenPreview}</CodeText>
                          ) : null}
                        </div>
                      ),
                    },
                    {
                      key: 'prefix',
                      label: t('命令前缀'),
                      value: <CodeText>{prefixDisplay}</CodeText>,
                    },
                    ...(showReconnect && account.reconnectInterval
                      ? [
                          {
                            key: 'reconnect',
                            label: t('重连周期'),
                            value: <CodeText>{`${account.reconnectInterval} ms`}</CodeText>,
                          },
                        ]
                      : []),
                    ...(showHeartbeat && account.heartbeatInterval
                      ? [
                          {
                            key: 'heartbeat',
                            label: t('心跳周期'),
                            value: <CodeText>{`${account.heartbeatInterval} ms`}</CodeText>,
                          },
                        ]
                      : []),
                  ]}
                  actions={
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={busyKey === `test:${account.id}`}
                        onClick={() => void handleTestConnection(account)}
                      >
                        <PlugZap />
                        {t('测试连接')}
                      </Button>
                      <Button asChild variant="outline" size="sm">
                        <a
                          href={account.chatUrl}
                          onClick={(event) => {
                            event.preventDefault();
                            navigateSpa(account.chatUrl);
                          }}
                        >
                          <MessageSquare />
                          {t('进入对话')}
                          <ArrowRight />
                        </a>
                      </Button>
                      {canManage && account.instanceId ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => openEditDialog(account)}
                        >
                          <Pencil />
                          {t('编辑')}
                        </Button>
                      ) : null}
                      {canRemove && account.instanceId ? (
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          onClick={() => setRemoveTarget(account)}
                        >
                          <Trash2 />
                          {t('移除')}
                        </Button>
                      ) : null}
                    </div>
                  }
                >
                  {account.error ? (
                    <Alert variant="destructive">
                      <AlertDescription>{account.error}</AlertDescription>
                    </Alert>
                  ) : null}
                  {probe ? (
                    <Alert variant={probe.connected ? 'success' : 'warning'}>
                      <AlertDescription>
                        {`${probe.connected ? t('在线') : t('离线')}${probe.message ? ` · ${probe.message}` : ''}${probe.latencyMs !== undefined ? ` (${probe.latencyMs} ms)` : ''}`}
                      </AlertDescription>
                    </Alert>
                  ) : null}
                </RecordCard>
              );
            })}
          </Grid>
        )}
      </Section>

      <Section
        title={t('协议接入与能力矩阵')}
        description={t('切换传输模式即时生成 Milky HTTP API 与事件订阅地址，并查看适配器原生 IM 能力。')}
      >
        <Tabs defaultValue="transports">
          <TabsList>
            <TabsTrigger value="transports">{t('四种接入模式')}</TabsTrigger>
            <TabsTrigger value="endpoints">{t('端点预览与鉴权')}</TabsTrigger>
            <TabsTrigger value="capabilities">{t('原生能力徽标')}</TabsTrigger>
          </TabsList>

          <TabsContent value="transports">
            <Grid min="16rem">
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-md">{t('正向 WS 客户端')}</CardTitle>
                    <Badge tone={1}>ws</Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2">
                  <p className="text-body text-muted-foreground">
                    {t('主动连接协议端 ws(s)://baseUrl/event，内置重连与心跳保活，适合本地及内网部署。')}
                  </p>
                  <CodeText>ws://127.0.0.1:3000/event</CodeText>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-md">{t('SSE 流式订阅')}</CardTitle>
                    <Badge tone={2}>sse</Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2">
                  <p className="text-body text-muted-foreground">
                    {t('通过 HTTP GET /event 接收 text/event-stream 单向事件流，对标准 HTTP 代理兼容性极佳。')}
                  </p>
                  <CodeText>GET /event</CodeText>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-md">{t('Webhook HTTP POST')}</CardTitle>
                    <Badge tone={3}>webhook</Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2">
                  <p className="text-body text-muted-foreground">
                    {t('由 Zhin HTTP Host 挂载 POST 回调入口，协议端推送事件并回传 HTTP /api/{action}。')}
                  </p>
                  <CodeText>POST /milky/event</CodeText>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-md">{t('反向 WebSocket 服务')}</CardTitle>
                    <Badge tone={4}>wss</Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2">
                  <p className="text-body text-muted-foreground">
                    {t('Zhin 暴露反向 WS 升级端点，兼容内网穿透协议端主动连入并按 Token 鉴权。')}
                  </p>
                  <CodeText>WS /milky/event</CodeText>
                </CardContent>
              </Card>
            </Grid>
          </TabsContent>

          <TabsContent value="endpoints">
            <Card>
              <CardContent className="space-y-4 pt-6">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-label font-medium text-muted-foreground">{t('模式选择预览')}</span>
                  {MILKY_CONNECTION_MODES.map((mode) => (
                    <Chip
                      key={mode}
                      tone={resolveConnectionBadgeTone(mode)}
                      pressed={previewMode === mode}
                      onPressedChange={() => setPreviewMode(mode)}
                    >
                      {mode.toUpperCase()}
                    </Chip>
                  ))}
                </div>

                <KeyValueList
                  columns={1}
                  items={[
                    {
                      key: 'api',
                      label: t('HTTP API 出站模板'),
                      value: <CodeText className="break-all">POST {sampleApiUrl}</CodeText>,
                    },
                    {
                      key: 'event',
                      label: t('事件流 / 回调地址'),
                      value: (
                        <div className="flex flex-wrap items-center gap-2">
                          <CodeText className="break-all">{sampleEventUrl}</CodeText>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void handleCopyPreview('event-url', sampleEventUrl)}
                          >
                            {copiedId === 'event-url' ? <Check /> : <Copy />}
                            {copiedId === 'event-url' ? t('已复制') : t('复制')}
                          </Button>
                        </div>
                      ),
                    },
                    {
                      key: 'auth',
                      label: t('鉴权校验说明'),
                      value: (
                        <p className="text-body text-muted-foreground">
                          {t('所有模式统一使用 Authorization: Bearer 或 access_token 查询参数鉴权，回调路径均受统一协议校验保护。')}
                        </p>
                      ),
                    },
                  ]}
                />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="capabilities">
            <Grid min="16rem">
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-md">{t('引用回复 (quoteReply)')}</CardTitle>
                    <Badge variant="success">Supported</Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-body text-muted-foreground">
                    {t('原生构造 reply 消息段与 message_seq 引用定位，还原完整上下文回复体验。')}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-md">{t('消息撤回 (recall)')}</CardTitle>
                    <Badge variant="success">Supported</Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-body text-muted-foreground">
                    {t('同时支持私聊 recall_private_message 与群聊 recall_group_message 精准撤回。')}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-md">{t('群角色识别 (platformStanding)')}</CardTitle>
                    <Badge variant="info">Standing</Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-body text-muted-foreground">
                    {t('解析 owner、admin、member 等群身份并向核心权限/上下文层注入平台站位信息。')}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-md">{t('多格式媒体收发')}</CardTitle>
                    <Badge variant="success">URL / Base64</Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-body text-muted-foreground">
                    {t('兼容 URL 与 Base64 编码的图片、语音及视频段投递，入站自动解析媒体引用。')}
                  </p>
                </CardContent>
              </Card>
            </Grid>
          </TabsContent>
        </Tabs>
      </Section>

      <MilkyAccountDialog
        open={dialogOpen}
        initialForm={dialogForm}
        submitting={dialogSubmitting}
        submitError={dialogError}
        requiresMigrationConfirm={Boolean(runtime?.needsMigration)}
        onOpenChange={setDialogOpen}
        onSubmit={handleDialogSubmit}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null);
        }}
        title={t('确认移除账号')}
        description={t('移除后将停止该 Milky 连接并从持久化清单删除，历史会话消息不受影响。')}
        variant="destructive"
        confirmText={removeTarget?.id}
        onConfirm={handleRemoveConfirm}
      />
    </div>
  );
}

export default function MilkyConsolePage(props: MilkyWorkbenchProps = {}) {
  return <MilkyWorkbench {...props} />;
}
