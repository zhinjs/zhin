import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Check,
  Copy,
  ExternalLink,
  Link2,
  MessageCircle,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  Wifi,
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
  Chip,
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
  usePageChrome,
  type ConsoleStatus,
} from '@zhin.js/console-ui';
import { DISCORD_MESSAGES, pickI18nText } from './messages.js';
import {
  BASIC_DISCORD_INTENT_BITS,
  buildDiscordInviteUrl,
  buildInteractionsPreviewUrl,
  callDiscordConsoleRpc,
  callDiscordPluginRpc,
  DEFAULT_DISCORD_INTENT_BITS,
  DISCORD_INTENT_OPTIONS,
  DISCORD_LOG_LEVEL_OPTIONS,
  DISCORD_MESSAGE_CONTENT_BIT,
  discordScopeHref,
  formatIntentBitsText,
  formatOnlineDuration,
  navigateSpa,
  normalizeDiscordStatus,
  normalizeDriftSummary,
  normalizeEndpointSummaries,
  parseIntentBitsText,
  PluginRpcError,
  prepareDiscordSubmission,
  resolveDiscordPluginId,
  type AdapterConsoleConfiguredEndpoint,
  type AdapterConsoleConnectionTest,
  type AdapterConsoleMutationResult,
  type AdapterConsoleRuntimeEndpoint,
  type AdapterConsoleRuntimeView,
  type AdapterConsoleStatus,
  type ConsoleEndpointSummary,
  type ConsoleLocale,
  type DiscordDriftSummary,
  type DiscordPermissionPreset,
} from './discordApi.js';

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
  readonly originalApplicationId?: string;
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
  connection: 'gateway' | 'interactions',
  defaultAppId = '',
): EditorState {
  return {
    mode: 'add',
    id: '',
    values: {
      connection,
      applicationId: defaultAppId,
      interactionsPath: '/discord/interactions',
      intents: formatIntentBitsText(DEFAULT_DISCORD_INTENT_BITS),
      logLevel: 'warn',
      'defaultActivity.type': 'PLAYING',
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
  const rawOriginal: Record<string, string> = { ...(configured?.values ?? {}) };
  const normalizedOriginal: Record<string, string> = { ...rawOriginal };
  if (rawOriginal.intents) {
    normalizedOriginal.intents = formatIntentBitsText(parseIntentBitsText(rawOriginal.intents));
  }
  const prefill: Record<string, string> = {};
  for (const [k, v] of Object.entries(normalizedOriginal)) {
    if (k !== 'token' && v !== '••••••') {
      prefill[k] = v;
    }
  }
  if (!prefill.connection) prefill.connection = 'gateway';
  if (!prefill.logLevel) prefill.logLevel = 'warn';
  return {
    mode: 'edit',
    instanceId: endpoint.instanceId,
    originalId: endpoint.endpointId,
    originalApplicationId: normalizedOriginal.applicationId ?? '',
    id: endpoint.endpointId,
    values: prefill,
    originalValues: normalizedOriginal,
    disablePrefix: normalizedOriginal.commandPrefix === '',
    baseGeneration: runtime.generation,
    baseRevision: runtime.revision,
  };
}

export default function DiscordWorkbench() {
  const { locale: rawLocale, t } = useLocale(DISCORD_MESSAGES);
  const locale: ConsoleLocale = rawLocale === 'en' ? 'en' : 'zh-CN';

  const [pluginId, setPluginId] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<AdapterConsoleStatus | undefined>(undefined);
  const [endpoints, setEndpoints] = useState<ConsoleEndpointSummary[]>([]);
  const [drift, setDrift] = useState<DiscordDriftSummary | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | undefined>(undefined);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [notice, setNotice] = useState<PageNotice | undefined>(undefined);
  const [runtimeBlocked, setRuntimeBlocked] = useState(false);
  const [busyKey, setBusyKey] = useState<string | undefined>(undefined);

  const [inviteAppId, setInviteAppId] = useState('');
  const [invitePreset, setInvitePreset] = useState<DiscordPermissionPreset>('standard');
  const [inviteSlash, setInviteSlash] = useState(true);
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
      const resolvedId = pluginIdRef.current ?? (await resolveDiscordPluginId());
      if (!mountedRef.current) return;
      pluginIdRef.current = resolvedId;
      setPluginId(resolvedId);

      const endpointListPromise = callDiscordConsoleRpc<unknown>('endpoint.list').catch(() => ({ endpoints: [] }));
      const statusPromise = resolvedId
        ? callDiscordPluginRpc<unknown>(resolvedId, 'status')
        : Promise.resolve({});
      const driftPromise = resolvedId
        ? callDiscordPluginRpc<unknown>(resolvedId, 'endpoint-drift').catch(() => undefined)
        : Promise.resolve(undefined);

      const [rawStatus, rawEndpoints, rawDrift] = await Promise.all([
        statusPromise,
        endpointListPromise,
        driftPromise,
      ]);
      if (!mountedRef.current) return;

      const normalizedStatus = normalizeDiscordStatus(rawStatus);
      setStatus(normalizedStatus);
      setEndpoints(normalizeEndpointSummaries(rawEndpoints));
      setDrift(normalizeDriftSummary(rawDrift));
      setLoadError(undefined);
      if (explicit) setRuntimeBlocked(false);
      setUpdatedAt(Date.now());

      const firstAppId = normalizedStatus.configured.find((c) => c.values.applicationId)?.values.applicationId;
      if (firstAppId) {
        setInviteAppId((cur) => cur || firstAppId);
      }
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
      if (ep.adapter !== 'discord' && ep.endpoint?.adapter !== 'discord') continue;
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

  const gatewayStatusLabel = useMemo(() => {
    const discordSummaries = [...summaryMap.values()];
    if (discordSummaries.some((s) => s.transportState === 'reconnecting')) return t('重连中');
    if (discordSummaries.some((s) => s.transportState === 'connecting')) return t('连接中');
    if (discordSummaries.some((s) => (s.connected && s.status === 'online') || s.transportState === 'open')) {
      return t('Gateway 在线');
    }
    if ((status?.configured ?? []).some((c) => c.values.connection === 'interactions')) {
      return t('Interactions 就绪');
    }
    return t('待启动');
  }, [summaryMap, status, t]);

  const canManage = Boolean(runtime?.canManage);
  const canAdd = canManage && Boolean(status?.canAdd);
  const mutationLocked = !canManage || runtimeBlocked || Boolean(busyKey);

  const openAddDialog = useCallback((initialMode: 'gateway' | 'interactions' = 'gateway') => {
    setEditorError(undefined);
    setEditor(buildInitialAddState(runtime, initialMode, inviteAppId.trim()));
  }, [inviteAppId, runtime]);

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
        const result = await callDiscordPluginRpc<AdapterConsoleMutationResult>(pluginId, `endpoint-${action}`, {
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
    const isReplace = isEdit && (
      editor.id.trim() !== (editor.originalId ?? '')
      || (editor.values.applicationId ?? '').trim() !== (editor.originalApplicationId ?? '')
    );
    const prepared = prepareDiscordSubmission({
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
          const addRes = await callDiscordPluginRpc<AdapterConsoleMutationResult>(pluginId, 'endpoint-add', {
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
            await callDiscordPluginRpc<AdapterConsoleMutationResult>(pluginId, 'endpoint-start', {
              instanceId: created.instanceId,
              expectedGeneration: addRes.runtime.generation,
              expectedRevision: addRes.runtime.revision,
            });
          }
          if (!mountedRef.current) return;
          setEditor(undefined);
          setNotice({ tone: 'success', message: t('已保存并触发启动 Discord 账号。') });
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
      const result = await callDiscordConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
        adapter: 'discord',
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
        setNotice({ tone: 'success', message: t('已迁移现有 Discord 账号。') });
      },
    });
  };

  const headerActions = (
    <ContentStack direction="row" gap="tight" wrap align="center">
      {canAdd && !editor && (
        <Button type="button" variant="primary" size="sm" disabled={mutationLocked} onClick={() => openAddDialog('gateway')}>
          <Plus className="size-4" />
          {t('添加 Discord 机器人')}
        </Button>
      )}
    </ContentStack>
  );

  const chromeRegistered = usePageChrome({
    title: t('Discord 机器人'),
    description: t('管理 Discord Bot Token、Gateway / Interactions 模式、Intents 权限意图、指令前缀与 SDK 日志'),
    refresh: {
      onRefresh: () => void loadAll(true),
      onAutoRefresh: () => void loadAll(false),
      updatedAt,
      refreshing,
    },
    actions: headerActions,
  });

  const editorConnection = (editor?.values.connection ?? 'gateway') === 'interactions' ? 'interactions' : 'gateway';
  const editorReplacing = Boolean(
    editor && editor.mode === 'edit' && (
      editor.id.trim() !== (editor.originalId ?? '')
      || (editor.values.applicationId ?? '').trim() !== (editor.originalApplicationId ?? '')
    ),
  );
  const selectedIntentBits = useMemo(
    () => parseIntentBitsText(editor?.values.intents),
    [editor?.values.intents],
  );
  const effectiveIntentBits = selectedIntentBits.length > 0 ? selectedIntentBits : [...DEFAULT_DISCORD_INTENT_BITS];
  const editorHasMessageContent = effectiveIntentBits.includes(DISCORD_MESSAGE_CONTENT_BIT);

  const toggleIntentBit = (bit: number, enabled: boolean) => {
    setEditor((cur) => {
      if (!cur) return cur;
      const base = parseIntentBitsText(cur.values.intents);
      const next = enabled
        ? (base.includes(bit) ? base : [...base, bit])
        : base.filter((item) => item !== bit);
      return {
        ...cur,
        values: { ...cur.values, intents: formatIntentBitsText(next) },
      };
    });
  };

  const invitePreview = useMemo(
    () => buildDiscordInviteUrl({
      applicationId: inviteAppId,
      preset: invitePreset,
      includeSlashCommands: inviteSlash,
    }),
    [inviteAppId, invitePreset, inviteSlash],
  );
  const fieldLookup = useMemo(
    () => new Map((status?.fields ?? []).map((f) => [f.key, f])),
    [status],
  );
  const interactionsPreviewUrl = buildInteractionsPreviewUrl(editor?.values.interactionsPath);

  return (
    <PageShell layout="stack" width="data">
      {!chromeRegistered && (
        <PageHeader
          title={t('Discord 机器人')}
          description={t('管理 Discord Bot Token、Gateway / Interactions 模式、Intents 权限意图、指令前缀与 SDK 日志')}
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

      <StatGrid label={t('Discord 状态总览')}>
        <StatCard
          icon={Bot}
          label={t('已配置账号')}
          value={totalAccounts}
          sub={t('总计 {0} 个实例', totalAccounts)}
        />
        <StatCard
          icon={MessageCircle}
          label={t('在线连接')}
          value={onlineCount}
          sub={t('运行中 {0} / {1}', onlineCount, totalAccounts)}
        />
        <StatCard
          icon={Wifi}
          label={t('Gateway 状态')}
          value={gatewayStatusLabel}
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
        title={t('Developer Portal 指引与 OAuth2 邀请生成')}
        description={t('完成 Discord 应用创建、Message Content Intent 授权并一键生成机器人入群邀请链接。')}
      >
        <Card>
          <CardHeader>
            <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
              <ContentStack gap="tight">
                <CardTitle>{t('步骤 1 · 创建应用并开启 Message Content Intent')}</CardTitle>
                <CardDescription>
                  {t('前往 Discord Developer Portal 创建应用，在「Bot」页重置并复制 Token，在「General Information」复制 Application ID。')}
                </CardDescription>
              </ContentStack>
              <Button asChild variant="outline" size="sm">
                <a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer">
                  <ExternalLink className="size-4" />
                  {t('前往 Developer Portal')}
                </a>
              </Button>
            </ContentStack>
          </CardHeader>
          <CardContent>
            <ContentStack gap="stack">
              <Alert variant="warning">
                <AlertDescription>
                  <ContentStack direction="row" gap="tight" align="center">
                    <ShieldAlert className="size-4" />
                    <span>{t('务必在 Bot 页开启 MESSAGE CONTENT INTENT（读取频道消息正文必填）；若需监听成员进退，请一并开启 SERVER MEMBERS INTENT。')}</span>
                  </ContentStack>
                </AlertDescription>
              </Alert>

              <ContentStack gap="tight">
                <h3 className="console-section-title">{t('步骤 2 · OAuth2 机器人邀请链接预览')}</h3>
                <Grid min="16rem">
                  <FormField
                    label={t('Application ID (用于生成邀请链接)')}
                    htmlFor="discord-invite-app-id"
                    hint={!invitePreview.hasValidClientId ? t('未输入有效 Application ID 时链接仅作模板展示。') : undefined}
                  >
                    <Input
                      id="discord-invite-app-id"
                      value={inviteAppId}
                      placeholder={t('输入 17-20 位数字 Application ID')}
                      onChange={(e) => setInviteAppId(e.target.value)}
                    />
                  </FormField>

                  <FormField label={t('权限预设')} htmlFor="discord-invite-preset">
                    <SelectField
                      id="discord-invite-preset"
                      value={invitePreset}
                      onValueChange={(val) => {
                        if (val === 'standard' || val === 'minimal' || val === 'admin') {
                          setInvitePreset(val);
                        }
                      }}
                      options={[
                        { value: 'standard', label: t('标准频道对话（收发/附件/回复/线程）') },
                        { value: 'minimal', label: t('精简响应（查看/发送/历史/反应）') },
                        { value: 'admin', label: t('服务器管理员 (Administrator)') },
                      ]}
                    />
                  </FormField>
                </Grid>

                <ContentStack direction="row" gap="tight" align="center">
                  <Checkbox
                    id="discord-invite-slash"
                    checked={inviteSlash}
                    onCheckedChange={(checked) => setInviteSlash(checked === true)}
                  />
                  <label htmlFor="discord-invite-slash" className="console-form-field-hint cursor-pointer">
                    {t('附加 applications.commands（支持斜杠命令）')}
                  </label>
                </ContentStack>

                <FormField label={t('OAuth2 邀请链接预览')}>
                  <ContentStack gap="tight">
                    <CodeText className="break-all">{invitePreview.url}</CodeText>
                    <ContentStack direction="row" gap="tight" wrap>
                      <Button type="button" variant="outline" size="sm" onClick={() => copyText('invite-url', invitePreview.url)}>
                        {copiedKey === 'invite-url' ? <Check className="size-4" /> : <Copy className="size-4" />}
                        {copiedKey === 'invite-url' ? t('已复制') : t('复制邀请链接')}
                      </Button>
                      {invitePreview.hasValidClientId && (
                        <Button asChild variant="outline" size="sm">
                          <a href={invitePreview.url} target="_blank" rel="noreferrer">
                            <Link2 className="size-4" />
                            {t('打开邀请页面')}
                          </a>
                        </Button>
                      )}
                      {canAdd && (
                        <>
                          <Button type="button" variant="soft" size="sm" disabled={mutationLocked} onClick={() => openAddDialog('gateway')}>
                            <Plus className="size-4" />
                            {t('按 Gateway 模式创建')}
                          </Button>
                          <Button type="button" variant="outline" size="sm" disabled={mutationLocked} onClick={() => openAddDialog('interactions')}>
                            <Plus className="size-4" />
                            {t('按 Interactions 模式创建')}
                          </Button>
                        </>
                      )}
                    </ContentStack>
                  </ContentStack>
                </FormField>
              </ContentStack>
            </ContentStack>
          </CardContent>
        </Card>
      </Section>

      {drift && drift.configOnly.length > 0 && (
        <Section title={t('配置文件同步提示')}>
          <Alert>
            <AlertDescription>
              <ContentStack gap="tight">
                <span>{t('检测到 {0} 个仅在 zhin.config.yml 中声明的 Discord 账号，可一键导入数据库纳管。', drift.configOnly.length)}</span>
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
        description={t('查看各 Discord 机器人 Gateway / Interactions 状态、Intents 权限与直达会话入口。')}
      >
        {loading && !status ? (
          <LoadingBlock label={t('正在加载 Discord 账号…')} lines={3} />
        ) : runtimeEndpoints.length > 0 ? (
          <Grid min="22rem">
            {runtimeEndpoints.map((rt) => {
              const configured = configuredMap.byInstance.get(rt.instanceId) ?? configuredMap.byId.get(rt.endpointId);
              const cfgValues = configured?.values ?? {};
              const summary = summaryMap.get(rt.canonicalId) ?? summaryMap.get(rt.endpointId);
              const state = summarizeStatus(summary, rt, t);
              const mode = cfgValues.connection === 'interactions' ? 'interactions' : 'gateway';
              const logLevel = cfgValues.logLevel || 'warn';
              const prefix = cfgValues.commandPrefix;
              const prefixLabel = prefix === undefined ? t('全局默认') : prefix === '' ? t('已禁用前缀') : prefix;
              const parsedIntents = parseIntentBitsText(cfgValues.intents);
              const missingContentIntent = mode === 'gateway' && parsedIntents.length > 0 && !parsedIntents.includes(DISCORD_MESSAGE_CONTENT_BIT);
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
                        <Badge variant={mode === 'interactions' ? 'info' : 'secondary'}>
                          {mode === 'interactions' ? 'Interactions' : 'Gateway'}
                        </Badge>
                        <Badge variant="outline">{logLevel}</Badge>
                        {missingContentIntent && <Badge variant="warning">{t('缺少 MessageContent')}</Badge>}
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
                            value: mode === 'interactions' ? 'Interactions' : 'Gateway WebSocket',
                          },
                          {
                            key: 'gatewayState',
                            label: t('Gateway 传输'),
                            value: summary?.transportState ?? (rt.started ? 'open' : 'idle'),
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
                          ...(mode === 'gateway'
                            ? [{
                              key: 'intents',
                              label: t('Intents 意图'),
                              value: parsedIntents.length > 0
                                ? t('已选 {0} 项 Intents', parsedIntents.length)
                                : t('默认 Intents（含消息正文）'),
                            }]
                            : [{
                              key: 'interactionsPath',
                              label: t('Interactions 路径'),
                              value: <CodeText className="break-all">{cfgValues.interactionsPath || '/discord/interactions'}</CodeText>,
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
                            ...(cfgValues.applicationId ? [{ key: 'applicationId', label: 'Application ID', value: <CodeText className="break-all">{cfgValues.applicationId}</CodeText> }] : []),
                            ...(cfgValues['defaultActivity.name'] ? [{
                              key: 'activity',
                              label: t('状态活动'),
                              value: `${cfgValues['defaultActivity.type'] || 'PLAYING'} · ${cfgValues['defaultActivity.name']}`,
                            }] : []),
                            ...(cfgValues['restApiProxy.port'] ? [{ key: 'restProxy', label: t('REST 代理'), value: `127.0.0.1:${cfgValues['restApiProxy.port']}` }] : []),
                            ...(cfgValues.gatewayFaultProxyUrl ? [{ key: 'gwProxy', label: t('Gateway 代理'), value: <CodeText className="break-all">{cfgValues.gatewayFaultProxyUrl}</CodeText> }] : []),
                          ]}
                        />
                      </Disclosure>
                    </ContentStack>
                  </CardContent>
                  <CardFooter>
                    <ContentStack direction="row" gap="tight" wrap align="center">
                      <Button asChild variant="outline" size="sm">
                        <a
                          href={discordScopeHref(rt.endpointId)}
                          onClick={(event) => navigateSpa(discordScopeHref(rt.endpointId), event)}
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
              const mode = entry.values.connection === 'interactions' ? 'interactions' : 'gateway';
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
                        { key: 'mode', label: t('传输模式'), value: mode === 'interactions' ? 'Interactions' : 'Gateway' },
                        { key: 'logLevel', label: t('SDK 日志'), value: entry.values.logLevel || 'warn' },
                        { key: 'prefix', label: t('指令前缀'), value: entry.values.commandPrefix ?? t('全局默认') },
                      ]}
                    />
                  </CardContent>
                  <CardFooter>
                    <ContentStack direction="row" gap="tight" wrap>
                      <Button asChild variant="outline" size="sm">
                        <a href={discordScopeHref(entry.id)} onClick={(event) => navigateSpa(discordScopeHref(entry.id), event)}>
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
            icon={Bot}
            title={t('尚未配置 Discord 机器人')}
            description={t('添加 Discord Bot Token 并配置好 Intents，即可连接服务器与私信频道。')}
            action={
              canAdd
                ? {
                  label: t('添加 Discord 机器人'),
                  variant: 'soft',
                  icon: Plus,
                  disabled: mutationLocked,
                  onSelect: () => openAddDialog('gateway'),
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
                ? (editorReplacing ? t('替换 Discord 机器人') : t('编辑 Discord 机器人'))
                : t('添加 Discord 机器人')}
            </DialogTitle>
            <DialogDescription>
              {editor?.mode === 'edit'
                ? t('账号「{0}」配置编辑', editor.originalId ?? editor.id)
                : t('填写 Discord Bot Token 与 Intents，连接 Discord 服务器并开放直达会话。')}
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
                htmlFor="discord-field-id"
                required
                hint={editor.mode === 'edit' ? t('更换账号 ID 或 Application ID 将创建新身份并停用原实例。') : t('用于在控制台区分多个 Discord 机器人实例。')}
              >
                <Input
                  id="discord-field-id"
                  value={editor.id}
                  placeholder={t('例如 discord-main')}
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
                    { value: 'gateway', label: 'Gateway' },
                    { value: 'interactions', label: 'Interactions' },
                  ]}
                />
              </FormField>

              <FormField
                label={t('Bot Token (机器人令牌)')}
                htmlFor="discord-field-token"
                required={editor.mode === 'add' || editorReplacing}
                hint={editor.mode === 'edit' && editor.originalValues.token === '••••••' ? t('已配置（留空保持不变）') : undefined}
              >
                <Input
                  id="discord-field-token"
                  type="password"
                  autoComplete="off"
                  value={editor.values.token ?? ''}
                  placeholder={editor.mode === 'edit' && editor.originalValues.token === '••••••' ? t('已配置（留空保持不变）') : t('MTIzNDU2Nzg5MDEyMzQ1Njc4OQ.G...')}
                  disabled={Boolean(busyKey)}
                  onChange={(e) => setEditor((cur) => (
                    cur ? { ...cur, values: { ...cur.values, token: e.target.value } } : cur
                  ))}
                />
              </FormField>

              {editorConnection === 'gateway' ? (
                <Card>
                  <CardContent>
                    <ContentStack gap="stack">
                      <FormField
                        label={t('Gateway Intents (权限意图)')}
                        hint={!editorHasMessageContent ? t('提示：未勾选 MessageContent (32768) 将导致服务器普通频道消息内容为空。') : undefined}
                      >
                        <ContentStack gap="tight">
                          <ContentStack direction="row" gap="tight" wrap>
                            <Chip
                              type="button"
                              pressed={formatIntentBitsText(selectedIntentBits) === formatIntentBitsText(DEFAULT_DISCORD_INTENT_BITS)}
                              onClick={() => setEditor((cur) => (
                                cur ? { ...cur, values: { ...cur.values, intents: formatIntentBitsText(DEFAULT_DISCORD_INTENT_BITS) } } : cur
                              ))}
                            >
                              {t('推荐默认 (含消息正文)')}
                            </Chip>
                            <Chip
                              type="button"
                              pressed={formatIntentBitsText(selectedIntentBits) === formatIntentBitsText(BASIC_DISCORD_INTENT_BITS)}
                              onClick={() => setEditor((cur) => (
                                cur ? { ...cur, values: { ...cur.values, intents: formatIntentBitsText(BASIC_DISCORD_INTENT_BITS) } } : cur
                              ))}
                            >
                              {t('基础对话')}
                            </Chip>
                            <Chip
                              type="button"
                              pressed={selectedIntentBits.length === 0}
                              onClick={() => setEditor((cur) => (
                                cur ? { ...cur, values: { ...cur.values, intents: '' } } : cur
                              ))}
                            >
                              {t('清空自定义 (沿用默认)')}
                            </Chip>
                          </ContentStack>

                          <ContentStack gap="tight">
                            {DISCORD_INTENT_OPTIONS.map((opt) => (
                              <ContentStack key={opt.key} direction="row" gap="tight" align="center">
                                <Checkbox
                                  id={`discord-intent-${opt.bit}`}
                                  checked={selectedIntentBits.includes(opt.bit)}
                                  disabled={Boolean(busyKey)}
                                  onCheckedChange={(checked) => toggleIntentBit(opt.bit, checked === true)}
                                />
                                <label htmlFor={`discord-intent-${opt.bit}`} className="console-form-field-hint cursor-pointer">
                                  {t(opt.messageKey)}
                                </label>
                              </ContentStack>
                            ))}
                          </ContentStack>

                          <FormField label={t('Intents 原始位值（逗号分隔整数）')} htmlFor="discord-field-intents-raw">
                            <Input
                              id="discord-field-intents-raw"
                              value={editor.values.intents ?? ''}
                              placeholder="1,512,32768,4096,2,1024"
                              disabled={Boolean(busyKey)}
                              onChange={(e) => setEditor((cur) => (
                                cur ? { ...cur, values: { ...cur.values, intents: e.target.value } } : cur
                              ))}
                            />
                          </FormField>
                        </ContentStack>
                      </FormField>
                    </ContentStack>
                  </CardContent>
                </Card>
              ) : (
                <Card>
                  <CardContent>
                    <ContentStack gap="stack">
                      <FormField label={t('Interactions 回调预览')}>
                        <ContentStack direction="row" gap="tight" align="center" wrap>
                          <CodeText className="break-all">{interactionsPreviewUrl}</CodeText>
                          <Button type="button" variant="outline" size="sm" onClick={() => copyText('interactions-url', interactionsPreviewUrl)}>
                            {copiedKey === 'interactions-url' ? <Check className="size-4" /> : <Copy className="size-4" />}
                            {copiedKey === 'interactions-url' ? t('已复制') : t('复制回调地址')}
                          </Button>
                        </ContentStack>
                      </FormField>

                      <FormField label={t('Application ID (应用 ID)')} htmlFor="discord-field-appId" required>
                        <Input
                          id="discord-field-appId"
                          value={editor.values.applicationId ?? ''}
                          placeholder="123456789012345678"
                          disabled={Boolean(busyKey)}
                          onChange={(e) => setEditor((cur) => (
                            cur ? { ...cur, values: { ...cur.values, applicationId: e.target.value } } : cur
                          ))}
                        />
                      </FormField>

                      <FormField label={t('Ed25519 公钥 (Public Key)')} htmlFor="discord-field-publicKey" required>
                        <Input
                          id="discord-field-publicKey"
                          value={editor.values.publicKey ?? ''}
                          placeholder={t('64 位十六进制公钥字符串')}
                          disabled={Boolean(busyKey)}
                          onChange={(e) => setEditor((cur) => (
                            cur ? { ...cur, values: { ...cur.values, publicKey: e.target.value } } : cur
                          ))}
                        />
                      </FormField>

                      <FormField label={t('Interactions 本地路由')} htmlFor="discord-field-interactionsPath">
                        <Input
                          id="discord-field-interactionsPath"
                          value={editor.values.interactionsPath ?? '/discord/interactions'}
                          placeholder="/discord/interactions"
                          disabled={Boolean(busyKey)}
                          onChange={(e) => setEditor((cur) => (
                            cur ? { ...cur, values: { ...cur.values, interactionsPath: e.target.value } } : cur
                          ))}
                        />
                      </FormField>
                    </ContentStack>
                  </CardContent>
                </Card>
              )}

              <Grid min="13rem">
                <FormField
                  label={t('指令前缀')}
                  htmlFor="discord-field-commandPrefix"
                  hint={t('仅用于该账号的指令触发前缀（如 / 或 !）；留空则沿用全局配置。')}
                >
                  <ContentStack gap="tight">
                    <Input
                      id="discord-field-commandPrefix"
                      value={editor.disablePrefix ? '' : (editor.values.commandPrefix ?? '')}
                      placeholder="/ !"
                      disabled={Boolean(busyKey) || editor.disablePrefix}
                      onChange={(e) => setEditor((cur) => (
                        cur ? { ...cur, values: { ...cur.values, commandPrefix: e.target.value } } : cur
                      ))}
                    />
                    <ContentStack direction="row" gap="tight" align="center">
                      <Checkbox
                        id="discord-disable-prefix"
                        checked={editor.disablePrefix}
                        disabled={Boolean(busyKey)}
                        onCheckedChange={(checked) => setEditor((cur) => (
                          cur ? { ...cur, disablePrefix: checked === true } : cur
                        ))}
                      />
                      <label htmlFor="discord-disable-prefix" className="console-form-field-hint cursor-pointer">
                        {t('禁用此账号的指令前缀（仅响应 @提及或私聊）')}
                      </label>
                    </ContentStack>
                  </ContentStack>
                </FormField>

                <FormField label={t('SDK 日志级别（4 档）')} htmlFor="discord-field-logLevel">
                  <SelectField
                    id="discord-field-logLevel"
                    value={editor.values.logLevel ?? 'warn'}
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
                      return DISCORD_LOG_LEVEL_OPTIONS.map((opt) => ({
                        value: opt.value,
                        label: locale === 'en' ? opt.enLabel : opt.zhLabel,
                      }));
                    })()}
                  />
                </FormField>
              </Grid>

              <Disclosure summary={t('高级参数（状态活动与网络代理）')}>
                <ContentStack gap="stack">
                  <Grid min="13rem">
                    <FormField label={t('状态活动名称')} htmlFor="discord-field-activity-name">
                      <Input
                        id="discord-field-activity-name"
                        value={editor.values['defaultActivity.name'] ?? ''}
                        placeholder={t('与 Zhin 对话中')}
                        disabled={Boolean(busyKey)}
                        onChange={(e) => setEditor((cur) => (
                          cur ? { ...cur, values: { ...cur.values, 'defaultActivity.name': e.target.value } } : cur
                        ))}
                      />
                    </FormField>

                    <FormField label={t('状态活动类型')} htmlFor="discord-field-activity-type">
                      <SelectField
                        id="discord-field-activity-type"
                        value={editor.values['defaultActivity.type'] ?? 'PLAYING'}
                        disabled={Boolean(busyKey)}
                        onValueChange={(val) => setEditor((cur) => (
                          cur ? { ...cur, values: { ...cur.values, 'defaultActivity.type': val } } : cur
                        ))}
                        options={[
                          { value: 'PLAYING', label: 'PLAYING' },
                          { value: 'STREAMING', label: 'STREAMING' },
                          { value: 'LISTENING', label: 'LISTENING' },
                          { value: 'WATCHING', label: 'WATCHING' },
                          { value: 'COMPETING', label: 'COMPETING' },
                        ]}
                      />
                    </FormField>

                    <FormField label={t('状态直播链接')} htmlFor="discord-field-activity-url" full>
                      <Input
                        id="discord-field-activity-url"
                        value={editor.values['defaultActivity.url'] ?? ''}
                        placeholder="https://twitch.tv/..."
                        disabled={Boolean(busyKey)}
                        onChange={(e) => setEditor((cur) => (
                          cur ? { ...cur, values: { ...cur.values, 'defaultActivity.url': e.target.value } } : cur
                        ))}
                      />
                    </FormField>

                    {editorConnection === 'gateway' ? (
                      <>
                        <FormField label={t('REST API 回环代理端口')} htmlFor="discord-field-rest-proxy">
                          <Input
                            id="discord-field-rest-proxy"
                            type="number"
                            value={editor.values['restApiProxy.port'] ?? ''}
                            placeholder="7890"
                            disabled={Boolean(busyKey)}
                            onChange={(e) => setEditor((cur) => (
                              cur ? { ...cur, values: { ...cur.values, 'restApiProxy.port': e.target.value } } : cur
                            ))}
                          />
                        </FormField>

                        <FormField label={t('Gateway 代理地址')} htmlFor="discord-field-gw-proxy">
                          <Input
                            id="discord-field-gw-proxy"
                            value={editor.values.gatewayFaultProxyUrl ?? ''}
                            placeholder="ws://127.0.0.1:7890"
                            disabled={Boolean(busyKey)}
                            onChange={(e) => setEditor((cur) => (
                              cur ? { ...cur, values: { ...cur.values, gatewayFaultProxyUrl: e.target.value } } : cur
                            ))}
                          />
                        </FormField>
                      </>
                    ) : (
                      <p className="console-form-field-hint">
                        {t('仅在 Gateway 模式下支持代理配置；Interactions 模式由 Host HTTP 接收入站。')}
                      </p>
                    )}
                  </Grid>
                </ContentStack>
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
        description={deleteTarget ? t('确定删除 Discord 账号「{0}」吗？该账号 Gateway/Interactions 服务将被停止并移除。', deleteTarget.endpointId) : undefined}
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
