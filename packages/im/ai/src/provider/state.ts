import { createHash } from 'node:crypto';
import { stripAssistantProviderState } from '../llm/repair-agent-messages.js';
import type { AssistantMessage, ProviderStateScope, AgentMessage } from '../llm/types/agent-message.js';
import type { Context } from '../llm/types/context.js';
import type { ExecutionBinding, ProviderCallContext } from './types.js';

export function providerStateScope(input: Readonly<{ binding: ExecutionBinding; context: ProviderCallContext }>): ProviderStateScope {
  const { binding, context } = input;
  const sessionKey = createHash('sha256').update(JSON.stringify([
    context.rootId, context.ownerId, context.sessionKey ?? `operation:${context.operationId}`, context.epoch ?? null,
  ])).digest('hex');
  return Object.freeze({ serviceId: binding.service.id, accountId: binding.account.id,
    accountIncarnation: binding.account.incarnation, model: binding.model.id, protocol: binding.model.protocol,
    sessionKey, ...(context.epoch !== undefined ? { epoch: context.epoch } : {}) });
}
function assistantContentDigest(content: AssistantMessage['content']): string {
  const canonical = content.map((block) => {
    if (block.type === 'thinking') return { t: 'thinking', v: block.thinking };
    if (block.type === 'text') return { t: 'text', v: block.text };
    if (block.type === 'toolCall') return { t: 'toolCall', id: block.id, n: block.name, a: block.arguments };
    return { t: block.type, d: block.data };
  });
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
function sameScope(left: ProviderStateScope | undefined, right: ProviderStateScope): boolean {
  return !!left && left.serviceId === right.serviceId && left.accountId === right.accountId
    && left.accountIncarnation === right.accountIncarnation && left.model === right.model && left.protocol === right.protocol
    && left.sessionKey === right.sessionKey && left.epoch === right.epoch;
}
/** Preserve human-visible content/tool IDs while dropping unowned or content-mutated supplier-only state. */
export function projectProviderState(input: Readonly<{ context: Context; scope: ProviderStateScope }>): Context {
  const messages = input.context.messages.map((message): AgentMessage => {
    if (message.role !== 'assistant') return message;
    const assistant = message as AssistantMessage;
    const digest = assistant.providerStateScope?.contentDigest;
    if (
      sameScope(assistant.providerStateScope, input.scope)
      && (digest === undefined || digest === assistantContentDigest(assistant.content))
    ) {
      return assistant;
    }
    return stripAssistantProviderState(assistant);
  });
  return { ...input.context, messages };
}
export function stampProviderState(input: Readonly<{ message: AssistantMessage; scope: ProviderStateScope }>): AssistantMessage {
  return {
    ...input.message,
    providerStateScope: Object.freeze({
      ...input.scope,
      contentDigest: assistantContentDigest(input.message.content),
    }),
  };
}
