import React from 'react';
import { definePage } from '@zhin.js/console-contract';
import KookWorkbench, { type KookWorkbenchProps } from './KookWorkbench.js';

export const meta = definePage({
  title: 'KOOK',
  titleI18n: { en: 'KOOK' },
  icon: 'Gamepad2',
  order: 65,
  requiredPermissions: ['kook:read'],
  keywords: { 'zh-CN': ['开黑啦', '适配器', '连接', 'Webhook'], en: ['kaiheila', 'adapter', 'connection', 'webhook'] },
});

/**
 * KOOK 适配器定制 Console 工作台（`pages/index/index.tsx` → `/kook`）。
 */
export default function KookConsolePage(props: KookWorkbenchProps = {}) {
  return <KookWorkbench {...props} />;
}
