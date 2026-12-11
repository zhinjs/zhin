/**
 * Lane-releasing TurnContinuationStore with pluggable persistence and
 * idempotent single-winner resolution (Phase 4B).
 */

import type { DatabaseHost } from '@zhin.js/plugin-runtime';
import {
  computeSuspensionPayloadHash,
  DEFAULT_CONTINUATION_TTL_MS,
  generatePromptId,
  type CancelContinuationAuth,
  type CancelContinuationResult,
  type ContinuationPersistenceAdapter,
  type HydrateContinuationsResult,
  type ResolveContinuationResult,
  type ResolveTurnContinuationInput,
  type SuspendTurnInput,
  type TurnContinuation,
  type TurnContinuationActorKind,
  type TurnContinuationResolution,
  type TurnContinuationResolutionSource,
  type TurnContinuationStatus,
  type TurnContinuationStoreOptions,
  type TurnSuspensionKind,
  type TurnSuspensionOption,
} from './types.js';

export const AGENT_TURN_CONTINUATION_TABLE = 'agent_turn_continuations';

export const AGENT_TURN_CONTINUATION_MODEL = {
  prompt_id: { type: 'text', nullable: false },
  session_key: { type: 'text', nullable: false },
  task_id: { type: 'text', nullable: true },
  parent_task_id: { type: 'text', nullable: true },
  kind: { type: 'text', nullable: false },
  human_only: { type: 'boolean', default: true },
  requester_subject_id: { type: 'text', nullable: true },
  payload_hash: { type: 'text', nullable: false },
  summary: { type: 'text', nullable: false },
  status: { type: 'text', nullable: false },
  created_at: { type: 'bigint', nullable: false },
  expires_at: { type: 'bigint', nullable: false },
  resolved_at: { type: 'bigint', nullable: true },
  record_json: { type: 'text', nullable: false },
} as const;

interface MutableContinuation {
  readonly promptId: string;
  readonly sessionKey: string;
  readonly taskId?: string;
  readonly parentTaskId?: string;
  readonly kind: TurnSuspensionKind;
  readonly humanOnly: boolean;
  readonly requesterSubjectId?: string;
  readonly payloadHash: string;
  readonly summary: string;
  readonly options?: readonly TurnSuspensionOption[];
  readonly checkpointId?: string;
  readonly payload?: unknown;
  status: TurnContinuationStatus;
  readonly createdAt: number;
  readonly expiresAt: number;
  resolvedAt?: number;
  resolution?: TurnContinuationResolution;
  cancelReason?: string;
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
    ...(resolution.payload !== undefined ? { payload: resolution.payload } : {}),
  });
}

function freezeContinuation(record: MutableContinuation | TurnContinuation): TurnContinuation {
  const options = record.options ? Object.freeze(record.options.map(freezeOption)) : undefined;
  const resolution = record.resolution ? freezeResolution(record.resolution) : undefined;
  return Object.freeze({
    promptId: record.promptId,
    sessionKey: record.sessionKey,
    ...(record.taskId !== undefined ? { taskId: record.taskId } : {}),
    ...(record.parentTaskId !== undefined ? { parentTaskId: record.parentTaskId } : {}),
    kind: record.kind,
    humanOnly: record.humanOnly,
    ...(record.requesterSubjectId !== undefined ? { requesterSubjectId: record.requesterSubjectId } : {}),
    payloadHash: record.payloadHash,
    summary: record.summary,
    ...(options ? { options } : {}),
    ...(record.checkpointId !== undefined ? { checkpointId: record.checkpointId } : {}),
    ...(record.payload !== undefined ? { payload: record.payload } : {}),
    status: record.status,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    ...(record.resolvedAt !== undefined ? { resolvedAt: record.resolvedAt } : {}),
    ...(resolution ? { resolution } : {}),
    ...(record.cancelReason !== undefined ? { cancelReason: record.cancelReason } : {}),
  });
}

function toMutableContinuation(record: TurnContinuation): MutableContinuation {
  const frozen = freezeContinuation(record);
  return {
    promptId: frozen.promptId,
    sessionKey: frozen.sessionKey,
    ...(frozen.taskId !== undefined ? { taskId: frozen.taskId } : {}),
    ...(frozen.parentTaskId !== undefined ? { parentTaskId: frozen.parentTaskId } : {}),
    kind: frozen.kind,
    humanOnly: frozen.humanOnly,
    ...(frozen.requesterSubjectId !== undefined ? { requesterSubjectId: frozen.requesterSubjectId } : {}),
    payloadHash: frozen.payloadHash,
    summary: frozen.summary,
    ...(frozen.options !== undefined ? { options: frozen.options } : {}),
    ...(frozen.checkpointId !== undefined ? { checkpointId: frozen.checkpointId } : {}),
    ...(frozen.payload !== undefined ? { payload: frozen.payload } : {}),
    status: frozen.status,
    createdAt: frozen.createdAt,
    expiresAt: frozen.expiresAt,
    ...(frozen.resolvedAt !== undefined ? { resolvedAt: frozen.resolvedAt } : {}),
    ...(frozen.resolution !== undefined ? { resolution: frozen.resolution } : {}),
    ...(frozen.cancelReason !== undefined ? { cancelReason: frozen.cancelReason } : {}),
  };
}

function isSuspensionKind(value: unknown): value is TurnSuspensionKind {
  return value === 'approval' || value === 'clarification' || value === 'delegation';
}

function isContinuationStatus(value: unknown): value is TurnContinuationStatus {
  return value === 'pending' || value === 'resolved' || value === 'expired' || value === 'canceled';
}

function isActorKind(value: unknown): value is TurnContinuationActorKind {
  return value === 'human' || value === 'agent' || value === 'system';
}

function isResolutionSource(value: unknown): value is TurnContinuationResolutionSource {
  return value === 'button' || value === 'text' || value === 'agent' || value === 'system' || value === 'task';
}

function parseOption(raw: unknown): TurnSuspensionOption | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.value !== 'string' || typeof obj.label !== 'string') return undefined;
  const aliases = Array.isArray(obj.aliases)
    ? obj.aliases.filter((alias): alias is string => typeof alias === 'string')
    : undefined;
  const role = obj.role === 'approve' || obj.role === 'reject' || obj.role === 'neutral' ? obj.role : undefined;
  return freezeOption({
    ...(typeof obj.index === 'number' && Number.isInteger(obj.index) ? { index: obj.index } : {}),
    value: obj.value,
    label: obj.label,
    ...(aliases && aliases.length > 0 ? { aliases } : {}),
    ...(typeof obj.description === 'string' ? { description: obj.description } : {}),
    ...(role ? { role } : {}),
  });
}

function parseResolution(raw: unknown): TurnContinuationResolution | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.decision !== 'string') return undefined;
  return freezeResolution({
    decision: obj.decision,
    ...(typeof obj.rawInput === 'string' ? { rawInput: obj.rawInput } : {}),
    ...(typeof obj.resolvedBy === 'string' ? { resolvedBy: obj.resolvedBy } : {}),
    ...(isActorKind(obj.actorKind) ? { actorKind: obj.actorKind } : {}),
    ...(isResolutionSource(obj.source) ? { source: obj.source } : {}),
    ...(obj.payload !== undefined ? { payload: obj.payload } : {}),
  });
}

function parseContinuationRecord(raw: unknown): TurnContinuation | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.promptId !== 'string' || !obj.promptId.trim()
    || typeof obj.sessionKey !== 'string' || !obj.sessionKey.trim()
    || !isSuspensionKind(obj.kind)
    || typeof obj.humanOnly !== 'boolean'
    || typeof obj.payloadHash !== 'string' || !obj.payloadHash.trim()
    || typeof obj.summary !== 'string'
    || !isContinuationStatus(obj.status)
    || typeof obj.createdAt !== 'number' || !Number.isFinite(obj.createdAt)
    || typeof obj.expiresAt !== 'number' || !Number.isFinite(obj.expiresAt)
  ) {
    return undefined;
  }

  let options: readonly TurnSuspensionOption[] | undefined;
  if (Array.isArray(obj.options)) {
    const parsed = obj.options.map(parseOption).filter((item): item is TurnSuspensionOption => item !== undefined);
    options = parsed;
  }
  const resolution = parseResolution(obj.resolution);

  return freezeContinuation({
    promptId: obj.promptId,
    sessionKey: obj.sessionKey,
    ...(typeof obj.taskId === 'string' ? { taskId: obj.taskId } : {}),
    ...(typeof obj.parentTaskId === 'string' ? { parentTaskId: obj.parentTaskId } : {}),
    kind: obj.kind,
    humanOnly: obj.humanOnly,
    ...(typeof obj.requesterSubjectId === 'string' ? { requesterSubjectId: obj.requesterSubjectId } : {}),
    payloadHash: obj.payloadHash,
    summary: obj.summary,
    ...(options ? { options } : {}),
    ...(typeof obj.checkpointId === 'string' ? { checkpointId: obj.checkpointId } : {}),
    ...(obj.payload !== undefined ? { payload: obj.payload } : {}),
    status: obj.status,
    createdAt: obj.createdAt,
    expiresAt: obj.expiresAt,
    ...(typeof obj.resolvedAt === 'number' && Number.isFinite(obj.resolvedAt) ? { resolvedAt: obj.resolvedAt } : {}),
    ...(resolution ? { resolution } : {}),
    ...(typeof obj.cancelReason === 'string' ? { cancelReason: obj.cancelReason } : {}),
  });
}

/**
 * Default in-memory persistence adapter suitable for standalone usage and HMR/restart tests.
 */
export class InMemoryContinuationPersistenceAdapter implements ContinuationPersistenceAdapter {
  private readonly records = new Map<string, TurnContinuation>();

  save(continuation: TurnContinuation): void {
    this.records.set(continuation.promptId, freezeContinuation(continuation));
  }

  loadAll(): readonly TurnContinuation[] {
    return Object.freeze([...this.records.values()]);
  }

  delete(promptId: string): void {
    this.records.delete(promptId);
  }

  pruneExpired(nowMs: number): number {
    let pruned = 0;
    for (const [promptId, record] of this.records.entries()) {
      if (record.status === 'expired' || record.expiresAt <= nowMs) {
        this.records.delete(promptId);
        pruned += 1;
      }
    }
    return pruned;
  }
}

/**
 * Relational persistence adapter backed by Zhin's `DatabaseHost` (`agent_turn_continuations`).
 */
export class DatabaseContinuationPersistenceAdapter implements ContinuationPersistenceAdapter {
  constructor(
    private readonly database: Pick<DatabaseHost, 'models'>,
    private readonly tableName: string = AGENT_TURN_CONTINUATION_TABLE,
  ) {}

  private get model(): DatabaseModelLike {
    const model = this.database.models.get(this.tableName) as DatabaseModelLike | undefined;
    if (!model) {
      throw new Error(`Database table '${this.tableName}' is not ready`);
    }
    return model;
  }

  async save(continuation: TurnContinuation): Promise<void> {
    const frozen = freezeContinuation(continuation);
    await this.model.delete().where({ prompt_id: frozen.promptId });
    await this.model.create({
      prompt_id: frozen.promptId,
      session_key: frozen.sessionKey,
      task_id: frozen.taskId ?? null,
      parent_task_id: frozen.parentTaskId ?? null,
      kind: frozen.kind,
      human_only: frozen.humanOnly,
      requester_subject_id: frozen.requesterSubjectId ?? null,
      payload_hash: frozen.payloadHash,
      summary: frozen.summary,
      status: frozen.status,
      created_at: frozen.createdAt,
      expires_at: frozen.expiresAt,
      resolved_at: frozen.resolvedAt ?? null,
      record_json: JSON.stringify(frozen),
    });
  }

  async loadAll(): Promise<readonly TurnContinuation[]> {
    const selection = this.model.select('prompt_id', 'record_json');
    const rawRows = typeof selection.then === 'function'
      ? await (selection as unknown as PromiseLike<Array<Record<string, unknown>>>)
      : selection.where
        ? await (selection.where({}) as Promise<Array<Record<string, unknown>>>)
        : [];
    if (!Array.isArray(rawRows)) return [];

    const records: TurnContinuation[] = [];
    for (const row of rawRows) {
      try {
        const parsedJson = typeof row.record_json === 'string'
          ? JSON.parse(row.record_json)
          : row.record_json;
        const parsed = parseContinuationRecord(parsedJson);
        if (parsed) records.push(parsed);
      } catch {
        // Ignore malformed persisted row so one corrupt entry cannot break boot hydration.
      }
    }
    return Object.freeze(records);
  }

  async delete(promptId: string): Promise<void> {
    await this.model.delete().where({ prompt_id: promptId });
  }

  async pruneExpired(nowMs: number): Promise<void> {
    await this.model.delete().where({ expires_at: { $lte: nowMs } });
  }
}

/**
 * Manages suspended turn continuations outside the Mailbox lane with automatic
 * expiry cleanup, boot/HMR hydration, and single-winner idempotent resolution.
 */
export class TurnContinuationStore {
  private readonly entries = new Map<string, MutableContinuation>();
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly adapter?: ContinuationPersistenceAdapter;
  private readonly defaultTtlMs: number;
  private readonly now: () => number;

  constructor(options: TurnContinuationStoreOptions = {}) {
    this.adapter = options.adapter;
    const ttl = options.defaultTtlMs;
    this.defaultTtlMs = typeof ttl === 'number' && Number.isFinite(ttl) && ttl > 0
      ? Math.trunc(ttl)
      : DEFAULT_CONTINUATION_TTL_MS;
    this.now = options.now ?? Date.now;
  }

  get persistent(): boolean {
    return this.adapter !== undefined;
  }

  private isExpired(entry: Pick<TurnContinuation, 'expiresAt'>, nowMs: number): boolean {
    return nowMs >= entry.expiresAt;
  }

  private runExclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tracked = next.finally(() => {
      if (this.locks.get(key) === tracked) {
        this.locks.delete(key);
      }
    });
    this.locks.set(key, tracked);
    return next;
  }

  private async deleteFromAdapterBestEffort(promptId: string): Promise<void> {
    if (!this.adapter) return;
    try {
      await this.adapter.delete(promptId);
    } catch {
      // Best-effort cleanup so transient storage errors do not block expiry eviction.
    }
  }

  private async pruneAdapterBestEffort(nowMs: number): Promise<void> {
    if (!this.adapter) return;
    try {
      await this.adapter.pruneExpired(nowMs);
    } catch {
      // Best-effort cleanup so transient storage errors do not break read queries.
    }
  }

  private sweepExpiredInMemory(nowMs: number, sessionKey?: string): string[] {
    const expiredIds: string[] = [];
    for (const entry of this.entries.values()) {
      if (sessionKey !== undefined && entry.sessionKey !== sessionKey) continue;
      if (entry.status === 'pending' && this.isExpired(entry, nowMs)) {
        entry.status = 'expired';
        expiredIds.push(entry.promptId);
      }
    }
    return expiredIds;
  }

  /**
   * Create and persist a suspended turn continuation, freeing the caller to release
   * the Mailbox session lane and foreground timer.
   */
  async suspend(input: SuspendTurnInput): Promise<TurnContinuation> {
    const sessionKey = input.sessionKey.trim();
    if (!sessionKey) {
      throw new TypeError('TurnContinuationStore.suspend requires a non-empty sessionKey');
    }
    const summary = input.summary.trim();
    if (!summary) {
      throw new TypeError('TurnContinuationStore.suspend requires a non-empty summary');
    }

    const promptId = input.promptId?.trim() || generatePromptId();
    if (input.promptId !== undefined && !input.promptId.trim()) {
      throw new TypeError('TurnContinuationStore.suspend promptId must not be empty when provided');
    }

    const createdAt = input.createdAt ?? this.now();
    if (!Number.isFinite(createdAt)) {
      throw new TypeError('TurnContinuationStore.suspend createdAt must be a finite number');
    }

    let expiresAt: number;
    if (input.expiresAt !== undefined) {
      if (!Number.isFinite(input.expiresAt)) {
        throw new TypeError('TurnContinuationStore.suspend expiresAt must be a finite number');
      }
      expiresAt = input.expiresAt;
    } else {
      const ttlMs = input.ttlMs ?? this.defaultTtlMs;
      if (!Number.isFinite(ttlMs) || ttlMs < 0) {
        throw new RangeError('TurnContinuationStore.suspend ttlMs must be a non-negative finite number');
      }
      expiresAt = createdAt + Math.trunc(ttlMs);
    }

    const humanOnly = input.kind === 'approval'
      ? true
      : (input.humanOnly ?? input.kind !== 'delegation');
    const options = input.options ? Object.freeze(input.options.map(freezeOption)) : undefined;
    const requesterSubjectId = input.requesterSubjectId?.trim() || undefined;
    const taskId = input.taskId?.trim() || undefined;
    const parentTaskId = input.parentTaskId?.trim() || undefined;
    const checkpointId = input.checkpointId?.trim() || undefined;

    const payloadHash = input.payloadHash?.trim()
      || computeSuspensionPayloadHash({
        sessionKey,
        kind: input.kind,
        summary,
        humanOnly,
        ...(requesterSubjectId !== undefined ? { requesterSubjectId } : {}),
        ...(taskId !== undefined ? { taskId } : {}),
        ...(parentTaskId !== undefined ? { parentTaskId } : {}),
        ...(options !== undefined ? { options } : {}),
        ...(input.payload !== undefined ? { payload: input.payload } : {}),
      });

    return this.runExclusive(promptId, async () => {
      if (this.entries.has(promptId)) {
        throw new Error(`Turn continuation '${promptId}' already exists`);
      }

      const expiredIds = this.sweepExpiredInMemory(createdAt, sessionKey);
      if (expiredIds.length > 0) {
        await this.pruneAdapterBestEffort(createdAt);
      }

      const entry: MutableContinuation = {
        promptId,
        sessionKey,
        ...(taskId !== undefined ? { taskId } : {}),
        ...(parentTaskId !== undefined ? { parentTaskId } : {}),
        kind: input.kind,
        humanOnly,
        ...(requesterSubjectId !== undefined ? { requesterSubjectId } : {}),
        payloadHash,
        summary,
        ...(options !== undefined ? { options } : {}),
        ...(checkpointId !== undefined ? { checkpointId } : {}),
        ...(input.payload !== undefined ? { payload: input.payload } : {}),
        status: 'pending',
        createdAt,
        expiresAt,
      };

      const frozen = freezeContinuation(entry);
      this.entries.set(promptId, entry);
      if (this.adapter) {
        try {
          await this.adapter.save(frozen);
        } catch (error) {
          this.entries.delete(promptId);
          throw error;
        }
      }
      return frozen;
    });
  }

  /**
   * Look up a continuation by `promptId`, automatically marking and evicting expired
   * pending entries from persistence.
   */
  async get(promptId: string, now: number = this.now()): Promise<TurnContinuation | undefined> {
    return this.runExclusive(promptId, async () => {
      const entry = this.entries.get(promptId);
      if (!entry) return undefined;
      if (entry.status === 'pending' && this.isExpired(entry, now)) {
        entry.status = 'expired';
        await this.deleteFromAdapterBestEffort(promptId);
      }
      return freezeContinuation(entry);
    });
  }

  /**
   * List active `pending` continuations (optionally scoped to `sessionKey`).
   * Automatically marks & evicts expired entries so stale interactions never linger.
   */
  async listPending(
    sessionKey?: string,
    now: number = this.now(),
  ): Promise<readonly TurnContinuation[]> {
    const expiredIds = this.sweepExpiredInMemory(now, sessionKey);
    if (expiredIds.length > 0) {
      await this.pruneAdapterBestEffort(now);
    }

    const pending: TurnContinuation[] = [];
    for (const entry of this.entries.values()) {
      if (sessionKey !== undefined && entry.sessionKey !== sessionKey) continue;
      if (entry.status === 'pending') {
        pending.push(freezeContinuation(entry));
      }
    }
    pending.sort((left, right) => left.createdAt - right.createdAt);
    return Object.freeze(pending);
  }

  /**
   * Idempotent single-winner resolution of a suspended turn continuation.
   */
  async resolve(
    promptId: string,
    resolution: ResolveTurnContinuationInput,
  ): Promise<ResolveContinuationResult> {
    const decision = resolution.decision.trim();
    if (!decision) {
      throw new TypeError('TurnContinuationStore.resolve requires a non-empty decision');
    }

    return this.runExclusive(promptId, async () => {
      const entry = this.entries.get(promptId);
      if (!entry) {
        return Object.freeze({ ok: false, reason: 'not_found' as const });
      }
      if (entry.status === 'resolved') {
        return Object.freeze({
          ok: false,
          reason: 'already_resolved' as const,
          continuation: freezeContinuation(entry),
        });
      }
      if (entry.status === 'canceled') {
        return Object.freeze({
          ok: false,
          reason: 'canceled' as const,
          continuation: freezeContinuation(entry),
        });
      }

      const nowMs = resolution.now ?? this.now();
      if (entry.status === 'expired' || this.isExpired(entry, nowMs)) {
        if (entry.status === 'pending') {
          entry.status = 'expired';
          await this.deleteFromAdapterBestEffort(promptId);
        }
        return Object.freeze({
          ok: false,
          reason: 'expired' as const,
          continuation: freezeContinuation(entry),
        });
      }

      if (!this.isResolutionAuthorized(entry, resolution)) {
        return Object.freeze({
          ok: false,
          reason: 'unauthorized' as const,
          continuation: freezeContinuation(entry),
        });
      }

      const responder = resolution.resolvedBy ?? resolution.subjectId;
      const nextResolution: TurnContinuationResolution = freezeResolution({
        decision,
        ...(resolution.rawInput !== undefined ? { rawInput: resolution.rawInput } : {}),
        ...(responder !== undefined ? { resolvedBy: responder } : {}),
        ...(resolution.actorKind !== undefined ? { actorKind: resolution.actorKind } : {}),
        ...(resolution.source !== undefined ? { source: resolution.source } : {}),
        ...(resolution.payload !== undefined ? { payload: resolution.payload } : {}),
      });

      const prevStatus = entry.status;
      const prevResolvedAt = entry.resolvedAt;
      const prevResolution = entry.resolution;

      entry.status = 'resolved';
      entry.resolvedAt = nowMs;
      entry.resolution = nextResolution;

      const frozen = freezeContinuation(entry);
      if (this.adapter) {
        try {
          await this.adapter.save(frozen);
        } catch (error) {
          entry.status = prevStatus;
          entry.resolvedAt = prevResolvedAt;
          entry.resolution = prevResolution;
          throw error;
        }
      }
      return Object.freeze({ ok: true, continuation: frozen });
    });
  }

  private isResolutionAuthorized(
    entry: MutableContinuation,
    resolution: ResolveTurnContinuationInput,
  ): boolean {
    if (entry.humanOnly || entry.kind === 'approval') {
      if (resolution.actorKind !== 'human' || !entry.requesterSubjectId) {
        return false;
      }
      const responder = resolution.resolvedBy ?? resolution.subjectId;
      if (!responder || responder !== entry.requesterSubjectId) {
        return false;
      }
    } else if (resolution.actorKind !== 'agent' && entry.requesterSubjectId !== undefined) {
      const responder = resolution.resolvedBy ?? resolution.subjectId;
      if (!responder || responder !== entry.requesterSubjectId) {
        return false;
      }
    }
    if (
      resolution.expectedPayloadHash !== undefined
      && resolution.expectedPayloadHash !== entry.payloadHash
    ) {
      return false;
    }
    return true;
  }

  private isCancelAuthorized(
    entry: MutableContinuation,
    auth: CancelContinuationAuth | undefined,
  ): boolean {
    if (auth?.actorKind === 'system') {
      return true;
    }
    if (entry.humanOnly || entry.kind === 'approval') {
      if (auth?.actorKind !== 'human') {
        return false;
      }
      if (!entry.requesterSubjectId || !auth.subjectId || auth.subjectId !== entry.requesterSubjectId) {
        return false;
      }
      return true;
    }
    if (entry.requesterSubjectId !== undefined) {
      return Boolean(auth?.subjectId && auth.subjectId === entry.requesterSubjectId);
    }
    return auth?.actorKind === 'agent' || auth?.actorKind === 'human';
  }

  /**
   * Cancel a pending continuation explicitly (e.g., user typed cancel or turn was aborted).
   */
  async cancel(
    promptId: string,
    reason?: string,
    now: number = this.now(),
    auth?: CancelContinuationAuth,
  ): Promise<CancelContinuationResult> {
    return this.runExclusive(promptId, async () => {
      const entry = this.entries.get(promptId);
      if (!entry) {
        return Object.freeze({ ok: false, reason: 'not_found' as const });
      }
      if (entry.status === 'resolved') {
        return Object.freeze({
          ok: false,
          reason: 'already_resolved' as const,
          continuation: freezeContinuation(entry),
        });
      }
      if (entry.status === 'canceled') {
        return Object.freeze({
          ok: false,
          reason: 'canceled' as const,
          continuation: freezeContinuation(entry),
        });
      }
      if (entry.status === 'expired' || this.isExpired(entry, now)) {
        if (entry.status === 'pending') {
          entry.status = 'expired';
          await this.deleteFromAdapterBestEffort(promptId);
        }
        return Object.freeze({
          ok: false,
          reason: 'expired' as const,
          continuation: freezeContinuation(entry),
        });
      }
      if (!this.isCancelAuthorized(entry, auth)) {
        return Object.freeze({
          ok: false,
          reason: 'unauthorized' as const,
          continuation: freezeContinuation(entry),
        });
      }

      const prevStatus = entry.status;
      const prevResolvedAt = entry.resolvedAt;
      const prevCancelReason = entry.cancelReason;

      entry.status = 'canceled';
      entry.resolvedAt = now;
      entry.cancelReason = reason?.trim() || undefined;

      const frozen = freezeContinuation(entry);
      if (this.adapter) {
        try {
          await this.adapter.save(frozen);
        } catch (error) {
          entry.status = prevStatus;
          entry.resolvedAt = prevResolvedAt;
          entry.cancelReason = prevCancelReason;
          throw error;
        }
      }
      return Object.freeze({ ok: true, continuation: frozen });
    });
  }

  /**
   * Cancel all non-expired pending continuations belonging to `sessionKey`.
   * Already-expired entries are evicted/marked expired rather than canceled.
   */
  async cancelBySession(
    sessionKey: string,
    reason?: string,
    now: number = this.now(),
    auth: CancelContinuationAuth = { actorKind: 'system' },
  ): Promise<readonly TurnContinuation[]> {
    const candidateIds: string[] = [];
    for (const entry of this.entries.values()) {
      if (entry.sessionKey === sessionKey && entry.status === 'pending') {
        candidateIds.push(entry.promptId);
      }
    }

    const canceled: TurnContinuation[] = [];
    for (const promptId of candidateIds) {
      const result = await this.cancel(promptId, reason, now, auth);
      if (result.ok) {
        canceled.push(result.continuation);
      }
    }
    return Object.freeze(canceled);
  }

  /**
   * Mark due continuations as expired, evict expired records from memory, and prune
   * expired entries from the persistence adapter.
   */
  async pruneExpired(now: number = this.now()): Promise<number> {
    this.sweepExpiredInMemory(now);
    let pruned = 0;
    for (const [promptId, entry] of this.entries.entries()) {
      if (entry.status === 'expired' || (entry.status === 'pending' && this.isExpired(entry, now))) {
        this.entries.delete(promptId);
        pruned += 1;
      }
    }
    if (this.adapter) {
      const adapterPruned = await this.adapter.pruneExpired(now);
      if (typeof adapterPruned === 'number' && adapterPruned > pruned) {
        pruned = adapterPruned;
      }
    }
    return pruned;
  }

  /**
   * Hydrate persisted continuations on boot or HMR, auto-expiring and pruning stale ones.
   */
  async hydrate(now: number = this.now()): Promise<HydrateContinuationsResult> {
    if (!this.adapter) {
      let pending = 0;
      let expired = 0;
      const expiredIds = this.sweepExpiredInMemory(now);
      expired += expiredIds.length;
      for (const entry of this.entries.values()) {
        if (entry.status === 'pending') pending += 1;
      }
      return Object.freeze({ loaded: this.entries.size, pending, expired });
    }

    const records = await this.adapter.loadAll();
    let pending = 0;
    let expired = 0;

    for (const raw of records) {
      const record = parseContinuationRecord(raw);
      if (!record) continue;

      if (record.status === 'expired' || (record.status === 'pending' && this.isExpired(record, now))) {
        expired += 1;
        // Retain an expired tombstone in memory until explicit pruneExpired() so immediate
        // post-HMR stale callbacks accurately receive `reason: 'expired'`.
        if (!this.entries.has(record.promptId)) {
          this.entries.set(record.promptId, {
            ...toMutableContinuation(record),
            status: 'expired',
          });
        }
        continue;
      }

      if (!this.entries.has(record.promptId)) {
        this.entries.set(record.promptId, toMutableContinuation(record));
      }
      if (this.entries.get(record.promptId)?.status === 'pending') {
        pending += 1;
      }
    }

    if (expired > 0) {
      await this.adapter.pruneExpired(now);
    }

    return Object.freeze({
      loaded: records.length,
      pending,
      expired,
    });
  }
}
