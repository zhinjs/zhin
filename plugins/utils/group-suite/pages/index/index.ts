import { definePage, createDeclarativePage, type DeclarativeColumnSpec } from '@zhin.js/console/plugin';
import type {
  GroupSuiteCheckinLeaderboardRow,
  GroupSuiteConsoleStatus,
  GroupSuiteDailyStatRow,
  GroupSuiteKeywordRow,
} from '../../src/console.js';

export const meta = definePage({
  title: '群管套件',
  titleI18n: { en: 'Group Suite' },
  icon: 'Users',
  order: 54,
  requiredPermissions: ['group-suite:read'],
  keywords: { 'zh-CN': ['群管', '签到', '积分', '群问答', '入群欢迎', '词库'], en: ['group admin', 'check-in', 'points', 'welcome', 'q&a'] },
});

export default createDeclarativePage<GroupSuiteConsoleStatus>({
  title: { zh: '群管套件', en: 'Group Suite' },
  description: {
    zh: '签到排行、群活跃统计与问答词库',
    en: 'Check-in rankings, activity stats, and Q&A keywords',
  },
  stats: [
    {
      key: 'checkinCount',
      label: { zh: '签到成员', en: 'Members checked in' },
      value: 'checkinCount',
      hint: { zh: '每个群分别计算', en: 'Counted per group' },
    },
    {
      // Same scopes as `teach-list` and `keyword-list`, shown separately and summed.
      key: 'qaCount',
      label: { zh: '问答与关键词', en: 'Q&A and keywords' },
      value: 'qaCount',
      hint: {
        $format: { zh: '问答 {0} 条 · 关键词 {1} 条', en: '{0} Q&A · {1} keywords' },
        args: ['teachCount', 'keywordCount'],
      },
    },
    {
      key: 'totalMessages',
      label: { zh: '统计到的发言', en: 'Messages counted' },
      value: 'totalMessages',
      hint: {
        $format: { zh: '{0} 条按成员、按天的记录', en: '{0} per-member daily records' },
        args: ['dailyStatsCount'],
      },
    },
  ],
  actions: [
    {
      name: 'add-rule',
      label: { zh: '新增问答 / 关键词', en: 'Add Q&A / Keyword' },
      variant: 'primary',
      modal: true,
      display: 'dialog',
      successMessage: { zh: '规则已保存', en: 'Rule saved' },
      fields: [
        {
          key: 'kind',
          label: { zh: '规则类型', en: 'Rule Type' },
          type: 'segmented',
          defaultValue: 'teach',
          options: [
            { value: 'teach', label: { zh: '群问答', en: 'Q&A' } },
            { value: 'keyword', label: { zh: '关键词回复', en: 'Keyword Reply' } },
          ],
        },
        {
          key: 'conversation',
          label: { zh: '目标群聊', en: 'Target Group' },
          type: 'conversation',
          conversationKinds: ['group'],
          required: true,
          hint: {
            zh: '选择目标群聊，或手动填写群号',
            en: 'Select a group or enter its ID manually',
          },
        },
        {
          key: 'keyword',
          label: { zh: '问题 / 关键词', en: 'Question / Keyword' },
          type: 'text',
          placeholder: '例如：签到规则 / 帮助',
          required: true,
        },
        {
          key: 'reply',
          label: { zh: '回复内容', en: 'Reply Content' },
          type: 'textarea',
          rows: 3,
          placeholder: '触发时机器人回复的文本内容',
          required: true,
        },
      ],
    },
  ],
  sections: [
    {
      id: 'topCheckins',
      tab: { zh: '签到排行', en: 'Check-in Ranking' },
      title: { zh: '签到排行榜', en: 'Check-in Leaderboard' },
      layout: 'table',
      emptyText: { zh: '还没有人签到', en: 'Nobody has checked in yet' },
      emptyDescription: { zh: '群成员在群里发送「签到」即可。', en: 'Members send "checkin do" in the group.' },
      items: 'topCheckins',
      totalKey: 'checkinCount',
      columns: [
        { key: 'user', label: { zh: '用户', en: 'User' } },
        { key: 'userId', label: { zh: '用户 ID', en: 'User ID' }, type: 'code', copyable: true },
        { key: 'groupId', label: { zh: '会话', en: 'Conversation' }, type: 'conversation' },
        { key: 'points', label: { zh: '积分', en: 'Points' }, type: 'number', align: 'right', sortable: true },
        { key: 'totalDays', label: { zh: '累计天数', en: 'Total Days' }, type: 'number', align: 'right', sortable: true },
        { key: 'streakDays', label: { zh: '连续天数', en: 'Streak Days' }, type: 'number', align: 'right', sortable: true },
        { key: 'lastDate', label: { zh: '最近签到', en: 'Last Date' }, sortable: true },
      ] satisfies readonly DeclarativeColumnSpec<GroupSuiteCheckinLeaderboardRow, GroupSuiteConsoleStatus>[],
    },
    {
      id: 'keywords',
      tab: { zh: '关键词问答', en: 'Keyword Q&A' },
      title: { zh: '问答与关键词回复', en: 'Q&A and Keyword Replies' },
      layout: 'table',
      rowKey: 'id',
      description: {
        zh: '在群里用 teach、keyword-add 命令添加的规则也在这里；问答要整句一致，关键词只要消息里包含',
        en: 'Rules added in groups with teach / keyword-add are here too; Q&A needs the whole message to match, a keyword only needs to appear',
      },
      emptyText: { zh: '还没有问答或关键词', en: 'No Q&A or keyword replies yet' },
      emptyDescription: {
        zh: '问答：有人发出和问题完全一样的话时回答；关键词：消息里出现这个词就回复。',
        en: 'Q&A answers a question when someone asks it; a keyword reply fires when the word appears.',
      },
      emptyAction: 'add-rule',
      items: 'keywords',
      totalKey: 'qaCount',
      rowActions: [
        {
          name: 'update-rule',
          label: { zh: '改回复', en: 'Edit reply' },
          variant: 'ghost',
          fields: [
            { key: 'reply', label: { zh: '回复内容', en: 'Reply' }, type: 'textarea', rows: 3, required: true },
          ],
          params: (row, _rowKey, _data, values) => ({
            kind: row.kind,
            groupId: row.groupId,
            keyword: row.keyword,
            regex: row.id.endsWith('::regex'),
            reply: values.reply,
          }),
          successMessage: { zh: '回复已更新', en: 'Reply updated' },
        },
        {
          name: 'remove-rule',
          label: { zh: '删除', en: 'Delete' },
          variant: 'danger',
          confirm: { zh: '确定删除这条问答/关键词规则？', en: 'Delete this Q&A / keyword rule?' },
          confirmLabel: { zh: '删除', en: 'Delete' },
          params: (row) => ({
            kind: row.kind,
            groupId: row.groupId,
            keyword: row.keyword,
          }),
          successMessage: { zh: '规则已删除', en: 'Rule deleted' },
        },
      ],
      columns: [
        {
          key: 'kind',
          label: { zh: '类型', en: 'Type' },
          render: (value, _row, ctx) => (value === 'teach'
            ? (ctx.locale === 'en' ? 'Q&A' : '问答')
            : (ctx.locale === 'en' ? 'Keyword' : '关键词')),
        },
        { key: 'groupId', label: { zh: '会话', en: 'Conversation' }, type: 'conversation' },
        { key: 'keyword', label: { zh: '问题 / 关键词', en: 'Question / keyword' }, sortable: true },
        { key: 'reply', label: { zh: '回复内容', en: 'Reply' } },
        { key: 'creator', label: { zh: '创建者', en: 'Creator' } },
      ] satisfies readonly DeclarativeColumnSpec<GroupSuiteKeywordRow, GroupSuiteConsoleStatus>[],
    },
    {
      id: 'dailyStats',
      tab: { zh: '群活跃统计', en: 'Group Activity' },
      title: { zh: '群消息活跃统计', en: 'Group Message Activity' },
      layout: 'table',
      rowKey: 'id',
      emptyText: { zh: '还没有发言统计', en: 'No activity counted yet' },
      items: 'dailyStats',
      totalKey: 'dailyStatsCount',
      columns: [
        { key: 'user', label: { zh: '成员', en: 'Member' }, sortable: true },
        { key: 'userId', label: { zh: '用户 ID', en: 'User ID' }, type: 'code', copyable: true },
        { key: 'groupId', label: { zh: '会话', en: 'Conversation' }, type: 'conversation' },
        { key: 'date', label: { zh: '日期', en: 'Date' }, sortable: true },
        { key: 'count', label: { zh: '发言数', en: 'Messages' }, type: 'number', align: 'right', sortable: true },
        { key: 'updatedAt', label: { zh: '更新时间', en: 'Updated At' }, type: 'datetime', sortable: true },
      ] satisfies readonly DeclarativeColumnSpec<GroupSuiteDailyStatRow, GroupSuiteConsoleStatus>[],
    },
  ],
});
