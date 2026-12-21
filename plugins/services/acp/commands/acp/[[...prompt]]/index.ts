import { defineCommand } from 'zhin.js/command';
import { redactSecretText } from '@zhin.js/logger';
import { createCommandChoosePermissionBridge } from '../../../src/permission-bridge.js';
import { createThrottledProgressReporter } from '../../../src/progress-reporter.js';
import {
  acpPoolToken,
  commandConversationKey,
  formatAcpStatus,
} from '../../../src/runtime.js';

export default defineCommand({
  description: '查看 ACP 协作者状态，或直接向当前/默认协作者派发任务（支持 -a <代理> -d <目录> -n）',
  descriptionI18n: {
    en: 'Show ACP collaborator status or send a prompt to the current/default collaborator (-a, -d, -n)',
  },
  permit: ['owner@global'],
  params: {
    prompt: {
      type: 'string',
      rest: true,
      optional: true,
      description: '要交给 ACP 协作者执行的任务；省略时查看状态与活跃会话',
    },
  },
  options: {
    agent: {
      type: 'string',
      alias: 'a',
      description: '指定协作者 ID（如 claude、codex）',
    },
    cwd: {
      type: 'string',
      alias: 'd',
      description: '工作目录绝对路径或 allowedRoots 下的子目录短名',
    },
    new: {
      type: 'boolean',
      alias: 'n',
      description: '强制开启全新 ACP 会话',
    },
  },
  async execute({ params, options, input, use, choose, reply }) {
    const pool = use(acpPoolToken);
    const conversationKey = commandConversationKey(input?.conversation);
    const rawTokens = Array.isArray(params.prompt) ? params.prompt : [];
    const prompt = rawTokens.join(' ').trim();

    if (!prompt) {
      return formatAcpStatus(pool, conversationKey);
    }

    if (!pool.config.enabled) {
      return 'ACP 协作者服务已禁用（acp.enabled: false）。';
    }

    const agentOpt = typeof options?.agent === 'string' && options.agent.trim() ? options.agent.trim() : undefined;
    const cwdOpt = typeof options?.cwd === 'string' && options.cwd.trim() ? options.cwd.trim() : undefined;
    const newSession = options?.new === true;

    const resolvedAgentId = agentOpt
      || pool.getConversationBinding(conversationKey)?.agentId
      || pool.config.defaultAgent
      || 'acp';
    const agentDisplayName = pool.config.agents[resolvedAgentId]?.displayName ?? resolvedAgentId;

    const onPermission = createCommandChoosePermissionBridge({
      agentDisplayName,
      choose: choose
        ? (question, choices, opts) => choose(question, choices, opts)
        : undefined,
      timeoutMs: pool.config.permissionTimeoutMs,
    });

    const onUpdate = input && reply
      ? createThrottledProgressReporter({
          agentDisplayName,
          throttleMs: pool.config.progressThrottleMs,
          send: async (text) => {
            await reply(text);
          },
        })
      : undefined;

    try {
      const result = await pool.send({
        conversationKey,
        prompt,
        agentId: agentOpt,
        cwd: cwdOpt,
        newSession,
        onPermission,
        onUpdate,
      });

      const header = `[ACP #${result.ref} · ${result.agentDisplayName} · ${result.stopReason}]`;
      const body = result.text ? redactSecretText(result.text) : '（协作者已完成，但未输出文本内容）';
      return `${header}\n${body}`;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return `ACP 执行失败：${redactSecretText(msg)}`;
    }
  },
});
