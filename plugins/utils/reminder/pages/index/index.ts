import { definePage, definePageBlueprint, type DeclarativeColumnSpec } from '@zhin.js/console/plugin';
import type { ReminderConsoleItem, ReminderConsoleSnapshot } from '../../src/service.js';

export const meta = definePage({
  title: '持久提醒',
  titleI18n: { en: 'Reminders' },
  icon: 'Bell',
  order: 51,
  requiredPermissions: ['reminder:read'],
  keywords: { 'zh-CN': ['提醒', '闹钟', '待办提醒'], en: ['reminder', 'alarm', 'todo'] },
});

export interface ReminderAdminItem {
  readonly id: string;
  readonly title: string;
  readonly conversation: unknown;
  readonly state: string;
  readonly nextFireAt: string;
  readonly detail: string;
  readonly [key: string]: unknown;
}

type ReminderPageData = ReminderConsoleSnapshot & { readonly adminReminders?: readonly ReminderAdminItem[] };

const STATUS_LABELS = {
  pending: { zh: '待触发', en: 'Scheduled' },
  unknown: { zh: '待确认', en: 'Unconfirmed' },
  completed: { zh: '已发送', en: 'Sent' },
  failed: { zh: '发送失败', en: 'Failed' },
  cancelled: { zh: '已取消', en: 'Cancelled' },
} as const;

const ADMIN_STATE_LABELS = {
  scheduled: { zh: '待触发', en: 'Scheduled' },
  paused: { zh: '已暂停', en: 'Paused' },
  running: { zh: '运行中', en: 'Running' },
  unknown: { zh: '待确认', en: 'Unconfirmed' },
  succeeded: { zh: '已完成', en: 'Done' },
  failed: { zh: '失败', en: 'Failed' },
  cancelled: { zh: '已取消', en: 'Cancelled' },
} as const;

const REPEAT_OPTIONS = [
  { value: 'none', label: { zh: '不重复', en: 'Once' } },
  { value: 'hourly', label: { zh: '每小时', en: 'Hourly' } },
  { value: 'daily', label: { zh: '每天', en: 'Daily' } },
  { value: 'weekly', label: { zh: '每周', en: 'Weekly' } },
] as const;

// The page module also runs on the server (chat projection), whose timezone says nothing about the reader.
const BROWSER_TIMEZONE = typeof document === 'undefined' ? '' : Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';

const EXAMPLE_DATE = `${new Date().getFullYear() + 1}-01-01`;
const WHEN_HINT = {
  zh: `例如「10 分钟后」「明天 9 点」「${EXAMPLE_DATE} 20:00」，按页面上方显示的时区计算`,
  en: `For example "in 10 minutes", "tomorrow at 09:00" or "${EXAMPLE_DATE} 20:00", in the timezone shown above`,
};

const CREATE_WHEN_HINT = BROWSER_TIMEZONE ? {
  zh: `${WHEN_HINT.zh}。还没设时区的话，会先设成这台设备的 ${BROWSER_TIMEZONE}`,
  en: `${WHEN_HINT.en}. If none is set yet, it is first set to this device's ${BROWSER_TIMEZONE}`,
} : WHEN_HINT;

/** `intervalMs` in words; custom intervals set in chat are shown in minutes / hours / days. */
function repeatText(intervalMs: unknown, en: boolean): string {
  if (typeof intervalMs !== 'number' || !Number.isFinite(intervalMs) || intervalMs <= 0) return en ? 'Once' : '不重复';
  const minutes = Math.round(intervalMs / 60_000);
  if (minutes % (7 * 1440) === 0) return en ? `Every ${minutes / (7 * 1440)} week(s)` : minutes === 7 * 1440 ? '每周' : `每 ${minutes / (7 * 1440)} 周`;
  if (minutes % 1440 === 0) return en ? `Every ${minutes / 1440} day(s)` : minutes === 1440 ? '每天' : `每 ${minutes / 1440} 天`;
  if (minutes % 60 === 0) return en ? `Every ${minutes / 60} hour(s)` : minutes === 60 ? '每小时' : `每 ${minutes / 60} 小时`;
  return en ? `Every ${minutes} minute(s)` : `每 ${minutes} 分钟`;
}

const isActive = (row: ReminderConsoleItem) => row.status === 'pending' || row.status === 'unknown';

export default definePageBlueprint<ReminderPageData>({
  title: { zh: '持久提醒', en: 'Reminders' },
  description: {
    zh: '在聊天里说「提醒我…」或在这里新建，到点推送到选定会话',
    en: 'Created in chat ("remind me…") or here; delivered to the chosen conversation on time',
  },
  badges: (data, ctx) => [data.timezoneSource === 'default'
    ? { key: 'timezone', tone: 'warning', label: ctx.locale === 'en' ? 'No timezone set: showing UTC' : '还没设时区，暂按 UTC 显示' }
    : { key: 'timezone', tone: 'neutral', label: ctx.locale === 'en' ? `Timezone ${data.timezone}` : `时区 ${data.timezone}` }],
  stats: [
    {
      key: 'activeCount',
      label: { zh: '待触发', en: 'Scheduled' },
      value: 'activeCount',
      hint: { zh: '包括等待确认送达的提醒', en: 'Including reminders awaiting delivery confirmation' },
    },
    {
      key: 'attentionCount',
      label: { zh: '需要处理', en: 'Need attention' },
      value: 'attentionCount',
      hint: { zh: '发送失败或未确认送达', en: 'Delivery failed or unconfirmed' },
    },
    {
      key: 'nextFireAt',
      label: { zh: '下一次提醒', en: 'Next reminder' },
      value: (data, ctx) => {
        if (!data.nextFireAt) return ctx.locale === 'en' ? 'None' : '暂无';
        return new Date(data.nextFireAt).toLocaleString(ctx.locale === 'en' ? 'en' : 'zh-CN', {
          timeZone: data.timezone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
        });
      },
      hint: { $format: { zh: '每人最多 {0} 条', en: 'Up to {0} per person' }, args: ['maxPerUser'] },
    },
  ],
  actions: [
    {
      name: 'create',
      label: { zh: '新建提醒', en: 'New reminder' },
      variant: 'primary',
      modal: true,
      display: 'dialog',
      successMessage: { zh: '提醒已创建', en: 'Reminder created' },
      params: (_data, values) => ({ ...values, timezone: BROWSER_TIMEZONE }),
      fields: [
        {
          key: 'content',
          label: { zh: '提醒内容', en: 'What to remind' },
          type: 'text',
          placeholder: '例如：喝水 / e.g. Drink water',
          required: true,
        },
        {
          key: 'when',
          label: { zh: '什么时候', en: 'When' },
          type: 'text',
          placeholder: '10 分钟后',
          defaultValue: '10 分钟后',
          required: true,
          hint: CREATE_WHEN_HINT,
        },
        {
          key: 'repeat',
          label: { zh: '重复', en: 'Repeat' },
          type: 'segmented',
          options: REPEAT_OPTIONS,
          defaultValue: 'none',
        },
        {
          key: 'conversation',
          label: { zh: '推送到会话', en: 'Deliver to' },
          type: 'conversation',
          required: true,
        },
      ],
    },
    {
      name: 'set-timezone',
      label: { zh: '设置时区', en: 'Set timezone' },
      description: {
        zh: '聊天和网页里的「明天 9 点」都按这个时区算。已有提醒的触发时刻不变，只是换个时区显示。',
        en: 'Times such as "tomorrow at 09:00" are read in this timezone, in chat and here. Existing reminders still fire at the same moment.',
      },
      variant: 'secondary',
      modal: true,
      display: 'dialog',
      disabled: (data) => data?.timezoneSource === 'config',
      successMessage: { zh: '时区已设置', en: 'Timezone set' },
      fields: [{
        key: 'timezone',
        label: { zh: '时区', en: 'Timezone' },
        type: 'text',
        placeholder: 'Asia/Shanghai',
        defaultValue: BROWSER_TIMEZONE,
        required: true,
        hint: { zh: '已填好这台设备的时区', en: 'Filled in with this device\'s timezone' },
      }],
    },
    {
      name: 'clearCompleted',
      label: { zh: '清理已结束', en: 'Clear finished' },
      variant: 'secondary',
      overflow: true,
      confirm: {
        zh: '确定清理所有已发送、失败或已取消的提醒记录？',
        en: 'Clear all sent, failed, or cancelled reminder records?',
      },
      confirmLabel: { zh: '清理', en: 'Clear' },
      successMessage: { zh: '已结束的记录已清理', en: 'Finished reminders cleared' },
    },
  ],
  sections: [
    {
      id: 'reminders',
      layout: 'table',
      rowKey: 'id',
      title: { zh: '提醒', en: 'Reminders' },
      emptyText: { zh: '还没有提醒', en: 'No reminders yet' },
      emptyDescription: {
        zh: '新建一条，或在聊天里对机器人说「提醒我 10 分钟后喝水」。',
        en: 'Create one, or tell the bot "remind me in 10 minutes to drink water" in a chat.',
      },
      emptyAction: 'create',
      items: 'reminders',
      rowActions: [
        {
          name: 'update',
          label: { zh: '编辑', en: 'Edit' },
          variant: 'ghost',
          idParamKey: 'id',
          hidden: (row) => row.status !== 'pending',
          description: {
            zh: '改内容、时间或重复方式。',
            en: 'Change the text, time or repeat.',
          },
          fields: [
            { key: 'text', label: { zh: '提醒内容', en: 'What to remind' }, type: 'text', required: true },
            { key: 'when', label: { zh: '什么时候', en: 'When' }, type: 'text', required: true, hint: WHEN_HINT },
            {
              key: 'repeat',
              label: { zh: '重复', en: 'Repeat' },
              type: 'segmented',
              options: [...REPEAT_OPTIONS, { value: 'custom', label: { zh: '保持原样', en: 'Keep as is' } }],
            },
          ],
          successMessage: { zh: '提醒已更新', en: 'Reminder updated' },
        },
        {
          name: 'cancel',
          label: { zh: '取消', en: 'Cancel' },
          idParamKey: 'id',
          variant: 'ghost',
          hidden: (row) => !isActive(row),
          confirm: { zh: '确定取消这条提醒？', en: 'Cancel this reminder?' },
          confirmLabel: { zh: '取消提醒', en: 'Cancel reminder' },
          successMessage: { zh: '提醒已取消', en: 'Reminder cancelled' },
        },
        {
          name: 'delete',
          label: { zh: '删除', en: 'Delete' },
          idParamKey: 'id',
          variant: 'danger',
          confirm: { zh: '确定删除这条提醒？', en: 'Delete this reminder?' },
          confirmLabel: { zh: '删除', en: 'Delete' },
          successMessage: { zh: '提醒已删除', en: 'Reminder deleted' },
        },
      ],
      renderExpandedRow: (row, _index, ctx) => {
        const en = ctx.locale === 'en';
        return [
          `${en ? 'ID' : '提醒 ID'}: ${row.id}`,
          row.detail ? `${en ? 'Note' : '说明'}: ${row.detail}` : '',
        ].filter(Boolean).join('\n');
      },
      columns: [
        { key: 'text', label: { zh: '提醒内容', en: 'Reminder' } },
        {
          key: 'status',
          label: { zh: '状态', en: 'Status' },
          type: 'badge',
          labels: STATUS_LABELS,
          toneMap: { pending: 'info', unknown: 'warning', completed: 'neutral', cancelled: 'neutral', failed: 'danger' },
        },
        // Wall-clock time in the plugin's timezone, as the chat shows it and the edit form reads it.
        { key: 'when', label: { zh: '触发时间', en: 'Fires at' }, sortable: true },
        {
          key: 'intervalMs',
          label: { zh: '重复', en: 'Repeat' },
          render: (value, _row, ctx) => repeatText(value, ctx.locale === 'en'),
        },
        { key: 'conversation', label: { zh: '推送会话', en: 'Conversation' }, type: 'conversation' },
      ] satisfies readonly DeclarativeColumnSpec<ReminderConsoleItem, ReminderPageData>[],
    },
    {
      id: 'admin-reminders',
      layout: 'table',
      rowKey: 'id',
      title: { zh: '管理员提醒', en: 'Administrator reminders' },
      description: {
        zh: '在 Console「任务」页创建，支持暂停和编辑，请到那里管理。',
        en: 'Created on the Console Tasks page, where they can be paused and edited.',
      },
      collapsible: true,
      defaultCollapsed: true,
      emptyText: { zh: '没有管理员提醒', en: 'No administrator reminders' },
      items: 'adminReminders',
      columns: [
        { key: 'title', label: { zh: '提醒内容', en: 'Reminder' } },
        { key: 'state', label: { zh: '状态', en: 'State' }, type: 'badge', labels: ADMIN_STATE_LABELS },
        { key: 'nextFireAt', label: { zh: '下次触发', en: 'Next' }, type: 'datetime' },
        { key: 'conversation', label: { zh: '推送会话', en: 'Conversation' }, type: 'conversation' },
      ],
    },
  ],
});
