import { defineCommand } from 'zhin.js/command';
import {
  acpPoolToken,
  commandConversationKey,
} from '../../../../src/runtime.js';

export default defineCommand({
  description: '中断指定（或当前会话默认）ACP 协作者正在运行的回合',
  descriptionI18n: { en: 'Cancel the running turn of an ACP collaborator session' },
  permit: ['owner@global'],
  params: {
    id: {
      type: 'string',
      optional: true,
      description: '可选：会话短编号（如 #1）或完整 sessionId；省略则取消当前会话',
    },
  },
  async execute({ params, input, use }) {
    const pool = use(acpPoolToken);
    const refOrId = typeof params.id === 'string' && params.id.trim() ? params.id.trim() : undefined;
    const cancelled = pool.cancel(refOrId, commandConversationKey(input?.conversation));
    if (!cancelled) {
      return refOrId ? `未找到活跃会话：${refOrId}` : '当前会话没有活跃的 ACP 协作者会话。';
    }
    return `已发送中断指令：#${cancelled.ref} (${cancelled.agentId} @ ${cancelled.cwd})`;
  },
});
