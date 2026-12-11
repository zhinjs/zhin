/**
 * Phase 5A — DurableTaskStore with pluggable persistence, database table models,
 * atomic CAS shared board writes, parent/child DAG traversal, and 7-day retention.
 */

import type { BudgetAmounts } from '@zhin.js/harness';
import type { DatabaseHost } from '@zhin.js/plugin-runtime';
import type {
  TurnContinuationActorKind,
  TurnContinuationResolution,
  TurnContinuationResolutionSource,
  TurnSuspensionKind,
  TurnSuspensionOption,
} from '../suspension/index.js';
import {
  BoardVersionConflictError,
  canTransitionTaskState,
  DEFAULT_TASK_RETENTION_MS,
  generateTaskId,
  isAgentTaskState,
  isTerminalTaskState,
  type AgentPeerLocation,
  type AgentTaskKind,
  type AgentTaskPromptRecord,
  type AgentTaskPromptStatus,
  type AgentTaskRecord,
  type AgentTaskState,
  type BoardWriteResult,
  type EngagementBoardEntry,
  type EngagementBoardKind,
  type EngagementBoardTodoStatus,
  type TaskRecoveryPolicy,
  type WriteBoardEntryInput,
} from './types.js';

export const AGENT_TASKS_TABLE = 'agent_tasks';
export const AGENT_TASK_PROMPTS_TABLE = 'agent_task_prompts';
export const ENGAGEMENT_BOARD_TABLE = 'engagement_board';

export const AGENT_TASKS_MODEL = {
  task_id: { type: 'text', nullable: false },
  engagement_id: { type: 'text', nullable: false },
  session_key: { type: 'text', nullable: false },
  parent_task_id: { type: 'text', nullable: true },
  root_task_id: { type: 'text', nullable: true },
  join_group_id: { type: 'text', nullable: true },
  requester_actor: { type: 'text', nullable: false },
  target_agent: { type: 'text', nullable: false },
  kind: { type: 'text', nullable: false },
  location: { type: 'text', nullable: false },
  state: { type: 'text', nullable: false },
  recovery_policy: { type: 'text', nullable: false },
  version: { type: 'integer', default: 1 },
  created_at: { type: 'bigint', nullable: false },
  updated_at: { type: 'bigint', nullable: false },
  completed_at: { type: 'bigint', nullable: true },
  expires_at: { type: 'bigint', nullable: true },
  record_json: { type: 'text', nullable: false },
} as const;

export const AGENT_TASK_PROMPTS_MODEL = {
  prompt_id: { type: 'text', nullable: false },
  task_id: { type: 'text', nullable: false },
  parent_task_id: { type: 'text', nullable: true },
  root_task_id: { type: 'text', nullable: true },
  engagement_id: { type: 'text', nullable: false },
  session_key: { type: 'text', nullable: false },
  kind: { type: 'text', nullable: false },
  human_only: { type: 'boolean', default: true },
  status: { type: 'text', nullable: false },
  created_at: { type: 'bigint', nullable: false },
  expires_at: { type: 'bigint', nullable: false },
  resolved_at: { type: 'bigint', nullable: true },
  record_json: { type: 'text', nullable: false },
} as const;

export const ENGAGEMENT_BOARD_MODEL = {
  entry_id: { type: 'text', nullable: false },
  engagement_id: { type: 'text', nullable: false },
  entry_key: { type: 'text', nullable: false },
  kind: { type: 'text', nullable: false },
  author: { type: 'text', nullable: false },
  task_id: { type: 'text', nullable: true },
  status: { type: 'text', nullable: true },
  version: { type: 'integer', nullable: false },
  created_at: { type: 'bigint', nullable: false },
  updated_at: { type: 'bigint', nullable: false },
  expires_at: { type: 'bigint', nullable: true },
  record_json: { type: 'text', nullable: false },
} as const;

export function defineOrchestrationDatabaseModels(database: Pick<DatabaseHost, 'define'>): void {
  database.define(AGENT_TASKS_TABLE, AGENT_TASKS_MODEL);
  database.define(AGENT_TASK_PROMPTS_TABLE, AGENT_TASK_PROMPTS_MODEL);
  database.define(ENGAGEMENT_BOARD_TABLE, ENGAGEMENT_BOARD_MODEL);
}

export interface TaskStorePersistenceAdapter {
  saveTask(task: AgentTaskRecord): Promise<void> | void;
  loadAllTasks(): Promise<readonly AgentTaskRecord[]> | readonly AgentTaskRecord[];
  deleteTask(taskId: string): Promise<void> | void;
  savePrompt(prompt: AgentTaskPromptRecord): Promise<void> | void;
  loadAllPrompts(): Promise<readonly AgentTaskPromptRecord[]> | readonly AgentTaskPromptRecord[];
  deletePrompt(promptId: string): Promise<void> | void;
  saveBoardEntry(entry: EngagementBoardEntry): Promise<void> | void;
  loadAllBoardEntries(): Promise<readonly EngagementBoardEntry[]> | readonly EngagementBoardEntry[];
  deleteBoardEntry(engagementId: string, key: string): Promise<void> | void;
}

export interface DurableTaskStoreOptions {
  readonly adapter?: TaskStorePersistenceAdapter;
  readonly retentionMs?: number;
  readonly now?: () => number;
}

export interface CreateTaskInput {
  readonly taskId?: string;
  readonly engagementId: string;
  readonly sessionKey: string;
  readonly parentTaskId?: string;
  readonly rootTaskId?: string;
  readonly joinGroupId?: string;
  readonly requesterActor: string;
  readonly targetAgent: string;
  readonly kind: AgentTaskKind;
  readonly location: AgentPeerLocation;
  readonly initialState?: AgentTaskState;
  readonly recoveryPolicy?: TaskRecoveryPolicy;
  readonly brief: string;
  readonly deliverable?: string;
  readonly mailId?: string;
  readonly grantId?: string;
  readonly remoteTaskId?: string;
  readonly remoteEndpoint?: string;
  readonly checkpointId?: string;
  readonly budget?: Partial<BudgetAmounts>;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly createdAt?: number;
  readonly ttlMs?: number;
  readonly expiresAt?: number;
}

export interface UpdateTaskStatePatch {
  readonly mailId?: string;
  readonly grantId?: string;
  readonly remoteTaskId?: string;
  readonly remoteEndpoint?: string;
  readonly promptId?: string | null;
  readonly checkpointId?: string;
  readonly result?: unknown;
  readonly resultText?: string;
  readonly error?: string;
  readonly cancelReason?: string;
  readonly progressMessage?: string;
  readonly progressPercent?: number;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly startedAt?: number;
  readonly completedAt?: number;
  readonly now?: number;
  readonly expectedVersion?: number;
}

export interface TaskListFilter {
  readonly engagementId?: string;
  readonly sessionKey?: string;
  readonly parentTaskId?: string;
  readonly rootTaskId?: string;
  readonly joinGroupId?: string;
  readonly state?: AgentTaskState;
  readonly states?: readonly AgentTaskState[];
  readonly location?: AgentPeerLocation;
  readonly targetAgent?: string;
}

export interface PromptListFilter {
  readonly taskId?: string;
  readonly parentTaskId?: string;
  readonly rootTaskId?: string;
  readonly engagementId?: string;
  readonly sessionKey?: string;
  readonly status?: AgentTaskPromptStatus;
  readonly humanOnly?: boolean;
}

export interface BoardReadFilter {
  readonly key?: string;
  readonly keys?: readonly string[];
  readonly kind?: EngagementBoardKind;
  readonly prefix?: string;
  readonly taskId?: string;
}

export interface TaskTreeSnapshot {
  readonly root: AgentTaskRecord;
  readonly descendants: readonly AgentTaskRecord[];
  readonly all: readonly AgentTaskRecord[];
}

export interface HydrateTaskStoreResult {
  readonly tasks: number;
  readonly prompts: number;
  readonly boardEntries: number;
}

export interface PruneTaskStoreResult {
  readonly prunedTasks: number;
  readonly prunedPrompts: number;
  readonly prunedBoardEntries: number;
}

interface DatabaseSelectionLike {
  where?(query: Record<string, unknown>): unknown;
  then?: PromiseLike<Array<Record<string, unknown>>>['then'];
}

interface DatabaseModelLike {
  select(...fields: string[]): DatabaseSelectionLike;
  create(row: Record<string, unknown>): Promise<unknown>;
  delete(): { where(query: Record<string, unknown>): Promise<unknown> };
}

function boardCompositeId(engagementId: string, key: string): string {
  return `${engagementId}\u0000${key}`;
}

function cloneJsonSafe<T>(value: T): T {
  if (value === undefined || value === null || typeof value !== 'object') {
    return value;
  }
  return structuredClone(value);
}

function freezeBudget(budget: Partial<BudgetAmounts> | undefined): Partial<BudgetAmounts> | undefined {
  if (!budget) return undefined;
  return Object.freeze({
    ...(budget.modelCalls !== undefined ? { modelCalls: budget.modelCalls } : {}),
    ...(budget.tokens !== undefined ? { tokens: budget.tokens } : {}),
    ...(budget.wallMs !== undefined ? { wallMs: budget.wallMs } : {}),
    ...(budget.sideEffects !== undefined ? { sideEffects: budget.sideEffects } : {}),
  });
}

function freezeMetadata(
  metadata: Readonly<Record<string, unknown>> | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (!metadata) return undefined;
  return Object.freeze({ ...cloneJsonSafe(metadata) });
}

function freezeTask(record: AgentTaskRecord): AgentTaskRecord {
  return Object.freeze({
    ...record,
    ...(record.budget ? { budget: freezeBudget(record.budget) } : {}),
    ...(record.metadata ? { metadata: freezeMetadata(record.metadata) } : {}),
  });
}

function freezeOption(option: TurnSuspensionOption): TurnSuspensionOption {
  const aliases = option.aliases ? Object.freeze([...option.aliases]) : undefined;
  return Object.freeze({
    ...(option.index !== undefined ? { index: option.index } : {}),
    value: option.value,
    label: option.label,
    ...(aliases ? { aliases } : {}),
    ...(option.description !== undefined ? { description: option.description } : {}),
    ...(option.role !== undefined ? { role: option.role } : {}),
  });
}

function freezeResolution(resolution: TurnContinuationResolution): TurnContinuationResolution {
  return Object.freeze({
    decision: resolution.decision,
    ...(resolution.rawInput !== undefined ? { rawInput: resolution.rawInput } : {}),
    ...(resolution.resolvedBy !== undefined ? { resolvedBy: resolution.resolvedBy } : {}),
    ...(resolution.actorKind !== undefined ? { actorKind: resolution.actorKind } : {}),
    ...(resolution.source !== undefined ? { source: resolution.source } : {}),
    ...(resolution.payload !== undefined ? { payload: cloneJsonSafe(resolution.payload) } : {}),
  });
}

function freezePrompt(record: AgentTaskPromptRecord): AgentTaskPromptRecord {
  return Object.freeze({
    ...record,
    ...(record.options ? { options: Object.freeze(record.options.map(freezeOption)) } : {}),
    ...(record.payload !== undefined ? { payload: cloneJsonSafe(record.payload) } : {}),
    ...(record.resolution ? { resolution: freezeResolution(record.resolution) } : {}),
  });
}

function freezeBoardEntry(entry: EngagementBoardEntry): EngagementBoardEntry {
  return Object.freeze({
    ...entry,
    value: cloneJsonSafe(entry.value),
  });
}

function isBoardKind(value: unknown): value is EngagementBoardKind {
  return value === 'artifact' || value === 'note' || value === 'todo';
}

function isBoardTodoStatus(value: unknown): value is EngagementBoardTodoStatus {
  return value === 'pending' || value === 'in_progress' || value === 'done';
}

function isRecoveryPolicy(value: unknown): value is TaskRecoveryPolicy {
  return value === 'resume' || value === 'ask' || value === 'fail';
}

function isTaskKind(value: unknown): value is AgentTaskKind {
  return value === 'ask' || value === 'delegate' || value === 'remote';
}

function isLocation(value: unknown): value is AgentPeerLocation {
  return value === 'local' || value === 'a2a';
}

function isPromptStatus(value: unknown): value is AgentTaskPromptStatus {
  return value === 'pending' || value === 'resolved' || value === 'expired' || value === 'canceled';
}

function isSuspensionKind(value: unknown): value is TurnSuspensionKind {
  return value === 'approval' || value === 'clarification' || value === 'delegation';
}

function isActorKind(value: unknown): value is TurnContinuationActorKind {
  return value === 'human' || value === 'agent' || value === 'system';
}

function isResolutionSource(value: unknown): value is TurnContinuationResolutionSource {
  return value === 'button' || value === 'text' || value === 'agent' || value === 'system' || value === 'task';
}

function parseTaskRecord(raw: unknown): AgentTaskRecord | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.taskId !== 'string' || !obj.taskId.trim()
    || typeof obj.engagementId !== 'string' || !obj.engagementId.trim()
    || typeof obj.sessionKey !== 'string' || !obj.sessionKey.trim()
    || typeof obj.requesterActor !== 'string' || !obj.requesterActor.trim()
    || typeof obj.targetAgent !== 'string' || !obj.targetAgent.trim()
    || !isTaskKind(obj.kind)
    || !isLocation(obj.location)
    || !isAgentTaskState(obj.state)
    || !isRecoveryPolicy(obj.recoveryPolicy)
    || typeof obj.brief !== 'string'
    || typeof obj.createdAt !== 'number' || !Number.isFinite(obj.createdAt)
    || typeof obj.updatedAt !== 'number' || !Number.isFinite(obj.updatedAt)
  ) {
    return undefined;
  }
  const version = typeof obj.version === 'number' && Number.isInteger(obj.version) && obj.version >= 1
    ? obj.version
    : 1;
  return freezeTask({
    taskId: obj.taskId,
    engagementId: obj.engagementId,
    sessionKey: obj.sessionKey,
    ...(typeof obj.parentTaskId === 'string' ? { parentTaskId: obj.parentTaskId } : {}),
    ...(typeof obj.rootTaskId === 'string' ? { rootTaskId: obj.rootTaskId } : {}),
    ...(typeof obj.joinGroupId === 'string' ? { joinGroupId: obj.joinGroupId } : {}),
    requesterActor: obj.requesterActor,
    targetAgent: obj.targetAgent,
    kind: obj.kind,
    location: obj.location,
    state: obj.state,
    recoveryPolicy: obj.recoveryPolicy,
    brief: obj.brief,
    ...(typeof obj.deliverable === 'string' ? { deliverable: obj.deliverable } : {}),
    ...(typeof obj.mailId === 'string' ? { mailId: obj.mailId } : {}),
    ...(typeof obj.grantId === 'string' ? { grantId: obj.grantId } : {}),
    ...(typeof obj.remoteTaskId === 'string' ? { remoteTaskId: obj.remoteTaskId } : {}),
    ...(typeof obj.remoteEndpoint === 'string' ? { remoteEndpoint: obj.remoteEndpoint } : {}),
    ...(typeof obj.promptId === 'string' ? { promptId: obj.promptId } : {}),
    ...(typeof obj.checkpointId === 'string' ? { checkpointId: obj.checkpointId } : {}),
    ...(obj.result !== undefined ? { result: obj.result } : {}),
    ...(typeof obj.resultText === 'string' ? { resultText: obj.resultText } : {}),
    ...(typeof obj.error === 'string' ? { error: obj.error } : {}),
    ...(typeof obj.cancelReason === 'string' ? { cancelReason: obj.cancelReason } : {}),
    ...(typeof obj.progressMessage === 'string' ? { progressMessage: obj.progressMessage } : {}),
    ...(typeof obj.progressPercent === 'number' && Number.isFinite(obj.progressPercent) ? { progressPercent: obj.progressPercent } : {}),
    ...(obj.budget && typeof obj.budget === 'object' ? { budget: obj.budget as Partial<BudgetAmounts> } : {}),
    ...(obj.metadata && typeof obj.metadata === 'object' && !Array.isArray(obj.metadata)
      ? { metadata: obj.metadata as Readonly<Record<string, unknown>> }
      : {}),
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
    ...(typeof obj.startedAt === 'number' && Number.isFinite(obj.startedAt) ? { startedAt: obj.startedAt } : {}),
    ...(typeof obj.completedAt === 'number' && Number.isFinite(obj.completedAt) ? { completedAt: obj.completedAt } : {}),
    ...(typeof obj.expiresAt === 'number' && Number.isFinite(obj.expiresAt) ? { expiresAt: obj.expiresAt } : {}),
    version,
  });
}

function parsePromptRecord(raw: unknown): AgentTaskPromptRecord | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.promptId !== 'string' || !obj.promptId.trim()
    || typeof obj.taskId !== 'string' || !obj.taskId.trim()
    || typeof obj.engagementId !== 'string' || !obj.engagementId.trim()
    || typeof obj.sessionKey !== 'string' || !obj.sessionKey.trim()
    || typeof obj.requesterActor !== 'string'
    || typeof obj.targetActor !== 'string'
    || !isSuspensionKind(obj.kind)
    || typeof obj.humanOnly !== 'boolean'
    || typeof obj.payloadHash !== 'string' || !obj.payloadHash.trim()
    || typeof obj.summary !== 'string'
    || !isPromptStatus(obj.status)
    || typeof obj.bubbledToParent !== 'boolean'
    || typeof obj.reachedHuman !== 'boolean'
    || typeof obj.createdAt !== 'number' || !Number.isFinite(obj.createdAt)
    || typeof obj.expiresAt !== 'number' || !Number.isFinite(obj.expiresAt)
  ) {
    return undefined;
  }
  const options = Array.isArray(obj.options)
    ? obj.options
      .filter((item): item is TurnSuspensionOption =>
        Boolean(item && typeof item === 'object'
          && typeof (item as Record<string, unknown>).value === 'string'
          && typeof (item as Record<string, unknown>).label === 'string'))
    : undefined;
  const rawRes = obj.resolution && typeof obj.resolution === 'object'
    ? (obj.resolution as Record<string, unknown>)
    : undefined;
  const resolution: TurnContinuationResolution | undefined = rawRes && typeof rawRes.decision === 'string'
    ? {
        decision: rawRes.decision,
        ...(typeof rawRes.rawInput === 'string' ? { rawInput: rawRes.rawInput } : {}),
        ...(typeof rawRes.resolvedBy === 'string' ? { resolvedBy: rawRes.resolvedBy } : {}),
        ...(isActorKind(rawRes.actorKind) ? { actorKind: rawRes.actorKind } : {}),
        ...(isResolutionSource(rawRes.source) ? { source: rawRes.source } : {}),
        ...(rawRes.payload !== undefined ? { payload: rawRes.payload } : {}),
      }
    : undefined;

  return freezePrompt({
    promptId: obj.promptId,
    taskId: obj.taskId,
    ...(typeof obj.parentTaskId === 'string' ? { parentTaskId: obj.parentTaskId } : {}),
    ...(typeof obj.rootTaskId === 'string' ? { rootTaskId: obj.rootTaskId } : {}),
    engagementId: obj.engagementId,
    sessionKey: obj.sessionKey,
    requesterActor: obj.requesterActor,
    targetActor: obj.targetActor,
    kind: obj.kind,
    humanOnly: obj.humanOnly,
    ...(typeof obj.requesterSubjectId === 'string' ? { requesterSubjectId: obj.requesterSubjectId } : {}),
    payloadHash: obj.payloadHash,
    summary: obj.summary,
    ...(options ? { options } : {}),
    ...(obj.payload !== undefined ? { payload: obj.payload } : {}),
    status: obj.status,
    bubbledToParent: obj.bubbledToParent,
    reachedHuman: obj.reachedHuman,
    ...(resolution ? { resolution } : {}),
    createdAt: obj.createdAt,
    expiresAt: obj.expiresAt,
    ...(typeof obj.resolvedAt === 'number' && Number.isFinite(obj.resolvedAt) ? { resolvedAt: obj.resolvedAt } : {}),
    ...(typeof obj.cancelReason === 'string' ? { cancelReason: obj.cancelReason } : {}),
  });
}

function parseBoardEntry(raw: unknown): EngagementBoardEntry | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.engagementId !== 'string' || !obj.engagementId.trim()
    || typeof obj.key !== 'string' || !obj.key.trim()
    || !isBoardKind(obj.kind)
    || typeof obj.author !== 'string'
    || typeof obj.version !== 'number' || !Number.isInteger(obj.version) || obj.version < 1
    || typeof obj.createdAt !== 'number' || !Number.isFinite(obj.createdAt)
    || typeof obj.updatedAt !== 'number' || !Number.isFinite(obj.updatedAt)
  ) {
    return undefined;
  }
  return freezeBoardEntry({
    engagementId: obj.engagementId,
    key: obj.key,
    kind: obj.kind,
    value: obj.value,
    author: obj.author,
    ...(typeof obj.taskId === 'string' ? { taskId: obj.taskId } : {}),
    ...(isBoardTodoStatus(obj.status) ? { status: obj.status } : {}),
    version: obj.version,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
    ...(typeof obj.expiresAt === 'number' && Number.isFinite(obj.expiresAt) ? { expiresAt: obj.expiresAt } : {}),
  });
}

async function selectRows(model: DatabaseModelLike, ...fields: string[]): Promise<Array<Record<string, unknown>>> {
  const selection = model.select(...fields);
  const rows = typeof selection.then === 'function'
    ? await (selection as unknown as PromiseLike<Array<Record<string, unknown>>>)
    : selection.where
      ? await (selection.where({}) as Promise<Array<Record<string, unknown>>>)
      : [];
  return Array.isArray(rows) ? rows : [];
}

/**
 * Default in-memory persistence adapter for tests and standalone orchestration.
 */
export class InMemoryTaskStorePersistenceAdapter implements TaskStorePersistenceAdapter {
  readonly #tasks = new Map<string, AgentTaskRecord>();
  readonly #prompts = new Map<string, AgentTaskPromptRecord>();
  readonly #board = new Map<string, EngagementBoardEntry>();

  saveTask(task: AgentTaskRecord): void {
    this.#tasks.set(task.taskId, freezeTask(task));
  }

  loadAllTasks(): readonly AgentTaskRecord[] {
    return Object.freeze([...this.#tasks.values()]);
  }

  deleteTask(taskId: string): void {
    this.#tasks.delete(taskId);
  }

  savePrompt(prompt: AgentTaskPromptRecord): void {
    this.#prompts.set(prompt.promptId, freezePrompt(prompt));
  }

  loadAllPrompts(): readonly AgentTaskPromptRecord[] {
    return Object.freeze([...this.#prompts.values()]);
  }

  deletePrompt(promptId: string): void {
    this.#prompts.delete(promptId);
  }

  saveBoardEntry(entry: EngagementBoardEntry): void {
    this.#board.set(boardCompositeId(entry.engagementId, entry.key), freezeBoardEntry(entry));
  }

  loadAllBoardEntries(): readonly EngagementBoardEntry[] {
    return Object.freeze([...this.#board.values()]);
  }

  deleteBoardEntry(engagementId: string, key: string): void {
    this.#board.delete(boardCompositeId(engagementId, key));
  }
}

/**
 * Relational persistence adapter backed by Zhin's `DatabaseHost`
 * (`agent_tasks`, `agent_task_prompts`, `engagement_board`).
 */
export class DatabaseTaskStorePersistenceAdapter implements TaskStorePersistenceAdapter {
  constructor(
    private readonly database: Pick<DatabaseHost, 'models'>,
    private readonly tables: Readonly<{
      tasks?: string;
      prompts?: string;
      board?: string;
    }> = {},
  ) {}

  private model(table: string): DatabaseModelLike {
    const m = this.database.models.get(table) as DatabaseModelLike | undefined;
    if (!m) throw new Error(`Database table '${table}' is not ready`);
    return m;
  }

  private get tasksTable(): string {
    return this.tables.tasks ?? AGENT_TASKS_TABLE;
  }

  private get promptsTable(): string {
    return this.tables.prompts ?? AGENT_TASK_PROMPTS_TABLE;
  }

  private get boardTable(): string {
    return this.tables.board ?? ENGAGEMENT_BOARD_TABLE;
  }

  async saveTask(task: AgentTaskRecord): Promise<void> {
    const frozen = freezeTask(task);
    const model = this.model(this.tasksTable);
    await model.delete().where({ task_id: frozen.taskId });
    await model.create({
      task_id: frozen.taskId,
      engagement_id: frozen.engagementId,
      session_key: frozen.sessionKey,
      parent_task_id: frozen.parentTaskId ?? null,
      root_task_id: frozen.rootTaskId ?? null,
      join_group_id: frozen.joinGroupId ?? null,
      requester_actor: frozen.requesterActor,
      target_agent: frozen.targetAgent,
      kind: frozen.kind,
      location: frozen.location,
      state: frozen.state,
      recovery_policy: frozen.recoveryPolicy,
      version: frozen.version,
      created_at: frozen.createdAt,
      updated_at: frozen.updatedAt,
      completed_at: frozen.completedAt ?? null,
      expires_at: frozen.expiresAt ?? null,
      record_json: JSON.stringify(frozen),
    });
  }

  async loadAllTasks(): Promise<readonly AgentTaskRecord[]> {
    const rows = await selectRows(this.model(this.tasksTable), 'task_id', 'record_json');
    const out: AgentTaskRecord[] = [];
    for (const row of rows) {
      try {
        const json = typeof row.record_json === 'string' ? JSON.parse(row.record_json) : row.record_json;
        const parsed = parseTaskRecord(json);
        if (parsed) out.push(parsed);
      } catch {
        // Ignore malformed persisted row so one corrupt entry cannot break boot hydration.
      }
    }
    return Object.freeze(out);
  }

  async deleteTask(taskId: string): Promise<void> {
    await this.model(this.tasksTable).delete().where({ task_id: taskId });
  }

  async savePrompt(prompt: AgentTaskPromptRecord): Promise<void> {
    const frozen = freezePrompt(prompt);
    const model = this.model(this.promptsTable);
    await model.delete().where({ prompt_id: frozen.promptId });
    await model.create({
      prompt_id: frozen.promptId,
      task_id: frozen.taskId,
      parent_task_id: frozen.parentTaskId ?? null,
      root_task_id: frozen.rootTaskId ?? null,
      engagement_id: frozen.engagementId,
      session_key: frozen.sessionKey,
      kind: frozen.kind,
      human_only: frozen.humanOnly,
      status: frozen.status,
      created_at: frozen.createdAt,
      expires_at: frozen.expiresAt,
      resolved_at: frozen.resolvedAt ?? null,
      record_json: JSON.stringify(frozen),
    });
  }

  async loadAllPrompts(): Promise<readonly AgentTaskPromptRecord[]> {
    const rows = await selectRows(this.model(this.promptsTable), 'prompt_id', 'record_json');
    const out: AgentTaskPromptRecord[] = [];
    for (const row of rows) {
      try {
        const json = typeof row.record_json === 'string' ? JSON.parse(row.record_json) : row.record_json;
        const parsed = parsePromptRecord(json);
        if (parsed) out.push(parsed);
      } catch {
        // Ignore malformed persisted row.
      }
    }
    return Object.freeze(out);
  }

  async deletePrompt(promptId: string): Promise<void> {
    await this.model(this.promptsTable).delete().where({ prompt_id: promptId });
  }

  async saveBoardEntry(entry: EngagementBoardEntry): Promise<void> {
    const frozen = freezeBoardEntry(entry);
    const entryId = boardCompositeId(frozen.engagementId, frozen.key);
    const model = this.model(this.boardTable);
    await model.delete().where({ entry_id: entryId });
    await model.create({
      entry_id: entryId,
      engagement_id: frozen.engagementId,
      entry_key: frozen.key,
      kind: frozen.kind,
      author: frozen.author,
      task_id: frozen.taskId ?? null,
      status: frozen.status ?? null,
      version: frozen.version,
      created_at: frozen.createdAt,
      updated_at: frozen.updatedAt,
      expires_at: frozen.expiresAt ?? null,
      record_json: JSON.stringify(frozen),
    });
  }

  async loadAllBoardEntries(): Promise<readonly EngagementBoardEntry[]> {
    const rows = await selectRows(this.model(this.boardTable), 'entry_id', 'record_json');
    const out: EngagementBoardEntry[] = [];
    for (const row of rows) {
      try {
        const json = typeof row.record_json === 'string' ? JSON.parse(row.record_json) : row.record_json;
        const parsed = parseBoardEntry(json);
        if (parsed) out.push(parsed);
      } catch {
        // Ignore malformed persisted row.
      }
    }
    return Object.freeze(out);
  }

  async deleteBoardEntry(engagementId: string, key: string): Promise<void> {
    await this.model(this.boardTable).delete().where({ entry_id: boardCompositeId(engagementId, key) });
  }
}

/**
 * Durable task, prompt, and CAS board store backed by a pluggable persistence adapter.
 */
export class DurableTaskStore {
  readonly #tasks = new Map<string, AgentTaskRecord>();
  readonly #prompts = new Map<string, AgentTaskPromptRecord>();
  readonly #board = new Map<string, EngagementBoardEntry>();
  readonly #locks = new Map<string, Promise<unknown>>();
  readonly #adapter?: TaskStorePersistenceAdapter;
  readonly #retentionMs: number;
  readonly #now: () => number;

  constructor(options: DurableTaskStoreOptions = {}) {
    this.#adapter = options.adapter;
    const retention = options.retentionMs;
    this.#retentionMs = typeof retention === 'number' && Number.isFinite(retention) && retention > 0
      ? Math.trunc(retention)
      : DEFAULT_TASK_RETENTION_MS;
    this.#now = options.now ?? Date.now;
  }

  get persistent(): boolean {
    return this.#adapter !== undefined;
  }

  get retentionMs(): number {
    return this.#retentionMs;
  }

  #runExclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.#locks.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const cleanup = (): void => {
      if (this.#locks.get(key) === tracked) {
        this.#locks.delete(key);
      }
    };
    const tracked = next.then(cleanup, cleanup);
    this.#locks.set(key, tracked);
    return next;
  }

  async createTask(input: CreateTaskInput): Promise<AgentTaskRecord> {
    const engagementId = input.engagementId.trim();
    const sessionKey = input.sessionKey.trim();
    const requesterActor = input.requesterActor.trim();
    const targetAgent = input.targetAgent.trim();
    const brief = input.brief.trim();
    if (!engagementId) throw new TypeError('DurableTaskStore.createTask requires engagementId');
    if (!sessionKey) throw new TypeError('DurableTaskStore.createTask requires sessionKey');
    if (!requesterActor) throw new TypeError('DurableTaskStore.createTask requires requesterActor');
    if (!targetAgent) throw new TypeError('DurableTaskStore.createTask requires targetAgent');
    if (!brief) throw new TypeError('DurableTaskStore.createTask requires brief');

    const taskId = input.taskId?.trim() || generateTaskId();
    const createdAt = input.createdAt ?? this.#now();
    const initialState = input.initialState ?? 'submitted';
    const expiresAt = input.expiresAt !== undefined
      ? input.expiresAt
      : input.ttlMs !== undefined
        ? createdAt + Math.max(0, Math.trunc(input.ttlMs))
        : createdAt + this.#retentionMs;

    return this.#runExclusive(`task:${taskId}`, async () => {
      if (this.#tasks.has(taskId)) {
        throw new Error(`AgentTask '${taskId}' already exists`);
      }
      const parent = input.parentTaskId ? this.#tasks.get(input.parentTaskId) : undefined;
      const rootTaskId = input.rootTaskId ?? parent?.rootTaskId ?? parent?.taskId;
      const record = freezeTask({
        taskId,
        engagementId,
        sessionKey,
        ...(input.parentTaskId ? { parentTaskId: input.parentTaskId } : {}),
        ...(rootTaskId ? { rootTaskId } : {}),
        ...(input.joinGroupId ? { joinGroupId: input.joinGroupId } : {}),
        requesterActor,
        targetAgent,
        kind: input.kind,
        location: input.location,
        state: initialState,
        recoveryPolicy: input.recoveryPolicy ?? 'ask',
        brief,
        ...(input.deliverable ? { deliverable: input.deliverable } : {}),
        ...(input.mailId ? { mailId: input.mailId } : {}),
        ...(input.grantId ? { grantId: input.grantId } : {}),
        ...(input.remoteTaskId ? { remoteTaskId: input.remoteTaskId } : {}),
        ...(input.remoteEndpoint ? { remoteEndpoint: input.remoteEndpoint } : {}),
        ...(input.checkpointId ? { checkpointId: input.checkpointId } : {}),
        ...(input.budget ? { budget: input.budget } : {}),
        ...(input.metadata ? { metadata: input.metadata } : {}),
        createdAt,
        updatedAt: createdAt,
        ...(initialState === 'working' ? { startedAt: createdAt } : {}),
        ...(isTerminalTaskState(initialState) ? { completedAt: createdAt } : {}),
        expiresAt,
        version: 1,
      });
      this.#tasks.set(taskId, record);
      if (this.#adapter) {
        try {
          await this.#adapter.saveTask(record);
        } catch (error) {
          this.#tasks.delete(taskId);
          throw error;
        }
      }
      return record;
    });
  }

  async getTask(taskId: string): Promise<AgentTaskRecord | undefined> {
    return this.#runExclusive(`task:${taskId}`, async () => this.#tasks.get(taskId));
  }

  async updateTaskState(
    taskId: string,
    nextState: AgentTaskState,
    patch: UpdateTaskStatePatch = {},
  ): Promise<AgentTaskRecord> {
    return this.#runExclusive(`task:${taskId}`, async () => {
      const current = this.#tasks.get(taskId);
      if (!current) {
        throw new Error(`AgentTask '${taskId}' not found`);
      }
      if (patch.expectedVersion !== undefined && current.version !== patch.expectedVersion) {
        throw new Error(
          `AgentTask '${taskId}' version mismatch: expected v${patch.expectedVersion}, actual v${current.version}`,
        );
      }
      if (current.state !== nextState && !canTransitionTaskState(current.state, nextState)) {
        throw new Error(`Invalid AgentTask transition from '${current.state}' to '${nextState}' for task '${taskId}'`);
      }

      const nowMs = patch.now ?? this.#now();
      const mergedMetadata = patch.metadata
        ? { ...(current.metadata ?? {}), ...patch.metadata }
        : current.metadata;
      const nextPromptId = patch.promptId === null
        ? undefined
        : patch.promptId !== undefined
          ? patch.promptId
          : isTerminalTaskState(nextState) || nextState === 'working'
            ? undefined
            : current.promptId;

      const updated: AgentTaskRecord = freezeTask({
        taskId: current.taskId,
        engagementId: current.engagementId,
        sessionKey: current.sessionKey,
        ...(current.parentTaskId !== undefined ? { parentTaskId: current.parentTaskId } : {}),
        ...(current.rootTaskId !== undefined ? { rootTaskId: current.rootTaskId } : {}),
        ...(current.joinGroupId !== undefined ? { joinGroupId: current.joinGroupId } : {}),
        requesterActor: current.requesterActor,
        targetAgent: current.targetAgent,
        kind: current.kind,
        location: current.location,
        state: nextState,
        recoveryPolicy: current.recoveryPolicy,
        brief: current.brief,
        ...(current.deliverable !== undefined ? { deliverable: current.deliverable } : {}),
        ...(patch.mailId !== undefined ? { mailId: patch.mailId } : current.mailId !== undefined ? { mailId: current.mailId } : {}),
        ...(patch.grantId !== undefined ? { grantId: patch.grantId } : current.grantId !== undefined ? { grantId: current.grantId } : {}),
        ...(patch.remoteTaskId !== undefined ? { remoteTaskId: patch.remoteTaskId } : current.remoteTaskId !== undefined ? { remoteTaskId: current.remoteTaskId } : {}),
        ...(patch.remoteEndpoint !== undefined ? { remoteEndpoint: patch.remoteEndpoint } : current.remoteEndpoint !== undefined ? { remoteEndpoint: current.remoteEndpoint } : {}),
        ...(nextPromptId !== undefined ? { promptId: nextPromptId } : {}),
        ...(patch.checkpointId !== undefined ? { checkpointId: patch.checkpointId } : current.checkpointId !== undefined ? { checkpointId: current.checkpointId } : {}),
        ...(patch.result !== undefined ? { result: patch.result } : current.result !== undefined ? { result: current.result } : {}),
        ...(patch.resultText !== undefined ? { resultText: patch.resultText } : current.resultText !== undefined ? { resultText: current.resultText } : {}),
        ...(patch.error !== undefined ? { error: patch.error } : current.error !== undefined ? { error: current.error } : {}),
        ...(patch.cancelReason !== undefined ? { cancelReason: patch.cancelReason } : current.cancelReason !== undefined ? { cancelReason: current.cancelReason } : {}),
        ...(patch.progressMessage !== undefined ? { progressMessage: patch.progressMessage } : current.progressMessage !== undefined ? { progressMessage: current.progressMessage } : {}),
        ...(patch.progressPercent !== undefined ? { progressPercent: patch.progressPercent } : current.progressPercent !== undefined ? { progressPercent: current.progressPercent } : {}),
        ...(current.budget !== undefined ? { budget: current.budget } : {}),
        ...(mergedMetadata !== undefined ? { metadata: mergedMetadata } : {}),
        createdAt: current.createdAt,
        updatedAt: nowMs,
        ...((patch.startedAt ?? current.startedAt ?? (nextState === 'working' ? nowMs : undefined)) !== undefined
          ? { startedAt: patch.startedAt ?? current.startedAt ?? nowMs }
          : {}),
        ...((patch.completedAt ?? current.completedAt ?? (isTerminalTaskState(nextState) ? nowMs : undefined)) !== undefined
          ? { completedAt: patch.completedAt ?? current.completedAt ?? nowMs }
          : {}),
        ...(current.expiresAt !== undefined ? { expiresAt: current.expiresAt } : {}),
        version: current.version + 1,
      });

      this.#tasks.set(taskId, updated);
      if (this.#adapter) {
        try {
          await this.#adapter.saveTask(updated);
        } catch (error) {
          this.#tasks.set(taskId, current);
          throw error;
        }
      }
      return updated;
    });
  }

  async patchTask(
    taskId: string,
    patch: Omit<UpdateTaskStatePatch, 'expectedVersion'> & { readonly expectedVersion?: number },
  ): Promise<AgentTaskRecord> {
    const current = await this.getTask(taskId);
    if (!current) throw new Error(`AgentTask '${taskId}' not found`);
    return this.updateTaskState(taskId, current.state, patch);
  }

  async listTasks(filter: TaskListFilter = {}): Promise<readonly AgentTaskRecord[]> {
    const stateSet = filter.states ? new Set(filter.states) : undefined;
    const out: AgentTaskRecord[] = [];
    for (const task of this.#tasks.values()) {
      if (filter.engagementId !== undefined && task.engagementId !== filter.engagementId) continue;
      if (filter.sessionKey !== undefined && task.sessionKey !== filter.sessionKey) continue;
      if (filter.parentTaskId !== undefined && task.parentTaskId !== filter.parentTaskId) continue;
      if (filter.rootTaskId !== undefined && task.rootTaskId !== filter.rootTaskId) continue;
      if (filter.joinGroupId !== undefined && task.joinGroupId !== filter.joinGroupId) continue;
      if (filter.state !== undefined && task.state !== filter.state) continue;
      if (stateSet && !stateSet.has(task.state)) continue;
      if (filter.location !== undefined && task.location !== filter.location) continue;
      if (filter.targetAgent !== undefined && task.targetAgent !== filter.targetAgent) continue;
      out.push(task);
    }
    out.sort((a, b) => a.createdAt - b.createdAt || a.taskId.localeCompare(b.taskId));
    return Object.freeze(out);
  }

  /** Direct children of `parentTaskId`. */
  async getChildren(parentTaskId: string): Promise<readonly AgentTaskRecord[]> {
    return this.listTasks({ parentTaskId });
  }

  /** Breadth-first traversal of all descendants under `taskId`. */
  async getDescendants(taskId: string): Promise<readonly AgentTaskRecord[]> {
    const visited = new Set<string>([taskId]);
    const queue: string[] = [taskId];
    const descendants: AgentTaskRecord[] = [];

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      const children = await this.getChildren(currentId);
      for (const child of children) {
        if (visited.has(child.taskId)) continue;
        visited.add(child.taskId);
        descendants.push(child);
        queue.push(child.taskId);
      }
    }
    return Object.freeze(descendants);
  }

  /** Ancestor chain ordered from direct parent up to the root task. */
  async getAncestors(taskId: string): Promise<readonly AgentTaskRecord[]> {
    const ancestors: AgentTaskRecord[] = [];
    const seen = new Set<string>([taskId]);
    let cursor = this.#tasks.get(taskId);
    while (cursor?.parentTaskId) {
      if (seen.has(cursor.parentTaskId)) break;
      seen.add(cursor.parentTaskId);
      const parent = this.#tasks.get(cursor.parentTaskId);
      if (!parent) break;
      ancestors.push(parent);
      cursor = parent;
    }
    return Object.freeze(ancestors);
  }

  async getRootTask(taskId: string): Promise<AgentTaskRecord | undefined> {
    const task = this.#tasks.get(taskId);
    if (!task) return undefined;
    const ancestors = await this.getAncestors(taskId);
    return ancestors.length > 0 ? ancestors[ancestors.length - 1] : task;
  }

  async getTaskTree(rootTaskId: string): Promise<TaskTreeSnapshot | undefined> {
    const root = await this.getTask(rootTaskId);
    if (!root) return undefined;
    const descendants = await this.getDescendants(rootTaskId);
    return Object.freeze({
      root,
      descendants,
      all: Object.freeze([root, ...descendants]),
    });
  }

  async savePrompt(prompt: AgentTaskPromptRecord): Promise<AgentTaskPromptRecord> {
    return this.#runExclusive(`prompt:${prompt.promptId}`, async () => {
      const frozen = freezePrompt(prompt);
      const prev = this.#prompts.get(frozen.promptId);
      this.#prompts.set(frozen.promptId, frozen);
      if (this.#adapter) {
        try {
          await this.#adapter.savePrompt(frozen);
        } catch (error) {
          if (prev) this.#prompts.set(frozen.promptId, prev);
          else this.#prompts.delete(frozen.promptId);
          throw error;
        }
      }
      return frozen;
    });
  }

  async getPrompt(promptId: string): Promise<AgentTaskPromptRecord | undefined> {
    return this.#runExclusive(`prompt:${promptId}`, async () => this.#prompts.get(promptId));
  }

  async updatePromptStatus(
    promptId: string,
    status: AgentTaskPromptStatus,
    patch: Readonly<{
      resolution?: TurnContinuationResolution;
      resolvedAt?: number;
      cancelReason?: string;
    }> = {},
  ): Promise<AgentTaskPromptRecord | undefined> {
    return this.#runExclusive(`prompt:${promptId}`, async () => {
      const current = this.#prompts.get(promptId);
      if (!current) return undefined;
      const updated = freezePrompt({
        ...current,
        status,
        ...(patch.resolution !== undefined ? { resolution: patch.resolution } : {}),
        ...(patch.resolvedAt !== undefined ? { resolvedAt: patch.resolvedAt } : {}),
        ...(patch.cancelReason !== undefined ? { cancelReason: patch.cancelReason } : {}),
      });
      this.#prompts.set(promptId, updated);
      if (this.#adapter) {
        try {
          await this.#adapter.savePrompt(updated);
        } catch (error) {
          this.#prompts.set(promptId, current);
          throw error;
        }
      }
      return updated;
    });
  }

  async listPrompts(filter: PromptListFilter = {}): Promise<readonly AgentTaskPromptRecord[]> {
    const out: AgentTaskPromptRecord[] = [];
    for (const prompt of this.#prompts.values()) {
      if (filter.taskId !== undefined && prompt.taskId !== filter.taskId) continue;
      if (filter.parentTaskId !== undefined && prompt.parentTaskId !== filter.parentTaskId) continue;
      if (filter.rootTaskId !== undefined && prompt.rootTaskId !== filter.rootTaskId) continue;
      if (filter.engagementId !== undefined && prompt.engagementId !== filter.engagementId) continue;
      if (filter.sessionKey !== undefined && prompt.sessionKey !== filter.sessionKey) continue;
      if (filter.status !== undefined && prompt.status !== filter.status) continue;
      if (filter.humanOnly !== undefined && prompt.humanOnly !== filter.humanOnly) continue;
      out.push(prompt);
    }
    out.sort((a, b) => a.createdAt - b.createdAt || a.promptId.localeCompare(b.promptId));
    return Object.freeze(out);
  }

  /**
   * Atomically writes an engagement board entry with optimistic CAS version checking.
   * Returns a conflict descriptor when `expectedVersion` does not match the current version.
   */
  async writeBoardEntry(input: WriteBoardEntryInput): Promise<BoardWriteResult> {
    const engagementId = input.engagementId.trim();
    const key = input.key.trim();
    if (!engagementId) throw new TypeError('DurableTaskStore.writeBoardEntry requires engagementId');
    if (!key) throw new TypeError('DurableTaskStore.writeBoardEntry requires non-empty key');
    if (input.expectedVersion !== undefined && (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 0)) {
      throw new RangeError('DurableTaskStore.writeBoardEntry expectedVersion must be a non-negative integer');
    }

    const composite = boardCompositeId(engagementId, key);
    return this.#runExclusive(`board:${composite}`, async () => {
      const existing = this.#board.get(composite);
      const actualVersion = existing?.version ?? 0;
      if (input.expectedVersion !== undefined && actualVersion !== input.expectedVersion) {
        return Object.freeze({
          ok: false as const,
          conflict: true as const,
          reason: 'version_conflict' as const,
          engagementId,
          key,
          expectedVersion: input.expectedVersion,
          actualVersion,
          ...(existing ? { current: existing } : {}),
        });
      }

      const nowMs = input.now ?? this.#now();
      const expiresAt = input.expiresAt !== undefined
        ? input.expiresAt
        : input.ttlMs !== undefined
          ? nowMs + Math.max(0, Math.trunc(input.ttlMs))
          : existing?.expiresAt ?? nowMs + this.#retentionMs;
      const nextEntry = freezeBoardEntry({
        engagementId,
        key,
        kind: input.kind ?? existing?.kind ?? 'note',
        value: input.value,
        author: input.author?.trim() || existing?.author || 'system',
        ...(input.taskId !== undefined ? { taskId: input.taskId } : existing?.taskId !== undefined ? { taskId: existing.taskId } : {}),
        ...(input.status !== undefined ? { status: input.status } : existing?.status !== undefined ? { status: existing.status } : {}),
        version: actualVersion + 1,
        createdAt: existing?.createdAt ?? nowMs,
        updatedAt: nowMs,
        expiresAt,
      });

      this.#board.set(composite, nextEntry);
      if (this.#adapter) {
        try {
          await this.#adapter.saveBoardEntry(nextEntry);
        } catch (error) {
          if (existing) this.#board.set(composite, existing);
          else this.#board.delete(composite);
          throw error;
        }
      }
      return Object.freeze({ ok: true as const, entry: nextEntry });
    });
  }

  /**
   * Like {@link writeBoardEntry}, but throws {@link BoardVersionConflictError} on version mismatch.
   */
  async writeBoardEntryOrThrow(input: WriteBoardEntryInput): Promise<EngagementBoardEntry> {
    const result = await this.writeBoardEntry(input);
    if (!result.ok) {
      throw new BoardVersionConflictError(result);
    }
    return result.entry;
  }

  async getBoardEntry(engagementId: string, key: string): Promise<EngagementBoardEntry | undefined> {
    const composite = boardCompositeId(engagementId.trim(), key.trim());
    return this.#runExclusive(`board:${composite}`, async () => this.#board.get(composite));
  }

  async readBoardEntries(
    engagementId: string,
    filter: BoardReadFilter = {},
  ): Promise<readonly EngagementBoardEntry[]> {
    const targetEngagement = engagementId.trim();
    const keySet = filter.keys ? new Set(filter.keys) : undefined;
    const out: EngagementBoardEntry[] = [];
    for (const entry of this.#board.values()) {
      if (entry.engagementId !== targetEngagement) continue;
      if (filter.key !== undefined && entry.key !== filter.key) continue;
      if (keySet && !keySet.has(entry.key)) continue;
      if (filter.kind !== undefined && entry.kind !== filter.kind) continue;
      if (filter.prefix !== undefined && !entry.key.startsWith(filter.prefix)) continue;
      if (filter.taskId !== undefined && entry.taskId !== filter.taskId) continue;
      out.push(entry);
    }
    out.sort((a, b) => a.key.localeCompare(b.key));
    return Object.freeze(out);
  }

  async deleteBoardEntry(
    engagementId: string,
    key: string,
    expectedVersion?: number,
  ): Promise<Extract<BoardWriteResult, { ok: false }> | Readonly<{ ok: true; deleted: boolean }>> {
    const trimmedEng = engagementId.trim();
    const trimmedKey = key.trim();
    const composite = boardCompositeId(trimmedEng, trimmedKey);
    return this.#runExclusive(`board:${composite}`, async () => {
      const existing = this.#board.get(composite);
      const actualVersion = existing?.version ?? 0;
      if (expectedVersion !== undefined && actualVersion !== expectedVersion) {
        return Object.freeze({
          ok: false as const,
          conflict: true as const,
          reason: 'version_conflict' as const,
          engagementId: trimmedEng,
          key: trimmedKey,
          expectedVersion,
          actualVersion,
          ...(existing ? { current: existing } : {}),
        });
      }
      if (!existing) {
        return Object.freeze({ ok: true as const, deleted: false });
      }
      this.#board.delete(composite);
      if (this.#adapter) {
        try {
          await this.#adapter.deleteBoardEntry(trimmedEng, trimmedKey);
        } catch (error) {
          this.#board.set(composite, existing);
          throw error;
        }
      }
      return Object.freeze({ ok: true as const, deleted: true });
    });
  }

  async hydrate(): Promise<HydrateTaskStoreResult> {
    if (!this.#adapter) {
      return Object.freeze({
        tasks: this.#tasks.size,
        prompts: this.#prompts.size,
        boardEntries: this.#board.size,
      });
    }
    const [rawTasks, rawPrompts, rawBoard] = await Promise.all([
      this.#adapter.loadAllTasks(),
      this.#adapter.loadAllPrompts(),
      this.#adapter.loadAllBoardEntries(),
    ]);
    this.#tasks.clear();
    for (const raw of rawTasks) {
      const parsed = parseTaskRecord(raw);
      if (parsed) this.#tasks.set(parsed.taskId, parsed);
    }
    this.#prompts.clear();
    for (const raw of rawPrompts) {
      const parsed = parsePromptRecord(raw);
      if (parsed) this.#prompts.set(parsed.promptId, parsed);
    }
    this.#board.clear();
    for (const raw of rawBoard) {
      const parsed = parseBoardEntry(raw);
      if (parsed) this.#board.set(boardCompositeId(parsed.engagementId, parsed.key), parsed);
    }
    return Object.freeze({
      tasks: this.#tasks.size,
      prompts: this.#prompts.size,
      boardEntries: this.#board.size,
    });
  }

  /**
   * Prunes terminal tasks, terminal prompts, and expired board entries older than `retentionMs`
   * (default 7 days), preserving ancestor tasks that still have active non-terminal descendants.
   */
  async pruneExpired(now: number = this.#now()): Promise<PruneTaskStoreResult> {
    const protectedAncestors = new Set<string>();
    for (const task of this.#tasks.values()) {
      if (!isTerminalTaskState(task.state)) {
        let cursor: AgentTaskRecord | undefined = task;
        const visited = new Set<string>([task.taskId]);
        while (cursor?.parentTaskId) {
          if (visited.has(cursor.parentTaskId)) break;
          visited.add(cursor.parentTaskId);
          protectedAncestors.add(cursor.parentTaskId);
          cursor = this.#tasks.get(cursor.parentTaskId);
        }
      }
    }

    let prunedTasks = 0;
    for (const [taskId, task] of this.#tasks.entries()) {
      if (!isTerminalTaskState(task.state)) continue;
      if (protectedAncestors.has(taskId)) continue;
      const anchor = task.completedAt ?? task.updatedAt;
      const expiry = task.expiresAt !== undefined
        ? Math.max(task.expiresAt, anchor + this.#retentionMs)
        : anchor + this.#retentionMs;
      if (now >= expiry) {
        this.#tasks.delete(taskId);
        prunedTasks += 1;
        if (this.#adapter) {
          await Promise.resolve(this.#adapter.deleteTask(taskId)).catch(() => undefined);
        }
      }
    }

    let prunedPrompts = 0;
    for (const [promptId, prompt] of this.#prompts.entries()) {
      if (prompt.status === 'pending') continue;
      const anchor = prompt.resolvedAt ?? prompt.expiresAt;
      if (now >= anchor + this.#retentionMs) {
        this.#prompts.delete(promptId);
        prunedPrompts += 1;
        if (this.#adapter) {
          await Promise.resolve(this.#adapter.deletePrompt(promptId)).catch(() => undefined);
        }
      }
    }

    let prunedBoardEntries = 0;
    for (const [composite, entry] of this.#board.entries()) {
      const expiry = entry.expiresAt ?? entry.updatedAt + this.#retentionMs;
      if (now >= expiry) {
        this.#board.delete(composite);
        prunedBoardEntries += 1;
        if (this.#adapter) {
          await Promise.resolve(this.#adapter.deleteBoardEntry(entry.engagementId, entry.key)).catch(() => undefined);
        }
      }
    }

    return Object.freeze({ prunedTasks, prunedPrompts, prunedBoardEntries });
  }
}
