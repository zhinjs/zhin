---
"@zhin.js/kernel": patch
"zhin.js": patch
"@zhin.js/client": patch
---

Keep `createMessages` (`zhin.js/i18n`) and `useLocale` / `detectLocale` / `translate` (`@zhin.js/client`) as deprecated compatibility APIs so third-party plugins written against them keep working after the ADR 0071 i18n migration; docs now teach `createTranslator` / `useTranslations`.
