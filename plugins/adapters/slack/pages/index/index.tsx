import React from 'react';
import { definePage } from '@zhin.js/console-contract';
import { SlackWorkbench, type SlackWorkbenchProps } from './SlackWorkbench.js';

export const meta = definePage({
  title: 'Slack 应用',
  titleI18n: { en: 'Slack App' },
  icon: 'Hash',
  order: 73,
  requiredPermissions: ['slack:read'],
  keywords: {
    'zh-CN': ['工作区', 'Socket Mode', 'Events API', 'Block Kit'],
    en: ['workspace', 'socket-mode', 'events-api', 'block-kit'],
  },
});

export type { SlackWorkbenchProps };

export default function SlackWorkbenchPage(props: SlackWorkbenchProps = {}) {
  return <SlackWorkbench {...props} />;
}
