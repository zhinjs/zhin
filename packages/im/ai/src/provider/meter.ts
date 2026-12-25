import type { AssistantMessage, TokenUsage } from '../llm/types/agent-message.js';
import type { AssistantStreamEvent } from '../llm/llm-api-runtime.js';
import { classifyProviderError, describeProviderFailure, type ProviderErrorKind } from '../llm/provider-resilience/classify.js';
import { finishFailureKind } from '../llm/bridge/finish-reason.js';
import { ProviderProtocolError } from '../providers/errors.js';
import { ProviderAdmissionError, ProviderError, type ExecutionBinding, type InferencePurpose, type ProviderCallContext } from './types.js';
import type { InferenceUsageRequest } from './usage.js';

/** One request about to be sent to a model service. */
export interface InferenceMeterCall {
  readonly binding: ExecutionBinding;
  readonly context: ProviderCallContext;
  readonly purpose?: InferencePurpose;
  readonly request: InferenceUsageRequest;
}
export type InferenceMeterOutcome =
  /** The service answered. `usage` only holds what it reported; `text` is the output for an estimate without it. */
  | Readonly<{ kind: 'answered'; usage?: InferenceMeterUsage; text?: string; images?: number }>
  /** Sent, but no usable answer came back (cancelled, timed out, broken): the service may still charge for the input. */
  | Readonly<{ kind: 'interrupted' }>
  /** Never sent, or refused by the service: nothing to charge. */
  | Readonly<{ kind: 'rejected' }>;
/** `input` includes cached tokens; `output` includes reasoning tokens. */
export interface InferenceMeterUsage {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}
export interface InferenceMeterTicket {
  /** Called exactly once and awaited before the call's result is released; must not throw. */
  settle(outcome: InferenceMeterOutcome): Promise<void>;
}
/**
 * Host accounting around every model request (language, decision and image), whoever starts it.
 * `begin` may refuse the request with a {@link ProviderBudgetError}; `undefined` leaves it unmetered.
 */
export interface InferenceMeter {
  begin(call: InferenceMeterCall): Promise<InferenceMeterTicket | undefined>;
}

export type ProviderBudgetReason =
  | 'total-cost' | 'total-tokens' | 'customer-cost' | 'customer-tokens'
  /** A cost limit applies but the model has no price, so the limit could not be enforced. */
  | 'unpriced'
  /** The spend ledger cannot be read or written while a limit applies. */
  | 'ledger-unavailable';
/** `ai.budget` refused a request before it was sent. `message` is safe to show users; `reason` is for operators. */
export class ProviderBudgetError extends ProviderAdmissionError {
  override name = 'ProviderBudgetError';
  constructor(readonly reason: ProviderBudgetReason, readonly customer?: string, options?: ErrorOptions) {
    super(describeProviderFailure('budget_exhausted'), options);
  }
}

/** Reported token counts with one meaning for every service, or `undefined` when none were reported. */
export function meteredUsage(usage: TokenUsage | undefined): InferenceMeterUsage | undefined {
  if (!usage) return undefined;
  const reported = usage.reported ? Boolean(usage.reported.input || usage.reported.output) : usage.input > 0 || usage.output > 0;
  if (!reported) return undefined;
  const cached = usage.cacheRead + usage.cacheWrite;
  // Codex app-server counts cache reads beside `input`; its total then holds them on top of input + output.
  const beside = usage.cacheRead > 0 && usage.totalTokens === usage.input + usage.output + usage.cacheRead;
  return { input: beside ? usage.input + usage.cacheRead : Math.max(usage.input, cached), output: usage.output,
    cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite };
}

function outputText(message: AssistantMessage | undefined): string {
  return (message?.content ?? []).map(block => block.type === 'text' ? block.text
    : block.type === 'thinking' ? block.thinking
      : block.type === 'toolCall' ? `${block.name}${JSON.stringify(block.arguments ?? {})}` : '').join('');
}
export function languageOutcome(message: AssistantMessage): InferenceMeterOutcome {
  const usage = meteredUsage(message.usage);
  const text = outputText(message);
  if (!usage && !text && (message.stopReason === 'error' || message.stopReason === 'aborted')) {
    return { kind: finishFailureKind(message.errorMessage) === 'safety_block' ? 'rejected' : 'interrupted' };
  }
  return { kind: 'answered', ...(usage ? { usage } : {}), text };
}
/** Failures that prove the service did no work. Anything else may be charged: a connection lost mid-answer, an answer nobody can use. */
const UNCHARGED: ReadonlySet<ProviderErrorKind> = new Set<ProviderErrorKind>([
  'rate_limit', 'quota_exhausted', 'billing', 'auth', 'bad_request', 'context_overflow', 'server', 'safety_block', 'non_json_response', 'budget_exhausted',
]);
/** What a failed request may cost: a refused or unsent one nothing, any other its input. */
export function failureOutcome(error: unknown, signal: AbortSignal): InferenceMeterOutcome {
  if (error instanceof ProviderAdmissionError || error instanceof ProviderError
    || (error instanceof ProviderProtocolError && error.code !== 'invalid-response')) return { kind: 'rejected' };
  if (signal.aborted) return { kind: 'interrupted' };
  const { kind, unsent } = classifyProviderError(error);
  return { kind: unsent || UNCHARGED.has(kind) ? 'rejected' : 'interrupted' };
}

/** Follows one stream so that a stream closed early is still charged for what it produced. */
export class StreamMeter {
  #message?: AssistantMessage;
  #text = '';
  #failure?: InferenceMeterOutcome;
  constructor(private readonly signal: AbortSignal) {}
  observe(event: AssistantStreamEvent): void {
    if (event.message) this.#message = event.message;
    if (event.error) this.fail(event.error);
    if (event.type === 'text_delta') this.#text += event.text ?? '';
    else if (event.type === 'thinking_delta') this.#text += event.thinking ?? '';
    else if (event.type === 'toolcall_delta' && event.toolCall) this.#text += JSON.stringify(event.toolCall.arguments ?? {});
  }
  fail(error: unknown): void { this.#failure ??= failureOutcome(error, this.signal); }
  outcome(): InferenceMeterOutcome {
    const final = this.#message ? languageOutcome(this.#message) : undefined;
    if (final?.kind === 'answered' && (final.usage || final.text)) return final;
    if (this.#text) return { kind: 'answered', text: this.#text };
    return this.#failure ?? final ?? { kind: 'interrupted' };
  }
}
