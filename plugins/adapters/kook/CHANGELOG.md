# @zhin.js/adapter-kook

## 1.1.74

### Patch Changes

- b6a0f56: 适配器设置里的字段说明补齐中文：sandbox、telegram、discord、qq、飞书、钉钉等 20 个适配器原来只有英文的字段，在中文 Console 里显示中文名称和说明，英文界面仍显示原来的英文；iPad 微信、QQ、ICQQ 缺的英文说明也已补上。「禁用的命令」现在显示中文字段名，不再显示 `disabledCommands`；「命令前缀」的字段名不再带上半截说明。
- Updated dependencies [01f939e]
  - @zhin.js/adapter@1.6.29
  - @zhin.js/core@1.16.10
  - @zhin.js/console@3.2.6
  - @zhin.js/client@1.5.28
  - @zhin.js/http@1.9.10

## 1.1.73

### Patch Changes

- Updated dependencies [af9b616]
  - @zhin.js/http@1.9.9

## 1.1.72

### Patch Changes

- Updated dependencies [5539398]
  - @zhin.js/adapter@1.6.28
  - @zhin.js/core@1.16.9

## 1.1.71

### Patch Changes

- @zhin.js/core@1.16.8

## 1.1.70

### Patch Changes

- Updated dependencies [51748b5]
- Updated dependencies [db2fecd]
  - @zhin.js/client@1.5.27

## 1.1.69

### Patch Changes

- 0b44f9b: 修复适配器页面批量导入账号和配置差异提醒：

  - 从 `zhin.config.yml` 一次导入多个账号时，不再从第二个账号起报「账号清单已变化」或「运行代次已变化」。中途失败时，页面会写明哪些账号已经导入、在哪个账号失败；批量导入期间页面不会自动刷新。
  - Discord、KOOK、OneBot 12：账号从配置文件里删掉后，现在会计入差异提醒。
  - Email、LINE、Slack 的指引卡片不再把在控制台添加的账号算成差异。
  - Telegram：唯一的差异是账号从配置文件里删掉时，指引卡片不再说「保持一致」；还没有任何已保存账号、配置文件里却有账号时，页面会提示并提供导入按钮。

- 51089e1: 修复适配器页面几处显示和行为错误：飞书、企业微信账号表单的高级选项折叠栏显示标题；Slack 账号启动失败时，卡片显示实际原因；Telegram 替换一个已启用但启动失败的账号后，会自动启动新账号；Console 语言既不是中文也不是英文时，B 站直播、钉钉、Milky、QQ、Satori、微信公众号、微信 iLink 页面显示中文，不再报错。
- 7817bc1: 修复非中文界面下打开 KOOK、Discord 账号表单报错的问题：「SDK 日志级别」的选项现在显示英文文案，没有英文文案时显示原文。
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

## 1.1.68

### Patch Changes

- 8d5b8b6: fix(adapters): 普通文字更完整地按原文显示；@ 全体请用 `mention` 段（`target: 'all'`，Slack、Discord 现已支持）；Satori 整段字符串和企业微信文字里的标记同样按原文发送
- 7f11750: feat(reminder): `提醒我十分钟后喝水` / `明天九点提醒我开会` / `remind me in 10 minutes to stretch` create a reminder in one sentence; a due reminder @-mentions its creator in groups and channels; the confirmation and the answer show time and text only, with the command that undoes it; `半小时后` and `两个小时后` are understood

  feat(reminder): the Reminders page has 「设置时区」 filled in with the browser's timezone, and the first reminder made there saves it. `timezone` in the configuration no longer defaults to a written `UTC`; without either, times are still read as UTC and the page and chat say so

  fix(core): yes/no questions accept 「好的」「行」「可以」 and 「不用」「不用了」; approvals still take only explicit words

  fix(telegram,kook): an @ of a person by id reaches them: Telegram links the user (a bare number notified nobody), KOOK no longer drops `mention` segments

  fix(lark): a display name in an @ can no longer add another `<at>` tag

- Updated dependencies [266f756]
- Updated dependencies [1c7f31d]
- Updated dependencies [4b31380]
- Updated dependencies [7f11750]
  - @zhin.js/http@1.9.7
  - @zhin.js/console@3.2.5
  - @zhin.js/kernel@1.8.8
  - @zhin.js/core@1.16.6
  - @zhin.js/permission@1.3.18
  - @zhin.js/tool@1.1.43
  - @zhin.js/client@1.5.25
  - @zhin.js/adapter@1.6.26
  - @zhin.js/skill@1.1.38

## 1.1.67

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
  - @zhin.js/permission@1.3.17
  - @zhin.js/skill@1.1.37
  - @zhin.js/tool@1.1.42

## 1.1.66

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
  - @zhin.js/permission@1.3.16
  - @zhin.js/skill@1.1.36
  - @zhin.js/tool@1.1.41
  - @zhin.js/client@1.5.23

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
  - @zhin.js/permission@1.3.15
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
  - @zhin.js/permission@1.3.14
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

- 45f7170: Messages with buttons a platform cannot show are no longer refused as a whole. KOOK sends disabled buttons as buttons without an event and splits rows wider than four. DingTalk without a card template (or without an inbound message yet) sends buttons as numbered text, and with a template writes disabled and extra buttons as text. Lark sends Markdown prompts together with their buttons and disables disabled buttons; rows wider than five are split. KOOK, Telegram, Lark and DingTalk write quick replies of an AI answer as numbered text. A number that labels an older keyboard no longer answers a confirmation or selection prompt; the prompt is asked again. Endpoints can narrow native buttons per conversation with `EndpointHooks.interactiveLimits`.
- b9c4e0c: `@zhin.js/page` and `@zhin.js/layout` are merged into `@zhin.js/console` and removed. Their providers are now the named providers `page` and `layout` of `@zhin.js/console` (subpaths `@zhin.js/console/feature/page` and `@zhin.js/console/feature/layout`, Node only): reference them as `{ "package": "@zhin.js/console", "feature": "page" }` in `zhin.features`, and import `definePage` from `@zhin.js/console/plugin` (`zhin doctor` / `zhin migrate` rewrite `@zhin.js/page` imports there). The wire-contract entries (`@zhin.js/console`, `/plugin`, `/entries`) still import nothing; only the `/feature/*` subpaths use `@zhin.js/kernel`, now the package's single dependency.

  Official plugins and adapters with Console pages depend on `@zhin.js/console` instead of the two removed packages, and new projects from `create-zhin-app` no longer install them.

- 3fb6992: Rename `@zhin.js/im-contract` to `@zhin.js/im` (package regrouping: core packages carry one-word names). The exports and the `/interaction` subpath are unchanged; the old package is removed from the repository with no re-export shell. `zhin doctor` / `zhin migrate` list `@zhin.js/im-contract` as renamed and rewrite its imports (`docs/migrations/retired-packages.md`). Dependents only switch the dependency and their imports.
- 2bd3c96: Discord、KOOK、Slack 的平台接口连不上时（DNS 解析失败、连接被拒绝、网络不可达），发送失败现在报告为「离线、确定没发出」（`endpoint_disconnected` / `not_sent`），官方插件的掉线补发因此对它们生效；请求可能已经发出的失败，以及分不清是连接还是响应阶段的请求超时，仍然是「结果不明」，不会补发。`@zhin.js/adapter` 新增 `createEndpointOperation({ singleAttempt })` 和 `endpointUnreachableError`，供单次请求、不自动重试的适配器使用。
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
  - @zhin.js/permission@1.3.13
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
  - @zhin.js/permission@1.3.12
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
  - @zhin.js/permission@1.3.11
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
  - @zhin.js/console-protocol@1.10.11
  - @zhin.js/core@1.15.19
  - @zhin.js/host-http@1.8.19
  - @zhin.js/page@1.3.10
  - @zhin.js/permission@1.3.10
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
  - @zhin.js/permission@1.3.9
  - @zhin.js/skill@1.1.29
  - @zhin.js/tool@1.1.34

## 1.1.54

### Patch Changes

- 97d1aba: 补齐各平台的消息表情回应（发送、接收、取消），值与 Console 选择器一致：Slack 表情名与 Unicode 互转；官方 QQ 频道消息回应（订阅 GUILD_MESSAGE_REACTIONS）；Discord 接收回应与取消；Telegram 发送/接收（订阅 message_reaction）；飞书发送/接收/取消（im.message.reaction.created_v1 / deleted_v1）；KOOK 发送/取消；Satori 接收；NapCat（set_msg_emoji_like）与 Milky（send_group_message_reaction / group_message_reaction）群回应；OneBot11 接收 NapCat、Lagrange 格式的回应通知。QQ 系适配器共享 QQ 表情回应清单。

  能力画像声明了回应时，各会话类型能否回应按 `actions.reaction.scopes` 判断，不再因任一类型能回应就全部算能回应（以前活动反馈会在不能回应的会话里贴 ⏳）。新接入回应的适配器在活动反馈里改用平台认得的表情（Telegram、KOOK 用 👀，飞书用 🤔，QQ 系用表情 269），不能回应的会话照旧发状态文字。Telegram 机器人每条消息只能有一个回应，换回应时把被替换的那个报成取消，Console 计数与平台一致。Console 回应在适配器表示这条消息不能回应时报错，不再记一条平台上不存在的回应。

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

## 1.1.53

### Patch Changes

- Updated dependencies [5e5da1e]
  - @zhin.js/core@1.15.13
  - @zhin.js/host-http@1.8.15
  - @zhin.js/console-protocol@1.10.9
  - @zhin.js/page@1.3.8
  - @zhin.js/adapter@1.6.13
  - @zhin.js/agent-feature@1.1.28
  - @zhin.js/feature-kit@1.1.27
  - @zhin.js/permission@1.3.8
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
  - @zhin.js/console-protocol@1.10.8
  - @zhin.js/host-http@1.8.14
  - @zhin.js/core@1.15.12
  - @zhin.js/adapter@1.6.12
  - @zhin.js/client@1.5.13

## 1.1.51

### Patch Changes

- 1333036: Add reusable revealable `SecretInput` component in `@zhin.js/client` and adopt it across adapter account forms so users can inspect pasted tokens, secrets, and `${ENV_VAR}` references while keeping masked placeholders disabled; polish ICQQ `AccountFormDialog` protocol version presets (`Chip`) and QSign hint copy.
- 72d9b89: Migrate KOOK, LINE, Email, and WeChat MP console workbenches onto the unified soft-card `AdapterWorkbenchShell`, `AdapterAccountCard`, and `AdapterEmptyGuide` primitives while preserving all platform diagnostics, onboarding guides, drift sync, and account management dialogs.
- Updated dependencies [1333036]
- Updated dependencies [9dafeea]
- Updated dependencies [553e666]
  - @zhin.js/client@1.5.12
  - @zhin.js/adapter@1.6.11
  - @zhin.js/core@1.15.11
  - @zhin.js/host-http@1.8.13

## 1.1.50

### Patch Changes

- d419fa8: Allow blank secret fields during adapter `endpoint-replace` so saved credentials are preserved, fix `douyin-live` `endpoint-start` after `endpoint-add`, auto-start newly added `icqq`/`satori`/`milky` endpoints, and auto-restart running endpoints after `endpoint-replace` across these adapters.
- 5c4911e: Fix ICQQ QQNT quote ID resolution and three adapter/console audit gaps:

  - **ICQQ QQNT quote ID**: `resolveQuoteIdFromIcqqSource()` now generates the standard 28-char base64 group `message_id` (and standard DM `message_id`) from `group_id`/`user_id`/`seq`/`rand`/`time`, falls back to `seq`/`seq:rand` when fields are incomplete, and only uses 64-bit `msg_id` as a last resort so `getMsg()`/`deleteMsg()`/`getChatHistory(seq)` and inbound `message.id` matching work reliably under QQNT.
  - **Console voice playback**: `resolveMediaSrc()` in `@zhin.js/client` strips optional MIME parameters (such as `;codecs=opus` produced by browser `MediaRecorder`) before checking `SAFE_DATA_MIME`, while continuing to reject unsafe MIME types such as `image/svg+xml`.
  - **Non-WS adapter `transportState`**: Expose live `transportState` on Discord Interactions, Satori (WS & Webhook), WeChat MP, WeCom, LINE, Milky Webhook, OneBot 12 Webhook, and KOOK Webhook endpoints so they report online status accurately and participate in profile/avatar warming.
  - **Endpoint `contacts` counts**: Extend `ConsoleEndpointSummary.contacts` with `channels?: number` and add a non-blocking, 60s TTL-cached `warmContacts()` warmup on `EndpointRuntime` (triggered alongside `warmProfiles()`) so `endpoint.list` and `endpoint.info` include friend/group/channel counts without blocking on network I/O.

- Updated dependencies [ff77021]
- Updated dependencies [90f95fc]
- Updated dependencies [5c4911e]
  - @zhin.js/console-protocol@1.10.7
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

- Updated dependencies [4689513]
- Updated dependencies [ce9129f]
- Updated dependencies [60f7428]
- Updated dependencies [9dc8cae]
  - @zhin.js/core@1.15.8
  - @zhin.js/host-http@1.8.10
  - @zhin.js/console-protocol@1.10.6
  - @zhin.js/page@1.3.7
  - @zhin.js/adapter@1.6.8
  - @zhin.js/agent-feature@1.1.27
  - @zhin.js/feature-kit@1.1.26
  - @zhin.js/permission@1.3.7
  - @zhin.js/skill@1.1.27
  - @zhin.js/tool@1.1.32
  - @zhin.js/client@1.5.9

## 1.1.47

### Patch Changes

- 54d3614: ADR 0058 P5: token adapters declare `login: { mode: 'credential' }` and protocol-client adapters (NapCat, OneBot 11/12, Milky, Satori) declare `login: { mode: 'external' }`, so the Console explains how each account signs in instead of waiting for a QR code.
- 1b9ac0f: Trim verbose config schema descriptions and Console page copy across official plugins and shared runtime framework fields (`commandNamespace`, `disabledCommands`).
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
  - @zhin.js/tool@1.1.31
  - @zhin.js/page@1.3.6
  - @zhin.js/agent-feature@1.1.26
  - @zhin.js/feature-kit@1.1.25
  - @zhin.js/permission@1.3.6
  - @zhin.js/skill@1.1.26

## 1.1.46

### Patch Changes

- Updated dependencies [5c725e8]
  - @zhin.js/host-http@1.8.8

## 1.1.45

### Patch Changes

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
  - @zhin.js/agent-feature@1.1.25
  - @zhin.js/feature-kit@1.1.24
  - @zhin.js/permission@1.3.5
  - @zhin.js/skill@1.1.25
  - @zhin.js/tool@1.1.30

## 1.1.44

### Patch Changes

- Updated dependencies [dd6f283]
- Updated dependencies [a64bb2c]
- Updated dependencies [92fccbb]
  - @zhin.js/host-http@1.8.6
  - @zhin.js/core@1.15.5
  - @zhin.js/console-protocol@1.10.3
  - @zhin.js/page@1.3.4
  - @zhin.js/adapter@1.6.5
  - @zhin.js/agent-feature@1.1.24
  - @zhin.js/feature-kit@1.1.23
  - @zhin.js/permission@1.3.4
  - @zhin.js/skill@1.1.24
  - @zhin.js/tool@1.1.29
  - @zhin.js/client@1.5.6

## 1.1.43

### Patch Changes

- 37d9fdc: feat(adapters): upgrade 11 domestic and global IM adapters to the high-craft @zhin.js/console-ui Workbench Kit (WorkbenchHero, MasterDetailWorkbench, BotRailItem, PipelineFlow, QrStageCard, WorkbenchDrawer)
  - @zhin.js/client@1.5.5

## 1.1.42

### Patch Changes

- 48d337a: Support configuring and live-updating per-account `commandPrefix` across all adapters (with DB-persisted desired config taking precedence over YAML at runtime without restarting transports) and expose configurable upstream protocol `logLevel` with redacted `@zhin.js/logger` bridging across all 8 SDK-backed adapters (`icqq`, `kook`, `qq`, `lark`, `slack`, `discord`, `email`, `weixin-ilink`).
- e1008e7: Replace the generic 16-line adapter console stub with native custom TSX Bot management & onboarding workbenches (`pages/index/index.tsx`) for all 6 global IM & messaging adapters (`kook`, `discord`, `telegram`, `slack`, `line`, `email`), owning platform-native onboarding, OAuth2/Webhook URL previews, provider presets, and configuration flows directly inside each adapter.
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
  - @zhin.js/permission@1.3.3

## 1.1.39

### Patch Changes

- c311d24: **入站不再等上一条消息的 Agent 回合**：确认卡按钮、对追问的回答不会再卡到交互超时（#1250）。

  - 此前这些适配器在取下一条入站前，会等上一条消息派发结束。派发会持续整轮 Agent 回合；如果回合正在等用户点确认卡按钮或回答追问，下一条入站就取不到，直到交互超时：Telegram 轮询不再发 getUpdates，微信 iLink 不再长轮询，邮件跳过之后的收信检查，B 站、掘金评论轮询不再排下一轮，iPad 微信的投递迟迟不 ACK。Discord 交互回调要等回合结束才响应，会超过 3 秒的 ACK 时限；KOOK Webhook 也要等回合结束才响应。
  - `@zhin.js/adapter` 的事件端口新增 `events.admit(callback)` 和 `events.handoff(name, payload)` / `events.handoffMessage(input)`。`admit` 与 `run` 是同一个接收凭据，但只等回调本身，回调里交出去的派发仍挂在这个凭据上，close/stop 照样等它结束。`handoff` 在 Runtime 接下事件时 resolve，没接下时 reject，派发结果放在返回的 `dispatched` 上。`events.run` 和 `events.emitAccepted` 的语义不变。
  - `@zhin.js/core` 记下入站消息之后、路由派发之前通知适配器「已接下」（`EndpointEvent.accepted`）。在这之前失败（例如入站存储不可用），交接仍然算失败：Telegram 不推进 update offset，Webhook 回 503；微信 iLink 不推进同步游标；邮件不把 UID 记为已收，下次检查会重新取到。接下之后派发失败，只记日志（`*_dispatch_failed`），不会被平台重投。
  - 各适配器的去重和游标推进时机不变，只是从「派发结束」提前到「交给 Runtime」。顺序只保证到交给 Runtime 为止：之后的中间件、语音转写、媒体处理等步骤并发执行，同一会话里连发的两条消息在处理较慢时，可能后一条先进入 Agent 队列（与 OneBot、NapCat 等本来就并发接收的适配器一致）。
  - 接下之后的瞬时失败（例如模型服务 5xx）不再由平台重投重试，只记日志，并照常写入入站结果台账。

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
  - @zhin.js/permission@1.3.2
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
  - @zhin.js/permission@1.3.1
  - @zhin.js/core@1.15.0
  - @zhin.js/tool@1.1.26

## 1.1.37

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
  - @zhin.js/host-http@1.8.0
  - @zhin.js/permission@1.3.0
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
  - @zhin.js/permission@1.2.4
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
  - @zhin.js/permission@1.2.3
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
  - @zhin.js/permission@1.2.2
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
  - @zhin.js/permission@1.2.1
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

- c606d51: 各适配器按平台能力上报入站发送者的 `sender.platform`（ADR 0056 §1），并在能力画像 `scene.platformStanding` 中声明：OneBot11、NapCat、Milky、ICQQ 群消息上报群主 / 管理员 / 成员；QQ 官方频道上报频道主 / 超级管理员与身份组；Discord 服务器频道上报所有者 / 管理员 / 成员、身份组与 snake*case 权限位；Telegram 群消息按 `getChatMember` 上报 creator / administrator / member / 已离开，以及管理员的 `can*\*` 权限；KOOK 服务器频道上报服务器主 / 管理员角色、角色列表与权限位；飞书、钉钉群消息上报群主 / 管理员 / 成员；Sandbox 把模拟角色作为平台身份上报，不再授予框架主人角色。Satori、Slack、OneBot12、企业微信、LINE 的事件不带可靠的成员身份，不上报。README 补充「成员身份」说明。

  机器人自身身份（`management.inspectSelfStanding` + 能力画像 `scene.selfStanding`，供 `bot:*` permit）：ICQQ、OneBot11、NapCat、Milky 群（`get_group_member_info` self）；QQ 官方群（`getBotState`）与频道（机器人频道成员身份组）；Discord（`guild.members.me` 身份组与频道权限）；Telegram（`getChatMember` bot）；KOOK（`/v3/user/view` self 的服务器角色与权限位）；飞书（`chat.get` 群主与 `bot_manager_id_list`）。钉钉没有对应接口，不声明。群管理类 Agent 工具补上 `bot:admin` / `bot:owner` / `bot-permission:*`，需要发言者是群管的平台操作改用 `platform:admin` 等。

- 53932e5: 修复平台身份 permit 与操作目标不一致的问题（ADR 0056 §5）：`platform:*` / `platform-permission:*` / `bot:*` / `bot-permission:*` 按**当前会话**判定，但群管理工具此前接受模型传入的任意群 / 服务器 / 频道 ID，机器人同在 A、B 两群当管理员时，A 群管理员可让 Agent 在 B 群踢人。

  - 目标改为取自当前会话、去掉目标 ID 入参（模型传入的 ID 被忽略）：ICQQ（踢人、禁言、设管理员、头衔、公告、匿名；设精华校验消息属于本群）、Telegram（邀请链接、置顶 / 取消置顶、群描述、默认权限）、Discord（加 / 移除身份组、身份组列表、建子线程）、KOOK（黑名单、授予 / 撤销 / 创建 / 删除角色）、飞书（加成员、设 / 撤管理员、改群信息、解散群）、NapCat（群公告、删公告、头衔、群头像；精华消息校验属于本群）、OneBot11（头衔）、QQ 官方频道（身份组增删建与列表、子频道列表、成员详情；子频道详情只限本频道）。核心场景治理工具工厂（`createSceneManagementTools`）同样只作用于调用消息所在会话，没有会话时拒绝；Agent 侧同名工厂改用与核心一致的 `platform:<地位>` + `bot:<地位>`（此前误作 zhin 角色）。
  - 钉钉群管理接口使用旧版 `chatid`（无法由当前会话推出），`dingtalk_add_chat_members` / `dingtalk_update_chat` 改为要求 zhin `owner`（`update_chat` 此前没有任何门禁）；`dingtalk_create_chat` 改为要求 zhin `trusted`（`admin` / `owner` 亦满足），不再依赖钉钉从不上报的 `platform-permission:chat_owner`。
  - Slack 不上报发言者平台身份，频道工具改用 zhin 角色并只作用于当前频道：话题、用途、邀请、置顶 / 取消置顶要求 `admin`，归档 / 恢复归档要求 `owner`；`PERMITS.md` 同步修正。
  - Discord：加 / 移除身份组要求目标身份组低于发起者的最高身份组（服务器主豁免；托管身份组拒绝），低位 `manage_roles` 管理员不能借机器人给自己加更高身份组。平台权限统一为服务器级：机器人自身改读 `GuildMember.permissions`（不再用频道级 `permissionsFor`）；Interactions 模式的位域含频道覆盖，只上报不能被频道覆盖的权限（管理员上报全部），并用最近一次交互的 `app_permissions` 上报机器人自身身份（同一口径，10 分钟内有效）。
  - Telegram：`set_permissions` 改要求 `platform-permission:restrict_members`，`set_description` 改 `change_info`，`create_invite` 改 `invite_users`；发送者 `getChatMember` 并发合并为一次、失败负缓存 10 秒，收到 `chat_member` / `my_chat_member` 更新时以新状态覆盖缓存（默认 `allowedUpdates` 增加这两项）；restricted 成员的个人 `can_*` 不再作为平台权限上报（与普通成员一致，只有管理员上报权限）。
  - KOOK：服务器主与持有「管理员」位的成员（含机器人自身）展开为全部权限；并入「全体成员」（role_id 0）的基础权限。
  - 飞书：`chat.get` 失败或未返回 `owner_id` 时发送者 / 机器人地位为未知（不再报确定的 `member` 并缓存 60 秒），失败负缓存 10 秒。
  - QQ 官方：发送者平台身份只在频道子频道上报（群、单聊、频道私信不上报）。
  - `AdapterIndex.selfStanding`：共享查询使用独立的 10 秒期限，调用方的 `signal` 只中止自己的等待，不再取消他人共享的查询或把结果缓存为未知；查询期间被 `invalidateSelfStanding` 失效时不写回旧结果。
  - OneBot11 / NapCat / Milky：机器人自身身份不再永久记住首次 `get_login_info` 的账号（重连或换号后刷新；只为合并突发请求复用 5 秒，查询失败即丢弃）。
  - 删除遗留导出（生成永不匹配的 permit 或已不再注册）：`discordGroupPermitResolver` / `checkDiscordPlatformPermit` / `normalizeDiscordSenderForPermit`、`telegramGroupPermitResolver` / `checkTelegramPlatformPermit` / `normalizeTelegramChatMember`、`kookGroupPermitResolver` / `checkKookPlatformPermit` / `normalizeKookSenderForPermit` / `KookSenderInfo`、`larkGroupPermitResolver` / `checkLarkPlatformPermit` / `normalizeLarkSenderForPermit`、`slackGroupPermitResolver` / `checkSlackPlatformPermit` / `normalizeSlackSenderForPermit`、`dingtalkGroupPermitResolver` / `checkDingtalkPlatformPermit` / `normalizeDingtalkSenderForPermit`、`wecomGroupPermitResolver` / `checkWecomPlatformPermit` / `normalizeWecomSenderForPermit`、`qqGuildPermitResolver` / `checkQqPlatformPermit` / `normalizeQqGuildSenderForPermit`。permit 一律交给内置评估器（`@zhin.js/permission`），`platformPermit()` 仍保留；各适配器 `PERMITS.md` 按实际上报的字段重写。

- 89b63fa: 适配器工具的操作目标与角色层级收尾（ADR 0056 §5）：

  - KOOK：`kook_grant_role` / `kook_revoke_role` 要求目标角色严格低于发起者的最高角色（KOOK 角色 `position` 值越小优先级越高；服务器主豁免；「全体成员」与不存在的角色拒绝），低位 `manage_roles` 成员不能借机器人给自己授予更高角色；`kook_blacklist` 拉黑时要求目标成员低于发起者、不能拉黑服务器主；`kook_list_roles` 改为只读当前服务器（去掉 `guild_id`）。
  - 不带层级限定 owner 的工具不再接受任意群 / 频道 / 会话 ID，目标改为取自当前会话（模型传入的 ID 被忽略）：
    - ICQQ：`group_invite`、`group_member_info`、`group_sign`、`poke`、`group_files`、`list_muted`；
    - Discord：`discord_react`、`discord_send_embed`（当前频道 / 线程 / 私信）、`discord_forum_post`（在当前帖子所属的论坛发帖）；
    - NapCat：精华列表、群公告列表、群文件（根目录、下载链接、上传）、群消息历史、AI 语音与角色、群详情、禁言列表、群签到；`get_friend_msg_history` 只读当前私聊；`send_poke` 在当前会话；`send_forward_msg` 发往当前会话，引用已有消息的节点只能引用当前会话的消息；
    - Slack：`slack_add_reaction`、`slack_remove_reaction`、`slack_edit_message`；
    - Telegram：`telegram_list_admins`、`telegram_member_count`、`telegram_react`、`telegram_send_poll`、`telegram_send_sticker`；
    - LINE：`line_get_group_members`。
  - 本身就跨会话的工具改为要求全局层 `owner`（`owner@global`）：NapCat `forward_single_msg`（转发任意消息到任意好友 / 群）、`upload_group_file`（`file` 可为宿主本地路径）、钉钉 `dingtalk_send_work_notice`、企业微信 `wecom_send_text`（发给任意用户）。
  - 各适配器 `PERMITS.md` 同步（Slack `slack_unarchive`、钉钉跨群工具更正为 `owner@global`）。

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
  - @zhin.js/permission@1.2.0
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
  - @zhin.js/permission@1.1.15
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
  - @zhin.js/permission@1.1.14
  - @zhin.js/skill@1.1.15

## 1.1.23

### Patch Changes

- bc6ccb1: Deep audit bug fixes and 7 architectural improvements:
  - Sink Agent Turn ingress pipeline from `@zhin.js/cli` into `@zhin.js/agent/runtime` (`plugin-runtime/ingress/`) and decompose `ingress-route.ts` into modular pipeline stages.
  - Bind Session State Plane (`JsxButtonRegistry`, `InteractionRuntime`, `RuntimeInteractiveRouter`) to `PluginIncarnationRef` so active buttons and interactions survive unrelated-plugin HMR while expiring when the owning plugin reloads, and support per-conversation fallback numbering (`numberingScope: 'conversation'`).
  - Establish `conversation_events` as the canonical message SSOT and reference `conversation_event_id`, `conversation_key`, `platform_message_id`, and `message_key` in `agent_messages` (`AGENT_MESSAGE_QUERY_VERSION = 2`), threading `conversationSequence` across inbound and outbound delivery receipts.
  - Push down `DatabaseContextRepository` and `DatabaseScheduleJobStorage` full-session/full-table memory scans to indexed SQL queries.
  - Add kernel-level inbound `replyTo` and `mentioned` auto-promotion (`promoteInboundMessagePayload`) plus reusable `InboundDeduper` and `TtlLookupCache` primitives in `@zhin.js/adapter`.
  - Add `MiddlewareContext.dispatch` (`InboundDispatchSummary`) and `onAfterDispatch` hooks for `after-dispatch` middlewares, and support incremental rendering of in-place `envelope.payload` array mutations in `OutboundDeliveryRuntime`.
  - Unify `HistoryWindowTracker` and `AgentCompactionRuntime` token/message budgets (`resolveUnifiedHistoryAndCompactionBudget`).
  - Fix schema validation, database transaction connection cleanup and SQLite WAL mode, schedule timer wheel head-of-line blocking, security policy bash read paths and subagent guard propagation, group merge window permission carrier handoff, micro-compact namespaced tool matching, and WebSocket force-close / inbound segment mapping across adapters.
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
  - @zhin.js/permission@1.1.13
  - @zhin.js/skill@1.1.14

## 1.1.22

### Patch Changes

- b249e5e: ADR 0044 C4：事件映射迁出 core。新增 `@zhin.js/adapter-onebot-events`，承载 OneBot v11 / NapCat / icqq 的原始通知与请求 → 标准事件映射（`receiveOneBotLikeSideEvent`、`mapNoticeParts`、`mapRequestParts`、`resolveSideEventDedupeKey` 及 OneBot 映射表，icqq 差异用覆盖表表达）；KOOK、Slack 的映射迁入各自适配器；`@zhin.js/core` 只保留标准事件名、类型与 `buildNotice` / `buildRequest` / `buildSystem` / `senderFromId`，不再含任何平台名。core 不再导出上述映射函数与 `ONEBOT_/KOOK_/SLACK_NOTICE_PARTS_MAP`、`SideEventPlatform`、`OneBotLike*` 类型，适配器改从共享包导入。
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
  - @zhin.js/permission@1.1.12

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
  - @zhin.js/permission@1.1.11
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
  - @zhin.js/permission@1.1.10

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
  - @zhin.js/permission@1.1.9
  - @zhin.js/tool@1.1.10
  - @zhin.js/skill@1.1.10
  - @zhin.js/im-contract@1.1.7
  - @zhin.js/agent-feature@1.1.10
  - @zhin.js/feature-kit@1.1.9

## 1.1.15

### Patch Changes

- 7d68df6: 精简 Agent 内置固定提示词与消息说明，保留工具、审批和结构化回复能力。适配器 Skill 按会话场景拆分，群／频道管理仅向对应场景披露；提示段与模型消息段支持场景声明，沿用当前回合权限和 generation 投影。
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
  - @zhin.js/permission@1.1.8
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

- e40899f: Adapters now project group owners and admins onto the canonical `sender.roles` names `owner` / `admin` (Telegram creator/administrator, KOOK guild owner and admin-permission roles, Lark chat owner/managers, QQ official guild owner/admin identities). KOOK numeric role ids moved from `roles` to `permissions` (`role:<id>`). `@zhin.js/command` exports `canManageConversation` ("private chat or owner/admin/master"), now shared by the Bilibili and earthquake subscription commands; Roulette lets owners and admins toggle the mute penalty and cancel a game.
- 9e1d1a6: 飞书 / KOOK 查询群主与管理员时，缓存失效那一刻同一个群（服务器）的并发消息共用一次查询，不再各自调用一次接口。
- fbfefb7: Share segments accept `data.platform` (the song's music service: qq, netease, kugou, kuwo, migu). icqq maps it to the matching music app id when `config.appid` is absent and offers it to the Agent; adapters that cannot render share app metadata reject it like `audio` and `config`.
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
- Updated dependencies [a50fc8a]
- Updated dependencies [b58548a]
- Updated dependencies [e914a93]
- Updated dependencies [e914a93]
- Updated dependencies [064b06d]
  - @zhin.js/core@1.1.46
  - @zhin.js/feature-kit@1.1.6
  - @zhin.js/host-http@1.1.7
  - @zhin.js/permission@1.1.7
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
  - @zhin.js/permission@1.1.6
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
  - @zhin.js/permission@1.1.5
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

- 2cdb181: Upgrade kook-client to ^1.0.5 and qq-official-bot to ^1.3.1, which include the upstream lifecycle and upload fixes. Remove local SDK patches and validate the published SDK directly in regression fixtures.
- Updated dependencies [badcc1f]
  - @zhin.js/core@1.1.41
  - @zhin.js/feature-kit@1.1.3
  - @zhin.js/adapter@1.1.17
  - @zhin.js/agent-feature@1.1.4
  - @zhin.js/skill@1.1.4
  - @zhin.js/tool@1.1.4
  - @zhin.js/host-http@1.1.4
  - @zhin.js/permission@1.1.4

## 1.1.5

### Patch Changes

- b9b3953: Add an opt-in fixed-loopback JSON API fault proxy through the actual SDK Axios HTTPS agent. Preserve the canonical www.kookapp.cn identity and TLS validation, refuse other destinations and redirects, and keep media fetch uploads outside this proxy scope.
- b9b3953: canonical reply 映射原生 quote。图片经原生二进制 multipart 上传，图文混排用卡片保持顺序，修复仅显示 [image] 或丢失文本；上传失败不发文字替代，缺真实消息 ID 不确认成功，日志错误不携带原始平台响应。

  撤回使用完整会话路由调用真实频道/私聊删除接口，修复不存在 recallMsg 方法被 optional no-op 当作成功的问题；false 回执和缺失方法明确失败。

- b9b3953: Expose the actual KOOK SDK WebSocket receiver state to adapter health, including open, reconnecting and closed transitions, rather than leaving connected bots unobserved.
- b9b3953: 兼容 API 错误规范化后的黑名单预加载权限拒绝。仅在启动预加载的黑名单接口明确返回 403 时跳过该可选资源；其他鉴权、网络失败和运行期调用继续报错。
- b9b3953: Preserve inbound message identity and routing when kook-client user or channel cache enrichment getters throw. Missing cached display names and roles no longer discard incoming messages.

  Allow message transport startup when optional blacklist cache preloading is explicitly denied with HTTP 403. Explicit blacklist management requests and other startup failures still propagate.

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

- 43eda99: Unify Notice and Request payloads with their public types and runtime exports. Use camelCase fields, preserve native data under metadata, and bind canonical endpoint identity and request actions to the held generation. Remove legacy data aliases and from factories.

  Keep login and lifecycle signals as independent SystemEvent payloads on system.receive, without chat conversation fields or user interaction. Update built-in adapter projections and authoring guidance.

- Updated dependencies [43eda99]
- Updated dependencies [0de4836]
  - @zhin.js/core@1.1.39
  - @zhin.js/permission@1.1.3
  - @zhin.js/adapter@1.1.15

## 1.1.3

### Patch Changes

- Updated dependencies [5b5d270]
- Updated dependencies [36c2eb9]
  - @zhin.js/im-contract@1.1.2
  - @zhin.js/core@1.1.38
  - @zhin.js/adapter@1.1.15
  - @zhin.js/host-http@1.1.2
  - @zhin.js/agent-feature@1.1.2
  - @zhin.js/feature-kit@1.1.2
  - @zhin.js/permission@1.1.2
  - @zhin.js/skill@1.1.2
  - @zhin.js/tool@1.1.2

## 1.1.2

### Patch Changes

- a9e4a40: Derive Command user routes only from explicit `commands/**/*/index.ts(x)` entry paths instead of prepending the plugin owner. Child plugins can now publish top-level static or dynamic commands, while duplicate routes across owners fail during generation construction. Adapter endpoint commands move to explicit paths such as `commands/qq/endpoint/list/index.ts` and are invoked as `qq endpoint list`.
- 8740059: Standardize TypeScript capabilities on named module directories such as `commands/foo/index.ts`, `middlewares/audit/index.ts`, `handlers/message-receive/index.ts`, `pages/workroom/index.tsx`, and `mcps/filesystem/index.ts`. Only the fixed `index` entry is discovered; sibling files remain private helpers.

  Command route segments come from directories, while `[name]`, `[[name]]`, `[...name]`, and `[[...name]]` directories declare dynamic parameters. Plugin owners do not enter the route unless their config explicitly sets `commandNamespace`; Endpoint `commandPrefix` remains platform-owned and defaults to an empty string.

  Migrate the built-in adapters, plugins, examples, generators, migration tooling, hot reload classification, Agent authoring surfaces, documentation, and release artifacts to the explicit entry convention.

  Make Tool ownership and progressive disclosure explicit across all four supported locations: plugin-public `tools/`, Agent-private `agents/<name>/tools/`, Skill-private `skills/<name>/tools/`, and Agent-Skill-private `agents/<name>/skills/<name>/tools/`. Move adapter and group-suite operations that require domain instructions into their owning Skills so `load_skill` is the only path that unlocks their schemas.

  Remove the package-root `agent/` convention. Public capabilities now use named package-root directories, schedules use `schedules/<name>/index.ts` or `plugin.ts` injection, MCP connections use `mcps/<name>/index.ts`, Prompt Sections use `prompt-sections/<name>/index.ts`, Agent definitions use `agents/<name>/`, and permission vocabulary is published as `PERMITS.md`.

- 25a845a: Unify Skills on `skills/<name>/SKILL.md`, support Agent-private Skills and nested Skill-private Tools, publish and mount existing plugin Skills, add governed Skill metadata and Turn access filtering, unlock only already-admitted same-owner Tools, and make `on-risk` and `once` approval behavior precise.
- ddbb92e: Isolate adapter Skills under platform-specific Agents and automatically select the matching platform Agent for IM ingress, preventing unrelated adapter Skills from entering another platform's prompt surface.
- 4380cf9: Colocate adapter command definitions and Agent Skill handlers with their owning capabilities, and provide a shared validated platform permission constructor.
- 639e076: Require the canonical KOOK endpoint array and stop reading endpoint identity, credentials, webhook verification, encryption, or path values from `process.env`. Configure accounts under `plugins.kook.endpoints`, for example `[{ id: "main", token: "${KOOK_TOKEN}", connection: "websocket" }]`; each entry uses `id` as its identity and may override the plugin-level connection settings. The public config type is now `KookEndpointConfig`.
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
- Updated dependencies [4380cf9]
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
  - @zhin.js/permission@1.1.1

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
  - @zhin.js/permission@1.1.0

## 9.0.1

### Patch Changes

- Updated dependencies [f7ee28d]
  - @zhin.js/adapter@1.2.2
  - @zhin.js/core@1.5.16
  - zhin.js@7.0.1
  - @zhin.js/agent@1.2.1

## 9.0.0

### Patch Changes

- Updated dependencies [12325e1]
- Updated dependencies [d19e976]
  - @zhin.js/agent@1.2.0
  - zhin.js@7.0.0

## 8.0.8

### Patch Changes

- Updated dependencies [a728a20]
  - @zhin.js/host-http@1.0.17
  - @zhin.js/agent@1.1.22
  - zhin.js@6.0.15

## 8.0.7

### Patch Changes

- Updated dependencies [337fd05]
  - @zhin.js/agent@1.1.21
  - zhin.js@6.0.15

## 8.0.6

### Patch Changes

- Updated dependencies [fcbff21]
  - @zhin.js/host-http@1.0.16
  - zhin.js@6.0.15

## 8.0.5

### Patch Changes

- Updated dependencies [882a08a]
  - @zhin.js/agent@1.1.20
  - zhin.js@6.0.15
  - @zhin.js/core@1.5.15

## 8.0.4

### Patch Changes

- Updated dependencies [d85eddd]
  - @zhin.js/agent@1.1.19
  - @zhin.js/host-http@1.0.15
  - @zhin.js/core@1.5.15
  - zhin.js@6.0.15

## 8.0.3

### Patch Changes

- Updated dependencies [a5ee497]
- Updated dependencies [a5ee497]
- Updated dependencies [ba7e17a]
- Updated dependencies [7108d0b]
  - @zhin.js/agent@1.1.18
  - @zhin.js/host-http@1.0.14
  - @zhin.js/core@1.5.15
  - zhin.js@6.0.15

## 8.0.2

### Patch Changes

- Updated dependencies [736fa04]
  - @zhin.js/agent@1.1.17
  - zhin.js@6.0.14

## 8.0.1

### Patch Changes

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
  - @zhin.js/core@1.5.14
  - @zhin.js/host-http@1.0.13
  - @zhin.js/command@1.0.16
  - @zhin.js/logger@1.0.77
  - zhin.js@6.0.14
  - @zhin.js/feature-kit@1.0.13
  - @zhin.js/permission@1.0.4

## 8.0.0

### Patch Changes

- f2c532f: Expose exact per-Endpoint message operations through one validated Adapter capability model, route Core control calls through declared active capabilities, and connect existing recall, edit, reaction, and typing implementations across platform adapters.
- Updated dependencies [b10d058]
- Updated dependencies [f2c532f]
- Updated dependencies [3dbf990]
  - @zhin.js/host-http@1.0.12
  - @zhin.js/adapter@1.2.0
  - @zhin.js/core@1.5.13
  - @zhin.js/agent@1.1.15
  - zhin.js@6.0.13

## 7.0.14

### Patch Changes

- 974772e: Replace the user-facing `Prompt` vocabulary with the `UserInteraction` authoring surface for input, confirmation, and selection. Commands and handlers now expose `interaction`; IM Runtime exposes `createInteraction`; schema-driven endpoint collection is named `SchemaInteraction`. The old prompt-named interaction types and properties are removed rather than aliased. User interactions render through one canonical Markdown and keyboard/list presentation module shared by commands and Agent `ask_user` turns.

  Extract the transport-neutral interaction contract into `@zhin.js/interaction`. A discriminated `ask()` API supports text, number, confirmation, single-select, multi-select, and typed lists with structured `title`, `description`, and `tip` content. Typed `sequence()` interactions return one result object keyed by step id, render progress, and retry invalid replies without leaking invalid values to callers.

  Preserve AI Markdown and card command actions through outbound publishing. QQ delivers Markdown with native command buttons; KOOK, Discord, Telegram, DingTalk, and Lark/Feishu now declare and encode their native Markdown dialects while retaining each adapter's interaction policy. Correct QQ callback button action encoding and button style mapping.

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
  - @zhin.js/permission@1.0.3

## 7.0.13

### Patch Changes

- @zhin.js/core@1.5.11
- @zhin.js/agent@1.1.13
- zhin.js@6.0.11

## 7.0.12

### Patch Changes

- 3556601: Declare Stable Feature packages referenced by `zhin.features` as optional `peerDependencies` on official plugins/adapters (`@zhin.js/runtime` ≥1.0.12 requires features to be declared in deps/peers). Keeps authoring via `zhin.js` facades without installing Feature implementation packages into `dependencies`, and removes the need for consumer postinstall peer-patch scripts. `zhin new` scaffolds the same peer shape.
  - @zhin.js/agent@1.1.12
  - @zhin.js/core@1.5.10
  - zhin.js@6.0.10

## 7.0.11

### Patch Changes

- eb84b77: fix: 更新文档,建立正确的依赖关系
- Updated dependencies [d3920e9]
  - @zhin.js/core@1.5.10
  - zhin.js@6.0.10
  - @zhin.js/adapter@1.1.10
  - @zhin.js/agent@1.1.11

## 7.0.10

### Patch Changes

- Updated dependencies [e4757a8]
- Updated dependencies [c3c0ebf]
  - @zhin.js/command@1.0.13
  - @zhin.js/host-http@1.0.10
  - @zhin.js/agent@1.1.10
  - @zhin.js/core@1.5.9
  - @zhin.js/adapter@1.1.9
  - zhin.js@6.0.9

## 7.0.9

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
  - @zhin.js/permission@1.0.2

## 7.0.8

### Patch Changes

- Updated dependencies [36cb1ca]
  - @zhin.js/core@1.5.7
  - @zhin.js/agent@1.1.8
  - zhin.js@6.0.7

## 7.0.7

### Patch Changes

- Updated dependencies [7945544]
  - @zhin.js/command@1.0.11
  - @zhin.js/agent@1.1.7
  - @zhin.js/adapter@1.1.7
  - @zhin.js/core@1.5.6
  - zhin.js@6.0.6

## 7.0.6

### Patch Changes

- Updated dependencies [2d0a622]
  - @zhin.js/command@1.0.10
  - @zhin.js/adapter@1.1.7
  - @zhin.js/core@1.5.5
  - @zhin.js/agent@1.1.6
  - zhin.js@6.0.5

## 7.0.5

### Patch Changes

- 51015d6: refactor(adapters): migrate platform-permit to PermissionSubject

  All adapter platform-permit checkers now accept PermissionSubject
  (duck-typed from Message/CommandSession) instead of Message directly.
  registerPlatformPermitChecker is replaced by host.registerPlatform in
  the adapter plugin setup. activity-feedback service updated for new
  PermissionHost integration.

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
  - @zhin.js/permission@1.0.1
  - @zhin.js/im-contract@1.0.3
  - @zhin.js/adapter@1.1.7
  - @zhin.js/plugin-runtime@1.1.5
  - @zhin.js/command@1.0.9
  - @zhin.js/core@1.5.4
  - zhin.js@6.0.4

## 7.0.4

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

## 7.0.3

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

## 7.0.2

### Patch Changes

- Updated dependencies [696ab1b]
  - @zhin.js/agent@1.1.2
  - zhin.js@6.0.1

## 7.0.1

### Patch Changes

- Updated dependencies [c8f4d45]
  - @zhin.js/plugin-runtime@1.1.2
  - @zhin.js/host-http@1.0.5
  - @zhin.js/adapter@1.1.4
  - @zhin.js/agent@1.1.1
  - @zhin.js/command@1.0.6
  - @zhin.js/core@1.5.1
  - zhin.js@6.0.1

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
  - @zhin.js/command@1.0.5
  - @zhin.js/adapter@1.1.3
  - @zhin.js/core@1.5.0
  - @zhin.js/agent@1.1.0
  - zhin.js@6.0.0

## 6.0.6

### Patch Changes

- d52f3c5: fix: QQ 适配器群聊误识别为私聊、game-kit 启动崩溃、全面补齐 recallMessage

  - fix(cli): `resolveChannelType` 增加 `metadata.channelKind` 检查，修复 QQ/Discord/KOOK 群聊消息被误分类为私聊
  - fix(game-kit): `createHostGameDb` 改用延迟代理模型，避免数据库启动前解析模型导致崩溃
  - feat(qq): 实现 `recallMessage`，解析复合 messageId 路由到对应 SDK 撤回方法；`normalizeQqMessage` 增加 `message_type` 缺失时的回退检测
  - feat(slack): 实现 `recallMessage`，利用已有 compound ref 和 `chat.delete` API
  - feat(onebot11): 两个 endpoint 类实现 `recallMessage`（`delete_msg`）
  - feat(onebot12): 两个 endpoint 类实现 `recallMessage`（`delete_message`）
  - feat(napcat): 三个 endpoint 类实现 `recallMessage`（`delete_msg`）
  - feat(discord): 两个 endpoint 类实现 `recallMessage`；`send()` 改为返回 `channelId:snowflake` 复合 ID
  - feat(telegram): 实现 `recallMessage`（`deleteMessage`）；`send()` 改为返回 `chatId:messageId` 复合 ID
  - feat(kook): 两个 endpoint 类实现 `recallMessage`，利用 kook-client `recallMsg` API
  - feat(lark): 实现 `recallMessage`（`DELETE /im/v1/messages/{id}`）
  - feat(wecom): 实现 `recallMessage`（`POST /cgi-bin/message/recall`）

## 6.0.5

### Patch Changes

- Updated dependencies [d8bf702]
  - @zhin.js/host-http@1.0.4
  - @zhin.js/agent@1.0.10
  - @zhin.js/core@1.4.3
  - zhin.js@5.0.3

## 6.0.4

### Patch Changes

- Updated dependencies [45b3256]
  - @zhin.js/core@1.4.3
  - @zhin.js/agent@1.0.9
  - zhin.js@5.0.3

## 6.0.3

### Patch Changes

- Updated dependencies [f346346]
  - @zhin.js/agent@1.0.8
  - @zhin.js/core@1.4.2
  - zhin.js@5.0.2

## 6.0.2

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

## 6.0.1

### Patch Changes

- 74b035c: endpoint 管理命令扩展至 18/20 适配器：kook / discord / github（private_key 支持内联文件路径）/ icqq（bindFlow 登记式 add + `icqq login` 引导）/ dingtalk / lark / line / satori / wechat-mp / wecom / weixin-ilink 接入 `endpoint list/add/remove`（字段对齐各自 schema，凭据写 `.env`）。email（smtp/imap 嵌套对象）与 sandbox（无凭据）暂不接。
- 09d4f25: Console 社交读取面（management 语义端口）多平台落地：napcat/onebot11/onebot12/milky（好友+群+群成员，OneBot 标准动作）；discord/kook/satori（guild+频道+成员，分页聚合，id 保精度留字符串）；slack（workspace 成员+public channels+conversations.members）；line（群/room 成员分页+profile 回退）；wechat-mp（followers openid）；weixin-ilink（context_token 对端推导）；lark（chats+members 全分页）。`EndpointFriend.user_id`/`EndpointGroup.group_id` 放宽为 `number | string`（雪花 id 不丢精度）。telegram/wecom/dingtalk/github/email/sandbox 注明平台无列表面暂不接。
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

## 6.0.0

### Patch Changes

- 7db69c1: 命令前缀改为适配器配置项：`MessageDispatcher` 不再硬编码 `/`，默认按消息所属适配器实例 config 的 `commandPrefix` 解析（默认 `''` 无前缀，任意文本按命令匹配），`endpoints[i].commandPrefix` 逐项覆盖；`ImRuntime({ commandPrefix })` 仍可设全局静态前缀。全部 20 个平台适配器 schema 新增 `commandPrefix` 属性。

  BREAKING（行为变化）：未配置时命令不再需要 `/` 前缀——原 `/zt` 写法不再命中，直接发 `zt` 即可；需要斜杠风格的适配器请在配置里显式设 `commandPrefix: '/'`。

- 713445c: 适配器配置格式定稿（不兼容旧格式）：`plugins.<adapter>` 顶层仅共享字段 + `commandPrefix`，`endpoints[i]` 携带 endpoint 级字段（`name` + 凭据，各 schema 已类型化），`endpoints` 为必填（icqq 另需顶层 `master`）；icqq 新增 `trusted` 列表（顶层/逐项均可）。scaffold-wizard 全部字段式与自定义 configure() 产出改为新格式，examples（full-bot / qq-games-bot）与 20 个适配器 README 同步迁移。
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

## 5.0.3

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

- 447f3e2: 迁移缺口修复（legacy 功能对齐）：

  - html 段出站规范化：经 `@zhin.js/html-renderer` 渲染为 image 段（sandbox 豁免、无渲染器时降级文本），修复真实平台 `[object Object]`。
  - 群聊 @ 触发 AI：适配器入站标注 `metadata.mentioned`（icqq/qq/slack/onebot11/onebot12/napcat/milky/discord/telegram/kook/dingtalk/satori），`matchAiTrigger` 补齐 ignorePrefixes/respondToAt/respondToPrivate/keywords（默认值与 legacy 对齐）。
  - im_transcripts 全量流水恢复写入（chat_history 工具可用）；群聊旁听上下文回迁。
  - `ai.trigger.timeout/thinkingMessage/errorTemplate` 生效；masters/trusted 角色解析对齐 legacy。
  - `Message.sender` 统一为用户 ID（onebot11/12、napcat、milky 原误传显示名）；quote_id 经 metadata 接入 AI 引用上下文。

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

## 5.0.2

### Patch Changes

- 872c583: Slack 适配器 Phase 1/2：mrkdwn 出站、长消息切分、斜杠/按钮 ephemeral 反馈、入站 mrkdwn→Markdown、editMessage 对齐 core。

  Logger 表格日志与 string-width 列宽；Agent AI Handler 框线表格与 introspection/MCP 导出；Core side-event 归一化；Schedule 时区规划；多适配器 side-event 与 API surface 更新。

- 872c583: fix: 代码格式优化
- Updated dependencies [872c583]
- Updated dependencies [872c583]
  - @zhin.js/agent@1.0.3
  - @zhin.js/client@2.0.5
  - @zhin.js/contract@1.0.3
  - @zhin.js/host-api@2.0.5
  - @zhin.js/host-router@2.0.3
  - @zhin.js/logger@1.0.74
  - zhin.js@4.1.2

## 5.0.1

### Patch Changes

- 5cc9c03: fix: ai 优化
- b9b3881: fix: 增加游戏引擎以及部分游戏
- Updated dependencies [5cc9c03]
- Updated dependencies [7700903]
  - @zhin.js/logger@1.0.73
  - @zhin.js/client@2.0.4
  - @zhin.js/contract@1.0.2
  - @zhin.js/host-api@2.0.4
  - @zhin.js/host-router@2.0.2
  - zhin.js@4.1.1

## 5.0.0

### Patch Changes

- c4575c9: fix: 输入输出优化,文档优化
- Updated dependencies [c4575c9]
- Updated dependencies [c4575c9]
  - @zhin.js/host-router@2.0.1
  - @zhin.js/host-api@2.0.3
  - zhin.js@4.1.0
  - @zhin.js/logger@1.0.72

## 4.0.2

### Patch Changes

- Updated dependencies [384ea11]
  - @zhin.js/host-api@2.0.2
  - zhin.js@4.0.1

## 4.0.1

### Patch Changes

- Updated dependencies [93e58d9]
- Updated dependencies [ae5239c]
  - @zhin.js/host-api@2.0.1
  - zhin.js@4.0.1
  - @zhin.js/host-router@2.0.0

## 4.0.0

### Patch Changes

- zhin.js@3.0.0
- @zhin.js/host-api@2.0.0
- @zhin.js/host-router@2.0.0

## 3.0.1

### Patch Changes

- d8def69: fix: 性能优化
- 2ef4896: fix: 更新概念 Bot=>Endpoint,已适配后续更多的业务场景;统一角色权限
- Updated dependencies [d8def69]
- Updated dependencies [2ef4896]
  - @zhin.js/host-router@1.0.1
  - @zhin.js/host-api@1.0.1
  - zhin.js@2.0.1
  - @zhin.js/logger@0.1.71
  - @zhin.js/client@2.0.3

## 3.0.0

### Patch Changes

- e62c23a: fix: update pnpm-lock.yaml and vitest configurations- Added new dependencies for the full-bot example, including multiple Zhin.js adapters and TypeScript.- Updated the test-bot example to include '@puniyu/system-info' and other necessary packages.- Modified vitest configuration to include additional module directories for better dependency resolution.- Enhanced documentation for the KOOK adapter, including new features like typing indicators and system notifications.- Removed unused test assets and scripts from the test-bot example to streamline the project.
- Updated dependencies [65f4b0a]
  - @zhin.js/host-api@1.0.0
  - zhin.js@2.0.0
  - @zhin.js/host-router@1.0.0

## 2.0.11

### Patch Changes

- Updated dependencies [d8547d2]
  - zhin.js@1.0.92
  - @zhin.js/host-router@0.0.3

## 2.0.10

### Patch Changes

- Updated dependencies [3735e96]
- Updated dependencies [238de62]
  - @zhin.js/host-api@0.0.4
  - zhin.js@1.0.91
  - @zhin.js/host-router@0.0.3

## 2.0.9

### Patch Changes

- c8f8207: fix: 修复内存泄露问题
- Updated dependencies [c8f8207]
  - @zhin.js/logger@0.1.70
  - @zhin.js/client@2.0.2
  - @zhin.js/contract@1.0.1
  - @zhin.js/host-api@0.0.3
  - @zhin.js/host-router@0.0.3
  - zhin.js@1.0.90

## 2.0.8

### Patch Changes

- c78d2cd: fix: cli 更新,文档更新
- Updated dependencies [c78d2cd]
  - @zhin.js/client@2.0.1
  - @zhin.js/host-router@0.0.2
  - zhin.js@1.0.89
  - @zhin.js/host-api@0.0.2

## 2.0.7

### Patch Changes

- Updated dependencies [ccb6e24]
  - zhin.js@1.0.88

## 2.0.6

### Patch Changes

- 90d9efd: fix: 处理包名
- Updated dependencies [90d9efd]
  - @zhin.js/logger@0.1.69
  - zhin.js@1.0.87
  - @zhin.js/host-api@0.0.1
  - @zhin.js/host-router@0.0.1

## 2.0.5

### Patch Changes

- 7e14f8d: fix: 统一发个版,优化一些列安全问题
- Updated dependencies [7e14f8d]
  - @zhin.js/logger@0.1.68
  - @zhin.js/client@1.1.4
  - zhin.js@1.0.86
  - @zhin.js/console@3.0.5
  - @zhin.js/host-router@1.0.79

## 2.0.4

### Patch Changes

- zhin.js@1.0.85
- @zhin.js/logger@0.1.67
- @zhin.js/console@3.0.4
- @zhin.js/host-router@1.0.78

## 2.0.3

### Patch Changes

- f19d2e0: fix: remove multiple runtime support
- Updated dependencies [0db9fed]
- Updated dependencies [f19d2e0]
  - @zhin.js/console@3.0.3
  - zhin.js@1.0.84
  - @zhin.js/logger@0.1.66
  - @zhin.js/client@1.1.3
  - @zhin.js/host-router@1.0.77

## 2.0.2

### Patch Changes

- 775427e: fix: edge 支持
- Updated dependencies [775427e]
  - @zhin.js/console@3.0.2
  - @zhin.js/host-router@1.0.76
  - @zhin.js/client@1.1.2
  - zhin.js@1.0.83
  - @zhin.js/logger@0.1.65

## 2.0.1

### Patch Changes

- 32049f5: fix: init publish
- Updated dependencies [32049f5]
  - @zhin.js/console@3.0.1
  - @zhin.js/host-router@1.0.75
  - @zhin.js/logger@0.1.64
  - @zhin.js/client@1.1.1
  - zhin.js@1.0.82

## 2.0.0

### Patch Changes

- Updated dependencies
  - @zhin.js/client@1.1.0
  - @zhin.js/console@3.0.0

## 1.0.84

### Patch Changes

- Updated dependencies [8086ccb]
  - zhin.js@1.0.81
  - @zhin.js/logger@0.1.63
  - @zhin.js/console@2.0.24
  - @zhin.js/host-router@1.0.74

## 1.0.83

### Patch Changes

- zhin.js@1.0.80
- @zhin.js/logger@0.1.62
- @zhin.js/console@2.0.23
- @zhin.js/host-router@1.0.73

## 1.0.82

### Patch Changes

- zhin.js@1.0.79
- @zhin.js/logger@0.1.61
- @zhin.js/console@2.0.22
- @zhin.js/host-router@1.0.72

## 1.0.81

### Patch Changes

- Updated dependencies [88caeb2]
  - @zhin.js/console@2.0.21
  - zhin.js@1.0.78
  - @zhin.js/logger@0.1.60
  - @zhin.js/host-router@1.0.71

## 1.0.80

### Patch Changes

- zhin.js@1.0.77
- @zhin.js/logger@0.1.59
- @zhin.js/console@2.0.20
- @zhin.js/host-router@1.0.70

## 1.0.79

### Patch Changes

- Updated dependencies [cb9fbf1]
  - zhin.js@1.0.76
  - @zhin.js/logger@0.1.58
  - @zhin.js/console@2.0.19
  - @zhin.js/host-router@1.0.69

## 1.0.78

### Patch Changes

- zhin.js@1.0.75
- @zhin.js/logger@0.1.57
- @zhin.js/console@2.0.18
- @zhin.js/host-router@1.0.68

## 1.0.77

### Patch Changes

- Updated dependencies [c9dec38]
  - zhin.js@1.0.74
  - @zhin.js/logger@0.1.56
  - @zhin.js/console@2.0.17
  - @zhin.js/host-router@1.0.67

## 1.0.76

### Patch Changes

- f1e9a76: fix: 提高 skill 质量
  - zhin.js@1.0.73
  - @zhin.js/logger@0.1.55
  - @zhin.js/console@2.0.16
  - @zhin.js/host-router@1.0.66

## 1.0.75

### Patch Changes

- Updated dependencies [21efca3]
  - @zhin.js/console@2.0.15

## 1.0.74

### Patch Changes

- abc75a4: fix: 优化,客户端构建优化
- Updated dependencies [abc75a4]
  - @zhin.js/console@2.0.14

## 1.0.73

### Patch Changes

- e28fd7c: fix: 重新发版
- Updated dependencies [e28fd7c]
  - @zhin.js/logger@0.1.54
  - @zhin.js/client@1.0.18
  - zhin.js@1.0.72
  - @zhin.js/console@2.0.13
  - @zhin.js/host-router@1.0.65

## 1.0.72

### Patch Changes

- Updated dependencies [60b1a4d]
  - @zhin.js/console@2.0.12

## 1.0.71

### Patch Changes

- 4304825: fix: 重新发版
- Updated dependencies [4304825]
  - @zhin.js/logger@0.1.53
  - @zhin.js/client@1.0.17
  - zhin.js@1.0.71
  - @zhin.js/console@2.0.11
  - @zhin.js/host-router@1.0.64

## 1.0.70

### Patch Changes

- zhin.js@1.0.68
- @zhin.js/logger@0.1.52
- @zhin.js/console@2.0.10
- @zhin.js/host-router@1.0.63

## 1.0.69

### Patch Changes

- Updated dependencies [0eba6d6]
  - @zhin.js/host-router@1.0.62
  - zhin.js@1.0.67
  - @zhin.js/logger@0.1.51
  - @zhin.js/console@2.0.9

## 1.0.68

### Patch Changes

- zhin.js@1.0.66
- @zhin.js/logger@0.1.50
- @zhin.js/console@2.0.8
- @zhin.js/host-router@1.0.61

## 1.0.67

### Patch Changes

- zhin.js@1.0.65
- @zhin.js/logger@0.1.49
- @zhin.js/console@2.0.7
- @zhin.js/host-router@1.0.60

## 1.0.66

### Patch Changes

- 9577eba: fix: tool 收集 bug,升级 ts 到 6.0.2
- Updated dependencies [9577eba]
  - @zhin.js/logger@0.1.48
  - @zhin.js/client@1.0.16
  - zhin.js@1.0.64
  - @zhin.js/console@2.0.6
  - @zhin.js/host-router@1.0.59

## 1.0.65

### Patch Changes

- ba30934: fix: web 优化
- Updated dependencies [ba30934]
  - @zhin.js/console@2.0.5
  - @zhin.js/host-router@1.0.58
  - zhin.js@1.0.63
  - @zhin.js/logger@0.1.47

## 1.0.64

### Patch Changes

- zhin.js@1.0.62
- @zhin.js/logger@0.1.46

## 1.0.63

### Patch Changes

- zhin.js@1.0.61
- @zhin.js/logger@0.1.45

## 1.0.62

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
  - @zhin.js/logger@0.1.44

## 1.0.61

### Patch Changes

- c212bf7: fix: 适配器优化
- Updated dependencies [c212bf7]
  - @zhin.js/logger@0.1.43
  - zhin.js@1.0.59

## 1.0.60

### Patch Changes

- zhin.js@1.0.58
- @zhin.js/logger@0.1.42

## 1.0.59

### Patch Changes

- zhin.js@1.0.57
- @zhin.js/logger@0.1.41

## 1.0.58

### Patch Changes

- zhin.js@1.0.56
- @zhin.js/logger@0.1.40

## 1.0.57

### Patch Changes

- zhin.js@1.0.55
- @zhin.js/logger@0.1.39

## 1.0.56

### Patch Changes

- 16c8f92: fix: 统一发一次版
- Updated dependencies [16c8f92]
  - @zhin.js/logger@0.1.38
  - zhin.js@1.0.54

## 1.0.55

### Patch Changes

- zhin.js@1.0.53
- @zhin.js/logger@0.1.37

## 1.0.54

### Patch Changes

- a3511a0: 各包内 Agent 技能说明已固定为随包发布的 `skills/*/SKILL.md`（替代已移除的运行时 `declareSkill`）。本批为 registry / 分发侧对齐的 **patch** 版本递增。

## 1.0.53

### Patch Changes

- Updated dependencies [bb6bfa8]
- Updated dependencies [bb6bfa8]
  - zhin.js@1.0.52
  - @zhin.js/logger@0.1.36

## 1.0.52

### Patch Changes

- zhin.js@1.0.51
- @zhin.js/logger@0.1.35

## 1.0.51

### Patch Changes

- zhin.js@1.0.50
- @zhin.js/logger@0.1.34

## 1.0.50

### Patch Changes

- zhin.js@1.0.49
- @zhin.js/logger@0.1.33

## 1.0.49

### Patch Changes

- zhin.js@1.0.48
- @zhin.js/logger@0.1.32

## 1.0.48

### Patch Changes

- Updated dependencies [de3e352]
  - zhin.js@1.0.47
  - @zhin.js/logger@0.1.31

## 1.0.47

### Patch Changes

- Updated dependencies [7394603]
  - zhin.js@1.0.46
  - @zhin.js/logger@0.1.30

## 1.0.46

### Patch Changes

- zhin.js@1.0.45
- @zhin.js/logger@0.1.29

## 1.0.45

### Patch Changes

- zhin.js@1.0.44
- @zhin.js/logger@0.1.28

## 1.0.44

### Patch Changes

- Updated dependencies [72ec4ba]
  - zhin.js@1.0.43
  - @zhin.js/logger@0.1.27

## 1.0.43

### Patch Changes

- zhin.js@1.0.42
- @zhin.js/logger@0.1.26

## 1.0.42

### Patch Changes

- zhin.js@1.0.41
- @zhin.js/logger@0.1.25

## 1.0.41

### Patch Changes

- Updated dependencies [7ef9057]
  - zhin.js@1.0.40
  - @zhin.js/logger@0.1.24

## 1.0.40

### Patch Changes

- zhin.js@1.0.39
- @zhin.js/logger@0.1.23

## 1.0.39

### Patch Changes

- ab5c54a: fix: ai 架构优化
- Updated dependencies [ab5c54a]
  - zhin.js@1.0.38
  - @zhin.js/logger@0.1.22

## 1.0.38

### Patch Changes

- e23e732: fix: 增强平台 AI 能力

## 1.0.37

### Patch Changes

- zhin.js@1.0.37
- @zhin.js/logger@0.1.21

## 1.0.36

### Patch Changes

- zhin.js@1.0.36
- @zhin.js/logger@0.1.20

## 1.0.35

### Patch Changes

- zhin.js@1.0.35
- @zhin.js/logger@0.1.19

## 1.0.34

### Patch Changes

- zhin.js@1.0.34
- @zhin.js/logger@0.1.18

## 1.0.33

### Patch Changes

- zhin.js@1.0.33
- @zhin.js/logger@0.1.17

## 1.0.32

### Patch Changes

- zhin.js@1.0.32
- @zhin.js/logger@0.1.16

## 1.0.31

### Patch Changes

- zhin.js@1.0.31
- @zhin.js/logger@0.1.15

## 1.0.30

### Patch Changes

- Updated dependencies [460a6c6]
  - zhin.js@1.0.30
  - @zhin.js/logger@0.1.14

## 1.0.29

### Patch Changes

- zhin.js@1.0.29
- @zhin.js/logger@0.1.13

## 1.0.28

### Patch Changes

- zhin.js@1.0.28
- @zhin.js/logger@0.1.12

## 1.0.27

### Patch Changes

- Updated dependencies [b27e633]
  - zhin.js@1.0.27
  - @zhin.js/logger@0.1.11

## 1.0.26

### Patch Changes

- 106d357: fix: ai
- Updated dependencies [106d357]
  - zhin.js@1.0.26
  - @zhin.js/logger@0.1.10

## 1.0.25

### Patch Changes

- 26d2942: fix: ai
- 6b02c41: fix: ai
- Updated dependencies [26d2942]
- Updated dependencies [6b02c41]
  - @zhin.js/logger@0.1.9
  - zhin.js@1.0.25

## 1.0.24

### Patch Changes

- zhin.js@1.0.24
- @zhin.js/logger@0.1.8

## 1.0.23

### Patch Changes

- 52ae08a: fix: 更新消息处理流程
- Updated dependencies [52ae08a]
  - zhin.js@1.0.23
  - @zhin.js/logger@0.1.7

## 1.0.22

### Patch Changes

- d75fb55: fix: chagne segment convert
- Updated dependencies [26aba27]
  - zhin.js@1.0.22
  - @zhin.js/logger@0.1.6

## 1.0.21

### Patch Changes

- zhin.js@1.0.21
- @zhin.js/logger@0.1.5

## 1.0.20

### Patch Changes

- a3b7673: fix: 调整依赖项
- 5141137: fix: 修复适配器读取配置 bug
- Updated dependencies [a3b7673]
- Updated dependencies [5141137]
  - @zhin.js/logger@0.1.4
  - zhin.js@1.0.20

## 1.0.19

### Patch Changes

- f9faa1d: fix: test release
- Updated dependencies [f9faa1d]
  - @zhin.js/logger@0.1.3
  - zhin.js@1.0.19

## 1.0.18

### Patch Changes

- d16a69c: fix: test trust publish
- Updated dependencies [d16a69c]
  - @zhin.js/logger@0.1.2
  - zhin.js@1.0.18

## 1.0.17

### Patch Changes

- zhin.js@1.0.17

## 1.0.16

### Patch Changes

- zhin.js@1.0.16

## 1.0.15

### Patch Changes

- f9e75ce: fix: 一致性调整,文档调整
- f9e75ce: fix: recall,文档统一,mcp,githubnotifiy
  - zhin.js@1.0.15

## 1.0.14

### Patch Changes

- 547028f: fix: 优化包结构,优化客户端支持
- Updated dependencies [547028f]
  - @zhin.js/types@1.0.5
  - zhin.js@1.0.14

## 1.0.13

### Patch Changes

- zhin.js@1.0.13

## 1.0.12

### Patch Changes

- zhin.js@1.0.12

## 1.0.11

### Patch Changes

- zhin.js@1.0.11

## 1.0.10

### Patch Changes

- Updated dependencies [c8c3996]
  - @zhin.js/types@1.0.4
  - zhin.js@1.0.10

## 1.0.9

### Patch Changes

- c490260: fix: 更新脚手架结构,优化包依赖
  - zhin.js@1.0.9

## 1.0.8

### Patch Changes

- 551c4d2: fix: 插件支持配置文件读取,优化 test 用例
- Updated dependencies [551c4d2]
  - @zhin.js/types@1.0.3
  - zhin.js@1.0.8

## 1.0.7

### Patch Changes

- zhin.js@1.0.7

## 1.0.6

### Patch Changes

- c2d9047: fix: 优化中间件逻辑
- b213bbc: fix: 更新 kook 报错
  - zhin.js@1.0.6

## 1.0.5

### Patch Changes

- zhin.js@1.0.5

## 1.0.4

### Patch Changes

- zhin.js@1.0.4

## 1.0.3

### Patch Changes

- 89bc676: fix: 类型反射优化
- Updated dependencies [89bc676]
  - @zhin.js/types@1.0.2
  - zhin.js@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [15fc934]
  - zhin.js@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [efdd58a]
  - @zhin.js/types@1.0.1
  - zhin.js@1.0.1
