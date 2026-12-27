import { definePluginStore, type Token } from 'zhin.js';
import { JoinRequestStore } from './join-request.js';
import type { GroupSuiteMemoryDb } from './memory-store.js';

export interface PendingStatsIncrement {
  user_id: string;
  user_name: string;
  group_id: string;
  date: string;
  count: number;
  recorded: number;
  flushed: number;
}

export interface TeachRulesEntry {
  readonly rows: readonly Record<string, unknown>[];
  readonly loadedAt: number;
}

/** All mutable state owned by one group-suite plugin instance. */
export interface GroupSuiteRuntime {
  readonly db: GroupSuiteMemoryDb;
  readonly keywords: Map<string, Map<string, string>>;
  readonly teachCooldowns: Map<string, number>;
  /**
   * Teach rules per conversation, so the auto-reply on every message reads memory instead of the
   * table. Cleared on every write through this plugin; the TTL bounds edits made elsewhere.
   */
  readonly teachRules: Map<string, TeachRulesEntry>;
  /** Bumped on every teach write, so a load that raced a write does not repopulate the cache. */
  teachRulesGeneration: number;
  readonly statsBuffer: Map<string, PendingStatsIncrement>;
  /** Serialized finite batches shared by admitted queries and scheduler calls. */
  statsFlush?: Promise<void>;
  readonly checkinChains: Map<string, Promise<unknown>>;
  readonly joinRequests: JoinRequestStore;
  /** Per-group + event-kind last broadcast timestamp (ms) for member join/leave throttling. */
  readonly memberNoticeLastSent: Map<string, number>;
}

export const groupSuiteRuntimeStore = definePluginStore<GroupSuiteRuntime>(
  'zhin.group-suite.runtime',
  'Owner-scoped Group Suite database and ephemeral state',
);
export const groupSuiteRuntimeToken = groupSuiteRuntimeStore;

export function createGroupSuiteRuntime(db: GroupSuiteMemoryDb): GroupSuiteRuntime {
  return {
    db,
    keywords: new Map(),
    teachCooldowns: new Map(),
    teachRules: new Map(),
    teachRulesGeneration: 0,
    statsBuffer: new Map(),
    checkinChains: new Map(),
    joinRequests: new JoinRequestStore(),
    memberNoticeLastSent: new Map(),
  };
}

export function resolveGroupSuiteRuntime(context: {
  readonly owner?: unknown;
  use<T>(token: Token<T>): T;
}): GroupSuiteRuntime {
  return groupSuiteRuntimeStore.use(context);
}
