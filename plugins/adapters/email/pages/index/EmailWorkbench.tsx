import React, { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  Activity,
  ExternalLink,
  KeyRound,
  Mail,
  MessageSquare,
  Pencil,
  Play,
  Square,
  Trash2,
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
  type AdapterConsoleStatus,
  type AdapterWorkbenchAlert,
} from '@zhin.js/client';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
  CodeText,
  ContentStack,
  KeyValueList,
  LoadingBlock,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  type ConsoleStatus,
  type KeyValueItem,
} from '@zhin.js/ui';
import {
  AccountEditorDrawer,
  DeleteAccountDialog,
  MigrationConfirmDialog,
  type AccountEditorMode,
  type AccountEditorSubmitPayload,
} from './AccountDialogs.js';
import { ProviderPresetsPanel } from './ProviderPresetsPanel.js';
import {
  EMAIL_ADAPTER_KEY,
  EMAIL_DICTIONARY,
  MigrationDeferredError,
  accountChatHref,
  buildAccountViews,
  callConsoleRpc,
  callPluginRpc,
  createEmailTranslator,
  errorText,
  importEmailEndpoint,
  logLevelLabel,
  normalizeDriftReport,
  normalizeEndpointSummaries,
  normalizeStatus,
  resolveEmailPluginId,
  testEmailEndpointConnection,
  writebackEmailEndpoints,
  type ConnectionTestResult,
  type EmailAccountView,
  type EmailDriftReport,
  type EmailProbeFeedback,
  type RuntimeEndpointMetadata,
  type WorkbenchI18n,
} from './workbench.js';

export interface EmailWorkbenchProps {
  readonly pluginId?: string;
  readonly adapterKey?: string;
  readonly refreshKey?: number;
  readonly initialStatus?: unknown;
  readonly initialEndpoints?: unknown;
  readonly initialDrift?: unknown;
  readonly initialTestFeedback?: Readonly<Record<string, EmailProbeFeedback>>;
  readonly localeOverride?: 'zh-CN' | 'en';
  readonly initialTab?: 'runtime' | 'guide';
}

function accountCardState(account: EmailAccountView): AdapterAccountCardState {
  if (account.online) return 'online';
  if (account.phase === 'failed') return 'error';
  if (account.phase === 'starting' || account.phase === 'retrying' || account.phase === 'reconnecting' || account.running) {
    return 'connecting';
  }
  return 'stopped';
}

function accountConsoleStatus(account: EmailAccountView): ConsoleStatus {
  if (account.online) return 'ok';
  if (account.phase === 'failed') return 'danger';
  if (account.phase === 'starting' || account.phase === 'retrying' || account.phase === 'reconnecting' || account.running) {
    return 'progress';
  }
  return 'neutral';
}

function accountStatusLabel(account: EmailAccountView, i18n: WorkbenchI18n): string {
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

export function EmailWorkbench(props: EmailWorkbenchProps = {}) {
  const detectedLocale = useCurrentLocale();
  const i18n = useMemo(
    () => createEmailTranslator(props.localeOverride ?? detectedLocale),
    [detectedLocale, props.localeOverride],
  );
  const { locale, t } = i18n;

  const hasInitialSnapshot =
    props.initialStatus !== undefined ||
    props.initialEndpoints !== undefined ||
    props.initialDrift !== undefined;

  const [pluginId, setPluginId] = useState<string>(props.pluginId || EMAIL_ADAPTER_KEY);
  const [status, setStatus] = useState<AdapterConsoleStatus>(() => normalizeStatus(props.initialStatus ?? {}));
  const [accounts, setAccounts] = useState<readonly EmailAccountView[]>(() =>
    buildAccountViews(
      normalizeStatus(props.initialStatus ?? {}),
      normalizeEndpointSummaries(props.initialEndpoints ?? {}),
    ),
  );
  const [drift, setDrift] = useState<EmailDriftReport>(() => normalizeDriftReport(props.initialDrift ?? {}));
  const [loading, setLoading] = useState(!hasInitialSnapshot);
  const [hasLoaded, setHasLoaded] = useState(hasInitialSnapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stageTab, setStageTab] = useState<'runtime' | 'guide'>(props.initialTab ?? 'runtime');

  const [busyId, setBusyId] = useState<string | null>(null);
  const [probeBusyId, setProbeBusyId] = useState<string | null>(null);
  const [driftBusy, setDriftBusy] = useState(false);
  const [testFeedback, setTestFeedback] = useState<Readonly<Record<string, EmailProbeFeedback>>>(
    () => props.initialTestFeedback ?? {},
  );

  const [editorMode, setEditorMode] = useState<AccountEditorMode>({ open: false });
  const [deleteTarget, setDeleteTarget] = useState<EmailAccountView | null>(null);
  const [migrationDialogOpen, setMigrationDialogOpen] = useState(false);
  const [pendingMutation, setPendingMutation] = useState<(() => Promise<void>) | null>(null);

  const mountedRef = useRef(true);
  const configuredImport = useConfiguredEndpointImport();
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const fetchAll = useCallback(async (isInitial = false) => {
    if (isInitial) setLoading(true);
    else setRefreshing(true);

    try {
      const targetPluginId = await resolveEmailPluginId(props.pluginId);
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

  const handleToggleStart = async (account: EmailAccountView, start: boolean) => {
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

  const handleTestConnection = async (account: EmailAccountView) => {
    setActionError(null);
    setProbeBusyId(account.id);
    try {
      const result: ConnectionTestResult = await testEmailEndpointConnection(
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

  const handleDeleteAccount = async (account: EmailAccountView) => {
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
        const { imported, failed } = await configuredImport.run({
          targets: targets.map((entry) => ({ id: entry.id, start: entry.desiredEnabled ?? false })),
          expectedGeneration: runtime?.generation ?? 0,
          expectedRevision: runtime?.revision ?? null,
          confirmMigration,
          importOne: (input) => importEmailEndpoint(pluginId, input),
        });
        if (failed) {
          if (imported.length === 0) throw failed.error;
          setActionError(describePartialEndpointImport(i18n.locale, imported, failed.id, errorText(failed.error, i18n)));
        } else {
          setActionNotice(t('从配置导入完成'));
        }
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
      const res = await writebackEmailEndpoints(pluginId, {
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
    let tlsEncrypted = 0;
    let attachments = 0;
    let starting = 0;
    let failed = 0;
    for (const acc of accounts) {
      if (acc.imapTls && acc.smtpSecure) tlsEncrypted += 1;
      if (acc.attachmentsEnabled) attachments += 1;
      if (acc.running) running += 1;
      if (acc.online) online += 1;
      else if (acc.phase === 'failed') failed += 1;
      else if (acc.phase === 'starting' || acc.phase === 'retrying' || acc.running) starting += 1;
    }
    return {
      online,
      running,
      tlsEncrypted,
      attachments,
      starting,
      failed,
    };
  }, [accounts]);

  const selectedAccount = accounts.find((acc) => acc.id === selectedId) ?? accounts[0];

  if (loading) {
    return <LoadingBlock label={t('正在加载 Email 工作台…')} lines={4} />;
  }

  const selectedFeedback = selectedAccount ? testFeedback[selectedAccount.id] : undefined;
  const selectedBusy = Boolean(selectedAccount && busyId === selectedAccount.id);
  const selectedProbeBusy = Boolean(selectedAccount && probeBusyId === selectedAccount.id);
  const importTargets = drift.entries.filter((e) => e.kind === 'config_only' || e.kind === 'changed');
  // Accounts added in the Console were never in the file: not a difference to report.
  const driftCount = drift.entries.filter((e) => !(e.kind === 'snapshot_only' && e.origin === 'console')).length;

  const stageKvItems: KeyValueItem[] = selectedAccount
    ? [
        {
          key: 'smtp',
          label: t('SMTP 发信'),
          value: (
            <ContentStack direction="row" gap="tight" align="center" wrap>
              <CodeText>
                {selectedAccount.smtpUser ? `${selectedAccount.smtpUser} @ ` : ''}
                {selectedAccount.smtpHost || '—'}:{selectedAccount.smtpPort}
              </CodeText>
              <Badge variant={selectedAccount.smtpSecure ? 'success' : 'info'}>
                {selectedAccount.smtpSecure ? 'SSL/TLS' : 'STARTTLS'}
              </Badge>
            </ContentStack>
          ),
        },
        {
          key: 'imap',
          label: t('IMAP 收信'),
          value: (
            <ContentStack direction="row" gap="tight" align="center" wrap>
              <CodeText>
                {selectedAccount.imapUser ? `${selectedAccount.imapUser} @ ` : ''}
                {selectedAccount.imapHost || '—'}:{selectedAccount.imapPort}
              </CodeText>
              <Badge variant={selectedAccount.imapTls ? 'success' : 'neutral'}>
                {selectedAccount.imapTls ? 'TLS' : 'Plain'}
              </Badge>
            </ContentStack>
          ),
        },
        {
          key: 'polling',
          label: t('IMAP 轮询策略'),
          value: (
            <span className="tabular-nums">
              {`${selectedAccount.imapMailbox} · ${selectedAccount.imapCheckInterval}ms / ${selectedAccount.imapReconnectInterval}ms`}
            </span>
          ),
        },
        {
          key: 'tlsSni',
          label: t('TLS 与 SNI'),
          value: selectedAccount.smtpServerName || selectedAccount.imapServerName ? (
            <CodeText>
              {[
                selectedAccount.smtpServerName ? `SMTP:${selectedAccount.smtpServerName}` : '',
                selectedAccount.imapServerName ? `IMAP:${selectedAccount.imapServerName}` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </CodeText>
          ) : (
            <span className="text-muted-foreground">{t('继承全局默认')}</span>
          ),
          muted: !selectedAccount.smtpServerName && !selectedAccount.imapServerName,
        },
        {
          key: 'logLevel',
          label: t('协议日志级别'),
          value: (
            <Badge variant={selectedAccount.logLevel === 'off' ? 'neutral' : 'info'}>
              {logLevelLabel(selectedAccount.logLevel, i18n)}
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
          key: 'attachments',
          label: t('附件下载'),
          value: selectedAccount.attachmentsEnabled ? (
            <CodeText>{`${selectedAccount.attachmentsDownloadPath} (${selectedAccount.attachmentsMaxFileSize}B)`}</CodeText>
          ) : (
            <span className="text-muted-foreground">{t('已关闭')}</span>
          ),
          muted: !selectedAccount.attachmentsEnabled,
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

  const statusSummary = accounts.length > 0
    ? stats.failed > 0
      ? t('{0} 在线 · {1} 异常', { 0: stats.online, 1: stats.failed })
      : t('{0} / {1} 在线', { 0: stats.online, 1: accounts.length })
    : t('未接入邮箱');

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
            },
          }
        : drift.hasDivergence && canWrite
          ? {
              tone: 'warning',
              message: t('发现运行时账号与 zhin.config.yml 不一致，可按需导入或写回'),
              actionLabel: drift.canImport && importTargets.length > 0
                ? t('从配置导入')
                : drift.canWriteback && accounts.length > 0
                  ? t('写回配置文件')
                  : undefined,
              actionDisabled: driftBusy,
              onAction: drift.canImport && importTargets.length > 0
                ? () => void handleImportDrifted()
                : drift.canWriteback && accounts.length > 0
                  ? () => void handleWriteback()
                  : undefined,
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
      icon={<Mail className="size-4" />}
      title="Email"
      statusSummary={statusSummary}
      addLabel={t('添加邮箱账号')}
      onAdd={canAdd ? () => setEditorMode({ open: true, kind: 'add' }) : undefined}
      onRefresh={() => void fetchAll(false)}
      refreshing={refreshing}
      refreshLabel={t('刷新状态')}
      alert={topAlert}
      notice={topNotice}
      isEmpty={accounts.length === 0}
      emptyGuide={(
        <AdapterEmptyGuide
          icon={<Mail className="size-5" />}
          title={t('尚未配置邮箱通道')}
          description={t('添加一个 IMAP + SMTP 邮箱后即可在此查看运行态、运行 endpoint.test 探针并进入对话。')}
          actionLabel={canAdd ? t('添加邮箱账号') : undefined}
          onAction={canAdd ? () => setEditorMode({ open: true, kind: 'add' }) : undefined}
        />
      )}
      extraSlot={
        accounts.length > 0 ? (
          <Tabs value={stageTab} onValueChange={(next) => setStageTab(next === 'guide' ? 'guide' : 'runtime')}>
            <TabsList>
              <TabsTrigger value="runtime">{t('运行态与连通探针')}</TabsTrigger>
              <TabsTrigger value="guide">{t('服务商预设与配置同步')}</TabsTrigger>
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
                          <Badge variant={selectedAccount.preset ? 'info' : 'outline'}>
                            {selectedAccount.preset
                              ? (locale === 'en' ? selectedAccount.preset.labelEn : selectedAccount.preset.label)
                              : 'IMAP+SMTP'}
                          </Badge>
                          <Badge variant={selectedAccount.logLevel === 'off' ? 'neutral' : 'info'}>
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
                              {t('进入通道')}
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
                ) : null}
              </ContentStack>
            </TabsContent>

            <TabsContent value="guide">
              <ContentStack gap="stack">
                <ProviderPresetsPanel
                  canAdd={canAdd}
                  onApplyPreset={(preset) =>
                    setEditorMode({ open: true, kind: 'add', initialPreset: preset })
                  }
                  i18n={i18n}
                />

                <Card>
                  <CardHeader>
                    <CardTitle>{t('配置漂移与文档入口')}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="tight">
                      <p className="text-sm text-muted-foreground">
                        {t('在此同步持久化目录与 zhin.config.yml 的差异，或查阅 Email 适配器详细部署文档。')}
                      </p>
                      <p className="text-sm text-foreground">
                        {driftCount > 0
                          ? t('检测到运行时与配置文件存在 {0} 项差异，可执行导入或写回操作。', { 0: driftCount })
                          : t('当前运行时目录与配置文件保持一致。')}
                      </p>
                    </ContentStack>
                  </CardContent>
                  <CardFooter>
                    <ContentStack direction="row" gap="tight" wrap>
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
        ) : undefined
      }
      overlays={(
        <>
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
        </>
      )}
    >
      {accounts.map((account) => {
        const cardState = accountCardState(account);
        const isBusy = busyId === account.id;
        const isProbing = probeBusyId === account.id;
        const emailSubtitle = account.smtpUser || account.imapUser || account.smtpHost || t('待配置邮箱');
        const modeBadgeText = account.preset
          ? (locale === 'en' ? account.preset.labelEn : account.preset.label)
          : 'IMAP+SMTP';

        const metrics: AdapterAccountMetric[] = [
          {
            label: t('邮件服务商'),
            value: modeBadgeText,
          },
          {
            label: t('TLS 加密'),
            value: account.imapTls && account.smtpSecure ? 'SSL/TLS' : 'STARTTLS',
          },
          ...(account.commandPrefix
            ? [{ label: t('命令前缀'), value: account.commandPrefix }]
            : []),
        ];

        const menuItems: AdapterAccountMenuItem[] = [
          {
            key: 'select',
            label: t('查看详情'),
            onSelect: () => {
              setSelectedId(account.id);
              setStageTab('runtime');
            },
          },
          ...(canWrite
            ? [{
                key: 'edit',
                label: t('编辑配置'),
                disabled: isBusy,
                onSelect: () => {
                  setSelectedId(account.id);
                  setEditorMode({ open: true, kind: 'edit', account });
                },
              }]
            : []),
          {
            key: 'probe',
            label: t('运行探针'),
            disabled: isProbing,
            onSelect: () => {
              setSelectedId(account.id);
              setStageTab('runtime');
              void handleTestConnection(account);
            },
          },
          ...(canRemove && account.instanceId
            ? [{
                key: 'delete',
                label: t('删除'),
                variant: 'danger' as const,
                disabled: isBusy,
                onSelect: () => setDeleteTarget(account),
              }]
            : []),
        ];

        return (
          <AdapterAccountCard
            key={account.id}
            name={account.id}
            subtitle={emailSubtitle}
            avatarFallback="EM"
            state={cardState}
            statusLabel={accountStatusLabel(account, i18n)}
            selected={selectedAccount?.id === account.id}
            enabled={account.running}
            toggleDisabled={isBusy}
            toggleLabel={t('启停邮箱 {0}', { 0: account.id })}
            onToggleEnabled={
              canWrite && account.instanceId
                ? (checked) => void handleToggleStart(account, checked)
                : undefined
            }
            menuItems={menuItems}
            metrics={metrics}
            healthySummary={t('邮箱通道在线运行中，已准备好收发邮件。')}
            errorMessage={account.lastErrorMessage || t('连接启动失败，请检查 IMAP / SMTP 凭据与授权码后重试。')}
            footerMeta={`${account.imapHost || 'IMAP'}:${account.imapPort} · ${account.smtpHost || 'SMTP'}:${account.smtpPort}`}
            secondaryAction={
              cardState === 'error' && canWrite
                ? {
                    label: t('修改凭据'),
                    variant: 'soft',
                    disabled: isBusy,
                    onClick: () => {
                      setSelectedId(account.id);
                      setEditorMode({ open: true, kind: 'edit', account });
                    },
                  }
                : undefined
            }
            primaryAction={
              cardState === 'online'
                ? {
                    label: t('进入通道'),
                    variant: 'secondary',
                    onClick: () => {
                      setSelectedId(account.id);
                      if (typeof window !== 'undefined') {
                        window.history.pushState(null, '', accountChatHref(account.id));
                        window.dispatchEvent(new PopStateEvent('popstate'));
                      }
                    },
                  }
                : cardState === 'error' && canWrite && account.instanceId
                  ? {
                      label: t('重试'),
                      variant: 'primary',
                      disabled: isBusy,
                      loading: isBusy,
                      onClick: () => void handleToggleStart(account, true),
                    }
                  : cardState === 'stopped' && canWrite && account.instanceId
                    ? {
                        label: t('启动账号'),
                        variant: 'primary',
                        disabled: isBusy,
                        loading: isBusy,
                        onClick: () => void handleToggleStart(account, true),
                      }
                    : undefined
            }
          />
        );
      })}
    </AdapterWorkbenchShell>
  );
}
