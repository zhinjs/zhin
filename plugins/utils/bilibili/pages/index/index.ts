import { definePage, definePageBlueprint } from '@zhin.js/console/plugin';
import type { BilibiliConsoleStatus, BilibiliConsoleSubscription } from '../../src/console.js';

export const meta = definePage({
  title: 'B 站订阅',
  titleI18n: { en: 'Bilibili' },
  icon: 'Tv',
  order: 47,
  requiredPermissions: ['bilibili:read'],
  keywords: { 'zh-CN': ['b站', '哔哩哔哩', '开播', '动态', 'UP主'], en: ['live stream', 'dynamics', 'creator', 'uploader'] },
});

const KIND_OPTIONS = [
  { value: 'all', label: { zh: '开播和动态', en: 'Live and posts' } },
  { value: 'live', label: { zh: '只推开播', en: 'Live only' } },
  { value: 'dynamic', label: { zh: '只推动态', en: 'Posts only' } },
] as const;

const KIND_LABELS = {
  all: { zh: '开播和动态', en: 'Live and posts' },
  live: { zh: '只推开播', en: 'Live only' },
  dynamic: { zh: '只推动态', en: 'Posts only' },
};

const LIVE_LABELS = {
  live: { zh: '直播中', en: 'Live' },
  replay: { zh: '轮播中', en: 'Replay' },
  unwatched: { zh: '不看开播', en: 'Not watched' },
  offline: { zh: '没在播', en: 'Offline' },
  unknown: { zh: '还没检查', en: 'Not checked' },
};

export default definePageBlueprint<BilibiliConsoleStatus>({
  title: { zh: 'B 站订阅', en: 'Bilibili subscriptions' },
  description: {
    zh: 'UP 主开播和新动态推送到群聊或私聊',
    en: 'Creator live streams and new posts, pushed to chats',
  },
  stats: [
    {
      key: 'subscriptionCount',
      label: { zh: '订阅', en: 'Subscriptions' },
      value: 'subscriptionCount',
      hint: {
        $map: {
          path: 'persistent',
          cases: {
            true: { zh: '保存在数据库里', en: 'Saved in the database' },
            false: { zh: '没配数据库，重启后订阅会丢', en: 'No database: subscriptions are lost on restart' },
          },
        },
      },
    },
    {
      key: 'liveCount',
      label: { zh: '正在直播', en: 'Live now' },
      value: 'liveCount',
      hint: { $format: { zh: '共关注 {0} 位 UP 主，按上次检查', en: 'Of {0} creators, as of the last check' }, args: ['upCount'] },
    },
    {
      key: 'pollCron',
      label: { zh: '检查频率', en: 'Check frequency' },
      value: { $cron: 'pollCron' },
      hint: {
        $map: {
          path: 'pushMode',
          cases: {
            on: { zh: '到点检查，有更新就推送', en: 'Checks on schedule and pushes updates' },
            'no-outbound': { zh: '没有出站发送能力，暂时不会推送', en: 'Outbound delivery unavailable; nothing is sent' },
            off: { zh: '开播和动态都在配置里关了，不会检查', en: 'Live and posts are both switched off in the config' },
          },
        },
      },
    },
    {
      key: 'lastSuccessAt',
      label: { zh: '上次检查成功', en: 'Last good check' },
      value: (data, ctx) => {
        const en = ctx.locale === 'en';
        if (!data.lastSuccessAt) return en ? 'Not yet' : '还没有';
        return new Date(data.lastSuccessAt).toLocaleString(en ? 'en' : 'zh-CN', {
          month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
        });
      },
      hint: {
        $map: {
          path: 'checkHealth',
          cases: {
            ok: { zh: '之后没有出过错', en: 'No errors since' },
            error: { zh: '最近一次检查出错了，详情看运行日志', en: 'The latest check failed; see the logs' },
            pending: { zh: '启动后还没检查过', en: 'Not checked since start' },
          },
        },
      },
    },
  ],
  actions: [
    {
      name: 'subscribe',
      label: { zh: '添加订阅', en: 'Add subscription' },
      description: {
        zh: '同一个会话再订阅同一位 UP 主会改成新的推送内容。也可以在聊天里发「bili sub UID」。',
        en: 'Subscribing a chat to the same creator again changes what is pushed. You can also send "bili sub <uid>" in a chat.',
      },
      variant: 'primary',
      modal: true,
      display: 'dialog',
      successMessage: { zh: '已保存订阅', en: 'Subscription saved' },
      fields: [
        {
          key: 'uid',
          label: { zh: 'UP 主', en: 'Creator' },
          type: 'text',
          required: true,
          placeholder: '2 或 https://space.bilibili.com/2',
          hint: { zh: '填 UID 或空间链接', en: 'UID or profile URL' },
        },
        { key: 'kinds', label: { zh: '推送内容', en: 'Push' }, type: 'segmented', defaultValue: 'all', options: KIND_OPTIONS },
        {
          key: 'conversation',
          label: { zh: '推送到会话', en: 'Deliver to' },
          type: 'conversation',
          required: true,
          hint: { zh: '选最近的群聊或私聊，或手动填写', en: 'Pick a recent chat or enter one manually' },
        },
        {
          key: 'locale',
          label: { zh: '推送语言', en: 'Message language' },
          type: 'segmented',
          defaultValue: 'zh-CN',
          options: [
            { value: 'zh-CN', label: { zh: '中文', en: 'Chinese' } },
            { value: 'en', label: { zh: '英文', en: 'English' } },
          ],
        },
      ],
    },
  ],
  sections: [
    {
      id: 'subscriptions',
      layout: 'table',
      rowKey: 'id',
      title: { zh: '订阅', en: 'Subscriptions' },
      emptyText: { zh: '还没有订阅 UP 主', en: 'No creator subscriptions yet' },
      emptyDescription: {
        zh: '添加后，UP 主开播或发动态会推送到你选的会话；也可以在聊天里发「bili sub UID」。',
        en: 'Once added, live streams and posts are pushed to the chat you pick. You can also send "bili sub <uid>" in a chat.',
      },
      emptyAction: 'subscribe',
      totalKey: 'subscriptionCount',
      items: 'subscriptions',
      rowActions: [
        {
          name: 'update',
          label: { zh: '改推送内容', en: 'Change' },
          idParamKey: 'id',
          variant: 'ghost',
          hidden: (row: BilibiliConsoleSubscription) => row.conversation === null,
          successMessage: { zh: '订阅已更新', en: 'Subscription updated' },
          fields: [{ key: 'kinds', label: { zh: '推送内容', en: 'Push' }, type: 'segmented', options: KIND_OPTIONS }],
        },
        {
          name: 'unsubscribe',
          label: { zh: '退订', en: 'Unsubscribe' },
          idParamKey: 'id',
          variant: 'danger',
          hidden: (row: BilibiliConsoleSubscription) => row.conversation === null,
          confirm: { zh: '确定让这个会话不再收这位 UP 主的推送？', en: 'Stop pushes from this creator to this chat?' },
          confirmLabel: { zh: '退订', en: 'Unsubscribe' },
          successMessage: { zh: '已退订', en: 'Unsubscribed' },
        },
      ],
      renderExpandedRow: (row: BilibiliConsoleSubscription, _index, ctx) => {
        const en = ctx.locale === 'en';
        return [
          `UID：${row.uid}（https://space.bilibili.com/${row.uid}）`,
          `${en ? 'Chat' : '会话'}：${row.place}`,
          row.createdBy ? `${en ? 'Added by' : '添加人'}：${row.createdBy === 'console' ? 'Console' : row.createdBy}` : '',
          row.targetState === 'legacy'
            ? (en ? 'An older subscription waiting for its chat address to be migrated; it cannot be pushed, changed or removed until then.' : '旧版订阅，会话地址迁移完成前不会推送，也不能修改或退订。')
            : '',
          row.targetState === 'corrupt'
            ? (en ? 'The stored chat address cannot be read; this subscription is not pushed. Remove it with "bili unsub" in that chat.' : '保存的会话地址读不出来，这条订阅不会推送；可以在原会话里发「bili unsub」删掉。')
            : '',
        ].filter(Boolean).join('\n');
      },
      columns: [
        {
          key: 'uname',
          label: { zh: 'UP 主', en: 'Creator' },
          sortable: true,
          render: (value, row) => (typeof value === 'string' && value ? value : `UID ${row.uid}`),
        },
        { key: 'liveState', label: { zh: '直播', en: 'Live' }, type: 'badge', toneMap: { live: 'success', replay: 'info', offline: 'neutral', unknown: 'neutral', unwatched: 'neutral' }, labels: LIVE_LABELS },
        { key: 'kinds', label: { zh: '推送内容', en: 'Push' }, type: 'badge', toneMap: { all: 'info', live: 'info', dynamic: 'info' }, labels: KIND_LABELS },
        { key: 'conversation', label: { zh: '推送会话', en: 'Delivers to' }, type: 'conversation' },
        { key: 'createdAt', label: { zh: '添加时间', en: 'Added' }, type: 'datetime', sortable: true },
      ],
    },
  ],
});
