import type { RuntimeSceneEventSignal } from '@zhin.js/core/runtime';
import type { ConversationRef } from '@zhin.js/im-contract';
import { SIDE_EVENT_PUSH } from '@zhin.js/console-protocol';
import type { ConsoleEventHub } from '@zhin.js/host-http';
import { formatCompact, getLogger } from '@zhin.js/logger';
import {
  INBOX_TABLE_REACTION,
  insertInboxRow,
  type DatabaseHost,
} from '@zhin.js/plugin-runtime';
import { conversationToInboxChannel } from './inbox.js';

const logger = getLogger('console-inbox');

/** One reaction change of one message, as the Console records and pushes it. */
export interface ConsoleReactionFact {
  readonly conversation: ConversationRef;
  /** The account's display name (unified inbox `endpoint_id`). */
  readonly endpointName: string;
  readonly messageId: string;
  readonly actor?: Readonly<{ id: string; name?: string }>;
  readonly reaction: string;
  readonly operation: 'added' | 'removed';
  readonly timestamp: number;
}

/**
 * A stored `message.reaction_changed` scene fact → reaction fact. The account's own reactions are
 * keyed by its endpoint name, the same id the Console records right after its own `react_message`,
 * so a platform echo of that reaction does not count twice.
 */
export function reactionFactFromSceneSignal(
  signal: RuntimeSceneEventSignal,
  resolveEndpointName: (capabilityId: string) => string,
): ConsoleReactionFact | null {
  const event = signal.event;
  if (event.type !== 'message.reaction_changed') return null;
  const conversation = event.message.conversation ?? event.conversation;
  const capabilityId = String(conversation.endpoint.id);
  const endpointName = resolveEndpointName(capabilityId) || localEndpointName(capabilityId);
  const actorId = event.actor?.id != null ? String(event.actor.id) : '';
  const self = actorId !== '' && signal.selfIds.includes(actorId);
  const actorName = event.actor?.displayName;
  return Object.freeze({
    conversation,
    endpointName,
    messageId: String(event.message.id),
    ...(actorId ? {
      actor: Object.freeze({
        id: self ? endpointName : actorId,
        ...(actorName ? { name: actorName } : {}),
      }),
    } : {}),
    reaction: event.reaction,
    operation: event.operation,
    timestamp: event.timestamp,
  });
}

/** Pushes the fact to Console clients and stores it in `unified_inbox_reaction` (best effort). */
export function recordConsoleReaction(
  hub: Pick<ConsoleEventHub, 'publish'>,
  databaseHost: Pick<DatabaseHost, 'models'> | undefined,
  fact: ConsoleReactionFact,
): void {
  const channel = conversationToInboxChannel(fact.conversation);
  hub.publish(SIDE_EVENT_PUSH.MESSAGE_REACTION, {
    adapter: fact.conversation.endpoint.adapter,
    // The account's name: the Console's endpoint key, and `endpoint_id` of the inbox rows.
    endpointKey: fact.endpointName,
    conversation: fact.conversation,
    channelType: channel.channelType,
    channelId: channel.channelId,
    messageId: fact.messageId,
    ...(fact.actor ? { actor: fact.actor } : {}),
    reaction: fact.reaction,
    operation: fact.operation,
    timestamp: fact.timestamp,
  });
  if (!databaseHost) return;
  void insertInboxRow(databaseHost, INBOX_TABLE_REACTION, {
    adapter: fact.conversation.endpoint.adapter,
    endpoint_id: fact.endpointName,
    channel_id: channel.channelId,
    channel_type: channel.channelType,
    channel_parent_type: channel.parentType,
    channel_parent_id: channel.parentId,
    platform_message_id: fact.messageId,
    actor_id: fact.actor?.id ?? null,
    actor_name: fact.actor?.name ?? null,
    reaction: fact.reaction,
    operation: fact.operation,
    created_at: fact.timestamp,
  }).catch((error: unknown) => {
    logger.warn(formatCompact({
      op: 'inbox_reaction_insert',
      error: error instanceof Error ? error.message : String(error),
    }));
  });
}

/** Fallback name while the account is not yet visible: the capability id's last segment. */
function localEndpointName(capabilityId: string): string {
  return capabilityId.split('\0').pop() ?? capabilityId;
}
