import { Schema } from 'zhin.js';
import { redactSecretText } from '@zhin.js/logger';
import { defineAgentTool } from '@zhin.js/tool';
import { createToolQuestionPermissionBridge } from '../../src/permission-bridge.js';
import { acpPoolToken } from '../../src/runtime.js';

const ACP_KEYWORDS = [
  'acp', 'coding', 'code', 'collaborator', 'claude', 'codex', 'cursor',
  'antigravity', 'deepseek', 'grok', 'opencode', 'gemini', '编程', '代码', '协作者',
] as const;

export default defineAgentTool({
  description: '作为协调者向本地 ACP 编程协作者（Claude Code、Codex、Cursor、Antigravity、DeepSeek Harness、Grok、OpenCode、Gemini CLI）派发代码排查、修改、测试或工程任务，或续聊已有会话。未指定 agent/cwd/sessionId 时自动复用当前会话绑定或默认值。',
  inputSchema: Schema.object({
    prompt: Schema.string().required().description('要交给 ACP 编程协作者执行的任务描述或追问内容'),
    agent: Schema.string().description('可选：协作者 ID（如 claude、codex）；省略则使用当前会话绑定或默认代理'),
    cwd: Schema.string().description('可选：工作目录绝对路径，或 allowedRoots 下的子目录短名（如 zhin）'),
    sessionId: Schema.string().description('可选：要续聊的活跃会话 ID 或短编号（如 #1）；省略则自动复用'),
    newSession: Schema.boolean().default(false).description('是否强制开启全新 ACP 会话'),
  }),
  permissions: ['owner@global'],
  keywords: ACP_KEYWORDS,
  tags: ['shell', 'file_write'],
  risk: 'dangerous',
  requiresApproval: 'human',
  async execute({ prompt, agent, cwd, sessionId, newSession }, context) {
    if (context.policy.unattended) {
      return { error: 'ACP 协作者工具不允许在无人值守/定时回合中执行。' };
    }
    const pool = context.use(acpPoolToken);
    if (!pool.config.enabled) {
      return { error: 'ACP 协作者服务已禁用（acp.enabled: false）。' };
    }

    const resolvedSessionDisplay = sessionId
      ? pool.resolveSession(sessionId, context.sessionKey)?.agent.displayName
      : undefined;
    const resolvedAgentId = agent?.trim()
      || pool.getConversationBinding(context.sessionKey)?.agentId
      || pool.config.defaultAgent
      || 'acp';
    const agentDisplayName = resolvedSessionDisplay
      ?? pool.config.agents[resolvedAgentId]?.displayName
      ?? resolvedAgentId;

    const onPermission = createToolQuestionPermissionBridge({
      agentDisplayName,
      question: context.question,
      timeoutMs: pool.config.permissionTimeoutMs,
      signal: context.signal,
    });

    try {
      const result = await pool.send({
        conversationKey: context.sessionKey,
        prompt,
        agentId: agent,
        cwd,
        sessionRef: sessionId,
        newSession,
        signal: context.signal,
        onPermission,
      });

      return {
        ref: `#${result.ref}`,
        sessionId: result.sessionId,
        agent: result.agentId,
        agentDisplayName: result.agentDisplayName,
        cwd: result.cwd,
        reused: result.reused,
        stopReason: result.stopReason,
        reply: result.text ? redactSecretText(result.text) : '（协作者未返回文本内容）',
        toolCalls: result.toolCalls.map((tc) => ({
          ...tc,
          title: redactSecretText(tc.title),
        })),
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return { error: redactSecretText(msg) };
    }
  },
});
