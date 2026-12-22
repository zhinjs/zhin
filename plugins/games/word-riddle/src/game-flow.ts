import { createTranslator, formatList, resolveLocale } from 'zhin.js/i18n';
import { channelKey, type GamePlayer, type GameReply } from '@zhin.js/plugin-game-hub/kit';
import {
  answersFor,
  checkAnswer,
  getRiddleById,
  normalizeAnswer,
  RIDDLE_PREFIX,
  typeLabel,
} from './engine.js';
import type { RiddleSessionRow } from './models.js';
import type { RiddleType } from './riddles-catalog.js';
import { riddleHint } from './riddle-provider.js';
import {
  currentRiddleId,
  parseQueue,
  type SessionService,
} from './session-service.js';
import { buildRiddleView, MAX_WRONG } from './view.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

/**
 * Plugin Runtime: render the board as text. Interactive in-place board editing
 * (the old Adapter.editMessage path) is not part of the runtime flow; commands
 * and the text middleware return fresh text each turn.
 */
function renderView(
  message: GamePlayer,
  session: RiddleSessionRow,
  eventLines: string[] = [],
): GameReply {
  return buildRiddleView(session, eventLines, message.target.kind);
}

async function advanceQuestion(
  services: SessionService,
  session: RiddleSessionRow,
): Promise<RiddleSessionRow> {
  const queue = parseQueue(session.queue);
  const nextIndex = session.index + 1;
  if (nextIndex >= queue.length) {
    await services.updateSession(session.id, { index: nextIndex, status: 'completed', wrong_count: 0 });
  } else {
    await services.updateSession(session.id, { index: nextIndex, wrong_count: 0 });
  }
  return (await services.getById(session.id))!;
}

export async function startGame(
  services: SessionService,
  message: GamePlayer,
  mode: RiddleType,
): Promise<GameReply | undefined> {
  return services.runInScope({ scope: channelKey(message), run: async () => {
    const ch = channelKey(message);
    const active = await services.getActiveByChannel(ch);
    const locale = resolveLocale(active ? active.locale : message.locale);
    if (active) {
      if (active.player_id === message.sender.id) {
        return messages(locale)('text1', { p0: typeLabel(active.mode as RiddleType, locale) });
      }
      return messages(locale)('text2', { p0: active.player_name });
    }

    const session = await services.createSession(message, mode);
    return renderView(message, session);
  } });
}

export async function continueGame(
  services: SessionService,
  message: GamePlayer,
): Promise<GameReply> {
  return services.runInScope({ scope: channelKey(message), run: async () => {
    const session = await services.getActiveForUser(
      channelKey(message),
      message.sender.id,
    );
    const locale = resolveLocale(session ? session.locale : message.locale);
    if (!session) return messages(locale)('text3');
    return renderView(message, session);
  } });
}

export async function processAnswerText(
  services: SessionService,
  message: GamePlayer,
  raw: string,
): Promise<GameReply | null> {
  return services.runInScope({ scope: channelKey(message), run: async () => {
    const ch = channelKey(message);
    const session = await services.getActiveForUser(ch, message.sender.id);
    const locale = resolveLocale(session ? session.locale : message.locale);
    if (!session || session.status !== 'active') return null;

    const riddleId = currentRiddleId(session);
    const entry = riddleId ? getRiddleById(riddleId) : undefined;
    if (!entry) return null;

    // 格式不合规（字数与答案不符）只提示、不扣失误：避免闲聊（「好的」「谢谢」）被累计判负
    const normalized = normalizeAnswer(raw);
    if (!answersFor(entry).some((a) => a.length === normalized.length)) {
      return messages(locale)('text4', { p0: entry.answer.length });
    }

    if (checkAnswer(entry, raw)) {
      const streak = session.streak + 1;
      const best = Math.max(session.best_streak, streak);
      await services.updateSession(session.id, {
        score: session.score + 10 + Math.min(streak, 5),
        streak,
        best_streak: best,
        wrong_count: 0,
      });
      const after = await advanceQuestion(services, (await services.getById(session.id))!);
      const explain = entry.explanation ? `\n📖 ${entry.explanation}` : '';
      return renderView(message, after, [
        messages(locale)('text5', { p0: entry.answer, p1: explain }),
        messages(locale)('text6', { p0: 10 + Math.min(streak, 5) }),
      ]);
    }

    const wrong = session.wrong_count + 1;
    if (wrong >= MAX_WRONG) {
      await services.updateSession(session.id, { wrong_count: wrong, streak: 0 });
      const after = await advanceQuestion(services, (await services.getById(session.id))!);
      return renderView(message, after, [
        messages(locale)('text7', { p0: entry.answer }),
        messages(locale)('text8'),
      ]);
    }

    await services.updateSession(session.id, { wrong_count: wrong, streak: 0 });
    const updated = (await services.getById(session.id))!;
    return renderView(message, updated, [messages(locale)('text9')]);
  } });
}

export async function handleChoice(
  services: SessionService,
  message: GamePlayer,
  sessionId: string,
  choiceId: string,
): Promise<GameReply | null> {
  return services.runInScope({ scope: channelKey(message), run: async () => {
    const session = await services.getById(sessionId);
    const locale = resolveLocale(session ? session.locale : message.locale);
    if (!session) return messages(locale)('text10');
    if (session.player_id !== message.sender.id) return messages(locale)('text11');

    if (choiceId === 'restart_char') {
      await services.updateSession(session.id, { status: 'aborted' });
      return (await startGame(services, message, 'char')) ?? null;
    }
    if (choiceId === 'restart_idiom') {
      await services.updateSession(session.id, { status: 'aborted' });
      return (await startGame(services, message, 'idiom')) ?? null;
    }

    if (session.status !== 'active') return messages(locale)('text12');

    const riddleId = currentRiddleId(session);
    const entry = riddleId ? getRiddleById(riddleId) : undefined;
    if (!entry) return messages(locale)('text13');

    if (choiceId === 'hint') {
      // #1250: the hint reveals real information and costs a few points instead of the streak.
      // Points cannot go below zero, so a round also has a hint budget: at score 0 hints would
      // otherwise be free and unlimited.
      if (session.hints_used >= HINTS_PER_ROUND) {
        return messages(locale)('hintsExhausted', { p0: HINTS_PER_ROUND });
      }
      const revealed = riddleHint(entry);
      const hint = revealed.kind === 'first'
        ? messages(locale)('hintFirst', { p0: revealed.char })
        : messages(locale)('hintChoices', { p0: formatList(locale, revealed.choices) });
      const penalty = Math.min(HINT_PENALTY, session.score);
      await services.updateSession(session.id, { hints_used: session.hints_used + 1, score: session.score - penalty });
      const updated = (await services.getById(session.id))!;
      return renderView(message, updated, [
        messages(locale)('text15', { p0: hint }),
        ...(penalty > 0 ? [messages(locale)('hintPenalty', { p0: penalty })] : []),
        messages(locale)('hintsLeft', { p0: HINTS_PER_ROUND - updated.hints_used, p1: HINTS_PER_ROUND }),
      ]);
    }

    if (choiceId === 'skip') {
      await services.updateSession(session.id, { streak: 0 });
      const after = await advanceQuestion(services, session);
      return renderView(message, after, [
        messages(locale)('text17', { p0: entry.answer }),
      ]);
    }

    if (choiceId === 'quit') return endRound(services, session);

    return messages(locale)('text19');
  } });
}

/**
 * Ends the player's round (#1250): reveals the current answer and sums up the round. Callers hold
 * the channel scope already (the `quit` button and the `riddle quit` command).
 */
export async function endRound(services: SessionService, session: RiddleSessionRow): Promise<string> {
  const locale = resolveLocale(session.locale);
  await services.updateSession(session.id, { status: 'aborted' });
  const riddleId = currentRiddleId(session);
  const entry = riddleId ? getRiddleById(riddleId) : undefined;
  const total = parseQueue(session.queue).length;
  return [
    messages(locale)('text18'),
    ...(entry && session.status === 'active' ? [messages(locale)('quitAnswer', { p0: entry.answer })] : []),
    messages(locale)('quitSummary', { p0: Math.min(session.index, total), p1: total, p2: session.score, p3: session.best_streak }),
  ].join('\n');
}

export { RIDDLE_PREFIX };

/** Points one hint costs (never below zero). */
const HINT_PENALTY = 3;
/** Hints per round, whatever the score (#1250): keeps hints scarce when there are no points to pay. */
export const HINTS_PER_ROUND = 3;

const messages = createTranslator({ "zh-CN": localeZhCN["game-flow"], en: localeEn["game-flow"] });
