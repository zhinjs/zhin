# @zhin.js/adapter-process

## 1.3.40

### Patch Changes

- b6a0f56: 适配器设置里的字段说明补齐中文：sandbox、telegram、discord、qq、飞书、钉钉等 20 个适配器原来只有英文的字段，在中文 Console 里显示中文名称和说明，英文界面仍显示原来的英文；iPad 微信、QQ、ICQQ 缺的英文说明也已补上。「禁用的命令」现在显示中文字段名，不再显示 `disabledCommands`；「命令前缀」的字段名不再带上半截说明。
- 57bfa7e: 没有 `endpoint.operate` 权限的身份（例如内置「只读」角色）打开 Sandbox 试聊时，页面会说明当前身份只能查看、发消息需要什么权限，并禁用输入框、示例和附件按钮；被 Host 拒绝后不再无限重连，可点「重新检查权限」恢复。权限规则不变。
- Updated dependencies [01f939e]
  - @zhin.js/adapter@1.6.29
  - @zhin.js/core@1.16.10
  - @zhin.js/console@3.2.6
  - @zhin.js/client@1.5.28
  - @zhin.js/http@1.9.10

## 1.3.39

### Patch Changes

- Updated dependencies [af9b616]
  - @zhin.js/http@1.9.9

## 1.3.38

### Patch Changes

- Updated dependencies [5539398]
  - @zhin.js/adapter@1.6.28
  - @zhin.js/core@1.16.9

## 1.3.37

### Patch Changes

- @zhin.js/core@1.16.8

## 1.3.36

### Patch Changes

- Updated dependencies [51748b5]
- Updated dependencies [db2fecd]
  - @zhin.js/client@1.5.27

## 1.3.35

### Patch Changes

- ee1fd4c: 补齐适配器页面词典里缺失的英文翻译：英文界面下，账号卡片、菜单、表单和错误提示中原本因缺少翻译而显示中文的文案改为英文。
- 51089e1: 修复适配器页面几处显示和行为错误：飞书、企业微信账号表单的高级选项折叠栏显示标题；Slack 账号启动失败时，卡片显示实际原因；Telegram 替换一个已启用但启动失败的账号后，会自动启动新账号；Console 语言既不是中文也不是英文时，B 站直播、钉钉、Milky、QQ、Satori、微信公众号、微信 iLink 页面显示中文，不再报错。
- Updated dependencies [e76fd8d]
- Updated dependencies [0b44f9b]
- Updated dependencies [5e2355a]
- Updated dependencies [da745d6]
- Updated dependencies [d759940]
- Updated dependencies [b11da3e]
- Updated dependencies [9ebcb90]
  - @zhin.js/client@1.5.26
  - @zhin.js/adapter@1.6.27
  - @zhin.js/http@1.9.8
  - @zhin.js/core@1.16.7

## 1.3.34

### Patch Changes

- Updated dependencies [266f756]
- Updated dependencies [1c7f31d]
- Updated dependencies [4b31380]
- Updated dependencies [7f11750]
  - @zhin.js/http@1.9.7
  - @zhin.js/console@3.2.5
  - @zhin.js/kernel@1.8.8
  - @zhin.js/core@1.16.6
  - @zhin.js/client@1.5.25
  - @zhin.js/adapter@1.6.26

## 1.3.33

### Patch Changes

- Updated dependencies [b457d14]
- Updated dependencies [f3d8023]
- Updated dependencies [feccc90]
- Updated dependencies [5d202a0]
- Updated dependencies [02deb8d]
- Updated dependencies [dca4baf]
- Updated dependencies [feccc90]
- Updated dependencies [64f3049]
- Updated dependencies [02deb8d]
  - @zhin.js/core@1.16.5
  - @zhin.js/console@3.2.4
  - @zhin.js/client@1.5.24
  - @zhin.js/kernel@1.8.7
  - @zhin.js/adapter@1.6.25
  - @zhin.js/http@1.9.6

## 1.3.32

### Patch Changes

- a596d27: 官方插件的回复不再按消息模板展开：回复里带的用户输入和外部接口文字按原文发出。

  - `definePlugin()` 新增 `messageTemplates`（默认 `true`）；写 `false` 后该插件发出的所有文字按原文发送。除 `group-suite` 外的官方插件都已关闭。
  - 命令报错、`UserFacingError` 文字、菜单提示、会话管理和功能设置命令的回复，以及定时任务中除 `template` 模式外的输出，都按原文发送；Agent 的 `thinkingMessage` 与 `errorTemplate` 也不再展开 `${…}`（`{error}` 照常替换）。
  - 出站中间件改写消息并加入组件时，已经展开过的文字不再被二次展开。
  - 新增 `literalText()`；`zhin new` 生成的插件默认带 `messageTemplates: false`。
  - 需要同时升级 `zhin.js` 和插件才会生效。仍使用模板的第三方插件，回复里引用的外部文字要用 `untrustedContent()` 单独分段，或关闭模板。

- Updated dependencies [d6f6d7c]
- Updated dependencies [801ea11]
- Updated dependencies [a596d27]
  - @zhin.js/kernel@1.8.6
  - @zhin.js/core@1.16.4
  - @zhin.js/http@1.9.5
  - @zhin.js/console@3.2.3
  - @zhin.js/adapter@1.6.24
  - @zhin.js/client@1.5.23

## 1.3.31

### Patch Changes

- 8a98271: chore(deps): upgrade chalk 6, cross-spawn 8, dotenv 18, entities 9, he 2, marked 18, shiki 4 and string-width 9, and align lucide-react on 1.x
- 9255720: chore(deps): develop and test with Vitest 5; no runtime change
- Updated dependencies [8a98271]
  - @zhin.js/logger@1.3.4
  - @zhin.js/http@1.9.4
  - @zhin.js/adapter@1.6.23
  - @zhin.js/core@1.16.3
  - @zhin.js/kernel@1.8.5
  - @zhin.js/console@3.2.2
  - @zhin.js/client@1.5.22

## 1.3.30

### Patch Changes

- Updated dependencies [240a9df]
- Updated dependencies [237625f]
  - @zhin.js/logger@1.3.3
  - @zhin.js/core@1.16.2
  - @zhin.js/http@1.9.3
  - @zhin.js/adapter@1.6.22
  - @zhin.js/kernel@1.8.4
  - @zhin.js/console@3.2.1
  - @zhin.js/client@1.5.21

## 1.3.29

### Patch Changes

- e788819: Plugin pages in the Console match the shell more closely. Sortable table headers line up with their cells and use the same text as other headers; a selected rail item uses the Console's one selected state; the submit button of an action dialog is solid (dangerous actions keep the red outline button), and on phones the dialog no longer leaves a gap on the right. The sandbox conversation page keeps a gap to the sidebar and top bar and uses the page panel radius. It now also follows the Console's own primary and selected colours (the send button keeps readable contrast in dark mode), and its message box shows a single focus frame instead of two.
- Updated dependencies [e788819]
  - @zhin.js/client@1.5.20
  - @zhin.js/adapter@1.6.21
  - @zhin.js/core@1.16.1

## 1.3.28

### Patch Changes

- b9c4e0c: `@zhin.js/page` and `@zhin.js/layout` are merged into `@zhin.js/console` and removed. Their providers are now the named providers `page` and `layout` of `@zhin.js/console` (subpaths `@zhin.js/console/feature/page` and `@zhin.js/console/feature/layout`, Node only): reference them as `{ "package": "@zhin.js/console", "feature": "page" }` in `zhin.features`, and import `definePage` from `@zhin.js/console/plugin` (`zhin doctor` / `zhin migrate` rewrite `@zhin.js/page` imports there). The wire-contract entries (`@zhin.js/console`, `/plugin`, `/entries`) still import nothing; only the `/feature/*` subpaths use `@zhin.js/kernel`, now the package's single dependency.

  Official plugins and adapters with Console pages depend on `@zhin.js/console` instead of the two removed packages, and new projects from `create-zhin-app` no longer install them.

- 3fb6992: Rename `@zhin.js/im-contract` to `@zhin.js/im` (package regrouping: core packages carry one-word names). The exports and the `/interaction` subpath are unchanged; the old package is removed from the repository with no re-export shell. `zhin doctor` / `zhin migrate` list `@zhin.js/im-contract` as renamed and rewrite its imports (`docs/migrations/retired-packages.md`). Dependents only switch the dependency and their imports.
- d14eaf0: The Sandbox says why a message got no reply (no command prefix, unknown command, a failed handler) and points to the command menu. Enter sends a command that is typed in full, the emoji list is only fetched when the picker opens, and the standalone page no longer suggests the bootstrap token, which it never accepts.
- Updated dependencies [f7b2ca2]
- Updated dependencies [45f7170]
- Updated dependencies [9cf4313]
- Updated dependencies [8246bb4]
- Updated dependencies [b9c4e0c]
- Updated dependencies [a0b9ba5]
- Updated dependencies [69de0ad]
- Updated dependencies [3fb6992]
- Updated dependencies [461fefd]
- Updated dependencies [d14eaf0]
- Updated dependencies [d14eaf0]
- Updated dependencies [d14eaf0]
- Updated dependencies [ece0786]
- Updated dependencies [2bd3c96]
- Updated dependencies [4c38c63]
- Updated dependencies [14027f4]
- Updated dependencies [f8f7a0a]
- Updated dependencies [cb23d26]
  - @zhin.js/adapter@1.6.21
  - @zhin.js/core@1.16.0
  - @zhin.js/kernel@1.8.3
  - @zhin.js/http@1.9.2
  - @zhin.js/console@3.2.0
  - @zhin.js/im@1.3.6
  - @zhin.js/client@1.5.19

## 1.3.27

### Patch Changes

- Updated dependencies [685715d]
- Updated dependencies [5a0774b]
- Updated dependencies [02669c6]
- Updated dependencies [b2d50f9]
  - @zhin.js/kernel@1.8.2
  - @zhin.js/adapter@1.6.20
  - @zhin.js/client@1.5.18
  - @zhin.js/core@1.15.21
  - @zhin.js/page@1.3.12
  - @zhin.js/http@1.9.1

## 1.3.26

### Patch Changes

- e549854: `@zhin.js/console-protocol`, `@zhin.js/console-contract` and `@zhin.js/contract` are merged into `@zhin.js/console` (3.1.0; the name's 3.0.x releases were an early Console service plugin): the wire contract is the main entry, the plugin Page / Layout contract is `@zhin.js/console/plugin`, and the browser entry registration types are `@zhin.js/console/entries` (the `SIDE_EVENT_*`, `INBOX_RPC` and `ENDPOINT_RPC` re-exports are gone; import them from `@zhin.js/console`). `@zhin.js/console-ui` is published as `@zhin.js/ui` with the same API and subpaths; change plugin `peerDependencies` too. The remote Console updates separately from projects: the UI library registers itself under both `@zhin.js/ui` and the old `@zhin.js/console-ui` shared-module id, and newly built plugin pages fall back to the old id on a Console that has not updated yet. Plugin page sources must import `@zhin.js/ui` and `@zhin.js/console/plugin` to build with this `@zhin.js/pagemanager`. `zhin doctor` and `zhin migrate` list the four old packages and point at each import to rewrite.
- 2d968b3: `@zhin.js/host-http` is published as `@zhin.js/http`, and `@zhin.js/host-http-contract` is merged into it as the `@zhin.js/http/contract` subpath. The API is unchanged: replace `@zhin.js/host-http` with `@zhin.js/http` (the `/node` and `/bridge` subpaths stay) and `@zhin.js/host-http-contract` with `@zhin.js/http/contract`, then drop the old dependencies. `@zhin.js/http/contract` still imports nothing outside itself, so protocol hosts and adapter webhooks can use it without loading the HTTP Host. `zhin doctor` and `zhin migrate` list both old packages and point at each import and `declare module` to rewrite.
- 9d62ed9: Implement zero-dependency isomorphic `next-intl`-style multi-language i18n across Node and Browser (ADR 0071):

  - Open BCP-47 `Locale` (`BuiltInLocale | (string & {})`) with deterministic fallback chains (`zh-HK → zh-TW → zh-CN → en`, `ja-JP → ja → zh-CN → en`, etc.)
  - Nested JSON namespaces, lightweight single-pass ICU `{var}` / `plural` / `select` formatting, and native `Intl` formatters (`createTranslator`, `createFormatter`, `formatMessage`)
  - React `IntlProvider`, `useTranslations` (static + lazy per-locale loaders), `useCurrentLocale`, and `useFormatter` in `@zhin.js/client`
  - Full zero-legacy migration of all server `createMessages` and browser `useLocale` call sites across the entire monorepo and removal of both legacy APIs

- Updated dependencies [e549854]
- Updated dependencies [f781ef9]
- Updated dependencies [43ce5b6]
- Updated dependencies [4871da2]
- Updated dependencies [2d968b3]
- Updated dependencies [9d62ed9]
- Updated dependencies [eb31ec9]
- Updated dependencies [e0b49db]
- Updated dependencies [8f326b6]
- Updated dependencies [6c864a9]
  - @zhin.js/console@3.1.0
  - @zhin.js/client@1.5.17
  - @zhin.js/page@1.3.11
  - @zhin.js/http@1.9.0
  - @zhin.js/kernel@1.8.1
  - @zhin.js/adapter@1.6.19
  - @zhin.js/core@1.15.20

## 1.3.25

### Patch Changes

- 075ecc7: Merge `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` into `@zhin.js/kernel`. The kernel is now the one base package for plugins, Feature packages and Hosts: the plugin model (plugin tree, Scope, tokens, snapshots, generations and Host contracts), the Feature provider kit (`defineFeatureProvider`, convention discovery, owner-aware projection) and the shared primitives it already had. The JavaScript runtime adapter moves from `@zhin.js/plugin-runtime/js-runtime` to `@zhin.js/kernel/js-runtime`. Every export keeps its name; rewrite `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` imports and `declare module` augmentations (such as `AdapterRegistry`) to `@zhin.js/kernel`. `zhin doctor` and `zhin migrate` list both old packages as merged and point at each import and `declare module` to rewrite. `zhin.js` re-exports the whole kernel.
- Updated dependencies [607e9b2]
- Updated dependencies [075ecc7]
- Updated dependencies [b528523]
  - @zhin.js/kernel@1.8.0
  - @zhin.js/adapter@1.6.18
  - @zhin.js/console-contract@1.5.3
  - @zhin.js/console-protocol@1.10.11
  - @zhin.js/core@1.15.19
  - @zhin.js/host-http@1.8.19
  - @zhin.js/page@1.3.10
  - @zhin.js/client@1.5.16

## 1.3.24

### Patch Changes

- @zhin.js/core@1.15.18

## 1.3.23

### Patch Changes

- Updated dependencies [ff7f2fd]
  - @zhin.js/adapter@1.6.17
  - @zhin.js/core@1.15.17
  - @zhin.js/host-http@1.8.18

## 1.3.22

### Patch Changes

- Updated dependencies [986d64a]
  - @zhin.js/adapter@1.6.16
  - @zhin.js/core@1.15.16

## 1.3.21

### Patch Changes

- 6f49f4f: Second-wave V8 heap memory optimizations:
  - Emit pure ASCII JS bundles (`charset: 'ascii'`) so V8 stores `Script.source` as 1-byte Latin1 instead of 2-byte UTF-16 (~5–6 MB saved across Zhin packages).
  - Transpile local `.tsx`/`.jsx` files directly in `@zhin.js/runtime`'s shared ESM loader hook without `tsx/esm/api` namespace cloning (`?tsx-namespace=...`), eliminating duplicate `node_modules` loading and inline base64 source map bloat (~8–12 MB saved).
  - Bundle the remaining 7 core packages (`@zhin.js/database`, `@zhin.js/adapter`, `@zhin.js/command`, `@zhin.js/host-http`, `@zhin.js/gateway`, `@zhin.js/runtime`, `@zhin.js/plugin-runtime`) with `bundle-package.mjs` (~4–5 MB saved).
- Updated dependencies [6f49f4f]
  - @zhin.js/adapter@1.6.15
  - @zhin.js/core@1.15.15
  - @zhin.js/host-http@1.8.17
  - @zhin.js/page@1.3.9
  - @zhin.js/feature-kit@1.1.28

## 1.3.20

### Patch Changes

- 2a9d269: 大幅降低生产实例 V8 堆内存基线占用：
  - 核心包与官方插件打包脚本（`scripts/bundle-package.mjs`）开启完整 `minify`（空白、语法与标识符压缩）并移除 `keepNames` 与注释，保留外部 `.map` source map 供排错还原；新增对官方插件约定目录入口（`plugin.ts`、`commands/`、`adapters/` 等）及 `--entry` 独立子进程脚本的自动支持。
  - 将 `@zhin.js/core`、`@zhin.js/ai`、`zhin.js` 以及全部 57 个官方插件接入 `bundle-package.mjs`，并同步在 `scripts/build-plugin-runtime-entries.mjs` 中为全部官方插件的运行时入口开启 `minify` 与外部 `.map`。
  - `@zhin.js/plugin-idiom-chain` 与 `@zhin.js/plugin-word-riddle` 改为首次使用指令时按需懒加载词典/字库，并支持 30 分钟空闲自动释放缓存池，消除启动即常驻的 ~16.7 MB / 35.6 万个词典活对象。
- Updated dependencies [97d1aba]
- Updated dependencies [2a9d269]
- Updated dependencies [59c53a2]
  - @zhin.js/adapter@1.6.14
  - @zhin.js/core@1.15.14
  - @zhin.js/host-http@1.8.16
  - @zhin.js/console-protocol@1.10.10
  - @zhin.js/client@1.5.15

## 1.3.19

### Patch Changes

- Updated dependencies [5e5da1e]
  - @zhin.js/core@1.15.13
  - @zhin.js/host-http@1.8.15
  - @zhin.js/console-protocol@1.10.9
  - @zhin.js/page@1.3.8
  - @zhin.js/adapter@1.6.13
  - @zhin.js/feature-kit@1.1.27
  - @zhin.js/client@1.5.14

## 1.3.18

### Patch Changes

- Updated dependencies [9871d4f]
- Updated dependencies [175b82e]
- Updated dependencies [085f9c1]
- Updated dependencies [dbeb74d]
- Updated dependencies [07b2f9b]
  - @zhin.js/console-protocol@1.10.8
  - @zhin.js/host-http@1.8.14
  - @zhin.js/core@1.15.12
  - @zhin.js/adapter@1.6.12
  - @zhin.js/client@1.5.13

## 1.3.17

### Patch Changes

- Updated dependencies [1333036]
- Updated dependencies [9dafeea]
- Updated dependencies [553e666]
  - @zhin.js/client@1.5.12
  - @zhin.js/adapter@1.6.11
  - @zhin.js/core@1.15.11
  - @zhin.js/host-http@1.8.13

## 1.3.16

### Patch Changes

- Updated dependencies [ff77021]
- Updated dependencies [90f95fc]
- Updated dependencies [5c4911e]
  - @zhin.js/console-protocol@1.10.7
  - @zhin.js/adapter@1.6.10
  - @zhin.js/core@1.15.10
  - @zhin.js/host-http@1.8.12
  - @zhin.js/client@1.5.11

## 1.3.15

### Patch Changes

- 3a8c0a0: Fix onboarding workbenches, secret metadata, error diagnostics, and schema decoupling across official adapters:

  - **Slack**: decouple `endpoints` in `schema.json` and add conditional `socketMode` credential requirements; preserve real Slack `PlatformError` auth/API codes in `socket-error.ts` without leaking raw URLs/tokens; fix migration-on-add auto-start, auto-start on `endpoint-replace`, blank secret reuse on edit/replace, automatic polling for settling accounts, and mode-specific field visibility/submission.
  - **Weixin-iLink**: allow empty `botToken` in `WeixinAccountForm` so accounts can be created and authenticated via QR-code login.
  - **WeCom**: mark `agentSecret`, `token`, and `encodingAESKey` (but not `corpId`) as `secret: true`, and allow leaving unchanged saved secrets blank on replace without blanking `corpId`.
  - **DingTalk**: pass `instanceId` from `endpoint-add` result when auto-starting newly added accounts.
  - **Telegram**: omit residual `webhook.*` fields in Polling mode and allow leaving `token` blank on edit/replace.
  - **Discord / Lark / OneBot 11 / OneBot 12**: mark true secret fields with `secret: true` in `console-spec.ts`.
  - **All official adapters**: remove top-level `required: ["endpoints"]` and `endpoints.minItems: 1` from `schema.json` so global plugin config can be saved when accounts are managed in SQLite.

- Updated dependencies [a9876f2]
- Updated dependencies [e0540e5]
  - @zhin.js/host-http@1.8.11
  - @zhin.js/adapter@1.6.9
  - @zhin.js/client@1.5.10
  - @zhin.js/core@1.15.9

## 1.3.14

### Patch Changes

- ce9129f: Support sanitized rich `segments` in live `message.receive` SSE events and `inbox.messages` RPC responses, allow bounded raster `data:image/` URLs on echoed image segments, map legacy `base64://` media URLs to `kind: 'base64'` for untrusted media validation, spool ICQQ `file` attachments with `data:` / `base64` payloads while preserving safe filenames, expose read-only `endpoint.resolve_forward` Console RPC (ADR 0049 `endpoint.view`), and support canonical `entries` in Sandbox `renderForward`.
- Updated dependencies [4689513]
- Updated dependencies [ce9129f]
- Updated dependencies [60f7428]
- Updated dependencies [9dc8cae]
  - @zhin.js/core@1.15.8
  - @zhin.js/host-http@1.8.10
  - @zhin.js/console-protocol@1.10.6
  - @zhin.js/page@1.3.7
  - @zhin.js/adapter@1.6.8
  - @zhin.js/feature-kit@1.1.26
  - @zhin.js/client@1.5.9

## 1.3.13

### Patch Changes

- 70fc901: The Sandbox endpoint lists the group conversations opened on it (`endpoint.groups`), so the Console's 「群聊插话 → 只在这些群」 picker can offer Sandbox groups (console#64 `ambient-picker-stale-and-sandbox`).
- 1b9ac0f: Trim verbose config schema descriptions and Console page copy across official plugins and shared runtime framework fields (`commandNamespace`, `disabledCommands`).
- 4e7eb8a: 修复 Sandbox 会话工作区布局：
  - 消息列表改为占满聊天面板全宽并与顶部栏、输入框对齐，单条消息气泡保持舒适的最大宽度（`min(calc(100% - 44px), 76%)`），内联历史错误提示条同步按全宽对齐。
  - 修复工作区根容器高度超出 Console 外壳导致的双滚动条问题，按宿主容器剩余高度自适应且 `min-height: 0; overflow: hidden`。
  - 精简空状态引导文案。
- Updated dependencies [73c5227]
- Updated dependencies [bc73e6a]
- Updated dependencies [9042cfe]
- Updated dependencies [86fac5e]
- Updated dependencies [763c74c]
- Updated dependencies [105ef01]
- Updated dependencies [7c0c5d4]
- Updated dependencies [8f962db]
- Updated dependencies [853b6ff]
- Updated dependencies [8a24f9a]
- Updated dependencies [466a747]
- Updated dependencies [0135611]
- Updated dependencies [4e08abd]
- Updated dependencies [b074f02]
  - @zhin.js/host-http@1.8.9
  - @zhin.js/core@1.15.7
  - @zhin.js/client@1.5.8
  - @zhin.js/console-protocol@1.10.5
  - @zhin.js/im-contract@1.3.5
  - @zhin.js/adapter@1.6.7
  - @zhin.js/page@1.3.6
  - @zhin.js/feature-kit@1.1.25

## 1.3.12

### Patch Changes

- Updated dependencies [5c725e8]
  - @zhin.js/host-http@1.8.8

## 1.3.11

### Patch Changes

- 473640f: Fix 6 console and plugin workbench page bugs:

  - Wrap `plugin.<id>.*` RPC payloads in `{ data }` via `pluginRpc` in `ipad-wechat` workbench so all account mutations succeed.
  - Add `referrerPolicy="no-referrer"` to external `<img>` tags in `AdapterConsolePage` (with `onError` monogram fallback) and Sandbox media/card segments.
  - Eliminate double-polling across `icqq`, `process-monitor`, `calendar`, `lottery`, and `content-moderation` workbenches.
  - Guard read-only/permission banners with `hasLoaded && !loadError` across 8 adapter workbenches so initial load and RPC errors do not display misleading permission banners.
  - Route Sandbox HTTP requests through `@zhin.js/client`'s `apiFetch`/`resolveApiUrl` and preserve reverse-proxy base path prefixes in `buildSandboxWebSocketUrl`.
  - Guard async fetches with monotonic sequence counters and unmount invalidation in `WorkroomRunsPage`, `TraceArchivePage`, `DiscordWorkbench`, `QqWorkbench`, and `icqq` workbench.

- Updated dependencies [47d35d5]
- Updated dependencies [473640f]
- Updated dependencies [89790c2]
- Updated dependencies [6bc62fe]
- Updated dependencies [bd3f014]
  - @zhin.js/adapter@1.6.6
  - @zhin.js/core@1.15.6
  - @zhin.js/client@1.5.7
  - @zhin.js/host-http@1.8.7
  - @zhin.js/console-protocol@1.10.4
  - @zhin.js/im-contract@1.3.4
  - @zhin.js/page@1.3.5
  - @zhin.js/feature-kit@1.1.24

## 1.3.10

### Patch Changes

- a64bb2c: 修复 #1250 体验巡检的三处问题：

  - **沙盒历史里的回复图片不再变成 `[raw]`**（`sandbox-history-image-as-raw`）：出站快照与回退记录共用一套「历史段投影」白名单：所有段都不保留 `platform`；严格类型只留各自字段（text 的 `text`、mention 的 `target`/`name`、reply 的 `message_id`、face 的 `id`/`name`、dice/rps 的 `result`、share 的公开 http(s) `url` 与 `title`/`description`、forward 的 `forward_id`/`title`），类型不对的字段丢弃；媒体段只保留公开 http(s) 链接（kind 不区分大小写；localhost、`*.localhost`、`*.local`、`*.internal`、单段主机名，以及环回、私网、链路本地的 IPv4 与 IPv6 地址都不算公开）及 `alt`、`name`（只取文件名）、`duration`，内联字节（`base64`、`data:`、`base64://`）、宿主路径、`file:` 链接、带账号密码的链接一律不入库，只留不带媒体的同类型段；`alt`/`name`/`title`/`description` 含 `data:`、`base64://`、`file:` 的整字段丢弃。插件写的 Core 扩展段（keyboard、markdown、card 等）照常保留，但任意层级的字符串只要像地址或路径（含 `://`、以 `/`、`./`、`../`、`~`、`\` 或盘符开头、含 `data:`/`file:`/`base64://`），就必须是公开 http(s) 链接，Markdown 行内链接与引用式定义（`[x]: 目标`）的目标同样如此；键名含 path/file/base64（不分大小写）、256 字符以上的纯 base64 字符串、非 `url` 的 `kind` 或 Buffer 出现时整段记为 `[raw]`；命名空间扩展段与 `raw()` 里的裸字符串（如 CQ 码）仍记为 `[raw]`；`raw()` 里的 record/voice 先规范成 audio，保留公开链接。端点确认后的历史快照也交给同一投影：带内联媒体的段记为不带媒体的同类型段，forward 留 `forward_id`/`title`，安全的 Core 扩展段保留——因此 HTML 光栅化成图片发出的气泡，历史里由「内容不可用」改为一张不带媒体的图片。Sandbox 回放不带媒体的段时显示「[图片（历史中不可显示）]」等说明（中英文）。已经存为 `[raw]` 的旧聊天记录无法恢复。边界：机器人作为文字发出的正文（含其中的 `data:` 或路径）按原文保留，因为用户已经看到；链接查询串里的令牌与超长文本截断不在本次处理范围。
  - **命令 `--help` 列出参数声明的 `suggestions`**（`command-help-ignores-suggestions`）：按当前语言优先使用 `suggestionsI18n`，显示为「建议值：开始、继续、退出」/「suggested: start, continue, quit」（建议值不限制输入；参数同时声明 `choices` 时两者都显示）；默认值为空字符串时不再显示「默认值：""」。所有游戏插件的 `[[action]]` 命令随之生效。
  - **二维码工具页面**（`qrcode-page-records`）：「最近生成记录」的时间按查看者本地时区显示；聊天命令、Agent 工具与 Console 统一使用默认尺寸 300px（共享常量 `QR_DEFAULT_SIZE`）；三处入口写入同一份记录，「近期生成数」与表格都计入聊天和 Agent 生成的二维码。聊天与 Agent 来源只记来源、尺寸和时间，不记内容（页面显示「聊天中生成（内容不显示）」），Console 自己生成的照旧记内容；记录不再保存图片数据，Console 生成动作当次仍返回图片；生成途中清空记录时，清空前开始的生成不会再写回列表。页面说明注明统计范围（本次运行期间最近 20 条）。

- Updated dependencies [dd6f283]
- Updated dependencies [a64bb2c]
- Updated dependencies [92fccbb]
  - @zhin.js/host-http@1.8.6
  - @zhin.js/core@1.15.5
  - @zhin.js/console-protocol@1.10.3
  - @zhin.js/page@1.3.4
  - @zhin.js/adapter@1.6.5
  - @zhin.js/feature-kit@1.1.23
  - @zhin.js/client@1.5.6

## 1.3.9

### Patch Changes

- @zhin.js/client@1.5.5

## 1.3.8

### Patch Changes

- Updated dependencies [76d47ab]
- Updated dependencies [48d337a]
- Updated dependencies [1a6cab8]
- Updated dependencies [69ce81c]
  - @zhin.js/adapter@1.6.4
  - @zhin.js/logger@1.3.2
  - @zhin.js/core@1.15.4
  - @zhin.js/host-http@1.8.5
  - @zhin.js/console-contract@1.5.2
  - @zhin.js/client@1.5.4
  - @zhin.js/page@1.3.3

## 1.3.7

### Patch Changes

- Updated dependencies [fa908f4]
  - @zhin.js/host-http@1.8.4
  - @zhin.js/core@1.15.3

## 1.3.6

### Patch Changes

- 6fdf09d: - 统一调度能力与 CLI 收口：整合 `schedule` 调度体系，新增确定性模板/工具定时任务执行、安全 `${...}` 模板表达式求值与系统运行属性暴露，精简 CLI 重复子命令。
  - 极简插件与命令开发语法糖：支持省略 `definePlugin` 的单文件顶层声明与 `command`/`component`/`handler`/`middleware`/`schedule`/`tool` 极简写法，补全完整类型推导，同步适配 `@zhin.js/testing`。
  - 修复群聊交互超时残留问题：超时或结算后的数字文本交互立即清理并重置编号，避免无关群消息反复触发「交互已过期」。
  - 全面升级 `/chat` 沙盒与内置插件 Console 页面：提供 `/chat` 路由与 WS 别名、行内所见即所得 Markdown 编辑器与前缀指令面板、三标签吸顶调试抽屉、诊断深链、账号卡片快捷会话入口与 Fresh Airy Cyan-Teal 视觉体系。
- Updated dependencies [6fdf09d]
- Updated dependencies [f87c94a]
  - @zhin.js/adapter@1.6.3
  - @zhin.js/client@1.5.3
  - @zhin.js/console-protocol@1.10.2
  - @zhin.js/core@1.15.2
  - @zhin.js/feature-kit@1.1.22
  - @zhin.js/host-http@1.8.3
  - @zhin.js/im-contract@1.3.3
  - @zhin.js/page@1.3.2

## 1.3.5

### Patch Changes

- 2d34cff: **Sandbox**：点确认卡按钮不再卡住整个连接（#1250）。

  - 同一个页面连接上的消息仍按发送顺序交给实例，但后一条只等前一条交出去（含建立「以我的聊天身份发言」身份的等待），不再等前一条处理完。之前一条消息要等到它触发的 Agent 回合结束才放行下一条，而这个回合正在等确认卡的答复：点「允许一次」后，按钮和之后发的所有消息都排在它后面，没有回显、实例也收不到，直到确认卡按「输入超时」结束。
  - 一条消息迟迟交不出去时，超过身份等待时间再加 5 秒，后面的消息照常处理，日志记一条 `sandbox_inbox_stalled`。
  - 消息没能交给实例（例如实例正在切换、入口已关闭）时，页面会在对应的卡片旁或输入旁提示失败（`sandbox_gateway_receive_failed`），不再只显示「已提交本次选择」。

- 192ac78: **Sandbox：刷新后恢复等待中的交互、切换会话不再丢回复**（#1250 b114）。

  - 刷新 Sandbox 页面后，仍在等待回答的确认卡 / 按钮交互重新出现在「待处理操作」里并可完成。以前 `GET /api/interactions/pending` 只按连接的 `owner` 读取，而 Sandbox 页面发言用的是模拟发言人（`~sim:<ID>`）或你的聊天身份，从来不是 `owner`，所以页面自己触发的交互刷新后一个也读不到，历史消息里的按钮又是只读的，交互只能等到超时。现在该接口列出当前会话里所有仍有效的交互（含 `answeredBy: 'anyone'`），每条只返回 `id`、`generation`、`expiresAt`、`segments` 和 `answerAs`（服务端把交互所问的对象和发出请求的连接比对后给出：`{ kind: 'anyone' }`、`{ kind: 'self' }`（问的是你自己的聊天身份）、`{ kind: 'simulated', senderId }`（模拟发言人 `~sim:<ID>`）或 `{ kind: 'other' }`（问的是别人：页面只读显示、不可点击，也不下发对方 ID）），不再返回会话引用和内部主体标记；权限不变（`endpoint.view`，只读）。页面点击恢复的交互时按它所问的发言人作答（模拟发言人就用该 ID，自己的聊天身份就用「我的聊天身份」），与发送框当前填的 ID 无关；是否接受仍由 Host 判断。已经结束的交互在历史里照旧显示为不可点（禁用样式）。
  - `ImRuntime.listPendingInteractions(conversation, generation)`：只读列出一个会话（精确匹配，会话 ID 含 `:` 也不会串到别的会话）当前所有主体的交互；`PendingUserInteraction` 新增可选 `answeredBy: 'anyone'`。
  - 一轮回复还没结束就切到另一个会话，再切回来能看到完整回复。以前一个 Sandbox 连接只收当前会话的消息，切走后这一轮剩下的流式内容和后续消息因「没有在线连接」投递失败（`not_sent`），切回来只看到一部分或看不到。`subscribe` 控制帧新增可选 `retain: true`（页面总是带上）：之后该连接仍接收之前**显式订阅过**的会话（最多 32 个），消息按帧里的 `conversation` 归到对应会话，后台会话收到新回复时会话列表显示未读数（新出现的会话第一条就计 1）。连接建立时默认的 `private` + `owner` 会话和只靠发消息进入的会话不会被保留，所以共用一个 Sandbox 账号的两个页面不会收到对方会话里的回复；后续一次不带 `retain` 的订阅会关闭保留；断线重连后保留表为空（见 README 与协议文档）。页面收到后台会话的帧只计未读、不切换当前会话，列表里没有的会话只加入列表；后台会话的帧不会刷新待处理操作，后台的错误提示和输入回声也不会改动当前视图的提示和发言人角色。不带 `retain` 的旧客户端行为不变。
  - 按 `connectionId` 读取的 Console 接口（`/api/interactions/pending`、`/api/conversations/history`、`/api/conversations/results`、`/api/conversations/outcomes`、`/api/conversations/workspaces*`）现在核对该连接是否由发出请求的同一个 Console 用户（会话或 API 令牌）打开，不是则返回 `403`（`sandbox_connection_forbidden`）。不上报连接归属的旧版 Sandbox 适配器不做该比对。
  - 对提示卡的作答（如确认卡回复 `y`）和提示卡本身，除了进程内的标记，还会在会话事件表里追加一条只追加的 `message.interaction_answered` 事件（`{ message: MessageRef }`，不改表结构）。实例重启后、或进程内 1000 条上限把旧标记挤掉后，这些消息仍不会作为背景消息进入 Agent 上下文；读取窗口之后才写入的标记按 `message_key` 补查一次。会话历史（Console）、上下文聚合与迁移都忽略这类事件。`ConversationEventReader` 新增可选 `listInteractionAnswered(refs)`。**兼容性**：已发布的旧版本读取会话事件时不校验存储行，降级后会原样读出这类事件：它不认识该类型，会把它当作一条没有正文的会话事件放进上下文投影，也无法据此排除这些作答（与升级前一样，只靠进程内标记）。这些行不需要删除：再升级回来后照常生效。本版本起，读到不认识的事件类型时跳过该行并报告 `invalid_event`，以后新增的事件类型不会再这样进入投影。

- dc9c02c: fix(sandbox,cli,permission): 第二个 Sandbox 账号不再重复回复，`/sandbox` 始终有账号接管；migrate 提示用最新 CLI 并清理旧版多写的内容；只有 Sandbox 时的 owner 提示（#1250 b116）

  - adapter-sandbox：多个账号共用一个 HTTP Host 时，`/sandbox` 路径认领表按插件拿到的 HttpHost 对象去重，而 `context.use(httpHostToken)` 每次都返回一个新的 admission 绑定外壳，两个账号都挂到了 `/sandbox`，每条消息（含 `/restart`）被处理两次。认领表改以同一 Host 共享的 token registry 为键（放在 `globalThis`，热重载后仍是同一张表），按 owner（endpoint canonical id + 账号）区分：同一 owner 跨 generation 交接时共享路径，不同插件实例里的同名账号退到 `-2`、`-3`。每个账号都挂自己的 `/sandbox/<id>`；`/sandbox` 由最早启动、仍在运行的账号挂上，它停用、删除或改名时交给仍在运行的下一个账号（按启动顺序）补挂，只要 Host 上还有 Sandbox 账号，`/sandbox` 就能连上且只由一个账号处理。`ready` 帧新增 `endpoints`（`id`、`path`、`default`），Console 会话页有多个账号时显示账号选择（按路径区分），切换后连到所选账号的路径：选择按 Host（apiBase）记在本浏览器；断线不清除选择，连续 3 次在 `ready` 前断开后先连 `/sandbox` 看 `endpoints`，确认账号不在列表里才回到 `/sandbox`。页面只连 `/sandbox` 或 `/sandbox/<段>`，段内只允许 `[A-Za-z0-9._~-]` 与合法 `%XX`，拒绝 `.`、`..`、`%2e` 与反斜杠，构造的 URL 路径必须与原路径一致。
  - cli：`zhin migrate` 在改动前比较正在运行的 CLI 与 registry 上最新的 `@zhin.js/cli`；落后时 `--dry-run` 和正式执行都只打印醒目的黄色提示，首选 `npx @zhin.js/cli@latest migrate`（或 `pnpm dlx`），并说明启用 `minimumReleaseAge` 时刚发布的版本可能装不上，然后继续执行（不中断，不影响锁定的精确版本、发布冷却和 CI）。migrate 还清理 1.9.x 多写的内容并在 dry-run 中列出：值与旧 CLI 写入完全一致的 `scripts.daemon`（改过的保留，删除时提示改用 `pnpm start` 或 `zhin start --mode production --no-watch`），以及 pnpm 发布冷却不生效的项目里 zhin 包的 `name@版本` `minimumReleaseAgeExclude` 条目（其他条目保留）。
  - permission / core / agent / zhin.js：只装了模拟适配器（按能力画像 `runtime.sandbox` 判断，新增 `isSimulationOnlyAdapterIndex`，chat owner 认领的 `simulationOnly` 也改用它）时，`/restart`、`config`、`owner@global` 指令与按钮、`/approve` 的拒绝提示改为引导在 Sandbox 打开「以我的聊天身份发言」再授予全局 owner，不再提「绑定 / 认领 <码>」（`describeGlobalOwnerRequired` / `PermitDenialOptions` 新增可选 `simulationOnly`）。

- Updated dependencies [824d264]
- Updated dependencies [cc906ef]
- Updated dependencies [c311d24]
- Updated dependencies [b94c3cc]
- Updated dependencies [0d3f57b]
- Updated dependencies [4bd27d8]
- Updated dependencies [1c7014e]
- Updated dependencies [192ac78]
- Updated dependencies [29cd4f9]
- Updated dependencies [dc9c02c]
- Updated dependencies [24de3f2]
- Updated dependencies [24de3f2]
- Updated dependencies [3759a1c]
- Updated dependencies [b499d3c]
  - @zhin.js/host-http@1.8.2
  - @zhin.js/console-protocol@1.10.1
  - @zhin.js/core@1.15.1
  - @zhin.js/im-contract@1.3.2
  - @zhin.js/adapter@1.6.2
  - @zhin.js/logger@1.3.1
  - @zhin.js/console-contract@1.5.1
  - @zhin.js/client@1.5.2
  - @zhin.js/page@1.3.1

## 1.3.4

### Patch Changes

- 8fb5872: #1250 第 87 批：角色与 Sandbox（ADR 0060 §5.4）。

  - 「以我的聊天身份发言」第一条消息即生效（sandbox-speak-as-me）：还没有 Sandbox 身份时，服务端在处理这条消息前为已登录的 Console 用户建立 `console-<用户 id>`（与 `chat-identities.simulated.ensure` 同一次写入与同一门槛），并以它发言，不再依赖页面先发 RPC。（行为变化）Sandbox 的「以我的聊天身份发言」现在与该 RPC 一样**需要 Console 权限 `self.chat-identity`**（内置角色都带）：没有时消息按模拟身份发送，回显 `asMeUnavailable: 'needs-self-chat-identity'`，页面关闭开关并说明缺这项权限。这一写能力不放在插件可读的 `chatRolesToken` 上：`@zhin.js/adapter` 新增 Root 私有（仅 Adapter Feature 投影时可读）的 `simulatedConsoleSpeakerToken` 与类型 `SimulatedConsoleSpeakerHost` / `AdapterConsoleSpeakerPort`，实例提供它，Adapter Feature 只给**受信的**模拟适配器（新增 `declaresLocalSimulation` / `isTrustedSimulationAdapter` / `isTrustedSimulationAdapterPackage` / `TRUSTED_SIMULATION_ADAPTER_PACKAGES`：能力画像声明 `runtime.sandbox` 且所属包是 `@zhin.js/adapter-sandbox`；第三方插件声明 `runtime.sandbox` 仍按模拟适配器对待，但拿不到端口）一个按所属插件绑定的 `AdapterContext.consoleSpeaker`（`ensure(conversation, principal)`）。适配器交出的 principal 不被信任其内容：`@zhin.js/host-http` 的路由新增（不在插件可见的按代绑定 Host 上的）`isHostIssuedPrincipal(value)`，按 Host 实例记录它交给路由 / socket 的 principal 对象（深度冻结），`createBridgedHttpHost` 与 Node Host（含多监听组）同样提供；实例只接受自己的 Host 交出的那个对象，适配器构造的同形对象（哪怕带全局 `iam.manage`）、拷贝或别的 Host 的 principal 一律拒绝（`not-host-issued`），不写任何人、身份或链接；之后 `self.chat-identity` 与全局 `iam.manage` 才从该 principal 判断，且只写该插件的模拟适配器、该适配器上的会话。建立失败或 10 秒内未完成时消息按模拟身份发送，回显带 `asMeUnavailable: 'identity-failed'` 与 `asMeError`；Sandbox 页面在这种情况（以及 `needs-global-iam`）下关闭开关并显示原因。同一连接上的消息按到达顺序处理；连接关闭（含 `principal-revoked`）后已排队、尚未执行的帧不再派发。
  - 不再给模拟发送者授予角色（grant-owner-to-simulated-identity-silent）：模拟适配器上只有 Console Sandbox 身份（其人链接了 Console 用户）会发言，`chat-roles.grant` 给 `sandbox-user` 这类自填 id 授予时返回 400 `simulated-identity` 并指引「以我的聊天身份发言」，聊天中的 `角色 授予` 同样拒绝（撤销照常）。「是否已有全局 owner」（认领、「需要你处理」、`zhin status`、`suggestGlobalOwner`、聊天无主提示）不再把只落在这类 id 上的 owner 授予算作有效。
  - `绑定 <码>` 免命令前缀（bind-hint-omits-command-prefix）：与 `认领 <码>` 一样在入站最早处接手（带前缀也有效）。（行为变化）**只在存在开放的绑定码时才免前缀接手**：有效码一律接手（不进会话历史、日志脱敏；群聊中作废并提示改私聊），私聊里形如绑定码的错码也接手（回复「不正确或已过期」并计数，5 次锁 10 分钟）；没有任何开放码时什么都不接手、也不计失败，`bind username`、`绑定 82345678` 与项目自己的 `绑定 <QQ号>` 之类命令照常到达命令和 Agent。被接手的消息在处理前被丢弃时，它携带的开放码作废。`@zhin.js/permission` 的全局 owner 说明改为固定的「绑定 <码>（不需要命令前缀）」，`bindCommand` / `commandPrefix` 仍接受但不再影响文案；「需要你处理」的绑定提示同步。`@zhin.js/agent`：主人 `approve` 指令的拒绝文案随之变为「绑定 <码>（不需要命令前缀）」（原为带本账号前缀的「/绑定 <码>」/「!bind <code>」），不再向 `describeGlobalOwnerRequired` 传 `commandPrefix`。
  - 只装了模拟适配器时的引导（owner-hints-dead-end-sandbox-only）：`zhin status`、启动日志、「需要你处理」的 `chat-roles.no-owner`（`state.simulationOnly`）、聊天中的无主提示，以及认领 / 绑定在模拟适配器上的拒绝文案，都改为指向「在 Sandbox 打开『以我的聊天身份发言』，再到『聊天角色』把全局 owner 授予这个身份」。每次换代（适配器增减）都会重新判断是否已有全局 owner 并刷新认领码文件与日志中的 `simulationOnly` 引导（已开放的认领码不轮换）。
  - 最近发言人（chat-recent-speakers-empty）：模拟发送者按设计不记录；`@zhin.js/console-protocol` 的 `ConsoleChatIdentitiesRecentResult` 新增 `simulatedSendersOmitted`（作用范围内的模拟适配器别名），`ConsoleChatIdentity` 新增 `simulatedSender`（模拟适配器上永不发言的 id），供 Console 显示「模拟发送者不出现在这里」，代替空列表与「90 天内没有发言」。

- 99947de: fix(1250): 共享 Sandbox 不再泄露绑定码；`attention.list` 下发 `state.simulationOnly`（第 89 批）

  - sandbox-transcript-shared-bind-code：新增 `redactChatIdentityBindText` / `isChatIdentityBindText`（`@zhin.js/kernel`，经 `@zhin.js/core` / `zhin.js` 导出），按形态（「绑定 / bind」后只有一个形如绑定码的参数：8 位绑定码字母表，至少含一位数字（绑定码生成时总含数字，无数字则重抽），至多用空白或 `-` 拆成两段；带不带命令前缀）把绑定消息改成 `绑定 ***`，不看码是否仍有效；`bind username`、`绑定 ABCDEFGH`、`BIND ME PLEASE` 等照常保留，形如绑定码的参数（如 `绑定 23456789`）在 Sandbox 中也会被改写。Sandbox 端点在回显、广播、日志、`platform.receive` 与交给 Runtime 之前就脱敏，发送者气泡由回显替换为脱敏文本；Core 会话记录、`receive` / `dispatch_miss` 日志、Agent 会话消息与 trace 写入时按形态兜底；会话历史接口回放时再脱敏一次，覆盖已落盘的旧记录。认领码行为不变。
  - `chat-roles.no-owner` 的「需要你处理」条目下发 `state: { simulationOnly }`（`ConsoleAttentionItem.state` / `ConsoleAttentionItemState`，可选字段），供 Console 显示「打开 Sandbox」（客户端后续接入，目前尚无消费方）；revision 计算不变。
  - ADR 0060 与中英文文档记录后续项「沙盒会话按 Console 用户隔离」。

- Updated dependencies [8fb5872]
- Updated dependencies [1bbed63]
- Updated dependencies [99947de]
- Updated dependencies [d2ca29a]
  - @zhin.js/adapter@1.6.1
  - @zhin.js/host-http@1.8.1
  - @zhin.js/console-protocol@1.10.0
  - @zhin.js/core@1.15.0
  - @zhin.js/client@1.5.1

## 1.3.3

### Patch Changes

- 0899424: 私聊里发起人自己按原文存下的消息不再算作外部内容来源（zhinjs/zhin#1250 `own-unhandled-message-counts-as-background`，ADR 0067 D8）。

  - 行为变化：私聊里本回合发起人自己更早发的、没被处理的纯文本消息（例如不是指令的 `/clear`）再以背景消息出现时，不再让回合算作「读过外部内容」，之后建定时任务不再因此要求确认。只认声明了 `messaging.inboundTextAuthoredBySender` 的适配器、同一平台、同一 endpoint、同一会话里与发起人同一 sender id（发起人来源须为 `human`）、带核心入站原文证据的 `message.created`；未声明能力的适配器、带转发标记的消息、群聊、频道、别人发的、带引用 / 转发 / 媒体 / @、被改写或缺少证据的消息照旧计来源。
  - 行为变化：清空与 `<指令前缀>reset` 的固定回复按原文送达时，以带 `key:` 前缀的会话键记入本会话投递记录，下一回合不把它算作背景来源（`/clear`、`/reset`、`/new` 本身的处理见同批 b67 changeset：直接清空本会话上下文）。
  - `@zhin.js/adapter`（新增公开能力位）：能力画像 `messaging` 新增 `inboundTextAuthoredBySender`，声明本适配器入站的文本段都是发送者亲笔（转发、引用、卡片表示为非文本段、`replyTo` 或 `forwarded` 标记）；没声明按不保证处理。
  - `@zhin.js/im-contract`：`ConversationMessage` 新增可选 `inboundTextDigest`，`ConversationContextBlock` 新增可选 `inboundActorId` / `inboundTextDigest`。
  - `@zhin.js/core`（新增公开字段）：`IncomingMessage` 新增可选 `forwarded`；`ConversationRuntime` 构造参数新增可选 `{ evidenceKey }`，`recordIncoming` 新增可选第三个参数 `{ textAuthoredBySender }`。入站链按适配器画像传入声明；只对声明了能力、有发送者、无转发标记、无引用、纯文本（纯文本视图与文本段一致、非空）且未被认领码脱敏改动的入站消息写原文证据。证据是以实例进程内随机密钥计算的 HMAC-SHA256，绑定会话、消息、发送者 id 与原文；聚合背景块时按存储内容重算核对后才给出，进程重启后旧证据失效。发送者 id 去掉首尾空白后存储。
  - `@zhin.js/adapter-telegram`：转发（`forward_origin` 与旧版 `forward_*`）、自动转发、inline bot 结果（`via_bot`）、跨会话引用（`external_reply`、`quote`）的入站消息带 `forwarded: true`；新增导出 `isTelegramRelayedMessage`；声明 `inboundTextAuthoredBySender`。
  - `@zhin.js/adapter-onebot11`、`@zhin.js/adapter-napcat`：CQ 字符串上报格式下，`[CQ:reply,id=…]` 解析为 `replyTo`；串里出现 reply 以外的 CQ 码（at、face、卡片、转发、markdown、媒体等）、不合规的方括号，或 `message` 与 `raw_message` 不一致时，入站消息带 `forwarded: true`，不写原文证据（失败关闭）。NapCat 不再把原始 CQ 串包成单个文本段，纯文本视图改为剥掉 CQ 码后的文本，与 OneBot11 一致（判定见 `src/protocol.ts` 的 `inspectCqString` / `isCqStringRelayed`）。
  - `@zhin.js/adapter-sandbox`、`@zhin.js/adapter-onebot11`、`@zhin.js/adapter-napcat`、`@zhin.js/adapter-discord`：核实入站转发 / 引用 / 卡片都不以纯文本段出现后声明 `inboundTextAuthoredBySender`。

- 49f9042: 统一显示语言类型、语言解析与列表分隔（zhinjs/zhin#1250 第 77 批）。

  - 新增：`@zhin.js/plugin-runtime` 导出 `formatList(locale, items, { separator? })`（`list` 默认 `、` / `, `，`comma` 为 `，` / `, `，`semicolon` 为 `；` / `; `；只拼接，英文不加 `and`），经 `zhin.js` 主入口与 `zhin.js/i18n` 再导出；`queryLocale()` 严格解析 `?locale=`；`projectLocale()` 从 `@zhin.js/core/runtime` 移入（core 不再导出）。
  - 命令的语言回退改走与消息相同的项目语言（先取 generation 投影的项目语言，再取根配置 `locale`）；之前命令只读根配置。消息自带的语言不合法时回退项目语言，而不是固定的 `zh-CN`。
  - Console 接口：`/conversations/workspaces/commands`、`/conversations/outcomes`、`/entries`、`/console/api/pages`、Console 首页与插件市场搜索的 `?locale=` 之前把非法值当作中文（或忽略），现在与任务、权限说明接口一样严格：不支持或重复的值返回 400（`invalid_locale`）。缺省行为不变。400 响应由 `@zhin.js/host-http` 新增导出的 `invalidLocaleResponse()` 统一给出（实例路由与插件市场共用，错误文案中英文一致：`locale 只能是 zh-CN 或 en（locale must be zh-CN or en）`；插件市场之前只有英文）。页面标题按 `titleI18n[locale]` 精确取值：`titleI18n` 的键只能是 `zh-CN` / `en`，不再按 `zh` / `en-US` 等前缀或其他键猜测。
  - 删除别名类型（不留兼容）：`@zhin.js/client` 的 `PluginUiLocale`（改为再导出 `@zhin.js/console-protocol` 新增的 `ConsoleLocale`），`@zhin.js/console-contract` 的 `PageKeywordLocale` 与 `DeclarativeUiLocale`（合并为本包零依赖的 `ConsoleLocale`），`@zhin.js/page` 对这两个类型的再导出；内部别名 `PlatformGuidanceLocale`、`CreateLocale`、`SandboxLocale`、`AdapterConsoleLocale` 一并删除。其余内联的 `'zh-CN' | 'en'` 改用 `Locale` / `ConsoleLocale`。
  - 语言判定改用 `resolveLocale()`：Agent 未执行工具提示与协作补充文案不再按 `en` 前缀猜测（`en-US` 之类的值回退中文；实际传入的都是已解析的语言）；系统提示的平台说明在缺少语言时改为中文（之前英文）；重启回执、消息结局文案、create-zhin、ICQQ 辅助脚本、成语接龙动作词同样改用统一解析。成语接龙的开局动作词（`chainStartAction`）之前把任何不以 `zh` 开头的值（如 `en-US`、`fr`）当作英文、给出 `pinyin` / `char`；现在只有 `en` 给出英文，其余不支持的值与缺省一样回退中文的「同音」/「同字」（`zh-CN` 与 `en` 不变）。B 站与掘金 Console RPC 删除各自的 `localeOf`。
  - 列表分隔统一用 `formatList`，输出不变：命令建议、回复兜底的工具列表、工具审批卡、群规豁免、账号命令字段、Console 提醒、地震订阅地区与数据源告警、游戏大厅、轮盘、文字冒险、猜词选项、内容审核动作、网络工具与 RSS 任务详情。`@zhin.js/command` 与 Agent 文案表中的分隔符条目（`suggestionSeparator`、`toolSeparator`、`listSeparator`、`detailSeparator`、猜词 `separator`）删除。

  `@zhin.js/console-ui`：仅补充 `ConsoleUiLocale` 与 `resolveConsoleUiLocale` 的说明注释（本地声明的理由、为何对浏览器语言标签保持宽松），行为不变。

- 58ce469: #1250 第 80 批：小型去重，统一多轨实现。

  - **重试、退避与可中断等待**：`@zhin.js/plugin-runtime` 新增 `sleep(ms, signal?)`（中止时清理计时器并以 `signal.reason` 拒绝）、`parseRetryAfterMs()`（解析秒数与 HTTP 日期：接受小数秒、`.5`、`5.` 与前导 `+`；负数、`1e3`、`0x10` 等非法值返回 `undefined`，AI 路径遇到这类值退回普通退避）和 `computeBackoffDelay()`（指数退避，默认等量抖动，可选对称抖动比例），插件经 `zhin.js` 导入。AI Provider 重试、OAuth 刷新冷却、适配器启动重试、地震与网络工具插件的 HTTP 重试、B 站直播 / QQ 扫码 / Telegram 轮询 / 微信 iLink 的等待全部改用它们；`@zhin.js/kernel` 删除不支持中止的 `sleep`，`@zhin.js/ai` 不再导出 `computeBackoffDelay` / `parseRetryAfterMs`，地震、网络工具和微信 iLink 插件不再导出各自的副本。
  - **HTML 转义**：`@zhin.js/plugin-runtime` 新增 `escapeHtml()`（转义 `& < > " '`），AI 输出、Console 页面外壳、`segment.escape`、链接海报和日历回调页改用它；`@zhin.js/pagemanager` 不再导出自己的 `escapeHtml`。`@zhin.js/jsx` 因只依赖 IM 契约保留同一实现，由契约测试锁定一致。
  - **`MarkdownView`**：`@zhin.js/components` 的 `Markdown` 组件改名为 `MarkdownView`（`MarkdownProps` → `MarkdownViewProps`，主题组件名同步），与 `zhin.js/jsx` 输出 Markdown 消息段的 `Markdown` 标签区分，不保留旧名。
  - **会话键**：`@zhin.js/console-protocol` 新增四段会话键 `parseConversationSessionKey()` / `formatConversationSessionKey()` / `isHashedSessionKey()`，网关用量统计（`parseSessionKey` 改名为 `sessionAddressOf`；endpoint 段为空的会话键照常解析，三段键只给出 platform）、实例的聊天记录与收件箱校验、沙盒页面都改用它。功能会话键在 plugin-runtime 与 console-protocol 中各保留一份（两者都是零依赖契约），由契约测试锁定语法、转义与错误文案一致。
  - **聊天角色导出格式**：`@zhin.js/console-protocol` 新增 `CHAT_ROLES_EXPORT_FORMAT`、`CHAT_ROLES_EXPORT_VERSION`、`CHAT_ROLES_BACKUP_DIRECTORY_SEGMENTS`、`chatRolesBackupFileName()` 与 `isConsoleChatRolesExport()`，`zhin chat-roles export|import` 与实例的导出、导入和迁移前备份共用；实例导入现在与 CLI 一样要求四个列表都存在。

- Updated dependencies [0899424]
- Updated dependencies [7f39b10]
- Updated dependencies [637383b]
- Updated dependencies [50b577d]
- Updated dependencies [49f9042]
- Updated dependencies [a05eb73]
- Updated dependencies [ee51324]
- Updated dependencies [58ce469]
- Updated dependencies [d3aae4d]
- Updated dependencies [74eb13a]
- Updated dependencies [45dcb9e]
- Updated dependencies [a5ac09e]
- Updated dependencies [884d827]
  - @zhin.js/core@1.14.0
  - @zhin.js/im-contract@1.3.1
  - @zhin.js/adapter@1.6.0
  - @zhin.js/console-protocol@1.9.0
  - @zhin.js/client@1.5.0
  - @zhin.js/console-contract@1.5.0
  - @zhin.js/page@1.3.0
  - @zhin.js/host-http@1.8.0
  - @zhin.js/feature-kit@1.1.21

## 1.3.2

### Patch Changes

- Updated dependencies [dff78e6]
- Updated dependencies [23eb6ef]
  - @zhin.js/host-http@1.7.1
  - @zhin.js/core@1.13.1
  - @zhin.js/client@1.4.2

## 1.3.1

### Patch Changes

- Updated dependencies [7131501]
- Updated dependencies [1414572]
- Updated dependencies [c7f6285]
- Updated dependencies [4c8f617]
- Updated dependencies [257d289]
  - @zhin.js/core@1.13.0
  - @zhin.js/adapter@1.5.0
  - @zhin.js/host-http@1.7.0
  - @zhin.js/client@1.4.1

## 1.3.0

### Minor Changes

- 661cc7c: ADR 0064 P1：Sandbox 全能力渲染与回归守卫（含 P1b 非段能力）。

  - `@zhin.js/core`：新增出站段目录 `OUTBOUND_SEGMENT_CATALOG`（类型名、所属 `messaging.segments.*` 能力、最小合法示例、归一后的类型），canonical 校验的 Core 扩展类型与 IM 投递过滤 `segmentsForImDelivery` 改为从目录派生，三处名单不再漂移；`card` 因此成为 IM 可见段（AI 出站段中的 `card` 不再被过滤）。`html: 'direct'` 的端点收到的 HTML 段没有 `width` 时，Core 盖章设计宽度 540（与 `image` 端点渲染图片的宽度一致，D5）。
  - `@zhin.js/adapter`：能力画像 `messaging` 新增 `streaming: { mode, formats? } | false`（`mode` 与端点 `EndpointStreaming.mode` 同名：native / draft / card / edit，`none` 表示不流式；`formats` 为 text / markdown），可按会话类型声明，运行期只能收窄。装配期比较画像与端点 spec 的流式声明，不一致时记 `profile_streaming_mismatch` 警告（D11：先告警，P4 后改为装配失败）。新增导出 `profileStreamingMismatch()` 与类型 `ProfileStreamingMode`。
  - `@zhin.js/client`：Markdown 解析器补齐行内图片 `![alt](src)`、嵌套行内格式（链接里的粗体、强调里的链接、`***粗斜体***`、徽章 `[![]()]()`）与嵌套列表；行内扫描改为不回溯的单遍扫描，未闭合的定界符保持线性。图片只接受 http(s) / blob 与栅格图片 base64 data URL（与媒体段同一白名单，拒绝 SVG 与脚本类型），不安全的链接与图片地址原样显示为文字，仍不注入任何原始 HTML。`MarkdownInline` 新增 `image` 与可选 `children`（`value` 始终是纯文本，忽略 `children` 的调用方仍可读），列表项新增可选 `children`；新增导出 `safeMarkdownImageSrc` 与类型 `MarkdownListItem`。IM 可见段补 `card`。
  - `@zhin.js/adapter-sandbox`：页面的段渲染拆到 `pages/index/segments/`，导出覆盖整个出站段目录的 `SANDBOX_SEGMENT_RENDERERS`；新增文件卡片（名称、大小、下载链接；base64 以 `application/octet-stream` 下载，不渲染）、链接卡片、本地生成的二维码（与 Core 同一库，SVG，不联网）、TTS（浏览器朗读）；音乐卡片的 `audio` 可直接播放；HTML 卡片没有宽度时按 540 设计宽度排版再等比缩放；合并转发里的段用同一套渲染器显示。兜底渲染只用于历史数据与第三方命名空间段，开发构建中每种类型告警一次。画像声明 `messaging.streaming`（native，text / markdown）、`mention: { user, all }`、`quote`。P1b：端点 control 端口以 `recall` / `edit` / `reaction` 帧实现撤回（含他人消息）、编辑与表情回应（可取消），画像与 `actions` 同步声明，页面就地应用并持久化表情回应；没有在线页面时与发送一样返回未执行。新增依赖 `qrcode`（Core 已依赖，不增加安装体积）。朗读一条 TTS 消息时不会再被另一条消息的清理停掉；畸形的 card / keyboard 数据（`null` 条目、非数组的 rows）跳过该条目，不再让整个页面渲染失败。有设计宽度的 HTML 卡片（如 1080px 的指令菜单）按消息栏可用宽度缩放：iframe 改为绝对定位，不再参与外层宽度计算，所在气泡占满消息栏，页面不再被撑宽（#1250 `command-menu-unreadable-in-sandbox`）。
  - `@zhin.js/adapter-lark` / `-qq` / `-slack` / `-telegram`：画像声明 `messaging.streaming`，与端点已有的流式实现一致（飞书 card、QQ 单聊 native、Slack native、Telegram 私聊 draft），避免新的装配期不一致告警。
  - Sandbox 交互与真实平台一致（#1250 评论 6910730259）：
    - `sandbox-action-button-id-dropped`：点击按钮发出的 action 段原先用 payload 顶替了按钮自己的 `id`，按按钮 id 识别按钮的插件（如 `activity:<id>:<n>`）在 Sandbox 里失效。现在与平台回调一致，`id` 是按钮 id、`payload` 是 payload（按钮没有 id 时才退回 payload）。
    - `sandbox-submitted-without-feedback`：「已提交本次选择」只表示已送达。网关处理入站失败（`sandbox_gateway_receive_failed`）时端点把错误推回页面，显示在被点击的卡片旁；页面按消息结局（`/api/conversations/outcomes`）跟踪这次点击，`internal_error` 等失败显示为错误，一段时间内机器人既没有回复也没有结局时提示「没有收到机器人的处理结果」。同一张卡片上的多个按钮点一次后不再全部置灰（只有审批提示仍是单选），已点过的按钮带勾号。

- 4760a96: Sandbox 支持上传本地文件（ADR 0064 增补 I1，#1250 第 43 批）：图片、语音、任意文件可以拖放、粘贴或用按钮选择，上传后以签名地址发进会话，入站段与其他平台一致（`media.kind: 'url'`）。

  - **存储**：文件存于项目的 `.zhin/sandbox/media/<端点目录键>/`，只按 128 位随机 id 命名，上传者给的文件名只进元数据，读取只认 id，不接受任何路径。元数据记录上传时的会话（端点 + 会话）、上传者、按内容嗅探的 MIME、大小与过期时间。重启后历史里的文件在有效期内仍可用。
  - **上传**：`POST /api/sandbox/media/<endpoint>?type=&id=`，原始字节，必须带 `Content-Length`，需要 `endpoint.operate`。按类型限制大小（默认图片 10 MiB、语音 20 MiB、视频与其他文件 32 MiB，单文件硬顶 64 MiB，即网关的请求体上限，要更大需要同时调大网关），配额按上传者计（默认 200 MiB）并另有端点总配额（默认 500 MiB），超额直接拒绝，不删别人的文件；另限对象个数（每个上传者 1000 个、每个端点 10000 个）。
  - **签名地址**：`/pub/sandbox-media/<dir>/<id>?exp=&sig=`，HMAC-SHA256、常量时间比较；密钥在 `.zhin/sandbox/media/secret`（0600），保留 current / previous 两把，签发只用 current。有效期默认 24 小时，最长 168 小时；删除文件立即作废它的所有链接，所有者可轮换密钥或「全部作废」。
  - **下载**：Console 页面经 `GET /api/sandbox/media/<endpoint>/<id>`（`endpoint.view`，且必须是文件所属的会话）显示文件；`/pub/sandbox-media` 默认关闭（`media.publicDownload: false`），开启后仍需有效、未过期的签名，来源地址从不作为授权依据。SVG、HTML 等非图片 / 音视频文件一律以附件下载，带 `X-Content-Type-Options: nosniff`。
  - **会话绑定**：带着其他会话或他人上传的托管地址发消息会被拒绝（错误帧 `sandbox_media_rejected`）并记日志；地址只认签发时的原样（`?exp=&sig=`、规范的签名拼写）。指向本机路径的入站媒体（`media.kind: 'path'` 或 `path` / `file_path` 等旧字段）同样整条拒绝。
  - `@zhin.js/console-protocol`：`CONSOLE_HTTP_PERMISSIONS` 登记 `POST` / `DELETE /sandbox/media/*` 为 `endpoint.operate`、`GET /sandbox/media/*` 为 `endpoint.view`（只在已有常量里加条目）。
  - `@zhin.js/agent`：文件策略与 Shell 命令检查显式拒绝 `.zhin/sandbox/`（托管文件与签名密钥；`.zhin/` 原本已整体拒绝）；敏感目录名改为不区分大小写比较（macOS / Windows 上 `.ZHIN/…` 是同一目录）。
  - 本阶段插件与 Agent 还不能在进程内读取上传的文件，要等 I2（`LocalMediaSource`）；在此之前插件按网络地址下载时仍受它自己的域名白名单约束，Agent 暂时看不到上传的图片。

### Patch Changes

- 3cf5a4f: ADR 0063 P4：删除弃用期已满（至少一个 minor）的接口。按 ADR 0063 D11（所有者决定），删除走 minor，不等 major。

  `@zhin.js/client`（1.3.0 弃用）：

  - 删除 `@zhin.js/client/ui` 子路径（`exports["./ui"]`）及其 `zk-` 组件（`PluginPage`、`PageHeader`、`Button`、`Select`、`Modal`、`ConfirmButton` 等）和 `pluginUiStyles`。数据、语言、插件 ID 工具、声明式渲染器与会话选择工具从 `@zhin.js/client` 根入口导入（名字不变）；组件改用 `@zhin.js/console-ui`；页头交给页面外壳（`usePageChrome`）。
  - 删除 `adapterConsoleStyles`、`conversationPickerStyles`（弃用期内为空字符串）：删掉导入和注入它们的 `<style>`。
  - 删除 `zk-` 类名：适配器页账号编辑器不再带 `zk-account-editor-host`，宿主改用 `[data-adapter-account-editor]` 定位。
  - 蓝图与评论审批 spec 不再读取 `mark`，也不再为它告警。

  `@zhin.js/console-contract`（1.3.1 标注、随 client 1.3.0 这一轮宣布弃用）：删除 `DeclarativePageSpec.mark` 与 `CommentReviewBlueprintSpec.mark`，写了会报类型错误，删掉即可。

  `@zhin.js/console-ui`（1.1.0 弃用）：

  - 删除旧令牌别名 `--console-radius-sm/md/lg/xl/2xl`、`--console-shadow-xs/sm/md/lg/xl/panel/hover/button`、`--console-space-page-x/-y`、`--console-space-section/-stack/-card/-card-sm`、`--console-control-height-sm/-lg`、`--console-border-width`、`--console-focus-width`、`--console-duration-fast/-page`、`--console-text-caption/-code/-body-sm/-section-sm/-title-compact`、`--radius`，以及无后继的 `--console-shadow-ring`。对照：`radius-sm/md/lg/xl/2xl` → `radius-1/2/3/4/4`；`shadow-xs/button` → `elevation-0`，`shadow-sm/panel` → `card-elevation`，`shadow-md` → `elevation-2`，`shadow-lg/xl` → `elevation-3`，`shadow-hover` → `card-hover-elevation`；`space-page-x/-y` → `page-padding-inline/-block`，`space-section` → `section-gap`，`space-stack` → `stack-gap`，`space-card(-sm)` → `card-padding`；`control-height-sm/-lg` → `control-height-compact` / `control-height`；`border-width` / `focus-width` → `border-hairline` / `border-focus`；`duration-fast/-page` → `motion-fast` / `motion-base`；`text-caption/-code/-body-sm` → `text-label`，`text-section-sm` → `text-section`，`text-title-compact` → `text-title`；`--radius` → `--console-control-radius`（均带 `--console-` 前缀）。`scale.json` 的 `css.aliasTokens` 改为 `css.removedTokens`（旧名 → 新名）。
  - stylelint 规则 `console/no-deprecated-tokens` 改为报出这些已删除的名字并给出新名；`createConsoleStylelintConfig({ deprecatedTokens })` 不变。
  - 删除 `Button` 的 `variant="default"`（1.1.0 起是 `soft` 的弃用别名）：改写 `variant="soft"`，或不写 `variant`（默认就是 `soft`）。

  `@zhin.js/pagemanager`：独立页外壳的样式不再覆盖 `.zk-root` / `--zk-*`，构建时注入的 `defineCommentReviewPage` 不再把 `mark` 写进蓝图。`@zhin.js/cli`：`zhin plugin check` 第 2 条在从 `@zhin.js/client/ui` 引入 `PageHeader` / `PluginPage` 的提示中注明该子路径已在 `@zhin.js/client` 1.4.0 删除。`@zhin.js/adapter-sandbox`：按钮由已删除的 `variant="default"` 改为 `soft`，外观不变。

  第三方插件：已经构建好的插件把自己用的 `@zhin.js/client` 打进了包里，子路径和 `zk-` 的删除不会让它们失效，升级依赖重新构建时按 docs/authoring/console-pages.md「从 @zhin.js/client/ui 升级」与「ADR 0063 P4 删除的其他接口」迁移。`@zhin.js/console-ui` 由 Console 作为共享单例提供，Console 升级到 1.2 后，还在用 `variant="default"` 的按钮会退回基础样式，读旧令牌名的样式取不到组件库的值，请改成新名。

- 4ff83f3: 命名空间下的参数指令、超过 10 项的选择、猜谜与地牢远征的入口（#1250 第 37 批）。

  - `command-namespace-param-commands-swallowed`：路由顺序原先是「所有静态路由先于所有带参数段的路由」，于是只要有一条更短的静态路由（例如另一个插件或根项目里的 `60s`）能匹配开头，`60s fanyi 你好`、`60s douyin`、`60s fuel 四川` 就会被它吃掉，无参数的指令又会忽略多出来的词，日志照样是 `command_replied | executed`。现在按字面路径长度优先：字面词更多的路由先匹配，字面长度相同时静态路由仍先于参数路由。`<命名空间>` 与 `<命名空间> --help`（以及任意指令组的 `<组> --help`）列出该组下发送者能用的全部指令；某条指令的 `--help` 也列出它下面（至少多一个字面词）的子指令，参数指令不会把自己列进去。插件的 `commandNamespace` 与它自己的指令同名（命名空间 `60s` + 指令 `60s` → `60s 60s`）时，实例启动时记一条 `command_namespace_collision` 警告。
  - `select-over-10-options-no-buttons`：core 不再只给 ≤10 项的 `select` 生成按钮，所有选项都交给端点；选择提示改为「回复序号或选项名称。」，不再声称「可以点击按钮」。适配器能力画像新增可选的 `segments.interactiveLimits.maxButtons`（`@zhin.js/adapter` 新增类型 `AdapterInteractiveLimits`）：原生按钮的端点超过上限时，前 N 项保留按钮，其余选项改成紧挨按钮的序号列表（回复序号或名称照常生效；整块键盘一起登记序号，列出的序号接在按钮之后，回复「1」仍是第一个按钮）；纯文本端点照旧降级为序号列表。QQ 官方、Discord、Slack 声明 25，Telegram 声明 100；Sandbox 不设上限，按钮较多时在气泡内滚动。`@zhin.js/core` 新增导出 `resolveOutboundMaxButtons()` / `applyOutboundButtonLimit()`。该字段与 Sandbox 全能力 ADR 草案 P3 的 `interactive` 对象形式（`{ buttons: { maxTotal } }`）对应：`maxButtons` 将折进 `maxTotal`，字符串形式的 `interactive` 继续作为简写有效；本批不新增 `select` 段。
  - 猜谜（字谜 / 猜成语）：直接回复「提示」「跳过」「结束」（以及 hint / skip / end）按对应操作处理，卡片上写明可以这样回复。提示给出真实信息：成语给第 1 个字，字谜给包含答案的 4 个候选字；提示扣 3 分（分数不会低于 0）、不再清零连击，每局最多 3 次（分数为 0 时提示也不是无限免费）。「结束」（按钮或 `猜谜 quit`）公布当前题的答案并结算本局（已答题数、得分、最佳连击）。题库去掉重复的标点（「……活下去。。」）。
  - `dungeon-entry-unhelpful`：`dungeon` / `地牢远征` / `地牢` 不带参数且当前频道没有队伍时显示帮助与开局方式（`dungeon start`）；指令新增别名「地牢」。群里的卡片是整个频道共用的，所以所有人看到同一套按钮、同样的序号（大厅：加入队伍 / 准备 / 开始远征 / 解散队伍），非队长点「开始」或「解散」会收到明确的拒绝；大厅里提示其他人回复「加入队伍」入队。结束远征先要求队长确认：确认请求记录在新的会话版本上，只有这张确认卡（或队长在它仍是最新状态时回复「确认结束」/ 序号）能结束远征，队伍之后有任何动作或选择「继续远征」都会让它失效；结束后给出结算（到达层数、清理房间数、队伍金币）。「你是不是想用」在指令名都不相近时也和插件显示名比对（带指令前缀时 `地牢探险` → 显示名为「地牢远征」的插件）；没有前缀（私聊、@机器人）时只按前一半逐字相同放宽的匹配要求这一半至少 4 个字，`天气不错`、`天气` 这类聊天不会被显示名「天气预报」截走。
  - `60s-gold-currency-mixed`：金价按接口返回的单位写货币符号（美元用 `$`、人民币用 `¥`，其他币种不加符号）。

- 74009ef: Sandbox 输入框里手打的 `[image:URL]` 等写法发送时解析成对应的消息段，与按钮插入的结果相同（#1250 第 42 批，`sandbox-typed-media-syntax-sent-as-text`）。

  - 原因：只有按钮插入的媒体节点会变成 `image` 段，手打的 `[image:URL]` 在编辑器里是普通文本，发送时原样成为一个 `text` 段；端点也只展开 `[@名称]`。所以消息里没有图片段，Agent 没有识图，只能凭链接名猜内容。而「快捷操作与语法」却把 `[image:URL]` 列成了可用写法。
  - 写法表与解析器合并为 `src/inbound-syntax.ts`：`[@名称]`、`[face:ID]`、`[image:URL]`、`[video:URL]`、`[audio:URL]`、`[file:URL]`。页面发送前、页面预览、端点收到文本段时都用它展开；编辑器按钮插入的段也由同一组函数构造，所以手打与按钮插入完全一致。端点对直接连 WebSocket 的客户端同样生效。
  - `URL` 须是 `http(s)` 链接；图片、视频、音频也接受同类型的 base64 `data:` URL。链接不合法（例如 `javascript:`、本地路径、`file://`、类型不符的 `data:`）的写法保留为文本，页面提示「…不是可用的链接…已按文本发送」。
  - 「快捷操作与语法」改为直接渲染这张表：只保留 Enter / Shift+Enter 两个快捷键，删去发送时不会解析成消息段的 `**文本**` 与 ` ``` ` 两项；新增守卫测试，表里多一项而解析器不支持、或解析器支持而表里没列时测试失败。
  - 粘贴的图片（`data:` URL）改为 `base64` 媒体引用：之前作为 `kind: 'url'` 发出，Agent 的入站媒体按网络地址处理会拒绝 `data:`，粘贴的图片同样到不了识图。
  - 只含媒体的消息，纯文本不再回退成原始 WebSocket 帧（之前按钮插入一张图、不写文字时，消息文本是整段 JSON），现在为空字符串；媒体写法本身也不出现在纯文本里。
  - 手打的 `data:` 写法只接受 Console 能内联显示的类型（图片 png / jpeg / gif / webp / avif，视频 mp4 / ogg / webm，音频 mpeg / mp4 / ogg / wav / webm）；`image/svg+xml` 等保留为文本，入站段里声明的 `mime_type` 不会是可执行的类型。值统一成小写头、去掉空白的规范形式。
  - 链接里含控制字符（例如 `\t`、`\r`，URL 解析会悄悄丢掉它们）或带用户名 / 密码的写法保留为文本；接受的链接按 `URL.href` 存储，保存、显示、下载的是同一个可见地址。
  - `[file:URL]` 的文件名取自链接最后一段，解码后含 `/`、`\`、`.` / `..` 或控制字符时不带文件名，避免插件按 `data.name` 保存附件时写到别的目录。

- 4bd5b64: 入站消息里的本机路径不再绕过文件策略被 Agent 读盘（#1250 第 44 批）。

  - Agent 只读一种入站本机路径（`MediaRef kind: 'path'`，包括平台引用物化出的路径）：产出这条消息的端点在 specification 里声明了入站媒体目录（新增可选钩子 `inboundMedia: { roots() }`，`@zhin.js/adapter` 导出 `EndpointInboundMediaPort`、`endpointInboundMediaOf`、`endpointInboundMediaRoots`，`AdapterIndex.inboundMediaRoots`，`ImRuntime.inboundMediaRoots`），且解析符号链接和 `..` 后的真实路径落在目录内；即使在目录内，仍要通过文件策略的敏感检查（`.zhin/`、`.env*`、密钥、数据库等）。可信入口把目录写进 `TurnInput.inboundMediaRoots`。
  - 其他路径一律不读：记录 `op=inbound_media_rejected`（`reason=inbound_path_not_owned` 或 `inbound_path_sensitive`，不含路径），模型看到「这条消息里有个文件无法读取」的占位，回合照常进行。
  - weixin-ilink 声明 `<dataDir>/<端点>/media/inbound`，email 在开启附件时声明 `attachments.downloadPath`，它们原有的入站媒体照常可读。其他适配器入站不产出本机路径。
  - core 的旧字段兼容不再把 `data.file` 以 `/`、`./`、`~/` 开头的值猜成本机路径，统一视为平台不透明引用（`kind: 'file'`）；`data.path`、`data.file_path` 和 `media.kind: 'path'` 不变。可信插件代码若用 `data.file` 写本地文件，请改用 `data.path`。icqq 的 CQ 文本解析（如频道消息里用户写的 `[image:/root/.env]`）同样不再产出本机路径。Sandbox 端点继续拒绝形如本机路径的 `data.file`（`sandbox_media_rejected`），它本身不会签发这种标识。
  - `normalizeMediaRefsToPayloads()`、`publishOutboundElements()`、`authorizeOutboundMediaPath()` 不传 authority 时改为不读任何本地路径（与 `NO_MEDIA_AUTHORITY` 相同，URL 抓取规则不变）；仓内调用点都已显式传入。第三方插件直接调用它们读工作区文件时，需要显式传 `{ filesystem: { workspaceRoot }, fileRole }`。
  - 行为变化：NapCat / OneBot 实现给出的 `data.path`（实现端本机路径）不再被读取，没有 URL 的语音、文件在 Agent 里显示为无法读取的占位。

- 6b21148: Sandbox 媒体：内容嗅探对大写的 `<SCRIPT>` / `<SVG>` 同样识别为不可内联（此前已先转小写，现在正则本身也不区分大小写）；签名地址去掉 origin 结尾的 `/` 时不再用可回溯的正则。
- Updated dependencies [3cf5a4f]
- Updated dependencies [9ce43fe]
- Updated dependencies [661cc7c]
- Updated dependencies [4ff83f3]
- Updated dependencies [1dc5324]
- Updated dependencies [000bec6]
- Updated dependencies [4bd5b64]
- Updated dependencies [2534b1d]
  - @zhin.js/client@1.4.0
  - @zhin.js/console-contract@1.4.0
  - @zhin.js/core@1.12.0
  - @zhin.js/adapter@1.4.0
  - @zhin.js/feature-kit@1.1.20
  - @zhin.js/host-http@1.6.1
  - @zhin.js/page@1.2.2

## 1.2.1

### Patch Changes

- @zhin.js/client@1.3.1

## 1.2.0

### Minor Changes

- 58046de: Sandbox 会话页迁到 `@zhin.js/console-ui`（ADR 0063 P2，D13 两步）。

  - 第一步：zhinjs/console 中只服务 Sandbox 的样式（`agent-playground.css` 全部、`im-workspace.css` 中 Sandbox 用到的规则）搬进插件 `pages/index/workspaceStyles.ts`，由页面自己注入、全部限定在 `.zhin-sandbox` 内，不再依赖 Console 的样式表与 Tailwind 扫描。
  - 第二步：按钮、输入框、下拉框（原生 `<select>` 换成 `SelectField`）、开关、页签、「更多」菜单（`DropdownMenu`）、清空确认（`ConfirmDialog`）、提示条（`Alert`）改用 `@zhin.js/console-ui`；危险操作为描边按钮，实心红色只在确认对话框中出现；页面以 `definePage({ fullWidth: true })` 占满内容区，页头交给 Console 外壳（`usePageChrome`），无外壳时页面自己画「会话列表」「检查器」开关；手机上运行栏只保留运行状态、停止与「更多」，其余操作收进「更多」，可点控件不小于 44px。
  - 修正 768–1180px 宽度下会话列表变成抽屉却没有开关、主区被挤进第一列的问题；会话抽屉不再用 `position: fixed` 盖住 Console 外壳；打开检查器时宽屏下输入区不再被挤出。
  - 样式令牌化：页面自带 CSS 中的字号、字重、间距、圆角、阴影改用 `@zhin.js/console-ui` 令牌（`var(--console-…)`），断点改为 Console 的 40 / 48 / 64 / 90rem（`@media (width < 64rem)` 这类范围写法，列表抽屉与手机运行栏的脚本判断同步），界面颜色改用主题色令牌（代码块的语法高亮配色保留）；`zhin plugin check` 第 1–6 条与 Playwright 布局审计均无违规，Sandbox 进入官方插件 UI 门禁。表情列表、Agent Trace、待处理交互的响应格式异常时不再让整页崩溃。
  - `package.json` 新增 peerDependency `@zhin.js/console-ui`（`workspace:^`，发布时为 `^` 加当时的 console-ui 版本，即 `^1.x`），需要提供该共享模块的 Console。

### Patch Changes

- 19526a6: 没回复、被拒绝、离线都说清原因（zhinjs/zhin#1250 第 31 批）：

  - `self-service-unknown-conversation-opaque`（回退的根因）：第 9 批（ADR 0060 P3，b6ec01464「Sandbox speaks as the linked chat identity; typed ids are simulated and role-less」）起，Sandbox 里手填的发送者以 `~sim:<id>` 进入运行时，而 `chatRoleMessageContext()` 把这种保留 id 当成「无法识别」，`功能` / `角色` / `认领` / `绑定` 都只回「无法识别当前会话。」；之前同一个群里 `功能 关闭 repeater` 能用，是因为当时手填的 id 还会被当成真实身份。现在 `@zhin.js/core` 新增 `resolveChatRoleMessageContext()`，返回 `{ ok: false, reason }`（`no-conversation` / `unknown-endpoint` / `no-adapter` / `no-sender` / `simulated-sender` / `invalid-sender`），实例侧再加 `unkeyed-conversation`（适配器没有提供可用的会话类型或会话 id）；四个指令按原因回复下一步（如「你正以模拟身份发言……请在 Sandbox 打开『以我的身份发言』，或在 Console『功能』/『聊天角色』页设置」）。不带参数的 `功能` / `角色` 直接列出。
  - 被拒绝或失败的自助指令不再记成 `command_replied | executed`：`UserFacingError` 新增闭合的拒绝码 `reason`，指令派发结果带 `refusalReason`，入站结局记 `refused` 与该码（如 `simulated-sender`、`not-admin`、`usage`、`locked`、`self-service-disabled`），回复文字不变。没有码的 `UserFacingError` 仍记 `user_facing_error`。
  - `unaddressed-message-no-record`（复测失败的根因）：第 18 批之后，没被 @、不是指令的群消息其实已经记了 `not_addressed`，但未点名的静默结局一律只写 debug 日志，Console 的运行日志看不到；结局只存在进程内，Sandbox 和轨迹页也没有入口，看起来就像「什么都没记」。现在每个会话每分钟第一条 `not_addressed` 写 info（`inbound_outcome | … | sampled: first_per_minute`），其余仍为 debug；新增 `GET {base}/conversations/outcomes`（`endpoint.view`，只限当前 Sandbox 连接绑定的会话、且只列该连接 owner 本人或其模拟身份发出的消息；只返回结局码和面向发送者的文案，不含插件名、阶段等运维文案），Sandbox 发消息后读取这条消息的结局，没有回复时显示原因（如「这条消息没有 @ 我，也不是指令，本群我只在被 @ 时回复。（not_addressed · no_command_not_ambient）」）。`ConsoleMessageDiagnostic` 补上已有的 `outcome` 字段。
  - `console-offline-no-reason`：适配器不上报连接状态（如 GitHub 这类 Webhook 适配器）且没有失败记录的已启动账号，不再显示「离线 · 连接状态：未知」，改为「未上报连接状态」（提示级），并说明常见原因与检查方法；确实离线时附上最近一次失败的原因、失败时间与自动重试次数 / 下次重试时间。这些只改显示文字：条目的 revision 与之前相同，已忽略的待办不会重新出现（「已从配置导入聊天角色」的 revision 也仍按原始条目数计算）。
  - `principal-link-attention-ids`：「人员名单或身份链接等待确认」按人分组，每个身份写出适配器与账号（`qq·bot-a`），平台 id 只显示后 4 位（`尾号 1234`），数量按去重后的 (adapter, endpoint, userId) 计算；查看者本人显示为「你（显示名）」，其他 Console 用户显示 id 前 8 位，条目新增 `links`（`ConsoleAttentionItem.links`）供 Console 按 `iam.users.list` 换成用户名。

- f1affdd: 游戏输入与入站结局（zhinjs/zhin#1250 第 34 批）：

  - `game-input-also-reaches-agent`：猜数字的数字中间件在游戏回复之后仍调用 `next()`，同一条「50」又流到 Agent，于是有两条回复。现在游戏处理过的输入就结束分发，只有没有对局时才放行。`replyGameOperation()` 返回游戏是否回复了（`boolean`），并接受可选的 `input`：传入后把消息结局记成 `handler_replied` / `game_input`。所有游戏的对局中间件都会传入它。成语接龙和猜谜的自由文本作答也改为只在游戏真正处理了输入时才结束分发。
  - `inbound-outcome-middleware-reply-mislabeled`：中间件先回复（回执 `sent`）再停止分发的，结局记 `handler_replied` / `middleware_replied`。只看停止分发的那个中间件所属插件自己送达的回复：别的插件先回复过、而它没回复就停止的，仍记 `filtered_by_policy` / `middleware_stopped`。入站结局端口 `InboundOutcomeSink` 新增可选方法 `replied(owner?)`。ADR 0061 已同步；没有改动已有的 reason 取值。
  - `game-button-label-text-not-accepted`：游戏会话同时接受序号和按钮文字（忽略 emoji、空白与大小写），例如「要牌」「🏳️ 放弃」。对局结束后的文字「再来一局」（以及二十一点的序号 1）只在结束后 10 分钟内有效，之后按普通聊天放行。地牢远征在群里由整个频道共享：不在队伍里的人只能用文字「加入」，其余文字和序号都放行。`buildChoiceKeyboard()` / `buildGridKeyboard()` 统一在卡片上加一行「回复序号或按钮文字也可以」：猜数字的数字是猜测本身，所以只提示按钮文字；对局结束后没有可点按钮时不加。键盘段新增 `fallback.layout: 'inline'`，在能力画像为 `interactive: 'text'` 的适配器上，按钮渲染成一行 `1. 要牌  2. 停牌  3. 放弃`。井字棋改为按棋盘位置编号：回复 1–9 落在对应格，卡片上写明「回复 1–9 在对应位置落子（左上为 1，右下为 9）」。
  - `game-command-names-mixed-language`：所有游戏的子命令都有中英两种写法，都能用（开始 / 继续 / 退出 / 认输 / 加入 / 离开 / 观战 / 人机）。帮助和提示里的写法跟命令名同一种语言，`formatGameHelp()` / `gameCommandHint()` 统一处理。井字棋的中文命令改为与标题一致的「井字棋」，旧名「井字游戏」仍可用。约定写在 `plugins/games/README.md`。
  - `near-miss-suggestion-param-misleading`：指令参数新增只用于显示的 `suggestions` / `suggestionsI18n`。「你是不是想用」改为列出真实子命令（`玩石头剪刀布 开始|继续|退出`），不再显示 `[action]`。「玩石头剪刀布 石头」/「猜拳 石头」现在一步开局并出拳。
  - `game-quit-means-forfeit`：会判负的退出（井字棋、成语接龙）在帮助里写「认输并结束对局」；其他游戏的退出写「结束当前对局（不计胜负）」。
  - `command-menu-unreadable-in-sandbox`：指令菜单模板加了媒体查询：宽度 860px 以下为两列，560px 以下为单列，名称按词换行。Sandbox 按 HTML 段请求的 `width` 渲染，再等比缩小到聊天栏宽度，和平台实际收到的图片一致。
  - `config-write-moves-inline-comment`：YAML 逐键补丁不再把写在键行上的注释（`"user:…": # …` 后接块状列表或映射）挪到下一行。补丁没有触及的顶层条目逐字节保留原文，flow 集合的空格风格也沿用原文件。`zhin disable` 现在只改 `disable_plugins`。

- 9b868ac: Sandbox 会话栏（无 Console 外壳时）去掉写死的英文副标题「Conversations」，标题已按语言显示「会话 / Conversations」（zhinjs/console#125）。
- Updated dependencies [8941172]
- Updated dependencies [f370ec5]
- Updated dependencies [48dc650]
- Updated dependencies [a7f3a7c]
- Updated dependencies [19526a6]
- Updated dependencies [f1affdd]
- Updated dependencies [2ab7fb9]
  - @zhin.js/client@1.3.0
  - @zhin.js/console-contract@1.3.1
  - @zhin.js/core@1.11.0
  - @zhin.js/host-http@1.6.0
  - @zhin.js/page@1.2.1
  - @zhin.js/adapter@1.3.3
  - @zhin.js/feature-kit@1.1.19

## 1.1.36

### Patch Changes

- Updated dependencies [a257dae]
- Updated dependencies [941d534]
- Updated dependencies [816c3f3]
- Updated dependencies [d21754f]
- Updated dependencies [0e6a82f]
  - @zhin.js/client@1.2.2
  - @zhin.js/console-contract@1.3.0
  - @zhin.js/page@1.2.0
  - @zhin.js/core@1.10.0
  - @zhin.js/logger@1.3.0
  - @zhin.js/im-contract@1.3.0
  - @zhin.js/host-http@1.5.0
  - @zhin.js/adapter@1.3.2

## 1.1.35

### Patch Changes

- da9dc8a: 聊天角色引导文案（ADR 0060 P0）：需要 zhin 角色的命令被拒绝时，回复说明去哪里获得角色（联系主人 / Console「聊天角色」页），不点名缺哪个角色或谁持有；发言者是群主 / 群管理员时另说明平台身份不等于 zhin 角色。`功能` / `角色` 的拒绝回复同样指向 Console，尚无全局 owner 时提示认领码；Agent 信任档位的限制说明改为「联系主人授予 trusted 角色」。Sandbox 页把模拟的「Master」改称「群主（平台身份）」，并显示服务端解析的 zhin 角色与 Agent 信任档位（入站回显帧新增 `senderChatRole` / `senderTrustLevel`）。ICQQ README 去掉已不读取的 `master`「必填」写法。
- 5d90159: 聊天身份 P3（ADR 0060）：Sandbox 以我发言、`ai.personalPrincipals` 改读链接。

  - **Sandbox 安全修复**：Console Sandbox 客户端自填的发送者 ID 一律是模拟身份——服务端写成保留 id `~sim:<id>`，不解析任何 zhin 角色，信任档位最低；填 owner 的 id 不再能冒充 owner。以 `~` 开头的发送者 id 不是聊天身份（`isChatIdentity` 为 false），不能持有、被授予或解析角色，也不记入最近发言人。
  - Sandbox 新增「以我的聊天身份发言」（默认开启）：已登录的 Console 用户按其链接的人在 Sandbox 上的身份发言，角色按该人的授予解析；未登录（引导令牌）与 `--standalone` 一律按模拟身份。新 RPC `chat-identities.simulated.ensure`（`self.chat-identity`）为调用者的人（没有则新建并链接）在模拟适配器上建立身份，不触及真实平台。`ChatRoleReader` 新增可选方法 `consoleSpeaker`。
  - `ai.personalPrincipals` 首次启动导入为「人 ↔ Console 账号」链接（不授予角色）；`rootId` 与当前目录不一致不再导致启动失败（按别名 + subjectId 导入并告警）；之后个人推理主体只读链接表。`@zhin.js/agent`：`HostInferenceOptions.personalOwners` 可为函数（每次管理租约读取），`resolveInferenceManagementPrincipal` 的 `bindings` 可为函数，且 `full` 范围允许切换到调用者自己的个人推理主体；新增 `personalOwnersOfIdentities` / `chatIdentityOfPersonalOwner`。
  - 「需要你处理」`chat-roles.imported` 列出 `ai.personalPrincipals` 导入的链接；若被链接的 Console 用户就是当前查看者且尚无全局 owner，提示「是否同时设为全局 owner」。确认已读同时标记该导入。
  - 聊天 `角色 授予 / 撤销` 可用 `#<人 id 前缀>` 引用一个人（前缀唯一时）。

- 73475bd: 聊天身份安全复核（ADR 0060）：链接一个人等于拿到这个人的全局授予，因此凡是建立或扩大链接的路径，只要目标人持有角色，就必须由全局 `iam.manage` 持有者完成。

  - **绑定码**：
    - Console 用户未链接、而身份所属的人持有角色时，非全局 `iam.manage` 生成的码不再建立链接（`needs-admin`）。
    - 机器人回复写明码来自哪个 Console 账号。
    - 码在兑换时复核创建者当前的全局 `iam.manage`；网关发出任何 `principal-revoked` 时作废该用户未用的码。网关在自定义角色的权限被修改或角色被删除时，也会通知持有该角色的用户。
  - **`chat-identities.simulated.ensure`**：调用者链接的人持有全局角色时需要全局 `iam.manage`，否则拒绝（403）。
  - **`ai.personalPrincipals`**：永不自动链接到持有角色的人；首次导入之后新增或修改的条目进入「需要你处理」，经 `chat-roles.imports.resolve` 导入或忽略。`chat-roles.imports.list` 新增 `personalPending`。
  - **认领码**：
    - 日志只记哈希前缀，码只由 `zhin status` 给出。
    - 同一发送者 10 分钟内最多计 2 次错误，之后拒绝且不计数，不能反复让码轮换。
  - **归并**：任一方带 Console 链接时需要全局 `iam.manage`。
  - **非全局管理者**：看不到链接、暗示链接的 `linkMethod`、指向 Console 用户的 `createdBy` 与从链接得出的授予者名。
  - **`chat-principals.import`**：导入的授予记为导入者授予，忽略文件里的 `grantedBy`。
  - **Sandbox 发言复核**：「以我的聊天身份发言」时，若链接的人持有全局角色而 Console 用户没有全局 `iam.manage`，按模拟身份（无角色）发送，回显 `asMeUnavailable: 'needs-global-iam'`；`ChatRoleReader.consoleSpeaker` 新增可选参数 `{ canManageGlobal }`。
  - **`ai.personalPrincipals` 首次导入**：没有任何条目的项目也记录首次导入，之后加入的条目等待确认；对待确认链接的「导入」「忽略」「确认已读」均写入审计。

- e95550b: Sandbox 账号可以在 Console 管理了（#1250）：插件现在提供与其他适配器相同的 Console RPC（`createAdapterConsoleRpc`）——`status` 与 `endpoint-add` / `endpoint-update` / `endpoint-start` / `endpoint-stop` / `endpoint-remove`，不再返回 404「插件未提供该操作」；账号「接入」页可新增、停用、启用和删除 Sandbox 账号（字段 `owner`、`nickname`、`commandPrefix`）。新增插件权限 `sandbox:read`（read）与 `sandbox:write`（operate）。
- Updated dependencies [39db402]
- Updated dependencies [8bf8dfa]
- Updated dependencies [603b892]
- Updated dependencies [da9dc8a]
- Updated dependencies [bc31cd3]
- Updated dependencies [760e9f5]
- Updated dependencies [5d90159]
- Updated dependencies [73475bd]
- Updated dependencies [9d3f50b]
- Updated dependencies [35e5d89]
- Updated dependencies [809c6ee]
- Updated dependencies [817b2bf]
- Updated dependencies [9cd764a]
- Updated dependencies [b2ed753]
  - @zhin.js/host-http@1.4.0
  - @zhin.js/logger@1.2.0
  - @zhin.js/core@1.9.0
  - @zhin.js/client@1.2.1
  - @zhin.js/adapter@1.3.1

## 1.1.34

### Patch Changes

- e6d7cc1: 配置表单与插件显示名的多语言约定（#1250）：Schema 节点沿用已有的 `x-i18n`（`Schema#i18n()`），按 `zh-CN` / `en` 分别声明字段的 `title`、`description` 与 `enumLabels`；插件 `metadata`（`definePlugin` 或 `package.json#zhin.metadata`）新增可选的 `displayNameI18n: { 'zh-CN'?, en? }`，与 `displayName` 一样只能在一处声明，清单只接受这两个键且值必须是非空字符串。Console 插件列表（`/api/plugins`、插件详情）和 `feature.list` / `feature.matrix` 原样带出 `displayNameI18n`，由 Console 按界面语言选择（当前语言 → `en` → `displayName` → 实例 key）。没有这些字段时行为不变。

  官方插件补齐中英文配置字段标题与说明（group-suite、repeater、roulette、answers、calendar、ledger、reminder、rss、earthquake、bilibili、content-moderation、lottery、nettools、60s、process-monitor、activity-feedback）以及全部官方插件的中英文显示名。

- 70ddaf4: 插件市场元数据（#1250 marketplace-metadata）：`package.json#zhin.metadata` 新增可选的 `descriptionI18n: { 'zh-CN'?, en? }`（本地化描述）与 `category`（`adapter`、`ai`、`admin`、`community`、`entertainment`、`game`、`information`、`moderation`、`service`、`utility` 之一），校验方式与 `displayNameI18n` 相同：只接受这两个语言键、值为非空字符串、分类必须在枚举内。这两个字段只能写在清单里，插件市场才能从发布的 `package.json` 读到。`@zhin.js/plugin-runtime` 导出 `PLUGIN_CATEGORIES`、`PLUGIN_CATEGORY_LABELS`、`informativeKeywords`、`packageAuthorName`、`readPluginMarketplaceMetadata` 等读取工具。

  市场读取侧：`/pub/marketplace/search` 带出 `displayNameI18n` / `descriptionI18n`，分类读声明的 `category`（旧索引的 `util` 等按别名映射），可选 `locale=zh-CN|en` 按语言解析显示名与描述，并按两种语言的名称与描述搜索；`/pub/marketplace/detail/*` 带出发布清单的显示名、描述翻译与分类。作者一律取 `author`（没有时取 `maintainers`），不再显示发布账号——此前 `plugins.json` 生成脚本优先读 `_npmUser`，CI 可信发布的包因此都显示为「GitHub Actions」。keywords 去掉 `zhin`、`zhin.js`、`bot` 等通用词后展示与参与搜索。`zhin search` / `zhin info` 同样显示中文描述、分类和维护者，`zhin info` 不再读不存在的 `zhin.displayName` / `zhin.category`。

  官方插件与适配器：显示名移到 `package.json#zhin.metadata`，补齐中英文描述、分类、3–6 个有信息量的 keywords，author 统一为 `{ name: "lc-cn", url: "https://github.com/zhinjs/zhin" }`（不再发布邮箱）；npm `description` 与英文描述一致。

- 704c7a4: Sandbox 会话页与功能自助反馈（#1250）：

  - 审批标记：`UserInteractionRequest` 新增可选 `purpose: 'approval'`，Core 渲染为 keyboard 段 `data.purpose`（经正常出站链）；IM 审批端口（`createRuntimeApprovalPort`）发出的「操作确认」带此标记。Sandbox 页面只给带 `data.purpose === 'approval'` 的收到消息标「需要你的确认」，游戏卡片的「放弃」、菜单分页等普通按钮消息不再被误标。
  - Sandbox 输入区：顶栏只保留状态、停止 / 重试、对话与轨迹，其余（模拟发送者、运行环境、运行检查器、清空会话）收进「更多」菜单；底部快捷键提示改为可折叠；快捷命令不再写死 `/help`、`ping`、`/status`，改由新接口 `GET /api/conversations/workspaces/commands`（权限 `endpoint.view`）按该会话的命令索引与 endpoint 实际 `commandPrefix` 生成（菜单的真实命令名优先，无前缀不带 `/`，未注册的命令不出现）。
  - 功能覆盖记录操作者：`feature_overrides.updated_by` 在同一文本列内记录结构化写入者（来源 `chat` / `console` / `cli`、聊天身份 adapter + 平台用户 ID + 显示名，或 Console 用户 principal id + 显示名），旧记录照常读取（`chat:…` / `user:…` 推出身份）。`feature.get` 与 `feature.conversations` 返回可选 `operator`：只有对该层级有 `feature.configure` 的调用方看到完整写入者（Console 用户 id 与显示名、聊天身份与名字），仅有 `feature.view` 的只看到来源（`{ source }`）。能解析时返回会话显示名（Sandbox 会话名），只按该会话所属的 Sandbox Endpoint（适配器 + Endpoint）及其当前 owner 匹配，且只返回给同时有 `endpoint.view` 的调用方（与工作区目录同一权限）。**降级注意**：写入过结构化写入者的行，在旧版本里 `updatedBy` 会原样显示为 JSON 字符串（`{"f":1,"by":…,"op":…}`），不影响读取与覆盖生效。
  - Sandbox 输入区新增「@ 机器人」按钮：插入对当前机器人（ready 帧的 endpoint id）的 mention，文本形式为 `[@<机器人 id>]`，与入站 `[@机器人名]` 解析一致；@ 候选列表里的机器人条目改为真实 id；快捷操作帮助同步说明。
  - 页面兜底渲染：不认识的段不再只显示 `[type]`——`markdown` 显示原文，keyboard 与未渲染的 JSX（`{"$jsx":…}`）读出文本、按钮降级为 `[按钮标签]`，不再出现原始 JSX 对象。

  已知限制：Sandbox 页面的「需要你的确认」标记只用于展示，依据收到消息里 keyboard 段的 `data.purpose`；能自行构造该段的插件可以让普通按钮也显示这个标记（不影响审批本身的鉴权）。

- 4922472: 沙盒（#1250）：会话记录加载期间消息区保持与空状态相同的高度并显示「正在加载会话记录…」；快捷命令按钮可用键盘到达（Tab），鼠标点击不会把焦点留在按钮上；点击后只预填输入框并把焦点移到输入框，由回车或「发送」发出，避免布局变化后一次点击加一次回车连发两条。输入框为空时直接填入命令；已有草稿（文字、图片、表情、@）时把命令插入到光标处（光标不在输入框内则插到开头），不删除草稿，并保留撤销记录。
- 713853a: Sandbox：群聊里输入的 `[@<机器人 id 或 nickname>]` 现在解析为对机器人的 mention（此前只是普通文本，消息被静默忽略）；其他 `[@名称]` 解析为普通 mention 段。（#1250）
- Updated dependencies [ab14f22]
- Updated dependencies [b3ba941]
- Updated dependencies [7cd299e]
- Updated dependencies [7cd299e]
- Updated dependencies [7126d03]
- Updated dependencies [9026329]
- Updated dependencies [1d1746e]
- Updated dependencies [252d5dc]
- Updated dependencies [71aa159]
- Updated dependencies [ccab2c1]
- Updated dependencies [b00725c]
- Updated dependencies [c6b5563]
- Updated dependencies [f1a9745]
- Updated dependencies [e0b4e51]
- Updated dependencies [cca4427]
- Updated dependencies [627fb5e]
- Updated dependencies [70ddaf4]
- Updated dependencies [b08cff2]
- Updated dependencies [dbdfca3]
- Updated dependencies [704c7a4]
- Updated dependencies [b56cca9]
- Updated dependencies [f3910f1]
- Updated dependencies [07bd3dc]
  - @zhin.js/client@1.2.0
  - @zhin.js/host-http@1.3.0
  - @zhin.js/core@1.8.0
  - @zhin.js/adapter@1.3.0
  - @zhin.js/im-contract@1.2.0
  - @zhin.js/console-contract@1.2.0
  - @zhin.js/page@1.1.20
  - @zhin.js/feature-kit@1.1.18

## 1.1.33

### Patch Changes

- Updated dependencies [f74b4a5]
- Updated dependencies [ce8edf5]
- Updated dependencies [f2fa3d7]
- Updated dependencies [eba2566]
- Updated dependencies [ac72706]
- Updated dependencies [8f237bd]
- Updated dependencies [b2aae3c]
- Updated dependencies [3c14aeb]
  - @zhin.js/core@1.7.0
  - @zhin.js/host-http@1.2.2
  - @zhin.js/adapter@1.1.34
  - @zhin.js/page@1.1.19
  - @zhin.js/feature-kit@1.1.17
  - @zhin.js/client@1.1.34

## 1.1.32

### Patch Changes

- d80964d: 修复 1.2 发版撞号：`@zhin.js/core` 与 `@zhin.js/agent` 按 minor 升到 1.2.0 时，npm 上早已有同号的旧架构版本（core 1.2.0–1.5.16、agent 1.2.0–1.2.1），`changeset publish` 只提示 already published 就跳过，导致 `zhin.js@1.1.26` 等已发布的包依赖了旧 core / agent，启动时缺少 `CHAT_ROLES`。

  本次把 core 发为 1.6.0、agent 发为 1.3.0（npm 上第一个空闲的 minor），并重新发布所有直接依赖它们的包，让依赖版本与 peer 范围指向新版本（`^1.6.0` / `^1.3.0`，不再落进旧架构版本）。

- Updated dependencies [7fb1ee7]
- Updated dependencies [d80964d]
  - @zhin.js/host-http@1.2.1
  - @zhin.js/client@1.1.33
  - @zhin.js/core@1.6.0
  - @zhin.js/adapter@1.1.33

## 1.1.31

### Patch Changes

- c606d51: 各适配器按平台能力上报入站发送者的 `sender.platform`（ADR 0056 §1），并在能力画像 `scene.platformStanding` 中声明：OneBot11、NapCat、Milky、ICQQ 群消息上报群主 / 管理员 / 成员；QQ 官方频道上报频道主 / 超级管理员与身份组；Discord 服务器频道上报所有者 / 管理员 / 成员、身份组与 snake*case 权限位；Telegram 群消息按 `getChatMember` 上报 creator / administrator / member / 已离开，以及管理员的 `can*\*` 权限；KOOK 服务器频道上报服务器主 / 管理员角色、角色列表与权限位；飞书、钉钉群消息上报群主 / 管理员 / 成员；Sandbox 把模拟角色作为平台身份上报，不再授予框架主人角色。Satori、Slack、OneBot12、企业微信、LINE 的事件不带可靠的成员身份，不上报。README 补充「成员身份」说明。

  机器人自身身份（`management.inspectSelfStanding` + 能力画像 `scene.selfStanding`，供 `bot:*` permit）：ICQQ、OneBot11、NapCat、Milky 群（`get_group_member_info` self）；QQ 官方群（`getBotState`）与频道（机器人频道成员身份组）；Discord（`guild.members.me` 身份组与频道权限）；Telegram（`getChatMember` bot）；KOOK（`/v3/user/view` self 的服务器角色与权限位）；飞书（`chat.get` 群主与 `bot_manager_id_list`）。钉钉没有对应接口，不声明。群管理类 Agent 工具补上 `bot:admin` / `bot:owner` / `bot-permission:*`，需要发言者是群管的平台操作改用 `platform:admin` 等。

- 57c6cdc: fix: 全仓审计修复

  - kernel: 模板求值沙箱不再泄漏宿主对象——宿主函数的返回值与抛出的错误会重新包裹代理（`segments.map(x=>x).constructor.constructor(...)` 之前可拿到宿主 `Function`），并禁止通过代理写入/删除宿主属性。
  - agent: exec 白名单正则按整体锚定（`git|npm` 不再匹配 `gitevil`）；SSRF 主机名黑名单识别尾点形式（`localhost.`）；Docker 沙箱 `always` 模式的 fail-closed 分支可被触达；声明缺失的 `chalk` 依赖。
  - ai: 摘要按最新优先加载（超过 500 条时不再使用过期锚点）；修复 `test` 脚本指向不存在的配置。
  - cli: `ZHIN_LOG_LEVEL` 生效（修复运算符优先级）；移除旧守护进程遗留的无引用进程辅助函数。
  - logger: `formatCompact` 不再把 `config: 'yaml'`、`direction: 'in'` 这类非路径值改写成 `./yaml`。
  - host-http: 未配置数据库时 `db:tables` 与有数据库时一致返回 `{ tables }`。
  - a2a: 405 响应把 `Allow` 放进响应头。
  - pagemanager: 内联进 `<script>` 的页面元数据转义 `<`。
  - client: 事件历史请求失败时携带 HTTP 状态，token 失效可触发重新登录。
  - scaffold-wizard / create-zhin-app: 修正适配器文档 URL 与模板里的 `@zhin.js/tool` 导入。
  - adapter-wechat-mp: 签名比较改为常量时间。
  - adapter-kook: 声明运行时依赖 `ws`。
  - plugin-lottery: 遗漏值按最近一次出现计算；推送目标 schema 字段与实现一致（`endpointKey`）。
  - plugin-code-runner: 语言校验改用自有属性判断。
  - plugin-link-poster: 抓取前校验主机名白名单（修复 SSRF），超时覆盖响应体读取。
  - 其余包：从 `files` 中移除不存在的目录。
  - feature-kit / middleware: 修正 README 中层级错误的文档链接。

- e1fda87: fix: 按审计待审清单处理（安全、功能、清理）

  **行为变更（升级前请阅读）**

  - kernel / core / zhin.js：出站文本中的 `${…}` 不再用 `vm` 求值，只替换 `TemplateContext` 上能解析到值的属性路径（如 `${sender.name}`）；表达式、函数调用、未知名字原样保留。整套 vm 沙箱（`evaluate` / `execute` / `compiler` / `getValueWithRuntime`）已移除。
  - kernel / core / zhin.js：移除零引用的遗留导出——`Scheduler`、错误管理器与 `ZhinError` 子类、`compose`、`segment.from/toString`、AI 触发/准入函数、`@zhin.js/core/queue-im-field-contract`、`zhin.js/contexts`。
  - agent：readonly 执行预设不再放行重定向、后台 `&`、进程替换、`find -delete/-exec`、`sed -i`、`sort -o`、`tee`、`xargs`、awk；curl/wget 校验每个 URL 与裸主机并识别更多上传参数；自定义 `execAllowlist` 中的只读命令带写入风险时改走审批。沙箱超时/取消会杀掉进程组或具名容器，默认镜像改为 `node:22-bookworm-slim` + `bash`。移除无生产调用的 `AuditLogger`、`AnomalyDetector`、旧 vision 回合等导出。
  - ai：移除 `storage`、`FileStateCache`、`CostTracker`、`model-name-utils`、`./agent-step-checkpoint` 子路径、`ContextManager` 及旧压缩管线；延迟工具快照改为有界 LRU。
  - cli：`zhin send` / `watch` / `schedule` 改为与运行中的 Host 通信（新增 `POST /message/send` 与 `/assistant/jobs` 写接口），`schedule` 不再支持离线改文件；移除 `zhin uninstall service`（用 `zhin service uninstall`）、`build --analyze`、`install -S`；`zhin stop` 杀不掉进程时保留 pid 文件并以非零退出；`runtime migrate` 新增 `verify`；未设置 `TZ` 时调度默认时区改为系统时区；不带 `ZHIN_SUPERVISOR_PID` 的进程被 init 接管后不再自行退出。
  - schedule：后台 reconcile 出错不再产生未处理 rejection（新增 `onStoreError`）；启动途中 `stop()` 不再遗留定时器。
  - schema：元组校验与 `safeParse`、JSON Schema 一致（空数组不通过，缺省的可选元组为 `undefined`）。
  - client / contract：删除无后端路由的 agent-stream API、未使用的 `definePage` 与旧 PageManager 类型；`@zhin.js/contract` 不再依赖 `@zhin.js/ai`；客户端收到 401 会清除已保存的凭据；安装/更新/卸载 RPC 默认超时 120 秒。
  - a2a：流式响应中途出错写入 SSE error 并结束；未配置 token 的非生产环境只接受本机请求；任务存储有上限与过期；Mailbox 凭据回退与生产环境缺密钥检查修复。
  - speech：`provider: openai` 不再套用 Ollama 的默认 host/model；识别语言改为可配置，不再写死 `zh`。
  - adapter-lark：支持 `encryptKey` 加密事件解密。adapter-github：Device Flow 可取消、带超时并回复失败原因。adapter-wecom / dingtalk：请求加超时并校验 HTTP 状态。adapter-weixin-ilink：输入关闭期间暂停轮询。adapter-milky：SSE 支持 CRLF、缓冲上限与空闲重连。adapter-onebot-events：好友删除通知改为 `notice.friend.decrease`。
  - plugin-group-suite：`teachAllowRegex` 默认关闭，正则安全检查更严格。plugin-qrcode：改为本地生成，回复 data URL 图片。plugin-rss / short-url / link-poster：拒绝解析到内网的地址；rss 修复条目每周重复推送；short-url 的 Console 创建改为真实调用 is.gd。plugin-lottery：按 `historyLimit` 同步。

  **其余**

  - host-http：插件市场详情加缓存与包名校验，SSE 回放容忍背压。host-http-contract：新增 `readTextBody()`，九个适配器改用它。
  - pagemanager：页面外壳 importmap 升级到 React 19.2.8 / react-router 7.12.0。console-contract：`definePage` 接受 `description` / `group` / `parent` / `fullWidth`。
  - command：进度提示本地化，匹配不再重复拷贝消息段。runtime：源码监听降级后退避重试原生监听。
  - html-renderer：删除未接线的 `aiTextAsImage`。create-zhin-app / scaffold-wizard：移除不起作用的"全局安装 CLI"与运行时选择提示。
  - 依赖声明清理、发布清单不再携带解析不到的 `src` 目录、移除未使用的 Skill 挂载、README 与示例配置按当前实现更正。

- 120e225: 聊天角色（ADR 0056，2026-11-12 修订）：zhin 角色 owner / admin / trusted 分四级、只来自授予；发言者的平台身份与机器人自身的平台身份是独立维度，命令、Agent 工具 / 技能、中间件与按钮按三条维度共用一个评估器过滤。升级说明见 docs/migrations/chat-roles.md。

  - zhin.js：实例首次启动把适配器 `master` / `trusted`、`endpoints[i].master|trusted` 与 `ai.trigger.masters|trusted` 迁入项目数据库 `chat_roles`（先记入 `.zhin/chat-roles-migration.json`，再从配置移除并记日志）；之后配置再出现这些字段时启动报错并指向升级指南。平台身份不再映射为 zhin 角色：删除 `roles.mappings`（适配器块与 `endpoints[i].roles` 出现即启动报错）、`chat_role_mappings` 表与 Console `chat-roles.mappings` / `chat-roles.set-mappings`；`features.selfService.platformAdmins|roles|allowUsers` 删除；群内「功能」「角色」命令只认 zhin 角色，平台群主不再自动具备；聊天改配置、聊天重启、Agent 主人审批按 zhin `owner` 判断。
  - @zhin.js/core（minor，破坏性）：角色模型与解析移入 core（`ChatRoleService`、`createChatRoleSenderEnricher`），入站消息带 `sender.chatRole` 与归一的 `sender.platform`；删除 `SenderRole`、`senderRolesFromMessage`、`roleSatisfies` 等，`master` 改名 `owner`；删除映射规则 API（`createMappingChatRoleSource`、`DEFAULT_CHAT_ROLE_MAPPINGS` 等）与 `ChatRoleSource`；`createSenderEnricher` / `createConfigurationChatAuthorizer` 改为基于聊天角色。IM Runtime 为 PermissionHost 提供机器人自身身份（经 Adapter 索引缓存），机器人的角色变化事件使缓存失效；命令拒绝回复说明缺少的平台 / 机器人条件；`<Button permit>` 按点击者鉴权；场景治理工具工厂同时要求 `platform:*` 与 `bot:*`；`ai.trigger.masters|trusted` 删除。
  - @zhin.js/permission（minor，破坏性）：permit 语法 `owner` / `admin` / `trusted` / `role(...)`（zhin 角色）、`platform:owner|admin`、`platform-role:<id>`、`platform-permission:<name>`（发言者平台身份），新增 `bot:owner|admin`、`bot-role:<id>`、`bot-permission:<name>`（机器人自身平台身份，`PermissionSubject.bot`）；`PermissionHost` 新增 `setBotStandingResolver`、`withBotStanding`、`firstDenied`，`checkAll` 可带 `source` 解析机器人身份；新增 `describeDeniedPermit`、`permitsNeedBotStanding`。删除 `role(master)`、`scene_admin`、`scene_owner`、`platform(adapter,perm)` 及 `registerPlatform`、`createSceneRolePlatformChecker`、`platformPermission`、`definePlatformPermission`，定义时报错并给出替代写法。
  - @zhin.js/command（minor，破坏性）：命令会话的发送者改为 `chatRole` / `platform`，不再从 metadata 读角色；`CONVERSATION_MANAGER_PERMIT` 改为 `admin`（平台群主不再自动满足）；分发结果 `denied` 带 `denial`（第一条不满足的规则与原因）；指令菜单只列出当前发送者在本会话可用的命令。
  - @zhin.js/agent（minor，破坏性）：危险工具、文件 / exec 策略、主人审批、Agent 回合主体只读 zhin 角色（`principal.roles` 只含展开的聊天角色，平台地位在 `principal.platform`）；`SenderRole` → `PrincipalRole`，`SELF_CHANGE_MASTER_ROLE` → `SELF_CHANGE_OWNER_ROLE`；回合开始时读取机器人自身身份（`contextState.bot.platform`），按三条维度过滤 tool / skill / Agent 包后才披露，执行工具时再校验一次；群规「群主和管理员豁免」改为平台群主 / 管理员与 zhin `owner`。
  - @zhin.js/feature-kit：`OperationSession.sender` 改为 `chatRole` / `platform`。
  - @zhin.js/im-contract：新增 `PlatformStanding`、`SelfStandingRequest`、`standingFromMemberRole`。
  - @zhin.js/adapter：入站 sender 可带 `platform`；账号管理命令需要聊天角色 `owner`；`EndpointManagement` 新增可选 `inspectSelfStanding`，能力画像新增 `scene.selfStanding`（声明即须实现），`AdapterIndex.selfStanding` / `invalidateSelfStanding` 按会话缓存机器人自身身份。
  - @zhin.js/middleware：入站中间件可声明 `permit`，不满足时跳过该中间件（机器人身份只读缓存）。
  - @zhin.js/tool：定义工具时拒绝已移除的 permit 写法。
  - @zhin.js/ai：注释更新。
  - @zhin.js/console-protocol：`chat-roles.list|grant|revoke`（`iam.manage`）；`ConsoleChatRoleSource` 只有 `grant`。
  - @zhin.js/runtime：Host 配置 Schema 删除 `features.selfService.platformAdmins|roles|allowUsers`。
  - @zhin.js/testing：伪造消息与 `PluginTestKit` 用 `sender.chatRole` 声明测试身份。
  - @zhin.js/scaffold-wizard：ICQQ 向导不再写 `master`，完成后提示在 Console 账号「角色」页签或聊天 `角色 授予` 设置 owner。
  - 适配器：配置 Schema 删除 `master` / `trusted`（以及预览版的 `roles`）；群管理类工具同时声明发言者条件与机器人条件（如 `platform:admin` + `bot:admin`、`bot-permission:manage_roles`），NapCat / OneBot11 工具不再使用已移除的 `platform(adapter,…)` 写法。
  - 插件：内容审核以 `inbound.bypass`（permit 列表，默认 `owner` 或 `platform:admin`）取代 `masters` / `inbound.bypassMasters`；群管、音乐、日历、地震、B 站、轮盘赌的权限改用 zhin 角色，订阅类命令只认 zhin `admin` / `owner`。

- c2bbdcf: Console 访问控制（ADR 0049）：用户、角色、会话、API 令牌与审计日志存入项目数据库，每个 Console RPC、`/api` 路由与 Host 鉴权的 WebSocket 都按 `@zhin.js/console-protocol` 的权限表放行，未登记的一律拒绝。

  **破坏性变更**

  - `http.tokens` 与演示模式（`scope: demo` / `user`）删除；配置里仍有 `http.tokens` 时 Host 拒绝启动。Host 配置 Schema 同步删除该字段。
  - `http.token` 变为初始化令牌：只在创建第一个所有者之前有效，之后在所有接口上被拒绝。
  - 未在 `CONSOLE_WS_PERMISSIONS` 登记、又使用 Host 鉴权的插件 WebSocket 不再接受 Console 账号；插件自己的 WebSocket 应改用 `ws(path, { auth: 'protocol' })` 并自行校验凭据（新增 `verifyProtocolAccessToken`、`isLoopbackAddress`）。
  - OneBot 11 / 12、NapCat、Milky 的反向 WebSocket 改为只认适配器自己的 `access_token`；未配置 `access_token` 时只接受本机回环连接。
  - `zhin doctor --live` 等改从 `ZHIN_CONSOLE_TOKEN` 读取 API 令牌（仍兼容 `ZHIN_HTTP_TOKEN`）。

  **迁移步骤**（详见文档「升级到 Console 访问控制」）

  1. 升级后用 `http.token` 打开 Console 初始化向导创建第一个所有者，或运行 `zhin console init`（脚本：`zhin console init --yes --owner <名> --password-stdin`）。
  2. 删除配置里的 `http.tokens`，在 Console「访问控制」里为原来的令牌持有人创建用户并绑定角色（`viewer` / `operator` / `admin`）；演示环境改用 `viewer` 账号。
  3. 自动化在 Console 签发 API 令牌，放进 `ZHIN_CONSOLE_TOKEN`。
  4. 从其他机器或容器连接的反向 WebSocket endpoint 补上 `access_token`。
  5. 忘记密码或所有者被锁时，停下 Host，用 `zhin console user passwd|enable|create` 离线恢复。

  MCP / A2A 的 Bearer 访问同样接受用户 API 令牌（分别需要 `mcp.access`、`a2a.access`）。适配器与插件文档同步改为账号与角色的说法。

- 5cd9d3d: HTTP 路由契约改为 Web 标准 `Request` / `Response`（ADR 0054 §2，B1.0）

  - host-http-contract：路由处理函数签名改为 `(request, context) => Response`，`context` 提供 `url`、`params`、`principal`、`remoteAddress`；新增 `readBodyBytes` / `readTextBody` / `readJsonBody`（带大小上限，超限先读完再报 413）、`jsonResponse` / `emptyResponse`、带背压的 `createResponseStream`（SSE、大文件下载）与 `WsConnection`。契约不再引用 `node:http` / `ws`。
  - host-http：Node 服务器移到 `@zhin.js/host-http/node`（`createHttpHost`），负责 Node 请求与 `Request` / `Response` 的互转；认证结果经 `context.principal` 传给路由，删除旧的按请求取主体的辅助函数；未预期的异常只返回通用错误信息，细节写日志。
  - runtime、mcp、a2a、gateway、zhin.js、calendar 插件与各适配器的 Webhook / 反向 WebSocket 路由迁移到新契约，行为不变。

- Updated dependencies [540a7f2]
- Updated dependencies [53932e5]
- Updated dependencies [57c6cdc]
- Updated dependencies [e1fda87]
- Updated dependencies [4e8ba38]
- Updated dependencies [a9c7a13]
- Updated dependencies [120e225]
- Updated dependencies [c2bbdcf]
- Updated dependencies [c2bbdcf]
- Updated dependencies [63595fc]
- Updated dependencies [5120367]
- Updated dependencies [fd055d2]
- Updated dependencies [4e8ba38]
- Updated dependencies [cc7a5f9]
- Updated dependencies [4e8ba38]
- Updated dependencies [f8bf684]
- Updated dependencies [e0bc008]
- Updated dependencies [5cd9d3d]
- Updated dependencies [5cd9d3d]
- Updated dependencies [c2bbdcf]
- Updated dependencies [f8bf684]
- Updated dependencies [663473b]
- Updated dependencies [c606d51]
- Updated dependencies [5cd9d3d]
- Updated dependencies [d655ef0]
- Updated dependencies [1e54b1e]
  - @zhin.js/client@1.1.32
  - @zhin.js/adapter@1.1.33
  - @zhin.js/core@1.2.0
  - @zhin.js/logger@1.1.3
  - @zhin.js/host-http@1.2.0
  - @zhin.js/feature-kit@1.1.16
  - @zhin.js/console-contract@1.1.6
  - @zhin.js/im-contract@1.1.14
  - @zhin.js/page@1.1.18

## 1.1.30

### Patch Changes

- Updated dependencies [0c62176]
  - @zhin.js/client@1.1.31

## 1.1.29

### Patch Changes

- Updated dependencies [8ff7d44]
- Updated dependencies [f948af1]
  - @zhin.js/client@1.1.30

## 1.1.28

### Patch Changes

- Updated dependencies [0d76a7c]
  - @zhin.js/client@1.1.28
  - @zhin.js/adapter@1.1.32
  - @zhin.js/core@1.1.60

## 1.1.27

### Patch Changes

- Updated dependencies [8adce16]
  - @zhin.js/client@1.1.27
  - @zhin.js/console-contract@1.1.5
  - @zhin.js/host-http@1.1.17
  - @zhin.js/core@1.1.59
  - @zhin.js/page@1.1.17
  - @zhin.js/adapter@1.1.31
  - @zhin.js/feature-kit@1.1.15
  - @zhin.js/skill@1.1.16

## 1.1.26

### Patch Changes

- Updated dependencies [cbf1fb1]
- Updated dependencies [008ccad]
- Updated dependencies [a1f1028]
  - @zhin.js/client@1.1.26
  - @zhin.js/console-contract@1.1.4
  - @zhin.js/page@1.1.16
  - @zhin.js/core@1.1.58
  - @zhin.js/im-contract@1.1.13
  - @zhin.js/host-http@1.1.16
  - @zhin.js/adapter@1.1.30
  - @zhin.js/feature-kit@1.1.14
  - @zhin.js/skill@1.1.15

## 1.1.25

### Patch Changes

- fed2c27: Upgrade Console Host, Plugin Pages compiler/DX, and `/sandbox` workbench:

  - Populate React 19, `react-dom/client`, and `react-router-dom` named exports and standalone ESM fallback in `@zhin.js/pagemanager`.
  - Re-export `definePage` from `@zhin.js/page`, forward all `PageMetadata` fields (`group`, `order`, `parent`, `fullWidth`, `titleI18n`), and inject `{ pluginId, owner, localName, route, title }` props into page components.
  - Add `definePluginConsoleRpc.withConfig<TConfig>()` and `@zhin.js/client` `createDeclarativePage` helper.
  - Upgrade local Console shell (`page-renderer.ts`), live `log:entry` SSE broadcasts, and `/sandbox` simulated sender identity/role switching and rich segment rendering.

- ed768db: Sandbox `ready` no longer waits on a hung Docker CLI: the shell-isolation probe now has a hard 750ms deadline (SIGKILL + "timed out" status) instead of relying on execFile reporting after stdio closes.
- 74e7e87: Sandbox 工作台页面现在自带完整样式：改用 Console 主题 token（含回退值）、最小 12px 字号、手机端 44px 点按目标、暗色可用的遮罩色，移除对 Tailwind 工具类和 `adapterConsoleStyles` 的依赖，并为 Markdown 表格/代码块/列表与快捷键提示行补齐样式；表情列表加载失败与消息解析失败会以内联提示显示。本版本发布后 Console 可以删除 `agent-playground.css` 以及 `remote-entry-style-contract.ts` 中的 Sandbox 类名登记。
- Updated dependencies [6163abc]
- Updated dependencies [fed2c27]
- Updated dependencies [bc6ccb1]
- Updated dependencies [72b5a12]
- Updated dependencies [aa41889]
- Updated dependencies [4427e72]
- Updated dependencies [22bd14a]
  - @zhin.js/core@1.1.57
  - @zhin.js/client@1.1.25
  - @zhin.js/page@1.1.15
  - @zhin.js/im-contract@1.1.12
  - @zhin.js/adapter@1.1.29
  - @zhin.js/host-http@1.1.15
  - @zhin.js/feature-kit@1.1.13
  - @zhin.js/skill@1.1.14

## 1.1.24

### Patch Changes

- 41ff1a5: ADR 0044 C5: every official adapter now declares a capability `profile` (its `segments` moved into `profile.default.messaging.segments`). icqq declares the complete profile (per conversation kind: scene, all 14 actions with real limits, events, feedback, delivery) and implements the seven new management ports (`pokeUser`, `unmuteGroupMember`, `muteAllGroupMembers`, `setGroupCard`, `setGroupTitle`, `setGroupEssence`, `inviteGroupMember`) with fresh bot-role reads. qq official declares its passive reply windows; undeclared capabilities stay unsupported.
- 299863a: ADR 0044 C3: runtime consumers read capabilities instead of platform names. Scene facts (group info, member profile) are queried where the profile declares `scene.groupInfo` / `scene.memberProfile`; activity feedback (reaction, typing, status message, refresh interval, quote-only delivery) follows `feedback`, `actions.reaction` and `delivery.proactive` and the per-platform table is gone; large inline media is spooled only where `delivery.spool` is declared; the sandbox ingress and its console shell follow a new additive `runtime.sandbox` capability. `defineAgentTool` and Skill frontmatter accept `requiresCapabilities` (for example `actions.mute`), evaluated against the per-turn `TurnCapabilities`, so moderation tools disappear when the Bot is not an administrator and return when it is; the icqq/qq keyword boost in tool selection is removed and the icqq group-admin tools are tagged. The `icqq` command-line special case in the exec policy is now a generic `registerSensitiveExecCommand` rule registered by the icqq plugin. `EndpointCapabilities` gains a serializable per-kind `kinds` view. Adapters without a profile keep their previous behaviour (their derived profile also reads the management ports they implement).
- 4fe49b5: 支持配置按需生效：分离保存与有效版本，独立变更先应用，账号资料更新保留连接，模型按回合使用确定版本；Console 返回结构化应用结果。监听改为仅显式 --watch 启用，开发模板显式选择源码和配置监听。

  自变更消费配置应用回执，避免已处理配置被二次重载；持久化本次写入修订和应用结果，未知结果或修订冲突时停止自动续作并保留现场，恢复不会覆盖未经本次变更确认的配置。

- cce07db: Refresh adapter Console pages with lightweight black/white/gray surfaces, clearer account and login workflows, responsive layouts, accessible focus states, and self-contained light/dark styling. Apply the shared visual language to Sandbox conversations and Bilibili comment review while preserving runtime authority and platform send paths.
- Updated dependencies [b249e5e]
- Updated dependencies [57661f6]
- Updated dependencies [cbd3f14]
- Updated dependencies [299863a]
- Updated dependencies [aaa93d7]
- Updated dependencies [bd524d1]
- Updated dependencies [126ae99]
- Updated dependencies [4fe49b5]
- Updated dependencies [cce07db]
- Updated dependencies [b652db3]
- Updated dependencies [0315ba0]
  - @zhin.js/core@1.1.56
  - @zhin.js/adapter@1.1.28
  - @zhin.js/im-contract@1.1.11
  - @zhin.js/skill@1.1.13
  - @zhin.js/host-http@1.1.14
  - @zhin.js/feature-kit@1.1.12
  - @zhin.js/client@1.1.24
  - @zhin.js/page@1.1.14

## 1.1.23

### Patch Changes

- af8f803: Use the current Endpoint's platform profile for Agent account identity, with per-field configured fallbacks and scoped, identity-approved profile tools. Keep SOUL first-person and independent of account names. Profile ports preserve the source Client, cancellation, truthful update outcomes and private image authority.

  Adapter Feature API 2.1 and Tool Feature API 1.1 describe the additive profile requirements; new Core, official adapters and generated plugins declare the corresponding floors. Existing compatible API-2.0/API-1.0 plugins remain accepted by the newer providers. npm releases remain patch.

  Private IM assets now bind to the full canonical conversation and principal. Existing IM asset records that contain only the earlier lossy hash remain on disk until their original expiry, but cannot be safely rebound; recapture them. No automatic file deletion, platform profile mutation or workspace SOUL rewrite occurs during upgrade.

- 26fda97: Deliver validated final answers progressively through configured QQ C2C, Telegram drafts, Slack streams, Lark cards and Sandbox updates. Keep complete-message delivery for unsupported scenes, disabled adapters and outbound middleware that does not explicitly support revisions. Discord retains complete-message delivery.

  Preserve source-account leases, media order and confirmed delivery facts across cancellation, capacity rollover and follow-up answer phases. Preview drafts and uncertain outcomes do not become sent history. Bound each reply's semantic snapshot to 1 MiB, retain confirmed prefixes on failure and avoid replaying published answers.

  Project the latest confirmed message revision into paginated conversation history and synchronize Sandbox message updates across connections. Existing adapter implementations and complete-send callers remain compatible.

- 976886c: Preserve confirmed progressive reply content, routing and delivery evidence across cancellation, rollover and closing failures without replaying published text. Keep error dispositions and actual message references, and abort the owning provider request when its functional text consumer fails.

  Enable native Sandbox Markdown through the real Core projection so Console updates retain formatting in one message. Preserve instance-level streaming opt-outs, recall tombstones and multi-page synchronization. The first safe content is immediate; later updates retain the configured pacing, including large valid intervals.

  Keep Slack and Lark Markdown streaming within the current physical message. When continuation formatting cannot be verified, stop and retain confirmed content instead of replaying or silently changing it to plain text. Plain-text continuations retain their original reply route.

  Use rebuildable revision metadata and indexes in the existing conversation event table for bounded SQL history reads. Original event JSON and retention remain unchanged; older writers and models keep their compatible read path. Supported adapter streaming remains enabled by default, with complete-message fallback for disabled settings or outbound middleware without incremental: true.

- 3c1912f: Restore legacy Sandbox streaming history updates while preserving revision precedence, creation order, recall boundaries and browser-cache provenance. Report empty QQ send plans as not sent before any platform call.

  Seek past completed conversation-history backfill batches instead of re-scanning the migrated prefix. Preserve original event data, retention and compatible older writers.

  Report terminal provider quota and billing failures after publication without regeneration, and isolate synchronous diagnostic failures from provider outcomes and retry/fallback decisions.

- Updated dependencies [b88e988]
- Updated dependencies [f78eb84]
- Updated dependencies [c15cef9]
- Updated dependencies [b0c02a2]
- Updated dependencies [af8f803]
- Updated dependencies [26fda97]
- Updated dependencies [976886c]
- Updated dependencies [032dc96]
  - @zhin.js/adapter@1.1.27
  - @zhin.js/client@1.1.23
  - @zhin.js/im-contract@1.1.10
  - @zhin.js/core@1.1.55
  - @zhin.js/page@1.1.13
  - @zhin.js/host-http@1.1.13
  - @zhin.js/feature-kit@1.1.11
  - @zhin.js/skill@1.1.12

## 1.1.22

### Patch Changes

- Updated dependencies [5e878ba]
  - @zhin.js/page@1.1.12

## 1.1.21

### Patch Changes

- 2c3610a: Move account lifecycle ownership into the generic Adapter base and let native Endpoints retain their SDK Client inheritance. Infer platform-specific operation Sessions from a single adapter registry while preserving command parameter, option, configuration and factory inference.

  Bind message replies, management ports, login challenges and Agent cancellation to the captured account incarnation. Persist runtime account intent with encrypted, revision-checked Host storage; keep account management independent of Root process restarts. Require explicit operator confirmation before importing existing accounts, and give replacement accounts a new identity without inheriting previous Sessions.

  Expose account save, start, stop, update and replacement through the existing adapter Console, with exact account ownership, truthful pending/unknown outcomes and no startup configuration or environment-file rewrites.

  Complete the target migration across every adapter, the public authoring API, generators, examples and Console. This intentionally removes the old create factory, inheritable Endpoint/ClientEndpoint classes, Client descriptors and file-rewrite account management; plugin authors must use createAdapter, native Client inheritance and the single AdapterRegistry. Satori and OneBot12 require explicit platform/userId selection, and WeCom requires a separate agentId.

  Verify opaque credential changes before the same configuration snapshot is committed. Drain admitted native callbacks across close/rollback, cancel target work on stop, and keep raw transport parsing, platform ACK timing and SDK native methods under their existing owners. Account metadata conceals credentials carried in URLs.

- a9f4e48: PATCH COMPATIBILITY CUTOVER: this batch intentionally changes plugin APIs. The maintainer explicitly chose patch releases with declared version boundaries. Upgrade the complete tested dependency set; patch numbering does not promise compatibility with the removed interfaces.

  The first planned floors are zhin.js 1.1.19, Core 1.1.54, Adapter 1.1.26, FeatureKit 1.1.10, Plugin Runtime 1.1.18, Runtime/Isolate 1.1.16 and Agent 1.1.45. Keep old-interface plugins with the earlier locked stack until they are migrated. Adapter's independent Feature API changes from 1.0.0 to 2.0.0; official consumers declare ^2.0.0. Existing Feature API admission rejects explicitly incompatible ranges; omitted API metadata keeps its existing behavior and does not certify compatibility. Runtime engine and patch-only release gates remain unchanged.

  Use the native-Client Adapter target contract, canonical FeatureKit AdapterRegistry augmentation and named Endpoint control/management requests. Route message controls from canonical message/conversation refs; retain exact source authority and propagate caller/account/explicit-Root-stop cancellation. Replace removed Agent activity feedback exports with source-bound feedback. HMR pause/resume belongs to concrete plugin instances; plugins choose accepted-work policy without changing Controller commit/rollback authority. Cooperative worker/process control cancellation does not kill an isolate or reopen retired business admission.

  Provide authenticated historical-data preview, exact selected binding, transactional application, authoritative inspection and explicit resumption, including active games. Preserve before-images and journals; never replay an unconfirmed effect, infer an account from an alias, or reuse historical permission grants. Owner V2 approvals remain inactive legacy data, while new writes use V3. Rollback requires matching software, lockfile and verified data; installing old code alone cannot read a new V3 approval file. Conflicting after-images are never overwritten.

  See docs/plans/adapter-operation-version-boundaries.md and the Chinese/English upgrade guide for the complete version inventory, custom-plugin changes, acceptance and recovery sequence. These code and metadata changes do not authorize merging, publication, deployment, login, production migration or removal of installed workspace patches.

- 6749002: Keep interactive runtime turns and their synchronous children running without fixed iteration or total wall-clock caps. Share configured token quotas across the live turn, retain cancellation and authorization, compact child context independently, and report periodic progress without additional model calls or blocking final delivery. Scheduled, unattended, independent background and legacy API budgets remain unchanged.

  Stabilize prompt prefixes by keeping conversation identity in the session-stable system tail and fresh scene state after the current message. Shorten and escape the host-context boundary, preserve permission-filtered tool disclosure, and omit fixed iteration ceilings from continuous-run traces.

  Project repeated inspections of the same private image only once per model request, preserving resource access checks, transient lifetime, and the existing inspection limit.

- d38fb4b: Pass normalized message segments through the canonical Core ingress. Approval callbacks now reach the existing interaction authority instead of being interpreted as ordinary text. Keep the legacy metadata projection for older consumers.
- 9a9bbd9: Support concurrent Console connections with per-conversation subscriptions and negotiated input echoes. Preserve Bot identities, legacy clients and server-side approvals; isolate other conversations and demo connections, and leave delivery unconfirmed when no subscriber accepts a reply.

  Reuse Console conversation, usage and request readers within the active workspace when available, with a standalone-page fallback for older shells. Isolate trace reads and cancellation feedback across scene and connection changes without repeating cancellation requests.

  Recover Host-scoped conversation metadata, canonical chat history, read-only offline results and current live interactions without migrating browser caches or replaying execution. Keep historical controls read-only and use the existing server authority for live answers.

  Retire matching native prompt controls when an authoritative read confirms they are no longer pending, without disabling unrelated plugin messages or inferring approval success.

  Keep cancellation feedback separate from trace-read errors, so cached events and subsequent trace refreshes cannot hide a failed stop request. Show read errors alongside the available trace and keep feedback scoped to the original connection and conversation.

- 8f2affe: Keep Sandbox WebSocket message IDs consistent with canonical delivery receipts, preserving explicit IDs from existing wire envelopes.

  Present the Sandbox as Conversations and link its conversation and trace actions to the existing Console session details, preserving the encoded session identity.

- Updated dependencies [2c3610a]
- Updated dependencies [a9f4e48]
- Updated dependencies [f8505b0]
- Updated dependencies [2c3610a]
  - @zhin.js/adapter@1.1.26
  - @zhin.js/feature-kit@1.1.10
  - @zhin.js/core@1.1.54
  - @zhin.js/host-http@1.1.12
  - @zhin.js/client@1.1.22
  - @zhin.js/page@1.1.11
  - @zhin.js/skill@1.1.11

## 1.1.20

### Patch Changes

- Updated dependencies [6345a38]
- Updated dependencies [ff3efe7]
- Updated dependencies [c58c589]
  - @zhin.js/adapter@1.1.25
  - @zhin.js/client@1.1.21
  - @zhin.js/core@1.1.53
  - @zhin.js/im-contract@1.1.9

## 1.1.19

### Patch Changes

- Updated dependencies [f67883e]
- Updated dependencies [e23cabc]
- Updated dependencies [4d728c0]
- Updated dependencies [24a2b71]
- Updated dependencies [d0e1fac]
- Updated dependencies [1ca669a]
- Updated dependencies [3771f7a]
- Updated dependencies [4f96ad5]
  - @zhin.js/core@1.1.52
  - @zhin.js/adapter@1.1.24
  - @zhin.js/host-http@1.1.11
  - @zhin.js/im-contract@1.1.8
  - @zhin.js/client@1.1.20

## 1.1.18

### Patch Changes

- d5d7294: Console 里的 sandbox 页面改名为「试聊一下」（原「Agent 试验台」），面向普通用户（#970）。只改显示名称，路由 `/sandbox`、配置项和协议不变；导出的执行报告落款同步改名。若有脚本按旧标题 “Agent 试验台” 匹配页面，请改为 “试聊一下”，或改用路由 `/sandbox`。
- af29996: 为 Page 元数据增加可选 titleI18n，在页面目录、导航与 Console 客户端注册链路中保留显式标题翻译。Sandbox 页面提供英文导航标题，缺少对应语言时保留插件原题，不修改路由或访问规则。
- 53bc6a0: 适配器配置标签、端点命令和工具反馈支持中英文；复用当前操作语言，保持协议值、用户内容、身份、权限与发送链路不变。Sandbox 展示使用项目语言，QQ 绑定与交互状态保留完整会话身份。
- Updated dependencies [334e92d]
- Updated dependencies [f3b7c9f]
- Updated dependencies [658a5fb]
- Updated dependencies [144a17b]
- Updated dependencies [af29996]
- Updated dependencies [18296cf]
- Updated dependencies [08e64de]
- Updated dependencies [9cade30]
- Updated dependencies [53bc6a0]
- Updated dependencies [7595136]
- Updated dependencies [b8e594e]
- Updated dependencies [66b6404]
- Updated dependencies [adb4af2]
- Updated dependencies [69f9ef6]
- Updated dependencies [17d1301]
  - @zhin.js/adapter@1.1.23
  - @zhin.js/host-http@1.1.10
  - @zhin.js/client@1.1.19
  - @zhin.js/console-contract@1.1.3
  - @zhin.js/page@1.1.10
  - @zhin.js/core@1.1.51
  - @zhin.js/skill@1.1.10
  - @zhin.js/im-contract@1.1.7
  - @zhin.js/feature-kit@1.1.9

## 1.1.17

### Patch Changes

- @zhin.js/core@1.1.50
- @zhin.js/client@1.1.18

## 1.1.16

### Patch Changes

- Updated dependencies [f98025b]
- Updated dependencies [66ec1a5]
- Updated dependencies [7d68df6]
- Updated dependencies [bf0fa9f]
- Updated dependencies [3326db3]
- Updated dependencies [e91235e]
- Updated dependencies [6da2bad]
- Updated dependencies [3781f1c]
  - @zhin.js/core@1.1.50
  - @zhin.js/adapter@1.1.22
  - @zhin.js/im-contract@1.1.6
  - @zhin.js/page@1.1.9
  - @zhin.js/host-http@1.1.9
  - @zhin.js/feature-kit@1.1.8
  - @zhin.js/skill@1.1.9
  - @zhin.js/client@1.1.17

## 1.1.15

### Patch Changes

- Updated dependencies [974fa85]
- Updated dependencies [1e9b3d6]
  - @zhin.js/core@1.1.49
  - @zhin.js/client@1.1.16

## 1.1.14

### Patch Changes

- Updated dependencies [db06de8]
  - @zhin.js/core@1.1.48

## 1.1.13

### Patch Changes

- b8317b0: Document the full Sandbox WebSocket wire protocol in the README: connection paths, token and demo-scope rules, close codes, every inbound field (including `messageId`, button `action` segments and `agentRun`), and the `ready`, reply and read-only `error` frames with media segment handling.
- Updated dependencies [5be09ae]
- Updated dependencies [a3ab153]
- Updated dependencies [e8f7309]
- Updated dependencies [5afc18f]
- Updated dependencies [f30be42]
- Updated dependencies [d3563d9]
- Updated dependencies [c618eb7]
- Updated dependencies [fbfefb7]
  - @zhin.js/core@1.1.47
  - @zhin.js/adapter@1.1.21
  - @zhin.js/client@1.1.15
  - @zhin.js/feature-kit@1.1.7
  - @zhin.js/im-contract@1.1.5
  - @zhin.js/page@1.1.8
  - @zhin.js/skill@1.1.8
  - @zhin.js/host-http@1.1.8

## 1.1.12

### Patch Changes

- 9816c18: 将应用插件装配改为 configVersion: 2：主配置 plugins 映射实例名到包，disable_plugins 控制启停，业务配置使用顶层同名块。package.json 继续保留 features、entry、engine 等包契约，并支持静态 displayName/icon。

  这是配置格式的破坏性更新：旧配置不能继续运行，请先停止 Bot，运行 `zhin migrate instances` 预览，再使用 `--apply` 转换；提供备份与中断继续/回滚，无法无损转换的嵌套、optional 和别名碰撞需人工迁移。Runtime、Console、CLI 与创建向导统一使用新声明。

  保留框架顶层 `menuKeyword` / `menuStyle`，通过当前 generation 的 Root 配置视图供 Command Feature 消费；严格校验和配置修改不会丢失菜单设置，子实例配置保持隔离。

- Updated dependencies [c407bd2]
- Updated dependencies [064b06d]
- Updated dependencies [2b4d6dc]
- Updated dependencies [b58548a]
- Updated dependencies [e914a93]
- Updated dependencies [e914a93]
- Updated dependencies [064b06d]
  - @zhin.js/core@1.1.46
  - @zhin.js/feature-kit@1.1.6
  - @zhin.js/host-http@1.1.7
  - @zhin.js/client@1.1.14
  - @zhin.js/adapter@1.1.20
  - @zhin.js/page@1.1.7
  - @zhin.js/skill@1.1.7

## 1.1.11

### Patch Changes

- @zhin.js/core@1.1.45
- @zhin.js/client@1.1.13

## 1.1.10

### Patch Changes

- Updated dependencies [dd7f25f]
  - @zhin.js/core@1.1.45
  - @zhin.js/client@1.1.12

## 1.1.9

### Patch Changes

- 75e26a6: Raise the supported Node.js range to `>=22.19.0` (was `^20.19.0 || >=22.12.0`). `@zhin.js/ai` depends on undici 8, whose `engines` require Node >=22.19.0; on Node 20 it crashes at import (`webidl.util.markAsUncloneable is not a function`). CI already tests only Node 22 / 24 / 26. `zhin doctor`, `zhin new`, `zhin migrate` and `create-zhin-app` now check for and write the same range.
- fdc2148: Unblock external plugin authors.

  - Published manifests no longer expose the source-only `development` export condition (it pointed at `./src/*.ts`, which is not in the tarball, so Vitest 4 and other tools that enable `development` failed to import Zhin packages). Each package now carries `publishConfig.exports` without that condition; `pnpm publish` swaps it in when packing, and the monorepo keeps source-level development.
  - `zhin new` no longer crashes without arguments (uses inquirer `select` instead of the removed `list` prompt; same fix for `zhin onboard` and `zhin pub`). The generated package.json uses `^x.y.z` ranges derived from installed versions instead of `latest`, declares capability packages as optional peers (plus devDependencies for local tests) instead of dependencies, sets `zhin.entry` to `./plugin.js` and builds sibling JavaScript on `prepack`, fixes the adapter template test, and adds `--package-name`. `--skip-install` now also skips the project-root install.

- Updated dependencies [75e26a6]
- Updated dependencies [fdc2148]
  - @zhin.js/adapter@1.1.19
  - @zhin.js/client@1.1.11
  - @zhin.js/console-contract@1.1.2
  - @zhin.js/core@1.1.44
  - @zhin.js/feature-kit@1.1.5
  - @zhin.js/host-http@1.1.6
  - @zhin.js/im-contract@1.1.4
  - @zhin.js/page@1.1.6
  - @zhin.js/skill@1.1.6
  - @zhin.js/logger@1.1.2

## 1.1.8

### Patch Changes

- 9891e66: Endpoint 新增运行期 `selfUserId` 访问器与受保护的 `reportSelfUserId()`（`EndpointImplementation` 另可声明 `selfUserId`，`EndpointActivationContext` 提供 `reportSelfUserId`），并新增进程级 Peer Registry（`getProcessPeerRegistry()` / `createPeerRegistry()`）。账号仅在 generation active 后登记，回滚 / retire / stop 后移除；`EndpointIdentity` 保持不可变。ICQQ 在 `system.online` 上报 uin；OneBot11 ws/wss 从事件 `self_id` 与 `get_login_info` 上报；Sandbox 以配置的 bot id 作为合成账号。未上报的旧 Endpoint 不进入 Registry（fail closed），不会用配置 id 兜底。OneBot12 / napcat / milky 等其余适配器留待后续。

  Peer Registry 使用登记序号（新 generation 胜出），旧实例在新实例登记后再次上报不会覆盖新条目；空值或非字符串的读取查询返回未命中而不抛错；OneBot11 在 stop 时清空 `selfUserId`。

  登记序号在 Endpoint 激活时通过 `PeerRegistry.reserve()` 分配，新实例先上报、旧实例晚到的首次上报不会覆盖新条目。

- Updated dependencies [9891e66]
- Updated dependencies [bf52b40]
- Updated dependencies [bf52b40]
- Updated dependencies [bf52b40]
- Updated dependencies [386150d]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [4778587]
- Updated dependencies [40537e3]
- Updated dependencies [681abf3]
- Updated dependencies [b3fea8c]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
  - @zhin.js/adapter@1.1.18
  - @zhin.js/core@1.1.43
  - @zhin.js/host-http@1.1.5
  - @zhin.js/feature-kit@1.1.4
  - @zhin.js/client@1.1.10
  - @zhin.js/page@1.1.5
  - @zhin.js/skill@1.1.5

## 1.1.7

### Patch Changes

- Updated dependencies [5ab6307]
  - @zhin.js/core@1.1.42

## 1.1.6

### Patch Changes

- badcc1f: Unify lazy JSX and HTML delivery across commands, inbound middleware and registered components. Remove the former JSX/template component runtimes, respect declared adapter HTML policies, and preserve author/generation ownership for automatic and explicit replies.

  Add the optional @zhin.js/components library with composable JSXRenderable display props, shared themes, symmetric spacing and local style/text overrides. Include tables, lists, Markdown with highlighted code blocks, and display-only checkbox, radio, switch and button states; provide a reusable preview gallery. Update scaffolds, examples and public authoring documentation together.

  Add optional official Tailwind static-utility compilation to inline styles. Consolidate raster rendering on @pixel.js/shotium, remove the Satori image toolkit, and align raster format contracts with actual PNG/JPEG/WebP results.

  Reject cascade-dependent Tailwind values including unset, track the installed Tailwind version in the bundled theme provenance, and preserve both repository and upstream MIT attribution. Keep optional gallery dependency failures visible and document asynchronous Tailwind initialization.

- Updated dependencies [badcc1f]
  - @zhin.js/core@1.1.41
  - @zhin.js/feature-kit@1.1.3
  - @zhin.js/adapter@1.1.17
  - @zhin.js/page@1.1.4
  - @zhin.js/skill@1.1.4
  - @zhin.js/host-http@1.1.4
  - @zhin.js/client@1.1.9

## 1.1.5

### Patch Changes

- b9b3953: Fix adapter connection races, transport health reporting, candidate rollback and delivery acknowledgement boundaries. Separate generation admission from locally observed connectivity, reject unconfirmed message receipts, and mark uncertain delivery results without recommending automatic replay.

  Class and compact endpoints should expose a `transportState` getter to report physical connection or local listener health. Unobserved endpoints now report an unknown transport and remain offline in diagnostics. Platform stability tiers remain unchanged until real account acceptance evidence is available.

- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
  - @zhin.js/adapter@1.1.16
  - @zhin.js/im-contract@1.1.3
  - @zhin.js/core@1.1.40
  - @zhin.js/host-http@1.1.3
  - @zhin.js/skill@1.1.3
  - @zhin.js/client@1.1.8

## 1.1.4

### Patch Changes

- Updated dependencies [43eda99]
- Updated dependencies [0de4836]
- Updated dependencies [fa542a2]
  - @zhin.js/core@1.1.39
  - @zhin.js/console-contract@1.1.1
  - @zhin.js/page@1.1.3
  - @zhin.js/adapter@1.1.15

## 1.1.3

### Patch Changes

- Updated dependencies [5b5d270]
- Updated dependencies [36c2eb9]
  - @zhin.js/im-contract@1.1.2
  - @zhin.js/core@1.1.38
  - @zhin.js/client@1.1.7
  - @zhin.js/adapter@1.1.15
  - @zhin.js/page@1.1.2
  - @zhin.js/host-http@1.1.2
  - @zhin.js/feature-kit@1.1.2
  - @zhin.js/skill@1.1.2

## 1.1.2

### Patch Changes

- 8740059: Standardize TypeScript capabilities on named module directories such as `commands/foo/index.ts`, `middlewares/audit/index.ts`, `handlers/message-receive/index.ts`, `pages/workroom/index.tsx`, and `mcps/filesystem/index.ts`. Only the fixed `index` entry is discovered; sibling files remain private helpers.

  Command route segments come from directories, while `[name]`, `[[name]]`, `[...name]`, and `[[...name]]` directories declare dynamic parameters. Plugin owners do not enter the route unless their config explicitly sets `commandNamespace`; Endpoint `commandPrefix` remains platform-owned and defaults to an empty string.

  Migrate the built-in adapters, plugins, examples, generators, migration tooling, hot reload classification, Agent authoring surfaces, documentation, and release artifacts to the explicit entry convention.

  Make Tool ownership and progressive disclosure explicit across all four supported locations: plugin-public `tools/`, Agent-private `agents/<name>/tools/`, Skill-private `skills/<name>/tools/`, and Agent-Skill-private `agents/<name>/skills/<name>/tools/`. Move adapter and group-suite operations that require domain instructions into their owning Skills so `load_skill` is the only path that unlocks their schemas.

  Remove the package-root `agent/` convention. Public capabilities now use named package-root directories, schedules use `schedules/<name>/index.ts` or `plugin.ts` injection, MCP connections use `mcps/<name>/index.ts`, Prompt Sections use `prompt-sections/<name>/index.ts`, Agent definitions use `agents/<name>/`, and permission vocabulary is published as `PERMITS.md`.

- 25a845a: Unify Skills on `skills/<name>/SKILL.md`, support Agent-private Skills and nested Skill-private Tools, publish and mount existing plugin Skills, add governed Skill metadata and Turn access filtering, unlock only already-admitted same-owner Tools, and make `on-risk` and `once` approval behavior precise.
- c6be75f: Require the canonical expanded Sandbox endpoint configuration. The protocol no longer reinterprets nested `endpoints` or reads endpoint identity and owner from `process.env`; the empty-endpoint local development path keeps explicit stable defaults.
- 698f16f: Replace ambiguous command approval modes with `ask`, `auto`, and `bypass`, add a fail-closed review Agent, and scope remembered human decisions to the current invocation, sender, or conversation.
- 5c3858e: Make `@zhin.js/im-contract` the explicit zero-dependency owner of transport identities, canonical segments, media guards, conversation facts, stores, and delivery contracts. Platform adapters now read media contracts from that foundation instead of reaching through Core.
- Updated dependencies [c861789]
- Updated dependencies [1414ccb]
- Updated dependencies [743d470]
- Updated dependencies [62dee52]
- Updated dependencies [cd54131]
- Updated dependencies [244e475]
- Updated dependencies [a9e4a40]
- Updated dependencies [5855db7]
- Updated dependencies [ec921d2]
- Updated dependencies [8740059]
- Updated dependencies [25a845a]
- Updated dependencies [103f2c3]
- Updated dependencies [9110ab8]
- Updated dependencies [cd2a888]
- Updated dependencies [eb3227a]
- Updated dependencies [b853dba]
- Updated dependencies [f474b1d]
- Updated dependencies [e561309]
- Updated dependencies [d4c6175]
- Updated dependencies [7a0e1ca]
- Updated dependencies [103b5d3]
- Updated dependencies [5a7a7f7]
- Updated dependencies [b076eae]
- Updated dependencies [73a24b7]
- Updated dependencies [2dbbc15]
- Updated dependencies [1cb1163]
- Updated dependencies [be3061e]
- Updated dependencies [75f8332]
- Updated dependencies [81935e2]
- Updated dependencies [f9ed01b]
- Updated dependencies [ac0ab50]
- Updated dependencies [5140ce1]
- Updated dependencies [522d75f]
- Updated dependencies [a7611b3]
- Updated dependencies [8823044]
- Updated dependencies [379439b]
- Updated dependencies [11c9352]
- Updated dependencies [6b70e46]
- Updated dependencies [135ac91]
- Updated dependencies [140cf0f]
- Updated dependencies [251e4d2]
- Updated dependencies [203ad34]
- Updated dependencies [e6c5113]
- Updated dependencies [e0f6478]
- Updated dependencies [baef56b]
- Updated dependencies [da0a8e3]
- Updated dependencies [2fd8017]
- Updated dependencies [5c3858e]
- Updated dependencies [507d602]
- Updated dependencies [df9f76b]
  - @zhin.js/core@1.1.37
  - @zhin.js/client@1.1.6
  - @zhin.js/host-http@1.1.1
  - @zhin.js/adapter@1.1.14
  - @zhin.js/feature-kit@1.1.1
  - @zhin.js/page@1.1.1
  - @zhin.js/skill@1.1.1
  - @zhin.js/logger@1.1.1
  - @zhin.js/im-contract@1.1.1

## 1.1.1

### Patch Changes

- Updated dependencies [769e67f]
  - @zhin.js/adapter@1.1.13
  - @zhin.js/core@1.1.36

## 1.1.0

### Minor Changes

- 1fc6270: Reset all 88 published official packages onto the owner-governed 1.1.x stable line. Packages whose historical 1.1.0 version is still available publish as 1.1.0; packages where npm permanently reserves that version use the next available 1.1.x patch. Historical higher version lines remain installable but are superseded, and routine releases after this reset are patch-only.

### Patch Changes

- a34bf91: Publish internal peer dependencies as compatible caret ranges instead of exact versions, preventing compatible internal minor releases from forcing unrelated major bumps.
- Updated dependencies [1fc6270]
  - @zhin.js/adapter@1.1.12
  - @zhin.js/client@1.1.5
  - @zhin.js/console-contract@1.1.0
  - @zhin.js/core@1.1.35
  - @zhin.js/feature-kit@1.1.0
  - @zhin.js/host-http@1.1.0
  - @zhin.js/im-contract@1.1.0
  - @zhin.js/logger@1.1.0
  - @zhin.js/page@1.1.0

## 9.0.1

### Patch Changes

- f7ee28d: Keep the Console SDK as a required dependency instead of also declaring it as an optional peer, which could remove it from a clean pnpm installation and prevent page compilation.
- Updated dependencies [f7ee28d]
  - @zhin.js/adapter@1.2.2
  - @zhin.js/core@1.5.16
  - zhin.js@7.0.1

## 9.0.0

### Patch Changes

- zhin.js@7.0.0

## 8.0.6

### Patch Changes

- Updated dependencies [a728a20]
  - @zhin.js/host-http@1.0.17
  - zhin.js@6.0.15

## 8.0.5

### Patch Changes

- Updated dependencies [fcbff21]
  - @zhin.js/host-http@1.0.16
  - zhin.js@6.0.15

## 8.0.4

### Patch Changes

- Updated dependencies [882a08a]
  - @zhin.js/client@2.1.14
  - zhin.js@6.0.15
  - @zhin.js/core@1.5.15

## 8.0.3

### Patch Changes

- Updated dependencies [d85eddd]
  - @zhin.js/host-http@1.0.15
  - @zhin.js/client@2.1.13
  - @zhin.js/core@1.5.15
  - zhin.js@6.0.15

## 8.0.2

### Patch Changes

- Updated dependencies [a5ee497]
- Updated dependencies [ba7e17a]
- Updated dependencies [7108d0b]
  - @zhin.js/host-http@1.0.14
  - @zhin.js/core@1.5.15
  - zhin.js@6.0.15

## 8.0.1

### Patch Changes

- e9c6a73: Preserve WebSocket path ownership when a previous hot-reload generation stops after its replacement starts.
- 1fc78bc: Unify native platform Client access behind the literal `adapter` discriminant. Handlers infer both native events and Clients, while command, inbound/outbound middleware, and both Agent tool authoring surfaces expose the exact operation-scoped Client through a lazy `$client` getter. Definitions without `adapter` keep `$client` typed as `unknown`, and runtime dispatch rejects adapter mismatches before resolving the Client. Bundled platform tools now use this single path instead of model-provided endpoint ids and adapter-specific dependency wrappers. Every adapter registers one Client/EventMap contract, and protocol adapters including NapCat, Milky, OneBot and Satori now produce transport-independent Client objects rather than letting Endpoint instances impersonate Clients.
- Updated dependencies [4e8117c]
- Updated dependencies [54bfd6b]
- Updated dependencies [12025ee]
- Updated dependencies [09b14d6]
- Updated dependencies [1fc78bc]
  - @zhin.js/adapter@1.2.1
  - @zhin.js/core@1.5.14
  - @zhin.js/host-http@1.0.13
  - @zhin.js/logger@1.0.77
  - zhin.js@6.0.14
  - @zhin.js/feature-kit@1.0.13
  - @zhin.js/page@1.0.13
  - @zhin.js/client@2.1.12

## 8.0.0

### Patch Changes

- Updated dependencies [b10d058]
- Updated dependencies [f2c532f]
  - @zhin.js/client@2.1.11
  - @zhin.js/host-http@1.0.12
  - @zhin.js/adapter@1.2.0
  - @zhin.js/core@1.5.13
  - zhin.js@6.0.13

## 7.0.15

### Patch Changes

- bcc4c87: Probe Docker readiness asynchronously so Sandbox WebSocket permissions and messages are never blocked by the informational ready frame.

## 7.0.14

### Patch Changes

- 9e609f4: Stabilize Sandbox WebSocket regressions by waiting for the server-side connection registration and verifying the demo-scope gate independently from the informational ready frame.

## 7.0.13

### Patch Changes

- 974772e: Replace the user-facing `Prompt` vocabulary with the `UserInteraction` authoring surface for input, confirmation, and selection. Commands and handlers now expose `interaction`; IM Runtime exposes `createInteraction`; schema-driven endpoint collection is named `SchemaInteraction`. The old prompt-named interaction types and properties are removed rather than aliased. User interactions render through one canonical Markdown and keyboard/list presentation module shared by commands and Agent `ask_user` turns.

  Extract the transport-neutral interaction contract into `@zhin.js/interaction`. A discriminated `ask()` API supports text, number, confirmation, single-select, multi-select, and typed lists with structured `title`, `description`, and `tip` content. Typed `sequence()` interactions return one result object keyed by step id, render progress, and retry invalid replies without leaking invalid values to callers.

  Preserve AI Markdown and card command actions through outbound publishing. QQ delivers Markdown with native command buttons; KOOK, Discord, Telegram, DingTalk, and Lark/Feishu now declare and encode their native Markdown dialects while retaining each adapter's interaction policy. Correct QQ callback button action encoding and button style mapping.

- 5969c5b: Add SideEventGateway so adapters forward notice/request/system into HandlerIndex. HandlerContext now exposes only generation-safe capabilities and prompt ports; live Endpoint escape hatches are removed.
- Updated dependencies [5969c5b]
- Updated dependencies [d336a3f]
- Updated dependencies [5969c5b]
- Updated dependencies [5969c5b]
- Updated dependencies [974772e]
- Updated dependencies [5969c5b]
- Updated dependencies [2f786bd]
- Updated dependencies [1312ca0]
- Updated dependencies [985fa22]
  - @zhin.js/im-contract@1.0.4
  - @zhin.js/core@1.5.12
  - @zhin.js/adapter@1.1.11
  - @zhin.js/host-http@1.0.11
  - @zhin.js/client@2.1.10
  - zhin.js@6.0.12
  - @zhin.js/page@1.0.12

## 7.0.12

### Patch Changes

- @zhin.js/core@1.5.11
- zhin.js@6.0.11

## 7.0.11

### Patch Changes

- @zhin.js/core@1.5.10
- zhin.js@6.0.10
- @zhin.js/client@2.1.9

## 7.0.10

### Patch Changes

- eb84b77: fix: 更新文档,建立正确的依赖关系
- Updated dependencies [d3920e9]
  - @zhin.js/core@1.5.10
  - zhin.js@6.0.10
  - @zhin.js/page@1.0.11
  - @zhin.js/adapter@1.1.10

## 7.0.9

### Patch Changes

- Updated dependencies [e4757a8]
- Updated dependencies [c3c0ebf]
  - @zhin.js/host-http@1.0.10
  - @zhin.js/core@1.5.9
  - @zhin.js/client@2.1.8
  - @zhin.js/page@1.0.10
  - @zhin.js/adapter@1.1.9

## 7.0.8

### Patch Changes

- Updated dependencies [63253bb]
- Updated dependencies [953cfe1]
- Updated dependencies [0e73866]
  - @zhin.js/plugin-runtime@1.1.6
  - @zhin.js/core@1.5.8
  - @zhin.js/adapter@1.1.8
  - @zhin.js/host-http@1.0.9
  - @zhin.js/page@1.0.9
  - @zhin.js/client@2.1.7

## 7.0.7

### Patch Changes

- Updated dependencies [36cb1ca]
  - @zhin.js/core@1.5.7

## 7.0.6

### Patch Changes

- @zhin.js/adapter@1.1.7
- @zhin.js/core@1.5.6

## 7.0.5

### Patch Changes

- @zhin.js/adapter@1.1.7
- @zhin.js/core@1.5.5

## 7.0.4

### Patch Changes

- Updated dependencies [0de46a8]
- Updated dependencies [c106ecc]
- Updated dependencies [b0f37ae]
- Updated dependencies [daffd4c]
- Updated dependencies [36c7400]
- Updated dependencies [162fa34]
- Updated dependencies [e40b048]
- Updated dependencies [f1708c3]
- Updated dependencies [e53444f]
- Updated dependencies [92b0dd7]
- Updated dependencies [a7df753]
  - @zhin.js/host-http@1.0.8
  - @zhin.js/im-contract@1.0.3
  - @zhin.js/adapter@1.1.7
  - @zhin.js/plugin-runtime@1.1.5
  - @zhin.js/core@1.5.4
  - @zhin.js/page@1.0.8
  - @zhin.js/client@2.1.6

## 7.0.3

### Patch Changes

- f8c7a54: fix: im
- Updated dependencies [f8c7a54]
  - @zhin.js/logger@1.0.76
  - @zhin.js/client@2.1.5
  - @zhin.js/page@1.0.7
  - @zhin.js/console-contract@1.0.1
  - @zhin.js/host-http@1.0.7
  - @zhin.js/adapter@1.1.6
  - @zhin.js/core@1.5.3
  - @zhin.js/im-contract@1.0.2
  - @zhin.js/plugin-runtime@1.1.4

## 7.0.2

### Patch Changes

- Updated dependencies [afc0e66]
- Updated dependencies [2e41ad5]
- Updated dependencies [9f57124]
  - @zhin.js/core@1.5.2
  - @zhin.js/adapter@1.1.5
  - @zhin.js/im-contract@1.0.1
  - @zhin.js/plugin-runtime@1.1.3
  - @zhin.js/host-http@1.0.6
  - @zhin.js/page@1.0.6

## 7.0.1

### Patch Changes

- Updated dependencies [c8f4d45]
  - @zhin.js/plugin-runtime@1.1.2
  - @zhin.js/page@1.0.5
  - @zhin.js/host-http@1.0.5
  - @zhin.js/adapter@1.1.4
  - @zhin.js/core@1.5.1

## 7.0.0

### Patch Changes

- 4fbff5d: feat!: 多模态双向 Segment 一贯制（BREAKING，无兼容层）

  全框架唯一媒体表达统一为 canonical `Segment` + `MediaRef{kind: url|path|base64|file, value, mime_type?, file_name?, size?}`，新增 audio/video/file 段类型；所有第二形状（legacy `data.url/file/base64` 字段、`mediaRefFromLegacyData`/`mediaRefToLegacyFields` 桥、双写）全部删除。

  - **core**：`SendContent` 一等支持 `Segment[]`；endpoint 出站载荷只含 canonical 段；`resolveOutboundMediaPolicy` 改为纯声明驱动（adapter definition `segments.outboundMedia`），内置策略表删除，未声明回退 `url-or-text`；`ImageContent` 旧桥删除。
  - **ai**：新增 `MediaContentBlock`/`MediaBlockRef`（Segment 同构）与 `UserMessage.media`（当前 turn 媒体，**不持久化**——存储层自动剥离）；`createUserMessage(text, media?)` 签名变更（`ImageContent` 删除）；provider 边界序列化器 `filterMediaBlocksForProvider` + 能力表（缺省 image-only，不支持类型降级占位文本）；ai-sdk 桥媒体块 → SDK image/file parts。
  - **agent**：入站 turn 注入（`turn/inbound-media.ts`）——commMessage 媒体段 → 当前 turn `UserMessage.media`；图片 path 物化、音频默认 STT（`@zhin.js/speech` 可选，失败降级占位）、视频/文件占位；`publishOutboundElements` 产出 canonical Segment；`transcribeAudioPayload` 导出。
  - **cli**：`bridgeRuntimeMessage` 回复链路媒体段透传，不再压平为文本（`$reply` 直达 normalize → adapter）。
  - **全部 20 个平台适配器**：出站媒体只消费 `data.media`（url 直发 / base64 直发 / 平台上传 / 读盘），入站媒体产出 canonical `data.media`；`segments.outboundMedia` 声明与实际消费逐一核对修正；QQ 入站新增 canonical segments（image/audio/video/file/mention/face/reply），图片/语音/视频不再丢失。

  迁移：适配器/插件产媒体一律用 `{ type, data: { media: MediaRef } }`；发送 legacy `data.url/file/base64` 形状的段会被 warn 丢弃。

- Updated dependencies [7c1e63a]
- Updated dependencies [4fbff5d]
- Updated dependencies [5b94d9c]
  - @zhin.js/adapter@1.1.3
  - @zhin.js/core@1.5.0
  - @zhin.js/client@2.1.4

## 6.0.5

### Patch Changes

- Updated dependencies [d8bf702]
  - @zhin.js/host-http@1.0.4
  - @zhin.js/core@1.4.3
  - @zhin.js/client@2.1.3

## 6.0.4

### Patch Changes

- Updated dependencies [45b3256]
  - @zhin.js/core@1.4.3

## 6.0.3

### Patch Changes

- @zhin.js/core@1.4.2
- @zhin.js/client@2.1.2

## 6.0.2

### Patch Changes

- d5cd4aa: Publish Plugin Runtime entry points and convention modules as JavaScript so
  installed npm plugins load on Node without TypeScript stripping. Workspace
  development continues to prefer TypeScript sources for local HMR.

  Remove the unconsumed legacy game hub APIs from game-kit; game navigation and
  records now use ordinary convention commands owned by the game hub plugin.

  - @zhin.js/page@1.0.4
  - @zhin.js/adapter@1.1.2
  - @zhin.js/core@1.4.2

## 6.0.1

### Patch Changes

- 5691aba: 第二轮全量审计修复批（8 面 ~60 bug）：

  - **安全**：email 附件路径穿越修复（basename + downloadPath 约束）；lark/telegram/satori webhook 鉴权（缺密钥告警、timingSafeEqual、±5min 时效窗、chat_type 修正）；onebot wss/webhook 缺 token 告警；qq webhook 改原始字节验签；renderJsx/JSX 转义注入修复；console runtime token 401 死循环。
  - **P0 功能**：sandbox 多 endpoint 解析 + WS 路径隔离；short-url expand（undici opaqueredirect）改 follow；AI 压缩摘要失败不再静默丢历史（熔断恢复生效）；console-ui 实时推送事件名归一化 + IndexedDB schema 对齐；process-monitor 热重载不再误判崩溃。
  - **生命周期**：email IMAP 断线重连 + 在飞锁；onebot11/12 start 失败清理；line replyToken TTL + push 兜底；wechat-mp token 过期重试 + MsgId 去重；weixin-ilink buf 推进/防抖写盘/媒体 TTL/QR abort；satori PONG 看门狗；退避自毁修复。
  - **游戏**：text-adventure 终局 restart 复活 + requires 服务端校验；tic-tac-toe PvP 占用/restart/队列清理/TTL；idiom-chain/word-riddle 闲聊不扣失误；别名中间件不劫持普通聊天。
  - **共享库**：schema falsy 默认值/date/tuple/union 修复；database parseCondition Date/未知操作符、sqlite TEXT 往返、query 分派、belongsToMany 方言、migration dry-run；schedule DST 回拨死循环、重复 id 去重、flush 串行化；game-kit fallback 编号/onboarding 提示/尾缀边界/活引用拷贝。
  - **渲染语音**：fetch 全部超时 + 渲染并发闸；sanitizeHtml form 保文本；STT 扩展名映射 + 删临时文件；TTS 未知 provider 报错；emojiCache LRU 负缓存/fontCache style/clearFonts 恢复；register 错误分类收窄。

- Updated dependencies [cdf64e7]
- Updated dependencies [2d0a159]
- Updated dependencies [5691aba]
- Updated dependencies [078e3f7]
- Updated dependencies [9c997b2]
- Updated dependencies [09d4f25]
- Updated dependencies [f0ec5ab]
- Updated dependencies [fa66c4c]
- Updated dependencies [fa66c4c]
- Updated dependencies [6cb6152]
  - @zhin.js/plugin-runtime@1.1.1
  - @zhin.js/host-http@1.0.3
  - @zhin.js/client@2.1.1
  - @zhin.js/adapter@1.1.1
  - @zhin.js/core@1.4.1
  - @zhin.js/page@1.0.3

## 6.0.0

### Patch Changes

- 7db69c1: 命令前缀改为适配器配置项：`MessageDispatcher` 不再硬编码 `/`，默认按消息所属适配器实例 config 的 `commandPrefix` 解析（默认 `''` 无前缀，任意文本按命令匹配），`endpoints[i].commandPrefix` 逐项覆盖；`ImRuntime({ commandPrefix })` 仍可设全局静态前缀。全部 20 个平台适配器 schema 新增 `commandPrefix` 属性。

  BREAKING（行为变化）：未配置时命令不再需要 `/` 前缀——原 `/zt` 写法不再命中，直接发 `zt` 即可；需要斜杠风格的适配器请在配置里显式设 `commandPrefix: '/'`。

- 713445c: 适配器配置格式定稿（不兼容旧格式）：`plugins.<adapter>` 顶层仅共享字段 + `commandPrefix`，`endpoints[i]` 携带 endpoint 级字段（`name` + 凭据，各 schema 已类型化），`endpoints` 为必填（icqq 另需顶层 `master`）；icqq 新增 `trusted` 列表（顶层/逐项均可）。scaffold-wizard 全部字段式与自定义 configure() 产出改为新格式，examples（full-bot / qq-games-bot）与 20 个适配器 README 同步迁移。
- Updated dependencies [7db69c1]
- Updated dependencies [e5c84ed]
- Updated dependencies [3ea84a0]
- Updated dependencies [5849336]
- Updated dependencies [1ddcd70]
- Updated dependencies [ac9da66]
  - @zhin.js/core@1.4.0
  - @zhin.js/adapter@1.1.0
  - @zhin.js/plugin-runtime@1.1.0
  - @zhin.js/client@2.1.0
  - @zhin.js/host-http@1.0.2
  - @zhin.js/page@1.0.2

## 5.0.6

### Patch Changes

- cc5c94d: 约定式插件运行时迁移（breaking）：插件与适配器由 `usePlugin()` / `extends Adapter` 迁移为 `definePlugin` / `defineAdapter` + `plugin.ts` + 约定目录（`adapters/`、`commands/`、`components/`、`tools/` 等）。

  - 新增约定式运行时包：`@zhin.js/plugin-runtime`、`@zhin.js/adapter`、`@zhin.js/runtime`、`@zhin.js/host-http`（首版 1.0.0 走 init-publish，不在本 changeset 内 bump）。
  - 全部 20 个平台适配器改为约定式 `defineAdapter`，旧 `usePlugin` / `extends Adapter` / `segment-mapper` 生产入口已删除；onebot11 反向 WSS、onebot12 webhook/wss、milky sse/webhook/wss、satori webhook、kook webhook、qq webhook/middleware 等 slice 1 推迟的连接模式已补齐。
  - 游戏 / 工具 / 服务插件同步迁移到约定目录结构。
  - CLI 增加 plugin-runtime host installer（http/database/outbound/schedule/console 等）。

  后续加固（同批）：

  - CLI：`zhin runtime start --daemon`（pidfile/崩溃拉起/风暴保护），orphan watchdog 防僵尸进程；legacy `zhin dev` / `zhin start` 已移除（含 `zhin restart`），`zhin stop` 兼容新 daemon。
  - 安全：builtin 工具统一走 `security/policy-facade.ts` 的 `runToolPolicies`（声明式策略表，deny 优先）；审计日志 close flush + 背压队列；`splitCompoundCommand` 引号感知、`extractCommandName` 去引号堵绕过。
  - 日志：Logger 双堆栈修复、本地时区、`getLogger` 挂树（`setLevel` 递归生效）、第三方库（log4js/discord）桥接、启动人读总结。
  - 结构：`plugins/games/shared` 迁为 `packages/game-kit`（`@zhin.js/game-kit`）；死目录 `plugins/adapters/common` 删除。
  - 脚手架：`create-zhin-app` / `zhin new` / scaffold-wizard 生成物改为 Plugin Runtime 形态（minimal-bot 同构，新配置格式）。
  - Console：endpoint.list 真实名称与 phase、schema:get-all 按 instanceKey 映射、db:\* 接 DatabaseHost。

  注：按仓库发布惯例（见 1bb345dd2），本次 breaking 迁移统一使用 patch，避免 zhin.js 5.0 级联。

- Updated dependencies [16ec4e8]
- Updated dependencies [cc5c94d]
- Updated dependencies [447f3e2]
  - @zhin.js/core@1.3.5
  - @zhin.js/host-http@1.0.1
  - @zhin.js/logger@1.0.75
  - @zhin.js/plugin-runtime@1.0.1
  - @zhin.js/adapter@1.0.1
  - @zhin.js/page@1.0.1

## 5.0.5

### Patch Changes

- 872c583: fix: 代码格式优化
- Updated dependencies [872c583]
- Updated dependencies [872c583]
  - @zhin.js/client@2.0.5
  - @zhin.js/contract@1.0.3
  - @zhin.js/core@1.3.4
  - @zhin.js/host-api@2.0.5
  - @zhin.js/host-router@2.0.3

## 5.0.4

### Patch Changes

- 5cc9c03: fix: ai 优化
- b9b3881: fix: 增加游戏引擎以及部分游戏
- Updated dependencies [5b08052]
- Updated dependencies [5cc9c03]
- Updated dependencies [36d6db2]
- Updated dependencies [b9b3881]
- Updated dependencies [7700903]
  - @zhin.js/core@1.3.3
  - @zhin.js/client@2.0.4
  - @zhin.js/contract@1.0.2
  - @zhin.js/host-api@2.0.4
  - @zhin.js/host-router@2.0.2

## 5.0.3

### Patch Changes

- c4575c9: fix: 输入输出优化,文档优化
- Updated dependencies [c4575c9]
- Updated dependencies [c4575c9]
  - @zhin.js/host-router@2.0.1
  - @zhin.js/host-api@2.0.3
  - @zhin.js/core@1.3.2

## 5.0.2

### Patch Changes

- Updated dependencies [384ea11]
  - @zhin.js/host-api@2.0.2

## 5.0.1

### Patch Changes

- Updated dependencies [609da24]
- Updated dependencies [93e58d9]
- Updated dependencies [ae5239c]
  - @zhin.js/core@1.3.1
  - @zhin.js/host-api@2.0.1
  - @zhin.js/host-router@2.0.0

## 5.0.0

### Patch Changes

- Updated dependencies [db38da4]
  - @zhin.js/core@1.3.0
  - @zhin.js/host-api@2.0.0
  - @zhin.js/host-router@2.0.0

## 4.0.1

### Patch Changes

- d8def69: fix: 性能优化
- 2ef4896: fix: 更新概念 Bot=>Endpoint,已适配后续更多的业务场景;统一角色权限
- Updated dependencies [d8def69]
- Updated dependencies [2ef4896]
  - @zhin.js/host-router@1.0.1
  - @zhin.js/host-api@1.0.1
  - @zhin.js/core@1.2.1
  - @zhin.js/client@2.0.3

## 4.0.0

### Patch Changes

- Updated dependencies [65f4b0a]
- Updated dependencies [e62c23a]
  - @zhin.js/core@1.2.0
  - @zhin.js/host-api@1.0.0
  - @zhin.js/host-router@1.0.0

## 3.0.10

### Patch Changes

- Updated dependencies [d8547d2]
  - @zhin.js/core@1.1.33
  - @zhin.js/host-router@0.0.3

## 3.0.9

### Patch Changes

- 3735e96: fix: 智能家居控制
- Updated dependencies [3735e96]
- Updated dependencies [238de62]
  - @zhin.js/host-api@0.0.4
  - @zhin.js/core@1.1.32
  - @zhin.js/host-router@0.0.3

## 3.0.8

### Patch Changes

- c8f8207: fix: 修复内存泄露问题
- Updated dependencies [c8f8207]
- Updated dependencies [a26e496]
  - @zhin.js/client@2.0.2
  - @zhin.js/contract@1.0.1
  - @zhin.js/host-api@0.0.3
  - @zhin.js/host-router@0.0.3
  - @zhin.js/core@1.1.31

## 3.0.7

### Patch Changes

- c78d2cd: fix: cli 更新,文档更新
- Updated dependencies [c78d2cd]
  - @zhin.js/client@2.0.1
  - @zhin.js/host-router@0.0.2
  - @zhin.js/core@1.1.30
  - @zhin.js/host-api@0.0.2

## 3.0.6

### Patch Changes

- 90d9efd: fix: 处理包名
  - @zhin.js/core@1.1.29
  - @zhin.js/host-api@0.0.1
  - @zhin.js/host-router@0.0.1

## 3.0.5

### Patch Changes

- 7e14f8d: fix: 统一发个版,优化一些列安全问题
- Updated dependencies [6295cbd]
- Updated dependencies [7e14f8d]
- Updated dependencies [996ebb3]
  - @zhin.js/core@1.1.28
  - @zhin.js/client@1.1.4
  - @zhin.js/host-router-host@0.1.4
  - zhin.js@1.0.86
  - @zhin.js/console@3.0.5
  - @zhin.js/host-router@1.0.79

## 3.0.4

### Patch Changes

- zhin.js@1.0.85
- @zhin.js/console@3.0.4
- @zhin.js/host-router@1.0.78
- @zhin.js/core@1.1.27

## 3.0.3

### Patch Changes

- 0db9fed: fix: deno deploy
- f19d2e0: fix: remove multiple runtime support
- Updated dependencies [0db9fed]
- Updated dependencies [f19d2e0]
- Updated dependencies [2d24338]
  - @zhin.js/console@3.0.3
  - @zhin.js/host-router-host@0.1.3
  - @zhin.js/core@1.1.26
  - zhin.js@1.0.84
  - @zhin.js/client@1.1.3
  - @zhin.js/host-router@1.0.77

## 3.0.2

### Patch Changes

- 775427e: fix: edge 支持
- Updated dependencies [775427e]
  - @zhin.js/console@3.0.2
  - @zhin.js/host-router@1.0.76
  - @zhin.js/client@1.1.2
  - @zhin.js/core@1.1.25
  - zhin.js@1.0.83

## 3.0.1

### Patch Changes

- 32049f5: fix: init publish
- Updated dependencies [32049f5]
  - @zhin.js/console@3.0.1
  - @zhin.js/host-router@1.0.75
  - @zhin.js/client@1.1.1
  - @zhin.js/core@1.1.24
  - zhin.js@1.0.82

## 3.0.0

### Patch Changes

- Updated dependencies
  - @zhin.js/client@1.1.0
  - @zhin.js/console@3.0.0

## 2.0.24

### Patch Changes

- Updated dependencies [8086ccb]
  - @zhin.js/core@1.1.23
  - zhin.js@1.0.81
  - @zhin.js/console@2.0.24
  - @zhin.js/host-router@1.0.74

## 2.0.23

### Patch Changes

- zhin.js@1.0.80
- @zhin.js/console@2.0.23
- @zhin.js/host-router@1.0.73
- @zhin.js/core@1.1.22

## 2.0.22

### Patch Changes

- zhin.js@1.0.79
- @zhin.js/console@2.0.22
- @zhin.js/host-router@1.0.72
- @zhin.js/core@1.1.21

## 2.0.21

### Patch Changes

- Updated dependencies [88caeb2]
  - @zhin.js/console@2.0.21
  - @zhin.js/core@1.1.20
  - zhin.js@1.0.78
  - @zhin.js/host-router@1.0.71

## 2.0.20

### Patch Changes

- zhin.js@1.0.77
- @zhin.js/core@1.1.19
- @zhin.js/console@2.0.20
- @zhin.js/host-router@1.0.70

## 2.0.19

### Patch Changes

- Updated dependencies [cb9fbf1]
  - zhin.js@1.0.76
  - @zhin.js/console@2.0.19
  - @zhin.js/host-router@1.0.69
  - @zhin.js/core@1.1.18

## 2.0.18

### Patch Changes

- @zhin.js/core@1.1.17
- zhin.js@1.0.75
- @zhin.js/console@2.0.18
- @zhin.js/host-router@1.0.68

## 2.0.17

### Patch Changes

- Updated dependencies [c9dec38]
  - @zhin.js/core@1.1.16
  - zhin.js@1.0.74
  - @zhin.js/console@2.0.17
  - @zhin.js/host-router@1.0.67

## 2.0.16

### Patch Changes

- f1e9a76: fix: 提高 skill 质量
  - zhin.js@1.0.73
  - @zhin.js/console@2.0.16
  - @zhin.js/host-router@1.0.66
  - @zhin.js/core@1.1.15

## 2.0.15

### Patch Changes

- Updated dependencies [21efca3]
  - @zhin.js/console@2.0.15

## 2.0.14

### Patch Changes

- abc75a4: fix: 优化,客户端构建优化
- Updated dependencies [abc75a4]
  - @zhin.js/console@2.0.14

## 2.0.13

### Patch Changes

- e28fd7c: fix: 重新发版
- Updated dependencies [e28fd7c]
  - @zhin.js/client@1.0.18
  - @zhin.js/core@1.1.14
  - zhin.js@1.0.72
  - @zhin.js/console@2.0.13
  - @zhin.js/host-router@1.0.65

## 2.0.12

### Patch Changes

- Updated dependencies [60b1a4d]
  - @zhin.js/console@2.0.12

## 2.0.11

### Patch Changes

- 4304825: fix: 重新发版
- Updated dependencies [4304825]
  - @zhin.js/client@1.0.17
  - @zhin.js/core@1.1.13
  - zhin.js@1.0.71
  - @zhin.js/console@2.0.11
  - @zhin.js/host-router@1.0.64

## 2.0.10

### Patch Changes

- Updated dependencies [d0250e8]
  - @zhin.js/core@1.1.10
  - zhin.js@1.0.68
  - @zhin.js/console@2.0.10
  - @zhin.js/host-router@1.0.63

## 2.0.9

### Patch Changes

- Updated dependencies [0eba6d6]
  - @zhin.js/host-router@1.0.62
  - @zhin.js/core@1.1.9
  - zhin.js@1.0.67
  - @zhin.js/console@2.0.9

## 2.0.8

### Patch Changes

- zhin.js@1.0.66
- @zhin.js/core@1.1.8
- @zhin.js/console@2.0.8
- @zhin.js/host-router@1.0.61

## 2.0.7

### Patch Changes

- @zhin.js/core@1.1.7
- zhin.js@1.0.65
- @zhin.js/console@2.0.7
- @zhin.js/host-router@1.0.60

## 2.0.6

### Patch Changes

- 9577eba: fix: tool 收集 bug,升级 ts 到 6.0.2
- Updated dependencies [9577eba]
  - @zhin.js/client@1.0.16
  - @zhin.js/core@1.1.6
  - zhin.js@1.0.64
  - @zhin.js/console@2.0.6
  - @zhin.js/host-router@1.0.59

## 2.0.5

### Patch Changes

- ba30934: fix: web 优化
- Updated dependencies [ba30934]
  - @zhin.js/console@2.0.5
  - @zhin.js/host-router@1.0.58
  - zhin.js@1.0.63
  - @zhin.js/core@1.1.5

## 2.0.4

### Patch Changes

- zhin.js@1.0.62
- @zhin.js/console@2.0.4
- @zhin.js/host-router@1.0.57
- @zhin.js/core@1.1.4

## 2.0.3

### Patch Changes

- zhin.js@1.0.61
- @zhin.js/console@2.0.3
- @zhin.js/host-router@1.0.56
- @zhin.js/core@1.1.3

## 2.0.2

### Patch Changes

- 5073d4c: chore: chore: update TypeScript version to ^5.9.3 across all plugins and packages
  feat: enhance ai-text-as-image output registration with off handler for cleanup
  fix: remove unnecessary logging in ensureBuiltinFontsCached function
  refactor: simplify action handlers in html-renderer tools
  chore: add README files for queue-sandbox-poc and event-delivery packages
  chore: adjust pnpm workspace configuration to exclude games directory
  chore: update tsconfig to include plugins directory for TypeScript compilation
- Updated dependencies [5073d4c]
  - @zhin.js/console@2.0.2
  - @zhin.js/core@1.1.2
  - zhin.js@1.0.60
  - @zhin.js/host-router@1.0.55

## 2.0.1

### Patch Changes

- c212bf7: fix: 适配器优化
- Updated dependencies [c212bf7]
  - @zhin.js/client@1.0.15
  - @zhin.js/core@1.1.1
  - zhin.js@1.0.59
  - @zhin.js/console@2.0.1
  - @zhin.js/host-router@1.0.54

## 2.0.0

### Patch Changes

- Updated dependencies [8280fe7]
  - @zhin.js/core@1.1.0
  - zhin.js@1.0.58
  - @zhin.js/console@2.0.0
  - @zhin.js/host-router@1.0.53

## 1.0.70

### Patch Changes

- c606a57: fix: ask_user 优化
- Updated dependencies [c606a57]
  - @zhin.js/core@1.0.57
  - zhin.js@1.0.57
  - @zhin.js/console@1.0.59
  - @zhin.js/host-router@1.0.52

## 1.0.69

### Patch Changes

- zhin.js@1.0.56
- @zhin.js/core@1.0.56
- @zhin.js/console@1.0.58
- @zhin.js/host-router@1.0.51

## 1.0.68

### Patch Changes

- Updated dependencies [a4e3559]
  - @zhin.js/console@1.0.57

## 1.0.67

### Patch Changes

- Updated dependencies [75709e1]
  - @zhin.js/core@1.0.55
  - zhin.js@1.0.55
  - @zhin.js/console@1.0.56
  - @zhin.js/host-router@1.0.50

## 1.0.66

### Patch Changes

- 16c8f92: fix: 统一发一次版
- Updated dependencies [16c8f92]
  - @zhin.js/client@1.0.14
  - @zhin.js/core@1.0.54
  - zhin.js@1.0.54
  - @zhin.js/console@1.0.55
  - @zhin.js/host-router@1.0.49

## 1.0.65

### Patch Changes

- @zhin.js/core@1.0.53
- zhin.js@1.0.53
- @zhin.js/console@1.0.54
- @zhin.js/host-router@1.0.48

## 1.0.64

### Patch Changes

- a3511a0: 各包内 Agent 技能说明已固定为随包发布的 `skills/*/SKILL.md`（替代已移除的运行时 `declareSkill`）。本批为 registry / 分发侧对齐的 **patch** 版本递增。
- Updated dependencies [a3511a0]
  - @zhin.js/console@1.0.53
  - @zhin.js/host-router@1.0.47

## 1.0.63

### Patch Changes

- Updated dependencies [bb6bfa8]
- Updated dependencies [bb6bfa8]
- Updated dependencies [bb6bfa8]
  - @zhin.js/core@1.0.52
  - zhin.js@1.0.52
  - @zhin.js/console@1.0.52
  - @zhin.js/client@1.0.13
  - @zhin.js/host-router@1.0.46

## 1.0.62

### Patch Changes

- Updated dependencies [a451abf]
  - @zhin.js/console@1.0.51

## 1.0.61

### Patch Changes

- zhin.js@1.0.51
- @zhin.js/console@1.0.50
- @zhin.js/host-router@1.0.45
- @zhin.js/core@1.0.51

## 1.0.60

### Patch Changes

- Updated dependencies [353de3d]
  - @zhin.js/client@1.0.12
  - @zhin.js/console@1.0.49

## 1.0.59

### Patch Changes

- zhin.js@1.0.50
- @zhin.js/console@1.0.48
- @zhin.js/host-router@1.0.44
- @zhin.js/core@1.0.50

## 1.0.58

### Patch Changes

- Updated dependencies [b00b6c9]
  - @zhin.js/core@1.0.49
  - zhin.js@1.0.49
  - @zhin.js/console@1.0.47
  - @zhin.js/host-router@1.0.43

## 1.0.57

### Patch Changes

- Updated dependencies [7d09e5e]
  - @zhin.js/core@1.0.48
  - zhin.js@1.0.48
  - @zhin.js/console@1.0.46
  - @zhin.js/host-router@1.0.42

## 1.0.56

### Patch Changes

- Updated dependencies [de3e352]
  - @zhin.js/core@1.0.47
  - zhin.js@1.0.47
  - @zhin.js/console@1.0.45
  - @zhin.js/host-router@1.0.41

## 1.0.55

### Patch Changes

- Updated dependencies [7394603]
  - @zhin.js/core@1.0.46
  - zhin.js@1.0.46
  - @zhin.js/console@1.0.44
  - @zhin.js/host-router@1.0.40

## 1.0.54

### Patch Changes

- Updated dependencies [63b83ef]
  - @zhin.js/core@1.0.45
  - zhin.js@1.0.45
  - @zhin.js/console@1.0.43
  - @zhin.js/host-router@1.0.39

## 1.0.53

### Patch Changes

- zhin.js@1.0.44
- @zhin.js/console@1.0.42
- @zhin.js/host-router@1.0.38
- @zhin.js/core@1.0.44

## 1.0.52

### Patch Changes

- Updated dependencies [72ec4ba]
  - @zhin.js/console@1.0.41
  - @zhin.js/host-router@1.0.37
  - @zhin.js/client@1.0.11
  - @zhin.js/core@1.0.43
  - zhin.js@1.0.43

## 1.0.51

### Patch Changes

- Updated dependencies [5f5127c]
  - @zhin.js/console@1.0.40

## 1.0.50

### Patch Changes

- zhin.js@1.0.42
- @zhin.js/core@1.0.42
- @zhin.js/console@1.0.39
- @zhin.js/host-router@1.0.36

## 1.0.49

### Patch Changes

- Updated dependencies [5a68249]
  - @zhin.js/core@1.0.41
  - zhin.js@1.0.41
  - @zhin.js/console@1.0.38
  - @zhin.js/host-router@1.0.35

## 1.0.48

### Patch Changes

- Updated dependencies [7ef9057]
  - @zhin.js/core@1.0.40
  - zhin.js@1.0.40
  - @zhin.js/console@1.0.37
  - @zhin.js/host-router@1.0.34

## 1.0.47

### Patch Changes

- Updated dependencies [04f76ac]
  - @zhin.js/core@1.0.39
  - zhin.js@1.0.39
  - @zhin.js/console@1.0.36
  - @zhin.js/host-router@1.0.33

## 1.0.46

### Patch Changes

- Updated dependencies [ab5c54a]
  - @zhin.js/core@1.0.38
  - zhin.js@1.0.38
  - @zhin.js/console@1.0.35
  - @zhin.js/host-router@1.0.32

## 1.0.45

### Patch Changes

- Updated dependencies [631da6e]
  - @zhin.js/console@1.0.34
  - @zhin.js/host-router@1.0.31

## 1.0.44

### Patch Changes

- Updated dependencies [a8ce720]
  - @zhin.js/core@1.0.37
  - zhin.js@1.0.37
  - @zhin.js/console@1.0.33
  - @zhin.js/host-router@1.0.30

## 1.0.43

### Patch Changes

- Updated dependencies [432d0a5]
- Updated dependencies [6d94111]
  - @zhin.js/console@1.0.32
  - @zhin.js/host-router@1.0.29
  - @zhin.js/core@1.0.36
  - zhin.js@1.0.36

## 1.0.42

### Patch Changes

- Updated dependencies [8502351]
  - @zhin.js/core@1.0.35
  - zhin.js@1.0.35
  - @zhin.js/console@1.0.31
  - @zhin.js/host-router@1.0.28

## 1.0.41

### Patch Changes

- Updated dependencies [634e2d7]
  - @zhin.js/core@1.0.34
  - zhin.js@1.0.34
  - @zhin.js/console@1.0.30
  - @zhin.js/host-router@1.0.27

## 1.0.40

### Patch Changes

- Updated dependencies [4abae79]
  - @zhin.js/core@1.0.33
  - zhin.js@1.0.33
  - @zhin.js/console@1.0.29
  - @zhin.js/host-router@1.0.26

## 1.0.39

### Patch Changes

- Updated dependencies [48481a8]
  - @zhin.js/host-router@1.0.25

## 1.0.38

### Patch Changes

- Updated dependencies [10d8bdc]
  - @zhin.js/core@1.0.32
  - zhin.js@1.0.32
  - @zhin.js/console@1.0.28
  - @zhin.js/host-router@1.0.24

## 1.0.37

### Patch Changes

- Updated dependencies [771706d]
  - @zhin.js/core@1.0.31
  - zhin.js@1.0.31
  - @zhin.js/console@1.0.27
  - @zhin.js/host-router@1.0.23

## 1.0.36

### Patch Changes

- Updated dependencies [460a6c6]
  - zhin.js@1.0.30
  - @zhin.js/console@1.0.26
  - @zhin.js/host-router@1.0.22
  - @zhin.js/core@1.0.30

## 1.0.35

### Patch Changes

- Updated dependencies [4ec9176]
  - @zhin.js/core@1.0.29
  - zhin.js@1.0.29
  - @zhin.js/console@1.0.25
  - @zhin.js/host-router@1.0.21

## 1.0.34

### Patch Changes

- Updated dependencies [05a514d]
  - @zhin.js/console@1.0.24
  - @zhin.js/host-router@1.0.20
  - @zhin.js/client@1.0.10
  - @zhin.js/core@1.0.28
  - zhin.js@1.0.28

## 1.0.33

### Patch Changes

- Updated dependencies [2b44e18]
  - @zhin.js/host-router@1.0.19

## 1.0.32

### Patch Changes

- Updated dependencies [b27e633]
  - @zhin.js/host-router@1.0.18
  - @zhin.js/core@1.0.27
  - zhin.js@1.0.27
  - @zhin.js/console@1.0.23

## 1.0.31

### Patch Changes

- 106d357: fix: ai
- Updated dependencies [106d357]
  - @zhin.js/console@1.0.22
  - @zhin.js/host-router@1.0.17
  - @zhin.js/client@1.0.9
  - @zhin.js/core@1.0.26
  - zhin.js@1.0.26

## 1.0.30

### Patch Changes

- 26d2942: fix: ai
- 6b02c41: fix: ai
- Updated dependencies [26d2942]
- Updated dependencies [6b02c41]
  - @zhin.js/client@1.0.8
  - @zhin.js/core@1.0.25
  - zhin.js@1.0.25
  - @zhin.js/console@1.0.21
  - @zhin.js/host-router@1.0.16

## 1.0.29

### Patch Changes

- Updated dependencies [6108e5d]
  - @zhin.js/core@1.0.24
  - zhin.js@1.0.24
  - @zhin.js/console@1.0.20
  - @zhin.js/host-router@1.0.15

## 1.0.28

### Patch Changes

- 52ae08a: fix: 更新消息处理流程
- Updated dependencies [52ae08a]
  - @zhin.js/core@1.0.23
  - zhin.js@1.0.23
  - @zhin.js/console@1.0.19
  - @zhin.js/host-router@1.0.14

## 1.0.27

### Patch Changes

- Updated dependencies [26aba27]
  - zhin.js@1.0.22
  - @zhin.js/console@1.0.18
  - @zhin.js/host-router@1.0.13
  - @zhin.js/core@1.0.22

## 1.0.26

### Patch Changes

- Updated dependencies [3960e70]
  - @zhin.js/core@1.0.21
  - zhin.js@1.0.21
  - @zhin.js/console@1.0.17
  - @zhin.js/host-router@1.0.12

## 1.0.25

### Patch Changes

- a3b7673: fix: 调整依赖项
- 5141137: fix: 修复适配器读取配置 bug
- Updated dependencies [a3b7673]
- Updated dependencies [5141137]
  - @zhin.js/console@1.0.16
  - @zhin.js/host-router@1.0.11
  - @zhin.js/core@1.0.20
  - zhin.js@1.0.20

## 1.0.24

### Patch Changes

- f9faa1d: fix: test release
- Updated dependencies [f9faa1d]
  - @zhin.js/client@1.0.7
  - @zhin.js/core@1.0.19
  - zhin.js@1.0.19
  - @zhin.js/console@1.0.15
  - @zhin.js/host-router@1.0.10

## 1.0.23

### Patch Changes

- d16a69c: fix: test trust publish
- Updated dependencies [d16a69c]
  - @zhin.js/client@1.0.6
  - @zhin.js/core@1.0.18
  - zhin.js@1.0.18
  - @zhin.js/console@1.0.14
  - @zhin.js/host-router@1.0.9

## 1.0.22

### Patch Changes

- Updated dependencies [3bc5d56]
  - @zhin.js/console@1.0.13
  - zhin.js@1.0.17

## 1.0.21

### Patch Changes

- zhin.js@1.0.16

## 1.0.20

### Patch Changes

- f9e75ce: fix: 一致性调整,文档调整
- f9e75ce: fix: recall,文档统一,mcp,githubnotifiy
  - zhin.js@1.0.15

## 1.0.19

### Patch Changes

- Updated dependencies [9bc8dc4]
  - @zhin.js/console@1.0.12

## 1.0.18

### Patch Changes

- Updated dependencies [8f75b7f]
  - @zhin.js/console@1.0.11

## 1.0.17

### Patch Changes

- f4a7dd7: fix: force build

## 1.0.16

### Patch Changes

- 547028f: fix: 优化包结构,优化客户端支持
- Updated dependencies [547028f]
  - @zhin.js/console@1.0.10
  - @zhin.js/types@1.0.5
  - @zhin.js/host-router@1.0.7
  - zhin.js@1.0.14

## 1.0.15

### Patch Changes

- Updated dependencies [4034b94]
  - @zhin.js/console@1.0.9
  - zhin.js@1.0.13

## 1.0.14

### Patch Changes

- zhin.js@1.0.12

## 1.0.13

### Patch Changes

- zhin.js@1.0.11

## 1.0.12

### Patch Changes

- Updated dependencies [c1a539e]
- Updated dependencies [c8c3996]
  - @zhin.js/console@1.0.8
  - @zhin.js/types@1.0.4
  - zhin.js@1.0.10

## 1.0.11

### Patch Changes

- Updated dependencies [c490260]
  - @zhin.js/console@1.0.7
  - @zhin.js/client@1.0.5
  - @zhin.js/host-router@1.0.6
  - zhin.js@1.0.9

## 1.0.10

### Patch Changes

- 551c4d2: fix: 插件支持配置文件读取,优化 test 用例
- Updated dependencies [551c4d2]
  - @zhin.js/console@1.0.6
  - @zhin.js/types@1.0.3
  - @zhin.js/client@1.0.4
  - zhin.js@1.0.8
  - @zhin.js/host-router@1.0.5

## 1.0.9

### Patch Changes

- Updated dependencies [47845fb]
  - @zhin.js/console@1.0.5
  - zhin.js@1.0.7

## 1.0.8

### Patch Changes

- Updated dependencies [c2d9047]
- Updated dependencies [c2d9047]
- Updated dependencies [b213bbc]
  - @zhin.js/console@1.0.4
  - @zhin.js/client@1.0.3
  - @zhin.js/host-router@1.0.4
  - zhin.js@1.0.6

## 1.0.7

### Patch Changes

- Updated dependencies [5e2bddc]
  - @zhin.js/console@1.0.3

## 1.0.6

### Patch Changes

- f347667: fix: runtime error
- Updated dependencies [f347667]
  - @zhin.js/host-router@1.0.3
  - zhin.js@1.0.5

## 1.0.5

### Patch Changes

- Updated dependencies [d291005]
  - @zhin.js/console@1.0.2
  - @zhin.js/client@1.0.2
  - @zhin.js/host-router@1.0.2

## 1.0.4

### Patch Changes

- zhin.js@1.0.4

## 1.0.3

### Patch Changes

- 727963c: fix: 修复 sqlite 数据错误;优化 console 展示
- 89bc676: fix: 类型反射优化
- Updated dependencies [727963c]
- Updated dependencies [89bc676]
  - @zhin.js/console@1.0.1
  - @zhin.js/client@1.0.1
  - @zhin.js/types@1.0.2
  - zhin.js@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [15fc934]
- Updated dependencies [3ecd487]
  - @zhin.js/core@1.0.2

## 1.0.1

### Patch Changes

- efdd58a: fix: init
- Updated dependencies [efdd58a]
  - @zhin.js/core@1.0.1
  - @zhin.js/types@1.0.1
