import { composeSideEventName, buildNotice, senderFromId } from '@zhin.js/core';
import type { EndpointEventEmitter } from 'zhin.js/adapter';
import { formatCompact, type getAdapterLogger } from '@zhin.js/logger';
import type { DiscordReactionInbound } from './gateway.js';

export interface DiscordGuildMemberSideEvent {
  readonly guildId: string;
  readonly userId: string;
  readonly userName?: string;
}

export function receiveDiscordGuildMemberSideEvent(
  emit: EndpointEventEmitter,
  configId: string,
  kind: 'member_increase' | 'member_decrease',
  event: DiscordGuildMemberSideEvent,
  logger: ReturnType<typeof getAdapterLogger>,
): void {
  if (!emit) return;
  void emit('notice.receive', buildNotice(event, {
    id: `discord:guild_member:${kind}:${event.guildId}:${event.userId}:${Date.now()}`,
    clientAdapter: 'discord',
    endpointId: configId,
    type: 'notice',
    // Guild membership does not identify a replyable channel.
    name: composeSideEventName('notice', 'group', kind),
    target: senderFromId(event.userId, event.userName),
    timestamp: Date.now(),
  })).catch((err) => {
    logger.warn(formatCompact({
      op: 'discord_side_event_failed',
      endpoint: configId,
      event: kind,
      error: err instanceof Error ? err.message : String(err),
    }));
  });
}

/** A message reaction → `notice.<scene>.emoji_reaction` in the message's own conversation. */
export function receiveDiscordReactionSideEvent(
  emit: EndpointEventEmitter,
  configId: string,
  event: DiscordReactionInbound,
  logger: ReturnType<typeof getAdapterLogger>,
): void {
  if (!emit) return;
  const thread = event.channelKind === 'channel' && event.threadParentId && event.threadParentId !== event.channelId;
  const now = Date.now();
  void emit('notice.receive', buildNotice(event, {
    id: `discord:reaction:${event.channelId}:${event.messageId}:${event.userId}:${event.reaction}:${event.operation}:${now}`,
    clientAdapter: 'discord',
    endpointId: configId,
    type: 'notice',
    conversation: {
      kind: event.channelKind,
      id: thread ? event.threadParentId! : event.channelId,
      ...(thread ? { threadId: event.channelId } : {}),
      ...(event.guildId && event.channelKind === 'channel' ? { parent: { kind: 'channel' as const, id: event.guildId } } : {}),
    },
    name: composeSideEventName('notice', event.channelKind === 'private' ? 'friend' : event.channelKind, 'emoji_reaction'),
    actor: senderFromId(event.userId, event.userName),
    messageId: event.messageId,
    reaction: event.reaction,
    operation: event.operation,
    timestamp: now,
  })).catch((err) => {
    logger.warn(formatCompact({
      op: 'discord_side_event_failed',
      endpoint: configId,
      event: 'emoji_reaction',
      error: err instanceof Error ? err.message : String(err),
    }));
  });
}
