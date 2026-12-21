import { defineCommand } from 'zhin.js/command';
import {
  acpPoolToken,
  commandConversationKey,
} from '../../../../src/runtime.js';

export default defineCommand({
  description: '彻底关闭指定（或当前会话 / all）ACP 协作者会话并终止子进程',
  descriptionI18n: { en: 'Terminate an ACP collaborator session (or all sessions) and its subprocess' },
  permit: ['owner@global'],
  params: {
    id: {
      type: 'string',
      optional: true,
      description: '可选：会话短编号（如 #1）、完整 sessionId 或 all；省略则关闭当前会话',
    },
  },
  async execute({ params, input, use }) {
    const pool = use(acpPoolToken);
    const refOrId = typeof params.id === 'string' && params.id.trim() ? params.id.trim() : undefined;
    const closed = await pool.close(refOrId, commandConversationKey(input?.conversation));
    if (closed.length === 0) {
      return refOrId ? `未找到可关闭的会话：${refOrId}` : '当前会话没有活跃的 ACP 协作者会话。';
    }
    if (closed.length === 1) {
      const s = closed[0];
      return `已关闭协作者会话：#${s.ref} (${s.agentId} @ ${s.cwd})`;
    }
    return `已关闭全部 ${closed.length} 个协作者会话。`;
  },
});
