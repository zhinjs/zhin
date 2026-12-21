import { Schema } from 'zhin.js';
import { defineAgentTool } from '@zhin.js/tool';
import { acpPoolToken } from '../../src/runtime.js';

const ACP_KEYWORDS = ['acp', 'close', 'kill', 'coding', '协作者', '关闭'] as const;

export default defineAgentTool({
  description: '关闭指定 ACP 编程协作者会话并终止其子进程（传 "all" 可关闭当前会话全部协作者会话），释放内存与并发名额。',
  inputSchema: Schema.object({
    sessionId: Schema.string().description('可选：会话 ID、短编号（如 #1）或 "all"；省略则关闭当前会话最近绑定的协作者会话'),
  }),
  permissions: ['owner@global'],
  keywords: ACP_KEYWORDS,
  requiresApproval: 'human',
  async execute({ sessionId }, context) {
    if (context.policy.unattended) {
      return { error: 'ACP 协作者工具不允许在无人值守/定时回合中执行。' };
    }
    const pool = context.use(acpPoolToken);
    const closed = await pool.close(sessionId, context.sessionKey);
    if (closed.length === 0) {
      return { error: sessionId ? `未找到可关闭的 ACP 会话：${sessionId}` : '当前会话没有活跃的 ACP 协作者会话。' };
    }
    return {
      ok: true,
      closedCount: closed.length,
      closed: closed.map((session) => ({
        ref: `#${session.ref}`,
        sessionId: session.sessionId,
        agent: session.agentId,
        cwd: session.cwd,
      })),
    };
  },
});
