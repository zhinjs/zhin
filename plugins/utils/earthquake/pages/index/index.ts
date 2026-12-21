import { definePage, definePageBlueprint } from '@zhin.js/console/plugin';
import type {
  EarthquakeConsoleSource,
  EarthquakeConsoleStatus,
  EarthquakeConsoleSubscription,
} from '../../src/console.js';

export const meta = definePage({
  title: '地震速报',
  titleI18n: { en: 'Earthquake Alerts' },
  icon: 'Activity',
  order: 46,
  requiredPermissions: ['earthquake:read'],
  keywords: { 'zh-CN': ['地震', '速报', '订阅', '震级'], en: ['earthquake', 'alerts', 'subscription', 'magnitude'] },
});

const SOURCE_TONES = { ok: 'success', pending: 'neutral', failing: 'warning', cooling: 'danger' } as const;
const SOURCE_LABELS = {
  ok: { zh: '正常', en: 'OK' },
  pending: { zh: '还没拉取', en: 'Not fetched yet' },
  failing: { zh: '刚失败过', en: 'Recently failed' },
  cooling: { zh: '暂停重试中', en: 'Backing off' },
};

const MAGNITUDE_FIELD = {
  key: 'minMagnitude',
  label: { zh: '最小震级', en: 'Minimum magnitude' },
  type: 'number',
  hint: { zh: '0 到 10，比如 4.5；低于它的地震不推送', en: '0 to 10, such as 4.5; smaller quakes are not sent' },
} as const;

const REGIONS_FIELD = {
  key: 'regions',
  label: { zh: '地区关键词', en: 'Region keywords' },
  type: 'text',
  placeholder: '四川 云南',
  hint: {
    zh: '用空格分开，最多 5 个；留空表示全球',
    en: 'Separate with spaces, up to 5; leave empty for worldwide',
  },
} as const;

function magnitudeText(value: unknown): string {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? `M${n.toFixed(1)}+` : '—';
}

export default definePageBlueprint<EarthquakeConsoleStatus>({
  title: { zh: '地震速报', en: 'Earthquake Alerts' },
  description: {
    zh: '合并中国地震台网与 USGS 数据，按震级和地区推送到群聊或私聊',
    en: 'CENC and USGS data merged, pushed to chats by magnitude and region',
  },
  stats: [
    {
      key: 'subscriptionCount',
      label: { zh: '订阅的会话', en: 'Subscribed chats' },
      value: 'subscriptionCount',
      hint: { $format: { zh: '最多 {0} 个', en: 'Up to {0}' }, args: ['maxSubscriptions'] },
    },
    {
      key: 'pollCron',
      label: { zh: '检查频率', en: 'Check frequency' },
      value: { $cron: 'pollCron' },
      hint: {
        $map: {
          path: 'canPush',
          cases: {
            true: { zh: '到点检查，有新地震就推送', en: 'Checks on schedule and pushes new quakes' },
            false: { zh: '没有出站发送能力，暂时不会推送', en: 'Outbound delivery unavailable; nothing is sent' },
          },
        },
      },
    },
    {
      key: 'lastPoll',
      label: { zh: '上次检查', en: 'Last check' },
      value: (data, ctx) => {
        const en = ctx.locale === 'en';
        if (!data.lastPollAt) return en ? 'Not yet' : '还没检查过';
        const time = new Date(data.lastPollAt).toLocaleString(en ? 'en' : 'zh-CN', {
          month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
        });
        return data.lastPollStatus === 'failed' ? `${time} · ${en ? 'failed' : '失败'}` : time;
      },
      hint: {
        $format: { zh: '新地震 {0} 条，推送 {1} 次，失败 {2} 次', en: '{0} new quakes, {1} pushes, {2} failed' },
        args: ['lastPollNewEvents', 'lastPollPushed', 'lastPollFailedPushes'],
      },
    },
    {
      key: 'sourceAttention',
      label: { zh: '异常数据源', en: 'Sources with problems' },
      value: 'sourceAttention',
      hint: { zh: '看下方「数据源」', en: 'See Data sources below' },
    },
  ],
  actions: [
    {
      name: 'subscribe',
      label: { zh: '添加订阅', en: 'Add subscription' },
      description: {
        zh: '一个会话只有一个订阅；给已订阅的会话再添加会改成新的条件。也可以在群里发「地震 订阅 5 四川」。',
        en: 'One subscription per chat; adding one again replaces its filters. You can also send "earthquake subscribe 5 Sichuan" in a chat.',
      },
      variant: 'primary',
      modal: true,
      display: 'dialog',
      successMessage: { zh: '已保存订阅', en: 'Subscription saved' },
      fields: [
        {
          key: 'conversation',
          label: { zh: '推送到会话', en: 'Deliver to' },
          type: 'conversation',
          required: true,
          hint: { zh: '选最近的群聊或私聊，或手动填写', en: 'Pick a recent chat or enter one manually' },
        },
        MAGNITUDE_FIELD,
        REGIONS_FIELD,
        {
          key: 'locale',
          label: { zh: '推送语言', en: 'Alert language' },
          type: 'segmented',
          defaultValue: 'zh-CN',
          options: [
            { value: 'zh-CN', label: { zh: '中文', en: 'Chinese' } },
            { value: 'en', label: { zh: '英文', en: 'English' } },
          ],
        },
      ],
    },
    {
      name: 'recent',
      label: { zh: '查最近地震', en: 'Recent quakes' },
      variant: 'secondary',
      modal: true,
      display: 'dialog',
      fields: [
        {
          key: 'hours',
          label: { zh: '最近几小时', en: 'Last hours' },
          type: 'number',
          defaultValue: '24',
          hint: { zh: '1 到 168', en: '1 to 168' },
        },
        MAGNITUDE_FIELD,
        REGIONS_FIELD,
      ],
      result: {
        title: { zh: '最近地震', en: 'Recent earthquakes' },
        tone: 'info',
        entries: [
          { label: { zh: '符合条件', en: 'Matching' }, value: 'total' },
          { label: { zh: '列表（最多 10 条）', en: 'List (up to 10)' }, value: 'list' },
        ],
      },
    },
  ],
  sections: [
    {
      id: 'subscriptions',
      layout: 'table',
      rowKey: 'id',
      title: { zh: '订阅', en: 'Subscriptions' },
      emptyText: { zh: '还没有会话订阅地震速报', en: 'No chat subscribes to alerts yet' },
      emptyDescription: {
        zh: '添加后，达到震级的新地震会推送到你选的会话；也可以在群里发「地震 订阅」。',
        en: 'Once added, new quakes above the magnitude are pushed to the chat you pick. You can also send "earthquake subscribe" in a chat.',
      },
      emptyAction: 'subscribe',
      totalKey: 'subscriptionCount',
      items: 'subscriptions',
      rowActions: [
        {
          name: 'update',
          label: { zh: '编辑', en: 'Edit' },
          idParamKey: 'id',
          variant: 'ghost',
          successMessage: { zh: '订阅已更新', en: 'Subscription updated' },
          fields: [MAGNITUDE_FIELD, REGIONS_FIELD],
        },
        {
          name: 'unsubscribe',
          label: { zh: '退订', en: 'Unsubscribe' },
          idParamKey: 'id',
          variant: 'danger',
          confirm: { zh: '确定让这个会话不再收地震速报？', en: 'Stop earthquake alerts for this chat?' },
          confirmLabel: { zh: '退订', en: 'Unsubscribe' },
          successMessage: { zh: '已退订', en: 'Unsubscribed' },
        },
      ],
      renderExpandedRow: (row: EarthquakeConsoleSubscription, _index, ctx) => {
        const en = ctx.locale === 'en';
        const lines = [
          `${en ? 'Chat' : '会话'}：${row.place}`,
          row.createdBy ? `${en ? 'Added by' : '添加人'}：${row.createdBy === 'console' ? 'Console' : row.createdBy}` : '',
          row.conversation === null
            ? (en ? 'An older subscription waiting for its chat address to be migrated; it cannot be pushed, edited or removed until then.' : '旧版订阅，会话地址迁移完成前不会推送，也不能修改或退订。')
            : '',
        ].filter(Boolean);
        return lines.join('\n');
      },
      columns: [
        { key: 'conversation', label: { zh: '推送会话', en: 'Delivers to' }, type: 'conversation' },
        {
          key: 'minMagnitude',
          label: { zh: '震级', en: 'Magnitude' },
          sortable: true,
          render: (value) => magnitudeText(value),
        },
        {
          key: 'regions',
          label: { zh: '地区', en: 'Regions' },
          render: (value, _row, ctx) => (typeof value === 'string' && value ? value : ctx.locale === 'en' ? 'Worldwide' : '全球'),
        },
        {
          key: 'createdAt',
          label: { zh: '添加日期', en: 'Added' },
          sortable: true,
          // Date only: when a chat subscribed matters by the day, and it keeps this column apart from the source times.
          render: (value, _row, ctx) => {
            const time = typeof value === 'string' && value ? new Date(value) : undefined;
            if (!time || Number.isNaN(time.getTime())) return '—';
            return time.toLocaleDateString(ctx.locale === 'en' ? 'en' : 'zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric' });
          },
        },
      ],
    },
    {
      id: 'sources',
      layout: 'table',
      rowKey: 'id',
      title: { zh: '数据源', en: 'Data sources' },
      description: {
        zh: '连续失败的数据源会暂停一阵再重试，另一个数据源照常工作',
        en: 'A source that keeps failing backs off for a while; the other one keeps working',
      },
      emptyText: { zh: '没有启用的数据源', en: 'No data source enabled' },
      items: 'sources',
      renderExpandedRow: (row: EarthquakeConsoleSource, _index, ctx) => {
        const en = ctx.locale === 'en';
        return row.lastError ? `${en ? 'Latest error' : '最近错误'}：${row.lastError}` : (en ? 'No errors recorded' : '没有错误记录');
      },
      columns: [
        { key: 'label', label: { zh: '数据源', en: 'Source' } },
        { key: 'state', label: { zh: '状态', en: 'Status' }, type: 'badge', toneMap: SOURCE_TONES, labels: SOURCE_LABELS },
        { key: 'consecutiveFailures', label: { zh: '连续失败', en: 'Failures in a row' }, type: 'number', align: 'right' },
        { key: 'lastSuccessAt', label: { zh: '上次成功', en: 'Last success' }, type: 'datetime' },
      ],
    },
  ],
});
