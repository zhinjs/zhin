import { definePage, createDeclarativePage, type DeclarativeColumnSpec } from '@zhin.js/console-contract';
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
    zh: '个人记账日报订阅状态与运行配置概览。',
    en: 'Personal expense ledger daily report subscriptions and runtime configuration.',
  },
  stats: [
    {
      key: 'subscriberCount',
      label: { zh: '日报订阅数', en: 'Report Subscribers' },
      value: 'subscriberCount',
    },
    {
      key: 'reportTime',
      label: { zh: '日报发送时间', en: 'Report Time' },
      value: 'reportTime',
    },
    {
      key: 'timezone',
      label: { zh: '统计时区', en: 'Timezone' },
      value: 'timezone',
    },
  ],
  actions: [
    {
      name: 'run-daily-reports',
      label: { zh: '执行日报发送', en: 'Run Daily Reports' },
      description: {
        zh: '立即检查并向已到点且今日未收到日报的订阅用户推送私信日报',
        en: 'Immediately check and send daily private reports to eligible subscribers who have not yet received today’s report',
      },
      variant: 'primary',
      confirm: {
        zh: '确定立即执行一次记账日报发送？已到点且今日未发送的订阅用户将收到私信。',
        en: 'Run daily ledger report delivery now? Eligible subscribers who have not yet received today’s report will be messaged.',
      },
      confirmLabel: { zh: '确认发送', en: 'Send Now' },
      successMessage: { zh: '日报发送任务已执行', en: 'Daily reports executed' },
      result: {
        title: { zh: '执行结果', en: 'Delivery Result' },
        tone: 'success',
        entries: [
          {
            label: { zh: '本次发送数', en: 'Reports Sent' },
            value: { $path: 'sent', fallback: 0 },
          },
        ],
      },
    },
  ],
  sections: [
    {
      id: 'subscribers',
      title: { zh: '日报订阅用户', en: 'Daily Report Subscribers' },
      layout: 'table',
      rowKey: 'ownerKey',
      emptyText: { zh: '暂无开启记账日报的用户', en: 'No users have enabled daily reports.' },
      items: 'subscribers',
      columns: [
        { key: 'ownerKey', label: { zh: '用户标识', en: 'Owner Key' }, type: 'code', copyable: true },
        {
          key: 'reportLocale',
          label: { zh: '语言', en: 'Locale' },
          type: 'badge',
          toneMap: { 'zh-CN': 'info', en: 'neutral' },
        },
        { key: 'lastReportDate', label: { zh: '最近发送日期', en: 'Last Report Date' }, sortable: true },
      ] satisfies readonly DeclarativeColumnSpec<LedgerConsoleSubscriber, LedgerConsoleSnapshot>[],
    },
    {
      id: 'config',
      title: { zh: '配置详情', en: 'Configuration' },
      collapsible: true,
      defaultCollapsed: true,
      entries: [
        { label: { zh: '统计时区', en: 'Timezone' }, dataKey: 'timezone' },
        { label: { zh: '日报发送时间', en: 'Report Time' }, dataKey: 'reportTime' },
        {
          label: { zh: '无记录也发送', en: 'Report When Empty' },
          value: {
            $map: {
              path: 'reportWhenEmpty',
              cases: {
                true: { zh: '是', en: 'Yes' },
                false: { zh: '否', en: 'No' },
              },
              default: { zh: '否', en: 'No' },
            },
          },
        },
      ],
    },
  ],
});
