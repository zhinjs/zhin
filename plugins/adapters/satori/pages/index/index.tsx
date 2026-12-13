import { definePage } from '@zhin.js/console-contract';
import { SatoriWorkbench } from './SatoriWorkbench.js';
import type { SatoriWorkbenchProps } from './types.js';

export const meta = definePage({
  title: 'Satori',
  titleI18n: { en: 'Satori' },
  icon: 'Sparkles',
  order: 72,
  requiredPermissions: ['satori:read'],
  keywords: {
    'zh-CN': ['跨平台', 'Chronocat', 'Koishi', 'WebSocket', 'Webhook', '多平台', '事件推送'],
    en: ['cross-platform', 'chronocat', 'koishi', 'websocket', 'webhook', 'multi-platform', 'token-auth'],
  },
});

export { SatoriWorkbench };
export type { SatoriWorkbenchProps };

export default function SatoriConsolePage(props: SatoriWorkbenchProps = {}) {
  return <SatoriWorkbench {...props} />;
}
