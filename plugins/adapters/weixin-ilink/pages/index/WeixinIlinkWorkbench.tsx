import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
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
  ConfirmDialog,
  ContentStack,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorAlert,
  FormField,
  Grid,
  Input,
  KeyValueList,
  LoadingBlock,
  MediaPreview,
  Section,
  StatCard,
  StatGrid,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Timeline,
  usePageChrome,
  type KeyValueItem,
  type StatusKind,
  type TimelineItem,
} from '@zhin.js/console-ui';
import { PluginRpcError, resolvePluginId, useLocale } from '@zhin.js/client';
import { WEIXIN_WORKBENCH_MESSAGES } from './messages.js';
import { resolveQrPreviewSrc } from './qr-code.js';
import {
  activeChallengeOfFlow,
  buildWeixinEndpointValues,
  callConsoleRpc,
  callPluginRpc,
  emptyWeixinFormValues,
  extractChallengeQrUrl,
  formValuesFromWeixinAccount,
  mergeWeixinAccounts,
  normalizeEndpointSummaries,
  normalizeIlinkHealth,
  normalizeLoginFlows,
  normalizeWeixinStatus,
  testWeixinEndpoint,
} from './rpc.js';
import type {
  ConsoleLoginFlow,
  WeixinAccountFormValues,
  WeixinAccountHealthProfile,
  WeixinMergedAccount,
  WeixinNormalizedStatus,
  WeixinTestFeedback,
} from './types.js';
import { WeixinAccountForm, validateWeixinForm } from './WeixinAccountForm.js';

function formatError(error: unknown): string {
  if (error instanceof PluginRpcError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

function formatTimestamp(ts: number | undefined): string {
  if (ts === undefined || !Number.isFinite(ts)) return '—';
  try {
    return new Date(ts).toLocaleTimeString();
  } catch {
    return String(ts);
  }
}

function accountStatusKind(account: WeixinMergedAccount): StatusKind {
  if (account.summary?.connected) return 'online';
  if (account.health?.pollingState === 'paused') return 'connecting';
  if (account.summary?.lastError || account.summary?.startFailure || (account.health?.consecutivePollFailures ?? 0) > 0) {
    return 'error';
  }
  if (account.health?.pollingState === 'logging_in' || account.desiredEnabled) return 'connecting';
  return 'offline';
}

function accountStatusLabel(
  account: WeixinMergedAccount,
  msg: typeof WEIXIN_WORKBENCH_MESSAGES['zh-CN'] | typeof WEIXIN_WORKBENCH_MESSAGES['en'],
): string {
  if (account.summary?.connected) return msg.statusOnline;
  if (account.health?.pollingState === 'paused') return msg.statusPaused;
  if (account.health?.pollingState === 'logging_in') return msg.statusLoggingIn;
  if (account.summary?.lastError || account.summary?.startFailure) return msg.statusFailed;
  if (account.desiredEnabled) return msg.statusStarting;
  return msg.statusStopped;
}

function pollingLabel(
  state: string | undefined,
  msg: typeof WEIXIN_WORKBENCH_MESSAGES['zh-CN'] | typeof WEIXIN_WORKBENCH_MESSAGES['en'],
): string {
  switch (state) {
    case 'polling': return msg.pollingLabelPolling;
    case 'logging_in': return msg.pollingLabelLoggingIn;
    case 'paused': return msg.pollingLabelPaused;
    case 'stopped': return msg.pollingLabelStopped;
    default: return msg.pollingLabelIdle;
  }
}

function buildScopeChatHref(endpointId: string): string {
  return `/scope/weixin-ilink/${encodeURIComponent(endpointId)}`;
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
  if (typeof window === 'undefined') return;
  event.preventDefault();
  window.history.pushState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function WeixinIlinkWorkbench() {
  const { locale } = useLocale(WEIXIN_WORKBENCH_MESSAGES);
  const msg = WEIXIN_WORKBENCH_MESSAGES[locale];

  const [pluginId, setPluginId] = useState<string>('weixin-ilink');
  const [status, setStatus] = useState<WeixinNormalizedStatus>(() => normalizeWeixinStatus({}));
  const [healthMap, setHealthMap] = useState<Readonly<Record<string, WeixinAccountHealthProfile>>>({});
  const [summaries, setSummaries] = useState<ReturnType<typeof normalizeEndpointSummaries>>([]);
  const [flows, setFlows] = useState<readonly ConsoleLoginFlow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | undefined>(undefined);
  const [pageError, setPageError] = useState<string | null>(null);

  const [tab, setTab] = useState<'qr' | 'manual'>('qr');
  const [qrRequestedId, setQrRequestedId] = useState<string>('');
  const [qrBusy, setQrBusy] = useState<boolean>(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [qrNotice, setQrNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [flowBusyId, setFlowBusyId] = useState<string | null>(null);

  const [manualValues, setManualValues] = useState<WeixinAccountFormValues>(() => emptyWeixinFormValues());
  const [manualSubmitting, setManualSubmitting] = useState<boolean>(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualSuccess, setManualSuccess] = useState<string | null>(null);

  const [editTarget, setEditTarget] = useState<{
    readonly account: WeixinMergedAccount;
    readonly dialogMode: 'edit' | 'replace';
  } | null>(null);
  const [editValues, setEditValues] = useState<WeixinAccountFormValues>(() => emptyWeixinFormValues());
  const [editSubmitting, setEditSubmitting] = useState<boolean>(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<WeixinMergedAccount | null>(null);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<Readonly<Record<string, WeixinTestFeedback>>>({});

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadAll = useCallback(async (opts?: { readonly silent?: boolean }) => {
    if (!opts?.silent) setRefreshing(true);
    try {
      const resolvedId = (await resolvePluginId({ adapter: 'weixin-ilink' }).catch(() => undefined)) || 'weixin-ilink';
      const [rawStatus, rawHealth, rawEndpoints, rawFlows] = await Promise.all([
        callPluginRpc<unknown>(resolvedId, 'status'),
        callPluginRpc<unknown>(resolvedId, 'ilink-health').catch(() => null),
        callConsoleRpc<unknown>('endpoint.list').catch(() => null),
        callConsoleRpc<unknown>('login.flow.list').catch(() => null),
      ]);
      const baseFlows = normalizeLoginFlows(rawFlows);
      const hydratedFlows = await Promise.all(
        baseFlows.map(async (flow) => {
          if (flow.state !== 'active') return flow;
          try {
            const detail = await callConsoleRpc<{ flow?: ConsoleLoginFlow }>('login.flow.get', { id: flow.id });
            return detail?.flow ?? flow;
          } catch {
            return flow;
          }
        }),
      );
      if (!mountedRef.current) return;
      setPluginId(resolvedId);
      setStatus(normalizeWeixinStatus(rawStatus));
      if (rawHealth) setHealthMap(normalizeIlinkHealth(rawHealth));
      if (rawEndpoints) setSummaries(normalizeEndpointSummaries(rawEndpoints));
      setFlows(hydratedFlows);
      setPageError(null);
      setLastUpdatedAt(Date.now());
    } catch (error) {
      if (!mountedRef.current) return;
      setPageError(formatError(error));
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeLoginFlows = useMemo(
    () => flows.filter(f => f.state === 'active'),
    [flows],
  );

  const isQrPollingActive = status.qr.state === 'waiting'
    || status.qr.state === 'scanned'
    || activeLoginFlows.length > 0;

  useEffect(() => {
    if (!isQrPollingActive) return;
    const pollTimer = setInterval(() => {
      void loadAll({ silent: true });
    }, 1500);
    const tickTimer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearInterval(pollTimer);
      clearInterval(tickTimer);
    };
  }, [isQrPollingActive, loadAll]);

  const accounts = useMemo(
    () => mergeWeixinAccounts(status, healthMap, summaries, flows),
    [status, healthMap, summaries, flows],
  );

  const stats = useMemo(() => {
    let online = 0;
    let polling = 0;
    let traffic = 0;
    for (const acc of accounts) {
      if (acc.summary?.connected) online += 1;
      if (acc.health?.pollingState === 'polling') polling += 1;
      if (acc.summary?.messageStats) {
        traffic += acc.summary.messageStats.sent + acc.summary.messageStats.received;
      }
    }
    return {
      online,
      configured: accounts.length,
      polling,
      traffic,
    };
  }, [accounts]);

  const chromeAttached = usePageChrome({
    description: msg.pageDescription,
    refresh: {
      onRefresh: () => void loadAll(),
      refreshing,
      lastUpdatedAt,
    },
  });

  const casSnapshot = useCallback((): { readonly generation: number; readonly revision: number | null } | null => {
    if (status.generation === undefined) return null;
    return { generation: status.generation, revision: status.revision };
  }, [status.generation, status.revision]);

  const handleStartQr = async (targetInstanceId?: string) => {
    const cas = casSnapshot();
    setQrError(null);
    setQrNotice(null);
    if (!cas || !status.canManage) {
      setQrError(msg.qrUnavailableHint);
      return;
    }
    setTab('qr');
    setQrBusy(true);
    try {
      const res = await callPluginRpc<{ message?: string }>(pluginId, 'ilink-qr-start', {
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
        ...(targetInstanceId ? { instanceId: targetInstanceId } : {}),
        ...(!targetInstanceId && qrRequestedId.trim() ? { id: qrRequestedId.trim() } : {}),
      });
      if (res?.message) setQrNotice(res.message);
      await loadAll({ silent: true });
    } catch (error) {
      setQrError(formatError(error));
    } finally {
      if (mountedRef.current) setQrBusy(false);
    }
  };

  const handleRefreshQr = async () => {
    setQrError(null);
    setQrBusy(true);
    try {
      const res = await callPluginRpc<{ message?: string }>(pluginId, 'ilink-qr-refresh', {});
      if (res?.message) setQrNotice(res.message);
      await loadAll({ silent: true });
    } catch (error) {
      setQrError(formatError(error));
    } finally {
      if (mountedRef.current) setQrBusy(false);
    }
  };

  const handleCommitQr = async () => {
    const cas = casSnapshot();
    if (!cas) return;
    setQrError(null);
    setQrBusy(true);
    try {
      const res = await callPluginRpc<{ message?: string }>(pluginId, 'ilink-qr-commit', {
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
      });
      if (res?.message) setQrNotice(res.message);
      await loadAll({ silent: true });
    } catch (error) {
      setQrError(formatError(error));
    } finally {
      if (mountedRef.current) setQrBusy(false);
    }
  };

  const handleCancelQr = async () => {
    setQrError(null);
    setQrBusy(true);
    try {
      const res = await callPluginRpc<{ message?: string }>(pluginId, 'ilink-qr-cancel', {});
      setQrNotice(res?.message ?? msg.qrCancelledBanner);
      await loadAll({ silent: true });
    } catch (error) {
      setQrError(formatError(error));
    } finally {
      if (mountedRef.current) setQrBusy(false);
    }
  };

  const handleFlowRefresh = async (flow: ConsoleLoginFlow) => {
    setFlowBusyId(flow.id);
    setQrError(null);
    try {
      await callConsoleRpc<unknown>('login.refresh', {
        adapter: flow.adapter,
        endpointKey: flow.endpointKey,
        id: flow.id,
      });
      await loadAll({ silent: true });
    } catch (error) {
      setQrError(formatError(error));
    } finally {
      if (mountedRef.current) setFlowBusyId(null);
    }
  };

  const handleFlowCancel = async (flow: ConsoleLoginFlow) => {
    setFlowBusyId(flow.id);
    setQrError(null);
    try {
      await callConsoleRpc<unknown>('login.cancel', {
        ...(flow.activeTaskId ? { id: flow.activeTaskId } : {}),
        flowId: flow.id,
      });
      await loadAll({ silent: true });
    } catch (error) {
      setQrError(formatError(error));
    } finally {
      if (mountedRef.current) setFlowBusyId(null);
    }
  };

  const handleManualSubmit = async () => {
    setManualError(null);
    setManualSuccess(null);
    const invalid = validateWeixinForm(manualValues, 'add', msg);
    if (invalid) {
      setManualError(invalid);
      return;
    }
    const cas = casSnapshot();
    if (!cas || !status.canManage) {
      setManualError(msg.qrUnavailableHint);
      return;
    }
    setManualSubmitting(true);
    try {
      await callPluginRpc<unknown>(pluginId, 'endpoint-add', {
        id: manualValues.id.trim(),
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
        values: buildWeixinEndpointValues(manualValues, 'add'),
      });
      setManualSuccess(`已保存账号 ${manualValues.id.trim()}`);
      setManualValues(emptyWeixinFormValues());
      await loadAll({ silent: true });
    } catch (error) {
      setManualError(formatError(error));
    } finally {
      if (mountedRef.current) setManualSubmitting(false);
    }
  };

  const openEditDialog = (account: WeixinMergedAccount, dialogMode: 'edit' | 'replace') => {
    setEditTarget({ account, dialogMode });
    setEditValues(formValuesFromWeixinAccount(account));
    setEditError(null);
  };

  const handleEditSubmit = async (effectiveMode: 'add' | 'update' | 'replace') => {
    if (!editTarget) return;
    setEditError(null);
    const checkMode = effectiveMode === 'replace' ? 'replace' : 'edit';
    const invalid = validateWeixinForm(editValues, checkMode, msg);
    if (invalid) {
      setEditError(invalid);
      return;
    }
    const cas = casSnapshot();
    if (!cas || !status.canManage || !editTarget.account.instanceId) {
      setEditError(msg.qrUnavailableHint);
      return;
    }
    setEditSubmitting(true);
    try {
      const op = effectiveMode === 'replace' ? 'endpoint-replace' : 'endpoint-update';
      await callPluginRpc<unknown>(pluginId, op, {
        instanceId: editTarget.account.instanceId,
        ...(op === 'endpoint-replace' ? { id: editValues.id.trim() } : {}),
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
        values: buildWeixinEndpointValues(editValues, op === 'endpoint-replace' ? 'replace' : 'update'),
      });
      setEditTarget(null);
      await loadAll({ silent: true });
    } catch (error) {
      setEditError(formatError(error));
    } finally {
      if (mountedRef.current) setEditSubmitting(false);
    }
  };

  const handleToggleAccount = async (account: WeixinMergedAccount) => {
    const cas = casSnapshot();
    if (!cas || !account.instanceId) return;
    setRowError(null);
    setRowBusyId(account.instanceId);
    try {
      const action = account.desiredEnabled ? 'endpoint-stop' : 'endpoint-start';
      await callPluginRpc<unknown>(pluginId, action, {
        instanceId: account.instanceId,
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
      });
      await loadAll({ silent: true });
    } catch (error) {
      setRowError(formatError(error));
    } finally {
      if (mountedRef.current) setRowBusyId(null);
    }
  };

  const handleTestAccount = async (account: WeixinMergedAccount) => {
    if (!account.instanceId) return;
    setRowError(null);
    setRowBusyId(account.instanceId);
    try {
      const res = await testWeixinEndpoint(pluginId, account.instanceId);
      const ok = Boolean(res?.reachable && res?.connected);
      const latency = typeof res?.latencyMs === 'number' ? ` (${res.latencyMs}ms)` : '';
      const message = res?.message
        ? `${res.message}${latency}`
        : `${ok ? msg.testPassed : msg.testFailed}${latency}`;
      setTestFeedback(prev => ({
        ...prev,
        [account.instanceId!]: { instanceId: account.instanceId!, ok, message },
      }));
    } catch (error) {
      setTestFeedback(prev => ({
        ...prev,
        [account.instanceId!]: { instanceId: account.instanceId!, ok: false, message: formatError(error) },
      }));
    } finally {
      if (mountedRef.current) setRowBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget?.instanceId) return;
    const cas = casSnapshot();
    if (!cas) throw new Error(msg.qrUnavailableHint);
    await callPluginRpc<unknown>(pluginId, 'endpoint-remove', {
      instanceId: deleteTarget.instanceId,
      expectedGeneration: cas.generation,
      expectedRevision: cas.revision,
    });
    setDeleteTarget(null);
    await loadAll({ silent: true });
  };

  const consoleQrSrc = status.qr.url ? resolveQrPreviewSrc(status.qr.url) : null;
  const qrRemainingSec = status.qr.expiresAt
    ? Math.max(0, Math.floor((status.qr.expiresAt - nowMs) / 1000))
    : undefined;

  if (loading) {
    return <LoadingBlock label={msg.onboardingTitle} lines={4} />;
  }

  return (
    <ContentStack gap="section">
      {!chromeAttached ? (
        <ContentStack direction="row" gap="stack" align="center" justify="between" wrap>
          <span className="text-sm text-muted-foreground">{msg.pageDescription}</span>
          <Button type="button" variant="secondary" loading={refreshing} onClick={() => void loadAll()}>
            {msg.refresh}
          </Button>
        </ContentStack>
      ) : null}

      {pageError ? (
        <ErrorAlert error={pageError} onRetry={() => void loadAll()} />
      ) : null}

      {status.needsMigration ? (
        <Alert variant="warning">
          <AlertDescription>{msg.migrationBanner}</AlertDescription>
        </Alert>
      ) : null}

      <StatGrid label="Weixin iLink Metrics">
        <StatCard label={msg.statOnline} value={stats.online} unit={msg.statUnitCount || undefined} />
        <StatCard label={msg.statConfigured} value={stats.configured} unit={msg.statUnitCount || undefined} />
        <StatCard label={msg.statPolling} value={stats.polling} unit={msg.statUnitCount || undefined} />
        <StatCard label={msg.statTraffic} value={stats.traffic} unit={msg.statUnitMsg || undefined} />
      </StatGrid>

      <Section title={msg.onboardingTitle} description={msg.onboardingDesc}>
        <Tabs value={tab} onValueChange={(next) => setTab(next === 'manual' ? 'manual' : 'qr')}>
          <TabsList>
            <TabsTrigger value="qr" className="console-touch">{msg.tabQrLogin}</TabsTrigger>
            <TabsTrigger value="manual" className="console-touch">{msg.tabManualToken}</TabsTrigger>
          </TabsList>

          <TabsContent value="qr">
            <Card>
              <CardContent className="pt-6">
                <ContentStack gap="stack">
                  {qrError || status.qr.error ? (
                    <Alert variant="destructive" role="alert">
                      <AlertDescription>{qrError ?? status.qr.error}</AlertDescription>
                    </Alert>
                  ) : null}

                  {qrNotice ? (
                    <Alert variant={status.qr.state === 'saved' ? 'success' : 'default'}>
                      <AlertDescription>{qrNotice}</AlertDescription>
                    </Alert>
                  ) : null}

                  {status.qr.state === 'waiting' || status.qr.state === 'scanned' ? (
                    <ContentStack gap="stack">
                      <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                        <ContentStack gap="tight">
                          <span className="text-base font-medium">
                            {status.qr.state === 'scanned' ? msg.qrScannedTitle : msg.qrWaitingTitle}
                          </span>
                          <span className="text-sm text-muted-foreground">
                            {status.qr.state === 'scanned' ? msg.qrScannedDesc : msg.qrWaitingDesc}
                          </span>
                        </ContentStack>
                        <ContentStack direction="row" gap="tight" align="center" wrap>
                          {status.qr.targetInstanceId ? (
                            <Badge variant="outline">
                              {msg.qrTargetRescanBadge.replace('{id}', status.qr.endpointId ?? status.qr.targetInstanceId)}
                            </Badge>
                          ) : null}
                          {status.qr.refreshCount > 0 ? (
                            <Badge variant="secondary">
                              {msg.qrAutoRefreshBadge.replace('{count}', String(status.qr.refreshCount))}
                            </Badge>
                          ) : null}
                          {qrRemainingSec !== undefined ? (
                            <Badge variant="outline">
                              {`${msg.qrExpiresPrefix} ${qrRemainingSec}${msg.qrSecondsSuffix}`}
                            </Badge>
                          ) : null}
                        </ContentStack>
                      </ContentStack>

                      {consoleQrSrc ? (
                        <MediaPreview src={consoleQrSrc} alt={msg.qrAlt} />
                      ) : null}

                      <ContentStack direction="row" gap="tight" align="center" wrap>
                        <Button
                          type="button"
                          variant="secondary"
                          loading={qrBusy}
                          disabled={qrBusy}
                          onClick={() => void handleRefreshQr()}
                        >
                          {msg.qrRefreshButton}
                        </Button>
                        {status.qr.url ? (
                          <Button asChild variant="secondary">
                            <a
                              href={status.qr.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="console-touch"
                            >
                              {msg.qrOpenLink}
                            </a>
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="destructive-outline"
                          disabled={qrBusy}
                          onClick={() => void handleCancelQr()}
                        >
                          {msg.qrCancelButton}
                        </Button>
                      </ContentStack>
                    </ContentStack>
                  ) : status.qr.state === 'needs_save' ? (
                    <ContentStack gap="stack">
                      <Alert variant="warning">
                        <AlertTitle>{msg.qrNeedsSaveTitle}</AlertTitle>
                        <AlertDescription>{msg.qrNeedsSaveDesc}</AlertDescription>
                      </Alert>
                      <ContentStack direction="row" gap="tight" wrap>
                        <Button
                          type="button"
                          variant="primary"
                          loading={qrBusy}
                          onClick={() => void handleCommitQr()}
                        >
                          {msg.qrCommitButton}
                        </Button>
                        <Button
                          type="button"
                          variant="destructive-outline"
                          disabled={qrBusy}
                          onClick={() => void handleCancelQr()}
                        >
                          {msg.qrCancelButton}
                        </Button>
                      </ContentStack>
                    </ContentStack>
                  ) : (
                    <ContentStack gap="stack">
                      {status.qr.state === 'saved' && status.qr.savedEndpointId ? (
                        <Alert variant="success">
                          <AlertDescription>
                            {msg.qrSavedBanner.replace('{endpoint}', status.qr.savedEndpointId)}
                          </AlertDescription>
                        </Alert>
                      ) : status.qr.state === 'expired' ? (
                        <Alert variant="warning">
                          <AlertDescription>{msg.qrExpiredBanner}</AlertDescription>
                        </Alert>
                      ) : null}

                      <span className="text-sm text-muted-foreground">{msg.qrIdleHint}</span>

                      <FormField label={msg.qrNewEndpointIdLabel} htmlFor="ilink-qr-new-id">
                        <Input
                          id="ilink-qr-new-id"
                          value={qrRequestedId}
                          onChange={(event) => setQrRequestedId(event.target.value)}
                          placeholder={msg.qrNewEndpointIdPlaceholder}
                          disabled={qrBusy}
                          autoComplete="off"
                        />
                      </FormField>

                      <ContentStack direction="row" gap="tight" wrap>
                        <Button
                          type="button"
                          variant="primary"
                          loading={qrBusy}
                          disabled={qrBusy || !status.canManage}
                          onClick={() => void handleStartQr()}
                        >
                          {qrBusy ? msg.qrStartingButton : msg.qrStartButton}
                        </Button>
                      </ContentStack>
                    </ContentStack>
                  )}
                </ContentStack>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="manual">
            <Card>
              <CardContent className="pt-6">
                <ContentStack gap="stack">
                  {manualSuccess ? (
                    <Alert variant="success">
                      <AlertDescription>{manualSuccess}</AlertDescription>
                    </Alert>
                  ) : null}
                  <WeixinAccountForm
                    mode="add"
                    values={manualValues}
                    onChange={setManualValues}
                    onSubmit={() => void handleManualSubmit()}
                    submitting={manualSubmitting}
                    error={manualError}
                    submitLabel={msg.manualSubmitAdd}
                    idPrefix="ilink-manual"
                  />
                </ContentStack>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </Section>

      {activeLoginFlows.length > 0 ? (
        <Section title={msg.loginFlowSectionTitle} description={msg.loginFlowSectionDesc}>
          <Grid min="20rem">
            {activeLoginFlows.map((flow) => {
              const challenge = activeChallengeOfFlow(flow);
              const challengeUrl = extractChallengeQrUrl(challenge);
              const challengePreview = challengeUrl ? resolveQrPreviewSrc(challengeUrl) : null;
              const items: TimelineItem[] = (flow.steps ?? []).map(step => ({
                id: step.id,
                title: step.title,
                description: step.detail,
                time: formatTimestamp(step.at),
                tone: step.status === 'failed' ? 'danger' : step.status === 'done' ? 'success' : 'primary',
              }));
              const flowBusy = flowBusyId === flow.id;

              return (
                <Card key={flow.id}>
                  <CardHeader>
                    <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                      <CardTitle>
                        <CodeText>{flow.endpointKey}</CodeText>
                      </CardTitle>
                      <Badge variant="secondary">{flow.state}</Badge>
                    </ContentStack>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="stack">
                      {challengePreview ? (
                        <MediaPreview src={challengePreview} alt={challenge?.title ?? msg.qrAlt} />
                      ) : null}
                      {items.length > 0 ? <Timeline items={items} /> : null}
                    </ContentStack>
                  </CardContent>
                  <CardFooter>
                    <ContentStack direction="row" gap="tight" wrap>
                      <Button
                        type="button"
                        variant="secondary"
                        loading={flowBusy}
                        disabled={flowBusy}
                        onClick={() => void handleFlowRefresh(flow)}
                      >
                        {msg.loginFlowRefresh}
                      </Button>
                      <Button
                        type="button"
                        variant="destructive-outline"
                        disabled={flowBusy}
                        onClick={() => void handleFlowCancel(flow)}
                      >
                        {msg.loginFlowCancel}
                      </Button>
                    </ContentStack>
                  </CardFooter>
                </Card>
              );
            })}
          </Grid>
        </Section>
      ) : null}

      <Section title={msg.accountsTitle} description={msg.accountsDesc}>
        {rowError ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{rowError}</AlertDescription>
          </Alert>
        ) : null}

        {accounts.length === 0 ? (
          <EmptyState
            illustration="bot"
            title={msg.accountsEmptyTitle}
            description={msg.accountsEmptyDesc}
            action={{
              label: msg.accountsEmptyAction,
              variant: 'soft',
              onSelect: () => setTab('qr'),
            }}
          />
        ) : (
          <Grid min="20rem">
            {accounts.map((account) => {
              const health = account.health;
              const effectivePrefix = health?.commandPrefix !== undefined
                ? health.commandPrefix
                : account.values.commandPrefix;
              const prefixText = effectivePrefix === undefined
                ? msg.prefixInherited
                : effectivePrefix === ''
                  ? msg.prefixDisabled
                  : effectivePrefix;
              const logLevel = health?.logLevel ?? account.values.logLevel ?? 'warn';
              const baseUrl = health?.baseUrl ?? account.values.baseUrl ?? 'https://ilinkai.weixin.qq.com';
              const botAgent = health?.botAgent ?? account.values.botAgent ?? 'clawbot';
              const statsText = account.summary?.messageStats
                ? `↑ ${account.summary.messageStats.sent} · ↓ ${account.summary.messageStats.received}`
                : '—';

              const kvItems: KeyValueItem[] = [
                { key: 'userId', label: msg.fieldUserId, value: <CodeText>{health?.ilinkUserId ?? '—'}</CodeText> },
                { key: 'polling', label: msg.fieldPollingHealth, value: pollingLabel(health?.pollingState, msg) },
                { key: 'lastPoll', label: msg.fieldLastPoll, value: formatTimestamp(health?.lastSuccessPollAt) },
                { key: 'failures', label: msg.fieldFailures, value: String(health?.consecutivePollFailures ?? 0) },
                { key: 'prefix', label: msg.fieldPrefix, value: <CodeText>{prefixText}</CodeText>, muted: effectivePrefix === undefined },
                { key: 'logLevel', label: msg.fieldLogLevel, value: <CodeText>{logLevel}</CodeText> },
                { key: 'agent', label: msg.fieldBotAgent, value: <CodeText>{botAgent}</CodeText> },
                { key: 'baseUrl', label: msg.fieldBaseUrl, value: <CodeText className="break-all">{baseUrl}</CodeText> },
                { key: 'stats', label: msg.fieldStats, value: statsText },
              ];

              const chatHref = buildScopeChatHref(account.id);
              const busy = Boolean(account.instanceId && rowBusyId === account.instanceId);
              const feedback = account.instanceId ? testFeedback[account.instanceId] : undefined;
              const lastErr = health?.lastPollError ?? account.summary?.lastError?.message;

              return (
                <Card key={account.instanceId ?? account.id}>
                  <CardHeader>
                    <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                      <CardTitle>
                        <CodeText>{account.id}</CodeText>
                      </CardTitle>
                      <ContentStack direction="row" gap="tight" align="center" wrap>
                        <StatusBadge
                          status={accountStatusKind(account)}
                          label={accountStatusLabel(account, msg)}
                        />
                        {health ? (
                          <Badge variant={health.pollingState === 'polling' ? 'secondary' : 'outline'}>
                            {pollingLabel(health.pollingState, msg)}
                          </Badge>
                        ) : null}
                      </ContentStack>
                    </ContentStack>
                  </CardHeader>

                  <CardContent>
                    <ContentStack gap="stack">
                      <KeyValueList items={kvItems} columns={2} />
                      {lastErr ? (
                        <Alert variant="destructive">
                          <AlertDescription>{lastErr}</AlertDescription>
                        </Alert>
                      ) : null}
                      {feedback ? (
                        <Alert variant={feedback.ok ? 'success' : 'destructive'}>
                          <AlertDescription>{feedback.message}</AlertDescription>
                        </Alert>
                      ) : null}
                    </ContentStack>
                  </CardContent>

                  <CardFooter>
                    <ContentStack direction="row" gap="tight" wrap>
                      {account.instanceId && status.canManage ? (
                        <Button
                          type="button"
                          variant="secondary"
                          loading={busy}
                          disabled={busy}
                          onClick={() => void handleToggleAccount(account)}
                        >
                          {account.desiredEnabled ? msg.actionStop : msg.actionStart}
                        </Button>
                      ) : null}
                      {account.instanceId && status.canManage ? (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={busy || qrBusy}
                          onClick={() => void handleStartQr(account.instanceId)}
                        >
                          {msg.actionRescan}
                        </Button>
                      ) : null}
                      {account.instanceId ? (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => void handleTestAccount(account)}
                        >
                          {msg.actionTest}
                        </Button>
                      ) : null}
                      {account.instanceId && status.canUpdate ? (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => openEditDialog(account, 'edit')}
                        >
                          {msg.actionEdit}
                        </Button>
                      ) : null}
                      {account.instanceId && status.canReplace ? (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => openEditDialog(account, 'replace')}
                        >
                          {msg.actionReplace}
                        </Button>
                      ) : null}
                      <Button asChild variant="secondary">
                        <a
                          href={chatHref}
                          onClick={(event) => handleScopeLinkClick(chatHref, event)}
                          className="console-touch"
                        >
                          {msg.actionOpenChat}
                        </a>
                      </Button>
                      {account.instanceId && status.canRemove && status.canManage ? (
                        <Button
                          type="button"
                          variant="destructive-outline"
                          disabled={busy}
                          onClick={() => setDeleteTarget(account)}
                        >
                          {msg.actionDelete}
                        </Button>
                      ) : null}
                    </ContentStack>
                  </CardFooter>
                </Card>
              );
            })}
          </Grid>
        )}
      </Section>

      <Dialog open={Boolean(editTarget)} onOpenChange={(open) => { if (!open && !editSubmitting) setEditTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editTarget?.dialogMode === 'replace' ? msg.dialogReplaceTitle : msg.dialogEditTitle}
            </DialogTitle>
            <DialogDescription>
              {editTarget?.dialogMode === 'replace' ? msg.dialogReplaceDesc : msg.dialogEditDesc}
            </DialogDescription>
          </DialogHeader>
          {editTarget ? (
            <WeixinAccountForm
              mode={editTarget.dialogMode}
              values={editValues}
              onChange={setEditValues}
              onSubmit={handleEditSubmit}
              onCancel={() => setEditTarget(null)}
              submitting={editSubmitting}
              error={editError}
              originalId={editTarget.account.id}
              originalBaseUrl={editTarget.account.health?.baseUrl ?? editTarget.account.values.baseUrl}
              tokenConfigured={Boolean(editTarget.account.values.botToken)}
              submitLabel={editTarget.dialogMode === 'replace' ? msg.dialogSaveReplace : msg.dialogSaveUpdate}
              replaceLabel={msg.dialogSaveReplace}
              idPrefix="ilink-edit"
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        title={msg.deleteTitle}
        description={msg.deleteDesc.replace('{id}', deleteTarget?.id ?? '')}
        confirmLabel={msg.deleteConfirm}
        cancelLabel={msg.dialogCancel}
        variant="destructive"
        onConfirm={handleConfirmDelete}
      />
    </ContentStack>
  );
}
