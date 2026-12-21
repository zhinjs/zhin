// pages/index/index.ts
import { definePage, definePageBlueprint } from '@zhin.js/console-contract';

/** Shape of the plugin's `status` Console RPC answer (see "Page data: plugin RPC"). */
interface MyPluginStatus {
  total: number;
  active: number;
  items: { id: string; title: string; createdAt: number }[];
}

export const meta = definePage({
  title: '我的插件',
  titleI18n: { en: 'My Plugin' },
  icon: 'Box',
  order: 10,
});

export default definePageBlueprint<MyPluginStatus>({
  title: { zh: '我的插件', en: 'My Plugin' },
  description: { zh: '插件运行概览与快捷操作', en: 'Plugin runtime overview and quick actions' },
  // Status RPC the page polls; `'status'` is the default and can be omitted.
  statusMethod: 'status',
  // Stat cards: `value` is a key of the status payload.
  stats: [
    { key: 'total', label: { zh: '总记录数', en: 'Total Records' }, value: 'total', tone: 'info' },
    { key: 'active', label: { zh: '今日活跃', en: 'Active Today' }, value: 'active', tone: 'success' },
  ],
  // Buttons: `name` is the plugin RPC action called on click.
  actions: [
    {
      name: 'refresh-cache',
      label: { zh: '刷新缓存', en: 'Refresh Cache' },
      variant: 'primary',
      successMessage: { zh: '缓存已刷新', en: 'Cache refreshed' },
    },
  ],
  // Table: `items` names the array in the status payload.
  sections: [
    {
      id: 'recent',
      layout: 'table',
      title: { zh: '最近记录', en: 'Recent Items' },
      items: 'items',
      rowKey: 'id',
      emptyText: { zh: '暂无记录', en: 'No records yet' },
      columns: [
        { key: 'id', label: 'ID', type: 'code' },
        { key: 'title', label: { zh: '标题', en: 'Title' } },
        { key: 'createdAt', label: { zh: '时间', en: 'Time' }, type: 'datetime' },
      ],
    },
  ],
});
