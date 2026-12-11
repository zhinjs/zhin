/**
 * Phase 5A — Instance-level TaskSupervisor, Barrier Join, Cross-Layer Input
 * Bubbling, 15s Progress Aggregator, and Boot Recovery Coordinator.
 */

import {
  scopeHas,
  type BudgetAmounts,
  type BudgetLedger,
  type Harness,
  type Mail,
} from '@zhin.js/harness';
import { getLogger } from '@zhin.js/logger';
import type { CollaborationDirectory } from '../collaboration/contracts.js';
import {
  TurnContinuationStore,
  type TurnContinuation,
  type TurnContinuationResolution,
} from '../suspension/index.js';
import { DurableTaskStore } from './task-store.js';
import {
  DEFAULT_PROGRESS_THROTTLE_MS,
  generateInjectionId,
  generateJoinGroupId,
  generateTaskId,
  isTerminalTaskState,
  type AgentPeer,
  type AgentPeerLocation,
  type AgentTaskPromptRecord,
  type AgentTaskRecord,
  type AgentTaskState,
  type AskWithPromotionInput,
  type AskWithPromotionResult,
  type BubbledInputEvent,
  type BubbleInputRequiredInput,
  type CancelTaskCascadeResult,
  type CoordinatorWakeUpEvent,
  type FanOutDispatchHandle,
  type FanOutDispatchInput,
  type FollowUpTaskInput,
  type FollowUpTaskResult,
  type InputResolvedEvent,
  type ProgressAggregator,
  type ProgressAggregatorOptions,
  type ProgressBatchFlush,
  type PromoteTaskInput,
  type RespondInputRequest,
  type RespondInputResult,
  type TaskDispatchInput,
  type TaskFollowUpEvent,
  type TaskFollowUpInjection,
  type TaskJoinResult,
  type TaskProgressEvent,
  type TaskRecoveryReport,
  type TaskStateChangedEvent,
  type TaskTransport,
  type TaskTransportDispatchResult,
} from './types.js';

export interface TaskSupervisorOptions {
  readonly taskStore?: DurableTaskStore;
  readonly continuationStore?: TurnContinuationStore;
  readonly budgetLedger?: Pick<BudgetLedger, 'grant' | 'charge' | 'close' | 'snapshot'>;
  readonly harness?: Pick<Harness, 'send' | 'cancel' | 'remaining' | 'charge'>;
  readonly transports?: readonly TaskTransport[];
  readonly peers?: readonly AgentPeer[];
  readonly directory?: CollaborationDirectory;
  readonly now?: () => number;
  readonly progressThrottleMs?: number;
  readonly onTaskStateChanged?: (event: TaskStateChangedEvent) => Promise<void> | void;
  readonly onInputRequired?: (event: BubbledInputEvent) => Promise<void> | void;
  readonly onInputResolved?: (event: InputResolvedEvent) => Promise<void> | void;
  readonly onCoordinatorWakeUp?: (event: CoordinatorWakeUpEvent) => Promise<void> | void;
  readonly onFollowUpInjected?: (event: TaskFollowUpEvent) => Promise<void> | void;
}

export interface ListPeersFilter {
  readonly location?: AgentPeerLocation;
  readonly skill?: string;
  readonly callerActor?: string;
  readonly callerContacts?: Parameters<typeof scopeHas>[0];
  readonly includeUnavailable?: boolean;
}

interface JoinBarrierState {
  readonly joinGroupId: string;
  readonly spec: FanOutDispatchInput['join'];
  readonly taskIds: readonly string[];
  readonly engagementId: string;
  readonly sessionKey: string;
  readonly parentTaskId?: string;
  readonly onJoinSettled?: FanOutDispatchInput['onJoinSettled'];
  readonly resolve: (result: TaskJoinResult) => void;
  readonly promise: Promise<TaskJoinResult>;
  timer?: ReturnType<typeof setTimeout>;
  settled: boolean;
}

function peerHasSkill(peer: AgentPeer, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return peer.skills.some((skill) => {
    if (typeof skill === 'string') return skill.toLowerCase() === needle;
    return (
      skill.id.toLowerCase() === needle
      || skill.name.toLowerCase() === needle
      || Boolean(skill.tags?.some((tag) => tag.toLowerCase() === needle))
    );
  });
}

const supervisorLogger = getLogger('TaskSupervisor');

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Instance-scoped supervisor owning independent per-task `AbortController`s,
 * decoupled from the foreground `rootTurn.signal`.
 */
export class TaskSupervisor {
  readonly taskStore: DurableTaskStore;
  readonly continuationStore: TurnContinuationStore;
  readonly #budgetLedger?: Pick<BudgetLedger, 'grant' | 'charge' | 'close' | 'snapshot'>;
  readonly #harness?: Pick<Harness, 'send' | 'cancel' | 'remaining' | 'charge'>;
  readonly #transports: TaskTransport[] = [];
  readonly #peers = new Map<string, AgentPeer>();
  readonly #controllers = new Map<string, AbortController>();
  readonly #taskTerminalWaiters = new Map<string, Array<(task: AgentTaskRecord | undefined) => void>>();
  readonly #taskInputWaiters = new Map<string, Array<(prompt: AgentTaskPromptRecord | undefined) => void>>();
  readonly #inputResolutionWaiters = new Map<string, Array<{
    readonly resolve: (resolution: TurnContinuationResolution) => void;
    readonly reject: (error: Error) => void;
  }>>();
  readonly #joinBarriers = new Map<string, JoinBarrierState>();
  readonly #followUps = new Map<string, TaskFollowUpInjection[]>();
  readonly #aggregators = new Set<ProgressAggregator>();
  readonly #now: () => number;
  readonly #progressThrottleMs: number;
  readonly #onTaskStateChanged?: TaskSupervisorOptions['onTaskStateChanged'];
  readonly #onInputRequired?: TaskSupervisorOptions['onInputRequired'];
  readonly #onInputResolved?: TaskSupervisorOptions['onInputResolved'];
  readonly #onCoordinatorWakeUp?: TaskSupervisorOptions['onCoordinatorWakeUp'];
  readonly #onFollowUpInjected?: TaskSupervisorOptions['onFollowUpInjected'];
  #disposed = false;

  constructor(options: TaskSupervisorOptions = {}) {
    this.#now = options.now ?? Date.now;
    this.taskStore = options.taskStore ?? new DurableTaskStore({ now: this.#now });
    this.continuationStore = options.continuationStore ?? new TurnContinuationStore({ now: this.#now });
    this.#budgetLedger = options.budgetLedger;
    this.#harness = options.harness;
    this.#progressThrottleMs = options.progressThrottleMs ?? DEFAULT_PROGRESS_THROTTLE_MS;
    this.#onTaskStateChanged = options.onTaskStateChanged;
    this.#onInputRequired = options.onInputRequired;
    this.#onInputResolved = options.onInputResolved;
    this.#onCoordinatorWakeUp = options.onCoordinatorWakeUp;
    this.#onFollowUpInjected = options.onFollowUpInjected;

    for (const transport of options.transports ?? []) {
      this.#transports.push(transport);
    }
    for (const peer of options.peers ?? []) {
      this.registerPeer(peer);
    }
    if (options.directory) {
      for (const agent of options.directory.list()) {
        if (!this.#peers.has(agent.name)) {
          this.registerPeer({
            id: agent.name,
            name: agent.name,
            displayName: agent.displayName,
            description: agent.description,
            location: 'local',
            skills: [],
            authorityCeiling: agent.ceiling,
            ...(agent.defaultBudget ? { budgetCeiling: agent.defaultBudget } : {}),
            available: true,
          });
        }
      }
    }
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  registerPeer(peer: AgentPeer): void {
    this.#peers.set(peer.id, Object.freeze({ ...peer, skills: Object.freeze([...peer.skills]) }));
  }

  unregisterPeer(peerId: string): boolean {
    return this.#peers.delete(peerId);
  }

  getPeer(peerIdOrName: string): AgentPeer | undefined {
    const direct = this.#peers.get(peerIdOrName);
    if (direct) return direct;
    for (const peer of this.#peers.values()) {
      if (peer.name === peerIdOrName) return peer;
    }
    return undefined;
  }

  listPeers(filter: ListPeersFilter = {}): readonly AgentPeer[] {
    const out: AgentPeer[] = [];
    for (const peer of this.#peers.values()) {
      if (!filter.includeUnavailable && peer.available === false) continue;
      if (filter.location !== undefined && peer.location !== filter.location) continue;
      if (filter.skill !== undefined && !peerHasSkill(peer, filter.skill)) continue;
      if (filter.callerContacts !== undefined && !scopeHas(filter.callerContacts, peer.name) && !scopeHas(filter.callerContacts, peer.id)) {
        continue;
      }
      if (filter.callerActor !== undefined && !scopeHas(peer.authorityCeiling.acceptsFrom, filter.callerActor)) {
        continue;
      }
      out.push(peer);
    }
    out.sort((a, b) => a.name.localeCompare(b.name));
    return Object.freeze(out);
  }

  registerTransport(transport: TaskTransport): void {
    this.#transports.push(transport);
  }

  resolveTransport(targetAgent: string): TaskTransport | undefined {
    const peer = this.getPeer(targetAgent);
    const target = peer ?? targetAgent;
    if (peer) {
      const exactLocation = this.#transports.find((t) => t.location === peer.location && t.canHandle(target));
      if (exactLocation) return exactLocation;
    }
    return this.#transports.find((t) => t.canHandle(target));
  }

  getTaskSignal(taskId: string): AbortSignal | undefined {
    return this.#controllers.get(taskId)?.signal;
  }

  /** Creates a durable `'submitted'` task record without starting transport execution yet. */
  async submitTask(input: TaskDispatchInput): Promise<AgentTaskRecord> {
    if (this.#disposed) {
      throw new Error('TaskSupervisor is disposed');
    }
    const peer = this.getPeer(input.targetAgent);
    const location: AgentPeerLocation = peer?.location ?? (input.kind === 'remote' ? 'a2a' : 'local');
    const kind = input.kind ?? (location === 'a2a' ? 'remote' : 'delegate');
    const taskId = input.taskId?.trim() || generateTaskId();

    let grantId: string | undefined;
    if (this.#budgetLedger && input.parentGrantId) {
      const granted = this.#budgetLedger.grant(input.parentGrantId, input.budget ?? {});
      if (!granted.ok) {
        throw new Error(`Budget grant failed for task '${taskId}': ${granted.message}`);
      }
      grantId = granted.value;
    }

    try {
      return await this.taskStore.createTask({
        taskId,
        engagementId: input.engagementId,
        sessionKey: input.sessionKey,
        ...(input.parentTaskId ? { parentTaskId: input.parentTaskId } : {}),
        ...(input.rootTaskId ? { rootTaskId: input.rootTaskId } : {}),
        ...(input.joinGroupId ? { joinGroupId: input.joinGroupId } : {}),
        requesterActor: input.requesterActor,
        targetAgent: input.targetAgent,
        kind,
        location,
        initialState: 'submitted',
        recoveryPolicy: input.recoveryPolicy ?? 'ask',
        brief: input.brief,
        ...(input.deliverable ? { deliverable: input.deliverable } : {}),
        ...(input.mailId ? { mailId: input.mailId } : input.mail?.id ? { mailId: input.mail.id } : {}),
        ...(grantId ? { grantId } : {}),
        ...(input.remoteEndpoint || peer?.endpointUrl ? { remoteEndpoint: input.remoteEndpoint ?? peer?.endpointUrl } : {}),
        ...(input.budget ? { budget: input.budget } : {}),
        ...(input.metadata ? { metadata: input.metadata } : {}),
        ...(input.ttlMs !== undefined ? { ttlMs: input.ttlMs } : {}),
      });
    } catch (error) {
      if (grantId && this.#budgetLedger) {
        this.#budgetLedger.close(grantId);
      }
      throw error;
    }
  }

  /**
   * Dispatches a durable task bound to its own independent `AbortController`
   * (never linked to the foreground `rootTurn.signal`).
   */
  async dispatchTask(input: TaskDispatchInput): Promise<AgentTaskRecord> {
    const submitted = await this.submitTask(input);
    return this.#startSubmittedTask(submitted, input.mail);
  }

  /** Re-dispatches an existing `'submitted'` or interrupted `'working'` task on a fresh task `AbortController`. */
  async resumeTask(task: AgentTaskRecord, mail?: Mail): Promise<AgentTaskRecord> {
    const latest = await this.taskStore.getTask(task.taskId);
    const current = latest ?? task;
    if (isTerminalTaskState(current.state)) return current;
    return this.#startSubmittedTask(current, mail);
  }

  async #startSubmittedTask(task: AgentTaskRecord, mail?: Mail): Promise<AgentTaskRecord> {
    const controller = new AbortController();
    this.#controllers.set(task.taskId, controller);

    const transport = this.resolveTransport(task.targetAgent);
    if (!transport) {
      return this.failTask(task.taskId, `No task transport available for target "${task.targetAgent}"`);
    }

    const working = task.state === 'working'
      ? task
      : await this.#transitionState(task.taskId, 'working');

    void this.#executeTransport(working, transport, controller.signal, mail);
    return (await this.taskStore.getTask(task.taskId)) ?? working;
  }

  async #executeTransport(
    task: AgentTaskRecord,
    transport: TaskTransport,
    signal: AbortSignal,
    mail?: Mail,
  ): Promise<void> {
    try {
      const outcome: TaskTransportDispatchResult = await transport.dispatch({
        task,
        ...(mail ? { mail } : {}),
        ...(task.budget ? { budget: task.budget } : {}),
        signal,
      });

      const latest = await this.taskStore.getTask(task.taskId);
      if (!latest || isTerminalTaskState(latest.state)) {
        return;
      }
      if (signal.aborted) {
        await this.#transitionState(task.taskId, 'canceled', {
          cancelReason: typeof signal.reason === 'string' && signal.reason ? signal.reason : 'canceled',
        });
        return;
      }

      if (!outcome.accepted) {
        await this.failTask(task.taskId, outcome.error ?? 'Task dispatch rejected', {
          ...(outcome.remoteTaskId ? { remoteTaskId: outcome.remoteTaskId } : {}),
        });
        return;
      }

      if (outcome.remoteTaskId) {
        await this.taskStore.patchTask(task.taskId, { remoteTaskId: outcome.remoteTaskId });
      }

      if (outcome.state === 'completed') {
        await this.completeTask(task.taskId, {
          ...(outcome.result !== undefined ? { result: outcome.result } : {}),
          ...(outcome.resultText !== undefined ? { resultText: outcome.resultText } : {}),
          ...(outcome.remoteTaskId ? { remoteTaskId: outcome.remoteTaskId } : {}),
        });
        return;
      }
      if (outcome.state === 'failed') {
        await this.failTask(task.taskId, outcome.error ?? 'Task execution failed');
        return;
      }
      if (outcome.state === 'canceled') {
        await this.cancelTaskCascade(task.taskId, outcome.error ?? 'Task canceled by transport');
        return;
      }
      if (outcome.state === 'input-required') {
        await this.bubbleInputRequired({
          taskId: task.taskId,
          ...(outcome.prompt ?? { kind: 'clarification', summary: 'Additional input is required to continue task' }),
        });
      }
    } catch (error) {
      const latest = await this.taskStore.getTask(task.taskId);
      if (!latest || isTerminalTaskState(latest.state)) return;
      if (signal.aborted) {
        await this.#transitionState(task.taskId, 'canceled', {
          cancelReason: typeof signal.reason === 'string' && signal.reason ? signal.reason : 'canceled',
        });
        return;
      }
      await this.failTask(task.taskId, errorMessage(error));
    }
  }

  /**
   * Fans out `N` tasks in parallel under a shared `joinGroupId` and attaches a Barrier `Join`
   * (`all` | `quorum`, optional `timeoutMs`) that fires coordinator wake-up ONCE when satisfied.
   */
  async dispatchFanOut(input: FanOutDispatchInput): Promise<FanOutDispatchHandle> {
    if (input.tasks.length === 0) {
      throw new RangeError('TaskSupervisor.dispatchFanOut requires at least one task');
    }
    if (input.join.mode === 'quorum') {
      const q = input.join.quorum;
      if (q === undefined || !Number.isInteger(q) || q < 1 || q > input.tasks.length) {
        throw new RangeError(
          `TaskSupervisor.dispatchFanOut quorum must be an integer between 1 and ${input.tasks.length}`,
        );
      }
    }

    const joinGroupId = generateJoinGroupId();
    const taskIds = input.tasks.map((item) => item.taskId?.trim() || generateTaskId());

    let resolveBarrier!: (result: TaskJoinResult) => void;
    const promise = new Promise<TaskJoinResult>((resolve) => {
      resolveBarrier = resolve;
    });

    const barrier: JoinBarrierState = {
      joinGroupId,
      spec: input.join,
      taskIds,
      engagementId: input.engagementId,
      sessionKey: input.sessionKey,
      ...(input.parentTaskId ? { parentTaskId: input.parentTaskId } : {}),
      onJoinSettled: input.onJoinSettled,
      resolve: resolveBarrier,
      promise,
      settled: false,
    };
    this.#joinBarriers.set(joinGroupId, barrier);

    try {
      const submittedTasks = await Promise.all(
        input.tasks.map((item, idx) =>
          this.submitTask({
            ...item,
            taskId: taskIds[idx]!,
            engagementId: input.engagementId,
            sessionKey: input.sessionKey,
            ...(input.parentTaskId ? { parentTaskId: input.parentTaskId } : {}),
            ...(input.rootTaskId ? { rootTaskId: input.rootTaskId } : {}),
            joinGroupId,
            requesterActor: input.requesterActor,
            ...(input.parentGrantId ? { parentGrantId: input.parentGrantId } : {}),
          }),
        ),
      );

      if (input.join.timeoutMs !== undefined && input.join.timeoutMs > 0) {
        const delay = Math.min(Math.max(1, Math.trunc(input.join.timeoutMs)), 2_147_483_647);
        barrier.timer = setTimeout(() => {
          void this.#settleJoinBarrier(barrier, 'timed_out').catch(() => undefined);
        }, delay);
        barrier.timer.unref?.();
      }

      const startedTasks = await Promise.all(
        submittedTasks.map((task, idx) => this.#startSubmittedTask(task, input.tasks[idx]?.mail)),
      );

      return Object.freeze({
        joinGroupId,
        tasks: Object.freeze(startedTasks),
        completion: promise,
      });
    } catch (error) {
      if (barrier.timer !== undefined) {
        clearTimeout(barrier.timer);
        barrier.timer = undefined;
      }
      barrier.settled = true;
      this.#joinBarriers.delete(joinGroupId);
      barrier.resolve(Object.freeze({
        joinGroupId,
        mode: barrier.spec.mode,
        status: 'failed' as const,
        ...(barrier.spec.quorum !== undefined ? { quorum: barrier.spec.quorum } : {}),
        tasks: Object.freeze([]),
        completed: Object.freeze([]),
        failed: Object.freeze([]),
        canceled: Object.freeze([]),
        pending: Object.freeze([]),
        settledAt: this.#now(),
      }));
      throw error;
    }
  }

  /**
   * Promotes an inline `ask` that exceeded `inlineWaitMs` or hit `input-required`
   * into a durable background `AgentTask`, decoupled from the foreground turn.
   */
  async promoteToBackgroundTask(input: PromoteTaskInput): Promise<AgentTaskRecord> {
    const existing = input.taskId ? await this.taskStore.getTask(input.taskId) : undefined;
    let task: AgentTaskRecord;

    if (existing) {
      task = await this.taskStore.patchTask(existing.taskId, {
        metadata: {
          promotedFromInlineAsk: true,
          promotionReason: input.reason,
          promotedAt: this.#now(),
          ...(input.metadata ?? {}),
        },
      });
    } else {
      const peer = this.getPeer(input.targetAgent);
      const location: AgentPeerLocation = peer?.location ?? 'local';
      task = await this.taskStore.createTask({
        ...(input.taskId ? { taskId: input.taskId } : {}),
        engagementId: input.engagementId,
        sessionKey: input.sessionKey,
        ...(input.parentTaskId ? { parentTaskId: input.parentTaskId } : {}),
        ...(input.rootTaskId ? { rootTaskId: input.rootTaskId } : {}),
        requesterActor: input.requesterActor,
        targetAgent: input.targetAgent,
        kind: 'ask',
        location,
        initialState: 'working',
        recoveryPolicy: input.recoveryPolicy ?? 'ask',
        brief: input.brief,
        ...(input.deliverable ? { deliverable: input.deliverable } : {}),
        ...(input.grantId ? { grantId: input.grantId } : {}),
        ...(input.mailId ? { mailId: input.mailId } : {}),
        ...(input.budget ? { budget: input.budget } : {}),
        metadata: {
          promotedFromInlineAsk: true,
          promotionReason: input.reason,
          promotedAt: this.#now(),
          ...(input.metadata ?? {}),
        },
      });
    }

    if (!this.#controllers.has(task.taskId) && !isTerminalTaskState(task.state)) {
      this.#controllers.set(task.taskId, new AbortController());
    }

    if (input.execution) {
      void input.execution.then(
        async (result) => {
          const latest = await this.taskStore.getTask(task.taskId);
          if (!latest || isTerminalTaskState(latest.state)) return;
          if (!result.accepted || result.state === 'failed') {
            await this.failTask(task.taskId, result.error ?? 'Promoted ask failed');
          } else if (result.state === 'canceled') {
            await this.cancelTaskCascade(task.taskId, result.error ?? 'Promoted ask canceled');
          } else if (result.state === 'input-required') {
            await this.bubbleInputRequired({
              taskId: task.taskId,
              ...(result.prompt ?? { kind: 'clarification', summary: 'Input required' }),
            });
          } else if (result.state === 'completed') {
            await this.completeTask(task.taskId, {
              ...(result.result !== undefined ? { result: result.result } : {}),
              ...(result.resultText !== undefined ? { resultText: result.resultText } : {}),
            });
          }
        },
        async (error: unknown) => {
          const latest = await this.taskStore.getTask(task.taskId);
          if (!latest || isTerminalTaskState(latest.state)) return;
          await this.failTask(task.taskId, errorMessage(error));
        },
      );
    }

    return task;
  }

  /**
   * Executes an `ask` inline for up to `inlineWaitMs`, automatically promoting to a durable
   * background `AgentTask` if execution exceeds `inlineWaitMs` or hits `input-required`.
   */
  async runAskWithInlinePromotion(input: AskWithPromotionInput): Promise<AskWithPromotionResult> {
    const started = await this.dispatchTask({
      ...input,
      kind: 'ask',
    });
    if (isTerminalTaskState(started.state)) {
      return Object.freeze({ promoted: false as const, task: started });
    }
    if (started.state === 'input-required') {
      const prompt = started.promptId ? await this.taskStore.getPrompt(started.promptId) : undefined;
      const promoted = await this.promoteToBackgroundTask({
        taskId: started.taskId,
        engagementId: started.engagementId,
        sessionKey: started.sessionKey,
        requesterActor: started.requesterActor,
        targetAgent: started.targetAgent,
        brief: started.brief,
        reason: 'input-required',
      });
      return Object.freeze({
        promoted: true as const,
        reason: 'input-required' as const,
        task: promoted,
        ...(prompt ? { prompt } : {}),
      });
    }

    const waitMs = Math.max(0, Math.trunc(input.inlineWaitMs));
    return new Promise<AskWithPromotionResult>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onTerminal: (finalTask: AgentTaskRecord | undefined) => void = () => undefined;
      let onInput: (prompt: AgentTaskPromptRecord | undefined) => void = () => undefined;

      const cleanup = (): void => {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        this.#removeTerminalWaiter(started.taskId, onTerminal);
        this.#removeInputWaiter(started.taskId, onInput);
      };

      const finish = (outcome: AskWithPromotionResult): void => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(outcome);
      };

      const fail = (error: unknown): void => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error instanceof Error ? error : new Error(String(error)));
      };

      const promoteNow = (reason: 'timeout' | 'input-required', prompt?: AgentTaskPromptRecord): void => {
        if (settled) return;
        void this.promoteToBackgroundTask({
          taskId: started.taskId,
          engagementId: started.engagementId,
          sessionKey: started.sessionKey,
          requesterActor: started.requesterActor,
          targetAgent: started.targetAgent,
          brief: started.brief,
          reason,
        }).then((promoted) => {
          finish(Object.freeze({
            promoted: true as const,
            reason,
            task: promoted,
            ...(prompt ? { prompt } : {}),
          }));
        }).catch(fail);
      };

      onTerminal = (finalTask) => {
        if (!finalTask) {
          fail(new Error('TaskSupervisor disposed while awaiting task'));
          return;
        }
        finish(Object.freeze({ promoted: false as const, task: finalTask }));
      };
      onInput = (prompt) => {
        if (!prompt) {
          fail(new Error('TaskSupervisor disposed while awaiting task input'));
          return;
        }
        promoteNow('input-required', prompt);
      };

      timer = waitMs > 0
        ? setTimeout(() => promoteNow('timeout'), waitMs)
        : undefined;
      timer?.unref?.();

      this.#addTerminalWaiter(started.taskId, onTerminal);
      this.#addInputWaiter(started.taskId, onInput);

      if (waitMs === 0) {
        promoteNow('timeout');
      }
    });
  }

  /**
   * Bubbles an `input-required` request from `taskId`:
   * - Persists the continuation in {@link TurnContinuationStore} AND {@link DurableTaskStore} (`agent_task_prompts`)
   * - Non-`humanOnly` prompts with an active parent task route to the parent (`bubbledToParent: true`)
   * - `humanOnly` prompts or root tasks without a parent route to the human with stable `promptId`
   */
  async bubbleInputRequired(input: BubbleInputRequiredInput): Promise<BubbledInputEvent> {
    const task = await this.taskStore.getTask(input.taskId);
    if (!task) {
      throw new Error(`AgentTask '${input.taskId}' not found`);
    }
    if (isTerminalTaskState(task.state)) {
      throw new Error(`Cannot bubble input-required for terminal task '${task.taskId}' (${task.state})`);
    }

    const parentTask = task.parentTaskId ? await this.taskStore.getTask(task.parentTaskId) : undefined;
    const humanOnly = input.kind === 'approval'
      ? true
      : (input.humanOnly ?? input.kind !== 'delegation');
    const canRouteToParent = !humanOnly && Boolean(parentTask && !isTerminalTaskState(parentTask.state));
    const routedTo: 'parent' | 'human' = canRouteToParent ? 'parent' : 'human';
    const targetActor = canRouteToParent ? parentTask!.targetAgent : 'human';

    const continuation = await this.continuationStore.suspend({
      ...(input.promptId ? { promptId: input.promptId } : {}),
      sessionKey: task.sessionKey,
      taskId: task.taskId,
      ...(task.parentTaskId ? { parentTaskId: task.parentTaskId } : {}),
      kind: input.kind,
      humanOnly,
      ...(input.requesterSubjectId ? { requesterSubjectId: input.requesterSubjectId } : {}),
      ...(input.payload !== undefined ? { payload: input.payload } : {}),
      summary: input.summary,
      ...(input.options ? { options: input.options } : {}),
      ...(input.checkpointId ?? task.checkpointId ? { checkpointId: input.checkpointId ?? task.checkpointId } : {}),
      ...(input.ttlMs !== undefined ? { ttlMs: input.ttlMs } : {}),
      ...(input.now !== undefined ? { createdAt: input.now } : {}),
    });

    const promptRecord: AgentTaskPromptRecord = await this.taskStore.savePrompt({
      promptId: continuation.promptId,
      taskId: task.taskId,
      ...(task.parentTaskId ? { parentTaskId: task.parentTaskId } : {}),
      ...(task.rootTaskId ? { rootTaskId: task.rootTaskId } : {}),
      engagementId: task.engagementId,
      sessionKey: task.sessionKey,
      requesterActor: task.targetAgent,
      targetActor,
      kind: continuation.kind,
      humanOnly: continuation.humanOnly,
      ...(continuation.requesterSubjectId ? { requesterSubjectId: continuation.requesterSubjectId } : {}),
      payloadHash: continuation.payloadHash,
      summary: continuation.summary,
      ...(continuation.options ? { options: continuation.options } : {}),
      ...(continuation.payload !== undefined ? { payload: continuation.payload } : {}),
      status: 'pending',
      bubbledToParent: canRouteToParent,
      reachedHuman: !canRouteToParent,
      createdAt: continuation.createdAt,
      expiresAt: continuation.expiresAt,
    });

    const updatedTask = await this.#transitionState(task.taskId, 'input-required', {
      promptId: continuation.promptId,
      now: input.now,
    });

    const event: BubbledInputEvent = Object.freeze({
      task: updatedTask,
      prompt: promptRecord,
      continuation,
      routedTo,
      ...(parentTask ? { parentTask } : {}),
    });

    const inputWaiters = this.#taskInputWaiters.get(task.taskId);
    if (inputWaiters) {
      this.#taskInputWaiters.delete(task.taskId);
      for (const waiter of inputWaiters) waiter(promptRecord);
    }

    await this.#onInputRequired?.(event);
    return event;
  }

  /**
   * Answers an `input-required` prompt via `promptId`.
   * Parent agents may resolve non-`humanOnly` child prompts; `humanOnly` prompts reject non-human resolvers.
   */
  async respondInput(request: RespondInputRequest): Promise<RespondInputResult> {
    const existingPrompt = await this.taskStore.getPrompt(request.promptId);
    const existingContinuation = await this.continuationStore.get(request.promptId, request.now);
    const isHumanOnly = existingContinuation?.humanOnly
      ?? existingPrompt?.humanOnly
      ?? (existingContinuation?.kind === 'approval' || existingPrompt?.kind === 'approval');
    if (isHumanOnly && request.actorKind !== 'human') {
      return Object.freeze({
        ok: false as const,
        reason: 'unauthorized' as const,
        ...(existingContinuation ? { continuation: existingContinuation } : {}),
      });
    }
    if (request.actorKind !== 'human') {
      const resolver = request.resolvedBy?.trim();
      const targetTaskId = existingContinuation?.taskId ?? existingPrompt?.taskId;
      const targetTask = targetTaskId ? await this.taskStore.getTask(targetTaskId) : undefined;
      if (
        !resolver
        || (existingPrompt?.requesterActor && resolver === existingPrompt.requesterActor)
        || (targetTask?.targetAgent && resolver === targetTask.targetAgent)
      ) {
        return Object.freeze({
          ok: false as const,
          reason: 'unauthorized' as const,
          ...(existingContinuation ? { continuation: existingContinuation } : {}),
        });
      }
    }

    const result = await this.continuationStore.resolve(request.promptId, request);
    if (!result.ok) {
      if (result.reason === 'expired' && existingPrompt && existingPrompt.status === 'pending') {
        await this.taskStore.updatePromptStatus(request.promptId, 'expired');
      }
      return Object.freeze({
        ok: false as const,
        reason: result.reason,
        ...(result.continuation ? { continuation: result.continuation } : {}),
      });
    }

    const continuation = result.continuation;
    const resolution = continuation.resolution!;
    const updatedPrompt = (await this.taskStore.updatePromptStatus(request.promptId, 'resolved', {
      resolution,
      resolvedAt: continuation.resolvedAt,
    })) ?? {
      promptId: continuation.promptId,
      taskId: continuation.taskId ?? '',
      ...(continuation.parentTaskId ? { parentTaskId: continuation.parentTaskId } : {}),
      engagementId: '',
      sessionKey: continuation.sessionKey,
      requesterActor: '',
      targetActor: continuation.humanOnly ? 'human' : 'parent',
      kind: continuation.kind,
      humanOnly: continuation.humanOnly,
      payloadHash: continuation.payloadHash,
      summary: continuation.summary,
      status: 'resolved' as const,
      bubbledToParent: !continuation.humanOnly && Boolean(continuation.parentTaskId),
      reachedHuman: continuation.humanOnly || !continuation.parentTaskId,
      resolution,
      createdAt: continuation.createdAt,
      expiresAt: continuation.expiresAt,
      resolvedAt: continuation.resolvedAt,
    };

    let updatedTask: AgentTaskRecord | undefined;
    if (continuation.taskId) {
      const task = await this.taskStore.getTask(continuation.taskId);
      if (task && task.state === 'input-required') {
        updatedTask = await this.#transitionState(task.taskId, 'working', {
          promptId: null,
          metadata: { lastInputResolution: resolution },
          now: request.now,
        });
        const transport = this.resolveTransport(updatedTask.targetAgent);
        if (transport?.respondInput) {
          await transport.respondInput({
            task: updatedTask,
            promptId: request.promptId,
            resolution,
          });
        }
      } else {
        updatedTask = task;
      }
    }

    const resWaiters = this.#inputResolutionWaiters.get(request.promptId);
    if (resWaiters) {
      this.#inputResolutionWaiters.delete(request.promptId);
      for (const waiter of resWaiters) waiter.resolve(resolution);
    }

    await this.#onInputResolved?.(Object.freeze({
      ...(updatedTask ? { task: updatedTask } : {}),
      prompt: updatedPrompt,
      continuation,
      resolution,
    }));

    if (updatedTask) {
      await this.#onCoordinatorWakeUp?.(Object.freeze({
        kind: 'input_resolved' as const,
        engagementId: updatedTask.engagementId,
        sessionKey: updatedTask.sessionKey,
        ...(updatedTask.parentTaskId ? { parentTaskId: updatedTask.parentTaskId } : {}),
        task: updatedTask,
        timestamp: this.#now(),
      }));
    }

    return Object.freeze({
      ok: true as const,
      continuation,
      prompt: updatedPrompt,
      ...(updatedTask ? { task: updatedTask } : {}),
    });
  }

  /** Waits until a pending `promptId` receives a resolution (e.g. from parent or human). */
  waitForInputResolution(promptId: string): Promise<TurnContinuationResolution> {
    if (this.#disposed) {
      return Promise.reject(new Error('TaskSupervisor disposed'));
    }
    return this.continuationStore.get(promptId).then((cont) => {
      if (this.#disposed) {
        throw new Error('TaskSupervisor disposed');
      }
      if (cont?.status === 'resolved' && cont.resolution) {
        return cont.resolution;
      }
      if (cont?.status === 'canceled') {
        return Object.freeze({
          decision: 'cancel',
          ...(cont.cancelReason ? { rawInput: cont.cancelReason } : {}),
          actorKind: 'system' as const,
          source: 'system' as const,
        });
      }
      if (cont?.status === 'expired') {
        throw new Error(`Input prompt '${promptId}' expired`);
      }
      return new Promise<TurnContinuationResolution>((resolve, reject) => {
        const list = this.#inputResolutionWaiters.get(promptId) ?? [];
        list.push({ resolve, reject });
        this.#inputResolutionWaiters.set(promptId, list);
      });
    });
  }

  /**
   * True asynchronous mid-flight injection into `task:${taskId}` without blocking on an `ask`.
   */
  async followUpTask(input: FollowUpTaskInput): Promise<FollowUpTaskResult> {
    const content = input.content.trim();
    if (!content) {
      return Object.freeze({ ok: false as const, reason: 'empty_content' as const, taskId: input.taskId });
    }
    const task = await this.taskStore.getTask(input.taskId);
    if (!task) {
      return Object.freeze({ ok: false as const, reason: 'not_found' as const, taskId: input.taskId });
    }
    if (isTerminalTaskState(task.state)) {
      return Object.freeze({ ok: false as const, reason: 'terminal_task' as const, taskId: input.taskId });
    }

    const lane = `task:${task.taskId}`;
    const injection: TaskFollowUpInjection = Object.freeze({
      injectionId: generateInjectionId(),
      taskId: task.taskId,
      lane,
      fromActor: input.fromActor,
      content,
      ...(input.metadata ? { metadata: Object.freeze({ ...input.metadata }) } : {}),
      createdAt: this.#now(),
    });

    const queue = this.#followUps.get(task.taskId) ?? [];
    queue.push(injection);
    this.#followUps.set(task.taskId, queue);

    const transport = this.resolveTransport(task.targetAgent);
    if (transport?.followUp) {
      void transport.followUp({
        task,
        injection,
        signal: this.#controllers.get(task.taskId)?.signal,
      }).catch(() => undefined);
    }

    await this.#onFollowUpInjected?.(Object.freeze({ task, injection }));
    return Object.freeze({
      ok: true as const,
      queued: true as const,
      taskId: task.taskId,
      lane,
      injection,
    });
  }

  peekFollowUps(taskId: string): readonly TaskFollowUpInjection[] {
    return Object.freeze([...(this.#followUps.get(taskId) ?? [])]);
  }

  drainFollowUps(taskId: string): readonly TaskFollowUpInjection[] {
    const items = this.#followUps.get(taskId) ?? [];
    this.#followUps.delete(taskId);
    return Object.freeze([...items]);
  }

  async completeTask(
    taskId: string,
    patch: Readonly<{ result?: unknown; resultText?: string; remoteTaskId?: string }> = {},
  ): Promise<AgentTaskRecord> {
    const task = await this.#transitionState(taskId, 'completed', patch);
    this.#closeGrantBestEffort(task.grantId);
    if (!task.joinGroupId) {
      await this.#onCoordinatorWakeUp?.(Object.freeze({
        kind: 'task_completed' as const,
        engagementId: task.engagementId,
        sessionKey: task.sessionKey,
        ...(task.parentTaskId ? { parentTaskId: task.parentTaskId } : {}),
        task,
        timestamp: this.#now(),
      }));
    }
    return task;
  }

  async failTask(
    taskId: string,
    error: string,
    patch: Readonly<{ remoteTaskId?: string }> = {},
  ): Promise<AgentTaskRecord> {
    const task = await this.#transitionState(taskId, 'failed', { error, ...patch });
    this.#closeGrantBestEffort(task.grantId);
    if (!task.joinGroupId) {
      await this.#onCoordinatorWakeUp?.(Object.freeze({
        kind: 'task_failed' as const,
        engagementId: task.engagementId,
        sessionKey: task.sessionKey,
        ...(task.parentTaskId ? { parentTaskId: task.parentTaskId } : {}),
        task,
        timestamp: this.#now(),
      }));
    }
    return task;
  }

  /**
   * Cancels `rootTaskId` and its entire persisted `agent_tasks` DAG (BFS traversal),
   * canceling local controllers, remote A2A child tasks, pending prompts, and refunding
   * reserved child budget grants back to their parent grants.
   */
  async cancelTaskCascade(
    rootTaskId: string,
    reason = 'canceled',
  ): Promise<CancelTaskCascadeResult> {
    const root = await this.taskStore.getTask(rootTaskId);
    if (!root) {
      return Object.freeze({
        rootTaskId,
        canceledTaskIds: Object.freeze([]),
        skippedTaskIds: Object.freeze([rootTaskId]),
        refundedGrantIds: Object.freeze([]),
        remoteCancelErrors: Object.freeze([]),
      });
    }

    const descendants = await this.taskStore.getDescendants(rootTaskId);
    const bfsOrder = [root, ...descendants];

    const canceledTaskIds: string[] = [];
    const skippedTaskIds: string[] = [];
    const refundedGrantIds: string[] = [];
    const remoteCancelErrors: Array<{ readonly taskId: string; readonly error: string }> = [];

    try {
      for (const task of bfsOrder) {
        if (isTerminalTaskState(task.state)) {
          skippedTaskIds.push(task.taskId);
          continue;
        }

        const controller = this.#controllers.get(task.taskId);
        if (controller && !controller.signal.aborted) {
          controller.abort(reason);
        }

        const transport = this.resolveTransport(task.targetAgent);
        if (transport && (task.location === 'a2a' || transport.location === 'a2a')) {
          try {
            await transport.cancel(task, reason);
          } catch (error) {
            remoteCancelErrors.push({ taskId: task.taskId, error: errorMessage(error) });
          }
        }

        if (task.mailId && this.#harness) {
          this.#harness.cancel(task.mailId, reason);
        }

        const systemAuth = { actorKind: 'system' as const };
        if (task.promptId) {
          await this.continuationStore.cancel(task.promptId, reason, this.#now(), systemAuth).catch(() => undefined);
          await this.taskStore.updatePromptStatus(task.promptId, 'canceled', {
            cancelReason: reason,
            resolvedAt: this.#now(),
          });
          this.#settleCanceledInputWaiters(task.promptId, reason);
        }
        const extraPending = await this.taskStore.listPrompts({ taskId: task.taskId, status: 'pending' });
        for (const prompt of extraPending) {
          await this.continuationStore.cancel(prompt.promptId, reason, this.#now(), systemAuth).catch(() => undefined);
          await this.taskStore.updatePromptStatus(prompt.promptId, 'canceled', {
            cancelReason: reason,
            resolvedAt: this.#now(),
          });
          this.#settleCanceledInputWaiters(prompt.promptId, reason);
        }

        this.#followUps.delete(task.taskId);

        const latest = await this.taskStore.getTask(task.taskId);
        if (!latest || isTerminalTaskState(latest.state)) {
          skippedTaskIds.push(task.taskId);
          continue;
        }

        await this.#transitionState(task.taskId, 'canceled', { cancelReason: reason });
        canceledTaskIds.push(task.taskId);
      }
    } finally {
      // Refund reserved budgets deepest-first so each child rolls up cleanly to its parent.
      if (this.#budgetLedger) {
        for (let idx = bfsOrder.length - 1; idx >= 0; idx -= 1) {
          const task = bfsOrder[idx]!;
          if (!task.grantId) continue;
          const closed = this.#budgetLedger.close(task.grantId);
          if (closed.ok) {
            refundedGrantIds.push(task.grantId);
          }
        }
      }
    }

    return Object.freeze({
      rootTaskId,
      canceledTaskIds: Object.freeze(canceledTaskIds),
      skippedTaskIds: Object.freeze(skippedTaskIds),
      refundedGrantIds: Object.freeze(refundedGrantIds),
      remoteCancelErrors: Object.freeze(remoteCancelErrors),
    });
  }

  /** Waits until `taskId` reaches a terminal state (`completed` | `failed` | `canceled`). */
  async waitForTask(taskId: string, timeoutMs?: number): Promise<AgentTaskRecord | undefined> {
    if (this.#disposed) return undefined;
    const current = await this.taskStore.getTask(taskId);
    if (this.#disposed) return undefined;
    if (!current) return undefined;
    if (isTerminalTaskState(current.state)) return current;

    return new Promise<AgentTaskRecord | undefined>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onDone = (finalTask: AgentTaskRecord | undefined): void => {
        if (timer !== undefined) clearTimeout(timer);
        this.#removeTerminalWaiter(taskId, onDone);
        resolve(finalTask);
      };
      this.#addTerminalWaiter(taskId, onDone);
      if (timeoutMs !== undefined && timeoutMs >= 0) {
        timer = setTimeout(() => {
          this.#removeTerminalWaiter(taskId, onDone);
          void this.taskStore.getTask(taskId).then(resolve, () => resolve(undefined));
        }, timeoutMs);
        timer.unref?.();
      }
    });
  }

  /**
   * Creates a 15s (configurable) throttled progress batcher for in-place progress card updates.
   * Coalesces multiple updates per `taskId` to their latest state between flushes.
   */
  createProgressAggregator(options: ProgressAggregatorOptions): ProgressAggregator {
    const throttleMs = Math.max(1, Math.trunc(options.throttleMs ?? this.#progressThrottleMs));
    const leading = options.leading ?? true;
    const now = options.now ?? this.#now;
    const buffered = new Map<string, TaskProgressEvent>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastFlushAt: number | undefined;
    let suppressedCount = 0;
    let disposed = false;

    const clearTimer = (): void => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };

    const doFlush = async (): Promise<ProgressBatchFlush | undefined> => {
      clearTimer();
      if (buffered.size === 0) return undefined;
      const events = Object.freeze([...buffered.values()]);
      const suppressed = suppressedCount;
      buffered.clear();
      suppressedCount = 0;
      const flushedAt = now();
      lastFlushAt = flushedAt;
      const batch: ProgressBatchFlush = Object.freeze({
        engagementId: options.engagementId,
        events,
        flushedAt,
        suppressedCount: suppressed,
      });
      await options.onFlush(batch);
      return batch;
    };

    const scheduleFlush = (delayMs: number): void => {
      if (timer !== undefined || disposed) return;
      timer = setTimeout(() => {
        timer = undefined;
        void doFlush();
      }, delayMs);
      timer.unref?.();
    };

    const aggregator: ProgressAggregator = {
      push(event: TaskProgressEvent) {
        if (disposed) return;
        const currentNow = now();
        if (buffered.has(event.taskId)) {
          suppressedCount += 1;
        }
        buffered.set(event.taskId, Object.freeze({ ...event }));

        const elapsed = lastFlushAt === undefined ? Infinity : currentNow - lastFlushAt;
        if (leading && elapsed >= throttleMs) {
          void doFlush();
          return;
        }
        const remaining = lastFlushAt === undefined
          ? throttleMs
          : Math.max(1, throttleMs - elapsed);
        scheduleFlush(remaining);
      },
      flush: () => doFlush(),
      pendingCount: () => buffered.size,
      dispose: () => {
        disposed = true;
        clearTimer();
        buffered.clear();
        suppressedCount = 0;
        this.#aggregators.delete(aggregator);
      },
    };

    this.#aggregators.add(aggregator);
    return aggregator;
  }

  /** Disposes local controllers and timers without canceling durable tasks in storage. */
  dispose(reason = 'supervisor_disposed'): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const controller of this.#controllers.values()) {
      if (!controller.signal.aborted) controller.abort(reason);
    }
    this.#controllers.clear();
    for (const barrier of this.#joinBarriers.values()) {
      if (barrier.timer !== undefined) {
        clearTimeout(barrier.timer);
        barrier.timer = undefined;
      }
      if (!barrier.settled) {
        barrier.settled = true;
        barrier.resolve(Object.freeze({
          joinGroupId: barrier.joinGroupId,
          mode: barrier.spec.mode,
          status: 'failed' as const,
          ...(barrier.spec.quorum !== undefined ? { quorum: barrier.spec.quorum } : {}),
          tasks: Object.freeze([]),
          completed: Object.freeze([]),
          failed: Object.freeze([]),
          canceled: Object.freeze([]),
          pending: Object.freeze([]),
          settledAt: this.#now(),
        }));
      }
    }
    this.#joinBarriers.clear();
    for (const waiters of this.#taskTerminalWaiters.values()) {
      for (const waiter of waiters) waiter(undefined);
    }
    this.#taskTerminalWaiters.clear();
    for (const waiters of this.#taskInputWaiters.values()) {
      for (const waiter of waiters) waiter(undefined);
    }
    this.#taskInputWaiters.clear();
    const disposeError = new Error(`TaskSupervisor disposed: ${reason}`);
    for (const waiters of this.#inputResolutionWaiters.values()) {
      for (const waiter of waiters) waiter.reject(disposeError);
    }
    this.#inputResolutionWaiters.clear();
    this.#followUps.clear();
    for (const agg of [...this.#aggregators]) {
      agg.dispose();
    }
    this.#aggregators.clear();
  }

  #closeGrantBestEffort(grantId: string | undefined): void {
    if (!grantId || !this.#budgetLedger) return;
    this.#budgetLedger.close(grantId);
  }

  #settleCanceledInputWaiters(promptId: string, reason?: string): void {
    const waiters = this.#inputResolutionWaiters.get(promptId);
    if (!waiters) return;
    this.#inputResolutionWaiters.delete(promptId);
    const resolution: TurnContinuationResolution = Object.freeze({
      decision: 'cancel',
      ...(reason ? { rawInput: reason } : {}),
      actorKind: 'system',
      source: 'system',
    });
    for (const waiter of waiters) waiter.resolve(resolution);
  }

  #addTerminalWaiter(taskId: string, waiter: (task: AgentTaskRecord | undefined) => void): void {
    const list = this.#taskTerminalWaiters.get(taskId) ?? [];
    list.push(waiter);
    this.#taskTerminalWaiters.set(taskId, list);
  }

  #removeTerminalWaiter(taskId: string, waiter: (task: AgentTaskRecord | undefined) => void): void {
    const list = this.#taskTerminalWaiters.get(taskId);
    if (!list) return;
    const idx = list.indexOf(waiter);
    if (idx >= 0) list.splice(idx, 1);
    if (list.length === 0) this.#taskTerminalWaiters.delete(taskId);
  }

  #addInputWaiter(taskId: string, waiter: (prompt: AgentTaskPromptRecord | undefined) => void): void {
    const list = this.#taskInputWaiters.get(taskId) ?? [];
    list.push(waiter);
    this.#taskInputWaiters.set(taskId, list);
  }

  #removeInputWaiter(taskId: string, waiter: (prompt: AgentTaskPromptRecord | undefined) => void): void {
    const list = this.#taskInputWaiters.get(taskId);
    if (!list) return;
    const idx = list.indexOf(waiter);
    if (idx >= 0) list.splice(idx, 1);
    if (list.length === 0) this.#taskInputWaiters.delete(taskId);
  }

  async #transitionState(
    taskId: string,
    nextState: AgentTaskState,
    patch: Parameters<DurableTaskStore['updateTaskState']>[2] = {},
  ): Promise<AgentTaskRecord> {
    const prev = await this.taskStore.getTask(taskId);
    const updated = await this.taskStore.updateTaskState(taskId, nextState, patch);

    if (isTerminalTaskState(updated.state)) {
      this.#controllers.delete(taskId);
      const waiters = this.#taskTerminalWaiters.get(taskId);
      if (waiters) {
        this.#taskTerminalWaiters.delete(taskId);
        for (const waiter of waiters) waiter(updated);
      }
      this.#taskInputWaiters.delete(taskId);
    }

    await this.#onTaskStateChanged?.(Object.freeze({
      task: updated,
      ...(prev ? { previousState: prev.state } : {}),
      timestamp: this.#now(),
    }));

    if (updated.joinGroupId) {
      await this.#evaluateJoinBarrier(updated.joinGroupId);
    }
    return updated;
  }

  async #evaluateJoinBarrier(joinGroupId: string): Promise<void> {
    const barrier = this.#joinBarriers.get(joinGroupId);
    if (!barrier || barrier.settled) return;

    const tasks = await Promise.all(barrier.taskIds.map((id) => this.taskStore.getTask(id)));
    const present = tasks.filter((t): t is AgentTaskRecord => t !== undefined);
    const completed = present.filter((t) => t.state === 'completed');
    const failed = present.filter((t) => t.state === 'failed');
    const canceled = present.filter((t) => t.state === 'canceled');
    const nonTerminal = present.filter((t) => !isTerminalTaskState(t.state));

    if (barrier.spec.mode === 'all') {
      if (barrier.spec.failFast && (failed.length > 0 || canceled.length > 0)) {
        await this.#settleJoinBarrier(barrier, 'failed');
        return;
      }
      if (present.length === barrier.taskIds.length && nonTerminal.length === 0) {
        const status = failed.length === 0 && canceled.length === 0 ? 'satisfied' : 'failed';
        await this.#settleJoinBarrier(barrier, status);
      }
      return;
    }

    const quorum = barrier.spec.quorum ?? barrier.taskIds.length;
    if (completed.length >= quorum) {
      await this.#settleJoinBarrier(barrier, 'satisfied');
      return;
    }
    if (completed.length + nonTerminal.length < quorum) {
      await this.#settleJoinBarrier(barrier, 'failed');
    }
  }

  async #settleJoinBarrier(
    barrier: JoinBarrierState,
    status: TaskJoinResult['status'],
  ): Promise<void> {
    if (barrier.settled) return;
    barrier.settled = true;
    if (barrier.timer !== undefined) {
      clearTimeout(barrier.timer);
      barrier.timer = undefined;
    }
    this.#joinBarriers.delete(barrier.joinGroupId);

    const resolved = await Promise.all(barrier.taskIds.map((id) => this.taskStore.getTask(id)));
    const tasks = resolved.filter((t): t is AgentTaskRecord => t !== undefined);
    const pending = tasks.filter((t) => !isTerminalTaskState(t.state));

    if (barrier.spec.cancelRemaining && pending.length > 0) {
      for (const rem of pending) {
        await this.cancelTaskCascade(rem.taskId, `join barrier ${status}`);
      }
    }

    const refreshed = barrier.spec.cancelRemaining && pending.length > 0
      ? (await Promise.all(barrier.taskIds.map((id) => this.taskStore.getTask(id)))).filter((t): t is AgentTaskRecord => t !== undefined)
      : tasks;

    const result: TaskJoinResult = Object.freeze({
      joinGroupId: barrier.joinGroupId,
      mode: barrier.spec.mode,
      status,
      ...(barrier.spec.quorum !== undefined ? { quorum: barrier.spec.quorum } : {}),
      tasks: Object.freeze(refreshed),
      completed: Object.freeze(refreshed.filter((t) => t.state === 'completed')),
      failed: Object.freeze(refreshed.filter((t) => t.state === 'failed')),
      canceled: Object.freeze(refreshed.filter((t) => t.state === 'canceled')),
      pending: Object.freeze(refreshed.filter((t) => !isTerminalTaskState(t.state))),
      settledAt: this.#now(),
    });

    try {
      await Promise.resolve(barrier.onJoinSettled?.(result)).catch((err) => {
        supervisorLogger.warn(`join barrier onJoinSettled callback failed (${barrier.joinGroupId}): ${errorMessage(err)}`);
      });
      await Promise.resolve(this.#onCoordinatorWakeUp?.(Object.freeze({
        kind: 'join_settled' as const,
        engagementId: barrier.engagementId,
        sessionKey: barrier.sessionKey,
        ...(barrier.parentTaskId ? { parentTaskId: barrier.parentTaskId } : {}),
        joinGroupId: barrier.joinGroupId,
        joinResult: result,
        timestamp: result.settledAt,
      }))).catch((err) => {
        supervisorLogger.warn(`join barrier wakeUp callback failed (${barrier.joinGroupId}): ${errorMessage(err)}`);
      });
    } finally {
      barrier.resolve(result);
    }
  }
}

export interface TaskRecoveryCoordinatorOptions {
  readonly supervisor: TaskSupervisor;
  readonly now?: () => number;
  readonly onPromptRehydrated?: (prompt: AgentTaskPromptRecord, continuation: TurnContinuation) => Promise<void> | void;
}

/**
 * Re-hydrates durable tasks and prompt anchors after restart or HMR, re-dispatching
 * `submitted` tasks, applying `recoveryPolicy` to interrupted `working` tasks,
 * and reconciling remote A2A tasks via `transport.getTaskStatus`.
 */
export class TaskRecoveryCoordinator {
  readonly #supervisor: TaskSupervisor;
  readonly #now: () => number;
  readonly #onPromptRehydrated?: TaskRecoveryCoordinatorOptions['onPromptRehydrated'];

  constructor(options: TaskRecoveryCoordinatorOptions) {
    this.#supervisor = options.supervisor;
    this.#now = options.now ?? Date.now;
    this.#onPromptRehydrated = options.onPromptRehydrated;
  }

  async recoverOnBoot(options: Readonly<{ now?: number }> = {}): Promise<TaskRecoveryReport> {
    const nowMs = options.now ?? this.#now();
    const { taskStore, continuationStore } = this.#supervisor;

    await taskStore.hydrate();
    await continuationStore.hydrate(nowMs);

    const allTasks = await taskStore.listTasks();
    const rehydratedPrompts: string[] = [];
    const redispatchedSubmitted: string[] = [];
    const resumedWorking: string[] = [];
    const promptedWorking: string[] = [];
    const failedWorking: string[] = [];
    const reconciledRemote: Array<{
      readonly taskId: string;
      readonly previousState: AgentTaskState;
      readonly currentState: AgentTaskState;
    }> = [];
    const expiredPrompts: string[] = [];
    const errors: Array<{ readonly taskId: string; readonly error: string }> = [];

    for (const task of allTasks) {
      if (isTerminalTaskState(task.state)) continue;

      try {
        if (task.state === 'input-required') {
          await this.#recoverInputRequired(task, nowMs, {
            rehydratedPrompts,
            expiredPrompts,
            resumedWorking,
            reconciledRemote,
          });
          continue;
        }

        if (task.state === 'submitted') {
          await this.#supervisor.resumeTask(task);
          redispatchedSubmitted.push(task.taskId);
          continue;
        }

        if (task.state === 'working') {
          if (task.location === 'a2a') {
            const reconciled = await this.#reconcileRemoteWorking(task, {
              rehydratedPrompts,
              reconciledRemote,
            });
            if (reconciled) continue;
          }
          await this.#recoverByPolicy(task, {
            resumedWorking,
            promptedWorking,
            failedWorking,
          });
        }
      } catch (error) {
        errors.push({ taskId: task.taskId, error: errorMessage(error) });
      }
    }

    return Object.freeze({
      hydratedTasks: allTasks.length,
      rehydratedPrompts: Object.freeze(rehydratedPrompts),
      redispatchedSubmitted: Object.freeze(redispatchedSubmitted),
      resumedWorking: Object.freeze(resumedWorking),
      promptedWorking: Object.freeze(promptedWorking),
      failedWorking: Object.freeze(failedWorking),
      reconciledRemote: Object.freeze(reconciledRemote),
      expiredPrompts: Object.freeze(expiredPrompts),
      errors: Object.freeze(errors),
    });
  }

  async #recoverInputRequired(
    task: AgentTaskRecord,
    nowMs: number,
    acc: {
      rehydratedPrompts: string[];
      expiredPrompts: string[];
      resumedWorking: string[];
      reconciledRemote: Array<{ readonly taskId: string; readonly previousState: AgentTaskState; readonly currentState: AgentTaskState }>;
    },
  ): Promise<void> {
    if (task.location === 'a2a') {
      const transport = this.#supervisor.resolveTransport(task.targetAgent);
      const remoteStatus = transport?.getTaskStatus ? await transport.getTaskStatus(task).catch(() => undefined) : undefined;
      if (remoteStatus && remoteStatus.state !== 'input-required') {
        const applied = await this.#applyRemoteStatus(task, remoteStatus.state, remoteStatus);
        acc.reconciledRemote.push({
          taskId: task.taskId,
          previousState: task.state,
          currentState: applied.state,
        });
        return;
      }
    }

    const promptId = task.promptId;
    if (!promptId) {
      await this.#supervisor.failTask(task.taskId, 'Task in input-required state without a promptId');
      return;
    }

    const continuation = await this.#supervisor.continuationStore.get(promptId, nowMs);
    const prompt = await this.#supervisor.taskStore.getPrompt(promptId);

    if (!continuation || continuation.status === 'expired') {
      if (prompt && prompt.status === 'pending') {
        await this.#supervisor.taskStore.updatePromptStatus(promptId, 'expired');
      }
      acc.expiredPrompts.push(promptId);
      await this.#supervisor.failTask(task.taskId, 'Input prompt expired before recovery');
      return;
    }

    if (continuation.status === 'canceled') {
      if (prompt && prompt.status === 'pending') {
        await this.#supervisor.taskStore.updatePromptStatus(promptId, 'canceled', {
          cancelReason: continuation.cancelReason ?? 'canceled',
          resolvedAt: continuation.resolvedAt ?? nowMs,
        });
      }
      await this.#supervisor.cancelTaskCascade(task.taskId, continuation.cancelReason ?? 'Input prompt canceled');
      return;
    }

    if (continuation.status === 'resolved') {
      if (prompt && prompt.status === 'pending' && continuation.resolution) {
        await this.#supervisor.taskStore.updatePromptStatus(promptId, 'resolved', {
          resolution: continuation.resolution,
          resolvedAt: continuation.resolvedAt ?? nowMs,
        });
      }
      await this.#supervisor.taskStore.updateTaskState(task.taskId, 'working', {
        promptId: null,
        ...(continuation.resolution ? { metadata: { lastInputResolution: continuation.resolution } } : {}),
      });
      if (task.recoveryPolicy !== 'fail') {
        await this.#supervisor.resumeTask((await this.#supervisor.taskStore.getTask(task.taskId)) ?? task);
        acc.resumedWorking.push(task.taskId);
      }
      return;
    }

    // Still pending: rehydrate prompt anchor so inbound reply with promptId matches cleanly.
    acc.rehydratedPrompts.push(promptId);
    if (prompt) {
      await this.#onPromptRehydrated?.(prompt, continuation);
    }
  }

  async #reconcileRemoteWorking(
    task: AgentTaskRecord,
    acc: {
      rehydratedPrompts: string[];
      reconciledRemote: Array<{ readonly taskId: string; readonly previousState: AgentTaskState; readonly currentState: AgentTaskState }>;
    },
  ): Promise<boolean> {
    const transport = this.#supervisor.resolveTransport(task.targetAgent);
    if (!transport?.getTaskStatus) return false;

    let remoteStatus;
    try {
      remoteStatus = await transport.getTaskStatus(task);
    } catch {
      return false;
    }
    if (!remoteStatus) return false;

    const updated = await this.#applyRemoteStatus(task, remoteStatus.state, remoteStatus);
    if (updated.state === 'input-required' && updated.promptId) {
      acc.rehydratedPrompts.push(updated.promptId);
    }
    acc.reconciledRemote.push({
      taskId: task.taskId,
      previousState: task.state,
      currentState: updated.state,
    });
    return true;
  }

  async #applyRemoteStatus(
    task: AgentTaskRecord,
    remoteState: AgentTaskState,
    details: Readonly<{
      result?: unknown;
      resultText?: string;
      error?: string;
      remoteTaskId?: string;
      prompt?: BubbleInputRequiredInput extends infer P ? Omit<P, 'taskId'> : never;
    }>,
  ): Promise<AgentTaskRecord> {
    if (remoteState === 'completed') {
      return this.#supervisor.completeTask(task.taskId, {
        ...(details.result !== undefined ? { result: details.result } : {}),
        ...(details.resultText !== undefined ? { resultText: details.resultText } : {}),
        ...(details.remoteTaskId ? { remoteTaskId: details.remoteTaskId } : {}),
      });
    }
    if (remoteState === 'failed') {
      return this.#supervisor.failTask(task.taskId, details.error ?? 'Remote A2A task failed', {
        ...(details.remoteTaskId ? { remoteTaskId: details.remoteTaskId } : {}),
      });
    }
    if (remoteState === 'canceled') {
      await this.#supervisor.cancelTaskCascade(task.taskId, details.error ?? 'Remote A2A task canceled');
      return (await this.#supervisor.taskStore.getTask(task.taskId)) ?? task;
    }
    if (remoteState === 'input-required') {
      const bubbled = await this.#supervisor.bubbleInputRequired({
        taskId: task.taskId,
        ...(details.prompt ?? { kind: 'clarification', summary: 'Remote task requires input' }),
      });
      return bubbled.task;
    }
    return task;
  }

  async #recoverByPolicy(
    task: AgentTaskRecord,
    acc: {
      resumedWorking: string[];
      promptedWorking: string[];
      failedWorking: string[];
    },
  ): Promise<void> {
    if (task.recoveryPolicy === 'resume') {
      await this.#supervisor.resumeTask(task);
      acc.resumedWorking.push(task.taskId);
      return;
    }
    if (task.recoveryPolicy === 'ask') {
      await this.#supervisor.bubbleInputRequired({
        taskId: task.taskId,
        kind: 'approval',
        humanOnly: true,
        summary: `Interrupted task "${task.brief}" (${task.targetAgent}) was in progress during restart. Resume or cancel?`,
        options: [
          { value: 'resume', label: '继续执行', aliases: ['resume', 'continue', 'yes'], role: 'approve' },
          { value: 'cancel', label: '取消任务', aliases: ['cancel', 'abort', 'no'], role: 'reject' },
        ],
        payload: { taskId: task.taskId, targetAgent: task.targetAgent, recoveryPolicy: task.recoveryPolicy },
      });
      acc.promptedWorking.push(task.taskId);
      return;
    }
    await this.#supervisor.failTask(task.taskId, 'Task interrupted during process restart (recoveryPolicy=fail)');
    acc.failedWorking.push(task.taskId);
  }
}
