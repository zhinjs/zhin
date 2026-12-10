import { definePage, definePageBlueprint, type DeclarativeColumnSpec } from '@zhin.js/console-contract';
import type { QrCodeConsoleStatus, QrCodeHistoryItem } from '../../plugin.js';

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
    zh: '在线生成二维码并查看近期生成记录',
    en: 'Generate QR codes online and view recent generation history',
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
          placeholder: '280',
          hint: { zh: '支持范围 64–1024 px', en: '64–1024 px' },
          defaultValue: '280',
        },
      ],
      result: {
        title: { zh: '生成结果', en: 'Generated QR Code' },
        tone: 'success',
        entries: [
          { label: { zh: '内容', en: 'Content' }, value: 'text' },
          { label: { zh: '图片 Data URL', en: 'Image Data URL' }, value: 'dataUrl' },
        ],
      },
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
        { key: 'createdAt', label: { zh: '生成时间', en: 'Created At' }, type: 'datetime', sortable: true },
        { key: 'content', label: { zh: '内容', en: 'Content' }, copyable: true },
        { key: 'size', label: { zh: '尺寸', en: 'Size' }, type: 'number', align: 'right' },
      ] satisfies readonly DeclarativeColumnSpec<QrCodeHistoryItem, QrCodeConsoleStatus>[],
    },
  ],
});
