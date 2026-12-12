import { definePage, definePageBlueprint, type DeclarativeColumnSpec } from '@zhin.js/console-contract';
import type { ShortUrlConsoleStatus, ShortUrlRecord } from '../../plugin.js';

export const meta = definePage({
  title: '短链服务',
  titleI18n: { en: 'Short URL' },
  icon: 'Link',
  order: 59,
  requiredPermissions: ['short-url:read'],
  keywords: { 'zh-CN': ['短链接', '短网址', '缩短链接', '链接还原'], en: ['url shortener', 'short link', 'expand link'] },
});

export default definePageBlueprint<ShortUrlConsoleStatus>({
  title: { zh: '短链服务', en: 'Short URL' },
  description: {
    zh: '通过 is.gd 创建短链接、还原短链接真实地址，并查看本次运行期间创建的记录',
    en: 'Create short links via is.gd, expand short URLs safely, and review links created in this session',
  },
  stats: [
    {
      key: 'totalCount',
      label: { zh: '短链数量', en: 'Total Links' },
      value: 'totalCount',
    },
  ],
  actions: [
    {
      name: 'create',
      label: { zh: '创建短链', en: 'Create Short URL' },
      variant: 'primary',
      modal: true,
      display: 'dialog',
      successMessage: { zh: '短链接已创建', en: 'Short URL created' },
      fields: [
        {
          key: 'url',
          label: { zh: '原始链接 URL', en: 'Target URL' },
          type: 'text',
          placeholder: 'https://example.com/very/long/path',
          required: true,
        },
      ],
      result: {
        title: { zh: '创建结果', en: 'Created Short URL' },
        tone: 'success',
        entries: [
          { label: { zh: '短链接', en: 'Short URL' }, value: 'shortUrl' },
          { label: { zh: '短码', en: 'Code' }, value: 'code' },
        ],
      },
    },
    {
      name: 'expand',
      label: { zh: '还原短链', en: 'Expand Short URL' },
      variant: 'secondary',
      modal: true,
      display: 'dialog',
      successMessage: { zh: '短链接已还原', en: 'Short URL expanded' },
      fields: [
        {
          key: 'url',
          label: { zh: '短链接 URL', en: 'Short URL' },
          type: 'text',
          placeholder: 'https://is.gd/xxxxxx',
          required: true,
        },
      ],
      result: {
        title: { zh: '还原结果', en: 'Expanded URL' },
        tone: 'success',
        entries: [
          { label: { zh: '输入链接', en: 'Input URL' }, value: 'url' },
          { label: { zh: '目标地址', en: 'Target URL' }, value: 'resolvedUrl' },
        ],
      },
    },
  ],
  sections: [
    {
      id: 'items',
      layout: 'table',
      rowKey: 'code',
      title: { zh: '近期短链记录', en: 'Recent Short Links' },
      emptyText: { zh: '暂无短链记录', en: 'No short link records yet' },
      items: 'items',
      rowActions: [
        {
          name: 'remove',
          label: { zh: '删除', en: 'Delete' },
          idParamKey: 'code',
          variant: 'danger',
          confirm: { zh: '确定删除此短链？', en: 'Delete this short URL?' },
          confirmLabel: { zh: '删除', en: 'Delete' },
          successMessage: { zh: '短链已删除', en: 'Short URL deleted' },
        },
      ],
      columns: [
        { key: 'code', label: { zh: '短码', en: 'Code' }, type: 'code', copyable: true },
        { key: 'shortUrl', label: { zh: '短链接', en: 'Short URL' }, type: 'link', copyable: true },
        { key: 'url', label: { zh: '原始链接', en: 'URL' }, type: 'link' },
        { key: 'createdAt', label: { zh: '创建时间', en: 'Created At' }, type: 'datetime', sortable: true },
      ] satisfies readonly DeclarativeColumnSpec<ShortUrlRecord, ShortUrlConsoleStatus>[],
    },
  ],
});
