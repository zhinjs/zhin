import { definePluginStore } from 'zhin.js';
import type { AcpPresetProbeResult } from './presets.js';
import type { AcpSessionPool, AcpSessionSnapshot } from './session-pool.js';

/** Generation-owned PluginStore token for the ACP session pool (zero module globals). */
export const acpPoolStore = definePluginStore<AcpSessionPool>('zhin.acp.session-pool');
export const acpPoolToken = acpPoolStore;

/** Format a compact, human-readable status summary of configured agents and active sessions. */
export function formatAcpStatus(pool: AcpSessionPool, conversationKey?: string): string {
  const agents = pool.listAgents();
  const sessions = pool.listSessions();
  const binding = conversationKey ? pool.getConversationBinding(conversationKey) : undefined;
  const lines: string[] = [];

  if (agents.length === 0) {
    lines.push('ACP 协作者：尚未配置任何代理（运行 `acp presets` 查看主流 IDE/CLI 预设与安装引导）。');
  } else {
    const defaultAgent = pool.config.defaultAgent;
    lines.push(`ACP 协作者（${agents.length} 个已配置，最多 ${pool.config.maxSessions} 并发会话）：`);
    for (const agent of agents) {
      const badges: string[] = [];
      if (agent.id === defaultAgent) badges.push('默认');
      if (binding?.agentId === agent.id) badges.push('当前会话');
      const badgeText = badges.length > 0 ? ` [${badges.join('/')}]` : '';
      const cwdHint = agent.defaultCwd ? ` · ${agent.defaultCwd}` : '';
      lines.push(`- ${agent.id} (${agent.displayName})${badgeText}${cwdHint}`);
    }
  }

  if (binding) {
    lines.push(`当前会话绑定：${binding.agentId} @ ${binding.cwd}`);
  }

  if (sessions.length === 0) {
    lines.push('活跃会话：无');
  } else {
    lines.push(`活跃会话（${sessions.length}）：`);
    for (const session of sessions) {
      lines.push(formatSessionLine(session));
    }
  }

  return lines.join('\n');
}

export function formatSessionLine(session: AcpSessionSnapshot): string {
  const stateLabel = session.status === 'running' ? '运行中' : '空闲';
  return `- #${session.ref} [${stateLabel}] ${session.agentId} @ ${session.cwd} (id: ${session.sessionId})`;
}

export function formatPresetsReport(presets: readonly AcpPresetProbeResult[]): string {
  const installedCount = presets.filter((p) => p.installed).length;
  const lines = [
    `主流 ACP 协作者预设与本机 CLI 检测（已就绪 ${installedCount}/${presets.length}）：`,
  ];
  for (const preset of presets) {
    const status = preset.installed ? '✅ 已安装' : '⬜ 未安装';
    const cmdLine = preset.args.length > 0 ? `${preset.command} ${preset.args.join(' ')}` : preset.command;
    lines.push(`- ${preset.id} · ${preset.displayName} [${status}]（命令：${cmdLine}）`);
    if (!preset.installed) {
      lines.push(`  安装：${preset.installCommand}`);
    }
    lines.push(`  鉴权：${preset.authHint}`);
  }
  lines.push('');
  lines.push('配置示例：在 zhin.config.yml 的 acp.agents.<id> 下写 `preset: claude`（或 codex / cursor / antigravity / deepseek / grok / opencode / gemini）即可一键套用预设。');
  return lines.join('\n');
}

/** Build a stable per-conversation key from a CommandMessage's conversation descriptor. */
export function commandConversationKey(conversation?: Readonly<{
  readonly endpoint?: Readonly<{ readonly adapter?: string; readonly id?: string }>;
  readonly kind?: string;
  readonly id?: string;
  readonly threadId?: string;
}>): string {
  if (!conversation) return 'command:default';
  const adapter = conversation.endpoint?.adapter ?? 'unknown';
  const endpoint = conversation.endpoint?.id ?? 'default';
  const kind = conversation.kind ?? 'private';
  const id = conversation.id ?? 'default';
  return conversation.threadId
    ? `${adapter}:${endpoint}:${kind}:${id}:${conversation.threadId}`
    : `${adapter}:${endpoint}:${kind}:${id}`;
}

/**
 * Parse leading-only short flags (`-a`/`-d`/`-n`, stopping at `--` or first positional token)
 * so flags inside prompt text (e.g. `git commit -a -m fix`) are never hijacked.
 */
export function parseShortAcpArgs(tokens: readonly string[]): Readonly<{
  agentId?: string;
  cwd?: string;
  newSession: boolean;
  prompt: string;
}> {
  let agentId: string | undefined;
  let cwd: string | undefined;
  let newSession = false;
  let index = 0;

  while (index < tokens.length) {
    const token = tokens[index];
    if (token === '--') {
      index += 1;
      break;
    }
    if (token === '-a' || token === '--agent') {
      const next = tokens[index + 1];
      if (!next) throw new Error('选项 -a/--agent 缺少协作者 ID。');
      agentId = next;
      index += 2;
      continue;
    }
    if (token === '-d' || token === '--cwd') {
      const next = tokens[index + 1];
      if (!next) throw new Error('选项 -d/--cwd 缺少工作目录。');
      cwd = next;
      index += 2;
      continue;
    }
    if (token === '-n' || token === '--new') {
      newSession = true;
      index += 1;
      continue;
    }
    break;
  }

  return {
    ...(agentId ? { agentId } : {}),
    ...(cwd ? { cwd } : {}),
    newSession,
    prompt: tokens.slice(index).join(' ').trim(),
  };
}
