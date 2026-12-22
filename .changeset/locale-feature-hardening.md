---
"@zhin.js/kernel": patch
"@zhin.js/runtime": patch
"@zhin.js/middleware": patch
"@zhin.js/component": patch
"@zhin.js/core": patch
"@zhin.js/testing": patch
---

Harden the built-in `locales/` Feature: a locale file with invalid JSON, or a second file for the same language (`zh_CN.json` next to `zh-CN.json`), is skipped and non-string values (numbers, arrays, `null`) are ignored, each with a warning, instead of failing the whole generation; `addLocale` may repeat a language or add to one `locales/` already provides (merged: later `addLocale` keys win, a `locales/` file keeps its own keys) and canonicalizes the tag (`zh_CN` → `zh-CN`); inbound Middleware and Component `context.t` now follow the operation's language; the FakePlugin fallback translator keeps the namespace prefix.
