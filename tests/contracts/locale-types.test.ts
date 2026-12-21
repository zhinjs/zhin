import { describe, expectTypeOf, it } from 'vitest';
import type { ConsoleLocale as AuthoringLocale } from '../../packages/console/console/src/plugin/page.js';
import type { ConsoleLocale as WireLocale } from '../../packages/console/console/src/locale.js';
import { CONSOLE_UI_LOCALES, type ConsoleUiLocale } from '../../packages/console/ui/client/i18n/messages.js';
import { SUPPORTED_LOCALES, type BuiltInLocale, type Locale } from '../../packages/im/kernel/src/i18n.js';

describe('display language types (ADR 0071)', () => {
  it('keeps the dependency-free Console declarations equal to the runtime Locale', () => {
    expectTypeOf<WireLocale>().toEqualTypeOf<Locale>();
    expectTypeOf<AuthoringLocale>().toEqualTypeOf<Locale>();
    expectTypeOf<(typeof SUPPORTED_LOCALES)[number]>().toEqualTypeOf<BuiltInLocale>();
    // `@zhin.js/ui` has no `@zhin.js/*` dependency, so it keeps its own declaration.
    expectTypeOf<ConsoleUiLocale>().toEqualTypeOf<Locale>();
    expectTypeOf<(typeof CONSOLE_UI_LOCALES)[number]>().toEqualTypeOf<BuiltInLocale>();
  });
});
