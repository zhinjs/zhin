---
"@zhin.js/kernel": patch
"@zhin.js/command": patch
"@zhin.js/handler": patch
"@zhin.js/tool": patch
"@zhin.js/runtime": patch
"@zhin.js/testing": patch
"zhin.js": patch
---

Promote `locales/<locale>.json` into a built-in Core Feature (`localeFeature` / `zhin.locale`, ADR 0071 Phase 2) with automatic runtime mounting, HMR reload, strict proximity lookup (`current plugin -> parent plugin -> ... -> root`), programmatic `context.addLocale(locale, messages)`, and automatic `context.t` / `context.useTranslator` injection across capability contexts.
