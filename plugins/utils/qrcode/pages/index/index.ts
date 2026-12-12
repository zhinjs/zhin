import { definePage, definePageBlueprint, type DeclarativeColumnSpec } from '@zhin.js/console-contract';
import type { QrCodeConsoleStatus, QrCodeHistoryItem } from '../../plugin.js';
import { QR_DEFAULT_SIZE, QR_HISTORY_LIMIT, QR_MAX_SIZE, QR_MIN_SIZE } from '../../src/constants.js';

export const meta = definePage({
  title: '二维码工具',
  titleI18n: { en: 'QR Code' },
  icon: 'QrCode',
  order: 58,
  requiredPermissions: ['qrcode:read'],
  keywords: { 'zh-CN': ['二维码', '扫码', '生成二维码', '识别二维码'], en: ['qr', 'qrcode', 'scan', 'barcode'] },
});

export default definePageBlueprint<QrCodeConsoleStatus>({
  title: { zh: '二维码工具', en: 'QR Code' },
  description: {
    zh: `在线生成二维码并查看近期生成记录：本次运行期间最近 ${QR_HISTORY_LIMIT} 条，含聊天命令与 Agent 工具生成的（这两类只记来源、尺寸和时间，不显示内容）`,
    en: `Generate QR codes online and view recent generations: the latest ${QR_HISTORY_LIMIT} since start, including chat commands and the Agent tool (those record only source, size and time, never the content)`,
  },
  stats: [
    {
      key: 'recentCount',
      label: { zh: '近期生成数', en: 'Recent Count' },
      value: 'recentCount',
    },
  ],
  actions: [
    {
      name: 'generate',
      label: { zh: '生成二维码', en: 'Generate QR Code' },
      variant: 'primary',
      modal: true,
      display: 'dialog',
      successMessage: { zh: '二维码已生成', en: 'QR code generated' },
      fields: [
        {
          key: 'text',
          label: { zh: '二维码内容', en: 'QR Content' },
          type: 'text',
          placeholder: 'https://zhin.js.org',
          required: true,
        },
        {
          key: 'width',
          label: { zh: '图片尺寸 (px)', en: 'Width (px)' },
          type: 'number',
          placeholder: String(QR_DEFAULT_SIZE),
          hint: { zh: `支持范围 ${QR_MIN_SIZE}–${QR_MAX_SIZE} px`, en: `${QR_MIN_SIZE}–${QR_MAX_SIZE} px` },
          defaultValue: String(QR_DEFAULT_SIZE),
        },
      ],
    },
    {
      name: 'clear-history',
      label: { zh: '清空记录', en: 'Clear History' },
      variant: 'danger',
      confirm: { zh: '确定清空所有二维码生成记录？', en: 'Clear all QR code generation history?' },
      confirmLabel: { zh: '清空', en: 'Clear' },
      successMessage: { zh: '生成记录已清空', en: 'Generation history cleared' },
    },
  ],
  sections: [
    {
      id: 'history',
      layout: 'table',
      rowKey: 'id',
      title: { zh: '最近生成记录', en: 'Recent Generation History' },
      emptyText: { zh: '暂无二维码生成记录', en: 'No QR code generation history' },
      items: 'history',
      columns: [
        // Only Console generations keep their image (chat and Agent ones would reveal their content).
        { key: 'dataUrl', label: { zh: '二维码', en: 'QR Code' }, type: 'image', kind: 'image', sortable: false },
        {
          key: 'source',
          label: { zh: '来源', en: 'Source' },
          render: (value, _row, ctx) => (value === 'command'
            ? (ctx.locale === 'en' ? 'Chat command' : '聊天命令')
            : value === 'agent'
              ? (ctx.locale === 'en' ? 'Agent tool' : 'Agent 工具')
              : 'Console'),
        },
        {
          key: 'content',
          label: { zh: '内容', en: 'Content' },
          copyable: true,
          // Chat and Agent generations never record their content (any conversation could have made them).
          render: (value, row, ctx) => (row.source === 'console'
            ? String(value ?? '')
            : (ctx.locale === 'en' ? 'Generated in chat (content not shown)' : '聊天中生成（内容不显示）')),
        },
        { key: 'size', label: { zh: '尺寸', en: 'Size' }, type: 'number', align: 'right' },
        { key: 'createdAt', label: { zh: '生成时间', en: 'Created At' }, type: 'datetime', sortable: true },
      ] satisfies readonly DeclarativeColumnSpec<QrCodeHistoryItem, QrCodeConsoleStatus>[],
    },
  ],
});
