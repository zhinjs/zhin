import { buildNotice, composeSideEventName, senderFromId, type IncomingNotice } from '@zhin.js/core';
import type { TelegramChat, TelegramUser } from './protocol.js';

/**
 * 机器人能用的回应表情（Bot API `ReactionTypeEmoji.emoji` 的取值）。平台的写法不带 U+FE0F（`❤`），
 * 这里写成常见的表情写法（`❤️`），发出前去掉 U+FE0F，收到时换回这里的写法，Console 里两边对得上。
 * @see https://core.telegram.org/bots/api#reactiontypeemoji
 */
export const TELEGRAM_REACTIONS: readonly string[] = Object.freeze([
  '👍', '👎', '❤️', '🔥', '🥰', '👏', '😁', '🤔', '🤯', '😱', '🤬', '😢', '🎉', '🤩', '🤮', '💩', '🙏', '👌', '🕊️',
  '🤡', '🥱', '🥴', '😍', '🐳', '❤️‍🔥', '🌚', '🌭', '💯', '🤣', '⚡', '🍌', '🏆', '💔', '🤨', '😐', '🍓', '🍾', '💋',
  '🖕', '😈', '😴', '😭', '🤓', '👻', '👨‍💻', '👀', '🎃', '🙈', '😇', '😨', '🤝', '✍️', '🤗', '🫡', '🎅', '🎄', '☃️',
  '💅', '🤪', '🗿', '🆒', '💘', '🙉', '🦄', '😘', '💊', '🙊', '😎', '👾', '🤷‍♂️', '🤷', '🤷‍♀️', '😡',
]);

function platformForm(emoji: string): string {
  return emoji.trim().replace(/\uFE0F/gu, '');
}

const CANONICAL = new Map<string, string>(TELEGRAM_REACTIONS.map((emoji) => [platformForm(emoji), emoji]));

/** Console / 工具给的表情 → `setMessageReaction` 的 emoji（平台写法）。 */
export function toTelegramReactionEmoji(emoji: string): string {
  return platformForm(emoji);
}

/** Bot API `ReactionType` → 会话里的回应值；`paid` 记成 ⭐，自定义表情记成 `custom_emoji:<id>`。 */
export function telegramReactionValue(reaction: TelegramReactionType): string | undefined {
  if (reaction.type === 'emoji' && typeof reaction.emoji === 'string' && reaction.emoji) {
    return CANONICAL.get(platformForm(reaction.emoji)) ?? reaction.emoji;
  }
  if (reaction.type === 'custom_emoji' && typeof reaction.custom_emoji_id === 'string' && reaction.custom_emoji_id) {
    return `custom_emoji:${reaction.custom_emoji_id}`;
  }
  if (reaction.type === 'paid') return '⭐';
  return undefined;
}

export interface TelegramReactionType {
  readonly type: string;
  readonly emoji?: string;
  readonly custom_emoji_id?: string;
}

/** `message_reaction` update：某人对一条消息的回应从 old 变成 new（匿名管理员只有 actor_chat）。 */
export interface TelegramMessageReactionUpdated {
  readonly chat: TelegramChat;
  readonly message_id: number;
  readonly user?: TelegramUser;
  readonly actor_chat?: TelegramChat;
  readonly date: number;
  readonly old_reaction: readonly TelegramReactionType[];
  readonly new_reaction: readonly TelegramReactionType[];
}

/** 一次 `message_reaction` → 逐个增删的回应通知（平台一次给整组，这里拆成一条条加和取消）。 */
export function telegramReactionNotices(
  update: TelegramMessageReactionUpdated,
  input: { readonly endpointId: string; readonly updateId: number; readonly sceneType: 'friend' | 'group' | 'channel' },
): IncomingNotice[] {
  const before = new Set((update.old_reaction ?? []).map(telegramReactionValue).filter((value): value is string => !!value));
  const after = new Set((update.new_reaction ?? []).map(telegramReactionValue).filter((value): value is string => !!value));
  const changes = [
    ...[...before].filter((value) => !after.has(value)).map((reaction) => ({ reaction, operation: 'removed' as const })),
    ...[...after].filter((value) => !before.has(value)).map((reaction) => ({ reaction, operation: 'added' as const })),
  ];
  const actorId = update.user?.id ?? update.actor_chat?.id;
  const actorName = update.user
    ? update.user.username || update.user.first_name || undefined
    : update.actor_chat?.title || undefined;
  const timestamp = Number.isFinite(update.date) && update.date > 0 ? update.date * 1000 : Date.now();
  return changes.map(({ reaction, operation }, index) => buildNotice(update, {
    id: `telegram:reaction:${input.updateId}:${index}`,
    clientAdapter: 'telegram',
    endpointId: input.endpointId,
    type: 'notice',
    conversation: { kind: input.sceneType === 'friend' ? 'private' : input.sceneType, id: String(update.chat.id) },
    name: composeSideEventName('notice', input.sceneType, 'emoji_reaction'),
    actor: senderFromId(actorId, actorName),
    messageId: String(update.message_id),
    reaction,
    operation,
    timestamp,
  }));
}

const OWN_REACTION_LIMIT = 2000;

/** The Bot's current reaction per message (bounded; the oldest entries go first). */
export class TelegramOwnReactions {
  readonly #byMessage = new Map<string, string>();

  /** Records `emoji` and returns the reaction it replaced, if any. */
  set(chatId: string, messageId: string, emoji: string): string | undefined {
    const key = `${chatId}:${messageId}`;
    const previous = this.#byMessage.get(key);
    this.#byMessage.delete(key);
    this.#byMessage.set(key, emoji);
    while (this.#byMessage.size > OWN_REACTION_LIMIT) {
      const oldest = this.#byMessage.keys().next().value;
      if (oldest === undefined) break;
      this.#byMessage.delete(oldest);
    }
    return previous;
  }

  /** Forgets the reaction held on a message and returns it, if any. */
  take(chatId: string, messageId: string): string | undefined {
    const key = `${chatId}:${messageId}`;
    const held = this.#byMessage.get(key);
    this.#byMessage.delete(key);
    return held;
  }
}
