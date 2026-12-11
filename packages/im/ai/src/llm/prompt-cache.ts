import { createHash } from 'node:crypto';
import type { SdkId } from './sdk-registry.js';
import type { NativeProtocol } from './native/types.js';

export type PromptCacheRetention = 'in_memory' | '24h';

const PROMPT_CACHE_SDKS: ReadonlySet<string> = new Set([
  'anthropic',
  'openai',
  'openai-compatible',
  'deepseek',
  'google',
]);

export function supportsPromptCacheSdk(sdk?: string): sdk is SdkId {
  return !!sdk && PROMPT_CACHE_SDKS.has(sdk);
}

/** Stable routing key for OpenAI `prompt_cache_key` (not per-session). */
export function buildPromptCacheKey(parts: {
  label: string;
  provider: string;
  modelId: string;
  prefix?: string;
}): string {
  const base = parts.prefix?.trim() || 'zhin';
  const safe = (s: string) => s.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${safe(base)}:${safe(parts.label)}:${safe(parts.provider)}:${safe(parts.modelId)}`;
}

/** Stream 层默认启用 prompt cache；仅显式 `promptCache: false` 关闭。 */
export function isStreamPromptCacheEnabled(promptCache?: boolean): boolean {
  return promptCache !== false;
}

export interface SystemPromptSplit {
  readonly stable: string;
  readonly scene: string;
}

/** Splits at the breakpoint; undefined unless both halves have text. */
export function splitSystemPrompt(systemPrompt: string, breakpoint: number | undefined): SystemPromptSplit | undefined {
  if (breakpoint === undefined || !Number.isInteger(breakpoint) || breakpoint <= 0 || breakpoint >= systemPrompt.length) return undefined;
  // The assembler joins sections with a `---` divider line; it belongs to neither half.
  const stable = systemPrompt.slice(0, breakpoint).replace(/\s*\n-{3,}\s*$/, '').trim();
  const scene = systemPrompt.slice(breakpoint).trim();
  return stable && scene ? { stable, scene } : undefined;
}

export type CachePlanProtocol = NativeProtocol | 'deepseek';

export interface CachePlanMessageDescriptor {
  readonly role: string;
  readonly cacheable?: boolean;
}

export interface CachePlanSystem {
  readonly stable?: string;
  readonly dynamic?: string;
  readonly full?: string;
}

export interface CachePlanInput {
  readonly protocol: CachePlanProtocol;
  readonly family?: string;
  readonly provider?: string;
  readonly modelId: string;
  readonly systemPrompt?: string;
  readonly systemPromptCacheBreakpoint?: number;
  readonly hasTools?: boolean;
  readonly messages?: readonly CachePlanMessageDescriptor[];
  readonly promptCache?: boolean;
  readonly promptCacheKey?: string;
  readonly promptCacheRetention?: PromptCacheRetention;
  readonly sessionId?: string;
  readonly promptCacheRouting?: 'driver';
  readonly compatPromptCacheKey?: boolean;
}

export interface AnthropicCacheBreakpoints {
  readonly tools: boolean;
  readonly systemStable: boolean;
  readonly historyTailIndex: number;
  readonly cursorIndex: number;
  readonly totalBreakpoints: number;
}

export interface AnthropicCachePlan {
  readonly protocol: 'anthropic';
  readonly enabled: boolean;
  readonly system: CachePlanSystem;
  readonly breakpoints: AnthropicCacheBreakpoints;
}

export interface OpenAiCachePlan {
  readonly protocol: 'openai-chat' | 'openai-responses';
  readonly enabled: boolean;
  readonly acceptsPromptCacheKey: boolean;
  readonly promptCacheKey?: string;
  readonly promptCacheRetention?: PromptCacheRetention;
  readonly system: CachePlanSystem;
}

export interface GoogleCachePlan {
  readonly protocol: 'google';
  readonly enabled: boolean;
  readonly systemInstructionText?: string;
  readonly dynamicContentsText?: string;
  readonly system: CachePlanSystem;
}

export interface DeepSeekCachePlan {
  readonly protocol: 'deepseek';
  readonly enabled: boolean;
  readonly preservePrefixOrder: true;
  readonly suppressCacheMetadata: false;
  readonly acceptsPromptCacheKey: boolean;
  readonly promptCacheKey?: string;
  readonly promptCacheRetention?: PromptCacheRetention;
  readonly system: CachePlanSystem;
}

export type CachePlan =
  | AnthropicCachePlan
  | OpenAiCachePlan
  | GoogleCachePlan
  | DeepSeekCachePlan;

export function resolveCachePlanProtocol(protocol: NativeProtocol, family?: string): CachePlanProtocol {
  if (protocol === 'openai-chat' && family === 'deepseek') return 'deepseek';
  return protocol;
}

const OPENAI_PROMPT_CACHE_KEY_MAX_LENGTH = 64;

function shortSha256(value: string, length = 16): string {
  return createHash('sha256').update(value).digest('hex').slice(0, length);
}

function deriveOpenAiPromptCacheKey(input: {
  sessionId?: string;
  sceneText?: string;
  provider?: string;
  family?: string;
  modelId: string;
}): string {
  const provider = input.provider?.trim() || input.family?.trim() || 'openai';
  const rawLabel = input.sessionId?.trim()
    || (input.sceneText ? `scene_${shortSha256(input.sceneText, 12)}` : 'default');
  const full = buildPromptCacheKey({ label: rawLabel, provider, modelId: input.modelId });
  if (full.length <= OPENAI_PROMPT_CACHE_KEY_MAX_LENGTH) return full;
  const compacted = buildPromptCacheKey({
    label: `h_${shortSha256(rawLabel, 16)}`,
    provider,
    modelId: input.modelId,
  });
  if (compacted.length <= OPENAI_PROMPT_CACHE_KEY_MAX_LENGTH) return compacted;
  return `zhin:${shortSha256(full, 58)}`;
}

function lastCacheableIndex(messages: readonly CachePlanMessageDescriptor[], end: number): number {
  for (let i = end - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg) continue;
    if (msg.cacheable ?? (msg.role !== 'system' && msg.role !== 'developer')) return i;
  }
  return -1;
}

function resolveOpenAiRoutingFields(
  input: CachePlanInput,
  enabled: boolean,
  acceptsPromptCacheKey: boolean,
  sceneText?: string,
): { readonly promptCacheKey?: string; readonly promptCacheRetention?: PromptCacheRetention } {
  if (!enabled || !acceptsPromptCacheKey || input.promptCacheRouting === 'driver') {
    return {};
  }
  const promptCacheKey = input.promptCacheKey?.trim() || deriveOpenAiPromptCacheKey({
    sessionId: input.sessionId,
    sceneText,
    provider: input.provider,
    family: input.family,
    modelId: input.modelId,
  });
  return {
    promptCacheKey,
    ...(input.promptCacheRetention ? { promptCacheRetention: input.promptCacheRetention } : {}),
  };
}

/**
 * Emits a unified, provider-aware prompt cache plan across Anthropic, OpenAI (Chat & Responses),
 * Google Gemini, and DeepSeek while keeping protocol-specific quirks isolated from callers.
 */
export function emitCachePlan(input: CachePlanInput): CachePlan {
  const enabled = isStreamPromptCacheEnabled(input.promptCache);
  const rawSystem = input.systemPrompt ?? '';
  const trimmedSystem = rawSystem.trim() || undefined;
  const split = trimmedSystem ? splitSystemPrompt(rawSystem, input.systemPromptCacheBreakpoint) : undefined;
  const system: CachePlanSystem = trimmedSystem
    ? (split ? { stable: split.stable, dynamic: split.scene } : { full: trimmedSystem })
    : {};

  if (input.protocol === 'anthropic') {
    const anthropicSystem: CachePlanSystem = !trimmedSystem
      ? {}
      : enabled && split
        ? { stable: split.stable, dynamic: split.scene }
        : { full: trimmedSystem };
    const tools = enabled && Boolean(input.hasTools);
    const systemStable = enabled && Boolean(anthropicSystem.stable ?? anthropicSystem.full);
    let cursorIndex = -1;
    let historyTailIndex = -1;
    if (enabled && input.messages && input.messages.length > 0) {
      cursorIndex = lastCacheableIndex(input.messages, input.messages.length);
      if (cursorIndex >= 0) {
        let lastAssistant = -1;
        for (let i = input.messages.length - 1; i >= 0; i -= 1) {
          if (input.messages[i]?.role === 'assistant') {
            lastAssistant = i;
            break;
          }
        }
        const prev = lastAssistant >= 0 ? lastCacheableIndex(input.messages, lastAssistant) : -1;
        if (prev >= 0 && prev !== cursorIndex) historyTailIndex = prev;
      }
    }
    const totalBreakpoints = Number(tools)
      + Number(systemStable)
      + Number(historyTailIndex >= 0)
      + Number(cursorIndex >= 0);
    return {
      protocol: 'anthropic',
      enabled,
      system: anthropicSystem,
      breakpoints: {
        tools,
        systemStable,
        historyTailIndex,
        cursorIndex,
        totalBreakpoints,
      },
    };
  }

  if (input.protocol === 'google') {
    if (enabled && split) {
      return {
        protocol: 'google',
        enabled,
        systemInstructionText: split.stable,
        dynamicContentsText: split.scene,
        system,
      };
    }
    return {
      protocol: 'google',
      enabled,
      ...(trimmedSystem ? { systemInstructionText: trimmedSystem } : {}),
      system: trimmedSystem ? { full: trimmedSystem } : {},
    };
  }

  if (input.protocol === 'deepseek') {
    const acceptsPromptCacheKey = input.compatPromptCacheKey === true;
    return {
      protocol: 'deepseek',
      enabled,
      preservePrefixOrder: true,
      suppressCacheMetadata: false,
      acceptsPromptCacheKey,
      ...resolveOpenAiRoutingFields(input, enabled, acceptsPromptCacheKey, split?.scene),
      system,
    };
  }

  const acceptsPromptCacheKey = input.compatPromptCacheKey ?? (input.family === 'openai');
  return {
    protocol: input.protocol,
    enabled,
    acceptsPromptCacheKey,
    ...resolveOpenAiRoutingFields(input, enabled, acceptsPromptCacheKey, split?.scene),
    system,
  };
}
