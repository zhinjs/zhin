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
  Chip,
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
  QrStageCard,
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
  type StatusTone,
  type WorkbenchStatusTone,
} from '@zhin.js/console-ui';
import { PluginRpcError, resolvePluginId, useLocale } from '@zhin.js/client';
import {
  IconActivity,
  IconCheck,
  IconCloud,
  IconCopy,
  IconExternalLink,
  IconKeyRound,
  IconMessage,
  IconPencil,
  IconPlay,
  IconPlus,
  IconQqBot,
  IconQrCode,
  IconRadio,
  IconRefresh,
  IconShield,
  IconSliders,
  IconSquare,
  IconTrash,
  IconWebhook,
} from './icons.js';
import { QQ_WORKBENCH_MESSAGES } from './messages.js';
import { QqAccountForm, validateQqForm } from './QqAccountForm.js';
import { resolveQrPreviewSrc } from './qr-code.js';
import {
  ALL_QQ_INTENTS,
  buildSavePayload,
  buildWebhookPreviewUrl,
  callConsoleRpc,
  callPluginRpc,
  emptyQqFormValues,
  formValuesFromAccount,
  importQqEndpoint,
  mergeQqAccounts,
  normalizeEndpointSummaries,
  normalizeQqDrift,
  normalizeQqProfiles,
  normalizeQqStatus,
  presetsForQqKind,
  testQqEndpoint,
  writebackQqEndpoints,
} from './rpc.js';
import type {
  ConsoleEndpointSummary,
  QqBotKind,
  QqConnectionMode,
  QqDriftStatus,
  QqEndpointFormValues,
  QqEndpointProfile,
  QqIntent,
  QqMergedAccount,
  QqNormalizedStatus,
  QqTestFeedback,
} from './types.js';

const ESTIMATED_BIND_TTL_SEC = 180;
const QQ_OPEN_PLATFORM_URL = 'https://q.qq.com';

export interface QqWorkbenchProps {
  readonly initialStatus?: unknown;
  readonly initialProfiles?: unknown;
  readonly initialEndpoints?: unknown;
  readonly initialDrift?: unknown;
  readonly initialTestFeedback?: Readonly<Record<string, QqTestFeedback>>;
  readonly pluginIdOverride?: string;
  readonly localeOverride?: 'zh-CN' | 'en';
}

type QqMessages = typeof QQ_WORKBENCH_MESSAGES['zh-CN'] | typeof QQ_WORKBENCH_MESSAGES['en'];

function formatError(error: unknown): string {
  if (error instanceof PluginRpcError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

function accountKey(account: Pick<QqMergedAccount, 'id' | 'instanceId'>): string {
  return account.instanceId ?? account.id;
}

function accountConsoleStatus(account: QqMergedAccount): ConsoleStatus {
  if (account.summary?.connected) return 'ok';
  if (account.summary?.lastError || account.summary?.startFailure) return 'danger';
  if (account.desiredEnabled) return 'progress';
  return 'neutral';
}

function railStatusTone(account: QqMergedAccount): WorkbenchStatusTone {
  if (account.summary?.connected) return 'online';
  if (account.summary?.lastError || account.summary?.startFailure) return 'danger';
  if (account.desiredEnabled) return 'warning';
  return 'idle';
}

function railStatusPulse(account: QqMergedAccount): boolean {
  return Boolean(account.summary?.connected || account.desiredEnabled);
}

function accountStatusLabel(account: QqMergedAccount, msg: QqMessages): string {
  if (account.summary?.connected) return msg.statusOnline;
  if (account.summary?.lastError || account.summary?.startFailure) return msg.statusFailed;
  if (account.summary?.nextRetryAt) return msg.statusRetrying;
  if (account.desiredEnabled) return msg.statusStarting;
  return msg.statusStopped;
}

function modeLabel(mode: string, msg: QqMessages): string {
  if (mode === 'webhook') return msg.modeWebhook;
  if (mode === 'middleware') return msg.modeMiddleware;
  return msg.modeWebsocket;
}

function modeShortBadge(mode: string, msg: QqMessages): string {
  if (mode === 'webhook') return msg.modeShortWebhook;
  if (mode === 'middleware') return msg.modeShortMiddleware;
  return msg.modeShortWs;
}

function resolveAccountMode(account: QqMergedAccount): QqConnectionMode {
  const raw = account.profile?.mode ?? account.values.mode;
  if (raw === 'webhook' || raw === 'middleware') return raw;
  return 'websocket';
}

function resolveAccountBotKind(account: QqMergedAccount): QqBotKind {
  return account.profile?.botKind ?? (account.values.botKind === 'private' ? 'private' : 'public');
}

function resolveAccountSandbox(account: QqMergedAccount): boolean {
  return account.profile?.sandbox ?? (account.values.sandbox === 'true');
}

function resolveAccountIntents(account: QqMergedAccount, botKind: QqBotKind): readonly QqIntent[] {
  if (account.profile?.intents && account.profile.intents.length > 0) {
    return account.profile.intents;
  }
  return presetsForQqKind(botKind);
}

function formatHostLabel(urlValue: string | undefined, fallback: string): string {
  if (!urlValue?.trim()) return fallback;
  try {
    return new URL(urlValue.trim()).host || urlValue.trim();
  } catch {
    return urlValue.trim();
  }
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

function isMigrationConflict(error: unknown): boolean {
  return error instanceof PluginRpcError
    && error.code === 'conflict'
    && error.message.includes('迁移');
}

export function QqWorkbench({
  initialStatus,
  initialProfiles,
  initialEndpoints,
  initialDrift,
  initialTestFeedback,
  pluginIdOverride,
  localeOverride,
}: QqWorkbenchProps = {}) {
  const { locale: detectedLocale } = useLocale();
  const locale = localeOverride ?? detectedLocale;
  const msg = QQ_WORKBENCH_MESSAGES[locale];
  const hasInitialSnapshot = initialStatus !== undefined
    || initialProfiles !== undefined
    || initialEndpoints !== undefined
    || initialDrift !== undefined;

  const [pluginId, setPluginId] = useState<string>(pluginIdOverride || 'qq');
  const [status, setStatus] = useState<QqNormalizedStatus>(() => normalizeQqStatus(initialStatus ?? {}));
  const [profiles, setProfiles] = useState<Readonly<Record<string, QqEndpointProfile>>>(() =>
    normalizeQqProfiles(initialProfiles ?? {}),
  );
  const [summaries, setSummaries] = useState<readonly ConsoleEndpointSummary[]>(() =>
    normalizeEndpointSummaries(initialEndpoints ?? {}),
  );
  const [drift, setDrift] = useState<QqDriftStatus>(() => normalizeQqDrift(initialDrift ?? {}));
  const [loading, setLoading] = useState<boolean>(!hasInitialSnapshot);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [stageTab, setStageTab] = useState<'runtime' | 'guide'>('runtime');
  const [previewMode, setPreviewMode] = useState<'websocket' | 'webhook'>('websocket');
  const [copiedTarget, setCopiedTarget] = useState<'pipeline' | 'stage' | null>(null);

  const [bindBusy, setBindBusy] = useState<boolean>(false);
  const [bindError, setBindError] = useState<string | null>(null);
  const [bindNotice, setBindNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [drawerState, setDrawerState] = useState<{
    readonly mode: 'add' | 'edit' | 'replace';
    readonly account?: QqMergedAccount;
  } | null>(null);
  const [drawerValues, setDrawerValues] = useState<QqEndpointFormValues>(() => emptyQqFormValues());
  const [drawerSubmitting, setDrawerSubmitting] = useState<boolean>(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<QqMergedAccount | null>(null);
  const [migrationPrompt, setMigrationPrompt] = useState<{
    readonly run: () => Promise<void>;
  } | null>(null);

  const [rowBusyKey, setRowBusyKey] = useState<string | null>(null);
  const [probeBusyKey, setProbeBusyKey] = useState<string | null>(null);
  const [driftBusy, setDriftBusy] = useState<boolean>(false);
  const [rowError, setRowError] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<Readonly<Record<string, QqTestFeedback>>>(
    () => initialTestFeedback ?? {},
  );

  const mountedRef = useRef(true);
  const fetchSeqRef = useRef(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      fetchSeqRef.current += 1;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const loadAll = useCallback(async (opts?: { readonly silent?: boolean }) => {
    const seq = ++fetchSeqRef.current;
    if (!opts?.silent) setRefreshing(true);
    try {
      const resolvedId = pluginIdOverride
        || (await resolvePluginId({ adapter: 'qq' }).catch(() => undefined))
        || 'qq';
      if (!mountedRef.current || seq !== fetchSeqRef.current) return;
      const [rawStatus, rawProfiles, rawEndpoints, rawDrift] = await Promise.all([
        callPluginRpc<unknown>(resolvedId, 'status'),
        callPluginRpc<unknown>(resolvedId, 'qq-endpoint-profiles').catch(() => null),
        callConsoleRpc<unknown>('endpoint.list').catch(() => null),
        callPluginRpc<unknown>(resolvedId, 'endpoint-drift').catch(() => null),
      ]);
      if (!mountedRef.current || seq !== fetchSeqRef.current) return;
      setPluginId(resolvedId);
      setStatus(normalizeQqStatus(rawStatus));
      if (rawProfiles) setProfiles(normalizeQqProfiles(rawProfiles));
      if (rawEndpoints) setSummaries(normalizeEndpointSummaries(rawEndpoints));
      if (rawDrift) setDrift(normalizeQqDrift(rawDrift));
      setPageError(null);
    } catch (error) {
      if (!mountedRef.current || seq !== fetchSeqRef.current) return;
      setPageError(formatError(error));
    } finally {
      if (mountedRef.current && seq === fetchSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [pluginIdOverride]);

  useEffect(() => {
    if (hasInitialSnapshot) return;
    void loadAll();
  }, [hasInitialSnapshot, loadAll]);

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

  const selectedAccount = useMemo(() => {
    if (accounts.length === 0) return undefined;
    if (selectedKey) {
      const matched = accounts.find((acc) => accountKey(acc) === selectedKey);
      if (matched) return matched;
    }
    return accounts[0];
  }, [accounts, selectedKey]);

  const stats = useMemo(() => {
    let online = 0;
    let webhook = 0;
    let websocket = 0;
    let sandbox = 0;
    let starting = 0;
    let failed = 0;
    for (const acc of accounts) {
      const mode = resolveAccountMode(acc);
      if (mode === 'webhook' || mode === 'middleware') webhook += 1;
      else websocket += 1;
      if (resolveAccountSandbox(acc)) sandbox += 1;
      if (acc.summary?.connected) online += 1;
      else if (acc.summary?.lastError || acc.summary?.startFailure) failed += 1;
      else if (acc.desiredEnabled) starting += 1;
    }
    return {
      online,
      webhook,
      websocket,
      sandbox,
      starting,
      failed,
    };
  }, [accounts]);

  const casSnapshot = useCallback((): { readonly generation: number; readonly revision: number | null } | null => {
    if (status.generation === undefined) return null;
    return { generation: status.generation, revision: status.revision };
  }, [status.generation, status.revision]);

  const handleCopyUrl = useCallback(async (url: string, target: 'pipeline' | 'stage') => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedTarget(target);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedTarget(null);
      }, 1800);
    } catch {
      setCopiedTarget(null);
    }
  }, []);

  const promptMigrationConfirm = useCallback((runAction: () => Promise<void>) => {
    setMigrationPrompt({ run: runAction });
  }, []);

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
    const execute = async (confirmMigration: boolean) => {
      setBindBusy(true);
      try {
        const res = await callPluginRpc<{ message?: string }>(pluginId, 'qq-bind-kind', {
          value: kind,
          expectedGeneration: cas.generation,
          expectedRevision: cas.revision,
          ...(confirmMigration ? { confirmMigration: true } : {}),
        });
        setBindNotice(res?.message ?? msg.qrSavedBanner);
        await loadAll({ silent: true });
      } finally {
        if (mountedRef.current) setBindBusy(false);
      }
    };
    try {
      await execute(false);
    } catch (error) {
      if (isMigrationConflict(error) && status.canMigrate) {
        promptMigrationConfirm(() => execute(true));
        return;
      }
      setBindError(formatError(error));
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

  const openAddDrawer = () => {
    setDrawerValues(emptyQqFormValues());
    setDrawerError(null);
    setDrawerState({ mode: 'add' });
  };

  const openEditDrawer = (account: QqMergedAccount, mode: 'edit' | 'replace') => {
    setDrawerValues(formValuesFromAccount(account));
    setDrawerError(null);
    setDrawerState({ mode, account });
  };

  const handleDrawerSubmit = async (effectiveOp: 'add' | 'update' | 'replace') => {
    if (!drawerState) return;
    setDrawerError(null);
    setActionNotice(null);
    const checkMode = effectiveOp === 'add' ? 'add' : effectiveOp === 'replace' ? 'replace' : 'edit';
    const invalid = validateQqForm(drawerValues, checkMode, msg);
    if (invalid) {
      setDrawerError(invalid);
      return;
    }
    const cas = casSnapshot();
    const targetInstanceId = drawerState.account?.instanceId;
    if (!cas || !status.canManage || (effectiveOp !== 'add' && !targetInstanceId)) {
      setDrawerError(msg.qrUnavailableHint);
      return;
    }

    const execute = async (confirmMigration: boolean) => {
      setDrawerSubmitting(true);
      try {
        const payload = buildSavePayload(
          effectiveOp,
          drawerValues,
          { ...cas, ...(confirmMigration ? { confirmMigration: true } : {}) },
          effectiveOp === 'add' ? undefined : targetInstanceId,
        );
        const res = await callPluginRpc<{ message?: string }>(pluginId, 'qq-endpoint-save', payload);
        if (res?.message) setActionNotice(res.message);
        setSelectedKey(targetInstanceId ?? drawerValues.id.trim());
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
      setDrawerError(formatError(error));
    }
  };

  const handleToggleAccount = async (account: QqMergedAccount) => {
    const cas = casSnapshot();
    if (!cas || !account.instanceId) return;
    const key = accountKey(account);
    setRowError(null);
    setActionNotice(null);
    const execute = async (confirmMigration: boolean) => {
      setRowBusyKey(key);
      try {
        const action = account.desiredEnabled ? 'endpoint-stop' : 'endpoint-start';
        await callPluginRpc<unknown>(pluginId, action, {
          instanceId: account.instanceId,
          expectedGeneration: cas.generation,
          expectedRevision: cas.revision,
          ...(confirmMigration ? { confirmMigration: true } : {}),
        });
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
      setRowError(formatError(error));
    }
  };

  const handleTestAccount = async (account: QqMergedAccount) => {
    const key = accountKey(account);
    const endpointKey = account.canonicalId ?? account.id;
    setRowError(null);
    setProbeBusyKey(key);
    try {
      const res = await testQqEndpoint(status.adapterKey || 'qq', endpointKey);
      const reachable = Boolean(res?.reachable);
      const connected = Boolean(res?.connected);
      const ok = reachable || connected;
      const message = res?.message || (ok ? msg.testPassed : msg.testFailed);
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
    } catch (error) {
      if (!mountedRef.current) return;
      setTestFeedback((prev) => ({
        ...prev,
        [key]: {
          accountKey: key,
          ...(account.instanceId ? { instanceId: account.instanceId } : {}),
          endpointKey,
          ok: false,
          reachable: false,
          connected: false,
          message: formatError(error),
          testedAt: Date.now(),
        },
      }));
    } finally {
      if (mountedRef.current) setProbeBusyKey(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget?.instanceId) return;
    const cas = casSnapshot();
    if (!cas) throw new Error(msg.qrUnavailableHint);
    const removedKey = accountKey(deleteTarget);
    const execute = async (confirmMigration: boolean) => {
      await callPluginRpc<unknown>(pluginId, 'endpoint-remove', {
        instanceId: deleteTarget.instanceId,
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
        ...(confirmMigration ? { confirmMigration: true } : {}),
      });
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
        for (const entry of targets) {
          await importQqEndpoint(pluginId, {
            id: entry.id,
            start: entry.desiredEnabled ?? false,
            expectedGeneration: cas.generation,
            expectedRevision: cas.revision,
            ...(confirmMigration ? { confirmMigration: true } : {}),
          });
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
      setRowError(formatError(error));
    }
  };

  const handleWriteback = async () => {
    if (accounts.length === 0) return;
    setRowError(null);
    setActionNotice(null);
    setDriftBusy(true);
    try {
      const res = await writebackQqEndpoints(pluginId, {
        ids: accounts.map((acc) => acc.id),
        ...(status.generation !== undefined ? { expectedGeneration: status.generation } : {}),
      });
      setActionNotice(res?.message ?? msg.driftWritebackSuccess);
      await loadAll({ silent: true });
    } catch (error) {
      setRowError(formatError(error));
    } finally {
      if (mountedRef.current) setDriftBusy(false);
    }
  };

  const handleDefaultMigrationConfirm = async () => {
    const cas = casSnapshot();
    if (!cas) return;
    const firstAccount = accounts[0];
    if (firstAccount?.instanceId) {
      await callPluginRpc<unknown>(pluginId, 'qq-endpoint-save', {
        operation: 'update',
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
      await importQqEndpoint(pluginId, {
        id: status.configured[0].id,
        start: false,
        expectedGeneration: cas.generation,
        expectedRevision: cas.revision,
        confirmMigration: true,
      });
      await loadAll({ silent: true });
    }
  };

  const qrPreviewSrc = status.bind.scanUrl ? resolveQrPreviewSrc(status.bind.scanUrl) : null;
  const elapsedSec = status.bind.startedAt
    ? Math.max(0, Math.floor((nowMs - status.bind.startedAt) / 1000))
    : 0;
  const remainingSec = Math.max(0, ESTIMATED_BIND_TTL_SEC - elapsedSec);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const heroStatus = useMemo(() => {
    if (stats.online > 0) {
      return { label: msg.heroStatusOnline, tone: 'online' as const, pulse: true };
    }
    if (stats.failed > 0) {
      return { label: msg.heroStatusAttention, tone: 'warning' as const, pulse: true };
    }
    if (stats.starting > 0) {
      return { label: msg.heroStatusConnecting, tone: 'warning' as const, pulse: true };
    }
    return { label: msg.heroStatusIdle, tone: 'idle' as const, pulse: false };
  }, [msg, stats.failed, stats.online, stats.starting]);

  const activeMode: QqConnectionMode = selectedAccount ? resolveAccountMode(selectedAccount) : previewMode;
  const activeSandbox = selectedAccount ? resolveAccountSandbox(selectedAccount) : false;
  const activeBotKind: QqBotKind = selectedAccount ? resolveAccountBotKind(selectedAccount) : 'public';
  const activeProfile = selectedAccount?.profile;
  const activeAppId = selectedAccount
    ? (activeProfile?.appid ?? selectedAccount.values.appid ?? '—')
    : '—';
  const activeWebhookPath = selectedAccount
    ? (activeProfile?.webhookPath ?? selectedAccount.values.webhookPath ?? '/qq/webhook')
    : '/qq/webhook';
  const activeWebhookUrl = buildWebhookPreviewUrl(origin, activeWebhookPath);
  const activeGatewayHost = formatHostLabel(
    selectedAccount ? (activeProfile?.gatewayUrl ?? selectedAccount.values.gatewayUrl) : undefined,
    activeSandbox ? 'sandbox.api.sgroup.qq.com' : 'api.sgroup.qq.com',
  );
  const activeStreaming = selectedAccount
    ? (activeProfile?.streaming ?? (selectedAccount.values.streaming !== 'false'))
    : true;
  const isHttpMode = activeMode === 'webhook' || activeMode === 'middleware';
  const activeConnected = Boolean(selectedAccount?.summary?.connected);
  const activeFailed = Boolean(selectedAccount?.summary?.lastError || selectedAccount?.summary?.startFailure);
  const activeDesired = Boolean(selectedAccount?.desiredEnabled);

  const pipelineSteps = useMemo<readonly PipelineStep[]>(() => {
    const platformStatus: PipelineStepStatus = activeConnected
      ? 'ready'
      : activeFailed
        ? 'danger'
        : activeSandbox
          ? 'warning'
          : 'idle';
    const transportStatus: PipelineStepStatus = activeConnected
      ? 'active'
      : activeFailed
        ? 'danger'
        : activeDesired
          ? 'warning'
          : 'idle';
    const authStatus: PipelineStepStatus = activeAppId !== '—'
      ? (activeConnected ? 'ready' : 'active')
      : 'idle';
    const dispatchStatus: PipelineStepStatus = activeConnected
      ? 'ready'
      : activeDesired
        ? 'active'
        : 'idle';

    return [
      {
        id: 'platform',
        icon: <IconCloud />,
        title: msg.pipePlatformTitle,
        subtitle: activeSandbox ? msg.pipePlatformSandbox : msg.pipePlatformProd,
        value: activeGatewayHost,
        status: platformStatus,
      },
      {
        id: 'transport',
        icon: isHttpMode ? <IconWebhook /> : <IconRadio />,
        title: isHttpMode ? msg.pipeTransportWebhookTitle : msg.pipeTransportWsTitle,
        subtitle: isHttpMode ? msg.pipeTransportWebhookSub : msg.pipeTransportWsSub,
        value: isHttpMode ? activeWebhookUrl : 'wss://api.sgroup.qq.com/websocket',
        status: transportStatus,
        action: isHttpMode ? (
          <Button
            type="button"
            variant="white"
            size="sm"
            onClick={() => void handleCopyUrl(activeWebhookUrl, 'pipeline')}
            className="console-touch"
          >
            {copiedTarget === 'pipeline' ? <IconCheck /> : <IconCopy />}
            {copiedTarget === 'pipeline' ? msg.formCopiedUrl : msg.pipeCopyCallback}
          </Button>
        ) : undefined,
      },
      {
        id: 'auth',
        icon: <IconShield />,
        title: msg.pipeAuthTitle,
        subtitle: isHttpMode ? msg.pipeAuthWebhookSub : msg.pipeAuthWsSub,
        value: activeAppId !== '—' ? `AppID ${activeAppId}` : msg.pipeAuthUnbound,
        status: authStatus,
      },
      {
        id: 'dispatch',
        icon: <IconMessage />,
        title: msg.pipeDispatchTitle,
        subtitle: activeBotKind === 'private' ? msg.pipeDispatchPrivate : msg.pipeDispatchPublic,
        value: activeStreaming ? msg.pipeDispatchStreaming : msg.pipeDispatchStandard,
        status: dispatchStatus,
      },
    ];
  }, [
    activeAppId,
    activeBotKind,
    activeConnected,
    activeDesired,
    activeFailed,
    activeGatewayHost,
    activeSandbox,
    activeStreaming,
    activeWebhookUrl,
    copiedTarget,
    handleCopyUrl,
    isHttpMode,
    msg,
  ]);

  const qrStageStatus = useMemo((): { readonly label: string; readonly tone: WorkbenchStatusTone; readonly pulse: boolean } => {
    switch (status.bind.state) {
      case 'waiting':
      case 'binding':
        return { label: msg.qrStageStatusWaiting, tone: 'warning', pulse: true };
      case 'scanned':
        return { label: msg.qrStageStatusScanned, tone: 'online', pulse: true };
      case 'saved':
        return { label: msg.qrStageStatusSaved, tone: 'online', pulse: false };
      case 'expired':
        return { label: msg.qrStageStatusExpired, tone: 'warning', pulse: false };
      case 'cancelled':
        return { label: msg.qrStageStatusCancelled, tone: 'idle', pulse: false };
      case 'failed':
        return { label: msg.qrStageStatusFailed, tone: 'danger', pulse: false };
      default:
        return { label: msg.qrStageStatusIdle, tone: 'idle', pulse: false };
    }
  }, [msg, status.bind.state]);

  const renderQrStageCard = (isPrimaryOnboarding: boolean) => {
    const isWaiting = status.bind.state === 'waiting' || status.bind.state === 'binding';
    const isScanned = status.bind.state === 'scanned';
    const qrErrorText = bindError ?? status.bind.error;

    if (isScanned) {
      return (
        <QrStageCard
          title={msg.qrScannedTitle}
          description={msg.qrScannedDesc.replace('{endpoint}', status.bind.endpointId ?? 'qq-bot')}
          status={qrStageStatus}
          qrContent={qrPreviewSrc ? <img src={qrPreviewSrc} alt={msg.qrAlt} /> : undefined}
          actions={(
            <ContentStack gap="stack" className="w-full">
              <Grid min="13rem">
                <div className="rounded-sub bg-sunken p-4 text-left flex flex-col gap-2">
                  <span className="text-sm font-medium text-foreground">{msg.kindPublicLabel}</span>
                  <span className="text-xs text-muted-foreground">{msg.qrPublicHint}</span>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    loading={bindBusy}
                    onClick={() => void handleChooseBindKind('public')}
                    className="console-touch"
                  >
                    {msg.qrChoosePublic}
                  </Button>
                </div>
                <div className="rounded-sub bg-sunken p-4 text-left flex flex-col gap-2">
                  <span className="text-sm font-medium text-foreground">{msg.kindPrivateLabel}</span>
                  <span className="text-xs text-muted-foreground">{msg.qrPrivateHint}</span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={bindBusy}
                    onClick={() => void handleChooseBindKind('private')}
                    className="console-touch"
                  >
                    {msg.qrChoosePrivate}
                  </Button>
                </div>
              </Grid>
              <ContentStack direction="row" justify="center">
                <Button
                  type="button"
                  variant="destructive-outline"
                  size="sm"
                  disabled={bindBusy}
                  onClick={() => void handleCancelBind()}
                  className="console-touch"
                >
                  {msg.qrCancelButton}
                </Button>
              </ContentStack>
            </ContentStack>
          )}
          footer={msg.qrFooterNote}
        />
      );
    }

    return (
      <QrStageCard
        title={isWaiting ? msg.qrWaitingTitle : msg.qrStageTitle}
        description={isWaiting ? msg.qrWaitingDesc : msg.qrIdleHint}
        status={qrStageStatus}
        qrContent={qrPreviewSrc ? <img src={qrPreviewSrc} alt={msg.qrAlt} /> : undefined}
        countdown={
          isWaiting && status.bind.startedAt
            ? `${msg.qrElapsedPrefix} ${elapsedSec}${msg.qrSecondsSuffix} / ~${remainingSec}${msg.qrSecondsSuffix}`
            : undefined
        }
        actions={
          isWaiting ? (
            <>
              {status.bind.scanUrl ? (
                <Button asChild variant="secondary" size="sm">
                  <a
                    href={status.bind.scanUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="console-touch"
                  >
                    <IconExternalLink />
                    {msg.qrOpenInApp}
                  </a>
                </Button>
              ) : null}
              <Button
                type="button"
                variant="destructive-outline"
                size="sm"
                loading={bindBusy}
                onClick={() => void handleCancelBind()}
                className="console-touch"
              >
                {msg.qrCancelButton}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant={isPrimaryOnboarding ? 'primary' : 'secondary'}
                size="sm"
                loading={bindBusy}
                disabled={bindBusy || !status.canManage}
                onClick={() => void handleStartQrBind()}
                className="console-touch"
              >
                <IconQrCode />
                {bindBusy ? msg.qrStartingButton : msg.qrStartButton}
              </Button>
              {isPrimaryOnboarding ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={openAddDrawer}
                  className="console-touch"
                >
                  <IconSliders />
                  {msg.emptyManualCta}
                </Button>
              ) : null}
            </>
          )
        }
        footer={
          qrErrorText || bindNotice || status.bind.state === 'expired' || status.bind.state === 'cancelled' ? (
            <ContentStack gap="tight">
              {qrErrorText ? (
                <Alert variant="destructive" role="alert">
                  <AlertDescription>{qrErrorText}</AlertDescription>
                </Alert>
              ) : null}
              {bindNotice ? (
                <Alert variant={status.bind.state === 'saved' ? 'success' : 'default'}>
                  <AlertDescription>{bindNotice}</AlertDescription>
                </Alert>
              ) : null}
              {status.bind.state === 'expired' ? (
                <Alert variant="warning">
                  <AlertDescription>{msg.qrExpiredBanner}</AlertDescription>
                </Alert>
              ) : null}
              {status.bind.state === 'cancelled' ? (
                <Alert>
                  <AlertDescription>{msg.qrCancelledBanner}</AlertDescription>
                </Alert>
              ) : null}
            </ContentStack>
          ) : msg.qrFooterNote
        }
      />
    );
  };

  if (loading) {
    return <LoadingBlock label={msg.loadingLabel} lines={4} />;
  }

  const selectedMode = selectedAccount ? resolveAccountMode(selectedAccount) : 'websocket';
  const selectedBotKind = selectedAccount ? resolveAccountBotKind(selectedAccount) : 'public';
  const selectedSandbox = selectedAccount ? resolveAccountSandbox(selectedAccount) : false;
  const selectedProfile = selectedAccount?.profile;
  const selectedAppId = selectedAccount ? (selectedProfile?.appid ?? selectedAccount.values.appid ?? '—') : '—';
  const selectedLogLevel = selectedAccount ? (selectedProfile?.logLevel ?? selectedAccount.values.logLevel ?? 'off') : 'off';
  const selectedWebhookPath = selectedAccount
    ? (selectedProfile?.webhookPath ?? selectedAccount.values.webhookPath ?? '/qq/webhook')
    : '/qq/webhook';
  const selectedWebhookUrl = buildWebhookPreviewUrl(origin, selectedWebhookPath);
  const selectedIntents = selectedAccount ? resolveAccountIntents(selectedAccount, selectedBotKind) : [];
  const selectedIntentSet = new Set<string>(selectedIntents);
  const selectedStreaming = selectedAccount
    ? (selectedProfile?.streaming ?? (selectedAccount.values.streaming !== 'false'))
    : true;
  const selectedStreamingInterval = selectedAccount
    ? (selectedProfile?.streamingIntervalMs ?? (selectedAccount.values.streamingIntervalMs || '500'))
    : '500';
  const selectedEffectivePrefix = selectedAccount
    ? (selectedProfile?.commandPrefix !== undefined ? selectedProfile.commandPrefix : selectedAccount.values.commandPrefix)
    : undefined;
  const selectedPrefixText = selectedEffectivePrefix === undefined
    ? msg.prefixInherited
    : selectedEffectivePrefix === ''
      ? msg.prefixDisabled
      : selectedEffectivePrefix;
  const selectedStatsText = selectedAccount?.summary?.messageStats
    ? `↑ ${selectedAccount.summary.messageStats.sent} · ↓ ${selectedAccount.summary.messageStats.received}`
    : '—';
  const selectedKeyResolved = selectedAccount ? accountKey(selectedAccount) : '';
  const selectedBusy = Boolean(selectedKeyResolved && rowBusyKey === selectedKeyResolved);
  const selectedProbeBusy = Boolean(selectedKeyResolved && probeBusyKey === selectedKeyResolved);
  const selectedFeedback = selectedKeyResolved ? testFeedback[selectedKeyResolved] : undefined;
  const selectedLastError = selectedAccount?.summary?.lastError?.message
    ?? (selectedAccount?.summary?.startFailure?.code
      ? `${msg.statusFailed}: ${selectedAccount.summary.startFailure.code}`
      : undefined);
  const selectedChatHref = selectedAccount ? buildScopeChatHref(selectedAccount.id) : '/scope/qq';

  const stageKvItems: KeyValueItem[] = selectedAccount
    ? [
        { key: 'appid', label: msg.fieldAppId, value: <CodeText>{selectedAppId}</CodeText> },
        { key: 'mode', label: msg.fieldMode, value: modeLabel(selectedMode, msg) },
        { key: 'kind', label: msg.fieldKind, value: selectedBotKind === 'private' ? msg.kindPrivateLabel : msg.kindPublicLabel },
        { key: 'env', label: msg.fieldEnvironment, value: selectedSandbox ? msg.envSandboxFull : msg.envProdFull },
        { key: 'prefix', label: msg.fieldPrefix, value: <CodeText>{selectedPrefixText}</CodeText>, muted: selectedEffectivePrefix === undefined },
        { key: 'logLevel', label: msg.fieldLogLevel, value: <CodeText>{selectedLogLevel}</CodeText> },
        {
          key: 'streaming',
          label: msg.fieldStreaming,
          value: selectedStreaming
            ? `${msg.streamingEnabled} (${selectedStreamingInterval}ms)`
            : msg.streamingDisabled,
        },
        { key: 'stats', label: msg.fieldStats, value: selectedStatsText },
      ]
    : [];

  if (selectedAccount && (selectedMode === 'webhook' || selectedMode === 'middleware')) {
    stageKvItems.push({
      key: 'webhook',
      label: msg.fieldWebhookPreview,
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
            {copiedTarget === 'stage' ? <IconCheck /> : <IconCopy />}
            {copiedTarget === 'stage' ? msg.formCopiedUrl : msg.formCopyUrl}
          </Button>
        </ContentStack>
      ),
    });
  }
  if (selectedAccount && (selectedProfile?.gatewayUrl || selectedAccount.values.gatewayUrl)) {
    stageKvItems.push({
      key: 'gateway',
      label: msg.fieldCustomGateway,
      value: <CodeText className="break-all">{selectedProfile?.gatewayUrl ?? selectedAccount.values.gatewayUrl}</CodeText>,
    });
  }
  if (selectedAccount && selectedProfile?.streamProxy) {
    stageKvItems.push({
      key: 'proxy',
      label: msg.fieldLoopbackProxy,
      value: <CodeText>{`127.0.0.1:${selectedProfile.streamProxy.port} (${selectedProfile.streamProxy.serverName})`}</CodeText>,
    });
  }

  return (
    <ContentStack gap="section">
      <WorkbenchHero
        tone="emerald"
        icon={<IconQqBot />}
        title={msg.heroTitle}
        subtitle={msg.heroSubtitle}
        status={heroStatus}
        badges={(
          <>
            <Badge variant="outline">Open Platform v2</Badge>
            {stats.sandbox > 0 ? <Badge variant="warning">{msg.heroSandboxTag}</Badge> : null}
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
              <IconRefresh />
              {msg.refresh}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={openAddDrawer}
              className="console-touch"
            >
              <IconPlus />
              {msg.heroConnectButton}
            </Button>
          </>
        )}
        metrics={[
          {
            label: msg.metricOnline,
            value: stats.online,
            hint: `${msg.metricTotalPrefix} ${accounts.length} ${msg.metricTotalSuffix}`.trim(),
            tone: stats.online > 0 ? 'success' : 'default',
          },
          {
            label: msg.metricWebhook,
            value: stats.webhook,
            hint: msg.metricWebhookHint,
            tone: stats.webhook > 0 ? 'primary' : 'default',
          },
          {
            label: msg.metricWebsocket,
            value: stats.websocket,
            hint: msg.metricWebsocketHint,
            tone: stats.websocket > 0 ? 'primary' : 'default',
          },
          {
            label: msg.metricSandbox,
            value: stats.sandbox,
            hint: msg.metricSandboxHint,
            tone: stats.sandbox > 0 ? 'warning' : 'default',
          },
        ]}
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
            ? `${selectedAccount.id} · ${activeSandbox ? msg.envSandboxFull : msg.envProdFull} · ${modeLabel(activeMode, msg)}`
            : msg.pipelineDefaultDesc
        }
        actions={(
          <ContentStack direction="row" gap="tight" align="center" wrap>
            {!selectedAccount ? (
              <>
                <Chip
                  pressed={previewMode === 'websocket'}
                  onPressedChange={() => setPreviewMode('websocket')}
                >
                  {msg.pipelinePreviewWs}
                </Chip>
                <Chip
                  pressed={previewMode === 'webhook'}
                  onPressedChange={() => setPreviewMode('webhook')}
                >
                  {msg.pipelinePreviewWebhook}
                </Chip>
              </>
            ) : null}
            <Badge variant={activeSandbox ? 'warning' : 'success'}>
              {activeSandbox ? msg.pipelineSandboxBadge : msg.pipelineProdBadge}
            </Badge>
          </ContentStack>
        )}
        steps={pipelineSteps}
      />

      <MasterDetailWorkbench
        railWidth="default"
        railHeader={(
          <div className="flex items-center justify-between gap-2">
            <span className="text-md font-medium text-foreground">{msg.railHeading}</span>
            <Badge variant="neutral">{accounts.length}</Badge>
          </div>
        )}
        rail={
          accounts.length === 0 ? (
            <EmptyState
              compact
              illustration="generic"
              title={msg.railEmptyTitle}
              description={msg.railEmptyDesc}
            />
          ) : (
            <div className="flex flex-col gap-1">
              {accounts.map((account) => {
                const key = accountKey(account);
                const mode = resolveAccountMode(account);
                const sandbox = resolveAccountSandbox(account);
                const appid = account.profile?.appid ?? account.values.appid ?? '—';
                const busy = Boolean(rowBusyKey && rowBusyKey === key);
                const isSelected = selectedKeyResolved === key;

                return (
                  <BotRailItem
                    key={key}
                    icon={<IconQqBot />}
                    title={account.id}
                    subtitle={appid !== '—' ? appid : msg.railAppIdUnset}
                    status={{
                      tone: railStatusTone(account),
                      pulse: railStatusPulse(account),
                      label: accountStatusLabel(account, msg),
                    }}
                    badge={(
                      <div className="inline-flex items-center gap-1">
                        <Badge variant={sandbox ? 'warning' : 'success'}>
                          {sandbox ? msg.envBadgeSandbox : msg.envBadgeProd}
                        </Badge>
                        <Badge variant="neutral">{modeShortBadge(mode, msg)}</Badge>
                      </div>
                    )}
                    actions={
                      account.instanceId && status.canManage ? (
                        <Switch
                          checked={account.desiredEnabled}
                          disabled={busy}
                          aria-label={msg.railSwitchAria.replace('{id}', account.id)}
                          onCheckedChange={() => void handleToggleAccount(account)}
                        />
                      ) : undefined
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
            <IconPlus />
            {msg.railAddButton}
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
                            <Badge variant={selectedSandbox ? 'warning' : 'success'}>
                              {selectedSandbox ? msg.envBadgeSandbox : msg.envBadgeProd}
                            </Badge>
                            <Badge variant="info">{modeShortBadge(selectedMode, msg)}</Badge>
                            <Badge variant="outline">
                              {selectedBotKind === 'private' ? msg.kindBadgePrivate : msg.kindBadgePublic}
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
                                {selectedAccount.desiredEnabled ? <IconSquare /> : <IconPlay />}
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
                              <IconActivity />
                              {msg.actionTest}
                            </Button>

                            <Button asChild variant="white" size="sm">
                              <a
                                href={selectedChatHref}
                                onClick={(event) => handleScopeLinkClick(selectedChatHref, event)}
                                className="console-touch"
                              >
                                <IconMessage />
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
                                <IconPencil />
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
                                <IconKeyRound />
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
                                <IconTrash />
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
                        <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
                          <ContentStack direction="row" gap="tight" align="center">
                            <CardTitle>{msg.intentsCardTitle}</CardTitle>
                            <Badge variant="info">
                              <span className="tabular-nums">{`${selectedIntents.length} / ${ALL_QQ_INTENTS.length}`}</span>
                            </Badge>
                          </ContentStack>
                          {selectedAccount.instanceId && status.canUpdate ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => openEditDrawer(selectedAccount, 'edit')}
                              className="console-touch"
                            >
                              <IconSliders />
                              {msg.intentsAdjustBtn}
                            </Button>
                          ) : null}
                        </ContentStack>
                      </CardHeader>

                      <CardContent>
                        <Grid min="15rem">
                          {ALL_QQ_INTENTS.map((intent) => {
                            const active = selectedIntentSet.has(intent.id);
                            return (
                              <div
                                key={intent.id}
                                className={
                                  active
                                    ? 'rounded-sub bg-ok-bg p-3 flex items-center justify-between gap-2'
                                    : 'rounded-sub bg-sunken p-3 flex items-center justify-between gap-2'
                                }
                              >
                                <div className="min-w-0 flex flex-col gap-1">
                                  <span className="text-sm font-medium text-foreground truncate">
                                    {locale === 'en' ? intent.shortEn : intent.shortZh}
                                  </span>
                                  <CodeText className="text-xs truncate">{intent.id}</CodeText>
                                </div>
                                <Badge variant={active ? 'success' : 'neutral'}>
                                  {active ? msg.intentActive : msg.intentOff}
                                </Badge>
                              </div>
                            );
                          })}
                        </Grid>
                      </CardContent>
                    </Card>

                    {renderQrStageCard(false)}
                  </>
                ) : (
                  renderQrStageCard(true)
                )}
              </ContentStack>
            </TabsContent>

            <TabsContent value="guide">
              <ContentStack gap="stack">
                <Card>
                  <CardHeader>
                    <CardTitle>{msg.guideChecklistTitle}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <Grid min="16rem">
                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <span className="text-md font-medium text-foreground">{msg.guideIpTitle}</span>
                        <span className="text-sm text-muted-foreground">{msg.guideIpDesc}</span>
                      </div>
                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <span className="text-md font-medium text-foreground">{msg.guideWebhookTitle}</span>
                        <span className="text-sm text-muted-foreground">{msg.guideWebhookDesc}</span>
                      </div>
                      <div className="rounded-sub bg-sunken p-4 flex flex-col gap-2">
                        <span className="text-md font-medium text-foreground">{msg.guideSandboxTitle}</span>
                        <span className="text-sm text-muted-foreground">{msg.guideSandboxDesc}</span>
                      </div>
                    </Grid>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>{msg.guideLinksTitle}</CardTitle>
                  </CardHeader>
                  <CardFooter>
                    <ContentStack direction="row" gap="tight" wrap>
                      <Button asChild variant="secondary" size="sm">
                        <a
                          href={QQ_OPEN_PLATFORM_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="console-touch"
                        >
                          <IconExternalLink />
                          {msg.guideOpenPlatformLink}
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
                            <IconExternalLink />
                            {msg.guideDocsLink}
                          </a>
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
              ? msg.dialogReplaceTitle
              : msg.dialogEditTitle
        }
        description={
          drawerState?.mode === 'add'
            ? msg.drawerAddDesc
            : drawerState?.mode === 'replace'
              ? msg.dialogReplaceDesc
              : msg.dialogEditDesc
        }
      >
        {drawerState ? (
          <QqAccountForm
            mode={drawerState.mode}
            values={drawerValues}
            onChange={setDrawerValues}
            onSubmit={handleDrawerSubmit}
            onCancel={() => setDrawerState(null)}
            submitting={drawerSubmitting}
            error={drawerError}
            originalId={drawerState.account?.id}
            originalAppid={drawerState.account?.profile?.appid ?? drawerState.account?.values.appid}
            secretConfigured={Boolean(drawerState.account?.values.secret)}
            submitLabel={
              drawerState.mode === 'add'
                ? msg.manualSubmitAdd
                : drawerState.mode === 'replace'
                  ? msg.dialogSaveReplace
                  : msg.dialogSaveUpdate
            }
            replaceLabel={msg.dialogSaveReplace}
            idPrefix={drawerState.mode === 'add' ? 'qq-add' : 'qq-edit'}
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
        cancelLabel={msg.dialogCancel}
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
        cancelLabel={msg.dialogCancel}
        onConfirm={async () => {
          if (migrationPrompt) {
            await migrationPrompt.run();
          }
        }}
      />
    </ContentStack>
  );
}
