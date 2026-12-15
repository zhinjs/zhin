import type { AgentMessage } from './agent-message.js';
import type { LlmTool } from './tool.js';

/** Serializable LLM context (ADR 0009 D2). */
export interface Context {
  systemPrompt: string;
  /**
   * Character offset in `systemPrompt` where the volatile scene tail begins (ADR 0042 §1).
   * Providers with explicit cache breakpoints (Anthropic) cache `systemPrompt.slice(0, offset)`
   * and leave the tail uncached; others ignore it and send one string, stable part first.
   */
  systemPromptCacheBreakpoint?: number;
  messages: AgentMessage[];
  tools?: LlmTool[];
  /**
   * Optional canonical → LLM-facing display name map for tools in this turn.
   * Applied on the provider wire (outbound tool declarations and history tool calls/results)
   * and mapped back to canonical names on inbound tool calls, keeping history, policies,
   * hooks, and execution 100% canonical.
   */
  toolDisplayNames?: Readonly<Record<string, string>>;
  /**
   * 调用方已自行完成 repairAgentMessagesForLlm（如 agentLoop 的增量修复不变量）时置真，
   * 桥序列化跳过重复的全量修复。外部调用方缺省 false，桥保持安全默认。
   */
  preRepaired?: boolean;
}

export function createContext(
  systemPrompt: string,
  messages: AgentMessage[] = [],
  tools?: LlmTool[],
): Context {
  return { systemPrompt, messages, tools };
}
