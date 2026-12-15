import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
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
  ConfirmDialog,
  ContentStack,
  EmptyState,
  ErrorAlert,
  Grid,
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
  type ConsoleStatus,
  type KeyValueItem,
  type PipelineStep,
  type PipelineStepStatus,
  type WorkbenchHeroMetric,
  type WorkbenchHeroStatus,
  type WorkbenchStatusTone,
} from '@zhin.js/console-ui';
import { useLocale } from '@zhin.js/client';
import {
  ActivityIcon,
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  LockIcon,
  MessageSquareIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshIcon,
  ShieldCheckIcon,
  SparklesIcon,
  SquareIcon,
  TrashIcon,
  WebhookIcon,
  WechatIcon,
} from './icons.js';
import { WECHAT_MP_WORKBENCH_MESSAGES } from './messages.js';
import {
  buildWebhookCallbackUrl,
  buildWechatMpSaveValues,
  callConsoleRpc,
  callPluginRpc,
  ConsoleRpcError,
  copyText,
  describeWechatMpError,
  emptyWechatMpFormValues,
  formValuesFromWechatMpAccount,
  generateEncodingAESKey,
  generateVerificationToken,
  importWechatMpEndpoint,
  mergeWechatMpAccounts,
  normalizeEndpointSummaries,
  normalizeWechatMpDrift,
  normalizeWechatMpStatus,
  normalizeWechatMpWorkbench,
  resolveWechatMpPluginId,
  testWechatMpEndpoint,
  writebackWechatMpEndpoints,
} from './rpc.js';
import type {
  AdapterConsoleStatusResponse,
  AdapterDriftReport,
  AdapterMutationResult,
  ConsoleEndpointSummary,
  WechatMpAccountFormValues,
  WechatMpDriftStatus,
  WechatMpEncryptMode,
  WechatMpMergedAccount,
  WechatMpNormalizedStatus,
  WechatMpNormalizedWorkbench,
  WechatMpReplyMode,
  WechatMpTestFeedback,
  WechatMpWorkbenchResponse,
} from './types.js';
import { validateWechatMpForm, WechatMpAccountForm } from './WechatMpAccountForm.js';

export interface WechatMpWorkbenchProps {
  readonly refreshKey?: string | number;
  readonly initialStatus?: Partial<AdapterConsoleStatusResponse> | null;
  readonly initialWorkbench?: Partial<WechatMpWorkbenchResponse> | null;
  readonly initialEndpoints?: unknown;
  readonly initialDrift?: Partial<AdapterDriftReport> | null;
  readonly initialTestFeedback?: Readonly<Record<string, WechatMpTestFeedback>>;
  readonly pluginIdOverride?: string;
  readonly localeOverride?: 'zh-CN' | 'en';
}

type WechatMpMessages = typeof WECHAT_MP_WORKBENCH_MESSAGES['zh-CN'] | typeof WECHAT_MP_WORKBENCH_MESSAGES['en'];

function accountKey(account: Pick<WechatMpMergedAccount, 'id' | 'instanceId'>): string {
  return account.instanceId ?? account.id;
}

function accountConsoleStatus(account: WechatMpMergedAccount): ConsoleStatus {
  if (account.startFailure || account.summary?.lastError || account.summary?.startFailure) return 'danger';
  if (account.summary?.connected || (account.started && account.open)) return 'ok';
  if (account.started || account.desiredEnabled) return 'progress';
  return 'neutral';
}

function railStatusTone(account: WechatMpMergedAccount): WorkbenchStatusTone {
  if (account.startFailure || account.summary?.lastError || account.summary?.startFailure) return 'danger';
  if (account.summary?.connected || (account.started && account.open)) return 'online';
  if (account.started || account.desiredEnabled) return 'warning';
  return 'idle';
}

function railStatusPulse(account: WechatMpMergedAccount): boolean {
  return Boolean(account.summary?.connected || (account.started && account.open) || account.desiredEnabled);
}

function accountStatusLabel(account: WechatMpMergedAccount, msg: WechatMpMessages): string {
  if (account.startFailure || account.summary?.lastError || account.summary?.startFailure) return msg.statusFailed;
  if (account.summary?.connected || (account.started && account.open)) return msg.statusOnline;
  if (account.summary?.nextRetryAt || account.startPhase === 'retrying') return msg.statusRetrying;
  if (account.started || account.desiredEnabled) return msg.statusStarting;
  return msg.statusStopped;
}

function encryptModeLabel(mode: WechatMpEncryptMode, msg: WechatMpMessages): string {
  if (mode === 'secure') return msg.encryptSecure;
  if (mode === 'compatible') return msg.encryptCompatible;
  return msg.encryptPlain;
}

function encryptModeShortBadge(mode: WechatMpEncryptMode, msg: WechatMpMessages): string {
  if (mode === 'secure') return msg.modeShortSecure;
  if (mode === 'compatible') return msg.modeShortCompatible;
  return msg.modeShortPlain;
}

function replyModeLabel(mode: WechatMpReplyMode, msg: WechatMpMessages): string {
  return mode === 'customer_service' ? msg.replyCustomerService : msg.replyPassive;
}

function buildScopeChatHref(endpointId: string): string {
  return `/scope/wechat-mp/${encodeURIComponent(endpointId)}`;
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

function isMigrationConflict(error: unknown): boolean {
  return error instanceof ConsoleRpcError
    && error.code === 'conflict'
    && error.message.includes('迁移');
}

export function WechatMpWorkbench({
  refreshKey,
  initialStatus,
  initialWorkbench,
  initialEndpoints,
  initialDrift,
  initialTestFeedback,
  pluginIdOverride,
  localeOverride,
}: WechatMpWorkbenchProps = {}) {
  const { locale: detectedLocale } = useLocale();
  const locale = localeOverride ?? detectedLocale;
  const msg = WECHAT_MP_WORKBENCH_MESSAGES[locale];

  const hasInitialSnapshot = initialStatus !== undefined
    || initialWorkbench !== undefined
    || initialEndpoints !== undefined
    || initialDrift !== undefined;

  const [pluginId, setPluginId] = useState<string>(pluginIdOverride || 'wechat-mp');
  const [status, setStatus] = useState<WechatMpNormalizedStatus>(() => normalizeWechatMpStatus(initialStatus ?? {}));
  const [workbench, setWorkbench] = useState<WechatMpNormalizedWorkbench>(() =>
    normalizeWechatMpWorkbench(initialWorkbench ?? {}),
  );
  const [summaries, setSummaries] = useState<readonly ConsoleEndpointSummary[]>(() =>
    normalizeEndpointSummaries(initialEndpoints ?? {}),
  );
  const [drift, setDrift] = useState<WechatMpDriftStatus>(() => normalizeWechatMpDrift(initialDrift ?? {}));
  const [loading, setLoading] = useState<boolean>(!hasInitialSnapshot);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [stageTab, setStageTab] = useState<'runtime' | 'guide'>('runtime');
  const [copiedTarget, setCopiedTarget] = useState<string | null>(null);

  const [generatedToken, setGeneratedToken] = useState<string>('');
  const [generatedAesKey, setGeneratedAesKey] = useState<string>('');

  const [drawerState, setDrawerState] = useState<{
    readonly mode: 'add' | 'edit' | 'replace';
    readonly account?: WechatMpMergedAccount;
  } | null>(null);
  const [drawerValues, setDrawerValues] = useState<WechatMpAccountFormValues>(() => emptyWechatMpFormValues());
  const [drawerSubmitting, setDrawerSubmitting] = useState<boolean>(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<WechatMpMergedAccount | null>(null);
  const [migrationPrompt, setMigrationPrompt] = useState<{
    readonly run: () => Promise<void>;
  } | null>(null);

  const [rowBusyKey, setRowBusyKey] = useState<string | null>(null);
  const [probeBusyKey, setProbeBusyKey] = useState<string | null>(null);
  const [driftBusy, setDriftBusy] = useState<boolean>(false);
  const [testFeedback, setTestFeedback] = useState<Readonly<Record<string, WechatMpTestFeedback>>>(
    () => initialTestFeedback ?? {},
  );

  const mountedRef = useRef(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const loadAll = useCallback(async (opts?: { readonly silent?: boolean }) => {
    if (!opts?.silent) setRefreshing(true);
    try {
      const resolvedId = pluginIdOverride
        || (await resolveWechatMpPluginId().catch(() => 'wechat-mp'))
        || 'wechat-mp';
      const [rawStatus, rawWorkbench, rawEndpoints, rawDrift] = await Promise.all([
        callPluginRpc<unknown>(resolvedId, 'status'),
        callPluginRpc<unknown>(resolvedId, 'workbench').catch(() => null),
        callConsoleRpc<unknown>('endpoint.list').catch(() => null),
        callPluginRpc<unknown>(resolvedId, 'endpoint-drift').catch(() => null),
      ]);
      if (!mountedRef.current) return;
      setPluginId(resolvedId);
      setStatus(normalizeWechatMpStatus(rawStatus));
      if (rawWorkbench) setWorkbench(normalizeWechatMpWorkbench(rawWorkbench));
      if (rawEndpoints) setSummaries(normalizeEndpointSummaries(rawEndpoints));
      if (rawDrift) setDrift(normalizeWechatMpDrift(rawDrift));
      setPageError(null);
    } catch (error) {
      if (!mountedRef.current) return;
      setPageError(describeWechatMpError(error, locale, msg.loadingLabel));
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [locale, msg.loadingLabel, pluginIdOverride]);

  useEffect(() => {
    if (hasInitialSnapshot) return;
    void loadAll();
  }, [hasInitialSnapshot, loadAll]);

  const seenRefreshKey = useRef(refreshKey);
  useEffect(() => {
    if (Object.is(seenRefreshKey.current, refreshKey)) return;
    seenRefreshKey.current = refreshKey;
    void loadAll();
  }, [refreshKey, loadAll]);

  const accounts = useMemo(
    () => mergeWechatMpAccounts(status, workbench, summaries),
    [status, workbench, summaries],
  );

  const selectedAccount = useMemo(() => {
    if (accounts.length === 0) return undefined;
    if (selectedKey) {
      const matched = accounts.find((acc) => accountKey(acc) === selectedKey || acc.id === selectedKey);
      if (matched) return matched;
    }
    return accounts[0];
  }, [accounts, selectedKey]);

  const stats = useMemo(() => {
    let active = 0;
    let encrypted = 0;
    let tokenReady = 0;
    let failed = 0;
    let starting = 0;
    for (const acc of accounts) {
      if (acc.startFailure || acc.summary?.lastError || acc.summary?.startFailure) failed += 1;
      else if (acc.summary?.connected || (acc.started && acc.open)) active += 1;
      else if (acc.started || acc.desiredEnabled) starting += 1;
      if (acc.encryptMode !== 'plain') encrypted += 1;
      if (acc.tokenActive) tokenReady += 1;
    }
    return { active, encrypted, tokenReady, failed, starting };
  }, [accounts]);

  const casSnapshot = useCallback((): { readonly generation: number; readonly revision: number | null } | null => {
    if (status.generation === undefined) return null;
    return { generation: status.generation, revision: status.revision };
  }, [status.generation, status.revision]);

  const handleCopyValue = useCallback(async (target: string, text: string) => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedTarget(target);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedTarget(null);
      }, 1800);
    }
  }, []);

  const promptMigrationConfirm = useCallback((runAction: () => Promise<void>) => {
    setMigrationPrompt({ run: runAction });
  }, []);

  const openAddDrawer = () => {
    setDrawerValues(emptyWechatMpFormValues(workbench.defaults));
    setDrawerError(null);
    setDrawerState({ mode: 'add' });
  };

  const openEditDrawer = (account: WechatMpMergedAccount, mode: 'edit' | 'replace') => {
    setDrawerValues(formValuesFromWechatMpAccount(account));
    setDrawerError(null);
    setDrawerState({ mode, account });
  };

  const handleDrawerSubmit = async (effectiveOp: 'add' | 'update' | 'replace') => {
    if (!drawerState) return;
    setDrawerError(null);
    setActionNotice(null);
    const invalid = validateWechatMpForm(drawerValues, effectiveOp, msg, workbench.defaults);
    if (invalid) {
      setDrawerError(invalid);
      return;
    }
    const cas = casSnapshot();
    const targetInstanceId = drawerState.account?.instanceId;
    if (!cas || !status.canManage || (effectiveOp !== 'add' && !targetInstanceId)) {
      setDrawerError(msg.unavailableHint);
      return;
    }

    const values = buildWechatMpSaveValues(drawerValues, workbench.defaults);
    const targetId = drawerValues.id.trim();
    const wasRunning = Boolean(
      drawerState.account?.desiredEnabled
      || drawerState.account?.started
      || drawerState.account?.open
      || drawerState.account?.summary?.connected,
    );

    const resolveCreatedEndpoint = (mutationRes: AdapterMutationResult) =>
      mutationRes.runtime?.endpoints?.find(
        (ep) => (ep.endpointId ?? ep.id) === targetId && !ep.removed && !ep.retiring,
      );

    const execute = async (confirmMigration: boolean) => {
      setDrawerSubmitting(true);
      try {
        let res: AdapterMutationResult;
        if (effectiveOp === 'add') {
          res = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-add', {
            id: targetId,
            expectedGeneration: cas.generation,
            expectedRevision: cas.revision,
            ...(confirmMigration ? { confirmMigration: true } : {}),
            values,
          });
          if (drawerValues.startAfterAdd) {
            const created = resolveCreatedEndpoint(res);
            const startInstanceId = created?.instanceId ?? res.instanceId;
            if (!created?.desiredEnabled) {
              await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-start', {
                id: created?.endpointId ?? res.endpointId ?? targetId,
                ...(startInstanceId ? { instanceId: startInstanceId } : {}),
                expectedGeneration: res.runtime.generation,
                expectedRevision: res.runtime.revision,
              });
            }
          }
        } else if (effectiveOp === 'replace') {
          res = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-replace', {
            instanceId: targetInstanceId,
            id: targetId,
            expectedGeneration: cas.generation,
            expectedRevision: cas.revision,
            ...(confirmMigration ? { confirmMigration: true } : {}),
            values,
          });
          if (wasRunning) {
            const created = resolveCreatedEndpoint(res);
            const startInstanceId = created?.instanceId ?? res.instanceId;
            if (!created?.desiredEnabled) {
              await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-start', {
                id: created?.endpointId ?? res.endpointId ?? targetId,
                ...(startInstanceId ? { instanceId: startInstanceId } : {}),
                expectedGeneration: res.runtime.generation,
                expectedRevision: res.runtime.revision,
              });
            }
          }
        } else {
          res = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-update', {
            id: targetId,
            instanceId: targetInstanceId,
            expectedGeneration: cas.generation,
            expectedRevision: cas.revision,
            ...(confirmMigration ? { confirmMigration: true } : {}),
            values,
          });
        }
        const created = resolveCreatedEndpoint(res);
        setActionNotice(msg.savedNotice.replace('{id}', created?.endpointId ?? res.endpointId ?? targetId));
        setSelectedKey(created?.instanceId ?? res.instanceId ?? targetInstanceId ?? targetId);
        setDrawerState(null);
        await loadAll({ silent: true });
      } finally {
        if (mountedRef.current) setDrawerSubmitting(false);
      }
    };

    try {
      await execute(false);
    } catch (error) {
      if (isMigrationConflict(error) && status.canMigrate) {
        promptMigrationConfirm(() => execute(true));
        return;
      }
      setDrawerError(describeWechatMpError(error, locale, msg.submitEdit));
    }
  };

  const handleToggleAccount = async (account: WechatMpMergedAccount) => {
    const cas = casSnapshot();
    if (!cas || !account.instanceId) return;
    const key = accountKey(account);
    setRowError(null);
    setActionNotice(null);
    const starting = !account.desiredEnabled;
    const action = starting ? 'endpoint-start' : 'endpoint-stop';

    const execute = async (confirmMigration: boolean) => {
      setRowBusyKey(key);
      try {
        await callPluginRpc<AdapterMutationResult>(pluginId, action, {
          id: account.id,
          instanceId: account.instanceId,
          expectedGeneration: cas.generation,
          expectedRevision: cas.revision,
          ...(confirmMigration ? { confirmMigration: true } : {}),
        });
        setActionNotice((starting ? msg.startedNotice : msg.stoppedNotice).replace('{id}', account.id));
        await loadAll({ silent: true });
      } finally {
        if (mountedRef.current) setRowBusyKey(null);
      }
    };

    try {
      await execute(false);
    } catch (error) {
      if (isMigrationConflict(error) && status.canMigrate) {
        promptMigrationConfirm(() => execute(true));
        return;
      }
      setRowError(describeWechatMpError(error, locale, starting ? msg.actionStart : msg.actionStop));
    }
  };

  const handleTestAccount = async (account: WechatMpMergedAccount) => {
    const key = accountKey(account);
    const endpointKey = account.canonicalId ?? account.id;
    setRowError(null);
    setProbeBusyKey(key);
    try {
      const res = await testWechatMpEndpoint(status.adapterKey || 'wechat-mp', endpointKey);
      const reachable = Boolean(res?.reachable);
      const connected = Boolean(res?.connected);
      const ok = reachable || connected;
      const message = res?.message || (ok ? msg.probeHealthyMsg : msg.probeFailedMsg);
      if (!mountedRef.current) return;
      setTestFeedback((prev) => ({
        ...prev,
        [key]: {
          accountKey: key,
          ...(account.instanceId ? { instanceId: account.instanceId } : {}),
          endpointKey,
          ok,
          reachable,
          connected,
          ...(typeof res?.latencyMs === 'number' ? { latencyMs: res.latencyMs } : {}),
          ...(typeof res?.phase === 'string' ? { phase: res.phase } : {}),
          ...(typeof res?.transportState === 'string' ? { transportState: res.transportState } : {}),
          message,
          testedAt: Date.now(),
        },
      }));
      setActionNotice(
        ok
          ? msg.testPassNotice.replace('{id}', account.id)
          : msg.testFailNotice.replace('{id}', account.id).replace('{msg}', message),
      );
    } catch (error) {
      if (!mountedRef.current) return;
      const errText = describeWechatMpError(error, locale, msg.actionTest);
      setTestFeedback((prev) => ({
        ...prev,
        [key]: {
          accountKey: key,
          ...(account.instanceId ? { instanceId: account.instanceId } : {}),
          endpointKey,
          ok: false,
          reachable: false,
          connected: false,
          message: errText,
          testedAt: Date.now(),
        },
      }));
      setRowError(errText);
    } finally {
      if (mountedRef.current) setProbeBusyKey(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget?.instanceId) return;
    const cas = casSnapshot();
    if (!cas) throw new Error(msg.unavailableHint);
    const removedKey = accountKey(deleteTarget);
    const execute = async (confirmMigration: boolean) => {
      await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-remove', {
        id: deleteTarget.id,
        instanceId: deleteTarget.instanceId,
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
        ...(confirmMigration ? { confirmMigration: true } : {}),
      });
      setActionNotice(msg.removedNotice.replace('{id}', deleteTarget.id));
      setDeleteTarget(null);
      if (selectedKey === removedKey) setSelectedKey(null);
      await loadAll({ silent: true });
    };
    try {
      await execute(false);
    } catch (error) {
      if (isMigrationConflict(error) && status.canMigrate) {
        setDeleteTarget(null);
        promptMigrationConfirm(() => execute(true));
        return;
      }
      throw error;
    }
  };

  const handleImportDrifted = async () => {
    const cas = casSnapshot();
    if (!cas) return;
    const targets = drift.entries.filter((entry) => entry.kind === 'config_only' || entry.kind === 'changed');
    if (targets.length === 0) return;
    setRowError(null);
    setActionNotice(null);

    const execute = async (confirmMigration: boolean) => {
      setDriftBusy(true);
      try {
        let expectedGeneration = cas.generation;
        let expectedRevision = cas.revision;
        for (const [idx, entry] of targets.entries()) {
          const res = await importWechatMpEndpoint(pluginId, {
            id: entry.id,
            start: entry.desiredEnabled ?? false,
            expectedGeneration,
            expectedRevision,
            ...(confirmMigration && idx === 0 ? { confirmMigration: true } : {}),
          });
          if (res.runtime) {
            expectedGeneration = res.runtime.generation;
            expectedRevision = res.runtime.revision;
          }
        }
        setActionNotice(msg.driftImportSuccess);
        await loadAll({ silent: true });
      } finally {
        if (mountedRef.current) setDriftBusy(false);
      }
    };

    try {
      await execute(false);
    } catch (error) {
      if (isMigrationConflict(error) && status.canMigrate) {
        promptMigrationConfirm(() => execute(true));
        return;
      }
      setRowError(describeWechatMpError(error, locale, msg.driftImportBtn));
    }
  };

  const handleWriteback = async () => {
    if (accounts.length === 0) return;
    setRowError(null);
    setActionNotice(null);
    setDriftBusy(true);
    try {
      const res = await writebackWechatMpEndpoints(pluginId, {
        ids: accounts.map((acc) => acc.id),
        ...(status.generation !== undefined ? { expectedGeneration: status.generation } : {}),
      });
      setActionNotice(res?.message ?? msg.driftWritebackSuccess);
      await loadAll({ silent: true });
    } catch (error) {
      setRowError(describeWechatMpError(error, locale, msg.driftWritebackBtn));
    } finally {
      if (mountedRef.current) setDriftBusy(false);
    }
  };

  const handleDefaultMigrationConfirm = async () => {
    const cas = casSnapshot();
    if (!cas) return;
    const firstAccount = accounts[0];
    if (firstAccount?.instanceId) {
      await callPluginRpc<unknown>(pluginId, 'endpoint-update', {
        id: firstAccount.id,
        instanceId: firstAccount.instanceId,
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
        confirmMigration: true,
        values: {},
      });
      await loadAll({ silent: true });
      return;
    }
    if (status.configured[0]) {
      await importWechatMpEndpoint(pluginId, {
        id: status.configured[0].id,
        start: false,
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
        confirmMigration: true,
      });
      await loadAll({ silent: true });
    }
  };

  const heroStatus = useMemo<WorkbenchHeroStatus>(() => {
    if (stats.failed > 0) {
      return { label: msg.heroStatusAttention, tone: 'danger', pulse: true };
    }
    if (stats.active > 0) {
      return { label: msg.heroStatusOnline, tone: 'online', pulse: true };
    }
    if (stats.starting > 0) {
      return { label: msg.heroStatusStarting, tone: 'warning', pulse: true };
    }
    return { label: msg.heroStatusIdle, tone: 'idle', pulse: false };
  }, [msg, stats.active, stats.failed, stats.starting]);

  const heroMetrics = useMemo<readonly WorkbenchHeroMetric[]>(() => [
    {
      label: msg.metricActive,
      value: stats.active,
      hint: `${msg.metricTotalPrefix} ${accounts.length} ${msg.metricTotalSuffix}`.trim(),
      tone: stats.active > 0 ? 'success' : 'default',
    },
    {
      label: msg.metricAes,
      value: stats.encrypted,
      hint: msg.metricAesHint,
      tone: stats.encrypted > 0 ? 'primary' : 'default',
    },
    {
      label: msg.metricToken,
      value: stats.tokenReady,
      hint: msg.metricTokenHint,
      tone: stats.tokenReady > 0 ? 'success' : 'default',
    },
    {
      label: msg.metricFailure,
      value: stats.failed,
      hint: `${msg.metricDefaultPathPrefix} ${workbench.defaults.path}`,
      tone: stats.failed > 0 ? 'danger' : 'default',
    },
  ], [accounts.length, msg, stats.active, stats.encrypted, stats.failed, stats.tokenReady, workbench.defaults.path]);

  const activeAppId = selectedAccount?.appId ?? '—';
  const activePath = selectedAccount?.path ?? workbench.defaults.path;
  const activeWebhookUrl = buildWebhookCallbackUrl(activePath);
  const activeEncryptMode = selectedAccount?.encryptMode ?? workbench.defaults.encryptMode;
  const activeReplyMode = selectedAccount?.replyMode ?? workbench.defaults.replyMode;
  const activeTimeoutMs = selectedAccount?.passiveReplyTimeoutMs ?? workbench.defaults.passiveReplyTimeoutMs;
  const activeConnected = Boolean(selectedAccount?.summary?.connected || (selectedAccount?.started && selectedAccount?.open));
  const activeFailed = Boolean(selectedAccount?.startFailure || selectedAccount?.summary?.lastError || selectedAccount?.summary?.startFailure);
  const activeAesConfigured = selectedAccount?.encodingAESKeyConfigured ?? false;
  const activeTokenReady = selectedAccount?.tokenActive ?? false;

  const pipelineSteps = useMemo<readonly PipelineStep[]>(() => {
    const platformStatus: PipelineStepStatus = activeConnected
      ? 'ready'
      : activeFailed
        ? 'danger'
        : activeAppId !== '—'
          ? 'active'
          : 'idle';
    const webhookStatus: PipelineStepStatus = activeConnected
      ? 'active'
      : activeFailed
        ? 'danger'
        : selectedAccount?.desiredEnabled
          ? 'warning'
          : 'idle';
    const cryptoStatus: PipelineStepStatus = activeEncryptMode === 'plain'
      ? (activeConnected ? 'ready' : 'idle')
      : activeAesConfigured
        ? 'ready'
        : 'warning';
    const replyStatus: PipelineStepStatus = activeConnected
      ? (activeReplyMode === 'customer_service' && !activeTokenReady ? 'warning' : 'ready')
      : selectedAccount?.desiredEnabled
        ? 'active'
        : 'idle';

    return [
      {
        id: 'platform',
        icon: <WechatIcon />,
        title: msg.pipePlatformTitle,
        subtitle: msg.pipePlatformSub,
        value: activeAppId !== '—' ? `AppID ${activeAppId}` : msg.pipeAppIdUnset,
        status: platformStatus,
      },
      {
        id: 'webhook',
        icon: <WebhookIcon />,
        title: msg.pipeWebhookTitle,
        subtitle: msg.pipeWebhookSub,
        value: activeWebhookUrl,
        status: webhookStatus,
        action: (
          <Button
            type="button"
            variant="white"
            size="sm"
            onClick={() => void handleCopyValue('pipeline-url', activeWebhookUrl)}
            className="console-touch"
          >
            {copiedTarget === 'pipeline-url' ? <CheckIcon /> : <CopyIcon />}
            {copiedTarget === 'pipeline-url' ? msg.pipeCopiedUrl : msg.pipeCopyUrl}
          </Button>
        ),
      },
      {
        id: 'crypto',
        icon: <LockIcon />,
        title: msg.pipeCryptoTitle,
        subtitle: msg.pipeCryptoSub,
        value: activeEncryptMode === 'plain'
          ? msg.encryptPlain
          : `${encryptModeLabel(activeEncryptMode, msg)} · ${activeAesConfigured ? msg.aesConfigured : msg.aesMissing}`,
        status: cryptoStatus,
      },
      {
        id: 'reply',
        icon: <MessageSquareIcon />,
        title: msg.pipeReplyTitle,
        subtitle: msg.pipeReplySub,
        value: activeReplyMode === 'customer_service'
          ? `${msg.replyCustomerService} · ${activeTokenReady ? msg.tokenValidBadge : msg.tokenPendingBadge}`
          : `${msg.replyPassive} (${activeTimeoutMs}ms)`,
        status: replyStatus,
      },
    ];
  }, [
    activeAesConfigured,
    activeAppId,
    activeConnected,
    activeEncryptMode,
    activeFailed,
    activeReplyMode,
    activeTimeoutMs,
    activeTokenReady,
    activeWebhookUrl,
    copiedTarget,
    handleCopyValue,
    msg,
    selectedAccount?.desiredEnabled,
  ]);

  if (loading) {
    return <LoadingBlock label={msg.loadingLabel} lines={4} />;
  }

  const selectedKeyResolved = selectedAccount ? accountKey(selectedAccount) : '';
  const selectedBusy = Boolean(selectedKeyResolved && rowBusyKey === selectedKeyResolved);
  const selectedProbeBusy = Boolean(selectedKeyResolved && probeBusyKey === selectedKeyResolved);
  const selectedFeedback = selectedKeyResolved ? testFeedback[selectedKeyResolved] : undefined;
  const selectedLastError = selectedAccount?.startFailure?.message
    ?? selectedAccount?.summary?.lastError?.message
    ?? (selectedAccount?.startFailure?.code
      ? `${msg.statusFailed}: ${selectedAccount.startFailure.code}`
      : selectedAccount?.summary?.startFailure?.code
        ? `${msg.statusFailed}: ${selectedAccount.summary.startFailure.code}`
        : undefined);
  const selectedWebhookUrl = selectedAccount ? buildWebhookCallbackUrl(selectedAccount.path) : '';
  const selectedChatHref = selectedAccount ? buildScopeChatHref(selectedAccount.id) : '/scope/wechat-mp';
  const defaultWebhookUrl = buildWebhookCallbackUrl(workbench.defaults.path);
  const selectedStatsText = selectedAccount?.summary?.messageStats
    ? `↑ ${selectedAccount.summary.messageStats.sent} · ↓ ${selectedAccount.summary.messageStats.received}`
    : '—';

  const stageKvItems: KeyValueItem[] = selectedAccount
    ? [
        { key: 'appId', label: msg.fieldAppId, value: <CodeText>{selectedAccount.appId ?? '—'}</CodeText> },
        {
          key: 'webhook',
          label: msg.fieldWebhookUrl,
          value: (
            <ContentStack direction="row" gap="tight" align="center" wrap>
              <CodeText className="break-all">{selectedWebhookUrl}</CodeText>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleCopyValue(`stage-url-${selectedAccount.id}`, selectedWebhookUrl)}
                className="console-touch"
              >
                {copiedTarget === `stage-url-${selectedAccount.id}` ? <CheckIcon /> : <CopyIcon />}
                {copiedTarget === `stage-url-${selectedAccount.id}` ? msg.pipeCopiedUrl : msg.pipeCopyUrl}
              </Button>
            </ContentStack>
          ),
        },
        { key: 'encryptMode', label: msg.fieldEncryptMode, value: encryptModeLabel(selectedAccount.encryptMode, msg) },
        {
          key: 'aes',
          label: msg.fieldAesStatus,
          value: selectedAccount.encryptMode === 'plain'
            ? msg.aesNotNeeded
            : selectedAccount.encodingAESKeyConfigured
              ? msg.aesConfigured
              : msg.aesMissing,
          muted: selectedAccount.encryptMode === 'plain',
        },
        { key: 'replyMode', label: msg.fieldReplyMode, value: replyModeLabel(selectedAccount.replyMode, msg) },
        {
          key: 'timeout',
          label: msg.fieldPassiveTimeout,
          value: <span className="tabular-nums"><CodeText>{`${selectedAccount.passiveReplyTimeoutMs}ms`}</CodeText></span>,
        },
        {
          key: 'prefix',
          label: msg.fieldPrefix,
          value: <CodeText>{selectedAccount.commandPrefix || msg.prefixUnrestricted}</CodeText>,
          muted: !selectedAccount.commandPrefix,
        },
        { key: 'stats', label: msg.fieldStats, value: selectedStatsText },
      ]
    : [];

  return (
    <ContentStack gap="section">
      <WorkbenchHero
        tone="emerald"
        icon={<WechatIcon />}
        title={msg.heroTitle}
        subtitle={msg.heroSubtitle}
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">{msg.heroProtocolBadge}</Badge>
            <Badge variant={stats.encrypted > 0 ? 'success' : 'secondary'}>
              {stats.encrypted > 0 ? msg.heroAesReadyBadge : msg.heroPlainBadge}
            </Badge>
          </>
        )}
        actions={(
          <>
            <Button
              type="button"
              variant="white"
              size="sm"
              loading={refreshing}
              onClick={() => void loadAll()}
              className="console-touch"
            >
              <RefreshIcon />
              {msg.heroRefreshBtn}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={openAddDrawer}
              className="console-touch"
            >
              <PlusIcon />
              {msg.heroConnectBtn}
            </Button>
          </>
        )}
        metrics={heroMetrics}
      />

      {pageError ? (
        <ErrorAlert error={pageError} onRetry={() => void loadAll()} />
      ) : null}

      {rowError ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{rowError}</AlertDescription>
        </Alert>
      ) : null}

      {actionNotice ? (
        <Banner tone="neutral">{actionNotice}</Banner>
      ) : null}

      {status.needsMigration ? (
        <Banner
          tone="warn"
          action={
            status.canMigrate ? (
              <Button
                type="button"
                variant="white"
                size="sm"
                onClick={() => promptMigrationConfirm(handleDefaultMigrationConfirm)}
                className="console-touch"
              >
                {msg.migrationConfirmAction}
              </Button>
            ) : undefined
          }
        >
          {msg.migrationBanner}
        </Banner>
      ) : null}

      {drift.hasDivergence && status.canManage ? (
        <Banner
          tone="warn"
          action={(
            <ContentStack direction="row" gap="tight" wrap>
              {drift.canImport && drift.entries.some((e) => e.kind === 'config_only' || e.kind === 'changed') ? (
                <Button
                  type="button"
                  variant="white"
                  size="sm"
                  loading={driftBusy}
                  onClick={() => void handleImportDrifted()}
                  className="console-touch"
                >
                  {msg.driftImportBtn}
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
                  {msg.driftWritebackBtn}
                </Button>
              ) : null}
            </ContentStack>
          )}
        >
          {msg.driftBanner}
        </Banner>
      ) : null}

      <PipelineFlow
        title={msg.pipelineTitle}
        description={
          selectedAccount
            ? `${selectedAccount.id} · ${selectedAccount.path} · ${replyModeLabel(selectedAccount.replyMode, msg)}`
            : msg.pipelineDefaultDesc
        }
        actions={(
          <Badge variant={activeEncryptMode === 'plain' ? 'secondary' : 'success'}>
            {encryptModeLabel(activeEncryptMode, msg)}
          </Badge>
        )}
        steps={pipelineSteps}
      />

      <MasterDetailWorkbench
        railWidth="default"
        railHeader={(
          <div className="flex items-center justify-between gap-2">
            <span className="text-md font-medium text-foreground">{msg.railHeading}</span>
            <Badge variant="neutral">
              <span className="tabular-nums">{accounts.length}</span>
            </Badge>
          </div>
        )}
        rail={
          accounts.length === 0 ? (
            <EmptyState
              compact
              illustration="messages"
              title={msg.railEmptyTitle}
              description={msg.railEmptyDesc}
            />
          ) : (
            <div className="flex flex-col gap-1">
              {accounts.map((account) => {
                const key = accountKey(account);
                const busy = Boolean(rowBusyKey && rowBusyKey === key);
                const isSelected = selectedKeyResolved === key;

                return (
                  <BotRailItem
                    key={key}
                    icon={<WechatIcon />}
                    title={account.id}
                    subtitle={account.appId ?? account.path}
                    status={{
                      tone: railStatusTone(account),
                      pulse: railStatusPulse(account),
                      label: accountStatusLabel(account, msg),
                    }}
                    badge={(
                      <Badge variant={account.encryptMode === 'plain' ? 'neutral' : 'success'}>
                        {encryptModeShortBadge(account.encryptMode, msg)}
                      </Badge>
                    )}
                    actions={
                      <Switch
                        checked={account.desiredEnabled}
                        disabled={busy || !status.canManage || !account.instanceId}
                        aria-label={msg.railSwitchAria.replace('{id}', account.id)}
                        onCheckedChange={() => void handleToggleAccount(account)}
                      />
                    }
                    selected={isSelected}
                    onClick={() => setSelectedKey(key)}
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
            onClick={openAddDrawer}
            className="w-full console-touch"
          >
            <PlusIcon />
            {msg.railAddBtn}
          </Button>
        )}
        stage={(
          <Tabs value={stageTab} onValueChange={(next) => setStageTab(next === 'guide' ? 'guide' : 'runtime')}>
            <TabsList>
              <TabsTrigger value="runtime">{msg.stageTabRuntime}</TabsTrigger>
              <TabsTrigger value="guide">{msg.stageTabGuide}</TabsTrigger>
            </TabsList>

            <TabsContent value="runtime">
              <ContentStack gap="stack">
                {selectedAccount ? (
                  <>
                    <Card>
                      <CardHeader>
                        <ContentStack direction="row" gap="stack" align="center" justify="between" wrap>
                          <ContentStack direction="row" gap="tight" align="center" wrap>
                            <CardTitle>
                              <CodeText>{selectedAccount.id}</CodeText>
                            </CardTitle>
                            <StatusBadge status={accountConsoleStatus(selectedAccount)}>
                              {accountStatusLabel(selectedAccount, msg)}
                            </StatusBadge>
                            <Badge variant={selectedAccount.encryptMode === 'plain' ? 'outline' : 'success'}>
                              {encryptModeLabel(selectedAccount.encryptMode, msg)}
                            </Badge>
                            <Badge variant="info">
                              {replyModeLabel(selectedAccount.replyMode, msg)}
                            </Badge>
                            <Badge variant={selectedAccount.tokenActive ? 'success' : 'secondary'}>
                              {selectedAccount.tokenActive ? msg.tokenValidBadge : msg.tokenPendingBadge}
                            </Badge>
                          </ContentStack>

                          <ContentStack direction="row" gap="tight" align="center" wrap>
                            {selectedAccount.instanceId && status.canManage ? (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                loading={selectedBusy}
                                disabled={selectedBusy}
                                onClick={() => void handleToggleAccount(selectedAccount)}
                                className="console-touch"
                              >
                                {selectedAccount.desiredEnabled ? <SquareIcon /> : <PlayIcon />}
                                {selectedAccount.desiredEnabled ? msg.actionStop : msg.actionStart}
                              </Button>
                            ) : null}

                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              loading={selectedProbeBusy}
                              disabled={selectedProbeBusy}
                              onClick={() => void handleTestAccount(selectedAccount)}
                              className="console-touch"
                            >
                              <ActivityIcon />
                              {msg.actionTest}
                            </Button>

                            <Button asChild variant="white" size="sm">
                              <a
                                href={selectedChatHref}
                                onClick={(event) => handleScopeLinkClick(selectedChatHref, event)}
                                className="console-touch"
                              >
                                <MessageSquareIcon />
                                {msg.actionOpenChat}
                              </a>
                            </Button>

                            {selectedAccount.instanceId && status.canUpdate ? (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={selectedBusy}
                                onClick={() => openEditDrawer(selectedAccount, 'edit')}
                                className="console-touch"
                              >
                                <PencilIcon />
                                {msg.actionEdit}
                              </Button>
                            ) : null}

                            {selectedAccount.instanceId && status.canReplace ? (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={selectedBusy}
                                onClick={() => openEditDrawer(selectedAccount, 'replace')}
                                className="console-touch"
                              >
                                <KeyRoundIcon />
                                {msg.actionReplace}
                              </Button>
                            ) : null}

                            {selectedAccount.instanceId && status.canRemove && status.canManage ? (
                              <Button
                                type="button"
                                variant="destructive-outline"
                                size="sm"
                                disabled={selectedBusy}
                                onClick={() => setDeleteTarget(selectedAccount)}
                                className="console-touch"
                              >
                                <TrashIcon />
                                {msg.actionDelete}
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
                                  <span>{selectedFeedback.ok ? msg.probeResultPass : msg.probeResultFail}</span>
                                  {typeof selectedFeedback.latencyMs === 'number' ? (
                                    <Badge variant={selectedFeedback.ok ? 'success' : 'destructive'}>
                                      <span className="tabular-nums">{`${selectedFeedback.latencyMs} ms`}</span>
                                    </Badge>
                                  ) : null}
                                  {selectedFeedback.phase ? (
                                    <Badge variant="outline">
                                      {`${msg.probePhaseLabel}: ${selectedFeedback.phase}`}
                                    </Badge>
                                  ) : null}
                                  {selectedFeedback.transportState ? (
                                    <Badge variant="neutral">
                                      {`${msg.probeTransportLabel}: ${selectedFeedback.transportState}`}
                                    </Badge>
                                  ) : null}
                                </span>
                              </AlertTitle>
                              <AlertDescription>{selectedFeedback.message}</AlertDescription>
                            </Alert>
                          ) : null}

                          {selectedLastError ? (
                            <Alert variant="destructive">
                              <AlertDescription>{selectedLastError}</AlertDescription>
                            </Alert>
                          ) : null}

                          <KeyValueList items={stageKvItems} columns={2} />
                        </ContentStack>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader>
                        <CardTitle>{msg.diagCardTitle}</CardTitle>
                      </CardHeader>
                      <CardContent>
                        <Grid min="15rem">
                          <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-medium text-foreground">{msg.diagSigTitle}</span>
                              <Badge variant={selectedAccount.encryptMode === 'plain' ? 'neutral' : 'success'}>
                                {encryptModeShortBadge(selectedAccount.encryptMode, msg)}
                              </Badge>
                            </div>
                            <span className="text-xs text-muted-foreground">
                              {selectedAccount.encryptMode === 'plain'
                                ? msg.diagSigDescPlain
                                : msg.diagSigDescEncrypted}
                            </span>
                          </div>

                          <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-medium text-foreground">{msg.diagTokenTitle}</span>
                              <Badge variant={selectedAccount.tokenActive ? 'success' : 'warning'}>
                                {selectedAccount.tokenActive ? msg.tokenValidBadge : msg.tokenPendingBadge}
                              </Badge>
                            </div>
                            <span className="text-xs text-muted-foreground">
                              {selectedAccount.tokenActive ? msg.diagTokenActiveDesc : msg.diagTokenInactiveDesc}
                            </span>
                          </div>

                          <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-medium text-foreground">{msg.diagReplyTitle}</span>
                              <Badge variant="info">{replyModeLabel(selectedAccount.replyMode, msg)}</Badge>
                            </div>
                            <span className="text-xs text-muted-foreground">
                              {selectedAccount.replyMode === 'customer_service'
                                ? msg.diagReplyCsDesc
                                : msg.diagReplyPassiveDesc.replace('{ms}', String(selectedAccount.passiveReplyTimeoutMs))}
                            </span>
                          </div>
                        </Grid>
                      </CardContent>
                    </Card>
                  </>
                ) : (
                  <EmptyState
                    illustration="messages"
                    title={msg.emptyTitle}
                    description={msg.emptyDesc}
                    action={{
                      label: msg.heroConnectBtn,
                      onSelect: openAddDrawer,
                      variant: 'primary',
                    }}
                    presets={(
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setStageTab('guide')}
                        className="console-touch"
                      >
                        {msg.emptyGuideBtn}
                      </Button>
                    )}
                  />
                )}
              </ContentStack>
            </TabsContent>

            <TabsContent value="guide">
              <ContentStack gap="stack">
                <Card>
                  <CardHeader>
                    <CardTitle>{msg.guideCardTitle}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="stack">
                      <Grid min="15rem">
                        <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                          <span className="text-md font-medium text-foreground">{msg.guideStep1Title}</span>
                          <span className="text-sm text-muted-foreground">{msg.guideStep1Desc}</span>
                        </div>
                        <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                          <span className="text-md font-medium text-foreground">{msg.guideStep2Title}</span>
                          <span className="text-sm text-muted-foreground">{msg.guideStep2Desc}</span>
                        </div>
                        <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                          <span className="text-md font-medium text-foreground">{msg.guideStep3Title}</span>
                          <span className="text-sm text-muted-foreground">{msg.guideStep3Desc}</span>
                        </div>
                      </Grid>

                      <div className="rounded-sub bg-sunken p-4 flex flex-wrap items-center justify-between gap-2">
                        <ContentStack gap="tight" className="min-w-0 flex-1">
                          <span className="text-xs font-medium text-muted-foreground">{msg.guideDefaultUrlLabel}</span>
                          <CodeText className="break-all">{defaultWebhookUrl}</CodeText>
                        </ContentStack>
                        <Button
                          type="button"
                          variant="white"
                          size="sm"
                          onClick={() => void handleCopyValue('guide-default-url', defaultWebhookUrl)}
                          className="console-touch"
                        >
                          {copiedTarget === 'guide-default-url' ? <CheckIcon /> : <CopyIcon />}
                          {copiedTarget === 'guide-default-url' ? msg.pipeCopiedUrl : msg.pipeCopyUrl}
                        </Button>
                      </div>

                      <ContentStack direction="row" gap="tight" wrap>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            try {
                              setRowError(null);
                              setGeneratedToken(generateVerificationToken(locale));
                            } catch (err) {
                              setRowError(err instanceof Error ? err.message : String(err));
                            }
                          }}
                          className="console-touch"
                        >
                          <SparklesIcon />
                          {msg.guideGenTokenBtn}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            try {
                              setRowError(null);
                              setGeneratedAesKey(generateEncodingAESKey(locale));
                            } catch (err) {
                              setRowError(err instanceof Error ? err.message : String(err));
                            }
                          }}
                          className="console-touch"
                        >
                          <KeyRoundIcon />
                          {msg.guideGenAesBtn}
                        </Button>
                      </ContentStack>

                      {generatedToken ? (
                        <div className="rounded-sub bg-sunken p-4 flex flex-wrap items-center justify-between gap-2">
                          <ContentStack gap="tight" className="min-w-0 flex-1">
                            <span className="text-xs font-medium text-muted-foreground">{msg.guideGeneratedTokenLabel}</span>
                            <CodeText className="break-all">{generatedToken}</CodeText>
                          </ContentStack>
                          <Button
                            type="button"
                            variant="white"
                            size="sm"
                            onClick={() => void handleCopyValue('guide-gen-token', generatedToken)}
                            className="console-touch"
                          >
                            {copiedTarget === 'guide-gen-token' ? <CheckIcon /> : <CopyIcon />}
                            {copiedTarget === 'guide-gen-token' ? msg.pipeCopiedUrl : msg.formCopyValue}
                          </Button>
                        </div>
                      ) : null}

                      {generatedAesKey ? (
                        <div className="rounded-sub bg-sunken p-4 flex flex-wrap items-center justify-between gap-2">
                          <ContentStack gap="tight" className="min-w-0 flex-1">
                            <span className="text-xs font-medium text-muted-foreground">{msg.guideGeneratedAesLabel}</span>
                            <CodeText className="break-all">{generatedAesKey}</CodeText>
                          </ContentStack>
                          <Button
                            type="button"
                            variant="white"
                            size="sm"
                            onClick={() => void handleCopyValue('guide-gen-aes', generatedAesKey)}
                            className="console-touch"
                          >
                            {copiedTarget === 'guide-gen-aes' ? <CheckIcon /> : <CopyIcon />}
                            {copiedTarget === 'guide-gen-aes' ? msg.pipeCopiedUrl : msg.formCopyValue}
                          </Button>
                        </div>
                      ) : null}
                    </ContentStack>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                      <CardTitle>{msg.driftCardTitle}</CardTitle>
                      <Badge variant={drift.hasDivergence ? 'warning' : 'success'}>
                        {`${msg.driftAuthorityLabel}: ${
                          drift.authority === 'snapshot' ? msg.driftAuthoritySnapshot : msg.driftAuthorityConfig
                        }`}
                      </Badge>
                    </ContentStack>
                  </CardHeader>
                  <CardContent>
                    <ContentStack gap="tight">
                      <p className="text-sm text-muted-foreground">
                        {drift.hasDivergence ? msg.driftCardDescDiverged : msg.driftInSync}
                      </p>
                      {drift.entries.length > 0 ? (
                        <Grid min="14rem">
                          {drift.entries.map((entry) => (
                            <div
                              key={`${entry.kind}-${entry.id}`}
                              className="rounded-sub bg-sunken p-3 flex items-center justify-between gap-2"
                            >
                              <CodeText className="truncate">{entry.id}</CodeText>
                              <Badge variant={entry.kind === 'changed' ? 'warning' : 'outline'}>
                                {entry.kind === 'config_only'
                                  ? msg.driftEntryConfigOnly
                                  : entry.kind === 'snapshot_only'
                                    ? msg.driftEntrySnapshotOnly
                                    : msg.driftEntryChanged}
                              </Badge>
                            </div>
                          ))}
                        </Grid>
                      ) : null}
                    </ContentStack>
                  </CardContent>
                  <CardFooter>
                    <ContentStack direction="row" gap="tight" wrap>
                      {drift.canImport && status.canManage && drift.entries.some((e) => e.kind === 'config_only' || e.kind === 'changed') ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          loading={driftBusy}
                          onClick={() => void handleImportDrifted()}
                          className="console-touch"
                        >
                          <ShieldCheckIcon />
                          {msg.driftImportBtn}
                        </Button>
                      ) : null}
                      {drift.canWriteback && status.canManage && accounts.length > 0 ? (
                        <Button
                          type="button"
                          variant="white"
                          size="sm"
                          loading={driftBusy}
                          onClick={() => void handleWriteback()}
                          className="console-touch"
                        >
                          {msg.driftWritebackBtn}
                        </Button>
                      ) : null}
                      {status.docsUrl ? (
                        <Button asChild variant="secondary" size="sm">
                          <a
                            href={status.docsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="console-touch"
                          >
                            <ExternalLinkIcon />
                            {msg.guideDocsLink}
                          </a>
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

      <WorkbenchDrawer
        open={Boolean(drawerState)}
        onOpenChange={(open) => {
          if (!open && !drawerSubmitting) setDrawerState(null);
        }}
        size="wide"
        title={
          drawerState?.mode === 'add'
            ? msg.drawerAddTitle
            : drawerState?.mode === 'replace'
              ? msg.drawerReplaceTitle
              : msg.drawerEditTitle
        }
        description={
          drawerState?.mode === 'add'
            ? msg.drawerAddDesc
            : drawerState?.mode === 'replace'
              ? msg.drawerReplaceDesc
              : msg.drawerEditDesc
        }
      >
        {drawerState ? (
          <WechatMpAccountForm
            mode={drawerState.mode}
            values={drawerValues}
            defaults={workbench.defaults}
            onChange={setDrawerValues}
            onSubmit={handleDrawerSubmit}
            onCancel={() => setDrawerState(null)}
            submitting={drawerSubmitting}
            error={drawerError}
            {...(drawerState.account?.id ? { originalId: drawerState.account.id } : {})}
            {...(drawerState.account?.appId ? { originalAppId: drawerState.account.appId } : {})}
            submitLabel={
              drawerState.mode === 'add'
                ? msg.submitAdd
                : drawerState.mode === 'replace'
                  ? msg.submitReplace
                  : msg.submitEdit
            }
            replaceLabel={msg.submitReplace}
            idPrefix={drawerState.mode === 'add' ? 'wx-add' : 'wx-edit'}
            {...(localeOverride ? { localeOverride } : {})}
          />
        ) : null}
      </WorkbenchDrawer>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={msg.deleteTitle}
        description={msg.deleteDesc.replace('{id}', deleteTarget?.id ?? '')}
        confirmLabel={msg.deleteConfirm}
        cancelLabel={msg.cancelBtn}
        variant="destructive"
        onConfirm={handleConfirmDelete}
      />

      <ConfirmDialog
        open={Boolean(migrationPrompt)}
        onOpenChange={(open) => {
          if (!open) setMigrationPrompt(null);
        }}
        title={msg.migrationDialogTitle}
        description={msg.migrationDialogDesc}
        confirmLabel={msg.migrationDialogConfirm}
        cancelLabel={msg.cancelBtn}
        onConfirm={async () => {
          if (migrationPrompt) {
            await migrationPrompt.run();
          }
        }}
      />
    </ContentStack>
  );
}
