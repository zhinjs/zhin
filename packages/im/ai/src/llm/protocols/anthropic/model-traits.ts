/**
 * Request-surface traits of Claude model generations (zhinjs/zhin#1250 `anthropic-legacy-thinking-400`).
 *
 * - Adaptive era (Opus/Sonnet 4.6 and later, every Claude 5 model, Fable, Mythos): extended thinking is
 *   `{ type: 'adaptive' }` plus `output_config.effort`; `budget_tokens` is deprecated (4.6) or rejected.
 * - Sampling removed (Opus/Sonnet 4.7 and later, Claude 5, Fable, Mythos): `temperature` / `top_p` / `top_k` return 400.
 * - Thinking on by default (Claude 5, Fable, Mythos): omitting `thinking` still thinks, some reject
 *   `{ type: 'disabled' }`, and forced `tool_choice` (`any` / `tool`) is rejected.
 *
 * Model ids may carry a platform prefix (`anthropic.`, `us.anthropic.`, `models/…`), so the family is
 * matched after the last `/` or `.`-separated prefix rather than anchored at the start.
 */

export interface AnthropicModelTraits {
  readonly adaptiveThinking: boolean;
  readonly samplingRemoved: boolean;
  readonly thinkingDefaultOn: boolean;
}

const LEGACY: AnthropicModelTraits = Object.freeze({
  adaptiveThinking: false,
  samplingRemoved: false,
  thinkingDefaultOn: false,
});

function baseModelId(modelId: string): string {
  const lower = modelId.trim().toLowerCase();
  const idx = lower.lastIndexOf('claude-');
  return idx >= 0 ? lower.slice(idx) : lower;
}

const CLAUDE_FIVE_PLUS = /^claude-(?:(?:opus|sonnet|haiku)-[5-9](?!\d)|(?:fable|mythos)(?:-|$))/u;
const FOUR_SEVEN_PLUS = /^claude-(?:opus|sonnet)-4-[7-9](?!\d)/u;
const FOUR_SIX = /^claude-(?:opus|sonnet)-4-6(?!\d)/u;

export function anthropicModelTraits(modelId: string | undefined): AnthropicModelTraits {
  if (!modelId) return LEGACY;
  const id = baseModelId(modelId);
  if (CLAUDE_FIVE_PLUS.test(id)) {
    return { adaptiveThinking: true, samplingRemoved: true, thinkingDefaultOn: true };
  }
  if (FOUR_SEVEN_PLUS.test(id)) {
    return { adaptiveThinking: true, samplingRemoved: true, thinkingDefaultOn: false };
  }
  if (FOUR_SIX.test(id)) {
    return { adaptiveThinking: true, samplingRemoved: false, thinkingDefaultOn: false };
  }
  return LEGACY;
}
