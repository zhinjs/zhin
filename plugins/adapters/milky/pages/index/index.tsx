import { definePage } from '@zhin.js/console-contract';
import { MilkyWorkbench } from './MilkyWorkbench.js';
import type { MilkyWorkbenchProps } from './types.js';

export const meta = definePage({
  title: 'Milky',
  titleI18n: { en: 'Milky' },
  icon: 'Milk',
  order: 68,
  requiredPermissions: ['milky:read'],
  keywords: {
    'zh-CN': ['QQ 协议', 'WebSocket', 'SSE', 'Webhook', '反向 WS', '消息接入', '事件流'],
    en: ['qq-protocol', 'websocket', 'sse', 'webhook', 'reverse-ws', 'access-token', 'sse-stream'],
  },
});

export { MilkyWorkbench };
export type { MilkyWorkbenchProps };

export default function MilkyConsolePage(props: MilkyWorkbenchProps = {}) {
  return <MilkyWorkbench {...props} />;
}
