import React from 'react';
import {
  MessageSquare,
  Pencil,
  QrCode,
  Trash2,
  Wifi,
} from 'lucide-react';
import type { PluginUiText } from '@zhin.js/client';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  EmptyState,
  Grid,
  InlineCode,
  RecordCard,
  Section,
  StatusDot,
  Switch,
} from '@zhin.js/console-ui';
import {
  accountChatHref,
  navigateTo,
  type IpadWechatAccountView,
} from './workbench.js';

export interface AccountListProps {
  readonly accounts: readonly IpadWechatAccountView[];
  readonly selectedId: string | null;
  readonly canWrite: boolean;
  readonly canRemove: boolean;
  readonly busyId: string | null;
  readonly onSelectForQr: (id: string) => void;
  readonly onToggleStart: (account: IpadWechatAccountView, start: boolean) => void | Promise<void>;
  readonly onRescan: (account: IpadWechatAccountView) => void | Promise<void>;
  readonly onTestConnection: (account: IpadWechatAccountView) => void | Promise<void>;
  readonly onEdit: (account: IpadWechatAccountView) => void;
  readonly onDelete: (account: IpadWechatAccountView) => void;
  readonly onOpenAdd: () => void;
  readonly i18n: PluginUiText;
}

function accountStatusBadge(account: IpadWechatAccountView, i18n: PluginUiText) {
  const { t } = i18n;
  if (account.online) return <StatusDot tone="ok">{t('在线')}</StatusDot>;
  if (account.phase === 'awaiting_assist' || account.qrChallenge) {
    return <StatusDot tone="progress">{t('待扫码')}</StatusDot>;
  }
  if (account.phase === 'starting') return <StatusDot tone="progress">{t('启动中')}</StatusDot>;
  if (account.phase === 'reconnecting') return <StatusDot tone="warn">{t('重连中')}</StatusDot>;
  if (account.phase === 'retrying') return <StatusDot tone="warn">{t('自动重试中')}</StatusDot>;
  if (account.phase === 'failed') return <StatusDot tone="danger">{t('登录失败')}</StatusDot>;
  if (account.running) return <StatusDot tone="progress">{t('等待登录')}</StatusDot>;
  return <StatusDot tone="neutral">{t('已停用')}</StatusDot>;
}

export function AccountList({
  accounts,
  selectedId,
  canWrite,
  canRemove,
  busyId,
  onSelectForQr,
  onToggleStart,
  onRescan,
  onTestConnection,
  onEdit,
  onDelete,
  onOpenAdd,
  i18n,
}: AccountListProps) {
  const { t } = i18n;

  return (
    <Section
      title={t('账号列表')}
      actions={
        canWrite && accounts.length > 0 ? (
          <Button type="button" variant="primary" size="sm" onClick={onOpenAdd}>
            {t('添加微信账号')}
          </Button>
        ) : undefined
      }
    >
      {accounts.length === 0 ? (
        <EmptyState
          illustration="generic"
          title={t('当前暂无微信 iPad 账号，请先添加一个账号并扫码登录')}
          action={
            canWrite
              ? { label: t('创建账号'), variant: 'soft', onSelect: onOpenAdd }
              : undefined
          }
        />
      ) : (
        <Grid min="22rem">
          {accounts.map((account) => {
            const isBusy = busyId === account.id;
            const chatHref = accountChatHref(account.id);
            const prefixDisplay =
              account.commandPrefix === undefined ? (
                <span className="text-muted-foreground">{t('继承全局默认')}</span>
              ) : account.commandPrefix === '' ? (
                <span className="text-muted-foreground">{t('无前缀（空）')}</span>
              ) : (
                <InlineCode>{account.commandPrefix}</InlineCode>
              );

            const fields = [
              {
                key: 'wxid',
                label: t('微信 ID (wxid)'),
                value: account.wxid ? (
                  <InlineCode>{account.wxid}</InlineCode>
                ) : (
                  <span className="text-muted-foreground">{t('未绑定 (扫码后写入)')}</span>
                ),
              },
              {
                key: 'transport',
                label: t('设备链路'),
                value: account.transportLabel || account.transportState || 'idle',
              },
              {
                key: 'prefix',
                label: t('命令前缀'),
                value: prefixDisplay,
              },
              ...(account.dataDir
                ? [
                    {
                      key: 'dataDir',
                      label: t('SDK 目录'),
                      value: <InlineCode>{account.dataDir}</InlineCode>,
                    },
                  ]
                : []),
            ];

            return (
              <RecordCard
                key={account.id}
                selected={selectedId === account.id}
                leading={
                  canWrite ? (
                    <Switch
                      aria-label={account.running ? t('停止账号') : t('启动账号')}
                      checked={account.running}
                      disabled={isBusy}
                      onCheckedChange={(checked) => void onToggleStart(account, checked)}
                    />
                  ) : undefined
                }
                title={
                  <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="font-strong">{account.id}</span>
                      {account.wxid ? <Badge variant="info">{account.wxid}</Badge> : null}
                    </div>
                    {accountStatusBadge(account, i18n)}
                  </div>
                }
                fields={fields}
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    <Button asChild variant="soft" size="sm">
                      <a
                        href={chatHref}
                        onClick={(e) => {
                          if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                            e.preventDefault();
                            navigateTo(chatHref);
                          }
                        }}
                      >
                        <MessageSquare className="size-4" aria-hidden="true" />
                        {t('进入对话')}
                      </a>
                    </Button>
                    {canWrite ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => {
                          onSelectForQr(account.id);
                          void (account.running
                            ? onRescan(account)
                            : onToggleStart(account, true));
                        }}
                      >
                        <QrCode className="size-4" aria-hidden="true" />
                        {account.running ? t('重新扫码') : t('启动并扫码')}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => void onTestConnection(account)}
                    >
                      <Wifi className="size-4" aria-hidden="true" />
                      {t('测试连接')}
                    </Button>
                    {canWrite ? (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => onEdit(account)}
                        >
                          <Pencil className="size-4" aria-hidden="true" />
                          {t('编辑配置')}
                        </Button>
                        {canRemove ? (
                          <Button
                            type="button"
                            variant="destructive-outline"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => onDelete(account)}
                          >
                            <Trash2 className="size-4" aria-hidden="true" />
                            {t('删除')}
                          </Button>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                }
              >
                {account.lastErrorMessage ? (
                  <Alert variant="destructive" className="mt-3">
                    <AlertDescription>{account.lastErrorMessage}</AlertDescription>
                  </Alert>
                ) : null}
              </RecordCard>
            );
          })}
        </Grid>
      )}
    </Section>
  );
}
