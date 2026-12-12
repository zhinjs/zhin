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
  Grid,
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
  usePageChrome,
  type KeyValueItem,
  type StatusKind,
} from '@zhin.js/console-ui';
import { PluginRpcError, resolvePluginId, useLocale } from '@zhin.js/client';
import { QQ_WORKBENCH_MESSAGES } from './messages.js';
import { QqAccountForm, validateQqForm } from './QqAccountForm.js';
import { resolveQrPreviewSrc } from './qr-code.js';
import {
  buildSavePayload,
  buildWebhookPreviewUrl,
  callConsoleRpc,
  callPluginRpc,
  emptyQqFormValues,
  formValuesFromAccount,
  mergeQqAccounts,
  normalizeEndpointSummaries,
  normalizeQqProfiles,
  normalizeQqStatus,
  testQqEndpoint,
} from './rpc.js';
import type {
  QqEndpointFormValues,
  QqEndpointProfile,
  QqMergedAccount,
  QqNormalizedStatus,
  QqTestFeedback,
} from './types.js';

const ESTIMATED_BIND_TTL_SEC = 180;

function formatError(error: unknown): string {
  if (error instanceof PluginRpcError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

function accountStatusKind(account: QqMergedAccount): StatusKind {
  if (account.summary?.connected) return 'online';
  if (account.summary?.lastError || account.summary?.startFailure) return 'error';
  if (account.desiredEnabled && account.started) return 'connecting';
  if (account.desiredEnabled) return 'connecting';
  return 'offline';
}

function accountStatusLabel(
  account: QqMergedAccount,
  msg: typeof QQ_WORKBENCH_MESSAGES['zh-CN'] | typeof QQ_WORKBENCH_MESSAGES['en'],
): string {
  if (account.summary?.connected) return msg.statusOnline;
  if (account.summary?.lastError || account.summary?.startFailure) return msg.statusFailed;
  if (account.summary?.nextRetryAt) return msg.statusRetrying;
  if (account.desiredEnabled) return msg.statusStarting;
  return msg.statusStopped;
}

function modeLabel(
  mode: string,
  msg: typeof QQ_WORKBENCH_MESSAGES['zh-CN'] | typeof QQ_WORKBENCH_MESSAGES['en'],
): string {
  if (mode === 'webhook') return msg.modeWebhook;
  if (mode === 'middleware') return msg.modeMiddleware;
  return msg.modeWebsocket;
}

function buildScopeChatHref(endpointId: string): string {
  return `/scope/qq/${encodeURIComponent(endpointId)}`;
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

export function QqWorkbench() {
  const { locale } = useLocale(QQ_WORKBENCH_MESSAGES);
  const msg = QQ_WORKBENCH_MESSAGES[locale];

  const [pluginId, setPluginId] = useState<string>('qq');
  const [status, setStatus] = useState<QqNormalizedStatus>(() => normalizeQqStatus({}));
  const [profiles, setProfiles] = useState<Readonly<Record<string, QqEndpointProfile>>>({});
  const [summaries, setSummaries] = useState<ReturnType<typeof normalizeEndpointSummaries>>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | undefined>(undefined);
  const [pageError, setPageError] = useState<string | null>(null);

  const [track, setTrack] = useState<'qr' | 'manual'>('qr');
  const [bindBusy, setBindBusy] = useState<boolean>(false);
  const [bindError, setBindError] = useState<string | null>(null);
  const [bindNotice, setBindNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [manualValues, setManualValues] = useState<QqEndpointFormValues>(() => emptyQqFormValues());
  const [manualSubmitting, setManualSubmitting] = useState<boolean>(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualSuccess, setManualSuccess] = useState<string | null>(null);

  const [editTarget, setEditTarget] = useState<{
    readonly account: QqMergedAccount;
    readonly dialogMode: 'edit' | 'replace';
  } | null>(null);
  const [editValues, setEditValues] = useState<QqEndpointFormValues>(() => emptyQqFormValues());
  const [editSubmitting, setEditSubmitting] = useState<boolean>(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<QqMergedAccount | null>(null);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<Readonly<Record<string, QqTestFeedback>>>({});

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
      const resolvedId = (await resolvePluginId({ adapter: 'qq' }).catch(() => undefined)) || 'qq';
      const [rawStatus, rawProfiles, rawEndpoints] = await Promise.all([
        callPluginRpc<unknown>(resolvedId, 'status'),
        callPluginRpc<unknown>(resolvedId, 'qq-endpoint-profiles').catch(() => null),
        callConsoleRpc<unknown>('endpoint.list').catch(() => null),
      ]);
      if (!mountedRef.current) return;
      setPluginId(resolvedId);
      setStatus(normalizeQqStatus(rawStatus));
      if (rawProfiles) setProfiles(normalizeQqProfiles(rawProfiles));
      if (rawEndpoints) setSummaries(normalizeEndpointSummaries(rawEndpoints));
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

  const isBindActive = status.bind.state === 'binding'
    || status.bind.state === 'waiting'
    || status.bind.state === 'scanned';

  useEffect(() => {
    if (!isBindActive) return;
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
  }, [isBindActive, loadAll]);

  const accounts = useMemo(
    () => mergeQqAccounts(status, profiles, summaries),
    [status, profiles, summaries],
  );

  const stats = useMemo(() => {
    let online = 0;
    let inbound = 0;
    let outbound = 0;
    for (const acc of accounts) {
      if (acc.summary?.connected) online += 1;
      if (acc.summary?.messageStats) {
        inbound += acc.summary.messageStats.received;
        outbound += acc.summary.messageStats.sent;
      }
    }
    return {
      online,
      configured: accounts.length,
      inbound,
      outbound,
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

  const handleStartQrBind = async () => {
    const cas = casSnapshot();
    setBindError(null);
    setBindNotice(null);
    if (!cas || !status.canManage) {
      setBindError(msg.qrUnavailableHint);
      return;
    }
    setBindBusy(true);
    try {
      const res = await callPluginRpc<{ message?: string }>(pluginId, 'qq-bind-start', {
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
      });
      if (res?.message) setBindNotice(res.message);
      await loadAll({ silent: true });
    } catch (error) {
      setBindError(formatError(error));
    } finally {
      if (mountedRef.current) setBindBusy(false);
    }
  };

  const handleChooseBindKind = async (kind: 'public' | 'private') => {
    const cas = casSnapshot();
    setBindError(null);
    setBindNotice(null);
    if (!cas || !status.canManage) {
      setBindError(msg.qrUnavailableHint);
      return;
    }
    setBindBusy(true);
    try {
      const res = await callPluginRpc<{ message?: string }>(pluginId, 'qq-bind-kind', {
        value: kind,
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
      });
      setBindNotice(res?.message ?? msg.qrSavedBanner);
      await loadAll({ silent: true });
    } catch (error) {
      setBindError(formatError(error));
    } finally {
      if (mountedRef.current) setBindBusy(false);
    }
  };

  const handleCancelBind = async () => {
    setBindError(null);
    setBindNotice(null);
    setBindBusy(true);
    try {
      const res = await callPluginRpc<{ message?: string }>(pluginId, 'qq-bind-cancel', {});
      setBindNotice(res?.message ?? msg.qrCancelledBanner);
      await loadAll({ silent: true });
    } catch (error) {
      setBindError(formatError(error));
    } finally {
      if (mountedRef.current) setBindBusy(false);
    }
  };

  const handleManualSubmit = async () => {
    setManualError(null);
    setManualSuccess(null);
    const invalid = validateQqForm(manualValues, 'add', msg);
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
      const payload = buildSavePayload('add', manualValues, cas);
      const res = await callPluginRpc<{ message?: string }>(pluginId, 'qq-endpoint-save', payload);
      setManualSuccess(res?.message ?? `已保存 ${manualValues.id.trim()}`);
      setManualValues(emptyQqFormValues());
      await loadAll({ silent: true });
    } catch (error) {
      setManualError(formatError(error));
    } finally {
      if (mountedRef.current) setManualSubmitting(false);
    }
  };

  const openEditDialog = (account: QqMergedAccount, dialogMode: 'edit' | 'replace') => {
    setEditTarget({ account, dialogMode });
    setEditValues(formValuesFromAccount(account));
    setEditError(null);
  };

  const handleEditSubmit = async (effectiveMode: 'add' | 'update' | 'replace') => {
    if (!editTarget) return;
    setEditError(null);
    const checkMode = effectiveMode === 'replace' ? 'replace' : 'edit';
    const invalid = validateQqForm(editValues, checkMode, msg);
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
      const payload = buildSavePayload(
        effectiveMode === 'add' ? 'update' : effectiveMode,
        editValues,
        cas,
        editTarget.account.instanceId,
      );
      await callPluginRpc<unknown>(pluginId, 'qq-endpoint-save', payload);
      setEditTarget(null);
      await loadAll({ silent: true });
    } catch (error) {
      setEditError(formatError(error));
    } finally {
      if (mountedRef.current) setEditSubmitting(false);
    }
  };

  const handleToggleAccount = async (account: QqMergedAccount) => {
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

  const handleTestAccount = async (account: QqMergedAccount) => {
    if (!account.instanceId) return;
    setRowError(null);
    setRowBusyId(account.instanceId);
    try {
      const res = await testQqEndpoint(pluginId, account.instanceId);
      const ok = Boolean(res?.reachable && res?.connected);
      const latency = typeof res?.latencyMs === 'number' ? ` (${res.latencyMs}ms)` : '';
      const message = res?.message
        ? `${res.message}${latency}`
        : `${ok ? msg.testPassed : msg.testFailed}${latency}`;
      setTestFeedback(prev => ({
        ...prev,
        [account.instanceId!]: {
          instanceId: account.instanceId!,
          ok,
          ...(typeof res?.latencyMs === 'number' ? { latencyMs: res.latencyMs } : {}),
          message,
        },
      }));
    } catch (error) {
      setTestFeedback(prev => ({
        ...prev,
        [account.instanceId!]: {
          instanceId: account.instanceId!,
          ok: false,
          message: formatError(error),
        },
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

  const qrPreviewSrc = status.bind.scanUrl ? resolveQrPreviewSrc(status.bind.scanUrl) : null;
  const elapsedSec = status.bind.startedAt
    ? Math.max(0, Math.floor((nowMs - status.bind.startedAt) / 1000))
    : 0;
  const remainingSec = Math.max(0, ESTIMATED_BIND_TTL_SEC - elapsedSec);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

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

      <StatGrid label="QQ Official Bot Stats">
        <StatCard
          label={msg.statOnline}
          value={stats.online}
          unit={msg.statUnitCount || undefined}
        />
        <StatCard
          label={msg.statConfigured}
          value={stats.configured}
          unit={msg.statUnitCount || undefined}
        />
        <StatCard
          label={msg.statInbound}
          value={stats.inbound}
          unit={msg.statUnitMsg}
        />
        <StatCard
          label={msg.statOutbound}
          value={stats.outbound}
          unit={msg.statUnitMsg}
        />
      </StatGrid>

      <Section title={msg.onboardingTitle} description={msg.onboardingDesc}>
        <Tabs value={track} onValueChange={(next) => setTrack(next === 'manual' ? 'manual' : 'qr')}>
          <TabsList>
            <TabsTrigger value="qr" className="console-touch">{msg.tabQrBind}</TabsTrigger>
            <TabsTrigger value="manual" className="console-touch">{msg.tabManual}</TabsTrigger>
          </TabsList>

          <TabsContent value="qr">
            <Card>
              <CardContent className="pt-6">
                <ContentStack gap="stack">
                  {bindError || status.bind.error ? (
                    <Alert variant="destructive" role="alert">
                      <AlertDescription>{bindError ?? status.bind.error}</AlertDescription>
                    </Alert>
                  ) : null}

                  {bindNotice ? (
                    <Alert variant={status.bind.state === 'saved' ? 'success' : 'default'}>
                      <AlertDescription>{bindNotice}</AlertDescription>
                    </Alert>
                  ) : null}

                  {status.bind.state === 'waiting' || status.bind.state === 'binding' ? (
                    <ContentStack gap="stack">
                      <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                        <ContentStack gap="tight">
                          <span className="text-base font-medium">{msg.qrWaitingTitle}</span>
                          <span className="text-sm text-muted-foreground">{msg.qrWaitingDesc}</span>
                        </ContentStack>
                        {status.bind.startedAt ? (
                          <Badge variant="outline">
                            {`${msg.qrElapsedPrefix} ${elapsedSec}${msg.qrSecondsSuffix} / ~${remainingSec}${msg.qrSecondsSuffix}`}
                          </Badge>
                        ) : null}
                      </ContentStack>

                      {qrPreviewSrc ? (
                        <MediaPreview src={qrPreviewSrc} alt={msg.qrAlt} />
                      ) : null}

                      <ContentStack direction="row" gap="tight" align="center" wrap>
                        {status.bind.scanUrl ? (
                          <Button asChild variant="secondary">
                            <a
                              href={status.bind.scanUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="console-touch"
                            >
                              {msg.qrOpenInApp}
                            </a>
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="destructive-outline"
                          loading={bindBusy}
                          onClick={() => void handleCancelBind()}
                        >
                          {msg.qrCancelButton}
                        </Button>
                      </ContentStack>
                    </ContentStack>
                  ) : status.bind.state === 'scanned' ? (
                    <ContentStack gap="stack">
                      <Alert variant="success">
                        <AlertTitle>{msg.qrScannedTitle}</AlertTitle>
                        <AlertDescription>
                          {msg.qrScannedDesc.replace('{endpoint}', status.bind.endpointId ?? 'qq-bot')}
                        </AlertDescription>
                      </Alert>
                      <Grid min="14rem">
                        <Card>
                          <CardHeader>
                            <CardTitle>{locale === 'en' ? 'Public Bot' : '公域机器人'}</CardTitle>
                          </CardHeader>
                          <CardContent>
                            <span className="text-sm text-muted-foreground">{msg.qrPublicHint}</span>
                          </CardContent>
                          <CardFooter>
                            <Button
                              type="button"
                              variant="primary"
                              loading={bindBusy}
                              onClick={() => void handleChooseBindKind('public')}
                            >
                              {msg.qrChoosePublic}
                            </Button>
                          </CardFooter>
                        </Card>
                        <Card>
                          <CardHeader>
                            <CardTitle>{locale === 'en' ? 'Private Bot' : '私域机器人'}</CardTitle>
                          </CardHeader>
                          <CardContent>
                            <span className="text-sm text-muted-foreground">{msg.qrPrivateHint}</span>
                          </CardContent>
                          <CardFooter>
                            <Button
                              type="button"
                              variant="secondary"
                              loading={bindBusy}
                              onClick={() => void handleChooseBindKind('private')}
                            >
                              {msg.qrChoosePrivate}
                            </Button>
                          </CardFooter>
                        </Card>
                      </Grid>
                      <ContentStack direction="row" justify="end">
                        <Button
                          type="button"
                          variant="destructive-outline"
                          disabled={bindBusy}
                          onClick={() => void handleCancelBind()}
                        >
                          {msg.qrCancelButton}
                        </Button>
                      </ContentStack>
                    </ContentStack>
                  ) : (
                    <ContentStack gap="stack">
                      {status.bind.state === 'expired' ? (
                        <Alert variant="warning">
                          <AlertDescription>{msg.qrExpiredBanner}</AlertDescription>
                        </Alert>
                      ) : status.bind.state === 'cancelled' ? (
                        <Alert>
                          <AlertDescription>{msg.qrCancelledBanner}</AlertDescription>
                        </Alert>
                      ) : null}

                      <span className="text-sm text-muted-foreground">{msg.qrIdleHint}</span>
                      <ContentStack direction="row" gap="tight" wrap>
                        <Button
                          type="button"
                          variant="primary"
                          loading={bindBusy}
                          disabled={bindBusy || !status.canManage}
                          onClick={() => void handleStartQrBind()}
                        >
                          {bindBusy ? msg.qrStartingButton : msg.qrStartButton}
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
                  <QqAccountForm
                    mode="add"
                    values={manualValues}
                    onChange={setManualValues}
                    onSubmit={() => void handleManualSubmit()}
                    submitting={manualSubmitting}
                    error={manualError}
                    submitLabel={msg.manualSubmitAdd}
                    idPrefix="qq-manual"
                  />
                </ContentStack>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </Section>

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
              onSelect: () => setTrack('manual'),
            }}
          />
        ) : (
          <Grid min="20rem">
            {accounts.map((account) => {
              const profile = account.profile;
              const mode = profile?.mode ?? account.values.mode ?? 'websocket';
              const botKind = profile?.botKind ?? (account.values.botKind === 'private' ? 'private' : 'public');
              const sandbox = profile?.sandbox ?? (account.values.sandbox === 'true');
              const appid = profile?.appid ?? account.values.appid ?? '—';
              const logLevel = profile?.logLevel ?? account.values.logLevel ?? 'off';
              const webhookPath = profile?.webhookPath ?? account.values.webhookPath ?? '/qq/webhook';
              const intentsCount = profile?.intents?.length ?? (botKind === 'private' ? 7 : 7);

              const effectivePrefix = profile?.commandPrefix !== undefined
                ? profile.commandPrefix
                : account.values.commandPrefix;
              const prefixText = effectivePrefix === undefined
                ? msg.prefixInherited
                : effectivePrefix === ''
                  ? msg.prefixDisabled
                  : effectivePrefix;

              const statsText = account.summary?.messageStats
                ? `↑ ${account.summary.messageStats.sent} · ↓ ${account.summary.messageStats.received}`
                : '—';

              const kvItems: KeyValueItem[] = [
                { key: 'appid', label: msg.fieldAppId, value: <CodeText>{appid}</CodeText> },
                { key: 'mode', label: msg.fieldMode, value: modeLabel(mode, msg) },
                { key: 'kind', label: msg.fieldKind, value: botKind === 'private' ? 'private (私域)' : 'public (公域)' },
                { key: 'prefix', label: msg.fieldPrefix, value: <CodeText>{prefixText}</CodeText>, muted: effectivePrefix === undefined },
                { key: 'logLevel', label: msg.fieldLogLevel, value: <CodeText>{logLevel}</CodeText> },
                { key: 'intents', label: msg.fieldIntentsCount, value: String(intentsCount) },
                { key: 'stats', label: msg.fieldStats, value: statsText },
              ];
              if (mode === 'webhook' || mode === 'middleware') {
                kvItems.push({
                  key: 'webhook',
                  label: msg.fieldWebhookPreview,
                  value: <CodeText className="break-all">{buildWebhookPreviewUrl(origin, webhookPath)}</CodeText>,
                });
              }

              const chatHref = buildScopeChatHref(account.id);
              const busy = Boolean(account.instanceId && rowBusyId === account.instanceId);
              const feedback = account.instanceId ? testFeedback[account.instanceId] : undefined;
              const lastErr = account.summary?.lastError?.message;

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
                        {sandbox ? <Badge variant="outline">{msg.sandboxBadge}</Badge> : null}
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
            <QqAccountForm
              mode={editTarget.dialogMode}
              values={editValues}
              onChange={setEditValues}
              onSubmit={handleEditSubmit}
              onCancel={() => setEditTarget(null)}
              submitting={editSubmitting}
              error={editError}
              originalId={editTarget.account.id}
              originalAppid={editTarget.account.profile?.appid ?? editTarget.account.values.appid}
              secretConfigured={Boolean(editTarget.account.values.secret)}
              submitLabel={editTarget.dialogMode === 'replace' ? msg.dialogSaveReplace : msg.dialogSaveUpdate}
              replaceLabel={msg.dialogSaveReplace}
              idPrefix="qq-edit"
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
