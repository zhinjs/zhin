import { definePage, definePageBlueprint, type DeclarativeColumnSpec } from '@zhin.js/console-contract';
import type { ReminderConsoleItem, ReminderConsoleSnapshot } from '../../src/service.js';

export const meta = definePage({
  title: '持久提醒',
  titleI18n: { en: 'Reminders' },
  icon: 'Bell',
  order: 51,
  requiredPermissions: ['reminder:read'],
  keywords: { 'zh-CN': ['提醒', '闹钟', '待办提醒'], en: ['reminder', 'alarm', 'todo'] },
});

export default definePageBlueprint<ReminderConsoleSnapshot>({
  title: { zh: '持久提醒', en: 'Reminders' },
  description: {
    zh: '当前实例活跃提醒列表与运行配额状态。',
    en: 'Active personal reminders and runtime quota configuration.',
  },
  stats: [
    {
      key: 'activeCount',
      label: { zh: '活跃提醒数', en: 'Active Reminders' },
      value: 'activeCount',
    },
    {
      key: 'timezone',
      label: { zh: '显示时区', en: 'Timezone' },
      value: 'timezone',
    },
    {
      key: 'maxPerUser',
      label: { zh: '单用户上限', en: 'Max Per User' },
      value: 'maxPerUser',
    },
  ],
  actions: [
    {
      name: 'create',
      label: { zh: '新建提醒', en: 'Create Reminder' },
      variant: 'primary',
      successMessage: { zh: '提醒已创建', en: 'Reminder created' },
      fields: [
        {
          key: 'content',
          label: { zh: '提醒内容', en: 'Reminder Content' },
          type: 'text',
          placeholder: '例如：10 分钟后喝水 / e.g. Drink water',
          required: true,
        },
        {
          key: 'minutes',
          label: { zh: '几分钟后触发', en: 'Trigger After (minutes)' },
          type: 'number',
          placeholder: '10',
          defaultValue: '10',
        },
        {
          key: 'targetType',
          label: { zh: '会话类型', en: 'Target Type' },
          type: 'select',
          defaultValue: 'private',
          options: [
            { value: 'private', label: { zh: '私聊 (private)', en: 'Private' } },
            { value: 'group', label: { zh: '群聊 (group)', en: 'Group' } },
          ],
        },
        {
          key: 'targetId',
          label: { zh: '目标会话 ID', en: 'Target Conversation ID' },
          type: 'text',
          placeholder: 'console',
          defaultValue: 'console',
        },
        {
          key: 'adapter',
          label: { zh: '平台适配器', en: 'Adapter' },
          type: 'text',
          placeholder: 'sandbox',
          defaultValue: 'sandbox',
        },
      ],
    },
    {
      name: 'clearCompleted',
      label: { zh: '清理已完成', en: 'Clear Completed' },
      variant: 'secondary',
      confirm: {
        zh: '确定清理所有已完成、失败或已取消的提醒记录？',
        en: 'Clear all completed, failed, or cancelled reminder records?',
      },
      confirmLabel: { zh: '清理', en: 'Clear' },
      successMessage: { zh: '已完成记录已清理', en: 'Completed reminders cleared' },
      result: {
        title: { zh: '清理结果', en: 'Cleanup Result' },
        tone: 'success',
        entries: [
          {
            label: { zh: '已清理条数', en: 'Cleared' },
            value: { $path: 'cleared', fallback: 0 },
          },
        ],
      },
    },
  ],
  sections: [
    {
      id: 'reminders',
      layout: 'table',
      rowKey: 'id',
      title: { zh: '活跃提醒列表', en: 'Active Reminders' },
      emptyText: { zh: '暂无活跃提醒任务', en: 'No active reminders.' },
      items: 'reminders',
      rowActions: [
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
      columns: [
        { key: 'id', label: { zh: '提醒 ID', en: 'ID' }, type: 'code', copyable: true },
        { key: 'text', label: { zh: '提醒内容', en: 'Text' } },
        { key: 'nextFireAt', label: { zh: '下次触发时间', en: 'Next Fire At' }, type: 'datetime', sortable: true },
        { key: 'intervalMs', label: { zh: '间隔 (ms)', en: 'Interval (ms)' }, type: 'number', align: 'right' },
        {
          key: 'status',
          label: { zh: '状态', en: 'Status' },
          type: 'badge',
          toneMap: {
            active: 'success',
            pending: 'success',
            paused: 'warning',
            unknown: 'warning',
            completed: 'neutral',
            delivered: 'neutral',
            cancelled: 'danger',
            failed: 'danger',
          },
        },
      ] satisfies readonly DeclarativeColumnSpec<ReminderConsoleItem, ReminderConsoleSnapshot>[],
    },
  ],
});
