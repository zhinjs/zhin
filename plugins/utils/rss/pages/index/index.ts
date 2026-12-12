import { definePage, definePageBlueprint } from '@zhin.js/console-contract';

export interface RssSubscriptionItem {
  readonly id: string;
  readonly feedTitle: string;
  readonly url: string;
  readonly adapterName: string;
  readonly endpointId: string;
  readonly channelType: string;
  readonly channelId: string;
  readonly creatorName: string;
  readonly createdAt: string;
  /** Exact destination; shown by its display name. */
  readonly conversation?: unknown;
  readonly [key: string]: unknown;
}

export interface RssConsoleStatus {
  readonly subscriptionCount: number;
  readonly pollCron: string;
  readonly maxItemsPerPoll: number;
  readonly fetchTimeoutMs: number;
  readonly subscriptions: readonly RssSubscriptionItem[];
}

export const meta = definePage({
  title: 'RSS 订阅',
  titleI18n: { en: 'RSS Subscriptions' },
  icon: 'Rss',
  order: 52,
  requiredPermissions: ['rss:read'],
  keywords: { 'zh-CN': ['订阅', '资讯', '推送', 'Feed'], en: ['feed', 'atom', 'subscriptions'] },
});

export default definePageBlueprint<RssConsoleStatus>({
  title: { zh: 'RSS 订阅', en: 'RSS Subscriptions' },
  description: {
    zh: '管理 RSS/Atom 订阅源、轮询频率与已读缓存',
    en: 'Manage RSS/Atom feed subscriptions, polling schedule, and seen cache',
  },
  stats: [
    {
      key: 'subscriptionCount',
      label: { zh: '订阅数量', en: 'Subscriptions' },
      value: 'subscriptionCount',
    },
    {
      key: 'pollCron',
      label: { zh: '轮询 Cron', en: 'Poll Cron' },
      value: 'pollCron',
    },
    {
      key: 'maxItemsPerPoll',
      label: { zh: '单次最大推送', en: 'Max Items / Poll' },
      value: 'maxItemsPerPoll',
    },
  ],
  actions: [
    {
      name: 'addSubscription',
      label: { zh: '添加订阅', en: 'Add Subscription' },
      variant: 'primary',
      modal: true,
      display: 'dialog',
      successMessage: { zh: '已添加 RSS 订阅', en: 'RSS subscription added' },
      fields: [
        {
          key: 'url',
          label: { zh: 'RSS 订阅源 URL', en: 'RSS Feed URL' },
          type: 'text',
          placeholder: 'https://example.com/feed.xml',
          required: true,
        },
        {
          key: 'title',
          label: { zh: '订阅名称', en: 'Feed Title' },
          type: 'text',
          placeholder: '可选，留空自动使用域名 / Optional',
        },
        {
          // Accounts and recent conversations, with manual entry as an advanced option.
          key: 'conversation',
          label: { zh: '推送到会话', en: 'Deliver to' },
          type: 'conversation',
          required: true,
          hint: {
            zh: '从机器人账号的最近会话中选择；找不到时用「手动填写（高级）」输入群号或用户 ID',
            en: 'Pick one of the bot’s recent conversations, or use “Enter manually (advanced)” for a group or user ID',
          },
        },
      ],
    },
    {
      name: 'pollNow',
      label: { zh: '立即轮询', en: 'Poll Now' },
      description: {
        zh: '立即拉取所有已订阅的 RSS/Atom 源并推送新内容',
        en: 'Fetch all subscribed RSS/Atom feeds immediately and push new items',
      },
      variant: 'secondary',
      successMessage: { zh: '轮询完成', en: 'Poll completed' },
    },
    {
      name: 'removeSubscription',
      label: { zh: '按 URL 退订', en: 'Unsubscribe by URL' },
      variant: 'danger',
      modal: true,
      display: 'dialog',
      confirm: { zh: '确定退订此 RSS 源？', en: 'Unsubscribe from this RSS feed?' },
      confirmLabel: { zh: '退订', en: 'Unsubscribe' },
      successMessage: { zh: '已退订', en: 'Unsubscribed' },
      fields: [
        {
          key: 'url',
          label: { zh: 'RSS 订阅源 URL', en: 'RSS Feed URL' },
          type: 'text',
          placeholder: 'https://example.com/feed.xml',
          required: true,
        },
      ],
    },
    {
      name: 'clean-seen',
      label: { zh: '清理已读缓存', en: 'Clean seen cache' },
      variant: 'ghost',
      confirm: {
        zh: '确定清理过期的已读缓存记录？',
        en: 'Clean expired seen cache entries?',
      },
      confirmLabel: { zh: '清理', en: 'Clean' },
      successMessage: { zh: '已读缓存已清理', en: 'Seen cache cleaned' },
    },
  ],
  sections: [
    {
      id: 'subscriptions',
      layout: 'table',
      rowKey: 'id',
      title: { zh: '当前订阅列表', en: 'Active Subscriptions' },
      emptyText: { zh: '暂无 RSS 订阅', en: 'No RSS subscriptions' },
      items: 'subscriptions',
      rowActions: [
        {
          name: 'removeSubscription',
          label: { zh: '退订', en: 'Unsubscribe' },
          idParamKey: 'id',
          variant: 'danger',
          confirm: { zh: '确定退订此 RSS 源？', en: 'Unsubscribe from this RSS feed?' },
          confirmLabel: { zh: '退订', en: 'Unsubscribe' },
          successMessage: { zh: '已退订', en: 'Unsubscribed' },
        },
      ],
      columns: [
        { key: 'feedTitle', label: { zh: '标题', en: 'Feed Title' }, sortable: true },
        { key: 'url', label: { zh: '订阅地址', en: 'URL' }, type: 'link' },
        { key: 'conversation', label: { zh: '推送会话', en: 'Delivers to' }, type: 'conversation' },
        { key: 'createdAt', label: { zh: '创建时间', en: 'Created At' }, type: 'datetime', sortable: true },
      ],
    },
    {
      id: 'config',
      title: { zh: '配置详情', en: 'Configuration Details' },
      collapsible: true,
      defaultCollapsed: true,
      entries: [
        { label: { zh: '轮询 Cron', en: 'Poll Cron' }, dataKey: 'pollCron' },
        { label: { zh: '单次最大推送', en: 'Max Items / Poll' }, dataKey: 'maxItemsPerPoll' },
        { label: { zh: '抓取超时', en: 'Fetch Timeout' }, value: { $format: '{0} ms', args: ['fetchTimeoutMs'] } },
      ],
    },
  ],
});
