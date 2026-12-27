/**
 * Blocked chat users: the bot ignores a platform identity at one scope of the four-level chain
 * (ADR 0050 / 0055) and everything under it. Their messages are recorded but reach no command,
 * plugin or AI turn.
 */
import type { ConsoleFeatureLevel } from './feature.js';

export const CHAT_BLOCKS_RPC = Object.freeze({
  LIST: 'chat-blocks.list',
  ADD: 'chat-blocks.add',
  REMOVE: 'chat-blocks.remove',
} as const);

export type ConsoleChatBlocksRpcType = typeof CHAT_BLOCKS_RPC[keyof typeof CHAT_BLOCKS_RPC];

/** Every `chat-blocks.*` RPC needs `iam.manage`; adapter / endpoint bindings count for scopes under them. */
export const CHAT_BLOCKS_RPC_PERMISSIONS: Readonly<Record<ConsoleChatBlocksRpcType, 'iam.manage'>> = Object.freeze({
  [CHAT_BLOCKS_RPC.LIST]: 'iam.manage',
  [CHAT_BLOCKS_RPC.ADD]: 'iam.manage',
  [CHAT_BLOCKS_RPC.REMOVE]: 'iam.manage',
});

export function isConsoleChatBlocksRpcType(value: unknown): value is ConsoleChatBlocksRpcType {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CHAT_BLOCKS_RPC_PERMISSIONS, value);
}

export interface ConsoleChatBlockEntry {
  readonly level: ConsoleFeatureLevel;
  /** `''` (global), `<alias>`, `<alias>/<endpointId>` or a conversation key. */
  readonly key: string;
  readonly adapter: string;
  readonly userId: string;
  /** Last known display name of the identity. */
  readonly displayName?: string;
  /** Audit id of whoever blocked them (`user:<id>`, `chat:<adapter>:<userId>`, …). */
  readonly blockedBy?: string;
  readonly blockedAt: number;
}

/** `chat-blocks.list`: blocks at the scope and under it, newest first. */
export interface ConsoleChatBlocksListRequest {
  readonly level: ConsoleFeatureLevel;
  /** Omitted for `global`. */
  readonly key?: string;
}

export interface ConsoleChatBlocksListResult {
  readonly blocks: readonly ConsoleChatBlockEntry[];
}

/**
 * `chat-blocks.add` / `chat-blocks.remove`. Adding is refused for an identity whose person holds the
 * `owner` chat role (409 `target-owner`) and, without a relational project database, altogether
 * (503 `chat-blocks-unpersisted`).
 */
export interface ConsoleChatBlockRequest {
  readonly level: ConsoleFeatureLevel;
  readonly key?: string;
  /** Adapter instance alias of the identity; below global it must be the scope's own alias. */
  readonly adapter: string;
  readonly userId: string;
}

export type ConsoleChatBlockChangeResult = Readonly<{ status: 'saved' | 'unchanged' }>;
