import { definePage } from '@zhin.js/console-contract';
import { DingtalkWorkbench } from './DingtalkWorkbench.js';
import type { DingtalkWorkbenchProps } from './types.js';

export const meta = definePage({
  title: '钉钉机器人',
  titleI18n: { en: 'DingTalk Bot' },
  icon: 'Building2',
  order: 61,
  requiredPermissions: ['dingtalk:read'],
  keywords: {
    'zh-CN': ['钉钉', '企业机器人', 'Stream', 'Webhook'],
    en: ['dingtalk', 'enterprise', 'stream', 'webhook'],
  },
});

export default function DingtalkWorkbenchPage(props: DingtalkWorkbenchProps = {}) {
  return <DingtalkWorkbench {...props} />;
}
