import { definePage, createDeclarativePage, type DeclarativeColumnSpec } from '@zhin.js/console-contract';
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
    zh: '群签到积分排行榜、群活跃消息统计与关键词问答规则管理',
    en: 'Group check-in leaderboard, message activity stats, and keyword Q&A rules management',
  },
  stats: [
    {
      key: 'checkinCount',
      label: { zh: '签到记录数', en: 'Check-in Records' },
      value: 'checkinCount',
    },
    {
      // Same scopes as `teach-list` and `keyword-list`, shown separately and summed.
      key: 'qaCount',
      label: { zh: '问答 + 关键词', en: 'Q&A + keywords' },
      value: 'qaCount',
      hint: {
        $format: { zh: '问答 {0} 条 · 关键词 {1} 条', en: '{0} Q&A · {1} keywords' },
        args: ['teachCount', 'keywordCount'],
      },
    },
    {
      key: 'dailyStatsCount',
      label: { zh: '群活跃记录', en: 'Activity Records' },
      value: 'dailyStatsCount',
      hint: {
        $format: { zh: '累计发言 {0} 条', en: '{0} messages' },
        args: ['totalMessages'],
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
            { value: 'teach', label: { zh: '群问答 (teach)', en: 'Q&A (teach)' } },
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
            zh: '选择要应用该规则的群聊；找不到时用「手动填写（高级）」输入群号',
            en: 'Choose the group conversation for this rule, or enter the group ID manually',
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
      emptyText: { zh: '暂无签到记录', en: 'No check-in records yet' },
      items: 'topCheckins',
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
      rowKey: 'keyword',
      description: {
        zh: '「问答」来自 teach 命令或新增问答，「关键词」来自 keyword-add；最多列出 50 条',
        en: '“Q&A” comes from teach, “keyword” from keyword-add; up to 50 rows',
      },
      emptyText: { zh: '暂无问答或关键词', en: 'No Q&A or keyword replies yet' },
      items: 'keywords',
      rowActions: [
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
      emptyText: { zh: '暂无群活跃统计记录', en: 'No group activity stats yet' },
      items: 'dailyStats',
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
