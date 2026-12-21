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
  /** `ok` / `failed` (fetch) / `undelivered` (push) / `pending` (not checked since start). */
  readonly health: string;
  readonly lastCheckAt: string;
  readonly latestTitle: string;
  readonly latestLink: string;
  readonly lastError: string;
  readonly [key: string]: unknown;
}

export interface RssAdminSubscriptionItem {
  readonly id: string;
  readonly url: string;
  readonly conversation: unknown;
  readonly state: string;
  readonly lastRunAt: string;
  readonly detail: string;
  readonly [key: string]: unknown;
}

export interface RssConsoleStatus {
  readonly subscriptionCount: number;
  readonly failedCount: number;
  readonly pollCron: string;
  readonly maxItemsPerPoll: number;
  readonly fetchTimeoutMs: number;
  readonly subscriptions: readonly RssSubscriptionItem[];
  readonly adminSubscriptions: readonly RssAdminSubscriptionItem[];
}

export const meta = definePage({
  title: 'RSS 订阅',
  titleI18n: { en: 'RSS Subscriptions' },
  icon: 'Rss',
  order: 52,
  requiredPermissions: ['rss:read'],
  keywords: { 'zh-CN': ['订阅', '资讯', '推送', 'Feed'], en: ['feed', 'atom', 'subscriptions'] },
});

const HEALTH_TONES = { ok: 'success', failed: 'danger', undelivered: 'warning', pending: 'neutral' } as const;
const HEALTH_LABELS: Readonly<Record<string, { zh: string; en: string }>> = {
  ok: { zh: '正常', en: 'OK' },
  failed: { zh: '抓取失败', en: 'Fetch failed' },
  undelivered: { zh: '推送失败', en: 'Delivery failed' },
  pending: { zh: '待检查', en: 'Not checked yet' },
};
const ADMIN_STATE_LABELS: Readonly<Record<string, { zh: string; en: string }>> = {
  scheduled: { zh: '运行中', en: 'Running' },
  paused: { zh: '已暂停', en: 'Paused' },
  unknown: { zh: '投递未确认', en: 'Unconfirmed' },
  failed: { zh: '已失败', en: 'Failed' },
  cancelled: { zh: '已取消', en: 'Cancelled' },
};

export default definePageBlueprint<RssConsoleStatus>({
  title: { zh: 'RSS 订阅', en: 'RSS Subscriptions' },
  description: {
    zh: 'RSS/Atom 订阅源、推送会话与抓取状况',
    en: 'RSS/Atom feeds, where they are delivered, and how fetching goes',
  },
  stats: [
    {
      key: 'subscriptionCount',
      label: { zh: '订阅数量', en: 'Subscriptions' },
      value: 'subscriptionCount',
    },
    {
      key: 'failedCount',
      label: { zh: '异常订阅', en: 'Failing' },
      value: 'failedCount',
      hint: { zh: '最近一次抓取或推送失败', en: 'Latest fetch or delivery failed' },
    },
    {
      key: 'pollCron',
      label: { zh: '检查频率', en: 'Check Frequency' },
      value: { $cron: 'pollCron' },
      hint: { $format: { zh: '每次最多推送 {0} 条', en: 'Up to {0} items per push' }, args: ['maxItemsPerPoll'] },
    },
  ],
  actions: [
    {
      name: 'addSubscription',
      label: { zh: '添加订阅', en: 'Add Subscription' },
      description: {
        zh: '会先读取一次订阅源：地址不对当场提示，现有文章不会补发，之后只推送新文章。',
        en: 'The feed is read once first: a wrong address is reported now, existing posts are not sent, only new ones later.',
      },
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
          placeholder: '可选，留空使用订阅源自己的标题 / Optional',
        },
        {
          // Accounts and recent conversations, with manual entry as an advanced option.
          key: 'conversation',
          label: { zh: '推送到会话', en: 'Deliver to' },
          type: 'conversation',
          required: true,
          hint: {
            zh: '选择最近会话，或手动填写群号 / 用户 ID',
            en: 'Pick a recent conversation or enter a group/user ID manually',
          },
        },
      ],
    },
    {
      name: 'pollNow',
      label: { zh: '立即检查全部', en: 'Check All Now' },
      description: {
        zh: '立即拉取全部订阅源并推送更新',
        en: 'Fetch all feeds now and push updates',
      },
      variant: 'secondary',
      successMessage: { zh: '轮询完成', en: 'Poll completed' },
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
      emptyText: { zh: '还没有 RSS 订阅', en: 'No RSS subscriptions yet' },
      emptyDescription: {
        zh: '添加后，新文章会自动推送到你选的会话；也可以在聊天里发送「rss add 地址」订阅。',
        en: 'New posts are pushed to the conversation you pick. You can also send "rss add <url>" in a chat.',
      },
      emptyAction: 'addSubscription',
      totalKey: 'subscriptionCount',
      items: 'subscriptions',
      rowActions: [
        {
          name: 'checkSubscription',
          label: { zh: '立即检查', en: 'Check Now' },
          idParamKey: 'id',
          variant: 'ghost',
        },
        {
          name: 'updateSubscription',
          label: { zh: '编辑', en: 'Edit' },
          idParamKey: 'id',
          variant: 'ghost',
          description: {
            zh: '改名称或推送会话；换到新会话后只推送之后的新文章。',
            en: 'Rename it or move it to another conversation; only later posts go there.',
          },
          successMessage: { zh: '订阅已更新', en: 'Subscription updated' },
          fields: [
            { key: 'feedTitle', label: { zh: '订阅名称', en: 'Feed Title' }, type: 'text', required: true },
            {
              key: 'conversation',
              label: { zh: '推送到会话', en: 'Deliver to' },
              type: 'conversation',
              hint: { zh: '不改就保持原会话', en: 'Leave it to keep the current conversation' },
            },
          ],
        },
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
      renderExpandedRow: (row, _index, ctx) => {
        const en = ctx.locale === 'en';
        const lines = [
          `${en ? 'Feed URL' : '订阅地址'}：${row.url}`,
          row.latestTitle ? `${en ? 'Latest post' : '最新文章'}：${row.latestTitle}${row.latestLink ? ` (${row.latestLink})` : ''}` : '',
          row.lastError ? `${en ? 'Latest error' : '最近错误'}：${row.lastError}` : '',
          row.health === 'pending' ? (en ? 'Not checked since the bot started; use Check Now.' : '机器人启动后还没检查过，可以点「立即检查」。') : '',
        ].filter(Boolean);
        return lines.join('\n');
      },
      columns: [
        { key: 'feedTitle', label: { zh: '标题', en: 'Feed Title' }, sortable: true },
        {
          key: 'health',
          label: { zh: '状态', en: 'Status' },
          type: 'badge',
          toneMap: HEALTH_TONES,
          labels: HEALTH_LABELS,
        },
        { key: 'latestTitle', label: { zh: '最新文章', en: 'Latest Post' } },
        { key: 'conversation', label: { zh: '推送会话', en: 'Delivers to' }, type: 'conversation' },
        { key: 'lastCheckAt', label: { zh: '上次检查', en: 'Last Checked' }, type: 'datetime', sortable: true },
      ],
    },
    {
      id: 'admin',
      layout: 'table',
      rowKey: 'id',
      title: { zh: '管理员订阅', en: 'Administrator Subscriptions' },
      description: {
        zh: '在 Console「任务」页创建，支持暂停、编辑和静默时段，请到那里管理。',
        en: 'Created on the Console Tasks page, with pause, edit and quiet hours; manage them there.',
      },
      collapsible: true,
      defaultCollapsed: true,
      emptyText: { zh: '没有管理员订阅', en: 'No administrator subscriptions' },
      items: 'adminSubscriptions',
      columns: [
        { key: 'url', label: { zh: '订阅地址', en: 'URL' }, type: 'link' },
        { key: 'conversation', label: { zh: '推送会话', en: 'Delivers to' }, type: 'conversation' },
        {
          key: 'state',
          label: { zh: '状态', en: 'Status' },
          type: 'badge',
          toneMap: { scheduled: 'success', paused: 'neutral', unknown: 'warning', failed: 'danger', cancelled: 'neutral' },
          labels: ADMIN_STATE_LABELS,
        },
        {
          key: 'lastRunAt',
          label: { zh: '上次推送', en: 'Last Delivered' },
          sortable: true,
          // Short form: this read-only list only says roughly when the task last ran.
          render: (value, _row, ctx) => {
            const time = typeof value === 'string' && value ? new Date(value) : undefined;
            if (!time || Number.isNaN(time.getTime())) return ctx.locale === 'en' ? 'Not yet' : '还没推送过';
            return time.toLocaleString(ctx.locale === 'en' ? 'en' : 'zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
          },
        },
      ],
    },
    {
      id: 'config',
      title: { zh: '配置详情', en: 'Configuration Details' },
      description: {
        zh: '在插件的「配置」页修改',
        en: 'Change these on the plugin Config tab',
      },
      collapsible: true,
      defaultCollapsed: true,
      entries: [
        { label: { zh: '检查频率', en: 'Check Frequency' }, value: { $cron: 'pollCron' }, hint: { zh: 'pollCron', en: 'pollCron' } },
        { label: { zh: '单次最大推送', en: 'Max Items / Poll' }, dataKey: 'maxItemsPerPoll' },
        { label: { zh: '抓取超时', en: 'Fetch Timeout' }, value: { $format: '{0} ms', args: ['fetchTimeoutMs'] } },
      ],
    },
  ],
});
