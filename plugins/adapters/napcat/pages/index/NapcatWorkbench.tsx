import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Cat,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Webhook,
} from 'lucide-react';
import { translate, useLocale } from '@zhin.js/client';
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
  CardHeader,
  CardTitle,
  CodeText,
  ConfirmDialog,
  ContentStack,
  Disclosure,
  EmptyState,
  FormField,
  Grid,
  Input,
  JsonBlock,
  KeyValueList,
  LoadingBlock,
  MasterDetailWorkbench,
  PipelineFlow,
  Segmented,
  StatusBadge,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  WorkbenchHero,
  type KeyValueItem,
  type PipelineStep,
  type PipelineStepStatus,
  type WorkbenchHeroStatus,
  type WorkbenchStatusTone,
} from '@zhin.js/console-ui';
import { NapcatAccountDialog } from './AccountDialog.js';
import { NAPCAT_WORKBENCH_DICTIONARY } from './i18n.js';
import {
  WorkbenchRpcError,
  buildScopeChatHref,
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
  NapcatAccountCardModel,
  NapcatAccountFormValues,
  NapcatConnectionMode,
  NapcatEditorState,
  NapcatWorkbenchProps,
  RuntimeEndpointView,
  WorkbenchNotice,
} from './types.js';
import type { ConsoleEndpointSummary } from '@zhin.js/console-protocol';

function normalizeMode(raw: unknown): NapcatConnectionMode {
  if (raw === 'wss' || raw === 'http') return raw;
  return 'ws';
}

function modeBadgeLabel(mode: NapcatConnectionMode, t: (zh: string) => string): string {
  if (mode === 'wss') return t('反向 WebSocket');
  if (mode === 'http') return t('HTTP + Webhook');
  return t('正向 WebSocket');
}

function modeShortTag(mode: NapcatConnectionMode): string {
  if (mode === 'wss') return 'WSS';
  if (mode === 'http') return 'HTTP';
  return 'WS';
}

function formatEndpointSubtitle(card: NapcatAccountCardModel): string {
  if (card.mode === 'ws') {
    const raw = card.values.url || 'ws://127.0.0.1:3001';
    try {
      return new URL(raw).host || raw;
    } catch {
      return raw;
    }
  }
  if (card.mode === 'wss') return card.values.path || '/napcat/ws';
  return card.values.post_path || '/napcat/event';
}

function buildValuesPayload(form: NapcatAccountFormValues, isPatch: boolean): Record<string, string> {
  const out: Record<string, string> = {
    connection: form.connection,
    commandPrefix: form.commandPrefix,
  };
  if (form.connection === 'ws') {
    out.url = form.url.trim();
    if (form.reconnect_interval.trim()) out.reconnect_interval = form.reconnect_interval.trim();
    if (form.heartbeat_interval.trim()) out.heartbeat_interval = form.heartbeat_interval.trim();
  } else if (form.connection === 'wss') {
    out.path = form.path.trim();
    if (form.heartbeat_interval.trim()) out.heartbeat_interval = form.heartbeat_interval.trim();
  } else {
    out.http_url = form.http_url.trim();
    out.post_path = form.post_path.trim();
    if (form.poll_interval.trim()) out.poll_interval = form.poll_interval.trim();
  }
  const token = form.access_token.trim();
  if (token && !(isPatch && token === '••••••')) {
    out.access_token = token;
  }
  return out;
}

function handleScopeLinkClick(href: string, event: MouseEvent<HTMLAnchorElement>): void {
  if (
    event.defaultPrevented
    || event.button !== 0
    || event.metaKey
    || event.ctrlKey
    || event.shiftKey
    || event.altKey
  ) {
    return;
  }
  event.preventDefault();
  navigateSpa(href);
}

export default function NapcatWorkbench(props: NapcatWorkbenchProps = {}) {
  const { locale: detectedLocale } = useLocale(NAPCAT_WORKBENCH_DICTIONARY);
  const locale = props.localeOverride ?? detectedLocale;
  const t = useCallback(
    (zh: string, ...values: readonly (string | number)[]) => translate(locale, NAPCAT_WORKBENCH_DICTIONARY, zh, ...values),
    [locale],
  );

  const hasInitialSnapshot = props.initialStatus !== undefined
    || props.initialEndpoints !== undefined
    || props.initialDrift !== undefined;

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
  const [loading, setLoading] = useState(!hasInitialSnapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<WorkbenchNotice | undefined>();
  const [loadError, setLoadError] = useState<string | undefined>();
  const [testResults, setTestResults] = useState<Record<string, ConnectionTestResult>>(
    () => (props.initialTestFeedback ? { ...props.initialTestFeedback } : {}),
  );

  // Master-detail & tabs state
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [stageTab, setStageTab] = useState<'runtime' | 'reference'>(props.initialTab ?? 'runtime');

  // Protocol reference & preview state
  const [previewMode, setPreviewMode] = useState<NapcatConnectionMode>('wss');
  const [previewPath, setPreviewPath] = useState('/napcat/ws');
  const [previewPostPath, setPreviewPostPath] = useState('/napcat/event');
  const [generatedToken, setGeneratedToken] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Drawer & confirmation state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editorState, setEditorState] = useState<NapcatEditorState | undefined>();
  const [drawerError, setDrawerError] = useState<string | undefined>();
  const [removeTarget, setRemoveTarget] = useState<NapcatAccountCardModel | undefined>();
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
    if (props.initialStatus !== undefined || props.initialEndpoints !== undefined || props.initialDrift !== undefined) {
      setStatus(props.initialStatus ? (props.initialStatus as AdapterConsoleStatusView) : undefined);
      setLoading(false);
      return;
    }
    void loadAll(false);
  }, [props.initialStatus, props.initialEndpoints, props.initialDrift, props.refreshKey, loadAll]);

  const safeStatus = safeRecord<AdapterConsoleStatusView>(status);
  const runtime = safeStatus.runtime;
  const runtimeEndpoints = safeArray<RuntimeEndpointView>(runtime?.endpoints).filter(
    (item) => item && !item.removed,
  );
  const configuredEntries = safeArray<ConfiguredEndpointView>(safeStatus.configured);
  const safeEndpoints = safeArray<ConsoleEndpointSummary>(endpoints);
  const docsUrl = typeof safeStatus.docsUrl === 'string' && safeStatus.docsUrl
    ? safeStatus.docsUrl
    : 'https://zhin.js.org/adapters/napcat';

  const accountCards: readonly NapcatAccountCardModel[] = useMemo(() => {
    if (runtimeEndpoints.length > 0) {
      return runtimeEndpoints.map((ep) => {
        const cfg = configuredEntries.find((c) => c.instanceId === ep.instanceId || c.id === ep.endpointId);
        const vals = safeRecord<Record<string, string>>(cfg?.values) as Record<string, string>;
        const summary = safeEndpoints.find((s) => s.endpoint?.id === ep.canonicalId || s.name === ep.endpointId);
        const mode = normalizeMode(vals.connection ?? (vals.http_url ? 'http' : vals.path ? 'wss' : 'ws'));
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
          scopeUrl: buildScopeChatHref(ep.endpointId),
        };
      });
    }

    return configuredEntries.map((cfg) => {
      const vals = safeRecord<Record<string, string>>(cfg.values) as Record<string, string>;
      const summary = safeEndpoints.find(
        (s) => s.adapter === 'napcat' && (s.name === cfg.id || s.endpoint?.id?.endsWith(`:${cfg.id}`)),
      );
      const mode = normalizeMode(vals.connection ?? (vals.http_url ? 'http' : vals.path ? 'wss' : 'ws'));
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
        scopeUrl: buildScopeChatHref(cfg.id),
      };
    });
  }, [runtimeEndpoints, configuredEntries, safeEndpoints, runtime, safeStatus.canRemove, safeStatus.running]);

  const selectedCard = useMemo(() => {
    if (accountCards.length === 0) return undefined;
    if (selectedKey) {
      const matched = accountCards.find((card) => card.key === selectedKey || card.id === selectedKey);
      if (matched) return matched;
    }
    return accountCards[0];
  }, [accountCards, selectedKey]);

  const stats = useMemo(() => {
    let online = 0;
    let ws = 0;
    let wss = 0;
    let http = 0;
    let issues = 0;
    let starting = 0;
    for (const card of accountCards) {
      if (card.mode === 'wss') wss += 1;
      else if (card.mode === 'http') http += 1;
      else ws += 1;
      if (card.online) online += 1;
      else if (Boolean(card.failureMessage) || card.startPhase === 'failed' || card.startPhase === 'retrying') issues += 1;
      else if (card.desiredEnabled) starting += 1;
    }
    return { online, ws, wss, http, issues, starting };
  }, [accountCards]);

  const driftEntries = safeArray<ConfigDriftEntryView>(drift?.entries);
  const driftUnverified = safeArray<ConfigUnverifiedView>(drift?.unverified);
  const attentionDriftEntries = useMemo(
    () => driftEntries.filter((e) => !(e.kind === 'snapshot_only' && e.origin === 'console')),
    [driftEntries],
  );
  const driftAttentionCount = attentionDriftEntries.length + driftUnverified.length;
  const writebackIds = useMemo(
    () =>
      driftEntries
        .filter((e) => e.kind === 'snapshot_only' || e.kind === 'changed')
        .map((e) => e.id),
    [driftEntries],
  );

  const openAddDrawer = useCallback((initialMode: NapcatConnectionMode = 'ws') => {
    const idx = accountCards.length + 1;
    setDrawerError(undefined);
    setEditorState({
      mode: 'add',
      originalId: '',
      generation: runtime?.generation ?? 0,
      revision: runtime?.revision ?? null,
      hadToken: false,
      initialValues: {
        id: accountCards.length === 0 ? 'napcat-main' : `napcat-${idx}`,
        connection: initialMode,
        url: 'ws://127.0.0.1:3001',
        path: previewPath || '/napcat/ws',
        http_url: 'http://127.0.0.1:3000',
        post_path: previewPostPath || '/napcat/event',
        access_token: generatedToken || '',
        reconnect_interval: '5000',
        heartbeat_interval: '30000',
        poll_interval: '30000',
        commandPrefix: '',
      },
    });
    setDrawerOpen(true);
  }, [accountCards.length, runtime?.generation, runtime?.revision, previewPath, previewPostPath, generatedToken]);

  const openEditDrawer = useCallback((card: NapcatAccountCardModel) => {
    const vals = card.values;
    setDrawerError(undefined);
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
        path: vals.path || '/napcat/ws',
        http_url: vals.http_url || 'http://127.0.0.1:3000',
        post_path: vals.post_path || '/napcat/event',
        access_token: vals.access_token ?? '',
        reconnect_interval: vals.reconnect_interval || '5000',
        heartbeat_interval: vals.heartbeat_interval || '30000',
        poll_interval: vals.poll_interval || '30000',
        commandPrefix: vals.commandPrefix ?? '',
      },
    });
    setDrawerOpen(true);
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

  const handleDrawerSubmit = useCallback(async (
    form: NapcatAccountFormValues,
    startAfterAdd: boolean,
  ) => {
    if (!pluginId || !runtime?.canManage || !editorState) {
      setDrawerError(t('当前运行目录未启用持久化管理'));
      return;
    }
    const base = { generation: editorState.generation, revision: editorState.revision };
    const runSubmit = async (confirmed: boolean) => {
      setBusyKey('drawer');
      setDrawerError(undefined);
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
          setSelectedKey(form.id);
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
          setSelectedKey(form.id);
          setNotice({ kind: 'ok', message: res?.message ?? t('操作成功') });
        }
        setDrawerOpen(false);
        await loadAll(false);
      } catch (err) {
        if (err instanceof WorkbenchRpcError && err.code === 'conflict') {
          await loadAll(false);
        }
        setDrawerError(describeRpcError(err));
      } finally {
        if (aliveRef.current) setBusyKey(null);
      }
    };

    if (runtime.needsMigration && runtime.canMigrate) {
      setDrawerOpen(false);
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
    card: NapcatAccountCardModel,
  ) => {
    if (!pluginId || !runtime?.canManage || !card.instanceId) return;
    const base = { generation: runtime.generation, revision: runtime.revision };
    const runOp = async (confirmed: boolean) => {
      setBusyKey(`${action}:${card.key}`);
      try {
        const res = await executeMutation(action, { instanceId: card.instanceId }, base, confirmed);
        setNotice({ kind: 'ok', message: res?.message ?? t('操作成功') });
        if (action === 'remove' && selectedKey === card.key) {
          setSelectedKey(null);
        }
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
  }, [pluginId, runtime, executeMutation, t, selectedKey, loadAll, describeRpcError, configuredEntries]);

  const handleTestConnection = useCallback(async (card: NapcatAccountCardModel) => {
    const endpointKey = card.canonicalId;
    if (!endpointKey) return;
    setBusyKey(`test:${card.key}`);
    try {
      const result = await callConsoleRpc<ConnectionTestResult>('endpoint.test', {
        adapter: 'napcat',
        endpointKey,
      });
      if (!aliveRef.current) return;
      setTestResults((prev) => ({ ...prev, [card.key]: result }));
      const ok = Boolean(result.connected || result.reachable);
      const message = ok
        ? result.latencyMs !== undefined
          ? t('测试通过（{0} ms）', result.latencyMs)
          : t('测试通过：{0}', result.message ?? t('运行中'))
        : t('测试未通过：{0}', result.message ?? t('离线'));
      setNotice({ kind: ok ? 'ok' : 'error', message });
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
    const runImport = async (confirmed: boolean) => {
      setBusyKey(`import:${id}`);
      try {
        const res = await executeMutation('import', { id, start }, base, confirmed);
        setNotice({ kind: 'ok', message: res?.message ?? t('操作成功') });
        await loadAll(false);
      } catch (err) {
        setNotice({ kind: 'error', message: describeRpcError(err) });
      } finally {
        if (aliveRef.current) setBusyKey(null);
      }
    };
    if (runtime.needsMigration && runtime.canMigrate) {
      setMigrationPrompt({
        ids: configuredEntries.map((c) => c.id),
        retry: () => runImport(true),
      });
      return;
    }
    await runImport(false);
  }, [pluginId, runtime, executeMutation, t, loadAll, describeRpcError, configuredEntries]);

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

  const handlePromptDefaultMigration = useCallback(() => {
    if (!pluginId || !runtime?.canMigrate) return;
    const base = { generation: runtime.generation, revision: runtime.revision };
    setMigrationPrompt({
      ids: configuredEntries.map((c) => c.id),
      retry: async () => {
        setBusyKey('migration');
        try {
          if (accountCards[0]?.instanceId) {
            await executeMutation('update', { instanceId: accountCards[0].instanceId, values: {} }, base, true);
          } else if (configuredEntries[0]?.id) {
            await executeMutation('import', { id: configuredEntries[0].id, start: false }, base, true);
          }
          setNotice({ kind: 'ok', message: t('操作成功') });
          await loadAll(false);
        } catch (err) {
          setNotice({ kind: 'error', message: describeRpcError(err) });
        } finally {
          if (aliveRef.current) setBusyKey(null);
        }
      },
    });
  }, [pluginId, runtime, configuredEntries, accountCards, executeMutation, t, loadAll, describeRpcError]);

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

  const liveWssPreview = useMemo(() => previewCallbackUrl(previewPath, 'ws'), [previewPath]);
  const liveHttpPreview = useMemo(() => previewCallbackUrl(previewPostPath, 'http'), [previewPostPath]);

  const snippetJson = useMemo(() => {
    const tokenVal = generatedToken || 'your-access-token';
    if (previewMode === 'wss') {
      return {
        network: {
          websocketClients: [{ enable: true, url: liveWssPreview, token: tokenVal, reportSelfMessage: false }],
        },
      };
    }
    if (previewMode === 'http') {
      return {
        network: {
          httpServers: [{ enable: true, host: '127.0.0.1', port: 3000, token: tokenVal }],
          httpClients: [{ enable: true, url: liveHttpPreview, token: tokenVal }],
        },
      };
    }
    return {
      network: {
        websocketServers: [{ enable: true, host: '127.0.0.1', port: 3001, token: tokenVal }],
      },
    };
  }, [previewMode, liveWssPreview, liveHttpPreview, generatedToken]);

  const heroStatus = useMemo<WorkbenchHeroStatus>(() => {
    if (stats.online > 0) return { label: t('桥接在线'), tone: 'online', pulse: true };
    if (stats.issues > 0) return { label: t('链路异常'), tone: 'warning', pulse: true };
    if (stats.starting > 0) return { label: t('正在建连'), tone: 'warning', pulse: true };
    return { label: t('等待接入'), tone: 'idle', pulse: false };
  }, [stats.online, stats.issues, stats.starting, t]);

  // Pipeline state derived from selected bridge (or previewMode when none selected)
  const activeMode: NapcatConnectionMode = selectedCard ? selectedCard.mode : previewMode;
  const activeOnline = Boolean(selectedCard?.online);
  const activeDesired = Boolean(selectedCard?.desiredEnabled);
  const activeFailed = Boolean(selectedCard?.failureMessage || selectedCard?.startPhase === 'failed');
  const activeTargetUrl = selectedCard
    ? (selectedCard.values.url || 'ws://127.0.0.1:3001')
    : 'ws://127.0.0.1:3001';
  const activeWssCallback = selectedCard
    ? previewCallbackUrl(selectedCard.values.path || '/napcat/ws', 'ws')
    : liveWssPreview;
  const activeHttpPostCallback = selectedCard
    ? previewCallbackUrl(selectedCard.values.post_path || '/napcat/event', 'http')
    : liveHttpPreview;
  const activeHasToken = selectedCard ? Boolean(selectedCard.values.access_token) : Boolean(generatedToken);
  const activeTimingText = selectedCard
    ? selectedCard.mode === 'http'
      ? `${selectedCard.values.poll_interval || '30000'} ms`
      : selectedCard.mode === 'wss'
        ? `${selectedCard.values.heartbeat_interval || '30000'} ms`
        : `${selectedCard.values.heartbeat_interval || '30000'} / ${selectedCard.values.reconnect_interval || '5000'} ms`
    : '30000 / 5000 ms';
  const activeStatsText = selectedCard?.summary?.messageStats
    ? `↑ ${selectedCard.summary.messageStats.sent} · ↓ ${selectedCard.summary.messageStats.received}`
    : (selectedCard?.transportLabel || '—');

  const pipelineSteps = useMemo<readonly PipelineStep[]>(() => {
    const stepClientStatus: PipelineStepStatus = activeOnline
      ? 'ready'
      : activeFailed
        ? 'danger'
        : activeDesired
          ? 'warning'
          : 'idle';
    const stepTransportStatus: PipelineStepStatus = activeOnline
      ? 'active'
      : activeFailed
        ? 'danger'
        : activeDesired
          ? 'warning'
          : 'idle';
    const stepAuthStatus: PipelineStepStatus = activeHasToken
      ? (activeOnline ? 'ready' : 'active')
      : 'idle';
    const stepDispatchStatus: PipelineStepStatus = activeOnline
      ? 'ready'
      : activeDesired
        ? 'active'
        : 'idle';

    const callbackUrl = activeMode === 'wss' ? activeWssCallback : activeHttpPostCallback;
    const isCallbackMode = activeMode === 'wss' || activeMode === 'http';

    return [
      {
        id: 'client',
        icon: <Cat />,
        title: t('NapCat 客户端'),
        subtitle: selectedCard ? selectedCard.id : t('NapCatQQ 节点'),
        value: activeMode === 'ws'
          ? t('暴露 WS 服务端')
          : activeMode === 'wss'
            ? t('主动回连 Zhin')
            : t('HTTP API + 上报'),
        status: stepClientStatus,
      },
      {
        id: 'transport',
        icon: activeMode === 'http' ? <Webhook /> : <Radio />,
        title: t('正向 WS / 反向 WS / HTTP'),
        subtitle: modeBadgeLabel(activeMode, t),
        value: (
          <CodeText className="text-xs break-all">
            {isCallbackMode ? callbackUrl : activeTargetUrl}
          </CodeText>
        ),
        status: stepTransportStatus,
        action: isCallbackMode ? (
          <Button
            type="button"
            variant="white"
            size="sm"
            onClick={() => void handleCopyValue('pipe-cb', callbackUrl)}
            className="console-touch"
          >
            {copiedId === 'pipe-cb' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copiedId === 'pipe-cb' ? t('已复制') : t('复制回调')}
          </Button>
        ) : undefined,
      },
      {
        id: 'auth',
        icon: <ShieldCheck />,
        title: t('Access Token 鉴权'),
        subtitle: t('请求头或查询参数'),
        value: activeHasToken ? t('Token 已配置') : t('未设置密钥'),
        status: stepAuthStatus,
      },
      {
        id: 'dispatch',
        icon: <MessageSquare />,
        title: t('心跳与消息收发'),
        subtitle: <span className="tabular-nums">{activeTimingText}</span>,
        value: <span className="tabular-nums">{activeStatsText}</span>,
        status: stepDispatchStatus,
      },
    ];
  }, [
    activeOnline,
    activeFailed,
    activeDesired,
    activeHasToken,
    activeMode,
    activeWssCallback,
    activeHttpPostCallback,
    activeTargetUrl,
    activeTimingText,
    activeStatsText,
    selectedCard,
    copiedId,
    handleCopyValue,
    t,
  ]);

  const railStatusTone = (card: NapcatAccountCardModel): WorkbenchStatusTone => {
    if (card.online) return 'online';
    if (card.startPhase === 'failed' || card.failureMessage) return 'danger';
    if (card.startPhase === 'retrying' || card.desiredEnabled) return 'warning';
    return 'idle';
  };

  const statusToneAndWord = (card: NapcatAccountCardModel) => {
    const tone: 'ok' | 'warn' | 'danger' | 'progress' | 'neutral' = card.retiring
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
    const word = card.retiring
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
    return { tone, word };
  };

  const selectedProbe = selectedCard ? testResults[selectedCard.key] : undefined;
  const selectedStatusInfo = selectedCard ? statusToneAndWord(selectedCard) : undefined;
  const selectedTargetDisplay = selectedCard
    ? selectedCard.mode === 'ws'
      ? selectedCard.values.url || 'ws://127.0.0.1:3001'
      : selectedCard.mode === 'wss'
        ? previewCallbackUrl(selectedCard.values.path || '/napcat/ws', 'ws')
        : previewCallbackUrl(selectedCard.values.post_path || '/napcat/event', 'http')
    : '';
  const selectedDiagText = selectedCard
    ? selectedCard.failureMessage
      ? selectedCard.failureMessage
      : selectedCard.startPhase === 'retrying' && selectedCard.startAttempt > 0
        ? t('重试第 {0} 次', selectedCard.startAttempt)
        : selectedCard.transportLabel || t('未知状态')
    : '';

  const stageKvItems: KeyValueItem[] = selectedCard
    ? [
        { key: 'mode', label: t('连接模式'), value: modeBadgeLabel(selectedCard.mode, t) },
        {
          key: 'target',
          label: selectedCard.mode === 'ws' ? t('连接目标') : t('回调地址'),
          value: (
            <ContentStack direction="row" gap="tight" align="center" wrap>
              <CodeText className="break-all">{selectedTargetDisplay}</CodeText>
              {selectedCard.mode !== 'ws' ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleCopyValue('stage-cb', selectedTargetDisplay)}
                  className="console-touch"
                >
                  {copiedId === 'stage-cb' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  {copiedId === 'stage-cb' ? t('已复制') : t('复制回调')}
                </Button>
              ) : null}
            </ContentStack>
          ),
        },
        ...(selectedCard.mode === 'http'
          ? [{
              key: 'http_url',
              label: t('API 基址'),
              value: <CodeText className="break-all">{selectedCard.values.http_url || 'http://127.0.0.1:3000'}</CodeText>,
            }]
          : []),
        {
          key: 'token',
          label: t('访问令牌'),
          value: selectedCard.values.access_token ? t('已配置') : t('未配置'),
        },
        {
          key: 'prefix',
          label: t('命令前缀'),
          value: selectedCard.values.commandPrefix?.trim()
            ? <CodeText>{selectedCard.values.commandPrefix}</CodeText>
            : t('默认（无前缀）'),
          muted: !selectedCard.values.commandPrefix?.trim(),
        },
        {
          key: 'traffic',
          label: t('消息收发'),
          value: (
            <span className="tabular-nums">
              {selectedCard.summary?.messageStats
                ? `↑ ${selectedCard.summary.messageStats.sent} · ↓ ${selectedCard.summary.messageStats.received}`
                : '—'}
            </span>
          ),
        },
        { key: 'diag', label: t('诊断信息'), value: selectedDiagText },
      ]
    : [];

  const timingKvItems: KeyValueItem[] = selectedCard
    ? selectedCard.mode === 'http'
      ? [
          {
            key: 'poll',
            label: t('轮询间隔'),
            value: <span className="tabular-nums">{`${selectedCard.values.poll_interval || '30000'} ms`}</span>,
          },
          {
            key: 'post_path',
            label: t('事件路径'),
            value: <CodeText>{selectedCard.values.post_path || '/napcat/event'}</CodeText>,
          },
          {
            key: 'attempts',
            label: t('重连尝试'),
            value: <span className="tabular-nums">{selectedCard.startAttempt}</span>,
          },
          {
            key: 'channel',
            label: t('传输通道'),
            value: selectedCard.transportLabel || 'HTTP Webhook',
          },
        ]
      : [
          {
            key: 'heartbeat',
            label: t('心跳间隔'),
            value: <span className="tabular-nums">{`${selectedCard.values.heartbeat_interval || '30000'} ms`}</span>,
          },
          ...(selectedCard.mode === 'ws'
            ? [{
                key: 'reconnect',
                label: t('重连间隔'),
                value: <span className="tabular-nums">{`${selectedCard.values.reconnect_interval || '5000'} ms`}</span>,
              }]
            : []),
          {
            key: 'attempts',
            label: t('重连尝试'),
            value: <span className="tabular-nums">{selectedCard.startAttempt}</span>,
          },
          {
            key: 'channel',
            label: t('传输通道'),
            value: selectedCard.transportLabel || modeBadgeLabel(selectedCard.mode, t),
          },
        ]
    : [];

  return (
    <div className="zhin-napcat-wb console-cq">
      <ContentStack gap="section">
        <WorkbenchHero
          tone="cyan"
          icon={<Cat />}
          title={t('NapCat 桥接工作台')}
          subtitle={t('管理 NapCatQQ 正向 WS、反向 WS 与 HTTP Webhook 多模桥接拓扑。')}
          status={heroStatus}
          badges={(
            <>
              <Badge variant="outline">OneBot 11 · NapCatQQ</Badge>
              {runtime ? (
                <Badge variant="neutral">
                  <span className="tabular-nums">{`g${runtime.generation} · r${runtime.revision ?? 0}`}</span>
                </Badge>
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
                onClick={() => void loadAll(true)}
                className="console-touch"
              >
                <RefreshCw aria-hidden="true" />
                {t('刷新状态')}
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={!runtime?.canManage}
                onClick={() => openAddDrawer(previewMode)}
                className="console-touch"
              >
                <Plus aria-hidden="true" />
                {t('添加账号')}
              </Button>
            </>
          )}
          metrics={[
            {
              label: t('在线桥接'),
              value: <span className="tabular-nums">{`${stats.online} / ${accountCards.length}`}</span>,
              hint: stats.issues > 0 ? t('{0} 条异常', stats.issues) : t('握手在线比例'),
              tone: stats.online > 0 ? 'success' : stats.issues > 0 ? 'warning' : 'default',
            },
            {
              label: t('正向 WS'),
              value: <span className="tabular-nums">{stats.ws}</span>,
              hint: t('ws:// 出站'),
              tone: stats.ws > 0 ? 'primary' : 'default',
            },
            {
              label: t('反向 WS'),
              value: <span className="tabular-nums">{stats.wss}</span>,
              hint: t('wss:// 入站'),
              tone: stats.wss > 0 ? 'primary' : 'default',
            },
            {
              label: t('HTTP Webhook'),
              value: <span className="tabular-nums">{stats.http}</span>,
              hint: t('API + POST'),
              tone: stats.http > 0 ? 'primary' : 'default',
            },
          ]}
        />

        {loadError ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        ) : null}

        {notice ? (
          <Alert
            variant={notice.kind === 'error' ? 'destructive' : 'success'}
            role={notice.kind === 'error' ? 'alert' : undefined}
          >
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>{notice.message}</span>
              <Button type="button" variant="white" size="sm" onClick={() => setNotice(undefined)} className="console-touch">
                {t('关闭提示')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {runtime?.needsMigration ? (
          <Banner
            tone="warn"
            action={
              runtime.canMigrate ? (
                <Button
                  type="button"
                  variant="white"
                  size="sm"
                  loading={busyKey === 'migration'}
                  onClick={handlePromptDefaultMigration}
                  className="console-touch"
                >
                  {t('确认迁移')}
                </Button>
              ) : undefined
            }
          >
            {t('配置文件中的账号等待迁入持久化目录。')}
          </Banner>
        ) : null}

        {driftAttentionCount > 0 ? (
          <Banner
            tone="warn"
            action={(
              <Button
                type="button"
                variant="white"
                size="sm"
                onClick={() => setStageTab('reference')}
                className="console-touch"
              >
                {t('配置同步')}
              </Button>
            )}
          >
            <span>{t('检测到未同步配置：')}</span>
            <CodeText>
              {[...attentionDriftEntries.map((e) => e.id), ...driftUnverified.map((u) => u.id)].join(', ')}
            </CodeText>
          </Banner>
        ) : null}

        <PipelineFlow
          title={t('NapCat 协议桥接链路')}
          description={
            selectedCard
              ? t('实例 {0} 传输拓扑与 Token 鉴权状态', selectedCard.id)
              : t('客户端、传输通道、鉴权密钥与心跳收发实时映射')
          }
          actions={(
            <Badge variant={activeOnline ? 'success' : 'neutral'}>
              {modeShortTag(activeMode)}
            </Badge>
          )}
          steps={pipelineSteps}
        />

        <MasterDetailWorkbench
          railWidth="default"
          railHeader={(
            <div className="flex items-center justify-between gap-2">
              <span className="text-md font-medium text-foreground">{t('桥接实例')}</span>
              <Badge variant="neutral">
                <span className="tabular-nums">{accountCards.length}</span>
              </Badge>
            </div>
          )}
          rail={
            loading ? (
              <LoadingBlock label={t('加载中…')} lines={3} />
            ) : accountCards.length === 0 ? (
              <EmptyState
                compact
                illustration="generic"
                title={t('暂无桥接实例')}
                description={t('点击下方按钮创建')}
              />
            ) : (
              <div className="flex flex-col gap-1">
                {accountCards.map((card) => {
                  const isSelected = selectedCard?.key === card.key;
                  const busy = busyKey === `start:${card.key}` || busyKey === `stop:${card.key}`;
                  const info = statusToneAndWord(card);
                  return (
                    <BotRailItem
                      key={card.key}
                      icon={<Cat />}
                      title={card.id}
                      subtitle={
                        <CodeText className="text-xs">
                          {formatEndpointSubtitle(card)}
                        </CodeText>
                      }
                      status={{
                        tone: railStatusTone(card),
                        pulse: card.online || card.desiredEnabled,
                        label: info.word,
                      }}
                      badge={<Badge variant="neutral">{modeShortTag(card.mode)}</Badge>}
                      actions={
                        card.instanceId && runtime?.canManage ? (
                          <Switch
                            checked={card.desiredEnabled}
                            disabled={card.retiring || busy || busyKey !== null}
                            aria-label={t('启停实例 {0}', card.id)}
                            onCheckedChange={() => void handleCardMutation(card.desiredEnabled ? 'stop' : 'start', card)}
                          />
                        ) : undefined
                      }
                      selected={isSelected}
                      disabled={card.retiring}
                      onClick={() => setSelectedKey(card.key)}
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
              disabled={!runtime?.canManage}
              onClick={() => openAddDrawer(previewMode)}
              className="w-full console-touch"
            >
              <Plus aria-hidden="true" />
              {t('新增实例')}
            </Button>
          )}
          stage={(
            <Tabs
              value={stageTab}
              onValueChange={(next) => setStageTab(next === 'reference' ? 'reference' : 'runtime')}
            >
              <TabsList>
                <TabsTrigger value="runtime">{t('运行态与连通探针')}</TabsTrigger>
                <TabsTrigger value="reference">
                  {t('协议参考与配置同步')}
                  {driftAttentionCount > 0 ? ` (${driftAttentionCount})` : ''}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="runtime">
                <ContentStack gap="stack">
                  {loading ? (
                    <Card>
                      <CardContent>
                        <LoadingBlock label={t('加载中…')} lines={4} />
                      </CardContent>
                    </Card>
                  ) : selectedCard && selectedStatusInfo ? (
                    <>
                      <Card>
                        <CardHeader>
                          <ContentStack direction="row" gap="stack" align="center" justify="between" wrap>
                            <ContentStack direction="row" gap="tight" align="center" wrap>
                              <CardTitle>
                                <CodeText>{selectedCard.id}</CodeText>
                              </CardTitle>
                              <StatusBadge status={selectedStatusInfo.tone}>{selectedStatusInfo.word}</StatusBadge>
                              <Badge variant="info">{modeShortTag(selectedCard.mode)}</Badge>
                            </ContentStack>

                            <ContentStack direction="row" gap="tight" align="center" wrap>
                              {selectedCard.instanceId && runtime?.canManage ? (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  disabled={selectedCard.retiring || busyKey !== null}
                                  loading={busyKey === `start:${selectedCard.key}` || busyKey === `stop:${selectedCard.key}`}
                                  onClick={() => void handleCardMutation(selectedCard.desiredEnabled ? 'stop' : 'start', selectedCard)}
                                  className="console-touch"
                                >
                                  {selectedCard.desiredEnabled ? <Square aria-hidden="true" /> : <Play aria-hidden="true" />}
                                  {selectedCard.desiredEnabled ? t('停止') : t('启动')}
                                </Button>
                              ) : null}

                              <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                disabled={!selectedCard.canTest || busyKey !== null}
                                loading={busyKey === `test:${selectedCard.key}`}
                                onClick={() => void handleTestConnection(selectedCard)}
                                className="console-touch"
                              >
                                <Activity aria-hidden="true" />
                                {t('运行探针')}
                              </Button>

                              <Button asChild variant="white" size="sm">
                                <a
                                  href={selectedCard.scopeUrl}
                                  onClick={(event) => handleScopeLinkClick(selectedCard.scopeUrl, event)}
                                  className="console-touch"
                                >
                                  <MessageSquare aria-hidden="true" />
                                  {t('进入对话')}
                                </a>
                              </Button>

                              {selectedCard.canEdit ? (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  disabled={busyKey !== null}
                                  onClick={() => openEditDrawer(selectedCard)}
                                  className="console-touch"
                                >
                                  <Pencil aria-hidden="true" />
                                  {t('编辑配置')}
                                </Button>
                              ) : null}

                              {selectedCard.canRemove ? (
                                <Button
                                  type="button"
                                  variant="destructive-outline"
                                  size="sm"
                                  disabled={busyKey !== null}
                                  onClick={() => setRemoveTarget(selectedCard)}
                                  className="console-touch"
                                >
                                  <Trash2 aria-hidden="true" />
                                  {t('删除')}
                                </Button>
                              ) : null}
                            </ContentStack>
                          </ContentStack>
                        </CardHeader>

                        <CardContent>
                          <ContentStack gap="stack">
                            {selectedProbe ? (
                              <Alert
                                variant={selectedProbe.connected || selectedProbe.reachable ? 'success' : 'destructive'}
                                role={selectedProbe.connected || selectedProbe.reachable ? undefined : 'alert'}
                              >
                                <AlertTitle>
                                  <span className="inline-flex flex-wrap items-center gap-2">
                                    <span>
                                      {selectedProbe.connected || selectedProbe.reachable
                                        ? t('探针检测通过')
                                        : t('探针检测异常')}
                                    </span>
                                    {typeof selectedProbe.latencyMs === 'number' ? (
                                      <Badge variant={selectedProbe.connected || selectedProbe.reachable ? 'success' : 'destructive'}>
                                        <span className="tabular-nums">{`${selectedProbe.latencyMs} ms`}</span>
                                      </Badge>
                                    ) : null}
                                    {selectedProbe.phase ? (
                                      <Badge variant="outline">{`${t('阶段')}: ${selectedProbe.phase}`}</Badge>
                                    ) : null}
                                    {selectedProbe.transportState ? (
                                      <Badge variant="neutral">{`${t('通道')}: ${selectedProbe.transportState}`}</Badge>
                                    ) : null}
                                  </span>
                                </AlertTitle>
                                {selectedProbe.message ? (
                                  <AlertDescription>{selectedProbe.message}</AlertDescription>
                                ) : null}
                              </Alert>
                            ) : null}

                            {selectedCard.failureMessage ? (
                              <Alert variant="destructive" role="alert">
                                <AlertDescription>{selectedCard.failureMessage}</AlertDescription>
                              </Alert>
                            ) : null}

                            <KeyValueList items={stageKvItems} columns={2} />
                          </ContentStack>
                        </CardContent>
                      </Card>

                      <Card>
                        <CardHeader>
                          <CardTitle>{t('心跳与重连参数摘要')}</CardTitle>
                        </CardHeader>
                        <CardContent>
                          <KeyValueList items={timingKvItems} columns={2} />
                        </CardContent>
                      </Card>
                    </>
                  ) : (
                    <Card>
                      <CardContent>
                        <EmptyState
                          illustration="generic"
                          title={t('尚未添加 NapCat 桥接实例')}
                          description={t('通过右侧抽屉新增正向 WS、反向 WS 或 HTTP Webhook 桥接实例。')}
                          action={{
                            label: t('添加账号'),
                            variant: 'primary',
                            icon: Plus,
                            disabled: !runtime?.canManage,
                            onSelect: () => openAddDrawer(previewMode),
                          }}
                        />
                      </CardContent>
                    </Card>
                  )}
                </ContentStack>
              </TabsContent>

              <TabsContent value="reference">
                <ContentStack gap="stack">
                  <Card>
                    <CardHeader>
                      <ContentStack direction="row" gap="stack" align="center" justify="between" wrap>
                        <CardTitle>{t('协议客户端配置参考')}</CardTitle>
                        <Segmented<NapcatConnectionMode>
                          aria-label={t('连接模式')}
                          value={previewMode}
                          onValueChange={setPreviewMode}
                          options={[
                            { value: 'ws', label: t('正向 WebSocket') },
                            { value: 'wss', label: t('反向 WebSocket') },
                            { value: 'http', label: t('HTTP + Webhook') },
                          ]}
                        />
                      </ContentStack>
                    </CardHeader>
                    <CardContent>
                      <ContentStack gap="stack">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2 text-body min-w-0">
                            {previewMode === 'wss' ? (
                              <ArrowLeftRight aria-hidden="true" className="size-4 shrink-0" />
                            ) : previewMode === 'http' ? (
                              <Webhook aria-hidden="true" className="size-4 shrink-0" />
                            ) : (
                              <Server aria-hidden="true" className="size-4 shrink-0" />
                            )}
                            <span>
                              {previewMode === 'wss'
                                ? t('反向模式：在 NapCat 客户端填入下方地址，使其主动连接 Zhin 网关。')
                                : previewMode === 'http'
                                  ? t('HTTP 模式：Zhin 通过 HTTP API 下发指令，并接收 NapCat 事件推送。')
                                  : t('正向模式：由 Zhin 主动连接 NapCat 暴露的 WebSocket 服务。')}
                            </span>
                          </div>
                          <ContentStack direction="row" gap="tight" align="center" wrap>
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={!runtime?.canManage}
                              onClick={() => openAddDrawer(previewMode)}
                              className="console-touch"
                            >
                              <Plus aria-hidden="true" />
                              {t('使用此模式新建账号')}
                            </Button>
                            <Button asChild variant="outline" size="sm">
                              <a href={docsUrl} target="_blank" rel="noopener noreferrer" className="console-touch">
                                <ExternalLink aria-hidden="true" />
                                {t('官方文档')}
                              </a>
                            </Button>
                          </ContentStack>
                        </div>

                        {previewMode !== 'ws' ? (
                          <Grid min="16rem">
                            <FormField
                              label={previewMode === 'wss' ? t('反向 WS 回调路径') : t('HTTP 事件上报路径')}
                            >
                              <Input
                                value={previewMode === 'wss' ? previewPath : previewPostPath}
                                onChange={(e) =>
                                  previewMode === 'wss'
                                    ? setPreviewPath(e.target.value)
                                    : setPreviewPostPath(e.target.value)
                                }
                                placeholder={previewMode === 'wss' ? '/napcat/ws' : '/napcat/event'}
                              />
                            </FormField>
                            <FormField label={t('NapCat 回调地址预览')}>
                              <div className="flex flex-wrap items-center gap-2">
                                <div className="min-w-0 flex-1 bg-sunken rounded-sub p-3 break-all">
                                  <CodeText>{previewMode === 'wss' ? liveWssPreview : liveHttpPreview}</CodeText>
                                </div>
                                <Button
                                  type="button"
                                  variant="white"
                                  size="sm"
                                  onClick={() =>
                                    void handleCopyValue(
                                      'preview-cb',
                                      previewMode === 'wss' ? liveWssPreview : liveHttpPreview,
                                    )
                                  }
                                  className="console-touch"
                                >
                                  {copiedId === 'preview-cb' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                                  {copiedId === 'preview-cb' ? t('已复制') : t('复制回调地址')}
                                </Button>
                              </div>
                            </FormField>
                          </Grid>
                        ) : null}

                        <div className="flex flex-wrap items-center justify-between gap-3 bg-sunken rounded-sub p-3">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <KeyRound aria-hidden="true" className="size-4 shrink-0" />
                            <span className="text-label font-medium">{t('快速生成随机密钥')}</span>
                            {generatedToken ? <CodeText className="break-all">{generatedToken}</CodeText> : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              variant="white"
                              size="sm"
                              onClick={handleQuickGenerateToken}
                              className="console-touch"
                            >
                              <Sparkles aria-hidden="true" />
                              {t('生成 Access Token')}
                            </Button>
                            {generatedToken ? (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => void handleCopyValue('preview-token', generatedToken)}
                                className="console-touch"
                              >
                                {copiedId === 'preview-token' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                                {copiedId === 'preview-token' ? t('已复制') : t('复制令牌')}
                              </Button>
                            ) : null}
                          </div>
                        </div>

                        <Disclosure summary={t('查看 NapCat 侧 JSON 配置片段')}>
                          <JsonBlock value={snippetJson} />
                        </Disclosure>
                      </ContentStack>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <ContentStack direction="row" gap="stack" align="center" justify="between" wrap>
                        <ContentStack direction="row" gap="tight" align="center" wrap>
                          <CardTitle>{t('配置漂移与目录同步')}</CardTitle>
                          <Badge variant={drift?.authority === 'snapshot' ? 'info' : 'neutral'}>
                            {drift?.authority === 'snapshot' ? t('数据库快照主导') : t('配置文件引导')}
                          </Badge>
                        </ContentStack>
                        {drift?.canWriteback && writebackIds.length > 0 ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            loading={busyKey === 'writeback'}
                            onClick={() => void handleWriteback(writebackIds)}
                            className="console-touch"
                          >
                            {t('写回配置')}
                          </Button>
                        ) : null}
                      </ContentStack>
                    </CardHeader>
                    <CardContent>
                      <ContentStack gap="tight">
                        {driftEntries.length === 0 && driftUnverified.length === 0 ? (
                          <span className="text-sm text-muted-foreground">
                            {t('运行时目录与配置文件一致，无待处理漂移项。')}
                          </span>
                        ) : null}

                        {driftEntries.map((entry) => (
                          <div
                            key={`${entry.kind}:${entry.id}`}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-sub bg-sunken p-3"
                          >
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
                                    variant="white"
                                    size="sm"
                                    loading={busyKey === `import:${entry.id}`}
                                    onClick={() => void handleImport(entry.id, false)}
                                    className="console-touch"
                                  >
                                    {t('导入目录')}
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="primary"
                                    size="sm"
                                    loading={busyKey === `import:${entry.id}`}
                                    onClick={() => void handleImport(entry.id, true)}
                                    className="console-touch"
                                  >
                                    {t('导入并启用')}
                                  </Button>
                                </>
                              ) : null}
                              {entry.kind !== 'config_only' && drift?.canWriteback ? (
                                <Button
                                  type="button"
                                  variant="white"
                                  size="sm"
                                  loading={busyKey === 'writeback'}
                                  onClick={() => void handleWriteback([entry.id])}
                                  className="console-touch"
                                >
                                  {t('写回配置')}
                                </Button>
                              ) : null}
                            </div>
                          </div>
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
                    </CardContent>
                  </Card>
                </ContentStack>
              </TabsContent>
            </Tabs>
          )}
        />
      </ContentStack>

      <NapcatAccountDialog
        open={drawerOpen}
        onOpenChange={(open) => {
          setDrawerOpen(open);
          if (!open) setDrawerError(undefined);
        }}
        editor={editorState}
        idPattern={safeStatus.idPattern}
        idHint={locale === 'en' ? safeStatus.idHintI18n?.en ?? safeStatus.idHint : safeStatus.idHint}
        busy={busyKey === 'drawer'}
        submitError={drawerError}
        t={t}
        onSubmit={handleDrawerSubmit}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(undefined);
        }}
        variant="destructive"
        title={t('确认删除账号')}
        description={removeTarget ? t('即将移除 NapCat 账号「{0}」，此操作不可恢复。', removeTarget.id) : ''}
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

      <ConfirmDialog
        open={Boolean(migrationPrompt)}
        onOpenChange={(open) => {
          if (!open) setMigrationPrompt(undefined);
        }}
        title={t('确认迁移历史配置账号')}
        description={t('将把 zhin.config.yml 中的 NapCat 账号导入持久化账号库，保留既有身份标识。')}
        confirmLabel={t('确认迁移并继续')}
        cancelLabel={t('取消')}
        onConfirm={async () => {
          if (migrationPrompt) {
            await migrationPrompt.retry();
          }
        }}
      />
    </div>
  );
}
