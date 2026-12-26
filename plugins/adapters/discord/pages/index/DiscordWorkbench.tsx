import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  Link2,
  MessageCircle,
  MessageSquare,
  Pencil,
  Trash2,
  Webhook,
} from 'lucide-react';
import {
  AdapterAccountCard,
  AdapterEmptyGuide,
  AdapterWorkbenchShell,
  KIT_MESSAGES,
  useTranslations,
  type AdapterAccountCardState,
  type AdapterAccountMenuItem,
  type AdapterAccountMetric,
  type AdapterWorkbenchAlert,
} from '@zhin.js/client';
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
  Disclosure,
  FormField,
  Grid,
  Input,
  KeyValueList,
  SelectField,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  usePageChrome,
  WorkbenchDrawer,
  type ConsoleStatus,
  type KeyValueItem,
} from '@zhin.js/ui';
import { DiscordAccountForm, type DiscordEditorState } from './DiscordAccountForm.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };
import {
  buildDiscordInviteUrl,
  buildInteractionsPreviewUrl,
  callDiscordConsoleRpc,
  callDiscordPluginRpc,
  DEFAULT_DISCORD_INTENT_BITS,
  DISCORD_INTENT_OPTIONS,
  DISCORD_MESSAGE_CONTENT_BIT,
  discordScopeHref,
  formatIntentBitsText,
  formatOnlineDuration,
  importDiscordEndpoint,
  navigateSpa,
  normalizeDiscordStatus,
  normalizeDriftSummary,
  normalizeEndpointSummaries,
  parseIntentBitsText,
  PluginRpcError,
  prepareDiscordSubmission,
  resolveDiscordPluginId,
  testDiscordEndpoint,
  writebackDiscordEndpoints,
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
const DISCORD_DEV_PORTAL_URL = 'https://discord.com/developers/applications';

interface PageNotice {
  readonly tone: 'success' | 'destructive' | 'warning';
  readonly message: string;
}

interface DiscordMergedAccount {
  readonly id: string;
  readonly instanceId?: string;
  readonly canonicalId: string;
  readonly desiredEnabled: boolean;
  readonly retiring?: boolean;
  readonly values: Record<string, string>;
  readonly runtimeEndpoint?: AdapterConsoleRuntimeEndpoint;
  readonly configured?: AdapterConsoleConfiguredEndpoint;
  readonly summary?: ConsoleEndpointSummary;
}

export interface DiscordWorkbenchProps {
  readonly initialStatus?: unknown;
  readonly initialEndpoints?: unknown;
  readonly initialDrift?: unknown;
  readonly initialTestFeedback?: Readonly<Record<string, AdapterConsoleConnectionTest>>;
  readonly pluginIdOverride?: string;
}

function summarizeStatus(
  summary: ConsoleEndpointSummary | undefined,
  runtimeEndpoint: AdapterConsoleRuntimeEndpoint | undefined,
  t: (zh: string, ...args: readonly (string | number)[]) => string,
): {
  readonly badge: ConsoleStatus;
  readonly cardState: AdapterAccountCardState;
  readonly label: string;
} {
  if (summary?.pendingLogin || summary?.phase === 'awaiting_assist') {
    return { badge: 'warning', cardState: 'verify', label: t('等待登录') };
  }
  if (summary?.connected && summary.status === 'online') {
    return { badge: 'ok', cardState: 'online', label: t('在线') };
  }
  if (summary?.phase === 'retrying') {
    return { badge: 'warning', cardState: 'connecting', label: t('启动失败等待重试') };
  }
  if (
    summary?.phase === 'failed'
    || (runtimeEndpoint?.execution?.status === 'failed' && runtimeEndpoint.execution.action === 'start')
  ) {
    return { badge: 'danger', cardState: 'error', label: t('启动失败') };
  }
  if (
    summary?.phase === 'starting'
    || (runtimeEndpoint?.execution?.status === 'pending' && runtimeEndpoint.execution.action === 'start')
  ) {
    return { badge: 'progress', cardState: 'connecting', label: t('启动中') };
  }
  if (summary?.transportState === 'connecting') {
    return { badge: 'progress', cardState: 'connecting', label: t('连接中') };
  }
  if (summary?.transportState === 'reconnecting') {
    return { badge: 'warning', cardState: 'connecting', label: t('重连中') };
  }
  if (summary?.transportState === 'stopped' || (runtimeEndpoint && !runtimeEndpoint.desiredEnabled)) {
    return { badge: 'neutral', cardState: 'stopped', label: t('已停止') };
  }
  if (summary?.transportState === 'open') {
    return { badge: 'ok', cardState: 'online', label: t('已连接') };
  }
  if (summary?.transportState === 'closed') {
    return { badge: 'danger', cardState: 'error', label: t('已断开') };
  }
  if (summary?.transportState === 'idle') {
    return { badge: 'neutral', cardState: 'stopped', label: t('未连接') };
  }
  if (runtimeEndpoint?.started) {
    return { badge: 'ok', cardState: 'online', label: t('启用中') };
  }
  return { badge: 'neutral', cardState: 'stopped', label: t('离线') };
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
  defaultPath = '/discord/interactions',
): DiscordEditorState {
  return {
    mode: 'add',
    id: '',
    values: {
      connection,
      applicationId: defaultAppId,
      interactionsPath: defaultPath,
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
): DiscordEditorState {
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

export default function DiscordWorkbench(rawProps: DiscordWorkbenchProps = {}) {
  const props = rawProps ?? {};
  const {
    initialStatus,
    initialEndpoints,
    initialDrift,
    initialTestFeedback,
    pluginIdOverride,
  } = props;
  const hasInitialSnapshot = initialStatus !== undefined || initialEndpoints !== undefined;

  const catalog = useMemo(() => ({
    'zh-CN': { ...KIT_MESSAGES['zh-CN'], ...localeZhCN },
    en: { ...KIT_MESSAGES.en, ...localeEn },
  }), []);
  const t = useTranslations(undefined, catalog);
  const locale: ConsoleLocale = t.locale;

  const [pluginId, setPluginId] = useState<string | undefined>(pluginIdOverride);
  const [status, setStatus] = useState<AdapterConsoleStatus>(() => normalizeDiscordStatus(initialStatus ?? {}));
  const [endpoints, setEndpoints] = useState<ConsoleEndpointSummary[]>(() =>
    normalizeEndpointSummaries(initialEndpoints ?? {}),
  );
  const [drift, setDrift] = useState<DiscordDriftSummary | undefined>(() =>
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
  const [guideInteractionsPath, setGuideInteractionsPath] = useState('/discord/interactions');

  const [inviteAppId, setInviteAppId] = useState(() => {
    const initial = normalizeDiscordStatus(initialStatus ?? {});
    return initial.configured.find((c) => c.values.applicationId)?.values.applicationId ?? '';
  });
  const [invitePreset, setInvitePreset] = useState<DiscordPermissionPreset>('standard');
  const [inviteSlash, setInviteSlash] = useState(true);
  const [copiedKey, setCopiedKey] = useState<string | undefined>(undefined);

  const [editor, setEditor] = useState<DiscordEditorState | undefined>(undefined);
  const [editorError, setEditorError] = useState<string | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<AdapterConsoleRuntimeEndpoint | undefined>(undefined);
  const [pendingMigration, setPendingMigration] = useState<{
    readonly ids: readonly string[];
    readonly execute: () => Promise<void>;
  } | undefined>(undefined);
  const [testResults, setTestResults] = useState<Record<string, AdapterConsoleConnectionTest>>(
    () => (initialTestFeedback ? { ...initialTestFeedback } : {}),
  );
  const [now, setNow] = useState(() => Date.now());

  const mountedRef = useRef(true);
  const fetchSeqRef = useRef(0);
  const pluginIdRef = useRef<string | undefined>(pluginIdOverride);

  usePageChrome({ title: status.displayName || 'Discord' });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      fetchSeqRef.current += 1;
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
    const seq = ++fetchSeqRef.current;
    if (explicit) setRefreshing(true);
    try {
      const resolvedId = pluginIdRef.current ?? (await resolveDiscordPluginId());
      if (!mountedRef.current || seq !== fetchSeqRef.current) return;
      pluginIdRef.current = resolvedId;
      setPluginId(resolvedId);

      const [rawStatus, rawEndpoints, rawDrift] = await Promise.all([
        resolvedId ? callDiscordPluginRpc<unknown>(resolvedId, 'status') : Promise.resolve({}),
        callDiscordConsoleRpc<unknown>('endpoint.list').catch(() => ({ endpoints: [] })),
        resolvedId ? callDiscordPluginRpc<unknown>(resolvedId, 'endpoint-drift').catch(() => undefined) : Promise.resolve(undefined),
      ]);
      if (!mountedRef.current || seq !== fetchSeqRef.current) return;

      const normalizedStatus = normalizeDiscordStatus(rawStatus);
      setStatus(normalizedStatus);
      setEndpoints(normalizeEndpointSummaries(rawEndpoints));
      setDrift(normalizeDriftSummary(rawDrift));
      setLoadError(undefined);
      if (explicit) setRuntimeBlocked(false);

      const firstAppId = normalizedStatus.configured.find((c) => c.values.applicationId)?.values.applicationId;
      if (firstAppId) {
        setInviteAppId((cur) => cur || firstAppId);
      }
    } catch (error) {
      if (!mountedRef.current || seq !== fetchSeqRef.current) return;
      setLoadError(describeMutationError(error, t));
    } finally {
      if (mountedRef.current && seq === fetchSeqRef.current) {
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
      if (ep.adapter !== 'discord' && ep.endpoint?.adapter !== 'discord') continue;
      if (ep.name) map.set(ep.name, ep);
      if (ep.endpoint?.id) map.set(ep.endpoint.id, ep);
    }
    return map;
  }, [endpoints]);

  const accounts = useMemo<readonly DiscordMergedAccount[]>(() => {
    if (runtimeEndpoints.length > 0) {
      return runtimeEndpoints.map((rt) => {
        const cfg = configuredMap.byInstance.get(rt.instanceId) ?? configuredMap.byId.get(rt.endpointId);
        return {
          id: rt.endpointId,
          instanceId: rt.instanceId,
          canonicalId: rt.canonicalId,
          desiredEnabled: rt.desiredEnabled,
          retiring: rt.retiring,
          values: cfg?.values ?? {},
          runtimeEndpoint: rt,
          configured: cfg,
          summary: summaryMap.get(rt.canonicalId) ?? summaryMap.get(rt.endpointId),
        };
      });
    }
    return status.configured.map((cfg) => {
      const running = status.running.some((item) => item.id === cfg.id);
      return {
        id: cfg.id,
        instanceId: cfg.instanceId,
        canonicalId: cfg.id,
        desiredEnabled: running,
        values: cfg.values,
        configured: cfg,
        summary: summaryMap.get(cfg.id),
      };
    });
  }, [configuredMap, runtimeEndpoints, status.configured, status.running, summaryMap]);

  useEffect(() => {
    if (accounts.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !accounts.some((acc) => acc.id === selectedId)) {
      setSelectedId(accounts[0]!.id);
    }
  }, [accounts, selectedId]);

  const selectedAccount = useMemo(
    () => accounts.find((acc) => acc.id === selectedId) ?? accounts[0],
    [accounts, selectedId],
  );

  useEffect(() => {
    const selectedAppId = selectedAccount?.values.applicationId?.trim();
    if (selectedAppId) {
      setInviteAppId((cur) => cur || selectedAppId);
    }
  }, [selectedAccount]);

  const stats = useMemo(() => {
    let online = 0;
    let starting = 0;
    let failed = 0;
    let gateway = 0;
    let interactions = 0;
    let messageContentReady = 0;
    for (const acc of accounts) {
      const st = summarizeStatus(acc.summary, acc.runtimeEndpoint, t);
      if (st.cardState === 'online') online += 1;
      else if (st.cardState === 'error') failed += 1;
      else if (st.cardState === 'connecting' || st.cardState === 'verify') starting += 1;

      if (acc.values.connection === 'interactions') {
        interactions += 1;
      } else {
        gateway += 1;
        const parsed = parseIntentBitsText(acc.values.intents);
        const effective = parsed.length > 0 ? parsed : DEFAULT_DISCORD_INTENT_BITS;
        if (effective.includes(DISCORD_MESSAGE_CONTENT_BIT)) messageContentReady += 1;
      }
    }
    return { online, starting, failed, gateway, interactions, messageContentReady };
  }, [accounts, t]);

  const canManage = Boolean(runtime?.canManage);
  const canUpdate = Boolean(runtime?.canUpdate);
  const canAdd = canManage && Boolean(status.canAdd);
  const mutationLocked = !canManage || runtimeBlocked || Boolean(busyKey);

  const openAddDialog = useCallback(
    (initialMode: 'gateway' | 'interactions' = 'gateway', customPath?: string) => {
      setEditorError(undefined);
      setEditor(buildInitialAddState(runtime, initialMode, inviteAppId.trim(), customPath || '/discord/interactions'));
    },
    [inviteAppId, runtime],
  );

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
      readonly onSuccess?: (result: AdapterConsoleMutationResult) => Promise<void> | void;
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
        await options?.onSuccess?.(result);
        if (!mountedRef.current) return;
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
          setSelectedId(id);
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
          ids: status.configured.map((item) => item.id),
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
    const previousEndpoint = isReplace && editor.instanceId
      ? runtimeEndpoints.find((ep) => ep.instanceId === editor.instanceId)
      : undefined;
    const shouldAutoStartAfterReplace = Boolean(
      isReplace && (previousEndpoint?.desiredEnabled || previousEndpoint?.started),
    );

    await runMutation(`dialog:${action}`, action, payload, {
      baseGeneration: editor.baseGeneration,
      baseRevision: editor.baseRevision,
      onError: (msg) => setEditorError(msg),
      onSuccess: async (res) => {
        const nextId = editor.id.trim();
        if (shouldAutoStartAfterReplace && res.execution?.status !== 'failed') {
          const created = (res.runtime?.endpoints ?? []).find(
            (ep) => ep.endpointId === nextId && !ep.removed && !ep.retiring,
          );
          if (created && !created.desiredEnabled) {
            await callDiscordPluginRpc<AdapterConsoleMutationResult>(pluginId, 'endpoint-start', {
              instanceId: created.instanceId,
              expectedGeneration: res.runtime.generation,
              expectedRevision: res.runtime.revision,
            });
          }
        }
        if (!mountedRef.current) return;
        setEditor(undefined);
        if (nextId) setSelectedId(nextId);
        setNotice({
          tone: 'success',
          message: !isEdit
            ? t('已保存账号配置，请手动点击启动或使用「保存并启动」。')
            : shouldAutoStartAfterReplace
              ? t('已替换账号并自动启动连接。')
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
      const result = await testDiscordEndpoint(endpointKey);
      if (!mountedRef.current) return;
      setTestResults((prev) => ({ ...prev, [endpointKey]: result }));
      const detail = result.message ?? (result.connected ? t('在线') : t('离线'));
      setNotice({
        tone: result.connected ? 'success' : 'destructive',
        message: result.connected
          ? (result.latencyMs === undefined
            ? t('连接测试通过：{0}', { 0: detail })
            : t('连接测试通过：{0}（{1} ms）', { 0: detail, 1: result.latencyMs }))
          : t('连接测试未通过：{0}', { 0: detail }),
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
        await importDiscordEndpoint(pluginId, {
          id,
          start,
          expectedGeneration: runtime.generation,
          expectedRevision: runtime.revision,
          ...(confirmed ? { confirmMigration: true } : {}),
        });
        if (!mountedRef.current) return;
        setPendingMigration(undefined);
        setNotice({ tone: 'success', message: t('已导入配置文件账号「{0}」。', { 0: id }) });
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
      const res = await writebackDiscordEndpoints(pluginId, {
        ids: accounts.map((acc) => acc.id),
        ...(runtime ? { expectedGeneration: runtime.generation } : {}),
      });
      if (!mountedRef.current) return;
      setNotice({
        tone: 'success',
        message: res?.message ?? t('已将持久化账号写回 zhin.config.yml。'),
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
        setNotice({ tone: 'success', message: t('已迁移现有 Discord 账号。') });
      },
    });
  };

  const fieldLookup = useMemo(
    () => new Map(status.fields.map((f) => [f.key, f])),
    [status.fields],
  );

  const activeCfg = selectedAccount?.values ?? {};
  const activeMode = selectedAccount
    ? (activeCfg.connection === 'interactions' ? 'interactions' : 'gateway')
    : 'gateway';
  const isInteractionsMode = activeMode === 'interactions';
  const activeInteractionsUrl = buildInteractionsPreviewUrl(
    selectedAccount ? activeCfg.interactionsPath : guideInteractionsPath,
  );
  const guideInteractionsUrl = buildInteractionsPreviewUrl(guideInteractionsPath);

  const activeState = selectedAccount
    ? summarizeStatus(selectedAccount.summary, selectedAccount.runtimeEndpoint, t)
    : undefined;
  const activeLogLevel = activeCfg.logLevel || 'warn';
  const activePrefix = activeCfg.commandPrefix;
  const activePrefixDisplay = activePrefix === undefined
    ? t('全局默认')
    : activePrefix === ''
      ? t('无前缀')
      : activePrefix;

  const activeParsedIntents = useMemo(
    () => parseIntentBitsText(activeCfg.intents),
    [activeCfg.intents],
  );
  const activeEffectiveIntents = activeParsedIntents.length > 0
    ? activeParsedIntents
    : DEFAULT_DISCORD_INTENT_BITS;
  const activeHasMessageContent = activeEffectiveIntents.includes(DISCORD_MESSAGE_CONTENT_BIT);
  const activeIntentSet = useMemo(() => new Set(activeEffectiveIntents), [activeEffectiveIntents]);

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
        { key: 'mode', label: t('传输模式'), value: isInteractionsMode ? 'Interactions' : 'Gateway WebSocket' },
        {
          key: 'gatewayState',
          label: t('Gateway 传输'),
          value: selectedAccount.summary?.transportState ?? (selectedAccount.runtimeEndpoint?.started ? 'open' : 'idle'),
        },
        { key: 'prefix', label: t('指令前缀'), value: activePrefixDisplay, muted: activePrefix === undefined },
        { key: 'logLevel', label: t('SDK 日志'), value: activeLogLevel },
        ...(isInteractionsMode ? [{
          key: 'interactionsPath',
          label: t('回调地址'),
          value: (
            <ContentStack direction="row" gap="tight" align="center" wrap>
              <CodeText className="break-all">{activeInteractionsUrl}</CodeText>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => copyText('stage-url', activeInteractionsUrl)}
                className="console-touch"
              >
                {copiedKey === 'stage-url' ? <Check /> : <Copy />}
                {copiedKey === 'stage-url' ? t('已复制') : t('复制回调 URL')}
              </Button>
            </ContentStack>
          ),
        }] : [{
          key: 'intents',
          label: 'Intents',
          value: activeParsedIntents.length > 0
            ? t('已选 {0} 项 Intents', { 0: activeParsedIntents.length })
            : t('默认 Intents（含消息正文）'),
        }]),
      ]
    : [];

  const invitePreview = useMemo(
    () => buildDiscordInviteUrl({
      applicationId: inviteAppId,
      preset: invitePreset,
      includeSlashCommands: inviteSlash,
    }),
    [inviteAppId, invitePreset, inviteSlash],
  );

  const driftImportTargets = useMemo(() => {
    if (!drift) return [];
    const items = drift.entries.filter((e) => e.kind === 'config_only' || e.kind === 'changed');
    return items.length > 0 ? items : drift.configOnly;
  }, [drift]);
  // Accounts added in the Console were never in the file: not a difference to report.
  const driftSavedOnly = useMemo(
    () => (drift?.persistedOnly ?? []).filter((entry) => entry.origin !== 'console'),
    [drift],
  );
  const driftCount = driftImportTargets.length + driftSavedOnly.length;

  const editorReplacing = Boolean(
    editor && editor.mode === 'edit' && (
      editor.id.trim() !== (editor.originalId ?? '')
      || (editor.values.applicationId ?? '').trim() !== (editor.originalApplicationId ?? '')
    ),
  );

  const statusSummary = accounts.length > 0
    ? stats.failed > 0
      ? t('{0} 在线 · {1} 异常', { 0: stats.online, 1: stats.failed })
      : t('{0} / {1} 在线', { 0: stats.online, 1: accounts.length })
    : t('未接入实例');

  const topAlert: AdapterWorkbenchAlert | null = loadError
    ? {
        tone: 'destructive',
        message: loadError,
        actionLabel: t('重试'),
        onAction: () => void loadAll(true),
      }
    : runtimeBlocked
      ? {
          tone: 'warning',
          message: t('刷新账号清单后再操作（并发修订号已变化或上次提交结果待核实）。'),
          actionLabel: t('刷新清单'),
          onAction: () => void loadAll(true),
        }
      : runtime?.needsMigration
        ? {
            tone: 'warning',
            message: t('首次修改前需迁移现有配置文件账号；迁移后以控制台数据库为准。'),
            actionLabel: runtime.canMigrate && runtimeEndpoints.length > 0 ? t('立即迁移') : undefined,
            actionDisabled: Boolean(busyKey),
            onAction: runtime.canMigrate && runtimeEndpoints.length > 0 ? handleMigrateNow : undefined,
          }
        : drift?.hasDivergence && driftImportTargets.length > 0 && canManage
          ? {
              tone: 'warning',
              message: t('检测到未导入的 YAML 账号配置差异，可在下方同步或写回。'),
              actionLabel: t('一键导入配置'),
              actionDisabled: mutationLocked,
              onAction: () => void handleImportDrift(driftImportTargets[0]!.id, false),
            }
          : drift?.hasDivergence && driftSavedOnly.length > 0 && canManage
            ? {
                tone: 'warning',
                message: t('账号 {0} 只保存在数据库中，zhin.config.yml 里没有。可写回配置文件，或在不需要时删除账号。', {
                  0: driftSavedOnly.map((entry) => entry.id).join(', '),
                }),
                actionLabel: drift.canWriteback && accounts.length > 0 ? t('写回 zhin.config.yml') : undefined,
                actionDisabled: mutationLocked,
                onAction: drift.canWriteback && accounts.length > 0 ? () => void handleWriteback() : undefined,
              }
          : !canManage && status.fields.length > 0
            ? {
                tone: 'default',
                message: t('仅支持只读查看（当前环境未启用账号持久化仓库）。'),
              }
            : null;

  const topNotice: AdapterWorkbenchAlert | null = notice
    ? {
        tone: notice.tone,
        message: notice.message,
        actionLabel: t('知道了'),
        onAction: () => setNotice(undefined),
      }
    : null;

  return (
    <AdapterWorkbenchShell
      icon={<MessageCircle className="size-4" />}
      title="Discord"
      statusSummary={statusSummary}
      addLabel={t('添加账号')}
      onAdd={canAdd ? () => openAddDialog('gateway') : undefined}
      addDisabled={mutationLocked}
      onRefresh={() => void loadAll(true)}
      refreshing={refreshing || loading}
      refreshLabel={t('刷新状态')}
      alert={topAlert}
      notice={topNotice}
      isEmpty={accounts.length === 0}
      emptyGuide={(
        <AdapterEmptyGuide
          icon={<MessageCircle className="size-5" />}
          title={t('尚未配置 Discord 机器人')}
          description={t('添加首个 Bot Token 并确认 MESSAGE CONTENT INTENT，即可连接服务器与斜杠命令。')}
          actionLabel={canAdd ? t('创建 Gateway 机器人') : undefined}
          onAction={canAdd ? () => openAddDialog('gateway') : undefined}
          actionDisabled={mutationLocked}
          secondaryAction={canAdd ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={mutationLocked}
              onClick={() => openAddDialog('interactions', guideInteractionsPath)}
              className="console-touch"
            >
              <Webhook className="size-4" />
              {t('创建 Interactions 机器人')}
            </Button>
          ) : undefined}
        />
      )}
      extraSlot={(
        <Tabs value={stageTab} onValueChange={(v) => setStageTab(v as 'runtime' | 'guide')}>
          <TabsList>
            <TabsTrigger value="runtime">{t('运行态与 Intents')}</TabsTrigger>
            <TabsTrigger value="guide">{t('接入指引与配置同步')}</TabsTrigger>
          </TabsList>

          <TabsContent value="runtime">
            <ContentStack gap="stack">
              {selectedAccount ? (
                <Card>
                  <CardHeader>
                    <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                      <ContentStack gap="tight">
                        <ContentStack direction="row" gap="tight" align="center" wrap>
                          <CardTitle>{selectedAccount.id}</CardTitle>
                          <StatusBadge status={activeState!.badge}>{activeState!.label}</StatusBadge>
                          <Badge variant={isInteractionsMode ? 'info' : 'secondary'}>
                            {isInteractionsMode ? 'Interactions' : 'Gateway'}
                          </Badge>
                          <Badge variant="outline">{activeLogLevel}</Badge>
                          {!isInteractionsMode && !activeHasMessageContent ? (
                            <Badge variant="warning">{t('缺少 MessageContent')}</Badge>
                          ) : null}
                        </ContentStack>
                        <CardDescription>
                          {selectedDuration ? `${t('在线 {0}', { 0: selectedDuration })} · ` : ''}
                          {selectedAccount.summary?.messageStats
                            ? `↑ ${selectedAccount.summary.messageStats.sent} · ↓ ${selectedAccount.summary.messageStats.received}`
                            : t('点击测试当前 Token 与 Gateway/Interactions 网关连通性。')}
                        </CardDescription>
                      </ContentStack>

                      <ContentStack direction="row" gap="tight" wrap align="center">
                        <Button asChild variant="primary" size="sm">
                          <a
                            href={discordScopeHref(selectedAccount.id)}
                            onClick={(event) => navigateSpa(discordScopeHref(selectedAccount.id), event)}
                            className="console-touch"
                          >
                            <MessageSquare />
                            {t('进入会话')}
                          </a>
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          loading={busyKey === `test:${selectedTestKey}`}
                          disabled={Boolean(busyKey)}
                          onClick={() => void handleTestConnection(selectedTestKey)}
                          className="console-touch"
                        >
                          <Activity />
                          {t('连通性测试')}
                        </Button>
                        {canUpdate && selectedAccount.runtimeEndpoint ? (
                          <Button
                            type="button"
                            variant="white"
                            size="sm"
                            disabled={mutationLocked || selectedBusyHere}
                            onClick={() => openEditDialog(selectedAccount.runtimeEndpoint!)}
                            className="console-touch"
                          >
                            <Pencil />
                            {t('编辑配置')}
                          </Button>
                        ) : null}
                        {status.canRemove && selectedAccount.runtimeEndpoint ? (
                          <Button
                            type="button"
                            variant="destructive-outline"
                            size="sm"
                            disabled={mutationLocked || selectedBusyHere}
                            onClick={() => setDeleteTarget(selectedAccount.runtimeEndpoint!)}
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
                      {selectedAccount.summary?.lastError?.message ? (
                        <Alert variant="destructive">
                          <AlertDescription>{selectedAccount.summary.lastError.message}</AlertDescription>
                        </Alert>
                      ) : selectedAccount.runtimeEndpoint?.execution?.status === 'failed'
                        && selectedAccount.runtimeEndpoint.execution.code ? (
                        <Alert variant="destructive">
                          <AlertDescription>{selectedAccount.runtimeEndpoint.execution.code}</AlertDescription>
                        </Alert>
                      ) : null}

                      {selectedTestOutcome ? (
                        <Alert variant={selectedTestOutcome.connected ? 'success' : 'destructive'}>
                          <AlertDescription>
                            <ContentStack direction="row" gap="tight" align="center" wrap>
                              <Activity className="size-4" />
                              <span>{selectedTestOutcome.connected ? t('连通通过') : t('连通异常')}</span>
                              {selectedTestOutcome.latencyMs !== undefined ? (
                                <Badge variant="outline">
                                  <span className="tabular-nums">{t('延迟 {0} ms', { 0: selectedTestOutcome.latencyMs })}</span>
                                </Badge>
                              ) : null}
                              {selectedTestOutcome.message ? <span>{selectedTestOutcome.message}</span> : null}
                              {selectedTestOutcome.checkedAt ? (
                                <span className="text-xs text-muted-foreground">
                                  {t('检查时间：{0}', { 0: new Date(selectedTestOutcome.checkedAt).toLocaleTimeString() })}
                                </span>
                              ) : null}
                            </ContentStack>
                          </AlertDescription>
                        </Alert>
                      ) : null}

                      <KeyValueList columns={2} items={stageKvItems} />

                      <Disclosure summary={t('更多参数与实例标识')}>
                        <KeyValueList
                          columns={1}
                          items={[
                            ...(selectedAccount.instanceId ? [{
                              key: 'instanceId',
                              label: t('实例 ID'),
                              value: <CodeText className="break-all">{selectedAccount.instanceId}</CodeText>,
                            }] : []),
                            {
                              key: 'canonicalId',
                              label: t('规范 ID'),
                              value: <CodeText className="break-all">{selectedAccount.canonicalId}</CodeText>,
                            },
                            ...(activeCfg.applicationId ? [{
                              key: 'applicationId',
                              label: 'Application ID',
                              value: <CodeText className="break-all">{activeCfg.applicationId}</CodeText>,
                            }] : []),
                            ...(activeCfg['defaultActivity.name'] ? [{
                              key: 'activity',
                              label: t('状态活动'),
                              value: `${activeCfg['defaultActivity.type'] || 'PLAYING'} · ${activeCfg['defaultActivity.name']}`,
                            }] : []),
                            ...(activeCfg['restApiProxy.port'] ? [{
                              key: 'restProxy',
                              label: t('REST 代理'),
                              value: <CodeText>{`127.0.0.1:${activeCfg['restApiProxy.port']}`}</CodeText>,
                            }] : []),
                            ...(activeCfg.gatewayFaultProxyUrl ? [{
                              key: 'gwProxy',
                              label: t('Gateway 代理'),
                              value: <CodeText className="break-all">{activeCfg.gatewayFaultProxyUrl}</CodeText>,
                            }] : []),
                          ]}
                        />
                      </Disclosure>
                    </ContentStack>
                  </CardContent>
                </Card>
              ) : null}

              <Card>
                <CardHeader>
                  <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                    <ContentStack gap="tight">
                      <CardTitle>{t('Gateway Intents 矩阵')}</CardTitle>
                      <CardDescription>
                        {t('直观检视 9 项 Gateway 意图开关与 MESSAGE CONTENT INTENT 特权状态。')}
                      </CardDescription>
                    </ContentStack>
                    {canUpdate && selectedAccount?.runtimeEndpoint ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={mutationLocked || selectedBusyHere}
                        onClick={() => openEditDialog(selectedAccount.runtimeEndpoint!)}
                        className="console-touch"
                      >
                        <Pencil />
                        {t('调整 Intents')}
                      </Button>
                    ) : null}
                  </ContentStack>
                </CardHeader>
                <CardContent>
                  <ContentStack gap="stack">
                    <Alert variant={activeHasMessageContent ? 'success' : 'warning'}>
                      <AlertDescription>
                        {activeHasMessageContent
                          ? t('当前启用 {0} / 9 项（含 MESSAGE CONTENT INTENT）', { 0: activeEffectiveIntents.length })
                          : t('当前仅 {0} / 9 项启用，未包含 MESSAGE CONTENT INTENT (32768)', { 0: activeEffectiveIntents.length })}
                      </AlertDescription>
                    </Alert>

                    <Grid min="14rem">
                      {DISCORD_INTENT_OPTIONS.map((opt) => {
                        const active = activeIntentSet.has(opt.bit);
                        return (
                          <div
                            key={opt.key}
                            className="rounded-sub bg-sunken p-3 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex flex-col gap-1">
                              <CodeText className="text-xs truncate">{opt.key}</CodeText>
                              <span className="text-xs text-muted-foreground truncate">
                                {opt.privileged ? t('特权意图：是') : t('标准意图')} · {active ? t('已激活') : t('未启用')}
                              </span>
                            </div>
                            <Badge variant={active ? 'success' : opt.privileged ? 'warning' : 'neutral'}>
                              <span className="tabular-nums">#{opt.bit}</span>
                            </Badge>
                          </div>
                        );
                      })}
                    </Grid>
                  </ContentStack>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>{t('OAuth2 机器人邀请链接生成器')}</CardTitle>
                  <CardDescription>
                    {t('输入 Application ID 并选择权限预设，生成可直接授权进群的 OAuth2 链接。')}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ContentStack gap="stack">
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
                          <Button
                            type="button"
                            variant="white"
                            size="sm"
                            onClick={() => copyText('invite-url', invitePreview.url)}
                            className="console-touch"
                          >
                            {copiedKey === 'invite-url' ? <Check /> : <Copy />}
                            {copiedKey === 'invite-url' ? t('已复制') : t('复制邀请链接')}
                          </Button>
                          {invitePreview.hasValidClientId ? (
                            <Button asChild variant="outline" size="sm">
                              <a
                                href={invitePreview.url}
                                target="_blank"
                                rel="noreferrer"
                                className="console-touch"
                              >
                                <Link2 />
                                {t('打开邀请页面')}
                              </a>
                            </Button>
                          ) : null}
                        </ContentStack>
                      </ContentStack>
                    </FormField>
                  </ContentStack>
                </CardContent>
              </Card>
            </ContentStack>
          </TabsContent>

          <TabsContent value="guide">
            <ContentStack gap="stack">
              <Card>
                <CardHeader>
                  <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                    <CardTitle>{t('Discord Developer Portal 接入清单')}</CardTitle>
                    <Button asChild variant="secondary" size="sm">
                      <a
                        href={DISCORD_DEV_PORTAL_URL}
                        target="_blank"
                        rel="noreferrer"
                        className="console-touch"
                      >
                        <ExternalLink />
                        {t('前往 Developer Portal')}
                      </a>
                    </Button>
                  </ContentStack>
                </CardHeader>
                <CardContent>
                  <ContentStack gap="stack">
                    <Grid min="16rem">
                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <span className="text-md font-medium text-foreground">{t('步骤 1 · 创建应用与 Bot Token')}</span>
                        <span className="text-sm text-muted-foreground">
                          {t('在 Bot 页生成并复制 Token；在 General Information 复制 Application ID 与 Ed25519 Public Key。')}
                        </span>
                      </div>
                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <span className="text-md font-medium text-foreground">{t('步骤 2 · 开启 Privileged Gateway Intents')}</span>
                        <span className="text-sm text-muted-foreground">
                          {t('若使用 Gateway 模式，务必开启 MESSAGE CONTENT INTENT；需要成员事件时一并开启 SERVER MEMBERS INTENT。')}
                        </span>
                      </div>
                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <span className="text-md font-medium text-foreground">{t('步骤 3 · Interactions 回调与权限预设')}</span>
                        <span className="text-sm text-muted-foreground">
                          {t('Webhook Interactions 需填公网 HTTPS 回调路径与公钥；完成后下方用 OAuth2 邀请机器人进群。')}
                        </span>
                      </div>
                    </Grid>

                    <Grid min="16rem">
                      <FormField label={t('Interactions 本地路径')} htmlFor="discord-guide-interactions-path">
                        <Input
                          id="discord-guide-interactions-path"
                          value={guideInteractionsPath}
                          placeholder="/discord/interactions"
                          onChange={(e) => setGuideInteractionsPath(e.target.value)}
                        />
                      </FormField>
                      <FormField label={t('Interactions 回调预览')}>
                        <ContentStack direction="row" gap="tight" align="center" wrap>
                          <CodeText className="break-all">{guideInteractionsUrl}</CodeText>
                          <Button
                            type="button"
                            variant="white"
                            size="sm"
                            onClick={() => copyText('guide-url', guideInteractionsUrl)}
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
                    {driftCount > 0
                      ? t('检测到 {0} 项与 zhin.config.yml 的配置差异，可按需导入运行目录或写回配置文件。', { 0: driftCount })
                      : t('当前运行时账号与 zhin.config.yml 保持一致，也可主动把持久化账号写回配置文件。')}
                  </CardDescription>
                </CardHeader>
                {driftCount > 0 ? (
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
                      {driftSavedOnly.map((entry) => (
                        <ContentStack key={entry.id} direction="row" gap="tight" align="center" justify="between" wrap>
                          <Badge variant="info"><CodeText>{entry.id}</CodeText></Badge>
                          <Badge variant="outline">{t('仅存在于数据库')}</Badge>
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
                        {t('写回 zhin.config.yml')}
                      </Button>
                    ) : null}
                  </ContentStack>
                </CardFooter>
              </Card>
            </ContentStack>
          </TabsContent>
        </Tabs>
      )}
      overlays={(
        <>
          <WorkbenchDrawer
            open={Boolean(editor)}
            size="wide"
            onOpenChange={(open) => {
              if (!open && !busyKey) {
                setEditor(undefined);
                setEditorError(undefined);
              }
            }}
            title={
              editor?.mode === 'edit'
                ? (editorReplacing ? t('替换 Discord 机器人') : t('编辑 Discord 机器人'))
                : t('添加 Discord 机器人')
            }
            description={
              editor?.mode === 'edit'
                ? t('账号「{0}」配置编辑', { 0: editor.originalId ?? editor.id })
                : t('填写 Discord Bot Token 与 Intents，连接 Discord 服务器并开放直达会话。')
            }
            footer={(
              <>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={Boolean(busyKey)}
                  onClick={() => {
                    setEditor(undefined);
                    setEditorError(undefined);
                  }}
                  className="console-touch"
                >
                  {t('取消')}
                </Button>
                {editor?.mode === 'add' ? (
                  <>
                    <Button
                      type="button"
                      variant="white"
                      loading={busyKey === 'dialog:add'}
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleDialogSave(false)}
                      className="console-touch"
                    >
                      {t('仅保存')}
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      loading={busyKey === 'dialog:add-start'}
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleDialogSave(true)}
                      className="console-touch"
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
                    className="console-touch"
                  >
                    {editorReplacing ? t('替换并保存') : t('保存修改')}
                  </Button>
                )}
              </>
            )}
          >
            {editor ? (
              <DiscordAccountForm
                editor={editor}
                editorReplacing={editorReplacing}
                editorError={editorError}
                busyKey={busyKey}
                locale={locale}
                fieldLookup={fieldLookup}
                copiedKey={copiedKey}
                onCopy={copyText}
                onChange={setEditor}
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
            description={
              deleteTarget
                ? t('确定删除 Discord 账号「{0}」吗？该账号 Gateway/Interactions 服务将被停止并移除。', { 0: deleteTarget.endpointId })
                : undefined
            }
            confirmLabel={t('确认删除')}
            cancelLabel={t('取消')}
            variant="destructive"
            onConfirm={async () => {
              if (!deleteTarget) return;
              const target = deleteTarget;
              await runMutation(`remove:${target.instanceId}`, 'remove', { instanceId: target.instanceId }, {
                onSuccess: () => {
                  setDeleteTarget(undefined);
                  setNotice({ tone: 'success', message: t('已删除账号「{0}」。', { 0: target.endpointId }) });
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
        </>
      )}
    >
      {accounts.map((acc) => {
        const st = summarizeStatus(acc.summary, acc.runtimeEndpoint, t);
        const isInteractions = acc.values.connection === 'interactions';
        const logLv = acc.values.logLevel || 'warn';
        const parsedCount = parseIntentBitsText(acc.values.intents).length;
        const accBusy = Boolean(
          (busyKey && acc.instanceId && busyKey.endsWith(`:${acc.instanceId}`))
          || busyKey === `test:${acc.canonicalId || acc.id}`,
        );
        const subtitle = isInteractions
          ? (acc.values.interactionsPath || '/discord/interactions')
          : (acc.values['restApiProxy.port']
            ? `proxy :${acc.values['restApiProxy.port']}`
            : `Gateway · ${logLv}`);

        const metrics: AdapterAccountMetric[] = [
          {
            label: t('传输模式'),
            value: isInteractions ? 'Interactions' : 'Gateway',
          },
          ...(!isInteractions
            ? [{ label: 'Intents', value: parsedCount > 0 ? `${parsedCount}` : t('默认') }]
            : []),
          ...(acc.summary?.messageStats
            ? [
                { label: t('已发送'), value: acc.summary.messageStats.sent },
                { label: t('已接收'), value: acc.summary.messageStats.received },
              ]
            : []),
        ];

        const menuItems: AdapterAccountMenuItem[] = [
          {
            key: 'select',
            label: t('查看详情'),
            onSelect: () => {
              setSelectedId(acc.id);
              setStageTab('runtime');
            },
          },
          ...(canUpdate && acc.runtimeEndpoint
            ? [{
                key: 'edit',
                label: t('编辑配置'),
                disabled: mutationLocked || accBusy,
                onSelect: () => {
                  setSelectedId(acc.id);
                  openEditDialog(acc.runtimeEndpoint!);
                },
              }]
            : []),
          {
            key: 'test',
            label: t('连通性测试'),
            disabled: Boolean(busyKey),
            onSelect: () => {
              setSelectedId(acc.id);
              setStageTab('runtime');
              void handleTestConnection(acc.canonicalId || acc.id);
            },
          },
          ...(status.canRemove && acc.runtimeEndpoint
            ? [{
                key: 'delete',
                label: t('删除账号'),
                variant: 'danger' as const,
                disabled: mutationLocked || accBusy,
                onSelect: () => setDeleteTarget(acc.runtimeEndpoint!),
              }]
            : []),
        ];

        return (
          <AdapterAccountCard
            key={acc.instanceId ?? acc.id}
            name={acc.id}
            subtitle={subtitle}
            avatarFallback="DC"
            state={st.cardState}
            statusLabel={st.label}
            selected={selectedAccount?.id === acc.id}
            enabled={acc.desiredEnabled}
            toggleDisabled={mutationLocked || acc.retiring || accBusy}
            toggleLabel={t('启用或停用实例 {0}', { 0: acc.id })}
            onToggleEnabled={
              canUpdate && acc.runtimeEndpoint
                ? () => handleToggleStartStop(acc.runtimeEndpoint!)
                : undefined
            }
            menuItems={menuItems}
            metrics={metrics}
            healthySummary={t('Discord 机器人在线运行中，已就绪接收频道与斜杠命令。')}
            errorMessage={
              acc.summary?.lastError?.message
              || (acc.runtimeEndpoint?.execution?.status === 'failed' ? acc.runtimeEndpoint.execution.code : undefined)
              || t('连接启动失败，请检查 Token 凭据后重试。')
            }
            footerMeta={`${isInteractions ? 'Interactions' : 'Gateway'} · log:${logLv}`}
            secondaryAction={
              st.cardState === 'error' && canUpdate && acc.runtimeEndpoint
                ? {
                    label: t('修改凭据'),
                    variant: 'soft',
                    disabled: mutationLocked || accBusy,
                    onClick: () => {
                      setSelectedId(acc.id);
                      openEditDialog(acc.runtimeEndpoint!);
                    },
                  }
                : undefined
            }
            primaryAction={
              st.cardState === 'online'
                ? {
                    label: t('进入会话'),
                    variant: 'secondary',
                    onClick: () => {
                      setSelectedId(acc.id);
                      navigateSpa(discordScopeHref(acc.id));
                    },
                  }
                : st.cardState === 'error' && canUpdate && acc.runtimeEndpoint
                  ? {
                      label: t('重试'),
                      variant: 'primary',
                      disabled: mutationLocked || accBusy,
                      loading: accBusy,
                      onClick: () => handleToggleStartStop(acc.runtimeEndpoint!),
                    }
                  : st.cardState === 'stopped' && canUpdate && acc.runtimeEndpoint
                    ? {
                        label: t('启动账号'),
                        variant: 'primary',
                        disabled: mutationLocked || accBusy,
                        loading: accBusy,
                        onClick: () => handleToggleStartStop(acc.runtimeEndpoint!),
                      }
                    : undefined
            }
          />
        );
      })}
    </AdapterWorkbenchShell>
  );
}
