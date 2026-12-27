import { Fragment, jsx, type JSXElement } from 'zhin.js/jsx';
import { commandFeatureId, type CommandMessage } from 'zhin.js/command';
import type { SendContent } from '@zhin.js/core/runtime';
import type { FeatureId } from '@zhin.js/kernel';
import { createTranslator, resolveLocale, type Locale } from 'zhin.js/i18n';
import type { GameCommandFormatter, GameIndex } from './kit/game-index.js';
import localeZhCN from './locales/zh-CN.json' with { type: 'json' };
import localeEn from './locales/en.json' with { type: 'json' };

const messages = createTranslator({
  'zh-CN': localeZhCN.commands.games.__action__,
  en: localeEn.commands.games.__action__,
});

export const MAX_HUB_LAUNCHER_BUTTONS = 10;

interface CommandDispatcherLike {
  dispatch(input: { readonly input: string; readonly source?: CommandMessage }): Promise<{
    readonly matched?: boolean;
    readonly status?: string;
    readonly value?: unknown;
  }>;
}

function resolveCommandDispatcher(
  project?: <T>(feature: FeatureId) => T,
): CommandDispatcherLike | undefined {
  if (!project) return undefined;
  try {
    const projected = project<unknown>(commandFeatureId);
    if (
      projected
      && typeof projected === 'object'
      && 'dispatch' in projected
      && typeof (projected as { dispatch?: unknown }).dispatch === 'function'
    ) {
      return projected as CommandDispatcherLike;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Builds the Game Hub listing with one-tap interactive launcher buttons for loaded games,
 * preserving the full plain-text listing as fallback for text-only platforms.
 */
export function buildGameHubListing(
  games: GameIndex,
  options: {
    readonly locale: Locale;
    readonly formatCommand?: GameCommandFormatter;
    readonly project?: <T>(feature: FeatureId) => T;
  },
): SendContent {
  const { locale, formatCommand, project } = options;
  const helpText = games.formatHelp(locale, formatCommand);
  const loaded = games.list();
  if (loaded.length === 0) return helpText;

  const buttons: JSXElement[] = loaded.slice(0, MAX_HUB_LAUNCHER_BUTTONS).map((game) => {
    const title = game.titleI18n?.[locale] ?? game.title;
    const label = game.icon ? `${game.icon} ${title}` : title;
    return jsx('button', {
      label,
      style: 'secondary',
      onClick: async (clickMsg?: CommandMessage): Promise<SendContent> => {
        const clickLocale = resolveLocale(clickMsg?.locale ?? locale);
        const clickTitle = game.titleI18n?.[clickLocale] ?? game.title;
        const command = games.formatCommand(game.id, formatCommand);
        const quickStart = game.quickStartI18n?.[clickLocale] ?? game.quickStart;
        const startCommand = command ? (quickStart ? `${command} ${quickStart}` : command) : undefined;

        if (startCommand && clickMsg) {
          const dispatcher = resolveCommandDispatcher(project);
          if (dispatcher) {
            const result = await dispatcher.dispatch({
              input: startCommand,
              source: { ...clickMsg, content: startCommand },
            });
            if (result.matched && result.status === 'executed' && result.value !== undefined) {
              return result.value as SendContent;
            }
          }
        }
        if (startCommand) {
          return messages(clickLocale)('start', { command: startCommand, title: clickTitle });
        }
        return `${game.icon ? `${game.icon} ` : ''}${clickTitle} — ${game.descriptionI18n?.[clickLocale] ?? game.description}`;
      },
    });
  });

  return [
    helpText,
    jsx(Fragment, { children: buttons }),
  ];
}
