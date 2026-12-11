import { definePage } from '@zhin.js/console-contract';
import {
  resolvePluginId,
  useLocale,
  useRpcResource,
  type AdapterConsoleStatus,
  type ConsoleEndpointSummary,
} from '@zhin.js/client';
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
  CodeText,
  ConfirmDialog,
  ContentStack,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Disclosure,
  EmptyState,
  ErrorAlert,
  FormField,
  Grid,
  Input,
  PageHeader,
  PageShell,
  RecordCard,
  Section,
  Segmented,
  SelectField,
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
  Activity,
  Bird,
  Check,
  Copy,
  Globe,
  Link2,
  MessageSquare,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Webhook,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { LarkSdkLogLevel } from '../../src/sdk-logger.js';
import {
  buildLarkWebhookUrl,
  callLarkPluginRpc,
  createEmptyLarkForm,
  createLarkEditBaseline,
  DEFAULT_LARK_WEBHOOK_PATH,
  defaultLarkApiBase,
  describeLarkRpcError,
  FEISHU_OPEN_API_BASE,
  fetchLarkEndpoints,
  formatLarkFailureReason,
  generateLarkSecret,
  isLarkIdentityModified,
  isLocalOrPrivateOrigin,
  LARK_GLOBAL_OPEN_API_BASE,
  LARK_SDK_LOG_LEVEL_VALUES,
  LARK_WORKBENCH_DICTIONARY,
  larkChatHref,
  normalizeLarkWebhookPath,
  resolveAccountIsFeishu,
  resolveAccountMode,
  resolveLarkStatusBadge,
  safeConfiguredMap,
  safePickRuntime,
  testLarkEndpointConnection,
  validateAndBuildLarkAddPayload,
  validateAndBuildLarkEditPayload,
  type LarkConnectionMode,
  type LarkEditBaseline,
  type LarkFormState,
  type LarkMutationResult,
  type LarkRuntimeEndpoint,
} from './workbench.js';

export const meta = definePage({
  title: 'Lark',
  titleI18n: { en: 'Lark' },
  icon: 'Bird',
  order: 66,
  requiredPermissions: ['lark:read'],
  keywords: {
    'zh-CN': ['飞书', '飞书机器人', '事件订阅'],
    en: ['feishu', 'long connection', 'webhook'],
  },
});

export interface LarkWorkbenchProps {
  readonly pluginId?: string;
}

interface NoticeBannerState {
  readonly kind: 'ok' | 'error';
  readonly message: string;
}

interface MigrationConfirmState {
  readonly ids: readonly string[];
  readonly run: () => Promise<void>;
}

const LOG_LEVEL_OPTIONS: readonly { readonly value: LarkSdkLogLevel; readonly label: string }[] = [
  { value: 'fatal', label: 'fatal (致命错误)' },
  { value: 'error', label: 'error (错误，默认)' },
  { value: 'warn', label: 'warn (警告)' },
  { value: 'info', label: 'info (信息)' },
  { value: 'debug', label: 'debug (调试)' },
  { value: 'trace', label: 'trace (跟踪)' },
];

function applyRegionSelection(prev: LarkFormState, nextIsFeishu: boolean): LarkFormState {
  const prevDefault = defaultLarkApiBase(prev.isFeishu);
  const nextDefault = defaultLarkApiBase(nextIsFeishu);
  const nextApiBase =
    !prev.apiBaseUrl.trim() || prev.apiBaseUrl.trim() === prevDefault
      ? nextDefault
      : prev.apiBaseUrl;
  return { ...prev, isFeishu: nextIsFeishu, apiBaseUrl: nextApiBase };
}

export default function LarkWorkbenchPage(props?: LarkWorkbenchProps) {
  const { locale, t } = useLocale(LARK_WORKBENCH_DICTIONARY);
  const [pluginId, setPluginId] = useState<string | undefined>(props?.pluginId);

  useEffect(() => {
    let active = true;
    void resolvePluginId({
      pluginId: props?.pluginId,
      adapter: 'lark',
      fallback: 'root/lark',
    }).then((resolved) => {
      if (active && resolved) setPluginId(resolved);
    });
    return () => {
      active = false;
    };
  }, [props?.pluginId]);

  const statusResource = useRpcResource<AdapterConsoleStatus>(
    pluginId ? `lark:status:${pluginId}` : undefined,
    async () => callLarkPluginRpc<AdapterConsoleStatus>(pluginId!, 'status'),
  );

  const endpointsResource = useRpcResource<readonly ConsoleEndpointSummary[]>(
    pluginId ? `lark:endpoints:${pluginId}` : undefined,
    async () => (await fetchLarkEndpoints()).endpoints,
    { pollMs: 12000 },
  );

  const statusData = statusResource.data;
  const runtime = safePickRuntime(statusData);
  const runtimeEndpoints = useMemo<readonly LarkRuntimeEndpoint[]>(
    () => (Array.isArray(runtime?.endpoints) ? runtime.endpoints.filter((item) => !item.removed) : []),
    [runtime?.endpoints],
  );
  const configuredMap = useMemo(() => safeConfiguredMap(statusData), [statusData]);
  const summaryByEndpoint = useMemo(() => {
    const map = new Map<string, ConsoleEndpointSummary>();
    const list = Array.isArray(endpointsResource.data) ? endpointsResource.data : [];
    for (const item of list) {
      if (item && item.adapter === 'lark') {
        const key = item.endpoint?.id ?? item.name;
        if (key) map.set(key, item);
      }
    }
    return map;
  }, [endpointsResource.data]);

  const existingIds = useMemo(
    () => runtimeEndpoints.map((item) => item.endpointId).filter(Boolean),
    [runtimeEndpoints],
  );

  const [notice, setNotice] = useState<NoticeBannerState | undefined>();
  const [runtimeBlocked, setRuntimeBlocked] = useState(false);
  const [busyKey, setBusyKey] = useState<string | undefined>();
  const [migration, setMigration] = useState<MigrationConfirmState | undefined>();

  // Onboarding guide state (dual-track mode tabs + region + webhook URL preview)
  const [guideMode, setGuideMode] = useState<LarkConnectionMode>('websocket');
  const [guideRegion, setGuideRegion] = useState<'feishu' | 'lark'>('feishu');
  const [previewPath, setPreviewPath] = useState(DEFAULT_LARK_WEBHOOK_PATH);
  const [previewOrigin, setPreviewOrigin] = useState('');
  const [copiedTarget, setCopiedTarget] = useState<string | undefined>();
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Add dialog state
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState<LarkFormState>(() => createEmptyLarkForm([], 'websocket', true));
  const [addFormError, setAddFormError] = useState<string | undefined>();
  const [addBase, setAddBase] = useState<{ generation: number; revision: number | null } | undefined>();

  // Edit dialog state
  const [editBaseline, setEditBaseline] = useState<LarkEditBaseline | undefined>();
  const [editForm, setEditForm] = useState<LarkFormState | undefined>();
  const [editFormError, setEditFormError] = useState<string | undefined>();
  const [editBase, setEditBase] = useState<{ generation: number; revision: number | null } | undefined>();

  // Remove confirm state
  const [removeTarget, setRemoveTarget] = useState<LarkRuntimeEndpoint | undefined>();

  const refreshAll = useCallback(async () => {
    setRuntimeBlocked(false);
    await Promise.all([statusResource.refresh(), endpointsResource.refresh()]);
  }, [endpointsResource, statusResource]);

  const openAddDialog = useCallback(
    (mode: LarkConnectionMode = 'websocket', isFeishu = guideRegion === 'feishu') => {
      setAddForm(createEmptyLarkForm(existingIds, mode, isFeishu));
      setAddFormError(undefined);
      setAddBase(runtime ? { generation: runtime.generation, revision: runtime.revision } : undefined);
      setAddOpen(true);
    },
    [existingIds, guideRegion, runtime],
  );

  const canManage = Boolean(runtime?.canManage);

  const chromeRefresh = useMemo(
    () => ({
      onRefresh: refreshAll,
      updatedAt: statusResource.lastSuccessAt,
      refreshing: statusResource.refreshing || endpointsResource.refreshing,
    }),
    [endpointsResource.refreshing, refreshAll, statusResource.lastSuccessAt, statusResource.refreshing],
  );

  const chromeActions = useMemo(
    () => (
      <Button
        variant="primary"
        size="sm"
        className="console-touch"
        disabled={runtimeBlocked || (runtime ? !runtime.canManage : false)}
        onClick={() => openAddDialog(guideMode)}
      >
        <Plus className="size-4" />
        {t('新增飞书 / Lark 机器人')}
      </Button>
    ),
    [guideMode, openAddDialog, runtime, runtimeBlocked, t],
  );

  const hosted = usePageChrome({
    title: t('飞书 / Lark'),
    description: t('支持免域名长连接与 Webhook 双轨接入、国内飞书与国际 Lark 切换、SDK 日志分级及多账号管理。'),
    refresh: chromeRefresh,
    actions: chromeActions,
  });

  const copyText = useCallback(async (targetId: string, text: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedTarget(targetId);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopiedTarget(undefined), 2000);
      }
    } catch {
      // Clipboard may be blocked in unprivileged frames
    }
  }, []);

  const navigateInConsole = useCallback(
    (event: MouseEvent<HTMLAnchorElement>, href: string) => {
      if (!hosted) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      if (typeof window === 'undefined') return;
      event.preventDefault();
      window.history.pushState(null, '', href);
      window.dispatchEvent(new PopStateEvent('popstate'));
    },
    [hosted],
  );

  const performRuntimeMutation = useCallback(
    async (
      action: 'add' | 'update' | 'replace' | 'start' | 'stop' | 'remove',
      payload: Readonly<Record<string, unknown>>,
      base: { generation: number; revision: number | null },
      options?: {
        readonly onInlineError?: (msg: string) => void;
        readonly onSuccess?: (result: LarkMutationResult) => Promise<void> | void;
        readonly successMessage?: string;
      },
    ) => {
      if (!pluginId || !runtime?.canManage || runtimeBlocked) return;
      const opKey = `${action}:${String(payload.instanceId ?? payload.id ?? '')}`;

      const execute = async (confirmMigration = false) => {
        setBusyKey(opKey);
        try {
          const result = await callLarkPluginRpc<LarkMutationResult>(pluginId, `endpoint-${action}`, {
            ...payload,
            expectedGeneration: base.generation,
            expectedRevision: base.revision,
            ...(confirmMigration ? { confirmMigration: true } : {}),
          });
          setMigration(undefined);
          statusResource.mutate((previous) => (previous ? { ...previous, runtime: result.runtime } : previous));
          await options?.onSuccess?.(result);
          setNotice({
            kind: result.execution.status === 'failed' ? 'error' : 'ok',
            message:
              result.execution.status === 'failed'
                ? t('配置已保存，但执行失败，请检查账号卡片状态。')
                : options?.successMessage ?? t('已保存修改。'),
          });
          await refreshAll();
        } catch (error) {
          setMigration(undefined);
          const described = describeLarkRpcError(error, t);
          if (described.blockRuntime) setRuntimeBlocked(true);
          if (options?.onInlineError && !described.blockRuntime) {
            options.onInlineError(described.message);
          } else {
            setNotice({ kind: 'error', message: described.message });
          }
        } finally {
          setBusyKey(undefined);
        }
      };

      if (runtime.needsMigration) {
        if (!runtime.canMigrate) {
          setNotice({ kind: 'error', message: t('当前账号没有执行该操作的权限。') });
          return;
        }
        const configuredIds = (Array.isArray(statusData?.configured) ? statusData.configured : [])
          .map((item) => item.id)
          .filter(Boolean);
        setMigration({ ids: configuredIds, run: () => execute(true) });
        return;
      }

      await execute(false);
    },
    [pluginId, refreshAll, runtime, runtimeBlocked, statusData?.configured, statusResource, t],
  );

  const handleSubmitAdd = useCallback(async () => {
    if (!pluginId || !runtime) return;
    setAddFormError(undefined);
    const idHint = statusData?.idHintI18n?.[locale] ?? statusData?.idHint;
    const validation = validateAndBuildLarkAddPayload(addForm, t, statusData?.idPattern, idHint);
    if (!validation.ok) {
      setAddFormError(validation.error);
      return;
    }

    const base = addBase ?? { generation: runtime.generation, revision: runtime.revision };
    const executeAdd = async (confirmMigration = false) => {
      setBusyKey('add');
      let saved = false;
      try {
        const addResult = await callLarkPluginRpc<LarkMutationResult>(pluginId, 'endpoint-add', {
          ...validation.payload,
          expectedGeneration: base.generation,
          expectedRevision: base.revision,
          ...(confirmMigration ? { confirmMigration: true } : {}),
        });
        saved = true;
        setMigration(undefined);
        statusResource.mutate((previous) => (previous ? { ...previous, runtime: addResult.runtime } : previous));
        setAddOpen(false);
        setAddForm(createEmptyLarkForm(existingIds, guideMode, guideRegion === 'feishu'));

        const created = addResult.runtime.endpoints.find(
          (item) => item.endpointId === validation.payload.id && !item.removed && !item.retiring,
        );
        if (created && !created.desiredEnabled && addResult.execution.status !== 'failed') {
          const startResult = await callLarkPluginRpc<LarkMutationResult>(pluginId, 'endpoint-start', {
            instanceId: created.instanceId,
            expectedGeneration: addResult.runtime.generation,
            expectedRevision: addResult.runtime.revision,
          });
          statusResource.mutate((previous) => (previous ? { ...previous, runtime: startResult.runtime } : previous));
          setNotice({
            kind: startResult.execution.status === 'failed' ? 'error' : 'ok',
            message:
              startResult.execution.status === 'failed'
                ? t('配置已保存，但启动失败，请查看状态卡片。')
                : t('已保存并启动账号。'),
          });
        } else {
          setNotice({
            kind: addResult.execution.status === 'failed' ? 'error' : 'ok',
            message: t('已保存并启动账号。'),
          });
        }
        await refreshAll();
      } catch (error) {
        setMigration(undefined);
        const described = describeLarkRpcError(error, t);
        if (described.blockRuntime) setRuntimeBlocked(true);
        if (saved) {
          setAddOpen(false);
          setNotice({ kind: 'error', message: described.message });
          void refreshAll();
        } else {
          setAddFormError(described.message);
        }
      } finally {
        setBusyKey(undefined);
      }
    };

    if (runtime.needsMigration) {
      if (!runtime.canMigrate) {
        setAddFormError(t('当前账号没有执行该操作的权限。'));
        return;
      }
      const configuredIds = (Array.isArray(statusData?.configured) ? statusData.configured : [])
        .map((item) => item.id)
        .filter(Boolean);
      setMigration({ ids: configuredIds, run: () => executeAdd(true) });
      return;
    }

    await executeAdd(false);
  }, [
    addBase,
    addForm,
    existingIds,
    guideMode,
    guideRegion,
    locale,
    pluginId,
    refreshAll,
    runtime,
    statusData?.configured,
    statusData?.idHint,
    statusData?.idHintI18n,
    statusData?.idPattern,
    statusResource,
    t,
  ]);

  const openEditDialog = useCallback(
    (endpoint: LarkRuntimeEndpoint) => {
      const configured = configuredMap.get(endpoint.instanceId) ?? configuredMap.get(endpoint.endpointId);
      const baseline = createLarkEditBaseline(endpoint, configured);
      setEditBaseline(baseline);
      setEditForm(baseline.original);
      setEditFormError(undefined);
      setEditBase(runtime ? { generation: runtime.generation, revision: runtime.revision } : undefined);
    },
    [configuredMap, runtime],
  );

  const handleSubmitEdit = useCallback(async () => {
    if (!editBaseline || !editForm || !runtime) return;
    setEditFormError(undefined);
    const idHint = statusData?.idHintI18n?.[locale] ?? statusData?.idHint;
    const validation = validateAndBuildLarkEditPayload(
      editForm,
      editBaseline,
      t,
      statusData?.idPattern,
      idHint,
    );
    if (!validation.ok) {
      setEditFormError(validation.error);
      return;
    }

    const base = editBase ?? { generation: runtime.generation, revision: runtime.revision };
    if (validation.payload.action === 'update') {
      if (Object.keys(validation.payload.values).length === 0) {
        setEditBaseline(undefined);
        setEditForm(undefined);
        return;
      }
      await performRuntimeMutation(
        'update',
        { instanceId: validation.payload.instanceId, values: validation.payload.values },
        base,
        {
          onInlineError: setEditFormError,
          onSuccess: () => {
            setEditBaseline(undefined);
            setEditForm(undefined);
          },
          successMessage: t('已保存修改。'),
        },
      );
      return;
    }

    if (validation.payload.action === 'replace') {
      await performRuntimeMutation(
        'replace',
        {
          instanceId: validation.payload.instanceId,
          id: validation.payload.id,
          values: validation.payload.values,
        },
        base,
        {
          onInlineError: setEditFormError,
          onSuccess: () => {
            setEditBaseline(undefined);
            setEditForm(undefined);
          },
          successMessage: t('已保存修改。'),
        },
      );
    }
  }, [
    editBase,
    editBaseline,
    editForm,
    locale,
    performRuntimeMutation,
    runtime,
    statusData?.idHint,
    statusData?.idHintI18n,
    statusData?.idPattern,
    t,
  ]);

  const handleToggleEndpoint = useCallback(
    async (endpoint: LarkRuntimeEndpoint, nextEnabled: boolean) => {
      if (!runtime) return;
      await performRuntimeMutation(
        nextEnabled ? 'start' : 'stop',
        { instanceId: endpoint.instanceId },
        { generation: runtime.generation, revision: runtime.revision },
        {
          successMessage: nextEnabled ? t('已启用账号。') : t('已停用账号。'),
        },
      );
    },
    [performRuntimeMutation, runtime, t],
  );

  const handleTestEndpoint = useCallback(
    async (endpoint: LarkRuntimeEndpoint) => {
      setBusyKey(`test:${endpoint.instanceId}`);
      try {
        const result = await testLarkEndpointConnection('lark', endpoint.endpointId);
        const detail = result.status ?? (result.connected ? 'ok' : 'offline');
        setNotice({
          kind: result.connected ? 'ok' : 'error',
          message: result.connected
            ? result.latencyMs === undefined
              ? t('连接测试通过：{0}', detail)
              : t('连接测试通过：{0}（{1} ms）', detail, result.latencyMs)
            : t('连接测试未通过：{0}。请确认账号已启动与密钥正确。', detail),
        });
        await endpointsResource.refresh();
      } catch (error) {
        const described = describeLarkRpcError(error, t);
        setNotice({ kind: 'error', message: described.message });
      } finally {
        setBusyKey(undefined);
      }
    },
    [endpointsResource, t],
  );

  const handleMigrateNow = useCallback(async () => {
    const target = runtimeEndpoints.find((item) => !item.retiring && !item.removed);
    if (!runtime || !runtime.needsMigration || !runtime.canMigrate || !runtime.canUpdate || !target) return;
    await performRuntimeMutation(
      'update',
      { instanceId: target.instanceId, values: {} },
      { generation: runtime.generation, revision: runtime.revision },
      { successMessage: t('已迁移，账号配置现在以数据库为准。') },
    );
  }, [performRuntimeMutation, runtime, runtimeEndpoints, t]);

  const webhookPreviewUrl = useMemo(
    () => buildLarkWebhookUrl(previewPath, previewOrigin),
    [previewOrigin, previewPath],
  );
  const previewIsPrivateOrigin = useMemo(
    () => isLocalOrPrivateOrigin(webhookPreviewUrl),
    [webhookPreviewUrl],
  );

  const stats = useMemo(() => {
    let online = 0;
    let wsCount = 0;
    let webhookCount = 0;
    for (const ep of runtimeEndpoints) {
      const summary = summaryByEndpoint.get(ep.endpointId);
      if (summary?.connected || summary?.status === 'online') online += 1;
      const configured = configuredMap.get(ep.instanceId) ?? configuredMap.get(ep.endpointId);
      if (resolveAccountMode(configured) === 'websocket') wsCount += 1;
      else webhookCount += 1;
    }
    return { online, wsCount, webhookCount };
  }, [configuredMap, runtimeEndpoints, summaryByEndpoint]);

  const editIdentityChanged = useMemo(
    () => (editForm && editBaseline ? isLarkIdentityModified(editForm, editBaseline) : false),
    [editBaseline, editForm],
  );

  return (
    <PageShell inset={!hosted}>
      {!hosted ? (
        <PageHeader
          title={t('飞书 / Lark')}
          description={t('支持免域名长连接与 Webhook 双轨接入、国内飞书与国际 Lark 切换、SDK 日志分级及多账号管理。')}
          actions={chromeActions}
        />
      ) : null}

      <ContentStack>
        {statusResource.error ? (
          <ErrorAlert
            error={statusResource.error.message || String(statusResource.error)}
            onRetry={refreshAll}
          />
        ) : null}

        {notice ? (
          <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'}>
            <AlertDescription>{notice.message}</AlertDescription>
          </Alert>
        ) : null}

        {runtimeBlocked ? (
          <Alert variant="warning">
            <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
              <span>{t('控制台运行状态可能已变更，请先刷新账号清单后再执行变更操作。')}</span>
              <Button variant="white" size="sm" className="console-touch" onClick={() => void refreshAll()}>
                <RefreshCw className="size-4" />
                {t('立即刷新')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {runtime?.needsMigration ? (
          <Alert variant="warning">
            <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
              <span>{t('账号清单尚未迁移至数据库。完成一次迁移后，配置文件中的 endpoints 将不再覆盖控制台修改。')}</span>
              {runtime.canMigrate && runtime.canUpdate && runtimeEndpoints.length > 0 ? (
                <Button variant="white" size="sm" className="console-touch" onClick={() => void handleMigrateNow()}>
                  {t('立即迁移')}
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}

        <StatGrid label={t('已接入机器人')}>
          <StatCard
            icon={Bird}
            label={t('已接入机器人')}
            value={runtimeEndpoints.length}
          />
          <StatCard
            icon={Activity}
            label={t('在线实例')}
            value={stats.online}
          />
          <StatCard
            icon={Radio}
            label={t('连接模式分布')}
            value={t('{0} 长连接 · {1} Webhook', stats.wsCount, stats.webhookCount)}
          />
        </StatGrid>

        <Section
          title={t('双轨接入模式引导')}
          description={t('根据部署环境选择「长连接模式（推荐）」或「Webhook 事件订阅模式」，支持国内飞书与国际 Lark。')}
        >
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <CardTitle className="flex items-center gap-2">
                    <Globe className="size-4" />
                    {guideRegion === 'feishu' ? t('国内飞书 (open.feishu.cn)') : t('国际 Lark (open.larksuite.com)')}
                  </CardTitle>
                  <CardDescription>
                    <CodeText>
                      {guideRegion === 'feishu' ? FEISHU_OPEN_API_BASE : LARK_GLOBAL_OPEN_API_BASE}
                    </CodeText>
                  </CardDescription>
                </div>
                <Segmented
                  aria-label={t('平台区域')}
                  value={guideRegion}
                  onValueChange={(value) => setGuideRegion(value as 'feishu' | 'lark')}
                  options={[
                    { value: 'feishu', label: t('国内飞书') },
                    { value: 'lark', label: t('国际 Lark') },
                  ]}
                />
              </div>
            </CardHeader>
            <CardContent>
              <Tabs
                value={guideMode}
                onValueChange={(value) => setGuideMode(value === 'webhook' ? 'webhook' : 'websocket')}
              >
                <TabsList>
                  <TabsTrigger value="websocket" className="console-touch">
                    {t('长连接模式（推荐）')}
                  </TabsTrigger>
                  <TabsTrigger value="webhook" className="console-touch">
                    {t('Webhook 事件订阅模式')}
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="websocket">
                  <ContentStack className="pt-4">
                    <Alert variant="success">
                      <Radio className="size-4" />
                      <AlertDescription>
                        {t('无需公网域名与端口映射，机器人主动与飞书开放平台建立加密 WebSocket 隧道。')}
                      </AlertDescription>
                    </Alert>
                    <p>{t('1. 前往飞书或 Lark 开放平台创建「企业自建应用」，记录 App ID 与 App Secret。')}</p>
                    <p>{t('2. 开启「机器人」能力，并在权限管理开通 im:message 与相关会话/群组读取权限。')}</p>
                    <p>{t('3. 在「事件与回调 → 事件配置」选择「使用长连接接收事件」，添加 im.message.receive_v1 事件后发布版本。')}</p>
                    <div>
                      <Button
                        variant="primary"
                        size="sm"
                        className="console-touch"
                        disabled={runtimeBlocked || (runtime ? !runtime.canManage : false)}
                        onClick={() => openAddDialog('websocket', guideRegion === 'feishu')}
                      >
                        <Plus className="size-4" />
                        {t('以长连接模式创建机器人')}
                      </Button>
                    </div>
                  </ContentStack>
                </TabsContent>

                <TabsContent value="webhook">
                  <ContentStack className="pt-4">
                    <Alert variant="default">
                      <Webhook className="size-4" />
                      <AlertDescription>
                        {t('适合已配置公网 HTTPS 域名或统一网关反向代理的生产集群，支持 AES 加密与 Verification Token 校验。')}
                      </AlertDescription>
                    </Alert>
                    <Grid min="13rem">
                      <FormField label={t('事件回调路径')} htmlFor="lark-preview-path">
                        <Input
                          id="lark-preview-path"
                          value={previewPath}
                          onChange={(event) => setPreviewPath(event.target.value)}
                          placeholder={DEFAULT_LARK_WEBHOOK_PATH}
                        />
                      </FormField>
                      <FormField label={t('网关公网域名（可选覆盖）')} htmlFor="lark-preview-origin">
                        <Input
                          id="lark-preview-origin"
                          value={previewOrigin}
                          onChange={(event) => setPreviewOrigin(event.target.value)}
                          placeholder="https://bot.example.com"
                        />
                      </FormField>
                    </Grid>
                    <Alert variant="default">
                      <Link2 className="size-4" />
                      <AlertDescription className="flex w-auto min-w-0 flex-1 flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <CodeText className="break-all">{webhookPreviewUrl}</CodeText>
                        </div>
                        <Button
                          variant="soft"
                          size="sm"
                          className="console-touch"
                          onClick={() => void copyText('guide-webhook', webhookPreviewUrl)}
                        >
                          {copiedTarget === 'guide-webhook' ? <Check className="size-4" /> : <Copy className="size-4" />}
                          {copiedTarget === 'guide-webhook' ? t('已复制') : t('复制 Webhook URL')}
                        </Button>
                      </AlertDescription>
                    </Alert>
                    {previewIsPrivateOrigin ? (
                      <Alert variant="warning">
                        <AlertDescription>
                          {t('当前预览域名为本地或内网地址；在开放平台配置请求网址时，请替换为可公网访问的 HTTPS 地址。')}
                        </AlertDescription>
                      </Alert>
                    ) : null}
                    <div>
                      <Button
                        variant="soft"
                        size="sm"
                        className="console-touch"
                        disabled={runtimeBlocked || (runtime ? !runtime.canManage : false)}
                        onClick={() => openAddDialog('webhook', guideRegion === 'feishu')}
                      >
                        <Plus className="size-4" />
                        {t('以 Webhook 模式创建机器人')}
                      </Button>
                    </div>
                  </ContentStack>
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </Section>

        <Section
          title={t('机器人账号列表')}
          description={t('支持在线切换长连接 / Webhook 模式、SDK 日志级别（logLevel）、命令前缀（commandPrefix）与进入对话页。')}
        >
          {runtimeEndpoints.length === 0 ? (
            <EmptyState
              illustration="generic"
              title={t('尚未配置飞书 / Lark 机器人')}
              description={t('推荐从「长连接模式」开始接入：只需 App ID 与 App Secret，无需公网域名或反向代理即可收发消息。')}
              action={
                canManage || !runtime
                  ? {
                      label: t('新增第一个飞书 / Lark 机器人'),
                      onSelect: () => openAddDialog('websocket'),
                    }
                  : undefined
              }
            />
          ) : (
            <Grid min="20rem">
              {runtimeEndpoints.map((ep) => {
                const summary = summaryByEndpoint.get(ep.endpointId);
                const configured = configuredMap.get(ep.instanceId) ?? configuredMap.get(ep.endpointId);
                const values = configured?.values ?? {};
                const mode = resolveAccountMode(configured);
                const isFeishu = resolveAccountIsFeishu(configured);
                const webhookPath = normalizeLarkWebhookPath(
                  typeof values.webhookPath === 'string' ? values.webhookPath : DEFAULT_LARK_WEBHOOK_PATH,
                );
                const webhookUrl = buildLarkWebhookUrl(webhookPath, previewOrigin);
                const apiBase =
                  typeof values.apiBaseUrl === 'string' && values.apiBaseUrl.trim()
                    ? values.apiBaseUrl.trim()
                    : defaultLarkApiBase(isFeishu);
                const logLevel =
                  typeof values.logLevel === 'string' && (LARK_SDK_LOG_LEVEL_VALUES as readonly string[]).includes(values.logLevel)
                    ? values.logLevel
                    : 'error';
                const streamingEnabled = values.streaming !== 'false';
                const streamingInterval =
                  typeof values.streamingIntervalMs === 'string' && values.streamingIntervalMs.trim()
                    ? values.streamingIntervalMs.trim()
                    : '1000';
                const prefix = typeof values.commandPrefix === 'string' ? values.commandPrefix : '';
                const badgeState = resolveLarkStatusBadge(ep, summary, mode, t);
                const failureReason = formatLarkFailureReason(summary, t);
                const copyKey = `card:${ep.instanceId}`;

                return (
                  <RecordCard
                    key={ep.instanceId}
                    leading={
                      <Switch
                        checked={ep.desiredEnabled}
                        disabled={
                          !canManage
                          || runtimeBlocked
                          || Boolean(busyKey)
                          || Boolean(ep.retiring)
                        }
                        aria-label={`${ep.endpointId}`}
                        onCheckedChange={(checked) => void handleToggleEndpoint(ep, checked)}
                      />
                    }
                    title={
                      <div className="flex flex-wrap items-center gap-2">
                        <span>{ep.endpointId}</span>
                        <StatusBadge status={badgeState.status}>{badgeState.label}</StatusBadge>
                        <Badge variant={mode === 'websocket' ? 'info' : 'secondary'}>
                          {mode === 'websocket' ? t('长连接模式') : t('Webhook 模式')}
                        </Badge>
                        <Badge variant="outline">
                          {isFeishu ? t('国内飞书') : t('国际 Lark')}
                        </Badge>
                        {prefix ? (
                          <Badge variant="secondary">
                            {t('命令前缀：')}
                            <CodeText>{prefix}</CodeText>
                          </Badge>
                        ) : null}
                      </div>
                    }
                    fields={[
                      {
                        key: 'transport',
                        label: t('事件通道'),
                        value:
                          mode === 'websocket' ? (
                            <div className="min-w-0 space-y-1">
                              <span>{t('长连接 WebSocket（免公网域名）')}</span>
                              {failureReason ? <p className="text-danger">{failureReason}</p> : null}
                            </div>
                          ) : (
                            <div className="min-w-0 space-y-1">
                              <CodeText className="break-all">{webhookUrl}</CodeText>
                              {failureReason ? <p className="text-danger">{failureReason}</p> : null}
                            </div>
                          ),
                      },
                      {
                        key: 'apiBase',
                        label: t('API Base URL'),
                        value: <CodeText className="break-all">{apiBase}</CodeText>,
                      },
                      {
                        key: 'diagnostics',
                        label: t('SDK 日志级别'),
                        value: (
                          <div className="flex flex-wrap items-center gap-2">
                            <CodeText>{logLevel}</CodeText>
                            <span>·</span>
                            <span>
                              {t('流式卡片')}:{' '}
                              {streamingEnabled ? t('已开启 ({0} ms)', streamingInterval) : t('已关闭')}
                            </span>
                          </div>
                        ),
                      },
                      {
                        key: 'prefix',
                        label: t('命令前缀'),
                        value: prefix ? <CodeText>{prefix}</CodeText> : t('未设置（继承默认）'),
                      },
                    ]}
                    actions={
                      <div className="flex flex-wrap items-center gap-2">
                        <Button variant="soft" size="sm" asChild>
                          <a
                            href={larkChatHref(ep.endpointId)}
                            className="console-touch"
                            onClick={(event) => navigateInConsole(event, larkChatHref(ep.endpointId))}
                          >
                            <MessageSquare className="size-4" />
                            {t('进入会话')}
                          </a>
                        </Button>
                        {mode === 'webhook' ? (
                          <Button
                            variant="outline"
                            size="sm"
                            className="console-touch"
                            onClick={() => void copyText(copyKey, webhookUrl)}
                          >
                            {copiedTarget === copyKey ? <Check className="size-4" /> : <Copy className="size-4" />}
                            {copiedTarget === copyKey ? t('已复制') : t('复制 Webhook URL')}
                          </Button>
                        ) : null}
                        <Button
                          variant="outline"
                          size="sm"
                          className="console-touch"
                          disabled={Boolean(busyKey)}
                          onClick={() => void handleTestEndpoint(ep)}
                        >
                          <ShieldCheck className="size-4" />
                          {t('测试连通')}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="console-touch"
                          disabled={!canManage || runtimeBlocked || Boolean(busyKey)}
                          onClick={() => openEditDialog(ep)}
                        >
                          <Pencil className="size-4" />
                          {t('编辑')}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="console-touch"
                          disabled={!canManage || runtimeBlocked || Boolean(busyKey)}
                          onClick={() => setRemoveTarget(ep)}
                        >
                          <Trash2 className="size-4" />
                          {t('删除')}
                        </Button>
                      </div>
                    }
                  />
                );
              })}
            </Grid>
          )}
        </Section>
      </ContentStack>

      <Dialog
        open={addOpen}
        onOpenChange={(open) => {
          setAddOpen(open);
          if (!open) setAddFormError(undefined);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('新增飞书 / Lark 机器人')}</DialogTitle>
            <DialogDescription>
              {t('选择国内飞书 / 国际 Lark 及接入模式，填写 App ID 与 App Secret 后即可保存启动。')}
            </DialogDescription>
          </DialogHeader>

          <ContentStack>
            {addFormError ? <ErrorAlert error={addFormError} /> : null}

            <FormField label={t('平台区域')}>
              <Segmented
                aria-label={t('平台区域')}
                value={addForm.isFeishu ? 'feishu' : 'lark'}
                onValueChange={(value) => setAddForm((prev) => applyRegionSelection(prev, value === 'feishu'))}
                options={[
                  { value: 'feishu', label: t('国内飞书 (open.feishu.cn)') },
                  { value: 'lark', label: t('国际 Lark (open.larksuite.com)') },
                ]}
              />
            </FormField>

            <FormField label={t('接入模式')}>
              <Segmented
                aria-label={t('接入模式')}
                value={addForm.mode}
                onValueChange={(value) =>
                  setAddForm((prev) => ({
                    ...prev,
                    mode: value === 'webhook' ? 'webhook' : 'websocket',
                  }))
                }
                options={[
                  { value: 'websocket', label: t('长连接模式（推荐）') },
                  { value: 'webhook', label: t('Webhook 事件订阅模式') },
                ]}
              />
            </FormField>

            <Grid min="13rem">
              <FormField label={t('账号 ID')} htmlFor="lark-add-id" required>
                <Input
                  id="lark-add-id"
                  value={addForm.id}
                  onChange={(event) => setAddForm((prev) => ({ ...prev, id: event.target.value }))}
                  placeholder="lark-1"
                />
              </FormField>
              <FormField
                label={t('命令前缀（可选）')}
                hint={t('留空则继承默认前缀，支持尾部空格如 "/ "')}
                htmlFor="lark-add-prefix"
              >
                <Input
                  id="lark-add-prefix"
                  value={addForm.commandPrefix}
                  onChange={(event) => setAddForm((prev) => ({ ...prev, commandPrefix: event.target.value }))}
                  placeholder="/"
                />
              </FormField>
            </Grid>

            <Grid min="13rem">
              <FormField label={t('App ID')} htmlFor="lark-add-app-id" required>
                <Input
                  id="lark-add-app-id"
                  value={addForm.appId}
                  onChange={(event) => setAddForm((prev) => ({ ...prev, appId: event.target.value }))}
                  placeholder="cli_a1b2c3d4e5f6g7h8"
                />
              </FormField>
              <FormField label={t('App Secret')} htmlFor="lark-add-app-secret" required>
                <Input
                  id="lark-add-app-secret"
                  type="password"
                  autoComplete="off"
                  value={addForm.appSecret}
                  onChange={(event) => setAddForm((prev) => ({ ...prev, appSecret: event.target.value }))}
                  placeholder="App Secret"
                />
              </FormField>
            </Grid>

            {addForm.mode === 'webhook' ? (
              <ContentStack>
                <FormField label={t('Webhook 回调路径')} htmlFor="lark-add-webhook-path">
                  <Input
                    id="lark-add-webhook-path"
                    value={addForm.webhookPath}
                    onChange={(event) => setAddForm((prev) => ({ ...prev, webhookPath: event.target.value }))}
                    placeholder={DEFAULT_LARK_WEBHOOK_PATH}
                  />
                </FormField>

                <FormField label={t('Encrypt Key（事件加密密钥）')} htmlFor="lark-add-encrypt-key">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <Input
                        id="lark-add-encrypt-key"
                        value={addForm.encryptKey}
                        onChange={(event) => setAddForm((prev) => ({ ...prev, encryptKey: event.target.value }))}
                        placeholder="Encrypt Key"
                      />
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="console-touch"
                      onClick={() => setAddForm((prev) => ({ ...prev, encryptKey: generateLarkSecret(32) }))}
                    >
                      {t('安全生成')}
                    </Button>
                  </div>
                </FormField>

                <FormField label={t('Verification Token（验证令牌）')} htmlFor="lark-add-verify-token">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <Input
                        id="lark-add-verify-token"
                        value={addForm.verificationToken}
                        onChange={(event) => setAddForm((prev) => ({ ...prev, verificationToken: event.target.value }))}
                        placeholder="Verification Token"
                      />
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="console-touch"
                      onClick={() => setAddForm((prev) => ({ ...prev, verificationToken: generateLarkSecret(24) }))}
                    >
                      {t('安全生成')}
                    </Button>
                  </div>
                </FormField>
              </ContentStack>
            ) : (
              <Alert variant="default">
                <AlertDescription>
                  {t('长连接模式下 Encrypt Key 与 Verification Token 可留空，仅在开放平台启用事件加密时填写。')}
                </AlertDescription>
              </Alert>
            )}

            <Disclosure summary={t('高级与调试参数（SDK 日志级别 / 流式输出）')}>
              <ContentStack>
                <Grid min="13rem">
                  <FormField label={t('SDK 日志级别')} htmlFor="lark-add-log-level">
                    <SelectField
                      id="lark-add-log-level"
                      value={addForm.logLevel}
                      onValueChange={(value) =>
                        setAddForm((prev) => ({ ...prev, logLevel: value as LarkSdkLogLevel }))
                      }
                      options={LOG_LEVEL_OPTIONS}
                    />
                  </FormField>
                  <FormField label={t('API Base URL')} htmlFor="lark-add-api-base">
                    <Input
                      id="lark-add-api-base"
                      value={addForm.apiBaseUrl}
                      onChange={(event) => setAddForm((prev) => ({ ...prev, apiBaseUrl: event.target.value }))}
                    />
                  </FormField>
                </Grid>

                <Grid min="13rem">
                  <FormField label={t('卡片流式回复')} hint={t('启用后在支持卡片消息的会话中逐步刷新 AI 回复内容')}>
                    <div className="flex items-center gap-3 pt-1">
                      <Switch
                        checked={addForm.streaming}
                        aria-label={t('卡片流式回复')}
                        onCheckedChange={(checked) => setAddForm((prev) => ({ ...prev, streaming: checked }))}
                      />
                      <span>{addForm.streaming ? t('已开启 ({0} ms)', addForm.streamingIntervalMs || '1000') : t('已关闭')}</span>
                    </div>
                  </FormField>
                  <FormField label={t('流式刷新间隔 (ms)')} htmlFor="lark-add-stream-ms">
                    <Input
                      id="lark-add-stream-ms"
                      type="number"
                      value={addForm.streamingIntervalMs}
                      onChange={(event) => setAddForm((prev) => ({ ...prev, streamingIntervalMs: event.target.value }))}
                      placeholder="1000"
                    />
                  </FormField>
                </Grid>
              </ContentStack>
            </Disclosure>
          </ContentStack>

          <DialogFooter>
            <Button variant="outline" className="console-touch" onClick={() => setAddOpen(false)}>
              {t('取消')}
            </Button>
            <Button
              variant="primary"
              className="console-touch"
              disabled={busyKey === 'add'}
              onClick={() => void handleSubmitAdd()}
            >
              {busyKey === 'add' ? t('正在保存…') : t('保存并启动')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(editBaseline && editForm)}
        onOpenChange={(open) => {
          if (!open) {
            setEditBaseline(undefined);
            setEditForm(undefined);
            setEditFormError(undefined);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('编辑飞书 / Lark 机器人')}</DialogTitle>
            <DialogDescription>
              {t('未重新输入的密钥留空保持原值；支持直接切换长连接 / Webhook 模式、SDK 日志级别与命令前缀。')}
            </DialogDescription>
          </DialogHeader>

          {editForm && editBaseline ? (
            <ContentStack>
              {editFormError ? <ErrorAlert error={editFormError} /> : null}

              {editIdentityChanged ? (
                <Alert variant="warning">
                  <AlertTitle>
                    {t('修改账号 ID、平台区域或 App ID 将重建接入实例，请确认完整的 App ID 与 App Secret。')}
                  </AlertTitle>
                </Alert>
              ) : null}

              <FormField label={t('平台区域')}>
                <Segmented
                  aria-label={t('平台区域')}
                  value={editForm.isFeishu ? 'feishu' : 'lark'}
                  onValueChange={(value) =>
                    setEditForm((prev) => (prev ? applyRegionSelection(prev, value === 'feishu') : prev))
                  }
                  options={[
                    { value: 'feishu', label: t('国内飞书 (open.feishu.cn)') },
                    { value: 'lark', label: t('国际 Lark (open.larksuite.com)') },
                  ]}
                />
              </FormField>

              <FormField label={t('接入模式')}>
                <Segmented
                  aria-label={t('接入模式')}
                  value={editForm.mode}
                  onValueChange={(value) =>
                    setEditForm((prev) =>
                      prev ? { ...prev, mode: value === 'webhook' ? 'webhook' : 'websocket' } : prev,
                    )
                  }
                  options={[
                    { value: 'websocket', label: t('长连接模式（推荐）') },
                    { value: 'webhook', label: t('Webhook 事件订阅模式') },
                  ]}
                />
              </FormField>

              <Grid min="13rem">
                <FormField label={t('账号 ID')} htmlFor="lark-edit-id" required>
                  <Input
                    id="lark-edit-id"
                    value={editForm.id}
                    onChange={(event) => setEditForm((prev) => (prev ? { ...prev, id: event.target.value } : prev))}
                  />
                </FormField>
                <FormField
                  label={t('命令前缀（可选）')}
                  hint={t('留空则继承默认前缀，支持尾部空格如 "/ "')}
                  htmlFor="lark-edit-prefix"
                >
                  <Input
                    id="lark-edit-prefix"
                    value={editForm.commandPrefix}
                    onChange={(event) =>
                      setEditForm((prev) => (prev ? { ...prev, commandPrefix: event.target.value } : prev))
                    }
                    placeholder="/"
                  />
                </FormField>
              </Grid>

              <Grid min="13rem">
                <FormField label={t('App ID')} htmlFor="lark-edit-app-id">
                  <Input
                    id="lark-edit-app-id"
                    value={editForm.appId}
                    onChange={(event) => setEditForm((prev) => (prev ? { ...prev, appId: event.target.value } : prev))}
                    placeholder={
                      editBaseline.hasMaskedAppId ? t('留空保持已配置密钥不变') : 'cli_a1b2c3d4e5f6g7h8'
                    }
                  />
                </FormField>
                <FormField label={t('App Secret')} htmlFor="lark-edit-app-secret">
                  <Input
                    id="lark-edit-app-secret"
                    type="password"
                    autoComplete="off"
                    value={editForm.appSecret}
                    onChange={(event) =>
                      setEditForm((prev) => (prev ? { ...prev, appSecret: event.target.value } : prev))
                    }
                    placeholder={editBaseline.hasMaskedAppSecret ? t('留空保持已配置密钥不变') : ''}
                  />
                </FormField>
              </Grid>

              <Grid min="13rem">
                <FormField label={t('SDK 日志级别')} htmlFor="lark-edit-log-level">
                  <SelectField
                    id="lark-edit-log-level"
                    value={editForm.logLevel}
                    onValueChange={(value) =>
                      setEditForm((prev) => (prev ? { ...prev, logLevel: value as LarkSdkLogLevel } : prev))
                    }
                    options={LOG_LEVEL_OPTIONS}
                  />
                </FormField>
                <FormField label={t('API Base URL')} htmlFor="lark-edit-api-base">
                  <Input
                    id="lark-edit-api-base"
                    value={editForm.apiBaseUrl}
                    onChange={(event) =>
                      setEditForm((prev) => (prev ? { ...prev, apiBaseUrl: event.target.value } : prev))
                    }
                  />
                </FormField>
              </Grid>

              <Grid min="13rem">
                <FormField label={t('卡片流式回复')} hint={t('启用后在支持卡片消息的会话中逐步刷新 AI 回复内容')}>
                  <div className="flex items-center gap-3 pt-1">
                    <Switch
                      checked={editForm.streaming}
                      aria-label={t('卡片流式回复')}
                      onCheckedChange={(checked) =>
                        setEditForm((prev) => (prev ? { ...prev, streaming: checked } : prev))
                      }
                    />
                    <span>{editForm.streaming ? t('已开启 ({0} ms)', editForm.streamingIntervalMs || '1000') : t('已关闭')}</span>
                  </div>
                </FormField>
                <FormField label={t('流式刷新间隔 (ms)')} htmlFor="lark-edit-stream-ms">
                  <Input
                    id="lark-edit-stream-ms"
                    type="number"
                    value={editForm.streamingIntervalMs}
                    onChange={(event) =>
                      setEditForm((prev) => (prev ? { ...prev, streamingIntervalMs: event.target.value } : prev))
                    }
                  />
                </FormField>
              </Grid>

              <Disclosure summary={t('事件加密与可选回调参数')} defaultOpen={editForm.mode === 'webhook'}>
                <ContentStack>
                  <FormField label={t('Webhook 回调路径')} htmlFor="lark-edit-webhook-path">
                    <Input
                      id="lark-edit-webhook-path"
                      value={editForm.webhookPath}
                      onChange={(event) =>
                        setEditForm((prev) => (prev ? { ...prev, webhookPath: event.target.value } : prev))
                      }
                    />
                  </FormField>

                  <FormField label={t('Encrypt Key（事件加密密钥）')} htmlFor="lark-edit-encrypt-key">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <Input
                          id="lark-edit-encrypt-key"
                          value={editForm.encryptKey}
                          onChange={(event) =>
                            setEditForm((prev) => (prev ? { ...prev, encryptKey: event.target.value } : prev))
                          }
                          placeholder={editBaseline.hasMaskedEncryptKey ? t('留空保持已配置密钥不变') : ''}
                        />
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="console-touch"
                        onClick={() =>
                          setEditForm((prev) => (prev ? { ...prev, encryptKey: generateLarkSecret(32) } : prev))
                        }
                      >
                        {t('安全生成')}
                      </Button>
                    </div>
                  </FormField>

                  <FormField label={t('Verification Token（验证令牌）')} htmlFor="lark-edit-verify-token">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <Input
                          id="lark-edit-verify-token"
                          value={editForm.verificationToken}
                          onChange={(event) =>
                            setEditForm((prev) =>
                              prev ? { ...prev, verificationToken: event.target.value } : prev,
                            )
                          }
                          placeholder={
                            editBaseline.hasMaskedVerificationToken ? t('留空保持已配置密钥不变') : ''
                          }
                        />
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="console-touch"
                        onClick={() =>
                          setEditForm((prev) =>
                            prev ? { ...prev, verificationToken: generateLarkSecret(24) } : prev,
                          )
                        }
                      >
                        {t('安全生成')}
                      </Button>
                    </div>
                  </FormField>
                </ContentStack>
              </Disclosure>
            </ContentStack>
          ) : null}

          <DialogFooter>
            <Button
              variant="outline"
              className="console-touch"
              onClick={() => {
                setEditBaseline(undefined);
                setEditForm(undefined);
                setEditFormError(undefined);
              }}
            >
              {t('取消')}
            </Button>
            <Button
              variant="primary"
              className="console-touch"
              disabled={Boolean(busyKey)}
              onClick={() => void handleSubmitEdit()}
            >
              {busyKey ? t('正在保存…') : t('保存修改')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(undefined);
        }}
        title={t('确认删除飞书 / Lark 机器人')}
        description={
          removeTarget
            ? t('确定要删除账号 {0} 吗？该操作将立即断开连接，且无法撤销。', removeTarget.endpointId)
            : undefined
        }
        confirmLabel={t('删除')}
        cancelLabel={t('取消')}
        variant="destructive"
        onConfirm={async () => {
          if (!removeTarget || !runtime) return;
          const target = removeTarget;
          await performRuntimeMutation(
            'remove',
            { instanceId: target.instanceId },
            { generation: runtime.generation, revision: runtime.revision },
            {
              onSuccess: () => setRemoveTarget(undefined),
              successMessage: t('已删除账号 {0}。', target.endpointId),
            },
          );
        }}
      />

      <ConfirmDialog
        open={Boolean(migration)}
        onOpenChange={(open) => {
          if (!open) setMigration(undefined);
        }}
        title={t('确认迁移账号清单到数据库')}
        description={
          migration
            ? `${t('首次在控制台修改配置将把以下账号从配置文件迁移至数据库作为权威来源：')} ${migration.ids.join('、')}`
            : undefined
        }
        confirmLabel={t('立即迁移')}
        cancelLabel={t('取消')}
        onConfirm={async () => {
          if (migration) await migration.run();
        }}
      />
    </PageShell>
  );
}
