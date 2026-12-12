import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Bot,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  Radio,
  Server,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Wifi,
} from 'lucide-react';
import { useLocale } from '@zhin.js/client';
import {
  Alert,
  AlertDescription,
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CodeText,
  ConfirmDialog,
  ContentStack,
  Disclosure,
  EmptyState,
  FormField,
  Grid,
  Input,
  JsonBlock,
  LoadingBlock,
  RecordCard,
  RefreshControl,
  Section,
  Segmented,
  StatCard,
  StatGrid,
  StatusBadge,
  usePageChrome,
} from '@zhin.js/console-ui';
import { Onebot11AccountDialog } from './AccountDialog.js';
import { ONEBOT11_WORKBENCH_DICTIONARY } from './i18n.js';
import {
  WorkbenchRpcError,
  callConsoleRpc,
  callPluginRpc,
  copyTextSafe,
  generateSecureToken,
  navigateSpa,
  previewCallbackUrl,
  resolveAdapterPluginId,
  safeArray,
  safeRecord,
} from './rpc.js';
import type {
  AdapterConsoleStatusView,
  AdapterMutationResponse,
  ConfigDriftEntryView,
  ConfigDriftFieldView,
  ConfigUnverifiedView,
  ConfigWritebackResponse,
  ConfiguredEndpointView,
  ConnectionTestResult,
  EndpointConfigDriftView,
  Onebot11AccountCardModel,
  Onebot11AccountFormValues,
  Onebot11ConnectionMode,
  Onebot11EditorState,
  Onebot11WorkbenchProps,
  RuntimeEndpointView,
  WorkbenchNotice,
} from './types.js';
import type { ConsoleEndpointSummary } from '@zhin.js/console-protocol';

function normalizeMode(raw: unknown): Onebot11ConnectionMode {
  return raw === 'wss' ? 'wss' : 'ws';
}

function buildValuesPayload(form: Onebot11AccountFormValues, isPatch: boolean): Record<string, string> {
  const out: Record<string, string> = {
    connection: form.connection,
    commandPrefix: form.commandPrefix,
  };
  if (form.connection === 'ws') {
    out.url = form.url.trim();
    if (form.reconnect_interval.trim()) out.reconnect_interval = form.reconnect_interval.trim();
    if (form.heartbeat_interval.trim()) out.heartbeat_interval = form.heartbeat_interval.trim();
  } else {
    out.path = form.path.trim();
    if (form.heartbeat_interval.trim()) out.heartbeat_interval = form.heartbeat_interval.trim();
  }
  const token = form.access_token.trim();
  if (token && !(isPatch && token === '••••••')) {
    out.access_token = token;
  }
  return out;
}

export default function Onebot11Workbench(props: Onebot11WorkbenchProps = {}) {
  const { locale, t } = useLocale(ONEBOT11_WORKBENCH_DICTIONARY);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const [pluginId, setPluginId] = useState<string | undefined>();
  const [status, setStatus] = useState<AdapterConsoleStatusView | undefined>(
    props.initialStatus ? (props.initialStatus as AdapterConsoleStatusView) : undefined,
  );
  const [endpoints, setEndpoints] = useState<readonly ConsoleEndpointSummary[]>(
    Array.isArray(props.initialEndpoints)
      ? props.initialEndpoints
      : safeArray<ConsoleEndpointSummary>((props.initialEndpoints as { endpoints?: unknown } | null)?.endpoints),
  );
  const [drift, setDrift] = useState<EndpointConfigDriftView | undefined>(
    props.initialDrift ? (props.initialDrift as EndpointConfigDriftView) : undefined,
  );
  const [loading, setLoading] = useState(props.initialStatus === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<WorkbenchNotice | undefined>();
  const [loadError, setLoadError] = useState<string | undefined>();
  const [testResults, setTestResults] = useState<Record<string, ConnectionTestResult>>({});

  const [previewMode, setPreviewMode] = useState<Onebot11ConnectionMode>('wss');
  const [previewPath, setPreviewPath] = useState('/onebot/v11/ws');
  const [generatedToken, setGeneratedToken] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editorState, setEditorState] = useState<Onebot11EditorState | undefined>();
  const [dialogError, setDialogError] = useState<string | undefined>();
  const [removeTarget, setRemoveTarget] = useState<Onebot11AccountCardModel | undefined>();
  const [migrationPrompt, setMigrationPrompt] = useState<{
    readonly ids: readonly string[];
    readonly retry: () => Promise<void>;
  } | undefined>();

  const loadAll = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      const resolvedId = pluginId ?? (await resolveAdapterPluginId());
      if (!aliveRef.current) return;
      if (resolvedId) setPluginId(resolvedId);

      const [nextStatus, nextEndpointList, nextDrift] = await Promise.all([
        resolvedId ? callPluginRpc<AdapterConsoleStatusView>(resolvedId, 'status') : Promise.resolve(undefined),
        callConsoleRpc<{ endpoints?: readonly ConsoleEndpointSummary[] }>('endpoint.list').catch(() => undefined),
        resolvedId ? callPluginRpc<EndpointConfigDriftView>(resolvedId, 'endpoint-drift').catch(() => undefined) : Promise.resolve(undefined),
      ]);
      if (!aliveRef.current) return;

      if (nextStatus && typeof nextStatus === 'object') setStatus(nextStatus);
      if (nextEndpointList) setEndpoints(safeArray<ConsoleEndpointSummary>(nextEndpointList.endpoints));
      if (nextDrift && typeof nextDrift === 'object') setDrift(nextDrift);
      setLoadError(undefined);
      setUpdatedAt(Date.now());
    } catch (error) {
      if (!aliveRef.current) return;
      setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      if (aliveRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [pluginId]);

  useEffect(() => {
    if (props.initialStatus !== undefined) {
      setStatus(props.initialStatus ? (props.initialStatus as AdapterConsoleStatusView) : undefined);
      setLoading(false);
      return;
    }
    void loadAll(false);
  }, [props.initialStatus, props.refreshKey, loadAll]);

  const safeStatus = safeRecord<AdapterConsoleStatusView>(status);
  const runtime = safeStatus.runtime;
  const runtimeEndpoints = safeArray<RuntimeEndpointView>(runtime?.endpoints).filter(
    (item) => item && !item.removed,
  );
  const configuredEntries = safeArray<ConfiguredEndpointView>(safeStatus.configured);
  const safeEndpoints = safeArray<ConsoleEndpointSummary>(endpoints);
  const docsUrl = typeof safeStatus.docsUrl === 'string' && safeStatus.docsUrl
    ? safeStatus.docsUrl
    : 'https://zhin.js.org/adapters/onebot11';

  const accountCards: readonly Onebot11AccountCardModel[] = useMemo(() => {
    if (runtimeEndpoints.length > 0) {
      return runtimeEndpoints.map((ep) => {
        const cfg = configuredEntries.find((c) => c.instanceId === ep.instanceId || c.id === ep.endpointId);
        const vals = safeRecord<Record<string, string>>(cfg?.values) as Record<string, string>;
        const summary = safeEndpoints.find((s) => s.endpoint?.id === ep.canonicalId || s.name === ep.endpointId);
        const mode = normalizeMode(vals.connection ?? (vals.path && !vals.url ? 'wss' : 'ws'));
        return {
          key: `${ep.instanceId}:${ep.epoch}`,
          id: ep.endpointId,
          instanceId: ep.instanceId,
          canonicalId: ep.canonicalId,
          mode,
          values: vals,
          desiredEnabled: Boolean(ep.desiredEnabled),
          started: Boolean(ep.started),
          retiring: Boolean(ep.retiring),
          online: Boolean(summary?.connected && summary?.status === 'online'),
          startPhase: ep.startPhase,
          startAttempt: Number(ep.startAttempt ?? 0),
          nextRetryAt: ep.nextRetryAt,
          failureMessage: summary?.lastError?.message ?? ep.startFailure?.message,
          transportLabel: summary?.transportLabel,
          execution: ep.execution,
          summary,
          canEdit: Boolean(!ep.retiring && runtime?.canManage && (runtime.canUpdate || runtime.canReplace)),
          canRemove: Boolean(!ep.retiring && runtime?.canManage && safeStatus.canRemove),
          canTest: Boolean(!ep.retiring && ep.started && ep.canonicalId),
          scopeUrl: `/scope/onebot11/${encodeURIComponent(ep.endpointId)}`,
        };
      });
    }

    return configuredEntries.map((cfg) => {
      const vals = safeRecord<Record<string, string>>(cfg.values) as Record<string, string>;
      const summary = safeEndpoints.find(
        (s) => s.adapter === 'onebot11' && (s.name === cfg.id || s.endpoint?.id?.endsWith(`:${cfg.id}`)),
      );
      const mode = normalizeMode(vals.connection ?? (vals.path && !vals.url ? 'wss' : 'ws'));
      const isRunning = safeArray<{ id: string }>(safeStatus.running).some((r) => r.id === cfg.id);
      return {
        key: cfg.instanceId ?? cfg.id,
        id: cfg.id,
        instanceId: cfg.instanceId,
        canonicalId: summary?.endpoint?.id,
        mode,
        values: vals,
        desiredEnabled: isRunning || Boolean(summary?.connected),
        started: isRunning || Boolean(summary?.connected),
        retiring: false,
        online: Boolean(summary?.connected && summary?.status === 'online'),
        startAttempt: Number(summary?.startAttempt ?? 0),
        nextRetryAt: summary?.nextRetryAt,
        failureMessage: summary?.lastError?.message,
        transportLabel: summary?.transportLabel,
        summary,
        canEdit: false,
        canRemove: false,
        canTest: Boolean(summary?.endpoint?.id && (isRunning || summary?.connected)),
        scopeUrl: `/scope/onebot11/${encodeURIComponent(cfg.id)}`,
      };
    });
  }, [runtimeEndpoints, configuredEntries, safeEndpoints, runtime, safeStatus.canRemove, safeStatus.running]);

  const onlineCount = accountCards.filter((c) => c.online).length;
  const issueCount = accountCards.filter(
    (c) => Boolean(c.failureMessage) || c.startPhase === 'failed' || c.startPhase === 'retrying',
  ).length;

  const driftEntries = safeArray<ConfigDriftEntryView>(drift?.entries);
  const driftUnverified = safeArray<ConfigUnverifiedView>(drift?.unverified);
  const writebackIds = useMemo(
    () =>
      driftEntries
        .filter((e) => e.kind === 'snapshot_only' || e.kind === 'changed')
        .map((e) => e.id),
    [driftEntries],
  );

  const openAddDialog = useCallback((initialMode: Onebot11ConnectionMode = 'ws') => {
    const idx = accountCards.length + 1;
    setDialogError(undefined);
    setEditorState({
      mode: 'add',
      originalId: '',
      generation: runtime?.generation ?? 0,
      revision: runtime?.revision ?? null,
      hadToken: false,
      initialValues: {
        id: accountCards.length === 0 ? 'ob11-main' : `ob11-${idx}`,
        connection: initialMode,
        url: 'ws://127.0.0.1:3001',
        path: previewPath || '/onebot/v11/ws',
        access_token: generatedToken || '',
        reconnect_interval: '5000',
        heartbeat_interval: '30000',
        commandPrefix: '',
      },
    });
    setDialogOpen(true);
  }, [accountCards.length, runtime?.generation, runtime?.revision, previewPath, generatedToken]);

  const openEditDialog = useCallback((card: Onebot11AccountCardModel) => {
    const vals = card.values;
    setDialogError(undefined);
    setEditorState({
      mode: 'edit',
      instanceId: card.instanceId,
      originalId: card.id,
      generation: runtime?.generation ?? 0,
      revision: runtime?.revision ?? null,
      hadToken: Boolean(vals.access_token),
      initialValues: {
        id: card.id,
        connection: card.mode,
        url: vals.url || 'ws://127.0.0.1:3001',
        path: vals.path || '/onebot/v11/ws',
        access_token: vals.access_token ?? '',
        reconnect_interval: vals.reconnect_interval || '5000',
        heartbeat_interval: vals.heartbeat_interval || '30000',
        commandPrefix: vals.commandPrefix ?? '',
      },
    });
    setDialogOpen(true);
  }, [runtime?.generation, runtime?.revision]);

  const describeRpcError = useCallback((error: unknown): string => {
    if (error instanceof WorkbenchRpcError) {
      if (error.code === 'conflict') return t('账号清单版本已变化，已自动刷新，请核对后再试');
      if (error.code === 'forbidden') return t('没有权限执行该账号操作');
      if (error.code === 'commit_unknown') return t('提交结果未知，请先刷新确认状态，切勿重复创建');
      return error.message;
    }
    return error instanceof Error ? error.message : String(error);
  }, [t]);

  const executeMutation = useCallback(async (
    action: 'add' | 'update' | 'replace' | 'start' | 'stop' | 'remove' | 'import',
    payload: Record<string, unknown>,
    base: { readonly generation: number; readonly revision: number | null },
    confirmMigration = false,
  ): Promise<AdapterMutationResponse | null> => {
    if (!pluginId) return null;
    const result = await callPluginRpc<AdapterMutationResponse>(pluginId, `endpoint-${action}`, {
      ...payload,
      expectedGeneration: base.generation,
      expectedRevision: base.revision,
      ...(confirmMigration ? { confirmMigration: true } : {}),
    });
    setMigrationPrompt(undefined);
    return result;
  }, [pluginId]);

  const handleDialogSubmit = useCallback(async (
    form: Onebot11AccountFormValues,
    startAfterAdd: boolean,
  ) => {
    if (!pluginId || !runtime?.canManage || !editorState) {
      setDialogError(t('当前运行目录未启用持久化管理'));
      return;
    }
    const base = { generation: editorState.generation, revision: editorState.revision };
    const runSubmit = async (confirmed: boolean) => {
      setBusyKey('dialog');
      setDialogError(undefined);
      try {
        if (editorState.mode === 'add') {
          const addRes = await executeMutation(
            'add',
            { id: form.id, values: buildValuesPayload(form, false) },
            base,
            confirmed,
          );
          if (startAfterAdd && addRes?.runtime) {
            const created = safeArray<RuntimeEndpointView>(addRes.runtime.endpoints).find(
              (ep) => ep.endpointId === form.id && !ep.removed && !ep.retiring,
            );
            if (created) {
              await executeMutation(
                'start',
                { instanceId: created.instanceId },
                { generation: addRes.runtime.generation, revision: addRes.runtime.revision },
                false,
              );
            }
          }
          setNotice({ kind: 'ok', message: addRes?.message ?? t('操作成功') });
        } else {
          const isReplace = form.id !== editorState.originalId;
          const action = isReplace ? 'replace' : 'update';
          const res = await executeMutation(
            action,
            {
              instanceId: editorState.instanceId,
              ...(isReplace ? { id: form.id } : {}),
              values: buildValuesPayload(form, !isReplace),
            },
            base,
            confirmed,
          );
          setNotice({ kind: 'ok', message: res?.message ?? t('操作成功') });
        }
        setDialogOpen(false);
        await loadAll(false);
      } catch (err) {
        if (err instanceof WorkbenchRpcError && err.code === 'conflict') {
          await loadAll(false);
        }
        setDialogError(describeRpcError(err));
      } finally {
        if (aliveRef.current) setBusyKey(null);
      }
    };

    if (runtime.needsMigration && runtime.canMigrate) {
      setDialogOpen(false);
      setMigrationPrompt({
        ids: configuredEntries.map((c) => c.id),
        retry: () => runSubmit(true),
      });
      return;
    }
    await runSubmit(false);
  }, [pluginId, runtime, editorState, t, executeMutation, loadAll, describeRpcError, configuredEntries]);

  const handleCardMutation = useCallback(async (
    action: 'start' | 'stop' | 'remove',
    card: Onebot11AccountCardModel,
  ) => {
    if (!pluginId || !runtime?.canManage || !card.instanceId) return;
    const base = { generation: runtime.generation, revision: runtime.revision };
    const runOp = async (confirmed: boolean) => {
      setBusyKey(`${action}:${card.key}`);
      try {
        const res = await executeMutation(action, { instanceId: card.instanceId }, base, confirmed);
        setNotice({ kind: 'ok', message: res?.message ?? t('操作成功') });
        await loadAll(false);
      } catch (err) {
        if (err instanceof WorkbenchRpcError && err.code === 'conflict') {
          await loadAll(false);
        }
        setNotice({ kind: 'error', message: describeRpcError(err) });
        if (action === 'remove') throw err;
      } finally {
        if (aliveRef.current) setBusyKey(null);
      }
    };

    if (runtime.needsMigration && runtime.canMigrate) {
      setMigrationPrompt({
        ids: configuredEntries.map((c) => c.id),
        retry: () => runOp(true),
      });
      return;
    }
    await runOp(false);
  }, [pluginId, runtime, executeMutation, t, loadAll, describeRpcError, configuredEntries]);

  const handleTestConnection = useCallback(async (card: Onebot11AccountCardModel) => {
    const endpointKey = card.canonicalId;
    if (!endpointKey) return;
    setBusyKey(`test:${card.key}`);
    try {
      const result = await callConsoleRpc<ConnectionTestResult>('endpoint.test', {
        adapter: 'onebot11',
        endpointKey,
      });
      if (!aliveRef.current) return;
      setTestResults((prev) => ({ ...prev, [card.key]: result }));
      const msg = result.connected
        ? result.latencyMs !== undefined
          ? t('测试通过（{0} ms）', result.latencyMs)
          : t('测试通过：{0}', result.message ?? t('运行中'))
        : t('测试未通过：{0}', result.message ?? t('离线'));
      setNotice({ kind: result.connected ? 'ok' : 'error', message: msg });
      await loadAll(false);
    } catch (err) {
      setNotice({ kind: 'error', message: describeRpcError(err) });
    } finally {
      if (aliveRef.current) setBusyKey(null);
    }
  }, [t, loadAll, describeRpcError]);

  const handleImport = useCallback(async (id: string, start: boolean) => {
    if (!pluginId || !runtime?.canManage) return;
    const base = { generation: runtime.generation, revision: runtime.revision };
    setBusyKey(`import:${id}`);
    try {
      const res = await executeMutation('import', { id, start }, base, runtime.needsMigration);
      setNotice({ kind: 'ok', message: res?.message ?? t('操作成功') });
      await loadAll(false);
    } catch (err) {
      setNotice({ kind: 'error', message: describeRpcError(err) });
    } finally {
      if (aliveRef.current) setBusyKey(null);
    }
  }, [pluginId, runtime, executeMutation, t, loadAll, describeRpcError]);

  const handleWriteback = useCallback(async (ids: readonly string[]) => {
    if (!pluginId || ids.length === 0) return;
    setBusyKey('writeback');
    try {
      const res = await callPluginRpc<ConfigWritebackResponse>(pluginId, 'endpoint-writeback', {
        ids,
        ...(runtime ? { expectedGeneration: runtime.generation } : {}),
      });
      setNotice({ kind: 'ok', message: res.message ?? t('操作成功') });
      await loadAll(false);
    } catch (err) {
      setNotice({ kind: 'error', message: describeRpcError(err) });
    } finally {
      if (aliveRef.current) setBusyKey(null);
    }
  }, [pluginId, runtime, t, loadAll, describeRpcError]);

  const handleCopyValue = useCallback(async (key: string, text: string) => {
    if (await copyTextSafe(text)) {
      setCopiedId(key);
      setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1500);
    }
  }, []);

  const handleQuickGenerateToken = useCallback(() => {
    try {
      setGeneratedToken(generateSecureToken(24));
    } catch {
      setNotice({ kind: 'error', message: t('当前浏览环境不支持加密随机数生成（crypto.getRandomValues）') });
    }
  }, [t]);

  const headerActions = useMemo(() => (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="primary"
        size="sm"
        disabled={!runtime?.canManage}
        onClick={() => openAddDialog('ws')}
      >
        <Plus aria-hidden="true" />
        {t('添加账号')}
      </Button>
      <Button asChild variant="outline" size="sm">
        <a href={docsUrl} target="_blank" rel="noopener noreferrer">
          <ExternalLink aria-hidden="true" />
          {t('官方文档')}
        </a>
      </Button>
    </div>
  ), [runtime?.canManage, openAddDialog, docsUrl, t]);

  const refreshConfig = useMemo(() => ({
    onRefresh: () => loadAll(true),
    updatedAt,
    refreshing,
  }), [loadAll, updatedAt, refreshing]);

  const hasChrome = usePageChrome({
    title: t('OneBot 11'),
    description: t('管理 OneBot v11 正向 WebSocket 与反向 WS（LLOneBot / Lagrange / Shamrock）连接。'),
    actions: headerActions,
    refresh: refreshConfig,
  });

  const liveWssPreview = useMemo(() => previewCallbackUrl(previewPath), [previewPath]);

  const dualSnippet = useMemo(() => {
    const tokenVal = generatedToken || 'your-access-token';
    if (previewMode === 'wss') {
      return {
        universal: liveWssPreview,
        accessToken: tokenVal,
        headers: { Authorization: `Bearer ${tokenVal}` },
      };
    }
    return {
      wsServer: 'ws://127.0.0.1:3001',
      accessToken: tokenVal,
      queryExample: `ws://127.0.0.1:3001?access_token=${tokenVal}`,
    };
  }, [previewMode, liveWssPreview, generatedToken]);

  return (
    <div className="zhin-onebot11-wb console-cq">
      <ContentStack gap="section">
        {!hasChrome ? (
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-3 min-w-0">
                <Bot aria-hidden="true" className="size-5 shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium text-body">{t('OneBot 11')}</div>
                  <div className="text-label text-muted-foreground">
                    {t('管理 OneBot v11 正向 WebSocket 与反向 WS（LLOneBot / Lagrange / Shamrock）连接。')}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <RefreshControl {...refreshConfig} />
                {headerActions}
              </div>
            </CardContent>
          </Card>
        ) : null}

        {loadError ? (
          <Alert variant="destructive">
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        ) : null}

        {notice ? (
          <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'}>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>{notice.message}</span>
              <Button type="button" variant="white" size="sm" onClick={() => setNotice(undefined)}>
                {t('关闭提示')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {migrationPrompt ? (
          <Banner
            tone="warn"
            action={(
              <div className="flex items-center gap-2">
                <Button type="button" variant="white" size="sm" onClick={() => setMigrationPrompt(undefined)}>
                  {t('取消')}
                </Button>
                <Button type="button" variant="primary" size="sm" onClick={() => void migrationPrompt.retry()}>
                  {t('立即确认迁移')}
                </Button>
              </div>
            )}
          >
            {t('迁移清单：{0}', migrationPrompt.ids.join(', ') || 'default')}
          </Banner>
        ) : runtime?.needsMigration ? (
          <Alert variant="warning">
            <AlertDescription>
              <strong>{t('首次配置迁移')}</strong>
              <span> · </span>
              <span>{t('当前清单由 YAML 文件引导，保存修改后将移交运行目录持久化管理。')}</span>
            </AlertDescription>
          </Alert>
        ) : null}

        <StatGrid label={t('OneBot 11')}>
          <StatCard
            icon={Bot}
            label={t('总账号数')}
            value={accountCards.length}
            sub={t('已配置的 OneBot 11 实例')}
          />
          <StatCard
            icon={Wifi}
            label={t('在线连接')}
            value={onlineCount}
            sub={t('握手成功的实时通道')}
          />
          <StatCard
            icon={Activity}
            label={t('异常关注')}
            value={issueCount}
            tone="warning"
            sub={t('重连或启动失败数量')}
          />
          <StatCard
            icon={ShieldCheck}
            label={t('目录代次')}
            value={runtime ? `g${runtime.generation} · r${runtime.revision ?? 0}` : '—'}
            sub={runtime ? t('持久化快照管理') : t('YAML 配置引导')}
          />
        </StatGrid>

        {(driftEntries.length > 0 || driftUnverified.length > 0) ? (
          <Section
            title={t('配置与目录差异')}
            description={t('配置文件与数据库快照存在差异条目，可直接导入目录或写回 YAML。')}
            actions={
              drift?.canWriteback && writebackIds.length > 0 ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={busyKey === 'writeback'}
                  onClick={() => void handleWriteback(writebackIds)}
                >
                  {t('写回配置')}
                </Button>
              ) : null
            }
          >
            <ContentStack gap="tight">
              {driftEntries.map((entry) => (
                <Card key={`${entry.kind}:${entry.id}`}>
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <CodeText>{entry.id}</CodeText>
                      <Badge variant={entry.kind === 'changed' ? 'warning' : 'secondary'}>
                        {entry.kind === 'config_only'
                          ? t('仅存在于配置文件')
                          : entry.origin === 'console'
                            ? t('控制台新增（未写回）')
                            : entry.kind === 'snapshot_only'
                              ? t('仅存在于运行目录')
                              : t('字段配置存在差异')}
                      </Badge>
                      {safeArray<ConfigDriftFieldView>(entry.fields).map((f) => (
                        <Badge key={f.path} variant="outline">{f.path}</Badge>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {entry.kind === 'config_only' && drift?.canImport ? (
                        <>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            loading={busyKey === `import:${entry.id}`}
                            onClick={() => void handleImport(entry.id, false)}
                          >
                            {t('导入目录')}
                          </Button>
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            loading={busyKey === `import:${entry.id}`}
                            onClick={() => void handleImport(entry.id, true)}
                          >
                            {t('导入并启用')}
                          </Button>
                        </>
                      ) : null}
                      {entry.kind !== 'config_only' && drift?.canWriteback ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          loading={busyKey === 'writeback'}
                          onClick={() => void handleWriteback([entry.id])}
                        >
                          {t('写回配置')}
                        </Button>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              ))}
              {driftUnverified.length > 0 ? (
                <Alert>
                  <AlertDescription>
                    {t(
                      '含环境引用未校验：{0}',
                      driftUnverified.map((u) => `${u.id} (${safeArray<string>(u.paths).join(', ')})`).join('; '),
                    )}
                  </AlertDescription>
                </Alert>
              ) : null}
            </ContentStack>
          </Section>
        ) : null}

        <Section
          title={t('双模式接入与回调预览')}
          description={t('兼容正向 WS 与反向 WS（/onebot/v11/ws），实时生成协议端回调地址与鉴权令牌。')}
          actions={
            <Segmented<Onebot11ConnectionMode>
              aria-label={t('连接模式')}
              value={previewMode}
              onValueChange={setPreviewMode}
              options={[
                { value: 'ws', label: t('正向 WebSocket') },
                { value: 'wss', label: t('反向 WebSocket') },
              ]}
            />
          }
        >
          <Card>
            <CardContent className="p-4">
              <ContentStack gap="stack">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-body">
                    {previewMode === 'wss' ? (
                      <ArrowLeftRight aria-hidden="true" className="size-4 shrink-0" />
                    ) : (
                      <Server aria-hidden="true" className="size-4 shrink-0" />
                    )}
                    <span>
                      {previewMode === 'wss'
                        ? t('反向连接指引：在 LLOneBot / Lagrange / go-cqhttp 填入下方 WS URL 主动回连。')
                        : t('正向连接指引：Zhin 作为客户端连接协议端监听的 WS 服务（默认 ws://127.0.0.1:3001）。')}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!runtime?.canManage}
                    onClick={() => openAddDialog(previewMode)}
                  >
                    <Plus aria-hidden="true" />
                    {t('用此模式新建')}
                  </Button>
                </div>

                {previewMode === 'wss' ? (
                  <Grid min="16rem">
                    <FormField label={t('反向 WS 挂载路径')}>
                      <Input
                        value={previewPath}
                        onChange={(e) => setPreviewPath(e.target.value)}
                        placeholder="/onebot/v11/ws"
                      />
                    </FormField>
                    <FormField label={t('反向 WS 回调地址预览')}>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="min-w-0 flex-1 bg-sunken rounded-card p-3 break-all">
                          <CodeText>{liveWssPreview}</CodeText>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void handleCopyValue('preview-cb', liveWssPreview)}
                        >
                          {copiedId === 'preview-cb' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                          {copiedId === 'preview-cb' ? t('已复制') : t('复制回调地址')}
                        </Button>
                      </div>
                    </FormField>
                  </Grid>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-3 bg-sunken rounded-card p-3">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <KeyRound aria-hidden="true" className="size-4 shrink-0" />
                    <span className="text-label font-medium">
                      {t('鉴权模式：支持 Header Bearer Token 与 ?access_token= 参数')}
                    </span>
                    {generatedToken ? <CodeText>{generatedToken}</CodeText> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="white" size="sm" onClick={handleQuickGenerateToken}>
                      <Sparkles aria-hidden="true" />
                      {t('生成 Access Token')}
                    </Button>
                    {generatedToken ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleCopyValue('preview-token', generatedToken)}
                      >
                        {copiedId === 'preview-token' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                        {copiedId === 'preview-token' ? t('已复制') : t('复制令牌')}
                      </Button>
                    ) : null}
                  </div>
                </div>

                <Disclosure summary={t('查看双模式客户端参考片段')}>
                  <JsonBlock value={dualSnippet} />
                </Disclosure>
              </ContentStack>
            </CardContent>
          </Card>
        </Section>

        <Section
          title={t('账号管理清单')}
          description={t('查看实时心跳参数、手动触发探活测试或进入独立会话。')}
        >
          {loading ? (
            <LoadingBlock label={t('加载中…')} lines={3} />
          ) : accountCards.length === 0 ? (
            <EmptyState
              illustration="generic"
              title={t('尚未配置 OneBot 11 账号')}
              description={t('请选择上方接入模式并创建第一个账号，支持多协议端同实例并存。')}
              action={{
                label: t('添加账号'),
                variant: 'primary',
                icon: Plus,
                disabled: !runtime?.canManage,
                onSelect: () => openAddDialog(previewMode),
              }}
            />
          ) : (
            <Grid min="20rem">
              {accountCards.map((card) => {
                const probe = testResults[card.key];
                const tone = card.retiring
                  ? 'warn'
                  : card.online
                    ? 'ok'
                    : card.startPhase === 'retrying'
                      ? 'progress'
                      : card.startPhase === 'failed' || card.failureMessage
                        ? 'danger'
                        : card.desiredEnabled
                          ? 'warn'
                          : 'neutral';
                const statusWord = card.retiring
                  ? t('正在下线')
                  : card.online
                    ? t('运行中')
                    : card.startPhase === 'retrying'
                      ? t('重连中')
                      : card.startPhase === 'failed'
                        ? t('启动失败')
                        : card.desiredEnabled
                          ? t('离线')
                          : t('已停止');

                const targetDisplay =
                  card.mode === 'wss'
                    ? previewCallbackUrl(card.values.path || '/onebot/v11/ws')
                    : card.values.url || 'ws://127.0.0.1:3001';

                const timingText =
                  card.mode === 'wss'
                    ? `${card.values.heartbeat_interval || '30000'} ms`
                    : `${card.values.heartbeat_interval || '30000'} / ${card.values.reconnect_interval || '5000'} ms`;

                const diagText = probe
                  ? probe.connected
                    ? probe.latencyMs !== undefined
                      ? `${probe.latencyMs} ms`
                      : probe.message ?? t('运行中')
                    : probe.message ?? t('离线')
                  : card.failureMessage
                    ? card.failureMessage
                    : card.startPhase === 'retrying' && card.startAttempt > 0
                      ? t('重试第 {0} 次', card.startAttempt)
                      : card.transportLabel || t('未知状态');

                const prefixDisplay = card.values.commandPrefix?.trim()
                  ? card.values.commandPrefix
                  : t('默认（无前缀）');

                return (
                  <RecordCard
                    key={card.key}
                    title={(
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <StatusBadge status={tone}>{statusWord}</StatusBadge>
                        <strong className="text-body">{card.id}</strong>
                        <Badge variant="secondary">
                          {card.mode === 'wss' ? t('反向 WebSocket') : t('正向 WebSocket')}
                        </Badge>
                      </div>
                    )}
                    fields={[
                      { key: 'target', label: t('连接目标'), value: <CodeText>{targetDisplay}</CodeText> },
                      {
                        key: 'token',
                        label: t('访问令牌'),
                        value: card.values.access_token ? t('已配置') : t('未配置'),
                      },
                      { key: 'timing', label: t('心跳与重连'), value: timingText },
                      { key: 'prefix', label: t('命令前缀'), value: prefixDisplay },
                      { key: 'diag', label: t('诊断信息'), value: diagText },
                    ]}
                    actions={(
                      <>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={!card.canTest || busyKey !== null}
                          loading={busyKey === `test:${card.key}`}
                          onClick={() => void handleTestConnection(card)}
                        >
                          <Radio aria-hidden="true" />
                          {t('测试连接')}
                        </Button>

                        {card.instanceId && runtime?.canManage ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={card.retiring || busyKey !== null}
                            loading={busyKey === `start:${card.key}` || busyKey === `stop:${card.key}`}
                            onClick={() => void handleCardMutation(card.desiredEnabled ? 'stop' : 'start', card)}
                          >
                            {card.desiredEnabled ? <Square aria-hidden="true" /> : <Play aria-hidden="true" />}
                            {card.desiredEnabled ? t('停止') : t('启动')}
                          </Button>
                        ) : null}

                        <Button asChild variant="outline" size="sm">
                          <a
                            href={card.scopeUrl}
                            onClick={(e) => {
                              e.preventDefault();
                              navigateSpa(card.scopeUrl);
                            }}
                          >
                            <MessageSquare aria-hidden="true" />
                            {t('进入对话')}
                          </a>
                        </Button>

                        {card.canEdit ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busyKey !== null}
                            onClick={() => openEditDialog(card)}
                          >
                            <Pencil aria-hidden="true" />
                            {t('编辑配置')}
                          </Button>
                        ) : null}

                        {card.canRemove ? (
                          <Button
                            type="button"
                            variant="destructive-outline"
                            size="sm"
                            disabled={busyKey !== null}
                            onClick={() => setRemoveTarget(card)}
                          >
                            <Trash2 aria-hidden="true" />
                            {t('删除')}
                          </Button>
                        ) : null}
                      </>
                    )}
                  />
                );
              })}
            </Grid>
          )}
        </Section>
      </ContentStack>

      <Onebot11AccountDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setDialogError(undefined);
        }}
        editor={editorState}
        idPattern={safeStatus.idPattern}
        idHint={locale === 'en' ? safeStatus.idHintI18n?.en ?? safeStatus.idHint : safeStatus.idHint}
        busy={busyKey === 'dialog'}
        submitError={dialogError}
        t={t}
        onSubmit={handleDialogSubmit}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(undefined);
        }}
        variant="destructive"
        title={t('确认删除账号')}
        description={removeTarget ? t('即将删除 OneBot 11 账号「{0}」，连接会立即停止且配置无法恢复。', removeTarget.id) : ''}
        confirmText={removeTarget?.id}
        confirmLabel={t('删除')}
        cancelLabel={t('取消')}
        onConfirm={async () => {
          if (removeTarget) {
            await handleCardMutation('remove', removeTarget);
            setRemoveTarget(undefined);
          }
        }}
      />
    </div>
  );
}
