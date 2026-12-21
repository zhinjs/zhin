import { Schema } from 'zhin.js';
import { defineAgentTool } from '@zhin.js/tool';
import { probeAllPresets, probeBinaryOnPath } from '../../src/presets.js';
import { acpPoolToken } from '../../src/runtime.js';

const ACP_KEYWORDS = [
  'acp', 'coding', 'code', 'collaborator', 'claude', 'codex', 'cursor',
  'antigravity', 'deepseek', 'grok', 'opencode', 'gemini', '编程', '代码', '协作者',
] as const;

export default defineAgentTool({
  description: '列出已配置的本地 ACP 编程协作者（含本机 CLI 就绪状态、默认代理、白名单目录）、当前活跃会话，以及主流 IDE/CLI 预设与安装引导。作为协调者调用 acp__send 前可先用此工具确认可用协作者。',
  inputSchema: Schema.object({}),
  permissions: ['owner@global'],
  keywords: ACP_KEYWORDS,
  readOnly: true,
  requiresApproval: 'never',
  async execute(_input, context) {
    const pool = context.use(acpPoolToken);
    if (!pool.config.enabled) {
      return { enabled: false, message: 'ACP 协作者服务已禁用（acp.enabled: false）。' };
    }
    const [agents, presets] = await Promise.all([
      Promise.all(
        pool.listAgents().map(async (agent) => ({
          id: agent.id,
          displayName: agent.displayName,
          presetId: agent.presetId ?? null,
          defaultCwd: agent.defaultCwd ?? null,
          installed: (await probeBinaryOnPath(agent.command)) !== undefined,
        })),
      ),
      probeAllPresets(),
    ]);
    return {
      enabled: true,
      defaultAgent: pool.config.defaultAgent ?? null,
      allowedRoots: pool.config.allowedRoots,
      maxSessions: pool.config.maxSessions,
      conversationBinding: pool.getConversationBinding(context.sessionKey) ?? null,
      agents,
      sessions: pool.listSessions(),
      presets: presets.map((p) => ({
        id: p.id,
        displayName: p.displayName,
        installed: p.installed,
        installCommand: p.installCommand,
        authHint: p.authHint,
      })),
    };
  },
});
