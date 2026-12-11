/**
 * Turn Checkpoint Store — Durable step-level checkpointing for multi-step Agent tool turns.
 *
 * When a multi-step tool turn is interrupted mid-flight (by HMR reload, `system:restart`,
 * network drop, or timeout) after completing one or more `(assistant[toolCall] -> toolResult[])`
 * rounds, `TurnCheckpointStore` preserves the longest completed tool-round prefix per session.
 *
 * On a subsequent retry of the same prompt or an explicit continuation (`"继续"` / `"continue"`),
 * the turn runner resumes from the last committed `toolResult` boundary without re-executing
 * already-completed tools.
 */

import { randomUUID } from 'node:crypto';
import type { AgentMessage, AgentMessageExtra, AssistantMessage } from '@zhin.js/ai';
import type { DatabaseHost } from '@zhin.js/plugin-runtime';
import type {
  CancelContinuationAuth,
  CancelContinuationResult,
  ResolveContinuationFailureReason,
  ResolveTurnContinuationInput,
  SuspendTurnInput,
  TurnContinuation,
} from '../suspension/types.js';

export const AGENT_TURN_CHECKPOINT_TABLE = 'agent_turn_checkpoints';

/** Default TTL for an unconsumed turn checkpoint (30 minutes). */
export const DEFAULT_TURN_CHECKPOINT_TTL_MS = 30 * 60 * 1000;

export const AGENT_TURN_CHECKPOINT_MODEL = {
  session_id: { type: 'text', nullable: false },
  prompt_text: { type: 'text', default: '' },
  messages_json: { type: 'text', nullable: false },
  iterations: { type: 'integer', default: 0 },
  updated_at: { type: 'bigint', nullable: false },
} as const;

export interface TurnCheckpointRecord {
  readonly sessionId: string;
  readonly promptText: string;
  readonly messages: readonly AgentMessage[];
  readonly iterations: number;
  readonly updatedAt: number;
  readonly userMessageExtra?: AgentMessageExtra;
  /** Optional stable checkpoint identifier when linked to a `TurnContinuation`. */
  readonly checkpointId?: string;
}

export interface TurnCheckpointStorage {
  read(sessionId: string): Promise<TurnCheckpointRecord | undefined>;
  write(record: TurnCheckpointRecord): Promise<void>;
  delete(sessionId: string): Promise<void>;
  prune(cutoffMs: number): Promise<void>;
}

/**
 * Extract the longest prefix of `messages` that starts with at least one `user` message
 * and ends at a complete, non-error `(assistant[toolCall+] -> matching toolResult+)` round.
 *
 * Returns an empty array if no completed tool round is present.
 */
export function extractCompletedToolRoundMessages(
  messages: readonly AgentMessage[],
): readonly AgentMessage[] {
  if (messages.length === 0) return [];

  let cursor = 0;
  while (cursor < messages.length && messages[cursor]?.role === 'user') {
    cursor += 1;
  }
  // Must begin with at least one user message.
  if (cursor === 0) return [];

  let lastValidEnd = 0;

  while (cursor < messages.length) {
    const current = messages[cursor];
    if (!current) break;

    if (current.role === 'user') {
      cursor += 1;
      continue;
    }

    if (current.role !== 'assistant') {
      break;
    }

    const assistant = current as AssistantMessage;
    if (
      assistant.stopReason === 'aborted' ||
      assistant.stopReason === 'error' ||
      Boolean(assistant.errorMessage)
    ) {
      break;
    }
    if (!Array.isArray(assistant.content)) break;

    const toolCallIds = assistant.content
      .filter((block): block is Extract<typeof block, { type: 'toolCall' }> => block.type === 'toolCall')
      .map((block) => block.id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);

    if (toolCallIds.length === 0) {
      // Allow an intermediate summary assistant message followed by a continuation user message
      if (messages[cursor + 1]?.role === 'user') {
        cursor += 1;
        continue;
      }
      break;
    }

    const matchedIds = new Set<string>();
    let roundHasError = false;
    let scan = cursor + 1;
    while (scan < messages.length) {
      const next = messages[scan];
      if (!next || next.role === 'user' || next.role === 'assistant') break;
      if (next.role === 'toolResult' && typeof next.toolCallId === 'string') {
        if (toolCallIds.includes(next.toolCallId)) {
          matchedIds.add(next.toolCallId);
          if ((next as { isError?: boolean }).isError === true) {
            roundHasError = true;
          }
        }
      }
      scan += 1;
    }

    const allResolved = toolCallIds.every((id) => matchedIds.has(id));
    if (!allResolved) {
      break;
    }

    if (!roundHasError) {
      lastValidEnd = scan;
    }
    cursor = scan;
  }

  return lastValidEnd > 0 ? messages.slice(0, lastValidEnd) : [];
}

const EXPLICIT_CONTINUE_PATTERN =
  /^(继续|接着|接着说|接着做|继续执行|继续完成|刚才的继续|continue|resume|go on|keep going)$/iu;

function normalizePromptForComparison(text: string | undefined): string {
  return (text ?? '').trim().replace(/\s+/gu, ' ');
}

/**
 * Determine whether an incoming user prompt should resume a saved checkpoint
 * (either because it retries the same prompt or is an explicit continuation command).
 */
export function isCheckpointResumePrompt(
  rawContent: string | undefined,
  checkpointPrompt: string,
): { readonly resume: boolean; readonly isExplicitContinue: boolean } {
  const normalizedIncoming = normalizePromptForComparison(rawContent);
  if (!normalizedIncoming) {
    return { resume: false, isExplicitContinue: false };
  }
  if (EXPLICIT_CONTINUE_PATTERN.test(normalizedIncoming)) {
    return { resume: true, isExplicitContinue: true };
  }
  const normalizedSaved = normalizePromptForComparison(checkpointPrompt);
  if (normalizedSaved.length > 0 && normalizedIncoming === normalizedSaved) {
    return { resume: true, isExplicitContinue: false };
  }
  return { resume: false, isExplicitContinue: false };
}

export class DatabaseTurnCheckpointStorage implements TurnCheckpointStorage {
  constructor(
    private readonly database: Pick<DatabaseHost, 'models'>,
    private readonly tableName: string = AGENT_TURN_CHECKPOINT_TABLE,
  ) {}

  private get model(): any {
    const model = this.database.models.get(this.tableName);
    if (!model) {
      throw new Error(`Database table '${this.tableName}' is not ready`);
    }
    return model;
  }

  async read(sessionId: string): Promise<TurnCheckpointRecord | undefined> {
    const rows = (await this.model
      .select('session_id', 'prompt_text', 'messages_json', 'iterations', 'updated_at')
      .where({ session_id: sessionId })) as Array<Record<string, unknown>>;
    if (!Array.isArray(rows) || rows.length === 0) return undefined;
    const latest = rows.reduce((best, row) =>
      Number(row.updated_at ?? 0) >= Number(best.updated_at ?? 0) ? row : best);
    try {
      const parsed = typeof latest.messages_json === 'string'
        ? JSON.parse(latest.messages_json)
        : latest.messages_json;
      const messages = Array.isArray(parsed)
        ? (parsed as AgentMessage[])
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { messages?: unknown }).messages)
          ? ((parsed as { messages: AgentMessage[] }).messages)
          : undefined;
      if (!messages || messages.length === 0) return undefined;
      const userMessageExtra =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as { userMessageExtra?: AgentMessageExtra }).userMessageExtra
          : undefined;
      const checkpointId =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        && typeof (parsed as { checkpointId?: unknown }).checkpointId === 'string'
          ? (parsed as { checkpointId: string }).checkpointId
          : undefined;
      return {
        sessionId: String(latest.session_id ?? sessionId),
        promptText: String(latest.prompt_text ?? ''),
        messages,
        iterations: Number(latest.iterations ?? 0),
        updatedAt: Number(latest.updated_at ?? Date.now()),
        ...(userMessageExtra !== undefined ? { userMessageExtra } : {}),
        ...(checkpointId !== undefined ? { checkpointId } : {}),
      };
    } catch {
      return undefined;
    }
  }

  async write(record: TurnCheckpointRecord): Promise<void> {
    await this.model.delete().where({ session_id: record.sessionId });
    const payload =
      record.userMessageExtra !== undefined || record.checkpointId !== undefined
        ? {
            messages: record.messages,
            ...(record.userMessageExtra !== undefined ? { userMessageExtra: record.userMessageExtra } : {}),
            ...(record.checkpointId !== undefined ? { checkpointId: record.checkpointId } : {}),
          }
        : record.messages;
    await this.model.create({
      session_id: record.sessionId,
      prompt_text: record.promptText,
      messages_json: JSON.stringify(payload),
      iterations: record.iterations,
      updated_at: record.updatedAt,
    });
  }

  async delete(sessionId: string): Promise<void> {
    await this.model.delete().where({ session_id: sessionId });
  }

  async prune(cutoffMs: number): Promise<void> {
    await this.model.delete().where({ updated_at: { $lt: cutoffMs } });
  }
}

export interface TurnCheckpointStoreOptions {
  readonly ttlMs?: number;
  readonly now?: () => number;
}

export class TurnCheckpointStore {
  private readonly memory = new Map<string, TurnCheckpointRecord>();
  private readonly locks = new Map<string, Promise<unknown>>();
  private storage?: TurnCheckpointStorage;
  private continuationBridge?: CheckpointContinuationBridge;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: TurnCheckpointStoreOptions = {}) {
    this.ttlMs = options.ttlMs ?? DEFAULT_TURN_CHECKPOINT_TTL_MS;
    this.now = options.now ?? Date.now;
  }

  activateDatabase(storage: TurnCheckpointStorage): void {
    this.storage = storage;
  }

  attachContinuationStore(continuationStore: ContinuationStoreBridgePort): CheckpointContinuationBridge {
    const bridge = createCheckpointContinuationBridge(this, continuationStore);
    this.continuationBridge = bridge;
    return bridge;
  }

  get attachedContinuationBridge(): CheckpointContinuationBridge | undefined {
    return this.continuationBridge;
  }

  get persistent(): boolean {
    return this.storage !== undefined;
  }

  private isExpired(record: TurnCheckpointRecord): boolean {
    return this.now() - record.updatedAt > this.ttlMs;
  }

  private runExclusive<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(sessionId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tracked = next.finally(() => {
      if (this.locks.get(sessionId) === tracked) {
        this.locks.delete(sessionId);
      }
    });
    this.locks.set(sessionId, tracked);
    return next;
  }

  private async clearUnlocked(sessionId: string): Promise<void> {
    this.memory.delete(sessionId);
    if (this.storage) {
      try {
        await this.storage.delete(sessionId);
      } catch {
        // Ignore storage delete errors during cleanup.
      }
    }
  }

  private async peekUnlocked(sessionId: string): Promise<TurnCheckpointRecord | undefined> {
    let record = this.memory.get(sessionId);
    if (!record && this.storage) {
      try {
        record = await this.storage.read(sessionId);
        if (record) this.memory.set(sessionId, record);
      } catch {
        record = undefined;
      }
    }
    if (!record) return undefined;
    if (this.isExpired(record)) {
      await this.clearUnlocked(sessionId);
      return undefined;
    }
    return record;
  }

  async save(record: TurnCheckpointRecord): Promise<void> {
    if (record.messages.length === 0) return;
    return this.runExclusive(record.sessionId, async () => {
      const normalized: TurnCheckpointRecord = {
        sessionId: record.sessionId,
        promptText: record.promptText,
        messages: [...record.messages],
        iterations: record.iterations,
        updatedAt: record.updatedAt,
        ...(record.userMessageExtra !== undefined
          ? { userMessageExtra: record.userMessageExtra }
          : {}),
        ...(record.checkpointId !== undefined
          ? { checkpointId: record.checkpointId }
          : {}),
      };
      this.memory.set(record.sessionId, normalized);
      if (this.storage) {
        try {
          await this.storage.write(normalized);
        } catch {
          // Non-fatal: in-memory checkpoint remains available for same-process resume.
        }
      }
    });
  }

  async peek(sessionId: string): Promise<TurnCheckpointRecord | undefined> {
    return this.runExclusive(sessionId, () => this.peekUnlocked(sessionId));
  }

  async consume(sessionId: string): Promise<TurnCheckpointRecord | undefined> {
    return this.runExclusive(sessionId, async () => {
      const record = await this.peekUnlocked(sessionId);
      if (!record) return undefined;
      await this.clearUnlocked(sessionId);
      return record;
    });
  }

  async clear(sessionId: string): Promise<void> {
    return this.runExclusive(sessionId, () => this.clearUnlocked(sessionId));
  }

  async prune(nowMs: number = this.now()): Promise<void> {
    const cutoff = nowMs - this.ttlMs;
    for (const [sessionId, record] of this.memory.entries()) {
      if (record.updatedAt < cutoff) {
        this.memory.delete(sessionId);
      }
    }
    if (this.storage) {
      try {
        await this.storage.prune(cutoff);
      } catch {
        // Ignore storage prune errors.
      }
    }
  }
}

/** Structural subset of `TurnContinuationStore` consumed by the checkpoint bridge. */
export interface ContinuationStoreBridgePort {
  suspend(input: SuspendTurnInput): Promise<TurnContinuation>;
  resolve(
    promptId: string,
    resolution: ResolveTurnContinuationInput,
  ): Promise<
    | Readonly<{ ok: true; continuation: TurnContinuation }>
    | Readonly<{ ok: false; reason: ResolveContinuationFailureReason; continuation?: TurnContinuation }>
  >;
  cancel(promptId: string, reason?: string, now?: number, auth?: CancelContinuationAuth): Promise<CancelContinuationResult>;
}

export interface BridgeCheckpointInput {
  readonly sessionId?: string;
  readonly promptText: string;
  readonly messages: readonly AgentMessage[];
  readonly iterations: number;
  readonly updatedAt: number;
  readonly userMessageExtra?: AgentMessageExtra;
  readonly checkpointId?: string;
}

export type BridgeResolveResult =
  | Readonly<{ ok: true; continuation: TurnContinuation; checkpoint?: TurnCheckpointRecord }>
  | Readonly<{ ok: false; reason: ResolveContinuationFailureReason; continuation?: TurnContinuation }>;

export interface CheckpointContinuationBridge {
  suspendWithCheckpoint(
    suspension: SuspendTurnInput,
    checkpoint?: BridgeCheckpointInput,
  ): Promise<Readonly<{ continuation: TurnContinuation; checkpoint?: TurnCheckpointRecord }>>;
  peekCheckpointForContinuation(
    continuation: Pick<TurnContinuation, 'sessionKey' | 'checkpointId'>,
  ): Promise<TurnCheckpointRecord | undefined>;
  resolveAndConsumeCheckpoint(
    promptId: string,
    resolution: ResolveTurnContinuationInput,
  ): Promise<BridgeResolveResult>;
  cancelAndClearCheckpoint(
    promptId: string,
    reason?: string,
    now?: number,
    auth?: CancelContinuationAuth,
  ): Promise<CancelContinuationResult>;
}

function checkpointMatchesContinuation(
  record: TurnCheckpointRecord,
  continuation: Pick<TurnContinuation, 'checkpointId'>,
): boolean {
  if (!continuation.checkpointId) return false;
  if (!record.checkpointId) {
    return continuation.checkpointId === record.sessionId;
  }
  return record.checkpointId === continuation.checkpointId;
}

/**
 * Bridge durable step-level checkpoints in {@link TurnCheckpointStore} with
 * lane-releasing {@link TurnContinuationStore} records.
 */
export function createCheckpointContinuationBridge(
  checkpointStore: TurnCheckpointStore,
  continuationStore: ContinuationStoreBridgePort,
): CheckpointContinuationBridge {
  return Object.freeze({
    async suspendWithCheckpoint(
      suspension: SuspendTurnInput,
      checkpoint?: BridgeCheckpointInput,
    ) {
      if (checkpoint && checkpoint.messages.length > 0) {
        const sessionId = checkpoint.sessionId ?? suspension.sessionKey;
        const checkpointId =
          suspension.checkpointId
          ?? checkpoint.checkpointId
          ?? `chk_${randomUUID().replace(/-/g, '')}`;
        const record: TurnCheckpointRecord = {
          sessionId,
          promptText: checkpoint.promptText,
          messages: [...checkpoint.messages],
          iterations: checkpoint.iterations,
          updatedAt: checkpoint.updatedAt,
          ...(checkpoint.userMessageExtra !== undefined
            ? { userMessageExtra: checkpoint.userMessageExtra }
            : {}),
          checkpointId,
        };
        await checkpointStore.save(record);
        try {
          const continuation = await continuationStore.suspend({
            ...suspension,
            checkpointId,
          });
          return Object.freeze({ continuation, checkpoint: record });
        } catch (error) {
          await checkpointStore.clear(sessionId);
          throw error;
        }
      }

      const existing = await checkpointStore.peek(suspension.sessionKey);
      const linkedCheckpointId =
        suspension.checkpointId
        ?? existing?.checkpointId
        ?? (existing ? existing.sessionId : undefined);
      const continuation = await continuationStore.suspend({
        ...suspension,
        ...(linkedCheckpointId !== undefined ? { checkpointId: linkedCheckpointId } : {}),
      });
      return Object.freeze({
        continuation,
        ...(existing ? { checkpoint: existing } : {}),
      });
    },

    async peekCheckpointForContinuation(
      continuation: Pick<TurnContinuation, 'sessionKey' | 'checkpointId'>,
    ): Promise<TurnCheckpointRecord | undefined> {
      const record = await checkpointStore.peek(continuation.sessionKey);
      if (!record) return undefined;
      if (continuation.checkpointId && !checkpointMatchesContinuation(record, continuation)) {
        return undefined;
      }
      return record;
    },

    async resolveAndConsumeCheckpoint(
      promptId: string,
      resolution: ResolveTurnContinuationInput,
    ): Promise<BridgeResolveResult> {
      const result = await continuationStore.resolve(promptId, resolution);
      if (!result.ok) {
        return result;
      }
      if (!result.continuation.checkpointId) {
        return Object.freeze({ ok: true as const, continuation: result.continuation });
      }
      const peeked = await checkpointStore.peek(result.continuation.sessionKey);
      if (!peeked || !checkpointMatchesContinuation(peeked, result.continuation)) {
        return Object.freeze({ ok: true as const, continuation: result.continuation });
      }
      const consumed = await checkpointStore.consume(result.continuation.sessionKey);
      return Object.freeze({
        ok: true as const,
        continuation: result.continuation,
        ...(consumed ? { checkpoint: consumed } : {}),
      });
    },

    async cancelAndClearCheckpoint(
      promptId: string,
      reason?: string,
      now?: number,
      auth?: CancelContinuationAuth,
    ): Promise<CancelContinuationResult> {
      const result = await continuationStore.cancel(promptId, reason, now, auth);
      if (result.ok && result.continuation.checkpointId) {
        const peeked = await checkpointStore.peek(result.continuation.sessionKey);
        if (peeked && checkpointMatchesContinuation(peeked, result.continuation)) {
          await checkpointStore.clear(result.continuation.sessionKey);
        }
      }
      return result;
    },
  });
}
