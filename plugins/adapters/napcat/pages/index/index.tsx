import { definePage } from '@zhin.js/console-contract';
import NapcatWorkbench from './NapcatWorkbench.js';
import type { NapcatWorkbenchProps } from './types.js';

export const meta = definePage({
  title: 'NapCat',
  titleI18n: { en: 'NapCat' },
  icon: 'Cat',
  order: 69,
  requiredPermissions: ['napcat:read'],
  keywords: {
    'zh-CN': ['QQ', 'NapCatQQ', 'OneBot'],
    en: ['qq', 'napcatqq', 'onebot'],
  },
});

export type { NapcatWorkbenchProps } from './types.js';

/**
 * NapCat Console Workbench (`pages/index/index.tsx` → `/napcat`).
 */
export default function NapcatConsolePage(props: NapcatWorkbenchProps = {}) {
  return <NapcatWorkbench {...props} />;
}
