import { buildNotice, composeSideEventName, senderFromId, type IncomingNotice } from '@zhin.js/core';
import { createRecallEndpointControl, type EndpointControl } from 'zhin.js/adapter';
import { readMilkyResponse, type MilkyActionCaller } from './client.js';
import { parseMilkyMessageId, type MilkyEvent } from './protocol.js';

/**
 * Milky 群消息表情回应：事件 `group_message_reaction`，接口 `send_group_message_reaction`。
 * 回应值是 QQ 表情 id（`face`）；`emoji` 类型的 id 是码点，换成表情本身。消息按 `group:<群>:<seq>` 认，
 * 与收发消息的 id 同一格式。
 * @see https://milky.ntqqrev.org/struct/Event
 * @see https://milky.ntqqrev.org/api/group.html
 */
export function milkyReactionNotice(event: MilkyEvent, endpointId: string): IncomingNotice | null {
  if (event.event_type !== 'group_message_reaction' || !event.data) return null;
  const data = event.data as {
    group_id?: unknown; user_id?: unknown; message_seq?: unknown; face_id?: unknown; reaction_type?: unknown; is_add?: unknown;
  };
  const groupId = idOf(data.group_id);
  const seq = idOf(data.message_seq);
  const face = idOf(data.face_id);
  if (!groupId || !seq || !face) return null;
  const reaction = data.reaction_type === 'emoji' ? emojiOf(face) : face;
  const operation = data.is_add === false ? 'removed' as const : 'added' as const;
  const userId = idOf(data.user_id);
  const time = typeof event.time === 'number' && event.time > 0 ? event.time * 1000 : Date.now();
  return buildNotice(event, {
    id: `milky:reaction:${groupId}:${seq}:${userId ?? ''}:${face}:${operation}:${time}`,
    clientAdapter: 'milky',
    endpointId,
    type: 'notice',
    conversation: { kind: 'group', id: groupId },
    name: composeSideEventName('notice', 'group', 'emoji_reaction'),
    actor: senderFromId(userId),
    messageId: `group:${groupId}:${seq}`,
    reaction,
    operation,
    timestamp: time,
  });
}

/** Recall + group reactions (`send_group_message_reaction`, `is_add: false` takes it back). */
export function createMilkyEndpointControl(
  call: MilkyActionCaller,
  recall: (messageId: string, signal?: AbortSignal) => Promise<void>,
): EndpointControl {
  const react = async (messageId: string, emoji: string, add: boolean, signal?: AbortSignal): Promise<boolean> => {
    const parsed = parseMilkyMessageId(messageId);
    const value = emoji.trim();
    if (!parsed || parsed.message_scene !== 'group' || !value) return false;
    const face = /^\d+$/u.test(value);
    const params = {
      group_id: parsed.peer_id,
      message_seq: parsed.message_seq,
      reaction: face ? value : String([...value.replace(/\uFE0F/gu, '')][0]?.codePointAt(0) ?? ''),
      reaction_type: face ? 'face' : 'emoji',
      is_add: add,
    };
    readMilkyResponse(await call({ action: 'send_group_message_reaction', params, signal }), 'send_group_message_reaction');
    return true;
  };
  return Object.freeze<EndpointControl>({
    ...createRecallEndpointControl(recall),
    addReaction: async ({ message, emoji, signal }) => (await react(message.id, emoji, true, signal)) ? emoji.trim() : null,
    removeReaction: async ({ message, reactionId, signal }) => { await react(message.id, reactionId, false, signal); },
  });
}

function idOf(value: unknown): string | undefined {
  return (typeof value === 'string' || typeof value === 'number') && String(value).trim() !== '' ? String(value) : undefined;
}

function emojiOf(id: string): string {
  const code = Number(id);
  return /^\d+$/u.test(id) && Number.isSafeInteger(code) && code > 0x7f && code <= 0x10ffff ? String.fromCodePoint(code) : id;
}
