import { buildNotice, composeSideEventName, senderFromId, type IncomingNotice } from '@zhin.js/core';

/**
 * 飞书消息表情回复：平台用 `emoji_type`（`THUMBSUP`），Console 和工具用 Unicode 表情（👍）。
 * 能对上的互转；对不上的平台表情（`JIAYI` 等）在会话里保留 emoji_type，发送时也认 emoji_type。
 * @see https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/im-v1/message-reaction/emojis-introduce
 */
const LARK_EMOJI: ReadonlyArray<readonly [emoji: string, type: string]> = [
  ['👍', 'THUMBSUP'], ['👎', 'ThumbsDown'], ['❤️', 'HEART'], ['👌', 'OK'], ['🙏', 'THANKS'], ['💪', 'MUSCLE'],
  ['👏', 'APPLAUSE'], ['👊', 'FISTBUMP'], ['✅', 'DONE'], ['😄', 'SMILE'], ['😊', 'BLUSH'], ['😆', 'LAUGH'],
  ['🤦', 'FACEPALM'], ['😍', 'LOVE'], ['😉', 'WINK'], ['🤔', 'THINKING'], ['😭', 'SOB'], ['😢', 'CRY'],
  ['😮', 'WOW'], ['😘', 'KISS'], ['🤗', 'HUG'], ['😡', 'ANGRY'], ['😱', 'TERROR'], ['💀', 'SKULL'], ['😓', 'SWEAT'],
  ['😴', 'SLEEP'], ['🥱', 'YAWN'], ['🤮', 'PUKE'], ['👋', 'WAVE'], ['🫡', 'SALUTE'], ['🌹', 'ROSE'], ['🎉', 'PARTY'],
  ['🍺', 'BEER'], ['🎂', 'CAKE'], ['🎁', 'GIFT'], ['☕', 'Coffee'], ['❌', 'CrossMark'], ['💯', 'Hundred'],
  ['🏆', 'Trophy'], ['🔥', 'Fire'], ['💣', 'BOMB'], ['🎵', 'Music'], ['🎄', 'XmasTree'], ['⛄', 'Snowman'],
  ['🎆', 'FIREWORKS'], ['🧨', 'FIRECRACKER'], ['💔', 'HEARTBROKEN'], ['💩', 'POOP'], ['🍋', 'Lemon'],
  ['🤷', 'Shrug'], ['🤡', 'ClownFace'], ['🥳', 'Partying'], ['🎃', 'Pumpkin'],
];

function emojiKey(emoji: string): string {
  return emoji.trim().replace(/\uFE0F/gu, '');
}

const TO_TYPE = new Map<string, string>(LARK_EMOJI.map(([emoji, type]) => [emojiKey(emoji), type]));
const TO_EMOJI = new Map<string, string>(LARK_EMOJI.map(([emoji, type]) => [type, emoji]));

/** Console 回应面板里的表情（都能换成飞书 emoji_type）。 */
export const LARK_REACTIONS: readonly string[] = Object.freeze(LARK_EMOJI.map(([emoji]) => emoji));

/** Unicode 表情或 emoji_type → 发给平台的 emoji_type。 */
export function toLarkEmojiType(emoji: string): string {
  return TO_TYPE.get(emojiKey(emoji)) ?? emoji.trim();
}

/** 平台 emoji_type → 会话里的回应值（能对上就是 Unicode 表情）。 */
export function larkReactionValue(emojiType: string): string {
  return TO_EMOJI.get(emojiType) ?? emojiType;
}

/** `im.message.reaction.created_v1` / `deleted_v1` 的 event 体。 */
export interface LarkReactionEvent {
  readonly message_id?: string;
  readonly reaction_type?: { readonly emoji_type?: string };
  readonly operator_type?: string;
  readonly user_id?: { readonly open_id?: string; readonly user_id?: string; readonly union_id?: string };
  readonly app_id?: string;
  readonly action_time?: string;
}

export const LARK_REACTION_EVENTS = Object.freeze({
  'im.message.reaction.created_v1': 'added',
  'im.message.reaction.deleted_v1': 'removed',
} as const);
export type LarkReactionEventType = keyof typeof LARK_REACTION_EVENTS;

export function isLarkReactionEventType(value: unknown): value is LarkReactionEventType {
  return typeof value === 'string' && Object.hasOwn(LARK_REACTION_EVENTS, value);
}

/** 反应事件 → 标准回应通知。事件不带会话，`chat` 由调用方按消息 id 查出。 */
export function larkReactionNotice(input: {
  readonly event: LarkReactionEvent;
  readonly type: LarkReactionEventType;
  readonly endpointId: string;
  readonly chat: { readonly id: string; readonly kind: 'private' | 'group' };
  /** The operator: a user's open_id, or the account itself (its open_id) when this app reacted. */
  readonly actorId?: string;
  readonly eventId?: string;
}): IncomingNotice | null {
  const { event, type, chat } = input;
  const emojiType = event.reaction_type?.emoji_type;
  if (!event.message_id || !emojiType) return null;
  const operation = LARK_REACTION_EVENTS[type];
  const time = Number(event.action_time);
  const timestamp = Number.isFinite(time) && time > 0 ? time : Date.now();
  const reaction = larkReactionValue(emojiType);
  return buildNotice(event, {
    id: `lark:reaction:${input.eventId ?? `${event.message_id}:${input.actorId ?? ''}:${emojiType}:${operation}:${timestamp}`}`,
    clientAdapter: 'lark',
    endpointId: input.endpointId,
    type: 'notice',
    conversation: { kind: chat.kind, id: chat.id },
    name: composeSideEventName('notice', chat.kind === 'private' ? 'friend' : 'group', 'emoji_reaction'),
    actor: senderFromId(input.actorId),
    messageId: event.message_id,
    reaction,
    operation,
    timestamp,
  });
}
