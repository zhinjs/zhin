import type { Message } from '@zhin.js/core/runtime';
import type { CapabilityContext } from '@zhin.js/kernel';
import { channelKey } from './board-sender.js';
import type { BaseGameSessionRow } from './base-session-service.js';
import { normalizeChoiceLabel } from './choice-label.js';
import { gamePlayerFromInput, type GamePlayer, type GameReply } from './command-message.js';
import { replyGameOperation, type GameOperationScope } from './reply-operation.js';
import { GameSessionConflictError } from './session-coordinator.js';
import { SessionActionGate } from './versioned-session-service.js';

const restarts = new SessionActionGate();

/** 对局里的人随口说的「不玩了」。只在说话的人自己有对局时生效，其他时候是普通聊天。 */
const QUIT_WORDS: ReadonlySet<string> = new Set([
  '退出', '不玩了', '我不玩了', '不玩啦', '我不玩啦', '退出游戏', '结束游戏', 'quit', 'exit',
]);

/** 终局后的「再来一局」。各游戏按钮文字略有不同，这里都认。 */
const RESTART_WORDS: readonly string[] = ['再来一局', '再来一次', '再来一把', '再玩一次', '再玩一局', 'play again'];

/** 终局后文字重开的有效期：超过它，「再来一局」按普通聊天放行。 */
export const TEXT_RESTART_WINDOW_MS = 10 * 60_000;

export interface GameTextRequest<TServices> {
  readonly services: TServices;
  readonly player: GamePlayer;
  readonly context: CapabilityContext;
  readonly input: Message;
}

/** What a game does when a player types 「不玩了」 or 「再来一局」 instead of its command. */
export interface GameTextWords<TServices, TRow extends BaseGameSessionRow = BaseGameSessionRow> {
  /** Ends (or leaves) the sender's running game. Called only when they are in one. */
  readonly quit: (request: GameTextRequest<TServices>) => Promise<GameReply | null | undefined>;
  /** Whether the sender takes part without a session of their own yet (a queue). */
  readonly waiting?: (request: GameTextRequest<TServices>) => Promise<boolean>;
  readonly restart?: {
    /** Extra words → choice id, for games that offer several ways to restart. */
    readonly words?: Readonly<Record<string, string>>;
    readonly run: (request: GameTextRequest<TServices> & Readonly<{ session: TRow; choiceId: string }>) =>
      Promise<GameReply | null | undefined>;
  };
}

export interface GameTextSessions<TRow extends BaseGameSessionRow = BaseGameSessionRow> extends GameOperationScope {
  getActiveForUser(channelKey: string, userId: string): Promise<{ readonly id: string } | null>;
  getJustFinishedForUser(channelKey: string, userId: string, windowMs: number): Promise<TRow | null>;
}

const TRAILING_PUNCTUATION: ReadonlySet<string> = new Set(['!', '！', '。', '.', '~', '～']);

/** Strips a leading `@mention ` and trailing whitespace/punctuation in linear time (no ReDoS). */
function stripMentionAndTrailingPunctuation(raw: string, mentioned: boolean): string {
  let s = raw;
  if (mentioned) {
    const trimmed = s.trimStart();
    if (trimmed.startsWith('@')) {
      let i = 1;
      while (i < trimmed.length && trimmed[i]!.trim() !== '') i++;
      if (i > 1 && i < trimmed.length) s = trimmed.slice(i).trimStart();
    }
  }
  let end = s.length;
  while (end > 0) {
    const ch = s[end - 1]!;
    if (ch.trim() === '' || TRAILING_PUNCTUATION.has(ch)) end--;
    else break;
  }
  return s.slice(0, end);
}

/** Handles the text when it is one of the words and concerns the sender; `false`: ordinary chat. */
export async function handleGameTextWords<TServices, TRow extends BaseGameSessionRow>(options: Readonly<{
  words: GameTextWords<TServices, TRow>;
  sessions: GameTextSessions<TRow>;
  services: TServices;
  context: CapabilityContext;
  input: Message;
}>): Promise<boolean> {
  const { words, sessions, services, context, input } = options;
  if (!input.sender?.id) return false;
  const text = normalizeChoiceLabel(stripMentionAndTrailingPunctuation(input.content ?? '', Boolean(input.mentioned)));
  const quits = QUIT_WORDS.has(text);
  const choiceId = quits ? undefined : restartChoice(words, text);
  if (!quits && choiceId === undefined) return false;

  const player = gamePlayerFromInput(input);
  const channel = channelKey(player);
  const request = { services, player, context, input };
  let run: (() => Promise<GameReply | null | undefined>) | undefined;
  if (quits) {
    if (await sessions.getActiveForUser(channel, player.sender.id) || await words.waiting?.(request)) {
      run = () => words.quit(request);
    }
  } else {
    const session = await sessions.getJustFinishedForUser(channel, player.sender.id, TEXT_RESTART_WINDOW_MS);
    // One at a time and checked again: a second 「再来一局」 sent at once finds the new game running.
    if (session) run = () => restarts.run(`${channel}\0${player.sender.id}`, async () => {
      const current = await sessions.getJustFinishedForUser(channel, player.sender.id, TEXT_RESTART_WINDOW_MS);
      return current?.id === session.id ? words.restart!.run({ ...request, session, choiceId: choiceId! }) : null;
    });
  }
  if (!run) return false;
  const operation = run;
  return replyGameOperation({
    session: sessions, player, input, reply: content => input.$reply(content),
    run: async () => {
      try {
        return await operation();
      } catch (error) {
        if (error instanceof GameSessionConflictError) return error.format(player.locale);
        throw error;
      }
    },
  });
}

function restartChoice<TServices, TRow extends BaseGameSessionRow>(
  words: GameTextWords<TServices, TRow>,
  text: string,
): string | undefined {
  if (!text || !words.restart) return undefined;
  for (const [word, choiceId] of Object.entries(words.restart.words ?? {})) {
    if (normalizeChoiceLabel(word) === text) return choiceId;
  }
  return RESTART_WORDS.some(word => normalizeChoiceLabel(word) === text) ? 'restart' : undefined;
}
