import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Check,
  Copy,
  MessageSquare,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Webhook,
} from 'lucide-react';
import {
  PluginRpcError,
  useLocale,
  type AdapterConsoleConnectionTest,
  type AdapterConsoleStatus,
} from '@zhin.js/client';
import {
  Alert,
  AlertDescription,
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
  ContentStack,
  ErrorAlert,
  EmptyState,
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
  usePageChrome,
  WorkbenchHero,
  type ConsoleStatus,
  type KeyValueItem,
  type PipelineStep,
  type PipelineStepStatus,
  type WorkbenchStatusTone,
} from '@zhin.js/console-ui';
import {
  AccountEditorDialog,
  DeleteAccountDialog,
  MigrationConfirmDialog,
  type AccountEditorMode,
  type AccountEditorSubmitPayload,
} from './AccountDialogs.js';
import { OnboardingGuidePanel } from './OnboardingGuidePanel.js';
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_STREAMING_INTERVAL_MS,
  DEFAULT_WEBHOOK_PATH,
  TELEGRAM_ADAPTER_KEY,
  TELEGRAM_DICTIONARY,
  accountChatHref,
  buildAccountViews,
  buildWebhookUrl,
  callConsoleRpc,
  callPluginRpc,
  defaultPreviewOrigin,
  errorText,
  importTelegramEndpoint,
  navigateTo,
  normalizeDrift,
  normalizeEndpointSummaries,
  normalizeStatus,
  resolveTelegramPluginId,
  testTelegramEndpointConnection,
  writebackTelegramEndpoints,
  type ConnectionTestResult,
  type RuntimeEndpointMetadata,
  type TelegramAccountView,
  type TelegramDriftInfo,
  type TelegramMode,
} from './workbench.js';

export interface TelegramWorkbenchProps {
  readonly pluginId?: string;
  readonly adapterKey?: string;
  readonly refreshKey?: number;
  readonly initialStatus?: unknown;
  readonly initialEndpoints?: unknown;
  readonly initialDrift?: unknown;
  readonly initialTestFeedback?: Readonly<Record<string, AdapterConsoleConnectionTest>>;
}

function summarizeAccountStatus(
  account: TelegramAccountView,
  t: (zh: string, ...args: readonly unknown[]) => string,
): {
  readonly badge: ConsoleStatus;
  readonly railTone: WorkbenchStatusTone;
  readonly pulse: boolean;
  readonly label: string;
} {
  if (account.online) return { badge: 'ok', railTone: 'online', pulse: true, label: t('在线') };
  if (account.phase === 'retrying') return { badge: 'warning', railTone: 'warning', pulse: true, label: t('自动重试中') };
  if (account.phase === 'failed') return { badge: 'danger', railTone: 'danger', pulse: false, label: t('启动失败') };
  if (account.phase === 'starting') return { badge: 'progress', railTone: 'warning', pulse: true, label: t('连接中') };
  if (account.transportState === 'stopped' || !account.running) {
    return { badge: 'neutral', railTone: 'idle', pulse: false, label: t('已停用') };
  }
  if (account.transportState === 'closed') return { badge: 'danger', railTone: 'danger', pulse: false, label: t('已断开') };
  return { badge: 'neutral', railTone: 'idle', pulse: false, label: t('等待连接') };
}

export default function TelegramWorkbench(rawProps: TelegramWorkbenchProps = {}) {
  const props = rawProps ?? {};
  const {
    initialStatus,
    initialEndpoints,
    initialDrift,
    initialTestFeedback,
  } = props;
  const hasInitialSnapshot = initialStatus !== undefined || initialEndpoints !== undefined;

  const i18n = useLocale(TELEGRAM_DICTIONARY);
  const { t } = i18n;

  const [pluginId, setPluginId] = useState<string>(props.pluginId || TELEGRAM_ADAPTER_KEY);
  const [status, setStatus] = useState<AdapterConsoleStatus>(() => normalizeStatus(initialStatus ?? {}));
  const [accounts, setAccounts] = useState<readonly TelegramAccountView[]>(() => {
    if (!hasInitialSnapshot) return [];
    return buildAccountViews(
      normalizeStatus(initialStatus ?? {}),
      normalizeEndpointSummaries(initialEndpoints ?? {}),
    );
  });
  const [drift, setDrift] = useState<TelegramDriftInfo>(() =>
    initialDrift !== undefined ? normalizeDrift(initialDrift) : { hasDrift: false, entries: [] },
  );
  const [loading, setLoading] = useState(!hasInitialSnapshot);
  const [hasLoaded, setHasLoaded] = useState(hasInitialSnapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stageTab, setStageTab] = useState<'runtime' | 'guide'>('runtime');
  const [previewMode, setPreviewMode] = useState<TelegramMode>('polling');
  const [copiedKey, setCopiedKey] = useState<string | undefined>(undefined);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<AccountEditorMode>({ open: false });
  const [deleteTarget, setDeleteTarget] = useState<TelegramAccountView | null>(null);
  const [migrationDialogOpen, setMigrationDialogOpen] = useState(false);
  const [pendingMutation, setPendingMutation] = useState<(() => Promise<void>) | null>(null);
  const [testResults, setTestResults] = useState<Record<string, ConnectionTestResult>>(
    () => (initialTestFeedback ? { ...initialTestFeedback } : {}),
  );

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  usePageChrome({ title: status.displayName || 'Telegram' });

  const fetchAll = useCallback(async (isInitial = false) => {
    if (isInitial) setLoading(true);
    else setRefreshing(true);

    try {
      const targetPluginId = await resolveTelegramPluginId(props.pluginId);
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
        setDrift(driftRes.status === 'fulfilled' ? normalizeDrift(driftRes.value) : { hasDrift: false, entries: [] });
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
    if (hasInitialSnapshot) return;
    void fetchAll(true);
  }, [fetchAll, hasInitialSnapshot, props.refreshKey]);

  useEffect(() => {
    if (accounts.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !accounts.some((acc) => acc.id === selectedId)) {
      setSelectedId(accounts[0]!.id);
    }
  }, [accounts, selectedId]);

  const copyText = useCallback((key: string, text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedKey(key);
    setTimeout(() => {
      if (mountedRef.current) setCopiedKey((cur) => (cur === key ? undefined : cur));
    }, 2_000);
  }, []);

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
          !confirmMigration
          && error instanceof PluginRpcError
          && error.code === 'conflict'
          && error.message.includes('迁移')
        ) {
          setPendingMutation(() => async () => {
            await exec(true);
          });
          setMigrationDialogOpen(true);
          throw error;
        }
        throw error;
      }
    },
    [fetchAll, pluginId, runtime?.generation, runtime?.revision],
  );

  const handleEditorSubmit = async (payload: AccountEditorSubmitPayload) => {
    setActionError(null);
    setActionNotice(null);

    if (payload.kind === 'add') {
      const addResult = (await runCasMutation('endpoint-add', {
        id: payload.id,
        values: payload.values,
      })) as {
        runtime?: {
          generation?: number;
          revision?: number | null;
          endpoints?: readonly RuntimeEndpointMetadata[];
        };
      } | undefined;

      setSelectedId(payload.id);

      if (payload.autoStart) {
        try {
          const nextGen = addResult?.runtime?.generation ?? runtime?.generation ?? 0;
          const nextRev = addResult?.runtime?.revision ?? runtime?.revision ?? null;
          const created = addResult?.runtime?.endpoints?.find(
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
      await runCasMutation('endpoint-replace', {
        instanceId: payload.instanceId,
        id: payload.id,
        values: payload.values,
      });
      setSelectedId(payload.id);
      return;
    }

    await runCasMutation('endpoint-update', {
      instanceId: payload.instanceId,
      id: payload.id,
      values: payload.values,
    });
  };

  const handleToggleStart = async (account: TelegramAccountView, start: boolean) => {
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

  const handleTestConnection = async (account: TelegramAccountView) => {
    setActionError(null);
    setBusyId(account.id);
    try {
      const result = await testTelegramEndpointConnection(account.id);
      if (mountedRef.current) {
        setTestResults((prev) => ({ ...prev, [account.id]: result }));
      }
    } catch (error) {
      setActionError(errorText(error, i18n));
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleDeleteAccount = async (account: TelegramAccountView) => {
    setActionError(null);
    await runCasMutation('endpoint-remove', {
      ...(account.instanceId ? { instanceId: account.instanceId } : {}),
      id: account.id,
    });
    if (selectedId === account.id) setSelectedId(null);
  };

  const handleImportDrift = async (id: string, start: boolean) => {
    setActionError(null);
    setActionNotice(null);
    setBusyId(`import:${id}`);
    try {
      await importTelegramEndpoint(pluginId, {
        id,
        start,
        expectedGeneration: runtime?.generation ?? 0,
        expectedRevision: runtime?.revision ?? null,
        confirmMigration: needsMigration,
      });
      if (!mountedRef.current) return;
      setActionNotice(t('已导入配置文件账号「{0}」。', id));
      await fetchAll(false);
    } catch (error) {
      setActionError(errorText(error, i18n));
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleWriteback = async () => {
    setActionError(null);
    setActionNotice(null);
    if (accounts.length === 0) return;
    setBusyId('writeback');
    try {
      const res = await writebackTelegramEndpoints(pluginId, {
        ids: accounts.map((acc) => acc.id),
        expectedGeneration: runtime?.generation ?? 0,
      });
      if (!mountedRef.current) return;
      setActionNotice(res?.message ?? t('写回成功'));
      await fetchAll(false);
    } catch (error) {
      setActionError(errorText(error, i18n));
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const onlineCount = accounts.filter((acc) => acc.online).length;
  const startingCount = accounts.filter((acc) => acc.phase === 'starting' || acc.phase === 'retrying').length;
  const failedCount = accounts.filter((acc) => acc.phase === 'failed').length;
  const pollingCount = accounts.filter((acc) => acc.mode === 'polling').length;
  const webhookCount = accounts.filter((acc) => acc.mode === 'webhook').length;
  const streamingCount = accounts.filter((acc) => acc.streaming).length;
  const proxyCount = accounts.filter((acc) => acc.apiBaseUrl !== DEFAULT_API_BASE_URL).length;

  const selectedAccount = accounts.find((acc) => acc.id === selectedId) ?? accounts[0];
  const selectedState = selectedAccount ? summarizeAccountStatus(selectedAccount, t) : undefined;
  const selectedTestOutcome = selectedAccount ? testResults[selectedAccount.id] : undefined;

  const heroStatus = useMemo(() => {
    if (onlineCount > 0) return { label: t('网关在线'), tone: 'online' as const, pulse: true };
    if (failedCount > 0) return { label: t('实例异常'), tone: 'warning' as const, pulse: true };
    if (startingCount > 0) return { label: t('正在建连'), tone: 'warning' as const, pulse: true };
    return { label: t('等待连接'), tone: 'idle' as const, pulse: false };
  }, [failedCount, onlineCount, startingCount, t]);

  const activeMode: TelegramMode = selectedAccount ? selectedAccount.mode : previewMode;
  const isWebhookMode = activeMode === 'webhook';
  const activeWebhookUrl = buildWebhookUrl(
    selectedAccount?.webhookDomain || defaultPreviewOrigin(),
    selectedAccount?.webhookPath || DEFAULT_WEBHOOK_PATH,
  );
  const activeOnline = selectedAccount?.online ?? false;
  const activeFailed = selectedAccount?.phase === 'failed';
  const activeRunning = selectedAccount?.running ?? false;
  const activeProxy = Boolean(selectedAccount && selectedAccount.apiBaseUrl !== DEFAULT_API_BASE_URL);
  const activeSecretArmed = Boolean(selectedAccount?.webhookSecretDisplay);
  const activePrefix = selectedAccount?.commandPrefix === undefined
    ? t('全局默认')
    : selectedAccount.commandPrefix === ''
      ? t('无前缀')
      : selectedAccount.commandPrefix;
  const activeStreaming = selectedAccount ? selectedAccount.streaming : true;
  const activeStreamingMs = selectedAccount?.streamingIntervalMs ?? String(DEFAULT_STREAMING_INTERVAL_MS);

  const pipelineSteps = useMemo<readonly PipelineStep[]>(() => {
    const tokenArmed = Boolean(selectedAccount?.tokenDisplay);
    const stepStatus = (readyWhen: boolean): PipelineStepStatus => (
      activeOnline ? (readyWhen ? 'ready' : 'active') : activeFailed ? 'danger' : activeRunning ? 'warning' : 'idle'
    );
    return [
      {
        id: 'botfather',
        icon: <Bot />,
        title: t('@BotFather'),
        subtitle: t('Bot Token 与隐私模式'),
        value: activeProxy ? t('自定义 API 反代') : t('直连 api.telegram.org'),
        status: stepStatus(tokenArmed),
      },
      {
        id: 'transport',
        icon: isWebhookMode ? <Webhook /> : <Radio />,
        title: t('Long Polling / HTTPS Webhook'),
        subtitle: isWebhookMode ? t('HTTPS 推送回调') : t('getUpdates 长轮询拉取'),
        value: isWebhookMode
          ? <CodeText className="break-all">{activeWebhookUrl}</CodeText>
          : 'getUpdates (Long Polling)',
        status: activeOnline ? 'active' : activeFailed ? 'danger' : activeRunning ? 'warning' : 'idle',
        action: (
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
        ),
      },
      {
        id: 'secret',
        icon: <ShieldCheck />,
        title: t('Secret Token 校验'),
        subtitle: isWebhookMode ? t('校验 X-Telegram-Bot-Api-Secret-Token') : t('单进程独占轮询令牌'),
        value: isWebhookMode
          ? (activeSecretArmed ? t('签名密钥已武装 ✓') : t('建议配置签名密钥'))
          : t('免签名密钥'),
        status: isWebhookMode
          ? (activeSecretArmed ? (activeOnline ? 'ready' : 'active') : 'warning')
          : (activeOnline ? 'ready' : 'idle'),
      },
      {
        id: 'dispatch',
        icon: <MessageSquare />,
        title: t('群组与私聊响应'),
        subtitle: t(
          '前缀 {0} · {1}',
          activePrefix,
          activeStreaming ? t('流式草稿 {0}ms', activeStreamingMs) : t('标准回复'),
        ),
        value: activeOnline ? t('群聊与私聊分发中') : t('待启动接入'),
        status: activeOnline ? 'ready' : activeRunning ? 'active' : 'idle',
      },
    ];
  }, [
    activeFailed,
    activeOnline,
    activePrefix,
    activeProxy,
    activeRunning,
    activeSecretArmed,
    activeStreaming,
    activeStreamingMs,
    activeWebhookUrl,
    copiedKey,
    copyText,
    isWebhookMode,
    selectedAccount?.tokenDisplay,
    t,
  ]);

  const driftImportTargets = useMemo(
    () => drift.entries.filter((entry) => entry.state === 'config_only' || entry.state === 'changed'),
    [drift.entries],
  );

  const stageKvItems: KeyValueItem[] = selectedAccount
    ? [
        {
          key: 'mode',
          label: t('连接模式'),
          value: selectedAccount.mode === 'webhook' ? t('Webhook 模式') : t('Polling 模式'),
        },
        {
          key: 'prefix',
          label: t('命令前缀'),
          value: selectedAccount.commandPrefix === undefined
            ? t('继承全局默认')
            : selectedAccount.commandPrefix === ''
              ? t('无前缀（空）')
              : <CodeText>{selectedAccount.commandPrefix}</CodeText>,
          muted: selectedAccount.commandPrefix === undefined,
        },
        {
          key: 'token',
          label: t('Bot Token'),
          value: selectedAccount.tokenDisplay
            ? <CodeText>{selectedAccount.tokenDisplay}</CodeText>
            : t('已配置（已遮蔽）'),
          muted: !selectedAccount.tokenDisplay,
        },
        {
          key: 'secret',
          label: t('签名密钥'),
          value: selectedAccount.webhookSecretDisplay ? t('已配置（已遮蔽）') : t('未设置'),
          muted: !selectedAccount.webhookSecretDisplay,
        },
        ...(selectedAccount.mode === 'webhook' ? [{
          key: 'webhook',
          label: t('回调路径'),
          value: (
            <ContentStack direction="row" gap="tight" align="center" wrap>
              <CodeText className="break-all">
                {buildWebhookUrl(
                  selectedAccount.webhookDomain || defaultPreviewOrigin(),
                  selectedAccount.webhookPath,
                )}
              </CodeText>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => copyText(
                  'stage-url',
                  buildWebhookUrl(
                    selectedAccount.webhookDomain || defaultPreviewOrigin(),
                    selectedAccount.webhookPath,
                  ),
                )}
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

  return (
    <ContentStack gap="section">
      <WorkbenchHero
        tone="cyan"
        icon={<Send />}
        title={t('Telegram 机器人工作台')}
        subtitle={t('BotFather 双模通道、HTTPS Webhook 验签与流式草稿工作台')}
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">Long Polling / Webhook</Badge>
            {hasLoaded && !loadError && !canWrite && status.configStore === false ? (
              <Badge variant="neutral">{t('只读模式')}</Badge>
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
              onClick={() => void fetchAll(false)}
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
                onClick={() => setEditorMode({ open: true, kind: 'add', initialMode: 'polling' })}
                className="console-touch"
              >
                <Plus />
                {t('添加 Telegram 机器人')}
              </Button>
            ) : null}
          </>
        )}
        metrics={[
          {
            label: t('在线机器人'),
            value: onlineCount,
            hint: t('共 {0} 个实例', accounts.length),
            tone: onlineCount > 0 ? 'success' : 'default',
          },
          {
            label: t('模式分布'),
            value: `${pollingCount} / ${webhookCount}`,
            hint: t('Polling / Webhook'),
            tone: accounts.length > 0 ? 'primary' : 'default',
          },
          {
            label: t('流式与代理'),
            value: `${streamingCount} / ${proxyCount}`,
            hint: t('流式开启 / 反代数量'),
            tone: proxyCount > 0 || streamingCount > 0 ? 'primary' : 'default',
          },
          {
            label: t('控制台状态'),
            value: needsMigration
              ? t('需确认迁移')
              : canWrite
                ? t('持久化就绪')
                : t('只读模式'),
            tone: needsMigration ? 'warning' : 'default',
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
          action={(
            <Button
              variant="white"
              size="sm"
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
              className="console-touch"
            >
              {t('确认迁移')}
            </Button>
          )}
        >
          {t('首次使用请确认迁移 YAML 账号清单')}
        </Banner>
      ) : null}

      {drift.hasDrift && canWrite && accounts.length > 0 ? (
        <Banner
          tone="warn"
          action={(
            <Button
              variant="white"
              size="sm"
              disabled={busyId === 'writeback'}
              onClick={() => void handleWriteback()}
              className="console-touch"
            >
              {t('写回配置文件')}
            </Button>
          )}
        >
          {t('发现运行时账号与 zhin.config.yml 不一致，可按需导入或写回')}
        </Banner>
      ) : null}

      <PipelineFlow
        title={t('Telegram 双模实时拓扑链路')}
        description={
          selectedAccount
            ? t('实例 {0} · {1}', selectedAccount.id, isWebhookMode ? t('Webhook 模式') : t('Polling 模式'))
            : t('实时映射 BotFather 令牌、Polling/Webhook 通道、Secret Token 与群组响应')
        }
        actions={(
          <ContentStack direction="row" gap="tight" align="center" wrap>
            {!selectedAccount ? (
              <>
                <Chip
                  pressed={previewMode === 'polling'}
                  onPressedChange={() => setPreviewMode('polling')}
                  className="console-touch"
                >
                  {t('预览 Polling')}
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
            <LoadingBlock label={t('正在加载 Telegram 工作台…')} lines={3} />
          ) : accounts.length === 0 ? (
            <EmptyState
              compact
              illustration="generic"
              title={t('暂无实例')}
              description={t('点击右上角按钮添加 Telegram 机器人。')}
            />
          ) : (
            <div className="flex flex-col gap-1">
              {accounts.map((acc) => {
                const st = summarizeAccountStatus(acc, t);
                const isWebhook = acc.mode === 'webhook';
                const subText = isWebhook
                  ? acc.webhookPath
                  : acc.apiBaseUrl !== DEFAULT_API_BASE_URL
                    ? acc.apiBaseUrl
                    : (acc.streaming ? `stream ${acc.streamingIntervalMs}ms` : 'standard');
                const isSelected = selectedAccount?.id === acc.id;

                return (
                  <BotRailItem
                    key={acc.instanceId ?? acc.id}
                    icon={<Send />}
                    title={acc.id}
                    subtitle={subText}
                    status={{
                      tone: st.railTone,
                      label: st.label,
                      pulse: st.pulse,
                    }}
                    badge={(
                      <Badge variant={isWebhook ? 'info' : 'secondary'}>
                        {isWebhook ? 'Webhook' : 'Polling'}
                      </Badge>
                    )}
                    selected={isSelected}
                    onClick={() => setSelectedId(acc.id)}
                    actions={
                      canWrite ? (
                        <Switch
                          checked={acc.running}
                          disabled={busyId === acc.id}
                          aria-label={t('启用或停用实例 {0}', acc.id)}
                          onCheckedChange={(next) => void handleToggleStart(acc, next)}
                        />
                      ) : undefined
                    }
                  />
                );
              })}
            </div>
          )
        }
        stage={(
          <Tabs value={stageTab} onValueChange={(v) => setStageTab(v as 'runtime' | 'guide')}>
            <TabsList>
              <TabsTrigger value="runtime">{t('运行态与 Streaming')}</TabsTrigger>
              <TabsTrigger value="guide">{t('接入指引与配置同步')}</TabsTrigger>
            </TabsList>

            <TabsContent value="runtime">
              <ContentStack gap="stack">
                {selectedAccount && selectedState ? (
                  <Card>
                    <CardHeader>
                      <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                        <ContentStack gap="tight">
                          <ContentStack direction="row" gap="tight" align="center" wrap>
                            <CardTitle>{selectedAccount.id}</CardTitle>
                            <StatusBadge status={selectedState.badge}>{selectedState.label}</StatusBadge>
                            <Badge variant={selectedAccount.mode === 'webhook' ? 'info' : 'secondary'}>
                              {selectedAccount.mode === 'webhook' ? 'Webhook' : 'Polling'}
                            </Badge>
                            <Badge variant={selectedAccount.streaming ? 'success' : 'outline'}>
                              {selectedAccount.streaming ? `Streaming ${selectedAccount.streamingIntervalMs}ms` : t('标准回复')}
                            </Badge>
                          </ContentStack>
                          <CardDescription>
                            {selectedAccount.transportLabel
                              ? `${selectedAccount.transportLabel} · ${selectedAccount.apiBaseUrl}`
                              : t('点击测试当前 Bot Token 与 Telegram Bot API 网关连通性。')}
                          </CardDescription>
                        </ContentStack>

                        <ContentStack direction="row" gap="tight" wrap align="center">
                          <Button asChild variant="primary" size="sm">
                            <a
                              href={accountChatHref(selectedAccount.id)}
                              onClick={(e) => {
                                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                                e.preventDefault();
                                navigateTo(accountChatHref(selectedAccount.id));
                              }}
                              className="console-touch"
                            >
                              <MessageSquare />
                              {t('进入对话')}
                            </a>
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            loading={busyId === selectedAccount.id}
                            disabled={busyId === selectedAccount.id}
                            onClick={() => void handleTestConnection(selectedAccount)}
                            className="console-touch"
                          >
                            <Activity />
                            {t('测试连接')}
                          </Button>
                          {canWrite ? (
                            <Button
                              type="button"
                              variant="white"
                              size="sm"
                              disabled={busyId === selectedAccount.id}
                              onClick={() => setEditorMode({ open: true, kind: 'edit', account: selectedAccount })}
                              className="console-touch"
                            >
                              <Pencil />
                              {t('编辑配置')}
                            </Button>
                          ) : null}
                          {canRemove ? (
                            <Button
                              type="button"
                              variant="destructive-outline"
                              size="sm"
                              disabled={busyId === selectedAccount.id}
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
                        {selectedAccount.lastErrorMessage ? (
                          <Alert variant="destructive">
                            <AlertDescription>{selectedAccount.lastErrorMessage}</AlertDescription>
                          </Alert>
                        ) : null}

                        {selectedTestOutcome ? (
                          <Alert variant={selectedTestOutcome.connected || selectedTestOutcome.reachable ? 'success' : 'destructive'}>
                            <AlertDescription>
                              <ContentStack direction="row" gap="tight" align="center" wrap>
                                <Activity className="size-4" />
                                <span>
                                  {selectedTestOutcome.connected
                                    ? t('连通通过')
                                    : selectedTestOutcome.reachable
                                      ? t('端口可达')
                                      : t('连通异常')}
                                </span>
                                {selectedTestOutcome.latencyMs !== undefined ? (
                                  <Badge variant="outline">
                                    <span className="tabular-nums">{t('延迟 {0} ms', selectedTestOutcome.latencyMs)}</span>
                                  </Badge>
                                ) : null}
                                {selectedTestOutcome.message ? <span>{selectedTestOutcome.message}</span> : null}
                              </ContentStack>
                            </AlertDescription>
                          </Alert>
                        ) : null}

                        <KeyValueList columns={2} items={stageKvItems} />
                      </ContentStack>
                    </CardContent>
                  </Card>
                ) : (
                  <Card>
                    <CardContent>
                      <EmptyState
                        icon={Send}
                        title={t('尚未配置 Telegram 机器人')}
                        description={t('当前暂无 Telegram 机器人，先添加 BotFather 令牌即可开启 Polling 或 Webhook。')}
                      />
                      {canAdd ? (
                        <ContentStack direction="row" gap="tight" justify="center" wrap className="pt-2">
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            onClick={() => setEditorMode({ open: true, kind: 'add', initialMode: 'polling' })}
                            className="console-touch"
                          >
                            <Plus />
                            {t('创建 Polling 机器人')}
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => setEditorMode({ open: true, kind: 'add', initialMode: 'webhook' })}
                            className="console-touch"
                          >
                            <Webhook />
                            {t('创建 Webhook 机器人')}
                          </Button>
                        </ContentStack>
                      ) : null}
                    </CardContent>
                  </Card>
                )}

                <Card>
                  <CardHeader>
                    <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                      <ContentStack gap="tight">
                        <CardTitle>{t('流式草稿与自定义反代摘要')}</CardTitle>
                        <CardDescription>
                          {t('检视当前实例的流式草稿发送频率、Bot API 网关地址与 Webhook 签名校验状态。')}
                        </CardDescription>
                      </ContentStack>
                      <Badge variant={activeProxy ? 'info' : 'neutral'}>
                        {activeProxy ? t('自定义反代') : t('官方直连')}
                      </Badge>
                    </ContentStack>
                  </CardHeader>
                  <CardContent>
                    <KeyValueList
                      columns={2}
                      items={[
                        {
                          key: 'streaming',
                          label: t('流式草稿'),
                          value: activeStreaming ? t('已开启') : t('已关闭'),
                        },
                        {
                          key: 'interval',
                          label: t('流式刷新频率'),
                          value: <span className="tabular-nums">{`${activeStreamingMs} ms`}</span>,
                        },
                        {
                          key: 'apiBaseUrl',
                          label: t('Bot API 网关'),
                          value: (
                            <CodeText className="break-all">
                              {selectedAccount?.apiBaseUrl || DEFAULT_API_BASE_URL}
                            </CodeText>
                          ),
                        },
                        {
                          key: 'secretStatus',
                          label: t('Webhook 签名状态'),
                          value: selectedAccount?.webhookSecretDisplay
                            ? t('已配置签名校验')
                            : t('尚未配置签名密钥'),
                          muted: !selectedAccount?.webhookSecretDisplay,
                        },
                        ...(selectedAccount?.webhookDomain ? [{
                          key: 'webhookDomain',
                          label: t('回调域名'),
                          value: <CodeText className="break-all">{selectedAccount.webhookDomain}</CodeText>,
                        }] : []),
                        ...(selectedAccount?.instanceId ? [{
                          key: 'instanceId',
                          label: t('实例 ID'),
                          value: <CodeText className="break-all">{selectedAccount.instanceId}</CodeText>,
                        }] : []),
                      ]}
                    />
                  </CardContent>
                </Card>
              </ContentStack>
            </TabsContent>

            <TabsContent value="guide">
              <ContentStack gap="stack">
                <OnboardingGuidePanel
                  accounts={accounts}
                  selectedWebhookDomain={selectedAccount?.webhookDomain}
                  selectedWebhookPath={selectedAccount?.webhookPath}
                  i18n={i18n}
                />

                <Card>
                  <CardHeader>
                    <CardTitle>{t('配置文件漂移与写回同步')}</CardTitle>
                    <CardDescription>
                      {driftImportTargets.length > 0
                        ? t('检测到 {0} 项与 zhin.config.yml 的配置差异，可按需导入或写回配置文件。', driftImportTargets.length)
                        : t('当前运行时账号与 zhin.config.yml 保持一致，也可把持久化账号写回配置文件。')}
                    </CardDescription>
                  </CardHeader>
                  {driftImportTargets.length > 0 ? (
                    <CardContent>
                      <ContentStack gap="tight">
                        {driftImportTargets.map((entry) => (
                          <ContentStack key={entry.id} direction="row" gap="tight" align="center" justify="between" wrap>
                            <Badge variant="info"><CodeText>{entry.id}</CodeText></Badge>
                            {canWrite ? (
                              <ContentStack direction="row" gap="tight">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={Boolean(busyId)}
                                  onClick={() => void handleImportDrift(entry.id, false)}
                                  className="console-touch"
                                >
                                  {t('导入')}
                                </Button>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  disabled={Boolean(busyId)}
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
                      {canWrite && accounts.length > 0 ? (
                        <Button
                          type="button"
                          variant="white"
                          size="sm"
                          loading={busyId === 'writeback'}
                          disabled={Boolean(busyId)}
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

      <AccountEditorDialog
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
