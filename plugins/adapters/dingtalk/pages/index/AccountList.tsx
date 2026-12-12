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
  DEFAULT_API_BASE_URL,
  accountChatHref,
  navigateTo,
  type DingtalkAccountView,
} from './workbench.js';

export interface AccountListProps {
  readonly accounts: readonly DingtalkAccountView[];
  readonly selectedId: string | null;
  readonly canWrite: boolean;
  readonly canRemove: boolean;
  readonly busyId: string | null;
  readonly onSelectAccount: (account: DingtalkAccountView) => void;
  readonly onToggleStart: (account: DingtalkAccountView, start: boolean) => void | Promise<void>;
  readonly onTestConnection: (account: DingtalkAccountView) => void | Promise<void>;
  readonly onEdit: (account: DingtalkAccountView) => void;
  readonly onDelete: (account: DingtalkAccountView) => void;
  readonly onOpenAdd: () => void;
  readonly i18n: PluginUiText;
}

function accountStatusBadge(account: DingtalkAccountView, i18n: PluginUiText) {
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
  const { t } = i18n;

  return (
    <Section
      title={t('已配置账号')}
      actions={
        canWrite ? (
          <Button type="button" variant="primary" size="sm" onClick={onOpenAdd}>
            {t('添加钉钉机器人')}
          </Button>
        ) : undefined
      }
    >
      {accounts.length === 0 ? (
        <EmptyState
          illustration="generic"
          title={t('当前暂无钉钉机器人账号，请先添加一个企业内部应用机器人')}
          action={
            canWrite
              ? { label: t('添加钉钉机器人'), variant: 'primary', onSelect: onOpenAdd }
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
                  account.mode === 'stream' ? (
                    <Badge variant="success">{t('Stream 模式')}</Badge>
                  ) : (
                    <Badge variant="info">{t('Webhook 模式')}</Badge>
                  ),
              },
              ...(account.mode === 'webhook'
                ? [
                    {
                      key: 'webhookPath',
                      label: t('回调路径'),
                      value: <InlineCode>{account.webhookPath}</InlineCode>,
                    },
                  ]
                : []),
              ...(account.cardTemplateId
                ? [
                    {
                      key: 'cardTemplateId',
                      label: t('互动卡片模板'),
                      value: <InlineCode>{account.cardTemplateId}</InlineCode>,
                    },
                  ]
                : []),
              {
                key: 'prefix',
                label: t('命令前缀'),
                value: prefixDisplay,
              },
              ...(account.appKeyDisplay
                ? [
                    {
                      key: 'appKey',
                      label: t('AppKey 状态'),
                      value:
                        account.appKeyDisplay === '••••••' ? (
                          <span className="text-muted-foreground">{t('已配置（安全遮蔽）')}</span>
                        ) : (
                          <InlineCode>{account.appKeyDisplay}</InlineCode>
                        ),
                    },
                  ]
                : []),
              ...(account.apiBaseUrl !== DEFAULT_API_BASE_URL
                ? [
                    {
                      key: 'apiBaseUrl',
                      label: t('API 接口地址'),
                      value: <InlineCode>{account.apiBaseUrl}</InlineCode>,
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
                      <Badge variant={account.mode === 'stream' ? 'success' : 'info'}>
                        {account.mode === 'stream' ? 'Stream' : 'Webhook'}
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
