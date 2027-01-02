# @zhin.js/adapter-github

## 1.1.75

### Patch Changes

- b6a0f56: 适配器设置里的字段说明补齐中文：sandbox、telegram、discord、qq、飞书、钉钉等 20 个适配器原来只有英文的字段，在中文 Console 里显示中文名称和说明，英文界面仍显示原来的英文；iPad 微信、QQ、ICQQ 缺的英文说明也已补上。「禁用的命令」现在显示中文字段名，不再显示 `disabledCommands`；「命令前缀」的字段名不再带上半截说明。
- Updated dependencies [01f939e]
  - @zhin.js/adapter@1.6.29
  - @zhin.js/core@1.16.10
  - @zhin.js/console@3.2.6
  - @zhin.js/client@1.5.28
  - @zhin.js/http@1.9.10

## 1.1.74

### Patch Changes

- Updated dependencies [af9b616]
  - @zhin.js/http@1.9.9

## 1.1.73

### Patch Changes

- Updated dependencies [5539398]
  - @zhin.js/adapter@1.6.28
  - @zhin.js/core@1.16.9

## 1.1.72

### Patch Changes

- @zhin.js/core@1.16.8

## 1.1.71

### Patch Changes

- Updated dependencies [51748b5]
- Updated dependencies [db2fecd]
  - @zhin.js/client@1.5.27

## 1.1.70

### Patch Changes

- 0b44f9b: 修复适配器页面批量导入账号和配置差异提醒：

  - 从 `zhin.config.yml` 一次导入多个账号时，不再从第二个账号起报「账号清单已变化」或「运行代次已变化」。中途失败时，页面会写明哪些账号已经导入、在哪个账号失败；批量导入期间页面不会自动刷新。
  - Discord、KOOK、OneBot 12：账号从配置文件里删掉后，现在会计入差异提醒。
  - Email、LINE、Slack 的指引卡片不再把在控制台添加的账号算成差异。
  - Telegram：唯一的差异是账号从配置文件里删掉时，指引卡片不再说「保持一致」；还没有任何已保存账号、配置文件里却有账号时，页面会提示并提供导入按钮。

- a1b04a4: 飞书、企业微信、Telegram、GitHub 的账号页不再把在 Console 里添加、从未写进 `zhin.config.yml` 的账号误报为「配置不一致」；从配置文件删掉、只在文件里或内容有差异的账号仍照常提示。

  GitHub 账号页的「写回 YAML」只处理真正有差异的账号，不再包含在 Console 里添加的账号：这类账号以数据库为准，不需要写回配置文件（ADR 0069）。

- ca88cb1: 英文界面下，QQ 官方机器人和微信 iLink 页面的标题、按钮、账号卡片和扫码弹窗，以及邮件、LINE、GitHub 的密钥输入提示和 iPad 微信的扫码和设备验证标题改为显示英文；这些文案原来写死为中文。中文界面不变。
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

## 1.1.69

### Patch Changes

- e6962ac: fix(adapter-github): 评论里的普通文字按原文显示，写在文字或 Markdown 里的 `@用户` 不再触发通知；要 @ 用户或团队请用 `mention` 段（`target` 写登录名或 `org/team`）
- Updated dependencies [266f756]
- Updated dependencies [1c7f31d]
- Updated dependencies [4b31380]
- Updated dependencies [7f11750]
  - @zhin.js/http@1.9.7
  - @zhin.js/console@3.2.5
  - @zhin.js/kernel@1.8.8
  - @zhin.js/core@1.16.6
  - @zhin.js/tool@1.1.43
  - @zhin.js/client@1.5.25
  - @zhin.js/adapter@1.6.26
  - @zhin.js/skill@1.1.38

## 1.1.68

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
  - @zhin.js/skill@1.1.37
  - @zhin.js/tool@1.1.42

## 1.1.67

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
  - @zhin.js/skill@1.1.36
  - @zhin.js/tool@1.1.41
  - @zhin.js/client@1.5.23

## 1.1.66

### Patch Changes

- 753ab59: 发送失败和断线状态按实际情况显示：

  - 其余走 HTTP 的适配器（钉钉、飞书、LINE、Milky、Satori、OneBot 12、NapCat、企业微信、微信公众号、Telegram、微信 iLink、QQ、邮件、GitHub）连不上平台时（DNS 解析失败、连接被拒绝），发送失败报告为「离线、确定没发出」（`endpoint_disconnected` / `not_sent`），官方插件的掉线补发因此对它们生效。请求可能已经发出的失败仍是「结果不明」，不会补发；同一条流式回复（飞书卡片、Telegram 草稿、QQ 流式消息）已经显示出来后再断网，也不会报成没发出。
  - 掘金：审批草稿时连不上平台，不再标记为「可能已经发布」。
  - B 站直播：第一条弹幕超时、断线或遇到 5xx 时，以前误报「没发出」，现在报告为「结果不明」。
  - Discord：网关断线重连期间显示「重连中」（以前一直显示在线）；Token、Intents 或分片配置错误导致 Discord 关闭连接时显示「已断开」，并在日志写明关闭码和处理办法。
  - ipad-wechat：SDK 自己停止后点「重新登录」现在会真正重新登录；在线时重新登录后不再收不到消息。

## 1.1.65

### Patch Changes

- 9255720: chore(deps): develop and test with Vitest 5; no runtime change
- Updated dependencies [8a98271]
  - @zhin.js/logger@1.3.4
  - @zhin.js/http@1.9.4
  - @zhin.js/adapter@1.6.23
  - @zhin.js/core@1.16.3
  - @zhin.js/kernel@1.8.5
  - @zhin.js/console@3.2.2
  - @zhin.js/skill@1.1.35
  - @zhin.js/tool@1.1.40
  - @zhin.js/client@1.5.22

## 1.1.64

### Patch Changes

- Updated dependencies [240a9df]
- Updated dependencies [237625f]
  - @zhin.js/logger@1.3.3
  - @zhin.js/core@1.16.2
  - @zhin.js/http@1.9.3
  - @zhin.js/adapter@1.6.22
  - @zhin.js/kernel@1.8.4
  - @zhin.js/console@3.2.1
  - @zhin.js/skill@1.1.34
  - @zhin.js/tool@1.1.39
  - @zhin.js/client@1.5.21

## 1.1.63

### Patch Changes

- Updated dependencies [e788819]
  - @zhin.js/client@1.5.20
  - @zhin.js/adapter@1.6.21
  - @zhin.js/core@1.16.1

## 1.1.62

### Patch Changes

- 9f62aca: `@zhin.js/agent-feature`, `@zhin.js/mcp-feature` and `@zhin.js/prompt-section` are merged into `@zhin.js/agent` and removed. Their APIs now come from `@zhin.js/agent/feature/agent`, `@zhin.js/agent/feature/mcp` and `@zhin.js/agent/feature/prompt-section` (`defineAgentPromptSection` is also exported by `@zhin.js/agent` and `zhin.js/agent`), and the providers are the named providers `agent`, `mcp` and `prompt-section` of `@zhin.js/agent`: reference them as `{ "package": "@zhin.js/agent", "feature": "<name>" }` in `zhin.features`.

  `@zhin.js/agent` stays an optional install tier: the official adapters list it as an optional peer and mount the `agent` Feature with `"optional": true`, and the references inferred from `agents/`, `mcps/` and `prompt-sections/` are optional, so a project without the Agent loads those plugins and skips the directories. The AI setup wizard declares `{ package: '@zhin.js/agent', feature: 'prompt-section' }` instead of installing `@zhin.js/prompt-section`, and the Console's Prompt Section listing no longer imports the Agent at all.

- b9c4e0c: `@zhin.js/page` and `@zhin.js/layout` are merged into `@zhin.js/console` and removed. Their providers are now the named providers `page` and `layout` of `@zhin.js/console` (subpaths `@zhin.js/console/feature/page` and `@zhin.js/console/feature/layout`, Node only): reference them as `{ "package": "@zhin.js/console", "feature": "page" }` in `zhin.features`, and import `definePage` from `@zhin.js/console/plugin` (`zhin doctor` / `zhin migrate` rewrite `@zhin.js/page` imports there). The wire-contract entries (`@zhin.js/console`, `/plugin`, `/entries`) still import nothing; only the `/feature/*` subpaths use `@zhin.js/kernel`, now the package's single dependency.

  Official plugins and adapters with Console pages depend on `@zhin.js/console` instead of the two removed packages, and new projects from `create-zhin-app` no longer install them.

- f6bd002: Projects that use the GitHub adapter without the optional `@zhin.js/agent` package start again. The GitHub account, repository and subscription tools no longer load the Agent until they run.
- 3fb6992: Rename `@zhin.js/im-contract` to `@zhin.js/im` (package regrouping: core packages carry one-word names). The exports and the `/interaction` subpath are unchanged; the old package is removed from the repository with no re-export shell. `zhin doctor` / `zhin migrate` list `@zhin.js/im-contract` as renamed and rewrite its imports (`docs/migrations/retired-packages.md`). Dependents only switch the dependency and their imports.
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
  - @zhin.js/tool@1.1.38
  - @zhin.js/skill@1.1.33
  - @zhin.js/client@1.5.19

## 1.1.61

### Patch Changes

- Updated dependencies [685715d]
- Updated dependencies [5a0774b]
- Updated dependencies [02669c6]
- Updated dependencies [b2d50f9]
  - @zhin.js/kernel@1.8.2
  - @zhin.js/tool@1.1.37
  - @zhin.js/adapter@1.6.20
  - @zhin.js/client@1.5.18
  - @zhin.js/core@1.15.21
  - @zhin.js/page@1.3.12
  - @zhin.js/http@1.9.1
  - @zhin.js/agent-feature@1.1.32
  - @zhin.js/skill@1.1.32

## 1.1.60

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
  - @zhin.js/agent-feature@1.1.31
  - @zhin.js/skill@1.1.31
  - @zhin.js/tool@1.1.36

## 1.1.59

### Patch Changes

- 075ecc7: Merge `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` into `@zhin.js/kernel`. The kernel is now the one base package for plugins, Feature packages and Hosts: the plugin model (plugin tree, Scope, tokens, snapshots, generations and Host contracts), the Feature provider kit (`defineFeatureProvider`, convention discovery, owner-aware projection) and the shared primitives it already had. The JavaScript runtime adapter moves from `@zhin.js/plugin-runtime/js-runtime` to `@zhin.js/kernel/js-runtime`. Every export keeps its name; rewrite `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` imports and `declare module` augmentations (such as `AdapterRegistry`) to `@zhin.js/kernel`. `zhin doctor` and `zhin migrate` list both old packages as merged and point at each import and `declare module` to rewrite. `zhin.js` re-exports the whole kernel.
- b528523: 消息段在不支持的平台逐级降级，不再整条拒发或显示成 `[card]`：适配器用新的 `segments.unsupported` 声明平台没有形式的段，核心把它换成能发的最接近形式（音乐分享 → 封面图 +「🎵 歌名 - 歌手」+ 链接，卡片 → 封面图 + 正文，视频/语音 → 文件 → 链接文字，转发 → 逐行文字，@/表情/骰子 → 文字，引用省略），`rendering.fallbacks` 带 `segment_degraded`。Telegram、KOOK、邮件、OneBot11、钉钉的分享遇到音乐/应用字段不再拒发；NapCat 支持发文件段。新增 `segmentFallbackText()` 供适配器编码器兜底。
- Updated dependencies [607e9b2]
- Updated dependencies [075ecc7]
- Updated dependencies [b528523]
  - @zhin.js/kernel@1.8.0
  - @zhin.js/adapter@1.6.18
  - @zhin.js/agent-feature@1.1.30
  - @zhin.js/console-contract@1.5.3
  - @zhin.js/core@1.15.19
  - @zhin.js/host-http@1.8.19
  - @zhin.js/page@1.3.10
  - @zhin.js/skill@1.1.30
  - @zhin.js/tool@1.1.35
  - @zhin.js/client@1.5.16

## 1.1.58

### Patch Changes

- @zhin.js/core@1.15.18

## 1.1.57

### Patch Changes

- Updated dependencies [ff7f2fd]
  - @zhin.js/adapter@1.6.17
  - @zhin.js/core@1.15.17
  - @zhin.js/host-http@1.8.18

## 1.1.56

### Patch Changes

- Updated dependencies [986d64a]
  - @zhin.js/adapter@1.6.16
  - @zhin.js/core@1.15.16

## 1.1.55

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
  - @zhin.js/agent-feature@1.1.29
  - @zhin.js/feature-kit@1.1.28
  - @zhin.js/skill@1.1.29
  - @zhin.js/tool@1.1.34

## 1.1.54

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
  - @zhin.js/host-http-contract@1.2.1
  - @zhin.js/client@1.5.15

## 1.1.53

### Patch Changes

- Updated dependencies [5e5da1e]
  - @zhin.js/core@1.15.13
  - @zhin.js/host-http@1.8.15
  - @zhin.js/page@1.3.8
  - @zhin.js/adapter@1.6.13
  - @zhin.js/agent-feature@1.1.28
  - @zhin.js/feature-kit@1.1.27
  - @zhin.js/skill@1.1.28
  - @zhin.js/tool@1.1.33
  - @zhin.js/client@1.5.14

## 1.1.52

### Patch Changes

- 175b82e: Console chat avatars for every adapter that can supply them. Inbound senders gain an optional public `avatar` (HTTP(S) only; the Runtime drops anything else), which the live `message.receive` push carries and the message history (`inbox.messages`) now returns (stored in the existing `sender_payload` column). `EndpointFriend` / `EndpointGroup` / `EndpointChannel` gain an optional `avatar`, and member rows may carry one. Adapters: Discord (member / account avatar, guild icons, members), KOOK (author avatar, guild icons; members already carry `avatar`), GitHub (`sender.avatar_url`), Satori (member / user avatar, guild avatar, friends, members), QQ official (guild `author.avatar`; group / C2C openids via `q.qlogo.cn/qqapp`), Bilibili (comment / notification avatar), Bilibili live (`DANMU_MSG` face), Douyin live (`avatarThumb`), Juejin (`avatar_large`). Slack, LINE and Feishu events carry only a user id: a new non-blocking `SenderProfileCache` looks up the sender's name and avatar (`users.info`, group member / user profile, contact `users.get`) in the background, so the user's later messages carry them without delaying or reordering any message. LINE `getProfile` now calls the Messaging API path `/v2/bot/profile/{userId}`.
- Updated dependencies [9871d4f]
- Updated dependencies [175b82e]
- Updated dependencies [085f9c1]
- Updated dependencies [dbeb74d]
- Updated dependencies [07b2f9b]
  - @zhin.js/host-http@1.8.14
  - @zhin.js/core@1.15.12
  - @zhin.js/adapter@1.6.12
  - @zhin.js/client@1.5.13

## 1.1.51

### Patch Changes

- Updated dependencies [1333036]
- Updated dependencies [9dafeea]
- Updated dependencies [553e666]
  - @zhin.js/client@1.5.12
  - @zhin.js/adapter@1.6.11
  - @zhin.js/core@1.15.11
  - @zhin.js/host-http@1.8.13

## 1.1.50

### Patch Changes

- 90f95fc: Fix GitHub endpoint `transportState` reporting so `endpoint.list` accurately reflects `online` when running, introduce unified minimal `AdapterWorkbenchShell` / `AdapterAccountCard` / `AdapterEmptyGuide` primitives in `@zhin.js/client`, and migrate the Top 5 adapters (`github`, `slack`, `icqq`, `qq`, `weixin-ilink`) and generic `AdapterConsolePage` onto the unified workbench shell.
- d419fa8: Allow blank secret fields during adapter `endpoint-replace` so saved credentials are preserved, fix `douyin-live` `endpoint-start` after `endpoint-add`, auto-start newly added `icqq`/`satori`/`milky` endpoints, and auto-restart running endpoints after `endpoint-replace` across these adapters.
- Updated dependencies [ff77021]
- Updated dependencies [90f95fc]
- Updated dependencies [5c4911e]
  - @zhin.js/adapter@1.6.10
  - @zhin.js/core@1.15.10
  - @zhin.js/host-http@1.8.12
  - @zhin.js/client@1.5.11

## 1.1.49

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

## 1.1.48

### Patch Changes

- 60f7428: Fix SQL $or precedence, pooled transaction commit-failure double-release, filtered count fallback, GitHub EPIPE/UTF-8/token redaction, OneBot fragmented WS frames, and QQ partial-delivery error reporting.
- Updated dependencies [4689513]
- Updated dependencies [ce9129f]
- Updated dependencies [60f7428]
- Updated dependencies [9dc8cae]
  - @zhin.js/core@1.15.8
  - @zhin.js/host-http@1.8.10
  - @zhin.js/page@1.3.7
  - @zhin.js/adapter@1.6.8
  - @zhin.js/agent-feature@1.1.27
  - @zhin.js/feature-kit@1.1.26
  - @zhin.js/skill@1.1.27
  - @zhin.js/tool@1.1.32
  - @zhin.js/client@1.5.9

## 1.1.47

### Patch Changes

- 54d3614: ADR 0058 P5: token adapters declare `login: { mode: 'credential' }` and protocol-client adapters (NapCat, OneBot 11/12, Milky, Satori) declare `login: { mode: 'external' }`, so the Console explains how each account signs in instead of waiting for a QR code.
- 1b9ac0f: Trim verbose config schema descriptions and Console page copy across official plugins and shared runtime framework fields (`commandNamespace`, `disabledCommands`).
- 8f962db: A canonical `reply` segment is no longer sent as the literal text `[reply]`: LINE quotes by quoteToken and GitHub comments have no quote-reply, so the marker is dropped.
- Updated dependencies [73c5227]
- Updated dependencies [bc73e6a]
- Updated dependencies [9042cfe]
- Updated dependencies [86fac5e]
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
  - @zhin.js/im-contract@1.3.5
  - @zhin.js/adapter@1.6.7
  - @zhin.js/tool@1.1.31
  - @zhin.js/page@1.3.6
  - @zhin.js/agent-feature@1.1.26
  - @zhin.js/feature-kit@1.1.25
  - @zhin.js/skill@1.1.26

## 1.1.46

### Patch Changes

- Updated dependencies [5c725e8]
  - @zhin.js/host-http@1.8.8

## 1.1.45

### Patch Changes

- f384383: fix(adapter-github): use @zhin.js/client apiFetch without credentials:include to avoid cross-origin CORS failures on /api/console/request, resolve webhook preview against getApiBase(), and avoid false database-not-ready banner when workbench payload has not loaded
- Updated dependencies [47d35d5]
- Updated dependencies [473640f]
- Updated dependencies [89790c2]
- Updated dependencies [6bc62fe]
- Updated dependencies [bd3f014]
  - @zhin.js/adapter@1.6.6
  - @zhin.js/core@1.15.6
  - @zhin.js/client@1.5.7
  - @zhin.js/host-http@1.8.7
  - @zhin.js/im-contract@1.3.4
  - @zhin.js/page@1.3.5
  - @zhin.js/agent-feature@1.1.25
  - @zhin.js/feature-kit@1.1.24
  - @zhin.js/skill@1.1.25
  - @zhin.js/tool@1.1.30

## 1.1.44

### Patch Changes

- Updated dependencies [dd6f283]
- Updated dependencies [a64bb2c]
  - @zhin.js/host-http@1.8.6
  - @zhin.js/core@1.15.5
  - @zhin.js/page@1.3.4
  - @zhin.js/adapter@1.6.5
  - @zhin.js/agent-feature@1.1.24
  - @zhin.js/feature-kit@1.1.23
  - @zhin.js/skill@1.1.24
  - @zhin.js/tool@1.1.29
  - @zhin.js/client@1.5.6

## 1.1.43

### Patch Changes

- 87f24fc: feat(console-ui,adapters): add high-craft Workbench Kit (WorkbenchHero, MasterDetailWorkbench, BotRailItem, PipelineFlow, QrStageCard, WorkbenchDrawer) and redesign ICQQ, GitHub, and QQ Official Bot as flagship benchmark workbenches
  - @zhin.js/client@1.5.5

## 1.1.42

### Patch Changes

- 69ce81c: Upgrade `<DeclarativePageView>` with dialog-triggered form actions, inline image/QR preview & download, unified 14px hairline card tokens, and single-shell embedding; upgrade 6 lightweight tool plugins (`reminder`, `rss`, `group-suite`, `qrcode`, `short-url`, `game-hub`), rewrite 4 heavy plugins (`process-monitor`, `lottery`, `content-moderation`, `calendar`) as dedicated TSX workbenches, and deliver native custom Bot management & login workbenches for `icqq` and `github`.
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

## 1.1.41

### Patch Changes

- Updated dependencies [fa908f4]
  - @zhin.js/host-http@1.8.4
  - @zhin.js/core@1.15.3

## 1.1.40

### Patch Changes

- Updated dependencies [6fdf09d]
- Updated dependencies [f87c94a]
  - @zhin.js/adapter@1.6.3
  - @zhin.js/core@1.15.2
  - @zhin.js/feature-kit@1.1.22
  - @zhin.js/host-http@1.8.3
  - @zhin.js/tool@1.1.28
  - @zhin.js/im-contract@1.3.3
  - @zhin.js/skill@1.1.23
  - @zhin.js/page@1.3.2
  - @zhin.js/agent-feature@1.1.23

## 1.1.39

### Patch Changes

- 4bd27d8: **失败原因不再丢失**（#1250 b111）。

  - 定时任务：失败通知本身发不出去时（发送抛错，或平台拒收），记一条 warn 日志 `schedule_failure_notice_undelivered`（任务 id、脱敏后的目标 `im:平台/账号/类型:前两位***`、先脱敏再截断的原因），并在该次运行的 `lastError` 末尾标注「；失败通知未送达（原因）」（有待执行的自动重试说明时放在它之前）。平台可能已收到但未确认（`deliveryUnknown`）时写「失败通知送达未确认」（日志 `schedule_failure_notice_unconfirmed`）；出站中间件有意压下（`suppressed`）的通知不算失败，只记 info 日志、不加备注。运行本身没有错误文本（未完成的运行）时，`lastError` 只写这条备注，不再写成 `unknown error`。一次性任务运行后已被删除时，没有地方可标注，只留日志。以前两处都是 `.catch(() => {})`，什么都不留。
  - `schedule_add` / `schedule_update`：`delay_minutes` 是大于 0 的有限分钟数，可以是小数（`0.5` 即 30 秒），最少 1 秒、最多 525600（365 天），换算成毫秒时取整；`at_ms` 必须是 365 天以内的未来时间；`budget_timeout_ms` 不能超过 Node 定时器上限（约 24.8 天）。不合规时工具返回明确错误，新建时不保存、修改时不改动（文案分别是「任务未保存」「任务未修改」）。`schedule_add` 同时给 `cron` 和非 0 的 `delay_minutes` 时报错（与 `schedule_update` 一致），不再悄悄把周期任务建成一次性任务；`delay_minutes` 为 0 或不传时仍按 cron 建任务。以前：`schedule_add` 只认数字型的正 delay（小数照常接受），负数与字符串的 delay 被忽略（有 cron 时按 cron 建任务，没有时报「请提供 6 段 cron 表达式」），数字型的正 delay 和 cron 同时给时建成一次性任务；`schedule_update` 接受任意正数（含小数和数字字符串）；两处都没有上限，过大的值会先保存任务、之后才抛 RangeError，可能留下重复任务。
  - 企业微信、GitHub、飞书、OneBot 11 / 12 的身份核验错误带上平台的错误码与消息，屏蔽账号的 secret、token、access token、私钥与 JWT，且一律先屏蔽再截断（横跨截断边界的密钥不会留下半截）。飞书非 2xx 响应会读取响应体里的 `code` / `msg`（脱敏后）附进错误（`Lark HTTP 400: <msg> (code <code>)`），读不出时仍只有状态码。GitHub 的 `token <值>` 规则只在值里含数字时屏蔽，`token expiration` 这类普通文本不再被误伤。企业微信获取 access token 失败的文案改为 `Failed to get access token (errcode N): <msg>` / `(HTTP N)`。
  - 保存账号时身份核验失败，适配器层记一条 warn 日志（脱敏原因）；Console 的回复仍是固定文案。屏蔽集合除了经 secretRefs 解析出的密钥，还包括新旧两份配置里探针字段的值与所有长度 ≥ 8 的字符串（Console 新填的密钥以明文写在配置里）；文本规则改用与内核相同的 `redactSecretText`（覆盖 `token=…`、`{"secret":"…"}`、`access_token=…`、`Authorization: token …` 等）。
  - `redactSecretText` 的文本规则下沉到 `@zhin.js/logger`（新导出 `redactSecretText`），`@zhin.js/kernel` 原样转出，供不能依赖内核的提供方层包使用；新增 PEM 规则：`-----BEGIN … ----- … -----END …-----` 整块屏蔽（单行或多行），缺 END 的私钥块屏蔽到文本末尾。

- b499d3c: #1447 审查意见修复（#1250 第 121 批）：

  - 钉钉：端点关闭时收到的 webhook 回调答 503（让钉钉重投），不再答 200 吞掉；适配器注入的 fetch 也交给端点（启动与发送用同一个传输）；去重表满时淘汰最早完成的条目，而不是最早插入的。
  - GitHub：失败原因在屏蔽本客户端凭据之后，再按仓库统一的密文规则打码（`Authorization: token …`、`token=…`）。
  - 飞书：非 2xx 错误体最多读 64 KiB，超出即取消读取（没有可读流、只能整体读取的响应不读错误体，只报状态码）；失败原因里的 `code` 只接受数字；群里 @ 别人不再当作 @ 机器人（按机器人的 open_id 比对，查不到时退回旧规则）。
  - B 站 / 掘金：草稿审批的说明与错误文案改为聊天角色 `owner`（`master` 已删除）。
  - Agent：协作结果作为新消息到达时（`delegate` 不等待或等待超时）也带上媒体未附带的原因；混合批次里只有请求了 `attach_media` 的 mail 收到原因；取到部分媒体后被取消时退回名额；审批卡的工作目录与目标文件按命令同样打码；入站媒体读取先校验打开的文件再看大小，符号链接替换（ELOOP）报 `path_not_allowed`；感知端口只在结果里列出请求时逐个计数；`schedule_add` 的 `delay_minutes` 说明写明与 cron 同时给 0 视为未给。
  - Core：`listPendingInteractions` / `readPendingInteraction` 按当前快照判断，插件重载后不再列出入站已不接受的旧提问。
  - 网关：改密码路由先检查仅会话可用再读请求体；`gateway.packages.plan` 对未声明的裸包名更新与实际更新给出同样的拒绝。
  - Console UI：`AlertDescription` 继承提示的状态色；`ErrorAlert` 图标与文字同一行；`EmptyState` 图标恢复 1.5px 描边（D28）；`Skeleton` 不能被调用方改回可读；菜单内容的 ref 变化后跟随新 ref；stylelint 一级令牌判断只认生成的令牌。
  - CLI：从无 pnpm workspace 项目的本地插件目录运行时，项目根回到带 `zhin.config.*` 的上级目录；`zhin migrate` 删除 `daemon` 脚本时按项目的包管理器提示 `npm start` / `pnpm start`。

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
  - @zhin.js/core@1.15.1
  - @zhin.js/im-contract@1.3.2
  - @zhin.js/adapter@1.6.2
  - @zhin.js/logger@1.3.1
  - @zhin.js/console-contract@1.5.1
  - @zhin.js/tool@1.1.27
  - @zhin.js/page@1.3.1

## 1.1.38

### Patch Changes

- Updated dependencies [8fb5872]
- Updated dependencies [1bbed63]
- Updated dependencies [99947de]
- Updated dependencies [d2ca29a]
  - @zhin.js/adapter@1.6.1
  - @zhin.js/host-http@1.8.1
  - @zhin.js/core@1.15.0
  - @zhin.js/tool@1.1.26

## 1.1.37

### Patch Changes

- 00bebe8: 日期统一用 `formatDateTime`（zhinjs/zhin#1250 第 76 批）。不新增导出。

  - 修复：彩票插件的每日推荐、待评预测与"今天"判断，以及 B 站 `bili-login` 的登录过期日期，之前用 `toISOString()` 取 UTC 日期，北京时间 0–8 点会显示成前一天；现在按进程时区（`TZ`，否则系统时区）取日历日。彩票的 `predict_date` 也按同一时区记录，升级前在 0–8 点记下的待评预测仍是 UTC 日期。
  - 修复：Agent 的今日笔记文件 `data/memory/global/<YYYY-MM-DD>.md` 与好感度"每日增长上限"之前按 UTC 日，现在按进程时区的本地日（本地零点重置）。升级当天东八区 0–8 点会从前一天（UTC 日）的笔记文件切到本地日文件，此前这段时间写入的笔记留在前一天的文件里，不再作为"今日笔记"注入；好感度当日已用额度在升级后的第一次本地换日时重置一次。
  - 修复：日历插件创建全天事件时，Google（`date`）与 CalDAV（`VALUE=DATE`）之前取起止时刻的 UTC 日，配置时区在 UTC 以东时写成前一天；现在按插件配置的 `timezone` 取日期。Microsoft Graph 全天事件改为该日零点并带配置时区（之前是 UTC 时刻，非零点）。定时事件不变。
  - 文档：彩票 README 与生产部署文档说明按进程时区取日的功能，Docker 部署需设置 `TZ`（如 `TZ=Asia/Shanghai`）。
  - 显示改为仓库统一的 `YYYY-MM-DD HH:mm:ss`：`schedule_add` 一次性任务的执行时间（之前 `zh-CN` 本地格式）、RSS 预览条目时间（之前随语言变化，无法解析的日期原样显示）、GitHub `whoami` 的绑定时间、提醒任务详情（之前 `dateStyle: 'short'`，仍用配置的时区）。地震事件时间输出不变，零点不再可能显示为 `24`。
  - 记账、答案之书、进程监控与会话提醒的日期键改用 `formatDateTime`，输出不变。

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
  - @zhin.js/host-http@1.8.0
  - @zhin.js/feature-kit@1.1.21
  - @zhin.js/tool@1.1.25
  - @zhin.js/agent-feature@1.1.22
  - @zhin.js/skill@1.1.22

## 1.1.36

### Patch Changes

- Updated dependencies [dff78e6]
- Updated dependencies [23eb6ef]
  - @zhin.js/host-http@1.7.1
  - @zhin.js/core@1.13.1

## 1.1.35

### Patch Changes

- Updated dependencies [7131501]
- Updated dependencies [1414572]
- Updated dependencies [c7f6285]
- Updated dependencies [257d289]
  - @zhin.js/core@1.13.0
  - @zhin.js/adapter@1.5.0
  - @zhin.js/host-http@1.7.0

## 1.1.34

### Patch Changes

- 9ce43fe: 出站段策略按会话类型生效，GitHub 评论保留 Markdown 格式（ADR 0064 P0）。

  - F1：适配器画像里按会话类型（`private` / `group` / `channel`，有 `threadId` 时再加 `thread`）声明的 `messaging.segments` 现在会生效：类型段写了 `segments` 就整段替换 `default` 的那份。之前出站投影只读 `default`。`resolveOutboundHtmlPolicy`、`resolveOutboundMediaPolicy`、`resolveOutboundInteractivePolicy`、`resolveOutboundMarkdownPolicy`、`resolveOutboundSupportedSegments` 新增可选参数 `conversation`；`resolveAiOutboundSegments` 的第三个参数也可以直接传会话。不传会话时行为不变。`projectOutboundPayload`、指令菜单翻页和 Agent 的回复段解析都按当前会话解析。
  - 受影响的官方适配器只有 QQ 官方：频道会话不再接受图文卡片（`card` / `share`），模型在频道里也看不到这两种段；手写的图文卡片在发送前就以 `unsupported_operation` 拒绝。私聊、群聊和其他适配器不变。
  - F2：GitHub 适配器声明 `markdown: 'native'`。`markdown` 段在 Issue / PR 评论里原样发送并保留格式，不再先被转成纯文本；它作为单独的块写进评论，和相邻文字之间空一行。

- Updated dependencies [3cf5a4f]
- Updated dependencies [9ce43fe]
- Updated dependencies [661cc7c]
- Updated dependencies [4ff83f3]
- Updated dependencies [1dc5324]
- Updated dependencies [000bec6]
- Updated dependencies [4bd5b64]
- Updated dependencies [2534b1d]
  - @zhin.js/console-contract@1.4.0
  - @zhin.js/core@1.12.0
  - @zhin.js/adapter@1.4.0
  - @zhin.js/feature-kit@1.1.20
  - @zhin.js/host-http@1.6.1
  - @zhin.js/page@1.2.2
  - @zhin.js/agent-feature@1.1.21
  - @zhin.js/skill@1.1.21
  - @zhin.js/tool@1.1.24

## 1.1.33

### Patch Changes

- c9187c2: 官方插件页面补充命令面板别名 `keywords`（ADR 0063 P3，中英文各一组，例如彩票推荐补「抽奖」「双色球」，飞书适配器补「飞书」/ `feishu`），Console 的命令面板可以按别名找到这些页面。
- Updated dependencies [8941172]
- Updated dependencies [f370ec5]
- Updated dependencies [48dc650]
- Updated dependencies [a7f3a7c]
- Updated dependencies [19526a6]
- Updated dependencies [f1affdd]
- Updated dependencies [2ab7fb9]
  - @zhin.js/console-contract@1.3.1
  - @zhin.js/core@1.11.0
  - @zhin.js/host-http@1.6.0
  - @zhin.js/page@1.2.1
  - @zhin.js/adapter@1.3.3
  - @zhin.js/agent-feature@1.1.20
  - @zhin.js/feature-kit@1.1.19
  - @zhin.js/skill@1.1.20
  - @zhin.js/tool@1.1.23

## 1.1.32

### Patch Changes

- Updated dependencies [941d534]
- Updated dependencies [816c3f3]
- Updated dependencies [d21754f]
- Updated dependencies [0e6a82f]
  - @zhin.js/console-contract@1.3.0
  - @zhin.js/page@1.2.0
  - @zhin.js/core@1.10.0
  - @zhin.js/logger@1.3.0
  - @zhin.js/im-contract@1.3.0
  - @zhin.js/host-http@1.5.0
  - @zhin.js/adapter@1.3.2
  - @zhin.js/tool@1.1.22

## 1.1.31

### Patch Changes

- Updated dependencies [39db402]
- Updated dependencies [8bf8dfa]
- Updated dependencies [603b892]
- Updated dependencies [da9dc8a]
- Updated dependencies [bc31cd3]
- Updated dependencies [760e9f5]
- Updated dependencies [5d90159]
- Updated dependencies [73475bd]
- Updated dependencies [35e5d89]
- Updated dependencies [809c6ee]
- Updated dependencies [817b2bf]
- Updated dependencies [9cd764a]
- Updated dependencies [b2ed753]
  - @zhin.js/host-http@1.4.0
  - @zhin.js/logger@1.2.0
  - @zhin.js/core@1.9.0
  - @zhin.js/adapter@1.3.1

## 1.1.30

### Patch Changes

- e6d7cc1: 配置表单与插件显示名的多语言约定（#1250）：Schema 节点沿用已有的 `x-i18n`（`Schema#i18n()`），按 `zh-CN` / `en` 分别声明字段的 `title`、`description` 与 `enumLabels`；插件 `metadata`（`definePlugin` 或 `package.json#zhin.metadata`）新增可选的 `displayNameI18n: { 'zh-CN'?, en? }`，与 `displayName` 一样只能在一处声明，清单只接受这两个键且值必须是非空字符串。Console 插件列表（`/api/plugins`、插件详情）和 `feature.list` / `feature.matrix` 原样带出 `displayNameI18n`，由 Console 按界面语言选择（当前语言 → `en` → `displayName` → 实例 key）。没有这些字段时行为不变。

  官方插件补齐中英文配置字段标题与说明（group-suite、repeater、roulette、answers、calendar、ledger、reminder、rss、earthquake、bilibili、content-moderation、lottery、nettools、60s、process-monitor、activity-feedback）以及全部官方插件的中英文显示名。

- 70ddaf4: 插件市场元数据（#1250 marketplace-metadata）：`package.json#zhin.metadata` 新增可选的 `descriptionI18n: { 'zh-CN'?, en? }`（本地化描述）与 `category`（`adapter`、`ai`、`admin`、`community`、`entertainment`、`game`、`information`、`moderation`、`service`、`utility` 之一），校验方式与 `displayNameI18n` 相同：只接受这两个语言键、值为非空字符串、分类必须在枚举内。这两个字段只能写在清单里，插件市场才能从发布的 `package.json` 读到。`@zhin.js/plugin-runtime` 导出 `PLUGIN_CATEGORIES`、`PLUGIN_CATEGORY_LABELS`、`informativeKeywords`、`packageAuthorName`、`readPluginMarketplaceMetadata` 等读取工具。

  市场读取侧：`/pub/marketplace/search` 带出 `displayNameI18n` / `descriptionI18n`，分类读声明的 `category`（旧索引的 `util` 等按别名映射），可选 `locale=zh-CN|en` 按语言解析显示名与描述，并按两种语言的名称与描述搜索；`/pub/marketplace/detail/*` 带出发布清单的显示名、描述翻译与分类。作者一律取 `author`（没有时取 `maintainers`），不再显示发布账号——此前 `plugins.json` 生成脚本优先读 `_npmUser`，CI 可信发布的包因此都显示为「GitHub Actions」。keywords 去掉 `zhin`、`zhin.js`、`bot` 等通用词后展示与参与搜索。`zhin search` / `zhin info` 同样显示中文描述、分类和维护者，`zhin info` 不再读不存在的 `zhin.displayName` / `zhin.category`。

  官方插件与适配器：显示名移到 `package.json#zhin.metadata`，补齐中英文描述、分类、3–6 个有信息量的 keywords，author 统一为 `{ name: "lc-cn", url: "https://github.com/zhinjs/zhin" }`（不再发布邮箱）；npm `description` 与英文描述一致。

- Updated dependencies [b3ba941]
- Updated dependencies [7cd299e]
- Updated dependencies [7cd299e]
- Updated dependencies [7126d03]
- Updated dependencies [9026329]
- Updated dependencies [1d1746e]
- Updated dependencies [71aa159]
- Updated dependencies [ccab2c1]
- Updated dependencies [b00725c]
- Updated dependencies [c6b5563]
- Updated dependencies [f1a9745]
- Updated dependencies [e0b4e51]
- Updated dependencies [cca4427]
- Updated dependencies [70ddaf4]
- Updated dependencies [b08cff2]
- Updated dependencies [dbdfca3]
- Updated dependencies [704c7a4]
- Updated dependencies [b56cca9]
- Updated dependencies [f3910f1]
- Updated dependencies [07bd3dc]
  - @zhin.js/host-http@1.3.0
  - @zhin.js/core@1.8.0
  - @zhin.js/adapter@1.3.0
  - @zhin.js/im-contract@1.2.0
  - @zhin.js/console-contract@1.2.0
  - @zhin.js/page@1.1.20
  - @zhin.js/agent-feature@1.1.19
  - @zhin.js/feature-kit@1.1.18
  - @zhin.js/skill@1.1.19
  - @zhin.js/tool@1.1.21

## 1.1.29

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
  - @zhin.js/agent-feature@1.1.18
  - @zhin.js/feature-kit@1.1.17
  - @zhin.js/skill@1.1.18
  - @zhin.js/tool@1.1.20

## 1.1.28

### Patch Changes

- d80964d: 修复 1.2 发版撞号：`@zhin.js/core` 与 `@zhin.js/agent` 按 minor 升到 1.2.0 时，npm 上早已有同号的旧架构版本（core 1.2.0–1.5.16、agent 1.2.0–1.2.1），`changeset publish` 只提示 already published 就跳过，导致 `zhin.js@1.1.26` 等已发布的包依赖了旧 core / agent，启动时缺少 `CHAT_ROLES`。

  本次把 core 发为 1.6.0、agent 发为 1.3.0（npm 上第一个空闲的 minor），并重新发布所有直接依赖它们的包，让依赖版本与 peer 范围指向新版本（`^1.6.0` / `^1.3.0`，不再落进旧架构版本）。

- Updated dependencies [7fb1ee7]
- Updated dependencies [d80964d]
  - @zhin.js/host-http@1.2.1
  - @zhin.js/core@1.6.0
  - @zhin.js/adapter@1.1.33

## 1.1.27

### Patch Changes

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

- 5cd9d3d: HTTP 路由契约改为 Web 标准 `Request` / `Response`（ADR 0054 §2，B1.0）

  - host-http-contract：路由处理函数签名改为 `(request, context) => Response`，`context` 提供 `url`、`params`、`principal`、`remoteAddress`；新增 `readBodyBytes` / `readTextBody` / `readJsonBody`（带大小上限，超限先读完再报 413）、`jsonResponse` / `emptyResponse`、带背压的 `createResponseStream`（SSE、大文件下载）与 `WsConnection`。契约不再引用 `node:http` / `ws`。
  - host-http：Node 服务器移到 `@zhin.js/host-http/node`（`createHttpHost`），负责 Node 请求与 `Request` / `Response` 的互转；认证结果经 `context.principal` 传给路由，删除旧的按请求取主体的辅助函数；未预期的异常只返回通用错误信息，细节写日志。
  - runtime、mcp、a2a、gateway、zhin.js、calendar 插件与各适配器的 Webhook / 反向 WebSocket 路由迁移到新契约，行为不变。

- 68659cd: `zod` 改为运行时依赖（原为可选对等依赖）：插件运行时在启动时就会加载这些包的约定目录（Agent 工具、命令等），其中静态导入了 `zod`；生成的项目里没有安装可选对等依赖，启动会报 `Cannot find package 'zod'`。范围为 `^4.6.7`（已修复的版本）。
- Updated dependencies [53932e5]
- Updated dependencies [57c6cdc]
- Updated dependencies [e1fda87]
- Updated dependencies [4e8ba38]
- Updated dependencies [a9c7a13]
- Updated dependencies [120e225]
- Updated dependencies [c2bbdcf]
- Updated dependencies [c2bbdcf]
- Updated dependencies [63595fc]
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
  - @zhin.js/adapter@1.1.33
  - @zhin.js/core@1.2.0
  - @zhin.js/logger@1.1.3
  - @zhin.js/host-http@1.2.0
  - @zhin.js/feature-kit@1.1.16
  - @zhin.js/agent-feature@1.1.17
  - @zhin.js/console-contract@1.1.6
  - @zhin.js/host-http-contract@1.2.0
  - @zhin.js/skill@1.1.17
  - @zhin.js/tool@1.1.19
  - @zhin.js/im-contract@1.1.14
  - @zhin.js/page@1.1.18

## 1.1.26

### Patch Changes

- 0d76a7c: Overhaul Console interactive workbenches, platform-specific adapter account onboarding/login flows, DeclarativePageView visual/interactive capabilities, and official utility plugin Console pages.
- Updated dependencies [0d76a7c]
  - @zhin.js/adapter@1.1.32
  - @zhin.js/core@1.1.60

## 1.1.25

### Patch Changes

- Updated dependencies [8adce16]
  - @zhin.js/console-contract@1.1.5
  - @zhin.js/host-http@1.1.17
  - @zhin.js/core@1.1.59
  - @zhin.js/page@1.1.17
  - @zhin.js/adapter@1.1.31
  - @zhin.js/agent-feature@1.1.16
  - @zhin.js/feature-kit@1.1.15
  - @zhin.js/skill@1.1.16
  - @zhin.js/tool@1.1.18

## 1.1.24

### Patch Changes

- cbf1fb1: Unify Console page blueprints (`definePageBlueprint`, `defineAdapterPage`, `defineCommentReviewPage`, `projectBlueprintToImCard`, `projectBlueprintToCliPanel`) into `@zhin.js/console-contract` and `@zhin.js/page`, add zero-esbuild pure Blueprint synthesis + static client bundle mounting to `@zhin.js/pagemanager`, remove `@zhin.js/client` (React 19) and `.tsx` from all 30 server-side plugins and adapters (including `bilibili` and `juejin`), and remove legacy Era-1 Koa `PageManager` code.
- Updated dependencies [cbf1fb1]
- Updated dependencies [008ccad]
- Updated dependencies [a1f1028]
  - @zhin.js/console-contract@1.1.4
  - @zhin.js/page@1.1.16
  - @zhin.js/core@1.1.58
  - @zhin.js/im-contract@1.1.13
  - @zhin.js/host-http@1.1.16
  - @zhin.js/adapter@1.1.30
  - @zhin.js/tool@1.1.17
  - @zhin.js/agent-feature@1.1.15
  - @zhin.js/feature-kit@1.1.14
  - @zhin.js/skill@1.1.15

## 1.1.23

### Patch Changes

- Updated dependencies [3a8504b]
- Updated dependencies [6163abc]
- Updated dependencies [fed2c27]
- Updated dependencies [bc6ccb1]
- Updated dependencies [72b5a12]
- Updated dependencies [aa41889]
- Updated dependencies [4427e72]
- Updated dependencies [22bd14a]
  - @zhin.js/agent-feature@1.1.14
  - @zhin.js/core@1.1.57
  - @zhin.js/client@1.1.25
  - @zhin.js/page@1.1.15
  - @zhin.js/im-contract@1.1.12
  - @zhin.js/adapter@1.1.29
  - @zhin.js/host-http@1.1.15
  - @zhin.js/feature-kit@1.1.13
  - @zhin.js/tool@1.1.16
  - @zhin.js/skill@1.1.14

## 1.1.22

### Patch Changes

- 41ff1a5: ADR 0044 C5: every official adapter now declares a capability `profile` (its `segments` moved into `profile.default.messaging.segments`). icqq declares the complete profile (per conversation kind: scene, all 14 actions with real limits, events, feedback, delivery) and implements the seven new management ports (`pokeUser`, `unmuteGroupMember`, `muteAllGroupMembers`, `setGroupCard`, `setGroupTitle`, `setGroupEssence`, `inviteGroupMember`) with fresh bot-role reads. qq official declares its passive reply windows; undeclared capabilities stay unsupported.
- cbd3f14: ADR 0044 integration and C6 guard. `delivery.spool` now reproduces the pre-0044 media rule (icqq `false`, every other official adapter `true`). icqq narrows `actions.recall.others` unless the Bot is admin or owner, and declares recall for groups. Endpoint kind capabilities merge the Endpoint's `operations` (Discord reactions keep working; Discord declares reaction feedback). Adapters in the `@zhin.js/` scope are trusted: their custom prompt text is not labelled `external_content`. Core no longer keeps a telegram/discord interactive-policy table (adapters declare `segments.interactive`). New `pnpm check:no-platform-branches` blocks platform-name branches in runtime code.
- 4fe49b5: 支持配置按需生效：分离保存与有效版本，独立变更先应用，账号资料更新保留连接，模型按回合使用确定版本；Console 返回结构化应用结果。监听改为仅显式 --watch 启用，开发模板显式选择源码和配置监听。

  自变更消费配置应用回执，避免已处理配置被二次重载；持久化本次写入修订和应用结果，未知结果或修订冲突时停止自动续作并保留现场，恢复不会覆盖未经本次变更确认的配置。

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
- Updated dependencies [00be764]
  - @zhin.js/core@1.1.56
  - @zhin.js/adapter@1.1.28
  - @zhin.js/im-contract@1.1.11
  - @zhin.js/tool@1.1.15
  - @zhin.js/skill@1.1.13
  - @zhin.js/host-http@1.1.14
  - @zhin.js/feature-kit@1.1.12
  - @zhin.js/client@1.1.24
  - @zhin.js/page@1.1.14
  - @zhin.js/agent-feature@1.1.13

## 1.1.21

### Patch Changes

- af8f803: Use the current Endpoint's platform profile for Agent account identity, with per-field configured fallbacks and scoped, identity-approved profile tools. Keep SOUL first-person and independent of account names. Profile ports preserve the source Client, cancellation, truthful update outcomes and private image authority.

  Adapter Feature API 2.1 and Tool Feature API 1.1 describe the additive profile requirements; new Core, official adapters and generated plugins declare the corresponding floors. Existing compatible API-2.0/API-1.0 plugins remain accepted by the newer providers. npm releases remain patch.

  Private IM assets now bind to the full canonical conversation and principal. Existing IM asset records that contain only the earlier lossy hash remain on disk until their original expiry, but cannot be safely rebound; recapture them. No automatic file deletion, platform profile mutation or workspace SOUL rewrite occurs during upgrade.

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
  - @zhin.js/tool@1.1.14
  - @zhin.js/page@1.1.13
  - @zhin.js/host-http@1.1.13
  - @zhin.js/agent-feature@1.1.12
  - @zhin.js/feature-kit@1.1.11
  - @zhin.js/skill@1.1.12

## 1.1.20

### Patch Changes

- Updated dependencies [5e878ba]
  - @zhin.js/page@1.1.12

## 1.1.19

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
  - @zhin.js/agent-feature@1.1.11
  - @zhin.js/skill@1.1.11
  - @zhin.js/tool@1.1.13

## 1.1.18

### Patch Changes

- 6345a38: feat(adapters): add per-adapter Console pages

  Every platform adapter now ships a `pages/index` Console page backed by a shared
  `createAdapterConsolePage` component and `createAdapterConsoleRpc` server helper:

  - See running endpoints, test connectivity, and manage
    `plugins.<adapter>.endpoints` (add/remove writes `.env` references) from the
    Console instead of chat commands.
  - Surface LoginAssist pending tasks (QR / slider / SMS / device) so ICQQ login no
    longer requires the terminal.
  - QQ moves its QR binding flow (`qq endpoint add`) into Console actions with
    public/private selection.
  - Pages are permission-gated by `<adapter>:read`; writes need `<adapter>:write`.

- Updated dependencies [6345a38]
- Updated dependencies [ff3efe7]
- Updated dependencies [c58c589]
  - @zhin.js/adapter@1.1.25
  - @zhin.js/client@1.1.21
  - @zhin.js/core@1.1.53
  - @zhin.js/im-contract@1.1.9
  - @zhin.js/tool@1.1.12

## 1.1.17

### Patch Changes

- Updated dependencies [f67883e]
- Updated dependencies [e23cabc]
- Updated dependencies [4d728c0]
- Updated dependencies [eb8feeb]
- Updated dependencies [24a2b71]
- Updated dependencies [d0e1fac]
- Updated dependencies [1ca669a]
- Updated dependencies [3771f7a]
- Updated dependencies [4f96ad5]
  - @zhin.js/core@1.1.52
  - @zhin.js/adapter@1.1.24
  - @zhin.js/tool@1.1.11
  - @zhin.js/host-http@1.1.11
  - @zhin.js/im-contract@1.1.8

## 1.1.16

### Patch Changes

- 53bc6a0: 适配器配置标签、端点命令和工具反馈支持中英文；复用当前操作语言，保持协议值、用户内容、身份、权限与发送链路不变。Sandbox 展示使用项目语言，QQ 绑定与交互状态保留完整会话身份。
- 9cade30: 修复国际化调用链遗漏：Agent 审批、管理命令和错误反馈采用可信语言及实际命令前缀；游戏快捷帮助、工具反馈、平台默认卡片和后台通知贯通语言。协议即时回复复用受运行代约束的个人语言查询，业务验证支持不改变审批身份的双语展示元数据。

  AI 正文、进度与耗尽摘要统一优先遵从用户明确语言要求，再跟随实际输入；个人／项目语言仅作兜底，固定界面文案继续使用配置语言，不增加翻译调用。

  GitHub 工作区为 Git clone/pull/fetch/ls-remote 显式分隔选项与位置参数，保留仓库和分支校验；顺序写入 Bot 名称和邮箱，避免竞争同一配置文件锁。

- Updated dependencies [334e92d]
- Updated dependencies [f3b7c9f]
- Updated dependencies [658a5fb]
- Updated dependencies [144a17b]
- Updated dependencies [18296cf]
- Updated dependencies [08e64de]
- Updated dependencies [9cade30]
- Updated dependencies [53bc6a0]
- Updated dependencies [7595136]
- Updated dependencies [66b6404]
- Updated dependencies [adb4af2]
- Updated dependencies [69f9ef6]
- Updated dependencies [17d1301]
  - @zhin.js/adapter@1.1.23
  - @zhin.js/host-http@1.1.10
  - @zhin.js/core@1.1.51
  - @zhin.js/tool@1.1.10
  - @zhin.js/skill@1.1.10
  - @zhin.js/im-contract@1.1.7
  - @zhin.js/agent-feature@1.1.10
  - @zhin.js/feature-kit@1.1.9

## 1.1.15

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
  - @zhin.js/tool@1.1.9
  - @zhin.js/host-http@1.1.9
  - @zhin.js/agent-feature@1.1.9
  - @zhin.js/feature-kit@1.1.8
  - @zhin.js/skill@1.1.9

## 1.1.14

### Patch Changes

- Updated dependencies [974fa85]
- Updated dependencies [1e9b3d6]
  - @zhin.js/core@1.1.49

## 1.1.13

### Patch Changes

- Updated dependencies [db06de8]
  - @zhin.js/core@1.1.48

## 1.1.12

### Patch Changes

- Updated dependencies [1a11207]
- Updated dependencies [9943df6]
- Updated dependencies [5be09ae]
- Updated dependencies [a3ab153]
- Updated dependencies [e8f7309]
- Updated dependencies [5afc18f]
- Updated dependencies [d3563d9]
- Updated dependencies [c618eb7]
- Updated dependencies [fbfefb7]
  - @zhin.js/tool@1.1.8
  - @zhin.js/core@1.1.47
  - @zhin.js/adapter@1.1.21
  - @zhin.js/feature-kit@1.1.7
  - @zhin.js/im-contract@1.1.5
  - @zhin.js/agent-feature@1.1.8
  - @zhin.js/skill@1.1.8
  - @zhin.js/host-http@1.1.8

## 1.1.11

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
  - @zhin.js/adapter@1.1.20
  - @zhin.js/agent-feature@1.1.7
  - @zhin.js/skill@1.1.7
  - @zhin.js/tool@1.1.7

## 1.1.10

### Patch Changes

- Updated dependencies [dd7f25f]
  - @zhin.js/core@1.1.45

## 1.1.9

### Patch Changes

- 75e26a6: Raise the supported Node.js range to `>=22.19.0` (was `^20.19.0 || >=22.12.0`). `@zhin.js/ai` depends on undici 8, whose `engines` require Node >=22.19.0; on Node 20 it crashes at import (`webidl.util.markAsUncloneable is not a function`). CI already tests only Node 22 / 24 / 26. `zhin doctor`, `zhin new`, `zhin migrate` and `create-zhin-app` now check for and write the same range.
- fdc2148: Unblock external plugin authors.

  - Published manifests no longer expose the source-only `development` export condition (it pointed at `./src/*.ts`, which is not in the tarball, so Vitest 4 and other tools that enable `development` failed to import Zhin packages). Each package now carries `publishConfig.exports` without that condition; `pnpm publish` swaps it in when packing, and the monorepo keeps source-level development.
  - `zhin new` no longer crashes without arguments (uses inquirer `select` instead of the removed `list` prompt; same fix for `zhin onboard` and `zhin pub`). The generated package.json uses `^x.y.z` ranges derived from installed versions instead of `latest`, declares capability packages as optional peers (plus devDependencies for local tests) instead of dependencies, sets `zhin.entry` to `./plugin.js` and builds sibling JavaScript on `prepack`, fixes the adapter template test, and adds `--package-name`. `--skip-install` now also skips the project-root install.

- Updated dependencies [75e26a6]
- Updated dependencies [fdc2148]
  - @zhin.js/adapter@1.1.19
  - @zhin.js/agent-feature@1.1.6
  - @zhin.js/core@1.1.44
  - @zhin.js/feature-kit@1.1.5
  - @zhin.js/host-http@1.1.6
  - @zhin.js/im-contract@1.1.4
  - @zhin.js/skill@1.1.6
  - @zhin.js/tool@1.1.6
  - @zhin.js/logger@1.1.2

## 1.1.8

### Patch Changes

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
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
  - @zhin.js/adapter@1.1.18
  - @zhin.js/core@1.1.43
  - @zhin.js/host-http@1.1.5
  - @zhin.js/feature-kit@1.1.4
  - @zhin.js/agent-feature@1.1.5
  - @zhin.js/skill@1.1.5
  - @zhin.js/tool@1.1.5

## 1.1.7

### Patch Changes

- Updated dependencies [5ab6307]
  - @zhin.js/core@1.1.42

## 1.1.6

### Patch Changes

- Updated dependencies [badcc1f]
  - @zhin.js/core@1.1.41
  - @zhin.js/feature-kit@1.1.3
  - @zhin.js/adapter@1.1.17
  - @zhin.js/agent-feature@1.1.4
  - @zhin.js/skill@1.1.4
  - @zhin.js/tool@1.1.4
  - @zhin.js/host-http@1.1.4

## 1.1.5

### Patch Changes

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
  - @zhin.js/tool@1.1.3
  - @zhin.js/skill@1.1.3
  - @zhin.js/agent-feature@1.1.3

## 1.1.4

### Patch Changes

- 0de4836: Expose the canonical Plugin Runtime `Message` contract from `@zhin.js/core`, `@zhin.js/core/runtime`, and the `zhin.js` root entries, and migrate Agent, permission, and GitHub integrations to the fields middleware actually receives. Document and lock the `EndpointEvent<Notice | Request>` handler boundary so side-event payload fields match editor inference.
- Updated dependencies [43eda99]
- Updated dependencies [0de4836]
  - @zhin.js/core@1.1.39
  - @zhin.js/adapter@1.1.15

## 1.1.3

### Patch Changes

- 36c2eb9: Add schema-driven database setup with explicit live-tested server and driver versions, validate environment-backed connection options before startup, and generate safe database examples for new projects.

  Make durable timestamp columns portable across SQL dialects, preserve dialect-specific identity syntax, migrate legacy inbox tables before their first millisecond timestamp write, and encode canonical conversation keys at the database boundary so PostgreSQL accepts them.

  Keep legacy durable conversation rows readable, normalize transaction results consistently, and make production mode select the matching environment overlay by default.

- Updated dependencies [5b5d270]
- Updated dependencies [36c2eb9]
  - @zhin.js/im-contract@1.1.2
  - @zhin.js/core@1.1.38
  - @zhin.js/adapter@1.1.15
  - @zhin.js/host-http@1.1.2
  - @zhin.js/agent-feature@1.1.2
  - @zhin.js/feature-kit@1.1.2
  - @zhin.js/skill@1.1.2
  - @zhin.js/tool@1.1.2

## 1.1.2

### Patch Changes

- 62dee52: Rename the Agent Tool policy field from `approval` to `requiresApproval`, so values such as `never` and `always` state when human approval is required. Remove the old field without a compatibility alias and migrate built-in, adapter, feature, and utility Tools to the canonical contract.
- a9e4a40: Derive Command user routes only from explicit `commands/**/*/index.ts(x)` entry paths instead of prepending the plugin owner. Child plugins can now publish top-level static or dynamic commands, while duplicate routes across owners fail during generation construction. Adapter endpoint commands move to explicit paths such as `commands/qq/endpoint/list/index.ts` and are invoked as `qq endpoint list`.
- 8740059: Standardize TypeScript capabilities on named module directories such as `commands/foo/index.ts`, `middlewares/audit/index.ts`, `handlers/message-receive/index.ts`, `pages/workroom/index.tsx`, and `mcps/filesystem/index.ts`. Only the fixed `index` entry is discovered; sibling files remain private helpers.

  Command route segments come from directories, while `[name]`, `[[name]]`, `[...name]`, and `[[...name]]` directories declare dynamic parameters. Plugin owners do not enter the route unless their config explicitly sets `commandNamespace`; Endpoint `commandPrefix` remains platform-owned and defaults to an empty string.

  Migrate the built-in adapters, plugins, examples, generators, migration tooling, hot reload classification, Agent authoring surfaces, documentation, and release artifacts to the explicit entry convention.

  Make Tool ownership and progressive disclosure explicit across all four supported locations: plugin-public `tools/`, Agent-private `agents/<name>/tools/`, Skill-private `skills/<name>/tools/`, and Agent-Skill-private `agents/<name>/skills/<name>/tools/`. Move adapter and group-suite operations that require domain instructions into their owning Skills so `load_skill` is the only path that unlocks their schemas.

  Remove the package-root `agent/` convention. Public capabilities now use named package-root directories, schedules use `schedules/<name>/index.ts` or `plugin.ts` injection, MCP connections use `mcps/<name>/index.ts`, Prompt Sections use `prompt-sections/<name>/index.ts`, Agent definitions use `agents/<name>/`, and permission vocabulary is published as `PERMITS.md`.

- 25a845a: Unify Skills on `skills/<name>/SKILL.md`, support Agent-private Skills and nested Skill-private Tools, publish and mount existing plugin Skills, add governed Skill metadata and Turn access filtering, unlock only already-admitted same-owner Tools, and make `on-risk` and `once` approval behavior precise.
- ddbb92e: Isolate adapter Skills under platform-specific Agents and automatically select the matching platform Agent for IM ingress, preventing unrelated adapter Skills from entering another platform's prompt surface.
- 40d2c8f: Reduce the default Agent Tool surface by moving process diagnostics into a Skill and splitting broad platform Skills into focused task domains. Restore ICQQ friend and group directory tools with `on-risk` approval and explicit owner, administrator, master, or trusted access.
- 4380cf9: Colocate adapter command definitions and Agent Skill handlers with their owning capabilities, and provide a shared validated platform permission constructor.
- 46489ee: Require one canonical expanded GitHub endpoint configuration. Remove nested endpoint, environment, camelCase alias, default identity, and inert polling compatibility while making the resolved App credentials and workspace root explicit.
- 5c3858e: Make `@zhin.js/im-contract` the explicit zero-dependency owner of transport identities, canonical segments, media guards, conversation facts, stores, and delivery contracts. Platform adapters now read media contracts from that foundation instead of reaching through Core.
- 33ea736: Use `tools/<name>/index.ts` and `defineAgentTool` from `@zhin.js/tool` as the sole Agent Tool authoring model. Remove the duplicate `@zhin.js/tools` definition, context, bridge, export, and discovery path; migrate plugin manifests, examples, scaffolding, HMR, and prepack compilation to the generation-owned Tool Feature.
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
- Updated dependencies [63d1f7a]
- Updated dependencies [25a845a]
- Updated dependencies [103f2c3]
- Updated dependencies [9110ab8]
- Updated dependencies [cd2a888]
- Updated dependencies [eb3227a]
- Updated dependencies [b853dba]
- Updated dependencies [e561309]
- Updated dependencies [d4c6175]
- Updated dependencies [7a0e1ca]
- Updated dependencies [103b5d3]
- Updated dependencies [5a7a7f7]
- Updated dependencies [b076eae]
- Updated dependencies [535fed1]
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
- Updated dependencies [698f16f]
- Updated dependencies [da0a8e3]
- Updated dependencies [2fd8017]
- Updated dependencies [5c3858e]
- Updated dependencies [33ea736]
- Updated dependencies [507d602]
- Updated dependencies [df9f76b]
  - @zhin.js/core@1.1.37
  - @zhin.js/tool@1.1.1
  - @zhin.js/host-http@1.1.1
  - @zhin.js/adapter@1.1.14
  - @zhin.js/feature-kit@1.1.1
  - @zhin.js/agent-feature@1.1.1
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
  - @zhin.js/core@1.1.35
  - @zhin.js/feature-kit@1.1.0
  - @zhin.js/host-http@1.1.0
  - @zhin.js/im-contract@1.1.0
  - @zhin.js/logger@1.1.0

## 7.0.1

### Patch Changes

- Updated dependencies [f7ee28d]
  - @zhin.js/adapter@1.2.2
  - @zhin.js/core@1.5.16
  - zhin.js@7.0.1
  - @zhin.js/agent@1.2.1

## 7.0.0

### Patch Changes

- Updated dependencies [12325e1]
- Updated dependencies [d19e976]
  - @zhin.js/agent@1.2.0
  - zhin.js@7.0.0

## 6.0.8

### Patch Changes

- Updated dependencies [a728a20]
  - @zhin.js/host-http@1.0.17
  - @zhin.js/agent@1.1.22
  - zhin.js@6.0.15

## 6.0.7

### Patch Changes

- Updated dependencies [337fd05]
  - @zhin.js/agent@1.1.21
  - zhin.js@6.0.15

## 6.0.6

### Patch Changes

- Updated dependencies [fcbff21]
  - @zhin.js/host-http@1.0.16
  - zhin.js@6.0.15

## 6.0.5

### Patch Changes

- Updated dependencies [882a08a]
  - @zhin.js/agent@1.1.20
  - zhin.js@6.0.15
  - @zhin.js/core@1.5.15

## 6.0.4

### Patch Changes

- Updated dependencies [d85eddd]
  - @zhin.js/agent@1.1.19
  - @zhin.js/host-http@1.0.15
  - @zhin.js/core@1.5.15
  - zhin.js@6.0.15

## 6.0.3

### Patch Changes

- Updated dependencies [a5ee497]
- Updated dependencies [a5ee497]
- Updated dependencies [ba7e17a]
- Updated dependencies [7108d0b]
  - @zhin.js/agent@1.1.18
  - @zhin.js/host-http@1.0.14
  - @zhin.js/core@1.5.15
  - zhin.js@6.0.15

## 6.0.2

### Patch Changes

- Updated dependencies [736fa04]
  - @zhin.js/agent@1.1.17
  - zhin.js@6.0.14

## 6.0.1

### Patch Changes

- 54bfd6b: Introduce Prompt Sections as a generation-owned Plugin Runtime Feature. Projects can declare typed context under `agent/prompt-sections/`, select interactive or scheduled profiles and IM platforms, and govern presentation order separately from required/preferred/opportunistic budget retention. In-flight turns remain pinned to their original generation across hot reloads, required policy fails explicitly when it cannot fit, duplicate identities are rejected, and the previous mutable Agent-local discovery and platform contributor APIs are removed. ICQQ and GitHub platform guidance now use the same Feature instead of a module-global registry.

  Expose a content-free Prompt Section catalog through Console introspection, including owner, source, generation, profiles, and budget policy without disclosing prompt text. New AI projects mount the Feature automatically, and the full-bot example plus Chinese and English product documentation demonstrate the supported configuration.

- 1fc78bc: Unify native platform Client access behind the literal `adapter` discriminant. Handlers infer both native events and Clients, while command, inbound/outbound middleware, and both Agent tool authoring surfaces expose the exact operation-scoped Client through a lazy `$client` getter. Definitions without `adapter` keep `$client` typed as `unknown`, and runtime dispatch rejects adapter mismatches before resolving the Client. Bundled platform tools now use this single path instead of model-provided endpoint ids and adapter-specific dependency wrappers. Every adapter registers one Client/EventMap contract, and protocol adapters including NapCat, Milky, OneBot and Satori now produce transport-independent Client objects rather than letting Endpoint instances impersonate Clients.
- Updated dependencies [e9c6a73]
- Updated dependencies [4e8117c]
- Updated dependencies [902fa35]
- Updated dependencies [54bfd6b]
- Updated dependencies [12025ee]
- Updated dependencies [09b14d6]
- Updated dependencies [1fc78bc]
  - @zhin.js/agent@1.1.16
  - @zhin.js/adapter@1.2.1
  - @zhin.js/prompt-section@0.0.1
  - @zhin.js/core@1.5.14
  - @zhin.js/host-http@1.0.13
  - @zhin.js/command@1.0.16
  - @zhin.js/logger@1.0.77
  - zhin.js@6.0.14
  - @zhin.js/feature-kit@1.0.13

## 6.0.0

### Patch Changes

- Updated dependencies [b10d058]
- Updated dependencies [f2c532f]
- Updated dependencies [3dbf990]
  - @zhin.js/host-http@1.0.12
  - @zhin.js/adapter@1.2.0
  - @zhin.js/core@1.5.13
  - @zhin.js/agent@1.1.15
  - zhin.js@6.0.13

## 5.0.14

### Patch Changes

- 5969c5b: Add SideEventGateway so adapters forward notice/request/system into HandlerIndex. HandlerContext now exposes only generation-safe capabilities and prompt ports; live Endpoint escape hatches are removed.
- Updated dependencies [5969c5b]
- Updated dependencies [d336a3f]
- Updated dependencies [0c82a7e]
- Updated dependencies [b9217e4]
- Updated dependencies [5969c5b]
- Updated dependencies [5969c5b]
- Updated dependencies [974772e]
- Updated dependencies [5969c5b]
- Updated dependencies [5969c5b]
- Updated dependencies [2f786bd]
- Updated dependencies [63d89f9]
- Updated dependencies [71c7cdd]
- Updated dependencies [3cca0ea]
- Updated dependencies [1312ca0]
- Updated dependencies [985fa22]
- Updated dependencies [04b861d]
- Updated dependencies [a23d544]
- Updated dependencies [8cddabf]
- Updated dependencies [dbe5081]
  - @zhin.js/im-contract@1.0.4
  - @zhin.js/core@1.5.12
  - @zhin.js/adapter@1.1.11
  - @zhin.js/agent@1.1.14
  - @zhin.js/host-http@1.0.11
  - @zhin.js/command@1.0.15
  - zhin.js@6.0.12

## 5.0.13

### Patch Changes

- @zhin.js/core@1.5.11
- @zhin.js/agent@1.1.13
- zhin.js@6.0.11

## 5.0.12

### Patch Changes

- 3556601: Declare Stable Feature packages referenced by `zhin.features` as optional `peerDependencies` on official plugins/adapters (`@zhin.js/runtime` ≥1.0.12 requires features to be declared in deps/peers). Keeps authoring via `zhin.js` facades without installing Feature implementation packages into `dependencies`, and removes the need for consumer postinstall peer-patch scripts. `zhin new` scaffolds the same peer shape.
  - @zhin.js/agent@1.1.12
  - @zhin.js/core@1.5.10
  - zhin.js@6.0.10

## 5.0.11

### Patch Changes

- eb84b77: fix: 更新文档,建立正确的依赖关系
- Updated dependencies [d3920e9]
  - @zhin.js/core@1.5.10
  - zhin.js@6.0.10
  - @zhin.js/adapter@1.1.10
  - @zhin.js/agent@1.1.11

## 5.0.10

### Patch Changes

- Updated dependencies [e4757a8]
- Updated dependencies [c3c0ebf]
  - @zhin.js/command@1.0.13
  - @zhin.js/host-http@1.0.10
  - @zhin.js/agent@1.1.10
  - @zhin.js/core@1.5.9
  - @zhin.js/adapter@1.1.9
  - zhin.js@6.0.9

## 5.0.9

### Patch Changes

- Updated dependencies [63253bb]
- Updated dependencies [6fb24dd]
- Updated dependencies [d162216]
- Updated dependencies [7427818]
- Updated dependencies [90da255]
- Updated dependencies [8e973dc]
- Updated dependencies [953cfe1]
- Updated dependencies [0e73866]
  - @zhin.js/plugin-runtime@1.1.6
  - @zhin.js/core@1.5.8
  - @zhin.js/adapter@1.1.8
  - @zhin.js/host-http@1.0.9
  - @zhin.js/agent@1.1.9
  - zhin.js@6.0.8
  - @zhin.js/command@1.0.12

## 5.0.8

### Patch Changes

- Updated dependencies [36cb1ca]
  - @zhin.js/core@1.5.7
  - @zhin.js/agent@1.1.8
  - zhin.js@6.0.7

## 5.0.7

### Patch Changes

- Updated dependencies [7945544]
  - @zhin.js/command@1.0.11
  - @zhin.js/agent@1.1.7
  - @zhin.js/adapter@1.1.7
  - @zhin.js/core@1.5.6
  - zhin.js@6.0.6

## 5.0.6

### Patch Changes

- Updated dependencies [2d0a622]
  - @zhin.js/command@1.0.10
  - @zhin.js/adapter@1.1.7
  - @zhin.js/core@1.5.5
  - @zhin.js/agent@1.1.6
  - zhin.js@6.0.5

## 5.0.5

### Patch Changes

- 36c7400: Replace `AgentPromptBuildContext.commMessage` with an authenticated platform projection and make Agent prompt assembly consume canonical Turn identity. Platform contributors and prompt hooks no longer receive a classic IM `Message`.

  Remove the unused Message field and active-context escape hatch from PromptController; turn scheduling is keyed only by canonical session identity.

- Updated dependencies [6f9c366]
- Updated dependencies [373a56b]
- Updated dependencies [0de46a8]
- Updated dependencies [c106ecc]
- Updated dependencies [ca92e03]
- Updated dependencies [b0f37ae]
- Updated dependencies [ba08a2f]
- Updated dependencies [b08f7fe]
- Updated dependencies [daffd4c]
- Updated dependencies [36c7400]
- Updated dependencies [a9fa72e]
- Updated dependencies [c8de3ef]
- Updated dependencies [60f0fc8]
- Updated dependencies [574c990]
- Updated dependencies [d096f16]
- Updated dependencies [3f29623]
- Updated dependencies [2916852]
- Updated dependencies [d047869]
- Updated dependencies [162fa34]
- Updated dependencies [e62561e]
- Updated dependencies [3eeeb46]
- Updated dependencies [85d0f82]
- Updated dependencies [61bfc1c]
- Updated dependencies [04bad47]
- Updated dependencies [e40b048]
- Updated dependencies [5a5b1bb]
- Updated dependencies [f1708c3]
- Updated dependencies [d254a81]
- Updated dependencies [7123c47]
- Updated dependencies [05befc1]
- Updated dependencies [0663b6a]
- Updated dependencies [f28f9b3]
- Updated dependencies [9f340f7]
- Updated dependencies [e53444f]
- Updated dependencies [5eedd26]
- Updated dependencies [92b0dd7]
- Updated dependencies [f919b6f]
- Updated dependencies [098e411]
- Updated dependencies [e1b7c01]
- Updated dependencies [9b94f87]
- Updated dependencies [a7df753]
  - @zhin.js/agent@1.1.5
  - @zhin.js/host-http@1.0.8
  - @zhin.js/im-contract@1.0.3
  - @zhin.js/adapter@1.1.7
  - @zhin.js/plugin-runtime@1.1.5
  - @zhin.js/command@1.0.9
  - @zhin.js/core@1.5.4
  - zhin.js@6.0.4

## 5.0.4

### Patch Changes

- f8c7a54: fix: im
- Updated dependencies [f8c7a54]
  - @zhin.js/logger@1.0.76
  - @zhin.js/host-http@1.0.7
  - @zhin.js/adapter@1.1.6
  - @zhin.js/agent@1.1.4
  - @zhin.js/command@1.0.8
  - @zhin.js/core@1.5.3
  - @zhin.js/im-contract@1.0.2
  - @zhin.js/plugin-runtime@1.1.4
  - zhin.js@6.0.3

## 5.0.3

### Patch Changes

- Updated dependencies [afc0e66]
- Updated dependencies [2e41ad5]
- Updated dependencies [9f57124]
  - @zhin.js/core@1.5.2
  - @zhin.js/adapter@1.1.5
  - @zhin.js/im-contract@1.0.1
  - @zhin.js/plugin-runtime@1.1.3
  - @zhin.js/command@1.0.7
  - @zhin.js/host-http@1.0.6
  - @zhin.js/agent@1.1.3
  - zhin.js@6.0.2

## 5.0.2

### Patch Changes

- Updated dependencies [696ab1b]
  - @zhin.js/agent@1.1.2
  - zhin.js@6.0.1

## 5.0.1

### Patch Changes

- Updated dependencies [c8f4d45]
  - @zhin.js/plugin-runtime@1.1.2
  - @zhin.js/host-http@1.0.5
  - @zhin.js/adapter@1.1.4
  - @zhin.js/agent@1.1.1
  - @zhin.js/command@1.0.6
  - @zhin.js/core@1.5.1
  - zhin.js@6.0.1

## 5.0.0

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
  - @zhin.js/command@1.0.5
  - @zhin.js/adapter@1.1.3
  - @zhin.js/core@1.5.0
  - @zhin.js/agent@1.1.0
  - zhin.js@6.0.0

## 4.0.5

### Patch Changes

- Updated dependencies [d8bf702]
  - @zhin.js/host-http@1.0.4
  - @zhin.js/agent@1.0.10
  - @zhin.js/core@1.4.3
  - zhin.js@5.0.3

## 4.0.4

### Patch Changes

- Updated dependencies [45b3256]
  - @zhin.js/core@1.4.3
  - @zhin.js/agent@1.0.9
  - zhin.js@5.0.3

## 4.0.3

### Patch Changes

- Updated dependencies [f346346]
  - @zhin.js/agent@1.0.8
  - @zhin.js/core@1.4.2
  - zhin.js@5.0.2

## 4.0.2

### Patch Changes

- d5cd4aa: Publish Plugin Runtime entry points and convention modules as JavaScript so
  installed npm plugins load on Node without TypeScript stripping. Workspace
  development continues to prefer TypeScript sources for local HMR.

  Remove the unconsumed legacy game hub APIs from game-kit; game navigation and
  records now use ordinary convention commands owned by the game hub plugin.

- Updated dependencies [d5cd4aa]
  - @zhin.js/command@1.0.4
  - zhin.js@5.0.2
  - @zhin.js/adapter@1.1.2
  - @zhin.js/core@1.4.2
  - @zhin.js/agent@1.0.7

## 4.0.1

### Patch Changes

- 74b035c: endpoint 管理命令扩展至 18/20 适配器：kook / discord / github（private_key 支持内联文件路径）/ icqq（bindFlow 登记式 add + `icqq login` 引导）/ dingtalk / lark / line / satori / wechat-mp / wecom / weixin-ilink 接入 `endpoint list/add/remove`（字段对齐各自 schema，凭据写 `.env`）。email（smtp/imap 嵌套对象）与 sandbox（无凭据）暂不接。
- Updated dependencies [cdf64e7]
- Updated dependencies [2d0a159]
- Updated dependencies [5691aba]
- Updated dependencies [078e3f7]
- Updated dependencies [50497a5]
- Updated dependencies [9c997b2]
- Updated dependencies [09d4f25]
- Updated dependencies [43485a9]
- Updated dependencies [f0ec5ab]
- Updated dependencies [3e925d0]
- Updated dependencies [fa66c4c]
- Updated dependencies [fa66c4c]
- Updated dependencies [6cb6152]
  - @zhin.js/command@1.0.3
  - @zhin.js/agent@1.0.6
  - @zhin.js/plugin-runtime@1.1.1
  - @zhin.js/host-http@1.0.3
  - zhin.js@5.0.1
  - @zhin.js/adapter@1.1.1
  - @zhin.js/core@1.4.1

## 4.0.0

### Patch Changes

- 7db69c1: 命令前缀改为适配器配置项：`MessageDispatcher` 不再硬编码 `/`，默认按消息所属适配器实例 config 的 `commandPrefix` 解析（默认 `''` 无前缀，任意文本按命令匹配），`endpoints[i].commandPrefix` 逐项覆盖；`ImRuntime({ commandPrefix })` 仍可设全局静态前缀。全部 20 个平台适配器 schema 新增 `commandPrefix` 属性。

  BREAKING（行为变化）：未配置时命令不再需要 `/` 前缀——原 `/zt` 写法不再命中，直接发 `zt` 即可；需要斜杠风格的适配器请在配置里显式设 `commandPrefix: '/'`。

- 713445c: 适配器配置格式定稿（不兼容旧格式）：`plugins.<adapter>` 顶层仅共享字段 + `commandPrefix`，`endpoints[i]` 携带 endpoint 级字段（`name` + 凭据，各 schema 已类型化），`endpoints` 为必填（icqq 另需顶层 `master`）；icqq 新增 `trusted` 列表（顶层/逐项均可）。scaffold-wizard 全部字段式与自定义 configure() 产出改为新格式，examples（full-bot / qq-games-bot）与 20 个适配器 README 同步迁移。
- f32c424: 适配器配置统一为 endpoints 数组格式：`plugins.<adapter>` 为该 adapter 所有 endpoint 的通用配置，`plugins.<adapter>.endpoints[i]` 为单个 endpoint 的特殊配置（逐项覆盖，`name` 必填）。slack / github schema 新增 `endpoints` 属性；icqq / qq / slack 顶层必填改为 `anyOf`（单 endpoint 字段或 `endpoints` 数组二选一，兼容 Ajv strictRequired）。
- Updated dependencies [7db69c1]
- Updated dependencies [e5c84ed]
- Updated dependencies [3ea84a0]
- Updated dependencies [1ddcd70]
- Updated dependencies [ac9da66]
  - @zhin.js/core@1.4.0
  - @zhin.js/adapter@1.1.0
  - @zhin.js/plugin-runtime@1.1.0
  - @zhin.js/agent@1.0.5
  - @zhin.js/host-http@1.0.2
  - zhin.js@5.0.0

## 3.0.3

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
  - @zhin.js/agent@1.0.4
  - @zhin.js/host-http@1.0.1
  - zhin.js@4.1.3
  - @zhin.js/logger@1.0.75
  - @zhin.js/plugin-runtime@1.0.1
  - @zhin.js/adapter@1.0.1

## 3.0.2

### Patch Changes

- 872c583: Slack 适配器 Phase 1/2：mrkdwn 出站、长消息切分、斜杠/按钮 ephemeral 反馈、入站 mrkdwn→Markdown、editMessage 对齐 core。

  Logger 表格日志与 string-width 列宽；Agent AI Handler 框线表格与 introspection/MCP 导出；Core side-event 归一化；Schedule 时区规划；多适配器 side-event 与 API surface 更新。

- 872c583: fix: 代码格式优化
- Updated dependencies [872c583]
- Updated dependencies [872c583]
  - @zhin.js/agent@1.0.3
  - @zhin.js/host-router@2.0.3
  - zhin.js@4.1.2

## 3.0.1

### Patch Changes

- 5cc9c03: fix: ai 优化
- b9b3881: fix: 增加游戏引擎以及部分游戏
- Updated dependencies [5cc9c03]
- Updated dependencies [7700903]
  - @zhin.js/host-router@2.0.2
  - zhin.js@4.1.1

## 3.0.0

### Patch Changes

- c4575c9: fix: 输入输出优化,文档优化
- Updated dependencies [c4575c9]
- Updated dependencies [c4575c9]
  - @zhin.js/host-router@2.0.1
  - zhin.js@4.1.0

## 2.0.1

### Patch Changes

- ae5239c: fix: 核心包瘦身
- Updated dependencies [ae5239c]
  - zhin.js@4.0.1
  - @zhin.js/host-router@2.0.0

## 2.0.0

### Patch Changes

- zhin.js@3.0.0
- @zhin.js/host-router@2.0.0

## 1.0.1

### Patch Changes

- d8def69: fix: 性能优化
- 2ef4896: fix: 更新概念 Bot=>Endpoint,已适配后续更多的业务场景;统一角色权限
- Updated dependencies [d8def69]
- Updated dependencies [2ef4896]
  - @zhin.js/host-router@1.0.1
  - zhin.js@2.0.1

## 1.0.0

### Patch Changes

- 65f4b0a: 架构优化、类型安全提升与构建系统清理

  **kernel** (minor)

  - PluginBase.start() 提取 `mountAllContexts()` / `mountContext()` 可覆盖钩子

  **core** (minor)

  - Plugin.start() 覆盖 `mountAllContexts()` 支持 Context 挂载失败回滚
  - Plugin.stop() 委托 `super.stop()` 消除重复代码
  - Lifecycle 事件类型化：message.receive → Message, request.receive → Request, notice.receive → Notice

  **ai** (minor)

  - BaseProvider 提取 `request()` 公共方法，消除 fetch/fetchText/fetchStream 80% 重复代码
  - 修复 fetch/fetchText 的 AbortController 泄漏

  **agent** (minor)

  - 为 7 个模块级单例添加 reset() 函数支持测试隔离
  - 修复 8 处 `catch (e: any)` → `catch (e: unknown)`

  **host-api / plugins** (patch)

  - handlers-db.ts 移除 11 处 `as never` cast，修复 11 处 catch 类型标注
  - adapter-github / plugin-group-suite / plugin-rss 移除 inject() 的 `as any` cast
  - zhin.js@2.0.0
  - @zhin.js/host-router@1.0.0

## 0.1.63

### Patch Changes

- Updated dependencies [d8547d2]
  - zhin.js@1.0.92
  - @zhin.js/host-router@0.0.3

## 0.1.62

### Patch Changes

- 3735e96: fix: 智能家居控制
- Updated dependencies [3735e96]
  - zhin.js@1.0.91
  - @zhin.js/host-router@0.0.3

## 0.1.61

### Patch Changes

- c8f8207: fix: 修复内存泄露问题
- Updated dependencies [c8f8207]
  - @zhin.js/host-router@0.0.3
  - zhin.js@1.0.90

## 0.1.60

### Patch Changes

- c78d2cd: fix: cli 更新,文档更新
- Updated dependencies [c78d2cd]
  - @zhin.js/host-router@0.0.2
  - zhin.js@1.0.89

## 0.1.59

### Patch Changes

- Updated dependencies [ccb6e24]
  - zhin.js@1.0.88

## 0.1.58

### Patch Changes

- 90d9efd: fix: 处理包名
  - zhin.js@1.0.87
  - @zhin.js/host-router@0.0.1

## 0.1.57

### Patch Changes

- 7e14f8d: fix: 统一发个版,优化一些列安全问题
- Updated dependencies [7e14f8d]
  - zhin.js@1.0.86
  - @zhin.js/host-router@1.0.79

## 0.1.56

### Patch Changes

- zhin.js@1.0.85
- @zhin.js/host-router@1.0.78

## 0.1.55

### Patch Changes

- f19d2e0: fix: remove multiple runtime support
- 2d24338: fix: ai 优化
- Updated dependencies [0db9fed]
- Updated dependencies [f19d2e0]
  - zhin.js@1.0.84
  - @zhin.js/host-router@1.0.77

## 0.1.54

### Patch Changes

- 775427e: fix: edge 支持
- Updated dependencies [775427e]
  - @zhin.js/host-router@1.0.76
  - zhin.js@1.0.83

## 0.1.53

### Patch Changes

- 32049f5: fix: init publish
- Updated dependencies [32049f5]
  - @zhin.js/host-router@1.0.75
  - zhin.js@1.0.82

## 0.1.52

### Patch Changes

- 8086ccb: fix: ai 增强/优化
- Updated dependencies [8086ccb]
  - zhin.js@1.0.81
  - @zhin.js/host-router@1.0.74

## 0.1.51

### Patch Changes

- zhin.js@1.0.80
- @zhin.js/host-router@1.0.73

## 0.1.50

### Patch Changes

- zhin.js@1.0.79
- @zhin.js/host-router@1.0.72

## 0.1.49

### Patch Changes

- zhin.js@1.0.78
- @zhin.js/host-router@1.0.71

## 0.1.48

### Patch Changes

- zhin.js@1.0.77
- @zhin.js/host-router@1.0.70

## 0.1.47

### Patch Changes

- Updated dependencies [cb9fbf1]
  - zhin.js@1.0.76
  - @zhin.js/host-router@1.0.69

## 0.1.46

### Patch Changes

- zhin.js@1.0.75
- @zhin.js/host-router@1.0.68

## 0.1.45

### Patch Changes

- Updated dependencies [c9dec38]
  - zhin.js@1.0.74
  - @zhin.js/host-router@1.0.67

## 0.1.44

### Patch Changes

- zhin.js@1.0.73
- @zhin.js/host-router@1.0.66

## 0.1.43

### Patch Changes

- 57bdf7a: fix: github adapter error

## 0.1.42

### Patch Changes

- e28fd7c: fix: 重新发版
- Updated dependencies [e28fd7c]
  - zhin.js@1.0.72
  - @zhin.js/host-router@1.0.65

## 0.1.41

### Patch Changes

- 4304825: fix: 重新发版
- ed66fb1: fix: 适配器优化
- Updated dependencies [4304825]
  - zhin.js@1.0.71
  - @zhin.js/host-router@1.0.64

## 0.1.40

### Patch Changes

- zhin.js@1.0.68
- @zhin.js/host-router@1.0.63

## 0.1.39

### Patch Changes

- Updated dependencies [0eba6d6]
  - @zhin.js/host-router@1.0.62
  - zhin.js@1.0.67

## 0.1.38

### Patch Changes

- zhin.js@1.0.66
- @zhin.js/host-router@1.0.61

## 0.1.37

### Patch Changes

- d73a3b7: fix: ai error
  - zhin.js@1.0.65
  - @zhin.js/host-router@1.0.60

## 0.1.36

### Patch Changes

- 36c1b8f: fix: 重构 icqq\github 适配器

## 0.1.35

### Patch Changes

- 9577eba: fix: tool 收集 bug,升级 ts 到 6.0.2
- Updated dependencies [9577eba]
  - zhin.js@1.0.64
  - @zhin.js/host-router@1.0.59

## 0.1.34

### Patch Changes

- Updated dependencies [ba30934]
  - @zhin.js/host-router@1.0.58
  - zhin.js@1.0.63

## 0.1.33

### Patch Changes

- 6b146fd: fix: 补齐工具

## 0.1.32

### Patch Changes

- zhin.js@1.0.62
- @zhin.js/host-router@1.0.57

## 0.1.31

### Patch Changes

- zhin.js@1.0.61
- @zhin.js/host-router@1.0.56

## 0.1.30

### Patch Changes

- 5073d4c: chore: chore: update TypeScript version to ^5.9.3 across all plugins and packages
  feat: enhance ai-text-as-image output registration with off handler for cleanup
  fix: remove unnecessary logging in ensureBuiltinFontsCached function
  refactor: simplify action handlers in html-renderer tools
  chore: add README files for queue-sandbox-poc and event-delivery packages
  chore: adjust pnpm workspace configuration to exclude games directory
  chore: update tsconfig to include plugins directory for TypeScript compilation
- Updated dependencies [5073d4c]
  - zhin.js@1.0.60
  - @zhin.js/host-router@1.0.55

## 0.1.29

### Patch Changes

- c212bf7: fix: 适配器优化
- Updated dependencies [c212bf7]
  - zhin.js@1.0.59
  - @zhin.js/host-router@1.0.54

## 0.1.28

### Patch Changes

- zhin.js@1.0.58
- @zhin.js/host-router@1.0.53

## 0.1.27

### Patch Changes

- zhin.js@1.0.57
- @zhin.js/host-router@1.0.52

## 0.1.26

### Patch Changes

- zhin.js@1.0.56
- @zhin.js/host-router@1.0.51

## 0.1.25

### Patch Changes

- zhin.js@1.0.55
- @zhin.js/host-router@1.0.50

## 0.1.24

### Patch Changes

- 16c8f92: fix: 统一发一次版
- Updated dependencies [16c8f92]
  - zhin.js@1.0.54
  - @zhin.js/host-router@1.0.49

## 0.1.23

### Patch Changes

- zhin.js@1.0.53
- @zhin.js/host-router@1.0.48

## 0.1.22

### Patch Changes

- a3511a0: 各包内 Agent 技能说明已固定为随包发布的 `skills/*/SKILL.md`（替代已移除的运行时 `declareSkill`）。本批为 registry / 分发侧对齐的 **patch** 版本递增。
- Updated dependencies [a3511a0]
  - @zhin.js/host-router@1.0.47

## 0.1.21

### Patch Changes

- Updated dependencies [bb6bfa8]
- Updated dependencies [bb6bfa8]
  - zhin.js@1.0.52
  - @zhin.js/host-router@1.0.46

## 0.1.20

### Patch Changes

- zhin.js@1.0.51
- @zhin.js/host-router@1.0.45

## 0.1.19

### Patch Changes

- zhin.js@1.0.50
- @zhin.js/host-router@1.0.44

## 0.1.18

### Patch Changes

- zhin.js@1.0.49
- @zhin.js/host-router@1.0.43

## 0.1.17

### Patch Changes

- zhin.js@1.0.48
- @zhin.js/host-router@1.0.42

## 0.1.16

### Patch Changes

- Updated dependencies [de3e352]
  - zhin.js@1.0.47
  - @zhin.js/host-router@1.0.41

## 0.1.15

### Patch Changes

- Updated dependencies [7394603]
  - zhin.js@1.0.46
  - @zhin.js/host-router@1.0.40

## 0.1.14

### Patch Changes

- zhin.js@1.0.45
- @zhin.js/host-router@1.0.39

## 0.1.13

### Patch Changes

- zhin.js@1.0.44
- @zhin.js/host-router@1.0.38

## 0.1.12

### Patch Changes

- Updated dependencies [72ec4ba]
  - @zhin.js/host-router@1.0.37
  - zhin.js@1.0.43

## 0.1.11

### Patch Changes

- zhin.js@1.0.42
- @zhin.js/host-router@1.0.36

## 0.1.10

### Patch Changes

- zhin.js@1.0.41
- @zhin.js/host-router@1.0.35

## 0.1.9

### Patch Changes

- 7ef9057: fix: 架构调整优化
- Updated dependencies [7ef9057]
  - zhin.js@1.0.40
  - @zhin.js/host-router@1.0.34

## 0.1.8

### Patch Changes

- 04f76ac: fix: 工具命名格式优化
  - zhin.js@1.0.39
  - @zhin.js/host-router@1.0.33

## 0.1.7

### Patch Changes

- Updated dependencies [ab5c54a]
  - zhin.js@1.0.38
  - @zhin.js/host-router@1.0.32

## 0.1.6

### Patch Changes

- 631da6e: fix: 约定公开路由前缀/pub
- Updated dependencies [631da6e]
  - @zhin.js/host-router@1.0.31

## 0.1.5

### Patch Changes

- d7bdca3: fix: add public url

## 0.1.4

### Patch Changes

- e23e732: fix: 增强平台 AI 能力
- bb0be4c: fix: 平台能力增强

## 0.1.3

### Patch Changes

- a8ce720: fix: ai 优化,github 优化
  - zhin.js@1.0.37
  - @zhin.js/host-router@1.0.30

## 0.1.2

### Patch Changes

- d4a7daa: fix: github 优化

## 0.1.1

### Patch Changes

- Updated dependencies [432d0a5]
- Updated dependencies [6d94111]
  - @zhin.js/host-router@1.0.29
  - zhin.js@1.0.36
