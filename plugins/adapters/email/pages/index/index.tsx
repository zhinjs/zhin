import React from 'react';
import { definePage } from '@zhin.js/console-contract';
import { EmailWorkbench, type EmailWorkbenchProps } from './EmailWorkbench.js';

export const meta = definePage({
  title: 'Email',
  titleI18n: { en: 'Email' },
  icon: 'Mail',
  order: 79,
  requiredPermissions: ['email:read'],
  keywords: {
    'zh-CN': ['邮件', '邮箱', 'SMTP', 'IMAP', '收发信'],
    en: ['mail', 'smtp', 'imap', 'mailbox'],
  },
});

export type { EmailWorkbenchProps };

export default function EmailWorkbenchPage(props: EmailWorkbenchProps = {}) {
  return <EmailWorkbench {...props} />;
}
