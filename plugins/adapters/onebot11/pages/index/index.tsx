import { definePage } from '@zhin.js/console-contract';
import Onebot11Workbench from './Onebot11Workbench.js';
import type { Onebot11WorkbenchProps } from './types.js';

export const meta = definePage({
  title: 'OneBot 11',
  titleI18n: { en: 'OneBot 11' },
  icon: 'Bot',
  order: 70,
  requiredPermissions: ['onebot11:read'],
  keywords: {
    'zh-CN': ['OneBot v11', 'QQ', 'go-cqhttp'],
    en: ['onebot v11', 'qq', 'cqhttp'],
  },
});

export type { Onebot11WorkbenchProps } from './types.js';

/**
 * OneBot 11 Console Workbench (`pages/index/index.tsx` → `/onebot11`).
 */
export default function Onebot11ConsolePage(props: Onebot11WorkbenchProps = {}) {
  return <Onebot11Workbench {...props} />;
}
