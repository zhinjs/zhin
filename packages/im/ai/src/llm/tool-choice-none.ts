import type { Context } from './types/context.js';
import type { LlmToolChoice } from './llm-api-runtime.js';

/**
 * First-party endpoints documented to accept `tool_choice: none` next to a `tools` array. Gateways
 * and self-hosted servers speaking the same protocols may reject the field or ignore it and call a
 * tool anyway, so everything else gets the request without tools.
 */
const TOOL_CHOICE_NONE_HOSTS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  openai: ['api.openai.com'],
  anthropic: ['api.anthropic.com'],
  deepseek: ['api.deepseek.com'],
  google: ['generativelanguage.googleapis.com'],
});

/** Whether tools can stay declared on a request that must not call them (keeps the cached prefix). */
export function acceptsToolChoiceNone(family: string | undefined, baseUrl: string | undefined): boolean {
  const hosts = family ? TOOL_CHOICE_NONE_HOSTS[family] : undefined;
  if (!hosts || !baseUrl) return false;
  try {
    return hosts.includes(new URL(baseUrl).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Drops the tools of a `toolChoice: 'none'` request for a target that cannot be told not to call them. */
export function contextForToolChoice(context: Context, toolChoice: LlmToolChoice | undefined, acceptsNone: boolean): Context {
  return toolChoice === 'none' && !acceptsNone && context.tools?.length ? { ...context, tools: undefined } : context;
}
