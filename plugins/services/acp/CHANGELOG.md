# @zhin.js/acp

## 0.1.6

### Patch Changes

- 8a98271: chore(deps): upgrade chalk 6, cross-spawn 8, dotenv 18, entities 9, he 2, marked 18, shiki 4 and string-width 9, and align lucide-react on 1.x
- 9255720: chore(deps): develop and test with Vitest 5; no runtime change
- Updated dependencies [8a98271]
  - @zhin.js/logger@1.3.4
  - @zhin.js/console@3.2.2
  - @zhin.js/tool@1.1.40
  - @zhin.js/client@1.5.22

## 0.1.5

### Patch Changes

- Updated dependencies [240a9df]
  - @zhin.js/logger@1.3.3
  - @zhin.js/console@3.2.1
  - @zhin.js/tool@1.1.39
  - @zhin.js/client@1.5.21

## 0.1.4

### Patch Changes

- Updated dependencies [e788819]
  - @zhin.js/client@1.5.20

## 0.1.3

### Patch Changes

- b9c4e0c: `@zhin.js/page` and `@zhin.js/layout` are merged into `@zhin.js/console` and removed. Their providers are now the named providers `page` and `layout` of `@zhin.js/console` (subpaths `@zhin.js/console/feature/page` and `@zhin.js/console/feature/layout`, Node only): reference them as `{ "package": "@zhin.js/console", "feature": "page" }` in `zhin.features`, and import `definePage` from `@zhin.js/console/plugin` (`zhin doctor` / `zhin migrate` rewrite `@zhin.js/page` imports there). The wire-contract entries (`@zhin.js/console`, `/plugin`, `/entries`) still import nothing; only the `/feature/*` subpaths use `@zhin.js/kernel`, now the package's single dependency.

  Official plugins and adapters with Console pages depend on `@zhin.js/console` instead of the two removed packages, and new projects from `create-zhin-app` no longer install them.

- Updated dependencies [b9c4e0c]
- Updated dependencies [3fb6992]
  - @zhin.js/console@3.2.0
  - @zhin.js/tool@1.1.38
  - @zhin.js/client@1.5.19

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
