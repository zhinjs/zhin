/**
 * Phase 5A — Durable AgentTask Orchestration types and state machine contracts.
 *
 * Aligns local and remote (A2A) multi-agent task execution on a single 6-state
 * lifecycle, CAS shared board entries, barrier joins, cross-layer prompt bubbling,
 * and configurable boot recovery policies.
 */

import { randomUUID } from 'node:crypto';
import type {
  AgentCeiling,
  BoardEntryKind,
  BoardTodoStatus,
  BudgetAmounts,
  Mail,
} from '@zhin.js/harness';
import type {
  TurnContinuation,
  TurnContinuationActorKind,
  TurnContinuationResolution,
  TurnContinuationResolutionSource,
  TurnSuspensionKind,
  TurnSuspensionOption,
} from '../suspension/index.js';

export const TASK_ID_PREFIX = 'tsk_' as const;
export const JOIN_GROUP_ID_PREFIX = 'jgrp_' as const;
export const INJECTION_ID_PREFIX = 'inj_' as const;

/** Default retention window for durable orchestration records (7 days). */
export const DEFAULT_TASK_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/** Default throttle interval for batched progress updates (15 seconds). */
export const DEFAULT_PROGRESS_THROTTLE_MS = 15_000;

export const AGENT_TASK_STATES = [
  'submitted',
  'working',
  'input-required',
  'completed',
  'failed',
  'canceled',
] as const;

export type AgentTaskState = (typeof AGENT_TASK_STATES)[number];

export const TERMINAL_TASK_STATES: ReadonlySet<AgentTaskState> = new Set([
  'completed',
  'failed',
  'canceled',
]);

export const ALLOWED_TASK_TRANSITIONS: Readonly<Record<AgentTaskState, readonly AgentTaskState[]>> = Object.freeze({
  submitted: Object.freeze(['working', 'input-required', 'completed', 'failed', 'canceled'] as const),
  working: Object.freeze(['input-required', 'completed', 'failed', 'canceled'] as const),
  'input-required': Object.freeze(['working', 'completed', 'failed', 'canceled'] as const),
  completed: Object.freeze([] as const),
  failed: Object.freeze([] as const),
  canceled: Object.freeze([] as const),
});

export function isAgentTaskState(value: unknown): value is AgentTaskState {
  return typeof value === 'string' && (AGENT_TASK_STATES as readonly string[]).includes(value);
}

export function isTerminalTaskState(state: AgentTaskState): boolean {
  return TERMINAL_TASK_STATES.has(state);
}

export function canTransitionTaskState(from: AgentTaskState, to: AgentTaskState): boolean {
  return ALLOWED_TASK_TRANSITIONS[from].includes(to);
}

export function generateTaskId(): string {
  return `${TASK_ID_PREFIX}${randomUUID().replace(/-/g, '')}`;
}

export function generateJoinGroupId(): string {
  return `${JOIN_GROUP_ID_PREFIX}${randomUUID().replace(/-/g, '')}`;
}

export function generateInjectionId(): string {
  return `${INJECTION_ID_PREFIX}${randomUUID().replace(/-/g, '')}`;
}

export type TaskRecoveryPolicy = 'resume' | 'ask' | 'fail';

export type AgentTaskKind = 'ask' | 'delegate' | 'remote';

export type AgentPeerLocation = 'local' | 'a2a';

export interface AgentTask {
  readonly taskId: string;
  readonly engagementId: string;
  readonly sessionKey: string;
  readonly parentTaskId?: string;
  readonly rootTaskId?: string;
  readonly joinGroupId?: string;
  readonly requesterActor: string;
  readonly targetAgent: string;
  readonly kind: AgentTaskKind;
  readonly location: AgentPeerLocation;
  readonly state: AgentTaskState;
  readonly recoveryPolicy: TaskRecoveryPolicy;
  readonly brief: string;
  readonly deliverable?: string;
  readonly mailId?: string;
  readonly grantId?: string;
  readonly remoteTaskId?: string;
  readonly remoteEndpoint?: string;
  readonly promptId?: string;
  readonly checkpointId?: string;
  readonly result?: unknown;
  readonly resultText?: string;
  readonly error?: string;
  readonly cancelReason?: string;
  readonly progressMessage?: string;
  readonly progressPercent?: number;
  readonly budget?: Partial<BudgetAmounts>;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly startedAt?: number;
  readonly completedAt?: number;
  readonly expiresAt?: number;
}

export interface AgentTaskRecord extends AgentTask {
  readonly version: number;
}

export type AgentTaskPromptStatus = 'pending' | 'resolved' | 'expired' | 'canceled';

export interface AgentTaskPromptRecord {
  readonly promptId: string;
  readonly taskId: string;
  readonly parentTaskId?: string;
  readonly rootTaskId?: string;
  readonly engagementId: string;
  readonly sessionKey: string;
  readonly requesterActor: string;
  readonly targetActor: string;
  readonly kind: TurnSuspensionKind;
  readonly humanOnly: boolean;
  readonly requesterSubjectId?: string;
  readonly payloadHash: string;
  readonly summary: string;
  readonly options?: readonly TurnSuspensionOption[];
  readonly payload?: unknown;
  readonly status: AgentTaskPromptStatus;
  readonly bubbledToParent: boolean;
  readonly reachedHuman: boolean;
  readonly resolution?: TurnContinuationResolution;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly resolvedAt?: number;
  readonly cancelReason?: string;
}

export type EngagementBoardKind = BoardEntryKind;
export type EngagementBoardTodoStatus = BoardTodoStatus;

export interface EngagementBoardEntry {
  readonly engagementId: string;
  readonly key: string;
  readonly kind: EngagementBoardKind;
  readonly value: unknown;
  readonly author: string;
  readonly taskId?: string;
  readonly status?: EngagementBoardTodoStatus;
  readonly version: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly expiresAt?: number;
}

export interface WriteBoardEntryInput {
  readonly engagementId: string;
  readonly key: string;
  readonly kind?: EngagementBoardKind;
  readonly value: unknown;
  readonly author?: string;
  readonly taskId?: string;
  readonly status?: EngagementBoardTodoStatus;
  /**
   * Optimistic CAS lock:
   * - `0`: entry must not exist yet (create-if-absent)
   * - `N >= 1`: entry must currently be at version `N`
   * - `undefined`: unconditional write (auto-increments version)
   */
  readonly expectedVersion?: number;
  readonly ttlMs?: number;
  readonly expiresAt?: number;
  readonly now?: number;
}

export type BoardWriteResult =
  | Readonly<{ ok: true; entry: EngagementBoardEntry }>
  | Readonly<{
      ok: false;
      conflict: true;
      reason: 'version_conflict';
      engagementId: string;
      key: string;
      expectedVersion: number;
      actualVersion: number;
      current?: EngagementBoardEntry;
    }>;

export class BoardVersionConflictError extends Error {
  readonly code = 'BOARD_VERSION_CONFLICT' as const;
  readonly engagementId: string;
  readonly key: string;
  readonly expectedVersion: number;
  readonly actualVersion: number;
  readonly current?: EngagementBoardEntry;

  constructor(conflict: Extract<BoardWriteResult, { ok: false }>) {
    super(
      `Board CAS conflict on "${conflict.key}" (engagement ${conflict.engagementId}): `
      + `expected v${conflict.expectedVersion}, actual v${conflict.actualVersion}`,
    );
    this.name = 'BoardVersionConflictError';
    this.engagementId = conflict.engagementId;
    this.key = conflict.key;
    this.expectedVersion = conflict.expectedVersion;
    this.actualVersion = conflict.actualVersion;
    this.current = conflict.current;
  }
}

export type TaskJoinMode = 'all' | 'quorum';

export interface TaskJoinSpec {
  readonly mode: TaskJoinMode;
  readonly quorum?: number;
  readonly timeoutMs?: number;
  readonly failFast?: boolean;
  readonly cancelRemaining?: boolean;
}

export type TaskJoinStatus = 'satisfied' | 'failed' | 'timed_out';

export interface TaskJoinResult {
  readonly joinGroupId: string;
  readonly mode: TaskJoinMode;
  readonly status: TaskJoinStatus;
  readonly quorum?: number;
  readonly tasks: readonly AgentTaskRecord[];
  readonly completed: readonly AgentTaskRecord[];
  readonly failed: readonly AgentTaskRecord[];
  readonly canceled: readonly AgentTaskRecord[];
  readonly pending: readonly AgentTaskRecord[];
  readonly settledAt: number;
}

export interface TaskProgressEvent {
  readonly taskId: string;
  readonly engagementId: string;
  readonly sessionKey: string;
  readonly targetAgent: string;
  readonly state: AgentTaskState;
  readonly message: string;
  readonly percent?: number;
  readonly timestamp: number;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface AgentPeerSkill {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly tags?: readonly string[];
}

export interface AgentPeer {
  readonly id: string;
  readonly name: string;
  readonly displayName?: string;
  readonly description: string;
  readonly location: AgentPeerLocation;
  readonly skills: readonly (string | AgentPeerSkill)[];
  readonly authorityCeiling: AgentCeiling;
  readonly budgetCeiling?: Partial<BudgetAmounts>;
  readonly endpointUrl?: string;
  readonly available?: boolean;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface TaskInputPromptRequest {
  readonly kind: TurnSuspensionKind;
  readonly summary: string;
  readonly humanOnly?: boolean;
  readonly requesterSubjectId?: string;
  readonly options?: readonly TurnSuspensionOption[];
  readonly payload?: unknown;
  readonly checkpointId?: string;
  readonly ttlMs?: number;
}

export interface TaskTransportDispatchPayload {
  readonly task: AgentTaskRecord;
  readonly mail?: Mail;
  readonly budget?: Partial<BudgetAmounts>;
  readonly signal: AbortSignal;
}

export interface TaskTransportDispatchResult {
  readonly accepted: boolean;
  readonly state: AgentTaskState;
  readonly remoteTaskId?: string;
  readonly result?: unknown;
  readonly resultText?: string;
  readonly error?: string;
  readonly prompt?: TaskInputPromptRequest;
}

export interface TaskTransportStatusResult {
  readonly taskId: string;
  readonly remoteTaskId?: string;
  readonly state: AgentTaskState;
  readonly result?: unknown;
  readonly resultText?: string;
  readonly error?: string;
  readonly progressMessage?: string;
  readonly progressPercent?: number;
  readonly prompt?: TaskInputPromptRequest;
}

export interface TaskTransport {
  readonly location: AgentPeerLocation;
  canHandle(peer: AgentPeer | string): boolean;
  dispatch(payload: TaskTransportDispatchPayload): Promise<TaskTransportDispatchResult>;
  followUp?(input: {
    readonly task: AgentTaskRecord;
    readonly injection: TaskFollowUpInjection;
    readonly signal?: AbortSignal;
  }): Promise<{ readonly accepted: boolean; readonly message?: string }>;
  cancel(task: AgentTaskRecord, reason?: string): Promise<boolean>;
  getTaskStatus?(task: AgentTaskRecord): Promise<TaskTransportStatusResult | undefined>;
  respondInput?(input: {
    readonly task: AgentTaskRecord;
    readonly promptId: string;
    readonly resolution: TurnContinuationResolution;
  }): Promise<boolean>;
}

export interface TaskDispatchInput {
  readonly taskId?: string;
  readonly engagementId: string;
  readonly sessionKey: string;
  readonly parentTaskId?: string;
  readonly rootTaskId?: string;
  readonly joinGroupId?: string;
  readonly requesterActor: string;
  readonly targetAgent: string;
  readonly kind?: AgentTaskKind;
  readonly brief: string;
  readonly deliverable?: string;
  readonly budget?: Partial<BudgetAmounts>;
  readonly parentGrantId?: string;
  readonly recoveryPolicy?: TaskRecoveryPolicy;
  readonly mail?: Mail;
  readonly mailId?: string;
  readonly remoteEndpoint?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly ttlMs?: number;
}

export interface FanOutDispatchInput {
  readonly engagementId: string;
  readonly sessionKey: string;
  readonly parentTaskId?: string;
  readonly rootTaskId?: string;
  readonly requesterActor: string;
  readonly parentGrantId?: string;
  readonly tasks: readonly Omit<
    TaskDispatchInput,
    'engagementId' | 'sessionKey' | 'parentTaskId' | 'rootTaskId' | 'joinGroupId' | 'requesterActor' | 'parentGrantId'
  >[];
  readonly join: TaskJoinSpec;
  readonly onJoinSettled?: (result: TaskJoinResult) => Promise<void> | void;
}

export interface FanOutDispatchHandle {
  readonly joinGroupId: string;
  readonly tasks: readonly AgentTaskRecord[];
  readonly completion: Promise<TaskJoinResult>;
}

export interface PromoteTaskInput {
  readonly taskId?: string;
  readonly engagementId: string;
  readonly sessionKey: string;
  readonly parentTaskId?: string;
  readonly rootTaskId?: string;
  readonly requesterActor: string;
  readonly targetAgent: string;
  readonly brief: string;
  readonly deliverable?: string;
  readonly budget?: Partial<BudgetAmounts>;
  readonly grantId?: string;
  readonly mailId?: string;
  readonly recoveryPolicy?: TaskRecoveryPolicy;
  readonly reason: 'timeout' | 'input-required' | 'manual';
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly execution?: Promise<TaskTransportDispatchResult>;
}

export interface AskWithPromotionInput extends TaskDispatchInput {
  readonly inlineWaitMs: number;
}

export type AskWithPromotionResult =
  | Readonly<{ promoted: false; task: AgentTaskRecord }>
  | Readonly<{
      promoted: true;
      reason: 'timeout' | 'input-required';
      task: AgentTaskRecord;
      prompt?: AgentTaskPromptRecord;
    }>;

export interface BubbleInputRequiredInput extends TaskInputPromptRequest {
  readonly taskId: string;
  readonly promptId?: string;
  readonly now?: number;
}

export interface BubbledInputEvent {
  readonly task: AgentTaskRecord;
  readonly prompt: AgentTaskPromptRecord;
  readonly continuation: TurnContinuation;
  readonly routedTo: 'parent' | 'human';
  readonly parentTask?: AgentTaskRecord;
}

export interface RespondInputRequest {
  readonly promptId: string;
  readonly decision: string;
  readonly rawInput?: string;
  readonly resolvedBy?: string;
  readonly actorKind?: TurnContinuationActorKind;
  readonly source?: TurnContinuationResolutionSource;
  readonly payload?: unknown;
  readonly expectedPayloadHash?: string;
  readonly now?: number;
}

export type RespondInputResult =
  | Readonly<{
      ok: true;
      continuation: TurnContinuation;
      prompt: AgentTaskPromptRecord;
      task?: AgentTaskRecord;
    }>
  | Readonly<{
      ok: false;
      reason: 'not_found' | 'already_resolved' | 'expired' | 'canceled' | 'unauthorized';
      continuation?: TurnContinuation;
    }>;

export interface InputResolvedEvent {
  readonly task?: AgentTaskRecord;
  readonly prompt: AgentTaskPromptRecord;
  readonly continuation: TurnContinuation;
  readonly resolution: TurnContinuationResolution;
}

export interface TaskFollowUpInjection {
  readonly injectionId: string;
  readonly taskId: string;
  readonly lane: string;
  readonly fromActor: string;
  readonly content: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly createdAt: number;
}

export interface FollowUpTaskInput {
  readonly taskId: string;
  readonly fromActor: string;
  readonly content: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export type FollowUpTaskResult =
  | Readonly<{
      ok: true;
      queued: true;
      taskId: string;
      lane: string;
      injection: TaskFollowUpInjection;
    }>
  | Readonly<{
      ok: false;
      reason: 'not_found' | 'terminal_task' | 'empty_content';
      taskId: string;
    }>;

export interface TaskFollowUpEvent {
  readonly task: AgentTaskRecord;
  readonly injection: TaskFollowUpInjection;
}

export interface CancelTaskCascadeResult {
  readonly rootTaskId: string;
  readonly canceledTaskIds: readonly string[];
  readonly skippedTaskIds: readonly string[];
  readonly refundedGrantIds: readonly string[];
  readonly remoteCancelErrors: readonly { readonly taskId: string; readonly error: string }[];
}

export interface ProgressBatchFlush {
  readonly engagementId: string;
  readonly events: readonly TaskProgressEvent[];
  readonly flushedAt: number;
  readonly suppressedCount: number;
}

export interface ProgressAggregatorOptions {
  readonly engagementId: string;
  readonly throttleMs?: number;
  readonly leading?: boolean;
  readonly now?: () => number;
  readonly onFlush: (batch: ProgressBatchFlush) => Promise<void> | void;
}

export interface ProgressAggregator {
  push(event: TaskProgressEvent): void;
  flush(): Promise<ProgressBatchFlush | undefined>;
  pendingCount(): number;
  dispose(): void;
}

export interface TaskStateChangedEvent {
  readonly task: AgentTaskRecord;
  readonly previousState?: AgentTaskState;
  readonly timestamp: number;
}

export interface CoordinatorWakeUpEvent {
  readonly kind: 'join_settled' | 'task_completed' | 'task_failed' | 'input_resolved';
  readonly engagementId: string;
  readonly sessionKey: string;
  readonly parentTaskId?: string;
  readonly joinGroupId?: string;
  readonly task?: AgentTaskRecord;
  readonly joinResult?: TaskJoinResult;
  readonly timestamp: number;
}

export interface TaskRecoveryReport {
  readonly hydratedTasks: number;
  readonly rehydratedPrompts: readonly string[];
  readonly redispatchedSubmitted: readonly string[];
  readonly resumedWorking: readonly string[];
  readonly promptedWorking: readonly string[];
  readonly failedWorking: readonly string[];
  readonly reconciledRemote: readonly {
    readonly taskId: string;
    readonly previousState: AgentTaskState;
    readonly currentState: AgentTaskState;
  }[];
  readonly expiredPrompts: readonly string[];
  readonly errors: readonly { readonly taskId: string; readonly error: string }[];
}
