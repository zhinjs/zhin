/**
 * Structured output by instruction instead of the provider's JSON mode.
 *
 * DeepSeek's thinking models in `response_format: json_object` mode often think and then return
 * only whitespace (measured: 4 of 8 chat replies), while the same prompt without JSON mode
 * returned a usable object 12 of 12 times. For such models the schema goes into the system
 * prompt and the reply text is decoded leniently.
 */
import type { Context } from '../types/context.js';
import type { Model } from '../types/model.js';
import { parseLenientJsonObject } from './lenient-json.js';
import { splitSystemPrompt } from '../prompt-cache.js';

export type StructuredOutputMode = 'native' | 'prompt';

/** `compat.structuredOutput` wins; DeepSeek defaults to `prompt`, every other SDK to `native`. */
export function structuredOutputMode(model: Pick<Model, 'sdk' | 'compat'>): StructuredOutputMode {
  return model.compat?.structuredOutput ?? (model.sdk === 'deepseek' ? 'prompt' : 'native');
}

// Schema object -> compact prompt text. Keyed by identity (callers cache their schemas), so native
// providers keep receiving the schema itself while prompt mode shows the model the short form.
const compactPromptText = new WeakMap<object, string>();

/**
 * Registers the text prompt-mode providers show instead of `JSON.stringify(schema)` (ADR 0042 §6).
 * The schema stays the validator and the native-mode API parameter; only the prompt rendering changes.
 */
export function registerStructuredOutputPromptText(schema: Record<string, unknown>, text: string): void {
  compactPromptText.set(schema, text);
}

export function withStructuredOutputInstruction(context: Context, schema: Record<string, unknown>): Context {
  const compact = compactPromptText.get(schema);
  const instruction = compact ?? [
    'Respond with only a JSON object that matches this JSON Schema: no prose before or after it and no Markdown fence.',
    JSON.stringify(schema),
  ].join('\n');
  const { systemPrompt, systemPromptCacheBreakpoint: at } = context;
  if (!systemPrompt) return { ...context, systemPrompt: instruction };
  // Before the scene part, so the instruction stays inside the prefix every conversation shares.
  if (at !== undefined && splitSystemPrompt(systemPrompt, at)) {
    const head = `${instruction}\n\n---\n\n`;
    return { ...context, systemPrompt: `${systemPrompt.slice(0, at)}${head}${systemPrompt.slice(at)}`, systemPromptCacheBreakpoint: at + head.length };
  }
  return { ...context, systemPrompt: `${systemPrompt}\n\n${instruction}` };
}

/** The canonical JSON of the object the model wrote, or the text unchanged when it wrote none. */
export function normalizePromptStructuredText(text: string): string {
  const value = parseLenientJsonObject(text);
  return value === undefined ? text : JSON.stringify(value);
}
