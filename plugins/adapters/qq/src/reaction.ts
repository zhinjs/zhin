import { buildNotice, composeSideEventName, senderFromId, type IncomingNotice } from '@zhin.js/core';

/**
 * QQ 频道消息表情表态（MESSAGE_REACTION_ADD / REMOVE，GUILD_MESSAGE_REACTIONS intent）。
 * 群聊和单聊没有表态接口，只有频道消息有。
 *
 * 回应值：系统表情（type 1）用 QQ 表情 id（`76`），与 icqq 同一套，Console 画成 QQ 小黄脸；
 * emoji（type 2）用表情本身（`👍`）。出站 `parseQqEmoji` 认这两种写法。
 * @see https://bot.q.qq.com/wiki/develop/api-v2/server-inter/channel/manage/reaction/reaction.html
 */
export const QQ_GUILD_REACTIONS: readonly Readonly<{ value: string; label: string }>[] = Object.freeze([
  { value: '76', label: '赞' }, { value: '66', label: '爱心' }, { value: '124', label: 'OK' },
  { value: '99', label: '鼓掌' }, { value: '144', label: '喝彩' }, { value: '320', label: '庆祝' },
  { value: '319', label: '比心' }, { value: '299', label: '牛啊' }, { value: '297', label: '拜谢' },
  { value: '182', label: '笑哭' }, { value: '179', label: 'doge' }, { value: '264', label: '捂脸' },
  { value: '271', label: '吃瓜' }, { value: '269', label: '暗中观察' }, { value: '268', label: '问号脸' },
  { value: '270', label: 'emm' }, { value: '106', label: '委屈' }, { value: '285', label: '摸鱼' },
  { value: '104', label: '哈欠' }, { value: '267', label: '头秃' }, { value: '326', label: '生气' },
].map((item) => Object.freeze(item)));

/** QQ 表态对象 `{ type, id }` → 回应值（见上）；认不出时返回 undefined。 */
export function qqReactionValue(emoji: unknown): string | undefined {
  if (!emoji || typeof emoji !== 'object') return undefined;
  const { type, id } = emoji as { type?: unknown; id?: unknown };
  const raw = typeof id === 'string' || typeof id === 'number' ? String(id).trim() : '';
  if (!raw) return undefined;
  if (Number(type) === 2) {
    const code = Number(raw);
    // 平台给的是码点；个别实现直接给表情字符。
    return /^\d+$/u.test(raw) && Number.isSafeInteger(code) && code > 0x7f && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : raw;
  }
  return /^\d+$/u.test(raw) ? raw : undefined;
}

/**
 * Bot 自己发出的频道消息：平台回执里的消息 id → 发送回执 id（`channel-<频道>:<id>`）。表态事件只带平台 id，
 * Console 和会话记录按发送回执 id 认这条消息，所以对 Bot 自己消息的表态要换回去（只留最近的若干条）。
 */
export class QqSentMessageIds {
  readonly #ids = new Map<string, string>();
  readonly #limit: number;

  constructor(limit = 2000) {
    this.#limit = limit;
  }

  /** `channel-<频道>:<id>` 形式的发送回执；其它会话种类不用记。 */
  remember(receiptId: string): void {
    const match = /^channel-([^:]+):(.+)$/u.exec(receiptId);
    if (!match) return;
    const key = `${match[1]}:${match[2]}`;
    this.#ids.delete(key);
    this.#ids.set(key, receiptId);
    if (this.#ids.size > this.#limit) {
      const oldest = this.#ids.keys().next().value;
      if (oldest !== undefined) this.#ids.delete(oldest);
    }
  }

  resolve(channelId: string, messageId: string): string {
    return this.#ids.get(`${channelId}:${messageId}`) ?? messageId;
  }
}

/** qq-official-bot 的表态通知（`notice.channel.add` / `notice.channel.remove`）→ 标准回应通知；不是表态时返回 null。 */
export function qqReactionNotice(
  raw: unknown,
  endpointId: string,
  resolveMessageId: (channelId: string, messageId: string) => string = (_channel, id) => id,
): IncomingNotice | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if (record.notice_type !== 'channel' || (record.sub_type !== 'add' && record.sub_type !== 'remove')) return null;
  const channelId = idString(record.channel_id);
  const messageId = idString(record.message_id);
  const reaction = qqReactionValue(record.emoji);
  if (!channelId || !messageId || !reaction) return null;
  const guildId = idString(record.guild_id);
  const userId = idString(record.user_id);
  const operation = record.sub_type === 'remove' ? 'removed' as const : 'added' as const;
  const eventId = idString(record.event_id) ?? idString(record.notice_id);
  return buildNotice(record, {
    id: `qq:reaction:${eventId ?? `${channelId}:${messageId}:${userId ?? ''}:${reaction}:${operation}:${Date.now()}`}`,
    clientAdapter: 'qq',
    endpointId,
    type: 'notice',
    conversation: {
      kind: 'channel',
      id: channelId,
      ...(guildId ? { parent: { kind: 'channel' as const, id: guildId } } : {}),
    },
    name: composeSideEventName('notice', 'channel', 'emoji_reaction'),
    actor: senderFromId(userId),
    messageId: resolveMessageId(channelId, messageId),
    reaction,
    operation,
    timestamp: Date.now(),
  });
}

function idString(value: unknown): string | undefined {
  return (typeof value === 'string' || typeof value === 'number') && String(value).trim() !== ''
    ? String(value)
    : undefined;
}
