import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link2, Radio, Send, Wifi } from 'lucide-react';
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
  TELEGRAM_ADAPTER_KEY,
  TELEGRAM_DICTIONARY,
  buildAccountViews,
  callConsoleRpc,
  callPluginRpc,
  errorText,
  normalizeDrift,
  normalizeEndpointSummaries,
  normalizeStatus,
  resolveTelegramPluginId,
  testTelegramEndpointConnection,
  type ConnectionTestResult,
  type RuntimeEndpointMetadata,
  type TelegramAccountView,
  type TelegramDriftInfo,
} from './workbench.js';

export const meta = definePage({
  title: 'Telegram 机器人',
  titleI18n: { en: 'Telegram Bot' },
  icon: 'Send',
  order: 74,
  requiredPermissions: ['telegram:read'],
  keywords: {
    'zh-CN': ['电报', 'TG', 'BotFather', '长轮询', 'Webhook'],
    en: ['tg', 'botfather', 'polling', 'webhook', 'bot-api'],
  },
});

export interface TelegramWorkbenchProps {
  readonly pluginId?: string;
  readonly adapterKey?: string;
  readonly refreshKey?: number;
}

export default function TelegramWorkbenchPage(props: TelegramWorkbenchProps = {}) {
  const i18n = useLocale(TELEGRAM_DICTIONARY);
  const { t } = i18n;

  const [pluginId, setPluginId] = useState<string>(props.pluginId || TELEGRAM_ADAPTER_KEY);
  const [status, setStatus] = useState<AdapterConsoleStatus>(() => normalizeStatus({}));
  const [accounts, setAccounts] = useState<readonly TelegramAccountView[]>([]);
  const [drift, setDrift] = useState<TelegramDriftInfo>({ hasDrift: false, entries: [] });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<AccountEditorMode>({ open: false });
  const [deleteTarget, setDeleteTarget] = useState<TelegramAccountView | null>(null);
  const [migrationDialogOpen, setMigrationDialogOpen] = useState(false);
  const [pendingMutation, setPendingMutation] = useState<(() => Promise<void>) | null>(null);
  const [testState, setTestState] = useState<{
    readonly accountId: string;
    readonly result: ConnectionTestResult;
  } | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const fetchAll = useCallback(async (isInitial = false) => {
    if (isInitial) setLoading(true);
    else setRefreshing(true);

    try {
      const targetPluginId = await resolveTelegramPluginId(props.pluginId);
      if (!mountedRef.current) return;
      setPluginId(targetPluginId);

      const [statusRes, endpointsRes, driftRes] = await Promise.allSettled([
        callPluginRpc(targetPluginId, 'status'),
        callConsoleRpc('endpoint.list'),
        callPluginRpc(targetPluginId, 'endpoint-drift'),
      ]);

      if (!mountedRef.current) return;

      if (statusRes.status === 'rejected') {
        setLoadError(errorText(statusRes.reason, i18n));
        setStatus((prev) => prev ?? normalizeStatus({}));
      } else {
        setLoadError(null);
        const nextStatus = normalizeStatus(statusRes.value);
        const summaries = endpointsRes.status === 'fulfilled'
          ? normalizeEndpointSummaries(endpointsRes.value)
          : [];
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
  const canAdd = Boolean(status.canAdd && canWrite);
  const canRemove = Boolean(status.canRemove && canWrite);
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
      })) as {
        runtime?: {
          generation?: number;
          revision?: number | null;
          endpoints?: readonly RuntimeEndpointMetadata[];
        };
      } | undefined;

      setSelectedId(payload.id);

      if (payload.autoStart) {
        try {
          const nextGen = addResult?.runtime?.generation ?? runtime?.generation ?? 0;
          const nextRev = addResult?.runtime?.revision ?? runtime?.revision ?? null;
          const created = addResult?.runtime?.endpoints?.find(
            (ep) => ep.endpointId === payload.id && !ep.removed && !ep.retiring,
          );
          await callPluginRpc(pluginId, 'endpoint-start', {
            ...(created?.instanceId ? { instanceId: created.instanceId } : {}),
            id: payload.id,
            expectedGeneration: nextGen,
            expectedRevision: nextRev,
          });
        } catch (startErr) {
          setActionError(errorText(startErr, i18n));
        } finally {
          await fetchAll(false);
        }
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

  const handleToggleStart = async (account: TelegramAccountView, start: boolean) => {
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

  const handleTestConnection = async (account: TelegramAccountView) => {
    setActionError(null);
    setBusyId(account.id);
    try {
      const result = await testTelegramEndpointConnection(account.id);
      if (mountedRef.current) {
        setTestState({ accountId: account.id, result });
      }
    } catch (error) {
      setActionError(errorText(error, i18n));
    } finally {
      if (mountedRef.current) setBusyId(null);
    }
  };

  const handleDeleteAccount = async (account: TelegramAccountView) => {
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
    if (accounts.length === 0) return;
    try {
      await callPluginRpc(pluginId, 'endpoint-writeback', {
        ids: accounts.map((acc) => acc.id),
        expectedGeneration: runtime?.generation ?? 0,
      });
      setActionNotice(t('写回成功'));
      await fetchAll(false);
    } catch (error) {
      setActionError(errorText(error, i18n));
    }
  };

  const onlineCount = accounts.filter((acc) => acc.online).length;
  const pollingCount = accounts.filter((acc) => acc.mode === 'polling').length;
  const webhookCount = accounts.filter((acc) => acc.mode === 'webhook').length;
  const selectedAccount = accounts.find((acc) => acc.id === selectedId) ?? accounts[0];

  return (
    <PageShell layout="stack" width="data">
      <PageHeader
        title={t('Telegram Bot 工作台')}
        description={t('管理 Telegram Bot API 账号、BotFather 令牌、Long Polling 与 Webhook 回调及隐私模式设置')}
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
                {t('添加 Telegram 机器人')}
              </Button>
            ) : null}
          </div>
        }
      />

      {loading ? (
        <LoadingBlock label={t('正在加载 Telegram 工作台…')} lines={4} />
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
                  }}
                >
                  {t('确认迁移')}
                </Button>
              }
            >
              {t('首次使用请确认迁移 YAML 账号清单')}
            </Banner>
          ) : null}

          {drift.hasDrift && canWrite && accounts.length > 0 ? (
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

          <StatGrid label={t('Telegram 机器人')}>
            <StatCard
              icon={Send}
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
              label={t('长轮询 (Polling)')}
              value={pollingCount}
            />
            <StatCard
              icon={Link2}
              label={t('Webhook 回调')}
              value={webhookCount}
            />
          </StatGrid>

          <OnboardingGuidePanel
            accounts={accounts}
            selectedWebhookDomain={selectedAccount?.webhookDomain}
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
