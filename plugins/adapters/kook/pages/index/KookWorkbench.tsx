import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  Gamepad2,
  KeyRound,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Wifi,
  Zap,
} from 'lucide-react';
import { useLocale } from '@zhin.js/client';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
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
  KeyValueList,
  LoadingBlock,
  PageHeader,
  PageShell,
  RefreshControl,
  Section,
  Segmented,
  SelectField,
  StatCard,
  StatGrid,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  usePageChrome,
  type ConsoleStatus,
} from '@zhin.js/console-ui';
import { KOOK_MESSAGES, pickI18nText } from './messages.js';
import {
  buildWebhookPreviewUrl,
  callKookConsoleRpc,
  callKookPluginRpc,
  formatOnlineDuration,
  generateCryptoSecret,
  KOOK_LOG_LEVEL_OPTIONS,
  kookScopeHref,
  navigateSpa,
  normalizeDriftSummary,
  normalizeEndpointSummaries,
  normalizeKookStatus,
  PluginRpcError,
  prepareKookSubmission,
  resolveKookPluginId,
  type AdapterConsoleConfiguredEndpoint,
  type AdapterConsoleConnectionTest,
  type AdapterConsoleMutationResult,
  type AdapterConsoleRuntimeEndpoint,
  type AdapterConsoleRuntimeView,
  type AdapterConsoleStatus,
  type ConsoleEndpointSummary,
  type ConsoleLocale,
  type KookDriftSummary,
} from './kookApi.js';

const POLL_INTERVAL_MS = 6_000;
const TICK_INTERVAL_MS = 30_000;

interface PageNotice {
  readonly tone: 'success' | 'destructive' | 'warning';
  readonly message: string;
}

interface EditorState {
  readonly mode: 'add' | 'edit';
  readonly instanceId?: string;
  readonly originalId?: string;
  readonly id: string;
  readonly values: Record<string, string>;
  readonly originalValues: Record<string, string>;
  readonly disablePrefix: boolean;
  readonly baseGeneration: number;
  readonly baseRevision: number | null;
}

function summarizeStatus(
  summary: ConsoleEndpointSummary | undefined,
  runtimeEndpoint: AdapterConsoleRuntimeEndpoint | undefined,
  t: (zh: string, ...args: readonly (string | number)[]) => string,
): { readonly badge: ConsoleStatus; readonly label: string } {
  if (summary?.pendingLogin || summary?.phase === 'awaiting_assist') return { badge: 'warning', label: t('等待登录') };
  if (summary?.connected && summary.status === 'online') return { badge: 'ok', label: t('在线') };
  if (summary?.phase === 'retrying') return { badge: 'warning', label: t('启动失败，等待重试') };
  if (summary?.phase === 'failed' || (runtimeEndpoint?.execution?.status === 'failed' && runtimeEndpoint.execution.action === 'start')) {
    return { badge: 'danger', label: t('启动失败') };
  }
  if (summary?.phase === 'starting' || (runtimeEndpoint?.execution?.status === 'pending' && runtimeEndpoint.execution.action === 'start')) {
    return { badge: 'progress', label: t('启动中') };
  }
  if (summary?.transportState === 'connecting') return { badge: 'progress', label: t('连接中') };
  if (summary?.transportState === 'reconnecting') return { badge: 'warning', label: t('重连中') };
  if (summary?.transportState === 'stopped' || (runtimeEndpoint && !runtimeEndpoint.desiredEnabled)) {
    return { badge: 'neutral', label: t('已停止') };
  }
  if (summary?.transportState === 'open') return { badge: 'ok', label: t('已连接') };
  if (summary?.transportState === 'closed') return { badge: 'danger', label: t('已断开') };
  if (summary?.transportState === 'idle') return { badge: 'neutral', label: t('未连接') };
  if (runtimeEndpoint?.started) return { badge: 'ok', label: t('启用中') };
  return { badge: 'neutral', label: t('离线') };
}

function describeMutationError(
  err: unknown,
  t: (zh: string, ...args: readonly (string | number)[]) => string,
): string {
  if (err instanceof PluginRpcError) {
    if (err.code === 'invalid_input') return err.message || t('输入无效，请检查表单字段。');
    if (err.code === 'conflict') return t('账号清单已更新，请刷新后重试。');
    if (err.code === 'forbidden') return t('没有执行此操作的权限。');
    if (err.code === 'commit_unknown') return t('提交结果尚未确认，请刷新核实后再操作。');
    if (err.message) return err.message;
  }
  if (err instanceof Error && err.message) return err.message;
  return t('操作未能完成，请检查输入并刷新状态。');
}

function buildInitialAddState(
  runtime: AdapterConsoleRuntimeView | undefined,
  connection: 'websocket' | 'webhook',
): EditorState {
  return {
    mode: 'add',
    id: '',
    values: {
      connection,
      webhookPath: '/kook/webhook',
      logLevel: 'info',
      ignore: 'bot',
      timeout: '10000',
      max_retry: '3',
    },
    originalValues: {},
    disablePrefix: false,
    baseGeneration: runtime?.generation ?? 0,
    baseRevision: runtime?.revision ?? null,
  };
}

function buildInitialEditState(
  endpoint: AdapterConsoleRuntimeEndpoint,
  configured: AdapterConsoleConfiguredEndpoint | undefined,
  runtime: AdapterConsoleRuntimeView,
): EditorState {
  const originalValues: Record<string, string> = { ...(configured?.values ?? {}) };
  const prefill: Record<string, string> = {};
  const secretKeys = new Set(['token', 'encrypt_key', 'verify_token']);
  for (const [k, v] of Object.entries(originalValues)) {
    if (!secretKeys.has(k) && v !== '••••••') {
      prefill[k] = v;
    }
  }
  if (!prefill.connection) prefill.connection = 'websocket';
  if (!prefill.logLevel) prefill.logLevel = 'info';
  return {
    mode: 'edit',
    instanceId: endpoint.instanceId,
    originalId: endpoint.endpointId,
    id: endpoint.endpointId,
    values: prefill,
    originalValues,
    disablePrefix: originalValues.commandPrefix === '',
    baseGeneration: runtime.generation,
    baseRevision: runtime.revision,
  };
}

export default function KookWorkbench() {
  const { locale: rawLocale, t } = useLocale(KOOK_MESSAGES);
  const locale: ConsoleLocale = rawLocale === 'en' ? 'en' : 'zh-CN';

  const [pluginId, setPluginId] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<AdapterConsoleStatus | undefined>(undefined);
  const [endpoints, setEndpoints] = useState<ConsoleEndpointSummary[]>([]);
  const [drift, setDrift] = useState<KookDriftSummary | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | undefined>(undefined);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [notice, setNotice] = useState<PageNotice | undefined>(undefined);
  const [runtimeBlocked, setRuntimeBlocked] = useState(false);
  const [busyKey, setBusyKey] = useState<string | undefined>(undefined);

  const [guideMode, setGuideMode] = useState<'websocket' | 'webhook'>('websocket');
  const [guideWebhookPath, setGuideWebhookPath] = useState('/kook/webhook');
  const [copiedKey, setCopiedKey] = useState<string | undefined>(undefined);

  const [editor, setEditor] = useState<EditorState | undefined>(undefined);
  const [editorError, setEditorError] = useState<string | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<AdapterConsoleRuntimeEndpoint | undefined>(undefined);
  const [pendingMigration, setPendingMigration] = useState<{
    readonly ids: readonly string[];
    readonly execute: () => Promise<void>;
  } | undefined>(undefined);
  const [testResults, setTestResults] = useState<Record<string, AdapterConsoleConnectionTest>>({});
  const [now, setNow] = useState(() => Date.now());

  const mountedRef = useRef(true);
  const pluginIdRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!notice || notice.tone === 'destructive') return;
    const timer = setTimeout(() => setNotice(undefined), 7_000);
    return () => clearTimeout(timer);
  }, [notice]);

  const loadAll = useCallback(async (explicit = false) => {
    if (explicit) setRefreshing(true);
    try {
      const resolvedId = pluginIdRef.current ?? (await resolveKookPluginId());
      if (!mountedRef.current) return;
      pluginIdRef.current = resolvedId;
      setPluginId(resolvedId);

      const endpointListPromise = callKookConsoleRpc<unknown>('endpoint.list').catch(() => ({ endpoints: [] }));
      const statusPromise = resolvedId
        ? callKookPluginRpc<unknown>(resolvedId, 'status')
        : Promise.resolve({});
      const driftPromise = resolvedId
        ? callKookPluginRpc<unknown>(resolvedId, 'endpoint-drift').catch(() => undefined)
        : Promise.resolve(undefined);

      const [rawStatus, rawEndpoints, rawDrift] = await Promise.all([
        statusPromise,
        endpointListPromise,
        driftPromise,
      ]);
      if (!mountedRef.current) return;

      setStatus(normalizeKookStatus(rawStatus));
      setEndpoints(normalizeEndpointSummaries(rawEndpoints));
      setDrift(normalizeDriftSummary(rawDrift));
      setLoadError(undefined);
      if (explicit) setRuntimeBlocked(false);
      setUpdatedAt(Date.now());
    } catch (error) {
      if (!mountedRef.current) return;
      setLoadError(describeMutationError(error, t));
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [t]);

  useEffect(() => {
    void loadAll(false);
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        void loadAll(false);
      }
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [loadAll]);

  const runtime = status?.runtime;
  const runtimeEndpoints = useMemo(
    () => (runtime?.endpoints ?? []).filter((item) => !item.removed),
    [runtime],
  );
  const configuredMap = useMemo(() => {
    const byInstance = new Map<string, AdapterConsoleConfiguredEndpoint>();
    const byId = new Map<string, AdapterConsoleConfiguredEndpoint>();
    for (const item of status?.configured ?? []) {
      if (item.instanceId) byInstance.set(item.instanceId, item);
      byId.set(item.id, item);
    }
    return { byInstance, byId };
  }, [status]);

  const summaryMap = useMemo(() => {
    const map = new Map<string, ConsoleEndpointSummary>();
    for (const ep of endpoints) {
      if (ep.adapter !== 'kook' && ep.endpoint?.adapter !== 'kook') continue;
      if (ep.name) map.set(ep.name, ep);
      if (ep.endpoint?.id) map.set(ep.endpoint.id, ep);
    }
    return map;
  }, [endpoints]);

  const totalAccounts = runtimeEndpoints.length || (status?.configured.length ?? 0);
  const onlineCount = useMemo(() => {
    if (runtimeEndpoints.length > 0) {
      return runtimeEndpoints.filter((rt) => {
        const s = summaryMap.get(rt.canonicalId) ?? summaryMap.get(rt.endpointId);
        return (s?.connected && s.status === 'online') || rt.started;
      }).length;
    }
    return status?.running.length ?? 0;
  }, [runtimeEndpoints, summaryMap, status]);

  const modeSummaryLabel = useMemo(() => {
    const modes = new Set<string>();
    for (const item of status?.configured ?? []) {
      modes.add(item.values.connection === 'webhook' ? 'webhook' : 'websocket');
    }
    if (modes.size === 0) return t('WebSocket 长连接');
    if (modes.size > 1) return t('混合模式');
    return modes.has('webhook') ? t('Webhook 回调') : t('WebSocket 长连接');
  }, [status, t]);

  const canManage = Boolean(runtime?.canManage);
  const canAdd = canManage && Boolean(status?.canAdd);
  const mutationLocked = !canManage || runtimeBlocked || Boolean(busyKey);

  const openAddDialog = useCallback((initialMode: 'websocket' | 'webhook' = 'websocket') => {
    setEditorError(undefined);
    setEditor(buildInitialAddState(runtime, initialMode));
  }, [runtime]);

  const openEditDialog = useCallback((endpoint: AdapterConsoleRuntimeEndpoint) => {
    if (!runtime) return;
    const configured = configuredMap.byInstance.get(endpoint.instanceId) ?? configuredMap.byId.get(endpoint.endpointId);
    setEditorError(undefined);
    setEditor(buildInitialEditState(endpoint, configured, runtime));
  }, [configuredMap, runtime]);

  const copyText = useCallback((key: string, text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedKey(key);
    setTimeout(() => {
      if (mountedRef.current) setCopiedKey((cur) => (cur === key ? undefined : cur));
    }, 2_000);
  }, []);

  const runMutation = useCallback(async (
    key: string,
    action: string,
    payload: Readonly<Record<string, unknown>>,
    options?: {
      readonly baseGeneration?: number;
      readonly baseRevision?: number | null;
      readonly onError?: (message: string) => void;
      readonly onSuccess?: (result: AdapterConsoleMutationResult) => void;
    },
  ) => {
    if (!pluginId || !runtime || !runtime.canManage || runtimeBlocked) return;
    const expectedGeneration = options?.baseGeneration ?? runtime.generation;
    const expectedRevision = options?.baseRevision !== undefined ? options.baseRevision : runtime.revision;

    const execute = async (confirmedMigration = false) => {
      setBusyKey(key);
      try {
        const result = await callKookPluginRpc<AdapterConsoleMutationResult>(pluginId, `endpoint-${action}`, {
          ...payload,
          expectedGeneration,
          expectedRevision,
          ...(confirmedMigration ? { confirmMigration: true } : {}),
        });
        if (!mountedRef.current) return;
        setPendingMigration(undefined);
        options?.onSuccess?.(result);
        if (result.execution?.status === 'failed') {
          setNotice({ tone: 'destructive', message: t('配置已保存，但执行启动失败，请查看账号状态与密钥。') });
        }
        await loadAll(false);
      } catch (err) {
        if (!mountedRef.current) return;
        const knownInvalid = err instanceof PluginRpcError && err.code === 'invalid_input';
        if (!knownInvalid) setRuntimeBlocked(true);
        setPendingMigration(undefined);
        const msg = describeMutationError(err, t);
        if (options?.onError) options.onError(msg);
        else setNotice({ tone: 'destructive', message: msg });
      } finally {
        if (mountedRef.current) setBusyKey(undefined);
      }
    };

    if (runtime.needsMigration) {
      if (!runtime.canMigrate) {
        const msg = t('首次修改前需迁移现有配置文件账号；迁移后以控制台数据库为准。');
        if (options?.onError) options.onError(msg);
        else setNotice({ tone: 'warning', message: msg });
        return;
      }
      setPendingMigration({
        ids: (status?.configured ?? []).map((item) => item.id),
        execute: () => execute(true),
      });
      return;
    }

    await execute(false);
  }, [loadAll, pluginId, runtime, runtimeBlocked, status, t]);

  const handleDialogSave = async (startAfterAdd = false) => {
    if (!editor || !pluginId || !runtime) return;
    const isEdit = editor.mode === 'edit';
    const isReplace = isEdit && editor.id.trim() !== (editor.originalId ?? '');
    const prepared = prepareKookSubmission({
      isEdit,
      isReplace,
      id: editor.id,
      values: editor.values,
      originalValues: editor.originalValues,
      disablePrefix: editor.disablePrefix,
      t,
    });
    if (!prepared.ok) {
      setEditorError(prepared.error);
      return;
    }
    if (isEdit && !isReplace && Object.keys(prepared.values).length === 0) {
      setEditorError(t('未修改任何字段。'));
      return;
    }
    setEditorError(undefined);

    if (!isEdit && startAfterAdd) {
      const id = editor.id.trim();
      const perform = async (confirmed = false) => {
        setBusyKey('dialog:add-start');
        try {
          const addRes = await callKookPluginRpc<AdapterConsoleMutationResult>(pluginId, 'endpoint-add', {
            id,
            values: prepared.values,
            expectedGeneration: editor.baseGeneration,
            expectedRevision: editor.baseRevision,
            ...(confirmed ? { confirmMigration: true } : {}),
          });
          if (!mountedRef.current) return;
          setPendingMigration(undefined);
          const created = (addRes.runtime?.endpoints ?? []).find(
            (ep) => ep.endpointId === id && !ep.removed && !ep.retiring,
          );
          if (created && !created.desiredEnabled && addRes.execution?.status !== 'failed') {
            await callKookPluginRpc<AdapterConsoleMutationResult>(pluginId, 'endpoint-start', {
              instanceId: created.instanceId,
              expectedGeneration: addRes.runtime.generation,
              expectedRevision: addRes.runtime.revision,
            });
          }
          if (!mountedRef.current) return;
          setEditor(undefined);
          setNotice({ tone: 'success', message: t('已保存并触发启动 KOOK 账号。') });
          await loadAll(false);
        } catch (err) {
          if (!mountedRef.current) return;
          const knownInvalid = err instanceof PluginRpcError && err.code === 'invalid_input';
          if (!knownInvalid) setRuntimeBlocked(true);
          setEditorError(describeMutationError(err, t));
        } finally {
          if (mountedRef.current) setBusyKey(undefined);
        }
      };
      if (runtime.needsMigration) {
        if (!runtime.canMigrate) {
          setEditorError(t('首次修改前需迁移现有配置文件账号；迁移后以控制台数据库为准。'));
          return;
        }
        setPendingMigration({
          ids: (status?.configured ?? []).map((item) => item.id),
          execute: () => perform(true),
        });
        return;
      }
      await perform(false);
      return;
    }

    const action = !isEdit ? 'add' : isReplace ? 'replace' : 'update';
    const payload = !isEdit
      ? { id: editor.id.trim(), values: prepared.values }
      : isReplace
        ? { instanceId: editor.instanceId, id: editor.id.trim(), values: prepared.values }
        : { instanceId: editor.instanceId, values: prepared.values };

    await runMutation(`dialog:${action}`, action, payload, {
      baseGeneration: editor.baseGeneration,
      baseRevision: editor.baseRevision,
      onError: (msg) => setEditorError(msg),
      onSuccess: () => {
        setEditor(undefined);
        setNotice({
          tone: 'success',
          message: !isEdit
            ? t('已保存账号配置，请手动点击启动或使用「保存并启动」。')
            : t('已保存账号修改。'),
        });
      },
    });
  };

  const handleToggleStartStop = (ep: AdapterConsoleRuntimeEndpoint) => {
    const action = ep.desiredEnabled ? 'stop' : 'start';
    void runMutation(`${action}:${ep.instanceId}`, action, { instanceId: ep.instanceId }, {
      onSuccess: () => {
        setNotice({
          tone: 'success',
          message: action === 'start' ? t('已启动账号连接。') : t('已停止账号连接。'),
        });
      },
    });
  };

  const handleTestConnection = async (endpointKey: string) => {
    setBusyKey(`test:${endpointKey}`);
    try {
      const result = await callKookConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
        adapter: 'kook',
        endpointKey,
      });
      if (!mountedRef.current) return;
      setTestResults((prev) => ({ ...prev, [endpointKey]: result }));
      const detail = result.message ?? (result.connected ? t('在线') : t('离线'));
      setNotice({
        tone: result.connected ? 'success' : 'destructive',
        message: result.connected
          ? (result.latencyMs === undefined ? t('连接测试通过：{0}', detail) : t('连接测试通过：{0}（{1} ms）', detail, result.latencyMs))
          : t('连接测试未通过：{0}', detail),
      });
      await loadAll(false);
    } catch (err) {
      if (!mountedRef.current) return;
      setNotice({ tone: 'destructive', message: describeMutationError(err, t) });
    } finally {
      if (mountedRef.current) setBusyKey(undefined);
    }
  };

  const handleImportDrift = (id: string, start: boolean) => {
    void runMutation(`import:${id}`, 'import', { id, start }, {
      onSuccess: () => {
        setNotice({ tone: 'success', message: t('已导入配置文件账号「{0}」。', id) });
      },
    });
  };

  const handleMigrateNow = () => {
    const target = runtimeEndpoints[0];
    if (!target) return;
    void runMutation('migrate', 'update', { instanceId: target.instanceId, values: {} }, {
      onSuccess: () => {
        setNotice({ tone: 'success', message: t('已迁移现有 KOOK 账号。') });
      },
    });
  };

  const headerActions = (
    <ContentStack direction="row" gap="tight" wrap align="center">
      {canAdd && !editor && (
        <Button type="button" variant="primary" size="sm" disabled={mutationLocked} onClick={() => openAddDialog('websocket')}>
          <Plus className="size-4" />
          {t('添加 KOOK 机器人')}
        </Button>
      )}
    </ContentStack>
  );

  const chromeRegistered = usePageChrome({
    title: t('KOOK 机器人'),
    description: t('管理 KOOK（开黑啦）Bot Token、WebSocket / Webhook 连接、指令前缀与 SDK 日志级别'),
    refresh: {
      onRefresh: () => void loadAll(true),
      onAutoRefresh: () => void loadAll(false),
      updatedAt,
      refreshing,
    },
    actions: headerActions,
  });

  const editorConnection = (editor?.values.connection ?? 'websocket') === 'webhook' ? 'webhook' : 'websocket';
  const editorReplacing = Boolean(editor && editor.mode === 'edit' && editor.id.trim() !== (editor.originalId ?? ''));
  const fieldLookup = useMemo(
    () => new Map((status?.fields ?? []).map((f) => [f.key, f])),
    [status],
  );
  const webhookEditorUrl = buildWebhookPreviewUrl(editor?.values.webhookPath);
  const webhookGuideUrl = buildWebhookPreviewUrl(guideWebhookPath);

  return (
    <PageShell layout="stack" width="data">
      {!chromeRegistered && (
        <PageHeader
          title={t('KOOK 机器人')}
          description={t('管理 KOOK（开黑啦）Bot Token、WebSocket / Webhook 连接、指令前缀与 SDK 日志级别')}
          actions={
            <ContentStack direction="row" gap="tight" wrap align="center">
              <RefreshControl
                onRefresh={() => void loadAll(true)}
                onAutoRefresh={() => void loadAll(false)}
                updatedAt={updatedAt}
                refreshing={refreshing}
              />
              {headerActions}
            </ContentStack>
          }
        />
      )}

      {loadError && <ErrorAlert error={loadError} onRetry={() => void loadAll(true)} />}

      {notice && (
        <Alert variant={notice.tone}>
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      {runtimeBlocked && (
        <Alert variant="warning">
          <AlertDescription>
            <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
              <span>{t('刷新账号清单后再操作（并发修订号已变化或上次提交结果待核实）。')}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => void loadAll(true)}>
                <RefreshCw className="size-4" />
                {t('刷新清单')}
              </Button>
            </ContentStack>
          </AlertDescription>
        </Alert>
      )}

      {runtime?.needsMigration && (
        <Alert variant="warning">
          <AlertDescription>
            <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
              <span>{t('首次修改前需迁移现有配置文件账号；迁移后以控制台数据库为准。')}</span>
              {runtime.canMigrate && runtimeEndpoints.length > 0 && (
                <Button type="button" variant="outline" size="sm" disabled={Boolean(busyKey)} onClick={handleMigrateNow}>
                  {t('立即迁移')}
                </Button>
              )}
            </ContentStack>
          </AlertDescription>
        </Alert>
      )}

      <StatGrid label={t('KOOK 状态总览')}>
        <StatCard
          icon={Gamepad2}
          label={t('已配置账号')}
          value={totalAccounts}
          sub={t('总计 {0} 个实例', totalAccounts)}
        />
        <StatCard
          icon={Wifi}
          label={t('在线连接')}
          value={onlineCount}
          sub={t('运行中 {0} / {1}', onlineCount, totalAccounts)}
        />
        <StatCard
          icon={Zap}
          label={t('传输模式')}
          value={modeSummaryLabel}
        />
        <StatCard
          icon={ShieldCheck}
          label={t('控制台状态')}
          value={
            runtime?.needsMigration
              ? t('需确认迁移')
              : runtimeBlocked
                ? t('待刷新确认')
                : canManage
                  ? t('就绪')
                  : t('只读模式')
          }
          tone={runtime?.needsMigration || runtimeBlocked ? 'warning' : undefined}
        />
      </StatGrid>

      <Section
        title={t('接入指南与连接模式')}
        description={t('按步骤完成 KOOK 开发者后台配置并创建机器人实例。')}
      >
        <Card>
          <CardHeader>
            <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
              <ContentStack gap="tight">
                <CardTitle>{t('步骤 1 · 获取 Bot Token')}</CardTitle>
                <CardDescription>
                  {t('登录 KOOK 开发者中心 创建应用并进入「机器人」页，选择 Bot 连接模式并复制 Token。')}
                </CardDescription>
              </ContentStack>
              <Button asChild variant="outline" size="sm">
                <a href="https://developer.kookapp.cn/app/index" target="_blank" rel="noreferrer">
                  <ExternalLink className="size-4" />
                  {t('前往 KOOK 开发者中心')}
                </a>
              </Button>
            </ContentStack>
          </CardHeader>
          <CardContent>
            <ContentStack gap="stack">
              <Tabs value={guideMode} onValueChange={(v) => setGuideMode(v === 'webhook' ? 'webhook' : 'websocket')}>
                <TabsList>
                  <TabsTrigger value="websocket">{t('WebSocket 模式（推荐）')}</TabsTrigger>
                  <TabsTrigger value="webhook">{t('Webhook 模式')}</TabsTrigger>
                </TabsList>
                <TabsContent value="websocket">
                  <ContentStack gap="stack">
                    <p className="console-form-field-hint">
                      {t('无需公网 IP 或反向代理，机器人主动连接 KOOK Gateway 网关并支持本地代理与重连配置。')}
                    </p>
                    {canAdd && (
                      <ContentStack direction="row" gap="tight" wrap>
                        <Button type="button" variant="soft" size="sm" disabled={mutationLocked} onClick={() => openAddDialog('websocket')}>
                          <Plus className="size-4" />
                          {t('按此模式添加 WebSocket 机器人')}
                        </Button>
                      </ContentStack>
                    )}
                  </ContentStack>
                </TabsContent>
                <TabsContent value="webhook">
                  <ContentStack gap="stack">
                    <p className="console-form-field-hint">
                      {t('需要公网 HTTPS 地址接收 KOOK 推送；请将下方回调 URL 填入 KOOK 开发者后台，并配置相同的 Verify Token。')}
                    </p>
                    <Grid min="18rem">
                      <FormField label={t('Webhook 本地路径')} htmlFor="kook-guide-webhook-path">
                        <Input
                          id="kook-guide-webhook-path"
                          value={guideWebhookPath}
                          placeholder="/kook/webhook"
                          onChange={(e) => setGuideWebhookPath(e.target.value)}
                        />
                      </FormField>
                      <FormField label={t('Webhook 回调预览')}>
                        <ContentStack direction="row" gap="tight" align="center" wrap>
                          <CodeText className="break-all">{webhookGuideUrl}</CodeText>
                          <Button type="button" variant="outline" size="sm" onClick={() => copyText('guide-url', webhookGuideUrl)}>
                            {copiedKey === 'guide-url' ? <Check className="size-4" /> : <Copy className="size-4" />}
                            {copiedKey === 'guide-url' ? t('已复制') : t('复制回调地址')}
                          </Button>
                        </ContentStack>
                      </FormField>
                    </Grid>
                    {canAdd && (
                      <ContentStack direction="row" gap="tight" wrap>
                        <Button
                          type="button"
                          variant="soft"
                          size="sm"
                          disabled={mutationLocked}
                          onClick={() => {
                            setEditorError(undefined);
                            const init = buildInitialAddState(runtime, 'webhook');
                            setEditor({
                              ...init,
                              values: { ...init.values, webhookPath: guideWebhookPath.trim() || '/kook/webhook' },
                            });
                          }}
                        >
                          <Plus className="size-4" />
                          {t('按此模式添加 Webhook 机器人')}
                        </Button>
                      </ContentStack>
                    )}
                  </ContentStack>
                </TabsContent>
              </Tabs>

              <Disclosure summary={t('步骤 3 · 权限、指令前缀与日志')}>
                <p className="console-form-field-hint">
                  {t('在服务器中邀请机器人并授予查看/发送频道消息权限；每个账号支持独立指令前缀与 8 档 SDK 日志控制。')}
                </p>
              </Disclosure>
            </ContentStack>
          </CardContent>
        </Card>
      </Section>

      {drift && drift.configOnly.length > 0 && (
        <Section title={t('配置文件同步提示')}>
          <Alert>
            <AlertDescription>
              <ContentStack gap="tight">
                <span>{t('检测到 {0} 个仅在 zhin.config.yml 中声明的 KOOK 账号，可一键导入数据库纳管。', drift.configOnly.length)}</span>
                <ContentStack direction="row" gap="tight" wrap>
                  {drift.configOnly.map((entry) => (
                    <ContentStack key={entry.id} direction="row" gap="tight" align="center">
                      <Badge variant="info">{entry.id}</Badge>
                      {drift.canImport && (
                        <>
                          <Button type="button" variant="outline" size="sm" disabled={mutationLocked} onClick={() => handleImportDrift(entry.id, false)}>
                            {t('导入')}
                          </Button>
                          <Button type="button" variant="soft" size="sm" disabled={mutationLocked} onClick={() => handleImportDrift(entry.id, true)}>
                            {t('导入并启动')}
                          </Button>
                        </>
                      )}
                    </ContentStack>
                  ))}
                </ContentStack>
              </ContentStack>
            </AlertDescription>
          </Alert>
        </Section>
      )}

      <Section
        title={t('账号列表')}
        description={t('查看各 KOOK 机器人在线态、传输模式、连通测试与快速会话入口。')}
      >
        {loading && !status ? (
          <LoadingBlock label={t('正在加载 KOOK 账号…')} lines={3} />
        ) : runtimeEndpoints.length > 0 ? (
          <Grid min="22rem">
            {runtimeEndpoints.map((rt) => {
              const configured = configuredMap.byInstance.get(rt.instanceId) ?? configuredMap.byId.get(rt.endpointId);
              const cfgValues = configured?.values ?? {};
              const summary = summaryMap.get(rt.canonicalId) ?? summaryMap.get(rt.endpointId);
              const state = summarizeStatus(summary, rt, t);
              const mode = cfgValues.connection === 'webhook' ? 'webhook' : 'websocket';
              const logLevel = cfgValues.logLevel || 'info';
              const prefix = cfgValues.commandPrefix;
              const prefixLabel = prefix === undefined ? t('全局默认') : prefix === '' ? t('已禁用前缀') : prefix;
              const duration = formatOnlineDuration(
                summary?.connectedAt,
                Boolean(summary?.connected && summary.status === 'online'),
                now,
                locale,
              );
              const testKey = rt.canonicalId || rt.endpointId;
              const testOutcome = testResults[testKey];
              const isBusyHere = Boolean(busyKey && busyKey.endsWith(`:${rt.instanceId}`)) || busyKey === `test:${testKey}`;

              return (
                <Card key={rt.instanceId}>
                  <CardHeader>
                    <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                      <ContentStack direction="row" gap="tight" align="center" wrap>
                        <CardTitle>{rt.endpointId}</CardTitle>
                        <StatusBadge status={state.badge}>{state.label}</StatusBadge>
                      </ContentStack>
                      <ContentStack direction="row" gap="tight" wrap>
                        <Badge variant={mode === 'webhook' ? 'info' : 'secondary'}>
                          {mode === 'webhook' ? 'Webhook' : 'WebSocket'}
                        </Badge>
                        <Badge variant="outline">{logLevel}</Badge>
                      </ContentStack>
                    </ContentStack>
                    {(duration || summary?.messageStats) && (
                      <CardDescription>
                        <ContentStack direction="row" gap="tight" wrap>
                          {duration && <span>{t('在线 {0}', duration)}</span>}
                          {summary?.messageStats && (
                            <span>↑ {summary.messageStats.sent} · ↓ {summary.messageStats.received}</span>
                          )}
                        </ContentStack>
                      </CardDescription>
                    )}
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="stack">
                      <KeyValueList
                        columns={2}
                        items={[
                          {
                            key: 'mode',
                            label: t('传输模式'),
                            value: mode === 'webhook' ? 'Webhook' : 'WebSocket',
                          },
                          {
                            key: 'prefix',
                            label: t('指令前缀'),
                            value: prefixLabel,
                            muted: prefix === undefined,
                          },
                          {
                            key: 'logLevel',
                            label: t('SDK 日志'),
                            value: logLevel,
                          },
                          ...(mode === 'webhook'
                            ? [{
                              key: 'webhookPath',
                              label: t('Webhook 路径'),
                              value: <CodeText className="break-all">{cfgValues.webhookPath || '/kook/webhook'}</CodeText>,
                            }]
                            : [{
                              key: 'ignore',
                              label: t('忽略策略'),
                              value: cfgValues.ignore || 'bot',
                            }]),
                        ]}
                      />

                      {testOutcome && (
                        <Alert variant={testOutcome.connected ? 'success' : 'destructive'}>
                          <AlertDescription>
                            <ContentStack direction="row" gap="tight" align="center" wrap>
                              <Activity className="size-4" />
                              <span>{testOutcome.connected ? t('连通通过') : t('连通异常')}</span>
                              {testOutcome.latencyMs !== undefined && (
                                <Badge variant="outline">{t('延迟 {0} ms', testOutcome.latencyMs)}</Badge>
                              )}
                              {testOutcome.message && <span>{testOutcome.message}</span>}
                            </ContentStack>
                          </AlertDescription>
                        </Alert>
                      )}

                      <Disclosure summary={t('更多参数与实例标识')}>
                        <KeyValueList
                          columns={1}
                          items={[
                            { key: 'instanceId', label: t('实例 ID'), value: <CodeText className="break-all">{rt.instanceId}</CodeText> },
                            { key: 'canonicalId', label: t('规范 ID'), value: <CodeText className="break-all">{rt.canonicalId}</CodeText> },
                            ...(cfgValues.timeout ? [{ key: 'timeout', label: t('请求超时'), value: `${cfgValues.timeout} ms` }] : []),
                            ...(cfgValues.max_retry ? [{ key: 'max_retry', label: t('最大重试'), value: cfgValues.max_retry }] : []),
                            ...(cfgValues['apiProxy.port'] ? [{ key: 'apiProxy', label: t('API 代理'), value: `127.0.0.1:${cfgValues['apiProxy.port']}` }] : []),
                            ...(cfgValues['streamProxy.port'] ? [{ key: 'streamProxy', label: t('Gateway 代理'), value: `127.0.0.1:${cfgValues['streamProxy.port']}` }] : []),
                          ]}
                        />
                      </Disclosure>
                    </ContentStack>
                  </CardContent>
                  <CardFooter>
                    <ContentStack direction="row" gap="tight" wrap align="center">
                      <Button asChild variant="outline" size="sm">
                        <a
                          href={kookScopeHref(rt.endpointId)}
                          onClick={(event) => navigateSpa(kookScopeHref(rt.endpointId), event)}
                        >
                          <MessageSquare className="size-4" />
                          {t('进入会话')}
                        </a>
                      </Button>

                      {runtime?.canUpdate && (
                        <Button
                          type="button"
                          variant="soft"
                          size="sm"
                          loading={busyKey === `${rt.desiredEnabled ? 'stop' : 'start'}:${rt.instanceId}`}
                          disabled={mutationLocked || rt.retiring}
                          onClick={() => handleToggleStartStop(rt)}
                        >
                          {rt.desiredEnabled ? <Square className="size-4" /> : <Play className="size-4" />}
                          {rt.desiredEnabled ? t('停止') : t('启动')}
                        </Button>
                      )}

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        loading={busyKey === `test:${testKey}`}
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleTestConnection(testKey)}
                      >
                        <Activity className="size-4" />
                        {t('测试连接')}
                      </Button>

                      {runtime?.canUpdate && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={mutationLocked || isBusyHere}
                          onClick={() => openEditDialog(rt)}
                        >
                          <Pencil className="size-4" />
                          {t('编辑')}
                        </Button>
                      )}

                      {status?.canRemove && (
                        <Button
                          type="button"
                          variant="destructive-outline"
                          size="sm"
                          disabled={mutationLocked || isBusyHere}
                          onClick={() => setDeleteTarget(rt)}
                        >
                          <Trash2 className="size-4" />
                          {t('删除')}
                        </Button>
                      )}
                    </ContentStack>
                  </CardFooter>
                </Card>
              );
            })}
          </Grid>
        ) : (status?.configured.length ?? 0) > 0 ? (
          <Grid min="22rem">
            {(status?.configured ?? []).map((entry) => {
              const mode = entry.values.connection === 'webhook' ? 'webhook' : 'websocket';
              const running = (status?.running ?? []).some((item) => item.id === entry.id);
              return (
                <Card key={entry.id}>
                  <CardHeader>
                    <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                      <CardTitle>{entry.id}</CardTitle>
                      <StatusBadge status={running ? 'ok' : 'neutral'}>{running ? t('在线') : t('已停止')}</StatusBadge>
                    </ContentStack>
                  </CardHeader>
                  <CardContent>
                    <KeyValueList
                      columns={2}
                      items={[
                        { key: 'mode', label: t('传输模式'), value: mode === 'webhook' ? 'Webhook' : 'WebSocket' },
                        { key: 'logLevel', label: t('SDK 日志'), value: entry.values.logLevel || 'info' },
                        { key: 'prefix', label: t('指令前缀'), value: entry.values.commandPrefix ?? t('全局默认') },
                      ]}
                    />
                  </CardContent>
                  <CardFooter>
                    <ContentStack direction="row" gap="tight" wrap>
                      <Button asChild variant="outline" size="sm">
                        <a href={kookScopeHref(entry.id)} onClick={(event) => navigateSpa(kookScopeHref(entry.id), event)}>
                          <MessageSquare className="size-4" />
                          {t('进入会话')}
                        </a>
                      </Button>
                      <Button type="button" variant="outline" size="sm" onClick={() => void handleTestConnection(entry.id)}>
                        <Activity className="size-4" />
                        {t('测试连接')}
                      </Button>
                    </ContentStack>
                  </CardFooter>
                </Card>
              );
            })}
          </Grid>
        ) : (
          <EmptyState
            icon={Gamepad2}
            title={t('尚未配置 KOOK 机器人')}
            description={t('先添加首个 KOOK Bot Token，即可启用 WebSocket 长连接或 Webhook 回调并直达会话。')}
            action={
              canAdd
                ? {
                  label: t('添加 KOOK 机器人'),
                  variant: 'soft',
                  icon: Plus,
                  disabled: mutationLocked,
                  onSelect: () => openAddDialog('websocket'),
                }
                : undefined
            }
          />
        )}

        {!canManage && status && (
          <p className="console-form-field-hint">{t('仅支持只读查看（当前环境未启用账号持久化仓库）。')}</p>
        )}
      </Section>

      <Dialog
        open={Boolean(editor)}
        onOpenChange={(open) => {
          if (!open && !busyKey) {
            setEditor(undefined);
            setEditorError(undefined);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editor?.mode === 'edit'
                ? (editorReplacing ? t('替换 KOOK 机器人') : t('编辑 KOOK 机器人'))
                : t('添加 KOOK 机器人')}
            </DialogTitle>
            <DialogDescription>
              {editor?.mode === 'edit'
                ? t('账号「{0}」详情', editor.originalId ?? editor.id)
                : t('填写 KOOK Bot Token 并选择 WebSocket 或 Webhook 连接模式。')}
            </DialogDescription>
          </DialogHeader>

          {editor && (
            <ContentStack gap="stack">
              {editorError && (
                <Alert variant="destructive">
                  <AlertDescription>{editorError}</AlertDescription>
                </Alert>
              )}

              <FormField
                label={t('账号 ID')}
                htmlFor="kook-field-id"
                required
                hint={editor.mode === 'edit' ? t('更换账号 ID 将创建新身份并停用原实例。') : t('用于在控制台区分多个 KOOK 机器人账号。')}
              >
                <Input
                  id="kook-field-id"
                  value={editor.id}
                  placeholder={t('例如 kook-main')}
                  disabled={Boolean(busyKey)}
                  onChange={(e) => setEditor((cur) => (cur ? { ...cur, id: e.target.value } : cur))}
                />
              </FormField>

              <FormField label={t('连接方式')}>
                <Segmented
                  aria-label={t('连接方式')}
                  value={editorConnection}
                  onValueChange={(val) => setEditor((cur) => (
                    cur ? { ...cur, values: { ...cur.values, connection: val } } : cur
                  ))}
                  options={[
                    { value: 'websocket', label: 'WebSocket' },
                    { value: 'webhook', label: 'Webhook' },
                  ]}
                />
              </FormField>

              <FormField
                label={t('Bot Token (机器人令牌)')}
                htmlFor="kook-field-token"
                required={editor.mode === 'add' || editorReplacing}
                hint={editor.mode === 'edit' && editor.originalValues.token === '••••••' ? t('已配置（留空保持不变）') : undefined}
              >
                <Input
                  id="kook-field-token"
                  type="password"
                  autoComplete="off"
                  value={editor.values.token ?? ''}
                  placeholder={editor.mode === 'edit' && editor.originalValues.token === '••••••' ? t('已配置（留空保持不变）') : t('1/MTIzNDU=/...')}
                  disabled={Boolean(busyKey)}
                  onChange={(e) => setEditor((cur) => (
                    cur ? { ...cur, values: { ...cur.values, token: e.target.value } } : cur
                  ))}
                />
              </FormField>

              {editorConnection === 'webhook' && (
                <Card>
                  <CardContent>
                    <ContentStack gap="stack">
                      <FormField label={t('Webhook 回调预览')}>
                        <ContentStack direction="row" gap="tight" align="center" wrap>
                          <CodeText className="break-all">{webhookEditorUrl}</CodeText>
                          <Button type="button" variant="outline" size="sm" onClick={() => copyText('editor-url', webhookEditorUrl)}>
                            {copiedKey === 'editor-url' ? <Check className="size-4" /> : <Copy className="size-4" />}
                            {copiedKey === 'editor-url' ? t('已复制') : t('复制回调地址')}
                          </Button>
                        </ContentStack>
                      </FormField>

                      <FormField label={t('Webhook 本地路径')} htmlFor="kook-field-webhookPath">
                        <Input
                          id="kook-field-webhookPath"
                          value={editor.values.webhookPath ?? '/kook/webhook'}
                          placeholder="/kook/webhook"
                          disabled={Boolean(busyKey)}
                          onChange={(e) => setEditor((cur) => (
                            cur ? { ...cur, values: { ...cur.values, webhookPath: e.target.value } } : cur
                          ))}
                        />
                      </FormField>

                      <FormField
                        label={t('Verify Token')}
                        htmlFor="kook-field-verify-token"
                        required
                        hint={t('使用加密随机生成器填充，建议保存后同步到 KOOK 开发者后台。')}
                      >
                        <ContentStack direction="row" gap="tight" align="center">
                          <Input
                            id="kook-field-verify-token"
                            type="password"
                            autoComplete="off"
                            value={editor.values.verify_token ?? ''}
                            placeholder={editor.originalValues.verify_token === '••••••' ? t('已配置（留空保持不变）') : 'Verify Token'}
                            disabled={Boolean(busyKey)}
                            onChange={(e) => setEditor((cur) => (
                              cur ? { ...cur, values: { ...cur.values, verify_token: e.target.value } } : cur
                            ))}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={Boolean(busyKey)}
                            onClick={() => {
                              const secret = generateCryptoSecret(20);
                              setEditor((cur) => (cur ? { ...cur, values: { ...cur.values, verify_token: secret } } : cur));
                            }}
                          >
                            <Sparkles className="size-4" />
                            {t('随机生成')}
                          </Button>
                        </ContentStack>
                      </FormField>

                      <FormField label={t('Encrypt Key')} htmlFor="kook-field-encrypt-key">
                        <ContentStack direction="row" gap="tight" align="center">
                          <Input
                            id="kook-field-encrypt-key"
                            type="password"
                            autoComplete="off"
                            value={editor.values.encrypt_key ?? ''}
                            placeholder={editor.originalValues.encrypt_key === '••••••' ? t('已配置（留空保持不变）') : 'Encrypt Key'}
                            disabled={Boolean(busyKey)}
                            onChange={(e) => setEditor((cur) => (
                              cur ? { ...cur, values: { ...cur.values, encrypt_key: e.target.value } } : cur
                            ))}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={Boolean(busyKey)}
                            onClick={() => {
                              const secret = generateCryptoSecret(16);
                              setEditor((cur) => (cur ? { ...cur, values: { ...cur.values, encrypt_key: secret } } : cur));
                            }}
                          >
                            <KeyRound className="size-4" />
                            {t('随机生成')}
                          </Button>
                        </ContentStack>
                      </FormField>
                    </ContentStack>
                  </CardContent>
                </Card>
              )}

              <Grid min="13rem">
                <FormField
                  label={t('指令前缀')}
                  htmlFor="kook-field-commandPrefix"
                  hint={t('仅用于该账号的指令触发前缀（如 # 或 !）；留空则沿用全局配置。')}
                >
                  <ContentStack gap="tight">
                    <Input
                      id="kook-field-commandPrefix"
                      value={editor.disablePrefix ? '' : (editor.values.commandPrefix ?? '')}
                      placeholder="# / !"
                      disabled={Boolean(busyKey) || editor.disablePrefix}
                      onChange={(e) => setEditor((cur) => (
                        cur ? { ...cur, values: { ...cur.values, commandPrefix: e.target.value } } : cur
                      ))}
                    />
                    <ContentStack direction="row" gap="tight" align="center">
                      <Checkbox
                        id="kook-disable-prefix"
                        checked={editor.disablePrefix}
                        disabled={Boolean(busyKey)}
                        onCheckedChange={(checked) => setEditor((cur) => (
                          cur ? { ...cur, disablePrefix: checked === true } : cur
                        ))}
                      />
                      <label htmlFor="kook-disable-prefix" className="console-form-field-hint cursor-pointer">
                        {t('禁用此账号的指令前缀（仅响应 @提及或私聊）')}
                      </label>
                    </ContentStack>
                  </ContentStack>
                </FormField>

                <FormField label={t('SDK 日志级别（8 档）')} htmlFor="kook-field-logLevel">
                  <SelectField
                    id="kook-field-logLevel"
                    value={editor.values.logLevel ?? 'info'}
                    disabled={Boolean(busyKey)}
                    onValueChange={(val) => setEditor((cur) => (
                      cur ? { ...cur, values: { ...cur.values, logLevel: val } } : cur
                    ))}
                    options={(() => {
                      const serverOpts = fieldLookup.get('logLevel')?.options;
                      if (serverOpts && serverOpts.length > 0) {
                        return serverOpts.map((opt) => ({
                          value: opt.value,
                          label: pickI18nText(locale, opt.label, opt.labelI18n) ?? opt.label,
                        }));
                      }
                      return KOOK_LOG_LEVEL_OPTIONS.map((opt) => ({
                        value: opt.value,
                        label: locale === 'en' ? opt.enLabel : opt.zhLabel,
                      }));
                    })()}
                  />
                </FormField>
              </Grid>

              <Disclosure summary={t('高级参数（重连、消息忽略与本地代理）')}>
                <Grid min="13rem">
                  <FormField label={t('消息忽略策略')} htmlFor="kook-field-ignore">
                    <SelectField
                      id="kook-field-ignore"
                      value={editor.values.ignore ?? 'bot'}
                      disabled={Boolean(busyKey)}
                      onValueChange={(val) => setEditor((cur) => (
                        cur ? { ...cur, values: { ...cur.values, ignore: val } } : cur
                      ))}
                      options={[
                        { value: 'bot', label: t('忽略所有机器人 (bot)') },
                        { value: 'self', label: t('仅忽略自身 (self)') },
                      ]}
                    />
                  </FormField>

                  <FormField label={t('请求超时 (ms)')} htmlFor="kook-field-timeout">
                    <Input
                      id="kook-field-timeout"
                      type="number"
                      value={editor.values.timeout ?? ''}
                      placeholder="10000"
                      disabled={Boolean(busyKey)}
                      onChange={(e) => setEditor((cur) => (
                        cur ? { ...cur, values: { ...cur.values, timeout: e.target.value } } : cur
                      ))}
                    />
                  </FormField>

                  <FormField label={t('最大重试次数')} htmlFor="kook-field-max-retry">
                    <Input
                      id="kook-field-max-retry"
                      type="number"
                      value={editor.values.max_retry ?? ''}
                      placeholder="3"
                      disabled={Boolean(busyKey)}
                      onChange={(e) => setEditor((cur) => (
                        cur ? { ...cur, values: { ...cur.values, max_retry: e.target.value } } : cur
                      ))}
                    />
                  </FormField>

                  <FormField label={t('SDK 数据目录')} htmlFor="kook-field-data-dir">
                    <Input
                      id="kook-field-data-dir"
                      value={editor.values.data_dir ?? ''}
                      placeholder="./data/kook"
                      disabled={Boolean(busyKey)}
                      onChange={(e) => setEditor((cur) => (
                        cur ? { ...cur, values: { ...cur.values, data_dir: e.target.value } } : cur
                      ))}
                    />
                  </FormField>

                  <FormField label={t('API 回环代理端口')} htmlFor="kook-field-api-proxy">
                    <Input
                      id="kook-field-api-proxy"
                      type="number"
                      value={editor.values['apiProxy.port'] ?? ''}
                      placeholder="7890"
                      disabled={Boolean(busyKey)}
                      onChange={(e) => setEditor((cur) => (
                        cur ? { ...cur, values: { ...cur.values, 'apiProxy.port': e.target.value } } : cur
                      ))}
                    />
                  </FormField>

                  <FormField label={t('Gateway 回环代理端口')} htmlFor="kook-field-stream-proxy">
                    <Input
                      id="kook-field-stream-proxy"
                      type="number"
                      value={editor.values['streamProxy.port'] ?? ''}
                      placeholder="7890"
                      disabled={Boolean(busyKey)}
                      onChange={(e) => setEditor((cur) => (
                        cur ? { ...cur, values: { ...cur.values, 'streamProxy.port': e.target.value } } : cur
                      ))}
                    />
                  </FormField>

                  <FormField label={t('Gateway TLS 主机名')} htmlFor="kook-field-stream-serverName" full>
                    <Input
                      id="kook-field-stream-serverName"
                      value={editor.values['streamProxy.serverName'] ?? ''}
                      placeholder="gateway.kookapp.cn"
                      disabled={Boolean(busyKey)}
                      onChange={(e) => setEditor((cur) => (
                        cur ? { ...cur, values: { ...cur.values, 'streamProxy.serverName': e.target.value } } : cur
                      ))}
                    />
                  </FormField>
                </Grid>
              </Disclosure>
            </ContentStack>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="soft"
              disabled={Boolean(busyKey)}
              onClick={() => {
                setEditor(undefined);
                setEditorError(undefined);
              }}
            >
              {t('取消')}
            </Button>
            {editor?.mode === 'add' ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  loading={busyKey === 'dialog:add'}
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleDialogSave(false)}
                >
                  {t('仅保存')}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  loading={busyKey === 'dialog:add-start'}
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleDialogSave(true)}
                >
                  {t('保存并启动')}
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="primary"
                loading={busyKey === 'dialog:update' || busyKey === 'dialog:replace'}
                disabled={Boolean(busyKey)}
                onClick={() => void handleDialogSave(false)}
              >
                {editorReplacing ? t('替换并保存') : t('保存修改')}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !busyKey) setDeleteTarget(undefined);
        }}
        title={t('确认删除账号')}
        description={deleteTarget ? t('确定删除 KOOK 账号「{0}」吗？该账号连接会被停止并从控制台清单移除。', deleteTarget.endpointId) : undefined}
        confirmLabel={t('确认删除')}
        cancelLabel={t('取消')}
        variant="destructive"
        onConfirm={async () => {
          if (!deleteTarget) return;
          const target = deleteTarget;
          await runMutation(`remove:${target.instanceId}`, 'remove', { instanceId: target.instanceId }, {
            onSuccess: () => {
              setDeleteTarget(undefined);
              setNotice({ tone: 'success', message: t('已删除账号「{0}」。', target.endpointId) });
            },
          });
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingMigration)}
        onOpenChange={(open) => {
          if (!open && !busyKey) setPendingMigration(undefined);
        }}
        title={t('确认迁移')}
        description={t('确认迁移以下账号并继续当前操作？原有账号身份与历史将保留。')}
        confirmLabel={t('确认迁移')}
        cancelLabel={t('取消')}
        onConfirm={async () => {
          await pendingMigration?.execute();
        }}
      >
        {pendingMigration && pendingMigration.ids.length > 0 && (
          <ContentStack direction="row" gap="tight" wrap>
            {pendingMigration.ids.map((id) => <Badge key={id} variant="outline">{id}</Badge>)}
          </ContentStack>
        )}
      </ConfirmDialog>
    </PageShell>
  );
}
