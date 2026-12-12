import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QrCode, ShieldCheck, Smartphone, Users } from 'lucide-react';
import { definePage } from '@zhin.js/console-contract';
import {
  PluginRpcError,
  useLocale,
} from '@zhin.js/client';
import {
  Banner,
  Button,
  ContentStack,
  ErrorAlert,
  LoadingBlock,
  PageHeader,
  PageShell,
  RefreshControl,
  StatCard,
  StatGrid,
} from '@zhin.js/console-ui';
import { AccountList } from './AccountList.js';
import {
  AccountEditorDialog,
  ConnectionTestDialog,
  DeleteAccountDialog,
  MigrationConfirmDialog,
  type AccountEditorMode,
  type AccountEditorSubmitPayload,
} from './AccountDialogs.js';
import { QrLoginPanel } from './QrLoginPanel.js';
import {
  IPAD_WECHAT_ADAPTER_KEY,
  IPAD_WECHAT_DICTIONARY,
  accountChatHref,
  buildAccountViews,
  callConsoleRpc,
  errorText,
  navigateTo,
  normalizeDrift,
  normalizeEndpointSummaries,
  normalizeFlows,
  normalizeStatus,
  normalizeTasks,
  resolveIpadWechatPluginId,
  type ConnectionTestResult,
  type IpadWechatAccountView,
  type IpadWechatDriftInfo,
  type IpadWechatRuntimeStatus,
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
}

export default function IpadWechatWorkbenchPage(props: IpadWechatWorkbenchProps = {}) {
  const i18n = useLocale(IPAD_WECHAT_DICTIONARY);
  const { t } = i18n;

  const [pluginId, setPluginId] = useState<string>(props.pluginId || IPAD_WECHAT_ADAPTER_KEY);
  const [status, setStatus] = useState<IpadWechatRuntimeStatus>(() => normalizeStatus({}));
  const [accounts, setAccounts] = useState<readonly IpadWechatAccountView[]>([]);
  const [drift, setDrift] = useState<IpadWechatDriftInfo>({ hasDrift: false, entries: [] });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<AccountEditorMode>({ open: false });
  const [deleteTarget, setDeleteTarget] = useState<IpadWechatAccountView | null>(null);
  const [migrationDialogOpen, setMigrationDialogOpen] = useState(false);
  const [pendingMutation, setPendingMutation] = useState<(() => Promise<void>) | null>(null);
  const [testState, setTestState] = useState<{ readonly accountId: string; readonly result: ConnectionTestResult } | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const fetchAll = useCallback(async (isInitial = false) => {
    if (isInitial) setLoading(true);
    else setRefreshing(true);

    try {
      const targetPluginId = await resolveIpadWechatPluginId(props.pluginId);
      if (!mountedRef.current) return;
      setPluginId(targetPluginId);

      const [statusRes, endpointsRes, flowsRes, tasksRes, driftRes] = await Promise.allSettled([
        callConsoleRpc(`plugin.${targetPluginId}.status`),
        callConsoleRpc('endpoint.list'),
        callConsoleRpc('login.flow.list', { adapter: IPAD_WECHAT_ADAPTER_KEY }),
        callConsoleRpc('login.list'),
        callConsoleRpc(`plugin.${targetPluginId}.endpoint-drift`),
      ]);

      if (!mountedRef.current) return;

      if (statusRes.status === 'rejected') {
        setLoadError(errorText(statusRes.reason, i18n));
        setStatus((prev) => prev ?? normalizeStatus({}));
      } else {
        setLoadError(null);
        const nextStatus = normalizeStatus(statusRes.value);
        const summaries = endpointsRes.status === 'fulfilled' ? normalizeEndpointSummaries(endpointsRes.value) : [];
        const flows = flowsRes.status === 'fulfilled' ? normalizeFlows(flowsRes.value) : [];
        const tasks = tasksRes.status === 'fulfilled' ? normalizeTasks(tasksRes.value) : [];
        const nextAccounts = buildAccountViews(nextStatus, summaries, flows, tasks);
        setStatus(nextStatus);
        setAccounts(nextAccounts);
        setDrift(driftRes.status === 'fulfilled' ? normalizeDrift(driftRes.value) : { hasDrift: false, entries: [] });
        setUpdatedAt(Date.now());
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
    void fetchAll(true);
  }, [fetchAll, props.refreshKey]);

  const hasActiveLoginFlow = useMemo(
    () =>
      accounts.some(
        (acc) =>
          Boolean(acc.qrChallenge) ||
          Boolean(acc.verifyChallenge) ||
          acc.phase === 'awaiting_assist' ||
          acc.phase === 'starting',
      ),
    [accounts],
  );

  // Fast 2-second poll while a WeChat QR scan or verification is in progress.
  useEffect(() => {
    if (!hasActiveLoginFlow) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void fetchAll(false);
    }, 2000);
    return () => clearInterval(timer);
  }, [fetchAll, hasActiveLoginFlow]);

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
        const res = await callConsoleRpc(`plugin.${pluginId}.${method}`, {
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

      if (payload.autoStart) {
        const nextGen = addResult?.runtime?.generation ?? runtime?.generation ?? 0;
        const nextRev = addResult?.runtime?.revision ?? runtime?.revision ?? null;
        await callConsoleRpc(`plugin.${pluginId}.endpoint-start`, {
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

  const handleRescan = async (account: IpadWechatAccountView) => {
    setActionError(null);
    setActionNotice(null);
    setSelectedId(account.id);
    setBusyId(account.id);
    try {
      let triggered = false;
      if (account.running) {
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
      if (!triggered) {
        let nextGen = runtime?.generation ?? 0;
        let nextRev = runtime?.revision ?? null;
        if (account.running) {
          const stopped = (await callConsoleRpc(`plugin.${pluginId}.endpoint-stop`, {
            ...(account.instanceId ? { instanceId: account.instanceId } : {}),
            id: account.id,
            expectedGeneration: nextGen,
            expectedRevision: nextRev,
          })) as { runtime?: { generation?: number; revision?: number | null } } | undefined;
          nextGen = stopped?.runtime?.generation ?? nextGen;
          nextRev = stopped?.runtime?.revision ?? nextRev;
        }
        await callConsoleRpc(`plugin.${pluginId}.endpoint-start`, {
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

  const handleTestConnection = async (account: IpadWechatAccountView) => {
    setActionError(null);
    setBusyId(account.id);
    try {
      const result = await callConsoleRpc<ConnectionTestResult>('endpoint.test', {
        adapter: IPAD_WECHAT_ADAPTER_KEY,
        endpointKey: account.id,
      });
      if (mountedRef.current) {
        setTestState({ accountId: account.id, result });
      }
    } catch (error) {
      setActionError(errorText(error, i18n));
    } finally {
      if (mountedRef.current) setBusyId(null);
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

  const handleWriteback = async () => {
    setActionError(null);
    setActionNotice(null);
    try {
      await callConsoleRpc(`plugin.${pluginId}.endpoint-writeback`, {
        expectedGeneration: runtime?.generation ?? 0,
        expectedRevision: runtime?.revision ?? null,
      });
      setActionNotice(t('写回成功'));
      await fetchAll(false);
    } catch (error) {
      setActionError(errorText(error, i18n));
    }
  };

  const onlineCount = accounts.filter((acc) => acc.online).length;
  const pendingCount = accounts.filter(
    (acc) =>
      !acc.online &&
      (Boolean(acc.qrChallenge) ||
        Boolean(acc.verifyChallenge) ||
        acc.phase === 'awaiting_assist' ||
        acc.phase === 'starting'),
  ).length;

  return (
    <PageShell layout="stack" width="data">
      <PageHeader
        title={t('微信 iPad 工作台')}
        description={t('通过 @wchats/ipad 本地签名接入个人微信：扫码登录、设备验证与账号管理')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <RefreshControl
              onRefresh={() => fetchAll(false)}
              updatedAt={updatedAt}
              refreshing={refreshing}
            />
            {canAdd ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => setEditorMode({ open: true, kind: 'add' })}
              >
                {t('添加微信账号')}
              </Button>
            ) : null}
          </div>
        }
      />

      {loading ? (
        <LoadingBlock label={t('正在加载账号与二维码状态…')} lines={4} />
      ) : (
        <ContentStack gap="section">
          {loadError ? (
            <ErrorAlert error={loadError} onRetry={() => void fetchAll(true)} />
          ) : null}

          {actionError ? (
            <ErrorAlert error={actionError} onRetry={() => setActionError(null)} />
          ) : null}

          {actionNotice ? (
            <Banner tone="neutral">{actionNotice}</Banner>
          ) : null}

          {!canWrite && status.configStore === false ? (
            <Banner tone="neutral">{t('权限不足或仅只读查看：无法修改账号配置')}</Banner>
          ) : null}

          {needsMigration ? (
            <Banner
              tone="warn"
              action={
                <Button
                  variant="white"
                  size="sm"
                  onClick={() => {
                    if (accounts.length === 0) {
                      setEditorMode({ open: true, kind: 'add' });
                      return;
                    }
                    const first = accounts[0];
                    setPendingMutation(() => async () => {
                      await callConsoleRpc(`plugin.${pluginId}.endpoint-import`, {
                        id: first.id,
                        start: first.running,
                        expectedGeneration: runtime?.generation ?? 0,
                        expectedRevision: runtime?.revision ?? null,
                        confirmMigration: true,
                      });
                      await fetchAll(false);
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

          {drift.hasDrift && canWrite ? (
            <Banner
              tone="warn"
              action={
                <Button variant="white" size="sm" onClick={() => void handleWriteback()}>
                  {t('写回配置文件')}
                </Button>
              }
            >
              {t('发现运行时账号与 zhin.config.yml 不一致，可按需导入或写回')}
            </Banner>
          ) : null}

          <StatGrid label={t('微信 iPad')}>
            <StatCard
              icon={Users}
              label={t('已配置账号')}
              value={accounts.length}
            />
            <StatCard
              icon={Smartphone}
              label={t('在线账号')}
              value={onlineCount}
            />
            <StatCard
              icon={QrCode}
              label={t('待扫码 / 验证')}
              value={pendingCount}
              tone={pendingCount > 0 ? 'warning' : undefined}
            />
            <StatCard
              icon={ShieldCheck}
              label={t('协议与签名')}
              value={t('本地签名')}
              sub="@wchats/ipad"
            />
          </StatGrid>

          <QrLoginPanel
            accounts={accounts}
            selectedId={selectedId}
            onSelectAccount={setSelectedId}
            canWrite={canWrite}
            rescanningId={busyId}
            onRescan={handleRescan}
            onStartAccount={(acc) => handleToggleStart(acc, true)}
            onOpenAdd={() => setEditorMode({ open: true, kind: 'add' })}
            onOpenChat={(id) => navigateTo(accountChatHref(id))}
            i18n={i18n}
          />

          <AccountList
            accounts={accounts}
            selectedId={selectedId}
            canWrite={canWrite}
            canRemove={canRemove}
            busyId={busyId}
            onSelectForQr={setSelectedId}
            onToggleStart={handleToggleStart}
            onRescan={handleRescan}
            onTestConnection={handleTestConnection}
            onEdit={(acc) => setEditorMode({ open: true, kind: 'edit', account: acc })}
            onDelete={setDeleteTarget}
            onOpenAdd={() => setEditorMode({ open: true, kind: 'add' })}
            i18n={i18n}
          />
        </ContentStack>
      )}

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

      <ConnectionTestDialog
        state={testState}
        onClose={() => setTestState(null)}
        i18n={i18n}
      />
    </PageShell>
  );
}
