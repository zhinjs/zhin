/** Delivery boundary for the independent schedule execution domain. */
import { redactSecretText, resolveLocale } from '@zhin.js/kernel';
import { formatCompact, getLogger } from '@zhin.js/logger';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { EndpointDeliveryError, type DeliveryReceipt, type MessageRef } from '@zhin.js/im';
import { describeNotifyTarget, type NotificationRouter } from './assistant/notification-router.js';
import type { ScheduleJob, ScheduleJobExecutionPlan, ScheduleJobProvenance } from './assistant/types.js';
import { scheduleJobCreatorFromPrincipal } from './assistant/job-creator.js';
import type { ScheduleInvocationContext } from './assistant/schedule-job-service.js';
import { deliverScheduleToAdapter } from './assistant/deliver-schedule-to-adapter.js';
import { KeyedMutex } from './utils/keyed-mutex.js';
import {
  ScheduleExecutionDomainImpl,
  type ScheduleExecutionDomain,
  type ScheduleExecutionResult,
  type ScheduleTurnPort,
} from './schedule-domain/execution-domain.js';
import { JsonlScheduleAuditLogger } from './schedule-domain/audit-logger.js';
import type { ZhinAgentConfig } from './config/zhin-agent-config.js';
import { DEFAULT_CONFIG } from './config/zhin-agent-defaults.js';
import type { ScheduleHistoryObserver, ScheduleRunContext, ScheduleObservationOwner } from './schedule-domain/execution-history.js';
import { ScheduleExecutionHistory } from './schedule-domain/execution-history-store.js';
import { ScheduleHistoryReporter } from './schedule-domain/history-observer.js';
import { createScheduleAttempt, type ScheduleAttemptContext } from './schedule-domain/attempt-context.js';
import { ScheduleAttemptFailure } from './schedule-domain/execution-failure.js';
import { failedScheduleResult } from './schedule-domain/execution-result.js';
import type { ScheduleActivityEvent, ScheduleActivityPort } from './schedule-domain/activity.js';
import { scheduledDeliveryLedgerId, type ScheduledDeliveryAudience, type SessionToldLedger } from './memory/told-ledger.js';
import { deliveredMessageContextRef, deliveredTextDigest } from './session/context-provenance.js';
export type { ScheduleActivityEvent, ScheduleActivityPort } from './schedule-domain/activity.js';

const logger = getLogger('task-executor');

export interface TaskExecutionResult extends ScheduleExecutionResult {
  responseText: string;
  executionPlan?: ScheduleJobExecutionPlan;
  delivery?: TaskDeliveryOutcome;
}

/** Business completion is independent of the final notification's transport evidence. */
export interface TaskDeliveryOutcome {
  readonly status: 'not_requested' | 'not_sent' | 'delivered' | 'partial' | 'failed' | 'unknown';
  readonly channel: ScheduleJob['notify']['channel'];
  readonly message?: string;
  readonly messages?: readonly (MessageRef | null)[];
  readonly deliveryUnknown?: true;
}

export interface TaskExecutorDeps {
  turn?: ScheduleTurnPort;
  config?: Required<ZhinAgentConfig>;
  router: NotificationRouter;
  activity?: ScheduleActivityPort;
  defaultNotify?: import('./assistant/types.js').JobNotify;
  domain?: ScheduleExecutionDomain;
  dataDir?: string;
  history?: ScheduleHistoryObserver;
  observations?: ScheduleObservationOwner;
  /**
   * #1250: where clean deliveries of this instance's scheduled jobs are recorded, so the next turn in
   * the target conversation does not count them as background (see `recordCleanScheduledDelivery`).
   */
  deliveryLedger?: Pick<SessionToldLedger, 'recordDelivered'>;
}

/** Options of {@link createTaskExecutor}'s `preview`. */
export interface SchedulePreviewOptions {
  activityFeedback?: boolean;
  /** ADR 0067 D2.1: what the calling turn had read; the preview run starts tainted when set. */
  provenance?: ScheduleJobProvenance;
}

export interface TaskExecutionOptions {
  previewSource?: ScheduleInvocationContext;
  signal?: AbortSignal;
  attempt?: ScheduleAttemptContext;
}

export function createTaskExecutor(deps: TaskExecutorDeps) {
  const sceneLocks = new KeyedMutex();
  const executionContext = new AsyncLocalStorage<boolean>();
  let disposed = false;
  let disposal: Promise<void> | undefined;
  const { router } = deps;
  const ownedObservations = deps.observations ? undefined : new ScheduleExecutionHistory({
    auditLogger: new JsonlScheduleAuditLogger(deps.dataDir), activity: deps.activity,
  });
  const observations = deps.observations ?? ownedObservations!;
  const domain = deps.domain ?? new ScheduleExecutionDomainImpl({
    turn: deps.turn ?? missingScheduleTurnPort(),
    config: deps.config ?? DEFAULT_CONFIG,
    observations,
  });

  async function execute(job: ScheduleJob, options: TaskExecutionOptions = {}): Promise<TaskExecutionResult> {
    if (disposed) throw new Error('TaskExecutor has been disposed');
    options.signal?.throwIfAborted();
    const previewSource = options.previewSource;
    const effectiveNotify = router.resolveEffectiveNotify(job.notify, deps.defaultNotify);
    const run: ScheduleRunContext | undefined = options.attempt ? undefined : {
      runId: randomUUID(), jobId: job.id, queuedAt: Date.now(),
      source: previewSource ? 'preview' : 'scheduled',
      job: structuredClone(job),
    };
    const attempt = options.attempt ?? createScheduleAttempt({ run: run!, number: 1, history: new ScheduleHistoryReporter(deps.history, observations) });
    if (run) {
      void attempt.history.observe({ type: 'run_queued', run });
      void attempt.history.observe({ type: 'attempt_started', attempt: attempt.identity });
    }
    const event = (phase: ScheduleActivityEvent['phase']) => {
      if (!job.activityFeedback) return;
      attempt.history.activity({ attempt: attempt.identity, event: { phase, job, previewSource, notify: effectiveNotify } });
    };
    const lockKey = previewSource
      ? `preview:${previewSource.sessionKey}`
      : scheduleLockKey(job, effectiveNotify);

    const execution = sceneLocks.run(lockKey, () => executionContext.run(true, async () => {
      // Activity belongs to admitted execution, not to time spent waiting for
      // the per-scene mutex. Keeping its terminal inside the same critical
      // section preserves publication order in the shared observation owner.
      event('start');
      let result: ScheduleExecutionResult;
      try {
        result = await domain.execute(job, {
          preview: Boolean(previewSource),
          signal: options.signal,
          attempt,
        });
        if (options.signal?.aborted) {
          throw new ScheduleAttemptFailure({ cause: options.signal.reason ?? new Error('Schedule execution cancelled'),
            replay: attempt.evidence.snapshot(), result: { ...result, responseText: result.output,
              success: false, status: 'cancelled', error: options.signal.reason instanceof Error
                ? options.signal.reason.message : String(options.signal.reason ?? 'Schedule execution cancelled'),
              replay: result.replay ?? { disposition: 'unknown', operations: [] } } });
        }
      } catch (error) {
        event('error');
        throw error;
      }
      const executionPlan = previewSource
        ? {
            prompt: 'prompt' in job.action ? job.action.prompt : '',
            tools: result.audit.toolsResolved.length ? result.audit.toolsResolved : undefined,
            skills: result.audit.skillsResolved?.length ? result.audit.skillsResolved : undefined,
            previewSample: result.output || undefined,
            previewedAt: Date.now(),
            confirmed: false,
          }
        : job.executionPlan;
      let delivery: TaskDeliveryOutcome = { status: 'not_requested', channel: effectiveNotify.channel };

      if (!result.success) {
        event('error');
        // jobId / purpose / Agent binding: which job and which model path failed (#1250).
        logger.error(formatCompact({
          op: 'schedule_execute_failed',
          jobId: job.id,
          purpose: previewSource ? 'preview' : 'scheduled',
          agent: job.action.kind === 'agent' && job.action.agent ? job.action.agent : 'zhin',
          error: result.error ?? 'unknown error',
        }));
      } else if (previewSource) {
        event('finish');
      } else {
        if (result.status === 'degraded') {
          logger.warn(formatCompact({ op: 'schedule_execute_degraded', jobId: job.id, error: result.error ?? 'degraded' }));
        }
        if (result.output) {
          void attempt.history.observe({ type: 'attempt_progress', ...attempt.identity, at: Date.now(), phase: 'delivery', status: 'started' });
          try {
            const sent = await deliverScheduleToAdapter({
              notify: effectiveNotify,
              content: result.output,
              router,
              source: 'scheduled',
              locale: resolveLocale(job.locale),
            });
            if (deps.deliveryLedger && sent.receipt) {
              recordCleanScheduledDelivery(deps.deliveryLedger, job, result, sent.receipt, result.output);
            }
            delivery = sent.receipt ? deliveryFromReceipt(sent.receipt, sent.channel)
              : { status: effectiveNotify.channel === 'silent' || effectiveNotify.channel === 'log'
                ? 'not_requested' : sent.delivered ? sent.channel === 'ha' ? 'unknown' : 'delivered' : 'not_sent', channel: sent.channel };
          } catch (error) {
            delivery = error instanceof EndpointDeliveryError && error.receipt ? deliveryFromReceipt(error.receipt, effectiveNotify.channel)
              : { status: error instanceof EndpointDeliveryError
              ? error.parts?.length ? 'partial' : error.disposition === 'not_sent' ? 'not_sent'
                : error.disposition === 'rejected' ? 'failed' : 'unknown' : 'unknown',
              channel: effectiveNotify.channel, message: error instanceof Error ? error.message : String(error),
              ...(error instanceof EndpointDeliveryError && error.parts?.length ? { messages: error.parts.map(() => null) } : {}),
              ...(error instanceof EndpointDeliveryError && error.disposition === 'unknown' ? { deliveryUnknown: true as const } : {}) };
          }
          if (delivery.status === 'failed' || delivery.status === 'not_sent') {
            const rawReason = delivery.message || `status ${delivery.status}`;
            const redacted = redactSecretText(rawReason.replace(/\s+/g, ' ').trim()) || delivery.status;
            logger.warn(formatCompact({
              op: 'schedule_delivery_failed',
              jobId: job.id,
              status: delivery.status,
              target: describeNotifyTarget(effectiveNotify),
              reason: redacted.length > 200 ? `${redacted.slice(0, 200)}…` : redacted,
            }));
          }
          void attempt.history.observe({ type: 'attempt_progress', ...attempt.identity, at: Date.now(), phase: 'delivery', status: delivery.status });
        }
        event('finish');
      }

      const observedReplay = attempt.evidence.snapshot();
      return { ...result, responseText: result.output, executionPlan, delivery,
        replay: result.replay ?? (observedReplay.operations.length ? observedReplay : { disposition: 'unknown' as const, operations: [] }) };
    }), options.signal);
    try {
      const result = await execution;
      if (run) {
        void attempt.history.observe({ type: 'attempt_finished', attempt: attempt.identity, finishedAt: Date.now(), result });
        attempt.history.observe({ type: 'run_finished', runId: run.runId, jobId: job.id, finishedAt: Date.now(), result });
      }
      return result;
    } catch (cause) {
      const result = cause instanceof ScheduleAttemptFailure && cause.result ? cause.result
        : { ...failedScheduleResult({ job, cause, attempt, runId: attempt.identity.runId,
          startedAt: attempt.identity.startedAt, cancelled: options.signal?.aborted }),
          replay: cause instanceof ScheduleAttemptFailure ? cause.replay : { disposition: 'unknown' as const, operations: [] } };
      if (run) {
        void attempt.history.observe({ type: 'attempt_finished', attempt: attempt.identity, finishedAt: Date.now(), result });
        attempt.history.observe({ type: 'run_finished', runId: run.runId, jobId: job.id, finishedAt: Date.now(), result });
      }
      throw new ScheduleAttemptFailure({ cause, result, replay: result.replay ?? { disposition: 'unknown', operations: [] } });
    }
  }

  async function preview(
    prompt: string,
    source: ScheduleInvocationContext,
    options: SchedulePreviewOptions = {},
  ): Promise<TaskExecutionResult> {
    const now = Date.now();
    const job: ScheduleJob = {
      id: `preview-${now}`,
      locale: resolveLocale(source.locale),
      enabled: true,
      schedule: { kind: 'at', atMs: now },
      action: { kind: 'agent', prompt },
      notify: { channel: 'silent' },
      createdAt: now,
      updatedAt: now,
      state: {},
      source: 'manual',
      createdBy: scheduleJobCreatorFromPrincipal(source.principal, source.origin),
      activityFeedback: options.activityFeedback,
      ...(options.provenance ? { provenance: options.provenance } : {}),
    };
    return execute(job, { previewSource: source });
  }

  function dispose(): Promise<void> {
    if (executionContext.getStore()) {
      return Promise.reject(new Error(
        'TaskExecutor cannot dispose from inside its own execution callback; dispose it from the owning lifecycle',
      ));
    }
    if (disposal) return disposal;
    disposed = true;
    disposal = sceneLocks.drain().finally(() => ownedObservations?.close());
    return disposal;
  }

  return { execute, preview, dispose, observations };
}

/**
 * #1250 `scheduled-delivery-counts-as-background`: a due run's reply is this instance's own words only
 * when the run read no recorded content (`contentClean`), the job is not fed by an outside event, and
 * the platform confirmed exactly this text as one message. Then the message is recorded (process
 * memory, keyed by the platform message and its text digest, which message text cannot forge) for the
 * job's audience (`scheduledDeliveryAudience`), so a later turn of the job's chat creator (or of
 * anyone, for an operator's job) does not count it as background. Anything else, including a job whose
 * creator is unknown, stays background (fail closed).
 */
export function recordCleanScheduledDelivery(
  ledger: Pick<SessionToldLedger, 'recordDelivered'>,
  job: Pick<ScheduleJob, 'source' | 'schedule' | 'eventPayload' | 'createdBy' | 'provenance'>,
  result: Pick<ScheduleExecutionResult, 'contentClean'>,
  receipt: DeliveryReceipt,
  content: string,
): boolean {
  if (result.contentClean !== true || job.provenance) return false;
  if (job.source === 'event' || job.schedule.kind === 'event' || job.eventPayload !== undefined) return false;
  const audience = scheduledDeliveryAudience(job);
  if (!audience) return false;
  if (receipt.status !== 'sent' || !receipt.message || (receipt.parts?.length ?? 0) > 1) return false;
  const digest = deliveredTextDigest(content);
  if (receipt.outboundTextDigest !== digest) return false;
  ledger.recordDelivered(scheduledDeliveryLedgerId(audience), [deliveredMessageContextRef(receipt.message, digest)]);
  return true;
}

/**
 * #1250: whose turns may treat a job's clean delivery as history. A job created in chat
 * (`createdBy.chat`): its creator on the same adapter and endpoint (as `isScheduleJobCreator`). A job
 * without `createdBy` created by the deployer: Console / CLI (`source: 'manual'`, which only those set
 * without a creator) or a Profile routine (`source: 'profile'`), set explicitly (the scheduler no
 * longer defaults a missing `source` to `manual`): every turn. Anything else (a creator without a
 * recorded chat, a job added without `source`, or a job from before `source` / `createdBy` were
 * recorded): nobody.
 */
function scheduledDeliveryAudience(job: Pick<ScheduleJob, 'source' | 'createdBy'>): ScheduledDeliveryAudience | undefined {
  const creator = job.createdBy;
  if (creator) {
    return creator.chat ? { kind: 'creator', userId: creator.userId,
      adapter: creator.chat.conversation.endpoint.adapter, endpointId: creator.chat.endpointId } : undefined;
  }
  return job.source === 'manual' || job.source === 'profile' ? { kind: 'operator' } : undefined;
}

function missingScheduleTurnPort(): ScheduleTurnPort {
  return Object.freeze({
    execute: async () => {
      throw new Error('TaskExecutor requires a ScheduleTurnPort when no execution domain is supplied');
    },
  });
}

function scheduleLockKey(job: ScheduleJob, notify: import('./assistant/types.js').JobNotify): string {
  if (notify.channel !== 'im') return `schedule:${job.id}`;
  const scene = notify.target.scene;
  return `im:${scene.platform}:${scene.endpointKey}:${scene.kind}:${scene.sceneId}`;
}

export type TaskExecutor = Pick<ReturnType<typeof createTaskExecutor>, 'execute' | 'preview' | 'dispose'> & Readonly<{
  /** Internal shared owner; custom executors need not implement an observation backend. */
  observations?: ScheduleObservationOwner;
}>;

function deliveryFromReceipt(receipt: DeliveryReceipt, channel: TaskDeliveryOutcome['channel']): TaskDeliveryOutcome {
  const messages = receipt.parts?.map(part => part.message ?? null) ?? (receipt.message ? [receipt.message] : []);
  const failureMessage = receipt.failure
    ? receipt.failure.code && receipt.failure.message && !receipt.failure.message.startsWith(`${receipt.failure.code}:`)
      ? `${receipt.failure.code}: ${receipt.failure.message}`
      : receipt.failure.message || receipt.failure.code
    : undefined;
  return {
    status: receipt.status === 'sent' ? 'delivered' : messages.length ? 'partial'
      : receipt.failure?.deliveryUnknown ? 'unknown' : receipt.status === 'failed' || receipt.status === 'rejected' ? 'failed' : 'not_sent',
    channel, ...(messages.length ? { messages } : {}),
    ...(failureMessage ? { message: failureMessage } : {}),
    ...(receipt.failure?.deliveryUnknown ? { deliveryUnknown: true } : {}),
  };
}
