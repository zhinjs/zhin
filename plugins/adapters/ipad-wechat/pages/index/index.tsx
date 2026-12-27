import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { definePage } from '@zhin.js/console/plugin';
import {
  AdapterEmptyGuide,
  AdapterWorkbenchShell,
  PluginRpcError,
  useCurrentLocale,
  type AdapterWorkbenchAlert,
} from '@zhin.js/client';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CodeText,
  ContentStack,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Disclosure,
  LoadingBlock,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  usePageChrome,
} from '@zhin.js/ui';
import type { ConsoleLoginFlow } from '@zhin.js/console';
import { AccountList } from './AccountList.js';
import {
  AccountEditorDialog,
  DeleteAccountDialog,
  MigrationConfirmDialog,
  type AccountEditorMode,
  type AccountEditorSubmitPayload,
} from './AccountDialogs.js';
import {
  IconPlay,
  IconShield,
  IconSquare,
  IconTrash,
  IconWechatIpadBrand,
  IconWrench,
} from './icons.js';
import { QrLoginPanel } from './QrLoginPanel.js';
import { ipadWechatWorkbenchStyles } from './styles.js';
import {
  IPAD_WECHAT_ADAPTER_KEY,
  IPAD_WECHAT_DICTIONARY,
  accountStatusMeta,
  buildAccountViews,
  callConsoleRpc,
  callPluginRpc,
  errorText,
  isAccountPendingLogin,
  normalizeDrift,
  normalizeEndpointSummaries,
  normalizeFlows,
  normalizeStatus,
  normalizeTasks,
  resolveIpadWechatPluginId,
  sortAccountsForRail,
  type ConnectionTestResult,
  type IpadWechatAccountView,
  type IpadWechatDriftInfo,
  type IpadWechatRuntimeStatus,
  createIpadWechatTranslator,
} from './workbench.js';

export const meta = definePage({
  title: '微信 iPad',
  titleI18n: { en: 'iPad WeChat' },
  icon: 'MessageCircle',
  order: 78,
  requiredPermissions: ['ipad-wechat:read'],
  keywords: {
    'zh-CN': ['个人微信', 'iPad 协议', '扫码登录'],
    en: ['wechat', 'weixin', 'qr login'],
  },
});

export interface IpadWechatWorkbenchProps {
  readonly pluginId?: string;
  readonly adapterKey?: string;
  readonly refreshKey?: number;
  readonly initialStatus?: unknown;
  readonly initialEndpoints?: unknown;
  readonly initialFlows?: unknown;
  readonly initialTasks?: unknown;
  readonly initialDrift?: unknown;
}

export default function IpadWechatWorkbenchPage(props: IpadWechatWorkbenchProps = {}) {
  const detectedLocale = useCurrentLocale();
  const i18n = useMemo(() => createIpadWechatTranslator(detectedLocale), [detectedLocale]);
  const { t } = i18n;

  const hasInitialSnapshot =
    props.initialStatus !== undefined
    || props.initialEndpoints !== undefined
    || props.initialFlows !== undefined
    || props.initialTasks !== undefined
    || props.initialDrift !== undefined;

  const [pluginId, setPluginId] = useState<string>(props.pluginId || IPAD_WECHAT_ADAPTER_KEY);
  const [status, setStatus] = useState<IpadWechatRuntimeStatus>(() => normalizeStatus(props.initialStatus ?? {}));
  const [accounts, setAccounts] = useState<readonly IpadWechatAccountView[]>(() =>
    hasInitialSnapshot
      ? buildAccountViews(
          normalizeStatus(props.initialStatus ?? {}),
          normalizeEndpointSummaries(props.initialEndpoints ?? []),
          normalizeFlows(props.initialFlows ?? []),
          normalizeTasks(props.initialTasks ?? []),
        )
      : [],
  );
  const [drift, setDrift] = useState<IpadWechatDriftInfo>(() => normalizeDrift(props.initialDrift ?? null));
  const [loading, setLoading] = useState(!hasInitialSnapshot);
  const [hasLoaded, setHasLoaded] = useState(hasInitialSnapshot);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [intervalMs, setIntervalMs] = useState<number>(15_000);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stageTab, setStageTab] = useState<'stage' | 'guide'>('stage');
  const [qrModalOpen, setQrModalOpen] = useState<boolean>(false);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [driftBusyKey, setDriftBusyKey] = useState<string | null>(null);
  const [testFeedbackById, setTestFeedbackById] = useState<
    Readonly<Record<string, { readonly ok: boolean; readonly message: string }>>
  >({});

  const [editorMode, setEditorMode] = useState<AccountEditorMode>({ open: false });
  const [deleteTarget, setDeleteTarget] = useState<IpadWechatAccountView | null>(null);
  const [migrationDialogOpen, setMigrationDialogOpen] = useState(false);
  const [pendingMutation, setPendingMutation] = useState<(() => Promise<void>) | null>(null);

  const mountedRef = useRef(true);
  const seqRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const fetchAll = useCallback(async (isInitial = false) => {
    const seq = ++seqRef.current;
    if (isInitial) setLoading(true);
    else setRefreshing(true);

    try {
      const targetPluginId = await resolveIpadWechatPluginId(props.pluginId);
      if (!mountedRef.current || seq !== seqRef.current) return;
      setPluginId(targetPluginId);

      const [statusRes, endpointsRes, flowsRes, tasksRes, driftRes] = await Promise.allSettled([
        callPluginRpc(targetPluginId, 'status'),
        callConsoleRpc('endpoint.list'),
        callConsoleRpc('login.flow.list', { adapter: IPAD_WECHAT_ADAPTER_KEY }),
        callConsoleRpc('login.list'),
        callPluginRpc(targetPluginId, 'endpoint-drift'),
      ]);

      if (!mountedRef.current || seq !== seqRef.current) return;

      if (statusRes.status === 'rejected') {
        setLoadError(errorText(statusRes.reason, i18n));
        setStatus((prev) => prev ?? normalizeStatus({}));
      } else {
        setLoadError(null);
        const nextStatus = normalizeStatus(statusRes.value);
        const summaries = endpointsRes.status === 'fulfilled' ? normalizeEndpointSummaries(endpointsRes.value) : [];
        const rawFlows = flowsRes.status === 'fulfilled' ? normalizeFlows(flowsRes.value) : [];
        const hydratedFlows = await Promise.all(
          rawFlows.map(async (flow) => {
            if (flow.state !== 'active') return flow;
            const needsMedia = flow.steps.some((step) =>
              step.status === 'active'
              && step.challenge?.media
              && (step.challenge.media.qrImageOmitted || step.challenge.media.linkOmitted),
            );
            if (!needsMedia) return flow;
            try {
              const detail = await callConsoleRpc<{ flow?: ConsoleLoginFlow }>('login.flow.get', {
                flowId: flow.id,
                adapter: IPAD_WECHAT_ADAPTER_KEY,
                endpointKey: flow.endpointKey,
              });
              return detail?.flow ?? flow;
            } catch {
              return flow;
            }
          }),
        );

        if (!mountedRef.current || seq !== seqRef.current) return;
        const tasks = tasksRes.status === 'fulfilled' ? normalizeTasks(tasksRes.value) : [];
        const nextAccounts = buildAccountViews(nextStatus, summaries, hydratedFlows, tasks);
        setStatus(nextStatus);
        setHasLoaded(true);
        setAccounts(nextAccounts);
        setDrift(driftRes.status === 'fulfilled' ? normalizeDrift(driftRes.value) : normalizeDrift(null));
        setUpdatedAt(Date.now());
      }
    } catch (error) {
      if (mountedRef.current && seq === seqRef.current) setLoadError(errorText(error, i18n));
    } finally {
      if (mountedRef.current && seq === seqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [i18n, props.pluginId]);

  useEffect(() => {
    if (hasInitialSnapshot && props.refreshKey === undefined) return;
    void fetchAll(!hasInitialSnapshot);
  }, [fetchAll, hasInitialSnapshot, props.refreshKey]);

  const sortedAccounts = useMemo(() => sortAccountsForRail(accounts), [accounts]);

  const hasActiveLoginFlow = useMemo(
    () => sortedAccounts.some(isAccountPendingLogin),
    [sortedAccounts],
  );

  // Fast 2-second poll while a WeChat QR scan or verification is in progress.
  useEffect(() => {
    if (!hasActiveLoginFlow) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void fetchAll(false);
    }, 2_000);
    return () => clearInterval(timer);
  }, [fetchAll, hasActiveLoginFlow]);

  useEffect(() => {
    if (sortedAccounts.length === 0) {
      if (selectedId !== null) setSelectedId(null);
      return;
    }
    if (!selectedId || !sortedAccounts.some((acc) => acc.id === selectedId)) {
      setSelectedId(sortedAccounts[0]!.id);
    }
  }, [sortedAccounts, selectedId]);

  const selectedAccount = useMemo(() => {
    if (sortedAccounts.length === 0) return null;
    if (selectedId) {
      const matched = sortedAccounts.find((acc) => acc.id === selectedId);
      if (matched) return matched;
    }
    return sortedAccounts[0] ?? null;
  }, [sortedAccounts, selectedId]);

  const onlineCount = useMemo(() => accounts.filter((acc) => acc.online).length, [accounts]);
  const pendingCount = useMemo(() => accounts.filter(isAccountPendingLogin).length, [accounts]);
  const failedCount = useMemo(
    () => accounts.filter((acc) => !acc.online && !isAccountPendingLogin(acc) && Boolean(acc.phase === 'failed' || acc.lastErrorMessage)).length,
    [accounts],
  );

  const runtime = status.runtime;
  const canWrite = Boolean(status.configStore && runtime?.canManage !== false);
  const canAdd = status.canAdd && canWrite;
  const canRemove = status.canRemove && canWrite;
  const needsMigration = Boolean(runtime?.needsMigration && runtime?.canMigrate);

  const runCasMutation = useCallback(
    async (
      method: string,
      payload: Readonly<Record<string, unknown>>,
      confirmMigration = false,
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
            await exec(true);
          });
          setMigrationDialogOpen(true);
          throw error;
        }
        throw error;
      }
    },
    [fetchAll, pluginId, runtime?.generation, runtime?.revision],
  );

  const handleEditorSubmit = async (payload: AccountEditorSubmitPayload) => {
    setActionError(null);
    setActionNotice(null);

    if (payload.kind === 'add') {
      const addResult = (await runCasMutation('endpoint-add', {
        id: payload.id,
        values: payload.values,
      })) as { runtime?: { generation?: number; revision?: number | null } } | undefined;

      setSelectedId(payload.id);
      setStageTab('stage');

      if (payload.autoStart) {
        const nextGen = addResult?.runtime?.generation ?? runtime?.generation ?? 0;
        const nextRev = addResult?.runtime?.revision ?? runtime?.revision ?? null;
        await callPluginRpc(pluginId, 'endpoint-start', {
          id: payload.id,
          expectedGeneration: nextGen,
          expectedRevision: nextRev,
        });
        await fetchAll(false);
      }
      return;
    }

    if (payload.kind === 'replace') {
      await runCasMutation('endpoint-replace', {
        instanceId: payload.instanceId,
        id: payload.id,
        values: payload.values,
      });
      setSelectedId(payload.id);
      return;
    }

    await runCasMutation('endpoint-update', {
      instanceId: payload.instanceId,
      id: payload.id,
      values: payload.values,
    });
  };

  const handleToggleStart = async (account: IpadWechatAccountView, start: boolean) => {
    setActionError(null);
    setActionNotice(null);
    setBusyId(account.id);
    try {
      await runCasMutation(start ? 'endpoint-start' : 'endpoint-stop', {
        ...(account.instanceId ? { instanceId: account.instanceId } : {}),
        id: account.id,
      });
      if (start) setSelectedId(account.id);
    } catch (error) {
      setActionError(errorText(error, i18n));
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleRefreshQr = async (account: IpadWechatAccountView) => {
    setActionError(null);
    setActionNotice(null);
    setSelectedId(account.id);
    setBusyId(account.id);
    try {
      let triggered = false;
      if (account.running) {
        try {
          await callConsoleRpc('login.refresh', {
            adapter: IPAD_WECHAT_ADAPTER_KEY,
            endpointKey: account.id,
          });
          triggered = true;
        } catch {
          try {
            await callConsoleRpc('login.relogin', {
              adapter: IPAD_WECHAT_ADAPTER_KEY,
              endpointKey: account.id,
            });
            triggered = true;
          } catch {
            triggered = false;
          }
        }
      }
      if (!triggered) {
        let nextGen = runtime?.generation ?? 0;
        let nextRev = runtime?.revision ?? null;
        if (account.running) {
          const stopped = (await callPluginRpc(pluginId, 'endpoint-stop', {
            ...(account.instanceId ? { instanceId: account.instanceId } : {}),
            id: account.id,
            expectedGeneration: nextGen,
            expectedRevision: nextRev,
          })) as { runtime?: { generation?: number; revision?: number | null } } | undefined;
          nextGen = stopped?.runtime?.generation ?? nextGen;
          nextRev = stopped?.runtime?.revision ?? nextRev;
        }
        await callPluginRpc(pluginId, 'endpoint-start', {
          ...(account.instanceId ? { instanceId: account.instanceId } : {}),
          id: account.id,
          expectedGeneration: nextGen,
          expectedRevision: nextRev,
        });
      }
      await fetchAll(false);
    } catch (error) {
      setActionError(errorText(error, i18n));
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleCancelQr = async (account: IpadWechatAccountView) => {
    setActionError(null);
    setActionNotice(null);
    setBusyId(account.id);
    try {
      const taskId = account.qrChallenge?.taskId ?? account.verifyChallenge?.taskId;
      if (taskId) {
        await callConsoleRpc('login.cancel', {
          taskId,
          reason: 'console_cancelled',
          ...(account.flow?.endpointIdentity ? { endpointIdentity: account.flow.endpointIdentity } : {}),
        }).catch(() => undefined);
      }
      if (account.running && canWrite) {
        await runCasMutation('endpoint-stop', {
          ...(account.instanceId ? { instanceId: account.instanceId } : {}),
          id: account.id,
        });
      } else {
        await fetchAll(false);
      }
      setActionNotice(t('已取消当前扫码登录'));
    } catch (error) {
      setActionError(errorText(error, i18n));
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleTestConnection = async (account: IpadWechatAccountView) => {
    setActionError(null);
    setTestingId(account.id);
    try {
      const result = await callConsoleRpc<ConnectionTestResult>('endpoint.test', {
        adapter: IPAD_WECHAT_ADAPTER_KEY,
        endpointKey: account.id,
      });
      const ok = Boolean(result?.reachable || result?.connected);
      const latency = typeof result?.latencyMs === 'number' ? ` (${result.latencyMs}ms)` : '';
      const message = result?.message
        ? `${result.message}${latency}`
        : `${ok ? t('通道正常') : t('连接检测失败')}${latency}`;
      if (mountedRef.current) {
        setTestFeedbackById((prev) => ({
          ...prev,
          [account.id]: { ok, message },
        }));
      }
    } catch (error) {
      if (mountedRef.current) {
        setTestFeedbackById((prev) => ({
          ...prev,
          [account.id]: { ok: false, message: errorText(error, i18n) },
        }));
      }
    } finally {
      if (mountedRef.current) setTestingId(null);
    }
  };

  const handleDeleteAccount = async (account: IpadWechatAccountView) => {
    setActionError(null);
    await runCasMutation('endpoint-remove', {
      ...(account.instanceId ? { instanceId: account.instanceId } : {}),
      id: account.id,
    });
    if (selectedId === account.id) setSelectedId(null);
  };

  /** `start: false` keeps the saved enabled state of an account that already exists. */
  const handleImportDrift = async (id: string, start: boolean) => {
    setActionError(null);
    setActionNotice(null);
    setDriftBusyKey(`import:${id}`);
    try {
      await runCasMutation('endpoint-import', { id, start });
      setActionNotice(`${t('导入运行目录')}: ${id}`);
    } catch (error) {
      setActionError(errorText(error, i18n));
    } finally {
      if (mountedRef.current) setDriftBusyKey(null);
    }
  };

  const handleWriteback = async (ids: readonly string[]) => {
    if (ids.length === 0) return;
    setActionError(null);
    setActionNotice(null);
    setDriftBusyKey(ids.length === 1 ? `writeback:${ids[0]}` : 'writeback:all');
    try {
      await callPluginRpc(pluginId, 'endpoint-writeback', {
        ids: [...ids],
        expectedGeneration: runtime?.generation ?? 0,
      });
      setActionNotice(t('写回成功'));
      await fetchAll(false);
    } catch (error) {
      setActionError(errorText(error, i18n));
    } finally {
      if (mountedRef.current) setDriftBusyKey(null);
    }
  };

  const handleJumpToPending = () => {
    const target = sortedAccounts.find(isAccountPendingLogin);
    if (target) setSelectedId(target.id);
    setStageTab('stage');
    setQrModalOpen(true);
  };

  const writebackCandidateIds = useMemo(
    () => drift.entries
      .filter((entry) => entry.kind === 'snapshot_only' || entry.kind === 'changed')
      .map((entry) => entry.id),
    [drift.entries],
  );

  const refreshConfig = useMemo(() => ({
    onRefresh: () => { void fetchAll(false); },
    onAutoRefresh: () => { void fetchAll(false); },
    refreshing,
    updatedAt,
    intervalMs,
    onIntervalChange: setIntervalMs,
  }), [fetchAll, refreshing, updatedAt, intervalMs]);

  usePageChrome({
    title: t('微信 iPad'),
    refresh: refreshConfig,
  });

  const guideCards = (
    <ContentStack gap="stack">
      <Card>
        <CardHeader>
          <CardTitle>{t('扫码接入引导与机制说明')}</CardTitle>
        </CardHeader>
        <CardContent>
          <ContentStack gap="stack">
            <p className="zhin-ipad-muted-meta">
              {t('采用 @wchats/ipad 本地协议栈签发登录态，支持多实例独立 dataDir 隔离。')}
            </p>
            <ol className="zhin-ipad-steps">
              <li>{t('点击顶部「添加微信账号」并填写账号标识后，勾选保存并立即启动以触发扫码。')}</li>
              <li>{t('用手机微信扫描取景框二维码并在手机确认；如遇新设备安全验证，可使用下方验证链接或二维码完成。')}</li>
              <li>{t('登录成功后设备密钥将持久化到 <dataDir>/accounts/<instance>，重启后优先自动恢复长连接。')}</li>
            </ol>
          </ContentStack>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <span className="zhin-ipad-pills">
              <IconShield />
              <span>{t('本地签名与防风控注意事项')}</span>
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ContentStack gap="stack">
            <p className="zhin-ipad-muted-meta">
              {t('保持设备指纹、存储目录与网络环境稳定可大幅降低二次扫码或风控概率。')}
            </p>
            <ol className="zhin-ipad-steps">
              <li>{t('切勿让两个进程共享同一个 dataDir，否则 SDK 本地设备状态锁与长连接会发生冲突。')}</li>
              <li>{t('触发新设备安全验证时，建议在手机端当前常用网络下打开验证链接，切勿向他人转发验证链接。')}</li>
              <li>{t('如需在局域网或公网手机打开设备验证页，可在配置抽屉展开设置 verification.publicOrigin 与 TLS 证书。')}</li>
              <li>{t('修改账号 ID 将执行「替换账号」，系统会重建实例目录而不沿用旧微信号的登录态。')}</li>
            </ol>
          </ContentStack>
        </CardContent>
      </Card>
    </ContentStack>
  );

  const renderStage = () => {
    const selectedMeta = selectedAccount ? accountStatusMeta(selectedAccount, i18n) : null;
    const isSelectedBusy = Boolean(selectedAccount && busyId === selectedAccount.id);

    const stagePanel = (
      <ContentStack gap="stack">
        {selectedAccount && selectedMeta ? (
          <Card>
            <CardContent>
              <div className="zhin-ipad-toolbar">
                <div className="zhin-ipad-stage-identity">
                  <span className="zhin-ipad-stage-avatar" aria-hidden="true">
                    <IconWechatIpadBrand />
                  </span>
                  <div className="zhin-ipad-stage-title-wrap">
                    <div className="zhin-ipad-pills">
                      <h2 className="zhin-ipad-stage-title">{selectedAccount.nickname || selectedAccount.id}</h2>
                      <CodeText>{selectedAccount.id}</CodeText>
                      {selectedAccount.wxid ? <Badge variant="info">{selectedAccount.wxid}</Badge> : null}
                      <StatusBadge status={selectedMeta.kind}>{selectedMeta.label}</StatusBadge>
                    </div>
                    <span className="zhin-ipad-muted-meta">
                      {`${selectedAccount.transportLabel || selectedAccount.transportState || 'idle'}${selectedAccount.dataDir ? ` · ${selectedAccount.dataDir}` : ''}`}
                    </span>
                  </div>
                </div>

                <div className="zhin-ipad-row-actions">
                  {canWrite ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isSelectedBusy}
                        aria-busy={isSelectedBusy || undefined}
                        onClick={() => void handleToggleStart(selectedAccount, !selectedAccount.running)}
                      >
                        {selectedAccount.running ? <IconSquare /> : <IconPlay />}
                        {selectedAccount.running ? t('停止账号') : t('启动账号')}
                      </Button>
                      <Button
                        type="button"
                        variant="soft"
                        size="sm"
                        disabled={isSelectedBusy}
                        onClick={() => setEditorMode({ open: true, kind: 'edit', account: selectedAccount })}
                      >
                        <IconWrench />
                        {t('编辑配置')}
                      </Button>
                      {canRemove ? (
                        <Button
                          type="button"
                          variant="destructive-outline"
                          size="sm"
                          disabled={isSelectedBusy}
                          onClick={() => setDeleteTarget(selectedAccount)}
                        >
                          <IconTrash />
                          {t('删除')}
                        </Button>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>
            </CardContent>
          </Card>
        ) : null}

        <QrLoginPanel
          accounts={accounts}
          selectedAccount={selectedAccount}
          canWrite={canWrite}
          canAdd={canAdd}
          busyId={busyId}
          testingId={testingId}
          testFeedback={selectedAccount ? testFeedbackById[selectedAccount.id] : undefined}
          onRefreshQr={handleRefreshQr}
          onCancelQr={handleCancelQr}
          onStartAccount={(acc) => handleToggleStart(acc, true)}
          onTestConnection={handleTestConnection}
          onEdit={(acc) => setEditorMode({ open: true, kind: 'edit', account: acc })}
          onOpenAdd={() => setEditorMode({ open: true, kind: 'add' })}
          i18n={i18n}
        />
      </ContentStack>
    );

    return (
      <Tabs value={stageTab} onValueChange={(next) => setStageTab(next === 'guide' ? 'guide' : 'stage')}>
        <TabsList>
          <TabsTrigger value="stage">{t('扫码与运行舞台')}</TabsTrigger>
          <TabsTrigger value="guide">{t('接入与防风控指引')}</TabsTrigger>
        </TabsList>

        <TabsContent value="stage">
          {stagePanel}
        </TabsContent>

        <TabsContent value="guide">
          {guideCards}
        </TabsContent>
      </Tabs>
    );
  };

  const attentionCount = pendingCount + failedCount;
  const statusSummary = accounts.length > 0
    ? attentionCount > 0
      ? t('{0} 在线 · {1} 待扫码', { 0: onlineCount, 1: pendingCount > 0 ? pendingCount : failedCount })
      : `${onlineCount} / ${accounts.length} ${t('已连接在线')}`
    : t('等待接入微信号');

  const topAlert: AdapterWorkbenchAlert | null = loadError
    ? {
        tone: 'destructive',
        message: loadError,
        actionLabel: t('立即刷新'),
        onAction: () => void fetchAll(true),
      }
    : actionError
      ? {
          tone: 'destructive',
          message: actionError,
          actionLabel: t('取消'),
          onAction: () => setActionError(null),
        }
      : pendingCount > 0
        ? {
            tone: 'warning',
            message: t('有待扫码或验证 ({0})', { 0: pendingCount }),
            actionLabel: t('查看待扫码 ({0})', { 0: pendingCount }),
            onAction: handleJumpToPending,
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
        actionLabel: t('取消'),
        onAction: () => setActionNotice(null),
      }
    : null;

  if (loading && accounts.length === 0) {
    return (
      <div className="zhin-ipad">
        <style>{ipadWechatWorkbenchStyles}</style>
        <LoadingBlock label={t('正在加载账号与二维码状态…')} lines={4} />
      </div>
    );
  }

  return (
    <div className="zhin-ipad">
      <style>{ipadWechatWorkbenchStyles}</style>

      <AdapterWorkbenchShell
        icon={<IconWechatIpadBrand />}
        title={t('微信 iPad')}
        statusSummary={statusSummary}
        addLabel={t('添加微信账号')}
        onAdd={canAdd ? () => setEditorMode({ open: true, kind: 'add' }) : undefined}
        onRefresh={() => void fetchAll(false)}
        refreshing={refreshing}
        refreshLabel={t('立即刷新')}
        alert={topAlert}
        notice={topNotice}
        isEmpty={accounts.length === 0}
        emptyGuide={
          <AdapterEmptyGuide
            icon={<IconWechatIpadBrand />}
            title={t('队列尚无 iPad 账号')}
            description={t('新增微信号后，此处将呈现设备连接灯与启停开关。')}
            actionLabel={canAdd ? t('添加微信账号') : undefined}
            onAction={canAdd ? () => setEditorMode({ open: true, kind: 'add' }) : undefined}
          />
        }
        extraSlot={
          <>
            {drift.entries.length > 0 ? (
              <Disclosure
                summary={t('检测到配置文件与持久化目录存在 {0} 项差异', { 0: drift.entries.length })}
                description={drift.configPath ? t('配置路径：{0}', { 0: drift.configPath }) : undefined}
                badge={<Badge variant="warning">{drift.entries.length}</Badge>}
              >
                <ContentStack gap="tight">
                  {drift.entries.map((item) => (
                    <div key={`${item.kind}:${item.id}`} className="zhin-ipad-toolbar">
                      <div className="zhin-ipad-pills">
                        <CodeText>{item.id}</CodeText>
                        <Badge variant="warning">
                          {item.kind === 'config_only'
                            ? t('仅在配置文件中存在')
                            : item.kind === 'snapshot_only'
                              ? t('仅在运行目录中存在')
                              : t('字段差异：{0}', { 0: item.fields?.join(', ') ?? '' })}
                        </Badge>
                      </div>
                      <div className="zhin-ipad-row-actions">
                        {(item.kind === 'config_only' || item.kind === 'changed') && (canWrite || drift.canImport) ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={driftBusyKey === `import:${item.id}`}
                            aria-busy={driftBusyKey === `import:${item.id}` || undefined}
                            onClick={() => void handleImportDrift(item.id, item.kind === 'config_only')}
                          >
                            {t('导入运行目录')}
                          </Button>
                        ) : null}
                        {(item.kind === 'snapshot_only' || item.kind === 'changed') && (canWrite || drift.canWriteback) ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="soft"
                            disabled={driftBusyKey === `writeback:${item.id}` || driftBusyKey === 'writeback:all'}
                            aria-busy={driftBusyKey === `writeback:${item.id}` || undefined}
                            onClick={() => void handleWriteback([item.id])}
                          >
                            {t('写回配置文件')}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                  {writebackCandidateIds.length > 1 && canWrite ? (
                    <div className="zhin-ipad-row-actions">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={driftBusyKey === 'writeback:all'}
                        aria-busy={driftBusyKey === 'writeback:all' || undefined}
                        onClick={() => void handleWriteback(writebackCandidateIds)}
                      >
                        {t('全部写回配置文件 ({0})', { 0: writebackCandidateIds.length })}
                      </Button>
                    </div>
                  ) : null}
                </ContentStack>
              </Disclosure>
            ) : null}

            {accounts.length > 0 ? renderStage() : null}
          </>
        }
        overlays={
          <>
            <Dialog open={qrModalOpen} onOpenChange={setQrModalOpen}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{t('微信 iPad 扫码工作台')}</DialogTitle>
                  <DialogDescription>
                    {t('打开手机微信扫描下方二维码，并在手机端确认登录')}
                  </DialogDescription>
                </DialogHeader>
                <QrLoginPanel
                  accounts={accounts}
                  selectedAccount={selectedAccount}
                  canWrite={canWrite}
                  canAdd={canAdd}
                  busyId={busyId}
                  testingId={testingId}
                  testFeedback={selectedAccount ? testFeedbackById[selectedAccount.id] : undefined}
                  onRefreshQr={handleRefreshQr}
                  onCancelQr={handleCancelQr}
                  onStartAccount={(acc) => handleToggleStart(acc, true)}
                  onTestConnection={handleTestConnection}
                  onEdit={(acc) => setEditorMode({ open: true, kind: 'edit', account: acc })}
                  onOpenAdd={() => setEditorMode({ open: true, kind: 'add' })}
                  i18n={i18n}
                />
              </DialogContent>
            </Dialog>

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
        }
      >
        <AccountList
          accounts={sortedAccounts}
          selectedId={selectedAccount?.id ?? null}
          canWrite={canWrite}
          canRemove={canRemove}
          busyId={busyId}
          testingId={testingId}
          onSelectAccount={(id) => {
            setSelectedId(id);
            const target = sortedAccounts.find((a) => a.id === id);
            if (target && isAccountPendingLogin(target)) setStageTab('stage');
          }}
          onToggleStart={handleToggleStart}
          onOpenQr={(account) => {
            setSelectedId(account.id);
            setStageTab('stage');
            setQrModalOpen(true);
            if (!isAccountPendingLogin(account)) void handleRefreshQr(account);
          }}
          onTestConnection={handleTestConnection}
          onEdit={(account) => setEditorMode({ open: true, kind: 'edit', account })}
          onDelete={(account) => setDeleteTarget(account)}
          i18n={i18n}
        />
      </AdapterWorkbenchShell>
    </div>
  );
}
