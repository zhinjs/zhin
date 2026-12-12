import { definePage } from '@zhin.js/console-contract';
import { LarkWorkbench } from './LarkWorkbench.js';
import type { LarkWorkbenchProps } from './workbench-model.js';

export const meta = definePage({
  title: 'Lark',
  titleI18n: { en: 'Lark' },
  icon: 'Bird',
  order: 66,
  requiredPermissions: ['lark:read'],
  keywords: {
    'zh-CN': ['飞书', '飞书机器人', '事件订阅'],
    en: ['feishu', 'long connection', 'webhook'],
  },
});

export default function LarkWorkbenchPage(props: LarkWorkbenchProps = {}) {
  return <LarkWorkbench {...props} />;
}
