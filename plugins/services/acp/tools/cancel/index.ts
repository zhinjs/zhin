import { Schema } from 'zhin.js';
import { defineAgentTool } from '@zhin.js/tool';
import { acpPoolToken } from '../../src/runtime.js';

const ACP_KEYWORDS = ['acp', 'cancel', 'stop', 'coding', '协作者', '取消', '中断'] as const;

export default defineAgentTool({
  description: '中断指定（或当前会话默认）ACP 编程协作者正在执行的回合（发送 session/cancel），保留会话上下文以便后续继续。',
  inputSchema: Schema.object({
    sessionId: Schema.string().description('可选：会话 ID 或短编号（如 #1）；省略则取消当前会话最近绑定的协作者回合'),
  }),
  permissions: ['owner@global'],
  keywords: ACP_KEYWORDS,
  requiresApproval: 'human',
  async execute({ sessionId }, context) {
    if (context.policy.unattended) {
      return { error: 'ACP 协作者工具不允许在无人值守/定时回合中执行。' };
    }
    const pool = context.use(acpPoolToken);
    const cancelled = pool.cancel(sessionId, context.sessionKey);
    if (!cancelled) {
      return { error: sessionId ? `未找到活跃 ACP 会话：${sessionId}` : '当前会话没有活跃的 ACP 协作者会话。' };
    }
    return {
      ok: true,
      ref: `#${cancelled.ref}`,
      sessionId: cancelled.sessionId,
      agent: cancelled.agentId,
      cwd: cancelled.cwd,
    };
  },
});
