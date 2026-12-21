import { definePage, createDeclarativePage, type DeclarativeColumnSpec } from '@zhin.js/console/plugin';
import type { LedgerConsoleSnapshot, LedgerConsoleSubscriber } from '../../src/service.js';

export const meta = definePage({
  title: '记账本',
  titleI18n: { en: 'Ledger' },
  icon: 'Wallet',
  order: 50,
  requiredPermissions: ['ledger:read'],
  keywords: { 'zh-CN': ['记账', '账本', '收支', '消费记录'], en: ['bookkeeping', 'expenses', 'budget'] },
});

export default createDeclarativePage<LedgerConsoleSnapshot>({
  title: { zh: '记账本', en: 'Ledger' },
  description: {
    zh: '每个人的账只在自己的聊天里查看；这里管理每日私信日报',
    en: 'Each person reads their own ledger in chat; here you manage the daily private report',
  },
  stats: [
    {
      key: 'subscriberCount',
      label: { zh: '订阅日报的人', en: 'Report subscribers' },
      value: 'subscriberCount',
      hint: { zh: '在私聊发送「记账日报 开启」订阅', en: 'Send "ledger report on" in a private chat to subscribe' },
    },
    {
      key: 'reportTime',
      label: { zh: '日报时间', en: 'Report time' },
      value: { $format: { zh: '每天 {0}', en: 'Daily at {0}' }, args: ['reportTime'] },
      hint: { $format: { zh: '时区 {0}', en: 'Timezone {0}' }, args: ['timezone'] },
    },
    {
      key: 'reportWhenEmpty',
      label: { zh: '没记账的日子', en: 'Days without entries' },
      value: {
        $map: {
          path: 'reportWhenEmpty',
          cases: { true: { zh: '照样发送', en: 'Still sent' }, false: { zh: '不发送', en: 'Skipped' } },
          default: { zh: '不发送', en: 'Skipped' },
        },
      },
      hint: { zh: '在插件的「配置」页修改', en: 'Change on the plugin\'s Configuration page' },
    },
  ],
  actions: [
    {
      name: 'run-daily-reports',
      label: { zh: '补发今日日报', en: 'Send today\'s reports' },
      description: {
        zh: '已过发送时间、今天还没收到日报的人会立即收到',
        en: 'Subscribers past the report time who have not had today\'s report get it now',
      },
      variant: 'secondary',
      confirm: {
        zh: '立即给今天还没收到日报的订阅者发送？',
        en: 'Send today\'s report now to subscribers who have not had it?',
      },
      confirmLabel: { zh: '发送', en: 'Send' },
      result: {
        title: { zh: '补发结果', en: 'Result' },
        tone: 'success',
        entries: [
          { label: { zh: '本次发送', en: 'Reports sent' }, value: { $path: 'sent', fallback: 0 } },
        ],
      },
    },
  ],
  sections: [
    {
      id: 'subscribers',
      title: { zh: '日报订阅', en: 'Daily report subscribers' },
      layout: 'table',
      rowKey: 'ownerKey',
      emptyText: { zh: '还没有人订阅日报', en: 'Nobody subscribes to the daily report yet' },
      emptyDescription: {
        zh: '用户在私聊对机器人发送「记账日报 开启」，每天会收到当天的收支汇总。',
        en: 'Users send "ledger report on" to the bot in a private chat to get a daily summary.',
      },
      items: 'subscribers',
      rowActions: [
        {
          name: 'stop-report',
          label: { zh: '停发', en: 'Stop' },
          idParamKey: 'ownerKey',
          variant: 'danger',
          confirm: {
            zh: '停发这位用户的日报？对方之后可以在聊天里重新开启。',
            en: 'Stop this person\'s daily report? They can turn it on again in chat.',
          },
          confirmLabel: { zh: '停发', en: 'Stop' },
          successMessage: { zh: '已停发这位用户的日报', en: 'Daily report stopped' },
        },
      ],
      // The raw account key, for rows whose private conversation could not be read back.
      renderExpandedRow: (row, _index, ctx) => `${ctx.locale === 'en' ? 'Account key' : '账号标识'}: ${row.ownerKey}`,
      columns: [
        { key: 'conversation', label: { zh: '用户', en: 'User' }, type: 'conversation' },
        {
          key: 'reportLocale',
          label: { zh: '日报语言', en: 'Language' },
          type: 'badge',
          labels: { 'zh-CN': { zh: '中文', en: 'Chinese' }, en: { zh: '英文', en: 'English' } },
          toneMap: { 'zh-CN': 'neutral', en: 'neutral' },
        },
        {
          key: 'lastReportDate',
          label: { zh: '最近一次日报', en: 'Last report' },
          sortable: true,
          render: (value, _row, ctx) => (typeof value === 'string' && value ? value : ctx.locale === 'en' ? 'Not yet' : '还没发过'),
        },
      ] satisfies readonly DeclarativeColumnSpec<LedgerConsoleSubscriber, LedgerConsoleSnapshot>[],
    },
  ],
});
