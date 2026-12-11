import React from 'react';
import { MessageSquare, Pencil, Trash2, Wifi } from 'lucide-react';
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
  logLevelLabel,
  navigateTo,
  type EmailAccountView,
} from './workbench.js';

export interface AccountListProps {
  readonly accounts: readonly EmailAccountView[];
  readonly selectedId: string | null;
  readonly canWrite: boolean;
  readonly canRemove: boolean;
  readonly busyId: string | null;
  readonly onSelectAccount: (account: EmailAccountView) => void;
  readonly onToggleStart: (account: EmailAccountView, start: boolean) => void | Promise<void>;
  readonly onTestConnection: (account: EmailAccountView) => void | Promise<void>;
  readonly onEdit: (account: EmailAccountView) => void;
  readonly onDelete: (account: EmailAccountView) => void;
  readonly onOpenAdd: () => void;
  readonly i18n: PluginUiText;
}

function accountStatusBadge(account: EmailAccountView, i18n: PluginUiText) {
  const { t } = i18n;
  if (account.online) return <StatusDot tone="ok">{t('在线')}</StatusDot>;
  if (account.phase === 'starting') return <StatusDot tone="progress">{t('连接中')}</StatusDot>;
  if (account.phase === 'reconnecting') return <StatusDot tone="warn">{t('重连中')}</StatusDot>;
  if (account.phase === 'retrying') return <StatusDot tone="warn">{t('自动重试中')}</StatusDot>;
  if (account.phase === 'failed') return <StatusDot tone="danger">{t('启动失败')}</StatusDot>;
  if (account.running) return <StatusDot tone="progress">{t('等待连接')}</StatusDot>;
  return <StatusDot tone="neutral">{t('已停用')}</StatusDot>;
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
  const { locale, t } = i18n;

  return (
    <Section
      title={t('已配置邮箱')}
      actions={
        canWrite && accounts.length > 0 ? (
          <Button type="button" variant="primary" size="sm" onClick={onOpenAdd}>
            {t('添加账号')}
          </Button>
        ) : undefined
      }
    >
      {accounts.length === 0 ? (
        <EmptyState
          illustration="generic"
          title={t('当前暂无邮箱账号，请先选择一个服务商预设或手动配置 IMAP + SMTP')}
          action={
            canWrite
              ? { label: t('添加账号'), variant: 'primary', onSelect: onOpenAdd }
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
                key: 'smtp',
                label: t('SMTP 发信'),
                value: (
                  <span className="flex flex-wrap items-center gap-2">
                    <InlineCode>
                      {account.smtpUser ? `${account.smtpUser} @ ` : ''}
                      {account.smtpHost || '—'}:{account.smtpPort}
                    </InlineCode>
                    <Badge variant={account.smtpSecure ? 'success' : 'info'}>
                      {account.smtpSecure ? 'SSL/TLS' : 'STARTTLS'}
                    </Badge>
                  </span>
                ),
              },
              {
                key: 'imap',
                label: t('IMAP 收信'),
                value: (
                  <span className="flex flex-wrap items-center gap-2">
                    <InlineCode>
                      {account.imapUser ? `${account.imapUser} @ ` : ''}
                      {account.imapHost || '—'}:{account.imapPort}
                    </InlineCode>
                    <Badge variant="outline">{account.imapMailbox}</Badge>
                  </span>
                ),
              },
              ...(account.transportLabel || account.transportState
                ? [
                    {
                      key: 'transport',
                      label: t('链路状态'),
                      value: (
                        <InlineCode>
                          {account.transportLabel || account.transportState}
                        </InlineCode>
                      ),
                    },
                  ]
                : []),
              {
                key: 'logLevel',
                label: t('协议日志级别'),
                value: <Badge variant={account.logLevel === 'off' ? 'neutral' : 'info'}>{logLevelLabel(account.logLevel, i18n)}</Badge>,
              },
              {
                key: 'prefix',
                label: t('命令前缀'),
                value: prefixDisplay,
              },
              {
                key: 'attachments',
                label: t('附件下载'),
                value: account.attachmentsEnabled ? (
                  <InlineCode>{account.attachmentsDownloadPath}</InlineCode>
                ) : (
                  <span className="text-muted-foreground">{t('已关闭')}</span>
                ),
              },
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
                      {account.preset ? (
                        <Badge variant="info">
                          {locale === 'en' ? account.preset.labelEn : account.preset.label}
                        </Badge>
                      ) : (
                        <Badge variant="outline">IMAP+SMTP</Badge>
                      )}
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
                        {t('进入通道')}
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
