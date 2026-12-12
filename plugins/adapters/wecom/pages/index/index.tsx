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
  StatCard,
  StatGrid,
  StatusBadge,
  Switch,
  usePageChrome,
} from '@zhin.js/console-ui';
import {
  Activity,
  Building2,
  Check,
  Copy,
  KeyRound,
  Link2,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Webhook,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  buildWecomCallbackUrl,
  callWecomPluginRpc,
  createEmptyWecomForm,
  createWecomEditBaseline,
  DEFAULT_WECOM_API_BASE_URL,
  DEFAULT_WECOM_WEBHOOK_PATH,
  describeWecomRpcError,
  fetchWecomEndpoints,
  formatWecomFailureReason,
  generateWecomEncodingAESKey,
  generateWecomToken,
  isLocalOrPrivateOrigin,
  isWecomIdentityModified,
  normalizeWecomWebhookPath,
  safeConfiguredMap,
  safePickRuntime,
  testWecomEndpointConnection,
  validateAndBuildWecomAddPayload,
  validateAndBuildWecomEditPayload,
  WECOM_WORKBENCH_DICTIONARY,
  wecomChatHref,
  resolveWecomStatusBadge,
  type WecomEditBaseline,
  type WecomFormState,
  type WecomMutationResult,
  type WecomRuntimeEndpoint,
} from './workbench.js';

export const meta = definePage({
  title: '企业微信',
  titleI18n: { en: 'WeCom' },
  icon: 'Building',
  order: 76,
  requiredPermissions: ['wecom:read'],
  keywords: {
    'zh-CN': ['企微', '企业微信机器人', '自建应用'],
    en: ['wechat work', 'enterprise wechat', 'corp bot'],
  },
});

export interface WecomWorkbenchProps {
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

export default function WecomWorkbenchPage(props?: WecomWorkbenchProps) {
  const { locale, t } = useLocale(WECOM_WORKBENCH_DICTIONARY);
  const [pluginId, setPluginId] = useState<string | undefined>(props?.pluginId);

  useEffect(() => {
    let active = true;
    void resolvePluginId({
      pluginId: props?.pluginId,
      adapter: 'wecom',
      fallback: 'root/wecom',
    }).then((resolved) => {
      if (active && resolved) setPluginId(resolved);
    });
    return () => {
      active = false;
    };
  }, [props?.pluginId]);

  const statusResource = useRpcResource<AdapterConsoleStatus>(
    pluginId ? `wecom:status:${pluginId}` : undefined,
    async () => callWecomPluginRpc<AdapterConsoleStatus>(pluginId!, 'status'),
  );

  const endpointsResource = useRpcResource<readonly ConsoleEndpointSummary[]>(
    pluginId ? `wecom:endpoints:${pluginId}` : undefined,
    async () => (await fetchWecomEndpoints()).endpoints,
    { pollMs: 12000 },
  );

  const statusData = statusResource.data;
  const runtime = safePickRuntime(statusData);
  const runtimeEndpoints = useMemo<readonly WecomRuntimeEndpoint[]>(
    () => (Array.isArray(runtime?.endpoints) ? runtime.endpoints.filter((item) => !item.removed) : []),
    [runtime?.endpoints],
  );
  const configuredMap = useMemo(() => safeConfiguredMap(statusData), [statusData]);
  const summaryByEndpoint = useMemo(() => {
    const map = new Map<string, ConsoleEndpointSummary>();
    const list = Array.isArray(endpointsResource.data) ? endpointsResource.data : [];
    for (const item of list) {
      if (item && item.adapter === 'wecom') {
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

  // Callback preview workbench state
  const [previewPath, setPreviewPath] = useState(DEFAULT_WECOM_WEBHOOK_PATH);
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
  const [addForm, setAddForm] = useState<WecomFormState>(() => createEmptyWecomForm());
  const [addFormError, setAddFormError] = useState<string | undefined>();
  const [addBase, setAddBase] = useState<{ generation: number; revision: number | null } | undefined>();

  // Edit dialog state
  const [editBaseline, setEditBaseline] = useState<WecomEditBaseline | undefined>();
  const [editForm, setEditForm] = useState<WecomFormState | undefined>();
  const [editFormError, setEditFormError] = useState<string | undefined>();
  const [editBase, setEditBase] = useState<{ generation: number; revision: number | null } | undefined>();

  // Remove confirm state
  const [removeTarget, setRemoveTarget] = useState<WecomRuntimeEndpoint | undefined>();

  const refreshAll = useCallback(async () => {
    setRuntimeBlocked(false);
    await Promise.all([statusResource.refresh(), endpointsResource.refresh()]);
  }, [statusResource, endpointsResource]);

  const openAddDialog = useCallback(() => {
    setAddForm(createEmptyWecomForm(existingIds));
    setAddFormError(undefined);
    setAddBase(runtime ? { generation: runtime.generation, revision: runtime.revision } : undefined);
    setAddOpen(true);
  }, [existingIds, runtime]);

  const canManage = Boolean(runtime?.canManage);

  const chromeRefresh = useMemo(
    () => ({
      onRefresh: refreshAll,
      updatedAt: statusResource.lastSuccessAt,
      refreshing: statusResource.refreshing || endpointsResource.refreshing,
    }),
    [refreshAll, statusResource.lastSuccessAt, statusResource.refreshing, endpointsResource.refreshing],
  );

  const chromeActions = useMemo(
    () => (
      <Button
        variant="primary"
        size="sm"
        className="console-touch"
        disabled={runtimeBlocked || (runtime ? !runtime.canManage : false)}
        onClick={openAddDialog}
      >
        <Plus className="size-4" />
        {t('新增企业微信应用')}
      </Button>
    ),
    [openAddDialog, runtime, runtimeBlocked, t],
  );

  const hosted = usePageChrome({
    title: t('企业微信'),
    description: t('管理企业微信自建应用机器人、事件回调加密与多账号接入状态。'),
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
      // Clipboard write may be unavailable in non-HTTPS contexts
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
        readonly onSuccess?: (result: WecomMutationResult) => Promise<void> | void;
        readonly successMessage?: string;
      },
    ) => {
      if (!pluginId || !runtime?.canManage || runtimeBlocked) return;
      const opKey = `${action}:${String(payload.instanceId ?? payload.id ?? '')}`;

      const execute = async (confirmMigration = false) => {
        setBusyKey(opKey);
        try {
          const result = await callWecomPluginRpc<WecomMutationResult>(pluginId, `endpoint-${action}`, {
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
          const described = describeWecomRpcError(error, t);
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
    const validation = validateAndBuildWecomAddPayload(addForm, t, statusData?.idPattern, idHint);
    if (!validation.ok) {
      setAddFormError(validation.error);
      return;
    }

    const base = addBase ?? { generation: runtime.generation, revision: runtime.revision };
    const executeAdd = async (confirmMigration = false) => {
      setBusyKey('add');
      let saved = false;
      try {
        const addResult = await callWecomPluginRpc<WecomMutationResult>(pluginId, 'endpoint-add', {
          ...validation.payload,
          expectedGeneration: base.generation,
          expectedRevision: base.revision,
          ...(confirmMigration ? { confirmMigration: true } : {}),
        });
        saved = true;
        setMigration(undefined);
        statusResource.mutate((previous) => (previous ? { ...previous, runtime: addResult.runtime } : previous));
        setAddOpen(false);
        setAddForm(createEmptyWecomForm(existingIds));

        const created = addResult.runtime.endpoints.find(
          (item) => item.endpointId === validation.payload.id && !item.removed && !item.retiring,
        );
        if (created && !created.desiredEnabled && addResult.execution.status !== 'failed') {
          const startResult = await callWecomPluginRpc<WecomMutationResult>(pluginId, 'endpoint-start', {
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
        const described = describeWecomRpcError(error, t);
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
    (endpoint: WecomRuntimeEndpoint) => {
      const configured = configuredMap.get(endpoint.instanceId) ?? configuredMap.get(endpoint.endpointId);
      const baseline = createWecomEditBaseline(endpoint, configured);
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
    const validation = validateAndBuildWecomEditPayload(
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
    async (endpoint: WecomRuntimeEndpoint, nextEnabled: boolean) => {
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
    async (endpoint: WecomRuntimeEndpoint) => {
      setBusyKey(`test:${endpoint.instanceId}`);
      try {
        const result = await testWecomEndpointConnection('wecom', endpoint.endpointId);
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
        const described = describeWecomRpcError(error, t);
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

  const activeCallbackPreviewUrl = useMemo(
    () => buildWecomCallbackUrl(previewPath, previewOrigin),
    [previewOrigin, previewPath],
  );
  const previewIsPrivateOrigin = useMemo(
    () => isLocalOrPrivateOrigin(activeCallbackPreviewUrl),
    [activeCallbackPreviewUrl],
  );

  const onlineCount = useMemo(
    () =>
      runtimeEndpoints.filter((item) => {
        const summary = summaryByEndpoint.get(item.endpointId);
        return Boolean(summary?.connected || summary?.status === 'online');
      }).length,
    [runtimeEndpoints, summaryByEndpoint],
  );

  const firstWebhookPath = useMemo(() => {
    for (const ep of runtimeEndpoints) {
      const cfg = configuredMap.get(ep.instanceId) ?? configuredMap.get(ep.endpointId);
      const raw = cfg?.values?.webhookPath;
      if (typeof raw === 'string' && raw.trim()) return normalizeWecomWebhookPath(raw);
    }
    return normalizeWecomWebhookPath(previewPath);
  }, [configuredMap, previewPath, runtimeEndpoints]);

  const editIdentityChanged = useMemo(
    () => (editForm && editBaseline ? isWecomIdentityModified(editForm, editBaseline) : false),
    [editBaseline, editForm],
  );

  return (
    <PageShell inset={!hosted}>
      {!hosted ? (
        <PageHeader
          title={t('企业微信')}
          description={t('管理企业微信自建应用机器人、事件回调加密与多账号接入状态。')}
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

        <StatGrid label={t('已接入应用')}>
          <StatCard
            icon={Building2}
            label={t('已接入应用')}
            value={runtimeEndpoints.length}
          />
          <StatCard
            icon={Activity}
            label={t('在线实例')}
            value={onlineCount}
          />
          <StatCard
            icon={Webhook}
            label={t('回调接收路径')}
            value={<CodeText>{firstWebhookPath}</CodeText>}
          />
        </StatGrid>

        <Section
          title={t('企业应用与账号列表')}
          description={t('支持启停应用实例、测试接口连通性、编辑回调路径或命令前缀，以及直达会话调试页。')}
        >
          {runtimeEndpoints.length === 0 ? (
            <EmptyState
              illustration="generic"
              title={t('尚未配置企业微信应用')}
              description={t('创建企业微信自建应用并在下方填入 CorpID、AgentId、Secret 与回调加密参数，即可启用机器人。')}
              action={
                canManage || !runtime
                  ? {
                      label: t('新增第一个企业微信应用'),
                      onSelect: openAddDialog,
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
                const agentId = typeof values.agentId === 'string' && values.agentId && values.agentId !== '••••••'
                  ? values.agentId
                  : '—';
                const path = normalizeWecomWebhookPath(
                  typeof values.webhookPath === 'string' ? values.webhookPath : DEFAULT_WECOM_WEBHOOK_PATH,
                );
                const callbackUrl = buildWecomCallbackUrl(path, previewOrigin);
                const apiBase =
                  typeof values.apiBaseUrl === 'string' && values.apiBaseUrl.trim()
                    ? values.apiBaseUrl.trim()
                    : DEFAULT_WECOM_API_BASE_URL;
                const prefix = typeof values.commandPrefix === 'string' ? values.commandPrefix : '';
                const badgeState = resolveWecomStatusBadge(ep, summary, t);
                const failureReason = formatWecomFailureReason(summary, t);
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
                        key: 'agentId',
                        label: 'AgentId',
                        value: <CodeText>{agentId}</CodeText>,
                      },
                      {
                        key: 'callbackUrl',
                        label: t('回调 URL'),
                        value: (
                          <div className="min-w-0 space-y-1">
                            <CodeText className="break-all">{callbackUrl}</CodeText>
                            {failureReason ? (
                              <p className="text-danger">{failureReason}</p>
                            ) : null}
                          </div>
                        ),
                      },
                      {
                        key: 'apiBaseUrl',
                        label: t('API Base URL'),
                        value: <CodeText className="break-all">{apiBase}</CodeText>,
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
                            href={wecomChatHref(ep.endpointId)}
                            className="console-touch"
                            onClick={(event) => navigateInConsole(event, wecomChatHref(ep.endpointId))}
                          >
                            <MessageSquare className="size-4" />
                            {t('进入会话')}
                          </a>
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="console-touch"
                          onClick={() => void copyText(copyKey, callbackUrl)}
                        >
                          {copiedTarget === copyKey ? <Check className="size-4" /> : <Copy className="size-4" />}
                          {copiedTarget === copyKey ? t('已复制') : t('复制回调 URL')}
                        </Button>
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

        <Section
          title={t('回调 URL 实时预览与接入向导')}
          description={t('用于企业微信管理后台「接收消息 → 设置 API 接收」中的 URL 配置。')}
        >
          <Grid min="20rem">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Link2 className="size-4" />
                  Webhook Callback URL
                </CardTitle>
                <CardDescription>
                  GET (echostr) + POST (AES-256-CBC)
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ContentStack>
                  <FormField label={t('回调路径')} htmlFor="wecom-preview-path">
                    <Input
                      id="wecom-preview-path"
                      value={previewPath}
                      onChange={(event) => setPreviewPath(event.target.value)}
                      placeholder={DEFAULT_WECOM_WEBHOOK_PATH}
                    />
                  </FormField>
                  <FormField label={t('控制台公网域名（可选覆盖）')} htmlFor="wecom-preview-origin">
                    <Input
                      id="wecom-preview-origin"
                      value={previewOrigin}
                      onChange={(event) => setPreviewOrigin(event.target.value)}
                      placeholder="https://bot.example.com"
                    />
                  </FormField>
                  <Alert variant="default">
                    <AlertDescription className="flex w-auto min-w-0 flex-1 flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <CodeText className="break-all">{activeCallbackPreviewUrl}</CodeText>
                      </div>
                      <Button
                        variant="soft"
                        size="sm"
                        className="console-touch"
                        onClick={() => void copyText('preview', activeCallbackPreviewUrl)}
                      >
                        {copiedTarget === 'preview' ? <Check className="size-4" /> : <Copy className="size-4" />}
                        {copiedTarget === 'preview' ? t('已复制') : t('复制回调 URL')}
                      </Button>
                    </AlertDescription>
                  </Alert>
                  {previewIsPrivateOrigin ? (
                    <Alert variant="warning">
                      <AlertDescription>
                        {t('当前地址为内网或本地回环地址，请在企业微信后台填入可被公网 HTTPS 访问的网关域名。')}
                      </AlertDescription>
                    </Alert>
                  ) : null}
                </ContentStack>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <KeyRound className="size-4" />
                  {t('企业微信后台四步接入清单')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ContentStack>
                  <p>{t('1. 在企业微信管理后台「应用管理 → 自建 → 创建应用」，获取 CorpID、AgentId 与应用 Secret（服务端字段为 agentSecret）。')}</p>
                  <p>{t('2. 在「接收消息 → 设置 API 接收」填入上方生成的回调 URL（Zhin 同时挂载 GET 签名验签与 POST AES-256-CBC 解密路由）。')}</p>
                  <Disclosure summary={t('展开详细步骤')}>
                    <ContentStack>
                      <p>{t('3. 在新增或编辑弹窗中填写或一键安全生成 Token 与 43 位 EncodingAESKey，先保存并启动 Zhin 账号，再回企微后台点「保存」。')}</p>
                      <p>{t('4. 配置「企业可信 IP」，随后即可点击账号卡片的「进入会话」跳转到对话调试页。')}</p>
                    </ContentStack>
                  </Disclosure>
                </ContentStack>
              </CardContent>
            </Card>
          </Grid>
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
            <DialogTitle>{t('新增企业微信应用')}</DialogTitle>
            <DialogDescription>
              {t('填写企业自建应用凭证与 API 接收回调加解密参数，保存后将立即启用回调监听。')}
            </DialogDescription>
          </DialogHeader>

          <ContentStack>
            {addFormError ? <ErrorAlert error={addFormError} /> : null}

            <Grid min="13rem">
              <FormField label={t('账号 ID')} htmlFor="wecom-add-id" required>
                <Input
                  id="wecom-add-id"
                  value={addForm.id}
                  onChange={(event) => setAddForm((prev) => ({ ...prev, id: event.target.value }))}
                  placeholder="wecom-1"
                />
              </FormField>
              <FormField
                label={t('命令前缀（可选）')}
                hint={t('留空则继承全局或适配器默认前缀，支持尾部空格如 "/ "')}
                htmlFor="wecom-add-prefix"
              >
                <Input
                  id="wecom-add-prefix"
                  value={addForm.commandPrefix}
                  onChange={(event) => setAddForm((prev) => ({ ...prev, commandPrefix: event.target.value }))}
                  placeholder="#"
                />
              </FormField>
            </Grid>

            <Grid min="13rem">
              <FormField label={t('企业 ID (CorpID)')} htmlFor="wecom-add-corp-id" required>
                <Input
                  id="wecom-add-corp-id"
                  value={addForm.corpId}
                  onChange={(event) => setAddForm((prev) => ({ ...prev, corpId: event.target.value }))}
                  placeholder="ww1234567890abcdef"
                />
              </FormField>
              <FormField label={t('应用 AgentId')} htmlFor="wecom-add-agent-id" required>
                <Input
                  id="wecom-add-agent-id"
                  value={addForm.agentId}
                  onChange={(event) => setAddForm((prev) => ({ ...prev, agentId: event.target.value }))}
                  placeholder="1000002"
                />
              </FormField>
            </Grid>

            <FormField label={t('应用 Secret (agentSecret)')} htmlFor="wecom-add-secret" required>
              <Input
                id="wecom-add-secret"
                type="password"
                autoComplete="off"
                value={addForm.agentSecret}
                onChange={(event) => setAddForm((prev) => ({ ...prev, agentSecret: event.target.value }))}
                placeholder={t('未配置（点击生成或输入）')}
              />
            </FormField>

            <FormField label={t('接收消息 Token')} htmlFor="wecom-add-token" required>
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Input
                    id="wecom-add-token"
                    value={addForm.token}
                    onChange={(event) => setAddForm((prev) => ({ ...prev, token: event.target.value }))}
                    placeholder="WeCom Callback Token"
                  />
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="console-touch"
                  onClick={() => setAddForm((prev) => ({ ...prev, token: generateWecomToken() }))}
                >
                  {t('安全生成')}
                </Button>
              </div>
            </FormField>

            <FormField label={t('EncodingAESKey（43 位加解密密钥）')} htmlFor="wecom-add-aes-key" required>
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Input
                    id="wecom-add-aes-key"
                    value={addForm.encodingAESKey}
                    onChange={(event) => setAddForm((prev) => ({ ...prev, encodingAESKey: event.target.value }))}
                    placeholder="43-char EncodingAESKey"
                  />
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="console-touch"
                  onClick={() => setAddForm((prev) => ({ ...prev, encodingAESKey: generateWecomEncodingAESKey() }))}
                >
                  {t('生成 43 位密钥')}
                </Button>
              </div>
            </FormField>

            <Grid min="13rem">
              <FormField label={t('回调路径')} htmlFor="wecom-add-webhook-path">
                <Input
                  id="wecom-add-webhook-path"
                  value={addForm.webhookPath}
                  onChange={(event) => setAddForm((prev) => ({ ...prev, webhookPath: event.target.value }))}
                  placeholder={DEFAULT_WECOM_WEBHOOK_PATH}
                />
              </FormField>
              <FormField label={t('API Base URL')} htmlFor="wecom-add-api-base">
                <Input
                  id="wecom-add-api-base"
                  value={addForm.apiBaseUrl}
                  onChange={(event) => setAddForm((prev) => ({ ...prev, apiBaseUrl: event.target.value }))}
                  placeholder={DEFAULT_WECOM_API_BASE_URL}
                />
              </FormField>
            </Grid>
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
            <DialogTitle>{t('编辑企业微信应用')}</DialogTitle>
            <DialogDescription>
              {t('未修改的密钥请留空，保持原保存值不变；修改账号 ID / CorpID / AgentId 将重建接入实例。')}
            </DialogDescription>
          </DialogHeader>

          {editForm && editBaseline ? (
            <ContentStack>
              {editFormError ? <ErrorAlert error={editFormError} /> : null}

              {editIdentityChanged ? (
                <Alert variant="warning">
                  <AlertTitle>{t('修改账号标识（ID / CorpID / AgentId）将重建接入实例，请确认并填写完整凭证。')}</AlertTitle>
                </Alert>
              ) : null}

              <Grid min="13rem">
                <FormField label={t('账号 ID')} htmlFor="wecom-edit-id" required>
                  <Input
                    id="wecom-edit-id"
                    value={editForm.id}
                    onChange={(event) => setEditForm((prev) => (prev ? { ...prev, id: event.target.value } : prev))}
                  />
                </FormField>
                <FormField
                  label={t('命令前缀（可选）')}
                  hint={t('留空则继承全局或适配器默认前缀，支持尾部空格如 "/ "')}
                  htmlFor="wecom-edit-prefix"
                >
                  <Input
                    id="wecom-edit-prefix"
                    value={editForm.commandPrefix}
                    onChange={(event) =>
                      setEditForm((prev) => (prev ? { ...prev, commandPrefix: event.target.value } : prev))
                    }
                    placeholder="#"
                  />
                </FormField>
              </Grid>

              <Grid min="13rem">
                <FormField label={t('企业 ID (CorpID)')} htmlFor="wecom-edit-corp-id">
                  <Input
                    id="wecom-edit-corp-id"
                    value={editForm.corpId}
                    onChange={(event) => setEditForm((prev) => (prev ? { ...prev, corpId: event.target.value } : prev))}
                    placeholder={
                      editBaseline.hasMaskedCorpId ? t('留空保持已配置密钥不变') : 'ww1234567890abcdef'
                    }
                  />
                </FormField>
                <FormField label={t('应用 AgentId')} htmlFor="wecom-edit-agent-id" required>
                  <Input
                    id="wecom-edit-agent-id"
                    value={editForm.agentId}
                    onChange={(event) => setEditForm((prev) => (prev ? { ...prev, agentId: event.target.value } : prev))}
                  />
                </FormField>
              </Grid>

              <FormField label={t('应用 Secret (agentSecret)')} htmlFor="wecom-edit-secret">
                <Input
                  id="wecom-edit-secret"
                  type="password"
                  autoComplete="off"
                  value={editForm.agentSecret}
                  onChange={(event) =>
                    setEditForm((prev) => (prev ? { ...prev, agentSecret: event.target.value } : prev))
                  }
                  placeholder={editBaseline.hasMaskedSecret ? t('留空保持已配置密钥不变') : ''}
                />
              </FormField>

              <FormField label={t('接收消息 Token')} htmlFor="wecom-edit-token">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <Input
                      id="wecom-edit-token"
                      value={editForm.token}
                      onChange={(event) =>
                        setEditForm((prev) => (prev ? { ...prev, token: event.target.value } : prev))
                      }
                      placeholder={editBaseline.hasMaskedToken ? t('留空保持已配置密钥不变') : ''}
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="console-touch"
                    onClick={() =>
                      setEditForm((prev) => (prev ? { ...prev, token: generateWecomToken() } : prev))
                    }
                  >
                    {t('安全生成')}
                  </Button>
                </div>
              </FormField>

              <FormField label={t('EncodingAESKey（43 位加解密密钥）')} htmlFor="wecom-edit-aes-key">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <Input
                      id="wecom-edit-aes-key"
                      value={editForm.encodingAESKey}
                      onChange={(event) =>
                        setEditForm((prev) => (prev ? { ...prev, encodingAESKey: event.target.value } : prev))
                      }
                      placeholder={editBaseline.hasMaskedAesKey ? t('留空保持已配置密钥不变') : ''}
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="console-touch"
                    onClick={() =>
                      setEditForm((prev) =>
                        prev ? { ...prev, encodingAESKey: generateWecomEncodingAESKey() } : prev,
                      )
                    }
                  >
                    {t('生成 43 位密钥')}
                  </Button>
                </div>
              </FormField>

              <Grid min="13rem">
                <FormField label={t('回调路径')} htmlFor="wecom-edit-webhook-path">
                  <Input
                    id="wecom-edit-webhook-path"
                    value={editForm.webhookPath}
                    onChange={(event) =>
                      setEditForm((prev) => (prev ? { ...prev, webhookPath: event.target.value } : prev))
                    }
                  />
                </FormField>
                <FormField label={t('API Base URL')} htmlFor="wecom-edit-api-base">
                  <Input
                    id="wecom-edit-api-base"
                    value={editForm.apiBaseUrl}
                    onChange={(event) =>
                      setEditForm((prev) => (prev ? { ...prev, apiBaseUrl: event.target.value } : prev))
                    }
                  />
                </FormField>
              </Grid>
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
        title={t('确认删除企业微信应用')}
        description={
          removeTarget ? t('确定要删除账号 {0} 吗？该操作会立即停止接收回调，且无法撤销。', removeTarget.endpointId) : undefined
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
