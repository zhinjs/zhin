import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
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
  ConfirmDialog,
  ContentStack,
  EmptyState,
  ErrorAlert,
  Grid,
  Input,
  KeyValueList,
  MasterDetailWorkbench,
  PipelineFlow,
  ProgressMeter,
  Section,
  Skeleton,
  StatusDot,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tile,
  WorkbenchHero,
  usePageChrome,
  type BotRailItemStatus,
  type PipelineStep,
} from '@zhin.js/console-ui';
import { AccountDialog, type AccountDialogEditorState } from './AccountDialog.js';
import { pickText, useLocale } from './i18n.js';
import {
  ActivityIcon,
  BellRingIcon,
  CheckIcon,
  CopyIcon,
  FolderGitIcon,
  GaugeIcon,
  GitBranchIcon,
  GithubMarkIcon,
  MessageSquareIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshIcon,
  ShieldCheckIcon,
  SparklesIcon,
  SquareIcon,
  TrashIcon,
  UnlinkIcon,
  WebhookIcon,
} from './icons.js';
import {
  buildWebhookCallbackUrl,
  callConsoleRpc,
  callPluginRpc,
  copyText,
  describeConsoleError,
  formatTimeRemaining,
  formatTimestamp,
  resolveGithubPluginId,
} from './rpc.js';
import { githubWorkbenchStyles } from './styles.js';
import { SubscriptionDialog } from './SubscriptionDialog.js';
import type {
  AdapterConsoleConnectionTest,
  AdapterConsoleStatusResponse,
  AdapterDriftReport,
  AdapterMutationResult,
  AdapterRuntimeEndpointView,
  GitHubInstallationSummary,
  GithubEndpointWorkbenchView,
  GithubOAuthUserSummary,
  GithubSubscriptionSummary,
  GithubWebhookEventRecord,
  GithubWorkbenchResponse,
  VerifyAppResult,
  WorkbenchLocale,
} from './types.js';

export interface GithubWorkbenchPageProps {
  readonly refreshKey?: string | number;
  readonly initialStatus?: Partial<AdapterConsoleStatusResponse> | null;
  readonly initialWorkbench?: Partial<GithubWorkbenchResponse> | null;
  readonly initialDrift?: Partial<AdapterDriftReport> | null;
}

type ConfirmState =
  | {
      kind: 'remove-account';
      endpointId: string;
      instanceId: string;
    }
  | {
      kind: 'remove-subscription';
      subscription: GithubSubscriptionSummary;
    }
  | {
      kind: 'oauth-unbind';
      user: GithubOAuthUserSummary;
    }
  | {
      kind: 'confirm-migration';
      ids: string[];
      run: () => Promise<void>;
    };

interface EndpointTestState {
  readonly endpointId: string;
  readonly result: AdapterConsoleConnectionTest;
  readonly testedAt: number;
}

export function buildScopeChatHref(endpointId: string): string {
  return `/scope/github/${encodeURIComponent(endpointId)}`;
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

function tokenStatusBadge(
  status: GitHubInstallationSummary['tokenStatus'],
  locale: WorkbenchLocale,
): { label: string; variant: 'success' | 'warning' | 'destructive' | 'secondary' } {
  switch (status) {
    case 'valid':
      return { label: pickText(locale, 'Token 有效', 'Token Valid'), variant: 'success' };
    case 'expiring':
      return { label: pickText(locale, '即将过期', 'Expiring'), variant: 'warning' };
    case 'expired':
      return { label: pickText(locale, '已过期', 'Expired'), variant: 'destructive' };
    default:
      return { label: pickText(locale, '未缓存', 'Not Cached'), variant: 'secondary' };
  }
}

function webhookOutcomeBadge(
  outcome: GithubWebhookEventRecord['outcome'],
  locale: WorkbenchLocale,
): { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' } {
  switch (outcome) {
    case 'admitted_inbound':
      return { label: pickText(locale, '已入站处理', 'Admitted'), tone: 'ok' };
    case 'platform_event':
      return { label: pickText(locale, '平台事件', 'Platform'), tone: 'ok' };
    case 'invalid_signature':
      return { label: pickText(locale, '签名无效', 'Bad Signature'), tone: 'danger' };
    case 'bad_request':
      return { label: pickText(locale, '请求异常', 'Bad Request'), tone: 'warn' };
    case 'unconfigured':
      return { label: pickText(locale, '未配 Secret', 'Unconfigured'), tone: 'warn' };
    case 'dispatch_failed':
      return { label: pickText(locale, '分发失败', 'Dispatch Failed'), tone: 'danger' };
  }
}

function accountStateDisplay(
  rt: AdapterRuntimeEndpointView | undefined,
  wb: GithubEndpointWorkbenchView | undefined,
  locale: WorkbenchLocale,
): { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' | 'progress' } {
  if (rt?.retiring) return { label: pickText(locale, '正在关闭', 'Retiring'), tone: 'warn' };
  if (rt?.startPhase === 'retrying' || wb?.startPhase === 'retrying') {
    return { label: pickText(locale, '重连中', 'Retrying'), tone: 'progress' };
  }
  if (rt?.startPhase === 'failed' || wb?.startPhase === 'failed' || wb?.startFailure || rt?.startFailure) {
    return { label: pickText(locale, '启动失败', 'Failed'), tone: 'danger' };
  }
  if (wb?.started && wb?.open) {
    return { label: pickText(locale, '运行中', 'Online'), tone: 'ok' };
  }
  if (rt?.desiredEnabled || wb?.desiredEnabled) {
    return { label: pickText(locale, '启动中', 'Starting'), tone: 'progress' };
  }
  return { label: pickText(locale, '已停止', 'Stopped'), tone: 'neutral' };
}

function toRailStatus(
  state: ReturnType<typeof accountStateDisplay>,
): BotRailItemStatus {
  switch (state.tone) {
    case 'ok':
      return { label: state.label, tone: 'online', pulse: true };
    case 'progress':
      return { label: state.label, tone: 'warning', pulse: true };
    case 'warn':
      return { label: state.label, tone: 'warning', pulse: false };
    case 'danger':
      return { label: state.label, tone: 'danger', pulse: false };
    default:
      return { label: state.label, tone: 'idle', pulse: false };
  }
}

function eventChipPresentation(event: string): { label: string; tone?: 1 | 2 | 3 | 4 | 5 } {
  switch (event) {
    case 'pull_request':
      return { label: 'PR', tone: 1 };
    case 'issue':
      return { label: 'Issue', tone: 4 };
    case 'push':
      return { label: 'Push', tone: 3 };
    case 'release':
      return { label: 'Release', tone: 2 };
    case 'review':
    case 'pull_request_review':
      return { label: 'Review', tone: 5 };
    case 'star':
      return { label: 'Star', tone: 5 };
    case 'fork':
      return { label: 'Fork', tone: 2 };
    case 'unstar':
      return { label: 'Unstar' };
    default:
      return { label: event };
  }
}

export default function GithubWorkbench({
  refreshKey,
  initialStatus,
  initialWorkbench,
  initialDrift,
}: GithubWorkbenchPageProps) {
  const { locale } = useLocale();
  const [pluginId, setPluginId] = useState<string>('github');
  const [pluginIdReady, setPluginIdReady] = useState(false);

  const hasInitialPayload =
    initialStatus !== undefined || initialWorkbench !== undefined || initialDrift !== undefined;
  const [status, setStatus] = useState<AdapterConsoleStatusResponse | null>(
    (initialStatus as AdapterConsoleStatusResponse | null | undefined) ?? null,
  );
  const [workbench, setWorkbench] = useState<GithubWorkbenchResponse | null>(
    (initialWorkbench as GithubWorkbenchResponse | null | undefined) ?? null,
  );
  const [drift, setDrift] = useState<AdapterDriftReport | null>(
    (initialDrift as AdapterDriftReport | null | undefined) ?? null,
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!hasInitialPayload);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);

  const [selectedEndpointId, setSelectedEndpointId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<string>('subscriptions');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [endpointTest, setEndpointTest] = useState<EndpointTestState | null>(null);

  const [accountDialogOpen, setAccountDialogOpen] = useState(false);
  const [editorState, setEditorState] = useState<AccountDialogEditorState | null>(null);

  const [subscriptionDialogOpen, setSubscriptionDialogOpen] = useState(false);
  const [subscriptionDefaultRepo, setSubscriptionDefaultRepo] = useState<string | undefined>(undefined);
  const [editingSubscription, setEditingSubscription] = useState<GithubSubscriptionSummary | null>(null);

  const [repoFilter, setRepoFilter] = useState('');
  const [onlySelectedAccountRepos, setOnlySelectedAccountRepos] = useState(false);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);

  const latestStatusRef = useRef<AdapterConsoleStatusResponse | null>(null);
  latestStatusRef.current = status;

  useEffect(() => {
    const controller = new AbortController();
    void resolveGithubPluginId(controller.signal).then((id) => {
      if (!controller.signal.aborted) {
        setPluginId(id);
        setPluginIdReady(true);
      }
    });
    return () => controller.abort();
  }, []);

  const loadAll = useCallback(
    async (explicit = false) => {
      if (!pluginIdReady) return;
      if (explicit || !latestStatusRef.current) {
        setRefreshing(true);
      }
      try {
        const [statusRes, wbRes, driftRes] = await Promise.all([
          callPluginRpc<AdapterConsoleStatusResponse>(pluginId, 'status', {}),
          callPluginRpc<GithubWorkbenchResponse>(pluginId, 'workbench', {}),
          callPluginRpc<AdapterDriftReport>(pluginId, 'endpoint-drift', {}).catch(() => null),
        ]);
        setStatus(statusRes);
        setWorkbench(wbRes);
        setDrift(driftRes);
        setLoadError(null);
        setUpdatedAt(Date.now());
      } catch (error) {
        setLoadError(describeConsoleError(error, locale, pickText(locale, '加载 GitHub 工作台', 'Load workbench')));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [pluginId, pluginIdReady, locale],
  );

  useEffect(() => {
    if (!pluginIdReady) return;
    void loadAll(false);
  }, [pluginIdReady, loadAll]);

  const seenRefreshKey = useRef(refreshKey);
  useEffect(() => {
    if (Object.is(seenRefreshKey.current, refreshKey)) return;
    seenRefreshKey.current = refreshKey;
    void loadAll(true);
  }, [refreshKey, loadAll]);

  useEffect(() => {
    if (!notice || notice.kind === 'error') return;
    const timer = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(timer);
  }, [notice]);

  const runtime = status?.runtime;
  const runtimeEndpoints = useMemo(
    () => (Array.isArray(runtime?.endpoints) ? runtime.endpoints : []),
    [runtime],
  );
  const visibleRuntimeEndpoints = useMemo(
    () => runtimeEndpoints.filter((item) => !item.removed),
    [runtimeEndpoints],
  );
  const workbenchEndpoints = useMemo(
    () => (Array.isArray(workbench?.endpoints) ? workbench.endpoints : []),
    [workbench],
  );
  const configuredEntries = useMemo(
    () => (Array.isArray(status?.configured) ? status.configured : []),
    [status],
  );
  const statusFields = useMemo(
    () => (Array.isArray(status?.fields) ? status.fields : []),
    [status],
  );
  const workbenchSubscriptions = useMemo(
    () => (Array.isArray(workbench?.subscriptions) ? workbench.subscriptions : []),
    [workbench],
  );
  const workbenchOauthUsers = useMemo(
    () => (Array.isArray(workbench?.oauthUsers) ? workbench.oauthUsers : []),
    [workbench],
  );
  const workbenchWorkspaces = useMemo(
    () => (Array.isArray(workbench?.workspaces) ? workbench.workspaces : []),
    [workbench],
  );

  const workbenchByInstance = useMemo(
    () => new Map(workbenchEndpoints.map((item) => [item.instanceId, item])),
    [workbenchEndpoints],
  );
  const configuredByInstance = useMemo(() => {
    const map = new Map<string, Record<string, string>>();
    for (const item of configuredEntries) {
      const iid = typeof item.instanceId === 'string' ? item.instanceId : '';
      if (!iid) continue;
      const values: Record<string, string> = {};
      const nestedValues = (item as { values?: unknown }).values;
      if (nestedValues && typeof nestedValues === 'object' && !Array.isArray(nestedValues)) {
        for (const [k, v] of Object.entries(nestedValues as Record<string, unknown>)) {
          if (typeof v === 'string') values[k] = v;
        }
      }
      for (const [k, v] of Object.entries(item)) {
        if (k !== 'id' && k !== 'instanceId' && typeof v === 'string') {
          values[k] = v;
        }
      }
      map.set(iid, values);
    }
    return map;
  }, [configuredEntries]);

  const rawDefaults = workbench?.defaults;
  const defaults = useMemo(
    () => ({
      host: rawDefaults?.host ?? null,
      webhookPath: rawDefaults?.webhookPath ?? '/webhooks/github',
      webhookSecretConfigured: rawDefaults?.webhookSecretConfigured ?? false,
      botLogin: rawDefaults?.botLogin ?? null,
      autoReplyRepos: Array.isArray(rawDefaults?.autoReplyRepos) ? rawDefaults.autoReplyRepos : [],
      workspaceRoot: rawDefaults?.workspaceRoot ?? './data/github-workspaces',
    }),
    [rawDefaults],
  );

  const selectedAccount = useMemo(() => {
    if (visibleRuntimeEndpoints.length === 0) return undefined;
    return (
      visibleRuntimeEndpoints.find(
        (item) => item.endpointId === selectedEndpointId || item.instanceId === selectedEndpointId,
      ) ?? visibleRuntimeEndpoints[0]
    );
  }, [visibleRuntimeEndpoints, selectedEndpointId]);

  const selectedWb = selectedAccount ? workbenchByInstance.get(selectedAccount.instanceId) : undefined;
  const selectedCfg = selectedAccount ? (configuredByInstance.get(selectedAccount.instanceId) ?? {}) : {};

  const canAdd = Boolean(runtime?.canManage && status?.canAdd);
  const canSyncAny = workbenchEndpoints.some((ep) => ep.started);

  // Register page title with shell chrome without duplicating Hero actions.
  usePageChrome({
    title: status?.displayName ?? 'GitHub',
  });

  const runRuntimeMutation = useCallback(
    async (
      action: string,
      payload: Record<string, unknown>,
      successMsg?: string,
      options?: {
        confirmMigration?: boolean;
        onCommitted?: (result: AdapterMutationResult) => Promise<void> | void;
      },
    ): Promise<AdapterMutationResult | null> => {
      const currentRuntime = latestStatusRef.current?.runtime;
      if (!currentRuntime) return null;
      const confirmMigration = options?.confirmMigration === true;
      if (currentRuntime.needsMigration && !confirmMigration) {
        if (!currentRuntime.canMigrate) {
          setNotice({
            kind: 'error',
            message: pickText(locale, '首次迁移账号目录需要管理员权限确认', 'Migration requires operator permission'),
          });
          return null;
        }
        setConfirmState({
          kind: 'confirm-migration',
          ids: (Array.isArray(latestStatusRef.current?.configured)
            ? latestStatusRef.current.configured
            : []
          ).map((item) => item.id),
          run: async () => {
            await runRuntimeMutation(action, payload, successMsg, {
              confirmMigration: true,
              onCommitted: options?.onCommitted,
            });
          },
        });
        return null;
      }

      setBusyKey(`mutate:${action}`);
      try {
        const result = await callPluginRpc<AdapterMutationResult>(pluginId, `endpoint-${action}`, {
          ...payload,
          expectedGeneration: currentRuntime.generation,
          expectedRevision: currentRuntime.revision,
          ...(confirmMigration ? { confirmMigration: true } : {}),
        });
        setNotice({
          kind: result?.execution?.status === 'failed' ? 'error' : 'ok',
          message:
            successMsg ??
            result?.message ??
            pickText(locale, '账号操作已提交', 'Account mutation submitted'),
        });
        if (options?.onCommitted) {
          await options.onCommitted(result);
        }
        await loadAll(false);
        return result;
      } catch (error) {
        setNotice({
          kind: 'error',
          message: describeConsoleError(error, locale, pickText(locale, '更新账号状态', 'Account update')),
        });
        await loadAll(false);
        return null;
      } finally {
        setBusyKey(null);
      }
    },
    [pluginId, locale, loadAll],
  );

  const openAddDialog = useCallback(() => {
    setEditorState({
      mode: 'add',
      id: visibleRuntimeEndpoints.length === 0 ? 'github-main' : `github-${visibleRuntimeEndpoints.length + 1}`,
      values: {
        host: defaults.host ?? '',
        webhook_path: defaults.webhookPath,
        workspace_root: defaults.workspaceRoot,
        bot_login: defaults.botLogin ?? '',
        auto_reply_repos: defaults.autoReplyRepos.join(', '),
      },
    });
    setAccountDialogOpen(true);
  }, [visibleRuntimeEndpoints.length, defaults]);

  const openEditDialog = useCallback(
    (rt: AdapterRuntimeEndpointView, wb?: GithubEndpointWorkbenchView) => {
      const cfg = configuredByInstance.get(rt.instanceId) ?? {};
      const editableValues: Record<string, string> = {};
      for (const field of statusFields) {
        if (field.key === 'id') continue;
        if (field.key === 'app_id') {
          editableValues[field.key] = wb?.appId ?? cfg.app_id ?? '';
        } else if (field.secret || field.env) {
          editableValues[field.key] = '';
        } else {
          editableValues[field.key] = cfg[field.key] ?? '';
        }
      }
      if (!editableValues.webhook_path && wb?.webhookPath) editableValues.webhook_path = wb.webhookPath;
      if (!editableValues.workspace_root && wb?.workspaceRoot) editableValues.workspace_root = wb.workspaceRoot;
      if (!editableValues.host && wb?.host) editableValues.host = wb.host;
      if (!editableValues.bot_login && wb?.botLogin) editableValues.bot_login = wb.botLogin;
      if (!editableValues.auto_reply_repos && Array.isArray(wb?.autoReplyRepos) && wb.autoReplyRepos.length) {
        editableValues.auto_reply_repos = wb.autoReplyRepos.join(', ');
      }

      setEditorState({
        mode: 'edit',
        instanceId: rt.instanceId,
        originalId: rt.endpointId,
        id: rt.endpointId,
        originalValues: { ...editableValues },
        values: { ...editableValues },
      });
      setAccountDialogOpen(true);
    },
    [configuredByInstance, statusFields],
  );

  const startAddedEndpoint = useCallback(
    async (addRes: AdapterMutationResult, id: string) => {
      const endpointsList = Array.isArray(addRes.runtime?.endpoints) ? addRes.runtime.endpoints : [];
      const created = endpointsList.find(
        (item) => item.endpointId === id && !item.removed && !item.retiring,
      );
      if (!created || created.desiredEnabled) return;
      setBusyKey('mutate:start');
      try {
        await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-start', {
          instanceId: created.instanceId,
          expectedGeneration: addRes.runtime.generation,
          expectedRevision: addRes.runtime.revision,
        });
        setNotice({
          kind: 'ok',
          message: pickText(locale, `已保存并启动 GitHub App：${id}`, `Saved and started ${id}`),
        });
      } catch (error) {
        setNotice({
          kind: 'error',
          message: describeConsoleError(error, locale, pickText(locale, '启动账号', 'Start account')),
        });
      }
    },
    [pluginId, locale],
  );

  const handleAccountSubmit = async (params: {
    mode: 'add' | 'edit';
    replace: boolean;
    startAfterAdd: boolean;
    id: string;
    instanceId?: string;
    values: Record<string, string>;
  }) => {
    if (params.mode === 'add') {
      await runRuntimeMutation(
        'add',
        { id: params.id, values: params.values },
        params.startAfterAdd
          ? pickText(locale, `已添加账号 ${params.id}，正在启动连接…`, `Added ${params.id}, starting…`)
          : pickText(locale, `已保存账号 ${params.id}`, `Saved ${params.id}`),
        {
          onCommitted: async (addRes) => {
            setAccountDialogOpen(false);
            setSelectedEndpointId(params.id);
            if (params.startAfterAdd) {
              await startAddedEndpoint(addRes, params.id);
            }
          },
        },
      );
      return;
    }

    const action = params.replace ? 'replace' : 'update';
    await runRuntimeMutation(
      action,
      {
        instanceId: params.instanceId,
        ...(params.replace ? { id: params.id } : {}),
        values: params.values,
      },
      pickText(locale, `已更新账号 ${params.id}`, `Updated ${params.id}`),
      {
        onCommitted: () => {
          setAccountDialogOpen(false);
          setSelectedEndpointId(params.id);
        },
      },
    );
  };

  const handleVerifyLiveEndpoint = async (endpointId: string) => {
    setBusyKey(`verify:${endpointId}`);
    try {
      const res = await callPluginRpc<VerifyAppResult>(pluginId, 'verify-app', { endpointId });
      setNotice({ kind: res.ok ? 'ok' : 'error', message: res.message });
      await loadAll(false);
    } catch (error) {
      setNotice({
        kind: 'error',
        message: describeConsoleError(error, locale, pickText(locale, '验证 App 凭据', 'Verify App')),
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestConnection = async (endpointId: string) => {
    setBusyKey(`test:${endpointId}`);
    try {
      const result = await callConsoleRpc<AdapterConsoleConnectionTest>('endpoint.test', {
        adapter: 'github',
        endpointKey: endpointId,
      });
      setEndpointTest({
        endpointId,
        result,
        testedAt: Date.now(),
      });
      setNotice({
        kind: result.connected ? 'ok' : 'error',
        message: result.connected
          ? pickText(
              locale,
              `连通测试通过：${endpointId}${result.latencyMs !== undefined ? `（${result.latencyMs} ms）` : ''}`,
              `Connectivity passed: ${endpointId}${result.latencyMs !== undefined ? ` (${result.latencyMs} ms)` : ''}`,
            )
          : pickText(
              locale,
              `连通测试未通过：${result.message ?? '端点当前离线'}`,
              `Connectivity failed: ${result.message ?? 'Endpoint offline'}`,
            ),
      });
    } catch (error) {
      setNotice({
        kind: 'error',
        message: describeConsoleError(error, locale, pickText(locale, '测试端点连通性', 'Test connection')),
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSyncInstallations = useCallback(
    async (endpointId?: string) => {
      const key = endpointId ? `sync:${endpointId}` : 'sync:all';
      setBusyKey(key);
      try {
        const result = await callPluginRpc<{ syncedCount: number }>(pluginId, 'sync-installations', {
          ...(endpointId ? { endpointId } : {}),
        });
        setNotice({
          kind: 'ok',
          message: pickText(
            locale,
            `已完成 ${result.syncedCount} 个 GitHub App 实例的 Installations 与授权仓库同步`,
            `Synced installations for ${result.syncedCount} GitHub App instance(s)`,
          ),
        });
        await loadAll(false);
      } catch (error) {
        setNotice({
          kind: 'error',
          message: describeConsoleError(error, locale, pickText(locale, '同步 Installations', 'Sync installations')),
        });
      } finally {
        setBusyKey(null);
      }
    },
    [pluginId, locale, loadAll],
  );

  const handleCopy = async (key: string, text: string) => {
    if (await copyText(text)) {
      setCopiedId(key);
      setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 2000);
    }
  };

  const executeImportDrift = useCallback(
    async (ids: readonly string[], confirmMigration = false) => {
      const currentRuntime = latestStatusRef.current?.runtime;
      if (!currentRuntime || ids.length === 0) return;

      setBusyKey('mutate:import');
      let expectedGeneration = currentRuntime.generation;
      let expectedRevision = currentRuntime.revision;
      const imported: string[] = [];

      try {
        for (const [index, id] of ids.entries()) {
          const res = await callPluginRpc<AdapterMutationResult>(pluginId, 'endpoint-import', {
            id,
            start: false,
            expectedGeneration,
            expectedRevision,
            ...(confirmMigration && index === 0 ? { confirmMigration: true } : {}),
          });
          imported.push(id);
          expectedGeneration = res.runtime.generation;
          expectedRevision = res.runtime.revision;
        }
        setNotice({
          kind: 'ok',
          message:
            imported.length === 1
              ? pickText(locale, `已从配置文件导入 ${imported[0]}`, `Imported ${imported[0]} from config`)
              : pickText(
                  locale,
                  `已从配置文件批量导入 ${imported.length} 个账号：${imported.join(', ')}`,
                  `Imported ${imported.length} accounts from config: ${imported.join(', ')}`,
                ),
        });
      } catch (error) {
        const prefix = imported.length > 0
          ? pickText(
              locale,
              `已导入 ${imported.length} 个账号（${imported.join(', ')}），后续导入失败`,
              `Imported ${imported.length} account(s) (${imported.join(', ')}) before error`,
            )
          : pickText(locale, '从配置文件导入账号', 'Import accounts from config');
        setNotice({
          kind: 'error',
          message: describeConsoleError(error, locale, prefix),
        });
      } finally {
        await loadAll(false);
        setBusyKey(null);
      }
    },
    [pluginId, locale, loadAll],
  );

  const handleImportDrift = (ids: readonly string[]) => {
    const currentRuntime = latestStatusRef.current?.runtime;
    if (!currentRuntime || ids.length === 0) return;
    if (currentRuntime.needsMigration) {
      if (!currentRuntime.canMigrate) {
        setNotice({
          kind: 'error',
          message: pickText(locale, '首次迁移账号目录需要管理员权限确认', 'Migration requires operator permission'),
        });
        return;
      }
      setConfirmState({
        kind: 'confirm-migration',
        ids: (Array.isArray(latestStatusRef.current?.configured)
          ? latestStatusRef.current.configured
          : []
        ).map((item) => item.id),
        run: () => executeImportDrift(ids, true),
      });
      return;
    }
    void executeImportDrift(ids, false);
  };

  const handleWritebackDrift = async (ids: readonly string[]) => {
    if (!runtime) return;
    setBusyKey('writeback');
    try {
      const res = await callPluginRpc<{ message?: string }>(pluginId, 'endpoint-writeback', {
        ids: [...ids],
        expectedGeneration: runtime.generation,
      });
      setNotice({
        kind: 'ok',
        message: res?.message ?? pickText(locale, '已写回配置文件', 'Written back to config'),
      });
      await loadAll(false);
    } catch (error) {
      setNotice({
        kind: 'error',
        message: describeConsoleError(error, locale, pickText(locale, '写回配置文件', 'Write back config')),
      });
    } finally {
      setBusyKey(null);
    }
  };

  const totalAccounts = visibleRuntimeEndpoints.length;
  const runningCount = workbenchEndpoints.filter((e) => e.started && e.open).length;
  const webhookSecretCount = workbenchEndpoints.filter((e) => e.webhookSecretConfigured).length;

  const authorizedRepoList = useMemo(() => {
    const set = new Set<string>();
    for (const ep of workbenchEndpoints) {
      for (const inst of Array.isArray(ep.installations) ? ep.installations : []) {
        for (const repo of Array.isArray(inst.repos) ? inst.repos : []) {
          set.add(repo.fullName);
        }
      }
    }
    return [...set].sort();
  }, [workbenchEndpoints]);

  const totalInstallations = workbenchEndpoints.reduce(
    (sum, ep) => sum + (Array.isArray(ep.installations) ? ep.installations.length : 0),
    0,
  );
  const totalRepos = authorizedRepoList.length;
  const totalWebhookEvents = workbenchEndpoints.reduce((sum, ep) => sum + (ep.webhook?.stats?.total ?? 0), 0);
  const totalInvalidSigs = workbenchEndpoints.reduce((sum, ep) => sum + (ep.webhook?.stats?.invalidSignature ?? 0), 0);

  const selectedAccountRepoSet = useMemo(() => {
    const set = new Set<string>();
    if (!selectedWb) return set;
    for (const inst of Array.isArray(selectedWb.installations) ? selectedWb.installations : []) {
      for (const repo of Array.isArray(inst.repos) ? inst.repos : []) {
        set.add(repo.fullName.toLowerCase());
      }
    }
    return set;
  }, [selectedWb]);

  const selectedAccountAutoReplySet = useMemo(
    () =>
      new Set(
        (Array.isArray(selectedWb?.autoReplyRepos) ? selectedWb.autoReplyRepos : []).map((r) =>
          r.toLowerCase(),
        ),
      ),
    [selectedWb],
  );

  const displayedInstallations = useMemo(() => {
    const items: Array<{ endpointId: string; installation: GitHubInstallationSummary }> = [];
    const targetEndpoints = selectedWb ? [selectedWb] : workbenchEndpoints;
    for (const ep of targetEndpoints) {
      for (const inst of Array.isArray(ep.installations) ? ep.installations : []) {
        items.push({ endpointId: ep.id, installation: inst });
      }
    }
    return items;
  }, [selectedWb, workbenchEndpoints]);

  const filteredSubscriptions = useMemo(() => {
    const query = repoFilter.trim().toLowerCase();
    return workbenchSubscriptions.filter((sub) => {
      if (onlySelectedAccountRepos && selectedAccountRepoSet.size > 0) {
        if (!selectedAccountRepoSet.has(sub.repo.toLowerCase())) return false;
      }
      if (!query) return true;
      return (
        sub.repo.toLowerCase().includes(query) ||
        sub.adapter.toLowerCase().includes(query) ||
        sub.endpoint.toLowerCase().includes(query) ||
        sub.target_id.toLowerCase().includes(query)
      );
    });
  }, [workbenchSubscriptions, repoFilter, onlySelectedAccountRepos, selectedAccountRepoSet]);

  const combinedWebhookEvents = useMemo(() => {
    const list: Array<{ endpointId: string; record: GithubWebhookEventRecord }> = [];
    const targetEndpoints = selectedWb ? [selectedWb] : workbenchEndpoints;
    for (const ep of targetEndpoints) {
      for (const record of Array.isArray(ep.webhook?.recentEvents) ? ep.webhook.recentEvents : []) {
        list.push({ endpointId: ep.id, record });
      }
    }
    list.sort((a, b) => b.record.timestamp - a.record.timestamp);
    return list.slice(0, 50);
  }, [selectedWb, workbenchEndpoints]);

  const activeWorkspaces = useMemo(() => {
    if (selectedWb && Array.isArray(selectedWb.workspaces) && selectedWb.workspaces.length > 0) {
      return selectedWb.workspaces;
    }
    return workbenchWorkspaces;
  }, [selectedWb, workbenchWorkspaces]);

  const rateLimit = selectedWb?.rateLimit ?? workbench?.rateLimit ?? null;
  const ratePct = rateLimit && rateLimit.limit > 0
    ? Math.round((rateLimit.remaining / rateLimit.limit) * 100)
    : null;

  const driftEntries = useMemo(
    () => (Array.isArray(drift?.entries) ? drift.entries : []),
    [drift],
  );
  const driftImportIds = useMemo(
    () => driftEntries.filter((e) => e.kind === 'config_only' || e.kind === 'changed').map((e) => e.id),
    [driftEntries],
  );
  const driftWritebackIds = useMemo(
    () => driftEntries.filter((e) => e.kind === 'snapshot_only' || e.kind === 'changed').map((e) => e.id),
    [driftEntries],
  );

  const openCreateSubscription = useCallback((defaultRepo?: string) => {
    setEditingSubscription(null);
    setSubscriptionDefaultRepo(defaultRepo);
    setSubscriptionDialogOpen(true);
  }, []);

  const openEditSubscription = useCallback((sub: GithubSubscriptionSummary) => {
    setEditingSubscription(sub);
    setSubscriptionDefaultRepo(sub.repo);
    setSubscriptionDialogOpen(true);
  }, []);

  const handleConfirmExecute = async () => {
    if (!confirmState) return;
    if (confirmState.kind === 'remove-account') {
      await runRuntimeMutation(
        'remove',
        { instanceId: confirmState.instanceId },
        pickText(locale, `已移除 GitHub App 账号：${confirmState.endpointId}`, `Removed ${confirmState.endpointId}`),
      );
      return;
    }
    if (confirmState.kind === 'remove-subscription') {
      await callPluginRpc(pluginId, 'subscription-remove', { id: confirmState.subscription.id });
      setNotice({
        kind: 'ok',
        message: pickText(
          locale,
          `已删除订阅：${confirmState.subscription.repo}`,
          `Removed subscription for ${confirmState.subscription.repo}`,
        ),
      });
      await loadAll(false);
      return;
    }
    if (confirmState.kind === 'oauth-unbind') {
      await callPluginRpc(pluginId, 'oauth-unbind', { id: confirmState.user.id });
      setNotice({
        kind: 'ok',
        message: pickText(
          locale,
          `已解绑 @${confirmState.user.github_login}`,
          `Unbound @${confirmState.user.github_login}`,
        ),
      });
      await loadAll(false);
      return;
    }
    if (confirmState.kind === 'confirm-migration') {
      await confirmState.run();
    }
  };

  if (loading && !status) {
    return (
      <div className="zhin-github-wb console-cq">
        <style>{githubWorkbenchStyles}</style>
        <ContentStack gap="section">
          <Skeleton className="h-32 w-full rounded-card" />
          <Skeleton className="h-24 w-full rounded-card" />
          <Grid min="16rem">
            <Skeleton className="h-48 w-full rounded-card" />
            <Skeleton className="h-48 w-full rounded-card" />
          </Grid>
        </ContentStack>
      </div>
    );
  }

  // Active pipeline view metrics (scoped to selected account or global defaults).
  const activeWebhookPath = selectedWb?.webhookPath ?? selectedCfg.webhook_path ?? defaults.webhookPath;
  const activeCallbackUrl = buildWebhookCallbackUrl(activeWebhookPath);
  const activeSecretConfigured = selectedWb
    ? selectedWb.webhookSecretConfigured
    : defaults.webhookSecretConfigured;
  const activeRouteRegistered = Boolean(selectedWb?.webhook?.routeRegistered);
  const activeOnline = Boolean(selectedWb?.started && selectedWb?.open);
  const activeInvalidSigs = selectedWb ? (selectedWb.webhook?.stats?.invalidSignature ?? 0) : totalInvalidSigs;
  const activeTotalEvents = selectedWb ? (selectedWb.webhook?.stats?.total ?? 0) : totalWebhookEvents;
  const activeAutoReplyCount = selectedWb
    ? (Array.isArray(selectedWb.autoReplyRepos) ? selectedWb.autoReplyRepos.length : 0)
    : defaults.autoReplyRepos.length;

  const pipelineSteps: PipelineStep[] = [
    {
      id: 'events',
      icon: <GitBranchIcon />,
      title: pickText(locale, 'GitHub 仓库事件', 'GitHub Repo Events'),
      subtitle:
        totalRepos > 0
          ? pickText(
              locale,
              `已发现 ${totalRepos} 个仓库 · ${totalInstallations} 安装`,
              `${totalRepos} repos · ${totalInstallations} installs`,
            )
          : pickText(locale, 'PR / Issue / Push / Review 触发', 'PR / Issue / Push / Review triggers'),
      value:
        selectedAccountRepoSet.size > 0
          ? pickText(locale, `当前实例授权 ${selectedAccountRepoSet.size} 仓库`, `${selectedAccountRepoSet.size} repos in scope`)
          : pickText(locale, '等待同步仓库权限', 'Awaiting repo sync'),
      status: totalRepos > 0 ? 'ready' : totalAccounts > 0 ? 'active' : 'idle',
    },
    {
      id: 'webhook-url',
      icon: <WebhookIcon />,
      title: pickText(locale, 'Webhook 回调地址', 'Webhook Callback URL'),
      subtitle: activeRouteRegistered
        ? pickText(locale, 'HttpHost 接收路由已挂载', 'HttpHost route mounted')
        : pickText(locale, '填回 GitHub App Webhook URL', 'Target URL for GitHub App'),
      value: <CodeText className="gh-mono-break">{activeCallbackUrl}</CodeText>,
      status: activeRouteRegistered ? 'ready' : activeOnline ? 'active' : 'idle',
      action: (
        <Button
          type="button"
          variant="white"
          size="sm"
          onClick={() => void handleCopy('pipeline-wh-url', activeCallbackUrl)}
        >
          {copiedId === 'pipeline-wh-url' ? <CheckIcon /> : <CopyIcon />}
          {copiedId === 'pipeline-wh-url'
            ? pickText(locale, '已复制地址', 'Copied')
            : pickText(locale, '复制回调地址', 'Copy URL')}
        </Button>
      ),
    },
    {
      id: 'hmac',
      icon: <ShieldCheckIcon />,
      title: pickText(locale, 'HMAC-SHA256 验签', 'HMAC-SHA256 Verify'),
      subtitle: activeSecretConfigured
        ? pickText(
            locale,
            `X-Hub-Signature-256 校验 · 拦截 ${activeInvalidSigs}`,
            `Signature guard · ${activeInvalidSigs} invalid`,
          )
        : pickText(locale, '未配 Secret（当前仅 API 出站）', 'Secret unset (API-only outbound)'),
      value: activeSecretConfigured
        ? pickText(locale, '签名密钥就绪', 'Secret Armed')
        : pickText(locale, '未配置签名密钥', 'Secret Missing'),
      status: activeInvalidSigs > 0 ? 'warning' : activeSecretConfigured ? 'ready' : totalAccounts > 0 ? 'warning' : 'idle',
    },
    {
      id: 'dispatch',
      icon: <SparklesIcon />,
      title: pickText(locale, 'Zhin 机器人与 AI 处理', 'Zhin Bot & AI Dispatch'),
      subtitle: pickText(
        locale,
        `订阅规则 ${workbench?.subscriptionsTotal ?? workbenchSubscriptions.length} · 自动回复 ${activeAutoReplyCount}`,
        `${workbench?.subscriptionsTotal ?? workbenchSubscriptions.length} rules · ${activeAutoReplyCount} auto-reply`,
      ),
      value: activeOnline
        ? pickText(locale, `累计处理 ${activeTotalEvents} 次投递`, `${activeTotalEvents} events handled`)
        : pickText(locale, '启动账号后分发事件', 'Start bot to dispatch'),
      status: activeOnline ? 'active' : 'idle',
    },
  ];

  const selectedState = selectedAccount ? accountStateDisplay(selectedAccount, selectedWb, locale) : null;
  const selectedAuthMode = selectedWb?.appId || selectedCfg.app_id
    ? 'App'
    : (selectedCfg.token ? 'PAT' : 'App');
  const activeEndpointTest = selectedAccount && endpointTest?.endpointId === selectedAccount.endpointId
    ? endpointTest
    : null;

  return (
    <div className="zhin-github-wb console-cq">
      <style>{githubWorkbenchStyles}</style>
      <ContentStack gap="section">
        {loadError ? <ErrorAlert error={loadError} onRetry={() => void loadAll(true)} /> : null}

        {notice ? (
          <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'}>
            <AlertDescription className="flex w-full items-center justify-between gap-2">
              <span>{notice.message}</span>
              <Button type="button" variant="white" size="sm" onClick={() => setNotice(null)}>
                {pickText(locale, '知道了', 'Dismiss')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {runtime?.needsMigration && runtime.canMigrate ? (
          <Banner
            tone="warn"
            action={
              <Button
                type="button"
                variant="white"
                size="sm"
                onClick={() =>
                  setConfirmState({
                    kind: 'confirm-migration',
                    ids: configuredEntries.map((item) => item.id),
                    run: async () => {
                      const first = visibleRuntimeEndpoints[0];
                      if (first) {
                        await runRuntimeMutation(
                          'update',
                          { instanceId: first.instanceId, values: {} },
                          pickText(locale, '已迁移账号目录至数据库管理', 'Accounts migrated to database'),
                          { confirmMigration: true },
                        );
                      }
                    },
                  })
                }
              >
                {pickText(locale, '确认迁移', 'Migrate Now')}
              </Button>
            }
          >
            {pickText(locale, '需迁移账号清单到数据库', 'Account migration pending')}
          </Banner>
        ) : null}

        {(driftImportIds.length > 0 || driftWritebackIds.length > 0) && drift?.authority === 'snapshot' ? (
          <Banner
            tone="neutral"
            action={
              <ContentStack direction="row" gap="tight">
                {driftImportIds.length > 0 && drift.canImport ? (
                  <Button
                    type="button"
                    variant="white"
                    size="sm"
                    disabled={busyKey !== null}
                    onClick={() => void handleImportDrift(driftImportIds)}
                  >
                    {pickText(locale, `从 YAML 导入 (${driftImportIds.length})`, `Import YAML (${driftImportIds.length})`)}
                  </Button>
                ) : null}
                {driftWritebackIds.length > 0 && drift.canWriteback ? (
                  <Button
                    type="button"
                    variant="white"
                    size="sm"
                    disabled={busyKey !== null}
                    onClick={() => void handleWritebackDrift(driftWritebackIds)}
                  >
                    {pickText(locale, `写回 YAML (${driftWritebackIds.length})`, `Writeback (${driftWritebackIds.length})`)}
                  </Button>
                ) : null}
              </ContentStack>
            }
          >
            {pickText(locale, '配置与数据库存在差异', 'Config drift detected')}
          </Banner>
        ) : null}

        {/* ── 1. Top WorkbenchHero (tone="indigo") ──────────────────────── */}
        <WorkbenchHero
          tone="indigo"
          icon={<GithubMarkIcon />}
          title={pickText(locale, 'GitHub 开发者集成工作台', 'GitHub Integration Workbench')}
          subtitle={pickText(
            locale,
            '统一管理 GitHub App 凭据、Webhook 验签链路、仓库事件订阅与托管工作区',
            'Orchestrate GitHub App auth, HMAC webhook verification, repo subscriptions & managed workspaces',
          )}
          status={
            runningCount > 0
              ? {
                  label: pickText(locale, `${runningCount} 个实例在线`, `${runningCount} Live`),
                  tone: 'online',
                  pulse: true,
                }
              : totalAccounts > 0
                ? {
                    label: pickText(locale, '待连接启动', 'Standby'),
                    tone: 'warning',
                    pulse: false,
                  }
                : {
                    label: pickText(locale, '等待接入', 'Idle'),
                    tone: 'idle',
                    pulse: false,
                  }
          }
          badges={
            <>
              <Badge variant="outline">
                {webhookSecretCount > 0
                  ? pickText(locale, `HMAC 已启用 (${webhookSecretCount})`, `HMAC Armed (${webhookSecretCount})`)
                  : pickText(locale, 'API 出站模式', 'API-Only Mode')}
              </Badge>
              {updatedAt ? (
                <Badge variant="secondary" className="gh-tabular">
                  {pickText(locale, `同步于 ${formatTimestamp(updatedAt, locale)}`, `Synced ${formatTimestamp(updatedAt, locale)}`)}
                </Badge>
              ) : null}
            </>
          }
          actions={
            <>
              <Button
                type="button"
                variant="white"
                size="sm"
                loading={refreshing}
                onClick={() => void loadAll(true)}
              >
                <RefreshIcon />
                {pickText(locale, '刷新', 'Refresh')}
              </Button>
              <Button
                type="button"
                variant="white"
                size="sm"
                disabled={!canSyncAny || busyKey !== null}
                loading={busyKey === 'sync:all'}
                onClick={() => void handleSyncInstallations()}
              >
                <GitBranchIcon />
                {pickText(locale, '同步仓库', 'Sync Repos')}
              </Button>
              {canAdd ? (
                <Button type="button" variant="primary" size="sm" disabled={busyKey !== null} onClick={openAddDialog}>
                  <PlusIcon />
                  {pickText(locale, '连接 GitHub 账号', 'Connect GitHub Account')}
                </Button>
              ) : null}
            </>
          }
          metrics={[
            {
              label: pickText(locale, '已连接账号', 'Connected Accounts'),
              value: `${runningCount} / ${totalAccounts}`,
              hint:
                totalAccounts > 0
                  ? pickText(locale, `${webhookSecretCount} 个配齐验签`, `${webhookSecretCount} HMAC ready`)
                  : pickText(locale, '尚未接入实例', 'No accounts yet'),
              tone: runningCount > 0 ? 'success' : totalAccounts > 0 ? 'warning' : 'default',
            },
            {
              label: pickText(locale, '监听仓库数', 'Monitored Repos'),
              value: totalRepos,
              hint: pickText(
                locale,
                `${totalInstallations} 安装 · ${workbenchWorkspaces.length} 工作区`,
                `${totalInstallations} installs · ${workbenchWorkspaces.length} clones`,
              ),
              tone: totalRepos > 0 ? 'primary' : 'default',
            },
            {
              label: pickText(locale, 'Webhook 订阅', 'Webhook Subscriptions'),
              value: workbench?.subscriptionsTotal ?? workbenchSubscriptions.length,
              hint: pickText(
                locale,
                `${workbench?.oauthUsersTotal ?? workbenchOauthUsers.length} 位 OAuth 绑定`,
                `${workbench?.oauthUsersTotal ?? workbenchOauthUsers.length} OAuth users`,
              ),
              tone: (workbench?.subscriptionsTotal ?? workbenchSubscriptions.length) > 0 ? 'primary' : 'default',
            },
            {
              label: pickText(locale, 'API 限额状态', 'API Quota'),
              value: rateLimit ? `${rateLimit.remaining} / ${rateLimit.limit}` : totalWebhookEvents,
              hint: rateLimit
                ? pickText(
                    locale,
                    `重置于 ${formatTimeRemaining(rateLimit.resetAt, locale)}`,
                    `Resets ${formatTimeRemaining(rateLimit.resetAt, locale)}`,
                  )
                : pickText(locale, `入站投递 ${totalWebhookEvents} 条`, `${totalWebhookEvents} deliveries`),
              tone:
                ratePct !== null
                  ? ratePct > 30
                    ? 'success'
                    : 'warning'
                  : totalInvalidSigs > 0
                    ? 'danger'
                    : 'default',
            },
          ]}
        />

        {/* ── 2. Top PipelineFlow (4-Node Event Chain) ─────────────────── */}
        <PipelineFlow
          title={pickText(locale, 'Webhook 事件接收与处理链路', 'Webhook Event Pipeline')}
          description={
            selectedAccount
              ? pickText(
                  locale,
                  `观测实例 ${selectedAccount.endpointId} 的入站验签与 AI 分发拓扑`,
                  `Live inbound topology for ${selectedAccount.endpointId}`,
                )
              : pickText(
                  locale,
                  '仓库事件经回调地址与 HMAC-SHA256 验签后路由至 Zhin IM 与 AI 助手',
                  'Repository events flow through signed webhook callbacks into Zhin IM & AI dispatch',
                )
          }
          actions={
            <Badge variant={activeOnline ? 'success' : 'secondary'}>
              {activeOnline ? pickText(locale, '链路在线', 'Pipeline Live') : pickText(locale, '待激活', 'Standby')}
            </Badge>
          }
          steps={pipelineSteps}
        />

        {/* ── 3. Main MasterDetailWorkbench (Rail + Stage) ─────────────── */}
        <MasterDetailWorkbench
          railWidth="default"
          railHeader={
            <ContentStack direction="row" align="center" justify="between">
              <ContentStack direction="row" align="center" gap="tight">
                <GithubMarkIcon className="size-4 text-primary" />
                <span className="text-md font-medium">
                  {pickText(locale, 'GitHub 集成账号', 'GitHub Accounts')}
                </span>
              </ContentStack>
              <Badge variant="secondary" className="gh-tabular">
                {totalAccounts}
              </Badge>
            </ContentStack>
          }
          rail={
            visibleRuntimeEndpoints.length === 0 ? (
              <EmptyState
                compact
                illustration="record"
                title={pickText(locale, '左栏暂无 GitHub 实例', 'No GitHub Accounts Added')}
                description={pickText(
                  locale,
                  '点击顶部「连接 GitHub 账号」完成 App 接入，即可在此切换实例与启停开关。',
                  'Click Connect GitHub Account above to add an App instance and toggle its runtime state.',
                )}
              />
            ) : (
              <ContentStack gap="tight">
                {visibleRuntimeEndpoints.map((rt) => {
                  const wb = workbenchByInstance.get(rt.instanceId);
                  const cfg = configuredByInstance.get(rt.instanceId) ?? {};
                  const state = accountStateDisplay(rt, wb, locale);
                  const railStatus = toRailStatus(state);
                  const authMode = wb?.appId || cfg.app_id ? 'App' : (cfg.token ? 'PAT' : 'App');
                  const wbInstallations = Array.isArray(wb?.installations) ? wb.installations : [];
                  const orgLogins = wbInstallations
                    .map((inst) => inst.accountLogin)
                    .filter(Boolean)
                    .slice(0, 2)
                    .join(', ');
                  const epRepoSet = new Set<string>();
                  for (const inst of wbInstallations) {
                    for (const repo of Array.isArray(inst.repos) ? inst.repos : []) {
                      epRepoSet.add(repo.fullName.toLowerCase());
                    }
                  }
                  const accountSubCount =
                    epRepoSet.size > 0
                      ? workbenchSubscriptions.filter((sub) => epRepoSet.has(sub.repo.toLowerCase())).length
                      : visibleRuntimeEndpoints.length === 1
                        ? workbenchSubscriptions.length
                        : 0;

                  const subtitleText =
                    orgLogins ||
                    wb?.botUser ||
                    wb?.botLogin ||
                    cfg.bot_login ||
                    wb?.host ||
                    cfg.host ||
                    'github.com';

                  return (
                    <BotRailItem
                      key={rt.instanceId}
                      icon={<GithubMarkIcon />}
                      title={rt.endpointId}
                      subtitle={subtitleText}
                      status={railStatus}
                      badge={<Badge variant="info">{authMode}</Badge>}
                      badgeCount={accountSubCount}
                      selected={selectedAccount?.instanceId === rt.instanceId}
                      disabled={Boolean(rt.retiring)}
                      onClick={() => setSelectedEndpointId(rt.endpointId)}
                      actions={
                        runtime?.canManage ? (
                          <Switch
                            checked={Boolean(rt.desiredEnabled)}
                            disabled={busyKey !== null || Boolean(rt.retiring)}
                            aria-label={
                              rt.desiredEnabled
                                ? pickText(locale, `停用 ${rt.endpointId}`, `Stop ${rt.endpointId}`)
                                : pickText(locale, `启用 ${rt.endpointId}`, `Start ${rt.endpointId}`)
                            }
                            onCheckedChange={(checked) =>
                              void runRuntimeMutation(
                                checked ? 'start' : 'stop',
                                { instanceId: rt.instanceId },
                                checked
                                  ? pickText(locale, `已启动 ${rt.endpointId}`, `Started ${rt.endpointId}`)
                                  : pickText(locale, `已停止 ${rt.endpointId}`, `Stopped ${rt.endpointId}`),
                              )
                            }
                          />
                        ) : undefined
                      }
                    />
                  );
                })}
              </ContentStack>
            )
          }
          railFooter={
            <ContentStack direction="row" align="center" justify="between">
              <span className="text-xs text-muted-foreground gh-tabular">
                {pickText(locale, `${runningCount} 在线 / ${totalAccounts} 总计`, `${runningCount} live / ${totalAccounts} total`)}
              </span>
              {canAdd ? (
                <Button type="button" variant="secondary" size="sm" disabled={busyKey !== null} onClick={openAddDialog}>
                  <PlusIcon />
                  {pickText(locale, '添加', 'Add')}
                </Button>
              ) : null}
            </ContentStack>
          }
          stage={
            <ContentStack gap="stack">
              {selectedAccount && selectedState ? (
                <div className="gh-stage-head">
                  <div className="gh-stage-identity">
                    <Tile tone={activeOnline ? 4 : 'neutral'} size="md">
                      <GithubMarkIcon />
                    </Tile>
                    <ContentStack gap="tight">
                      <ContentStack direction="row" align="center" gap="tight">
                        <span className="text-xl font-medium">{selectedAccount.endpointId}</span>
                        <StatusDot tone={selectedState.tone}>{selectedState.label}</StatusDot>
                        <Badge variant="info">{selectedAuthMode}</Badge>
                        {selectedWb?.host || selectedCfg.host ? (
                          <Badge variant="outline">{selectedWb?.host ?? selectedCfg.host}</Badge>
                        ) : null}
                      </ContentStack>
                      <span className="text-label text-muted-foreground">
                        {selectedWb?.botUser || selectedWb?.botLogin || selectedCfg.bot_login || 'GitHub App'}
                        {selectedWb?.appId || selectedCfg.app_id ? ` · App #${selectedWb?.appId ?? selectedCfg.app_id}` : ''}
                      </span>
                    </ContentStack>
                  </div>

                  <ContentStack direction="row" gap="tight" align="center">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={busyKey !== null}
                      loading={busyKey === `verify:${selectedAccount.endpointId}`}
                      onClick={() => void handleVerifyLiveEndpoint(selectedAccount.endpointId)}
                    >
                      <ShieldCheckIcon />
                      {pickText(locale, '验证凭据', 'Verify')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!selectedWb?.started || busyKey !== null}
                      loading={busyKey === `sync:${selectedAccount.endpointId}`}
                      onClick={() => void handleSyncInstallations(selectedAccount.endpointId)}
                    >
                      <RefreshIcon />
                      {pickText(locale, '同步安装', 'Sync')}
                    </Button>
                    {runtime?.canManage ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busyKey !== null || Boolean(selectedAccount.retiring)}
                        onClick={() => openEditDialog(selectedAccount, selectedWb)}
                      >
                        <PencilIcon />
                        {pickText(locale, '配置', 'Configure')}
                      </Button>
                    ) : null}
                    <Button asChild variant="secondary" size="sm">
                      <a
                        href={buildScopeChatHref(selectedAccount.endpointId)}
                        onClick={(e) => handleScopeLinkClick(buildScopeChatHref(selectedAccount.endpointId), e)}
                      >
                        <MessageSquareIcon />
                        {pickText(locale, '进入对话', 'Open Chat')}
                      </a>
                    </Button>
                  </ContentStack>
                </div>
              ) : null}

              {selectedAccount && (selectedWb?.startFailure || selectedAccount.startFailure) ? (
                <ErrorAlert
                  error={
                    selectedWb?.startFailure?.message ||
                    selectedAccount.startFailure?.message ||
                    pickText(locale, '启动失败，请检查 App ID / Private Key', 'Start failed')
                  }
                  onRetry={
                    runtime?.canManage
                      ? () =>
                          void runRuntimeMutation(
                            'start',
                            { instanceId: selectedAccount.instanceId },
                            pickText(locale, `已重新发起启动 ${selectedAccount.endpointId}`, `Starting ${selectedAccount.endpointId}`),
                          )
                      : undefined
                  }
                />
              ) : null}

              {selectedWb?.lastSyncError ? (
                <Alert variant="warning">
                  <AlertDescription>
                    {pickText(
                      locale,
                      `最近同步警告：${selectedWb.lastSyncError}`,
                      `Last sync warning: ${selectedWb.lastSyncError}`,
                    )}
                  </AlertDescription>
                </Alert>
              ) : null}

              <Tabs value={activeTab} onValueChange={setActiveTab}>
                <TabsList>
                  <TabsTrigger value="subscriptions">
                    {pickText(
                      locale,
                      `仓库订阅墙 (${filteredSubscriptions.length})`,
                      `Repo Wall (${filteredSubscriptions.length})`,
                    )}
                  </TabsTrigger>
                  <TabsTrigger value="diagnostics">
                    {pickText(locale, 'Webhook 与连接诊断', 'Webhook & Diagnostics')}
                  </TabsTrigger>
                  <TabsTrigger value="overview">
                    {pickText(locale, '账号概览与快捷操作', 'Overview & Actions')}
                  </TabsTrigger>
                </TabsList>

                {/* ── Tab 1: Repository Subscription Wall & Authorized Repos ── */}
                <TabsContent value="subscriptions">
                  <ContentStack gap="section">
                    {workbench && !workbench.databaseReady ? (
                      <Banner tone="warn">
                        {pickText(locale, '数据库尚未启动，订阅与 OAuth 数据暂不可用', 'Database not ready')}
                      </Banner>
                    ) : null}

                    <Section
                      title={pickText(locale, '跨群仓库订阅墙', 'Repo Subscription Wall')}
                      description={pickText(
                        locale,
                        '把仓库的 Push、PR、Issue 与 Star 动态精准路由到指定 IM 群聊或私聊频道。',
                        'Route Push, PR, Issue, and Star events from repositories into target IM chats.',
                      )}
                      actions={
                        <ContentStack direction="row" gap="tight" align="center">
                          {selectedAccountRepoSet.size > 0 ? (
                            <Chip
                              pressed={onlySelectedAccountRepos}
                              onPressedChange={setOnlySelectedAccountRepos}
                            >
                              {pickText(locale, '仅当前账号仓库', 'Selected Account Only')}
                            </Chip>
                          ) : null}
                          <Input
                            value={repoFilter}
                            placeholder={pickText(locale, '搜索仓库或会话…', 'Filter repo or target…')}
                            onChange={(e) => setRepoFilter(e.target.value)}
                          />
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={!workbench?.databaseReady}
                            onClick={() => openCreateSubscription(authorizedRepoList[0])}
                          >
                            <PlusIcon />
                            {pickText(locale, '一键新增订阅', 'Add Rule')}
                          </Button>
                        </ContentStack>
                      }
                    >
                      {filteredSubscriptions.length === 0 ? (
                        <EmptyState
                          illustration="record"
                          title={pickText(locale, '仓库事件订阅墙待配置', 'Subscription Wall Is Empty')}
                          description={pickText(
                            locale,
                            '点击右侧按钮创建首条订阅规则，即可在群内实时接收仓库提交与评审通知。',
                            'Create your first rule to stream repository commits and reviews directly into IM conversations.',
                          )}
                          action={
                            workbench?.databaseReady
                              ? {
                                  label: pickText(locale, '创建首条仓库订阅', 'Create First Rule'),
                                  variant: 'soft',
                                  onSelect: () => openCreateSubscription(authorizedRepoList[0]),
                                }
                              : undefined
                          }
                          presets={
                            workbench?.databaseReady && authorizedRepoList.length > 0 ? (
                              <>
                                {authorizedRepoList.slice(0, 4).map((repoName) => (
                                  <Chip
                                    key={repoName}
                                    tone={4}
                                    onClick={() => openCreateSubscription(repoName)}
                                  >
                                    + {repoName}
                                  </Chip>
                                ))}
                              </>
                            ) : undefined
                          }
                        />
                      ) : (
                        <Grid min="20rem">
                          {filteredSubscriptions.map((sub) => {
                            const repoLower = sub.repo.toLowerCase();
                            const isAutoReply =
                              selectedAccountAutoReplySet.has('*') ||
                              selectedAccountAutoReplySet.has(repoLower);
                            const isAuthorizedBySelected = selectedAccountRepoSet.has(repoLower);
                            const evList = Array.isArray(sub.events) ? sub.events : [];

                            return (
                              <Card key={sub.id}>
                                <CardHeader>
                                  <ContentStack direction="row" align="start" justify="between">
                                    <ContentStack gap="tight">
                                      <CardTitle>
                                        <ContentStack direction="row" align="center" gap="tight">
                                          <GitBranchIcon className="size-4 text-primary" />
                                          <CodeText className="gh-mono-break">{sub.repo}</CodeText>
                                        </ContentStack>
                                      </CardTitle>
                                    </ContentStack>
                                    <ContentStack direction="row" gap="tight">
                                      {isAuthorizedBySelected ? (
                                        <Badge variant="success">{pickText(locale, '已授权', 'Authorized')}</Badge>
                                      ) : null}
                                      {isAutoReply ? (
                                        <Badge variant="info">{pickText(locale, 'AI 自动回复', 'Auto-Reply')}</Badge>
                                      ) : null}
                                    </ContentStack>
                                  </ContentStack>
                                </CardHeader>

                                <CardContent>
                                  <ContentStack gap="stack">
                                    <div className="gh-chip-wrap">
                                      {evList.map((ev) => {
                                        const pres = eventChipPresentation(ev);
                                        return (
                                          <Badge
                                            key={ev}
                                            variant={pres.tone ? 'info' : 'secondary'}
                                            tone={pres.tone}
                                          >
                                            {pres.label}
                                          </Badge>
                                        );
                                      })}
                                    </div>

                                    <div className="gh-sub-route-box">
                                      <ContentStack direction="row" align="center" gap="tight">
                                        <BellRingIcon className="size-4 text-primary" />
                                        <Badge variant="outline">
                                          {sub.adapter} / {sub.endpoint}
                                        </Badge>
                                      </ContentStack>
                                      <CodeText className="gh-mono-break">
                                        {sub.target_type}:{sub.target_id}
                                      </CodeText>
                                    </div>
                                  </ContentStack>
                                </CardContent>

                                <CardFooter>
                                  <ContentStack direction="row" gap="tight" justify="end" className="w-full">
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      size="sm"
                                      disabled={!workbench?.databaseReady}
                                      onClick={() => openEditSubscription(sub)}
                                    >
                                      <PencilIcon />
                                      {pickText(locale, '编辑', 'Edit')}
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="danger-text"
                                      size="sm"
                                      onClick={() =>
                                        setConfirmState({ kind: 'remove-subscription', subscription: sub })
                                      }
                                    >
                                      <TrashIcon />
                                      {pickText(locale, '删除', 'Delete')}
                                    </Button>
                                  </ContentStack>
                                </CardFooter>
                              </Card>
                            );
                          })}
                        </Grid>
                      )}
                    </Section>

                    <Section
                      title={pickText(locale, 'App Installations 与授权仓库', 'App Installations & Authorized Repos')}
                      description={pickText(
                        locale,
                        '查看当前 GitHub App 已安装组织、Token 缓存状态与可访问仓库清单。',
                        'Inspect installed organizations, token cache status, and accessible repositories.',
                      )}
                      actions={
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={!canSyncAny || busyKey !== null}
                          loading={busyKey === 'sync:all'}
                          onClick={() => void handleSyncInstallations(selectedAccount?.endpointId)}
                        >
                          <RefreshIcon />
                          {pickText(locale, '同步授权清单', 'Sync Installations')}
                        </Button>
                      }
                    >
                      {displayedInstallations.length === 0 ? (
                        <EmptyState
                          illustration="generic"
                          compact
                          title={pickText(locale, '尚未发现授权组织与仓库', 'No Installations Discovered')}
                          description={pickText(
                            locale,
                            '启动任意 GitHub 实例后执行同步仓库，即可查看授权仓库并一键创建推送订阅。',
                            'Start a GitHub instance and sync repos to browse authorized repositories and subscribe.',
                          )}
                        />
                      ) : (
                        <Grid min="22rem">
                          {displayedInstallations.map(({ endpointId, installation }) => {
                            const query = repoFilter.trim().toLowerCase();
                            const instRepos = Array.isArray(installation.repos) ? installation.repos : [];
                            const filteredRepos = query
                              ? instRepos.filter(
                                  (repo) =>
                                    repo.fullName.toLowerCase().includes(query) ||
                                    installation.accountLogin.toLowerCase().includes(query),
                                )
                              : instRepos;
                            if (
                              query &&
                              filteredRepos.length === 0 &&
                              !installation.accountLogin.toLowerCase().includes(query)
                            ) {
                              return null;
                            }
                            const badge = tokenStatusBadge(installation.tokenStatus, locale);
                            const epObj = workbenchEndpoints.find((item) => item.id === endpointId);
                            const autoSet = new Set(
                              (Array.isArray(epObj?.autoReplyRepos) ? epObj.autoReplyRepos : []).map((item) =>
                                item.toLowerCase(),
                              ),
                            );

                            return (
                              <Card key={`${endpointId}:${installation.id}`}>
                                <CardHeader>
                                  <ContentStack direction="row" align="start" justify="between">
                                    <ContentStack gap="tight">
                                      <CardTitle>
                                        <ContentStack direction="row" align="center" gap="tight">
                                          <span>{installation.accountLogin}</span>
                                          <Badge variant="outline">{installation.accountType}</Badge>
                                        </ContentStack>
                                      </CardTitle>
                                      <CardDescription>
                                        {pickText(
                                          locale,
                                          `实例 ${endpointId} · #${installation.id} · ${installation.repoCount} 仓库`,
                                          `Instance ${endpointId} · #${installation.id} · ${installation.repoCount} repos`,
                                        )}
                                      </CardDescription>
                                    </ContentStack>
                                    <Badge variant={badge.variant}>{badge.label}</Badge>
                                  </ContentStack>
                                </CardHeader>
                                <CardContent>
                                  <ContentStack gap="stack">
                                    {installation.tokenExpiresAt ? (
                                      <span className="text-label text-muted-foreground gh-tabular">
                                        {pickText(locale, 'Token 到期：', 'Token TTL: ')}
                                        <CodeText>
                                          {formatTimestamp(installation.tokenExpiresAt, locale)} ({formatTimeRemaining(installation.tokenExpiresAt, locale)})
                                        </CodeText>
                                      </span>
                                    ) : null}

                                    {installation.syncError ? (
                                      <Alert variant="warning">
                                        <AlertDescription>{installation.syncError}</AlertDescription>
                                      </Alert>
                                    ) : null}

                                    {filteredRepos.length === 0 ? (
                                      <span className="text-label text-muted-foreground">
                                        {pickText(locale, '没有匹配的授权仓库', 'No matching repositories')}
                                      </span>
                                    ) : (
                                      <Table density="compact">
                                        <TableHeader>
                                          <TableRow>
                                            <TableHead>{pickText(locale, '仓库', 'Repository')}</TableHead>
                                            <TableHead priority="secondary">{pickText(locale, '可见性', 'Visibility')}</TableHead>
                                            <TableHead>{pickText(locale, '订阅', 'Action')}</TableHead>
                                          </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                          {filteredRepos.map((repo) => {
                                            const autoReply =
                                              autoSet.has('*') || autoSet.has(repo.fullName.toLowerCase());
                                            return (
                                              <TableRow key={repo.fullName}>
                                                <TableCell>
                                                  <ContentStack direction="row" align="center" gap="tight">
                                                    <CodeText>{repo.fullName}</CodeText>
                                                    {autoReply ? (
                                                      <Badge variant="info">{pickText(locale, '自动回复', 'Auto-Reply')}</Badge>
                                                    ) : null}
                                                  </ContentStack>
                                                </TableCell>
                                                <TableCell priority="secondary">
                                                  <ContentStack direction="row" gap="tight">
                                                    <Badge variant={repo.private ? 'warning' : 'secondary'}>
                                                      {repo.private ? 'Private' : 'Public'}
                                                    </Badge>
                                                    {repo.defaultBranch ? (
                                                      <Badge variant="outline">{repo.defaultBranch}</Badge>
                                                    ) : null}
                                                  </ContentStack>
                                                </TableCell>
                                                <TableCell>
                                                  <Button
                                                    type="button"
                                                    variant="secondary"
                                                    size="sm"
                                                    disabled={!workbench?.databaseReady}
                                                    onClick={() => openCreateSubscription(repo.fullName)}
                                                  >
                                                    <BellRingIcon />
                                                    {pickText(locale, '订阅事件', 'Subscribe')}
                                                  </Button>
                                                </TableCell>
                                              </TableRow>
                                            );
                                          })}
                                        </TableBody>
                                      </Table>
                                    )}
                                  </ContentStack>
                                </CardContent>
                              </Card>
                            );
                          })}
                        </Grid>
                      )}
                    </Section>
                  </ContentStack>
                </TabsContent>

                {/* ── Tab 2: Webhook Diagnostics, endpoint.test, Rate Limit & Workspaces ── */}
                <TabsContent value="diagnostics">
                  <ContentStack gap="section">
                    <Grid min="20rem">
                      <Card>
                        <CardHeader>
                          <CardTitle>
                            {pickText(locale, 'Webhook 端点与连通测试', 'Webhook Endpoint & Connectivity')}
                          </CardTitle>
                          <CardDescription>
                            {pickText(
                              locale,
                              '检查当前实例 Webhook 回调挂载、HMAC 验签计数并执行实时端点连通探活。',
                              'Inspect mounted webhook callback, HMAC verification stats, and run live connectivity checks.',
                            )}
                          </CardDescription>
                        </CardHeader>
                        <CardContent>
                          <ContentStack gap="stack">
                            <div className="gh-url-box">
                              <ContentStack gap="tight">
                                <span className="text-label text-muted-foreground">
                                  {pickText(locale, '回调端点 URL', 'Webhook Payload URL')}
                                </span>
                                <CodeText className="gh-mono-break">{activeCallbackUrl}</CodeText>
                              </ContentStack>
                              <Button
                                type="button"
                                variant="white"
                                size="sm"
                                onClick={() => void handleCopy('diag-wh-url', activeCallbackUrl)}
                              >
                                {copiedId === 'diag-wh-url' ? <CheckIcon /> : <CopyIcon />}
                                {copiedId === 'diag-wh-url'
                                  ? pickText(locale, '已复制', 'Copied')
                                  : pickText(locale, '复制', 'Copy')}
                              </Button>
                            </div>

                            <KeyValueList
                              columns={2}
                              items={[
                                {
                                  label: pickText(locale, '签名保护', 'HMAC Status'),
                                  value: (
                                    <Badge variant={activeSecretConfigured ? 'success' : 'warning'}>
                                      {activeSecretConfigured
                                        ? pickText(locale, 'HMAC 已验签', 'HMAC Armed')
                                        : pickText(locale, '未配 Secret', 'No Secret')}
                                    </Badge>
                                  ),
                                },
                                {
                                  label: pickText(locale, '路由挂载', 'Route Mount'),
                                  value: (
                                    <Badge variant={activeRouteRegistered ? 'info' : 'secondary'}>
                                      {activeRouteRegistered
                                        ? pickText(locale, '已挂载监听', 'Active')
                                        : pickText(locale, '未挂载', 'Inactive')}
                                    </Badge>
                                  ),
                                },
                                {
                                  label: pickText(locale, '总投递 / 成功', 'Total / OK'),
                                  value: (
                                    <span className="gh-tabular">
                                      {activeTotalEvents} / {selectedWb?.webhook?.stats?.succeeded ?? 0}
                                    </span>
                                  ),
                                },
                                {
                                  label: pickText(locale, '无效签名拦截', 'Invalid Signatures'),
                                  value: <span className="gh-tabular">{activeInvalidSigs}</span>,
                                },
                              ]}
                            />

                            {selectedAccount ? (
                              <ContentStack gap="tight">
                                <ContentStack direction="row" gap="tight" align="center">
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    disabled={busyKey !== null}
                                    loading={busyKey === `test:${selectedAccount.endpointId}`}
                                    onClick={() => void handleTestConnection(selectedAccount.endpointId)}
                                  >
                                    <ActivityIcon />
                                    {pickText(locale, '测试连通性', 'Test Connection')}
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={busyKey !== null}
                                    loading={busyKey === `verify:${selectedAccount.endpointId}`}
                                    onClick={() => void handleVerifyLiveEndpoint(selectedAccount.endpointId)}
                                  >
                                    <ShieldCheckIcon />
                                    {pickText(locale, '验证 App 凭据', 'Verify Credentials')}
                                  </Button>
                                </ContentStack>

                                {activeEndpointTest ? (
                                  <div
                                    className="gh-test-result"
                                    data-state={activeEndpointTest.result.connected ? 'ok' : 'error'}
                                  >
                                    <ContentStack gap="tight">
                                      <ContentStack direction="row" align="center" gap="tight">
                                        <span className="text-label font-medium">
                                          {activeEndpointTest.result.connected
                                            ? pickText(locale, '端点在线可达', 'Endpoint Reachable')
                                            : pickText(locale, '端点连接异常', 'Endpoint Unreachable')}
                                        </span>
                                        {activeEndpointTest.result.latencyMs !== undefined ? (
                                          <Badge variant="outline" className="gh-tabular">
                                            {activeEndpointTest.result.latencyMs} ms
                                          </Badge>
                                        ) : null}
                                        {activeEndpointTest.result.phase ? (
                                          <Badge variant="secondary">{activeEndpointTest.result.phase}</Badge>
                                        ) : null}
                                      </ContentStack>
                                      {activeEndpointTest.result.message ? (
                                        <span className="text-xs">{activeEndpointTest.result.message}</span>
                                      ) : null}
                                    </ContentStack>
                                    <span className="text-xs gh-tabular">
                                      {formatTimestamp(activeEndpointTest.testedAt, locale)}
                                    </span>
                                  </div>
                                ) : null}
                              </ContentStack>
                            ) : null}
                          </ContentStack>
                        </CardContent>
                      </Card>

                      <Card>
                        <CardHeader>
                          <CardTitle>
                            <ContentStack direction="row" align="center" gap="tight">
                              <GaugeIcon className="size-4 text-primary" />
                              <span>GitHub API Rate Limit</span>
                            </ContentStack>
                          </CardTitle>
                          <CardDescription>
                            {pickText(
                              locale,
                              '来自 GitHub 响应头与 /rate_limit 的实时余量',
                              'Live quota captured from GitHub headers & /rate_limit',
                            )}
                          </CardDescription>
                        </CardHeader>
                        <CardContent>
                          {rateLimit ? (
                            <ContentStack gap="stack">
                              <ProgressMeter
                                value={rateLimit.remaining}
                                max={rateLimit.limit || 5000}
                                tone={ratePct !== null && ratePct > 25 ? 'success' : 'warning'}
                                showValue
                                label="GitHub API Rate Limit"
                              />
                              <KeyValueList
                                columns={2}
                                items={[
                                  {
                                    label: pickText(locale, '剩余配额', 'Remaining'),
                                    value: (
                                      <span className="gh-tabular">
                                        {rateLimit.remaining} / {rateLimit.limit}
                                      </span>
                                    ),
                                  },
                                  {
                                    label: pickText(locale, '配额重置', 'Reset In'),
                                    value: (
                                      <span className="gh-tabular">
                                        {formatTimeRemaining(rateLimit.resetAt, locale)}
                                      </span>
                                    ),
                                  },
                                  {
                                    label: pickText(locale, '资源池', 'Resource'),
                                    value: rateLimit.resource ?? 'core',
                                  },
                                  {
                                    label: pickText(locale, '观测时间', 'Observed At'),
                                    value: (
                                      <span className="gh-tabular">
                                        {formatTimestamp(rateLimit.updatedAt, locale)}
                                      </span>
                                    ),
                                  },
                                ]}
                              />
                            </ContentStack>
                          ) : (
                            <EmptyState
                              illustration="generic"
                              compact
                              title={pickText(locale, '尚未采集 API 配额快照', 'No Rate Limit Snapshot Yet')}
                              description={pickText(
                                locale,
                                '执行一次「验证 App 凭据」或「测试连通性」后，会自动读取响应头中的剩余限额与重置时间。',
                                'Run Verify Credentials or Test Connection to capture live REST API quota headers.',
                              )}
                            />
                          )}
                        </CardContent>
                      </Card>
                    </Grid>

                    <Section
                      title={pickText(locale, '近期入站 Webhook 投递记录', 'Recent Webhook Deliveries')}
                      description={pickText(
                        locale,
                        '展示最近 50 条入站 Webhook 投递的来源仓库、事件类型与签名/分发处理结果。',
                        'Last 50 webhook deliveries received by running endpoints (sanitized summary).',
                      )}
                    >
                      {combinedWebhookEvents.length === 0 ? (
                        <EmptyState
                          illustration="logs"
                          compact
                          title={pickText(locale, '暂未捕获入站 Webhook 投递', 'No Webhook Deliveries Captured')}
                          description={pickText(
                            locale,
                            '将回调 URL 与 HMAC Secret 写入 GitHub App 后，最新入站投递与验签结果会实时呈现于此。',
                            'Once GitHub sends signed POST deliveries to your callback URL, real-time verification logs appear here.',
                          )}
                        />
                      ) : (
                        <Table density="compact">
                          <TableHeader>
                            <TableRow>
                              <TableHead>{pickText(locale, '时间', 'Time')}</TableHead>
                              <TableHead>{pickText(locale, '事件', 'Event')}</TableHead>
                              <TableHead>{pickText(locale, '来源仓库', 'Repository')}</TableHead>
                              <TableHead priority="secondary">{pickText(locale, '触发者', 'Sender')}</TableHead>
                              <TableHead priority="secondary">{pickText(locale, '实例 / Delivery', 'Instance')}</TableHead>
                              <TableHead>{pickText(locale, '结果', 'Outcome')}</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {combinedWebhookEvents.map(({ endpointId, record }) => {
                              const outcome = webhookOutcomeBadge(record.outcome, locale);
                              return (
                                <TableRow key={`${endpointId}:${record.id}`}>
                                  <TableCell className="gh-tabular">
                                    {formatTimestamp(record.timestamp, locale)}
                                  </TableCell>
                                  <TableCell>
                                    <CodeText>
                                      {record.action ? `${record.event}.${record.action}` : record.event}
                                    </CodeText>
                                  </TableCell>
                                  <TableCell>{record.repo ? <CodeText>{record.repo}</CodeText> : '—'}</TableCell>
                                  <TableCell priority="secondary">{record.sender || '—'}</TableCell>
                                  <TableCell priority="secondary">
                                    <ContentStack direction="row" gap="tight" align="center">
                                      <Badge variant="outline">{endpointId}</Badge>
                                      {record.deliveryId ? <CodeText>{record.deliveryId.slice(0, 8)}</CodeText> : null}
                                    </ContentStack>
                                  </TableCell>
                                  <TableCell>
                                    <StatusDot tone={outcome.tone}>
                                      {outcome.label} ({record.statusCode})
                                    </StatusDot>
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                      )}
                    </Section>

                    <Section
                      title={pickText(locale, '托管 Git 工作区 (workspace_root)', 'Managed Git Workspaces')}
                      description={
                        <ContentStack direction="row" align="center" gap="tight">
                          <FolderGitIcon className="size-4 text-primary" />
                          <span>{pickText(locale, '托管目录：', 'Workspace root: ')}</span>
                          <CodeText>{selectedWb?.workspaceRoot ?? defaults.workspaceRoot}</CodeText>
                        </ContentStack>
                      }
                    >
                      {activeWorkspaces.length === 0 ? (
                        <EmptyState
                          illustration="generic"
                          compact
                          title={pickText(locale, '工作区尚无本地克隆仓库', 'No Managed Clones Yet')}
                          description={pickText(
                            locale,
                            '当机器人执行代码任务克隆目标仓库时，本地目录路径与当前分支状态会自动纳入托管视图。',
                            'Repositories cloned by the bot under workspace_root will appear here with branch metadata.',
                          )}
                        />
                      ) : (
                        <Table density="compact">
                          <TableHeader>
                            <TableRow>
                              <TableHead>{pickText(locale, '仓库', 'Repository')}</TableHead>
                              <TableHead>{pickText(locale, '当前分支', 'Branch')}</TableHead>
                              <TableHead priority="secondary">{pickText(locale, '本地路径', 'Local Path')}</TableHead>
                              <TableHead priority="secondary">{pickText(locale, '最近变更', 'Updated')}</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {activeWorkspaces.map((ws) => (
                              <TableRow key={ws.path}>
                                <TableCell>
                                  <CodeText>{ws.repo}</CodeText>
                                </TableCell>
                                <TableCell>
                                  <Badge variant="info" tone={4}>{ws.branch || 'detached'}</Badge>
                                </TableCell>
                                <TableCell priority="secondary">
                                  <CodeText className="gh-mono-break">{ws.path}</CodeText>
                                </TableCell>
                                <TableCell priority="secondary" className="gh-tabular">
                                  {formatTimestamp(ws.updatedAt, locale)}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      )}
                    </Section>
                  </ContentStack>
                </TabsContent>

                {/* ── Tab 3: Account Overview, Quick Actions & OAuth Bindings ── */}
                <TabsContent value="overview">
                  <ContentStack gap="section">
                    <Section
                      title={pickText(locale, '账号身份摘要与快捷操作', 'Account Identity & Quick Actions')}
                      description={pickText(
                        locale,
                        '核查当前选中实例的身份凭据、指令前缀与权限范围，并一键进入专属对话或管理操作。',
                        'Inspect credentials, command prefix, permission scope, and jump directly into account chat or editing.',
                      )}
                    >
                      {!selectedAccount ? (
                        <EmptyState
                          illustration="record"
                          title={pickText(locale, '请选择或接入一个 GitHub 账号', 'Select or Connect an Account')}
                          description={pickText(
                            locale,
                            '从左侧账号栏任选一个集成实例，即可查看身份凭据摘要、打开 /scope 会话或调整指令前缀。',
                            'Pick an account in the left rail to inspect identity permissions, jump to scope chat, or edit settings.',
                          )}
                          action={
                            canAdd
                              ? {
                                  label: pickText(locale, '接入新实例', 'Add Instance'),
                                  variant: 'soft',
                                  onSelect: openAddDialog,
                                }
                              : undefined
                          }
                        />
                      ) : (
                        <Card>
                          <CardHeader>
                            <ContentStack direction="row" align="center" justify="between">
                              <ContentStack gap="tight">
                                <CardTitle>{selectedAccount.endpointId}</CardTitle>
                                <CardDescription>
                                  {pickText(
                                    locale,
                                    `认证模式：${selectedAuthMode} · 所属主机：${selectedWb?.host || selectedCfg.host || 'github.com'}`,
                                    `Auth: ${selectedAuthMode} · Host: ${selectedWb?.host || selectedCfg.host || 'github.com'}`,
                                  )}
                                </CardDescription>
                              </ContentStack>
                              {selectedState ? <StatusDot tone={selectedState.tone}>{selectedState.label}</StatusDot> : null}
                            </ContentStack>
                          </CardHeader>
                          <CardContent>
                            <KeyValueList
                              columns={2}
                              items={[
                                {
                                  label: 'App ID',
                                  value: <CodeText>{selectedWb?.appId || selectedCfg.app_id || '—'}</CodeText>,
                                },
                                {
                                  label: pickText(locale, 'Bot 登录名', 'Bot Login'),
                                  value: (
                                    <CodeText>
                                      {selectedWb?.botUser || selectedWb?.botLogin || selectedCfg.bot_login || '—'}
                                    </CodeText>
                                  ),
                                },
                                {
                                  label: pickText(locale, '指令前缀', 'Command Prefix'),
                                  value: (
                                    <CodeText>
                                      {selectedCfg.commandPrefix || pickText(locale, '网关默认', 'Gateway default')}
                                    </CodeText>
                                  ),
                                },
                                {
                                  label: pickText(locale, '权限与模式', 'Permissions & Mode'),
                                  value: (
                                    <ContentStack direction="row" gap="tight">
                                      <Badge variant="info">github:read</Badge>
                                      <Badge variant="info">github:write</Badge>
                                      <Badge variant={selectedWb?.webhookSecretConfigured ? 'success' : 'secondary'}>
                                        {selectedWb?.webhookSecretConfigured ? 'Webhook' : 'API-Only'}
                                      </Badge>
                                    </ContentStack>
                                  ),
                                },
                                {
                                  label: pickText(locale, '自动回复仓库', 'Auto-Reply Repos'),
                                  value:
                                    Array.isArray(selectedWb?.autoReplyRepos) && selectedWb.autoReplyRepos.length > 0
                                      ? selectedWb.autoReplyRepos.join(', ')
                                      : selectedCfg.auto_reply_repos || pickText(locale, '仅 @提及触发', '@mention only'),
                                },
                                {
                                  label: pickText(locale, '托管工作区路径', 'Workspace Root'),
                                  value: (
                                    <CodeText className="gh-mono-break">
                                      {selectedWb?.workspaceRoot ?? defaults.workspaceRoot}
                                    </CodeText>
                                  ),
                                },
                              ]}
                            />
                          </CardContent>
                          <CardFooter>
                            <ContentStack direction="row" gap="tight" align="center" justify="between" className="w-full">
                              <ContentStack direction="row" gap="tight" align="center">
                                <Button asChild variant="secondary" size="sm">
                                  <a
                                    href={buildScopeChatHref(selectedAccount.endpointId)}
                                    onClick={(e) => handleScopeLinkClick(buildScopeChatHref(selectedAccount.endpointId), e)}
                                  >
                                    <MessageSquareIcon />
                                    {pickText(locale, '打开 /scope 对话工作区', 'Open /scope Chat')}
                                  </a>
                                </Button>
                                {runtime?.canManage ? (
                                  <>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      disabled={busyKey !== null || Boolean(selectedAccount.retiring)}
                                      onClick={() => openEditDialog(selectedAccount, selectedWb)}
                                    >
                                      <PencilIcon />
                                      {pickText(locale, '编辑账号配置', 'Edit Account')}
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      disabled={busyKey !== null || Boolean(selectedAccount.retiring)}
                                      onClick={() =>
                                        void runRuntimeMutation(
                                          selectedAccount.desiredEnabled ? 'stop' : 'start',
                                          { instanceId: selectedAccount.instanceId },
                                          selectedAccount.desiredEnabled
                                            ? pickText(locale, `已停止 ${selectedAccount.endpointId}`, `Stopped ${selectedAccount.endpointId}`)
                                            : pickText(locale, `已启动 ${selectedAccount.endpointId}`, `Started ${selectedAccount.endpointId}`),
                                        )
                                      }
                                    >
                                      {selectedAccount.desiredEnabled ? <SquareIcon /> : <PlayIcon />}
                                      {selectedAccount.desiredEnabled
                                        ? pickText(locale, '停止实例', 'Stop')
                                        : pickText(locale, '启动实例', 'Start')}
                                    </Button>
                                  </>
                                ) : null}
                              </ContentStack>

                              {runtime?.canManage && status?.canRemove ? (
                                <Button
                                  type="button"
                                  variant="destructive-outline"
                                  size="sm"
                                  disabled={busyKey !== null || Boolean(selectedAccount.retiring)}
                                  onClick={() =>
                                    setConfirmState({
                                      kind: 'remove-account',
                                      endpointId: selectedAccount.endpointId,
                                      instanceId: selectedAccount.instanceId,
                                    })
                                  }
                                >
                                  <TrashIcon />
                                  {pickText(locale, '删除账号', 'Remove Account')}
                                </Button>
                              ) : null}
                            </ContentStack>
                          </CardFooter>
                        </Card>
                      )}
                    </Section>

                    <Section
                      title={pickText(locale, 'GitHub OAuth 成员绑定 (github_oauth_users)', 'OAuth Account Bindings')}
                      description={pickText(
                        locale,
                        '展示已在聊天中通过 Device Flow（/gh bind）完成授权的 IM 用户映射；控制台不暴露任何 Access Token。',
                        'IM users who completed GitHub OAuth device flow (/gh bind). Tokens are never exposed.',
                      )}
                    >
                      {workbenchOauthUsers.length === 0 ? (
                        <EmptyState
                          illustration="generic"
                          compact
                          title={pickText(locale, '暂无 IM 成员完成 OAuth 绑定', 'No OAuth User Bindings')}
                          description={pickText(
                            locale,
                            '群成员在聊天内通过 /gh bind 完成设备流授权后，其 GitHub 登录映射会统一列在这里供核查与解绑。',
                            'IM members who authorize via /gh bind device flow appear here for review or unbinding.',
                          )}
                        />
                      ) : (
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>{pickText(locale, 'IM 平台', 'Platform')}</TableHead>
                              <TableHead>{pickText(locale, 'IM 用户 ID', 'Platform UID')}</TableHead>
                              <TableHead>{pickText(locale, 'GitHub 账号', 'GitHub Login')}</TableHead>
                              <TableHead priority="secondary">{pickText(locale, '绑定时间', 'Bound At')}</TableHead>
                              <TableHead>{pickText(locale, '操作', 'Actions')}</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {workbenchOauthUsers.map((user) => (
                              <TableRow key={user.id || `${user.platform}:${user.platform_uid}`}>
                                <TableCell>
                                  <Badge variant="secondary">{user.platform}</Badge>
                                </TableCell>
                                <TableCell>
                                  <CodeText>{user.platform_uid}</CodeText>
                                </TableCell>
                                <TableCell>
                                  <Badge variant="success">@{user.github_login}</Badge>
                                </TableCell>
                                <TableCell priority="secondary" className="gh-tabular">
                                  {formatTimestamp(user.created_at, locale)}
                                </TableCell>
                                <TableCell>
                                  <Button
                                    type="button"
                                    variant="danger-text"
                                    size="sm"
                                    onClick={() => setConfirmState({ kind: 'oauth-unbind', user })}
                                  >
                                    <UnlinkIcon />
                                    {pickText(locale, '解绑', 'Unbind')}
                                  </Button>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      )}
                    </Section>
                  </ContentStack>
                </TabsContent>
              </Tabs>
            </ContentStack>
          }
        />

        <AccountDialog
          open={accountDialogOpen}
          onOpenChange={setAccountDialogOpen}
          locale={locale}
          pluginId={pluginId}
          fields={statusFields}
          runtime={runtime}
          defaults={defaults}
          initialState={editorState}
          busy={busyKey !== null}
          onSubmit={handleAccountSubmit}
        />

        <SubscriptionDialog
          open={subscriptionDialogOpen}
          onOpenChange={setSubscriptionDialogOpen}
          locale={locale}
          pluginId={pluginId}
          authorizedRepos={authorizedRepoList}
          defaultRepo={subscriptionDefaultRepo}
          initialSubscription={editingSubscription}
          onSaved={async (message) => {
            setNotice({ kind: 'ok', message });
            await loadAll(false);
          }}
        />

        <ConfirmDialog
          open={confirmState !== null}
          onOpenChange={(open) => {
            if (!open) setConfirmState(null);
          }}
          variant={confirmState?.kind === 'confirm-migration' ? 'default' : 'destructive'}
          title={
            confirmState?.kind === 'remove-account'
              ? pickText(locale, `确认删除 GitHub App：${confirmState.endpointId}`, `Remove Account: ${confirmState.endpointId}`)
              : confirmState?.kind === 'remove-subscription'
                ? pickText(locale, `确认删除订阅：${confirmState.subscription.repo}`, `Delete Subscription: ${confirmState.subscription.repo}`)
                : confirmState?.kind === 'oauth-unbind'
                  ? pickText(locale, `确认解绑 @${confirmState.user.github_login}`, `Unbind @${confirmState.user.github_login}`)
                  : pickText(locale, '确认迁移账号配置到数据库', 'Confirm Account Migration')
          }
          description={
            confirmState?.kind === 'remove-account'
              ? pickText(locale, '删除后将停止 Webhook 路由并移除持久化凭据；此操作不可撤销。', 'This stops webhook routes and deletes saved credentials.')
              : confirmState?.kind === 'remove-subscription'
                ? pickText(
                    locale,
                    `将停止向 ${confirmState.subscription.adapter}/${confirmState.subscription.endpoint} (${confirmState.subscription.target_id}) 推送该仓库事件。`,
                    `Stops routing events from ${confirmState.subscription.repo} to ${confirmState.subscription.target_id}.`,
                  )
                : confirmState?.kind === 'oauth-unbind'
                  ? pickText(
                      locale,
                      `解除 ${confirmState.user.platform}:${confirmState.user.platform_uid} 与 GitHub @${confirmState.user.github_login} 的授权映射。`,
                      `Unbind ${confirmState.user.platform}:${confirmState.user.platform_uid} from @${confirmState.user.github_login}.`,
                    )
                  : pickText(
                      locale,
                      `将迁移账号（${confirmState?.kind === 'confirm-migration' ? confirmState.ids.join(', ') : ''}）至持久化存储管理，后续更改以数据库为准。`,
                      'Migrates configured endpoints to persistent snapshot management.',
                    )
          }
          confirmText={confirmState?.kind === 'remove-account' ? confirmState.endpointId : undefined}
          confirmLabel={
            confirmState?.kind === 'confirm-migration'
              ? pickText(locale, '确认迁移', 'Confirm Migration')
              : pickText(locale, '确认删除', 'Confirm')
          }
          onConfirm={handleConfirmExecute}
        />
      </ContentStack>
    </div>
  );
}
