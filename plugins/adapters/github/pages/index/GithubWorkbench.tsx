import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardDescription,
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
  MiniRingGauge,
  ProgressMeter,
  Section,
  SelectField,
  Skeleton,
  StatCard,
  StatGrid,
  StatusDot,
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
  usePageChrome,
} from '@zhin.js/console-ui';
import { AccountDialog, type AccountDialogEditorState } from './AccountDialog.js';
import { pickText, useLocale } from './i18n.js';
import {
  BellRingIcon,
  CheckIcon,
  CopyIcon,
  GaugeIcon,
  GitBranchIcon,
  GithubMarkIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  RefreshIcon,
  ShieldCheckIcon,
  SquareIcon,
  TrashIcon,
  UnlinkIcon,
  WebhookIcon,
} from './icons.js';
import {
  buildWebhookCallbackUrl,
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
      return { label: pickText(locale, '请求格式异常', 'Bad Request'), tone: 'warn' };
    case 'unconfigured':
      return { label: pickText(locale, '未配置 Secret', 'Unconfigured'), tone: 'warn' };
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
  const [pollInterval, setPollInterval] = useState(0);

  const [activeTab, setActiveTab] = useState('accounts');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [accountDialogOpen, setAccountDialogOpen] = useState(false);
  const [editorState, setEditorState] = useState<AccountDialogEditorState | null>(null);

  const [subscriptionDialogOpen, setSubscriptionDialogOpen] = useState(false);
  const [subscriptionDefaultRepo, setSubscriptionDefaultRepo] = useState<string | undefined>(undefined);

  const [repoFilter, setRepoFilter] = useState('');
  const [selectedEndpointFilter, setSelectedEndpointFilter] = useState<string>('all');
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

  const canAdd = Boolean(runtime?.canManage && status?.canAdd);
  const canSyncAny = workbenchEndpoints.some((ep) => ep.started);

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
      id: workbenchEndpoints.length === 0 ? 'github-main' : `github-${workbenchEndpoints.length + 1}`,
      values: {
        host: defaults.host ?? '',
        webhook_path: defaults.webhookPath,
        workspace_root: defaults.workspaceRoot,
        bot_login: defaults.botLogin ?? '',
        auto_reply_repos: defaults.autoReplyRepos.join(', '),
      },
    });
    setAccountDialogOpen(true);
  }, [workbenchEndpoints.length, defaults]);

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

  const totalAccounts = runtimeEndpoints.filter((e) => !e.removed).length;
  const runningCount = workbenchEndpoints.filter((e) => e.started && e.open).length;
  const webhookSecretCount = workbenchEndpoints.filter((e) => e.webhookSecretConfigured).length;
  const allInstallations = useMemo(() => {
    const items: Array<{ endpointId: string; installation: GitHubInstallationSummary }> = [];
    for (const ep of workbenchEndpoints) {
      if (selectedEndpointFilter !== 'all' && ep.id !== selectedEndpointFilter) continue;
      for (const inst of Array.isArray(ep.installations) ? ep.installations : []) {
        items.push({ endpointId: ep.id, installation: inst });
      }
    }
    return items;
  }, [workbenchEndpoints, selectedEndpointFilter]);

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
  const latestSyncTime = workbenchEndpoints.reduce<number | null>(
    (max, ep) => (ep.lastSyncTime && (!max || ep.lastSyncTime > max) ? ep.lastSyncTime : max),
    null,
  );
  const totalWebhookEvents = workbenchEndpoints.reduce((sum, ep) => sum + (ep.webhook?.stats?.total ?? 0), 0);
  const totalInvalidSigs = workbenchEndpoints.reduce((sum, ep) => sum + (ep.webhook?.stats?.invalidSignature ?? 0), 0);

  const combinedWebhookEvents = useMemo(() => {
    const list: Array<{ endpointId: string; record: GithubWebhookEventRecord }> = [];
    for (const ep of workbenchEndpoints) {
      if (selectedEndpointFilter !== 'all' && ep.id !== selectedEndpointFilter) continue;
      for (const record of Array.isArray(ep.webhook?.recentEvents) ? ep.webhook.recentEvents : []) {
        list.push({ endpointId: ep.id, record });
      }
    }
    list.sort((a, b) => b.record.timestamp - a.record.timestamp);
    return list.slice(0, 50);
  }, [workbenchEndpoints, selectedEndpointFilter]);

  const rateLimit = workbench?.rateLimit ?? null;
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

  const headerActions = useMemo(
    () => (
      <ContentStack direction="row" gap="tight" align="center">
        <Button
          type="button"
          variant="outline"
          disabled={!canSyncAny || busyKey !== null}
          loading={busyKey === 'sync:all'}
          onClick={() => void handleSyncInstallations()}
        >
          <RefreshIcon />
          {pickText(locale, '同步 Installations', 'Sync Installations')}
        </Button>
        {canAdd ? (
          <Button type="button" variant="primary" disabled={busyKey !== null} onClick={openAddDialog}>
            <PlusIcon />
            {pickText(locale, '连接 GitHub App', 'Connect GitHub App')}
          </Button>
        ) : null}
      </ContentStack>
    ),
    [canSyncAny, canAdd, busyKey, locale, handleSyncInstallations, openAddDialog],
  );

  const inShell = usePageChrome({
    title: status?.displayName ?? 'GitHub',
    description: pickText(
      locale,
      'GitHub App 运维工作台 · Installations 授权仓库、Webhook 验签诊断与跨群订阅管理',
      'GitHub App Operations Workbench · Installations, Webhook Diagnostics & Repo Subscriptions',
    ),
    actions: headerActions,
    refresh: {
      onRefresh: () => loadAll(true),
      onAutoRefresh: () => loadAll(false),
      updatedAt,
      intervalMs: pollInterval,
      onIntervalChange: setPollInterval,
      refreshing,
    },
  });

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
      <div className="zhin-github-wb">
        <style>{githubWorkbenchStyles}</style>
        <ContentStack gap="section">
          <Skeleton className="h-24 w-full" />
          <Grid min="14rem">
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-32 w-full" />
          </Grid>
        </ContentStack>
      </div>
    );
  }

  return (
    <div className="zhin-github-wb">
      <style>{githubWorkbenchStyles}</style>
      <ContentStack gap="section">
        {!inShell ? (
          <ContentStack direction="row" align="center" justify="between">
            <ContentStack direction="row" align="center" gap="tight">
              <GithubMarkIcon className="size-5 text-primary" />
              <span className="text-section font-semibold">
                {pickText(locale, 'GitHub 运维工作台', 'GitHub Operations Workbench')}
              </span>
            </ContentStack>
            <ContentStack direction="row" gap="tight" align="center">
              <Button type="button" variant="secondary" loading={refreshing} onClick={() => void loadAll(true)}>
                <RefreshIcon />
                {pickText(locale, '刷新', 'Refresh')}
              </Button>
              {headerActions}
            </ContentStack>
          </ContentStack>
        ) : null}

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
                      const first = runtimeEndpoints.find((ep) => !ep.removed && !ep.retiring);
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

        <StatGrid label={pickText(locale, 'GitHub 运维核心指标', 'GitHub Operations Metrics')}>
          <StatCard
            icon={<GithubMarkIcon />}
            label={pickText(locale, 'GitHub App 实例', 'App Instances')}
            value={`${runningCount} / ${totalAccounts}`}
            badge={
              <StatusDot tone={runningCount > 0 ? 'ok' : totalAccounts > 0 ? 'warn' : 'neutral'}>
                {runningCount > 0
                  ? pickText(locale, '在线', 'Online')
                  : totalAccounts > 0
                    ? pickText(locale, '未连接', 'Idle')
                    : pickText(locale, '未接入', 'Empty')}
              </StatusDot>
            }
            sub={pickText(
              locale,
              `Webhook 验签已配 ${webhookSecretCount} / ${totalAccounts}`,
              `Webhook HMAC: ${webhookSecretCount} / ${totalAccounts}`,
            )}
          />
          <StatCard
            icon={<GitBranchIcon />}
            label={pickText(locale, '授权仓库', 'Authorized Repos')}
            value={totalRepos}
            unit={pickText(locale, '个', 'repos')}
            badge={<Badge variant="info">{totalInstallations} {pickText(locale, '安装', 'inst')}</Badge>}
            sub={
              latestSyncTime
                ? pickText(locale, `上次同步：${formatTimestamp(latestSyncTime, locale)}`, `Synced: ${formatTimestamp(latestSyncTime, locale)}`)
                : pickText(locale, '尚未执行同步', 'Not synced yet')
            }
            onOpen={() => setActiveTab('installations')}
          />
          <StatCard
            icon={<BellRingIcon />}
            label={pickText(locale, '跨群仓库订阅', 'Repo Subscriptions')}
            value={workbench?.subscriptionsTotal ?? workbenchSubscriptions.length}
            badge={<Badge variant="secondary">{workbench?.oauthUsersTotal ?? workbenchOauthUsers.length} OAuth</Badge>}
            sub={pickText(
              locale,
              `共 ${workbenchWorkspaces.length} 个本地托管工作区`,
              `${workbenchWorkspaces.length} cloned workspace(s)`,
            )}
            onOpen={() => setActiveTab('subscriptions')}
          />
          <StatCard
            icon={rateLimit ? <GaugeIcon /> : <WebhookIcon />}
            label={rateLimit ? 'GitHub API Rate Limit' : pickText(locale, 'Webhook 事件诊断', 'Webhook Events')}
            value={rateLimit ? `${rateLimit.remaining}` : totalWebhookEvents}
            unit={rateLimit ? `/ ${rateLimit.limit}` : pickText(locale, '条', 'events')}
            aside={
              ratePct !== null ? (
                <MiniRingGauge percent={ratePct} tone={ratePct > 30 ? 'success' : 'warning'} />
              ) : undefined
            }
            tone={!rateLimit && totalInvalidSigs > 0 ? 'danger' : undefined}
            sub={
              rateLimit
                ? pickText(
                    locale,
                    `重置倒计时：${formatTimeRemaining(rateLimit.resetAt, locale)}`,
                    `Resets in ${formatTimeRemaining(rateLimit.resetAt, locale)}`,
                  )
                : pickText(locale, `无效签名拦截 ${totalInvalidSigs} 次`, `${totalInvalidSigs} invalid signature(s)`)
            }
            onOpen={() => setActiveTab('diagnostics')}
          />
        </StatGrid>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList>
            <TabsTrigger value="accounts">
              {pickText(locale, `App 账号 (${totalAccounts})`, `App Accounts (${totalAccounts})`)}
            </TabsTrigger>
            <TabsTrigger value="installations">
              {pickText(locale, `Installations 与仓库 (${totalRepos})`, `Installations & Repos (${totalRepos})`)}
            </TabsTrigger>
            <TabsTrigger value="subscriptions">
              {pickText(
                locale,
                `订阅与 OAuth (${workbench?.subscriptionsTotal ?? workbenchSubscriptions.length}/${workbench?.oauthUsersTotal ?? workbenchOauthUsers.length})`,
                `Subscriptions & OAuth (${workbench?.subscriptionsTotal ?? workbenchSubscriptions.length}/${workbench?.oauthUsersTotal ?? workbenchOauthUsers.length})`,
              )}
            </TabsTrigger>
            <TabsTrigger value="diagnostics">
              {pickText(locale, 'Webhook 与工作区', 'Webhook & Workspaces')}
            </TabsTrigger>
          </TabsList>

          {/* ── Tab 1: App Accounts & Onboarding ─────────────────────────── */}
          <TabsContent value="accounts">
            <ContentStack gap="section">
              {runtimeEndpoints.filter((item) => !item.removed).length === 0 ? (
                <Section
                  title={pickText(locale, '接入第一个 GitHub App 机器人', 'Connect Your First GitHub App Bot')}
                  description={pickText(
                    locale,
                    'GitHub 适配器已改为由本工作台直接接管 App 接入、私钥验证与运行配置。',
                    'Manage GitHub App onboarding, PEM key verification, and webhook routing directly here.',
                  )}
                >
                  <div className="gh-hero-surface">
                    <ContentStack gap="stack">
                      <div className="gh-step-grid">
                        <div className="gh-step-card">
                          <ContentStack gap="tight">
                            <Badge variant="info">Step 1</Badge>
                            <strong>{pickText(locale, '创建 GitHub App 并生成私钥', 'Create App & Private Key')}</strong>
                            <p className="text-label text-muted-foreground">
                              {pickText(
                                locale,
                                '在 GitHub Developer Settings 中创建 App，授予 Issues / Pull requests / Contents 读写权限并下载 .pem 文件。',
                                'Create a GitHub App with Issues/PRs/Contents permissions and download the .pem private key.',
                              )}
                            </p>
                          </ContentStack>
                        </div>
                        <div className="gh-step-card">
                          <ContentStack gap="tight">
                            <Badge variant="info">Step 2</Badge>
                            <strong>{pickText(locale, '上传 .pem 私钥并一键验证', 'Upload .pem & Verify')}</strong>
                            <p className="text-label text-muted-foreground">
                              {pickText(
                                locale,
                                '点击下方「连接 GitHub App」，填入 App ID 并上传私钥，保存前即可直接测试凭据与发现组织仓库。',
                                'Upload the .pem file inside the onboarding modal and test credentials before saving.',
                              )}
                            </p>
                          </ContentStack>
                        </div>
                        <div className="gh-step-card">
                          <ContentStack gap="tight">
                            <Badge variant="info">Step 3</Badge>
                            <strong>{pickText(locale, '填回 Webhook URL 与 Secret', 'Configure Webhook')}</strong>
                            <p className="text-label text-muted-foreground">
                              {pickText(
                                locale,
                                '将下方的回调 URL 与生成的 Webhook Secret 填入 GitHub App 设置，即可实时接收评论与仓库事件。',
                                'Copy the callback URL below and HMAC secret into GitHub App webhook settings.',
                              )}
                            </p>
                          </ContentStack>
                        </div>
                      </div>

                      <div className="gh-url-box">
                        <ContentStack gap="tight">
                          <span className="text-label font-medium">
                            {pickText(locale, '默认 Webhook Payload URL', 'Default Webhook Payload URL')}
                          </span>
                          <CodeText className="gh-mono-break">{buildWebhookCallbackUrl(defaults.webhookPath)}</CodeText>
                        </ContentStack>
                        <ContentStack direction="row" gap="tight">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              void handleCopy('default-wh-url', buildWebhookCallbackUrl(defaults.webhookPath))
                            }
                          >
                            {copiedId === 'default-wh-url' ? <CheckIcon /> : <CopyIcon />}
                            {copiedId === 'default-wh-url'
                              ? pickText(locale, '已复制', 'Copied')
                              : pickText(locale, '复制回调地址', 'Copy URL')}
                          </Button>
                          {canAdd ? (
                            <Button type="button" variant="primary" size="sm" onClick={openAddDialog}>
                              <PlusIcon />
                              {pickText(locale, '添加 GitHub App', 'Add GitHub App')}
                            </Button>
                          ) : null}
                        </ContentStack>
                      </div>
                    </ContentStack>
                  </div>
                </Section>
              ) : (
                <Section
                  title={pickText(locale, 'GitHub App 实例与连接管理', 'GitHub App Accounts & Connections')}
                  description={pickText(
                    locale,
                    '支持多账号独立启停、凭据验证、Webhook 回调地址复制与仓库白名单配置。',
                    'Control start/stop lifecycle, verify App credentials, copy webhook endpoints, and manage repo policies.',
                  )}
                  actions={
                    canAdd ? (
                      <Button type="button" variant="secondary" size="sm" onClick={openAddDialog}>
                        <PlusIcon />
                        {pickText(locale, '新增 App 账号', 'New App Account')}
                      </Button>
                    ) : null
                  }
                >
                  <Grid min="22rem">
                    {runtimeEndpoints
                      .filter((item) => !item.removed)
                      .map((rt) => {
                        const wb = workbenchByInstance.get(rt.instanceId);
                        const cfg = configuredByInstance.get(rt.instanceId) ?? {};
                        const state = accountStateDisplay(rt, wb, locale);
                        const webhookPath = wb?.webhookPath ?? cfg.webhook_path ?? defaults.webhookPath;
                        const callbackUrl = buildWebhookCallbackUrl(webhookPath);
                        const wbInstallations = Array.isArray(wb?.installations) ? wb.installations : [];
                        const wbAutoReplyRepos = Array.isArray(wb?.autoReplyRepos) ? wb.autoReplyRepos : [];
                        const repoCount = wbInstallations.reduce((s, i) => s + (i.repoCount ?? 0), 0);
                        const copyKey = `wh-${rt.instanceId}`;

                        return (
                          <Card
                            key={rt.instanceId}
                            className="gh-account-card"
                            data-online={wb?.started && wb?.open ? 'true' : undefined}
                          >
                            <CardHeader>
                              <ContentStack direction="row" align="start" justify="between">
                                <ContentStack gap="tight">
                                  <CardTitle>
                                    <ContentStack direction="row" align="center" gap="tight">
                                      <span>{rt.endpointId}</span>
                                      {wb?.host || cfg.host ? (
                                        <Badge variant="outline">{wb?.host ?? cfg.host}</Badge>
                                      ) : null}
                                    </ContentStack>
                                  </CardTitle>
                                  <CardDescription>
                                    {wb?.botUser || wb?.botLogin || cfg.bot_login || 'GitHub App'}
                                  </CardDescription>
                                </ContentStack>
                                <StatusDot tone={state.tone}>{state.label}</StatusDot>
                              </ContentStack>
                            </CardHeader>

                            <CardContent>
                              <ContentStack gap="stack">
                                <div className="gh-url-box">
                                  <ContentStack gap="tight">
                                    <ContentStack direction="row" align="center" gap="tight">
                                      <WebhookIcon className="size-4 text-primary" />
                                      <Badge variant={wb?.webhookSecretConfigured ? 'success' : 'warning'}>
                                        {wb?.webhookSecretConfigured
                                          ? pickText(locale, 'HMAC-SHA256 已配置', 'HMAC Configured')
                                          : pickText(locale, '仅 API 模式 (无 Secret)', 'API Only (No Secret)')}
                                      </Badge>
                                      {wb?.webhook?.routeRegistered ? (
                                        <Badge variant="info">{pickText(locale, '路由已挂载', 'Route Active')}</Badge>
                                      ) : null}
                                    </ContentStack>
                                    <CodeText className="gh-mono-break">{callbackUrl}</CodeText>
                                  </ContentStack>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => void handleCopy(copyKey, callbackUrl)}
                                  >
                                    {copiedId === copyKey ? <CheckIcon /> : <CopyIcon />}
                                    {copiedId === copyKey ? pickText(locale, '已复制', 'Copied') : pickText(locale, '复制', 'Copy')}
                                  </Button>
                                </div>

                                <KeyValueList
                                  columns={2}
                                  items={[
                                    {
                                      label: 'App ID',
                                      value: <CodeText>{wb?.appId || cfg.app_id || '—'}</CodeText>,
                                    },
                                    {
                                      label: pickText(locale, 'Installations / 仓库', 'Installations / Repos'),
                                      value: `${wbInstallations.length} / ${repoCount}`,
                                    },
                                    {
                                      label: pickText(locale, '自动回复仓库', 'Auto-Reply Repos'),
                                      value:
                                        wbAutoReplyRepos.length > 0
                                          ? wbAutoReplyRepos.join(', ')
                                          : cfg.auto_reply_repos || pickText(locale, '未限制 / 仅 @提及', 'Default (@mention)'),
                                    },
                                    {
                                      label: pickText(locale, '工作区目录', 'Workspace Root'),
                                      value: <CodeText className="gh-mono-break">{wb?.workspaceRoot ?? defaults.workspaceRoot}</CodeText>,
                                    },
                                  ]}
                                />

                                {wb?.startFailure || rt.startFailure ? (
                                  <ErrorAlert
                                    error={
                                      wb?.startFailure?.message ||
                                      rt.startFailure?.message ||
                                      pickText(locale, '启动失败，请检查 App ID / Private Key', 'Start failed')
                                    }
                                    onRetry={
                                      runtime?.canManage
                                        ? () =>
                                            void runRuntimeMutation(
                                              'start',
                                              { instanceId: rt.instanceId },
                                              pickText(locale, `已重新发起启动 ${rt.endpointId}`, `Starting ${rt.endpointId}`),
                                            )
                                        : undefined
                                    }
                                  />
                                ) : null}

                                {wb?.lastSyncError ? (
                                  <Alert variant="warning">
                                    <AlertDescription>
                                      {pickText(locale, `最近同步警告：${wb.lastSyncError}`, `Last sync warning: ${wb.lastSyncError}`)}
                                    </AlertDescription>
                                  </Alert>
                                ) : null}

                                <ContentStack direction="row" gap="tight" align="center">
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    disabled={busyKey !== null}
                                    loading={busyKey === `verify:${rt.endpointId}`}
                                    onClick={() => void handleVerifyLiveEndpoint(rt.endpointId)}
                                  >
                                    <ShieldCheckIcon />
                                    {pickText(locale, '验证凭据', 'Verify')}
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    disabled={!wb?.started || busyKey !== null}
                                    loading={busyKey === `sync:${rt.endpointId}`}
                                    onClick={() => void handleSyncInstallations(rt.endpointId)}
                                  >
                                    <RefreshIcon />
                                    {pickText(locale, '同步安装', 'Sync')}
                                  </Button>
                                  {runtime?.canManage ? (
                                    <>
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        disabled={busyKey !== null || rt.retiring}
                                        onClick={() =>
                                          void runRuntimeMutation(
                                            rt.desiredEnabled ? 'stop' : 'start',
                                            { instanceId: rt.instanceId },
                                            rt.desiredEnabled
                                              ? pickText(locale, `已停止 ${rt.endpointId}`, `Stopped ${rt.endpointId}`)
                                              : pickText(locale, `已启动 ${rt.endpointId}`, `Started ${rt.endpointId}`),
                                          )
                                        }
                                      >
                                        {rt.desiredEnabled ? <SquareIcon /> : <PlayIcon />}
                                        {rt.desiredEnabled
                                          ? pickText(locale, '停止', 'Stop')
                                          : pickText(locale, '启动', 'Start')}
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        disabled={busyKey !== null || rt.retiring}
                                        onClick={() => openEditDialog(rt, wb)}
                                      >
                                        <PencilIcon />
                                        {pickText(locale, '配置', 'Configure')}
                                      </Button>
                                      {status?.canRemove ? (
                                        <Button
                                          type="button"
                                          variant="destructive-outline"
                                          size="sm"
                                          disabled={busyKey !== null || rt.retiring}
                                          onClick={() =>
                                            setConfirmState({
                                              kind: 'remove-account',
                                              endpointId: rt.endpointId,
                                              instanceId: rt.instanceId,
                                            })
                                          }
                                        >
                                          <TrashIcon />
                                          {pickText(locale, '删除', 'Remove')}
                                        </Button>
                                      ) : null}
                                    </>
                                  ) : null}
                                </ContentStack>
                              </ContentStack>
                            </CardContent>
                          </Card>
                        );
                      })}
                  </Grid>
                </Section>
              )}
            </ContentStack>
          </TabsContent>

          {/* ── Tab 2: Installations & Authorized Repos ─────────────────── */}
          <TabsContent value="installations">
            <Section
              title={pickText(locale, 'App Installations 与授权仓库视图', 'App Installations & Authorized Repositories')}
              description={pickText(
                locale,
                '展示每个已安装组织/用户的 Installation Token 状态与当前可访问仓库，支持一键手动同步与直接创建事件订阅。',
                'Inspect Installation Token state and authorized repositories across organizations and user accounts.',
              )}
              actions={
                <ContentStack direction="row" gap="tight" align="center">
                  {workbenchEndpoints.length > 1 ? (
                    <SelectField
                      value={selectedEndpointFilter}
                      options={[
                        { value: 'all', label: pickText(locale, '全部账号', 'All Accounts') },
                        ...workbenchEndpoints.map((ep) => ({ value: ep.id, label: ep.id })),
                      ]}
                      onValueChange={setSelectedEndpointFilter}
                    />
                  ) : null}
                  <Input
                    value={repoFilter}
                    placeholder={pickText(locale, '筛选组织或仓库名…', 'Filter owner or repo…')}
                    onChange={(e) => setRepoFilter(e.target.value)}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={!canSyncAny || busyKey !== null}
                    loading={busyKey === 'sync:all'}
                    onClick={() => void handleSyncInstallations()}
                  >
                    <RefreshIcon />
                    {pickText(locale, '立即同步', 'Sync Now')}
                  </Button>
                </ContentStack>
              }
            >
              {allInstallations.length === 0 ? (
                <EmptyState
                  illustration="record"
                  title={pickText(locale, '暂无已发现的 App Installations', 'No Installations Discovered')}
                  description={
                    canSyncAny
                      ? pickText(locale, '点击「立即同步」从 GitHub App 拉取最新安装列表与仓库权限。', 'Click Sync Now to fetch installations and repos from GitHub.')
                      : pickText(locale, '请先在「App 账号」页签接入并启动至少一个 GitHub App。', 'Connect and start a GitHub App instance first.')
                  }
                  action={
                    canSyncAny
                      ? {
                          label: pickText(locale, '同步 Installations', 'Sync Installations'),
                          variant: 'primary',
                          onSelect: () => void handleSyncInstallations(),
                        }
                      : canAdd
                        ? {
                            label: pickText(locale, '连接 GitHub App', 'Connect GitHub App'),
                            variant: 'primary',
                            onSelect: openAddDialog,
                          }
                        : undefined
                  }
                />
              ) : (
                <Grid min="22rem">
                  {allInstallations.map(({ endpointId, installation }) => {
                    const query = repoFilter.trim().toLowerCase();
                    const instRepos = Array.isArray(installation.repos) ? installation.repos : [];
                    const filteredRepos = query
                      ? instRepos.filter(
                          (repo) =>
                            repo.fullName.toLowerCase().includes(query) ||
                            installation.accountLogin.toLowerCase().includes(query),
                        )
                      : instRepos;
                    if (query && filteredRepos.length === 0 && !installation.accountLogin.toLowerCase().includes(query)) {
                      return null;
                    }
                    const badge = tokenStatusBadge(installation.tokenStatus, locale);
                    const epObj = workbenchEndpoints.find((item) => item.id === endpointId);
                    const autoSet = new Set(
                      (Array.isArray(epObj?.autoReplyRepos) ? epObj.autoReplyRepos : []).map((item) => item.toLowerCase()),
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
                                  `实例 ${endpointId} · Installation #${installation.id} · ${installation.repoCount} 个仓库`,
                                  `Instance ${endpointId} · Installation #${installation.id} · ${installation.repoCount} repos`,
                                )}
                              </CardDescription>
                            </ContentStack>
                            <Badge variant={badge.variant}>{badge.label}</Badge>
                          </ContentStack>
                        </CardHeader>
                        <CardContent>
                          <ContentStack gap="stack">
                            {installation.tokenExpiresAt ? (
                              <span className="text-label text-muted-foreground">
                                {pickText(
                                  locale,
                                  `Token 有效期至 ${formatTimestamp(installation.tokenExpiresAt, locale)}（剩余 ${formatTimeRemaining(installation.tokenExpiresAt, locale)}）`,
                                  `Token expires ${formatTimestamp(installation.tokenExpiresAt, locale)} (${formatTimeRemaining(installation.tokenExpiresAt, locale)})`,
                                )}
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
                                    <TableHead>{pickText(locale, '仓库名称', 'Repository')}</TableHead>
                                    <TableHead priority="secondary">{pickText(locale, '属性', 'Visibility')}</TableHead>
                                    <TableHead>{pickText(locale, '操作', 'Action')}</TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {filteredRepos.map((repo) => {
                                    const autoReply = autoSet.has('*') || autoSet.has(repo.fullName.toLowerCase());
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
                                            {repo.defaultBranch ? <Badge variant="outline">{repo.defaultBranch}</Badge> : null}
                                          </ContentStack>
                                        </TableCell>
                                        <TableCell>
                                          <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            disabled={!workbench?.databaseReady}
                                            onClick={() => {
                                              setSubscriptionDefaultRepo(repo.fullName);
                                              setSubscriptionDialogOpen(true);
                                            }}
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
          </TabsContent>

          {/* ── Tab 3: Cross-group Subscriptions & OAuth Users ───────────── */}
          <TabsContent value="subscriptions">
            <ContentStack gap="section">
              {!workbench?.databaseReady ? (
                <Banner tone="warn">
                  {pickText(locale, '数据库尚未启动，订阅与 OAuth 数据暂不可用', 'Database not ready')}
                </Banner>
              ) : null}

              <Section
                title={pickText(locale, '跨群仓库订阅 (github_subscriptions)', 'Cross-Group Repo Subscriptions')}
                description={pickText(
                  locale,
                  '配置仓库事件（push / pull_request / issue / star / fork / unstar）向任意 IM 群聊或私聊投递。',
                  'Manage repository event subscriptions pushed to IM conversations.',
                )}
                actions={
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={!workbench?.databaseReady}
                    onClick={() => {
                      setSubscriptionDefaultRepo(undefined);
                      setSubscriptionDialogOpen(true);
                    }}
                  >
                    <PlusIcon />
                    {pickText(locale, '新增订阅规则', 'Add Subscription')}
                  </Button>
                }
              >
                {workbenchSubscriptions.length === 0 ? (
                  <EmptyState
                    illustration="tasks"
                    compact
                    title={pickText(locale, '暂无跨群仓库订阅', 'No Repository Subscriptions')}
                    description={pickText(
                      locale,
                      '点击右上角「新增订阅规则」或在聊天中对机器人使用 github subscribe 工具添加。',
                      'Add a subscription here or via the github_subscribe tool in chat.',
                    )}
                    action={
                      workbench?.databaseReady
                        ? {
                            label: pickText(locale, '新增仓库订阅', 'Add Subscription'),
                            variant: 'soft',
                            onSelect: () => {
                              setSubscriptionDefaultRepo(undefined);
                              setSubscriptionDialogOpen(true);
                            },
                          }
                        : undefined
                    }
                  />
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{pickText(locale, 'GitHub 仓库', 'Repository')}</TableHead>
                        <TableHead>{pickText(locale, '订阅事件', 'Events')}</TableHead>
                        <TableHead>{pickText(locale, '投递通道', 'IM Channel')}</TableHead>
                        <TableHead priority="secondary">{pickText(locale, '目标会话', 'Target Session')}</TableHead>
                        <TableHead>{pickText(locale, '操作', 'Actions')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {workbenchSubscriptions.map((sub) => (
                        <TableRow key={sub.id}>
                          <TableCell>
                            <CodeText>{sub.repo}</CodeText>
                          </TableCell>
                          <TableCell>
                            <div className="gh-chip-wrap">
                              {(Array.isArray(sub.events) ? sub.events : []).map((ev) => (
                                <Badge key={ev} variant="info">
                                  {ev}
                                </Badge>
                              ))}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline">
                              {sub.adapter} / {sub.endpoint}
                            </Badge>
                          </TableCell>
                          <TableCell priority="secondary">
                            <CodeText>
                              {sub.target_type}:{sub.target_id}
                            </CodeText>
                          </TableCell>
                          <TableCell>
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
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </Section>

              <Section
                title={pickText(locale, 'GitHub OAuth 用户绑定 (github_oauth_users)', 'OAuth Account Bindings')}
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
                    title={pickText(locale, '暂无 OAuth 绑定用户', 'No OAuth Users Bound')}
                    description={pickText(
                      locale,
                      '用户在 IM 群聊或私聊中使用 GitHub 绑定工具授权后，会出现在此列表中并支持随时解绑。',
                      'Bound users appear here once someone completes /gh bind in chat.',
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
                          <TableCell priority="secondary">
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

          {/* ── Tab 4: Webhook Diagnostics, Rate Limit & Workspaces ───── */}
          <TabsContent value="diagnostics">
            <ContentStack gap="section">
              <Section
                title={pickText(locale, 'Webhook 验签配置与速率限制', 'Webhook Diagnostics & API Rate Limit')}
                description={pickText(
                  locale,
                  '核对每个实例的 HMAC-SHA256 验签状态、HTTP 路由挂载情况以及当前 GitHub REST API 配额。',
                  'Inspect HMAC-SHA256 webhook verification status, mounted routes, and GitHub API rate limit.',
                )}
              >
                <Grid min="20rem">
                  <Card>
                    <CardHeader>
                      <CardTitle>{pickText(locale, 'Webhook 接收与验签健康度', 'Webhook Endpoint Health')}</CardTitle>
                      <CardDescription>
                        {pickText(locale, '实时统计最近入站 Webhook 签名校验与分发结果', 'Delivery and signature check counters')}
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <ContentStack gap="stack">
                        <div className="gh-url-box">
                          <ContentStack gap="tight">
                            <span className="text-label text-muted-foreground">
                              {pickText(locale, '当前默认接收路由', 'Default Webhook URL')}
                            </span>
                            <CodeText className="gh-mono-break">{buildWebhookCallbackUrl(defaults.webhookPath)}</CodeText>
                          </ContentStack>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void handleCopy('diag-wh-url', buildWebhookCallbackUrl(defaults.webhookPath))}
                          >
                            {copiedId === 'diag-wh-url' ? <CheckIcon /> : <CopyIcon />}
                          </Button>
                        </div>

                        {workbenchEndpoints.length > 0 ? (
                          <KeyValueList
                            columns={2}
                            items={workbenchEndpoints.map((ep) => ({
                              label: ep.id,
                              value: (
                                <ContentStack direction="row" gap="tight" align="center">
                                  <Badge variant={ep.webhook?.secretConfigured ? 'success' : 'warning'}>
                                    {ep.webhook?.secretConfigured
                                      ? pickText(locale, 'HMAC 已验签', 'HMAC On')
                                      : pickText(locale, '未配 Secret', 'No Secret')}
                                  </Badge>
                                  <CodeText>{ep.webhook?.webhookPath ?? defaults.webhookPath}</CodeText>
                                </ContentStack>
                              ),
                              hint: pickText(
                                locale,
                                `接收 ${ep.webhook?.stats?.total ?? 0} · 成功 ${ep.webhook?.stats?.succeeded ?? 0} · 失败/验签错 ${ep.webhook?.stats?.failed ?? 0}`,
                                `Total ${ep.webhook?.stats?.total ?? 0} · OK ${ep.webhook?.stats?.succeeded ?? 0} · Fail ${ep.webhook?.stats?.failed ?? 0}`,
                              ),
                            }))}
                          />
                        ) : (
                          <span className="text-label text-muted-foreground">
                            {pickText(locale, '尚未运行 GitHub App 实例', 'No endpoint instances running')}
                          </span>
                        )}
                      </ContentStack>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle>GitHub API Rate Limit</CardTitle>
                      <CardDescription>
                        {pickText(locale, '来自 GitHub 响应头与 /rate_limit 的实时余量', 'Live quota captured from GitHub headers & /rate_limit')}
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
                                value: `${rateLimit.remaining} / ${rateLimit.limit}`,
                              },
                              {
                                label: pickText(locale, '配额重置', 'Reset In'),
                                value: formatTimeRemaining(rateLimit.resetAt, locale),
                              },
                              {
                                label: pickText(locale, '资源池', 'Resource'),
                                value: rateLimit.resource ?? 'core',
                              },
                              {
                                label: pickText(locale, '观测时间', 'Observed At'),
                                value: formatTimestamp(rateLimit.updatedAt, locale),
                              },
                            ]}
                          />
                        </ContentStack>
                      ) : (
                        <EmptyState
                          illustration="generic"
                          compact
                          title={pickText(locale, '尚未采集到 Rate Limit 数据', 'No Rate Limit Data Yet')}
                          description={pickText(
                            locale,
                            '执行「验证 App 凭据」或「同步 Installations」后自动更新实时配额。',
                            'Verify credentials or sync installations to capture rate limit headers.',
                          )}
                        />
                      )}
                    </CardContent>
                  </Card>
                </Grid>
              </Section>

              <Section
                title={pickText(locale, '近期收到的 Webhook 事件摘要', 'Recent Webhook Deliveries')}
                description={pickText(
                  locale,
                  '展示最近 50 条入站 Webhook 投递的来源仓库、事件类型与签名/分发处理结果（内存摘要，不含私钥或密钥）。',
                  'Last 50 webhook deliveries received by running endpoints (sanitized summary).',
                )}
              >
                {combinedWebhookEvents.length === 0 ? (
                  <EmptyState
                    illustration="logs"
                    compact
                    title={pickText(locale, '近期尚未收到 Webhook 请求', 'No Recent Webhook Events')}
                    description={pickText(
                      locale,
                      '在 GitHub App 设置好 Payload URL 与 Webhook Secret 后，新投递的事件会实时显示在此处。',
                      'Once GitHub sends webhook events to your configured URL, summaries will appear here.',
                    )}
                  />
                ) : (
                  <Table density="compact">
                    <TableHeader>
                      <TableRow>
                        <TableHead>{pickText(locale, '时间', 'Time')}</TableHead>
                        <TableHead>{pickText(locale, '事件类型', 'Event')}</TableHead>
                        <TableHead>{pickText(locale, '来源仓库', 'Repository')}</TableHead>
                        <TableHead priority="secondary">{pickText(locale, '触发者', 'Sender')}</TableHead>
                        <TableHead priority="secondary">{pickText(locale, '实例 / Delivery', 'Instance')}</TableHead>
                        <TableHead>{pickText(locale, '处理结果', 'Outcome')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {combinedWebhookEvents.map(({ endpointId, record }) => {
                        const outcome = webhookOutcomeBadge(record.outcome, locale);
                        return (
                          <TableRow key={`${endpointId}:${record.id}`}>
                            <TableCell>{formatTimestamp(record.timestamp, locale)}</TableCell>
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
                title={pickText(locale, '托管 Git 工作区概览 (workspace_root)', 'Managed Git Workspaces')}
                description={
                  <ContentStack direction="row" align="center" gap="tight">
                    <span>{pickText(locale, '当前默认目录：', 'Default root: ')}</span>
                    <CodeText>{defaults.workspaceRoot}</CodeText>
                  </ContentStack>
                }
              >
                {workbenchWorkspaces.length === 0 ? (
                  <EmptyState
                    illustration="generic"
                    compact
                    title={pickText(locale, '工作区目录中尚无克隆仓库', 'No Cloned Workspaces Found')}
                    description={pickText(
                      locale,
                      '当机器人处理代码任务或调用 WorkspaceManager 克隆仓库时，本地仓库目录与当前分支会显示在此处。',
                      'Repositories cloned under workspace_root will appear here with their current branch.',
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
                      {workbenchWorkspaces.map((ws) => (
                        <TableRow key={ws.path}>
                          <TableCell>
                            <CodeText>{ws.repo}</CodeText>
                          </TableCell>
                          <TableCell>
                            <Chip tone={4}>{ws.branch || 'detached'}</Chip>
                          </TableCell>
                          <TableCell priority="secondary">
                            <CodeText className="gh-mono-break">{ws.path}</CodeText>
                          </TableCell>
                          <TableCell priority="secondary">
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
        </Tabs>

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
