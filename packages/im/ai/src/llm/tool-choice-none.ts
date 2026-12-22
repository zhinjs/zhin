import type { Context } from './types/context.js';
import type { LlmToolChoice } from './llm-api-runtime.js';

/**
 * First-party endpoints that accept `tool_choice: none` next to a `tools` array and lose nothing by it.
 * OpenAI, Anthropic and Gemini accept it too, but a request with tools cannot use their native structured
 * output, which matters more for the published answer than the cached prefix. Gateways and self-hosted
 * servers may reject the field or call a tool anyway. Everything not listed gets the request without tools.
 */
const TOOL_CHOICE_NONE_HOSTS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  deepseek: ['api.deepseek.com'],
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
