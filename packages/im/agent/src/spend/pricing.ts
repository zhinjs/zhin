import { resolveEffectiveOutputTokens } from '@zhin.js/ai';
import type { ExecutionBinding, InferenceMeterOutcome, InferenceMeterUsage, InferenceUsageRequest } from '@zhin.js/ai/provider';
import { estimatePromptTokens } from '../prompt/estimate-tokens.js';
import { semanticPrompt } from '../security/usage-accounting.js';
import type { SpendPrice, SpendSettings } from './config.js';

/** Rough input size of one image or other media block; services report the exact count afterwards. */
const MEDIA_INPUT_TOKENS = 1_500;

/** The service name in reports, logs and price keys. */
export function serviceName(binding: ExecutionBinding): string {
  return binding.service.label || binding.service.driver.id;
}

/** The most specific price of a model, or `undefined` when none covers this kind of request. */
export function priceOf(settings: SpendSettings, binding: ExecutionBinding, kind: InferenceUsageRequest['kind']): SpendPrice | undefined {
  const model = binding.model.id;
  for (const key of [`${serviceName(binding)}/${model}`, `${binding.service.id}/${model}`, model, '*']) {
    const price = settings.prices.get(key);
    if (price && (kind === 'image' ? price.image : price.input) !== undefined) return price;
  }
  return undefined;
}

export interface SpendAmount extends InferenceMeterUsage { readonly images: number }

export function costOf(price: SpendPrice | undefined, amount: SpendAmount): number {
  if (!price) return 0;
  const uncached = Math.max(0, amount.input - amount.cacheRead - amount.cacheWrite);
  return Math.ceil(uncached * (price.input ?? 0) + amount.cacheRead * (price.cacheRead ?? 0) + amount.cacheWrite * (price.cacheWrite ?? 0)
    + amount.output * (price.output ?? 0) + amount.images * (price.image ?? 0));
}

export function estimateInput(request: InferenceUsageRequest): number {
  if (request.kind === 'image') return 0;
  let media = 0;
  if (request.kind === 'language') {
    for (const message of request.request.context.messages) {
      if (message.role === 'user' && Array.isArray(message.media)) media += message.media.length;
      if (!Array.isArray(message.content)) continue;
      for (const block of message.content) if (block.type !== 'text' && block.type !== 'thinking' && block.type !== 'toolCall') media += 1;
    }
  }
  return estimatePromptTokens(semanticPrompt(request)) + media * MEDIA_INPUT_TOKENS;
}

const positive = (value: unknown): number | undefined => typeof value === 'number' && value > 0 ? value : undefined;
/** Output set aside per request. A model's own cap (up to 128k) would refuse requests long before the limit is spent. */
export const RESERVED_OUTPUT_TOKENS = 4_096;
/** Output to set aside before sending; one longer answer may exceed the limit by its excess. */
export function reservedOutput(binding: ExecutionBinding, request: InferenceUsageRequest): number {
  if (request.kind === 'image') return 0;
  // Decision answers are a handful of short fields.
  if (request.kind === 'decision') return 512;
  return Math.min(RESERVED_OUTPUT_TOKENS, resolveEffectiveOutputTokens({
    configured: positive(request.request.options?.maxTokens) ?? positive(binding.profile.parameters.maxOutputTokens),
    declared: positive(binding.model.maxOutputTokens),
  }));
}
/** What an answered or interrupted request used; estimated when the service reported nothing. */
export function settledAmount(input: SpendAmount, outcome: Exclude<InferenceMeterOutcome, { kind: 'rejected' }>): { amount: SpendAmount; estimated: boolean } {
  if (outcome.kind === 'interrupted') return { amount: input, estimated: true };
  if (outcome.images !== undefined) return { amount: { ...input, images: outcome.images }, estimated: false };
  if (outcome.usage) return { amount: { ...outcome.usage, images: 0 }, estimated: false };
  return { amount: { ...input, output: estimatePromptTokens(outcome.text ?? '') }, estimated: true };
}
