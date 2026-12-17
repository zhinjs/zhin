import type { LlmCompletionPort, StreamOptions } from "../llm-api-runtime.js";
import type { ProviderErrorClassification } from "../provider-resilience.js";
import type { Model, ModelInputModality } from "../types/model.js";
import type { Context } from "../types/context.js";
import type { AgentMessage, AssistantMessage } from "../types/agent-message.js";
import type { ContentBlock } from "../types/content-block.js";
import { estimateAgentMessagesTokens } from "../../compaction/agent-message-tokens.js";
import { estimateTextTokens } from "../../compaction/token-counter.js";
import type {
  ModelAvailabilityRegistry,
  ModelFallbackEndpoint,
  ModelFallbackEvent,
} from "./availability.js";

/** One resolved purpose candidate: the selected model and its completion port. */
export interface ModelFallbackTarget {
  readonly endpoint: ModelFallbackEndpoint;
  readonly model: Model;
  readonly completion: LlmCompletionPort;
}

/** A configured fallback, resolved (and validated) only when it is about to be used. */
export interface ModelFallbackCandidate {
  readonly endpoint: ModelFallbackEndpoint;
  resolve(): Promise<Omit<ModelFallbackTarget, "endpoint">>;
}

/** Why a fallback cannot serve one request; it is passed over, not marked unavailable. */
export type FallbackUnfitReason = "input" | "context_window" | "transcript";

export interface FallbackCompletionOptions {
  readonly purpose: string;
  /** The model the caller selected; calls must pass this model. */
  readonly primary: ModelFallbackTarget;
  /** Ordered fallbacks after `primary`. */
  readonly fallbacks: readonly ModelFallbackCandidate[];
  readonly registry?: ModelAvailabilityRegistry;
  readonly onFallback?: (event: ModelFallbackEvent) => void;
  /** A fallback that cannot be resolved is skipped; this only reports it. */
  readonly onCandidateError?: (endpoint: ModelFallbackEndpoint, error: unknown) => void;
  /** A fallback that cannot serve this request is skipped; this only reports it. */
  readonly onCandidateUnfit?: (endpoint: ModelFallbackEndpoint, reason: FallbackUnfitReason) => void;
  /**
   * A failed request that does not switch (#1250 fallback-skips-network-and-5xx), reported once per
   * final failure (one the same-model retries will not re-ask). `reason`: `no_fallbacks` (none
   * configured), `not_switching` (the failure class does not switch, or a single timeout),
   * `exhausted` (every fallback was used, is being skipped, or cannot serve the request),
   * `streamed` (text already reached the user), `retry_forbidden` (the caller allows no other attempt).
   */
  readonly onFallbackSkipped?: (event: Readonly<{
    purpose: string;
    /** The model whose failure was not switched. */
    from: ModelFallbackEndpoint;
    /** Classified failure (`network`, `server`, `rate_limit`, ...). */
    kind: ProviderErrorClassification["kind"];
    reason: "no_fallbacks" | "not_switching" | "exhausted" | "streamed" | "retry_forbidden";
    /** Epoch ms. */
    at: number;
  }>) => void;
  /** Reason reported when `fallbacks` is empty: `exhausted` when the selection already used them up. Default `no_fallbacks`. */
  readonly emptyFallbacksReason?: "no_fallbacks" | "exhausted";
  /** Attribute a fallback's answer (e.g. map its account id to the id usage reports use). */
  readonly annotate?: (message: AssistantMessage, endpoint: ModelFallbackEndpoint) => AssistantMessage;
}

export function sameModel(a: Model, b: Model): boolean {
  return a === b || (a.id === b.id && a.provider === b.provider && a.api === b.api);
}

const MEDIA_TYPES = new Set<string>(["image", "audio", "video", "file"]);

/** Input modalities the transcript sends (media in user content, `media` and tool results). */
export function requiredInputModalities(context: Context): ReadonlySet<ModelInputModality> {
  const needed = new Set<ModelInputModality>();
  const scan = (blocks: readonly ContentBlock[] | undefined) => {
    for (const block of blocks ?? []) if (MEDIA_TYPES.has(block.type)) needed.add(block.type as ModelInputModality);
  };
  for (const message of context.messages) {
    if (message.role !== "user" && message.role !== "toolResult") continue;
    const content = (message as { content?: unknown }).content;
    if (Array.isArray(content)) scan(content as ContentBlock[]);
    scan((message as { media?: ContentBlock[] }).media);
  }
  return needed;
}

/** Estimated prompt size (messages, system prompt, tool names and descriptions); not a billing value. */
export function estimateRequestTokens(context: Context): number {
  return estimateAgentMessagesTokens(context.messages as AgentMessage[]) + estimateTextTokens(context.systemPrompt ?? "")
    + (context.tools ?? []).reduce((sum, tool) => sum + estimateTextTokens(`${tool.name} ${tool.description ?? ""}`), 0);
}

const MISTRAL_MODEL = /(?:^|[/:._-])(?:mistral|codestral|magistral|devstral|ministral|pixtral)/i;
const MISTRAL_TOOL_ID = /^[A-Za-z0-9]{9}$/;

/**
 * Whether the open tool loop (assistant tool calls after the last user message) can be sent
 * to `target` as is: `ok`; `no-thinking` (Anthropic with thinking needs signed thinking on
 * every tool-use turn, so send this request without thinking); or `skip` (Gemini needs a
 * `thoughtSignature` on tool calls, Mistral 9-character tool ids).
 */
export function fallbackTranscriptFit(target: Model, context: Context): "ok" | "no-thinking" | "skip" {
  const messages = context.messages;
  let start = messages.length;
  while (start > 0 && messages[start - 1]!.role !== "user") start--;
  const turns = messages.slice(start).filter((message): message is AssistantMessage => message.role === "assistant")
    .filter(message => message.content.some(block => block.type === "toolCall"));
  if (!turns.length) return "ok";
  const calls = turns.flatMap(message => message.content.filter(block => block.type === "toolCall"));
  if (MISTRAL_MODEL.test(target.id) && calls.some(call => !MISTRAL_TOOL_ID.test(call.id))) return "skip";
  if (target.promptFamily === "google" && calls.some(call =>
    !call.providerOptions?.google?.thoughtSignature && !call.providerOptions?.vertex?.thoughtSignature)) return "skip";
  if (target.promptFamily === "anthropic" && target.reasoning === true && turns.some(message => !message.content.some(block =>
    block.type === "thinking" && Boolean(block.providerOptions?.anthropic?.signature || block.providerOptions?.anthropic?.redactedData)))) {
    return "no-thinking";
  }
  return "ok";
}

/** Whether `target` can serve this request, and with which adjustments. */
export function fitFor(target: Model, context: Context): { readonly ok: true; readonly noThinking: boolean } | { readonly ok: false; readonly reason: FallbackUnfitReason } {
  const inputs = new Set(target.input ?? ["text"]);
  for (const modality of requiredInputModalities(context)) if (!inputs.has(modality)) return { ok: false, reason: "input" };
  if (target.contextWindow > 0 && estimateRequestTokens(context) > target.contextWindow) return { ok: false, reason: "context_window" };
  const transcript = fallbackTranscriptFit(target, context);
  if (transcript === "skip") return { ok: false, reason: "transcript" };
  return { ok: true, noThinking: transcript === "no-thinking" };
}

/**
 * Adapt caller `StreamOptions` for a fallback target model:
 * - Clamp `maxTokens` to the fallback model's declared limit.
 * - Disable thinking when the open tool-loop transcript requires it (`noThinking`).
 * - Omit framework-generated prompt cache routing hints when the fallback driver owns cache routing.
 * - Strip any request option declared in `target.unsupportedRequestOptions`.
 */
export function pruneFallbackStreamOptions(
  target: Pick<Model, "maxTokens" | "promptCacheRouting" | "unsupportedRequestOptions">,
  streamOptions: StreamOptions | undefined,
  adjustments: Readonly<{ noThinking?: boolean }> = {},
): StreamOptions {
  const adapted: StreamOptions = { ...streamOptions };
  if (adapted.maxTokens !== undefined && target.maxTokens > 0) {
    adapted.maxTokens = Math.min(adapted.maxTokens, target.maxTokens);
  }
  if (adjustments.noThinking) {
    adapted.thinkingLevel = "off";
  }
  if (target.promptCacheRouting === "driver") {
    delete adapted.promptCacheKey;
    delete adapted.promptCacheRetention;
  }
  if (target.unsupportedRequestOptions?.length) {
    const mutable = adapted as Record<string, unknown>;
    for (const key of target.unsupportedRequestOptions) {
      if ((key as string) === "signal") continue;
      delete mutable[key];
    }
  }
  return adapted;
}
