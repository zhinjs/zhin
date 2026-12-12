import { definePage } from '@zhin.js/console-contract';
import { WecomWorkbench } from './WecomWorkbench.js';
import type { WecomWorkbenchProps } from './workbench-model.js';

export const meta = definePage({
  title: '企业微信',
  titleI18n: { en: 'WeCom' },
  icon: 'Building',
  order: 76,
  requiredPermissions: ['wecom:read'],
  keywords: {
    'zh-CN': ['企微', '企业微信机器人', '自建应用'],
    en: ['wechat work', 'enterprise wechat', 'corp bot'],
  },
});

export default function WecomWorkbenchPage(props: WecomWorkbenchProps = {}) {
  return <WecomWorkbench {...props} />;
}
