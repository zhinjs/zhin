import { computeBackoffDelay, sleep } from "@zhin.js/kernel";
import { finishFailureKind } from "../bridge/finish-reason.js";
import type { AssistantMessage } from "../types/agent-message.js";
import type { Context } from "../types/context.js";
import type { Model } from "../types/model.js";
import type { LlmCompletionPort, StreamOptions } from "../llm-api-runtime.js";
import {
  ATTEMPT_CALLER_SIGNALS,
  ATTEMPT_RESILIENCE_CONTEXTS,
  AttemptTimeoutError,
  DEFAULT_PROVIDER_RESILIENCE,
  EmptyResponseError,
  FirstResponseTimeoutError,
  ProviderRequestError,
  callerSignalForAttempt,
  classifyProviderError,
  inspectReply,
  type ProviderResilienceConfig,
  type ProviderResilienceEvent,
} from "./classify.js";

/** Timer seam for the per-attempt timeout; evals inject a virtual clock. */
export interface ProviderTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const REAL_TIMERS: ProviderTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) =>
    clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface ResilientCompletionOptions {
  readonly config?: ProviderResilienceConfig;
  readonly onEvent?: (event: ProviderResilienceEvent) => void;
  /** Injected for tests. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly random?: () => number;
  /** Timers for the per-attempt timeout. Defaults to the real `setTimeout`. */
  readonly timers?: ProviderTimers;
}

export function resolveProviderResilienceConfig(
  ...layers: ReadonlyArray<ProviderResilienceConfig | undefined>
): Required<ProviderResilienceConfig> {
  const resolved: Required<ProviderResilienceConfig> = {
    ...DEFAULT_PROVIDER_RESILIENCE,
  };
  for (const layer of layers) {
    if (!layer) continue;
    for (const key of Object.keys(resolved) as Array<
      keyof ProviderResilienceConfig
    >) {
      const value = layer[key];
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
        resolved[key] = Math.floor(value);
      }
    }
  }
  return resolved;
}

/**
 * Decorate a completion port with same-model retry and timeout. The returned port issues
 * at most `(1 + maxRetries + emptyReplyRetries)` requests per model.
 */
export function createResilientCompletionPort(
  base: LlmCompletionPort,
  options: ResilientCompletionOptions = {}
): LlmCompletionPort {
  const config = resolveProviderResilienceConfig(options.config);
  const wait = options.sleep ?? sleep;
  const timers = options.timers ?? REAL_TIMERS;
  const reportEvent = (event: ProviderResilienceEvent): void => {
    // Diagnostics must not replace provider outcomes or control retry admission.
    try {
      options.onEvent?.(event);
    } catch {
      /* The caller owns its diagnostic sink. */
    }
  };

  async function attempt(
    call: "complete" | "completeSimple",
    model: Model,
    context: Context,
    streamOptions: StreamOptions | undefined,
    attemptNumber: number,
    onDelegate?: () => void
  ): Promise<AssistantMessage> {
    const callerSignal = streamOptions?.signal;
    const timeoutMs =
      streamOptions?.requestTimeoutMs ?? config.requestTimeoutMs;
    const firstResponseMs = config.firstResponseTimeoutMs;
    const controller =
      timeoutMs > 0 || firstResponseMs > 0 ? new AbortController() : undefined;
    let timer =
      controller && timeoutMs > 0
        ? timers.setTimeout(
            () => controller.abort(new AttemptTimeoutError(timeoutMs)),
            timeoutMs
          )
        : undefined;
    let firstTimer =
      controller && firstResponseMs > 0
        ? timers.setTimeout(
            () => controller.abort(new FirstResponseTimeoutError(firstResponseMs)),
            firstResponseMs
          )
        : undefined;
    let delegated = false;
    const clearTimers = (): void => {
      if (timer !== undefined) {
        timers.clearTimeout(timer);
        timer = undefined;
      }
      if (firstTimer !== undefined) {
        timers.clearTimeout(firstTimer);
        firstTimer = undefined;
      }
    };
    const cancelAttemptTimers = (): void => {
      delegated = true;
      onDelegate?.();
      clearTimers();
    };
    // The transport reports response headers / the first stream event; text also proves a response.
    const responded = (): void => {
      if (firstTimer !== undefined) {
        timers.clearTimeout(firstTimer);
        firstTimer = undefined;
      }
    };
    const signal = controller
      ? callerSignal
        ? AbortSignal.any([callerSignal, controller.signal])
        : controller.signal
      : callerSignal;
    if (controller && signal) {
      ATTEMPT_CALLER_SIGNALS.set(signal, callerSignal);
      ATTEMPT_RESILIENCE_CONTEXTS.set(signal, {
        callerSignal,
        cancelAttemptTimers,
        timers,
        config,
        onEvent: options.onEvent,
      });
    }
    const onTextDelta = streamOptions?.onTextDelta;
    const onResponseStart = streamOptions?.onResponseStart;
    try {
      // This wrapper owns retries; stop the SDK from multiplying them.
      const message = await base[call](model, context, {
        ...streamOptions,
        signal,
        maxRetries: 0,
        requestTimeoutMs: 0,
        onResponseStart: () => {
          responded();
          onResponseStart?.();
        },
        // Presence of `onTextDelta` selects streaming downstream: never add one.
        ...(onTextDelta
          ? {
              onTextDelta: (text: string) => {
                responded();
                onTextDelta(text);
              },
            }
          : {}),
      });
      const invalid = inspectReply(message);
      if (invalid) throw invalid;
      return message;
    } catch (error) {
      if (!delegated && controller?.signal.aborted && !callerSignal?.aborted) {
        const reason: unknown = controller.signal.reason;
        const isAbortFromAttempt = error === reason
          || (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'));
        if (isAbortFromAttempt) {
          if (reason instanceof FirstResponseTimeoutError || reason instanceof AttemptTimeoutError) {
            reportEvent({
              type: "timeout",
              model: model.id,
              attempt: attemptNumber,
              phase: reason instanceof FirstResponseTimeoutError ? "first_response" : "request",
              timeoutMs: reason instanceof FirstResponseTimeoutError ? reason.timeoutMs : timeoutMs,
            });
          }
          throw reason;
        }
      }
      throw error;
    } finally {
      clearTimers();
    }
  }

  async function run(
    call: "complete" | "completeSimple",
    model: Model,
    context: Context,
    streamOptions?: StreamOptions
  ): Promise<AssistantMessage> {
    const signal = streamOptions?.signal;
    const explicitTimeout = streamOptions?.requestTimeoutMs;
    // Admission errors belong outside retry classification: the request was not submitted.
    if (explicitTimeout !== undefined && (!Number.isInteger(explicitTimeout) || explicitTimeout < 0 || explicitTimeout > 2_147_483_647)) {
      throw new RangeError("Invalid requestTimeoutMs");
    }
    let attempts = 0,
      retries = 0,
      emptyRetries = 0;
    /** Whether a failure of this attempt with `error` is retried on the same model (mirrors the catch below). */
    const willRetry = (error: unknown): boolean => {
      if (signal?.aborted || streamOptions?.retryAllowed?.() === false) return false;
      const info = classifyProviderError(error);
      if (!info.retryable || info.kind === "no_response") return false;
      const budgetLeft = error instanceof EmptyResponseError
        ? emptyRetries < config.emptyReplyRetries
        : retries < config.maxRetries;
      const retryAfterTooLong = info.retryAfterMs !== undefined && info.retryAfterMs > config.maxRetryAfterMs;
      return budgetLeft && !retryAfterTooLong;
    };
    const attemptOptions: StreamOptions = { ...streamOptions, willRetry };
    while (true) {
      attempts++;
      let delegated = false;
      try {
        const reply = await attempt(call, model, context, attemptOptions, attempts, () => {
          delegated = true;
        });
        if (
          reply.stopReason === "error" &&
          finishFailureKind(reply.errorMessage) === "safety_block"
        ) {
          reportEvent({
            type: "refused",
            model: model.id,
            kind: "safety_block",
            error: reply.errorMessage ?? "",
          });
        }
        return reply;
      } catch (error) {
        if (signal?.aborted || delegated) throw error;
        const info = classifyProviderError(error);
        const quotaOrBilling =
          info.kind === "quota_exhausted" || info.kind === "billing";
        const message = error instanceof Error ? error.message : String(error);
        if (streamOptions?.retryAllowed?.() === false) {
          if (quotaOrBilling) {
            reportEvent({
              type: "give_up",
              model: model.id,
              kind: info.kind,
              error: message,
            });
            throw new ProviderRequestError(info.kind, attempts, error);
          }
          throw error;
        }
        // A hung service is not re-asked on the same model. The failure is reported as `no_response`;
        // whether to switch models is the caller's decision, where it counts toward the
        // consecutive-timeout switch like a whole-request timeout (no switching here).
        if (info.kind === "no_response") {
          reportEvent({
            type: "give_up",
            model: model.id,
            kind: info.kind,
            error: message,
          });
          throw new ProviderRequestError(info.kind, attempts, error);
        }
        if (!info.retryable && !quotaOrBilling) throw error;
        const isEmpty = error instanceof EmptyResponseError;
        const budgetLeft = isEmpty
          ? emptyRetries < config.emptyReplyRetries
          : retries < config.maxRetries;
        const retryAfterTooLong =
          info.retryAfterMs !== undefined &&
          info.retryAfterMs > config.maxRetryAfterMs;
        if (info.retryable && budgetLeft && !retryAfterTooLong) {
          const delayMs = isEmpty
            ? 0
            : info.retryAfterMs ?? computeBackoffDelay(retries, config, options.random);
          if (isEmpty) emptyRetries++;
          else retries++;
          reportEvent({
            type: "retry",
            model: model.id,
            attempt: attempts,
            kind: info.kind,
            delayMs,
            error: message,
          });
          await wait(delayMs, signal);
          continue;
        }
        // Preserve the existing empty-reply recovery and quota/billing explanations.
        if (isEmpty) return error.reply;
        reportEvent({
          type: "give_up",
          model: model.id,
          kind: info.kind,
          error: message,
        });
        throw new ProviderRequestError(info.kind, attempts, error);
      }
    }
  }

  return {
    complete: (model, context, streamOptions) =>
      run("complete", model, context, streamOptions),
    completeSimple: (model, context, streamOptions) =>
      run("completeSimple", model, context, streamOptions),
  };
}
