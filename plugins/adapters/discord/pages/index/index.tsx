import React from 'react';
import { definePage } from '@zhin.js/console-contract';
import DiscordWorkbench, { type DiscordWorkbenchProps } from './DiscordWorkbench.js';

export const meta = definePage({
  title: 'Discord',
  titleI18n: { en: 'Discord' },
  icon: 'MessageCircle',
  order: 62,
  requiredPermissions: ['discord:read'],
  keywords: { 'zh-CN': ['适配器', '连接', '频道'], en: ['adapter', 'connection', 'guild'] },
});

export type { DiscordWorkbenchProps };

/**
 * Discord 适配器定制 Console 工作台（`pages/index/index.tsx` → `/discord`）。
 */
export default function DiscordConsolePage(props: DiscordWorkbenchProps = {}) {
  return <DiscordWorkbench {...props} />;
}
