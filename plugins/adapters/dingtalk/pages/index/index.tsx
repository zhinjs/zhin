import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Building2, Link2, Radio, Wifi } from 'lucide-react';
import { definePage } from '@zhin.js/console-contract';
import {
  PluginRpcError,
  useLocale,
  type AdapterConsoleStatus,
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
import {
  AccountEditorDialog,
  ConnectionTestDialog,
  DeleteAccountDialog,
  MigrationConfirmDialog,
  type AccountEditorMode,
  type AccountEditorSubmitPayload,
} from './AccountDialogs.js';
import { AccountList } from './AccountList.js';
import { OnboardingGuidePanel } from './OnboardingGuidePanel.js';
import {
  DINGTALK_ADAPTER_KEY,
  DINGTALK_DICTIONARY,
  buildAccountViews,
  callConsoleRpc,
  errorText,
  normalizeDrift,
  normalizeEndpointSummaries,
  normalizeStatus,
  resolveDingtalkPluginId,
  type ConnectionTestResult,
  type DingtalkAccountView,
  type DingtalkDriftInfo,
} from './workbench.js';

export const meta = definePage({
  title: '钉钉机器人',
  titleI18n: { en: 'DingTalk Bot' },
  icon: 'Building2',
  order: 61,
  requiredPermissions: ['dingtalk:read'],
  keywords: {
    'zh-CN': ['钉钉', '企业机器人', 'Stream', 'Webhook'],
    en: ['dingtalk', 'enterprise', 'stream', 'webhook'],
  },
});

export interface DingtalkWorkbenchProps {
  readonly pluginId?: string;
  readonly adapterKey?: string;
  readonly refreshKey?: number;
}

export default function DingtalkWorkbenchPage(props: DingtalkWorkbenchProps = {}) {
  const i18n = useLocale(DINGTALK_DICTIONARY);
  const { t } = i18n;

  const [pluginId, setPluginId] = useState<string>(props.pluginId || DINGTALK_ADAPTER_KEY);
  const [status, setStatus] = useState<AdapterConsoleStatus>(() => normalizeStatus({}));
  const [accounts, setAccounts] = useState<readonly DingtalkAccountView[]>([]);
  const [drift, setDrift] = useState<DingtalkDriftInfo>({ hasDrift: false, entries: [] });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<AccountEditorMode>({ open: false });
  const [deleteTarget, setDeleteTarget] = useState<DingtalkAccountView | null>(null);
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
      const targetPluginId = await resolveDingtalkPluginId(props.pluginId);
      if (!mountedRef.current) return;
      setPluginId(targetPluginId);

      const [statusRes, endpointsRes, driftRes] = await Promise.allSettled([
        callConsoleRpc(`plugin.${targetPluginId}.status`),
        callConsoleRpc('endpoint.list'),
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
        const nextAccounts = buildAccountViews(nextStatus, summaries);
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

  const handleToggleStart = async (account: DingtalkAccountView, start: boolean) => {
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
      setActionError(errorText(error, i18n));
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleTestConnection = async (account: DingtalkAccountView) => {
    setActionError(null);
    setBusyId(account.id);
    try {
      const result = await callConsoleRpc<ConnectionTestResult>('endpoint.test', {
        adapter: DINGTALK_ADAPTER_KEY,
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

  const handleDeleteAccount = async (account: DingtalkAccountView) => {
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
  const streamCount = accounts.filter((acc) => acc.mode === 'stream').length;
  const webhookCount = accounts.filter((acc) => acc.mode === 'webhook').length;
  const selectedAccount = accounts.find((acc) => acc.id === selectedId) ?? accounts[0];

  return (
    <PageShell layout="stack" width="data">
      <PageHeader
        title={t('钉钉机器人工作台')}
        description={t('通过钉钉开放平台企业内部应用接入：支持 Stream 长连接与 HTTP Webhook 回调')}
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
                {t('添加钉钉机器人')}
              </Button>
            ) : null}
          </div>
        }
      />

      {loading ? (
        <LoadingBlock label={t('正在加载钉钉工作台…')} lines={4} />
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

          <StatGrid label={t('钉钉机器人')}>
            <StatCard
              icon={Building2}
              label={t('已配置账号')}
              value={accounts.length}
            />
            <StatCard
              icon={Wifi}
              label={t('在线机器人')}
              value={onlineCount}
            />
            <StatCard
              icon={Radio}
              label={t('Stream 连接')}
              value={streamCount}
            />
            <StatCard
              icon={Link2}
              label={t('Webhook 回调')}
              value={webhookCount}
            />
          </StatGrid>

          <OnboardingGuidePanel
            accounts={accounts}
            selectedWebhookPath={selectedAccount?.webhookPath}
            i18n={i18n}
          />

          <AccountList
            accounts={accounts}
            selectedId={selectedId}
            canWrite={canWrite}
            canRemove={canRemove}
            busyId={busyId}
            onSelectAccount={(acc) => setSelectedId(acc.id)}
            onToggleStart={handleToggleStart}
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
