import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { definePage } from '@zhin.js/console-contract';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  CodeText,
  ConfirmDialog,
  ContentStack,
  Disclosure,
  EmptyState,
  Grid,
  LoadingBlock,
  PageHeader,
  RecordCard,
  RefreshControl,
  Section,
  StatCard,
  StatGrid,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  usePageChrome,
} from '@zhin.js/console-ui';
import { AccountFormDialog } from './AccountFormDialog.js';
import { AssetsPanel } from './AssetsPanel.js';
import { ProtocolQsignPanel, RiskReconnectPanel } from './DiagnosticsPanel.js';
import {
  IconActivity,
  IconMessage,
  IconPlay,
  IconPlus,
  IconQrCode,
  IconServer,
  IconShield,
  IconSquare,
  IconTrash,
  IconUsers,
  IconWrench,
} from './icons.js';
import { LoginChallengeWorkbench } from './LoginChallengeWorkbench.js';
import {
  consoleRpc,
  describeError,
  formatDurationMs,
  navigateSpa,
  pluginRpc,
  resolveIcqqPluginId,
} from './rpc.js';
import { icqqWorkbenchStyles } from './styles.js';
import type {
  ConsoleEndpointSummary,
  IcqqAccountFormValues,
  IcqqAssetsOverview,
  IcqqConfigDriftView,
  IcqqConfiguredEndpoint,
  IcqqOpsAccount,
  IcqqOpsOverview,
  IcqqRuntimeEndpoint,
  IcqqStatusView,
  LegacyLoginTask,
  LoginFlow,
  PageNotice,
  QsignCheckResponse,
  QsignProbeItem,
} from './types.js';

export const meta = definePage({
  title: 'ICQQ',
  titleI18n: { en: 'ICQQ' },
  icon: 'MessageCircle',
  order: 64,
  requiredPermissions: ['icqq:read'],
  keywords: {
    'zh-CN': ['QQ', '扫码登录', '适配器', 'QSign', '风控'],
    en: ['qq', 'qr login', 'adapter', 'qsign'],
  },
});

const DEFAULT_FORM_VALUES: IcqqAccountFormValues = {
  id: '',
  password: '',
  platform: '5',
  ver: '9.1.70',
  signApiAddr: '',
  qqnt: false,
  ntLogin: false,
  dataDir: '',
  autoReconnect: true,
  autoServer: true,
  logLevel: 'warn',
  commandPrefix: '',
};

const PLATFORM_NAMES: Readonly<Record<string, string>> = {
  '1': 'Android 手机',
  '2': 'aPad 平板',
  '3': 'Android 手表',
  '4': 'macOS 桌面',
  '5': 'iPad 平板',
  '6': 'Android Pad',
};

function asBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return fallback;
}

function safeHost(raw: string | undefined): string | undefined {
  if (!raw || raw === '••••••' || raw.includes('${')) return undefined;
  try {
    return new URL(raw).host || undefined;
  } catch {
    return undefined;
  }
}

function formValuesFromConfigured(
  id: string,
  configured: IcqqConfiguredEndpoint,
): IcqqAccountFormValues {
  const v = configured.values;
  return {
    id,
    password: '',
    platform: v.platform || '2',
    ver: v.ver || '9.1.70',
    signApiAddr: v.signApiAddr || '',
    qqnt: asBoolean(v.qqnt, false),
    ntLogin: asBoolean(v.ntLogin, false),
    dataDir: v.dataDir || '',
    autoReconnect: asBoolean(v.autoReconnect, true),
    autoServer: asBoolean(v.autoServer, true),
    logLevel: v.logLevel || 'warn',
    commandPrefix: v.commandPrefix || '',
  };
}

function deriveMergedAccounts(
  status: IcqqStatusView | null,
  ops: IcqqOpsOverview | null,
  endpoints: readonly ConsoleEndpointSummary[],
): readonly IcqqOpsAccount[] {
  if (Array.isArray(ops?.accounts) && ops.accounts.length > 0) {
    return ops.accounts;
  }
  const configured = status?.configured ?? [];
  const runtimeEndpoints = status?.runtime?.endpoints ?? [];
  const byRuntimeId = new Map<string, IcqqRuntimeEndpoint>(
    runtimeEndpoints.map((ep) => [ep.endpointId, ep]),
  );
  const byEndpointId = new Map<string, ConsoleEndpointSummary>();
  for (const ep of endpoints) {
    if (ep.adapter && ep.adapter !== 'icqq') continue;
    if (ep.name) byEndpointId.set(ep.name, ep);
    if (ep.endpoint?.id) byEndpointId.set(ep.endpoint.id, ep);
  }

  return configured.map((entry) => {
    const rt = byRuntimeId.get(entry.id);
    const ce = byEndpointId.get(entry.id) ?? (rt ? byEndpointId.get(rt.canonicalId) : undefined);
    const v = entry.values ?? {};
    const platform = Number.parseInt(v.platform || '2', 10) || 2;
    const encoded = encodeURIComponent(entry.id);
    const online = Boolean(ce?.connected || ce?.status === 'online');
    return {
      endpointId: entry.id,
      ...(entry.instanceId ?? rt?.instanceId ? { instanceId: entry.instanceId ?? rt?.instanceId } : {}),
      desiredEnabled: rt?.desiredEnabled ?? true,
      started: rt?.started ?? online,
      admitted: rt?.admitted ?? online,
      online,
      transportState: online ? 'open' : rt?.started ? 'connecting' : 'stopped',
      everOnline: online,
      reloginAttempts: rt?.startAttempt ?? 0,
      reloginMaxAttempts: 8,
      reloginPending: Boolean(rt?.nextRetryAt),
      reloginInFlight: false,
      lastAutoFailure: 'network',
      dataDirDisplay: v.dataDir && v.dataDir !== '••••••' ? v.dataDir : `data/icqq/${entry.id}`,
      friendCount: 0,
      groupCount: 0,
      ...(rt?.startFailure?.message ? { startFailureMessage: rt.startFailure.message } : {}),
      ...(rt?.nextRetryAt ? { nextRetryAt: rt.nextRetryAt } : {}),
      stat: {
        startTime: ce?.connectedAt ?? 0,
        uptimeMs: online && ce?.connectedAt ? Math.max(0, Date.now() - ce.connectedAt) : 0,
        lostTimes: 0,
        recvMsgCnt: 0,
        sentMsgCnt: 0,
        recvPktCnt: 0,
        sentPktCnt: 0,
        msgCntPerMin: 0,
      },
      protocol: {
        platform,
        platformLabel: PLATFORM_NAMES[String(platform)] ?? `协议 ${platform}`,
        ver: v.ver || '9.1.70',
        qqnt: asBoolean(v.qqnt, false),
        ntLogin: asBoolean(v.ntLogin, false),
        autoReconnect: asBoolean(v.autoReconnect, true),
        autoServer: asBoolean(v.autoServer, true),
        logLevel: v.logLevel || 'warn',
        signConfigured: Boolean(v.signApiAddr),
        ...(safeHost(v.signApiAddr) ? { signHost: safeHost(v.signApiAddr) } : {}),
      },
      recentEvents: [],
      scopeUrl: `/scope/icqq/${encoded}`,
      chatUrl: `/scope/icqq/${encoded}?tab=chat`,
      approvalUrl: `/scope/icqq/${encoded}?tab=chat&inbox=requests`,
    };
  });
}

function accountPayloadFromForm(
  form: IcqqAccountFormValues,
  mode: 'add' | 'edit',
  previous?: IcqqConfiguredEndpoint,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    platform: Number.parseInt(form.platform, 10) || 2,
    ver: form.ver.trim() || '9.1.70',
    qqnt: form.qqnt,
    ntLogin: form.ntLogin,
    autoReconnect: form.autoReconnect,
    autoServer: form.autoServer,
    logLevel: form.logLevel || 'warn',
  };
  if (form.commandPrefix.trim()) {
    payload.commandPrefix = form.commandPrefix.trim();
  } else if (mode === 'edit' && previous?.values.commandPrefix) {
    payload.commandPrefix = '';
  }
  if (form.dataDir.trim()) {
    payload.dataDir = form.dataDir.trim();
  }
  if (form.password.trim()) {
    payload.password = form.password.trim();
  }
  if (form.signApiAddr.trim() && form.signApiAddr.trim() !== '••••••') {
    payload.signApiAddr = form.signApiAddr.trim();
  } else if (mode === 'edit' && !form.signApiAddr.trim() && previous?.values.signApiAddr && previous.values.signApiAddr !== '••••••') {
    payload.signApiAddr = '';
  }
  return payload;
}

function accountCardBadge(account: IcqqOpsAccount, hasChallenge: boolean): {
  readonly status: 'ok' | 'warn' | 'danger' | 'progress' | 'neutral';
  readonly label: string;
} {
  if (account.online) return { status: 'ok', label: '在线' };
  if (hasChallenge || account.pendingChallenge) return { status: 'warn', label: '待验证' };
  if (!account.desiredEnabled || account.transportState === 'stopped') return { status: 'neutral', label: '已停止' };
  if (account.startFailureMessage || account.recentEvents[0]?.kind === 'offline.kickoff') {
    return { status: 'danger', label: account.recentEvents[0]?.kind === 'offline.kickoff' ? '踢线告警' : '异常' };
  }
  if (account.transportState === 'connecting' || account.transportState === 'reconnecting') {
    return { status: 'progress', label: account.transportState === 'reconnecting' ? '重连中' : '连接中' };
  }
  return { status: 'warn', label: '离线' };
}

export default function IcqqWorkbenchPage() {
  const [pluginId, setPluginId] = useState<string>('root/icqq');
  const [tab, setTab] = useState<string>('accounts');
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [intervalSec, setIntervalSec] = useState<number>(10);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [status, setStatus] = useState<IcqqStatusView | null>(null);
  const [ops, setOps] = useState<IcqqOpsOverview | null>(null);
  const [assets, setAssets] = useState<IcqqAssetsOverview | null>(null);
  const [endpoints, setEndpoints] = useState<readonly ConsoleEndpointSummary[]>([]);
  const [flows, setFlows] = useState<readonly LoginFlow[]>([]);
  const [legacyTasks, setLegacyTasks] = useState<readonly LegacyLoginTask[]>([]);
  const [drift, setDrift] = useState<IcqqConfigDriftView | null>(null);
  const [probeByEndpoint, setProbeByEndpoint] = useState<Readonly<Record<string, QsignProbeItem>>>({});
  const [fullFlowsById, setFullFlowsById] = useState<Readonly<Record<string, LoginFlow>>>({});

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<PageNotice | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [dialogMode, setDialogMode] = useState<'add' | 'edit' | null>(null);
  const [editTarget, setEditTarget] = useState<{
    readonly id: string;
    readonly instanceId?: string;
    readonly values: IcqqAccountFormValues;
    readonly configured?: IcqqConfiguredEndpoint;
  } | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<IcqqOpsAccount | null>(null);
  const [migrationConfirmed, setMigrationConfirmed] = useState<boolean>(false);

  const generationRef = useRef(0);

  const pushNotice = useCallback((kind: PageNotice['kind'], text: string) => {
    setNotice({ id: Date.now(), kind, text });
  }, []);

  const refreshAll = useCallback(async (targetPluginId = pluginId, background = false) => {
    const seq = ++generationRef.current;
    if (background) setRefreshing(true);
    else setLoading(true);

    try {
      const results = await Promise.allSettled([
        pluginRpc<IcqqStatusView>(targetPluginId, 'status'),
        pluginRpc<IcqqOpsOverview>(targetPluginId, 'ops-overview'),
        pluginRpc<IcqqAssetsOverview>(targetPluginId, 'assets-overview'),
        consoleRpc<{ endpoints?: readonly ConsoleEndpointSummary[] }>('endpoint.list'),
        consoleRpc<{ flows?: readonly LoginFlow[] }>('login.flow.list', { adapter: 'icqq' }),
        consoleRpc<{ tasks?: readonly LegacyLoginTask[] }>('login.list'),
        pluginRpc<IcqqConfigDriftView>(targetPluginId, 'endpoint-drift'),
      ]);
      if (seq !== generationRef.current) return;

      const [statusRes, opsRes, assetsRes, epRes, flowRes, legacyRes, driftRes] = results;
      if (statusRes.status === 'fulfilled' && statusRes.value) setStatus(statusRes.value);
      if (opsRes.status === 'fulfilled' && opsRes.value) setOps(opsRes.value);
      if (assetsRes.status === 'fulfilled' && assetsRes.value) setAssets(assetsRes.value);
      if (epRes.status === 'fulfilled' && Array.isArray(epRes.value?.endpoints)) {
        setEndpoints(epRes.value.endpoints);
      }
      if (flowRes.status === 'fulfilled' && Array.isArray(flowRes.value?.flows)) {
        setFlows(flowRes.value.flows.filter((f) => f.adapter === 'icqq'));
      }
      if (legacyRes.status === 'fulfilled' && Array.isArray(legacyRes.value?.tasks)) {
        setLegacyTasks(legacyRes.value.tasks.filter((t) => t.adapter === 'icqq'));
      }
      if (driftRes.status === 'fulfilled' && driftRes.value) {
        setDrift(driftRes.value);
      }

      if (statusRes.status === 'rejected') {
        setLoadError(describeError(statusRes.reason, '读取 ICQQ 适配器状态失败'));
      } else {
        setLoadError(null);
      }
      setLastUpdated(Date.now());
    } finally {
      if (seq === generationRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [pluginId]);

  useEffect(() => {
    let active = true;
    void resolveIcqqPluginId().then((resolved) => {
      if (!active) return;
      setPluginId(resolved);
      void refreshAll(resolved, false);
    });
    return () => { active = false; };
  }, [refreshAll]);

  const mergedFlows = useMemo(() => {
    return flows.map((flow) => {
      const full = fullFlowsById[flow.id];
      if (!full || full.revision < flow.revision) return flow;
      return full;
    });
  }, [flows, fullFlowsById]);

  const activeLoginCount = useMemo(() => {
    const flowCount = mergedFlows.filter((f) => f.state === 'active').length;
    const taskIds = new Set(mergedFlows.map((f) => f.activeTaskId).filter(Boolean));
    const extraLegacy = legacyTasks.filter((t) => !taskIds.has(t.id)).length;
    return flowCount + extraLegacy;
  }, [mergedFlows, legacyTasks]);

  // Poll faster during interactive QR / slider / SMS login challenges.
  useEffect(() => {
    if (intervalSec <= 0 && activeLoginCount === 0) return;
    const ms = activeLoginCount > 0 ? 3_000 : intervalSec * 1_000;
    const timer = setInterval(() => {
      void refreshAll(pluginId, true);
    }, ms);
    return () => clearInterval(timer);
  }, [activeLoginCount, intervalSec, pluginId, refreshAll]);

  useEffect(() => {
    if (activeLoginCount === 0) return;
    const ticker = setInterval(() => setNowMs(Date.now()), 1_000);
    return () => clearInterval(ticker);
  }, [activeLoginCount]);

  const accounts = useMemo(
    () => deriveMergedAccounts(status, ops, endpoints),
    [status, ops, endpoints],
  );

  const configuredById = useMemo(() => {
    const map = new Map<string, IcqqConfiguredEndpoint>();
    for (const entry of status?.configured ?? []) {
      map.set(entry.id, entry);
    }
    return map;
  }, [status]);

  const canManage = Boolean(status?.runtime?.canManage ?? status?.configStore);
  const canAdd = Boolean(status?.canAdd ?? true);
  const canRemove = Boolean(status?.canRemove ?? canManage);
  const expectedGeneration = status?.runtime?.generation;
  const expectedRevision = status?.runtime?.revision;

  const casFields = () => ({
    ...(expectedGeneration !== undefined ? { expectedGeneration } : {}),
    ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    ...(status?.runtime?.needsMigration && migrationConfirmed ? { confirmMigration: true } : {}),
  });

  const handleOpenAdd = () => {
    setDialogError(null);
    setEditTarget(null);
    setDialogMode('add');
  };

  const handleOpenEdit = async (account: IcqqOpsAccount) => {
    let cfg = configuredById.get(account.endpointId);
    if (!cfg) {
      setBusyKey(`edit:${account.endpointId}`);
      try {
        const freshStatus = await pluginRpc<IcqqStatusView>(pluginId, 'status');
        setStatus(freshStatus);
        cfg = freshStatus.configured?.find((entry) => entry.id === account.endpointId);
      } catch {
        cfg = undefined;
      } finally {
        setBusyKey(null);
      }
    }
    if (!cfg) {
      pushNotice('error', `未找到账号 ${account.endpointId} 的实际配置，已阻止打开编辑弹窗`);
      return;
    }
    setDialogError(null);
    setEditTarget({
      id: account.endpointId,
      instanceId: account.instanceId ?? cfg.instanceId,
      values: formValuesFromConfigured(account.endpointId, cfg),
      configured: cfg,
    });
    setDialogMode('edit');
  };

  const handleSaveAccount = async (form: IcqqAccountFormValues) => {
    setBusyKey('dialog:save');
    setDialogError(null);
    try {
      if (dialogMode === 'add') {
        const values = accountPayloadFromForm(form, 'add');
        await pluginRpc(pluginId, 'endpoint-add', {
          id: form.id,
          values,
          ...casFields(),
        });
        pushNotice('ok', `已创建 ICQQ 账号 ${form.id}`);
      } else if (dialogMode === 'edit' && editTarget) {
        const values = accountPayloadFromForm(form, 'edit', editTarget.configured);
        const identityChanged = form.id !== editTarget.id;
        if (identityChanged) {
          await pluginRpc(pluginId, 'endpoint-replace', {
            instanceId: editTarget.instanceId,
            id: form.id,
            values,
            ...casFields(),
          });
          pushNotice('ok', `已将账号 ${editTarget.id} 替换为 ${form.id}`);
        } else {
          await pluginRpc(pluginId, 'endpoint-update', {
            instanceId: editTarget.instanceId,
            id: form.id,
            values,
            ...casFields(),
          });
          pushNotice('ok', `已保存账号 ${form.id} 的协议与配置`);
        }
      }
      setDialogMode(null);
      await refreshAll(pluginId, true);
    } catch (caught) {
      setDialogError(describeError(caught, '保存账号失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleStartStop = async (account: IcqqOpsAccount, action: 'start' | 'stop') => {
    const key = `${action}:${account.endpointId}`;
    setBusyKey(key);
    try {
      await pluginRpc(pluginId, action === 'start' ? 'endpoint-start' : 'endpoint-stop', {
        instanceId: account.instanceId,
        id: account.endpointId,
        ...casFields(),
      });
      pushNotice('ok', action === 'start' ? `正在启动账号 ${account.endpointId}…` : `已停止账号 ${account.endpointId}`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, action === 'start' ? '启动账号失败' : '停止账号失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestConnection = async (account: IcqqOpsAccount) => {
    setBusyKey(`test:${account.endpointId}`);
    try {
      const res = await consoleRpc<{ connected?: boolean; latencyMs?: number; message?: string }>('endpoint.test', {
        adapter: 'icqq',
        endpointKey: account.endpointId,
      });
      pushNotice(
        res?.connected ? 'ok' : 'warn',
        `账号 ${account.endpointId} 连接检查：${res?.message ?? (res?.connected ? '正常' : '未连通')}${res?.latencyMs !== undefined ? ` (${res.latencyMs}ms)` : ''}`,
      );
    } catch (caught) {
      pushNotice('error', describeError(caught, '测试连接失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveAccount = async (account: IcqqOpsAccount) => {
    setBusyKey(`remove:${account.endpointId}`);
    try {
      await pluginRpc(pluginId, 'endpoint-remove', {
        instanceId: account.instanceId,
        id: account.endpointId,
        ...casFields(),
      });
      pushNotice('ok', `已删除 ICQQ 账号 ${account.endpointId}`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '删除账号失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleCheckQsignAll = async () => {
    setBusyKey('qsign:all');
    try {
      const res = await pluginRpc<QsignCheckResponse>(pluginId, 'qsign-check', {});
      const next: Record<string, QsignProbeItem> = { ...probeByEndpoint };
      for (const item of res?.results ?? []) {
        if (item.endpointId) next[item.endpointId] = item;
      }
      setProbeByEndpoint(next);
      pushNotice(res?.ok ? 'ok' : 'warn', res?.message ?? 'QSign 全量诊断已完成');
    } catch (caught) {
      pushNotice('error', describeError(caught, 'QSign 诊断失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleCheckQsignOne = async (endpointId: string) => {
    setBusyKey(`qsign:${endpointId}`);
    try {
      const res = await pluginRpc<QsignCheckResponse>(pluginId, 'qsign-check', { endpointId });
      const first = res?.results?.[0];
      if (first) {
        setProbeByEndpoint((prev) => ({ ...prev, [endpointId]: first }));
      }
      pushNotice(res?.ok ? 'ok' : 'warn', `账号 ${endpointId}：${res?.message ?? '探测完成'}`);
    } catch (caught) {
      pushNotice('error', describeError(caught, 'QSign 测速失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleResetRelogin = async (account: IcqqOpsAccount) => {
    setBusyKey(`reset:${account.endpointId}`);
    try {
      const res = await pluginRpc<{ message?: string }>(pluginId, 'reset-relogin', {
        endpointId: account.endpointId,
        ...(account.instanceId ? { instanceId: account.instanceId } : {}),
        ...casFields(),
      });
      pushNotice('ok', res?.message ?? `已为 ${account.endpointId} 重置退避并重连`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '重置重连失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearSessionCache = async (account: IcqqOpsAccount) => {
    setBusyKey(`clear:${account.endpointId}`);
    try {
      const res = await pluginRpc<{ message?: string }>(pluginId, 'clear-session-cache', {
        endpointId: account.endpointId,
        ...(account.instanceId ? { instanceId: account.instanceId } : {}),
        confirm: true,
        ...casFields(),
      });
      pushNotice('ok', res?.message ?? `已清理 ${account.endpointId} 的缓存并触发重登`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '清理缓存重登失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleLoadFullFlow = useCallback(async (flowId: string, endpointKey: string) => {
    try {
      const res = await consoleRpc<{ flow?: LoginFlow }>('login.flow.get', {
        flowId,
        adapter: 'icqq',
        endpointKey,
      });
      if (res?.flow) {
        setFullFlowsById((prev) => ({ ...prev, [res.flow!.id]: res.flow! }));
      }
    } catch {
      // Ignore transient flow fetch errors
    }
  }, []);

  const handleSubmitLoginAction = async (params: {
    readonly taskId: string;
    readonly endpointKey: string;
    readonly endpointIdentity?: LoginFlow['endpointIdentity'];
    readonly actionId: string;
    readonly inputValue?: string;
    readonly inputKind?: 'code' | 'ticket' | 'text';
    readonly legacyType?: LegacyLoginTask['type'];
  }) => {
    setBusyKey(`submit:${params.taskId}`);
    try {
      const value = params.legacyType
        ? (params.inputValue ?? 'done')
        : {
            action: params.actionId,
            ...(params.inputValue !== undefined
              ? {
                  values: {
                    [params.inputKind === 'ticket' ? 'ticket' : params.inputKind === 'code' ? 'code' : 'value']: params.inputValue,
                  },
                }
              : {}),
          };
      const reply = await consoleRpc<{
        accepted?: boolean;
        pending?: boolean;
        outcome?: { readonly result?: string; readonly message?: string };
        flow?: LoginFlow;
      }>('login.submit', {
        taskId: params.taskId,
        value,
        adapter: 'icqq',
        endpointKey: params.endpointKey,
        ...(params.endpointIdentity ? { endpointIdentity: params.endpointIdentity } : {}),
        wait: true,
      });
      if (reply?.flow) {
        setFullFlowsById((prev) => ({ ...prev, [reply.flow!.id]: reply.flow! }));
      }
      if (reply?.outcome?.message) {
        pushNotice(reply.outcome.result === 'online' || reply.outcome.result === 'accepted' ? 'ok' : 'warn', reply.outcome.message);
      } else {
        pushNotice('ok', `账号 ${params.endpointKey} 登录响应已提交`);
      }
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '提交登录验证失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleCancelLogin = async (params: {
    readonly taskId: string;
    readonly endpointIdentity?: LoginFlow['endpointIdentity'];
  }) => {
    setBusyKey(`cancel:${params.taskId}`);
    try {
      await consoleRpc('login.cancel', {
        taskId: params.taskId,
        reason: 'console_cancelled',
        ...(params.endpointIdentity ? { endpointIdentity: params.endpointIdentity } : {}),
      });
      pushNotice('ok', '已取消该登录验证任务');
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '取消登录验证失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRefreshChallenge = async (endpointKey: string) => {
    setBusyKey(`refresh:${endpointKey}`);
    try {
      await consoleRpc('login.refresh', { adapter: 'icqq', endpointKey });
      pushNotice('ok', `已刷新账号 ${endpointKey} 的登录二维码`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '刷新二维码失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRelogin = async (endpointKey: string) => {
    setBusyKey(`relogin:${endpointKey}`);
    try {
      await consoleRpc('login.relogin', { adapter: 'icqq', endpointKey });
      pushNotice('ok', `已向账号 ${endpointKey} 重新发起登录请求`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '重新登录失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleImportDrift = async (id: string) => {
    setBusyKey(`import:${id}`);
    try {
      await pluginRpc(pluginId, 'endpoint-import', {
        id,
        start: true,
        ...casFields(),
      });
      pushNotice('ok', `已将配置文件中的账号 ${id} 导入运行目录`);
      await refreshAll(pluginId, true);
    } catch (caught) {
      pushNotice('error', describeError(caught, '导入配置账号失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const summary = useMemo(() => {
    if (ops?.summary) return ops.summary;
    const onlineCount = accounts.filter((a) => a.online).length;
    const totalReloginAttempts = accounts.reduce((acc, a) => acc + a.reloginAttempts, 0);
    const offlineOrRiskCount = accounts.filter((a) => (a.desiredEnabled && !a.online) || Boolean(a.startFailureMessage)).length;
    const qsignConfiguredCount = accounts.filter((a) => a.protocol.signConfigured).length;
    const totalFriends = assets?.totalFriends ?? accounts.reduce((acc, a) => acc + a.friendCount, 0);
    const totalGroups = assets?.totalGroups ?? accounts.reduce((acc, a) => acc + a.groupCount, 0);
    return {
      totalAccounts: accounts.length,
      onlineCount,
      offlineCount: Math.max(0, accounts.length - onlineCount),
      connectingCount: 0,
      challengeCount: activeLoginCount,
      totalReloginAttempts,
      offlineOrRiskCount,
      qsignConfiguredCount,
      totalFriends,
      totalGroups,
    };
  }, [ops, accounts, assets, activeLoginCount]);

  const headerActions = useMemo(
    () => (
      <div className="zhin-icqq-row-actions">
        {activeLoginCount > 0 && (
          <Button type="button" variant="outline" size="sm" onClick={() => setTab('accounts')}>
            <IconQrCode />
            待验证 {activeLoginCount}
          </Button>
        )}
        <Button type="button" variant="primary" size="sm" disabled={!canAdd} onClick={handleOpenAdd}>
          <IconPlus />
          添加 QQ 账号
        </Button>
      </div>
    ),
    [activeLoginCount, canAdd],
  );

  const refreshConfig = useMemo(
    () => ({
      onRefresh: () => { void refreshAll(pluginId, true); },
      loading: refreshing,
      lastUpdated: lastUpdated ?? undefined,
      interval: intervalSec,
      onIntervalChange: setIntervalSec,
    }),
    [pluginId, refreshAll, refreshing, lastUpdated, intervalSec],
  );

  const hasChrome = usePageChrome({
    title: 'ICQQ Bot 运维工作台',
    description: '管理 QQ 账号登录挑战、QSign 签名健康探测、退避重连与群/好友资产。',
    actions: headerActions,
    refresh: refreshConfig,
  });

  const challengeEndpointKeys = useMemo(() => {
    const set = new Set<string>();
    for (const f of mergedFlows) if (f.state === 'active') set.add(f.endpointKey);
    for (const t of legacyTasks) set.add(t.endpointKey);
    return set;
  }, [mergedFlows, legacyTasks]);

  const assetAccounts = useMemo(() => {
    if (Array.isArray(assets?.accounts) && assets.accounts.length > 0) return assets.accounts;
    return accounts.map((a) => ({
      endpointId: a.endpointId,
      instanceId: a.instanceId,
      online: a.online,
      nickname: a.nickname,
      uin: a.uin,
      friendCount: a.friendCount,
      groupCount: a.groupCount,
      scopeUrl: a.scopeUrl,
      chatUrl: a.chatUrl,
      approvalUrl: a.approvalUrl,
      groups: [],
    }));
  }, [assets, accounts]);

  return (
    <div className="zhin-icqq">
      <style>{icqqWorkbenchStyles}</style>

      {!hasChrome && (
        <PageHeader
          title="ICQQ Bot 运维工作台"
          description="管理 QQ 账号登录挑战、QSign 签名健康探测、退避重连与群/好友资产。"
          actions={
            <div className="zhin-icqq-row-actions">
              <RefreshControl {...refreshConfig} />
              {headerActions}
            </div>
          }
        />
      )}

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : notice.kind === 'warn' ? 'warning' : 'success'}>
          <AlertDescription>{notice.text}</AlertDescription>
        </Alert>
      )}

      {loadError && (
        <Alert variant="destructive">
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
      )}

      {status?.runtime?.needsMigration && !migrationConfirmed && (
        <Alert variant="warning">
          <AlertDescription>
            <div className="zhin-icqq-toolbar">
              <span>当前账号清单尚未迁移至持久化目录，变更前需由管理员确认迁移（保留原账号与会话历史）。</span>
              {status.runtime.canMigrate && (
                <Button type="button" variant="outline" size="sm" onClick={() => setMigrationConfirmed(true)}>
                  确认迁移模式
                </Button>
              )}
            </div>
          </AlertDescription>
        </Alert>
      )}

      {drift && drift.inSync === false && Array.isArray(drift.entries) && drift.entries.length > 0 && (
        <Disclosure
          summary={`检测到配置文件与持久化账号目录存在 ${drift.entries.length} 项差异`}
          description={drift.configPath ? `配置路径：${drift.configPath}` : undefined}
        >
          <ContentStack gap="tight">
            {drift.entries.map((item) => (
              <div key={`${item.kind}:${item.id}`} className="zhin-icqq-toolbar">
                <div className="zhin-icqq-pills">
                  <CodeText>{item.id}</CodeText>
                  <Badge variant="warning">
                    {item.kind === 'missing_in_directory'
                      ? '仅在配置文件中存在'
                      : item.kind === 'missing_in_config'
                        ? '仅在运行目录中存在'
                        : `字段差异：${item.fields?.join(', ') ?? ''}`}
                  </Badge>
                </div>
                {item.kind === 'missing_in_directory' && canManage && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyKey === `import:${item.id}`}
                    onClick={() => { void handleImportDrift(item.id); }}
                  >
                    导入运行目录
                  </Button>
                )}
              </div>
            ))}
          </ContentStack>
        </Disclosure>
      )}

      <StatGrid label="ICQQ 运行总览">
        <StatCard
          icon={<IconServer />}
          label="在线账号"
          value={`${summary.onlineCount} / ${summary.totalAccounts}`}
          sub={summary.qsignConfiguredCount > 0 ? `${summary.qsignConfiguredCount} 个已配签名服务` : '未配置外部 QSign'}
        />
        <StatCard
          icon={<IconQrCode />}
          label="待验证 / 异常"
          value={summary.challengeCount + summary.offlineOrRiskCount}
          tone="warning"
          sub={summary.challengeCount > 0 ? `${summary.challengeCount} 个待完成扫码/风控` : '无挂起登录验证'}
        />
        <StatCard
          icon={<IconActivity />}
          label="重连退避次数"
          value={summary.totalReloginAttempts}
          tone={summary.totalReloginAttempts > 0 ? 'warning' : undefined}
          sub="累计跨账号重连计数"
        />
        <StatCard
          icon={<IconUsers />}
          label="群与好友资产"
          value={`${summary.totalGroups} / ${summary.totalFriends}`}
          sub="在线群聊总数 / 好友总数"
        />
      </StatGrid>

      {loading && accounts.length === 0 ? (
        <LoadingBlock label="正在加载 ICQQ 运维状态…" lines={4} />
      ) : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="accounts">账号与登录</TabsTrigger>
            <TabsTrigger value="qsign">协议与 QSign 诊断</TabsTrigger>
            <TabsTrigger value="risk">心跳与风控重连</TabsTrigger>
            <TabsTrigger value="assets">群与好友资产</TabsTrigger>
          </TabsList>

          <TabsContent value="accounts">
            <ContentStack gap="section">
              {activeLoginCount > 0 && (
                <Section
                  title="交互式登录验证"
                  description="直接完成二维码扫码、滑块验证码回填、短信验证码或设备锁授权。"
                >
                  <LoginChallengeWorkbench
                    flows={mergedFlows}
                    legacyTasks={legacyTasks}
                    busyKey={busyKey}
                    nowMs={nowMs}
                    onSubmitAction={handleSubmitLoginAction}
                    onCancelLogin={handleCancelLogin}
                    onRefreshChallenge={handleRefreshChallenge}
                    onRelogin={handleRelogin}
                    onLoadFullFlow={handleLoadFullFlow}
                  />
                </Section>
              )}

              <Section
                title="ICQQ 账号列表"
                description="查看协议指纹、连接健康度，并直接启停、测试连接或编辑参数。"
                actions={
                  <Button type="button" variant="outline" size="sm" disabled={!canAdd} onClick={handleOpenAdd}>
                    <IconPlus />
                    新增账号
                  </Button>
                }
              >
                {accounts.length === 0 ? (
                  <EmptyState
                    icon={IconMessage as never}
                    title="尚未配置任何 ICQQ 账号"
                    description="点击下方按钮输入 QQ 号、协议类型与 QSign 地址，即可启动扫码或密码登录。"
                    action={
                      <Button type="button" variant="primary" disabled={!canAdd} onClick={handleOpenAdd}>
                        <IconPlus />
                        立即添加 QQ 账号
                      </Button>
                    }
                  />
                ) : (
                  <Grid min="20rem">
                    {accounts.map((account) => {
                      const hasChallenge = challengeEndpointKeys.has(account.endpointId);
                      const badge = accountCardBadge(account, hasChallenge);
                      const startBusy = busyKey === `start:${account.endpointId}`;
                      const stopBusy = busyKey === `stop:${account.endpointId}`;
                      const testBusy = busyKey === `test:${account.endpointId}`;
                      const reloginBusy = busyKey === `relogin:${account.endpointId}`;
                      const cfg = configuredById.get(account.endpointId);
                      const prefix = cfg?.values.commandPrefix;

                      return (
                        <RecordCard
                          key={account.endpointId}
                          title={
                            <div className="zhin-icqq-pills">
                              <CodeText>{account.endpointId}</CodeText>
                              {account.nickname && <span>{account.nickname}</span>}
                              <StatusBadge status={badge.status}>{badge.label}</StatusBadge>
                            </div>
                          }
                          fields={[
                            {
                              key: 'protocol',
                              label: '协议与签名',
                              value: (
                                <div className="zhin-icqq-pills">
                                  <Badge variant="info">{account.protocol.platformLabel}</Badge>
                                  <Badge variant="neutral">ver {account.protocol.ver}</Badge>
                                  {account.protocol.qqnt && <Badge variant="success">QQNT</Badge>}
                                  {account.protocol.ntLogin && <Badge variant="outline">NTLogin</Badge>}
                                  <Badge variant={account.protocol.signConfigured ? 'success' : 'neutral'}>
                                    {account.protocol.signConfigured ? (account.protocol.signHost ?? 'QSign 已配') : '无 QSign'}
                                  </Badge>
                                </div>
                              ),
                            },
                            {
                              key: 'stats',
                              label: '会话与资产',
                              value: account.online
                                ? `${account.groupCount} 群 · ${account.friendCount} 好友 · 在线 ${formatDurationMs(account.stat.uptimeMs)}`
                                : `退避计数 ${account.reloginAttempts} / ${account.reloginMaxAttempts} · 掉线 ${account.stat.lostTimes} 次`,
                            },
                            {
                              key: 'extra',
                              label: '运行参数',
                              value: `前缀 ${prefix ? prefix : '默认'} · 日志 ${account.protocol.logLevel} · ${account.protocol.autoReconnect ? '自动重连' : '手动重连'}`,
                            },
                          ]}
                          actions={
                            <div className="zhin-icqq-row-actions">
                              {!account.desiredEnabled || !account.started ? (
                                <Button
                                  type="button"
                                  variant="primary"
                                  size="sm"
                                  disabled={!canManage || startBusy}
                                  aria-busy={startBusy || undefined}
                                  onClick={() => { void handleToggleStartStop(account, 'start'); }}
                                >
                                  <IconPlay />
                                  启动
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={!canManage || stopBusy}
                                  aria-busy={stopBusy || undefined}
                                  onClick={() => { void handleToggleStartStop(account, 'stop'); }}
                                >
                                  <IconSquare />
                                  停止
                                </Button>
                              )}

                              {account.started && !account.online && (
                                <Button
                                  type="button"
                                  variant="soft"
                                  size="sm"
                                  disabled={reloginBusy}
                                  aria-busy={reloginBusy || undefined}
                                  onClick={() => { void handleRelogin(account.endpointId); }}
                                >
                                  重新登录
                                </Button>
                              )}

                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={testBusy}
                                aria-busy={testBusy || undefined}
                                onClick={() => { void handleTestConnection(account); }}
                              >
                                <IconShield />
                                测试连接
                              </Button>

                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={!canManage || !cfg || busyKey === `edit:${account.endpointId}`}
                                aria-busy={busyKey === `edit:${account.endpointId}` || undefined}
                                onClick={() => { void handleOpenEdit(account); }}
                              >
                                <IconWrench />
                                编辑
                              </Button>

                              <Button asChild variant="ghost" size="sm">
                                <a
                                  className="console-touch"
                                  href={account.chatUrl}
                                  onClick={(e) => { e.preventDefault(); navigateSpa(account.chatUrl); }}
                                >
                                  <IconMessage />
                                  聊天
                                </a>
                              </Button>

                              {canRemove && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setRemoveTarget(account)}
                                >
                                  <IconTrash />
                                  删除
                                </Button>
                              )}
                            </div>
                          }
                        >
                          {account.startFailureMessage && (
                            <Alert variant="destructive">
                              <AlertDescription>{account.startFailureMessage}</AlertDescription>
                            </Alert>
                          )}
                        </RecordCard>
                      );
                    })}
                  </Grid>
                )}
              </Section>
            </ContentStack>
          </TabsContent>

          <TabsContent value="qsign">
            <ProtocolQsignPanel
              accounts={accounts}
              probeByEndpoint={probeByEndpoint}
              busyKey={busyKey}
              onCheckAll={handleCheckQsignAll}
              onCheckOne={handleCheckQsignOne}
            />
          </TabsContent>

          <TabsContent value="risk">
            <RiskReconnectPanel
              accounts={accounts}
              canManage={canManage}
              busyKey={busyKey}
              onResetRelogin={handleResetRelogin}
              onClearSessionCache={handleClearSessionCache}
            />
          </TabsContent>

          <TabsContent value="assets">
            <AssetsPanel
              accounts={assetAccounts}
              totalFriends={summary.totalFriends}
              totalGroups={summary.totalGroups}
            />
          </TabsContent>
        </Tabs>
      )}

      <AccountFormDialog
        open={dialogMode !== null}
        mode={dialogMode ?? 'add'}
        initialValues={editTarget?.values ?? DEFAULT_FORM_VALUES}
        initialId={editTarget?.id}
        submitting={busyKey === 'dialog:save'}
        error={dialogError}
        onOpenChange={(open) => { if (!open) setDialogMode(null); }}
        onSubmit={handleSaveAccount}
        onTestSignUrl={(url) => pluginRpc<QsignCheckResponse>(pluginId, 'qsign-check', { signApiAddr: url })}
      />

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(open) => { if (!open) setRemoveTarget(null); }}
        variant="destructive"
        title={removeTarget ? `确认移除 ICQQ 账号 ${removeTarget.endpointId}？` : '确认移除账号？'}
        description="将从账号目录移除该 QQ 配置并停止对应在线连接；本地设备缓存目录保留。"
        confirmText={removeTarget?.endpointId}
        confirmLabel="确认移除"
        onConfirm={async () => {
          if (!removeTarget) return;
          await handleRemoveAccount(removeTarget);
        }}
      />
    </div>
  );
}
