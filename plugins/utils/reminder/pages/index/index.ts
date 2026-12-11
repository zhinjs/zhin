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
    zh: '查看全部状态的个人提醒任务（待触发、已完成、失败、已取消）与运行配额状态。',
    en: 'Personal reminders across all states (pending, completed, failed, cancelled) and runtime quotas.',
  },
  stats: [
    {
      key: 'activeCount',
      label: { zh: '待触发提醒', en: 'Pending Reminders' },
      value: 'activeCount',
    },
    {
      key: 'totalCount',
      label: { zh: '全部任务数', en: 'Total Tasks' },
      value: 'totalCount',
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
      modal: true,
      display: 'dialog',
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
      title: { zh: '提醒任务列表', en: 'Reminders' },
      emptyText: { zh: '暂无提醒任务', en: 'No reminders.' },
      items: 'reminders',
      rowActions: [
        {
          name: 'cancel',
          label: { zh: '取消', en: 'Cancel' },
          idParamKey: 'id',
          variant: 'secondary',
          confirm: { zh: '确定取消这条提醒？', en: 'Cancel this reminder?' },
          confirmLabel: { zh: '取消提醒', en: 'Cancel Reminder' },
          disabled: (row) => row.status !== 'pending' && row.status !== 'unknown',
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
      columns: [
        { key: 'text', label: { zh: '提醒内容', en: 'Text' } },
        { key: 'conversation', label: { zh: '目标会话', en: 'Conversation' }, type: 'conversation' },
        { key: 'nextFireAt', label: { zh: '触发时间', en: 'Fire At' }, type: 'datetime', sortable: true },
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
            cancelled: 'warning',
            failed: 'danger',
          },
        },
        { key: 'id', label: { zh: '提醒 ID', en: 'ID' }, type: 'code', copyable: true },
      ] satisfies readonly DeclarativeColumnSpec<ReminderConsoleItem, ReminderConsoleSnapshot>[],
    },
  ],
});
