import { createTranslator } from 'zhin.js/i18n';
import { buildChoiceKeyboard } from '@zhin.js/plugin-game-hub/kit';
import type { SendContent } from '@zhin.js/core/runtime';
import type { ChainSessionRow } from './models.js';
import { CHAIN_PREFIX, getGloss, idiomCount, modeLabel, promptLine } from './engine.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

const MAX_WRONG = 3;

function sessionMode(session: ChainSessionRow): 'char' | 'pinyin' {
  return session.match_mode === 'char' ? 'char' : 'pinyin';
}

export function buildChainView(
  session: ChainSessionRow,
  eventLines: string[] = [],
  channelType?: string,
): SendContent {
  const terminal = session.status !== 'active';
  const mode = sessionMode(session);
  const lines = [
    messages(session.locale ?? undefined)('text1', { p0: modeLabel(mode, session.locale ?? undefined) }),
    '',
    messages(session.locale ?? undefined)('text2', { p0: idiomCount(), p1: session.player_score, p2: session.bot_score, p3: session.streak, p4: session.best_streak }),
  ];

  if (session.last_idiom) {
    const gloss = getGloss(session.last_idiom);
    lines.push('', messages(session.locale ?? undefined)('text3', { p0: session.last_idiom }) + (gloss ? `（${gloss}）` : ''));
    lines.push(promptLine(session.last_idiom, mode, session.locale ?? undefined));
  }

  if (session.wrong_count > 0 && session.status === 'active') {
    lines.push(messages(session.locale ?? undefined)('text4', { p0: session.wrong_count, p1: MAX_WRONG }));
  }

  if (eventLines.length) {
    lines.push('', ...eventLines);
  }

  if (terminal) {
    lines.push('');
    if (session.status === 'won') lines.push(messages(session.locale ?? undefined)('text5'));
    else if (session.status === 'lost') lines.push(messages(session.locale ?? undefined)('text6'));
  } else {
    lines.push('', messages(session.locale ?? undefined)('text7'));
  }

  const choices = terminal
    ? [{ id: 'restart', label: messages(session.locale ?? undefined)('text8'), style: 'primary' as const, keepEnabledWhenTerminal: true }]
    : [
        { id: 'hint', label: messages(session.locale ?? undefined)('text9'), style: 'secondary' as const },
        { id: 'skip', label: messages(session.locale ?? undefined)('text10'), style: 'secondary' as const },
        { id: 'quit', label: messages(session.locale ?? undefined)('text11'), style: 'danger' as const },
      ];

  return buildChoiceKeyboard({
    gamePrefix: CHAIN_PREFIX,
    sessionId: session.id,
    narrative: lines.join('\n'),
    choices,
    terminal,
    buttonsPerRow: 3,
    fallbackHint: messages(session.locale ?? undefined)('text12'),
    locale: session.locale ?? undefined,
    interactionProfile: terminal ? 'terminal' : 'gameplay',
    channelType,
  });
}

export { MAX_WRONG };

const messages = createTranslator({ "zh-CN": localeZhCN.view, en: localeEn.view });
