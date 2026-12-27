import { commandFeatureId, defineCommand } from '@zhin.js/command';
import {
  createTranslator,
  isLocale,
  PluginStateStore,
  rootPluginId,
  userLocalePreferencesToken,
  type DatabaseHost,
  type RootResourceInstaller,
  type UserLocalePreferences,
} from '@zhin.js/kernel';
import localeZhCN from '../../../locales/zh-CN.json' with { type: 'json' };
import localeEn from '../../../locales/en.json' with { type: 'json' };

const messages = createTranslator({ "zh-CN": localeZhCN["plugin-runtime"].im.host["locale-host-installer"], en: localeEn["plugin-runtime"].im.host["locale-host-installer"] });

/** Uses the existing SQL state port; no file or memory persistence fallback. */
export function installLocaleHost(database: DatabaseHost): RootResourceInstaller {
  return (context) => {
    let preferences: UserLocalePreferences | undefined;
    if (database.state && ['sqlite', 'mysql', 'pg'].includes(database.dialect)) {
      const state = new PluginStateStore(rootPluginId(), database.state, undefined, context.admission);
      preferences = Object.freeze({
        async get(endpoint, senderId) {
          const value = await state.forUser(endpoint, senderId).get('locale');
          return isLocale(value) ? value : undefined;
        },
        async set(endpoint, senderId, locale) {
          if (!isLocale(locale)) throw new TypeError('Unsupported locale');
          await state.forUser(endpoint, senderId).set('locale', locale);
        },
      } satisfies UserLocalePreferences);
      context.resources.provide(userLocalePreferencesToken, preferences);
    }
    if (!context.hasFeature?.(commandFeatureId)) return;
    context.addFeature(commandFeatureId, 'language', defineCommand({
      description: '设置个人语言',
      descriptionI18n: { en: 'Set your language' },
      alias: ['切换语言'],
      preferredAliasI18n: { 'zh-CN': '切换语言' },
      menu: 'private',
      execute: async (command) => {
        const requested = command.args.join(' ').trim();
        const input = command.input;
        if (!input?.sender?.id || !input.conversation) return messages(command.locale)('identity');
        if (!isLocale(requested)) {
          const invocation = command.formatCommand('language');
          if (invocation === undefined) return messages(command.locale)('commandUnavailable');
          return messages(command.locale)('usage', {
            chinese: `${invocation} zh-CN`, english: `${invocation} en`,
          });
        }
        if (!preferences) return messages(command.locale)('unavailable');
        try { await preferences.set(input.conversation.endpoint, input.sender.id, requested); }
        catch { return messages(command.locale)('failed'); }
        return messages(requested)('saved');
      },
    }));
  };
}
