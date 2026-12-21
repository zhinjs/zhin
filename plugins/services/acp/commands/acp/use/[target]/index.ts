import { defineCommand } from 'zhin.js/command';
import {
  acpPoolToken,
  commandConversationKey,
  formatSessionLine,
} from '../../../../src/runtime.js';

export default defineCommand({
  description: '切换当前会话默认绑定的 ACP 协作者、目录或活跃会话（如 acp use codex zhin 或 acp use #1）',
  descriptionI18n: { en: 'Bind this conversation to an ACP collaborator, workspace directory, or active session' },
  permit: ['owner@global'],
  params: {
    target: {
      type: 'string',
      description: '协作者 ID（如 claude、codex）或活跃会话短编号（如 #1）',
    },
    cwd: {
      type: 'string',
      optional: true,
      description: '可选：工作目录绝对路径或 allowedRoots 下的子目录短名',
    },
  },
  async execute({ params, input, use }) {
    const pool = use(acpPoolToken);
    const conversationKey = commandConversationKey(input?.conversation);
    const target = String(params.target ?? '').trim();
    const cwd = typeof params.cwd === 'string' && params.cwd.trim() ? params.cwd.trim() : undefined;

    try {
      const { binding, session } = await pool.bindConversation(conversationKey, target, cwd);
      const lines = [`已切换当前会话默认协作者：${binding.agentId} @ ${binding.cwd}`];
      if (session) {
        lines.push(`已绑定活跃会话：${formatSessionLine(session)}`);
      }
      return lines.join('\n');
    } catch (error) {
      return `切换失败：${error instanceof Error ? error.message : String(error)}`;
    }
  },
});
