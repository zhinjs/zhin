import { composeSideEventName, buildNotice, senderFromId } from '@zhin.js/core';
import type { EndpointEventEmitter } from 'zhin.js/adapter';
import { formatCompact, type getAdapterLogger } from '@zhin.js/logger';
import type { KookWebhookEventData } from './protocol.js';
import { mapKookNoticeParts } from './side-event-map.js';

function extractKookNoticeType(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const event = raw as KookWebhookEventData;
  const extraType = event.extra?.type;
  if (typeof extraType === 'string' && extraType) return extraType;
  if (event.channel_type === 'NOTICE' && event.type != null) {
    return String(event.type);
  }
  return null;
}

export function receiveKookSideEvent(
  emit: EndpointEventEmitter,
  configId: string,
  raw: unknown,
  logger: ReturnType<typeof getAdapterLogger>,
  /** The Bot's user id: a private reaction by someone else lives in the private chat with them. */
  selfId?: string,
): boolean {
  const noticeType = extractKookNoticeType(raw);
  if (!noticeType) return false;
  const parts = mapKookNoticeParts(noticeType);
  if (!parts) return false;
  const event = raw as KookWebhookEventData;
  const body = event.extra?.body;
  const guildId = event.extra?.guild_id
    ?? (event.channel_type === 'GROUP' && event.type === 255 ? event.target_id : undefined);
  // author_id is the system sender (top-level) or original message author (body),
  // not proof of who deleted a message. Keep an unknown deletion actor absent.
  const userId = body?.user_id;
  const memberEvent = noticeType === 'joined_guild' || noticeType === 'exited_guild';
  // Guild ids and private chat_code values are not outbound channel/user ids.
  const channelId = !memberEvent ? body?.channel_id : undefined;
  const reactionEvent = noticeType.includes('reaction');
  // A private chat is known by the other party's user id (chat_code is not an outbound id). Only with the
  // Bot's own id known is a reactor provably that other party; the Bot's own reaction names no peer.
  const privateReactor = reactionEvent && noticeType.startsWith('private_') && selfId && userId != null
    && String(userId) !== '' && String(userId) !== selfId ? String(userId) : undefined;
  const conversation = channelId ? {
    kind: 'channel' as const,
    id: channelId,
    ...(guildId ? { parent: { kind: 'channel' as const, id: guildId } } : {}),
  } : privateReactor ? { kind: 'private' as const, id: privateReactor } : undefined;
  const sceneType = conversation?.kind === 'channel' ? 'channel'
    : noticeType.includes('private') ? 'friend' : parts.scene_type;
  const sceneId = channelId ?? guildId ?? '';
  void emit('notice.receive', buildNotice(event, {
    id: event.msg_id || `kook:${noticeType}:${event.msg_timestamp ?? Date.now()}:${sceneId}:${body?.msg_id ?? ''}:${String(userId ?? '')}`,
    clientAdapter: 'kook',
    endpointId: configId,
    type: 'notice',
    conversation,
    name: composeSideEventName('notice', sceneType, parts.sub_type),
    actor: memberEvent ? undefined : senderFromId(userId),
    target: memberEvent ? senderFromId(userId) : undefined,
    messageId: body?.msg_id,
    reaction: reactionEvent && body?.emoji?.id ? kookReactionValue(body.emoji.id) : undefined,
    operation: reactionEvent ? (noticeType.includes('deleted') ? 'removed' : 'added') : undefined,
    timestamp: event.msg_timestamp ?? Date.now(),
  })).catch((err) => {
    logger.warn(formatCompact({
      op: 'kook_side_event_failed',
      endpoint: configId,
      event: noticeType,
      error: err instanceof Error ? err.message : String(err),
    }));
  });
  return true;
}

/** KOOK 事件里标准表情写成 `[#128077;]`（码点，可多段），换成表情本身；服务器表情 id 原样保留。 */
export function kookReactionValue(id: string): string {
  if (!/^(?:\[#\d+;\])+$/u.test(id)) return id;
  return id.replace(/\[#(\d+);\]/gu, (whole, code: string) => {
    const point = Number(code);
    return Number.isSafeInteger(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  });
}
