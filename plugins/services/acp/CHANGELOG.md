# @zhin.js/acp

## 0.1.12

### Patch Changes

- Updated dependencies [01f939e]
  - @zhin.js/console@3.2.6
  - @zhin.js/client@1.5.28

## 0.1.11

### Patch Changes

- Updated dependencies [51748b5]
- Updated dependencies [db2fecd]
  - @zhin.js/client@1.5.27

## 0.1.10

### Patch Changes

- Updated dependencies [e76fd8d]
- Updated dependencies [0b44f9b]
- Updated dependencies [5e2355a]
  - @zhin.js/client@1.5.26

## 0.1.9

### Patch Changes

- Updated dependencies [266f756]
- Updated dependencies [4b31380]
  - @zhin.js/console@3.2.5
  - @zhin.js/tool@1.1.43
  - @zhin.js/client@1.5.25

## 0.1.8

### Patch Changes

- Updated dependencies [f3d8023]
- Updated dependencies [feccc90]
- Updated dependencies [02deb8d]
  - @zhin.js/console@3.2.4
  - @zhin.js/client@1.5.24
  - @zhin.js/tool@1.1.42

## 0.1.7

### Patch Changes

- a596d27: 官方插件的回复不再按消息模板展开：回复里带的用户输入和外部接口文字按原文发出。

  - `definePlugin()` 新增 `messageTemplates`（默认 `true`）；写 `false` 后该插件发出的所有文字按原文发送。除 `group-suite` 外的官方插件都已关闭。
  - 命令报错、`UserFacingError` 文字、菜单提示、会话管理和功能设置命令的回复，以及定时任务中除 `template` 模式外的输出，都按原文发送；Agent 的 `thinkingMessage` 与 `errorTemplate` 也不再展开 `${…}`（`{error}` 照常替换）。
  - 出站中间件改写消息并加入组件时，已经展开过的文字不再被二次展开。
  - 新增 `literalText()`；`zhin new` 生成的插件默认带 `messageTemplates: false`。
  - 需要同时升级 `zhin.js` 和插件才会生效。仍使用模板的第三方插件，回复里引用的外部文字要用 `untrustedContent()` 单独分段，或关闭模板。
  - @zhin.js/console@3.2.3
  - @zhin.js/tool@1.1.41
  - @zhin.js/client@1.5.23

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
