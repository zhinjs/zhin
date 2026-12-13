import { definePage } from '@zhin.js/console-contract';
import { QqWorkbench, type QqWorkbenchProps } from './QqWorkbench.js';

export const meta = definePage({
  title: 'QQ',
  titleI18n: { en: 'QQ' },
  icon: 'MessageSquare',
  order: 60,
  requiredPermissions: ['qq:read'],
  keywords: {
    'zh-CN': ['QQ 官方机器人', 'QQ 开放平台', '扫码绑定', '频道群聊'],
    en: ['qq official bot', 'qq open platform', 'qr binding', 'qq webhook'],
  },
});

export default function QqPage(props: QqWorkbenchProps = {}) {
  return <QqWorkbench {...props} />;
}
