import type { Usage } from '@zhin.js/ai';
import type { AgentOutputElement } from '../outbound/agent-output.js';
import { TriggerTimeoutError } from '../turn/trigger-cancelled-error.js';
import type { TurnOutcome } from '../turn/turn-ingress.js';
import {
  buildTurnPlan,
  routeTurn,
  type BuildTurnPlanInput,
  type RouteTurnOptions,
  type TurnPlan,
  type TurnRouteResult,
} from './turn-planner.js';
import {
  normalizeTurnTrigger,
  type TurnTrigger,
  type TurnTriggerInput,
} from './turn-trigger.js';
import type { WorkingModeOverrides, WorkingModeSpec } from './working-mode.js';

export type TurnGateDecision =
  | Readonly<{ allow: true }>
  | Readonly<{ allow: false; reason: string }>;

export type TurnSuspensionReason =
  | 'approval_required'
  | 'question_pending'
  | 'tool_continuation'
  | 'external_wait'
  | 'user_input_required'
  | (string & {});

/** Metadata returned on a suspended turn so the caller can release the Mailbox lane immediately. */
export interface TurnSuspensionMetadata {
  readonly suspensionId: string;
  readonly turnId: string;
  readonly sessionKey: string;
  readonly reason: TurnSuspensionReason;
  readonly releaseMailboxLane: true;
  readonly resumeTriggerKind: 'resume';
  readonly expiresAt?: number;
  readonly prompt?: string;
  readonly toolCallId?: string;
  readonly toolName?: string;
  readonly checkpointId?: string;
  readonly payload?: Readonly<Record<string, unknown>>;
}

export interface PipelineErrorInfo {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly cause?: unknown;
}

export type PipelineExecuteResult =
  | Readonly<{
      status: 'completed';
      output?: readonly AgentOutputElement[];
      replyText?: string;
      usage?: Usage;
      contentProvenance?: 'clean';
      metadata?: Readonly<Record<string, unknown>>;
    }>
  | Readonly<{
      status: 'silent';
      reason: string;
      usage?: Usage;
    }>
  | Readonly<{
      status: 'suspended';
      suspension: Omit<TurnSuspensionMetadata, 'turnId' | 'sessionKey' | 'releaseMailboxLane' | 'resumeTriggerKind'> & {
        readonly turnId?: string;
        readonly sessionKey?: string;
        readonly releaseMailboxLane?: boolean;
        readonly resumeTriggerKind?: 'resume';
      };
      partialOutput?: readonly AgentOutputElement[];
      usage?: Usage;
    }>
  | Readonly<{
      status: 'failed';
      error: Readonly<{
        code: string;
        message: string;
        retryable?: boolean;
        cause?: unknown;
      }>;
      usage?: Usage;
    }>;

export interface PipelineCompletedOutcome {
  readonly status: 'completed';
  readonly trigger: TurnTrigger;
  readonly plan: TurnPlan;
  readonly mode: WorkingModeSpec;
  readonly output: readonly AgentOutputElement[];
  readonly replyText?: string;
  readonly usage?: Usage;
  readonly contentProvenance?: 'clean';
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface PipelineSilentOutcome {
  readonly status: 'silent';
  readonly stage: 'gate' | 'execute';
  readonly reason: string;
  readonly trigger: TurnTrigger;
  readonly plan?: TurnPlan;
  readonly mode?: WorkingModeSpec;
  readonly usage?: Usage;
}

export interface PipelineSuspendedOutcome {
  readonly status: 'suspended';
  readonly trigger: TurnTrigger;
  readonly plan: TurnPlan;
  readonly mode: WorkingModeSpec;
  readonly suspension: TurnSuspensionMetadata;
  readonly partialOutput?: readonly AgentOutputElement[];
  readonly usage?: Usage;
}

export interface PipelineFailedOutcome {
  readonly status: 'failed';
  readonly stage: 'gate' | 'route' | 'plan' | 'execute';
  readonly trigger: TurnTrigger;
  readonly plan?: TurnPlan;
  readonly mode?: WorkingModeSpec;
  readonly error: PipelineErrorInfo;
  readonly usage?: Usage;
}

export type PipelineTurnOutcome =
  | PipelineCompletedOutcome
  | PipelineSilentOutcome
  | PipelineSuspendedOutcome
  | PipelineFailedOutcome;

export interface TurnPlanStageInput {
  readonly trigger: TurnTrigger;
  readonly route: TurnRouteResult;
  readonly turnId?: string;
  readonly traceId?: string;
  readonly signal?: AbortSignal;
}

export interface TurnExecuteStageInput {
  readonly trigger: TurnTrigger;
  readonly route: TurnRouteResult;
  readonly plan: TurnPlan;
  readonly mode: WorkingModeSpec;
  readonly signal: AbortSignal;
}

export interface TurnSettleMeta {
  readonly trigger: TurnTrigger;
  readonly route?: TurnRouteResult;
  readonly plan?: TurnPlan;
  readonly mode?: WorkingModeSpec;
  readonly durationMs: number;
}

export interface TurnSettleHandlers {
  readonly completed?: (outcome: PipelineCompletedOutcome, meta: TurnSettleMeta) => void | Promise<void>;
  readonly silent?: (outcome: PipelineSilentOutcome, meta: TurnSettleMeta) => void | Promise<void>;
  readonly suspended?: (outcome: PipelineSuspendedOutcome, meta: TurnSettleMeta) => void | Promise<void>;
  readonly failed?: (outcome: PipelineFailedOutcome, meta: TurnSettleMeta) => void | Promise<void>;
  readonly always?: (outcome: PipelineTurnOutcome, meta: TurnSettleMeta) => void | Promise<void>;
}

export type TurnSettleHook =
  | ((outcome: PipelineTurnOutcome, meta: TurnSettleMeta) => void | Promise<void>)
  | TurnSettleHandlers;

export interface TurnPipelinePorts {
  readonly gate?: (trigger: TurnTrigger) => TurnGateDecision | Promise<TurnGateDecision>;
  readonly route?: (trigger: TurnTrigger) => TurnRouteResult | Promise<TurnRouteResult>;
  readonly routeOptions?: RouteTurnOptions;
  readonly plan?: (input: TurnPlanStageInput) => TurnPlan | Promise<TurnPlan>;
  readonly planOptions?: (
    trigger: TurnTrigger,
    route: TurnRouteResult,
  ) => Omit<BuildTurnPlanInput, 'trigger' | 'route'>;
  readonly execute: (input: TurnExecuteStageInput) => PipelineExecuteResult | Promise<PipelineExecuteResult>;
  readonly settle?: TurnSettleHook;
}

export interface TurnPipelineRunOptions {
  readonly signal?: AbortSignal;
  readonly turnId?: string;
  readonly traceId?: string;
  readonly modeOverrides?: WorkingModeOverrides;
}

export interface TurnPipeline {
  run(input: TurnTrigger | TurnTriggerInput, options?: TurnPipelineRunOptions): Promise<PipelineTurnOutcome>;
}

/** Converts an existing `TurnOutcome` from `executeAgentTurn` into a `PipelineExecuteResult`. */
export function pipelineResultFromTurnOutcome(
  outcome: TurnOutcome,
  options?: Readonly<{ silentOnEmpty?: boolean }>,
): PipelineExecuteResult {
  switch (outcome.status) {
    case 'completed':
      if (options?.silentOnEmpty && outcome.output.length === 0) {
        return Object.freeze({
          status: 'silent' as const,
          reason: 'empty_output',
          usage: outcome.usage,
        });
      }
      return Object.freeze({
        status: 'completed' as const,
        output: outcome.output,
        usage: outcome.usage,
        ...(outcome.contentProvenance ? { contentProvenance: outcome.contentProvenance } : {}),
      });
    case 'failed':
      return Object.freeze({
        status: 'failed' as const,
        error: outcome.error,
        usage: outcome.usage,
      });
    case 'cancelled':
      return Object.freeze({
        status: 'failed' as const,
        error: Object.freeze({
          code: 'cancelled',
          message: outcome.reason,
          retryable: false,
        }),
        usage: outcome.usage,
      });
    case 'budget_exceeded':
      return Object.freeze({
        status: 'failed' as const,
        error: Object.freeze({
          code: 'budget_exceeded',
          message: outcome.budget,
          retryable: false,
        }),
        usage: outcome.usage,
      });
  }
}

function toPipelineError(error: unknown, executionSignal?: AbortSignal): PipelineErrorInfo {
  if (error instanceof TriggerTimeoutError || executionSignal?.reason instanceof TriggerTimeoutError) {
    const timeoutError = error instanceof TriggerTimeoutError
      ? error
      : executionSignal?.reason as TriggerTimeoutError;
    return Object.freeze({
      code: 'turn_timeout',
      message: timeoutError.message,
      retryable: false,
      cause: error,
    });
  }
  if (executionSignal?.aborted) {
    return Object.freeze({
      code: 'turn_aborted',
      message: error instanceof Error ? error.message : String(executionSignal.reason ?? 'Turn aborted'),
      retryable: false,
      cause: error,
    });
  }
  const rawCode = error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : 'turn_execution_failed';
  return Object.freeze({
    code: rawCode,
    message: error instanceof Error ? error.message : String(error),
    retryable: true,
    cause: error,
  });
}

function normalizeSuspension(
  raw: Extract<PipelineExecuteResult, { status: 'suspended' }>['suspension'],
  plan: TurnPlan,
): TurnSuspensionMetadata {
  const suspensionId = raw.suspensionId?.trim();
  if (!suspensionId) {
    throw new TypeError('Suspended turn must provide a non-empty suspensionId');
  }
  return Object.freeze({
    ...raw,
    suspensionId,
    turnId: raw.turnId?.trim() || plan.turnId,
    sessionKey: raw.sessionKey?.trim() || plan.sessionKey,
    releaseMailboxLane: true as const,
    resumeTriggerKind: 'resume' as const,
    ...(raw.payload ? { payload: Object.freeze({ ...raw.payload }) } : {}),
  });
}

async function runSettleHook(
  hook: TurnSettleHook | undefined,
  outcome: PipelineTurnOutcome,
  meta: TurnSettleMeta,
): Promise<void> {
  if (!hook) return;
  const frozenMeta = Object.freeze(meta);
  if (typeof hook === 'function') {
    await hook(outcome, frozenMeta);
    return;
  }
  switch (outcome.status) {
    case 'completed':
      await hook.completed?.(outcome, frozenMeta);
      break;
    case 'silent':
      await hook.silent?.(outcome, frozenMeta);
      break;
    case 'suspended':
      await hook.suspended?.(outcome, frozenMeta);
      break;
    case 'failed':
      await hook.failed?.(outcome, frozenMeta);
      break;
  }
  await hook.always?.(outcome, frozenMeta);
}

/**
 * Creates the canonical 5-stage `TurnPipeline` (`gate -> route -> plan -> execute -> settle`).
 */
export function createTurnPipeline(ports: TurnPipelinePorts): TurnPipeline {
  return Object.freeze({
    async run(
      input: TurnTrigger | TurnTriggerInput,
      options: TurnPipelineRunOptions = {},
    ): Promise<PipelineTurnOutcome> {
      const startedAt = Date.now();
      const trigger = normalizeTurnTrigger(input);
      let route: TurnRouteResult | undefined;
      let plan: TurnPlan | undefined;

      const settleAndReturn = async (outcome: PipelineTurnOutcome): Promise<PipelineTurnOutcome> => {
        const frozenOutcome = Object.freeze(outcome);
        await runSettleHook(ports.settle, frozenOutcome, {
          trigger,
          ...(route ? { route } : {}),
          ...(plan ? { plan } : {}),
          ...(plan ? { mode: plan.mode } : route ? { mode: route.mode } : {}),
          durationMs: Date.now() - startedAt,
        });
        return frozenOutcome;
      };

      // Stage 1: gate (cheap pre-check; short-circuits without allocating resources)
      if (ports.gate) {
        let decision: TurnGateDecision;
        try {
          decision = await ports.gate(trigger);
        } catch (error) {
          return settleAndReturn({
            status: 'failed',
            stage: 'gate',
            trigger,
            error: toPipelineError(error, options.signal),
          });
        }
        if (!decision.allow) {
          return settleAndReturn({
            status: 'silent',
            stage: 'gate',
            reason: decision.reason,
            trigger,
          });
        }
      }

      // Stage 2: route (resolve WorkingModeSpec + specialist/actor binding)
      try {
        if (ports.route) {
          route = await ports.route(trigger);
        } else {
          const routeOpts: RouteTurnOptions = options.modeOverrides
            ? {
                ...ports.routeOptions,
                modeOverrides: {
                  ...ports.routeOptions?.modeOverrides,
                  ...options.modeOverrides,
                  ...(ports.routeOptions?.modeOverrides?.budget || options.modeOverrides.budget
                    ? {
                        budget: {
                          ...ports.routeOptions?.modeOverrides?.budget,
                          ...options.modeOverrides.budget,
                        },
                      }
                    : {}),
                },
              }
            : (ports.routeOptions ?? {});
          route = routeTurn(trigger, routeOpts);
        }
      } catch (error) {
        return settleAndReturn({
          status: 'failed',
          stage: 'route',
          trigger,
          error: toPipelineError(error, options.signal),
        });
      }

      // Stage 3: plan (build immutable TurnPlan)
      try {
        if (ports.plan) {
          plan = await ports.plan({
            trigger,
            route,
            ...(options.turnId ? { turnId: options.turnId } : {}),
            ...(options.traceId ? { traceId: options.traceId } : {}),
            ...(options.signal ? { signal: options.signal } : {}),
          });
        } else {
          const extraPlanOptions = ports.planOptions?.(trigger, route);
          plan = buildTurnPlan({
            ...extraPlanOptions,
            trigger,
            route,
            ...(options.turnId ? { turnId: options.turnId } : {}),
            ...(options.traceId ? { traceId: options.traceId } : {}),
          });
        }
      } catch (error) {
        return settleAndReturn({
          status: 'failed',
          stage: 'plan',
          trigger,
          mode: route.mode,
          error: toPipelineError(error, options.signal),
        });
      }

      // Stage 4: execute (deadline-bound; returns immediately on suspension for lane release)
      const timeoutController = new AbortController();
      const wallMs = plan.budget.wallMs;
      const timer = wallMs > 0 && Number.isFinite(wallMs)
        ? setTimeout(() => timeoutController.abort(new TriggerTimeoutError(wallMs)), wallMs)
        : undefined;
      const executionSignal = options.signal
        ? AbortSignal.any([timeoutController.signal, options.signal])
        : timeoutController.signal;

      let executionResult: PipelineExecuteResult;
      try {
        executionResult = await ports.execute({
          trigger,
          route,
          plan,
          mode: plan.mode,
          signal: executionSignal,
        });
      } catch (error) {
        return settleAndReturn({
          status: 'failed',
          stage: 'execute',
          trigger,
          plan,
          mode: plan.mode,
          error: toPipelineError(error, executionSignal),
        });
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }

      // Stage 5: settle (unified settlement per outcome status)
      switch (executionResult.status) {
        case 'completed':
          return settleAndReturn({
            status: 'completed',
            trigger,
            plan,
            mode: plan.mode,
            output: Object.freeze([...(executionResult.output ?? [])]),
            ...(executionResult.replyText !== undefined ? { replyText: executionResult.replyText } : {}),
            ...(executionResult.usage ? { usage: executionResult.usage } : {}),
            ...(executionResult.contentProvenance ? { contentProvenance: executionResult.contentProvenance } : {}),
            ...(executionResult.metadata ? { metadata: Object.freeze({ ...executionResult.metadata }) } : {}),
          });

        case 'silent':
          return settleAndReturn({
            status: 'silent',
            stage: 'execute',
            reason: executionResult.reason,
            trigger,
            plan,
            mode: plan.mode,
            ...(executionResult.usage ? { usage: executionResult.usage } : {}),
          });

        case 'suspended':
          return settleAndReturn({
            status: 'suspended',
            trigger,
            plan,
            mode: plan.mode,
            suspension: normalizeSuspension(executionResult.suspension, plan),
            ...(executionResult.partialOutput ? { partialOutput: Object.freeze([...executionResult.partialOutput]) } : {}),
            ...(executionResult.usage ? { usage: executionResult.usage } : {}),
          });

        case 'failed':
          return settleAndReturn({
            status: 'failed',
            stage: 'execute',
            trigger,
            plan,
            mode: plan.mode,
            error: Object.freeze({
              code: executionResult.error.code,
              message: executionResult.error.message,
              retryable: executionResult.error.retryable ?? false,
              ...(executionResult.error.cause !== undefined ? { cause: executionResult.error.cause } : {}),
            }),
            ...(executionResult.usage ? { usage: executionResult.usage } : {}),
          });
      }
    },
  });
}
