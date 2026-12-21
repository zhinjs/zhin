/**
 * Display language of the Console wire and of browser Console packages (ADR 0071).
 *
 * The one browser-side declaration: it is the same open BCP-47 type as `Locale` of
 * `@zhin.js/kernel` (`tests/contracts/locale-types.test.ts` keeps them equal), declared here
 * because this package stays zero-dependency so browsers, both Hosts and external Console
 * builds can share it without a runtime package.
 */
export const CONSOLE_BUILTIN_LOCALES = Object.freeze(['zh-CN', 'zh-TW', 'en', 'ja', 'ko'] as const);
export type ConsoleBuiltInLocale = (typeof CONSOLE_BUILTIN_LOCALES)[number];
export type ConsoleLocale = ConsoleBuiltInLocale | (string & {});
