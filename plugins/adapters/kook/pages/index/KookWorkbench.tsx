import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Cloud,
  Copy,
  ExternalLink,
  Gamepad2,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Trash2,
  Webhook,
} from 'lucide-react';
import { useLocale } from '@zhin.js/client';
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
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Chip,
  CodeText,
  ConfirmDialog,
  ContentStack,
  Disclosure,
  EmptyState,
  ErrorAlert,
  FormField,
  Grid,
  Input,
  KeyValueList,
  LoadingBlock,
  MasterDetailWorkbench,
  PipelineFlow,
  StatusBadge,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  WorkbenchDrawer,
  WorkbenchHero,
  usePageChrome,
  type ConsoleStatus,
  type KeyValueItem,
  type PipelineStep,
  type PipelineStepStatus,
  type WorkbenchStatusTone,
} from '@zhin.js/console-ui';
import { KookAccountForm, type KookEditorState } from './KookAccountForm.js';
import { KOOK_MESSAGES } from './messages.js';
import {
  buildWebhookPreviewUrl,
  callKookConsoleRpc,
  callKookPluginRpc,
  formatOnlineDuration,
  importKookEndpoint,
  KOOK_LOG_LEVEL_OPTIONS,
  kookScopeHref,
  navigateSpa,
  normalizeDriftSummary,
  normalizeEndpointSummaries,
  normalizeKookStatus,
  PluginRpcError,
  prepareKookSubmission,
  resolveKookPluginId,
  testKookEndpoint,
  writebackKookEndpoints,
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
const KOOK_DEV_PORTAL_URL = 'https://developer.kookapp.cn/app/index';

export interface KookWorkbenchProps {
  readonly initialStatus?: unknown;
  readonly initialEndpoints?: unknown;
  readonly initialDrift?: unknown;
  readonly initialTestFeedback?: Readonly<Record<string, AdapterConsoleConnectionTest>>;
  readonly pluginIdOverride?: string;
  readonly localeOverride?: ConsoleLocale;
}

interface PageNotice {
  readonly tone: 'success' | 'destructive' | 'warning';
  readonly message: string;
}

interface KookMergedAccount {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId?: string;
  readonly desiredEnabled: boolean;
  readonly started: boolean;
  readonly retiring: boolean;
  readonly values: Readonly<Record<string, string>>;
  readonly runtimeEndpoint?: AdapterConsoleRuntimeEndpoint;
  readonly summary?: ConsoleEndpointSummary;
}

function summarizeStatus(
  summary: ConsoleEndpointSummary | undefined,
  runtimeEndpoint: AdapterConsoleRuntimeEndpoint | undefined,
  t: (zh: string, ...args: readonly (string | number)[]) => string,
): {
  readonly badge: ConsoleStatus;
  readonly railTone: WorkbenchStatusTone;
  readonly pulse: boolean;
  readonly label: string;
} {
  if (summary?.pendingLogin || summary?.phase === 'awaiting_assist') {
    return { badge: 'warning', railTone: 'warning', pulse: true, label: t('等待登录') };
  }
  if (summary?.connected && summary.status === 'online') {
    return { badge: 'ok', railTone: 'online', pulse: true, label: t('在线') };
  }
  if (summary?.phase === 'retrying') {
    return { badge: 'warning', railTone: 'warning', pulse: true, label: t('重连等待') };
  }
  if (summary?.phase === 'failed' || (runtimeEndpoint?.execution?.status === 'failed' && runtimeEndpoint.execution.action === 'start')) {
    return { badge: 'danger', railTone: 'danger', pulse: false, label: t('启动失败') };
  }
  if (summary?.phase === 'starting' || (runtimeEndpoint?.execution?.status === 'pending' && runtimeEndpoint.execution.action === 'start')) {
    return { badge: 'progress', railTone: 'warning', pulse: true, label: t('启动中') };
  }
  if (summary?.transportState === 'connecting') {
    return { badge: 'progress', railTone: 'warning', pulse: true, label: t('连接中') };
  }
  if (summary?.transportState === 'reconnecting') {
    return { badge: 'warning', railTone: 'warning', pulse: true, label: t('重连中') };
  }
  if (summary?.transportState === 'stopped' || (runtimeEndpoint && !runtimeEndpoint.desiredEnabled)) {
    return { badge: 'neutral', railTone: 'idle', pulse: false, label: t('已停止') };
  }
  if (summary?.transportState === 'open') {
    return { badge: 'ok', railTone: 'online', pulse: true, label: t('已连接') };
  }
  if (summary?.transportState === 'closed') {
    return { badge: 'danger', railTone: 'danger', pulse: false, label: t('已断开') };
  }
  if (summary?.transportState === 'idle') {
    return { badge: 'neutral', railTone: 'idle', pulse: false, label: t('未连接') };
  }
  if (runtimeEndpoint?.started) {
    return { badge: 'ok', railTone: 'online', pulse: true, label: t('启用中') };
  }
  return { badge: 'neutral', railTone: 'idle', pulse: false, label: t('离线') };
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
  defaultWebhookPath = '/kook/webhook',
): KookEditorState {
  return {
    mode: 'add',
    id: '',
    values: {
      connection,
      webhookPath: defaultWebhookPath,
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
  account: KookMergedAccount,
  runtime: AdapterConsoleRuntimeView | undefined,
): KookEditorState {
  const originalValues: Record<string, string> = { ...account.values };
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
    instanceId: account.instanceId,
    originalId: account.id,
    id: account.id,
    values: prefill,
    originalValues,
    disablePrefix: originalValues.commandPrefix === '',
    baseGeneration: runtime?.generation ?? 0,
    baseRevision: runtime?.revision ?? null,
  };
}

export default function KookWorkbench({
  initialStatus,
  initialEndpoints,
  initialDrift,
  initialTestFeedback,
  pluginIdOverride,
  localeOverride,
}: KookWorkbenchProps = {}) {
  const { locale: detectedLocale, t: rawT } = useLocale(KOOK_MESSAGES);
  const locale: ConsoleLocale = localeOverride ?? (detectedLocale === 'en' ? 'en' : 'zh-CN');
  const t = useCallback((zh: string, ...args: readonly (string | number)[]) => {
    if (localeOverride) {
      const template = localeOverride === 'en' ? (KOOK_MESSAGES[zh] ?? zh) : zh;
      return template.replace(/\{(\d+)\}/gu, (_m, i) => String(args[Number(i)] ?? ''));
    }
    return rawT(zh, ...args);
  }, [localeOverride, rawT]);

  const hasInitialSnapshot = initialStatus !== undefined
    || initialEndpoints !== undefined
    || initialDrift !== undefined;

  const [pluginId, setPluginId] = useState<string | undefined>(pluginIdOverride);
  const [status, setStatus] = useState<AdapterConsoleStatus>(() => normalizeKookStatus(initialStatus ?? {}));
  const [endpoints, setEndpoints] = useState<ConsoleEndpointSummary[]>(() =>
    normalizeEndpointSummaries(initialEndpoints ?? {}),
  );
  const [drift, setDrift] = useState<KookDriftSummary | undefined>(() =>
    initialDrift !== undefined ? normalizeDriftSummary(initialDrift) : undefined,
  );
  const [loading, setLoading] = useState(!hasInitialSnapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<PageNotice | undefined>(undefined);
  const [runtimeBlocked, setRuntimeBlocked] = useState(false);
  const [busyKey, setBusyKey] = useState<string | undefined>(undefined);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stageTab, setStageTab] = useState<'runtime' | 'guide'>('runtime');
  const [previewMode, setPreviewMode] = useState<'websocket' | 'webhook'>('websocket');
  const [guideWebhookPath, setGuideWebhookPath] = useState('/kook/webhook');
  const [copiedKey, setCopiedKey] = useState<string | undefined>(undefined);

  const [editor, setEditor] = useState<KookEditorState | undefined>(undefined);
  const [editorError, setEditorError] = useState<string | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<KookMergedAccount | undefined>(undefined);
  const [pendingMigration, setPendingMigration] = useState<{
    readonly ids: readonly string[];
    readonly execute: () => Promise<void>;
  } | undefined>(undefined);
  const [testResults, setTestResults] = useState<Record<string, AdapterConsoleConnectionTest>>(
    () => (initialTestFeedback ? { ...initialTestFeedback } : {}),
  );
  const [now, setNow] = useState(() => Date.now());

  const mountedRef = useRef(true);
  const pluginIdRef = useRef<string | undefined>(pluginIdOverride);

  usePageChrome({ title: status.displayName || 'KOOK' });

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

      const [rawStatus, rawEndpoints, rawDrift] = await Promise.all([
        resolvedId ? callKookPluginRpc<unknown>(resolvedId, 'status') : Promise.resolve({}),
        callKookConsoleRpc<unknown>('endpoint.list').catch(() => ({ endpoints: [] })),
        resolvedId ? callKookPluginRpc<unknown>(resolvedId, 'endpoint-drift').catch(() => undefined) : Promise.resolve(undefined),
      ]);
      if (!mountedRef.current) return;

      setStatus(normalizeKookStatus(rawStatus));
      setEndpoints(normalizeEndpointSummaries(rawEndpoints));
      setDrift(normalizeDriftSummary(rawDrift));
      setLoadError(undefined);
      if (explicit) setRuntimeBlocked(false);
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
    if (hasInitialSnapshot) return;
    void loadAll(false);
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        void loadAll(false);
      }
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [hasInitialSnapshot, loadAll]);

  const runtime = status.runtime;
  const runtimeEndpoints = useMemo(
    () => (runtime?.endpoints ?? []).filter((item) => !item.removed),
    [runtime],
  );
  const configuredMap = useMemo(() => {
    const byInstance = new Map<string, AdapterConsoleConfiguredEndpoint>();
    const byId = new Map<string, AdapterConsoleConfiguredEndpoint>();
    for (const item of status.configured) {
      if (item.instanceId) byInstance.set(item.instanceId, item);
      byId.set(item.id, item);
    }
    return { byInstance, byId };
  }, [status.configured]);

  const summaryMap = useMemo(() => {
    const map = new Map<string, ConsoleEndpointSummary>();
    for (const ep of endpoints) {
      if (ep.adapter !== 'kook' && ep.endpoint?.adapter !== 'kook') continue;
      if (ep.name) map.set(ep.name, ep);
      if (ep.endpoint?.id) map.set(ep.endpoint.id, ep);
    }
    return map;
  }, [endpoints]);

  const accounts = useMemo<readonly KookMergedAccount[]>(() => {
    if (runtimeEndpoints.length > 0) {
      return runtimeEndpoints.map((rt) => {
        const cfg = configuredMap.byInstance.get(rt.instanceId) ?? configuredMap.byId.get(rt.endpointId);
        return {
          id: rt.endpointId,
          instanceId: rt.instanceId,
          canonicalId: rt.canonicalId,
          desiredEnabled: rt.desiredEnabled,
          started: rt.started,
          retiring: rt.retiring === true,
          values: cfg?.values ?? {},
          runtimeEndpoint: rt,
          summary: summaryMap.get(rt.canonicalId) ?? summaryMap.get(rt.endpointId),
        };
      });
    }
    return status.configured.map((cfg) => {
      const summary = summaryMap.get(cfg.id);
      const running = status.running.some((item) => item.id === cfg.id);
      return {
        id: cfg.id,
        ...(cfg.instanceId ? { instanceId: cfg.instanceId } : {}),
        desiredEnabled: Boolean(summary?.connected || running),
        started: Boolean(summary?.connected || running),
        retiring: false,
        values: cfg.values ?? {},
        summary,
      };
    });
  }, [runtimeEndpoints, configuredMap, summaryMap, status.configured, status.running]);

  const selectedAccount = useMemo(() => {
    if (accounts.length === 0) return undefined;
    if (selectedId) {
      const matched = accounts.find((acc) => acc.id === selectedId || acc.instanceId === selectedId);
      if (matched) return matched;
    }
    return accounts[0];
  }, [accounts, selectedId]);

  const stats = useMemo(() => {
    let online = 0;
    let ws = 0;
    let webhook = 0;
    let proxy = 0;
    let starting = 0;
    let failed = 0;
    for (const acc of accounts) {
      const isWebhook = acc.values.connection === 'webhook';
      if (isWebhook) webhook += 1;
      else ws += 1;
      if (acc.values['apiProxy.port'] || acc.values['streamProxy.port']) proxy += 1;
      const st = summarizeStatus(acc.summary, acc.runtimeEndpoint, t);
      if (st.railTone === 'online') online += 1;
      else if (st.railTone === 'danger') failed += 1;
      else if (st.railTone === 'warning') starting += 1;
    }
    return { online, ws, webhook, proxy, starting, failed };
  }, [accounts, t]);

  const canManage = Boolean(runtime?.canManage);
  const canAdd = canManage && Boolean(status.canAdd);
  const mutationLocked = !canManage || runtimeBlocked || Boolean(busyKey);

  const openAddDialog = useCallback((initialMode: 'websocket' | 'webhook' = 'websocket', customWebhookPath?: string) => {
    setEditorError(undefined);
    setEditor(buildInitialAddState(runtime, initialMode, customWebhookPath || '/kook/webhook'));
  }, [runtime]);

  const openEditDialog = useCallback((account: KookMergedAccount) => {
    setEditorError(undefined);
    setEditor(buildInitialEditState(account, runtime));
  }, [runtime]);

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
      readonly onSuccess?: (result: AdapterConsoleMutationResult) => void | Promise<void>;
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
        await options?.onSuccess?.(result);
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
        ids: status.configured.map((item) => item.id),
        execute: () => execute(true),
      });
      return;
    }

    await execute(false);
  }, [loadAll, pluginId, runtime, runtimeBlocked, status.configured, t]);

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
          setSelectedId(id);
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
          ids: status.configured.map((item) => item.id),
          execute: () => perform(true),
        });
        return;
      }
      await perform(false);
      return;
    }

    const action = !isEdit ? 'add' : isReplace ? 'replace' : 'update';
    const targetId = editor.id.trim();
    const prevAccount = isReplace && editor.instanceId
      ? accounts.find((acc) => acc.instanceId === editor.instanceId)
      : undefined;
    const wasRunning = Boolean(
      prevAccount?.desiredEnabled || prevAccount?.started || prevAccount?.summary?.connected,
    );
    const payload = !isEdit
      ? { id: targetId, values: prepared.values }
      : isReplace
        ? { instanceId: editor.instanceId, id: targetId, values: prepared.values }
        : { instanceId: editor.instanceId, values: prepared.values };

    await runMutation(`dialog:${action}`, action, payload, {
      baseGeneration: editor.baseGeneration,
      baseRevision: editor.baseRevision,
      onError: (msg) => setEditorError(msg),
      onSuccess: async (replaceRes) => {
        if (isReplace && wasRunning && replaceRes.execution?.status !== 'failed') {
          const created = (replaceRes.runtime?.endpoints ?? []).find(
            (ep) => ep.endpointId === targetId && !ep.removed && !ep.retiring,
          );
          if (created && !created.desiredEnabled) {
            await callKookPluginRpc<AdapterConsoleMutationResult>(pluginId, 'endpoint-start', {
              instanceId: created.instanceId,
              expectedGeneration: replaceRes.runtime.generation,
              expectedRevision: replaceRes.runtime.revision,
            });
          }
        }
        if (!mountedRef.current) return;
        setSelectedId(targetId);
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

  const handleToggleStartStop = (account: KookMergedAccount) => {
    if (!account.instanceId) return;
    const action = account.desiredEnabled ? 'stop' : 'start';
    void runMutation(`${action}:${account.instanceId}`, action, { instanceId: account.instanceId }, {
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
      const result = await testKookEndpoint(endpointKey);
      if (!mountedRef.current) return;
      setTestResults((prev) => ({ ...prev, [endpointKey]: result }));
      const detail = result.message ?? (result.connected ? t('在线') : t('离线'));
      setNotice({
        tone: result.connected ? 'success' : 'destructive',
        message: result.connected
          ? (result.latencyMs === undefined ? t('连接测试通过：{0}', detail) : t('连接测试通过：{0}（{1} ms）', detail, result.latencyMs))
          : t('连接测试未通过：{0}', detail),
      });
    } catch (err) {
      if (!mountedRef.current) return;
      setNotice({ tone: 'destructive', message: describeMutationError(err, t) });
    } finally {
      if (mountedRef.current) setBusyKey(undefined);
    }
  };

  const handleImportDrift = async (id: string, start: boolean) => {
    if (!pluginId || !runtime) return;
    const execute = async (confirmed = false) => {
      setBusyKey(`import:${id}`);
      try {
        await importKookEndpoint(pluginId, {
          id,
          start,
          expectedGeneration: runtime.generation,
          expectedRevision: runtime.revision,
          ...(confirmed ? { confirmMigration: true } : {}),
        });
        if (!mountedRef.current) return;
        setPendingMigration(undefined);
        setNotice({ tone: 'success', message: t('已导入配置文件账号「{0}」。', id) });
        await loadAll(false);
      } catch (err) {
        if (!mountedRef.current) return;
        setNotice({ tone: 'destructive', message: describeMutationError(err, t) });
      } finally {
        if (mountedRef.current) setBusyKey(undefined);
      }
    };
    if (runtime.needsMigration && runtime.canMigrate) {
      setPendingMigration({
        ids: status.configured.map((item) => item.id),
        execute: () => execute(true),
      });
      return;
    }
    await execute(false);
  };

  const handleWriteback = async () => {
    if (!pluginId || accounts.length === 0) return;
    setBusyKey('writeback');
    try {
      const res = await writebackKookEndpoints(pluginId, {
        ids: accounts.map((acc) => acc.id),
        ...(runtime ? { expectedGeneration: runtime.generation } : {}),
      });
      if (!mountedRef.current) return;
      setNotice({
        tone: 'success',
        message: res?.message ?? t('已将持久化账号写回 zhin.config.yml（实例将随配置重载更新）。'),
      });
      await loadAll(false);
    } catch (err) {
      if (!mountedRef.current) return;
      setNotice({ tone: 'destructive', message: describeMutationError(err, t) });
    } finally {
      if (mountedRef.current) setBusyKey(undefined);
    }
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

  const fieldLookup = useMemo(
    () => new Map(status.fields.map((f) => [f.key, f])),
    [status.fields],
  );

  const heroStatus = useMemo(() => {
    if (stats.online > 0) return { label: t('网关在线'), tone: 'online' as const, pulse: true };
    if (stats.failed > 0) return { label: t('实例异常'), tone: 'warning' as const, pulse: true };
    if (stats.starting > 0) return { label: t('正在建连'), tone: 'warning' as const, pulse: true };
    return { label: t('等待接入'), tone: 'idle' as const, pulse: false };
  }, [stats.failed, stats.online, stats.starting, t]);

  const activeCfg = selectedAccount?.values ?? {};
  const activeMode = selectedAccount
    ? (activeCfg.connection === 'webhook' ? 'webhook' : 'websocket')
    : previewMode;
  const isWebhookMode = activeMode === 'webhook';
  const activeWebhookUrl = buildWebhookPreviewUrl(
    selectedAccount ? activeCfg.webhookPath : guideWebhookPath,
  );
  const webhookGuideUrl = buildWebhookPreviewUrl(guideWebhookPath);
  const activeState = selectedAccount
    ? summarizeStatus(selectedAccount.summary, selectedAccount.runtimeEndpoint, t)
    : undefined;
  const activeOnline = activeState?.railTone === 'online';
  const activeFailed = activeState?.railTone === 'danger';
  const activeDesired = Boolean(selectedAccount?.desiredEnabled);
  const activeLogLevel = activeCfg.logLevel || 'info';
  const activeIgnore = activeCfg.ignore || 'bot';
  const activeTimeout = activeCfg.timeout || '10000';
  const activeMaxRetry = activeCfg.max_retry || '3';
  const activePrefix = activeCfg.commandPrefix;
  const activePrefixDisplay = activePrefix === undefined
    ? t('全局默认')
    : activePrefix === ''
      ? t('无前缀')
      : activePrefix;
  const activeTokenArmed = Boolean(activeCfg.token);
  const activeEncryptArmed = Boolean(activeCfg.encrypt_key);

  const pipelineSteps = useMemo<readonly PipelineStep[]>(() => {
    const stepStatus = (readyWhen: boolean): PipelineStepStatus => (
      activeOnline ? (readyWhen ? 'ready' : 'active') : activeFailed ? 'danger' : activeDesired ? 'warning' : 'idle'
    );
    return [
      {
        id: 'portal',
        icon: <Cloud />,
        title: t('KOOK 开发者中心'),
        subtitle: t('应用令牌与机器人配置'),
        value: activeCfg['apiProxy.port'] ? t('回环代理 :{0}', activeCfg['apiProxy.port']) : t('直连 kookapp.cn'),
        status: stepStatus(activeTokenArmed),
      },
      {
        id: 'transport',
        icon: isWebhookMode ? <Webhook /> : <Radio />,
        title: t('WebSocket / Webhook'),
        subtitle: isWebhookMode ? t('HTTPS 推送回调') : t('WSS 全双工长连接'),
        value: isWebhookMode
          ? <CodeText className="break-all">{activeWebhookUrl}</CodeText>
          : 'wss://gateway.kookapp.cn',
        status: activeOnline ? 'active' : activeFailed ? 'danger' : activeDesired ? 'warning' : 'idle',
        action: isWebhookMode ? (
          <Button
            type="button"
            variant="white"
            size="sm"
            onClick={() => copyText('pipeline-url', activeWebhookUrl)}
            className="console-touch"
          >
            {copiedKey === 'pipeline-url' ? <Check /> : <Copy />}
            {copiedKey === 'pipeline-url' ? t('已复制') : t('复制回调')}
          </Button>
        ) : undefined,
      },
      {
        id: 'auth',
        icon: <ShieldCheck />,
        title: t('Token & EncryptKey'),
        subtitle: isWebhookMode ? t('Verify Token + AES-256') : t('Bot Token 鉴权握手'),
        value: activeTokenArmed
          ? (isWebhookMode && activeEncryptArmed ? 'Token · EncryptKey ✓' : t('凭据已配置'))
          : t('待配置令牌'),
        status: activeTokenArmed ? (activeOnline ? 'ready' : 'active') : 'idle',
      },
      {
        id: 'dispatch',
        icon: <MessageSquare />,
        title: t('频道与私聊响应'),
        subtitle: t('忽略策略 {0} · 前缀 {1}', activeIgnore, activePrefixDisplay),
        value: t('日志 {0} · 超时 {1}ms', activeLogLevel, activeTimeout),
        status: activeOnline ? 'ready' : activeDesired ? 'active' : 'idle',
      },
    ];
  }, [
    activeCfg,
    activeDesired,
    activeEncryptArmed,
    activeFailed,
    activeIgnore,
    activeLogLevel,
    activeOnline,
    activePrefixDisplay,
    activeTimeout,
    activeTokenArmed,
    activeWebhookUrl,
    copiedKey,
    copyText,
    isWebhookMode,
    t,
  ]);

  const selectedTestKey = selectedAccount ? (selectedAccount.canonicalId || selectedAccount.id) : '';
  const selectedTestOutcome = selectedTestKey
    ? (testResults[selectedTestKey] ?? testResults[selectedAccount?.id ?? ''])
    : undefined;
  const selectedDuration = selectedAccount
    ? formatOnlineDuration(
      selectedAccount.summary?.connectedAt,
      Boolean(selectedAccount.summary?.connected && selectedAccount.summary.status === 'online'),
      now,
      locale,
    )
    : undefined;
  const selectedBusyHere = Boolean(
    selectedAccount && (
      (busyKey && selectedAccount.instanceId && busyKey.endsWith(`:${selectedAccount.instanceId}`))
      || busyKey === `test:${selectedTestKey}`
    ),
  );

  const stageKvItems: KeyValueItem[] = selectedAccount
    ? [
        { key: 'mode', label: t('传输模式'), value: isWebhookMode ? t('Webhook 回调') : t('WebSocket 长连接') },
        { key: 'prefix', label: t('指令前缀'), value: activePrefixDisplay, muted: activePrefix === undefined },
        { key: 'ignore', label: t('忽略策略'), value: activeIgnore },
        { key: 'timeout', label: t('请求超时'), value: `${activeTimeout} ms` },
        { key: 'max_retry', label: t('最大重试'), value: activeMaxRetry },
        ...(activeCfg.data_dir ? [{ key: 'data_dir', label: t('SDK 数据目录'), value: <CodeText>{activeCfg.data_dir}</CodeText> }] : []),
        ...(isWebhookMode ? [{
          key: 'webhook',
          label: t('回调地址'),
          value: (
            <ContentStack direction="row" gap="tight" align="center" wrap>
              <CodeText className="break-all">{activeWebhookUrl}</CodeText>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => copyText('stage-url', activeWebhookUrl)}
                className="console-touch"
              >
                {copiedKey === 'stage-url' ? <Check /> : <Copy />}
                {copiedKey === 'stage-url' ? t('已复制') : t('复制回调 URL')}
              </Button>
            </ContentStack>
          ),
        }] : []),
      ]
    : [];

  const driftImportTargets = useMemo(() => {
    if (!drift) return [];
    const items = drift.entries.filter((e) => e.kind === 'config_only' || e.kind === 'changed');
    return items.length > 0 ? items : drift.configOnly;
  }, [drift]);

  return (
    <ContentStack gap="section">
      <WorkbenchHero
        tone="emerald"
        icon={<Gamepad2 />}
        title={t('KOOK 机器人工作台')}
        subtitle={t('KOOK 机器人连接与状态管理')}
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">WS · Webhook</Badge>
            {!canManage && status.fields.length > 0 ? <Badge variant="neutral">{t('只读模式')}</Badge> : null}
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
              <RefreshCw />
              {t('刷新状态')}
            </Button>
            {canAdd ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={mutationLocked}
                onClick={() => openAddDialog('websocket')}
                className="console-touch"
              >
                <Plus />
                {t('添加 KOOK 机器人')}
              </Button>
            ) : null}
          </>
        )}
        metrics={[
          {
            label: t('在线机器人'),
            value: stats.online,
            hint: t('共 {0} 个实例', accounts.length),
            tone: stats.online > 0 ? 'success' : 'default',
          },
          {
            label: t('模式分布'),
            value: `${stats.ws} / ${stats.webhook}`,
            hint: t('WS / Webhook'),
            tone: accounts.length > 0 ? 'primary' : 'default',
          },
          {
            label: t('日志与代理'),
            value: t('{0} 项代理', stats.proxy),
            hint: t('8 档日志可控'),
            tone: stats.proxy > 0 ? 'primary' : 'default',
          },
          {
            label: t('控制台状态'),
            value: runtime?.needsMigration
              ? t('需确认迁移')
              : runtimeBlocked
                ? t('待刷新确认')
                : canManage
                  ? t('持久化就绪')
                  : t('只读模式'),
            tone: runtime?.needsMigration || runtimeBlocked ? 'warning' : 'default',
          },
        ]}
      />

      {loadError ? <ErrorAlert error={loadError} onRetry={() => void loadAll(true)} /> : null}

      {notice ? (
        <Alert variant={notice.tone}>
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      ) : null}

      {runtimeBlocked ? (
        <Banner
          tone="warn"
          action={(
            <Button
              type="button"
              variant="white"
              size="sm"
              onClick={() => void loadAll(true)}
              className="console-touch"
            >
              <RefreshCw />
              {t('刷新清单')}
            </Button>
          )}
        >
          {t('刷新账号清单后再操作（并发修订号已变化或上次提交结果待核实）。')}
        </Banner>
      ) : null}

      {runtime?.needsMigration ? (
        <Banner
          tone="warn"
          action={
            runtime.canMigrate && runtimeEndpoints.length > 0 ? (
              <Button
                type="button"
                variant="white"
                size="sm"
                disabled={Boolean(busyKey)}
                onClick={handleMigrateNow}
                className="console-touch"
              >
                {t('立即迁移')}
              </Button>
            ) : undefined
          }
        >
          {t('首次修改前需迁移现有配置文件账号；迁移后以控制台数据库为准。')}
        </Banner>
      ) : null}

      {drift?.hasDivergence && driftImportTargets.length > 0 && canManage ? (
        <Banner
          tone="warn"
          action={(
            <Button
              type="button"
              variant="white"
              size="sm"
              disabled={mutationLocked}
              onClick={() => void handleImportDrift(driftImportTargets[0]!.id, false)}
              className="console-touch"
            >
              {t('一键导入配置')}
            </Button>
          )}
        >
          {t('检测到未导入的 YAML 账号配置差异，可在下方列表或接入指引页同步。')}
        </Banner>
      ) : null}

      <PipelineFlow
        title={t('KOOK 双模实时拓扑链路')}
        description={
          selectedAccount
            ? t('实例 {0} · {1}', selectedAccount.id, isWebhookMode ? t('Webhook 回调') : t('WebSocket 长连接'))
            : t('实时映射 KOOK 开发者中心、连接通道、加密验签与消息分发')
        }
        actions={(
          <ContentStack direction="row" gap="tight" align="center" wrap>
            {!selectedAccount ? (
              <>
                <Chip
                  pressed={previewMode === 'websocket'}
                  onPressedChange={() => setPreviewMode('websocket')}
                  className="console-touch"
                >
                  {t('预览 WS')}
                </Chip>
                <Chip
                  pressed={previewMode === 'webhook'}
                  onPressedChange={() => setPreviewMode('webhook')}
                  className="console-touch"
                >
                  {t('预览 Webhook')}
                </Chip>
              </>
            ) : null}
            <Badge variant={activeOnline ? 'success' : 'neutral'}>
              {activeOnline ? t('运行中') : t('未激活')}
            </Badge>
          </ContentStack>
        )}
        steps={pipelineSteps}
      />

      <MasterDetailWorkbench
        railWidth="default"
        railHeader={(
          <div className="flex items-center justify-between gap-2">
            <span className="text-md font-medium text-foreground">{t('实例列表')}</span>
            <Badge variant="neutral"><span className="tabular-nums">{accounts.length}</span></Badge>
          </div>
        )}
        rail={
          loading && accounts.length === 0 ? (
            <LoadingBlock label={t('正在加载 KOOK 账号…')} lines={3} />
          ) : accounts.length === 0 ? (
            <EmptyState
              compact
              illustration="generic"
              title={t('暂无实例')}
              description={t('点击上方按钮添加 KOOK 机器人。')}
            />
          ) : (
            <div className="flex flex-col gap-1">
              {accounts.map((acc) => {
                const st = summarizeStatus(acc.summary, acc.runtimeEndpoint, t);
                const isWebhook = acc.values.connection === 'webhook';
                const logLv = acc.values.logLevel || 'info';
                const subText = isWebhook
                  ? (acc.values.webhookPath || '/kook/webhook')
                  : (acc.values['streamProxy.port'] ? `proxy :${acc.values['streamProxy.port']}` : `log:${logLv}`);
                const isSelected = selectedAccount?.id === acc.id;

                return (
                  <BotRailItem
                    key={acc.instanceId ?? acc.id}
                    icon={<Gamepad2 />}
                    title={acc.id}
                    subtitle={subText}
                    status={{
                      tone: st.railTone,
                      pulse: st.pulse,
                      label: st.label,
                    }}
                    badge={(
                      <div className="inline-flex items-center gap-1">
                        <Badge variant={isWebhook ? 'info' : 'neutral'}>
                          {isWebhook ? t('Hook') : t('WS')}
                        </Badge>
                        <Badge variant="outline">{logLv}</Badge>
                      </div>
                    )}
                    actions={
                      acc.instanceId && canManage ? (
                        <Switch
                          checked={acc.desiredEnabled}
                          disabled={mutationLocked || acc.retiring}
                          aria-label={t('启停 KOOK 实例 {0}', acc.id)}
                          onCheckedChange={() => handleToggleStartStop(acc)}
                        />
                      ) : undefined
                    }
                    selected={isSelected}
                    onClick={() => setSelectedId(acc.id)}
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
            disabled={canAdd ? mutationLocked : false}
            onClick={() => openAddDialog('websocket')}
            className="w-full console-touch"
          >
            <Plus />
            {t('新增接入')}
          </Button>
        )}
        stage={(
          <Tabs value={stageTab} onValueChange={(next) => setStageTab(next === 'guide' ? 'guide' : 'runtime')}>
            <TabsList>
              <TabsTrigger value="runtime">{t('运行态与连通探针')}</TabsTrigger>
              <TabsTrigger value="guide">{t('开发者后台接入指引')}</TabsTrigger>
            </TabsList>

            <TabsContent value="runtime">
              <ContentStack gap="stack">
                {selectedAccount && activeState ? (
                  <>
                    <Card>
                      <CardHeader>
                        <ContentStack direction="row" gap="stack" align="center" justify="between" wrap>
                          <ContentStack direction="row" gap="tight" align="center" wrap>
                            <CardTitle>
                              <CodeText>{selectedAccount.id}</CodeText>
                            </CardTitle>
                            <StatusBadge status={activeState.badge}>{activeState.label}</StatusBadge>
                            <Badge variant={isWebhookMode ? 'info' : 'neutral'}>
                              {isWebhookMode ? 'Webhook' : 'WebSocket'}
                            </Badge>
                            <Badge variant="outline">{activeLogLevel}</Badge>
                            {selectedDuration ? (
                              <Badge variant="secondary">
                                <span className="tabular-nums">{t('在线 {0}', selectedDuration)}</span>
                              </Badge>
                            ) : null}
                            {selectedAccount.summary?.messageStats ? (
                              <Badge variant="neutral">
                                <span className="tabular-nums">
                                  {`↑ ${selectedAccount.summary.messageStats.sent} · ↓ ${selectedAccount.summary.messageStats.received}`}
                                </span>
                              </Badge>
                            ) : null}
                          </ContentStack>

                          <ContentStack direction="row" gap="tight" align="center" wrap>
                            {selectedAccount.instanceId && runtime?.canUpdate ? (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                loading={busyKey === `${selectedAccount.desiredEnabled ? 'stop' : 'start'}:${selectedAccount.instanceId}`}
                                disabled={mutationLocked || selectedAccount.retiring}
                                onClick={() => handleToggleStartStop(selectedAccount)}
                                className="console-touch"
                              >
                                {selectedAccount.desiredEnabled ? <Square /> : <Play />}
                                {selectedAccount.desiredEnabled ? t('停止') : t('启动')}
                              </Button>
                            ) : null}

                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              loading={busyKey === `test:${selectedTestKey}`}
                              disabled={Boolean(busyKey)}
                              onClick={() => void handleTestConnection(selectedTestKey)}
                              className="console-touch"
                            >
                              <Activity />
                              {t('运行探针')}
                            </Button>

                            <Button asChild variant="white" size="sm">
                              <a
                                href={kookScopeHref(selectedAccount.id)}
                                onClick={(event) => navigateSpa(kookScopeHref(selectedAccount.id), event)}
                                className="console-touch"
                              >
                                <MessageSquare />
                                {t('进入会话')}
                              </a>
                            </Button>

                            {selectedAccount.instanceId && runtime?.canUpdate ? (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={mutationLocked || selectedBusyHere}
                                onClick={() => openEditDialog(selectedAccount)}
                                className="console-touch"
                              >
                                <Pencil />
                                {t('编辑配置')}
                              </Button>
                            ) : null}

                            {selectedAccount.instanceId && status.canRemove && canManage ? (
                              <Button
                                type="button"
                                variant="destructive-outline"
                                size="sm"
                                disabled={mutationLocked || selectedBusyHere}
                                onClick={() => setDeleteTarget(selectedAccount)}
                                className="console-touch"
                              >
                                <Trash2 />
                                {t('删除')}
                              </Button>
                            ) : null}
                          </ContentStack>
                        </ContentStack>
                      </CardHeader>

                      <CardContent>
                        <ContentStack gap="stack">
                          {selectedTestOutcome ? (
                            <Alert variant={selectedTestOutcome.connected ? 'success' : 'destructive'}>
                              <AlertTitle>
                                <span className="inline-flex flex-wrap items-center gap-2">
                                  <span>{selectedTestOutcome.connected ? t('探针检测通过') : t('探针检测异常')}</span>
                                  {selectedTestOutcome.latencyMs !== undefined ? (
                                    <Badge variant={selectedTestOutcome.connected ? 'success' : 'destructive'}>
                                      <span className="tabular-nums">{t('延迟 {0} ms', selectedTestOutcome.latencyMs)}</span>
                                    </Badge>
                                  ) : null}
                                  {selectedTestOutcome.phase ? (
                                    <Badge variant="outline">
                                      {`${t('阶段')}: ${selectedTestOutcome.phase}`}
                                    </Badge>
                                  ) : null}
                                  {selectedTestOutcome.transportState ? (
                                    <Badge variant="neutral">
                                      {`${t('通道')}: ${selectedTestOutcome.transportState}`}
                                    </Badge>
                                  ) : null}
                                </span>
                              </AlertTitle>
                              {selectedTestOutcome.message ? (
                                <AlertDescription>{selectedTestOutcome.message}</AlertDescription>
                              ) : null}
                            </Alert>
                          ) : null}

                          {selectedAccount.summary?.lastError?.message ? (
                            <Alert variant="destructive">
                              <AlertDescription>{selectedAccount.summary.lastError.message}</AlertDescription>
                            </Alert>
                          ) : null}

                          <KeyValueList items={stageKvItems} columns={2} />

                          {selectedAccount.instanceId || selectedAccount.canonicalId ? (
                            <Disclosure summary={t('更多标识参数')}>
                              <KeyValueList
                                columns={1}
                                items={[
                                  ...(selectedAccount.instanceId ? [{ key: 'instanceId', label: t('实例 ID'), value: <CodeText className="break-all">{selectedAccount.instanceId}</CodeText> }] : []),
                                  ...(selectedAccount.canonicalId ? [{ key: 'canonicalId', label: t('规范 ID'), value: <CodeText className="break-all">{selectedAccount.canonicalId}</CodeText> }] : []),
                                ]}
                              />
                            </Disclosure>
                          ) : null}
                        </ContentStack>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader>
                        <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                          <ContentStack direction="row" gap="tight" align="center">
                            <CardTitle>{t('8 档 SDK 日志与回环代理摘要')}</CardTitle>
                            <Badge variant="info"><CodeText>{activeLogLevel}</CodeText></Badge>
                          </ContentStack>
                          {selectedAccount.instanceId && runtime?.canUpdate ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => openEditDialog(selectedAccount)}
                              className="console-touch"
                            >
                              <SlidersHorizontal />
                              {t('调整日志与代理')}
                            </Button>
                          ) : null}
                        </ContentStack>
                      </CardHeader>
                      <CardContent>
                        <ContentStack gap="stack">
                          <Grid min="13rem">
                            {KOOK_LOG_LEVEL_OPTIONS.map((opt) => {
                              const active = activeLogLevel === opt.value;
                              return (
                                <div
                                  key={opt.value}
                                  className={
                                    active
                                      ? 'rounded-sub bg-ok-bg p-3 flex items-center justify-between gap-2'
                                      : 'rounded-sub bg-sunken p-3 flex items-center justify-between gap-2'
                                  }
                                >
                                  <div className="min-w-0 flex flex-col gap-1">
                                    <CodeText className="text-xs truncate">{opt.value}</CodeText>
                                    <span className="text-xs text-muted-foreground truncate">
                                      {locale === 'en' ? opt.enHint : opt.zhHint}
                                    </span>
                                  </div>
                                  <Badge variant={active ? 'success' : 'neutral'}>
                                    {active ? t('当前档位') : t('可选档位')}
                                  </Badge>
                                </div>
                              );
                            })}
                          </Grid>

                          <KeyValueList
                            columns={3}
                            items={[
                              {
                                key: 'apiProxy',
                                label: t('API 回环代理'),
                                value: activeCfg['apiProxy.port']
                                  ? <CodeText>{`127.0.0.1:${activeCfg['apiProxy.port']}`}</CodeText>
                                  : t('未启用代理'),
                                muted: !activeCfg['apiProxy.port'],
                              },
                              {
                                key: 'streamProxy',
                                label: t('Gateway 回环代理'),
                                value: activeCfg['streamProxy.port']
                                  ? <CodeText>{`127.0.0.1:${activeCfg['streamProxy.port']}`}</CodeText>
                                  : t('未启用代理'),
                                muted: !activeCfg['streamProxy.port'],
                              },
                              {
                                key: 'streamSni',
                                label: t('Gateway TLS SNI'),
                                value: activeCfg['streamProxy.serverName']
                                  ? <CodeText>{activeCfg['streamProxy.serverName']}</CodeText>
                                  : t('默认 SNI (gateway.kookapp.cn)'),
                                muted: !activeCfg['streamProxy.serverName'],
                              },
                            ]}
                          />
                        </ContentStack>
                      </CardContent>
                    </Card>
                  </>
                ) : (
                  <Card>
                    <CardContent>
                      <EmptyState
                        icon={Gamepad2}
                        title={t('尚未配置 KOOK 机器人')}
                        description={t('先添加首个 KOOK Bot Token，即可启用 WebSocket 长连接或 Webhook 回调并直达会话。')}
                      />
                      <ContentStack direction="row" gap="tight" justify="center" wrap className="pt-2">
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          disabled={canAdd ? mutationLocked : false}
                          onClick={() => openAddDialog('websocket')}
                          className="console-touch"
                        >
                          <Plus />
                          {t('创建 WebSocket 机器人')}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={canAdd ? mutationLocked : false}
                          onClick={() => openAddDialog('webhook', guideWebhookPath)}
                          className="console-touch"
                        >
                          <Webhook />
                          {t('创建 Webhook 机器人')}
                        </Button>
                      </ContentStack>
                    </CardContent>
                  </Card>
                )}
              </ContentStack>
            </TabsContent>

            <TabsContent value="guide">
              <ContentStack gap="stack">
                <Card>
                  <CardHeader>
                    <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                      <CardTitle>{t('KOOK 开发者中心接入清单')}</CardTitle>
                      <Button asChild variant="secondary" size="sm">
                        <a
                          href={KOOK_DEV_PORTAL_URL}
                          target="_blank"
                          rel="noreferrer"
                          className="console-touch"
                        >
                          <ExternalLink />
                          {t('前往 KOOK 开发者中心')}
                        </a>
                      </Button>
                    </ContentStack>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="stack">
                      <Grid min="16rem">
                        <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                          <span className="text-md font-medium text-foreground">{t('步骤 1 · 获取 Bot Token')}</span>
                          <span className="text-sm text-muted-foreground">
                            {t('登录 KOOK 开发者中心创建应用并进入「机器人」页，选择 WebSocket 或 Webhook 连接模式后复制 Bot Token。')}
                          </span>
                        </div>
                        <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                          <span className="text-md font-medium text-foreground">{t('步骤 2 · Webhook 回调预览与加密密钥')}</span>
                          <span className="text-sm text-muted-foreground">
                            {t('Webhook 模式需提供公网 HTTPS 回调地址，并在后台匹配相同的 Verify Token 与 Encrypt Key（AES-256-CBC 解密）。')}
                          </span>
                        </div>
                        <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                          <span className="text-md font-medium text-foreground">{t('步骤 3 · 权限、指令前缀与 8 档日志')}</span>
                          <span className="text-sm text-muted-foreground">
                            {t('在服务器中授予机器人查看/发送频道消息权限；每个实例支持独立指令前缀、ignore 策略及 8 档 SDK 日志。')}
                          </span>
                        </div>
                      </Grid>

                      <Grid min="16rem">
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
                            <Button
                              type="button"
                              variant="white"
                              size="sm"
                              onClick={() => copyText('guide-url', webhookGuideUrl)}
                              className="console-touch"
                            >
                              {copiedKey === 'guide-url' ? <Check /> : <Copy />}
                              {copiedKey === 'guide-url' ? t('已复制') : t('复制回调地址')}
                            </Button>
                          </ContentStack>
                        </FormField>
                      </Grid>
                    </ContentStack>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>{t('配置文件漂移与写回同步')}</CardTitle>
                    <CardDescription>
                      {driftImportTargets.length > 0
                        ? t('检测到 {0} 项与 zhin.config.yml 的配置差异，可按需导入运行目录或写回配置文件。', driftImportTargets.length)
                        : t('当前运行时账号与 zhin.config.yml 保持一致，也可主动把持久化账号写回配置文件。')}
                    </CardDescription>
                  </CardHeader>
                  {driftImportTargets.length > 0 ? (
                    <CardContent>
                      <ContentStack gap="tight">
                        {driftImportTargets.map((entry) => (
                          <ContentStack key={entry.id} direction="row" gap="tight" align="center" justify="between" wrap>
                            <Badge variant="info"><CodeText>{entry.id}</CodeText></Badge>
                            {drift?.canImport && canManage ? (
                              <ContentStack direction="row" gap="tight">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={mutationLocked}
                                  onClick={() => void handleImportDrift(entry.id, false)}
                                  className="console-touch"
                                >
                                  {t('导入')}
                                </Button>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  disabled={mutationLocked}
                                  onClick={() => void handleImportDrift(entry.id, true)}
                                  className="console-touch"
                                >
                                  {t('导入并启动')}
                                </Button>
                              </ContentStack>
                            ) : null}
                          </ContentStack>
                        ))}
                      </ContentStack>
                    </CardContent>
                  ) : null}
                  <CardFooter>
                    <ContentStack direction="row" gap="tight" wrap>
                      {canManage && accounts.length > 0 && (drift?.canWriteback !== false) ? (
                        <Button
                          type="button"
                          variant="white"
                          size="sm"
                          loading={busyKey === 'writeback'}
                          disabled={mutationLocked}
                          onClick={() => void handleWriteback()}
                          className="console-touch"
                        >
                          {t('写回配置文件')}
                        </Button>
                      ) : null}
                      {!canManage && status.fields.length > 0 ? (
                        <span className="text-xs text-muted-foreground">
                          {t('仅支持只读查看（当前环境未启用账号持久化仓库）。')}
                        </span>
                      ) : null}
                    </ContentStack>
                  </CardFooter>
                </Card>
              </ContentStack>
            </TabsContent>
          </Tabs>
        )}
      />

      <WorkbenchDrawer
        open={Boolean(editor)}
        onOpenChange={(open) => {
          if (!open && !busyKey) {
            setEditor(undefined);
            setEditorError(undefined);
          }
        }}
        size="wide"
        title={
          editor?.mode === 'edit'
            ? (editor.id.trim() !== (editor.originalId ?? '') ? t('替换 KOOK 机器人') : t('编辑 KOOK 机器人'))
            : t('接入新 KOOK 机器人')
        }
        description={
          editor?.mode === 'edit'
            ? t('账号「{0}」详情', editor.originalId ?? editor.id)
            : t('填写 KOOK Bot Token 并选择 WebSocket 或 Webhook 连接模式。')
        }
      >
        {editor ? (
          <KookAccountForm
            editor={editor}
            onChange={setEditor}
            onSave={handleDialogSave}
            onCancel={() => {
              setEditor(undefined);
              setEditorError(undefined);
            }}
            busyKey={busyKey}
            error={editorError}
            copiedKey={copiedKey}
            onCopyUrl={copyText}
            fieldLookup={fieldLookup}
            locale={locale}
            t={t}
          />
        ) : null}
      </WorkbenchDrawer>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !busyKey) setDeleteTarget(undefined);
        }}
        title={t('确认删除账号')}
        description={deleteTarget ? t('确定删除 KOOK 账号「{0}」吗？该账号连接会被停止并从控制台清单移除。', deleteTarget.id) : undefined}
        confirmLabel={t('确认删除')}
        cancelLabel={t('取消')}
        variant="destructive"
        onConfirm={async () => {
          if (!deleteTarget?.instanceId) return;
          const target = deleteTarget;
          await runMutation(`remove:${target.instanceId}`, 'remove', { instanceId: target.instanceId }, {
            onSuccess: () => {
              setDeleteTarget(undefined);
              if (selectedId === target.id) setSelectedId(null);
              setNotice({ tone: 'success', message: t('已删除账号「{0}」。', target.id) });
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
        {pendingMigration && pendingMigration.ids.length > 0 ? (
          <ContentStack direction="row" gap="tight" wrap>
            {pendingMigration.ids.map((id) => <Badge key={id} variant="outline">{id}</Badge>)}
          </ContentStack>
        ) : null}
      </ConfirmDialog>
    </ContentStack>
  );
}
