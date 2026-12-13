import React from 'react';
import { definePage } from '@zhin.js/console-contract';
import { LineWorkbench, type LineWorkbenchProps } from './LineWorkbench.js';

export const meta = definePage({
  title: 'LINE',
  titleI18n: { en: 'LINE' },
  icon: 'MessageCircle',
  order: 67,
  requiredPermissions: ['line:read'],
  keywords: {
    'zh-CN': ['Messaging API', 'Webhook', '频道接入', '连我'],
    en: ['messaging api', 'webhook', 'channel', 'bot'],
  },
});

export type { LineWorkbenchProps };

export default function LineWorkbenchPage(props: LineWorkbenchProps = {}) {
  return <LineWorkbench {...props} />;
}
