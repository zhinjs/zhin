/**
 * Blocked chat users: whom the bot ignores, and where. A block names a platform identity at one
 * scope of the four-level chain (global → adapter → endpoint → conversation) and covers every
 * scope under it; a global block also covers the person's identities on other platforms.
 *
 * The IM Runtime asks {@link ChatBlockStore.covers} for every human message before anything else
 * handles it, so a blocked user reaches neither commands, plugins nor the AI. Someone holding the
 * `owner` role where they speak is never treated as blocked: a stale entry cannot lock an owner out.
 */
import { createHash } from 'node:crypto';
import { assertInstanceTable } from '@zhin.js/database';
import {
  chatRoleEntryAppliesTo, chatRoleIncludes, chatRoleMessageContext, chatScopeChain, chatScopeCovers,
  isChatIdentity, normalizeChatRoleScope, type ChatIdentity, type ChatRole,
} from '@zhin.js/core';
import type { ConversationRef } from '@zhin.js/im';
import type { DatabaseHost, DatabaseHostModel, FeatureConfigLevel, RuntimeSnapshot } from '@zhin.js/kernel';
import type { InstanceChatRoleService } from './chat-roles.js';

export const CHAT_BLOCK_TABLE = 'chat_blocks';
const FIELDS = ['id', 'level', 'scope_key', 'adapter', 'user_id', 'blocked_by', 'blocked_at'];
const RELATIONAL = ['sqlite', 'mysql', 'pg'];

export interface ChatBlockEntry extends ChatIdentity {
  readonly level: FeatureConfigLevel;
  /** `''` (global), `<alias>`, `<alias>/<endpointId>` or a conversation key. */
  readonly key: string;
  /** Audit id of whoever blocked them. */
  readonly blockedBy?: string;
  readonly blockedAt: number;
}

export type ChatBlockTarget = Readonly<{ level: FeatureConfigLevel; key: string }> & ChatIdentity;

/** Blocks must survive a restart: without a relational project database nothing is saved. */
export class ChatBlockStorageUnavailableError extends Error {
  readonly code = 'chat-blocks-unpersisted';
  constructor() {
    super('拉黑需要关系型项目数据库（sqlite / mysql / pg）才能保存；当前数据库不支持，未保存。');
    this.name = 'ChatBlockStorageUnavailableError';
  }
}

const rowId = (key: string, identity: ChatIdentity) =>
  createHash('sha256').update(JSON.stringify([key, identity.adapter, identity.userId])).digest('hex');

export function defineChatBlockTable(database: DatabaseHost): void {
  assertInstanceTable(CHAT_BLOCK_TABLE);
  if (!RELATIONAL.includes(database.dialect)) return;
  database.define(CHAT_BLOCK_TABLE, {
    // sha256(scope_key, adapter, user_id); the scope key alone determines the level.
    id: { type: 'text', length: 64, primary: true, nullable: false },
    level: { type: 'text', nullable: false },
    scope_key: { type: 'text', nullable: false },
    adapter: { type: 'text', nullable: false },
    user_id: { type: 'text', nullable: false },
    blocked_by: { type: 'text', nullable: true },
    blocked_at: { type: 'bigint', nullable: false },
  });
}

export interface ChatBlockStoreOptions {
  readonly roles: InstanceChatRoleService;
  /** Absent: an explicit in-memory store (tests). */
  readonly database?: DatabaseHost;
  readonly now?: () => number;
}

/** Stored blocks, held in memory and written through to `chat_blocks`. */
export class ChatBlockStore {
  readonly #options: ChatBlockStoreOptions;
  readonly #entries = new Map<string, ChatBlockEntry>();
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: ChatBlockStoreOptions) { this.#options = options; }

  #model(): DatabaseHostModel | undefined {
    const database = this.#options.database;
    if (!database) return undefined;
    const model = database.started && RELATIONAL.includes(database.dialect) ? database.models.get(CHAT_BLOCK_TABLE) : undefined;
    if (!model) throw new ChatBlockStorageUnavailableError();
    return model;
  }

  #run<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(work);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  /** Reads the stored blocks; on a non-relational database there are none. */
  load(): Promise<void> {
    return this.#run(async () => {
      let model: DatabaseHostModel | undefined;
      try { model = this.#model(); } catch { return; }
      if (!model) return;
      const rows = await model.select(...FIELDS);
      this.#entries.clear();
      for (const row of rows) {
        try {
          const level = String(row.level) as FeatureConfigLevel;
          const key = normalizeChatRoleScope(level, String(row.scope_key));
          const identity = { adapter: String(row.adapter), userId: String(row.user_id) };
          if (!isChatIdentity(identity) || !chatRoleEntryAppliesTo({ key }, identity)) continue;
          this.#entries.set(rowId(key, identity), Object.freeze({ ...identity, level, key, blockedAt: Number(row.blocked_at),
            ...(typeof row.blocked_by === 'string' && row.blocked_by ? { blockedBy: row.blocked_by } : {}) }));
        } catch { /* a malformed row blocks nobody */ }
      }
    });
  }

  /** Every block, newest first. */
  list(): readonly ChatBlockEntry[] {
    return [...this.#entries.values()].sort((left, right) => right.blockedAt - left.blockedAt);
  }

  /** The person's identities (a global block covers all of them). */
  #identitiesOf(identity: ChatIdentity): readonly ChatIdentity[] {
    const identities = this.#options.roles.store.principalOf(identity)?.identities ?? [];
    return [identity, ...identities.filter(other => other.adapter !== identity.adapter || other.userId !== identity.userId)];
  }

  /** The blocks that cover `identity` at `scope` (its own and inherited from above), widest first. */
  entriesFor(identity: ChatIdentity, scope: string): readonly ChatBlockEntry[] {
    if (this.#entries.size === 0) return [];
    return chatScopeChain(scope).flatMap(key => {
      const identities = key === '' ? this.#identitiesOf(identity) : [identity];
      return identities.flatMap(candidate => this.#entries.get(rowId(key, candidate)) ?? []);
    });
  }

  /** Whether the bot ignores `identity` at `scope`; an `owner` there never is. */
  covers(identity: ChatIdentity, scope: string): boolean {
    return this.entriesFor(identity, scope).length > 0 && !this.#options.roles.hasRole(identity, scope, 'owner');
  }

  /** `ImRuntime` `blockedSender` option. */
  readonly blockedSender = (conversation: ConversationRef, sender: Readonly<{ id: string }>, snapshot: RuntimeSnapshot): boolean => {
    if (this.#entries.size === 0) return false;
    const subject = chatRoleMessageContext(snapshot, { conversation, sender });
    return subject !== undefined && this.covers(subject.identity, subject.context.conversationKey);
  };

  block(input: ChatBlockTarget & Readonly<{ blockedBy?: string }>): Promise<'saved' | 'unchanged'> {
    return this.#run(async () => {
      const key = normalizeChatRoleScope(input.level, input.key);
      const identity = { adapter: input.adapter, userId: input.userId };
      if (!isChatIdentity(identity) || !chatRoleEntryAppliesTo({ key }, identity)) throw new TypeError('invalid chat block');
      const model = this.#model();
      const id = rowId(key, identity);
      if (this.#entries.has(id)) return 'unchanged';
      const entry: ChatBlockEntry = Object.freeze({ ...identity, level: input.level, key, blockedAt: (this.#options.now ?? Date.now)(),
        ...(input.blockedBy ? { blockedBy: input.blockedBy.slice(0, 256) } : {}) });
      await model?.insert({ id, level: entry.level, scope_key: key, adapter: identity.adapter, user_id: identity.userId,
        blocked_by: entry.blockedBy ?? null, blocked_at: entry.blockedAt });
      this.#entries.set(id, entry);
      return 'saved';
    });
  }

  unblock(input: ChatBlockTarget): Promise<'saved' | 'unchanged'> {
    return this.#run(async () => {
      const id = rowId(normalizeChatRoleScope(input.level, input.key), input);
      const model = this.#model();
      if (!this.#entries.has(id)) return 'unchanged';
      await model?.delete().where({ id });
      this.#entries.delete(id);
      return 'saved';
    });
  }
}

/** The roles `identity` holds at any scope a block at `scope` would touch (above, at or below it). */
export function grantsTouchedByBlock(roles: InstanceChatRoleService, identity: ChatIdentity, scope: string) {
  // A global block covers the person's identities on every adapter, so their roles there count too.
  const principal = scope === '' ? roles.store.principalOf(identity)?.id : undefined;
  return (principal ? roles.store.grantsOf(principal) : roles.heldBy(identity))
    .filter(entry => chatScopeCovers(entry.key, scope) || chatScopeCovers(scope, entry.key));
}

/** The highest of {@link grantsTouchedByBlock}. */
export function roleTouchedByBlock(roles: InstanceChatRoleService, identity: ChatIdentity, scope: string): ChatRole | undefined {
  const held = grantsTouchedByBlock(roles, identity, scope);
  return (['owner', 'admin', 'trusted'] as const).find(role => held.some(entry => chatRoleIncludes(entry.role, role)));
}

