import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  Download,
  MessageSquare,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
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
import { SatoriAccountDialog } from './AccountDialog.js';
import { SATORI_CARD_GRID_MIN, resolveAccountStatusPresentation, resolveDriftBadgeVariant } from './styles.js';
import {
  buildSatoriAccountRows,
  buildSatoriApiPreview,
  buildSatoriWebhookPreview,
  buildSatoriWsPreview,
  copyTextToClipboard,
  createEditSatoriForm,
  createEmptySatoriForm,
  fetchSatoriDrift,
  fetchSatoriEndpoints,
  fetchSatoriStatus,
  formatSatoriRpcError,
  mutateSatoriAccount,
  navigateSpa,
  resolveSatoriPluginId,
  testSatoriEndpoint,
  writebackSatoriConfig,
} from './rpc.js';
import type {
  SatoriAccountFormState,
  SatoriAccountRow,
  SatoriBannerNotice,
  SatoriConnectionTestResult,
  SatoriDriftView,
  SatoriStatusView,
  SatoriWorkbenchProps,
} from './types.js';

export const meta = definePage({
  title: 'Satori',
  titleI18n: { en: 'Satori' },
  icon: 'Sparkles',
  order: 72,
  requiredPermissions: ['satori:read'],
  keywords: {
    'zh-CN': ['跨平台', 'Chronocat', 'Koishi', 'WebSocket', 'Webhook', '多平台', '事件推送'],
    en: ['cross-platform', 'chronocat', 'koishi', 'websocket', 'webhook', 'multi-platform', 'token-auth'],
  },
});

const SATORI_PAGE_EN: Readonly<Record<string, string>> = {
  '管理 Satori v1 多平台连接、登录身份与 Webhook 回调配置。': 'Manage Satori v1 multi-platform endpoints, login identities, and webhook ingress.',
  '添加 Satori 账号': 'Add Satori Bot',
  '官方文档': 'Protocol Docs',
  '刷新': 'Refresh',
  'Satori 统计概览': 'Satori Metrics Overview',
  '已配置账号': 'Configured Bots',
  '持久化与配置清单': 'Snapshot & config registry',
  '在线连接': 'Online Sessions',
  '活跃事件通道': 'Active event streams',
  '实例默认传输': 'Instance Transport',
  '新建账号初始值': 'Default transport preset',
  '默认指令前缀': 'Default Prefix',
  '缺省触发词设置': 'Fallback trigger rule',
  '不限': 'None',
  '需要确认账号迁移': 'Account Migration Pending',
  '当前账号仍由 zhin.config.yml 提供初始引导；确认迁入持久化快照后，后续新增、编辑和写回将由控制台统一管理。': 'Endpoints are currently seeded from zhin.config.yml; confirm migrating into snapshot storage to unlock console persistence.',
  '确认迁移': 'Confirm Migration',
  '配置文件差异': 'Config Drift Detected',
  '发现持久化账号与 zhin.config.yml 不一致，可按需导入配置或写回 YAML。': 'Persisted accounts differ from zhin.config.yml; import entries or write back changes.',
  '导入': 'Import',
  '写回配置': 'Write Back',
  '已写回配置，实例将在重载后重连。': 'Config written back; plugin instance will reconnect.',
  '已导入账号 {0}。': 'Imported account {0}.',
  '正在迁移…': 'Migrating…',
  '账号列表': 'Bot Connections',
  '每个连接绑定明确的 platform 与 userId，支持在线启停、延迟测试与实时会话入口。': 'Each connection matches an exact platform + userId pair with live toggle, connectivity probing, and chat routing.',
  '尚未接入 Satori 机器人': 'No Satori Bots Yet',
  '配置 Chronocat、Koishi 或其他 Satori v1 服务端点后，即可在这里测试连通性并进入对话。': 'Register a Chronocat, Koishi, or custom Satori v1 endpoint to verify connectivity and open chat scopes.',
  '新增连接': 'New Connection',
  '服务地址': 'Server URL',
  '传输方式': 'Transport',
  '令牌状态': 'Auth Token',
  '命令前缀': 'Prefix',
  '心跳周期': 'Heartbeat',
  '测试连接': 'Test link',
  '编辑': 'Edit',
  '移除': 'Remove',
  '进入对话': 'Open chat',
  '环境变量': 'Env var',
  '已配置': 'Configured',
  '未设置': 'Not set',
  '不限前缀': 'No prefix',
  '继承默认': 'Inherited',
  '确认移除账号': 'Confirm Account Removal',
  '移除后将停止该 Satori 连接并从持久化清单删除，历史会话记录仍保留。': 'Removing stops this Satori endpoint and deletes it from persisted storage while keeping history.',
  '协议与接入指引': 'Protocol & Onboarding Guide',
  '查看 Satori v1 标准 HTTP/WS 接口规范、回调路径生成规则与内置能力支持情况。': 'Inspect Satori v1 HTTP/WS specs, live callback endpoints, and supported IM capabilities.',
  '接入指南': 'Onboarding',
  '回调与鉴权': 'Callback & Auth',
  '多平台能力': 'Capabilities',
  '步骤一：准备服务地址': '1. Prepare Server URL',
  '在 Chronocat 或 Koishi 启用 Satori v1 接口并取得监听端口（常见默认 5140 或 5500）。': 'Enable Satori v1 on Chronocat or Koishi and note the HTTP/WS port (commonly 5140 or 5500).',
  '步骤二：锁定登录身份': '2. Pin Login Identity',
  '每条 Zhin 连接严格匹配一对 platform 与 userId，避免多机器人共享网关时事件串号。': 'Each Zhin endpoint enforces an exact platform + userId pair so multi-bot gateways never cross events.',
  '步骤三：选择事件传输': '3. Choose Transport',
  '内网开发推荐使用 WebSocket 正向长连接；公网反向代理环境可切换 Webhook POST 入站。': 'Use forward WebSocket for local setups or switch to HTTP POST Webhook when exposing a public route.',
  'Webhook 入站预览': 'Webhook Ingress Preview',
  'HTTP API 出站模板': 'HTTP API Outbound',
  'WS IDENTIFY 地址': 'WebSocket Endpoint',
  '鉴权要求': 'Authentication Rules',
  '出站 API 与 Webhook 入站统一携带 Bearer Token，且响应头需包含 Satori-Platform 与 Satori-User-ID。': 'Both outbound API requests and incoming webhooks authenticate via Bearer tokens alongside platform and user headers.',
  '复制': 'Copy',
  '已复制': 'Copied',
  '多平台登录精确路由': 'Strict Multi-Login Routing',
  '入站仅放行与配置完全匹配的 login 对象，支持 Chronocat、QQ、OneBot 等同网关托管。': 'Inbound filtering admits only matching login payloads across Chronocat, QQ, and OneBot gateways.',
  '消息撤回与表情表态': 'Recall & Reactions',
  '原生对接 message.delete 撤回及 reaction.create / reaction.delete 互动能力。': 'Maps natively to message.delete recall and reaction.create / reaction.delete controls.',
  '被动上下文透传': 'Passive Referrer Context',
  '自动保留事件中的 referrer 对象并在被动回复时原样回传协议端。': 'Preserves event referrer metadata and forwards it back unchanged on passive replies.',
  '不支持平台头衔': 'No Platform Standing',
  'Satori v1 协议未定义群头衔等级模型，跨平台资料字段保持极简对齐。': 'Satori v1 omits group standing levels; profile metadata stays minimal across platforms.',
  '只读预览模式：当前运行环境未挂载可写账号目录，增删改写功能已自动锁定。': 'Read-only view: writable adapter repository is unavailable in this environment.',
  '只读': 'Read-only',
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

export function SatoriWorkbench({
  initialStatus,
  initialEndpoints,
  initialDrift,
  initialPluginId,
  initialLocale,
}: SatoriWorkbenchProps) {
  const { locale: detectedLocale, t: localeT } = useLocale(SATORI_PAGE_EN);
  const locale: ConsoleLocale = initialLocale ?? detectedLocale;
  const t = useCallback(
    (zh: string, ...values: readonly (string | number)[]) => {
      if (initialLocale === undefined) {
        return localeT(zh, ...values);
      }
      const template = initialLocale === 'en' ? (SATORI_PAGE_EN[zh] ?? zh) : zh;
      return template.replace(/\{(\d+)\}/g, (match, index) => {
        const val = values[Number(index)];
        return val === undefined ? match : String(val);
      });
    },
    [initialLocale, localeT],
  );

  const hasInitialSnapshot = initialStatus !== undefined;
  const [pluginId, setPluginId] = useState<string>(initialPluginId || 'root/satori');
  const [status, setStatus] = useState<SatoriStatusView>(initialStatus ?? {});
  const [endpoints, setEndpoints] = useState<readonly ConsoleEndpointSummary[]>(initialEndpoints ?? []);
  const [drift, setDrift] = useState<SatoriDriftView>(initialDrift ?? {});
  const [loading, setLoading] = useState(!hasInitialSnapshot);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<SatoriBannerNotice | null>(null);
  const [probeResults, setProbeResults] = useState<Readonly<Record<string, SatoriConnectionTestResult>>>({});

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogForm, setDialogForm] = useState<SatoriAccountFormState>(() => createEmptySatoriForm(initialStatus));
  const [dialogSubmitting, setDialogSubmitting] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const [removeTarget, setRemoveTarget] = useState<SatoriAccountRow | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [samplePath, setSamplePath] = useState('/satori/webhook');

  const refreshAll = useCallback(async (explicitPluginId?: string) => {
    setBusyKey('refresh');
    try {
      const targetPluginId = await resolveSatoriPluginId(explicitPluginId || pluginId);
      setPluginId(targetPluginId);
      const [nextStatus, nextEndpoints, nextDrift] = await Promise.all([
        fetchSatoriStatus(targetPluginId).catch(() => ({} as SatoriStatusView)),
        fetchSatoriEndpoints().catch(() => [] as ConsoleEndpointSummary[]),
        fetchSatoriDrift(targetPluginId).catch(() => ({} as SatoriDriftView)),
      ]);
      setStatus(nextStatus && typeof nextStatus === 'object' ? nextStatus : {});
      setEndpoints(Array.isArray(nextEndpoints) ? nextEndpoints : []);
      setDrift(nextDrift && typeof nextDrift === 'object' ? nextDrift : {});
    } catch (error) {
      setNotice({ tone: 'destructive', message: formatSatoriRpcError(error, locale) });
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
    () => buildSatoriAccountRows(status, endpoints, drift),
    [status, endpoints, drift],
  );

  const runtime = status?.runtime;
  const canManage = Boolean(runtime?.canManage ?? status?.canAdd);
  const canAdd = Boolean(status?.canAdd !== false && canManage);
  const canRemove = Boolean(status?.canRemove !== false && canManage);
  const onlineCount = rows.filter((item) => item.connected).length;
  const defaultConnection = status?.extra?.connection === 'webhook' ? 'webhook' : 'ws';
  const defaultHeartbeat = typeof status?.extra?.heartbeat_interval === 'number'
    ? String(status.extra.heartbeat_interval)
    : '10000';
  const defaultPrefix = typeof status?.extra?.defaultCommandPrefix === 'string' && status.extra.defaultCommandPrefix
    ? status.extra.defaultCommandPrefix
    : t('不限');

  const driftEntries = useMemo(
    () => (Array.isArray(drift?.entries) ? drift.entries.filter((item) => item && item.kind !== 'in_sync') : []),
    [drift],
  );

  const openAddDialog = useCallback(() => {
    setDialogError(null);
    setDialogForm(createEmptySatoriForm(status));
    setDialogOpen(true);
  }, [status]);

  const openEditDialog = (account: SatoriAccountRow) => {
    setDialogError(null);
    setDialogForm(createEditSatoriForm(account, status));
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
      const targetPluginId = await resolveSatoriPluginId(pluginId);
      const casPayload = {
        expectedGeneration: runtime?.generation ?? 0,
        expectedRevision: runtime?.revision ?? null,
        ...(request.confirmMigration ? { confirmMigration: true } : {}),
      };

      if (request.action === 'add') {
        await mutateSatoriAccount(targetPluginId, 'add', {
          id: request.id,
          values: request.values,
          ...casPayload,
        });
        setNotice({ tone: 'success', message: t('账号 {0} 已保存，请切换右侧开关启动连接。', request.id) });
      } else if (request.action === 'replace') {
        if (!dialogForm.instanceId) {
          throw new Error('Missing instanceId for endpoint-replace');
        }
        await mutateSatoriAccount(targetPluginId, 'replace', {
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
        await mutateSatoriAccount(targetPluginId, 'update', {
          instanceId: dialogForm.instanceId,
          values: request.values,
          ...casPayload,
        });
        setNotice({ tone: 'success', message: t('账号 {0} 配置已更新。', request.id) });
      }

      setDialogOpen(false);
      await refreshAll(targetPluginId);
    } catch (error) {
      const msg = formatSatoriRpcError(error, locale);
      setDialogError(msg);
      if (error instanceof Error && error.name === 'SatoriRpcError') {
        const rpcErr = error as { readonly code?: string };
        if (rpcErr.code === 'conflict') {
          await refreshAll();
        }
      }
    } finally {
      setDialogSubmitting(false);
    }
  };

  const handleToggleStartStop = async (account: SatoriAccountRow, nextEnabled: boolean) => {
    if (!canManage || !account.instanceId) return;
    const action = nextEnabled ? 'start' : 'stop';
    setBusyKey(`${action}:${account.id}`);
    setNotice(null);
    try {
      const targetPluginId = await resolveSatoriPluginId(pluginId);
      await mutateSatoriAccount(targetPluginId, action, {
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
      setNotice({ tone: 'destructive', message: formatSatoriRpcError(error, locale) });
      await refreshAll();
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestConnection = async (account: SatoriAccountRow) => {
    setBusyKey(`test:${account.id}`);
    setNotice(null);
    try {
      const result = await testSatoriEndpoint(account.canonicalId || account.id);
      setProbeResults((prev) => ({ ...prev, [account.id]: result }));
      const detail = result.message || (result.connected ? t('在线') : t('离线'));
      setNotice({
        tone: result.connected ? 'success' : 'warning',
        message: `${t('测试结果：{0}', detail)}${result.latencyMs !== undefined ? ` (${result.latencyMs} ms)` : ''}`,
      });
    } catch (error) {
      setNotice({ tone: 'destructive', message: formatSatoriRpcError(error, locale) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveConfirm = async () => {
    if (!removeTarget?.instanceId) return;
    const targetPluginId = await resolveSatoriPluginId(pluginId);
    await mutateSatoriAccount(targetPluginId, 'remove', {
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
      const targetPluginId = await resolveSatoriPluginId(pluginId);
      await mutateSatoriAccount(targetPluginId, 'update', {
        instanceId: first.instanceId,
        values: {},
        expectedGeneration: runtime?.generation ?? 0,
        expectedRevision: runtime?.revision ?? null,
        confirmMigration: true,
      });
      await refreshAll(targetPluginId);
    } catch (error) {
      setNotice({ tone: 'destructive', message: formatSatoriRpcError(error, locale) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleImportDrift = async (id: string) => {
    setBusyKey(`import:${id}`);
    setNotice(null);
    try {
      const targetPluginId = await resolveSatoriPluginId(pluginId);
      await mutateSatoriAccount(targetPluginId, 'import', {
        id,
        start: false,
        expectedGeneration: runtime?.generation ?? 0,
        expectedRevision: runtime?.revision ?? null,
        ...(runtime?.needsMigration ? { confirmMigration: true } : {}),
      });
      setNotice({ tone: 'success', message: t('已导入账号 {0}。', id) });
      await refreshAll(targetPluginId);
    } catch (error) {
      setNotice({ tone: 'destructive', message: formatSatoriRpcError(error, locale) });
    } finally {
      setBusyKey(null);
    }
  };

  const handleWriteback = async (ids: readonly string[]) => {
    if (!ids.length) return;
    setBusyKey('writeback');
    setNotice(null);
    try {
      const targetPluginId = await resolveSatoriPluginId(pluginId);
      const res = await writebackSatoriConfig(targetPluginId, ids, runtime?.generation);
      setNotice({ tone: 'success', message: res.message || t('已写回配置，实例将在重载后重连。') });
      await refreshAll(targetPluginId);
    } catch (error) {
      setNotice({ tone: 'destructive', message: formatSatoriRpcError(error, locale) });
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

  const docsUrl = status?.docsUrl || 'https://zhin.js.org/adapters/satori';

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
            {t('添加 Satori 账号')}
          </Button>
        ) : null}
      </div>
    ),
    [canAdd, docsUrl, openAddDialog, t],
  );

  const inShell = usePageChrome({
    title: 'Satori',
    description: t('管理 Satori v1 多平台连接、登录身份与 Webhook 回调配置。'),
    actions: chromeActions,
    refresh: {
      refreshing: busyKey === 'refresh' || loading,
      onRefresh: () => void refreshAll(),
    },
  });

  const sampleWebhookUrl = useMemo(() => buildSatoriWebhookPreview(samplePath), [samplePath]);
  const sampleApiUrl = useMemo(() => buildSatoriApiPreview('http://127.0.0.1:5140'), []);
  const sampleWsUrl = useMemo(() => buildSatoriWsPreview('http://127.0.0.1:5140'), []);

  return (
    <div className="space-y-6">
      {!inShell ? (
        <PageHeader
          title="Satori"
          description={t('管理 Satori v1 多平台连接、登录身份与 Webhook 回调配置。')}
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

      <StatGrid label={t('Satori 统计概览')}>
        <StatCard
          icon={Sparkles}
          label={t('已配置账号')}
          value={rows.length}
          sub={t('持久化与配置清单')}
        />
        <StatCard
          icon={Activity}
          label={t('在线连接')}
          value={onlineCount}
          tone={rows.length > 0 && onlineCount === 0 ? 'warning' : undefined}
          sub={t('活跃事件通道')}
        />
        <StatCard
          icon={PlugZap}
          label={t('实例默认传输')}
          value={defaultConnection.toUpperCase()}
          unit={defaultConnection === 'ws' ? `${defaultHeartbeat}ms` : undefined}
          sub={t('新建账号初始值')}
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
        description={t('每个连接绑定明确的 platform 与 userId，支持在线启停、延迟测试与实时会话入口。')}
      >
        {rows.length === 0 ? (
          <Card>
            <CardContent className="py-8">
              <EmptyState
                icon={Sparkles}
                title={t('尚未接入 Satori 机器人')}
                description={t('配置 Chronocat、Koishi 或其他 Satori v1 服务端点后，即可在这里测试连通性并进入对话。')}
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
          <Grid min={SATORI_CARD_GRID_MIN}>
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

              return (
                <RecordCard
                  key={account.id}
                  title={
                    <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-semibold text-md break-all">{account.id}</span>
                        {account.platform || account.userId ? (
                          <CodeText>{`${account.platform || '?'}:${account.userId || '?'}`}</CodeText>
                        ) : null}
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
                          <Badge tone={account.connection === 'webhook' ? 2 : 1}>
                            {account.connection.toUpperCase()}
                          </Badge>
                          {account.connection === 'webhook' && account.path ? (
                            <CodeText className="break-all">{account.path}</CodeText>
                          ) : null}
                        </div>
                      ),
                    },
                    {
                      key: 'token',
                      label: t('令牌状态'),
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
                    ...(account.connection === 'ws' && account.heartbeatInterval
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
        title={t('协议与接入指引')}
        description={t('查看 Satori v1 标准 HTTP/WS 接口规范、回调路径生成规则与内置能力支持情况。')}
      >
        <Tabs defaultValue="onboarding">
          <TabsList>
            <TabsTrigger value="onboarding">{t('接入指南')}</TabsTrigger>
            <TabsTrigger value="callbacks">{t('回调与鉴权')}</TabsTrigger>
            <TabsTrigger value="capabilities">{t('多平台能力')}</TabsTrigger>
          </TabsList>

          <TabsContent value="onboarding">
            <Grid min="16rem">
              <Card>
                <CardHeader>
                  <CardTitle className="text-md">{t('步骤一：准备服务地址')}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  <p className="text-body text-muted-foreground">
                    {t('在 Chronocat 或 Koishi 启用 Satori v1 接口并取得监听端口（常见默认 5140 或 5500）。')}
                  </p>
                  <CodeText>http://127.0.0.1:5140</CodeText>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-md">{t('步骤二：锁定登录身份')}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  <p className="text-body text-muted-foreground">
                    {t('每条 Zhin 连接严格匹配一对 platform 与 userId，避免多机器人共享网关时事件串号。')}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="secondary">chronocat</Badge>
                    <Badge variant="secondary">qq</Badge>
                    <Badge variant="secondary">onebot</Badge>
                    <Badge variant="secondary">discord</Badge>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-md">{t('步骤三：选择事件传输')}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  <p className="text-body text-muted-foreground">
                    {t('内网开发推荐使用 WebSocket 正向长连接；公网反向代理环境可切换 Webhook POST 入站。')}
                  </p>
                  <CodeText>ws / webhook</CodeText>
                </CardContent>
              </Card>
            </Grid>
          </TabsContent>

          <TabsContent value="callbacks">
            <Card>
              <CardContent className="space-y-4 pt-6">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">HTTP + WS / POST</Badge>
                  <p className="text-body text-muted-foreground">
                    {t('出站 API 与 Webhook 入站统一携带 Bearer Token，且响应头需包含 Satori-Platform 与 Satori-User-ID。')}
                  </p>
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
                      key: 'ws',
                      label: t('WS IDENTIFY 地址'),
                      value: <CodeText className="break-all">{sampleWsUrl}</CodeText>,
                    },
                    {
                      key: 'webhook',
                      label: t('Webhook 入站预览'),
                      value: (
                        <div className="flex flex-wrap items-center gap-2">
                          <Chip pressed={samplePath === '/satori/webhook'} onPressedChange={() => setSamplePath('/satori/webhook')}>
                            /satori/webhook
                          </Chip>
                          <Chip pressed={samplePath === '/satori/events'} onPressedChange={() => setSamplePath('/satori/events')}>
                            /satori/events
                          </Chip>
                          <CodeText className="break-all">{sampleWebhookUrl}</CodeText>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void handleCopyPreview('webhook', sampleWebhookUrl)}
                          >
                            {copiedId === 'webhook' ? <Check /> : <Copy />}
                            {copiedId === 'webhook' ? t('已复制') : t('复制')}
                          </Button>
                        </div>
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
                    <CardTitle className="text-md">{t('多平台登录精确路由')}</CardTitle>
                    <Badge variant="success">Supported</Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-body text-muted-foreground">
                    {t('入站仅放行与配置完全匹配的 login 对象，支持 Chronocat、QQ、OneBot 等同网关托管。')}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-md">{t('消息撤回与表情表态')}</CardTitle>
                    <Badge variant="success">Supported</Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-body text-muted-foreground">
                    {t('原生对接 message.delete 撤回及 reaction.create / reaction.delete 互动能力。')}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-md">{t('被动上下文透传')}</CardTitle>
                    <Badge variant="info">Context</Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-body text-muted-foreground">
                    {t('自动保留事件中的 referrer 对象并在被动回复时原样回传协议端。')}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-md">{t('不支持平台头衔')}</CardTitle>
                    <Badge variant="secondary">Protocol Spec</Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="text-body text-muted-foreground">
                    {t('Satori v1 协议未定义群头衔等级模型，跨平台资料字段保持极简对齐。')}
                  </p>
                </CardContent>
              </Card>
            </Grid>
          </TabsContent>
        </Tabs>
      </Section>

      <SatoriAccountDialog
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
        description={t('移除后将停止该 Satori 连接并从持久化清单删除，历史会话记录仍保留。')}
        variant="destructive"
        confirmText={removeTarget?.id}
        onConfirm={handleRemoveConfirm}
      />
    </div>
  );
}

export default function SatoriConsolePage(props: SatoriWorkbenchProps = {}) {
  return <SatoriWorkbench {...props} />;
}
