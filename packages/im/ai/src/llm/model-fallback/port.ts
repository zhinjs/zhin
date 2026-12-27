import type { LlmCompletionPort, StreamOptions } from "../llm-api-runtime.js";
import type { Model } from "../types/model.js";
import type { Context } from "../types/context.js";
import type { AssistantMessage } from "../types/agent-message.js";
import {
  ATTEMPT_RESILIENCE_CONTEXTS,
  ProviderRequestError,
  callerSignalForAttempt,
  createResilientCompletionPort,
  resolveProviderResilienceConfig,
  type AttemptResilienceContext,
  type ProviderErrorClassification,
} from "../provider-resilience.js";
import { ProviderProtocolError } from "../../providers/errors.js";
import {
  CONSECUTIVE_TIMEOUTS_TO_SWITCH,
  classify,
  fallbackNotice,
  modelAvailability,
  modelFallbackFailure,
  modelFallbackResetAt,
  samePool,
  type ModelAvailabilityRegistry,
  type ModelFallbackEndpoint,
  type ModelFallbackEvent,
  type ModelFallbackReason,
} from "./availability.js";
import {
  estimateRequestTokens,
  fitFor,
  pruneFallbackStreamOptions,
  sameModel,
  type FallbackCompletionOptions,
  type FallbackUnfitReason,
  type ModelFallbackTarget,
} from "./fitness.js";

const FALLBACK_ACTIVE_ENDPOINTS = new WeakMap<LlmCompletionPort, () => ModelFallbackEndpoint>();

/** Returns the endpoint currently active on a fallback completion port, if `port` was created by `createFallbackCompletionPort`. */
export function activeFallbackEndpoint(port: LlmCompletionPort | undefined): ModelFallbackEndpoint | undefined {
  return port ? FALLBACK_ACTIVE_ENDPOINTS.get(port)?.() : undefined;
}

function endpointKey(endpoint: ModelFallbackEndpoint): string {
  return JSON.stringify([endpoint.accountId, endpoint.model]);
}

interface ActiveTarget extends ModelFallbackTarget {
  /** Fallbacks run with their own execution policy; the selected model keeps the caller's. */
  readonly switched: boolean;
}

/**
 * A completion port over one purpose's ordered candidates. It sits below
 * `provider-resilience` (which still retries the selected model) and switches
 * only as described in the module comment. Once switched it stays on the
 * fallback for the rest of the operation.
 */
export function createFallbackCompletionPort(options: FallbackCompletionOptions): LlmCompletionPort {
  if (options.fallbacks.length === 0) {
    return options.onFallbackSkipped ? reportUnswitched(options) : options.primary.completion;
  }
  const registry = options.registry ?? modelAvailability;
  /** This port serves one operation; its identity counts distinct operations for global timeout skips. */
  const operation = {};
  let active: ActiveTarget = { ...options.primary, switched: false };
  /** Candidates used, unusable or passed over for the rest of this operation (by index). */
  const tried = new Set<number>();
  /** Targets whose unsupported request options are stripped after an `unsupported-parameter` rejection. */
  const pruned = new Set<string>();
  const timeouts = new Map<string, number>();
  /** Set after repeated timeouts when the attempt could not continue (its signal was aborted). */
  let pending: { readonly from: ModelFallbackEndpoint; readonly until?: number } | undefined;

  const report = (event: ModelFallbackEvent) => {
    registry.recordFallback(event);
    try {
      options.onFallback?.(event);
    } catch {
      /* Diagnostics never change the answer. */
    }
  };
  const quietly = (run: () => void) => {
    try { run(); } catch { /* Diagnostic only. */ }
  };
  const skipped = (from: ModelFallbackEndpoint, kind: ProviderErrorClassification["kind"],
    reason: "not_switching" | "exhausted" | "streamed" | "retry_forbidden") => {
    quietly(() => options.onFallbackSkipped?.(Object.freeze({ purpose: options.purpose, from, kind, reason, at: registry.now() })));
  };

  /**
   * The next configured candidate that is not skipped, resolves and can serve `context`.
   * `only`: consider just the candidates it accepts, leaving the others for a later switch
   * (a rate limit moves within the account pool only). `pass`: pass over the candidates it
   * accepts for the rest of the operation (a service-level failure skips the whole pool).
   */
  const advance = async (context: Context, filter: Readonly<{
    only?: (endpoint: ModelFallbackEndpoint) => boolean;
    pass?: (endpoint: ModelFallbackEndpoint) => boolean;
  }> = {}): Promise<ActiveTarget | undefined> => {
    for (const [index, candidate] of options.fallbacks.entries()) {
      if (tried.has(index)) continue;
      if (filter.only && !filter.only(candidate.endpoint)) continue;
      tried.add(index);
      if (filter.pass?.(candidate.endpoint)) continue;
      if (registry.unavailable(candidate.endpoint.accountId, candidate.endpoint.model)) continue;
      let resolved: Omit<ModelFallbackTarget, "endpoint">;
      try {
        resolved = await candidate.resolve();
      } catch (error) {
        quietly(() => options.onCandidateError?.(candidate.endpoint, error));
        continue;
      }
      const fit = fitFor(resolved.model, context);
      if (!fit.ok) {
        quietly(() => options.onCandidateUnfit?.(candidate.endpoint, fit.reason));
        continue;
      }
      return { endpoint: candidate.endpoint, ...resolved, switched: true };
    }
    return undefined;
  };

  const switchTo = (target: ActiveTarget, from: ModelFallbackEndpoint, reason: ModelFallbackReason, at: number, until?: number) => {
    active = target;
    report(Object.freeze({ purpose: options.purpose, from, to: target.endpoint, reason, phase: "request",
      at, ...(until !== undefined ? { fromUntil: until } : {}), notice: fallbackNotice(from, target.endpoint) }));
  };

  /**
   * A fallback in use is re-checked on every request: the transcript grows, and a request that
   * no longer fits its window must not be sent (it would 400). Compaction still budgets against
   * the selected (primary) model's window; making it follow the answering fallback is a follow-up.
   */
  const ensureFits = async (context: Context): Promise<void> => {
    while (active.switched) {
      const fit = fitFor(active.model, context);
      if (fit.ok) return;
      const from = active.endpoint;
      const target = await advance(context);
      if (!target) {
        // Worded so `isContextOverflowError` / resilience classify it as `context_overflow`
        // (no retry; the agent loop compacts and asks once more).
        throw new Error(`Estimated prompt (~${estimateRequestTokens(context)} tokens) does not fit the context window of `
          + `fallback ${from.profileId} (${active.model.contextWindow} tokens) or any later fallback`);
      }
      switchTo(target, from, "context_overflow", registry.now());
    }
  };

  /** A remaining candidate of the same account pool (same service and model) that is not being skipped. */
  const poolMember = (of: ModelFallbackEndpoint) => (endpoint: ModelFallbackEndpoint) =>
    samePool(endpoint, of) && endpoint.accountId !== of.accountId;
  const hasPoolMember = (of: ModelFallbackEndpoint) => options.fallbacks.some((candidate, index) =>
    !tried.has(index) && poolMember(of)(candidate.endpoint)
    && !registry.unavailable(candidate.endpoint.accountId, candidate.endpoint.model));

  /** The fallback's own execution policy and output limit; thinking off when the transcript requires it. */
  const invoke = (
    method: keyof LlmCompletionPort,
    target: ActiveTarget,
    context: Context,
    streamOptions: StreamOptions | undefined,
    outerResilience: AttemptResilienceContext | undefined,
  ) => {
    if (!target.switched) {
      const adapted = pruned.has(endpointKey(target.endpoint)) ? stripUnsupportedOptions(target.model, streamOptions) : streamOptions;
      return target.completion[method](target.model, context, adapted);
    }
    const fit = fitFor(target.model, context);
    // Cancel the primary attempt's timers so the fallback runs on its own fresh timeout budget
    // and never gets starved or misattributed by the primary's expiring attempt signal.
    outerResilience?.cancelAttemptTimers();
    const fallbackSignal = outerResilience ? outerResilience.callerSignal : streamOptions?.signal;
    const adaptedOptions = pruneFallbackStreamOptions(target.model, {
      ...streamOptions,
      signal: fallbackSignal,
    }, {
      noThinking: fit.ok && fit.noThinking,
    });
    // The outer resilience wrapper sets `requestTimeoutMs: 0` when forwarding; clear it so the
    // fallback's own resilience port applies a full fresh timeout budget.
    if (outerResilience || adaptedOptions.requestTimeoutMs === 0) {
      delete adaptedOptions.requestTimeoutMs;
    }
    const providerLabel = target.endpoint.serviceId ?? target.endpoint.accountId;
    const port = createResilientCompletionPort(target.completion, {
      config: resolveProviderResilienceConfig(outerResilience?.config, target.model.executionPolicy),
      timers: outerResilience?.timers,
      onEvent: outerResilience?.onEvent
        ? (event) => outerResilience.onEvent!({ ...event, provider: providerLabel })
        : undefined,
    });
    return port[method](target.model, context, adaptedOptions)
      .then(message => options.annotate ? options.annotate(message, target.endpoint) : message);
  };

  /**
   * Operation-local timeout / network / 5xx switch; a global skip only once several operations
   * fail the same way (see module comment).
   */
  const operationSkip = (endpoint: ModelFallbackEndpoint, reason: "timeout" | "network" | "server"): number | undefined => {
    if (!registry.noteOperationTimeouts({ accountId: endpoint.accountId, model: endpoint.model, operation,
      failure: reason === "timeout" ? "timeout" : "transient" })) return undefined;
    const now = registry.now();
    return registry.markUnavailable({ accountId: endpoint.accountId, model: endpoint.model, reason,
      until: modelFallbackResetAt({ kind: reason }, now) }).until;
  };

  const run =
    (method: keyof LlmCompletionPort) =>
    async (model: Model, context: Context, streamOptions?: StreamOptions): Promise<AssistantMessage> => {
      // A model other than the selected one is the caller's error; the selected port reports it.
      if (!sameModel(model, options.primary.model)) return options.primary.completion[method](model, context, streamOptions);
      if (pending && endpointKey(pending.from) === endpointKey(active.endpoint)) {
        const from = pending;
        pending = undefined;
        if (streamOptions?.retryAllowed?.() !== false) {
          const target = await advance(context, { pass: serviceFailure(from.from, "timeout") });
          if (target) switchTo(target, from.from, "timeout", registry.now(), from.until);
        }
      }
      const outerResilience = streamOptions?.signal
        ? ATTEMPT_RESILIENCE_CONTEXTS.get(streamOptions.signal)
        : undefined;
      let attemptSignal = streamOptions?.signal;
      while (true) {
        await ensureFits(context);
        const current = active;
        let streamed = false;
        const onTextDelta = streamOptions?.onTextDelta;
        const signal = attemptSignal;
        try {
          const message = await invoke(method, current, context, {
            ...streamOptions,
            signal,
            ...(onTextDelta
              ? {
                  onTextDelta: (text: string) => {
                    if (text) streamed = true;
                    onTextDelta(text);
                  },
                }
              : {}),
          }, outerResilience);
          timeouts.delete(endpointKey(current.endpoint));
          return message;
        } catch (error) {
          // An aborted signal is the caller cancelling (never switches), including a caller's own
          // `AbortSignal.timeout` (DOMException `TimeoutError`), or the resilience layer's
          // per-attempt timer, which is the provider attempt timing out and is counted below.
          const callerSignal = callerSignalForAttempt(signal);
          if (callerSignal?.aborted) throw error;
          const cause = signal?.aborted ? signal.reason : error;
          // A first-response deadline (`no_response`) is never retried by `provider-resilience`,
          // so it switches immediately on the first occurrence using the caller's signal.
          const classified = classify(cause).kind;
          const causeKind = countsAsTimeout(classified) ? "timeout" : classified;
          if (signal?.aborted && (causeKind !== "timeout" || isCallerTimeout(cause))) throw error;
          const failure = signal?.aborted ? undefined : modelFallbackFailure(error);
          // A fallback in use runs its own retries (see `invoke`): its failure is already final.
          const final = current.switched || streamOptions?.willRetry?.(error) !== true;
          let reason: ModelFallbackReason;
          let until: number | undefined;
          /** Which candidates the switch may go to (see `advance`). */
          let filter: Parameters<typeof advance>[1] = {};
          /** A cooldown applied only once the switch found a target (a 429 must not leave its pool). */
          let markOnSwitch: (() => number) | undefined;
          const now = registry.now();
          if (failure) {
            // Account level: cool down only this account; its pool's next account keeps the model.
            reason = failure.kind;
            until = registry.markUnavailable({ accountId: current.endpoint.accountId, model: current.endpoint.model,
              reason: failure.kind, until: modelFallbackResetAt(failure, now) }).until;
          } else if (!signal?.aborted && causeKind === "auth") {
            // A plain 403 (not a rejected credential): another account may be allowed. It may be a
            // gateway's content or region refusal of this request, so nothing is cooled down.
            reason = "auth";
          } else if (!signal?.aborted && causeKind === "rate_limit" && hasPoolMember(current.endpoint)) {
            // A 429 with another account of the same pool: switch now instead of waiting it out.
            reason = "rate_limit";
            const classification = classify(cause);
            markOnSwitch = () => registry.markUnavailable({ accountId: current.endpoint.accountId, model: current.endpoint.model,
              reason: "rate_limit", until: modelFallbackResetAt(classification, now) }).until;
            filter = { only: poolMember(current.endpoint) };
          } else if (causeKind === "network" || causeKind === "server") {
            // Same-model retries first (#1250 fallback-skips-network-and-5xx): switch on the request they give up on.
            if (!final) throw error;
            reason = causeKind;
            until = operationSkip(current.endpoint, causeKind);
            filter = { pass: serviceFailure(current.endpoint, causeKind) };
          } else if (classified === "no_response") {
            timeouts.delete(endpointKey(current.endpoint));
            reason = "timeout";
            until = operationSkip(current.endpoint, "timeout");
            filter = { pass: serviceFailure(current.endpoint, "timeout") };
          } else if (!signal?.aborted && isUnsupportedParameterError(cause)) {
            // Protocol mismatch: strip the options the model declares unsupported and ask it once
            // more; otherwise pass it over for this request. Nothing is cooled down.
            const key = endpointKey(current.endpoint);
            // A fallback in use already runs without them (`pruneFallbackStreamOptions`).
            if (!current.switched && !pruned.has(key) && hasUnsupportedOptions(current.model, streamOptions)
              && !streamed && streamOptions?.retryAllowed?.() !== false) {
              pruned.add(key);
              continue;
            }
            reason = "unsupported_parameter";
            // A model-level mismatch: the other keys of the same pool would reject it the same way.
            filter = { pass: (endpoint) => samePool(endpoint, current.endpoint) };
          } else {
            if (causeKind !== "timeout") {
              if (final) skipped(current.endpoint, causeKind, "not_switching");
              throw error;
            }
            const key = endpointKey(current.endpoint);
            const count = (timeouts.get(key) ?? 0) + 1;
            timeouts.set(key, count);
            // A one-off timeout keeps the same-model retry of provider-resilience.
            if (count < CONSECUTIVE_TIMEOUTS_TO_SWITCH) {
              if (final && !signal?.aborted) skipped(current.endpoint, causeKind, "not_switching");
              throw error;
            }
            timeouts.delete(key);
            reason = "timeout";
            until = operationSkip(current.endpoint, "timeout");
            filter = { pass: serviceFailure(current.endpoint, "timeout") };
          }
          // Text already reached the user, or the caller forbids another attempt: no switch.
          if (streamed || streamOptions?.retryAllowed?.() === false) {
            skipped(current.endpoint, causeKind, streamed ? "streamed" : "retry_forbidden");
            throw error;
          }
          // The attempt's signal is gone (resilience timer): for retried timeouts that still have
          // a retry left, the next attempt switches; for `no_response` or the final retry, switch
          // immediately with the caller's signal rather than letting the attempt fail without fallback.
          if (signal?.aborted) {
            if (classified !== "no_response" && streamOptions?.willRetry?.(error) === true) {
              pending = { from: current.endpoint, ...(until !== undefined ? { until } : {}) };
              throw error;
            }
            attemptSignal = callerSignal;
          }
          const target = await advance(context, filter);
          if (!target) {
            skipped(current.endpoint, causeKind, "exhausted");
            throw error;
          }
          if (markOnSwitch) until = markOnSwitch();
          switchTo(target, current.endpoint, reason, now, until);
        }
      }
    };

  const fallbackPort = Object.freeze({ complete: run("complete"), completeSimple: run("completeSimple") });
  FALLBACK_ACTIVE_ENDPOINTS.set(fallbackPort, () => active.endpoint);
  return fallbackPort;
}

/**
 * The selected model's port when the purpose has no fallback left: it only reports a final failure
 * as not switched (`no_fallbacks`, or `exhausted` when the selection already used the fallbacks up).
 */
function reportUnswitched(options: FallbackCompletionOptions): LlmCompletionPort {
  const registry = options.registry ?? modelAvailability;
  const run =
    (method: keyof LlmCompletionPort) =>
    async (model: Model, context: Context, streamOptions?: StreamOptions): Promise<AssistantMessage> => {
      try {
        return await options.primary.completion[method](model, context, streamOptions);
      } catch (error) {
        const signal = streamOptions?.signal;
        if (!signal?.aborted && sameModel(model, options.primary.model) && streamOptions?.willRetry?.(error) !== true) {
          try {
            options.onFallbackSkipped?.(Object.freeze({ purpose: options.purpose, from: options.primary.endpoint,
              kind: classify(error).kind, reason: options.emptyFallbacksReason ?? "no_fallbacks", at: registry.now() }));
          } catch { /* Diagnostic only. */ }
        }
        throw error;
      }
    };
  const fallbackPort = Object.freeze({ complete: run("complete"), completeSimple: run("completeSimple") });
  FALLBACK_ACTIVE_ENDPOINTS.set(fallbackPort, () => options.primary.endpoint);
  return fallbackPort;
}

/** Failure kinds that count toward {@link CONSECUTIVE_TIMEOUTS_TO_SWITCH}. */
function countsAsTimeout(kind: ProviderErrorClassification["kind"]): boolean {
  return kind === "timeout" || kind === "no_response";
}

/** `AbortSignal.timeout()` aborts with a DOMException named `TimeoutError`: the caller's own deadline. */
function isCallerTimeout(reason: unknown): boolean {
  return typeof DOMException !== "undefined" && reason instanceof DOMException && reason.name === "TimeoutError";
}

/** Whether `error` (or the cause wrapped by `ProviderRequestError`) is a protocol `unsupported-parameter` rejection. */
function isUnsupportedParameterError(error: unknown): boolean {
  const inner = error instanceof ProviderRequestError ? error.cause : error;
  if (inner instanceof ProviderProtocolError) return inner.code === "unsupported-parameter";
  return Boolean(
    inner && typeof inner === "object"
    && (inner as { readonly code?: unknown }).code === "unsupported-parameter",
  );
}


/**
 * Candidates a service-level failure of `from` passes over: every account of its service for a
 * network failure (the service cannot be reached), its account pool (same model) for 5xx and
 * timeouts (another model of the service may still answer).
 */
function serviceFailure(from: ModelFallbackEndpoint, kind: "network" | "server" | "timeout"): (endpoint: ModelFallbackEndpoint) => boolean {
  return (endpoint) => from.serviceId !== undefined && endpoint.serviceId === from.serviceId
    && (kind === "network" || endpoint.model === from.model);
}

/** Whether the caller's options carry any option `model` declares unsupported. */
function hasUnsupportedOptions(model: Pick<Model, "unsupportedRequestOptions">, options: StreamOptions | undefined): boolean {
  return Boolean(options && model.unsupportedRequestOptions?.some(key => (key as string) !== "signal"
    && (options as Record<string, unknown>)[key] !== undefined));
}

/** The caller's options without those `model` declares unsupported. */
function stripUnsupportedOptions(model: Pick<Model, "unsupportedRequestOptions">, options: StreamOptions | undefined): StreamOptions | undefined {
  if (!options || !model.unsupportedRequestOptions?.length) return options;
  const adapted = { ...options } as Record<string, unknown>;
  for (const key of model.unsupportedRequestOptions) if ((key as string) !== "signal") delete adapted[key];
  return adapted as StreamOptions;
}
