import React, { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  Hash,
  KeyRound,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
  Webhook,
} from 'lucide-react';
import {
  PluginRpcError,
  useLocale,
  type AdapterConsoleStatus,
  type PluginUiText,
} from '@zhin.js/client';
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
  CardFooter,
  CardHeader,
  CardTitle,
  Chip,
  CodeText,
  ContentStack,
  EmptyState,
  ErrorAlert,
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
  WorkbenchHero,
  type ConsoleStatus,
  type KeyValueItem,
  type PipelineStep,
  type PipelineStepStatus,
  type WorkbenchStatusTone,
} from '@zhin.js/console-ui';
import {
  AccountEditorDrawer,
  DeleteAccountDialog,
  MigrationConfirmDialog,
  type AccountEditorMode,
  type AccountEditorSubmitPayload,
} from './AccountDialogs.js';
import { OnboardingGuidePanel } from './OnboardingGuidePanel.js';
import {
  DEFAULT_WEBHOOK_PATH,
  SLACK_ADAPTER_KEY,
  SLACK_DICTIONARY,
  SLACK_POLL_INTERVAL_MS,
  accountChatHref,
  buildAccountViews,
  buildWebhookUrl,
  callConsoleRpc,
  callPluginRpc,
  createSlackTranslator,
  defaultPreviewOrigin,
  errorText,
  importSlackEndpoint,
  normalizeDriftReport,
  normalizeEndpointSummaries,
  normalizeStatus,
  resolveSlackPluginId,
  shouldPollSlackAccounts,
  testSlackEndpointConnection,
  writebackSlackEndpoints,
  type ConnectionTestResult,
  type RuntimeEndpointMetadata,
  type SlackAccountView,
  type SlackDriftReport,
  type SlackMode,
  type SlackProbeFeedback,
} from './workbench.js';

const SLACK_API_APPS_URL = 'https://api.slack.com/apps';

export interface SlackWorkbenchProps {
  readonly pluginId?: string;
  readonly adapterKey?: string;
  readonly refreshKey?: number;
  readonly initialStatus?: unknown;
  readonly initialEndpoints?: unknown;
  readonly initialDrift?: unknown;
  readonly initialTestFeedback?: Readonly<Record<string, SlackProbeFeedback>>;
  readonly localeOverride?: 'zh-CN' | 'en';
}

function railStatusTone(account: SlackAccountView): WorkbenchStatusTone {
  if (account.online) return 'online';
  if (account.phase === 'failed') return 'danger';
  if (account.phase === 'starting' || account.phase === 'retrying' || account.phase === 'reconnecting' || account.running) {
    return 'warning';
  }
  return 'idle';
}

function railStatusPulse(account: SlackAccountView): boolean {
  return Boolean(account.online || account.phase === 'starting' || account.phase === 'retrying');
}

function accountConsoleStatus(account: SlackAccountView): ConsoleStatus {
  if (account.online) return 'ok';
  if (account.phase === 'failed') return 'danger';
  if (account.phase === 'starting' || account.phase === 'retrying' || account.phase === 'reconnecting' || account.running) {
    return 'progress';
  }
  return 'neutral';
}

function accountStatusLabel(account: SlackAccountView, i18n: PluginUiText): string {
  const { t } = i18n;
  if (account.online) return t('在线');
  if (account.phase === 'starting') return t('连接中');
  if (account.phase === 'reconnecting') return t('重连中');
  if (account.phase === 'retrying') return t('自动重试中');
  if (account.phase === 'failed') return t('启动失败');
  if (account.running) return t('等待连接');
  return t('已停用');
}

function logLevelVariant(level: SlackAccountView['logLevel']): 'destructive' | 'warning' | 'info' | 'secondary' {
  if (level === 'error') return 'destructive';
  if (level === 'warn') return 'warning';
  if (level === 'info') return 'info';
  return 'secondary';
}

function handleScopeLinkClick(href: string, event: MouseEvent<HTMLAnchorElement>): void {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  if (typeof window === 'undefined') return;
  event.preventDefault();
  window.history.pushState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function SlackWorkbench(props: SlackWorkbenchProps = {}) {
  const detectedI18n = useLocale(SLACK_DICTIONARY);
  const i18n = useMemo(
    () => (props.localeOverride ? createSlackTranslator(props.localeOverride) : detectedI18n),
    [detectedI18n, props.localeOverride],
  );
  const { t } = i18n;

  const hasInitialSnapshot =
    props.initialStatus !== undefined ||
    props.initialEndpoints !== undefined ||
    props.initialDrift !== undefined;

  const [pluginId, setPluginId] = useState<string>(props.pluginId || SLACK_ADAPTER_KEY);
  const [status, setStatus] = useState<AdapterConsoleStatus>(() => normalizeStatus(props.initialStatus ?? {}));
  const [accounts, setAccounts] = useState<readonly SlackAccountView[]>(() =>
    buildAccountViews(
      normalizeStatus(props.initialStatus ?? {}),
      normalizeEndpointSummaries(props.initialEndpoints ?? {}),
    ),
  );
  const [drift, setDrift] = useState<SlackDriftReport>(() => normalizeDriftReport(props.initialDrift ?? {}));
  const [loading, setLoading] = useState(!hasInitialSnapshot);
  const [hasLoaded, setHasLoaded] = useState(hasInitialSnapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stageTab, setStageTab] = useState<'runtime' | 'guide'>('runtime');
  const [previewMode, setPreviewMode] = useState<SlackMode>('socket');
  const [copiedTarget, setCopiedTarget] = useState<'pipeline' | 'stage' | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [probeBusyId, setProbeBusyId] = useState<string | null>(null);
  const [driftBusy, setDriftBusy] = useState(false);
  const [testFeedback, setTestFeedback] = useState<Readonly<Record<string, SlackProbeFeedback>>>(
    () => props.initialTestFeedback ?? {},
  );

  const [editorMode, setEditorMode] = useState<AccountEditorMode>({ open: false });
  const [deleteTarget, setDeleteTarget] = useState<SlackAccountView | null>(null);
  const [migrationDialogOpen, setMigrationDialogOpen] = useState(false);
  const [pendingMutation, setPendingMutation] = useState<(() => Promise<void>) | null>(null);

  const mountedRef = useRef(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchInFlightRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const fetchAll = useCallback(async (isInitial = false, silent = false) => {
    if (silent && fetchInFlightRef.current) return;
    fetchInFlightRef.current = true;
    if (isInitial) setLoading(true);
    else if (!silent) setRefreshing(true);

    try {
      const targetPluginId = await resolveSlackPluginId(props.pluginId);
      if (!mountedRef.current) return;
      setPluginId(targetPluginId);

      const [statusRes, endpointsRes, driftRes] = await Promise.allSettled([
        callPluginRpc(targetPluginId, 'status'),
        callConsoleRpc('endpoint.list'),
        callPluginRpc(targetPluginId, 'endpoint-drift'),
      ]);

      if (!mountedRef.current) return;

      if (statusRes.status === 'rejected') {
        setLoadError(errorText(statusRes.reason, i18n));
        setStatus((prev) => prev ?? normalizeStatus({}));
      } else {
        setLoadError(null);
        const nextStatus = normalizeStatus(statusRes.value);
        const summaries = endpointsRes.status === 'fulfilled'
          ? normalizeEndpointSummaries(endpointsRes.value)
          : [];
        const nextAccounts = buildAccountViews(nextStatus, summaries);
        setStatus(nextStatus);
        setHasLoaded(true);
        setAccounts(nextAccounts);
        setDrift(driftRes.status === 'fulfilled' ? normalizeDriftReport(driftRes.value) : normalizeDriftReport({}));
      }
    } catch (error) {
      if (mountedRef.current) setLoadError(errorText(error, i18n));
    } finally {
      fetchInFlightRef.current = false;
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [i18n, props.pluginId]);

  useEffect(() => {
    if (hasInitialSnapshot && props.refreshKey === undefined) return;
    void fetchAll(!hasInitialSnapshot);
  }, [fetchAll, hasInitialSnapshot, props.refreshKey]);

  const hasSettlingAccount = useMemo(() => shouldPollSlackAccounts(accounts), [accounts]);

  useEffect(() => {
    if (!hasSettlingAccount) return undefined;
    const timer = setInterval(() => {
      void fetchAll(false, true);
    }, SLACK_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [fetchAll, hasSettlingAccount]);

  const runtime = status.runtime;
  const canWrite = Boolean(status.configStore && runtime?.canManage !== false);
  const canAdd = Boolean(status.canAdd && canWrite);
  const canRemove = Boolean(status.canRemove && canWrite);
  const needsMigration = Boolean(runtime?.needsMigration && runtime?.canMigrate);

  const runCasMutation = useCallback(
    async (
      method: string,
      payload: Readonly<Record<string, unknown>>,
      options?: {
        readonly confirmMigration?: boolean;
        readonly onAfterConfirmed?: (res: unknown) => Promise<void>;
      },
    ) => {
      const confirmMigration = options?.confirmMigration ?? false;
      const exec = async (confirmed: boolean) => {
        const res = await callPluginRpc(pluginId, method, {
          ...payload,
          expectedGeneration: runtime?.generation ?? 0,
          expectedRevision: runtime?.revision ?? null,
          ...(confirmed ? { confirmMigration: true } : {}),
        });
        await fetchAll(false);
        return res;
      };

      try {
        return await exec(confirmMigration);
      } catch (error) {
        if (
          !confirmMigration &&
          error instanceof PluginRpcError &&
          error.code === 'conflict' &&
          error.message.includes('迁移')
        ) {
          setPendingMutation(() => async () => {
            const res = await exec(true);
            if (options?.onAfterConfirmed) {
              await options.onAfterConfirmed(res);
            }
          });
          setMigrationDialogOpen(true);
          throw error;
        }
        throw error;
      }
    },
    [fetchAll, pluginId, runtime?.generation, runtime?.revision],
  );

  const handleCopyUrl = useCallback(async (url: string, target: 'pipeline' | 'stage') => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setCopiedTarget(target);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          if (mountedRef.current) setCopiedTarget(null);
        }, 1800);
      }
    } catch {
      setCopiedTarget(null);
    }
  }, []);

  const startEndpointFromResult = useCallback(
    async (mutationResult: unknown, targetId: string) => {
      const typed = mutationResult as {
        readonly instanceId?: string;
        readonly runtime?: {
          readonly generation?: number;
          readonly revision?: number | null;
          readonly endpoints?: readonly RuntimeEndpointMetadata[];
        };
      } | undefined;
      try {
        const nextGen = typed?.runtime?.generation ?? runtime?.generation ?? 0;
        const nextRev = typed?.runtime?.revision ?? runtime?.revision ?? null;
        const created = typed?.runtime?.endpoints?.find(
          (ep) => ep.endpointId === targetId && !ep.removed && !ep.retiring,
        );
        const createdInstanceId = created?.instanceId ?? typed?.instanceId;
        await callPluginRpc(pluginId, 'endpoint-start', {
          ...(createdInstanceId ? { instanceId: createdInstanceId } : {}),
          id: targetId,
          expectedGeneration: nextGen,
          expectedRevision: nextRev,
        });
      } catch (startErr) {
        setActionError(errorText(startErr, i18n));
      } finally {
        await fetchAll(false);
      }
    },
    [fetchAll, i18n, pluginId, runtime?.generation, runtime?.revision],
  );

  const handleEditorSubmit = async (payload: AccountEditorSubmitPayload) => {
    setActionError(null);
    setActionNotice(null);

    if (payload.kind === 'add') {
      const afterAdd = async (addResult: unknown) => {
        setSelectedId(payload.id);
        if (payload.autoStart) {
          await startEndpointFromResult(addResult, payload.id);
        }
      };
      const addResult = await runCasMutation(
        'endpoint-add',
        {
          id: payload.id,
          values: payload.values,
        },
        {
          onAfterConfirmed: async (res) => {
            await afterAdd(res);
            setEditorMode({ open: false });
          },
        },
      );
      await afterAdd(addResult);
      return;
    }

    if (payload.kind === 'replace') {
      const previous = accounts.find(
        (acc) => (payload.instanceId && acc.instanceId === payload.instanceId) || acc.id === payload.id,
      );
      const shouldStart = payload.autoStart ?? Boolean(previous?.desiredEnabled || previous?.running);
      const afterReplace = async (replaceResult: unknown) => {
        setSelectedId(payload.id);
        if (shouldStart) {
          await startEndpointFromResult(replaceResult, payload.id);
          setActionNotice(t('账号已替换并正在启动连接'));
        } else {
          setActionNotice(t('账号已替换，请按需启动连接'));
        }
      };
      const replaceResult = await runCasMutation(
        'endpoint-replace',
        {
          instanceId: payload.instanceId,
          id: payload.id,
          values: payload.values,
        },
        {
          onAfterConfirmed: async (res) => {
            await afterReplace(res);
            setEditorMode({ open: false });
          },
        },
      );
      await afterReplace(replaceResult);
      return;
    }

    await runCasMutation('endpoint-update', {
      instanceId: payload.instanceId,
      id: payload.id,
      values: payload.values,
    });
  };

  const handleToggleStart = async (account: SlackAccountView, start: boolean) => {
    setActionError(null);
    setActionNotice(null);
    setBusyId(account.id);
    try {
      await runCasMutation(start ? 'endpoint-start' : 'endpoint-stop', {
        ...(account.instanceId ? { instanceId: account.instanceId } : {}),
        id: account.id,
      });
      setSelectedId(account.id);
    } catch (error) {
      setActionError(errorText(error, i18n));
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleTestConnection = async (account: SlackAccountView) => {
    setActionError(null);
    setProbeBusyId(account.id);
    try {
      const result: ConnectionTestResult = await testSlackEndpointConnection(
        account.canonicalId ?? account.id,
      );
      if (!mountedRef.current) return;
      const reachable = Boolean(result?.reachable);
      const connected = Boolean(result?.connected);
      const ok = reachable || connected;
      setTestFeedback((prev) => ({
        ...prev,
        [account.id]: {
          accountId: account.id,
          ok,
          reachable,
          connected,
          ...(typeof result?.latencyMs === 'number' ? { latencyMs: result.latencyMs } : {}),
          ...(typeof result?.phase === 'string' ? { phase: result.phase } : {}),
          ...(typeof result?.transportState === 'string' ? { transportState: result.transportState } : {}),
          message: result?.message || (ok ? t('探针检测通过') : t('探针检测异常')),
          testedAt: Date.now(),
        },
      }));
    } catch (error) {
      if (!mountedRef.current) return;
      setTestFeedback((prev) => ({
        ...prev,
        [account.id]: {
          accountId: account.id,
          ok: false,
          reachable: false,
          connected: false,
          message: errorText(error, i18n),
          testedAt: Date.now(),
        },
      }));
    } finally {
      if (mountedRef.current) setProbeBusyId(null);
    }
  };

  const handleDeleteAccount = async (account: SlackAccountView) => {
    setActionError(null);
    await runCasMutation('endpoint-remove', {
      ...(account.instanceId ? { instanceId: account.instanceId } : {}),
      id: account.id,
    });
    if (selectedId === account.id) setSelectedId(null);
  };

  const handleImportDrifted = async () => {
    const targets = drift.entries.filter((entry) => entry.kind === 'config_only' || entry.kind === 'changed');
    if (targets.length === 0) return;
    setActionError(null);
    setActionNotice(null);
    const execute = async (confirmMigration: boolean) => {
      setDriftBusy(true);
      try {
        for (const entry of targets) {
          await importSlackEndpoint(pluginId, {
            id: entry.id,
            start: entry.desiredEnabled ?? false,
            expectedGeneration: runtime?.generation ?? 0,
            expectedRevision: runtime?.revision ?? null,
            ...(confirmMigration ? { confirmMigration: true } : {}),
          });
        }
        setActionNotice(t('从配置导入完成'));
        await fetchAll(false);
      } finally {
        if (mountedRef.current) setDriftBusy(false);
      }
    };
    try {
      await execute(false);
    } catch (error) {
      if (error instanceof PluginRpcError && error.code === 'conflict' && error.message.includes('迁移') && runtime?.canMigrate) {
        setPendingMutation(() => () => execute(true));
        setMigrationDialogOpen(true);
        return;
      }
      setActionError(errorText(error, i18n));
    }
  };

  const handleWriteback = async () => {
    setActionError(null);
    setActionNotice(null);
    if (accounts.length === 0) return;
    setDriftBusy(true);
    try {
      const res = await writebackSlackEndpoints(pluginId, {
        ids: accounts.map((acc) => acc.id),
        ...(runtime?.generation !== undefined ? { expectedGeneration: runtime.generation } : {}),
      });
      setActionNotice(res?.message ?? t('写回成功'));
      await fetchAll(false);
    } catch (error) {
      setActionError(errorText(error, i18n));
    } finally {
      if (mountedRef.current) setDriftBusy(false);
    }
  };

  const stats = useMemo(() => {
    let online = 0;
    let socket = 0;
    let http = 0;
    let streaming = 0;
    let starting = 0;
    let failed = 0;
    for (const acc of accounts) {
      if (acc.mode === 'http') http += 1;
      else socket += 1;
      if (acc.streaming) streaming += 1;
      if (acc.online) online += 1;
      else if (acc.phase === 'failed') failed += 1;
      else if (acc.phase === 'starting' || acc.phase === 'retrying' || acc.running) starting += 1;
    }
    return { online, socket, http, streaming, starting, failed };
  }, [accounts]);

  const selectedAccount = accounts.find((acc) => acc.id === selectedId) ?? accounts[0];
  const origin = defaultPreviewOrigin();
  const activeMode: SlackMode = selectedAccount ? selectedAccount.mode : previewMode;
  const isHttpMode = activeMode === 'http';
  const activeWebhookPath = selectedAccount?.webhookPath ?? DEFAULT_WEBHOOK_PATH;
  const activeWebhookUrl = buildWebhookUrl(origin, activeWebhookPath);
  const activeOnline = Boolean(selectedAccount?.online);
  const activeFailed = selectedAccount?.phase === 'failed';
  const activeRunning = Boolean(selectedAccount?.running);

  const heroStatus = useMemo(() => {
    if (stats.online > 0) {
      return { label: t('网关在线'), tone: 'online' as const, pulse: true };
    }
    if (stats.failed > 0) {
      return { label: t('实例异常'), tone: 'danger' as const, pulse: false };
    }
    if (stats.starting > 0) {
      return { label: t('正在建连'), tone: 'warning' as const, pulse: true };
    }
    return { label: t('等待接入'), tone: 'idle' as const, pulse: false };
  }, [stats.failed, stats.online, stats.starting, t]);

  const pipelineSteps = useMemo<readonly PipelineStep[]>(() => {
    const appStatus: PipelineStepStatus = activeOnline
      ? 'ready'
      : activeFailed
        ? 'danger'
        : selectedAccount
          ? 'active'
          : 'idle';
    const transportStatus: PipelineStepStatus = activeOnline
      ? 'ready'
      : activeFailed
        ? 'danger'
        : activeRunning
          ? 'active'
          : 'idle';
    const hasAuthCred = selectedAccount
      ? isHttpMode
        ? Boolean(selectedAccount.signingSecretDisplay)
        : Boolean(selectedAccount.appTokenDisplay)
      : false;
    const authStatus: PipelineStepStatus = hasAuthCred
      ? (activeOnline ? 'ready' : 'active')
      : 'idle';
    const dispatchStatus: PipelineStepStatus = activeOnline
      ? 'ready'
      : activeRunning
        ? 'active'
        : 'idle';

    return [
      {
        id: 'slack-app',
        icon: <Hash className="size-4" />,
        title: 'Slack App',
        subtitle: t('xoxb- 机器人令牌与权限范围'),
        value: selectedAccount ? selectedAccount.id : 'api.slack.com/apps',
        status: appStatus,
      },
      {
        id: 'transport',
        icon: isHttpMode ? <Webhook className="size-4" /> : <Radio className="size-4" />,
        title: isHttpMode ? t('Events API 回调') : t('Socket Mode (xapp-)'),
        subtitle: isHttpMode ? t('公网 HTTPS Request URL 回调') : t('主动建立 WSS 长连接'),
        value: isHttpMode ? activeWebhookUrl : 'wss-primary.slack.com',
        status: transportStatus,
        action: (
          <Button
            type="button"
            variant="white"
            size="sm"
            onClick={() => void handleCopyUrl(activeWebhookUrl, 'pipeline')}
            className="console-touch"
          >
            {copiedTarget === 'pipeline' ? <Check className="size-4" /> : <Copy className="size-4" />}
            {copiedTarget === 'pipeline' ? t('已复制') : t('复制 Request URL')}
          </Button>
        ),
      },
      {
        id: 'signing',
        icon: <ShieldCheck className="size-4" />,
        title: t('Signing Secret 验签'),
        subtitle: isHttpMode ? t('X-Slack-Signature 请求体校验') : t('App Token 与 auth.test 校验'),
        value: selectedAccount
          ? (isHttpMode
              ? (selectedAccount.signingSecretDisplay ? t('HMAC 已配置') : t('待配置密钥'))
              : (selectedAccount.appTokenDisplay ? t('xapp- 已配置') : t('待配置密钥')))
          : t('待绑定凭证'),
        status: authStatus,
      },
      {
        id: 'dispatch',
        icon: <MessageSquare className="size-4" />,
        title: t('频道与线程响应'),
        subtitle: t('Block Kit 与 thread_ts 路由'),
        value: selectedAccount
          ? (selectedAccount.streaming
              ? t('流式更新 ({0}ms)', selectedAccount.streamingIntervalMs)
              : t('标准整条投递'))
          : t('支持流式 / Block Kit'),
        status: dispatchStatus,
      },
    ];
  }, [
    activeFailed,
    activeOnline,
    activeRunning,
    activeWebhookUrl,
    copiedTarget,
    handleCopyUrl,
    isHttpMode,
    selectedAccount,
    t,
  ]);

  if (loading) {
    return <LoadingBlock label={t('正在加载 Slack 工作台…')} lines={4} />;
  }

  const selectedFeedback = selectedAccount ? testFeedback[selectedAccount.id] : undefined;
  const selectedBusy = Boolean(selectedAccount && busyId === selectedAccount.id);
  const selectedProbeBusy = Boolean(selectedAccount && probeBusyId === selectedAccount.id);
  const selectedWebhookUrl = selectedAccount ? buildWebhookUrl(origin, selectedAccount.webhookPath) : activeWebhookUrl;
  const importTargets = drift.entries.filter((e) => e.kind === 'config_only' || e.kind === 'changed');

  const stageKvItems: KeyValueItem[] = selectedAccount
    ? [
        {
          key: 'mode',
          label: t('连接模式'),
          value: selectedAccount.mode === 'socket' ? 'Socket Mode' : 'Events API',
        },
        {
          key: 'logLevel',
          label: t('SDK 日志级别'),
          value: (
            <Badge variant={logLevelVariant(selectedAccount.logLevel)}>
              {selectedAccount.logLevel}
            </Badge>
          ),
        },
        {
          key: 'prefix',
          label: t('命令前缀'),
          value:
            selectedAccount.commandPrefix === undefined ? (
              <span className="text-muted-foreground">{t('继承全局默认')}</span>
            ) : selectedAccount.commandPrefix === '' ? (
              <span className="text-muted-foreground">{t('无前缀（空）')}</span>
            ) : (
              <CodeText>{selectedAccount.commandPrefix}</CodeText>
            ),
          muted: selectedAccount.commandPrefix === undefined,
        },
        {
          key: 'streaming',
          label: t('流式回复'),
          value: selectedAccount.streaming
            ? `${t('已开启')} (${selectedAccount.streamingIntervalMs}ms)`
            : t('已关闭'),
        },
        {
          key: 'ping',
          label: t('心跳超时'),
          value: <span className="tabular-nums">{`${selectedAccount.clientPingTimeout} ms`}</span>,
        },
        {
          key: 'credentials',
          label: t('已配置的环境变量或密钥'),
          value: (
            <ContentStack direction="row" gap="tight" wrap>
              <Badge variant={selectedAccount.tokenDisplay ? 'success' : 'neutral'}>
                {selectedAccount.tokenDisplay === '••••••'
                  ? 'Bot: ••••••'
                  : (selectedAccount.tokenDisplay ?? 'Bot: —')}
              </Badge>
              {selectedAccount.appTokenDisplay ? (
                <Badge variant="outline">
                  {selectedAccount.appTokenDisplay === '••••••'
                    ? 'App: ••••••'
                    : `App: ${selectedAccount.appTokenDisplay}`}
                </Badge>
              ) : null}
              {selectedAccount.signingSecretDisplay ? (
                <Badge variant="outline">
                  {selectedAccount.signingSecretDisplay === '••••••'
                    ? 'HMAC: ••••••'
                    : `HMAC: ${selectedAccount.signingSecretDisplay}`}
                </Badge>
              ) : null}
            </ContentStack>
          ),
        },
        ...(selectedAccount.mode === 'http'
          ? [
              {
                key: 'webhook',
                label: t('Request URL'),
                value: (
                  <ContentStack direction="row" gap="tight" align="center" wrap>
                    <CodeText className="break-all">{selectedWebhookUrl}</CodeText>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleCopyUrl(selectedWebhookUrl, 'stage')}
                      className="console-touch"
                    >
                      {copiedTarget === 'stage' ? <Check className="size-4" /> : <Copy className="size-4" />}
                      {copiedTarget === 'stage' ? t('已复制') : t('复制回调地址')}
                    </Button>
                  </ContentStack>
                ),
              },
            ]
          : []),
        ...(selectedAccount.webApiProxyPort || selectedAccount.streamProxyPort
          ? [
              {
                key: 'proxies',
                label: t('回环代理'),
                value: (
                  <CodeText>
                    {[
                      selectedAccount.webApiProxyPort ? `API:${selectedAccount.webApiProxyPort}` : '',
                      selectedAccount.streamProxyPort
                        ? `WSS:${selectedAccount.streamProxyPort}${selectedAccount.streamProxyServerName ? ` (${selectedAccount.streamProxyServerName})` : ''}`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </CodeText>
                ),
              },
            ]
          : []),
      ]
    : [];

  return (
    <ContentStack gap="section">
      <WorkbenchHero
        tone="indigo"
        icon={<Hash className="size-4" />}
        title={t('Slack 应用工作台')}
        subtitle={t('Slack 应用凭证与连接管理')}
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">Slack Bolt · Block Kit</Badge>
            {stats.http > 0 ? <Badge variant="info">{t('含 Events API')}</Badge> : null}
          </>
        )}
        actions={(
          <>
            <Button
              type="button"
              variant="white"
              size="sm"
              loading={refreshing}
              onClick={() => void fetchAll(false)}
              className="console-touch"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              {t('刷新状态')}
            </Button>
            {canAdd ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setEditorMode({ open: true, kind: 'add' })}
                className="console-touch"
              >
                <Plus className="size-4" aria-hidden="true" />
                {t('添加 Slack 应用')}
              </Button>
            ) : null}
          </>
        )}
        metrics={[
          {
            label: t('在线应用'),
            value: stats.online,
            hint: t('共 {0} 个实例', accounts.length),
            tone: stats.online > 0 ? 'success' : 'default',
          },
          {
            label: t('Socket 模式'),
            value: stats.socket,
            hint: t('WSS xapp-'),
            tone: stats.socket > 0 ? 'primary' : 'default',
          },
          {
            label: t('Events 回调'),
            value: stats.http,
            hint: t('HTTPS POST'),
            tone: stats.http > 0 ? 'primary' : 'default',
          },
          {
            label: t('流式响应'),
            value: stats.streaming,
            hint: t('Block Kit 刷新'),
            tone: stats.streaming > 0 ? 'success' : 'default',
          },
        ]}
      />

      {loadError ? (
        <ErrorAlert error={loadError} onRetry={() => void fetchAll(true)} />
      ) : null}

      {actionError ? (
        <ErrorAlert error={actionError} onRetry={() => setActionError(null)} />
      ) : null}

      {actionNotice ? (
        <Banner tone="neutral">{actionNotice}</Banner>
      ) : null}

      {hasLoaded && !loadError && !canWrite && status.configStore === false ? (
        <Banner tone="neutral">{t('权限不足或仅只读查看：无法修改账号配置')}</Banner>
      ) : null}

      {needsMigration ? (
        <Banner
          tone="warn"
          action={
            <Button
              type="button"
              variant="white"
              size="sm"
              className="console-touch"
              onClick={() => {
                if (accounts.length === 0) {
                  setEditorMode({ open: true, kind: 'add' });
                  return;
                }
                const first = accounts[0]!;
                setPendingMutation(() => async () => {
                  await callPluginRpc(pluginId, 'endpoint-import', {
                    id: first.id,
                    start: first.running,
                    expectedGeneration: runtime?.generation ?? 0,
                    expectedRevision: runtime?.revision ?? null,
                    confirmMigration: true,
                  });
                  await fetchAll(false);
                });
                setMigrationDialogOpen(true);
              }}
            >
              {t('确认迁移')}
            </Button>
          }
        >
          {t('首次使用请确认迁移 YAML 账号清单')}
        </Banner>
      ) : null}

      {drift.hasDivergence && canWrite ? (
        <Banner
          tone="warn"
          action={(
            <ContentStack direction="row" gap="tight" wrap>
              {drift.canImport && importTargets.length > 0 ? (
                <Button
                  type="button"
                  variant="white"
                  size="sm"
                  loading={driftBusy}
                  onClick={() => void handleImportDrifted()}
                  className="console-touch"
                >
                  {t('从配置导入')}
                </Button>
              ) : null}
              {drift.canWriteback && accounts.length > 0 ? (
                <Button
                  type="button"
                  variant="white"
                  size="sm"
                  loading={driftBusy}
                  onClick={() => void handleWriteback()}
                  className="console-touch"
                >
                  {t('写回配置文件')}
                </Button>
              ) : null}
            </ContentStack>
          )}
        >
          {t('发现运行时账号与 zhin.config.yml 不一致，可按需导入或写回')}
        </Banner>
      ) : null}

      <PipelineFlow
        title={t('Slack 接入与验签拓扑')}
        description={
          selectedAccount
            ? `${selectedAccount.id} · ${selectedAccount.mode === 'socket' ? 'Socket Mode' : 'Events API'} · log=${selectedAccount.logLevel}`
            : t('从 Workspace 应用创建到通道接入、请求签名校验与线程消息分发')
        }
        actions={(
          <ContentStack direction="row" gap="tight" align="center" wrap>
            {!selectedAccount ? (
              <>
                <Chip
                  pressed={previewMode === 'socket'}
                  onPressedChange={() => setPreviewMode('socket')}
                  className="console-touch"
                >
                  {t('预览 Socket Mode')}
                </Chip>
                <Chip
                  pressed={previewMode === 'http'}
                  onPressedChange={() => setPreviewMode('http')}
                  className="console-touch"
                >
                  {t('预览 Events API')}
                </Chip>
              </>
            ) : null}
            <Badge variant={isHttpMode ? 'info' : 'success'}>
              {isHttpMode ? 'Events API' : 'Socket Mode'}
            </Badge>
          </ContentStack>
        )}
        steps={pipelineSteps}
      />

      <MasterDetailWorkbench
        railWidth="default"
        railHeader={(
          <div className="flex items-center justify-between gap-2">
            <span className="text-md font-medium text-foreground">{t('Workspace 实例')}</span>
            <Badge variant="neutral" className="tabular-nums">{accounts.length}</Badge>
          </div>
        )}
        rail={
          accounts.length === 0 ? (
            <EmptyState
              compact
              illustration="generic"
              title={t('暂无实例')}
              description={t('点击下方添加接入')}
            />
          ) : (
            <div className="flex flex-col gap-1">
              {accounts.map((account) => {
                const isSelected = selectedAccount?.id === account.id;
                const isBusy = busyId === account.id;
                return (
                  <BotRailItem
                    key={account.id}
                    icon={<Hash className="size-4" />}
                    title={account.id}
                    subtitle={
                      <CodeText tone="plain">
                        {account.mode === 'http' ? account.webhookPath : `log:${account.logLevel}`}
                      </CodeText>
                    }
                    status={{
                      tone: railStatusTone(account),
                      pulse: railStatusPulse(account),
                      label: accountStatusLabel(account, i18n),
                    }}
                    badge={(
                      <Badge variant={account.mode === 'socket' ? 'success' : 'info'}>
                        {account.mode === 'socket' ? 'Socket' : 'Events'}
                      </Badge>
                    )}
                    actions={
                      canWrite && account.instanceId ? (
                        <Switch
                          checked={account.running}
                          disabled={isBusy}
                          aria-label={t('启停实例 {0}', account.id)}
                          onCheckedChange={(checked) => void handleToggleStart(account, checked)}
                        />
                      ) : undefined
                    }
                    selected={isSelected}
                    onClick={() => setSelectedId(account.id)}
                  />
                );
              })}
            </div>
          )
        }
        railFooter={
          canAdd ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setEditorMode({ open: true, kind: 'add' })}
              className="w-full console-touch"
            >
              <Plus className="size-4" aria-hidden="true" />
              {t('添加应用')}
            </Button>
          ) : undefined
        }
        stage={(
          <Tabs value={stageTab} onValueChange={(next) => setStageTab(next === 'guide' ? 'guide' : 'runtime')}>
            <TabsList>
              <TabsTrigger value="runtime">{t('运行态与连通探针')}</TabsTrigger>
              <TabsTrigger value="guide">{t('平台接入与配置同步')}</TabsTrigger>
            </TabsList>

            <TabsContent value="runtime">
              <ContentStack gap="stack">
                {selectedAccount ? (
                  <Card>
                    <CardHeader>
                      <ContentStack direction="row" gap="stack" align="center" justify="between" wrap>
                        <ContentStack direction="row" gap="tight" align="center" wrap>
                          <CardTitle>
                            <CodeText>{selectedAccount.id}</CodeText>
                          </CardTitle>
                          <StatusBadge status={accountConsoleStatus(selectedAccount)}>
                            {accountStatusLabel(selectedAccount, i18n)}
                          </StatusBadge>
                          <Badge variant={selectedAccount.mode === 'socket' ? 'success' : 'info'}>
                            {selectedAccount.mode === 'socket' ? 'Socket Mode' : 'Events API'}
                          </Badge>
                          <Badge variant={logLevelVariant(selectedAccount.logLevel)}>
                            {`log:${selectedAccount.logLevel}`}
                          </Badge>
                        </ContentStack>

                        <ContentStack direction="row" gap="tight" align="center" wrap>
                          {canWrite && selectedAccount.instanceId ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              loading={selectedBusy}
                              disabled={selectedBusy}
                              onClick={() => void handleToggleStart(selectedAccount, !selectedAccount.running)}
                              className="console-touch"
                            >
                              {selectedAccount.running ? <Square className="size-4" /> : <Play className="size-4" />}
                              {selectedAccount.running ? t('停止账号') : t('启动账号')}
                            </Button>
                          ) : null}

                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            loading={selectedProbeBusy}
                            disabled={selectedProbeBusy}
                            onClick={() => void handleTestConnection(selectedAccount)}
                            className="console-touch"
                          >
                            <Activity className="size-4" aria-hidden="true" />
                            {t('运行探针')}
                          </Button>

                          <Button asChild variant="white" size="sm">
                            <a
                              href={accountChatHref(selectedAccount.id)}
                              onClick={(e) => handleScopeLinkClick(accountChatHref(selectedAccount.id), e)}
                              className="console-touch"
                            >
                              <MessageSquare className="size-4" aria-hidden="true" />
                              {t('进入对话')}
                            </a>
                          </Button>

                          {canWrite ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={selectedBusy}
                              onClick={() => setEditorMode({ open: true, kind: 'edit', account: selectedAccount })}
                              className="console-touch"
                            >
                              {status.runtime?.canReplace ? <KeyRound className="size-4" /> : <Pencil className="size-4" />}
                              {t('编辑配置')}
                            </Button>
                          ) : null}

                          {canRemove && selectedAccount.instanceId ? (
                            <Button
                              type="button"
                              variant="destructive-outline"
                              size="sm"
                              disabled={selectedBusy}
                              onClick={() => setDeleteTarget(selectedAccount)}
                              className="console-touch"
                            >
                              <Trash2 className="size-4" aria-hidden="true" />
                              {t('删除')}
                            </Button>
                          ) : null}
                        </ContentStack>
                      </ContentStack>
                    </CardHeader>

                    <CardContent>
                      <ContentStack gap="stack">
                        {selectedFeedback ? (
                          <Alert variant={selectedFeedback.ok ? 'success' : 'destructive'}>
                            <AlertTitle>
                              <span className="inline-flex flex-wrap items-center gap-2">
                                <span>{selectedFeedback.ok ? t('探针检测通过') : t('探针检测异常')}</span>
                                {typeof selectedFeedback.latencyMs === 'number' ? (
                                  <Badge variant={selectedFeedback.ok ? 'success' : 'destructive'}>
                                    <span className="tabular-nums">{`${selectedFeedback.latencyMs} ms`}</span>
                                  </Badge>
                                ) : null}
                                {selectedFeedback.phase ? (
                                  <Badge variant="outline">
                                    {`${t('阶段')}: ${selectedFeedback.phase}`}
                                  </Badge>
                                ) : null}
                                {selectedFeedback.transportState ? (
                                  <Badge variant="neutral">
                                    {`${t('通道')}: ${selectedFeedback.transportState}`}
                                  </Badge>
                                ) : null}
                              </span>
                            </AlertTitle>
                            <AlertDescription>{selectedFeedback.message}</AlertDescription>
                          </Alert>
                        ) : null}

                        {selectedAccount.lastErrorMessage ? (
                          <Alert variant="destructive">
                            <AlertDescription>{selectedAccount.lastErrorMessage}</AlertDescription>
                          </Alert>
                        ) : null}

                        <KeyValueList items={stageKvItems} columns={2} />
                      </ContentStack>
                    </CardContent>
                  </Card>
                ) : (
                  <EmptyState
                    illustration="record"
                    title={t('尚未配置 Slack Workspace')}
                    description={t('添加一个 Slack App 后即可在此查看运行态、运行 endpoint.test 探针并进入对话。')}
                    action={
                      canAdd
                        ? {
                            label: t('添加 Slack 应用'),
                            variant: 'primary',
                            onSelect: () => setEditorMode({ open: true, kind: 'add' }),
                          }
                        : undefined
                    }
                  />
                )}
              </ContentStack>
            </TabsContent>

            <TabsContent value="guide">
              <ContentStack gap="stack">
                <OnboardingGuidePanel
                  accounts={accounts}
                  selectedWebhookPath={selectedAccount?.webhookPath}
                  i18n={i18n}
                />

                <Card>
                  <CardHeader>
                    <CardTitle>{t('配置漂移与开发入口')}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="tight">
                      <p className="text-sm text-muted-foreground">
                        {t('在 Slack API 控制台管理应用权限，或处理运行时目录与 zhin.config.yml 的差异同步。')}
                      </p>
                      <p className="text-sm text-foreground">
                        {drift.entries.length > 0
                          ? t('检测到运行时与配置文件存在 {0} 项差异，可执行导入或写回操作。', drift.entries.length)
                          : t('当前运行时目录与配置文件保持一致。')}
                      </p>
                    </ContentStack>
                  </CardContent>
                  <CardFooter>
                    <ContentStack direction="row" gap="tight" wrap>
                      <Button asChild variant="secondary" size="sm">
                        <a
                          href={SLACK_API_APPS_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="console-touch"
                        >
                          <ExternalLink className="size-4" aria-hidden="true" />
                          {t('打开 Slack API 控制台')}
                        </a>
                      </Button>
                      {status.docsUrl ? (
                        <Button asChild variant="secondary" size="sm">
                          <a
                            href={status.docsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="console-touch"
                          >
                            <ExternalLink className="size-4" aria-hidden="true" />
                            {t('查看适配器文档')}
                          </a>
                        </Button>
                      ) : null}
                      {drift.canImport && canWrite && importTargets.length > 0 ? (
                        <Button
                          type="button"
                          variant="white"
                          size="sm"
                          loading={driftBusy}
                          onClick={() => void handleImportDrifted()}
                          className="console-touch"
                        >
                          {t('从配置导入')}
                        </Button>
                      ) : null}
                      {drift.canWriteback && canWrite && accounts.length > 0 ? (
                        <Button
                          type="button"
                          variant="white"
                          size="sm"
                          loading={driftBusy}
                          onClick={() => void handleWriteback()}
                          className="console-touch"
                        >
                          {t('写回配置文件')}
                        </Button>
                      ) : null}
                    </ContentStack>
                  </CardFooter>
                </Card>
              </ContentStack>
            </TabsContent>
          </Tabs>
        )}
      />

      <AccountEditorDrawer
        mode={editorMode}
        status={status}
        onClose={() => setEditorMode({ open: false })}
        onSubmit={handleEditorSubmit}
        i18n={i18n}
      />

      <DeleteAccountDialog
        target={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteAccount}
        i18n={i18n}
      />

      <MigrationConfirmDialog
        open={migrationDialogOpen}
        onClose={() => {
          setMigrationDialogOpen(false);
          setPendingMutation(null);
        }}
        onConfirm={async () => {
          if (pendingMutation) await pendingMutation();
          setPendingMutation(null);
        }}
        i18n={i18n}
      />
    </ContentStack>
  );
}
