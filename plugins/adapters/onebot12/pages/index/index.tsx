import { definePage } from '@zhin.js/console-contract';
import Onebot12Workbench from './Onebot12Workbench.js';
import type { Onebot12WorkbenchProps } from './types.js';

export const meta = definePage({
  title: 'OneBot 12',
  titleI18n: { en: 'OneBot 12' },
  icon: 'Bot',
  order: 71,
  requiredPermissions: ['onebot12:read'],
  keywords: {
    'zh-CN': ['OneBot v12', '适配器', '连接'],
    en: ['onebot v12', 'adapter', 'connection'],
  },
});

export type { Onebot12WorkbenchProps } from './types.js';

/**
 * OneBot 12 Console Workbench (`pages/index/index.tsx` → `/onebot12`).
 */
export default function Onebot12ConsolePage(props: Onebot12WorkbenchProps = {}) {
  return <Onebot12Workbench {...props} />;
}
