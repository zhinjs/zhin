import { defineCommand } from 'zhin.js/command';
import {
  acpPoolToken,
  commandConversationKey,
  formatAcpStatus,
} from '../../../src/runtime.js';

export default defineCommand({
  description: '列出已配置的 ACP 协作者与当前活跃会话',
  descriptionI18n: { en: 'List configured ACP collaborators and active sessions' },
  permit: ['owner@global'],
  async execute({ input, use }) {
    const pool = use(acpPoolToken);
    return formatAcpStatus(pool, commandConversationKey(input?.conversation));
  },
});
