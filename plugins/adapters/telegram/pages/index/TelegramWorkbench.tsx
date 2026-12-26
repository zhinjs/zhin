import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  MessageSquare,
  Pencil,
  Send,
  Trash2,
  Webhook,
} from 'lucide-react';
import {
  AdapterAccountCard,
  AdapterEmptyGuide,
  AdapterWorkbenchShell,
  PluginRpcError,
  describePartialEndpointImport,
  useConfiguredEndpointImport,
  useCurrentLocale,
  type AdapterAccountCardState,
  type AdapterAccountMenuItem,
  type AdapterAccountMetric,
  type AdapterConsoleConnectionTest,
  type AdapterConsoleStatus,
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
  CodeText,
  ContentStack,
  KeyValueList,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  usePageChrome,
  type ConsoleStatus,
  type KeyValueItem,
} from '@zhin.js/ui';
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
  createTelegramTranslator,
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
  readonly cardState: AdapterAccountCardState;
  readonly label: string;
} {
  if (account.online) return { badge: 'ok', cardState: 'online', label: t('在线') };
  if (account.phase === 'retrying') return { badge: 'warning', cardState: 'connecting', label: t('自动重试中') };
  if (account.phase === 'failed') return { badge: 'danger', cardState: 'error', label: t('启动失败') };
  if (account.phase === 'starting') return { badge: 'progress', cardState: 'connecting', label: t('连接中') };
  if (account.transportState === 'stopped' || !account.running) {
    return { badge: 'neutral', cardState: 'stopped', label: t('已停用') };
  }
  if (account.transportState === 'closed') return { badge: 'danger', cardState: 'error', label: t('已断开') };
  return { badge: 'neutral', cardState: 'connecting', label: t('等待连接') };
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

  const detectedLocale = useCurrentLocale();
  const i18n = useMemo(() => createTelegramTranslator(detectedLocale), [detectedLocale]);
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
  const configuredImport = useConfiguredEndpointImport();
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
          !confirmMigration
          && error instanceof PluginRpcError
          && error.code === 'conflict'
          && error.message.includes('迁移')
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
      setActionNotice(t('已导入配置文件账号「{0}」。', { 0: id }));
      await fetchAll(false);
    } catch (error) {
      setActionError(errorText(error, i18n));
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleImportAllDrift = async () => {
    setActionError(null);
    setActionNotice(null);
    setBusyId('import');
    try {
      const { imported, failed } = await configuredImport.run({
        targets: driftImportTargets.map((entry) => ({ id: entry.id, start: false })),
        expectedGeneration: runtime?.generation ?? 0,
        expectedRevision: runtime?.revision ?? null,
        importOne: (input) => importTelegramEndpoint(pluginId, input),
      });
      if (failed) {
        if (imported.length === 0) throw failed.error;
        setActionError(describePartialEndpointImport(i18n.locale, imported, failed.id, errorText(failed.error, i18n)));
      } else {
        setActionNotice(t('从配置导入完成'));
      }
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
  const failedCount = accounts.filter((acc) => acc.phase === 'failed').length;

  const selectedAccount = accounts.find((acc) => acc.id === selectedId) ?? accounts[0];
  const selectedState = selectedAccount ? summarizeAccountStatus(selectedAccount, t) : undefined;
  const selectedTestOutcome = selectedAccount ? testResults[selectedAccount.id] : undefined;

  const activeProxy = Boolean(selectedAccount && selectedAccount.apiBaseUrl !== DEFAULT_API_BASE_URL);
  const activeStreaming = selectedAccount ? selectedAccount.streaming : true;
  const activeStreamingMs = selectedAccount?.streamingIntervalMs ?? String(DEFAULT_STREAMING_INTERVAL_MS);

  const driftImportTargets = useMemo(
    () => drift.entries.filter((entry) => entry.state === 'config_only' || entry.state === 'changed'),
    [drift.entries],
  );
  // Accounts added in the Console were never in the file: not a difference to report.
  const driftSavedOnly = useMemo(
    () => drift.entries.filter((entry) => entry.state === 'snapshot_only' && entry.origin !== 'console'),
    [drift.entries],
  );
  const driftCount = driftImportTargets.length + driftSavedOnly.length;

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

  const statusSummary = accounts.length > 0
    ? failedCount > 0
      ? t('{0} 在线 · {1} 异常', { 0: onlineCount, 1: failedCount })
      : t('{0} / {1} 在线', { 0: onlineCount, 1: accounts.length })
    : t('未接入机器人');

  const topAlert: AdapterWorkbenchAlert | null = loadError
    ? {
        tone: 'destructive',
        message: loadError,
        actionLabel: t('重试'),
        onAction: () => void fetchAll(true),
      }
    : actionError
      ? {
          tone: 'destructive',
          message: actionError,
          actionLabel: t('知道了'),
          onAction: () => {
            setActionError(null);
            configuredImport.acknowledge();
          },
        }
      : needsMigration
        ? {
            tone: 'warning',
            message: t('首次使用请确认迁移 YAML 账号清单'),
            actionLabel: t('确认迁移'),
            onAction: () => {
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
            },
          }
        : drift.hasDrift && canWrite && accounts.length === 0 && driftImportTargets.length > 0
          ? {
              tone: 'warning',
              message: t('zhin.config.yml 中有 {0} 个账号还没有导入，不会运行。', { 0: driftImportTargets.length }),
              actionLabel: t('从配置导入'),
              actionDisabled: Boolean(busyId),
              onAction: () => void handleImportAllDrift(),
            }
          : drift.hasDrift && canWrite && accounts.length > 0
            ? {
                tone: 'warning',
                message: t('发现运行时账号与 zhin.config.yml 不一致，可按需导入或写回'),
                actionLabel: t('写回配置文件'),
                actionDisabled: busyId === 'writeback',
                onAction: () => void handleWriteback(),
              }
            : hasLoaded && !loadError && !canWrite && status.configStore === false
              ? {
                  tone: 'default',
                  message: t('权限不足或仅只读查看：无法修改账号配置'),
                }
              : null;

  const topNotice: AdapterWorkbenchAlert | null = actionNotice
    ? {
        tone: 'success',
        message: actionNotice,
        actionLabel: t('知道了'),
        onAction: () => setActionNotice(null),
      }
    : null;

  return (
    <AdapterWorkbenchShell
      icon={<Send className="size-4" />}
      title="Telegram"
      statusSummary={statusSummary}
      addLabel={t('添加账号')}
      onAdd={canAdd ? () => setEditorMode({ open: true, kind: 'add', initialMode: 'polling' }) : undefined}
      onRefresh={() => void fetchAll(false)}
      refreshing={refreshing || loading}
      refreshLabel={t('刷新状态')}
      alert={topAlert}
      notice={topNotice}
      isEmpty={accounts.length === 0}
      emptyGuide={(
        <AdapterEmptyGuide
          icon={<Send className="size-5" />}
          title={t('尚未配置 Telegram 机器人')}
          description={t('当前暂无 Telegram 机器人，先添加 BotFather 令牌即可开启 Polling 或 Webhook。')}
          actionLabel={canAdd ? t('创建 Polling 机器人') : undefined}
          onAction={canAdd ? () => setEditorMode({ open: true, kind: 'add', initialMode: 'polling' }) : undefined}
          secondaryAction={canAdd ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setEditorMode({ open: true, kind: 'add', initialMode: 'webhook' })}
              className="console-touch"
            >
              <Webhook className="size-4" />
              {t('创建 Webhook 机器人')}
            </Button>
          ) : undefined}
        />
      )}
      extraSlot={(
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
                                  <span className="tabular-nums">{t('延迟 {0} ms', { 0: selectedTestOutcome.latencyMs })}</span>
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
              ) : null}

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
                    {driftCount > 0
                      ? t('检测到 {0} 项与 zhin.config.yml 的配置差异，可按需导入或写回配置文件。', { 0: driftCount })
                      : t('当前运行时账号与 zhin.config.yml 保持一致，也可把持久化账号写回配置文件。')}
                  </CardDescription>
                </CardHeader>
                {driftCount > 0 ? (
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
      overlays={(
        <>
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
        </>
      )}
    >
      {accounts.map((acc) => {
        const st = summarizeAccountStatus(acc, t);
        const isWebhook = acc.mode === 'webhook';
        const isBusy = busyId === acc.id;
        const subtitle = isWebhook
          ? acc.webhookPath
          : acc.apiBaseUrl !== DEFAULT_API_BASE_URL
            ? acc.apiBaseUrl
            : (acc.streaming ? `stream ${acc.streamingIntervalMs}ms` : 'Polling');

        const metrics: AdapterAccountMetric[] = [
          {
            label: t('连接模式'),
            value: isWebhook ? 'Webhook' : 'Polling',
          },
          {
            label: t('流式草稿'),
            value: acc.streaming ? `${acc.streamingIntervalMs}ms` : t('关闭'),
          },
          ...(acc.commandPrefix
            ? [{ label: t('命令前缀'), value: acc.commandPrefix }]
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
          ...(canWrite
            ? [{
                key: 'edit',
                label: t('编辑配置'),
                disabled: isBusy,
                onSelect: () => {
                  setSelectedId(acc.id);
                  setEditorMode({ open: true, kind: 'edit', account: acc });
                },
              }]
            : []),
          {
            key: 'test',
            label: t('测试连接'),
            disabled: isBusy,
            onSelect: () => {
              setSelectedId(acc.id);
              setStageTab('runtime');
              void handleTestConnection(acc);
            },
          },
          ...(canRemove
            ? [{
                key: 'delete',
                label: t('删除账号'),
                variant: 'danger' as const,
                disabled: isBusy,
                onSelect: () => setDeleteTarget(acc),
              }]
            : []),
        ];

        return (
          <AdapterAccountCard
            key={acc.instanceId ?? acc.id}
            name={acc.id}
            subtitle={subtitle}
            avatarFallback="TG"
            state={st.cardState}
            statusLabel={st.label}
            selected={selectedAccount?.id === acc.id}
            enabled={acc.running}
            toggleDisabled={isBusy}
            toggleLabel={t('启用或停用实例 {0}', { 0: acc.id })}
            onToggleEnabled={canWrite ? (next) => void handleToggleStart(acc, next) : undefined}
            menuItems={menuItems}
            metrics={metrics}
            healthySummary={t('Telegram 机器人在线运行中，已准备好收发消息。')}
            errorMessage={acc.lastErrorMessage || t('连接启动失败，请检查 Bot Token 后重试。')}
            footerMeta={`${isWebhook ? 'Webhook' : 'Polling'} · ${acc.apiBaseUrl !== DEFAULT_API_BASE_URL ? t('自定义反代') : t('官方直连')}`}
            secondaryAction={
              st.cardState === 'error' && canWrite
                ? {
                    label: t('修改凭据'),
                    variant: 'soft',
                    disabled: isBusy,
                    onClick: () => {
                      setSelectedId(acc.id);
                      setEditorMode({ open: true, kind: 'edit', account: acc });
                    },
                  }
                : undefined
            }
            primaryAction={
              st.cardState === 'online'
                ? {
                    label: t('进入对话'),
                    variant: 'secondary',
                    onClick: () => {
                      setSelectedId(acc.id);
                      navigateTo(accountChatHref(acc.id));
                    },
                  }
                : st.cardState === 'error' && canWrite
                  ? {
                      label: t('重试'),
                      variant: 'primary',
                      disabled: isBusy,
                      loading: isBusy,
                      onClick: () => void handleToggleStart(acc, true),
                    }
                  : st.cardState === 'stopped' && canWrite
                    ? {
                        label: t('启动账号'),
                        variant: 'primary',
                        disabled: isBusy,
                        loading: isBusy,
                        onClick: () => void handleToggleStart(acc, true),
                      }
                    : undefined
            }
          />
        );
      })}
    </AdapterWorkbenchShell>
  );
}
