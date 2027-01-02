# @zhin.js/adapter-ipad-wechat

## 0.0.41

### Patch Changes

- b6a0f56: 适配器设置里的字段说明补齐中文：sandbox、telegram、discord、qq、飞书、钉钉等 20 个适配器原来只有英文的字段，在中文 Console 里显示中文名称和说明，英文界面仍显示原来的英文；iPad 微信、QQ、ICQQ 缺的英文说明也已补上。「禁用的命令」现在显示中文字段名，不再显示 `disabledCommands`；「命令前缀」的字段名不再带上半截说明。
- Updated dependencies [01f939e]
  - @zhin.js/adapter@1.6.29
  - @zhin.js/core@1.16.10
  - @zhin.js/console@3.2.6
  - @zhin.js/client@1.5.28

## 0.0.40

### Patch Changes

- Updated dependencies [5539398]
  - @zhin.js/adapter@1.6.28
  - @zhin.js/core@1.16.9

## 0.0.39

### Patch Changes

- @zhin.js/core@1.16.8

## 0.0.38

### Patch Changes

- Updated dependencies [51748b5]
- Updated dependencies [db2fecd]
  - @zhin.js/client@1.5.27

## 0.0.37

### Patch Changes

- 3cf78ce: ICQQ、微信 iLink、iPad 微信页面的「配置文件与账号目录差异」面板恢复可用：「仅在配置文件中」「仅在运行目录中」「字段差异」三种情况都能正确显示，并给出对应的导入或写回按钮；字段差异只列出字段名。在 Console 里添加、从未写进配置文件的账号不算差异。导入已停用的账号时保持停用。
- ca88cb1: 英文界面下，QQ 官方机器人和微信 iLink 页面的标题、按钮、账号卡片和扫码弹窗，以及邮件、LINE、GitHub 的密钥输入提示和 iPad 微信的扫码和设备验证标题改为显示英文；这些文案原来写死为中文。中文界面不变。
- ee1fd4c: 补齐适配器页面词典里缺失的英文翻译：英文界面下，账号卡片、菜单、表单和错误提示中原本因缺少翻译而显示中文的文案改为英文。
- 51089e1: 修复适配器页面几处显示和行为错误：飞书、企业微信账号表单的高级选项折叠栏显示标题；Slack 账号启动失败时，卡片显示实际原因；Telegram 替换一个已启用但启动失败的账号后，会自动启动新账号；Console 语言既不是中文也不是英文时，B 站直播、钉钉、Milky、QQ、Satori、微信公众号、微信 iLink 页面显示中文，不再报错。
- Updated dependencies [e76fd8d]
- Updated dependencies [0b44f9b]
- Updated dependencies [5e2355a]
- Updated dependencies [d759940]
- Updated dependencies [b11da3e]
- Updated dependencies [9ebcb90]
  - @zhin.js/client@1.5.26
  - @zhin.js/adapter@1.6.27
  - @zhin.js/core@1.16.7

## 0.0.36

### Patch Changes

- Updated dependencies [266f756]
- Updated dependencies [1c7f31d]
- Updated dependencies [4b31380]
- Updated dependencies [7f11750]
  - @zhin.js/console@3.2.5
  - @zhin.js/kernel@1.8.8
  - @zhin.js/core@1.16.6
  - @zhin.js/client@1.5.25
  - @zhin.js/adapter@1.6.26

## 0.0.35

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

## 0.0.34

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
  - @zhin.js/console@3.2.3
  - @zhin.js/adapter@1.6.24
  - @zhin.js/client@1.5.23

## 0.0.33

### Patch Changes

- 753ab59: 发送失败和断线状态按实际情况显示：

  - 其余走 HTTP 的适配器（钉钉、飞书、LINE、Milky、Satori、OneBot 12、NapCat、企业微信、微信公众号、Telegram、微信 iLink、QQ、邮件、GitHub）连不上平台时（DNS 解析失败、连接被拒绝），发送失败报告为「离线、确定没发出」（`endpoint_disconnected` / `not_sent`），官方插件的掉线补发因此对它们生效。请求可能已经发出的失败仍是「结果不明」，不会补发；同一条流式回复（飞书卡片、Telegram 草稿、QQ 流式消息）已经显示出来后再断网，也不会报成没发出。
  - 掘金：审批草稿时连不上平台，不再标记为「可能已经发布」。
  - B 站直播：第一条弹幕超时、断线或遇到 5xx 时，以前误报「没发出」，现在报告为「结果不明」。
  - Discord：网关断线重连期间显示「重连中」（以前一直显示在线）；Token、Intents 或分片配置错误导致 Discord 关闭连接时显示「已断开」，并在日志写明关闭码和处理办法。
  - ipad-wechat：SDK 自己停止后点「重新登录」现在会真正重新登录；在线时重新登录后不再收不到消息。

## 0.0.32

### Patch Changes

- 9255720: chore(deps): develop and test with Vitest 5; no runtime change
- Updated dependencies [8a98271]
  - @zhin.js/logger@1.3.4
  - @zhin.js/adapter@1.6.23
  - @zhin.js/core@1.16.3
  - @zhin.js/kernel@1.8.5
  - @zhin.js/console@3.2.2
  - @zhin.js/client@1.5.22

## 0.0.31

### Patch Changes

- Updated dependencies [240a9df]
  - @zhin.js/logger@1.3.3
  - @zhin.js/core@1.16.2
  - @zhin.js/adapter@1.6.22
  - @zhin.js/kernel@1.8.4
  - @zhin.js/console@3.2.1
  - @zhin.js/client@1.5.21

## 0.0.30

### Patch Changes

- Updated dependencies [e788819]
  - @zhin.js/client@1.5.20
  - @zhin.js/adapter@1.6.21
  - @zhin.js/core@1.16.1

## 0.0.29

### Patch Changes

- b9c4e0c: `@zhin.js/page` and `@zhin.js/layout` are merged into `@zhin.js/console` and removed. Their providers are now the named providers `page` and `layout` of `@zhin.js/console` (subpaths `@zhin.js/console/feature/page` and `@zhin.js/console/feature/layout`, Node only): reference them as `{ "package": "@zhin.js/console", "feature": "page" }` in `zhin.features`, and import `definePage` from `@zhin.js/console/plugin` (`zhin doctor` / `zhin migrate` rewrite `@zhin.js/page` imports there). The wire-contract entries (`@zhin.js/console`, `/plugin`, `/entries`) still import nothing; only the `/feature/*` subpaths use `@zhin.js/kernel`, now the package's single dependency.

  Official plugins and adapters with Console pages depend on `@zhin.js/console` instead of the two removed packages, and new projects from `create-zhin-app` no longer install them.

- 3fb6992: Rename `@zhin.js/im-contract` to `@zhin.js/im` (package regrouping: core packages carry one-word names). The exports and the `/interaction` subpath are unchanged; the old package is removed from the repository with no re-export shell. `zhin doctor` / `zhin migrate` list `@zhin.js/im-contract` as renamed and rewrite its imports (`docs/migrations/retired-packages.md`). Dependents only switch the dependency and their imports.
- Updated dependencies [f7b2ca2]
- Updated dependencies [45f7170]
- Updated dependencies [9cf4313]
- Updated dependencies [8246bb4]
- Updated dependencies [b9c4e0c]
- Updated dependencies [a0b9ba5]
- Updated dependencies [69de0ad]
- Updated dependencies [3fb6992]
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
  - @zhin.js/console@3.2.0
  - @zhin.js/im@1.3.6
  - @zhin.js/client@1.5.19

## 0.0.28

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

## 0.0.27

### Patch Changes

- e549854: `@zhin.js/console-protocol`, `@zhin.js/console-contract` and `@zhin.js/contract` are merged into `@zhin.js/console` (3.1.0; the name's 3.0.x releases were an early Console service plugin): the wire contract is the main entry, the plugin Page / Layout contract is `@zhin.js/console/plugin`, and the browser entry registration types are `@zhin.js/console/entries` (the `SIDE_EVENT_*`, `INBOX_RPC` and `ENDPOINT_RPC` re-exports are gone; import them from `@zhin.js/console`). `@zhin.js/console-ui` is published as `@zhin.js/ui` with the same API and subpaths; change plugin `peerDependencies` too. The remote Console updates separately from projects: the UI library registers itself under both `@zhin.js/ui` and the old `@zhin.js/console-ui` shared-module id, and newly built plugin pages fall back to the old id on a Console that has not updated yet. Plugin page sources must import `@zhin.js/ui` and `@zhin.js/console/plugin` to build with this `@zhin.js/pagemanager`. `zhin doctor` and `zhin migrate` list the four old packages and point at each import to rewrite.
- 9d62ed9: Implement zero-dependency isomorphic `next-intl`-style multi-language i18n across Node and Browser (ADR 0071):

  - Open BCP-47 `Locale` (`BuiltInLocale | (string & {})`) with deterministic fallback chains (`zh-HK → zh-TW → zh-CN → en`, `ja-JP → ja → zh-CN → en`, etc.)
  - Nested JSON namespaces, lightweight single-pass ICU `{var}` / `plural` / `select` formatting, and native `Intl` formatters (`createTranslator`, `createFormatter`, `formatMessage`)
  - React `IntlProvider`, `useTranslations` (static + lazy per-locale loaders), `useCurrentLocale`, and `useFormatter` in `@zhin.js/client`
  - Full zero-legacy migration of all server `createMessages` and browser `useLocale` call sites across the entire monorepo and removal of both legacy APIs

- 220cff0: feat(cli): `zhin vendor` packs private-registry dependencies (`@icqqjs/*`, `@wchats/*` on GitHub Packages) with their private dependency closure into the project's `vendor/`, points `package.json` at the tarballs and writes the package-manager overrides, so a bot delivered to someone else's server installs without the registry token. pnpm projects get the native binaries for the target platforms only (`--platform`, default `linux-x64`). `zhin vendor --check` verifies a project offline. A Console install of a package listed in `vendor/zhin-vendor.json` installs the tarball instead of asking the private registry.
- 108ab92: The Console workbench builds its translator once at module load instead of caching it in a mutable module binding, which `check:adapter-endpoint-boundaries` rejects.
- Updated dependencies [e549854]
- Updated dependencies [43ce5b6]
- Updated dependencies [4871da2]
- Updated dependencies [2d968b3]
- Updated dependencies [9d62ed9]
- Updated dependencies [eb31ec9]
- Updated dependencies [e0b49db]
- Updated dependencies [6c864a9]
  - @zhin.js/console@3.1.0
  - @zhin.js/client@1.5.17
  - @zhin.js/page@1.3.11
  - @zhin.js/kernel@1.8.1
  - @zhin.js/adapter@1.6.19
  - @zhin.js/core@1.15.20

## 0.0.26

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
  - @zhin.js/page@1.3.10
  - @zhin.js/client@1.5.16

## 0.0.25

### Patch Changes

- @zhin.js/core@1.15.18

## 0.0.24

### Patch Changes

- Updated dependencies [ff7f2fd]
  - @zhin.js/adapter@1.6.17
  - @zhin.js/core@1.15.17

## 0.0.23

### Patch Changes

- Updated dependencies [986d64a]
  - @zhin.js/adapter@1.6.16
  - @zhin.js/core@1.15.16

## 0.0.22

### Patch Changes

- 6f49f4f: Second-wave V8 heap memory optimizations:
  - Emit pure ASCII JS bundles (`charset: 'ascii'`) so V8 stores `Script.source` as 1-byte Latin1 instead of 2-byte UTF-16 (~5–6 MB saved across Zhin packages).
  - Transpile local `.tsx`/`.jsx` files directly in `@zhin.js/runtime`'s shared ESM loader hook without `tsx/esm/api` namespace cloning (`?tsx-namespace=...`), eliminating duplicate `node_modules` loading and inline base64 source map bloat (~8–12 MB saved).
  - Bundle the remaining 7 core packages (`@zhin.js/database`, `@zhin.js/adapter`, `@zhin.js/command`, `@zhin.js/host-http`, `@zhin.js/gateway`, `@zhin.js/runtime`, `@zhin.js/plugin-runtime`) with `bundle-package.mjs` (~4–5 MB saved).
- Updated dependencies [6f49f4f]
  - @zhin.js/adapter@1.6.15
  - @zhin.js/core@1.15.15
  - @zhin.js/page@1.3.9
  - @zhin.js/feature-kit@1.1.28

## 0.0.21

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
  - @zhin.js/console-protocol@1.10.10
  - @zhin.js/client@1.5.15

## 0.0.20

### Patch Changes

- Updated dependencies [5e5da1e]
  - @zhin.js/core@1.15.13
  - @zhin.js/console-protocol@1.10.9
  - @zhin.js/page@1.3.8
  - @zhin.js/adapter@1.6.13
  - @zhin.js/feature-kit@1.1.27
  - @zhin.js/client@1.5.14

## 0.0.19

### Patch Changes

- dbeb74d: Console 安装插件时实例直接重启、看不到原因：

  - `@zhin.js/adapter-ipad-wechat`：`plugin.ts` 不再重复声明 `metadata.displayName`（package.json 已声明），此前运行时拒绝加载，实例启动即退出、安装回滚。新增全仓检查，官方插件不能在清单和代码里同时声明 displayName / displayNameI18n / icon。
  - `@zhin.js/gateway`：实例启动失败时，依赖事务的 `error` 带上实例自己打印的致命错误（`zhin: …` 行），不再只有「Instance exited unexpectedly (code 1)」。
  - `@zhin.js/client`：依赖事务进行中（`gateway.packages.progress` start → result）以及调用方 `holdReload()` 期间，`hmr:reload` / `system:restarting` 推迟到释放后再刷新页面，事务回执和失败原因不再被整页刷新清掉。

- 782383c: fix(ipad-wechat): 理顺扫码登录流程。重启或重新登录时 SDK 只重放上次的扫码状态，不再发二维码，Console 之前看不到码，现在会重新显示已保存且仍有效的二维码；二维码过期、超时或被拒后账号目录会一直报「过期」，现在把这次没完成的扫码状态移到 `<账号目录>.abandoned-login` 再换新码，「刷新二维码」也会真正换码；没装 SDK、平台不支持、目录被占用、需要设备验证等失败原因改为中文显示在 Console 账号卡片上，失败的登录不再残留过期二维码。
- Updated dependencies [9871d4f]
- Updated dependencies [175b82e]
- Updated dependencies [085f9c1]
- Updated dependencies [dbeb74d]
- Updated dependencies [07b2f9b]
  - @zhin.js/console-protocol@1.10.8
  - @zhin.js/core@1.15.12
  - @zhin.js/adapter@1.6.12
  - @zhin.js/client@1.5.13

## 0.0.18

### Patch Changes

- 0ac8285: Migrate bilibili-live, douyin-live, ipad-wechat, and milky console workbenches onto the unified soft-card `AdapterWorkbenchShell`, `AdapterAccountCard`, and `AdapterEmptyGuide` primitives from `@zhin.js/client`, removing legacy `WorkbenchHero`, `PipelineFlow`, `MasterDetailWorkbench`, and `BotRailItem` layouts while preserving all live-room, QR login, SSE/Webhook diagnostics, blank-secret-on-replace, and auto-start behaviors.
- Updated dependencies [1333036]
- Updated dependencies [9dafeea]
- Updated dependencies [553e666]
  - @zhin.js/client@1.5.12
  - @zhin.js/adapter@1.6.11
  - @zhin.js/core@1.15.11

## 0.0.17

### Patch Changes

- Updated dependencies [ff77021]
- Updated dependencies [90f95fc]
- Updated dependencies [5c4911e]
  - @zhin.js/console-protocol@1.10.7
  - @zhin.js/adapter@1.6.10
  - @zhin.js/core@1.15.10
  - @zhin.js/client@1.5.11

## 0.0.16

### Patch Changes

- 3a8c0a0: Fix onboarding workbenches, secret metadata, error diagnostics, and schema decoupling across official adapters:

  - **Slack**: decouple `endpoints` in `schema.json` and add conditional `socketMode` credential requirements; preserve real Slack `PlatformError` auth/API codes in `socket-error.ts` without leaking raw URLs/tokens; fix migration-on-add auto-start, auto-start on `endpoint-replace`, blank secret reuse on edit/replace, automatic polling for settling accounts, and mode-specific field visibility/submission.
  - **Weixin-iLink**: allow empty `botToken` in `WeixinAccountForm` so accounts can be created and authenticated via QR-code login.
  - **WeCom**: mark `agentSecret`, `token`, and `encodingAESKey` (but not `corpId`) as `secret: true`, and allow leaving unchanged saved secrets blank on replace without blanking `corpId`.
  - **DingTalk**: pass `instanceId` from `endpoint-add` result when auto-starting newly added accounts.
  - **Telegram**: omit residual `webhook.*` fields in Polling mode and allow leaving `token` blank on edit/replace.
  - **Discord / Lark / OneBot 11 / OneBot 12**: mark true secret fields with `secret: true` in `console-spec.ts`.
  - **All official adapters**: remove top-level `required: ["endpoints"]` and `endpoints.minItems: 1` from `schema.json` so global plugin config can be saved when accounts are managed in SQLite.

- Updated dependencies [e0540e5]
  - @zhin.js/adapter@1.6.9
  - @zhin.js/client@1.5.10
  - @zhin.js/core@1.15.9

## 0.0.15

### Patch Changes

- Updated dependencies [4689513]
- Updated dependencies [ce9129f]
- Updated dependencies [60f7428]
  - @zhin.js/core@1.15.8
  - @zhin.js/console-protocol@1.10.6
  - @zhin.js/page@1.3.7
  - @zhin.js/adapter@1.6.8
  - @zhin.js/feature-kit@1.1.26
  - @zhin.js/client@1.5.9

## 0.0.14

### Patch Changes

- 1b9ac0f: Trim verbose config schema descriptions and Console page copy across official plugins and shared runtime framework fields (`commandNamespace`, `disabledCommands`).
- Updated dependencies [bc73e6a]
- Updated dependencies [9042cfe]
- Updated dependencies [763c74c]
- Updated dependencies [7c0c5d4]
- Updated dependencies [8f962db]
- Updated dependencies [853b6ff]
- Updated dependencies [4e08abd]
- Updated dependencies [b074f02]
  - @zhin.js/core@1.15.7
  - @zhin.js/client@1.5.8
  - @zhin.js/console-protocol@1.10.5
  - @zhin.js/im-contract@1.3.5
  - @zhin.js/adapter@1.6.7
  - @zhin.js/page@1.3.6
  - @zhin.js/feature-kit@1.1.25

## 0.0.13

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
- Updated dependencies [6bc62fe]
- Updated dependencies [bd3f014]
  - @zhin.js/adapter@1.6.6
  - @zhin.js/core@1.15.6
  - @zhin.js/client@1.5.7
  - @zhin.js/console-protocol@1.10.4
  - @zhin.js/im-contract@1.3.4
  - @zhin.js/page@1.3.5
  - @zhin.js/feature-kit@1.1.24

## 0.0.12

### Patch Changes

- Updated dependencies [a64bb2c]
- Updated dependencies [92fccbb]
  - @zhin.js/core@1.15.5
  - @zhin.js/console-protocol@1.10.3
  - @zhin.js/page@1.3.4
  - @zhin.js/adapter@1.6.5
  - @zhin.js/feature-kit@1.1.23
  - @zhin.js/client@1.5.6

## 0.0.11

### Patch Changes

- 37d9fdc: feat(adapters): upgrade 11 domestic and global IM adapters to the high-craft @zhin.js/console-ui Workbench Kit (WorkbenchHero, MasterDetailWorkbench, BotRailItem, PipelineFlow, QrStageCard, WorkbenchDrawer)
  - @zhin.js/client@1.5.5

## 0.0.10

### Patch Changes

- 9e4df6e: Replace the generic 16-line adapter console stub with native custom TSX Bot management & onboarding workbenches (`pages/index/index.tsx`) for all 6 domestic IM & enterprise adapters (`qq`, `weixin-ilink`, `ipad-wechat`, `dingtalk`, `wecom`, `lark`), owning platform-native QR/bind/Stream/Webhook login & configuration flows directly inside each adapter.
- Updated dependencies [76d47ab]
- Updated dependencies [48d337a]
- Updated dependencies [69ce81c]
  - @zhin.js/adapter@1.6.4
  - @zhin.js/logger@1.3.2
  - @zhin.js/core@1.15.4
  - @zhin.js/console-contract@1.5.2
  - @zhin.js/client@1.5.4
  - @zhin.js/page@1.3.3

## 0.0.9

### Patch Changes

- @zhin.js/core@1.15.3

## 0.0.8

### Patch Changes

- Updated dependencies [6fdf09d]
- Updated dependencies [f87c94a]
  - @zhin.js/adapter@1.6.3
  - @zhin.js/core@1.15.2
  - @zhin.js/feature-kit@1.1.22
  - @zhin.js/im-contract@1.3.3
  - @zhin.js/page@1.3.2

## 0.0.7

### Patch Changes

- c311d24: **入站不再等上一条消息的 Agent 回合**：确认卡按钮、对追问的回答不会再卡到交互超时（#1250）。

  - 此前这些适配器在取下一条入站前，会等上一条消息派发结束。派发会持续整轮 Agent 回合；如果回合正在等用户点确认卡按钮或回答追问，下一条入站就取不到，直到交互超时：Telegram 轮询不再发 getUpdates，微信 iLink 不再长轮询，邮件跳过之后的收信检查，B 站、掘金评论轮询不再排下一轮，iPad 微信的投递迟迟不 ACK。Discord 交互回调要等回合结束才响应，会超过 3 秒的 ACK 时限；KOOK Webhook 也要等回合结束才响应。
  - `@zhin.js/adapter` 的事件端口新增 `events.admit(callback)` 和 `events.handoff(name, payload)` / `events.handoffMessage(input)`。`admit` 与 `run` 是同一个接收凭据，但只等回调本身，回调里交出去的派发仍挂在这个凭据上，close/stop 照样等它结束。`handoff` 在 Runtime 接下事件时 resolve，没接下时 reject，派发结果放在返回的 `dispatched` 上。`events.run` 和 `events.emitAccepted` 的语义不变。
  - `@zhin.js/core` 记下入站消息之后、路由派发之前通知适配器「已接下」（`EndpointEvent.accepted`）。在这之前失败（例如入站存储不可用），交接仍然算失败：Telegram 不推进 update offset，Webhook 回 503；微信 iLink 不推进同步游标；邮件不把 UID 记为已收，下次检查会重新取到。接下之后派发失败，只记日志（`*_dispatch_failed`），不会被平台重投。
  - 各适配器的去重和游标推进时机不变，只是从「派发结束」提前到「交给 Runtime」。顺序只保证到交给 Runtime 为止：之后的中间件、语音转写、媒体处理等步骤并发执行，同一会话里连发的两条消息在处理较慢时，可能后一条先进入 Agent 队列（与 OneBot、NapCat 等本来就并发接收的适配器一致）。
  - 接下之后的瞬时失败（例如模型服务 5xx）不再由平台重投重试，只记日志，并照常写入入站结果台账。

- Updated dependencies [cc906ef]
- Updated dependencies [c311d24]
- Updated dependencies [b94c3cc]
- Updated dependencies [4bd27d8]
- Updated dependencies [1c7014e]
- Updated dependencies [192ac78]
- Updated dependencies [29cd4f9]
- Updated dependencies [dc9c02c]
- Updated dependencies [24de3f2]
- Updated dependencies [24de3f2]
- Updated dependencies [3759a1c]
- Updated dependencies [b499d3c]
  - @zhin.js/core@1.15.1
  - @zhin.js/im-contract@1.3.2
  - @zhin.js/adapter@1.6.2
  - @zhin.js/logger@1.3.1
  - @zhin.js/console-contract@1.5.1
  - @zhin.js/page@1.3.1

## 0.0.6

### Patch Changes

- Updated dependencies [8fb5872]
- Updated dependencies [1bbed63]
- Updated dependencies [99947de]
- Updated dependencies [d2ca29a]
  - @zhin.js/adapter@1.6.1
  - @zhin.js/core@1.15.0

## 0.0.5

### Patch Changes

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
  - @zhin.js/console-contract@1.5.0
  - @zhin.js/page@1.3.0
  - @zhin.js/feature-kit@1.1.21

## 0.0.4

### Patch Changes

- Updated dependencies [23eb6ef]
  - @zhin.js/core@1.13.1

## 0.0.3

### Patch Changes

- Updated dependencies [7131501]
- Updated dependencies [1414572]
- Updated dependencies [257d289]
  - @zhin.js/core@1.13.0
  - @zhin.js/adapter@1.5.0

## 0.0.2

### Patch Changes

- 5612b42: ipad-wechat 声明入站媒体目录 `<dataDir>/media/inbound`（#1250 第 44 批）：开启 `downloadImages` 时下载的入站图片仍能被 Agent 读取；目录外的本机路径照旧不读。
- 2534b1d: 适配器不再替模型或用户在本机请求内网地址（#1250 第 46 批 `outbound-media-ssrf`）。

  - 出站媒体在本机下载时统一走 `@zhin.js/core` 新增的 `fetchOutboundMedia()`：只下载公网 HTTPS；主机名解析出的地址只要有一个是私网、回环、链路本地或云元数据地址就拒绝；连接只连已校验的地址（防 DNS 重绑定，也不经环境代理重新解析）；重定向逐跳重新校验；默认最大 25 MB、30 秒。原先 Agent 回复里的任意 `http(s)` 媒体地址都会被直接 `fetch`，内网响应（例如 `http://169.254.169.254/…`）会作为图片或文件发进聊天。
  - 涉及：飞书 / 企业微信 / 公众号的素材上传，iPad 微信图片（https 地址也不再交给 SDK 在本机下载），KOOK 卡片图片与 `uploadMedia`，Slack 文件，Discord 附件（不再让 discord.js 下载 URL），邮件附件（不再让 nodemailer 下载 URL），微信 iLink 媒体，ICQQ 媒体（不再让 SDK 下载 URL），QQ Markdown 图片尺寸探测。平台服务端自己下载 URL 的发送方式不变。
  - 地址被拒时这条消息照常发出，该媒体换成说明文字（如「[图片未发送：媒体地址不被允许]」）；日志记 `op: outbound_media_url_blocked`（超过大小为 `outbound_media_too_large`）和主机名，不记完整地址。iPad 微信、ICQQ 的 https 媒体现在先在本机经上述校验下载，再以字节交给 SDK。
  - 行为变化：不只是 Agent 回复，插件或指令主动发送的媒体，只要地址是内网、回环、链路本地、云元数据地址或 `http:`，且由适配器在本机下载，现在同样换成说明文字，不再下载发送；需要发送这类内容时请先读成字节（base64）再发。
  - 下载有总时限（默认 30 秒，含 DNS 解析与排队；故意慢回的 DNS 不会拖过时限），本机同时最多 8 个出站媒体下载，其余排队，排队中同样受取消与时限控制；调用方传入的请求头（如 `Authorization`）只发给首个地址的同源（协议 + 主机 + 端口），跨源重定向时丢弃；TLS SNI 去掉主机名末尾的点。
  - 飞书 / 企业微信 / 公众号 `resolveMediaBinary()` 的 `MediaResolveOptions.download` 保留但标为 `@deprecated` 且不再生效：URL 一律经 `fetchMedia`（默认 `fetchOutboundMedia`）下载，调用方不能借它绕过 SSRF 校验；请改用 `fetchMedia`。
  - QQ 图片尺寸探测遇到忽略 `Range`、返回整图的服务器时按探测失败处理（降级为不带尺寸），不算地址被拒，日志降为 debug；KOOK `uploadMedia` 识别大写的 `HTTP(S)://` 地址。
  - 入站识图、模型引用媒体的下载（`fetchUrlAsBase64`）改用同一套固定 IP 下载：此前预检 DNS 后由全局 `fetch` 连接，连接时会重新解析（DNS 重绑定，或在 `NODE_USE_ENV_PROXY=1` 时交给代理解析）。
  - SSRF 地址规则、固定 IP 传输和 `fetchPublicMediaBytes()` 移到 `@zhin.js/kernel`（`@zhin.js/agent` 原导出保持不变）；`fetchPublicMediaBytes()` 新增可选 `allowedDomains`、`headers`，`NodeNetworkTransport` 可注入 `lookup` / `connect`。

- Updated dependencies [3cf5a4f]
- Updated dependencies [9ce43fe]
- Updated dependencies [661cc7c]
- Updated dependencies [4ff83f3]
- Updated dependencies [1dc5324]
- Updated dependencies [4bd5b64]
- Updated dependencies [2534b1d]
  - @zhin.js/console-contract@1.4.0
  - @zhin.js/core@1.12.0
  - @zhin.js/adapter@1.4.0
  - @zhin.js/feature-kit@1.1.20
  - @zhin.js/page@1.2.2

## 0.0.1

### Patch Changes

- f086e19: 新增微信 iPad 适配器 `@zhin.js/adapter-ipad-wechat`（适配器名 `ipad-wechat`）：通过 `@wchats/ipad` SDK（iPad 协议、本地签名模块 `@wchats/ipad-sign`，均为可选 peer）接入个人微信。支持恢复会话或扫码登录（二维码进 Console 登录面板）、可选设备验证页；收私聊/群聊文本与图片，发文本、群 @ 与图片；好友、群与群成员列表。入站在 Zhin 接纳后才 ACK，出站结果未知时报告 `unknown` 且不重发。
