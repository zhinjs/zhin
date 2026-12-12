import React from 'react';
import type { PluginUiText } from '@zhin.js/client';
import {
  BotRailItem,
  Button,
  EmptyState,
  Switch,
} from '@zhin.js/console-ui';
import { IconWechatIpadBrand } from './icons.js';
import {
  accountStatusMeta,
  isAccountPendingLogin,
  type IpadWechatAccountView,
} from './workbench.js';

export interface AccountListProps {
  readonly accounts: readonly IpadWechatAccountView[];
  readonly totalCount: number;
  readonly selectedId: string | null;
  readonly canWrite: boolean;
  readonly busyId: string | null;
  readonly onSelectAccount: (id: string) => void;
  readonly onToggleStart: (account: IpadWechatAccountView, start: boolean) => void | Promise<void>;
  readonly onResetFilter: () => void;
  readonly i18n: PluginUiText;
}

export function AccountList({
  accounts,
  totalCount,
  selectedId,
  canWrite,
  busyId,
  onSelectAccount,
  onToggleStart,
  onResetFilter,
  i18n,
}: AccountListProps) {
  const { t } = i18n;

  if (totalCount === 0) {
    return (
      <EmptyState
        compact
        illustration="record"
        title={t('队列尚无 iPad 账号')}
        description={t('新增微信号后，此处将呈现设备连接灯与启停开关。')}
      />
    );
  }

  if (accounts.length === 0) {
    return (
      <div className="zhin-ipad-rail-empty">
        <p className="zhin-ipad-rail-empty-title">{t('无匹配账号')}</p>
        <p className="zhin-ipad-rail-empty-desc">{t('当前筛选条件下没有账号，可重置筛选查看全部。')}</p>
        <Button type="button" variant="soft" size="sm" onClick={onResetFilter}>
          {t('重置筛选')}
        </Button>
      </div>
    );
  }

  return (
    <>
      {accounts.map((account) => {
        const meta = accountStatusMeta(account, i18n);
        const pending = isAccountPendingLogin(account);
        const isBusy = busyId === account.id;

        return (
          <BotRailItem
            key={account.instanceId ?? account.id}
            icon={<IconWechatIpadBrand />}
            title={account.nickname || account.id}
            subtitle={account.wxid ? `${account.id} · ${account.wxid}` : account.id}
            status={{ tone: meta.railTone, pulse: meta.pulse, label: meta.label }}
            badgeCount={pending ? 1 : 0}
            selected={selectedId === account.id}
            onClick={() => onSelectAccount(account.id)}
            actions={
              <Switch
                aria-label={`${account.running ? t('停止账号') : t('启动账号')} ${account.id}`}
                checked={account.running}
                disabled={!canWrite || isBusy}
                onClick={(event) => event.stopPropagation()}
                onCheckedChange={(checked) => {
                  void onToggleStart(account, checked);
                }}
              />
            }
          />
        );
      })}
    </>
  );
}
