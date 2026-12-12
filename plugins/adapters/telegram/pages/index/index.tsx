import React from 'react';
import { definePage } from '@zhin.js/console-contract';
import TelegramWorkbench, { type TelegramWorkbenchProps } from './TelegramWorkbench.js';

export const meta = definePage({
  title: 'Telegram 机器人',
  titleI18n: { en: 'Telegram Bot' },
  icon: 'Send',
  order: 74,
  requiredPermissions: ['telegram:read'],
  keywords: {
    'zh-CN': ['电报', 'TG', 'BotFather', '长轮询', 'Webhook'],
    en: ['tg', 'botfather', 'polling', 'webhook', 'bot-api'],
  },
});

export type { TelegramWorkbenchProps };

export default function TelegramWorkbenchPage(props: TelegramWorkbenchProps = {}) {
  return <TelegramWorkbench {...props} />;
}
