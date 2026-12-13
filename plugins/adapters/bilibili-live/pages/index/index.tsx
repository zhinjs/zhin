import { definePage } from '@zhin.js/console-contract';
import { BilibiliLiveWorkbench, type BilibiliLiveWorkbenchProps } from './BilibiliLiveWorkbench.js';

export const meta = definePage({
  title: 'Bilibili 直播弹幕',
  titleI18n: { en: 'Bilibili Live' },
  icon: 'Radio',
  order: 78,
  requiredPermissions: ['bilibili-live:read'],
  keywords: {
    'zh-CN': ['B站直播', '哔哩哔哩', '弹幕', '直播间', 'SESSDATA'],
    en: ['bilibili', 'live stream', 'danmaku', 'room'],
  },
  fullWidth: true,
});

export type BilibiliLiveWorkbenchPageProps = BilibiliLiveWorkbenchProps;

export default function BilibiliLiveWorkbenchPage(props: BilibiliLiveWorkbenchPageProps = {}) {
  return <BilibiliLiveWorkbench {...props} />;
}
