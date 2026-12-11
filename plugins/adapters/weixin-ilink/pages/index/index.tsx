import { definePage } from '@zhin.js/console-contract';
import { WeixinIlinkWorkbench } from './WeixinIlinkWorkbench.js';

export const meta = definePage({
  title: '微信 iLink',
  titleI18n: { en: 'Weixin iLink' },
  icon: 'MessageCircle',
  order: 65,
  requiredPermissions: ['weixin-ilink:read'],
  keywords: {
    'zh-CN': ['个人微信', 'iLink', 'ClawBot', '扫码登录'],
    en: ['wechat', 'ilink', 'clawbot', 'personal wechat'],
  },
});

export default function WeixinIlinkPage() {
  return <WeixinIlinkWorkbench />;
}
