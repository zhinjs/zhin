import type { WorkbenchI18n } from './workbench.js';
import React from 'react';
import {
  AdapterAccountCard,
  type AdapterAccountCardState,
  type AdapterAccountMenuItem,
  type AdapterAccountMetric,
} from '@zhin.js/client';
import {
  accountChatHref,
  accountStatusMeta,
  isAccountPendingLogin,
  navigateTo,
  type IpadWechatAccountView,
} from './workbench.js';

export interface AccountListProps {
  readonly accounts: readonly IpadWechatAccountView[];
  readonly selectedId: string | null;
  readonly canWrite: boolean;
  readonly canRemove?: boolean;
  readonly busyId: string | null;
  readonly testingId?: string | null;
  readonly onSelectAccount: (id: string) => void;
  readonly onToggleStart: (account: IpadWechatAccountView, start: boolean) => void | Promise<void>;
  readonly onOpenQr?: (account: IpadWechatAccountView) => void;
  readonly onTestConnection?: (account: IpadWechatAccountView) => void | Promise<void>;
  readonly onEdit?: (account: IpadWechatAccountView) => void;
  readonly onDelete?: (account: IpadWechatAccountView) => void;
  readonly i18n: WorkbenchI18n;
}

function toIpadCardState(account: IpadWechatAccountView, pending: boolean): AdapterAccountCardState {
  if (pending) return 'verify';
  if (account.online) return 'online';
  if (account.phase === 'failed' || account.lastErrorMessage) return 'error';
  if (account.running) return 'connecting';
  return 'stopped';
}

export function AccountList({
  accounts,
  selectedId,
  canWrite,
  canRemove = false,
  busyId,
  testingId = null,
  onSelectAccount,
  onToggleStart,
  onOpenQr,
  onTestConnection,
  onEdit,
  onDelete,
  i18n,
}: AccountListProps) {
  const { t } = i18n;

  return (
    <>
      {accounts.map((account) => {
        const meta = accountStatusMeta(account, i18n);
        const pending = isAccountPendingLogin(account);
        const cardState = toIpadCardState(account, pending);
        const isBusy = busyId === account.id;
        const isTesting = testingId === account.id;

        const metrics: AdapterAccountMetric[] = [
          {
            label: t('设备链路'),
            value: account.transportLabel || account.transportState || 'open',
          },
          ...(account.wxid
            ? [{ label: 'wxid', value: account.wxid }]
            : []),
        ];

        const menuItems: AdapterAccountMenuItem[] = [
          {
            key: 'inspect',
            label: t('扫码与运行舞台'),
            onSelect: () => onSelectAccount(account.id),
          },
          ...(canWrite && onOpenQr
            ? [
                {
                  key: 'qr',
                  label: t('重新扫码'),
                  disabled: isBusy,
                  onSelect: () => onOpenQr(account),
                },
              ]
            : []),
          ...(onTestConnection
            ? [
                {
                  key: 'test',
                  label: isTesting ? t('探测中…') : t('连通测试'),
                  disabled: isTesting,
                  onSelect: () => {
                    onSelectAccount(account.id);
                    void onTestConnection(account);
                  },
                },
              ]
            : []),
          ...(canWrite && onEdit
            ? [
                {
                  key: 'edit',
                  label: t('编辑配置'),
                  disabled: isBusy,
                  onSelect: () => {
                    onSelectAccount(account.id);
                    onEdit(account);
                  },
                },
              ]
            : []),
          ...(canWrite && canRemove && onDelete
            ? [
                {
                  key: 'delete',
                  label: t('删除'),
                  variant: 'danger' as const,
                  disabled: isBusy,
                  onSelect: () => onDelete(account),
                },
              ]
            : []),
        ];

        return (
          <AdapterAccountCard
            key={account.instanceId ?? account.id}
            name={account.nickname || account.id}
            subtitle={account.wxid ? `${account.id} · ${account.wxid}` : account.id}
            avatarFallback="WX"
            state={cardState}
            statusLabel={meta.label}
            selected={selectedId === account.id}
            enabled={account.running}
            toggleDisabled={!canWrite || isBusy}
            toggleLabel={`${account.running ? t('停止账号') : t('启动账号')} ${account.id}`}
            onToggleEnabled={(checked) => {
              void onToggleStart(account, checked);
            }}
            menuItems={menuItems}
            metrics={metrics}
            healthySummary={t('微信设备已完成登录，可直接进入会话或随时发起连通探测')}
            verifyMessage={
              account.verifyChallenge
                ? t('需要设备安全验证')
                : t('打开手机微信扫描下方二维码，并在手机端确认登录')
            }
            errorMessage={account.lastErrorMessage}
            footerMeta={account.dataDir || '@wchats/ipad'}
            secondaryAction={
              cardState === 'error' && canWrite && onEdit
                ? {
                    label: t('编辑配置'),
                    variant: 'soft',
                    disabled: isBusy,
                    onClick: () => {
                      onSelectAccount(account.id);
                      onEdit(account);
                    },
                  }
                : undefined
            }
            primaryAction={
              cardState === 'verify'
                ? {
                    label: account.verifyChallenge ? t('打开验证页') : t('查看待扫码 ({0})', { 0: 1 }),
                    variant: 'primary',
                    onClick: () => {
                      onSelectAccount(account.id);
                      onOpenQr?.(account);
                    },
                  }
                : cardState === 'online'
                  ? {
                      label: t('进入对话'),
                      variant: 'secondary',
                      onClick: () => {
                        onSelectAccount(account.id);
                        navigateTo(accountChatHref(account.id));
                      },
                    }
                  : cardState === 'error' && canWrite
                    ? {
                        label: t('启动并扫码'),
                        variant: 'primary',
                        disabled: isBusy,
                        loading: isBusy,
                        onClick: () => void onToggleStart(account, true),
                      }
                    : cardState === 'stopped' && canWrite
                      ? {
                          label: t('启动并扫码'),
                          variant: 'primary',
                          disabled: isBusy,
                          loading: isBusy,
                          onClick: () => void onToggleStart(account, true),
                        }
                      : undefined
            }
          />
        );
      })}
    </>
  );
}
