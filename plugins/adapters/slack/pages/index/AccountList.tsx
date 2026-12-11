import React from 'react';
import {
  MessageSquare,
  Pencil,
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
  type SlackAccountView,
} from './workbench.js';

export interface AccountListProps {
  readonly accounts: readonly SlackAccountView[];
  readonly selectedId: string | null;
  readonly canWrite: boolean;
  readonly canRemove: boolean;
  readonly busyId: string | null;
  readonly onSelectAccount: (account: SlackAccountView) => void;
  readonly onToggleStart: (account: SlackAccountView, start: boolean) => void | Promise<void>;
  readonly onTestConnection: (account: SlackAccountView) => void | Promise<void>;
  readonly onEdit: (account: SlackAccountView) => void;
  readonly onDelete: (account: SlackAccountView) => void;
  readonly onOpenAdd: () => void;
  readonly i18n: PluginUiText;
}

function accountStatusBadge(account: SlackAccountView, i18n: PluginUiText) {
  const { t } = i18n;
  if (account.online) return <StatusDot tone="ok">{t('在线')}</StatusDot>;
  if (account.phase === 'starting') return <StatusDot tone="progress">{t('连接中')}</StatusDot>;
  if (account.phase === 'reconnecting') return <StatusDot tone="warn">{t('重连中')}</StatusDot>;
  if (account.phase === 'retrying') return <StatusDot tone="warn">{t('自动重试中')}</StatusDot>;
  if (account.phase === 'failed') return <StatusDot tone="danger">{t('启动失败')}</StatusDot>;
  if (account.running) return <StatusDot tone="progress">{t('等待连接')}</StatusDot>;
  return <StatusDot tone="neutral">{t('已停用')}</StatusDot>;
}

function logLevelVariant(level: SlackAccountView['logLevel']): 'destructive' | 'warning' | 'info' | 'secondary' {
  if (level === 'error') return 'destructive';
  if (level === 'warn') return 'warning';
  if (level === 'info') return 'info';
  return 'secondary';
}

export function AccountList({
  accounts,
  selectedId,
  canWrite,
  canRemove,
  busyId,
  onSelectAccount,
  onToggleStart,
  onTestConnection,
  onEdit,
  onDelete,
  onOpenAdd,
  i18n,
}: AccountListProps) {
  const { t } = i18n;

  return (
    <Section
      title={t('已配置账号')}
      actions={
        canWrite && accounts.length > 0 ? (
          <Button type="button" variant="primary" size="sm" onClick={onOpenAdd}>
            {t('添加应用')}
          </Button>
        ) : undefined
      }
    >
      {accounts.length === 0 ? (
        <EmptyState
          illustration="generic"
          title={t('当前暂无 Slack 应用账号，请先添加一个 Workspace Bot')}
          action={
            canWrite
              ? { label: t('添加应用'), variant: 'primary', onSelect: onOpenAdd }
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
                key: 'mode',
                label: t('连接模式'),
                value:
                  account.mode === 'socket' ? (
                    <Badge variant="success">{t('Socket Mode')}</Badge>
                  ) : (
                    <Badge variant="info">{t('Events API')}</Badge>
                  ),
              },
              ...(account.mode === 'http'
                ? [
                    {
                      key: 'webhookPath',
                      label: t('回调路径'),
                      value: <InlineCode>{account.webhookPath}</InlineCode>,
                    },
                  ]
                : []),
              {
                key: 'logLevel',
                label: t('SDK 日志级别'),
                value: (
                  <Badge variant={logLevelVariant(account.logLevel)}>
                    {account.logLevel}
                  </Badge>
                ),
              },
              {
                key: 'prefix',
                label: t('命令前缀'),
                value: prefixDisplay,
              },
              {
                key: 'streaming',
                label: t('流式回复'),
                value: account.streaming ? (
                  <Badge variant="outline">
                    {t('已开启')} ({account.streamingIntervalMs}ms)
                  </Badge>
                ) : (
                  <span className="text-muted-foreground">{t('已关闭')}</span>
                ),
              },
              ...(account.tokenDisplay
                ? [
                    {
                      key: 'token',
                      label: t('Bot Token'),
                      value:
                        account.tokenDisplay === '••••••' ? (
                          <span className="text-muted-foreground">{t('已配置（已遮蔽）')}</span>
                        ) : (
                          <InlineCode>{account.tokenDisplay}</InlineCode>
                        ),
                    },
                  ]
                : []),
              ...(account.appTokenDisplay
                ? [
                    {
                      key: 'appToken',
                      label: t('App Token'),
                      value:
                        account.appTokenDisplay === '••••••' ? (
                          <span className="text-muted-foreground">{t('已配置（已遮蔽）')}</span>
                        ) : (
                          <InlineCode>{account.appTokenDisplay}</InlineCode>
                        ),
                    },
                  ]
                : []),
              ...(account.signingSecretDisplay
                ? [
                    {
                      key: 'signingSecret',
                      label: t('Signing Secret'),
                      value:
                        account.signingSecretDisplay === '••••••' ? (
                          <span className="text-muted-foreground">{t('已配置（已遮蔽）')}</span>
                        ) : (
                          <InlineCode>{account.signingSecretDisplay}</InlineCode>
                        ),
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
                      <Badge variant={account.mode === 'socket' ? 'success' : 'info'}>
                        {account.mode === 'socket' ? 'Socket' : 'Events'}
                      </Badge>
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
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => {
                        onSelectAccount(account);
                        void onTestConnection(account);
                      }}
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
                          onClick={() => {
                            onSelectAccount(account);
                            onEdit(account);
                          }}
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
