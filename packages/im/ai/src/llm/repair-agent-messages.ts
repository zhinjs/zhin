import { type AgentMessage, type AssistantMessage, type EventMessage, type ToolResultMessage, type UserMessage, isEventMessage, isLlmAgentMessage } from './types/agent-message.js';
type LlmAgentMessage = UserMessage | AssistantMessage | ToolResultMessage | EventMessage;

const MISSING_TOOL_RESULT_TEXT =
  '[zhin] tool result unavailable (interrupted turn or incomplete history)';

function assistantHasToolCall(message: AgentMessage, toolCallId: string): boolean {
  if (message.role !== 'assistant' || !Array.isArray(message.content)) return false;
  return message.content.some(
    (block) => block.type === 'toolCall' && block.id === toolCallId,
  );
}

function extractAssistantToolCalls(
  message: AssistantMessage,
): Array<{ id: string; name: string }> {
  return message.content
    .filter((block): block is Extract<typeof block, { type: 'toolCall' }> => block.type === 'toolCall')
    .map((block) => ({ id: block.id, name: block.name }));
}

/** Takes the call's own timestamp so repairing the same history twice yields the same messages. */
function syntheticToolResult(toolCallId: string, toolName: string, timestamp: number): AgentMessage {
  return {
    role: 'toolResult',
    toolCallId,
    toolName,
    content: [{ type: 'text', text: MISSING_TOOL_RESULT_TEXT }],
    isError: true,
    timestamp,
  };
}

/**
 * Normalize history for LLM providers / AI SDK:
 * - Drop toolResult rows with no matching assistant tool_call.
 * - Inject placeholder toolResult rows for assistant tool_calls missing results.
 *
 * Prevents errors such as:
 * - "Messages with role 'tool' must be a response to a preceding message with 'tool_calls'"
 * - AI_MissingToolResultsError
 */
export function repairAgentMessagesForLlm(messages: AgentMessage[]): AgentMessage[] {
  const normalized: LlmAgentMessage[] = [];
  for (const message of messages) {
    // ADR 0041 state-change events pass through; the renderer places them after the full tool group.
    if (!isLlmAgentMessage(message) && !isEventMessage(message)) continue;
    if (message.role === 'toolResult') {
      let matched = false;
      for (let i = normalized.length - 1; i >= 0; i -= 1) {
        const prev = normalized[i]!;
        if (prev.role === 'user') break;
        if (prev.role === 'assistant') {
          matched = assistantHasToolCall(prev, message.toolCallId);
          break;
        }
      }
      if (!matched) continue;
    }
    normalized.push(message);
  }

  const out: AgentMessage[] = [];
  for (let i = 0; i < normalized.length; i += 1) {
    const message = normalized[i]!;
    if (message.role !== 'assistant' || !Array.isArray(message.content)) {
      out.push(message);
      continue;
    }

    const toolCalls = extractAssistantToolCalls(message as AssistantMessage);
    out.push(message);
    if (toolCalls.length === 0) continue;

    const resultsById = new Map<string, AgentMessage>();
    const heldEvents: AgentMessage[] = [];
    let j = i + 1;
    while (j < normalized.length) {
      const next = normalized[j]!;
      if (next.role === 'user' || next.role === 'assistant') break;
      if (isEventMessage(next)) {
        heldEvents.push(next);
        j += 1;
        continue;
      }
      if (next.role === 'toolResult' && typeof next.toolCallId === 'string') {
        resultsById.set(next.toolCallId, next);
      }
      j += 1;
    }

    for (const call of toolCalls) {
      const existing = resultsById.get(call.id);
      if (existing) {
        out.push(existing);
      } else {
        out.push(syntheticToolResult(call.id, call.name, message.timestamp));
      }
    }
    out.push(...heldEvents);

    i = j - 1;
  }

  return out;
}

export function hasProviderOpaqueAssistantState(messages: readonly AgentMessage[]): boolean {
  return messages.some((msg) => {
    if (msg.role !== 'assistant' || !Array.isArray(msg.content)) return false;
    const assistant = msg as AssistantMessage;
    if (assistant.providerStateScope !== undefined) return true;
    return assistant.content.some(
      (block) => block.type === 'thinking' || ('providerOptions' in block && block.providerOptions !== undefined),
    );
  });
}

export function stripAssistantProviderState(assistant: AssistantMessage): AssistantMessage {
  const { providerStateScope: _scope, ...rest } = assistant;
  const content = assistant.content
    .filter((block) => block.type !== 'thinking')
    .map((block) => {
      if (!('providerOptions' in block) || block.providerOptions === undefined) return block;
      const { providerOptions: _options, ...cleanBlock } = block;
      return cleanBlock;
    });
  return { ...rest, content };
}

/**
 * Strips provider-opaque reasoning state (`thinking` blocks, block-level `providerOptions`, and
 * `providerStateScope`) from assistant messages whose surrounding history was rewritten (e.g.
 * compaction). Drops assistant messages whose content becomes completely empty.
 */
export function stripProviderOpaqueAssistantState(messages: readonly AgentMessage[]): AgentMessage[] {
  const out: AgentMessage[] = [];
  for (const msg of messages) {
    if (msg.role !== 'assistant' || !Array.isArray(msg.content)) {
      out.push(msg);
      continue;
    }
    const stripped = stripAssistantProviderState(msg as AssistantMessage);
    if (stripped.content.length > 0) {
      out.push(stripped);
    }
  }
  return out;
}

/**
 * 增量修复器：为 append-only 消息流的循环调用方（agentLoop）持有修复不变量。
 * 修复边界取最后一个 user 消息——边界前的回合组已闭合，修复结果不随追加变化；
 * 每次转换只重修边界后的活跃尾部。历史被整体替换（压缩/transform）时 reset()。
 */
export function createIncrementalRepair(): {
  reset(): void;
  repair(messages: AgentMessage[]): AgentMessage[];
} {
  let repairedPrefix: AgentMessage[] = [];
  let prefixEnd = 0; // raw[0..prefixEnd) 已修复；prefixEnd 处为 user 消息或 0
  return {
    reset() {
      repairedPrefix = [];
      prefixEnd = 0;
    },
    repair(messages: AgentMessage[]): AgentMessage[] {
      let boundary = -1;
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        if (messages[i]?.role === 'user') {
          boundary = i;
          break;
        }
      }
      const targetEnd = boundary >= 0 ? boundary : 0;
      if (targetEnd < prefixEnd) this.reset();
      if (targetEnd > prefixEnd) {
        repairedPrefix = repairedPrefix.concat(
          repairAgentMessagesForLlm(messages.slice(prefixEnd, targetEnd)),
        );
        prefixEnd = targetEnd;
      }
      return repairedPrefix.concat(repairAgentMessagesForLlm(messages.slice(prefixEnd)));
    },
  };
}
