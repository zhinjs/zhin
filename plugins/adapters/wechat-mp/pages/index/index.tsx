import { definePage } from '@zhin.js/console-contract';
import { WechatMpWorkbench, type WechatMpWorkbenchProps } from './WechatMpWorkbench.js';

export const meta = definePage({
  title: '微信公众号',
  titleI18n: { en: 'WeChat MP' },
  icon: 'MessageSquare',
  order: 75,
  requiredPermissions: ['wechat-mp:read'],
  keywords: {
    'zh-CN': ['公众号', '微信', '订阅号', '服务号', 'Webhook', 'EncodingAESKey'],
    en: ['wechat', 'official account', 'webhook', 'aes'],
  },
  fullWidth: true,
});

export type WechatMpWorkbenchPageProps = WechatMpWorkbenchProps;

export default function WechatMpWorkbenchPage(props: WechatMpWorkbenchPageProps = {}) {
  return <WechatMpWorkbench {...props} />;
}
