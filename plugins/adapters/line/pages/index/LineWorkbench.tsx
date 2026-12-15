import React, { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  MessageCircle,
  MessageSquare,
  Pencil,
  Play,
  Plus,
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
  DEFAULT_API_BASE_URL,
  DEFAULT_WEBHOOK_PATH,
  LINE_ADAPTER_KEY,
  LINE_DICTIONARY,
  MigrationDeferredError,
  accountChatHref,
  buildAccountViews,
  buildWebhookUrl,
  callConsoleRpc,
  callPluginRpc,
  createLineTranslator,
  defaultPreviewOrigin,
  errorText,
  importLineEndpoint,
  normalizeDriftReport,
  normalizeEndpointSummaries,
  normalizeStatus,
  resolveLinePluginId,
  testLineEndpointConnection,
  writebackLineEndpoints,
  type ConnectionTestResult,
  type LineAccountView,
  type LineDriftReport,
  type LineProbeFeedback,
  type RuntimeEndpointMetadata,
} from './workbench.js';

const LINE_DEVELOPERS_CONSOLE_URL = 'https://developers.line.biz/console/';

export interface LineWorkbenchProps {
  readonly pluginId?: string;
  readonly adapterKey?: string;
  readonly refreshKey?: number;
  readonly initialStatus?: unknown;
  readonly initialEndpoints?: unknown;
  readonly initialDrift?: unknown;
  readonly initialTestFeedback?: Readonly<Record<string, LineProbeFeedback>>;
  readonly localeOverride?: 'zh-CN' | 'en';
  readonly initialTab?: 'runtime' | 'guide';
}

function railStatusTone(account: LineAccountView): WorkbenchStatusTone {
  if (account.online) return 'online';
  if (account.phase === 'failed') return 'danger';
  if (account.phase === 'starting' || account.phase === 'retrying' || account.phase === 'reconnecting' || account.running) {
    return 'warning';
  }
  return 'idle';
}

function railStatusPulse(account: LineAccountView): boolean {
  return Boolean(account.online || account.phase === 'starting' || account.phase === 'retrying');
}

function accountConsoleStatus(account: LineAccountView): ConsoleStatus {
  if (account.online) return 'ok';
  if (account.phase === 'failed') return 'danger';
  if (account.phase === 'starting' || account.phase === 'retrying' || account.phase === 'reconnecting' || account.running) {
    return 'progress';
  }
  return 'neutral';
}

function accountStatusLabel(account: LineAccountView, i18n: PluginUiText): string {
  const { t } = i18n;
  if (account.online) return t('在线');
  if (account.phase === 'starting') return t('连接中');
  if (account.phase === 'reconnecting') return t('重连中');
  if (account.phase === 'retrying') return t('自动重试中');
  if (account.phase === 'failed') return t('启动失败');
  if (account.running) return t('等待连接');
  return t('已停用');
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

export function LineWorkbench(props: LineWorkbenchProps = {}) {
  const detectedI18n = useLocale(LINE_DICTIONARY);
  const i18n = useMemo(
    () => (props.localeOverride ? createLineTranslator(props.localeOverride) : detectedI18n),
    [detectedI18n, props.localeOverride],
  );
  const { t } = i18n;

  const hasInitialSnapshot =
    props.initialStatus !== undefined ||
    props.initialEndpoints !== undefined ||
    props.initialDrift !== undefined;

  const [pluginId, setPluginId] = useState<string>(props.pluginId || LINE_ADAPTER_KEY);
  const [status, setStatus] = useState<AdapterConsoleStatus>(() => normalizeStatus(props.initialStatus ?? {}));
  const [accounts, setAccounts] = useState<readonly LineAccountView[]>(() =>
    buildAccountViews(
      normalizeStatus(props.initialStatus ?? {}),
      normalizeEndpointSummaries(props.initialEndpoints ?? {}),
    ),
  );
  const [drift, setDrift] = useState<LineDriftReport>(() => normalizeDriftReport(props.initialDrift ?? {}));
  const [loading, setLoading] = useState(!hasInitialSnapshot);
  const [hasLoaded, setHasLoaded] = useState(hasInitialSnapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stageTab, setStageTab] = useState<'runtime' | 'guide'>(props.initialTab ?? 'runtime');
  const [copiedTarget, setCopiedTarget] = useState<'pipeline' | 'stage' | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [probeBusyId, setProbeBusyId] = useState<string | null>(null);
  const [driftBusy, setDriftBusy] = useState(false);
  const [testFeedback, setTestFeedback] = useState<Readonly<Record<string, LineProbeFeedback>>>(
    () => props.initialTestFeedback ?? {},
  );

  const [editorMode, setEditorMode] = useState<AccountEditorMode>({ open: false });
  const [deleteTarget, setDeleteTarget] = useState<LineAccountView | null>(null);
  const [migrationDialogOpen, setMigrationDialogOpen] = useState(false);
  const [pendingMutation, setPendingMutation] = useState<(() => Promise<void>) | null>(null);

  const mountedRef = useRef(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const fetchAll = useCallback(async (isInitial = false) => {
    if (isInitial) setLoading(true);
    else setRefreshing(true);

    try {
      const targetPluginId = await resolveLinePluginId(props.pluginId);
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

  const runtime = status.runtime;
  const canWrite = Boolean(status.configStore && runtime?.canManage !== false);
  const canAdd = Boolean(status.canAdd && canWrite);
  const canRemove = Boolean(status.canRemove && canWrite);
  const needsMigration = Boolean(runtime?.needsMigration && runtime?.canMigrate);

  const runCasMutation = useCallback(
    async (
      method: string,
      payload: Readonly<Record<string, unknown>>,
      confirmMigration = false,
      afterConfirmed?: () => Promise<void> | void,
    ) => {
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
            try {
              await exec(true);
              if (afterConfirmed) {
                await afterConfirmed();
              }
            } catch (confirmErr) {
              setActionError(errorText(confirmErr, i18n));
            }
          });
          setMigrationDialogOpen(true);
          throw new MigrationDeferredError();
        }
        throw error;
      }
    },
    [fetchAll, i18n, pluginId, runtime?.generation, runtime?.revision],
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

  const handleEditorSubmit = async (payload: AccountEditorSubmitPayload) => {
    setActionError(null);
    setActionNotice(null);

    if (payload.kind === 'add') {
      const addResult = await runCasMutation('endpoint-add', {
        id: payload.id,
        values: payload.values,
      });

      setSelectedId(payload.id);

      if (payload.autoStart) {
        try {
          const typed = addResult as {
            runtime?: {
              generation?: number;
              revision?: number | null;
              endpoints?: readonly RuntimeEndpointMetadata[];
            };
          } | undefined;
          const nextGen = typed?.runtime?.generation ?? runtime?.generation ?? 0;
          const nextRev = typed?.runtime?.revision ?? runtime?.revision ?? null;
          const created = typed?.runtime?.endpoints?.find(
            (ep) => ep.endpointId === payload.id && !ep.removed && !ep.retiring,
          );
          await callPluginRpc(pluginId, 'endpoint-start', {
            ...(created?.instanceId ? { instanceId: created.instanceId } : {}),
            id: payload.id,
            expectedGeneration: nextGen,
            expectedRevision: nextRev,
          });
        } catch (startErr) {
          setActionError(errorText(startErr, i18n));
        } finally {
          await fetchAll(false);
        }
      }
      return;
    }

    if (payload.kind === 'replace') {
      const prevAccount = accounts.find(
        (acc) => (payload.instanceId && acc.instanceId === payload.instanceId) || acc.id === payload.id,
      );
      const wasRunning = Boolean(prevAccount?.running || prevAccount?.online);
      const replaceResult = await runCasMutation('endpoint-replace', {
        instanceId: payload.instanceId,
        id: payload.id,
        values: payload.values,
      });
      setSelectedId(payload.id);

      if (wasRunning) {
        try {
          const typed = replaceResult as {
            execution?: { status?: string };
            runtime?: {
              generation?: number;
              revision?: number | null;
              endpoints?: readonly RuntimeEndpointMetadata[];
            };
          } | undefined;
          if (typed?.execution?.status !== 'failed') {
            const nextGen = typed?.runtime?.generation ?? runtime?.generation ?? 0;
            const nextRev = typed?.runtime?.revision ?? runtime?.revision ?? null;
            const created = typed?.runtime?.endpoints?.find(
              (ep) => ep.endpointId === payload.id && !ep.removed && !ep.retiring,
            );
            if (!created?.desiredEnabled) {
              await callPluginRpc(pluginId, 'endpoint-start', {
                ...(created?.instanceId ? { instanceId: created.instanceId } : {}),
                id: payload.id,
                expectedGeneration: nextGen,
                expectedRevision: nextRev,
              });
            }
          }
        } catch (startErr) {
          setActionError(errorText(startErr, i18n));
        } finally {
          await fetchAll(false);
        }
      }
      return;
    }

    await runCasMutation('endpoint-update', {
      instanceId: payload.instanceId,
      id: payload.id,
      values: payload.values,
    });
  };

  const handleToggleStart = async (account: LineAccountView, start: boolean) => {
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
      if (!(error instanceof MigrationDeferredError)) {
        setActionError(errorText(error, i18n));
      }
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleTestConnection = async (account: LineAccountView) => {
    setActionError(null);
    setProbeBusyId(account.id);
    try {
      const result: ConnectionTestResult = await testLineEndpointConnection(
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

  const handleDeleteAccount = async (account: LineAccountView) => {
    setActionError(null);
    try {
      await runCasMutation('endpoint-remove', {
        ...(account.instanceId ? { instanceId: account.instanceId } : {}),
        id: account.id,
      });
      if (selectedId === account.id) setSelectedId(null);
    } catch (error) {
      if (!(error instanceof MigrationDeferredError)) {
        setActionError(errorText(error, i18n));
      }
    }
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
          await importLineEndpoint(pluginId, {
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
      const res = await writebackLineEndpoints(pluginId, {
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
    let running = 0;
    let customApi = 0;
    let starting = 0;
    let failed = 0;
    const routes = new Set<string>();
    for (const acc of accounts) {
      routes.add(acc.webhookPath);
      if (acc.apiBaseUrl !== DEFAULT_API_BASE_URL) customApi += 1;
      if (acc.running) running += 1;
      if (acc.online) online += 1;
      else if (acc.phase === 'failed') failed += 1;
      else if (acc.phase === 'starting' || acc.phase === 'retrying' || acc.running) starting += 1;
    }
    return {
      online,
      running,
      routes: routes.size,
      customApi,
      starting,
      failed,
    };
  }, [accounts]);

  const selectedAccount = accounts.find((acc) => acc.id === selectedId) ?? accounts[0];
  const origin = defaultPreviewOrigin();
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
    const devStatus: PipelineStepStatus = activeOnline
      ? 'ready'
      : activeFailed
        ? 'danger'
        : selectedAccount
          ? 'active'
          : 'idle';
    const webhookStatus: PipelineStepStatus = activeOnline
      ? 'ready'
      : activeFailed
        ? 'danger'
        : activeRunning
          ? 'active'
          : 'idle';
    const signatureStatus: PipelineStepStatus = selectedAccount?.channelSecretDisplay
      ? (activeOnline ? 'ready' : 'active')
      : 'idle';
    const replyStatus: PipelineStepStatus = activeOnline
      ? 'ready'
      : activeRunning
        ? 'active'
        : 'idle';

    return [
      {
        id: 'developers',
        icon: <MessageCircle className="size-4" />,
        title: t('LINE Developers'),
        subtitle: t('Messaging API 频道与令牌'),
        value: selectedAccount ? selectedAccount.id : 'developers.line.biz',
        status: devStatus,
      },
      {
        id: 'webhook',
        icon: <Webhook className="size-4" />,
        title: t('Webhook URL'),
        subtitle: t('公网 HTTPS 回调接收'),
        value: activeWebhookUrl,
        status: webhookStatus,
        action: (
          <Button
            type="button"
            variant="white"
            size="sm"
            onClick={() => void handleCopyUrl(activeWebhookUrl, 'pipeline')}
            className="console-touch"
          >
            {copiedTarget === 'pipeline' ? <Check className="size-4" /> : <Copy className="size-4" />}
            {copiedTarget === 'pipeline' ? t('已复制') : t('一键复制')}
          </Button>
        ),
      },
      {
        id: 'signature',
        icon: <ShieldCheck className="size-4" />,
        title: t('Channel Secret 验签'),
        subtitle: t('x-line-signature HMAC-SHA256'),
        value: selectedAccount?.channelSecretDisplay ? t('密钥已配置') : t('待配置密钥'),
        status: signatureStatus,
      },
      {
        id: 'messaging',
        icon: <MessageSquare className="size-4" />,
        title: t('Messaging API 回复'),
        subtitle: t('Reply / Push 自动回复'),
        value: selectedAccount ? selectedAccount.apiBaseUrl : DEFAULT_API_BASE_URL,
        status: replyStatus,
      },
    ];
  }, [
    activeFailed,
    activeOnline,
    activeRunning,
    activeWebhookUrl,
    copiedTarget,
    handleCopyUrl,
    selectedAccount,
    t,
  ]);

  if (loading) {
    return <LoadingBlock label={t('正在加载 LINE 工作台…')} lines={4} />;
  }

  const selectedFeedback = selectedAccount ? testFeedback[selectedAccount.id] : undefined;
  const selectedBusy = Boolean(selectedAccount && busyId === selectedAccount.id);
  const selectedProbeBusy = Boolean(selectedAccount && probeBusyId === selectedAccount.id);
  const selectedWebhookUrl = selectedAccount ? buildWebhookUrl(origin, selectedAccount.webhookPath) : activeWebhookUrl;
  const importTargets = drift.entries.filter((e) => e.kind === 'config_only' || e.kind === 'changed');

  const stageKvItems: KeyValueItem[] = selectedAccount
    ? [
        {
          key: 'webhookPath',
          label: t('Webhook 路径'),
          value: <CodeText>{selectedAccount.webhookPath}</CodeText>,
        },
        {
          key: 'callbackUrl',
          label: t('回调预览'),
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
        {
          key: 'apiBaseUrl',
          label: t('API Base URL'),
          value: <CodeText>{selectedAccount.apiBaseUrl}</CodeText>,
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
          key: 'channelSecret',
          label: t('Channel Secret'),
          value: selectedAccount.channelSecretDisplay === '••••••'
            ? <span className="text-muted-foreground">{t('已配置（已遮蔽）')}</span>
            : selectedAccount.channelSecretDisplay
              ? <CodeText>{selectedAccount.channelSecretDisplay}</CodeText>
              : '—',
        },
        {
          key: 'channelAccessToken',
          label: t('Channel Access Token'),
          value: selectedAccount.channelAccessTokenDisplay === '••••••'
            ? <span className="text-muted-foreground">{t('已配置（已遮蔽）')}</span>
            : selectedAccount.channelAccessTokenDisplay
              ? <CodeText>{selectedAccount.channelAccessTokenDisplay}</CodeText>
              : '—',
        },
        ...(selectedAccount.transportLabel || selectedAccount.transportState
          ? [
              {
                key: 'transport',
                label: t('链路状态'),
                value: <CodeText>{selectedAccount.transportLabel || selectedAccount.transportState}</CodeText>,
              },
            ]
          : []),
      ]
    : [];

  return (
    <ContentStack gap="section">
      <WorkbenchHero
        tone="emerald"
        icon={<MessageCircle className="size-4" />}
        title={t('LINE Messaging API 工作台')}
        subtitle={t('LINE 频道账号与 Webhook 管理')}
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">Messaging API v2</Badge>
            {stats.customApi > 0 ? <Badge variant="info">{t('自定义 API 端点')}</Badge> : null}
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
                {t('添加 LINE 账号')}
              </Button>
            ) : null}
          </>
        )}
        metrics={[
          {
            label: t('在线频道'),
            value: stats.online,
            hint: t('共 {0} 个账号', accounts.length),
            tone: stats.online > 0 ? 'success' : 'default',
          },
          {
            label: t('运行实例'),
            value: stats.running,
            hint: t('已启用接收'),
            tone: stats.running > 0 ? 'primary' : 'default',
          },
          {
            label: t('Webhook 路由'),
            value: stats.routes,
            hint: t('HTTPS POST'),
            tone: stats.routes > 0 ? 'primary' : 'default',
          },
          {
            label: t('自定义 API'),
            value: stats.customApi,
            hint: t('api.line.me'),
            tone: stats.customApi > 0 ? 'warning' : 'default',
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
                  try {
                    await callPluginRpc(pluginId, 'endpoint-import', {
                      id: first.id,
                      start: first.running,
                      expectedGeneration: runtime?.generation ?? 0,
                      expectedRevision: runtime?.revision ?? null,
                      confirmMigration: true,
                    });
                    await fetchAll(false);
                  } catch (err) {
                    setActionError(errorText(err, i18n));
                  }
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
        title={t('LINE Webhook 与回复链路')}
        description={
          selectedAccount
            ? `${selectedAccount.id} · ${selectedAccount.webhookPath} · ${selectedAccount.apiBaseUrl}`
            : t('追踪 LINE Developers Webhook 事件投递、X-Line-Signature 验签与回复出站链路')
        }
        actions={(
          <Badge variant={activeOnline ? 'success' : 'neutral'}>
            {activeOnline ? t('链路在线') : t('待连接')}
          </Badge>
        )}
        steps={pipelineSteps}
      />

      <MasterDetailWorkbench
        railWidth="default"
        railHeader={(
          <div className="flex items-center justify-between gap-2">
            <span className="text-md font-medium text-foreground">{t('LINE 频道实例')}</span>
            <Badge variant="neutral" className="tabular-nums">{accounts.length}</Badge>
          </div>
        )}
        rail={
          accounts.length === 0 ? (
            <EmptyState
              compact
              illustration="generic"
              title={t('暂无频道')}
              description={t('点击下方新增频道')}
            />
          ) : (
            <div className="flex flex-col gap-1">
              {accounts.map((account) => {
                const isSelected = selectedAccount?.id === account.id;
                const isBusy = busyId === account.id;
                const isProxy = account.apiBaseUrl !== DEFAULT_API_BASE_URL;
                return (
                  <BotRailItem
                    key={account.id}
                    icon={<MessageCircle className="size-4" />}
                    title={account.id}
                    subtitle={<CodeText tone="plain">{account.webhookPath}</CodeText>}
                    status={{
                      tone: railStatusTone(account),
                      pulse: railStatusPulse(account),
                      label: accountStatusLabel(account, i18n),
                    }}
                    badge={(
                      <Badge variant={isProxy ? 'warning' : 'info'}>
                        {isProxy ? 'Proxy' : 'Webhook'}
                      </Badge>
                    )}
                    actions={
                      canWrite && account.instanceId ? (
                        <Switch
                          checked={account.running}
                          disabled={isBusy}
                          aria-label={t('启停账号 {0}', account.id)}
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
              {t('添加账号')}
            </Button>
          ) : undefined
        }
        stage={(
          <Tabs value={stageTab} onValueChange={(next) => setStageTab(next === 'guide' ? 'guide' : 'runtime')}>
            <TabsList>
              <TabsTrigger value="runtime">{t('运行态与连通探针')}</TabsTrigger>
              <TabsTrigger value="guide">{t('频道接入与配置同步')}</TabsTrigger>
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
                          <Badge variant="outline">{selectedAccount.webhookPath}</Badge>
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
                              {t('进入聊天')}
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
                                    {`${t('链路状态')}: ${selectedFeedback.transportState}`}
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
                    title={t('尚未配置 LINE 频道')}
                    description={t('添加一个 Messaging API 频道后即可在此查看运行态、运行 endpoint.test 探针并进入对话。')}
                    action={
                      canAdd
                        ? {
                            label: t('添加 LINE 账号'),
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
                  selectedWebhookPath={selectedAccount?.webhookPath}
                  i18n={i18n}
                />

                <Card>
                  <CardHeader>
                    <CardTitle>{t('配置漂移与平台入口')}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="tight">
                      <p className="text-sm text-muted-foreground">
                        {t('前往 LINE Developers Console 管理频道凭据，或处理运行时快照与 zhin.config.yml 的差异同步。')}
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
                          href={LINE_DEVELOPERS_CONSOLE_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="console-touch"
                        >
                          <ExternalLink className="size-4" aria-hidden="true" />
                          {t('打开 LINE Developers')}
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
