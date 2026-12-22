import { createTranslator, resolveLocale } from 'zhin.js/i18n';
import { channelKey, type GamePlayer, type GameReply } from '@zhin.js/plugin-game-hub/kit';
import { evaluateGuess, hintText, MAX, MIN } from './engine.js';
import type { SessionService } from './session-service.js';
import { buildGuessView } from './view.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

export async function startGame(
  services: SessionService,
  message: GamePlayer,
): Promise<GameReply> {
  return services.runInScope({ scope: channelKey(message), run: async () => {
    const ch = channelKey(message);
    const mine = await services.getActiveForUser(ch, message.sender.id);
    const locale = resolveLocale(mine ? mine.locale : message.locale);
    if (mine) {
      return buildGuessView(
        mine,
        [messages(locale)('text1')],
        message.target.kind,
      );
    }
    const session = await services.createSession(message);
    return buildGuessView(session, [], message.target.kind);
  } });
}

export async function processGuess(
  services: SessionService,
  message: GamePlayer,
  value: number,
): Promise<GameReply | null> {
  return services.runInScope({ scope: channelKey(message), run: async () => {
    const ch = channelKey(message);
    const session = await services.getActiveForUser(ch, message.sender.id);
    const locale = resolveLocale(session ? session.locale : message.locale);
    if (!session) return null;

    const result = evaluateGuess(session.secret, value);
    if (result === 'invalid') {
      return messages(locale)('text2', { p0: MIN, p1: MAX });
    }

    const attempts = session.attempts + 1;

    if (result === 'win') {
      await services.updateSession(session.id, { attempts, status: 'won' });
      const updated = (await services.getById(session.id))!;
      return buildGuessView(
        updated,
        [messages(locale)('text3', { p0: attempts })],
        message.target.kind,
      );
    }

    if (attempts >= session.max_attempts) {
      await services.updateSession(session.id, { attempts, status: 'lost' });
      const updated = (await services.getById(session.id))!;
      return buildGuessView(updated, [], message.target.kind);
    }

    let rangeMin = session.range_min;
    let rangeMax = session.range_max;
    if (result === 'low') rangeMin = Math.max(rangeMin, value + 1);
    else rangeMax = Math.min(rangeMax, value - 1);

    await services.updateSession(session.id, { attempts, range_min: rangeMin, range_max: rangeMax });

    const updated = (await services.getById(session.id))!;
    return buildGuessView(
      updated,
      [hintText(result, rangeMin, rangeMax, locale)],
      message.target.kind,
    );
  } });
}

export async function handleGuessChoice(
  services: SessionService,
  message: GamePlayer,
  sessionId: string,
  choiceId: string,
): Promise<GameReply> {
  return services.runInScope({ scope: channelKey(message), run: async () => {
    const session = await services.getById(sessionId);
    const locale = resolveLocale(session ? session.locale : message.locale);
    if (!session) return messages(locale)('text4');
    if (session.channel_key
      !== channelKey(message)) {
      return messages(locale)('text5');
    }
    if (session.player_id !== message.sender.id) return messages(locale)('text6');

    if (choiceId === 'restart' && session.status !== 'active') {
      return startGame(services, message);
    }
    if (choiceId === 'quit' && session.status === 'active') {
      await services.updateSession(session.id, { status: 'aborted' });
      const updated = (await services.getById(session.id))!;
      return buildGuessView(updated, [messages(locale)('text7')], message.target.kind);
    }
    return session.status === 'active'
      ? messages(locale)('text8')
      : buildGuessView(session, [], message.target.kind);
  } });
}

const messages = createTranslator({ "zh-CN": localeZhCN["game-flow"], en: localeEn["game-flow"] });
