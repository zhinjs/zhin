/**
 * ContextRepository — epoch-only LLM context load/save (ADR 0009 D4 / Grill #15).
 */

import { createUserMessage, type AgentMessage, type UserMessage } from '../llm/types/agent-message.js';

import { createContext, type Context } from '../llm/types/context.js';

import { agentMessageRowToLlm, serializeAgentMessage, type AgentMessageRow, type AgentSummaryRecord } from './agent-db-models.js';
import type { AgentMessageExtra } from './user-message-presentation.js';

import { findKeepRecentStartIndex } from '../compaction/agent-message-tokens.js';
import {
  MemoryAgentSessionStore,
  type AgentSessionRepository,
} from './agent-session-store.js';
import { branchSummaryAsUserMessage } from './branch-summarization.js';
import {
  buildActivePathRows,
  listUserBranchPoints,
  sortRowsChronologically,
  type SessionBranchPoint,
} from './session-tree.js';
import { assignRowAliasMetadata, payloadAliasIdentity, RowAliasAssigner } from './message-alias.js';
import { SessionWriteLock } from './session-write-lock.js';
import {
  DeferredToolSnapshotCache,
  EMPTY_DEFERRED_TOOL_SNAPSHOT,
  type DeferredToolSessionSnapshot,
} from './deferred-tool-session.js';
import { persistenceFailure } from './persistence-error.js';

export interface ContextRepositoryConfig {
  /** Max messages loaded per session epoch (tail). */
  tailMessageLimit?: number;
}

export interface SaveSummaryOptions {
  anchorMessageId?: number;
  branchAnchorMessageId?: number;
}

export interface AppendMessagesOptions {
  /** 与 `messages` 同下标；仅承载引用等展示上下文。 */
  messageExtras?: (AgentMessageExtra | undefined)[];
}

export interface SessionBranchJumpResult {
  ok: boolean;
  message: string;
  /** Structured presentation facts; custom repositories may retain their own message. */
  code?: 'not_found' | 'switched' | 'failed';
  preview?: string;
}

export interface ContextRepository {
  loadContext(sessionId: string): Promise<Context>;
  loadMessageRows(sessionId: string): Promise<AgentMessageRow[]>;
  appendMessages(
    sessionId: string,
    messages: AgentMessage[],
    options?: AppendMessagesOptions,
  ): Promise<void>;
  archiveSession(sessionKey: string): Promise<boolean>;
  saveSummary(
    sessionId: string,
    summary: string,
    anchorOrOptions?: number | SaveSummaryOptions,
  ): Promise<void>;
  /** Save only a proven prefix from loadContext, under the session write lock.
   * Returns false for unpersisted/stale input. Custom repositories may omit it;
   * compaction then affects only the current projection, never a guessed checkpoint.
   */
  saveCompactionSummary?(
    sessionId: string,
    summary: string,
    compactedMessages: readonly AgentMessage[],
    signal?: AbortSignal,
  ): Promise<boolean>;
  hasBranchSummary(sessionId: string, branchAnchorMessageId: number): Promise<boolean>;
  /** Last row id of messages that would be summarized (for compaction anchor). */
  resolveCompactionAnchorId(
    sessionId: string,
    keepRecentTokens: number,
    minKeepCount?: number,
  ): Promise<number | undefined>;
  listBranchPoints(sessionId: string): Promise<SessionBranchPoint[]>;
  setActiveLeaf(sessionId: string, messageId: number): Promise<boolean>;
  jumpToBranchIndex(sessionId: string, index: number): Promise<SessionBranchJumpResult>;
  /** Drops what is held in memory for a session whose stored rows were deleted from outside. */
  forgetSession?(sessionId: string): void;
  getDeferredToolSnapshot(sessionId: string): Promise<DeferredToolSessionSnapshot>;
  setDeferredToolSnapshot(sessionId: string, snapshot: DeferredToolSessionSnapshot): Promise<void>;
}

type SqlInsertResult = {
  lastID?: number;
  insertId?: number | string;
  changes?: number;
};

type MessageDbModel = {
  select(...fields: string[]): {
    where(condition: Record<string, unknown>): MessageWhereResult;
  };
  create(data: Record<string, unknown>): Promise<unknown>;
  insert?(data: Record<string, unknown>): Promise<SqlInsertResult>;
};

/** Insert exactly once; dialects without an insert id are reconciled by the caller's tail query. */
async function insertAgentMessageRow(
  model: MessageDbModel,
  row: AgentMessageRow,
): Promise<number | undefined> {
  const payload = row as unknown as Record<string, unknown>;
  if (typeof model.insert === 'function') {
    const result = await model.insert(payload);
    const insertedId = Number(result?.lastID ?? result?.insertId);
    return Number.isSafeInteger(insertedId) && insertedId > 0 ? insertedId : undefined;
  }
  const created = await model.create(payload);
  const id = (created as { id?: number })?.id;
  return id != null && id > 0 ? id : undefined;
}

type SummaryDbModel = {
  select(...fields: string[]): {
    where(condition: Record<string, unknown>): SummaryWhereResult;
  };
  create(data: Record<string, unknown>): Promise<unknown>;
};

type MessageWhereResult =
  | PromiseLike<AgentMessageRow[]>
  | {
      orderBy(field: string, dir: 'ASC' | 'DESC'): {
        limit(n: number): PromiseLike<AgentMessageRow[]>;
      };
      limit?(n: number): PromiseLike<AgentMessageRow[]>;
    };

type SummaryWhereResult =
  | PromiseLike<AgentSummaryRecord[]>
  | {
      orderBy(field: string, dir: 'ASC' | 'DESC'): {
        limit(n: number): PromiseLike<AgentSummaryRecord[]>;
      };
      limit?(n: number): PromiseLike<AgentSummaryRecord[]>;
    };

function hasLimit<T>(result: unknown): result is { limit(n: number): PromiseLike<T[]> } {
  return result != null && typeof result === 'object' && 'limit' in result && typeof (result as { limit?: unknown }).limit === 'function';
}

function isMessageQueryChain(result: MessageWhereResult): result is {
  orderBy(field: string, dir: 'ASC' | 'DESC'): {
    limit(n: number): PromiseLike<AgentMessageRow[]>;
  };
} {
  return (
    result != null &&
    typeof result === 'object' &&
    'orderBy' in result &&
    typeof (result as { orderBy?: unknown }).orderBy === 'function'
  );
}

function isSummaryQueryChain(result: SummaryWhereResult): result is {
  orderBy(field: string, dir: 'ASC' | 'DESC'): {
    limit(n: number): PromiseLike<AgentSummaryRecord[]>;
  };
} {
  return (
    result != null &&
    typeof result === 'object' &&
    'orderBy' in result &&
    typeof (result as { orderBy?: unknown }).orderBy === 'function'
  );
}

const SUMMARY_PREFIX = '[Previous conversation summary]\n';

function filterRowsAfterAnchor(
  rows: AgentMessageRow[],
  anchorMessageId?: number,
): AgentMessageRow[] {
  if (anchorMessageId == null || anchorMessageId <= 0) return rows;
  return rows.filter(row => (row.id ?? 0) > anchorMessageId);
}

function summaryAsUserMessage(summary: string, createdAt: number): UserMessage {
  return createUserMessage(`${SUMMARY_PREFIX}${summary}`, undefined, createdAt);
}

function resolveSaveSummaryOptions(
  anchorOrOptions?: number | SaveSummaryOptions,
): SaveSummaryOptions {
  if (typeof anchorOrOptions === 'number') {
    return { anchorMessageId: anchorOrOptions };
  }
  return anchorOrOptions ?? {};
}

/** Repository-owned provenance; no row IDs leak into provider messages. */
class CompactionCheckpoints {
  private readonly sources = new WeakMap<AgentMessage, {
    snapshot: { sessionId: string; revision: string; anchors: (number | undefined)[] };
    index: number;
  }>();

  register(sessionId: string, revision: string, messages: AgentMessage[], anchors: (number | undefined)[]): void {
    const snapshot = { sessionId, revision, anchors };
    messages.forEach((message, index) => this.sources.set(message, { snapshot, index }));
  }

  resolve(sessionId: string, revision: string, prefix: readonly AgentMessage[]): number | undefined {
    const first = prefix[0] && this.sources.get(prefix[0]);
    if (!first || first.snapshot.sessionId !== sessionId || first.snapshot.revision !== revision) return undefined;
    for (let index = 0; index < prefix.length; index += 1) {
      const source = this.sources.get(prefix[index]!);
      if (source?.snapshot !== first.snapshot || source.index !== index) return undefined;
    }
    const anchor = first.snapshot.anchors[prefix.length - 1];
    // A branch summary follows its raw anchor. Cutting between them would drop
    // the retained summary on reload; an unpersisted turn cannot be an anchor.
    if (anchor == null || anchor <= 0 || first.snapshot.anchors[prefix.length] === anchor) return undefined;
    return anchor;
  }
}

function summaryRevisionKeys(summaries: AgentSummaryRecord[]): unknown[] {
  return summaries.map(row => [row.id, row.anchor_message_id, row.branch_anchor_message_id]);
}

function contextRevisionOf(pathIds: readonly (number | undefined)[], summaryKeys: readonly unknown[]): string {
  // Both stores append immutable rows. IDs identify revisions even when timestamps collide.
  return JSON.stringify([pathIds, summaryKeys]);
}

function contextRevision(path: AgentMessageRow[], summaries: AgentSummaryRecord[]): string {
  return contextRevisionOf(path.map(row => row.id), summaryRevisionKeys(summaries));
}

const MAX_HOT_CONTEXT_SESSIONS = 64;

/** Newest rows a session read considers; older rows fall out of the tree and alias numbering. */
const SESSION_ROW_READ_LIMIT = 10_000;
const HOT_CONTEXT_ROW_MARGIN = 100;

function isRowId(id: number | undefined): id is number {
  return typeof id === 'number';
}

/**
 * A row whose alias identity a cold load counts only while it sits in the tail (older rows are
 * reduced to identities for user/assistant roles only). The hot context cannot follow that, so it
 * is not extended past such a row.
 */
function hasTailOnlyAliasIdentity(row: AgentMessageRow): boolean {
  if (row.role === 'user' || row.role === 'assistant') return false;
  return Object.keys(payloadAliasIdentity(row.payload)).length > 0;
}
/** Ids per `$in` page when a context load reads rows by id (well under SQLite's variable limit). */
const ROWS_BY_ID_PAGE = 200;

interface CachedSessionTail {
  readonly latestRowId: number | undefined;
  readonly activeLeafId: number | null | undefined;
  readonly summarySig: string;
  readonly revision: string;
  readonly messages: readonly AgentMessage[];
  readonly anchors: readonly (number | undefined)[];
  /**
   * What `appendMessages` needs to extend this entry in place instead of dropping it, so the next
   * turn's `loadContext` stays a cache hit. Absent when the path has rows without ids.
   */
  readonly extension?: {
    readonly pathIds: readonly number[];
    readonly tailIds: readonly number[];
    readonly summaryAnchorId: number | undefined;
    readonly summaryKeys: readonly unknown[];
    /** Owned by this entry alone; extending copies it, so an older entry never sees later rows. */
    readonly aliases: RowAliasAssigner;
    /** Session rows a cold load would read; extension stops before the read limit truncates it. */
    readonly sessionRows: number;
  };
}

export class DatabaseContextRepository implements ContextRepository {
  private readonly messageModel: MessageDbModel;
  private readonly summaryModel: SummaryDbModel;
  private readonly sessionStore: AgentSessionRepository;
  private readonly writeLock = new SessionWriteLock();
  private readonly checkpoints = new CompactionCheckpoints();
  private readonly config: Required<Pick<ContextRepositoryConfig, 'tailMessageLimit'>>;
  private readonly deferredToolSnapshots = new DeferredToolSnapshotCache();
  private readonly hotContextCache = new Map<string, CachedSessionTail>();

  constructor(
    messageModel: MessageDbModel,
    summaryModel: SummaryDbModel,
    sessionStore: AgentSessionRepository,
    config: ContextRepositoryConfig = {},
  ) {
    this.messageModel = messageModel;
    this.summaryModel = summaryModel;
    this.sessionStore = sessionStore;
    this.config = {
      tailMessageLimit: config.tailMessageLimit ?? 100,
    };
  }

  async loadMessageRows(sessionId: string): Promise<AgentMessageRow[]> {
    return this.loadAllMessageRows(sessionId);
  }

  async loadContext(sessionId: string): Promise<Context> {
    const summaryRows = await this.loadAllSummaryRows(sessionId);
    const session = await this.sessionStore.getBySessionId(sessionId);
    const summaryKeys = summaryRevisionKeys(summaryRows);
    const summarySig = JSON.stringify(summaryKeys);
    const cached = this.hotContextCache.get(sessionId);
    if (cached && cached.summarySig === summarySig && cached.activeLeafId === session?.active_leaf_message_id) {
      const latest = await this.probeLatestMessageRowId(sessionId);
      // An append may have replaced or dropped the entry while the probe ran; never reinstate it.
      if (latest.supported && latest.latestRowId === cached.latestRowId && this.hotContextCache.get(sessionId) === cached) {
        this.hotContextCache.delete(sessionId);
        this.hotContextCache.set(sessionId, cached);
        const clonedMessages = structuredClone(cached.messages) as AgentMessage[];
        this.checkpoints.register(sessionId, cached.revision, clonedMessages, [...cached.anchors]);
        return createContext('', clonedMessages);
      }
    }

    const summary = summaryRows.filter(row => row.branch_anchor_message_id == null).at(-1);
    const { allRows, pathRows, tail } = await this.loadContextRows(
      sessionId,
      session?.active_leaf_message_id,
      summary?.anchor_message_id ?? undefined,
    );
    const branchSummaries = new Map(summaryRows
      .filter(row => row.branch_anchor_message_id != null)
      .map(row => [row.branch_anchor_message_id!, row]));

    const messages: AgentMessage[] = [];
    const anchors: (number | undefined)[] = [];
    if (summary) {
      messages.push(summaryAsUserMessage(summary.summary, summary.created_at));
      anchors.push(summary.anchor_message_id ?? undefined);
    }
    const aliasAssigner = new RowAliasAssigner();
    const aliases = assignRowAliasMetadata(pathRows, aliasAssigner);
    for (const row of tail) {
      const parsed = agentMessageRowToLlm(row);
      if (parsed) {
        const metadata = aliases.get(row);
        messages.push(metadata && (parsed.role === 'user' || parsed.role === 'assistant') ? { ...parsed, ...metadata } : parsed);
        anchors.push(row.id);
      }
      if (row.id != null) {
        const branchSummary = branchSummaries.get(row.id);
        if (branchSummary) {
          messages.push(branchSummaryAsUserMessage(branchSummary.summary, branchSummary.created_at));
          anchors.push(row.id);
        }
      }
    }
    const revision = contextRevision(pathRows, summaryRows);
    let latestRowId: number | undefined;
    for (const row of allRows) {
      if (row.id !== undefined && (latestRowId === undefined || row.id > latestRowId)) {
        latestRowId = row.id;
      }
    }
    const pathIds = pathRows.map(row => row.id);
    const tailIds = tail.map(row => row.id);
    const extendable = pathIds.every(isRowId) && tailIds.every(isRowId)
      && allRows.length < SESSION_ROW_READ_LIMIT && !tail.some(hasTailOnlyAliasIdentity);
    this.rememberHotContext(sessionId, {
      latestRowId,
      activeLeafId: session?.active_leaf_message_id,
      summarySig,
      revision,
      messages: structuredClone(messages),
      anchors: [...anchors],
      ...(extendable
        ? {
            extension: {
              pathIds: pathIds as number[],
              tailIds: tailIds as number[],
              summaryAnchorId: summary?.anchor_message_id ?? undefined,
              summaryKeys,
              aliases: aliasAssigner,
              sessionRows: allRows.length,
            },
          }
        : {}),
    });
    this.checkpoints.register(sessionId, revision, messages, anchors);
    return createContext('', messages);
  }

  forgetSession(sessionId: string): void {
    this.hotContextCache.delete(sessionId);
  }

  private rememberHotContext(sessionId: string, entry: CachedSessionTail): void {
    this.hotContextCache.delete(sessionId);
    this.hotContextCache.set(sessionId, entry);
    while (this.hotContextCache.size > MAX_HOT_CONTEXT_SESSIONS) {
      const oldest = this.hotContextCache.keys().next().value;
      if (oldest === undefined) break;
      this.hotContextCache.delete(oldest);
    }
  }

  /**
   * Carry the hot context across an append (the end of every turn). Without this every append
   * dropped the entry and the next turn's `loadContext` re-read the session tree and tail rows.
   * Appended rows hang off the previous leaf, so the new active path is the cached path plus
   * these rows; the result matches what a fresh `loadContext` would build, and anything that does
   * not fit that shape drops the entry instead.
   */
  private extendHotContext(sessionId: string, parentId: number | null, rows: readonly AgentMessageRow[], leafId: number): void {
    const cached = this.hotContextCache.get(sessionId);
    this.hotContextCache.delete(sessionId);
    const extension = cached?.extension;
    if (!cached || !extension || (extension.pathIds.at(-1) ?? null) !== parentId) return;
    if (!rows.every(row => isRowId(row.id)) || rows.some(hasTailOnlyAliasIdentity)) return;
    const sessionRows = extension.sessionRows + rows.length;
    // Margin for rows this entry cannot see (another writer's, or one left by a failed append).
    if (sessionRows >= SESSION_ROW_READ_LIMIT - HOT_CONTEXT_ROW_MARGIN) return;
    try {
      const aliases = extension.aliases.clone();
      const messages = [...cached.messages];
      const anchors = [...cached.anchors];
      const pathIds = [...extension.pathIds];
      let tailIds = [...extension.tailIds];
      let latestRowId = cached.latestRowId;
      for (const row of rows) {
        const id = row.id as number;
        pathIds.push(id);
        latestRowId = latestRowId === undefined || id > latestRowId ? id : latestRowId;
        const metadata = aliases.assign(row.payload);
        if (extension.summaryAnchorId && id <= extension.summaryAnchorId) continue;
        tailIds.push(id);
        const parsed = agentMessageRowToLlm(row);
        if (!parsed) continue;
        messages.push(structuredClone(
          metadata && (parsed.role === 'user' || parsed.role === 'assistant') ? { ...parsed, ...metadata } : parsed,
        ));
        anchors.push(id);
      }
      const limit = this.config.tailMessageLimit;
      if (tailIds.length > limit) {
        // Same expression as the cold tail (`loadContextRows`), whatever the configured limit.
        const kept = tailIds.slice(-limit);
        const keptIds = new Set(kept);
        const dropped = new Set(tailIds.filter(id => !keptIds.has(id)));
        tailIds = kept;
        for (let index = anchors.length - 1; index >= 0; index -= 1) {
          const anchor = anchors[index];
          if (anchor !== undefined && dropped.has(anchor)) {
            anchors.splice(index, 1);
            messages.splice(index, 1);
          }
        }
      }
      this.rememberHotContext(sessionId, {
        latestRowId,
        activeLeafId: leafId,
        summarySig: cached.summarySig,
        revision: contextRevisionOf(pathIds, extension.summaryKeys),
        messages,
        anchors,
        extension: { ...extension, pathIds, tailIds, aliases, sessionRows },
      });
    } catch {
      this.hotContextCache.delete(sessionId);
    }
  }

  private async probeLatestMessageRowId(sessionId: string): Promise<{ supported: boolean; latestRowId: number | undefined }> {
    try {
      const probe = this.messageModel.select('id').where({ session_id: sessionId });
      if (isMessageQueryChain(probe)) {
        const rows = (await probe.orderBy('id', 'DESC').limit(1)) as Array<{ id?: number }>;
        return { supported: true, latestRowId: rows[0]?.id };
      }
      return { supported: false, latestRowId: undefined };
    } catch {
      return { supported: false, latestRowId: undefined };
    }
  }

  async appendMessages(
    sessionId: string,
    newMessages: AgentMessage[],
    options?: AppendMessagesOptions,
  ): Promise<void> {
    if (newMessages.length === 0) return;
    await this.writeLock.run(sessionId, async () => {
      try {
        await this.appendLocked(sessionId, newMessages, options);
      } catch (err) {
        // A partial append leaves rows the entry does not know about.
        this.hotContextCache.delete(sessionId);
        throw err;
      }
    });
  }

  private async appendLocked(sessionId: string, newMessages: AgentMessage[], options?: AppendMessagesOptions): Promise<void> {
    const session = await this.sessionStore.getBySessionId(sessionId);
    let parentId = session?.active_leaf_message_id ?? (await this.selectLatestSessionMessageId(sessionId));
    const previousLeafId = parentId;
    let lastId: number | undefined;
    const inserted: AgentMessageRow[] = [];
    let guessedId = false;

    for (let i = 0; i < newMessages.length; i += 1) {
      const message = newMessages[i]!;
      const row = serializeAgentMessage(message, options?.messageExtras?.[i]);
      row.session_id = sessionId;
      row.parent_id = parentId;
      let id = await insertAgentMessageRow(this.messageModel, row);
      // A guessed id (latest row of the session) may belong to another writer; do not cache it.
      if (id == null) {
        id = (await this.selectLatestSessionMessageId(sessionId)) ?? undefined;
        guessedId = true;
      }
      inserted.push({ ...row, id });
      if (id != null) {
        parentId = id;
        lastId = id;
      }
    }
    if (lastId != null) {
      await this.sessionStore.setActiveLeafMessageId(sessionId, lastId);
    } else {
      await this.sessionStore.touch(sessionId);
    }
    if (lastId != null && !guessedId) this.extendHotContext(sessionId, previousLeafId, inserted, lastId);
    else this.hotContextCache.delete(sessionId);
  }

  async archiveSession(sessionKey: string): Promise<boolean> {
    // The snapshot is keyed by the epoch id, which stops being reachable once archived.
    const active = await this.sessionStore.findActive(sessionKey);
    const archived = await this.sessionStore.archiveByKey(sessionKey);
    if (active) {
      this.deferredToolSnapshots.delete(active.session_id);
      this.hotContextCache.delete(active.session_id);
    }
    return archived;
  }

  async saveSummary(
    sessionId: string,
    summary: string,
    anchorOrOptions?: number | SaveSummaryOptions,
  ): Promise<void> {
    const text = summary.trim();
    if (!text) return;
    const opts = resolveSaveSummaryOptions(anchorOrOptions);
    await this.writeLock.run(sessionId, async () => {
      await this.insertSummary(sessionId, text, opts);
    });
  }

  async saveCompactionSummary(sessionId: string, summary: string, prefix: readonly AgentMessage[], signal?: AbortSignal): Promise<boolean> {
    return this.writeLock.run(sessionId, async () => {
      if (signal?.aborted || !summary.trim()) return false;
      const rows = await this.selectSessionTreeMetadata(sessionId);
      const summaries = await this.loadAllSummaryRows(sessionId);
      const session = await this.sessionStore.getBySessionId(sessionId);
      const path = buildActivePathRows(rows, session?.active_leaf_message_id);
      const anchor = this.checkpoints.resolve(sessionId, contextRevision(path, summaries), prefix);
      if (signal?.aborted) return false;
      if (anchor == null || !path.some(row => row.id === anchor)) {
        // What is held in memory may be what no longer matches the stored rows; read them again next time.
        this.hotContextCache.delete(sessionId);
        return false;
      }
      await this.insertSummary(sessionId, summary.trim(), { anchorMessageId: anchor });
      return true;
    });
  }

  private async insertSummary(sessionId: string, text: string, opts: SaveSummaryOptions): Promise<void> {
    await this.summaryModel.create({
      session_id: sessionId,
      summary: text,
      anchor_message_id: opts.anchorMessageId ?? null,
      branch_anchor_message_id: opts.branchAnchorMessageId ?? null,
      created_at: Date.now(),
    });
    this.hotContextCache.delete(sessionId);
  }

  async hasBranchSummary(sessionId: string, branchAnchorMessageId: number): Promise<boolean> {
    return this.existsBranchSummaryInSession(sessionId, branchAnchorMessageId);
  }

  async listBranchPoints(sessionId: string): Promise<SessionBranchPoint[]> {
    const allRows = await this.loadAllMessageRows(sessionId);
    const session = await this.sessionStore.getBySessionId(sessionId);
    return listUserBranchPoints(sortRowsChronologically(allRows), session?.active_leaf_message_id);
  }

  async setActiveLeaf(sessionId: string, messageId: number): Promise<boolean> {
    const exists = await this.existsMessageInSession(sessionId, messageId);
    if (!exists) return false;
    await this.writeLock.run(sessionId, async () => {
      await this.sessionStore.setActiveLeafMessageId(sessionId, messageId);
      this.hotContextCache.delete(sessionId);
    });
    return true;
  }

  async jumpToBranchIndex(sessionId: string, index: number): Promise<SessionBranchJumpResult> {
    const points = await this.listBranchPoints(sessionId);
    const point = points.find(p => p.index === index);
    if (!point) {
      return { ok: false, code: 'not_found', message: `未找到分支点 #${index}` };
    }
    const ok = await this.setActiveLeaf(sessionId, point.messageId);
    return ok
      ? { ok: true, code: 'switched', preview: point.preview, message: `已跳转到分支点 #${index}：${point.preview}` }
      : { ok: false, code: 'failed', message: '跳转失败' };
  }

  async resolveCompactionAnchorId(
    sessionId: string,
    keepRecentTokens: number,
    minKeepCount = 2,
  ): Promise<number | undefined> {
    const session = await this.sessionStore.getBySessionId(sessionId);
    const metaRows = buildActivePathRows(
      await this.selectSessionTreeMetadata(sessionId),
      session?.active_leaf_message_id,
    );
    if (metaRows.length <= minKeepCount) return undefined;
    const rows = buildActivePathRows(
      await this.loadAllMessageRows(sessionId),
      session?.active_leaf_message_id,
    );
    const messages: AgentMessage[] = [];
    for (const row of rows) {
      const parsed = agentMessageRowToLlm(row);
      if (parsed) messages.push(parsed);
    }
    const startIdx = findKeepRecentStartIndex(messages, keepRecentTokens, minKeepCount);
    if (startIdx === 0) return undefined;
    const anchorRow = rows[startIdx - 1];
    return anchorRow?.id;
  }

  async getDeferredToolSnapshot(sessionId: string): Promise<DeferredToolSessionSnapshot> {
    return this.deferredToolSnapshots.get(sessionId) ?? { ...EMPTY_DEFERRED_TOOL_SNAPSHOT };
  }

  async setDeferredToolSnapshot(sessionId: string, snapshot: DeferredToolSessionSnapshot): Promise<void> {
    this.deferredToolSnapshots.set(sessionId, snapshot);
  }

  private async selectLatestSessionMessageId(sessionId: string): Promise<number | null> {
    try {
      const probe = this.messageModel.select('id', 'timestamp').where({ session_id: sessionId });
      if (isMessageQueryChain(probe)) {
        const rows = (await probe.orderBy('id', 'DESC').limit(1)) as AgentMessageRow[];
        return rows[0]?.id ?? null;
      }
      const rows = [...((await Promise.resolve(probe as PromiseLike<AgentMessageRow[]>)) ?? [])];
      if (rows.length === 0) return null;
      rows.sort((a, b) => a.timestamp - b.timestamp || (a.id ?? 0) - (b.id ?? 0));
      return rows.at(-1)?.id ?? null;
    } catch (err) {
      throw persistenceFailure('agent_context.select_latest_message_id', err);
    }
  }

  private async existsMessageInSession(sessionId: string, messageId: number): Promise<boolean> {
    try {
      const probe = this.messageModel.select('id').where({ session_id: sessionId, id: messageId });
      if (hasLimit<AgentMessageRow>(probe)) {
        const rows = await probe.limit(1);
        return rows.some(r => r.id === messageId);
      }
      if (isMessageQueryChain(probe)) {
        const rows = (await probe.orderBy('id', 'ASC').limit(1)) as AgentMessageRow[];
        return rows.some(r => r.id === messageId);
      }
      const rows = (await Promise.resolve(probe as PromiseLike<AgentMessageRow[]>)) ?? [];
      return rows.some(r => r.id === messageId);
    } catch (err) {
      throw persistenceFailure('agent_context.exists_message', err);
    }
  }

  private async existsBranchSummaryInSession(sessionId: string, branchAnchorMessageId: number): Promise<boolean> {
    try {
      const probe = this.summaryModel
        .select('branch_anchor_message_id', 'summary')
        .where({ session_id: sessionId, branch_anchor_message_id: branchAnchorMessageId });
      if (hasLimit<AgentSummaryRecord>(probe)) {
        const rows = await probe.limit(10);
        return rows.some(r => r.branch_anchor_message_id === branchAnchorMessageId && typeof r.summary === 'string' && r.summary.trim().length > 0);
      }
      if (isSummaryQueryChain(probe)) {
        const rows = (await probe.orderBy('created_at', 'DESC').limit(10)) as AgentSummaryRecord[];
        return rows.some(r => r.branch_anchor_message_id === branchAnchorMessageId && typeof r.summary === 'string' && r.summary.trim().length > 0);
      }
      const rows = (await Promise.resolve(probe as PromiseLike<AgentSummaryRecord[]>)) ?? [];
      return rows.some(r => r.branch_anchor_message_id === branchAnchorMessageId && typeof r.summary === 'string' && r.summary.trim().length > 0);
    } catch (err) {
      throw persistenceFailure('agent_context.exists_branch_summary', err);
    }
  }

  /**
   * Rows a context load needs, without holding the whole session history in memory (#1250). The
   * active path comes from tree metadata (`id`, `parent_id`, `role`, `timestamp`); full payloads are
   * read only for the tail that becomes context. Alias numbering still spans the whole active path,
   * so the earlier user/assistant rows are read in small pages and reduced to their alias identity
   * (other roles carry no platform message id and are skipped). `allRows` / `pathRows` hold
   * metadata (plus that identity) for older rows and full rows for the tail.
   */
  private async loadContextRows(
    sessionId: string,
    activeLeafId: number | null | undefined,
    summaryAnchorId: number | undefined,
  ): Promise<{ allRows: AgentMessageRow[]; pathRows: AgentMessageRow[]; tail: AgentMessageRow[] }> {
    const tailOf = (rows: AgentMessageRow[]) => {
      const filtered = summaryAnchorId ? rows.filter(row => (row.id ?? 0) > summaryAnchorId) : rows;
      return filtered.length > this.config.tailMessageLimit ? filtered.slice(-this.config.tailMessageLimit) : filtered;
    };
    const treeRows = await this.selectSessionTreeMetadata(sessionId);
    const pathMeta = buildActivePathRows(treeRows, activeLeafId);
    if (pathMeta.some(row => typeof row.id !== 'number')) {
      // Models that do not return ids cannot be fetched by id; read everything as before.
      const allRows = await this.loadAllMessageRows(sessionId);
      const pathRows = buildActivePathRows(allRows, activeLeafId);
      return { allRows, pathRows, tail: tailOf(pathRows) };
    }
    const tailMeta = tailOf(pathMeta);
    const tailIds = new Set(tailMeta.map(row => row.id as number));
    const full = await this.selectMessageRowsByIds(sessionId, [...tailIds], []);
    const identityIds = pathMeta
      .filter(row => !tailIds.has(row.id as number) && (row.role === 'user' || row.role === 'assistant'))
      .map(row => row.id as number);
    const identities = await this.selectMessageRowsByIds(sessionId, identityIds, ['id', 'payload'], row => ({
      ...row,
      payload: payloadAliasIdentity(row.payload) as AgentMessageRow['payload'],
    }));
    const pathRows = pathMeta.map(row => full.get(row.id as number) ?? identities.get(row.id as number) ?? { ...row, payload: '' });
    const tail = tailMeta.flatMap(row => {
      const found = full.get(row.id as number);
      return found ? [found] : [];
    });
    return { allRows: treeRows, pathRows, tail };
  }

  /** Reads rows of this session by id in pages; `reduce` lets a caller keep less than the row. */
  private async selectMessageRowsByIds(
    sessionId: string,
    ids: readonly number[],
    fields: readonly string[],
    reduce: (row: AgentMessageRow) => AgentMessageRow = row => row,
  ): Promise<Map<number, AgentMessageRow>> {
    const out = new Map<number, AgentMessageRow>();
    try {
      for (let start = 0; start < ids.length; start += ROWS_BY_ID_PAGE) {
        const page = ids.slice(start, start + ROWS_BY_ID_PAGE);
        const probe = this.messageModel.select(...fields).where({ session_id: sessionId, id: { $in: page } });
        const rows = isMessageQueryChain(probe)
          ? await probe.orderBy('id', 'ASC').limit(page.length)
          : await Promise.resolve(probe as PromiseLike<AgentMessageRow[]>);
        for (const row of rows ?? []) {
          if (typeof row.id === 'number') out.set(row.id, reduce(row));
        }
      }
    } catch (err) {
      throw persistenceFailure('agent_context.load_messages', err);
    }
    return out;
  }

  private async selectSessionTreeMetadata(sessionId: string): Promise<AgentMessageRow[]> {
    try {
      const probe = this.messageModel
        .select('id', 'parent_id', 'role', 'timestamp')
        .where({ session_id: sessionId });
      if (isMessageQueryChain(probe)) {
        const rows = [...((await probe.orderBy('timestamp', 'DESC').limit(SESSION_ROW_READ_LIMIT)) as AgentMessageRow[])];
        rows.sort((a, b) => a.timestamp - b.timestamp || (a.id ?? 0) - (b.id ?? 0));
        return rows;
      }
      const rows = [...((await Promise.resolve(probe as PromiseLike<AgentMessageRow[]>)) ?? [])];
      rows.sort((a, b) => a.timestamp - b.timestamp || (a.id ?? 0) - (b.id ?? 0));
      return rows;
    } catch (err) {
      throw persistenceFailure('agent_context.select_tree_metadata', err);
    }
  }

  private async loadAllSummaryRows(sessionId: string): Promise<AgentSummaryRecord[]> {
    try {
      const probe = this.summaryModel.select().where({ session_id: sessionId });
      if (isSummaryQueryChain(probe)) {
        return ((await probe.orderBy('created_at', 'DESC').limit(500)) as AgentSummaryRecord[])
          .sort((a, b) => a.created_at - b.created_at || (a.id ?? 0) - (b.id ?? 0));
      }
      const rows = (await Promise.resolve(probe as PromiseLike<AgentSummaryRecord[]>)) ?? [];
      rows.sort((a, b) => a.created_at - b.created_at || (a.id ?? 0) - (b.id ?? 0));
      return rows;
    } catch (err) {
      throw persistenceFailure('agent_context.load_summaries', err);
    }
  }

  private async loadAllMessageRows(sessionId: string): Promise<AgentMessageRow[]> {
    try {
      const probe = this.messageModel.select().where({ session_id: sessionId });
      if (isMessageQueryChain(probe)) {
        const rows = [...((await probe.orderBy('timestamp', 'DESC').limit(SESSION_ROW_READ_LIMIT)) as AgentMessageRow[])];
        rows.sort((a, b) => a.timestamp - b.timestamp || (a.id ?? 0) - (b.id ?? 0));
        return rows;
      }
      const rows = [...((await Promise.resolve(probe as PromiseLike<AgentMessageRow[]>)) ?? [])];
      rows.sort((a, b) => a.timestamp - b.timestamp || (a.id ?? 0) - (b.id ?? 0));
      return rows;
    } catch (err) {
      throw persistenceFailure('agent_context.load_messages', err);
    }
  }
}

const MAX_MEMORY_CONTEXT_SESSIONS = 512;
/**
 * Rows kept per session in memory mode (`ai.sessions.useDatabase: false`). Oldest rows go first;
 * the active path is walked from its leaf, so it only loses ancestors far beyond any context tail.
 */
const MAX_MEMORY_ROWS_PER_SESSION = 2_000;

export class MemoryContextRepository implements ContextRepository {
  private readonly messages = new Map<string, AgentMessageRow[]>();
  private readonly summaries = new Map<string, AgentSummaryRecord[]>();
  private readonly sessionStore: AgentSessionRepository;
  private readonly writeLock = new SessionWriteLock();
  private readonly checkpoints = new CompactionCheckpoints();
  private readonly config: Required<Pick<ContextRepositoryConfig, 'tailMessageLimit'>>;
  private readonly deferredToolSnapshots = new DeferredToolSnapshotCache();

  private evictOldestSessionIfNeeded(): void {
    while (this.messages.size > MAX_MEMORY_CONTEXT_SESSIONS) {
      const oldest = this.messages.keys().next().value;
      if (oldest === undefined) break;
      this.messages.delete(oldest);
      this.summaries.delete(oldest);
    }
  }

  constructor(
    sessionStore: AgentSessionRepository,
    config: ContextRepositoryConfig = {},
  ) {
    this.sessionStore = sessionStore;
    this.config = {
      tailMessageLimit: config.tailMessageLimit ?? 100,
    };
  }

  async loadMessageRows(sessionId: string): Promise<AgentMessageRow[]> {
    const allRows = [...(this.messages.get(sessionId) ?? [])];
    allRows.sort((a, b) => a.timestamp - b.timestamp || (a.id ?? 0) - (b.id ?? 0));
    return allRows;
  }

  async loadContext(sessionId: string): Promise<Context> {
    const summaryList = [...(this.summaries.get(sessionId) ?? [])];
    const epochRows = summaryList.filter(r => r.branch_anchor_message_id == null);
    const latest = epochRows.sort((a, b) => a.created_at - b.created_at || (a.id ?? 0) - (b.id ?? 0)).at(-1);
    const allRows = await this.loadMessageRows(sessionId);
    const session = await this.sessionStore.getBySessionId(sessionId);
    const pathRows = buildActivePathRows(allRows, session?.active_leaf_message_id);
    const afterAnchor = filterRowsAfterAnchor(pathRows, latest?.anchor_message_id ?? undefined);
    const tail = afterAnchor.length > this.config.tailMessageLimit
      ? afterAnchor.slice(-this.config.tailMessageLimit)
      : afterAnchor;
    const pathIds = new Set(tail.map(r => r.id).filter((id): id is number => id != null));
    const branchMap = new Map<number, AgentSummaryRecord>();
    for (const row of summaryList) {
      const anchor = row.branch_anchor_message_id;
      if (anchor == null || !pathIds.has(anchor)) continue;
      branchMap.set(anchor, row);
    }

    const messages: AgentMessage[] = [];
    const anchors: (number | undefined)[] = [];
    if (latest) {
      messages.push(summaryAsUserMessage(latest.summary, latest.created_at));
      anchors.push(latest.anchor_message_id ?? undefined);
    }
    const aliases = assignRowAliasMetadata(pathRows);
    for (const row of tail) {
      const parsed = agentMessageRowToLlm(row);
      if (parsed) {
        const metadata = aliases.get(row);
        messages.push(metadata && (parsed.role === 'user' || parsed.role === 'assistant') ? { ...parsed, ...metadata } : parsed);
        anchors.push(row.id);
      }
      if (row.id != null) {
        const branchSummary = branchMap.get(row.id);
        if (branchSummary) {
          messages.push(branchSummaryAsUserMessage(branchSummary.summary, branchSummary.created_at));
          anchors.push(row.id);
        }
      }
    }
    this.checkpoints.register(sessionId, contextRevision(pathRows, summaryList), messages, anchors);
    return createContext('', messages);
  }

  async appendMessages(
    sessionId: string,
    newMessages: AgentMessage[],
    options?: AppendMessagesOptions,
  ): Promise<void> {
    if (newMessages.length === 0) return;
    await this.writeLock.run(sessionId, async () => {
      const list = this.messages.get(sessionId) ?? [];
      const session = await this.sessionStore.getBySessionId(sessionId);
      let parentId = session?.active_leaf_message_id ?? buildActivePathRows(list).at(-1)?.id ?? null;
      let seq = list.reduce((max, r) => Math.max(max, r.id ?? 0), 0);
      let lastId: number | undefined;

      for (let i = 0; i < newMessages.length; i += 1) {
        const message = newMessages[i]!;
        const row = serializeAgentMessage(message, options?.messageExtras?.[i]);
        row.session_id = sessionId;
        row.id = ++seq;
        row.parent_id = parentId;
        parentId = row.id;
        lastId = row.id;
        list.push(row);
      }
      if (list.length > MAX_MEMORY_ROWS_PER_SESSION) list.splice(0, list.length - MAX_MEMORY_ROWS_PER_SESSION);
      this.messages.delete(sessionId);
      this.messages.set(sessionId, list);
      this.evictOldestSessionIfNeeded();
      if (lastId != null) {
        await this.sessionStore.setActiveLeafMessageId(sessionId, lastId);
      }
      await this.sessionStore.touch(sessionId);
    });
  }

  async archiveSession(sessionKey: string): Promise<boolean> {
    // The snapshot is keyed by the epoch id, which stops being reachable once archived.
    const active = await this.sessionStore.findActive(sessionKey);
    const archived = await this.sessionStore.archiveByKey(sessionKey);
    if (active) this.deferredToolSnapshots.delete(active.session_id);
    return archived;
  }

  async saveSummary(
    sessionId: string,
    summary: string,
    anchorOrOptions?: number | SaveSummaryOptions,
  ): Promise<void> {
    const text = summary.trim();
    if (!text) return;
    const opts = resolveSaveSummaryOptions(anchorOrOptions);
    await this.writeLock.run(sessionId, async () => {
      this.insertSummary(sessionId, text, opts);
    });
  }

  async saveCompactionSummary(sessionId: string, summary: string, prefix: readonly AgentMessage[], signal?: AbortSignal): Promise<boolean> {
    return this.writeLock.run(sessionId, async () => {
      if (signal?.aborted || !summary.trim()) return false;
      const session = await this.sessionStore.getBySessionId(sessionId);
      const path = buildActivePathRows(this.messages.get(sessionId) ?? [], session?.active_leaf_message_id);
      const summaries = this.summaries.get(sessionId) ?? [];
      const anchor = this.checkpoints.resolve(sessionId, contextRevision(path, summaries), prefix);
      if (signal?.aborted || anchor == null || !path.some(row => row.id === anchor)) return false;
      this.insertSummary(sessionId, summary.trim(), { anchorMessageId: anchor });
      return true;
    });
  }

  private insertSummary(sessionId: string, text: string, opts: SaveSummaryOptions): void {
    const list = this.summaries.get(sessionId) ?? [];
    list.push({
      id: list.length + 1,
      session_id: sessionId,
      summary: text,
      anchor_message_id: opts.anchorMessageId ?? null,
      branch_anchor_message_id: opts.branchAnchorMessageId ?? null,
      created_at: Date.now(),
    });
    this.summaries.set(sessionId, list);
  }

  async hasBranchSummary(sessionId: string, branchAnchorMessageId: number): Promise<boolean> {
    const list = this.summaries.get(sessionId) ?? [];
    return list.some(
      r => r.branch_anchor_message_id === branchAnchorMessageId && r.summary.trim().length > 0,
    );
  }

  async listBranchPoints(sessionId: string): Promise<SessionBranchPoint[]> {
    const allRows = [...(this.messages.get(sessionId) ?? [])];
    allRows.sort((a, b) => a.timestamp - b.timestamp || (a.id ?? 0) - (b.id ?? 0));
    const session = await this.sessionStore.getBySessionId(sessionId);
    return listUserBranchPoints(sortRowsChronologically(allRows), session?.active_leaf_message_id);
  }

  async setActiveLeaf(sessionId: string, messageId: number): Promise<boolean> {
    const allRows = this.messages.get(sessionId) ?? [];
    if (!allRows.some(r => r.id === messageId)) return false;
    await this.writeLock.run(sessionId, async () => {
      await this.sessionStore.setActiveLeafMessageId(sessionId, messageId);
    });
    return true;
  }

  async jumpToBranchIndex(sessionId: string, index: number): Promise<SessionBranchJumpResult> {
    const points = await this.listBranchPoints(sessionId);
    const point = points.find(p => p.index === index);
    if (!point) {
      return { ok: false, code: 'not_found', message: `未找到分支点 #${index}` };
    }
    const ok = await this.setActiveLeaf(sessionId, point.messageId);
    return ok
      ? { ok: true, code: 'switched', preview: point.preview, message: `已跳转到分支点 #${index}：${point.preview}` }
      : { ok: false, code: 'failed', message: '跳转失败' };
  }

  async resolveCompactionAnchorId(
    sessionId: string,
    keepRecentTokens: number,
    minKeepCount = 2,
  ): Promise<number | undefined> {
    const session = await this.sessionStore.getBySessionId(sessionId);
    const rows = buildActivePathRows(
      [...(this.messages.get(sessionId) ?? [])].sort(
        (a, b) => a.timestamp - b.timestamp || (a.id ?? 0) - (b.id ?? 0),
      ),
      session?.active_leaf_message_id,
    );
    const messages: AgentMessage[] = [];
    for (const row of rows) {
      const parsed = agentMessageRowToLlm(row);
      if (parsed) messages.push(parsed);
    }
    const startIdx = findKeepRecentStartIndex(messages, keepRecentTokens, minKeepCount);
    if (startIdx === 0) return undefined;
    const anchorRow = rows[startIdx - 1];
    return anchorRow?.id;
  }

  async getDeferredToolSnapshot(sessionId: string): Promise<DeferredToolSessionSnapshot> {
    return this.deferredToolSnapshots.get(sessionId) ?? { ...EMPTY_DEFERRED_TOOL_SNAPSHOT };
  }

  async setDeferredToolSnapshot(sessionId: string, snapshot: DeferredToolSessionSnapshot): Promise<void> {
    this.deferredToolSnapshots.set(sessionId, snapshot);
  }
}

export function createMemoryContextRepository(
  config?: ContextRepositoryConfig,
): { repository: MemoryContextRepository; sessionStore: MemoryAgentSessionStore } {
  const sessionStore = new MemoryAgentSessionStore();
  return {
    sessionStore,
    repository: new MemoryContextRepository(sessionStore, config),
  };
}
