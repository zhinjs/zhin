import { definePage } from '@zhin.js/console-contract';
import {
  DouyinLiveWorkbench,
  type DouyinLiveWorkbenchProps,
} from './DouyinLiveWorkbench.js';

export const meta = definePage({
  title: '抖音直播弹幕',
  titleI18n: { en: 'Douyin Live' },
  icon: 'Tv',
  order: 79,
  requiredPermissions: ['douyin-live:read'],
  keywords: {
    'zh-CN': ['抖音直播', 'web_rid', '弹幕', '直播间', '签名服务'],
    en: ['douyin', 'live stream', 'danmaku', 'web_rid'],
  },
  fullWidth: true,
});

export type DouyinLiveWorkbenchPageProps = DouyinLiveWorkbenchProps;

export default function DouyinLiveWorkbenchPage(props: DouyinLiveWorkbenchPageProps) {
  return <DouyinLiveWorkbench {...props} />;
}
