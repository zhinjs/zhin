# @zhin.js/acp

## 0.1.2

### Patch Changes

- Updated dependencies [685715d]
- Updated dependencies [02669c6]
  - @zhin.js/tool@1.1.37
  - @zhin.js/client@1.5.18
  - @zhin.js/page@1.3.12

## 0.1.1

### Patch Changes

- 1a50760: Add `@zhin.js/acp` official service plugin for connecting local IDE/CLI coding agents via ACP (ADR 0070), with zero-dependency stdio NDJSON-RPC 2.0 client, mainstream presets & CLI probe, concise IM commands, coordinator tools, and Console Workbench page.
- 9d62ed9: Implement zero-dependency isomorphic `next-intl`-style multi-language i18n across Node and Browser (ADR 0071):

  - Open BCP-47 `Locale` (`BuiltInLocale | (string & {})`) with deterministic fallback chains (`zh-HK → zh-TW → zh-CN → en`, `ja-JP → ja → zh-CN → en`, etc.)
  - Nested JSON namespaces, lightweight single-pass ICU `{var}` / `plural` / `select` formatting, and native `Intl` formatters (`createTranslator`, `createFormatter`, `formatMessage`)
  - React `IntlProvider`, `useTranslations` (static + lazy per-locale loaders), `useCurrentLocale`, and `useFormatter` in `@zhin.js/client`
  - Full zero-legacy migration of all server `createMessages` and browser `useLocale` call sites across the entire monorepo and removal of both legacy APIs

- Updated dependencies [e549854]
- Updated dependencies [43ce5b6]
- Updated dependencies [4871da2]
- Updated dependencies [2d968b3]
- Updated dependencies [9d62ed9]
- Updated dependencies [eb31ec9]
- Updated dependencies [e0b49db]
  - @zhin.js/console@3.1.0
  - @zhin.js/client@1.5.17
  - @zhin.js/page@1.3.11
  - @zhin.js/tool@1.1.36
