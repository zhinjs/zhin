import React, { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  Activity,
  ExternalLink,
  Inbox,
  KeyRound,
  Mail,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Square,
  Trash2,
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

function railStatusTone(account: EmailAccountView): WorkbenchStatusTone {
  if (account.online) return 'online';
  if (account.phase === 'failed') return 'danger';
  if (account.phase === 'starting' || account.phase === 'retrying' || account.phase === 'reconnecting' || account.running) {
    return 'warning';
  }
  return 'idle';
}

function railStatusPulse(account: EmailAccountView): boolean {
  return Boolean(account.online || account.phase === 'starting' || account.phase === 'retrying');
}

function accountConsoleStatus(account: EmailAccountView): ConsoleStatus {
  if (account.online) return 'ok';
  if (account.phase === 'failed') return 'danger';
  if (account.phase === 'starting' || account.phase === 'retrying' || account.phase === 'reconnecting' || account.running) {
    return 'progress';
  }
  return 'neutral';
}

function accountStatusLabel(account: EmailAccountView, i18n: PluginUiText): string {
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
  const detectedI18n = useLocale(EMAIL_DICTIONARY);
  const i18n = useMemo(
    () => (props.localeOverride ? createEmailTranslator(props.localeOverride) : detectedI18n),
    [detectedI18n, props.localeOverride],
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
        for (const entry of targets) {
          await importEmailEndpoint(pluginId, {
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
  const activeOnline = Boolean(selectedAccount?.online);
  const activeFailed = selectedAccount?.phase === 'failed';
  const activeRunning = Boolean(selectedAccount?.running);

  const heroStatus = useMemo(() => {
    if (stats.online > 0) {
      return { label: t('邮件通道在线'), tone: 'online' as const, pulse: true };
    }
    if (stats.failed > 0) {
      return { label: t('通道异常'), tone: 'danger' as const, pulse: false };
    }
    if (stats.starting > 0) {
      return { label: t('正在握手'), tone: 'warning' as const, pulse: true };
    }
    return { label: t('等待接入'), tone: 'idle' as const, pulse: false };
  }, [stats.failed, stats.online, stats.starting, t]);

  const pipelineSteps = useMemo<readonly PipelineStep[]>(() => {
    const providerStatus: PipelineStepStatus = activeOnline
      ? 'ready'
      : activeFailed
        ? 'danger'
        : selectedAccount
          ? 'active'
          : 'idle';
    const imapStatus: PipelineStepStatus = activeOnline
      ? 'ready'
      : activeFailed
        ? 'danger'
        : activeRunning
          ? 'active'
          : 'idle';
    const hasPass = Boolean(selectedAccount?.smtpPassDisplay && selectedAccount?.imapPassDisplay);
    const authStatus: PipelineStepStatus = hasPass
      ? (activeOnline ? 'ready' : 'active')
      : 'idle';
    const smtpStatus: PipelineStepStatus = activeOnline
      ? 'ready'
      : activeRunning
        ? 'active'
        : 'idle';

    const presetName = selectedAccount?.preset
      ? (locale === 'en' ? selectedAccount.preset.labelEn : selectedAccount.preset.label)
      : (selectedAccount?.smtpHost || t('5 家内置预设'));

    return [
      {
        id: 'provider',
        icon: <Mail className="size-4" />,
        title: t('邮件服务商'),
        subtitle: t('Gmail / QQ / 163 / 飞书 / Outlook'),
        value: presetName,
        status: providerStatus,
      },
      {
        id: 'imap',
        icon: <Inbox className="size-4" />,
        title: t('IMAP 收件轮询'),
        subtitle: selectedAccount
          ? t('{0} · 每 {1}ms', selectedAccount.imapMailbox, selectedAccount.imapCheckInterval)
          : t('INBOX 定时拉取未读邮件'),
        value: selectedAccount && selectedAccount.imapHost
          ? `${selectedAccount.imapHost}:${selectedAccount.imapPort}`
          : 'imap.qq.com:993',
        status: imapStatus,
      },
      {
        id: 'auth',
        icon: <ShieldCheck className="size-4" />,
        title: t('TLS 授权码鉴权'),
        subtitle: selectedAccount
          ? `SMTP ${selectedAccount.smtpSecure ? 'SSL/TLS' : 'STARTTLS'} · IMAP ${selectedAccount.imapTls ? 'TLS' : 'Plain'}`
          : t('独立应用专用授权码校验'),
        value: selectedAccount
          ? (hasPass ? t('凭据已就绪') : t('待补全密码'))
          : t('TLS 通道保护'),
        status: authStatus,
      },
      {
        id: 'smtp',
        icon: <Send className="size-4" />,
        title: t('SMTP 自动回复'),
        subtitle: t('保留邮件主题与线索引用'),
        value: selectedAccount && selectedAccount.smtpHost
          ? `${selectedAccount.smtpHost}:${selectedAccount.smtpPort}`
          : 'smtp.qq.com:465',
        status: smtpStatus,
      },
    ];
  }, [
    activeFailed,
    activeOnline,
    activeRunning,
    locale,
    selectedAccount,
    t,
  ]);

  if (loading) {
    return <LoadingBlock label={t('正在加载 Email 工作台…')} lines={4} />;
  }

  const selectedFeedback = selectedAccount ? testFeedback[selectedAccount.id] : undefined;
  const selectedBusy = Boolean(selectedAccount && busyId === selectedAccount.id);
  const selectedProbeBusy = Boolean(selectedAccount && probeBusyId === selectedAccount.id);
  const importTargets = drift.entries.filter((e) => e.kind === 'config_only' || e.kind === 'changed');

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

  return (
    <ContentStack gap="section">
      <WorkbenchHero
        tone="amber"
        icon={<Mail className="size-4" />}
        title={t('Email (IMAP + SMTP) 工作台')}
        subtitle={t('邮箱账号与 IMAP / SMTP 管理')}
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">IMAP + SMTP</Badge>
            {stats.attachments > 0 ? (
              <Badge variant="info">{t('附件解析 ({0})', stats.attachments)}</Badge>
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
                {t('添加邮箱账号')}
              </Button>
            ) : null}
          </>
        )}
        metrics={[
          {
            label: t('在线邮箱'),
            value: stats.online,
            hint: t('共 {0} 个邮箱', accounts.length),
            tone: stats.online > 0 ? 'success' : 'default',
          },
          {
            label: t('运行实例'),
            value: stats.running,
            hint: t('IMAP 监听中'),
            tone: stats.running > 0 ? 'primary' : 'default',
          },
          {
            label: t('TLS 加密'),
            value: stats.tlsEncrypted,
            hint: t('IMAP TLS / SSL'),
            tone: stats.tlsEncrypted > 0 ? 'success' : 'default',
          },
          {
            label: t('附件下载'),
            value: stats.attachments,
            hint: t('自动落盘'),
            tone: stats.attachments > 0 ? 'warning' : 'default',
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
        title={t('邮件收发处理流水线')}
        description={
          selectedAccount
            ? `${selectedAccount.id} · ${selectedAccount.smtpUser || selectedAccount.imapUser || selectedAccount.smtpHost}`
            : t('覆盖主流邮箱服务商预设、IMAP 收件轮询、TLS 授权码鉴权与 SMTP 自动回复链路')
        }
        actions={(
          <Badge variant={activeOnline ? 'success' : 'neutral'}>
            {selectedAccount?.preset
              ? (locale === 'en' ? selectedAccount.preset.labelEn : selectedAccount.preset.label)
              : 'IMAP+SMTP'}
          </Badge>
        )}
        steps={pipelineSteps}
      />

      <MasterDetailWorkbench
        railWidth="default"
        railHeader={(
          <div className="flex items-center justify-between gap-2">
            <span className="text-md font-medium text-foreground">{t('邮箱实例列表')}</span>
            <Badge variant="neutral" className="tabular-nums">{accounts.length}</Badge>
          </div>
        )}
        rail={
          accounts.length === 0 ? (
            <EmptyState
              compact
              illustration="generic"
              title={t('暂无邮箱')}
              description={t('从下方或预设添加')}
            />
          ) : (
            <div className="flex flex-col gap-1">
              {accounts.map((account) => {
                const isSelected = selectedAccount?.id === account.id;
                const isBusy = busyId === account.id;
                const emailSubtitle = account.smtpUser || account.imapUser || account.smtpHost || t('待配置邮箱');
                const modeBadgeText = account.preset
                  ? (locale === 'en' ? account.preset.labelEn : account.preset.label)
                  : 'IMAP+SMTP';

                return (
                  <BotRailItem
                    key={account.id}
                    icon={<Mail className="size-4" />}
                    title={account.id}
                    subtitle={<CodeText tone="plain">{emailSubtitle}</CodeText>}
                    status={{
                      tone: railStatusTone(account),
                      pulse: railStatusPulse(account),
                      label: accountStatusLabel(account, i18n),
                    }}
                    badge={<Badge variant={account.preset ? 'info' : 'neutral'}>{modeBadgeText}</Badge>}
                    actions={
                      canWrite && account.instanceId ? (
                        <Switch
                          checked={account.running}
                          disabled={isBusy}
                          aria-label={t('启停邮箱 {0}', account.id)}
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
                ) : (
                  <EmptyState
                    illustration="record"
                    title={t('尚未配置邮箱通道')}
                    description={t('添加一个 IMAP + SMTP 邮箱后即可在此查看运行态、运行 endpoint.test 探针并进入对话。')}
                    action={
                      canAdd
                        ? {
                            label: t('添加邮箱账号'),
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
                        {drift.entries.length > 0
                          ? t('检测到运行时与配置文件存在 {0} 项差异，可执行导入或写回操作。', drift.entries.length)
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
