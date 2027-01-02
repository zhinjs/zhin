# @zhin.js/core

## 1.16.10

### Patch Changes

- 01f939e: `zhin status` 把手动停用的适配器账号显示为「- 已停用」，不再显示成「✗ 离线」或（重启实例后）「✗ 等待启动」；汇总行注明停用个数，`--json` 的账号行带 `disabled: true`。实例的 `endpoint.list` / `endpoint.info` 增加 `desiredEnabled`，表示账号是否应当运行（`false` 为已手动停用）。
- Updated dependencies [01f939e]
  - @zhin.js/adapter@1.6.29

## 1.16.9

### Patch Changes

- Updated dependencies [5539398]
  - @zhin.js/adapter@1.6.28

## 1.16.8

### Patch Changes

- Updated dependencies [0261eba]
- Updated dependencies [ac435a0]
  - @zhin.js/database@1.2.17

## 1.16.7

### Patch Changes

- d759940: 修复特制邮件会让机器人卡死、崩溃或漏收的问题：升级 mailparser，并改用耗时随正文长度线性增长的方式把 HTML 正文转成文字，层级再深、内容再多的邮件也能正常收下。只有 HTML 正文的邮件，转出的文字格式略有变化：标题以 `#` 开头，链接写成「文字 (网址)」，图片写成「[图片：说明]」。只有 HTML 版本又带纯文本页脚的邮件，以前只能读到页脚，现在能读到正文。HTML 卡片转文字时遇到超长空白也不再变慢，含 `İ` 等特殊字母时不再错位。
- 9ebcb90: Fix ICQQ silent zombie `reconnecting` state when waiting on human login intervention or after relogin retries are exhausted, harden framework `EndpointRuntime` and `collectAttention` to surface `endpoint.offline` for `failed`/`expired` interactive login flows, add `zhin endpoint relogin|refresh <adapter> <endpointKey>` CLI commands, and guard `ReminderService.cancel()` against overwriting non-active reminders while showing 8-char short IDs in `numberedReminderList`.
- Updated dependencies [e76fd8d]
- Updated dependencies [bb8e1a0]
- Updated dependencies [b11da3e]
- Updated dependencies [b54f7ef]
  - @zhin.js/adapter@1.6.27
  - @zhin.js/command@1.5.20
  - @zhin.js/database@1.2.16

## 1.16.6

### Patch Changes

- 1c7f31d: 群里发「菜单」时按分类列出插件的中文名和能直接发送的词，不再是英文实例名：

  - `菜单 石头剪刀布`、`菜单 游戏`、`菜单 小游戏` 都能打开对应内容；重启、认领、绑定、拉黑、角色、功能开关、语言这类维护指令只在私聊的菜单里出现。
  - 60 秒 API（菜单里改叫「每日资讯」）、群管套件补上中文说法（查天气、微博热搜、今日发言等），原来的指令照常可用。
  - 指令定义新增可选的 `menu: 'private' | 'detail'`，只影响菜单展示；自定义菜单的页面模型里，插件多了 `label`、`category`、`phrases`、`commandTotal`。
  - 内容少时菜单图片不再留大片空白。
  - `翻译 hello world` 翻译整句，不再把第二个词当成目标语言；最后写语言代码（如 `en`、`ja`）时照旧指定译文语言。

- 4b31380: Fewer silent failures while writing a plugin:

  - An edit under `src/` takes effect even when the plugin has an older build in `lib/`, and `.tsx` capabilities reload when a module they import changes.
  - A command that throws is logged with its name, plugin and stack, and the person who sent it gets a reply with the error number.
  - Permission field names of commands, middlewares and tools are checked when they load; the error names the field to use.
  - `config` in commands, middlewares and message handlers is the effective configuration of the conversation. A plugin that is switched off for one conversation no longer runs its message handlers there.
  - `pages/` is loaded without listing the Console Feature, and convention directories or files that are not loaded are named in the log and by `zhin plugin check`.
  - Writing an id that contains a NUL character to a plugin table is reported once per column.
  - The in-memory database of `@zhin.js/testing` supports `transaction()`.
  - `@zhin.js/schedule` ships as one bundled file, which makes an installation smaller.

- 7f11750: feat(reminder): `提醒我十分钟后喝水` / `明天九点提醒我开会` / `remind me in 10 minutes to stretch` create a reminder in one sentence; a due reminder @-mentions its creator in groups and channels; the confirmation and the answer show time and text only, with the command that undoes it; `半小时后` and `两个小时后` are understood

  feat(reminder): the Reminders page has 「设置时区」 filled in with the browser's timezone, and the first reminder made there saves it. `timezone` in the configuration no longer defaults to a written `UTC`; without either, times are still read as UTC and the page and chat say so

  fix(core): yes/no questions accept 「好的」「行」「可以」 and 「不用」「不用了」; approvals still take only explicit words

  fix(telegram,kook): an @ of a person by id reaches them: Telegram links the user (a bare number notified nobody), KOOK no longer drops `mention` segments

  fix(lark): a display name in an @ can no longer add another `<at>` tag

- Updated dependencies [1c7f31d]
- Updated dependencies [4b31380]
  - @zhin.js/command@1.5.19
  - @zhin.js/kernel@1.8.8
  - @zhin.js/permission@1.3.18
  - @zhin.js/middleware@1.1.40
  - @zhin.js/handler@1.1.39
  - @zhin.js/adapter@1.6.26
  - @zhin.js/component@1.2.18

## 1.16.5

### Patch Changes

- b457d14: `ai.access` 覆盖所有聊天入口，并收紧各角色的默认权限。升级前请检查这段配置：

  - `whitelist` 按 `users` 或 `groups` 命中任一放行，`closed` 对所有人关闭（主人也不例外，用白名单时请把自己的 id 写进 `users`）。私聊、@、插话、直播间和群事件唤醒都遵守；被拒绝的私聊回复 `denyMessage`，群里不回复。`mode` 写错时按 `closed` 处理并在启动日志提示。
  - AI 读取项目配置文件需要全局主人的权限。
  - 修改机器人资料需要 zhin 聊天角色；没有角色的成员直接被拒绝，不再弹审批。

- f3d8023: 新增「拉黑某人」：主人或管理员在聊天里发 `拉黑 @某人`（`block`），机器人就不再处理对方的消息，命令、插件和 AI 都不触发；`取消拉黑`（`unblock`）恢复。可按会话、账号、适配器或全局拉黑，项目自己已有同名指令时以项目的为准，本功能可用 `chat-block` / `chat-unblock` 调用。Console 可通过 `chat-blocks.list|add|remove` 管理。
- 5d202a0: fix(database): several instances starting together on one empty PostgreSQL database no longer fail on tables another instance is creating, nor on a new SQLite file another process is creating; instances upgrading together no longer fail on added columns, repaired auto-increment columns or renamed plugin tables another instance has just migrated; MariaDB snapshot write conflicts (`ER_CHECKREAD`, on by default in 11.8) are retried like deadlocks, so they no longer fail a start either
- dca4baf: fix(games): on platforms without buttons every game card numbers its options from 1 and the printed numbers work (`fallback.numbering: 'own'`); a bystander's 「1」 no longer joins a dungeon party; 「不玩了」, 「退出」 and 「再来一局」 work without the command; a busy player is named with the game they are in instead of blaming the sender; wrong-length words during idiom chain and riddles are ordinary chat; game texts no longer show raw Markdown marks. Games outside this repository: keyboards from `buildChoiceKeyboard` / `buildGridKeyboard` print the numbers of their own map, so resolve typed numbers with `buildChoiceFallbackMap` + `resolveGameTextPayload`; end-of-game buttons are offered by their text only
- 02deb8d: 同一局游戏结束后重开、新卡片的编号变少时，旧卡片上的编号不再可能被当成对之前确认提问的回答；群里只发「@ 退出」（没有 @ 到人）不再退出游戏。
- Updated dependencies [f3d8023]
- Updated dependencies [5d202a0]
- Updated dependencies [f6ddaef]
- Updated dependencies [feccc90]
- Updated dependencies [64f3049]
  - @zhin.js/command@1.5.18
  - @zhin.js/database@1.2.15
  - @zhin.js/kernel@1.8.7
  - @zhin.js/adapter@1.6.25
  - @zhin.js/component@1.2.17
  - @zhin.js/handler@1.1.38
  - @zhin.js/middleware@1.1.39
  - @zhin.js/permission@1.3.17

## 1.16.4

### Patch Changes

- d6f6d7c: feat(ai): price every model request, split the spend by customer and refuse requests past `ai.budget` limits; the ledger lives in the project database, so several instances share one limit; scheduled jobs in a SQL database now keep the chat they were created in, so a due run also re-reads the creator's current role as documented
- 801ea11: fix(console): instance RPCs answer an exhausted SQLite busy retry with `503 database_busy` and `Retry-After`, like the management gateway, instead of the raw driver error

  Approving or rejecting a friend / group request also no longer reports a failure when the platform accepted it and only the inbox row could not be updated.

  A committed Console schema change is no longer reported as failed when only re-reading the tables fails afterwards.

- a596d27: 官方插件的回复不再按消息模板展开：回复里带的用户输入和外部接口文字按原文发出。

  - `definePlugin()` 新增 `messageTemplates`（默认 `true`）；写 `false` 后该插件发出的所有文字按原文发送。除 `group-suite` 外的官方插件都已关闭。
  - 命令报错、`UserFacingError` 文字、菜单提示、会话管理和功能设置命令的回复，以及定时任务中除 `template` 模式外的输出，都按原文发送；Agent 的 `thinkingMessage` 与 `errorTemplate` 也不再展开 `${…}`（`{error}` 照常替换）。
  - 出站中间件改写消息并加入组件时，已经展开过的文字不再被二次展开。
  - 新增 `literalText()`；`zhin new` 生成的插件默认带 `messageTemplates: false`。
  - 需要同时升级 `zhin.js` 和插件才会生效。仍使用模板的第三方插件，回复里引用的外部文字要用 `untrustedContent()` 单独分段，或关闭模板。

- Updated dependencies [d6f6d7c]
- Updated dependencies [a596d27]
  - @zhin.js/database@1.2.14
  - @zhin.js/kernel@1.8.6
  - @zhin.js/command@1.5.17
  - @zhin.js/component@1.2.16
  - @zhin.js/adapter@1.6.24
  - @zhin.js/handler@1.1.37
  - @zhin.js/middleware@1.1.38
  - @zhin.js/permission@1.3.16

## 1.16.3

### Patch Changes

- Updated dependencies [8a98271]
  - @zhin.js/logger@1.3.4
  - @zhin.js/database@1.2.13
  - @zhin.js/adapter@1.6.23
  - @zhin.js/kernel@1.8.5
  - @zhin.js/command@1.5.16
  - @zhin.js/component@1.2.15
  - @zhin.js/handler@1.1.36
  - @zhin.js/middleware@1.1.37
  - @zhin.js/permission@1.3.15

## 1.16.2

### Patch Changes

- 240a9df: Mask more secrets in logs: values that span several lines (objects and arrays printed by `util.inspect`, YAML block scalars), also when the gateway captures them line by line; `EncodingAESKey` / `encrypt_key`; and `--token SECRET`. Browsing the `SystemLog` table with `db:select` masks rows stored before masking existed, and filters or sorts on log text leave those rows out so they cannot be used to guess a secret. `@zhin.js/logger` adds `maskLogChunk()` for line-by-line input.
- Updated dependencies [de2fbeb]
- Updated dependencies [240a9df]
  - @zhin.js/command@1.5.15
  - @zhin.js/logger@1.3.3
  - @zhin.js/adapter@1.6.22
  - @zhin.js/database@1.2.12
  - @zhin.js/kernel@1.8.4
  - @zhin.js/component@1.2.14
  - @zhin.js/handler@1.1.35
  - @zhin.js/middleware@1.1.36
  - @zhin.js/permission@1.3.14

## 1.16.1

### Patch Changes

- Updated dependencies [17a7797]
  - @zhin.js/command@1.5.14
  - @zhin.js/adapter@1.6.21

## 1.16.0

### Minor Changes

- a0b9ba5: `@zhin.js/schedule-feature` is merged into `@zhin.js/core` and removed. `defineSchedule` and the rest of its exports now come from `@zhin.js/core/feature/schedule` (`zhin.js/schedule` is unchanged), and the schedule Feature provider is the named provider `schedule` of `@zhin.js/core`: reference it as `{ "package": "@zhin.js/core", "feature": "schedule" }` in `zhin.features`, or omit `features` and let a `schedules/` directory infer it. Convention inference, `zhin create`, `zhin plugin check` and `zhin doctor` / `zhin migrate` (retired-package list) follow the new reference.

  A plugin with a `schedules/` directory and no `zhin.features` list now needs `@zhin.js/core` as a dependency (or optional peer) instead of `@zhin.js/schedule-feature`; a plugin that still depends only on the removed package fails to load with a missing-dependency error, and `zhin doctor` names the fix. Root apps need nothing: they get the schedule provider through `zhin.js`.

### Patch Changes

- f7b2ca2: `@zhin.js/adapter-onebot-events` is merged into `@zhin.js/adapter` as the `@zhin.js/adapter/onebot` subpath. The exports are unchanged and no longer pull in `@zhin.js/core`: replace the import and drop the old dependency. `composeSideEventName`, `parseSideEventName`, `sideEventConversation` and `senderFromId` now live in `@zhin.js/adapter`; `@zhin.js/core` keeps re-exporting them. `zhin doctor` and `zhin migrate` list the old package and point at each import to rewrite.
- 45f7170: Messages with buttons a platform cannot show are no longer refused as a whole. KOOK sends disabled buttons as buttons without an event and splits rows wider than four. DingTalk without a card template (or without an inbound message yet) sends buttons as numbered text, and with a template writes disabled and extra buttons as text. Lark sends Markdown prompts together with their buttons and disables disabled buttons; rows wider than five are split. KOOK, Telegram, Lark and DingTalk write quick replies of an AI answer as numbered text. A number that labels an older keyboard no longer answers a confirmation or selection prompt; the prompt is asked again. Endpoints can narrow native buttons per conversation with `EndpointHooks.interactiveLimits`.
- 9cf4313: `@zhin.js/html-renderer` and `@zhin.js/tailwind` are merged into `@zhin.js/components` as the `/html` and `/tailwind` subpaths, with unchanged exports.

  **Action needed if you installed `@zhin.js/html-renderer`:** the native engine `@pixel.js/shotium` is now an optional peer of `@zhin.js/components`. Replace the old dependency with `pnpm add @zhin.js/components@latest @pixel.js/shotium` (earlier `@zhin.js/components` releases have no `/html`); without the engine, outbound HTML falls back to text. The instance logs a warning at startup when it still finds the old package, `zhin doctor` asks for the two new packages (`--fix` writes them), and `zhin doctor` / `zhin migrate` list both old packages with the imports to rewrite.

- 8246bb4: Console chat reads only the requested page of a conversation instead of its whole stored history, and the inbox tables get the indexes for it, so opening a chat no longer slows down as messages accumulate.
- 69de0ad: Add `database.historyRetentionDays`: when set, chat history (message events, inbox messages and reactions, Agent messages and summaries) older than that many days is deleted at startup and hourly. Not set by default, which keeps everything as before.
- 3fb6992: Rename `@zhin.js/im-contract` to `@zhin.js/im` (package regrouping: core packages carry one-word names). The exports and the `/interaction` subpath are unchanged; the old package is removed from the repository with no re-export shell. `zhin doctor` / `zhin migrate` list `@zhin.js/im-contract` as renamed and rewrite its imports (`docs/migrations/retired-packages.md`). Dependents only switch the dependency and their imports.
- d14eaf0: `<card>` accepts text, buttons and other message elements as children (`title` is shown above them), as the README and the getting-started guide describe; adapter-native card fields keep working on a `<card>` without children.
- d14eaf0: The Sandbox says why a message got no reply (no command prefix, unknown command, a failed handler) and points to the command menu. Enter sends a command that is typed in full, the emoji list is only fetched when the picker opens, and the standalone page no longer suggests the bootstrap token, which it never accepts.
- 14027f4: Clicking a quick reply of an AI answer on Slack or Discord now does what the button says: its text is handled as if the user had sent it to the bot. Before, such a click did nothing in a channel, and in a private chat the AI received an internal `[action: …]` text. A click never answers a pending confirmation, and approval commands (`approve`, `rule approve`) and the `bind`, `claim`, `role`, `feature` and `config set` / `config unset` commands have to be typed: a button that contains one does not run it. On Discord, a quick reply too long for a button is written as text instead of being cut. With an empty command prefix, a clicked quick reply now also matches commands.
- f8f7a0a: Replying with the number of a quick reply now does what the button says on platforms that show AI quick replies as a numbered list: its text is handled as if the user had sent it to the bot. Before, commands and the AI only saw the number itself. In a group, a bare number counts only from the person the reply answered; others mention the bot or quote its message. A number is given up once a later message lists the same number, and it never answers a pending confirmation or runs a command that has to be typed (approvals, `bind`, `claim`, `role`, `feature`, `config set`).
- cb23d26: Tic-tac-toe no longer checks the platform name to decide whether to draw the text board. The board is now the text fallback of its keyboard (new optional `fallback.text` on keyboard segments): it appears wherever buttons go out as text, and is left out wherever the buttons themselves show the board.
- Updated dependencies [f7b2ca2]
- Updated dependencies [4dd97a6]
- Updated dependencies [45f7170]
- Updated dependencies [9cf4313]
- Updated dependencies [69de0ad]
- Updated dependencies [3fb6992]
- Updated dependencies [d14eaf0]
- Updated dependencies [ece0786]
- Updated dependencies [2bd3c96]
- Updated dependencies [4c38c63]
  - @zhin.js/adapter@1.6.21
  - @zhin.js/database@1.2.11
  - @zhin.js/kernel@1.8.3
  - @zhin.js/command@1.5.13
  - @zhin.js/handler@1.1.34
  - @zhin.js/im@1.3.6
  - @zhin.js/jsx@1.1.22
  - @zhin.js/middleware@1.1.35
  - @zhin.js/component@1.2.13
  - @zhin.js/permission@1.3.13

## 1.15.21

### Patch Changes

- b2d50f9: Harden the built-in `locales/` Feature: a locale file with invalid JSON, or a second file for the same language (`zh_CN.json` next to `zh-CN.json`), is skipped and non-string values (numbers, arrays, `null`) are ignored, each with a warning, instead of failing the whole generation; `addLocale` may repeat a language or add to one `locales/` already provides (merged: later `addLocale` keys win, a `locales/` file keeps its own keys) and canonicalizes the tag (`zh_CN` → `zh-CN`); inbound Middleware and Component `context.t` now follow the operation's language; the FakePlugin fallback translator keeps the namespace prefix.
- Updated dependencies [685715d]
- Updated dependencies [5a0774b]
- Updated dependencies [02669c6]
- Updated dependencies [b2d50f9]
  - @zhin.js/kernel@1.8.2
  - @zhin.js/command@1.5.12
  - @zhin.js/handler@1.1.33
  - @zhin.js/adapter@1.6.20
  - @zhin.js/middleware@1.1.34
  - @zhin.js/component@1.2.12
  - @zhin.js/permission@1.3.12
  - @zhin.js/schedule-feature@1.1.31

## 1.15.20

### Patch Changes

- 9d62ed9: Implement zero-dependency isomorphic `next-intl`-style multi-language i18n across Node and Browser (ADR 0071):

  - Open BCP-47 `Locale` (`BuiltInLocale | (string & {})`) with deterministic fallback chains (`zh-HK → zh-TW → zh-CN → en`, `ja-JP → ja → zh-CN → en`, etc.)
  - Nested JSON namespaces, lightweight single-pass ICU `{var}` / `plural` / `select` formatting, and native `Intl` formatters (`createTranslator`, `createFormatter`, `formatMessage`)
  - React `IntlProvider`, `useTranslations` (static + lazy per-locale loaders), `useCurrentLocale`, and `useFormatter` in `@zhin.js/client`
  - Full zero-legacy migration of all server `createMessages` and browser `useLocale` call sites across the entire monorepo and removal of both legacy APIs

- 6c864a9: 统一单文件和约定目录的能力写法：两处用同一个函数。单文件 `plugin.ts` 里 `command('hello', fn, opts)`；挪到 `commands/hello/index.ts` 时去掉名字并默认导出 `export default command(fn, opts)`。`handler`、`middleware`、`component`、`schedule` 同理。

  - `plugin.ts` 同时 `export default definePlugin(...)` 时，顶层 `command('hello', ...)` 和带能力品牌的命名导出现在也会注册（以前会被静默忽略）；同一个定义在 `setup` 里再 `addCommand` 一次不会重复注册，同名不同定义会启动报错。
  - `command(fn, opts)`、`middleware(fn, opts)` 新增不带名字的形式；`defineCommand(execute, options)` 同步支持。
  - `command.withConfig<Config>()` 等与 `defineX.withConfig` 相同；`zhin.js/command`、`/handler`、`/middleware`、`/schedule` 子路径也导出短名。文档、示例和 `zhin new` / `zhin create` 模板统一改用短名，`defineX` / `addX` 留作底层 API。
  - `zhin.js/handler` 的 `defineHandler` 支持 `(event, handle)` 简写。
  - 入口的命名导出也能声明已挂载 Feature 的其他能力（如 `defineAgentTool`）。
  - 行为变更：`plugin.ts` 有 `export default definePlugin` 时，只为复用或测试而导出的能力定义会按导出名注册；请改为不导出或放到别的模块。

- Updated dependencies [e549854]
- Updated dependencies [2d968b3]
- Updated dependencies [9d62ed9]
- Updated dependencies [6c864a9]
  - @zhin.js/kernel@1.8.1
  - @zhin.js/adapter@1.6.19
  - @zhin.js/command@1.5.11
  - @zhin.js/permission@1.3.11
  - @zhin.js/schedule-feature@1.1.30
  - @zhin.js/component@1.2.11
  - @zhin.js/handler@1.1.32
  - @zhin.js/middleware@1.1.33

## 1.15.19

### Patch Changes

- 075ecc7: Merge `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` into `@zhin.js/kernel`. The kernel is now the one base package for plugins, Feature packages and Hosts: the plugin model (plugin tree, Scope, tokens, snapshots, generations and Host contracts), the Feature provider kit (`defineFeatureProvider`, convention discovery, owner-aware projection) and the shared primitives it already had. The JavaScript runtime adapter moves from `@zhin.js/plugin-runtime/js-runtime` to `@zhin.js/kernel/js-runtime`. Every export keeps its name; rewrite `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` imports and `declare module` augmentations (such as `AdapterRegistry`) to `@zhin.js/kernel`. `zhin doctor` and `zhin migrate` list both old packages as merged and point at each import and `declare module` to rewrite. `zhin.js` re-exports the whole kernel.
- b528523: 消息段在不支持的平台逐级降级，不再整条拒发或显示成 `[card]`：适配器用新的 `segments.unsupported` 声明平台没有形式的段，核心把它换成能发的最接近形式（音乐分享 → 封面图 +「🎵 歌名 - 歌手」+ 链接，卡片 → 封面图 + 正文，视频/语音 → 文件 → 链接文字，转发 → 逐行文字，@/表情/骰子 → 文字，引用省略），`rendering.fallbacks` 带 `segment_degraded`。Telegram、KOOK、邮件、OneBot11、钉钉的分享遇到音乐/应用字段不再拒发；NapCat 支持发文件段。新增 `segmentFallbackText()` 供适配器编码器兜底。
- Updated dependencies [607e9b2]
- Updated dependencies [075ecc7]
- Updated dependencies [b528523]
  - @zhin.js/kernel@1.8.0
  - @zhin.js/adapter@1.6.18
  - @zhin.js/command@1.5.10
  - @zhin.js/component@1.2.10
  - @zhin.js/handler@1.1.31
  - @zhin.js/jsx@1.1.21
  - @zhin.js/middleware@1.1.32
  - @zhin.js/permission@1.3.10
  - @zhin.js/schedule-feature@1.1.29

## 1.15.18

### Patch Changes

- Updated dependencies [c41801a]
- Updated dependencies [3a30b74]
  - @zhin.js/kernel@1.7.5
  - @zhin.js/database@1.2.10

## 1.15.17

### Patch Changes

- ff7f2fd: Harden adapter, core, and runtime lifecycle boundaries:
  - `@zhin.js/adapter`: replace boolean `#reconnectRunning` with a monotonic `#activeReconnectToken` in `EndpointLifecycle` so rapid `stop()` → `start()` never wedges permanently in `'reconnecting'`.
  - `@zhin.js/runtime`: escalate `ProcessTransport.close()` from `SIGTERM` to `SIGKILL` after a 2s grace timer; clean up pending timers on synchronous `transport.send()` failure; and guard `#handleHostCall` against closed transports to prevent unhandled rejections.
  - `@zhin.js/core`: hook `gate.onDeactivate(unregister)` for `ImRuntime` interactive handlers to prevent generation-reload leaks; and forward `operationSignal` into `InboundDeduper.arbitrate()` so stopping Room endpoints drain immediately without stealing takeover from live members.
- Updated dependencies [ff7f2fd]
  - @zhin.js/adapter@1.6.17
  - @zhin.js/kernel@1.7.4

## 1.15.16

### Patch Changes

- Updated dependencies [986d64a]
  - @zhin.js/adapter@1.6.16

## 1.15.15

### Patch Changes

- 6f49f4f: Second-wave V8 heap memory optimizations:
  - Emit pure ASCII JS bundles (`charset: 'ascii'`) so V8 stores `Script.source` as 1-byte Latin1 instead of 2-byte UTF-16 (~5–6 MB saved across Zhin packages).
  - Transpile local `.tsx`/`.jsx` files directly in `@zhin.js/runtime`'s shared ESM loader hook without `tsx/esm/api` namespace cloning (`?tsx-namespace=...`), eliminating duplicate `node_modules` loading and inline base64 source map bloat (~8–12 MB saved).
  - Bundle the remaining 7 core packages (`@zhin.js/database`, `@zhin.js/adapter`, `@zhin.js/command`, `@zhin.js/host-http`, `@zhin.js/gateway`, `@zhin.js/runtime`, `@zhin.js/plugin-runtime`) with `bundle-package.mjs` (~4–5 MB saved).
- Updated dependencies [6f49f4f]
  - @zhin.js/adapter@1.6.15
  - @zhin.js/command@1.5.9
  - @zhin.js/database@1.2.9
  - @zhin.js/plugin-runtime@1.5.7
  - @zhin.js/component@1.2.9
  - @zhin.js/feature-kit@1.1.28
  - @zhin.js/handler@1.1.30
  - @zhin.js/middleware@1.1.31
  - @zhin.js/permission@1.3.9
  - @zhin.js/schedule-feature@1.1.28

## 1.15.14

### Patch Changes

- 2a9d269: 大幅降低生产实例 V8 堆内存基线占用：
  - 核心包与官方插件打包脚本（`scripts/bundle-package.mjs`）开启完整 `minify`（空白、语法与标识符压缩）并移除 `keepNames` 与注释，保留外部 `.map` source map 供排错还原；新增对官方插件约定目录入口（`plugin.ts`、`commands/`、`adapters/` 等）及 `--entry` 独立子进程脚本的自动支持。
  - 将 `@zhin.js/core`、`@zhin.js/ai`、`zhin.js` 以及全部 57 个官方插件接入 `bundle-package.mjs`，并同步在 `scripts/build-plugin-runtime-entries.mjs` 中为全部官方插件的运行时入口开启 `minify` 与外部 `.map`。
  - `@zhin.js/plugin-idiom-chain` 与 `@zhin.js/plugin-word-riddle` 改为首次使用指令时按需懒加载词典/字库，并支持 30 分钟空闲自动释放缓存池，消除启动即常驻的 ~16.7 MB / 35.6 万个词典活对象。
- Updated dependencies [97d1aba]
  - @zhin.js/adapter@1.6.14

## 1.15.13

### Patch Changes

- 5e5da1e: Console 聊天能看到消息回应：Host 把 `message.reaction_changed` 记进新表 `unified_inbox_reaction` 并推送 `message.reaction` 事件，`inbox.messages` 每条消息带上当前回应（表情、人数、谁回应的）；Console 里自己的回应在成功后立即记下。ICQQ 群表情回应只给 seq，现在会换成完整 message_id（缓存，查不到再拉一条群历史），并修正回应通知的去重键。表情回应通知的去重键带上消息、表情和加/取消，同一人的不同回应不再被会话日志当重复丢掉；ICQQ 回应按到达时刻打时间、按到达顺序发出。
- Updated dependencies [5e5da1e]
  - @zhin.js/plugin-runtime@1.5.6
  - @zhin.js/adapter@1.6.13
  - @zhin.js/command@1.5.8
  - @zhin.js/component@1.2.8
  - @zhin.js/feature-kit@1.1.27
  - @zhin.js/handler@1.1.29
  - @zhin.js/middleware@1.1.30
  - @zhin.js/permission@1.3.8
  - @zhin.js/schedule-feature@1.1.27

## 1.15.12

### Patch Changes

- 9871d4f: Console chat can recall (撤回) a message and add an emoji reaction (回应): new `endpoint.recall_message` and `endpoint.react_message` RPCs (permission `endpoint.operate`) reach the account's existing recall / reaction control through `EndpointRuntime.recallAt` / `reactAt`. The platform decides who may recall and until when; an account without the operation answers 「当前账号不支持…」.

  Endpoint summaries' `kinds` also say per conversation kind whether recall (`recall.timeLimitSeconds`, the window for a plain member's own messages) and reactions (`reaction.emojis`, the platform's vocabulary with labels) are offered, so the Console can show 撤回 / 回应 only where they work.

  icqq: guild channels also turn off `messaging.recall`, so no surface offers recall there.

- 175b82e: Console chat avatars for every adapter that can supply them. Inbound senders gain an optional public `avatar` (HTTP(S) only; the Runtime drops anything else), which the live `message.receive` push carries and the message history (`inbox.messages`) now returns (stored in the existing `sender_payload` column). `EndpointFriend` / `EndpointGroup` / `EndpointChannel` gain an optional `avatar`, and member rows may carry one. Adapters: Discord (member / account avatar, guild icons, members), KOOK (author avatar, guild icons; members already carry `avatar`), GitHub (`sender.avatar_url`), Satori (member / user avatar, guild avatar, friends, members), QQ official (guild `author.avatar`; group / C2C openids via `q.qlogo.cn/qqapp`), Bilibili (comment / notification avatar), Bilibili live (`DANMU_MSG` face), Douyin live (`avatarThumb`), Juejin (`avatar_large`). Slack, LINE and Feishu events carry only a user id: a new non-blocking `SenderProfileCache` looks up the sender's name and avatar (`users.info`, group member / user profile, contact `users.get`) in the background, so the user's later messages carry them without delaying or reordering any message. LINE `getProfile` now calls the Messaging API path `/v2/bot/profile/{userId}`.
- 07b2f9b: Log why a Console send failed: the `endpoint.send_message` RPC now writes `console_message_send_failed` (adapter, endpoint, target, code, reason, error and its cause) like the HTTP route, and the outbound delivery runtime logs `outbound_endpoint_error` when an endpoint throws a plain error that becomes an unknown delivery. Before, such failures showed 「发送结果未知」 in the Console with nothing in the log.
- Updated dependencies [175b82e]
  - @zhin.js/adapter@1.6.12

## 1.15.11

### Patch Changes

- 553e666: Add platform-agnostic `EndpointInboundMediaPort.fetchMedia` hook (`endpointFetchMedia`, `AdapterIndex.fetchInboundMedia`, `EndpointRuntime.fetchMedia`) and wire it into SSRF-safe `proxySafeMediaUrl` / `endpoint.proxy_media` with 10 MiB cap and magic-byte validation, plus authenticated media fetching for Slack (`files.slack.com` / `*.slack-files.com` / `files-origin.slack.com`), Lark (`open.feishu.cn` / `open.larksuite.com`), and WeCom (`qyapi.weixin.qq.com`).
- Updated dependencies [553e666]
  - @zhin.js/adapter@1.6.11

## 1.15.10

### Patch Changes

- ff77021: Add the authenticated, SSRF-safe `endpoint.proxy_media` Console RPC (`endpoint.view` permission), `proxySafeMediaUrl` helper with DNS/IP/redirect validation, streaming size caps, magic-byte raster image MIME sniffing, and optional platform-agnostic `refreshMediaUrl` endpoint retry hook.
- 5c4911e: Fix ICQQ QQNT quote ID resolution and three adapter/console audit gaps:

  - **ICQQ QQNT quote ID**: `resolveQuoteIdFromIcqqSource()` now generates the standard 28-char base64 group `message_id` (and standard DM `message_id`) from `group_id`/`user_id`/`seq`/`rand`/`time`, falls back to `seq`/`seq:rand` when fields are incomplete, and only uses 64-bit `msg_id` as a last resort so `getMsg()`/`deleteMsg()`/`getChatHistory(seq)` and inbound `message.id` matching work reliably under QQNT.
  - **Console voice playback**: `resolveMediaSrc()` in `@zhin.js/client` strips optional MIME parameters (such as `;codecs=opus` produced by browser `MediaRecorder`) before checking `SAFE_DATA_MIME`, while continuing to reject unsafe MIME types such as `image/svg+xml`.
  - **Non-WS adapter `transportState`**: Expose live `transportState` on Discord Interactions, Satori (WS & Webhook), WeChat MP, WeCom, LINE, Milky Webhook, OneBot 12 Webhook, and KOOK Webhook endpoints so they report online status accurately and participate in profile/avatar warming.
  - **Endpoint `contacts` counts**: Extend `ConsoleEndpointSummary.contacts` with `channels?: number` and add a non-blocking, 60s TTL-cached `warmContacts()` warmup on `EndpointRuntime` (triggered alongside `warmProfiles()`) so `endpoint.list` and `endpoint.info` include friend/group/channel counts without blocking on network I/O.

- Updated dependencies [ff77021]
  - @zhin.js/adapter@1.6.10

## 1.15.9

### Patch Changes

- Updated dependencies [e0540e5]
  - @zhin.js/adapter@1.6.9

## 1.15.8

### Patch Changes

- 4689513: Replace verbose `__zhin_plugin__...` physical database table names and plugin schedule IDs with clean, readable names (`rss_subscriptions`, `group_suite__checkins`, `group-suite:flush-stats`), with automatic idempotent startup table migration and an offline SQLite migration helper script.
- ce9129f: Support sanitized rich `segments` in live `message.receive` SSE events and `inbox.messages` RPC responses, allow bounded raster `data:image/` URLs on echoed image segments, map legacy `base64://` media URLs to `kind: 'base64'` for untrusted media validation, spool ICQQ `file` attachments with `data:` / `base64` payloads while preserving safe filenames, expose read-only `endpoint.resolve_forward` Console RPC (ADR 0049 `endpoint.view`), and support canonical `entries` in Sandbox `renderForward`.
- 60f7428: Fix SQL $or precedence, pooled transaction commit-failure double-release, filtered count fallback, GitHub EPIPE/UTF-8/token redaction, OneBot fragmented WS frames, and QQ partial-delivery error reporting.
- Updated dependencies [4689513]
- Updated dependencies [60f7428]
  - @zhin.js/plugin-runtime@1.5.5
  - @zhin.js/database@1.2.8
  - @zhin.js/adapter@1.6.8
  - @zhin.js/command@1.5.7
  - @zhin.js/component@1.2.7
  - @zhin.js/feature-kit@1.1.26
  - @zhin.js/handler@1.1.28
  - @zhin.js/middleware@1.1.29
  - @zhin.js/permission@1.3.7
  - @zhin.js/schedule-feature@1.1.26

## 1.15.7

### Patch Changes

- bc73e6a: **Console 数据库页里 zhin 自己的表改为只读**（#1250 / zhinjs/console#64 `database-system-tables-editable`）：AI 账号凭据与模型用途（`agent_inference_*`）、定时任务、会话与用量（其他 `agent_*`）、聊天身份与角色（`chat_identities`、`chat_principals`、`chat_principal_console_links`、`chat_roles`）、会话事件、协作事件、功能覆盖和记忆表，Agent 的持久化表（`ai_*`）、系统日志 `SystemLog` 和统一收件箱 `unified_inbox_*`，按表名逐个列出（用户自己的 `agent_notes` 表或 `agent_id` 列不受影响），Console 仍可查看（未在本次运行声明的也照常列出），但新增、编辑、删除记录、删表、改结构和写入 SQL（包括它们的索引和序列）一律拒绝，提示「zhin system table … read-only」。`db:tables` 的表行新增可选字段 `system: true`，Console 据此隐藏写操作。

  Console RPC 的 HTTP 错误回复现在带上分派器给出的稳定 `code`（如 `workroom_catalog_unavailable`、`env-write-required`），Console 不再只拿到英文开发者文本。

- 9042cfe: `db:info` adds an optional `name`: the SQLite file's base name or the configured database name (never a path, host or credential), so the Console database page can title itself 「bot.db（SQLite）」 (console#64 `database-subtitle-copy`).
- 7c0c5d4: ADR 0058 P5: an account whose adapter declares `login: { mode: 'credential' }` and whose last start was refused as an authentication failure (`lastError.category === 'auth'`) now carries `loginFailure: { code: 'credential_invalid', next: 'relogin' }` on its endpoint row, so the Console can tell the person to fix the configured token instead of waiting for a login step.
- 8f962db: Console quote becomes a native quote-reply where the platform has one.

  - `EndpointKindCapabilities.quote` (optional): the Endpoint sends a canonical `reply` segment as its native quote-reply in that conversation kind (`messaging.quote`).
  - Endpoint rows (`ImRuntime.endpoints.list()` / `get()`, Console `endpoint.list` / `endpoint.info`) carry `kinds: { private?, group?, channel?: { quote } }` (`ConsoleEndpointKindFeatures`).
  - `endpoint.send_message` and `RuntimeEndpointSendInput` take an optional `replyTo: { messageId }`. The Host puts a `reply` segment in front of the content only where the Endpoint declares `messaging.quote` for that kind; elsewhere the send fails with `outbound_unsupported` before anything reaches the platform. Content that already has a `reply` segment plus `replyTo` is refused (`invalid_payload`). The send still goes through the outbound renderer, middleware and Endpoint.
  - Scheduled-task notifications now honour their saved `quoteId` (it was stored but never sent): it becomes a quote-reply where the Endpoint has one, and is left out elsewhere instead of failing the notification.

- 853b6ff: feat(ai,agent): implement Phase 2 of benchmark-driven harnessProfile (tool schema intuitiveness, minimal mode prompt/tool trimming, guided tool validation steering)
- 4e08abd: RSS 推送和命令回复里的订阅源标题、条目、错误信息，以及提醒插件（聊天提醒和 Console 管理员提醒）的提醒正文，改为按不可信内容（`untrustedContent`）字面量发送：其中的 `${process…}`、`${os…}` 等写法不再被出站模板展开。不可信内容里扩展段、转发节点的字符串字段如果带 CQ 码（`[CQ:…]`），现在会被拒绝并替换为提示，避免 OneBot 实现把字符串 `content` 当 CQ 码解析、绕过媒体来源检查。
- b074f02: 修复 Agent 主动消息（定时任务、ask_user、self-change 报告等）被发成「[object Object]」：`endpoints.send` 现在原样放行 untrusted 包装、单个 Segment、ComponentCall 和 JSX，只把其余原始值转成字符串。
- Updated dependencies [bc73e6a]
- Updated dependencies [9042cfe]
- Updated dependencies [8f962db]
  - @zhin.js/plugin-runtime@1.5.4
  - @zhin.js/im-contract@1.3.5
  - @zhin.js/adapter@1.6.7
  - @zhin.js/command@1.5.6
  - @zhin.js/component@1.2.6
  - @zhin.js/feature-kit@1.1.25
  - @zhin.js/handler@1.1.27
  - @zhin.js/middleware@1.1.28
  - @zhin.js/permission@1.3.6
  - @zhin.js/schedule-feature@1.1.25
  - @zhin.js/jsx@1.1.20

## 1.15.6

### Patch Changes

- 47d35d5: feat(adapter,core,zhin,adapter-icqq): expose explicit non-blocking `warmProfiles()` called from Console endpoint list/get routes (keeping `AdapterIndex.describe()` side-effect-free) so Dashboard Overview displays real platform bot avatars across all adapters, and expose QQ avatar URL synchronously on ICQQ `selfProfile.current`
- Updated dependencies [24171f6]
- Updated dependencies [47d35d5]
- Updated dependencies [bd3f014]
  - @zhin.js/plugin-runtime@1.5.3
  - @zhin.js/adapter@1.6.6
  - @zhin.js/im-contract@1.3.4
  - @zhin.js/command@1.5.5
  - @zhin.js/component@1.2.5
  - @zhin.js/feature-kit@1.1.24
  - @zhin.js/handler@1.1.26
  - @zhin.js/middleware@1.1.27
  - @zhin.js/permission@1.3.5
  - @zhin.js/schedule-feature@1.1.24
  - @zhin.js/jsx@1.1.19

## 1.15.5

### Patch Changes

- a64bb2c: 修复 #1250 体验巡检的三处问题：

  - **沙盒历史里的回复图片不再变成 `[raw]`**（`sandbox-history-image-as-raw`）：出站快照与回退记录共用一套「历史段投影」白名单：所有段都不保留 `platform`；严格类型只留各自字段（text 的 `text`、mention 的 `target`/`name`、reply 的 `message_id`、face 的 `id`/`name`、dice/rps 的 `result`、share 的公开 http(s) `url` 与 `title`/`description`、forward 的 `forward_id`/`title`），类型不对的字段丢弃；媒体段只保留公开 http(s) 链接（kind 不区分大小写；localhost、`*.localhost`、`*.local`、`*.internal`、单段主机名，以及环回、私网、链路本地的 IPv4 与 IPv6 地址都不算公开）及 `alt`、`name`（只取文件名）、`duration`，内联字节（`base64`、`data:`、`base64://`）、宿主路径、`file:` 链接、带账号密码的链接一律不入库，只留不带媒体的同类型段；`alt`/`name`/`title`/`description` 含 `data:`、`base64://`、`file:` 的整字段丢弃。插件写的 Core 扩展段（keyboard、markdown、card 等）照常保留，但任意层级的字符串只要像地址或路径（含 `://`、以 `/`、`./`、`../`、`~`、`\` 或盘符开头、含 `data:`/`file:`/`base64://`），就必须是公开 http(s) 链接，Markdown 行内链接与引用式定义（`[x]: 目标`）的目标同样如此；键名含 path/file/base64（不分大小写）、256 字符以上的纯 base64 字符串、非 `url` 的 `kind` 或 Buffer 出现时整段记为 `[raw]`；命名空间扩展段与 `raw()` 里的裸字符串（如 CQ 码）仍记为 `[raw]`；`raw()` 里的 record/voice 先规范成 audio，保留公开链接。端点确认后的历史快照也交给同一投影：带内联媒体的段记为不带媒体的同类型段，forward 留 `forward_id`/`title`，安全的 Core 扩展段保留——因此 HTML 光栅化成图片发出的气泡，历史里由「内容不可用」改为一张不带媒体的图片。Sandbox 回放不带媒体的段时显示「[图片（历史中不可显示）]」等说明（中英文）。已经存为 `[raw]` 的旧聊天记录无法恢复。边界：机器人作为文字发出的正文（含其中的 `data:` 或路径）按原文保留，因为用户已经看到；链接查询串里的令牌与超长文本截断不在本次处理范围。
  - **命令 `--help` 列出参数声明的 `suggestions`**（`command-help-ignores-suggestions`）：按当前语言优先使用 `suggestionsI18n`，显示为「建议值：开始、继续、退出」/「suggested: start, continue, quit」（建议值不限制输入；参数同时声明 `choices` 时两者都显示）；默认值为空字符串时不再显示「默认值：""」。所有游戏插件的 `[[action]]` 命令随之生效。
  - **二维码工具页面**（`qrcode-page-records`）：「最近生成记录」的时间按查看者本地时区显示；聊天命令、Agent 工具与 Console 统一使用默认尺寸 300px（共享常量 `QR_DEFAULT_SIZE`）；三处入口写入同一份记录，「近期生成数」与表格都计入聊天和 Agent 生成的二维码。聊天与 Agent 来源只记来源、尺寸和时间，不记内容（页面显示「聊天中生成（内容不显示）」），Console 自己生成的照旧记内容；记录不再保存图片数据，Console 生成动作当次仍返回图片；生成途中清空记录时，清空前开始的生成不会再写回列表。页面说明注明统计范围（本次运行期间最近 20 条）。

- Updated dependencies [dd6f283]
- Updated dependencies [a64bb2c]
  - @zhin.js/plugin-runtime@1.5.2
  - @zhin.js/command@1.5.4
  - @zhin.js/adapter@1.6.5
  - @zhin.js/component@1.2.4
  - @zhin.js/feature-kit@1.1.23
  - @zhin.js/handler@1.1.25
  - @zhin.js/middleware@1.1.26
  - @zhin.js/permission@1.3.4
  - @zhin.js/schedule-feature@1.1.23

## 1.15.4

### Patch Changes

- 48d337a: Support configuring and live-updating per-account `commandPrefix` across all adapters (with DB-persisted desired config taking precedence over YAML at runtime without restarting transports) and expose configurable upstream protocol `logLevel` with redacted `@zhin.js/logger` bridging across all 8 SDK-backed adapters (`icqq`, `kook`, `qq`, `lark`, `slack`, `discord`, `email`, `weixin-ilink`).
- Updated dependencies [76d47ab]
- Updated dependencies [48d337a]
  - @zhin.js/database@1.2.7
  - @zhin.js/adapter@1.6.4
  - @zhin.js/logger@1.3.2
  - @zhin.js/kernel@1.7.3

## 1.15.3

### Patch Changes

- Updated dependencies [b29ce7c]
  - @zhin.js/database@1.2.6

## 1.15.2

### Patch Changes

- 6fdf09d: - 统一调度能力与 CLI 收口：整合 `schedule` 调度体系，新增确定性模板/工具定时任务执行、安全 `${...}` 模板表达式求值与系统运行属性暴露，精简 CLI 重复子命令。
  - 极简插件与命令开发语法糖：支持省略 `definePlugin` 的单文件顶层声明与 `command`/`component`/`handler`/`middleware`/`schedule`/`tool` 极简写法，补全完整类型推导，同步适配 `@zhin.js/testing`。
  - 修复群聊交互超时残留问题：超时或结算后的数字文本交互立即清理并重置编号，避免无关群消息反复触发「交互已过期」。
  - 全面升级 `/chat` 沙盒与内置插件 Console 页面：提供 `/chat` 路由与 WS 别名、行内所见即所得 Markdown 编辑器与前缀指令面板、三标签吸顶调试抽屉、诊断深链、账号卡片快捷会话入口与 Fresh Airy Cyan-Teal 视觉体系。
- f87c94a: Runtime, memory, and startup optimization across IM, AI, Gateway, and CLI:

  - **Zero-dependency native 4-protocol LLM engine (default in `@zhin.js/ai`)**: OpenAI Chat, OpenAI Responses, Anthropic Messages, and Google Gemini now run directly on native `fetch` + SSE without eagerly loading `undici`, `zod`, or Vercel `ai` SDK (`ai` and `zod` marked optional peer deps; `ZHIN_AI_ENGINE=sdk` remains available as opt-in fallback).
  - **Zero-dependency config validation & AOT production mode**: added lightweight JSON Schema 2020-12 startup config validation (lazy Ajv fallback), skipped `es-module-lexer` WASM in `--no-watch`, added `zhin build --aot` precompilation to `.zhin/dist/*.js`, and added `--single-process` mode alongside `--standalone`.
  - **Gateway / Instance decoupling & CLI lazy loading**: added `@zhin.js/runtime/config` subpath, lazy-loaded CLI subcommands and Gateway/Console standalone modules, forwarded `--max-semi-space-size=2` to supervised instances, and bounded in-memory caches across SQLite, skills, tools, pagemanager, and interactive router.

- Updated dependencies [6fdf09d]
- Updated dependencies [f87c94a]
  - @zhin.js/adapter@1.6.3
  - @zhin.js/command@1.5.3
  - @zhin.js/component@1.2.3
  - @zhin.js/feature-kit@1.1.22
  - @zhin.js/handler@1.1.24
  - @zhin.js/kernel@1.7.2
  - @zhin.js/middleware@1.1.25
  - @zhin.js/plugin-runtime@1.5.1
  - @zhin.js/schedule-feature@1.1.22
  - @zhin.js/database@1.2.5
  - @zhin.js/im-contract@1.3.3
  - @zhin.js/permission@1.3.3
  - @zhin.js/jsx@1.1.18

## 1.15.1

### Patch Changes

- cc906ef: **提问卡与背景消息**：被拆成几条发出的提问卡不再漏进下一回合的背景，确认卡写明是哪几条背景消息（#1250 `interaction-answer-counts-as-background`）。

  - 核心读取会话背景时，本来就会去掉 `UserInteraction` 提问卡和被它收下的答复（`interaction_answered` / `interaction_consumed`）；但平台把一张卡拆成几条消息发出时（例如正文和按钮分开），只有第一条被去掉，其余几条以「机器人自己的消息」出现在下一回合并计入来源。现在每一条都去掉。
  - 只去掉被提问真正收下的消息：别人点了只问某人的卡、没有待回答提问时发的「允许一次」、退出提问的消息仍进背景、仍计来源。
  - 来源确认卡的背景消息一项按发送者和时间列出前 3 条计入的消息（「机器人自己发的消息」「本回合发起人自己的消息」或发送者的名字与 id），更多的写「等 N 条」；不显示消息内容，发送者名字与 id 按行内代码原样显示并截断。会话背景块新增仅供展示的 `timestamp`、`actor`、`ownMessage` 字段，不进模型输入、不参与判断。
  - 读过外部内容的回合写的回复（例如调用过 `schedule_add` 的回合）下一回合仍计来源，行为不变。

- c311d24: **入站不再等上一条消息的 Agent 回合**：确认卡按钮、对追问的回答不会再卡到交互超时（#1250）。

  - 此前这些适配器在取下一条入站前，会等上一条消息派发结束。派发会持续整轮 Agent 回合；如果回合正在等用户点确认卡按钮或回答追问，下一条入站就取不到，直到交互超时：Telegram 轮询不再发 getUpdates，微信 iLink 不再长轮询，邮件跳过之后的收信检查，B 站、掘金评论轮询不再排下一轮，iPad 微信的投递迟迟不 ACK。Discord 交互回调要等回合结束才响应，会超过 3 秒的 ACK 时限；KOOK Webhook 也要等回合结束才响应。
  - `@zhin.js/adapter` 的事件端口新增 `events.admit(callback)` 和 `events.handoff(name, payload)` / `events.handoffMessage(input)`。`admit` 与 `run` 是同一个接收凭据，但只等回调本身，回调里交出去的派发仍挂在这个凭据上，close/stop 照样等它结束。`handoff` 在 Runtime 接下事件时 resolve，没接下时 reject，派发结果放在返回的 `dispatched` 上。`events.run` 和 `events.emitAccepted` 的语义不变。
  - `@zhin.js/core` 记下入站消息之后、路由派发之前通知适配器「已接下」（`EndpointEvent.accepted`）。在这之前失败（例如入站存储不可用），交接仍然算失败：Telegram 不推进 update offset，Webhook 回 503；微信 iLink 不推进同步游标；邮件不把 UID 记为已收，下次检查会重新取到。接下之后派发失败，只记日志（`*_dispatch_failed`），不会被平台重投。
  - 各适配器的去重和游标推进时机不变，只是从「派发结束」提前到「交给 Runtime」。顺序只保证到交给 Runtime 为止：之后的中间件、语音转写、媒体处理等步骤并发执行，同一会话里连发的两条消息在处理较慢时，可能后一条先进入 Agent 队列（与 OneBot、NapCat 等本来就并发接收的适配器一致）。
  - 接下之后的瞬时失败（例如模型服务 5xx）不再由平台重投重试，只记日志，并照常写入入站结果台账。

- b94c3cc: **项目根检查、`zhin update` 未声明的包、会话迁移坏行**（#1250）。

  - `zhin start`（后台与 `--foreground`）、`zhin runtime start`、`zhin restart` 先确认当前目录是项目根：带 `package.json` 且有 `zhin.config.*`（当前目录也认 `config.*`）或 `package.json` 依赖 `zhin.js` 的目录；pnpm 工作区成员归属工作区根；上级目录里零散的 `config.json` 或两个配置文件不会抢走下面的项目，也不会让命令抛异常。在非项目目录提示用 `npm create zhin-app` 新建项目（只有配置文件时提示补 `package.json`），在项目子目录（如 `plugins/x/`）给出项目根路径与带原参数、路径加引号的重跑命令，项目根有多个配置文件时提示只保留一个，都以退出码 1 结束，不启动网关、不监听端口、不写 `.zhin/`。
  - `zhin console init` / `console user …` / `console migrate` 从当前目录向上找到项目根，在子目录运行也操作项目根的 `.zhin/gateway.db`，并在标准错误输出打印实际使用的路径；找不到项目时提示并以退出码 1 结束，不再在当前目录新建孤立的 `gateway.db`。
  - `zhin doctor` 在非项目目录第一条就报「Zhin 项目」错误并建议 `npm create zhin-app`（子目录给出项目根），只检查 Node 与 pnpm（`--upgrade-l4` 也一样）、以退出码 1 结束，不再建议 `pnpm init`；`--fix` 此时不写文件，诊断 gateway.db 也不再建出空的 `.zhin/`（`resolveProjectDatabaseConfig` 新增 `{ createDirectory: false }` 只读选项）。
  - `zhin update <包名>`（不带版本）对根项目和工作区成员都没声明的包报错「不是本项目的依赖；安装请用 zhin install <包名>」并以退出码 1 结束，在拿到依赖事务锁之后、停止实例之前检查（锁内读清单，不与另一事务的修改交错）；工作区成员按 `pnpm-workspace.yaml` 的 glob 逐段展开查找（`packages/**` 不限深度，不进入 glob 之外的目录）。以前会报「✓ update 完成」却什么都没改。
  - 启动迁移 `migrateConversationColumns` 遇到解析不了的 `event_json`（`invalid_event_json`），或解析出来不是有效会话事件（类型未知或缺失、缺地址或引用，`invalid_event`）时跳过该行并记 warn（表名、行 id 与原因，不含内容；逐行只报前 20 条，其余只计入汇总），其余行照常回填、索引照常创建，结束时汇总跳过的行数；坏行保持原样（`event_json` 不动、`query_version` 仍为空），不会丢数据，下次启动会再次提示。以前一行坏 JSON 就让实例这一代激活失败。
  - 读取端同样跳过坏行：`DatabaseConversationEventStore` 的 `listBetween` / `listMessages` / `getMessage` / 事件去重与 Console 聊天记录接口遇到解析不了或不是有效事件的行时跳过（每行只报一次，每个 store 最多报 20 行，之后一条「已抑制」提示；报告只含行 id 与原因），分页会越过坏行补满一页，`hasMore` 仍然准确；以前这类行会让该会话的历史读取失败（Console 返回 503）。新增导出 `readStoredConversationEvent` / `isConversationEvent`（`@zhin.js/im-contract`），构造参数新增可选的 `{ onInvalidRow }`。
  - `@zhin.js/gateway/supervisor` 的 `runSupervisedInstance` 标为 `@deprecated`：`zhin start` 早已改用 `@zhin.js/gateway/server` 的 `runGateway`，保留导出只为兼容外部调用，并列入 Public API 清单的 Deprecated 表；补充退出码与 `.zhin.pid` 的行为测试。

- 1c7014e: **周期任务间隔上限、`zhin packages list` 的框架包、确认卡遗留问题**（#1250 b113）。

  - 周期任务（`every`）的间隔最多 365 天，与一次性任务的上限相同，在保存前拒绝：Console / `POST /api/assistant/jobs`（含 `jobs/update`）返回 400 `invalid_argument`「执行间隔（schedule.everyMs）最多 365 天」；`zhin schedule add/update --every` 在本地报错「执行间隔（--every）最多 365 天（与实例的上限相同）」、不发请求（`0s` 这类不足 1 秒的间隔也在本地拒绝）；`TimerScheduler.addJob` / `updateJob` 以 `schedule_invalid` 拒绝「执行间隔（everyMs）最多 365 天」，任务不保存、原有计划不变；Profile 的 `routines.heartbeat.everyMs` 超出（或不是数字）时启动日志给出警告「配置超限，已停用 heartbeat」且不同步该任务，以前同步过的 heartbeat 任务被停用并记录原因，不再按旧间隔继续运行；`validateAssistantProfile` 报告的就是 `scheduleEveryMsError` 的原文（超限或不是数字）。`scheduleEveryMsError` 只是共用的 365 天上限（另拒绝非数字），正数、整数由各调用方检查，文案与实现一致。内核 `ScheduleEngine.register('every', …)` 遇到会让下次运行时间超出 `Date` 范围（8.64e15）的 `everyMs`（含 `Infinity`）时抛出 `RangeError`、不登记该任务。以前过大的间隔会先保存，之后下次运行时间变成 Invalid Date。
  - `zhin packages list` 把 `@zhin.js/core` 与 `zhin.js` 一起归入「Zhin 框架与功能包」，不再算作插件：两者虽然声明 `zhin.type: "plugin"`，运行时把它们当作平台本身（特性载体与安装门面），Console 也从不把它们列为插件。网关 `gateway.packages.list` 的 `kind` 保持按 `zhin.type` 报告（契约取值仍为 `plugin | feature | library`）。
  - 旧的工具审批路径（`requiresApproval` 走 `runToolApprovalGate`）的确认卡把工具名与参数原样拼进 Markdown；现在两者都按其他审批卡的方式以行内代码原样显示（`markdownLiteral`），命令、工作目录、目标文件与「本次参数」里的密钥都打码，链接、图片、标题、HTML 与 `<@…>` 提及都不会生效。显示规则与主审批卡一致：有命令 / 工作目录 / 目标文件时各占一行；`human` 策略或参数里既没有命令也没有路径时显示打码后的完整参数（以前只有 `human` 才显示参数，其他策略下等于盲批）。
  - 审批卡参数打码（`redactApprovalDisplay`）对嵌套超过 8 层的对象 / 数组显示 `[max depth]`（独立的上限，与 `redactDecisionPayload` 的 5 层不同，只是用同一个占位文字）；以前原样返回，深层的密钥会明文显示。
  - 交互卡片（确认 / 选择 / 审批）判断「选项列表已在正文里、不显示按钮」时不再在描述文字里搜「1. 选项名」：模型写的编号列表或审批问题里引用的参数与选项同名时，按钮曾被误删。现在只有 `projectUserInteraction` 真的把编号选项列表放进正文时（选项带说明）才省略按钮（`UserInteractionView.optionsInDescription`）。
  - Slack：超过一条消息块数上限的长卡片，按钮全部放在最后一条、与正文末尾同一条消息，后续各条留在卡片原来的会话里（以前会自动建成第一条消息的话题，按钮进入话题后点击到达的是另一个会话，等待中的确认收不到回答）；每条都带自己的通知文字，不再是空白。编辑长卡片时截掉正文、在截断处加「[内容过长，已截断]」并保留按钮（以前超出部分连同按钮一起丢弃）；编辑只修改多条中的第一条。按钮行较多（如 25 行以上）且正文较长时，最后一条不再超出 48 块上限：最后一条只放能和按钮一起装下的正文；按钮行多到放不下正文时按原顺序拆分。不需要拆分时块顺序保持不变（以前按钮会被挪到末尾）。详见 `docs/adapters/slack.md`「长消息与卡片拆分」。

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

- 24de3f2: **文档**（#1250 `send-chain-docs-stale-names`）：发送链改用现行名字描述——`Message.$reply` / Runtime 出站端口 → `OutboundRenderer` → 出站中间件 → 平台 `Endpoint`，不再写已不存在的 `Adapter.sendMessage` → `renderSendMessage` → `before.sendMessage`（core README、项目模板 Skill）。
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

- Updated dependencies [cc906ef]
- Updated dependencies [c311d24]
- Updated dependencies [b94c3cc]
- Updated dependencies [4bd27d8]
- Updated dependencies [1c7014e]
- Updated dependencies [192ac78]
- Updated dependencies [29cd4f9]
- Updated dependencies [dc9c02c]
- Updated dependencies [24de3f2]
- Updated dependencies [3759a1c]
  - @zhin.js/im-contract@1.3.2
  - @zhin.js/adapter@1.6.2
  - @zhin.js/logger@1.3.1
  - @zhin.js/kernel@1.7.1
  - @zhin.js/permission@1.3.2
  - @zhin.js/command@1.5.2
  - @zhin.js/handler@1.1.23
  - @zhin.js/jsx@1.1.17
  - @zhin.js/database@1.2.4
  - @zhin.js/middleware@1.1.24

## 1.15.0

### Minor Changes

- 99947de: fix(1250): 共享 Sandbox 不再泄露绑定码；`attention.list` 下发 `state.simulationOnly`（第 89 批）

  - sandbox-transcript-shared-bind-code：新增 `redactChatIdentityBindText` / `isChatIdentityBindText`（`@zhin.js/kernel`，经 `@zhin.js/core` / `zhin.js` 导出），按形态（「绑定 / bind」后只有一个形如绑定码的参数：8 位绑定码字母表，至少含一位数字（绑定码生成时总含数字，无数字则重抽），至多用空白或 `-` 拆成两段；带不带命令前缀）把绑定消息改成 `绑定 ***`，不看码是否仍有效；`bind username`、`绑定 ABCDEFGH`、`BIND ME PLEASE` 等照常保留，形如绑定码的参数（如 `绑定 23456789`）在 Sandbox 中也会被改写。Sandbox 端点在回显、广播、日志、`platform.receive` 与交给 Runtime 之前就脱敏，发送者气泡由回显替换为脱敏文本；Core 会话记录、`receive` / `dispatch_miss` 日志、Agent 会话消息与 trace 写入时按形态兜底；会话历史接口回放时再脱敏一次，覆盖已落盘的旧记录。认领码行为不变。
  - `chat-roles.no-owner` 的「需要你处理」条目下发 `state: { simulationOnly }`（`ConsoleAttentionItem.state` / `ConsoleAttentionItemState`，可选字段），供 Console 显示「打开 Sandbox」（客户端后续接入，目前尚无消费方）；revision 计算不变。
  - ADR 0060 与中英文文档记录后续项「沙盒会话按 Console 用户隔离」。

- d2ca29a: #1250 第 90 批：就地修改定时任务与确认卡编号。

  - 就地修改定时任务（schedule-update-missing）：新增 Agent 工具 `schedule_update`，按 `id` 修改 `cron`、`schedule_kind`、`delay_minutes`、`label`（空字符串清除）与 `enabled`，任务的 Agent、提示词、投递目标、创建者、执行计划、预算与来源记录一律保持不变；只给 `cron` 时沿用原来的 `schedule_kind`（以及时区、节假日设置），只给 `schedule_kind` 时沿用原来的 cron。谁能修改与 `schedule_remove` / `schedule_pause` / `schedule_resume` 相同（非 owner 只能改自己在聊天里创建的任务，非 IM 来源和 Console / CLI 创建的任务只有 owner 能改，Profile 例程一律指向 Profile 文件）；它与 `schedule_add` 同属定时类高危操作，按写操作确认。`schedule_add` 的说明提示修改已有任务请用 `schedule_update`，不要删除后重建（重建会丢掉隐藏的 Agent 等设置）。`schedule_update` 列入保留工具名（预演里同样没有它）。`@zhin.js/agent`：`TimerScheduler` 新增 `updateJob(id, update)`（重新注册计时并重算下次运行时间；停用等同暂停），新增类型 `ScheduleJobUpdate`，Assistant 运行时 `jobs` 端口新增可选 `update`。修复 `schedule_kind: 'freeDay'` 因大小写归一化退回 `solar` 的问题（`schedule_add` 与 Profile 例程同样受影响）。`schedule_update` 在写库之前校验新计划：无效 cron 直接报错（任务与原计时不变，`updateJob` 也会拒绝），`delay_minutes` 须大于 0 且不能与 `cron` / 其他 `schedule_kind` 同时给，`schedule_kind` 不区分大小写，`at_ms`、`tz` 等未提供的参数会被拒绝；沿用或显式给出的 `solar` 不再因周字段 `1-5` 被推断为 `workday`（`buildJobScheduleFromCronInput` 新增可选参数 `inferWorkday`，`schedule_add` 行为不变）；保存后仍启用却算不出下次运行时间时结果带 `warning`。任务执行中被修改时，执行结束后按最新任务计算下次运行时间与自动重试（计划已改则不按旧计划重试），改了计划的一次性任务不会在执行结束后被删除；只改标签不再重新注册计时（不重置 `every` / `scatter` 的间隔起点）。
  - CLI：新增 `zhin schedule update <id> [cron] [--cron <expr>] [--kind <kind>] [--at <iso8601> | --every <interval>] [--label <label>] [--enable | --disable]`，经新路由 `POST /api/assistant/jobs/update`（与其他任务写操作一样需要 `ops.schedule.write`，由已有的 `/assistant/jobs` 前缀规则覆盖）；任务修改后仍会运行且有 IM 投递目标时，与 `resume` / `set-agent` 一样要求该账号上的 `endpoint.operate`（改标签也需要，只停用不需要，拒绝提示里写明），Profile 例程返回 400 `schedule_update_profile`。成功时输出新的计划、状态与下次运行时间，并说明 Agent、提示词与投递目标未变。
  - 确认卡编号不再一直增长（interaction-number-keeps-growing）：同一会话里没有仍在等待回答的卡片时，新卡片的数字按钮从 1 重新编号；仍有待答卡片时，新卡片接着往后编号，不与待答卡片冲突。卡片的提问结束（回答、取消、超时）后即不再占用编号；两次无效回答后只发提醒文字、不重发卡片时，仍在显示的卡片继续占用编号，直到提问真正结束或被新卡片替换；已结束卡片的旧编号在过期前仍会被认出并提示已过期，新卡片的同号按钮优先。
  - 复核修复：`TimerScheduler` 的 `updateJob` / `removeJob` / `pauseJob` / `resumeJob` / `setJobAgent` 与任务执行结束后的状态写入（重读任务、记录结果与下次运行时间、删除已完成的一次性任务）按任务 id 串行，修改不再被旧计划的下次运行时间覆盖，一次性任务也不会在修改后连同新计时被删除（执行本身不持锁，执行期间的修改不被阻塞）；一次性任务已执行完并删除后到达的修改得到「未找到」。`POST /api/assistant/jobs/update` 与 `POST /api/assistant/jobs` 按与 `schedule_update` 相同的规则构造并校验计划（`@zhin.js/agent` 新增 `buildCronJobSchedule`）：`workday` / `freeDay` / `holiday` 只取 cron 的时分秒（`0 0 9 * * 1-5` 不再在调度器里抛错成 500），计划类型不区分大小写并支持 `holiday`，求值失败返回 400 `schedule_invalid`，修改后仍启用却算不出下次运行时间时响应带 `warning`；CLI 打印该 warning，对 `schedule_invalid` 说明原因并提示从 workday 改回 solar 需给出完整 cron，`--kind` 不区分大小写并支持 `holiday`。确认卡在只发提醒文字的阶段沿用仍在显示的卡片的按钮（原生按钮不再提示已过期）；卡片结束时若在提问会话里找不到它（出站会话与提问会话不同），会在所有会话里查找并释放编号。

### Patch Changes

- Updated dependencies [8fb5872]
- Updated dependencies [1bbed63]
- Updated dependencies [99947de]
  - @zhin.js/adapter@1.6.1
  - @zhin.js/permission@1.3.1
  - @zhin.js/database@1.2.3
  - @zhin.js/kernel@1.7.0
  - @zhin.js/command@1.5.1
  - @zhin.js/middleware@1.1.23

## 1.14.0

### Minor Changes

- 0899424: 私聊里发起人自己按原文存下的消息不再算作外部内容来源（zhinjs/zhin#1250 `own-unhandled-message-counts-as-background`，ADR 0067 D8）。

  - 行为变化：私聊里本回合发起人自己更早发的、没被处理的纯文本消息（例如不是指令的 `/clear`）再以背景消息出现时，不再让回合算作「读过外部内容」，之后建定时任务不再因此要求确认。只认声明了 `messaging.inboundTextAuthoredBySender` 的适配器、同一平台、同一 endpoint、同一会话里与发起人同一 sender id（发起人来源须为 `human`）、带核心入站原文证据的 `message.created`；未声明能力的适配器、带转发标记的消息、群聊、频道、别人发的、带引用 / 转发 / 媒体 / @、被改写或缺少证据的消息照旧计来源。
  - 行为变化：清空与 `<指令前缀>reset` 的固定回复按原文送达时，以带 `key:` 前缀的会话键记入本会话投递记录，下一回合不把它算作背景来源（`/clear`、`/reset`、`/new` 本身的处理见同批 b67 changeset：直接清空本会话上下文）。
  - `@zhin.js/adapter`（新增公开能力位）：能力画像 `messaging` 新增 `inboundTextAuthoredBySender`，声明本适配器入站的文本段都是发送者亲笔（转发、引用、卡片表示为非文本段、`replyTo` 或 `forwarded` 标记）；没声明按不保证处理。
  - `@zhin.js/im-contract`：`ConversationMessage` 新增可选 `inboundTextDigest`，`ConversationContextBlock` 新增可选 `inboundActorId` / `inboundTextDigest`。
  - `@zhin.js/core`（新增公开字段）：`IncomingMessage` 新增可选 `forwarded`；`ConversationRuntime` 构造参数新增可选 `{ evidenceKey }`，`recordIncoming` 新增可选第三个参数 `{ textAuthoredBySender }`。入站链按适配器画像传入声明；只对声明了能力、有发送者、无转发标记、无引用、纯文本（纯文本视图与文本段一致、非空）且未被认领码脱敏改动的入站消息写原文证据。证据是以实例进程内随机密钥计算的 HMAC-SHA256，绑定会话、消息、发送者 id 与原文；聚合背景块时按存储内容重算核对后才给出，进程重启后旧证据失效。发送者 id 去掉首尾空白后存储。
  - `@zhin.js/adapter-telegram`：转发（`forward_origin` 与旧版 `forward_*`）、自动转发、inline bot 结果（`via_bot`）、跨会话引用（`external_reply`、`quote`）的入站消息带 `forwarded: true`；新增导出 `isTelegramRelayedMessage`；声明 `inboundTextAuthoredBySender`。
  - `@zhin.js/adapter-onebot11`、`@zhin.js/adapter-napcat`：CQ 字符串上报格式下，`[CQ:reply,id=…]` 解析为 `replyTo`；串里出现 reply 以外的 CQ 码（at、face、卡片、转发、markdown、媒体等）、不合规的方括号，或 `message` 与 `raw_message` 不一致时，入站消息带 `forwarded: true`，不写原文证据（失败关闭）。NapCat 不再把原始 CQ 串包成单个文本段，纯文本视图改为剥掉 CQ 码后的文本，与 OneBot11 一致（判定见 `src/protocol.ts` 的 `inspectCqString` / `isCqStringRelayed`）。
  - `@zhin.js/adapter-sandbox`、`@zhin.js/adapter-onebot11`、`@zhin.js/adapter-napcat`、`@zhin.js/adapter-discord`：核实入站转发 / 引用 / 卡片都不以纯文本段出现后声明 `inboundTextAuthoredBySender`。

- 637383b: 确认 / 取消词统一为一套词表，中英文都认、不分语言（zhinjs/zhin#1250 第 74 批）。之前至少 6 处各有一份词表，有的按提问语言分开（中文提问回 `yes` 不算确认），有的中英混收，有的只认一个词。

  - 新增导出（`@zhin.js/core`，经 `zhin.js` 再导出）：`isConfirmWord(text, options?)`、`isCancelWord(text, options?)` 与类型 `ReplyWordOptions`。匹配先做 NFKC（全角转半角）、去首尾空白、去掉末尾标点（`！!。.？?` 等）、不区分大小写，再整句比对——`我不确定`、`取消了吗` 都不是取消词。
  - 基础确认词：`确认` / `确定` / `同意` / `confirm` / `yes` / `y` / `ok` / `agree`；基础取消词：`取消` / `退出` / `算了` / `cancel` / `quit` / `exit`。是非答语 `是` / `好` / `true` 与 `不` / `否` / `拒绝` / `no` / `n` / `reject` / `false` 只在明确的是非问答里算（`{ yesNo: true }`：`confirm` 提问、布尔列表），普通对话里一句「不」或「no」不会被当成取消。选项序号 `1` / `2` 只在 `confirm` 提问与布尔列表里局部认。
  - 行为放宽：`confirm` 提问不再按提问语言区分回答（中文提问回 `yes`、英文提问回 `取消` 都有效；提问与提示文案仍用流程固定的语言），并新增 `确定`、`好`、`不`、`ok`、`算了` 等；`select` / `multiselect` / `number` / `list` / `text` 的取消词新增 `算了`，并接受全角、大小写与末尾标点；选项的名称与别名比对也做同样的规范化（`生产。` 选中「生产」）。普通 `select` / `multiselect` 只按名称、别名与序号匹配，不会因为选项名或别名在词表里就接受同类词（选项「好」不认 `ok`，选项 `N` 不认 `no`）。
  - 审批（`purpose: 'approval'`：普通审批、`humanOnly`、需主人、一次性确认）更严，只认明确答语，中英文不分提问语言：批准是 `确认` / `同意` / `批准` / `confirm` / `approve` / `yes`，拒绝是 `拒绝` / `否` / `no` / `deny` / `reject`，以及选项名与序号。`好`、`是`、`ok`、`y`、`true`、`确定`、`agree` 不再批准（之前英文审批认 `y`），按无效回答重问；`不`、`n` 也不再算拒绝。别名不再按语言分开，统一显示 `否 / no` 与 `确认 / yes`。回复 `取消` / `cancel` 等取消词仍算拒绝（现在与其他提问一样按取消离开，并回复「已取消。」）。
  - Agent 停止当前回合：`取消` 之外也认 `退出`、`算了`、`quit`、`exit` 及全角、大小写、末尾标点；`@zhin.js/agent/turn` 的 `isCancelIntent(text, commandPrefix?)` 新增可选参数，带命令前缀的取消词（如前缀为 `/` 时的 `/cancel`、前缀为 `#` 时的 `#取消`）按会话真实的命令前缀剥离后识别，不再写死 `/cancel`——命令前缀不是 `/` 的会话里，`/cancel` 不再停止回合（发 `cancel` 或带本会话前缀即可）。
  - 聊天重启 `restart` 的确认参数、功能自助 `功能 确认 <码>` 的确认子命令认所有基础确认词（如 `restart 确定`、`restart ok`、`功能 OK 123456`），仍需同一个人在同一会话、在时限内确认；`是` / `no` 等是非答语不算。
  - 插件：提醒创建（`@zhin.js/plugin-reminder`）只对等待中的补问回复判断取消，不再把命令参数当取消（之前 `remind create 十分钟后 取消` 会直接取消；现在 `remind create 明天9点 退出` 按正文「退出」创建）。提醒的补问与点歌选择（`@zhin.js/plugin-music`）之前只认当前语言的一个取消词（`取消` 或 `cancel`），现在不分语言都认上述取消词；回复文案仍用流程固定的语言。

- 49f9042: 统一显示语言类型、语言解析与列表分隔（zhinjs/zhin#1250 第 77 批）。

  - 新增：`@zhin.js/plugin-runtime` 导出 `formatList(locale, items, { separator? })`（`list` 默认 `、` / `, `，`comma` 为 `，` / `, `，`semicolon` 为 `；` / `; `；只拼接，英文不加 `and`），经 `zhin.js` 主入口与 `zhin.js/i18n` 再导出；`queryLocale()` 严格解析 `?locale=`；`projectLocale()` 从 `@zhin.js/core/runtime` 移入（core 不再导出）。
  - 命令的语言回退改走与消息相同的项目语言（先取 generation 投影的项目语言，再取根配置 `locale`）；之前命令只读根配置。消息自带的语言不合法时回退项目语言，而不是固定的 `zh-CN`。
  - Console 接口：`/conversations/workspaces/commands`、`/conversations/outcomes`、`/entries`、`/console/api/pages`、Console 首页与插件市场搜索的 `?locale=` 之前把非法值当作中文（或忽略），现在与任务、权限说明接口一样严格：不支持或重复的值返回 400（`invalid_locale`）。缺省行为不变。400 响应由 `@zhin.js/host-http` 新增导出的 `invalidLocaleResponse()` 统一给出（实例路由与插件市场共用，错误文案中英文一致：`locale 只能是 zh-CN 或 en（locale must be zh-CN or en）`；插件市场之前只有英文）。页面标题按 `titleI18n[locale]` 精确取值：`titleI18n` 的键只能是 `zh-CN` / `en`，不再按 `zh` / `en-US` 等前缀或其他键猜测。
  - 删除别名类型（不留兼容）：`@zhin.js/client` 的 `PluginUiLocale`（改为再导出 `@zhin.js/console-protocol` 新增的 `ConsoleLocale`），`@zhin.js/console-contract` 的 `PageKeywordLocale` 与 `DeclarativeUiLocale`（合并为本包零依赖的 `ConsoleLocale`），`@zhin.js/page` 对这两个类型的再导出；内部别名 `PlatformGuidanceLocale`、`CreateLocale`、`SandboxLocale`、`AdapterConsoleLocale` 一并删除。其余内联的 `'zh-CN' | 'en'` 改用 `Locale` / `ConsoleLocale`。
  - 语言判定改用 `resolveLocale()`：Agent 未执行工具提示与协作补充文案不再按 `en` 前缀猜测（`en-US` 之类的值回退中文；实际传入的都是已解析的语言）；系统提示的平台说明在缺少语言时改为中文（之前英文）；重启回执、消息结局文案、create-zhin、ICQQ 辅助脚本、成语接龙动作词同样改用统一解析。成语接龙的开局动作词（`chainStartAction`）之前把任何不以 `zh` 开头的值（如 `en-US`、`fr`）当作英文、给出 `pinyin` / `char`；现在只有 `en` 给出英文，其余不支持的值与缺省一样回退中文的「同音」/「同字」（`zh-CN` 与 `en` 不变）。B 站与掘金 Console RPC 删除各自的 `localeOf`。
  - 列表分隔统一用 `formatList`，输出不变：命令建议、回复兜底的工具列表、工具审批卡、群规豁免、账号命令字段、Console 提醒、地震订阅地区与数据源告警、游戏大厅、轮盘、文字冒险、猜词选项、内容审核动作、网络工具与 RSS 任务详情。`@zhin.js/command` 与 Agent 文案表中的分隔符条目（`suggestionSeparator`、`toolSeparator`、`listSeparator`、`detailSeparator`、猜词 `separator`）删除。

  `@zhin.js/console-ui`：仅补充 `ConsoleUiLocale` 与 `resolveConsoleUiLocale` 的说明注释（本地声明的理由、为何对浏览器语言标签保持宽松），行为不变。

- a05eb73: #1250 第 78 批：拒绝文案与「是不是全局主人」判定各收成一处。

  - `@zhin.js/permission`：拒绝文案的唯一来源。新增导出 `describeCommandDenial(permit, locale, options)`（命令被 `permit` 拒绝时的回复）、`describeGlobalOwnerRequired(locale, { privateChat, bindCommand, commandPrefix })`（需要全局聊天主人的能力：说明需要全局 owner 以及去哪里授予——Console「聊天角色」页，授予前先私聊发送「绑定 <码>」把聊天身份绑定到 Console 账号；还没有全局 owner 时私聊发送「认领 <码>」）、`describeConversationManagerDenial(locale)`（`canManageConversation` 的标准拒绝）与类型 `PermitDenialOptions`；`describeDeniedPermit` 新增第三个参数。`bind` 是普通命令：调用方给出 `bindCommand`（如 `CommandContext.formatCommand('bind')`）或实际命令前缀 `commandPrefix` 时，文案写出带前缀的「!!绑定 <码>」，都没有时注明「配置了命令前缀时带上前缀」（英文同步，并补「to a Console account」）。（不兼容）`describeDeniedPermit` 一律返回完整句子（如「此功能需要 zhin 角色。……」/ "This needs a zhin role. …"，原为「它需要 zhin 角色……」/ "it needs a zhin role…" 这样的句子片段），它也是 `CommandDispatchResult.denial.reason` 与命令反馈渲染器拿到的 `reason`；只有 `describeCommandDenial` 在前面拼上「没有权限执行此指令。」/「无法执行此指令。」（原为「没有权限执行此指令：……」「无法执行此指令：……」）。zhin 角色条件的拒绝不再点名缺的角色（原「需要你在本会话拥有 zhin 角色 {value}」），`owner@global` 改为全局 owner 说明。
  - `@zhin.js/command`：再导出 `describeConversationManagerDenial`（`zhin.js/command` 同样可用）。
  - `@zhin.js/core`：命令拒绝回复改用 `describeCommandDenial`（全局 owner 说明里的「绑定」带上本条消息实际的命令前缀）；`private()` 不满足时回复「此指令只能在私聊中使用，请私聊机器人发送。」（原为通用的「没有权限执行此指令。」）；消息结局 `permission_denied` 的发送者文案与命令拒绝同源（「没有权限执行此指令。」）；按钮 `permit` 不满足的回复改为「你不能使用这个按钮。<原因>」（原因是完整句子）。`usageSubjectFromMessage` 的 `owner` 改用 `isOwner()` 判定（行为不变）。（不兼容）删除 `MessageSender.isMaster` / `isTrusted`（无写入点；角色只读 `sender.chatRole`，判全局主人用 `isOwner()`）。
  - `@zhin.js/agent`：（不兼容）`RuntimeSenderRoles`、`TurnIntentSenderRoles`、`RuntimeManagementSenderRoles` 的 `{ isMaster, isTrusted }` 改为 `{ hostRole?: 'owner' | 'admin' | 'trusted' }`（宿主信任角色：`owner` 只给全局 owner，低层 owner 记为 `admin`）；删除 `ownerApprovalMessages.denied`、`managementMessages.denied`。主人命令 `approve …` 的拒绝改用全局 owner 共享说明（「绑定」带本账号命令前缀）；管理命令对无角色者回复共享的 `describeCommandDenial('trusted')`；`reset` 的拒绝也以这句开头（原「仅聊天角色 owner / admin / trusted 可用」），后面保留改发 /clear 的引导。主人判定统一走 `isOwner` / `hasChatRole`。
  - `zhin.js`：`config` 命令的 permit 改为 `owner@global` + `private()`（与命令内部 `senderIsGlobalOwner` 同一身份集合）：群里不是全局 owner 的人发送时不回复（结局 `permission_denied`），私聊里得到全局 owner 说明，全局 owner 在群里发得到「请私聊」提示。执行时授权器拒绝时回复与 permit 拒绝同一段文案（不再是「仅可在私聊中使用」变体），并像 `restart` 一样记 `permission_denied`（原因 `not-global-owner`）、群里静默。`restart` 与 `config` 的拒绝都改用全局 owner 共享说明，「绑定」带上实际命令前缀。「是否已有全局 owner」只剩一处判定（实例内部 `hasGlobalOwner`）。
  - `@zhin.js/console-protocol`：新增导出 `isGlobalOwnerGrant(grant)`、`hasGlobalOwnerGrant(grants)`；`@zhin.js/host-http`、`@zhin.js/gateway` 判 Console 全局所有者改用它们（行为不变）。
  - `@zhin.js/plugin-bilibili`、`@zhin.js/plugin-earthquake`：（不兼容）删除未被引用的 `SUBSCRIPTION_PERMISSION_DENIED_MESSAGE` 与 i18n 的 `denied` 键；群里无权订阅时改回复标准拒绝 `describeConversationManagerDenial()`。
  - `@zhin.js/adapter-icqq`：`icqq login` 的操作者判定改用 `@zhin.js/core` 的 `isOwner()`（行为不变）。

- 58ce469: #1250 第 80 批：小型去重，统一多轨实现。

  - **重试、退避与可中断等待**：`@zhin.js/plugin-runtime` 新增 `sleep(ms, signal?)`（中止时清理计时器并以 `signal.reason` 拒绝）、`parseRetryAfterMs()`（解析秒数与 HTTP 日期：接受小数秒、`.5`、`5.` 与前导 `+`；负数、`1e3`、`0x10` 等非法值返回 `undefined`，AI 路径遇到这类值退回普通退避）和 `computeBackoffDelay()`（指数退避，默认等量抖动，可选对称抖动比例），插件经 `zhin.js` 导入。AI Provider 重试、OAuth 刷新冷却、适配器启动重试、地震与网络工具插件的 HTTP 重试、B 站直播 / QQ 扫码 / Telegram 轮询 / 微信 iLink 的等待全部改用它们；`@zhin.js/kernel` 删除不支持中止的 `sleep`，`@zhin.js/ai` 不再导出 `computeBackoffDelay` / `parseRetryAfterMs`，地震、网络工具和微信 iLink 插件不再导出各自的副本。
  - **HTML 转义**：`@zhin.js/plugin-runtime` 新增 `escapeHtml()`（转义 `& < > " '`），AI 输出、Console 页面外壳、`segment.escape`、链接海报和日历回调页改用它；`@zhin.js/pagemanager` 不再导出自己的 `escapeHtml`。`@zhin.js/jsx` 因只依赖 IM 契约保留同一实现，由契约测试锁定一致。
  - **`MarkdownView`**：`@zhin.js/components` 的 `Markdown` 组件改名为 `MarkdownView`（`MarkdownProps` → `MarkdownViewProps`，主题组件名同步），与 `zhin.js/jsx` 输出 Markdown 消息段的 `Markdown` 标签区分，不保留旧名。
  - **会话键**：`@zhin.js/console-protocol` 新增四段会话键 `parseConversationSessionKey()` / `formatConversationSessionKey()` / `isHashedSessionKey()`，网关用量统计（`parseSessionKey` 改名为 `sessionAddressOf`；endpoint 段为空的会话键照常解析，三段键只给出 platform）、实例的聊天记录与收件箱校验、沙盒页面都改用它。功能会话键在 plugin-runtime 与 console-protocol 中各保留一份（两者都是零依赖契约），由契约测试锁定语法、转义与错误文案一致。
  - **聊天角色导出格式**：`@zhin.js/console-protocol` 新增 `CHAT_ROLES_EXPORT_FORMAT`、`CHAT_ROLES_EXPORT_VERSION`、`CHAT_ROLES_BACKUP_DIRECTORY_SEGMENTS`、`chatRolesBackupFileName()` 与 `isConsoleChatRolesExport()`，`zhin chat-roles export|import` 与实例的导出、导入和迁移前备份共用；实例导入现在与 CLI 一样要求四个列表都存在。

- 45dcb9e: #1250 第 84 批：收尾第 83 批（Agent 管理命令改为 Root 命令）的复审问题。

  - 命令只回应人：命令分发统一过滤非人类来源。消息的可信来源 `origin`（或没有可信来源时适配器自报的 `metadata.origin`）不是 `human` 时，这条消息不进任何命令——不执行、不回复无权限（permit 拒绝）、不给近似指令提示，对所有插件命令都生效；结局 `ignored_bot`（原因 `non_human_origin`，阶段 `command`）。过滤分两层：入站分类器判出的可信来源 `self` / `member` / `peer_bot` 在入站阶段就丢弃（结局 `ignored_self` / `ignored_bot`，阶段 `ingress`），中间件、事件处理器和命令都收不到；命令分发层的过滤是兜底，只对没有可信来源、靠 `metadata.origin` 自报的消息生效，这类消息中间件与事件处理器照常收到。「只回应人」只覆盖 PeerRegistry 里登记过的 zhin 机器人（以及出站台账认得出的本实例消息）：不在 PeerRegistry 里的第三方机器人会被分类器判成 `human`，命令照常响应。Agent 管理命令里各自的来源判断随之删除（结局由 `filtered_by_policy` 改为 `ignored_bot`）。
  - `@zhin.js/core`：新增导出 `isNonHumanOrigin()`（`@zhin.js/core/runtime`，Agent 入站复用同一判定）；`InboundOutcomeSink` 新增可选 `reportCount()`；`ImOperationResourcesInput` 新增可选 `conversationSequence`（这条消息在会话里的序号）。
  - 结局如实：指令什么都没返回、什么都没发，且执行期间自己记了结局时，分发层不再追加 `command_replied`（它的优先级会压过静默结局）。没有聊天角色的人发 `reset` 却没有清空时，结局记 `not_addressed`（原因 `clear_command`：群里未 @、AI 不回应他等）、`filtered_by_policy`（原因 `outbound_stopped`：控制面停了出站），直播间里记 `not_addressed`（原因 `live_room_clear`）；清空了但冷却期内没有再发确认时记 `cleared`。新增两条原因级结局说明（ADR 0061 表同步）。
  - 直播间里没有聊天角色的人发 `reset`：保持静默，不清空也不进 AI 回合（文档写明）。
  - `reset` 的清空路径带上这条消息的会话序号，发言闸门把截至这条消息的场景事件（如刚被禁言）折叠进来再判断。
  - 分发租约只给 Root 自己分发的 Root 命令操作（Agent 管理命令）：插件命令 / handler 的操作资源里不再有分发租约，深路径导入内部令牌也拿不到，无法钉住旧快照代。操作的 owner 由框架绑定，不由调用方自报：交给插件的消息视图只为它自己的作者打开 Host 资源，自称 Root（`owner: snapshot.root`）时这次操作没有任何 Host 资源；`CommandIndex.dispatch` 从来源消息读操作资源时改从命令作者的视图读取（在执行策略计数之前读取）。
  - 插件中间件 / handler / 按钮回调经 `CommandIndex.dispatch({ input, source: context.input })` 分发 Root 命令（项目自己的命令与宿主命令）照常执行，装不装 Agent 都一样，拿到的资源与直接发送一致（例如推理客户端），只是没有分发租约：消息视图经插件作者改绑（含 P → Q → Root、Root → P → Root 等多跳，记为第一个插件作者）时，Host 收到 `ImOperationResourcesInput.delegatedFrom`（新增可选字段）并只去掉分发租约。
  - 分发租约不靠令牌保密：Agent 管理命令只认**本 Host 实例**签发的租约端口，并由 Host 侧用真实快照存储再校验一次。`createHostOperationResources()`（`@zhin.js/agent/runtime`）返回值新增 `isDispatchLease(port)`，只认这个工厂实例自己签发的端口（登记在实例私有的 WeakSet 里，不再是模块级登记：插件自己调用公开的 `createHostOperationResources()` 签出的端口不算）；`RuntimeManagementCommandHost` 新增必填 `isDispatchLease`，Agent Host 把自己那个实例的判定传给 `createRuntimeManagementCommands()`。`AgentRuntime` 新增 `ownsLease(lease)`，`AgentTurnIngressRoute.runManagementOperation()` / `clearAsCommand()` 用它校验命令交来的租约属于这个 Root 的真实 SnapshotStore，不属于就拒绝。调用方经显式 `operation` 自造资源视图、对租约令牌（id 可读）回答 `has` / `use` 的，拿不到租约；没有 Host 资源时同样不执行。需要分发租约的 Agent 管理命令（`models` / `health` / `tree` / `fork` / `compact` / `reset`）经插件转发（或自造 `operation`）时不执行，回复中英文提示请用户直接发送该命令（带这条消息的命令前缀，如「请直接发送 /reset。」）。
  - `CommandIndex.dispatch`：调用方没传 `commandPrefix` 时用来源消息自身的 `commandPrefix`（帮助文本、命令里的 `formatCommand` 都带前缀）；显式传入消息自身的 `snapshot` 与不传等价——同样校验命令表、按 endpoint 过滤被关插件的命令（ADR 0050，之前显式传入会绕过）、拿到同样的资源；从来源消息读操作资源在执行策略计数之前，读取失败不占冷却额度。
  - 结局如实：经插件转发（来源为框架消息、未传 `operation`）的命令以 UserFacingError 拒绝时，`CommandIndex.dispatch` 自己记这条消息的结局 `refused`（原因为命令的拒绝码，如 `direct_command_required`，阶段 `command`），不再只剩中间件的 `handler_replied`。`dispatch` 返回的 `value` 就是给用户的回复（含拒绝提示），中间件必须把它回复出去（文档示例改为 `return result.value`）；中间件不回复时用户收不到提示。`@zhin.js/feature-kit` 新增内部钩子 `operationInputOutcome` / `reportOperationInputOutcome()`，由框架消息实现。
  - `createRuntimeManagementCommands()` 必须配合 Host 资源（同一个 `createHostOperationResources()` 实例的 `im` 端口与 `isDispatchLease`）。没有 Host 资源时（嵌入方没接），需要租约的管理命令即使用户直接发送也不执行，回复「管理命令在此实例不可用。」/「Management commands are not available on this instance.」，结局 `refused`（原因 `management_unavailable`，新增原因级结局说明，ADR 0061 表同步），不再误答「不能经插件转发执行，请直接发送」。

### Patch Changes

- 7f39b10: feat!: 出站模板占位符重组为分组字段，并按发送账号渲染命令前缀、菜单与命令写法（#1250 第 70 批）

  **不兼容变更**：`TemplateContext` 字段重组，旧的顶层占位符 `${adapter}`、`${endpoint}`、`${endpointId}`、`${kind}`、`${conversationId}`、`${content}`、`${segments…}`、`${messageId}`、`${timestamp}`、`${mentioned}` 不再展开，会原样发出。所有占位符都至少两段，不再和配置加载时的环境变量引用（单个名字的 `${NAME}`）冲突。

  - `@zhin.js/plugin-runtime`：`TemplateContext` 改为分组——`bot`（`adapter`、`endpoint`、`endpointId`、新增的 `prefix` 与 `menu`，新增导出类型 `TemplateBot`）、`conversation`（`kind`、`id`）、`sender`（`id`、`name`、`roles`）、`message`（`content`、`segments`、`id`、`timestamp`、`mentioned`）与新增的 `command`（发出消息的插件自己的命令在该账号下的写法，`${command.checkin}`、`${command.group.kick}`，命令名里的 `-` 写成 `_`，新增导出类型 `TemplateCommandPaths`）。由事件触发、没有入站消息的发送，由发送方插件经 `incoming.sender` 传入事件主体。
  - `@zhin.js/core`：出站渲染按新结构填值；`${bot.menu}` / `${command.*}` 按这次发送的语言（`SendRequest.locale`，`$reply` 带入站消息的语言）取菜单关键词，没有时用项目语言，与入站 `message.commandMenu` / `formatCommand` 一致；`menuKeyword: false` 时 `${bot.menu}` 原样保留并按代告警一次（`reason=menu_disabled`）；`bot.prefix` / `bot.menu` 用与入站命令派发同一个 MessageDispatcher（同一个前缀解析器，含 `ImRuntime` 的 `commandPrefix` 覆盖）计算，只有文本含 `${` 时才计算，`${command.*}` 只在文本写了它时才列命令。模板仍是白名单路径替换、单次扫描；`command` 数据冻结、只有数据属性、不含其他插件的命令。
  - `@zhin.js/plugin-group-suite`：**不兼容变更**——入群欢迎语与问答回答改用出站模板占位符，旧的 `{name}`、`{id}`、`{sender}`、`{sender.id}`、`{time}`、`{date}` 不再展开，会原样发出。欢迎语写 `${sender.name}` / `${sender.id}`（新成员作为数据传入，昵称里的占位符不会被展开）、`${bot.menu}`、`${bot.prefix}`、`${command.*}`；问答回答另可写 `${now.time}`、`${now.date}`（由插件按提问者语言填写），正则捕获组 `$1`–`$9` 作为不受信任内容发送，不会被当成模板。账号配置了命令前缀而欢迎语直接写「帮助」「菜单」「help」「menu」时，在该账号第一条群消息时打一条 warn（只对本插件实际负责欢迎的群：在 `welcomeConversations` 内、且未由 Agent 会话欢迎接管）。欢迎语与已存问答里的旧占位符（`{name}`、`{sender.id}`、`{time}`、单段 `${menu}` 等）首次用到时按账号与文本各告警一次并给出新写法，只告警，不兼容、不迁移。
    - 回显用户数据的命令回复不再把数据当模板展开：teach / teach-regex 的确认、teach-list、forget、keyword-add / keyword-list / keyword-remove、积分与消息排行、mypoints、mystats 里引用的问题、回答、关键词、昵称与正则错误信息作为不受信任分段发送，按存储原样显示（此前教 `你好|你好 ${sender.name}` 的确认会显示「你好 Admin」）；只有插件自己的文案是模板。
    - **公开导出的返回类型变化**：`tryTeachReply` 由 `Promise<string | null>` 变为 `Promise<SendContent | null>`；`teachAdd`、`teachList`、`teachForget`、`myPoints`、`pointsRank`、`statsRankText`、`myStatsText` 由 `Promise<string>` 变为 `Promise<SendContent>`（引用用户数据时是含不受信任分段的数组）。直接调用这些函数的代码需按 `SendContent` 处理，或交给 `$reply` / 出站链发送。
  - `@zhin.js/agent`：Agent 会话入群欢迎（ADR 0037）的 `{nickname}` / `{group}` / `{rules_url}` 填入的值作为数据（`WelcomePart` 文本段新增可选 `literal: true`，发送时为不受信任分段），昵称里的 `${bot.menu}` 等不再被展开；运营者写的其余文本仍是出站模板。
  - `@zhin.js/testing`：`PluginTestKit` 与 `zhin start` 一样安装出站模板 Host（测试自己提供时不覆盖）。
  - `@zhin.js/gateway`：群欢迎用途页的提示改为新占位符写法。

- 50b577d: #1250 第 75 批：群里无权限者发确认 / 审批 / 管理类命令时，机器人不回复、不执行，避免旁人乱操作刷屏；私聊照旧回复无权限原因，有权限的人操作出错（确认码过期、格式不对等）照常提示。这些拒绝都记为入站结局 `permission_denied`（群里 `reply: no`，私聊 `reply: yes`），Console「消息结局」可查；原有审计照常写。

  - `@zhin.js/agent`：Agent 管理命令（`models`、`tree`、`fork`、`compact`、`reset`、`ai.health`）对非主人 / 受信任用户、审批卡命令 `approve <id>` / `deny <id>` 对不在审批人名单且不是能结算该自我变更卡的全局主人、主人命令 `approve …` 对非全局主人（全局主人在群里发仍提示改用私聊）、群规命令 `rule approve|reject|disable …` 对非群管理员 / 非审批人：在群聊与频道里不回复，消息在入站管理阶段终止，不会再进入 AI 回合（模型不会代为回答「没有权限」）；私聊回复不变。群规命令在频道等非群会话、或群规不可用时也先判审批人：非审批人静默，只有审批人收到「只能在对应的群里用」「群规不可用」。`rules` 列表、`memory` / `forget` 仍对所有人开放。`RuntimeManagementDeps`、`ImApprovalCommandInput`、`GroupRuleCommandInput`、`OwnerApprovalCommandContext` 新增可选回调 `onUnauthorized(reason)`：处理器在回复是「无权限拒绝」时调用它（返回的文案不变），由入站阶段决定群里静默、私聊回复。
  - `@zhin.js/agent`（不兼容）：删除只为兼容保留的 `ingressMessages.cleared` 键（清空确认文案只在清空命令里使用）。
  - `@zhin.js/core`：别人提问的确认 / 选择按钮被旁人点击时，群里不再回复「交互已过期」（提问仍属于被提问的人，结局 `permission_denied`，原因 `interaction_not_own`）；旁人打字回答本来就不会被当成回答，现有测试锁定。带 `permit` 的按钮被不满足条件的人点击时，群里不再回复「你不能使用这个按钮」，私聊照旧说明。提问结束后 10 分钟内（最多记 512 个按钮）仍记得它是问谁的：旁人在群里点已结束提问的按钮也不再回复「交互已过期」，被提问的人自己点仍提示过期，记录过期或被挤掉后按原样提示。插件命令的 `permit` 不满足、且不满足的是对发送者的条件（zhin 角色、`platform:*` / `platform-role:*` / `platform-permission:*`、`user(…)`、插件自定义 permit）时，群聊 / 频道里不再回复「没有权限执行此指令」（也不调用自定义命令反馈渲染器），结局 `permission_denied` 记 `reply: no`；场合条件（`private()`、`group()` 等）与机器人自身条件（`bot:*`）照常回复，例如 `config` 在群里仍对所有人回复。不新增公共导出。
  - `@zhin.js/command`：命令被拒时，若最先不满足的是场合或机器人条件、而发送者也不满足某个对发送者的条件，拒绝结果改为指名后者（`denial.permit`），使群里对无权限者静默；例如 group-suite 的 `teach`（`group()` + `trusted`）被不受信任的人在私聊里发时，回复改为说明需要 zhin 角色。
  - `zhin.js`：聊天 `restart` 对非全局主人在群里不回复（审计原因 `not-global-owner`）；另一位全局主人替别人确认他发起的重启时，审计与结局原因记 `confirmation-not-own`，但他有权限，群里照常提示「没有待确认的重启」；主人自己的确认过期或参数不对照常提示。`功能` / `角色` 自助在任何范围都没有 admin 时先按 `not-admin` 拒绝（`角色` 的用法错误、找不到人等格式类拒绝不再在群里回复无权限旁人），该范围没有 admin、角色不足以授予 / 撤销（`not-admin`、`role-denied`、`owner-denied`、`peer-denied`），或确认码属于别人（新拒绝原因 `confirm-not-own`；确认者本身是全局 admin 时照常提示）时，群里不回复，私聊照旧说明；有 admin 的人的用法错误、确认码过期等仍回复。不新增公共导出。

- d3aae4d: #1250 第 81 批：失败、拒绝、限流文案统一用 `createMessages` 中英双语目录，并在 ADR 0061 §1.8 写明三类失败文案（聊天失败话术、消息结局模板、命令反馈）各自的界面与边界。

  - `@zhin.js/core`：消息结局模板（`formatMessageOutcome`）改由 `createMessages` 渲染，加载时检查中英文占位符一致；缺值仍显示 `—`，文案不变；模板用到 `MESSAGE_OUTCOME_PLACEHOLDERS` 以外的占位符时加载即报错；原因级模板只按自有键查找，`reason` 为 `constructor` 等原型键时回落到码级模板，不再抛错。出站媒体被拒时的占位文本（来源不被允许 / 地址不被允许）合成一个目录；`record`（语音）段在来源被拒时显示「[语音未发送：媒体来源不被允许]」/ "[audio not sent: media source not allowed]"（原为「附件」/ "attachment"）。
  - `@zhin.js/agent`：模型没写出可见回复时的英文兜底按被拒工具数量用单复数（一个工具为 "The required tool `x` was denied and did not run"，原为 "tools … were"）；中文不变，`/clear` 照写（它不看命令前缀）。回合末「操作未执行」说明、后台协作的失败 / 停止 / 补充行改用 `createMessages`，文案不变。（不兼容）删除 `@zhin.js/agent/runtime` 的导出 `renderTriggerError()` 与内置的「❌ AI 处理失败: {error}」模板（生产路径本就不会用到它）：回合失败的聊天回复只经 `renderChatTurnError()`，配置了 `ai.trigger.errorTemplate` 时照旧替换 `{error}` 发出（错误信息里的 `$&`、`$'` 等按原文插入，不再被当作替换模式），未配置时是聊天失败话术。

- 74eb13a: 「这条消息是不是命令」只有一套判断，游戏短口令改走命令系统（#1250 第 82 批）。

  - AI 入口（触发匹配、插话判断、直播间、群聊合并窗口）判断「命令样消息」统一为：该消息所在适配器 / 账号的真实 `commandPrefix`（非空时）加上 `ai.trigger.ignorePrefixes`（默认 `/`、`!`、`！`）。`commandPrefix` 为 `''` 时不加入，不会把所有消息都当命令；配置了 `ignorePrefixes` 时替换默认三项，但真实前缀始终算命令。消息只有在没有命令认领后才会进入 Agent，这里只决定「未被认领的命令样消息」不当 AI 消息、不进合并窗口。
  - 合并窗口去掉写死的 `/^[/#]/`：被 @ 后的内容（`@bot /status`）也走同一判断；`#` 只有是该适配器的命令前缀时才算命令（原始消息以 `#` 触发前缀开头时照旧不进窗口）。
  - 行为变化：适配器 `commandPrefix` 为 `#` 等时，以该前缀开头而没有命令认领的消息不再被 `#` 触发前缀交给 AI。
  - `@zhin.js/agent/runtime` 的 `hasIgnoredTriggerPrefix(text, trigger, commandPrefix)` 新增必填参数 `commandPrefix`（不兼容）。
  - 游戏短口令（`21点 开始`、`接龙 继续`、`猜拳 石头`、`轮盘 加入`……）不再由各游戏的 `middlewares/*-alias` 入站中间件接管，改为命令自身的 `match`（`gameCommandMatch()`：整句正好是口令，或口令加一个该游戏认识的动作词）。删除 `@zhin.js/game-kit` 的 `defineGameCommandAliasMiddleware()` 与类型 `GameCommandAliasRoute`，以及 10 个游戏的 `middlewares/*-alias`，不留兼容。
  - 行为变化（更一致）：短口令现在照常经过指令前缀、permit、冷却与结局记录；不再无条件剥掉开头的 `/`——适配器配置了 `commandPrefix` 时要带该前缀，未配置时 `/21点` 不再是命令。
  - 新增 `二十一点` 短口令；`二十一点 开会`、`21点 开会`、`接龙 今天天气不错` 这类聊天不是命令（旧中间件对 `21点 <任意词>` 会接管）。21 点新增动作 `要牌` / `停牌`（`hit` / `stand`）。
  - `@zhin.js/game-kit`：新增 `gameCommandMatch()`、`gameCommandAction()`、`normalizeBjAction()`、`gameActionWords()` 与类型 `GameActionTableId`；删除 `isTttAction()`、`isAdvAction()`、`isRpsAction()`、`isGuessAction()`、`isDiceAction()`、`isChainAction()`、`isRiddleAction()`（只供已删除的别名中间件使用）。21 点不再各写两份动作归一化，统一用动作表。
  - 合并窗口：`/` 开头（原始消息或被 @ 后的内容）始终不进合并窗口，即使 `ignorePrefixes` 改成了别的（如 `['~']`）、适配器前缀也不是 `/`——`/` 是各平台通用的斜杠命令记号，这样的消息单独成一轮，不与相邻消息拼成一句。只影响合并窗口，不影响 AI 触发判断。
  - 游戏进行中发本游戏的命令口令不再被当成作答：猜谜进行中发 `猜谜` / `猜谜语`、接龙进行中发 `接龙` / `成语接龙`（及口令加已知动作）会交给命令（回帮助），不当谜底 / 成语，不扣失误、不判负。判断按该会话真实的指令前缀：配置了 `/` 时 `/猜谜` 是命令、裸 `猜谜` 仍是作答。`@zhin.js/game-kit` 新增 `routesToGameCommand(input, pattern)` 供自由文本作答的中间件使用。
  - （不兼容）`@zhin.js/game-kit` 的游戏定义（`RuntimeRegisteredGame` / `defineGame()`）删除 `commandPrefix` 字段：各游戏写死的 `'/21点'` 一类值不再存在，入口只由 `commandPath` 与命令系统决定。原值去掉 `/` 后并入各游戏的 `aliases`（`骰子`、`地牢`、`猜数`、`接龙`、`轮盘`、`猜拳`、`冒险`、`井字棋`、`猜谜`），`排行 骰子`、`游戏大厅 骰子` 照旧能找到游戏。
  - 游戏大厅 AI 工具 `game_catalog` 的 `startCommand` 不再是写死 `/` 的 `/猜数 开始`：改用与 `games` 命令同源的命令索引渲染（`GameIndex.formatCommand`），工具调用没有会话前缀，因此不带前缀（如 `猜数字 开始`），工具说明提示模型在配置了指令前缀的会话里加上前缀；拿不到命令索引时退回 `commandPath`（如 `guess 开始`）。`toGameCatalogEntry()` 新增可选第二参数。
  - 各游戏 README 的命令示例注明 `/` 只是示例前缀、按适配器 `commandPrefix` 书写，并把已不存在的 `/游戏` 改为 `游戏大厅`；`docs/ai` 注明与 `commandPrefix` 相同的触发前缀（如 `#`）不再生效。

- a5ac09e: #1250 第 85 批：收紧入站路由与 Agent 管理命令的分发租约。

  - `ingressRouteToken` 改为 Root 私有 token（`createRootPrivateToken`）：插件作用域 `use` / `has` 读不到它，运行时快照的公开资源里也没有它。IM 运行时改经 Root 的真实快照存储按消息租约读取：`resolveIngressRoute(snapshots, lease)`（签名变化，原来是 `resolveIngressRoute(snapshot)`）；`executeInboundTurnSpine` 不再从快照公开资源回退读取路由，只用 `envelope.ingressRoute`。
  - 令牌下承载的也只是入站钩子的窄外观：新增 `createIngressRouteFacade(route)`（`@zhin.js/core/runtime`），返回冻结对象，只有绑定到路由的 `preRoute` / `shouldRouteBeforeDispatch` / `route`；Agent Host 不再提供 `AgentTurnIngressRoute` 对象本身，路由的选项（Agent 运行时、快照存储）与 `clearAsCommand` / `runManagementOperation` 都不经令牌暴露。`AgentTurnIngressRoute` 的选项改为 ECMAScript 私有字段（`#options`）。
  - 纵深防御：`AgentTurnIngressRoute` 的 `route` / `preRoute` 只处理 Root 真实快照存储签发且仍有效的租约（`AgentRuntime.ownsLease(lease) && lease.active`）；伪造或他人的租约不路由（返回 `false`，静默，记一条 warn 日志），伪造消息无法借此执行清空等操作。
  - 分发租约只认本 Host 分发交出的：`createHostOperationResources()` 返回值新增 `holdsDispatchLease(lease)`（只认本工厂签发的租约端口 `retain()` 交出的租约），`AgentTurnIngressRoute` 新增可选项 `holdsDispatchLease`；管理路径除了用真实快照存储校验，还要求租约是本 Host 分发交出的，直接从快照存储 `acquire()` 的租约不执行。**行为变化（嵌入方）**：自行装配时必须把同一个 `createHostOperationResources()` 实例的 `holdsDispatchLease` 传给 `AgentTurnIngressRoute`，不传时 `/models`、`/health`、`/tree`、`/fork`、`/compact`、`/reset` 一律以 `dispatch_lease_rejected` 拒绝；`runManagementOperation` 收到没有 `retainLease` 的分发时也同样拒绝（与 `clearAsCommand` 一致）。校验抛错时，已 retain 的租约在抛出前释放。
  - Host 侧拒绝租约时不再抛普通错误：以 UserFacingError 拒绝（结局 `refused`，原因 `dispatch_lease_rejected`），回复「这条管理命令没有通过本实例 Agent Host 的分发校验，没有执行。」（英文同义）。
  - `createRuntimeManagementCommands()` 新增可选项 `hostResourcesInstalled`：Host 接好操作资源时传 `true`（`zhin start` 装配的实例已传），调用方自传的 `operation` 即使不提供任何资源，管理命令的结局也是 `direct_command_required`（之前误报 `management_unavailable`）。`imOperationResourcesToken` 是 Root 私有 token，不在运行时快照的公开资源里，所以由 Host 显式声明，而不是从快照判断。
  - 结局说明新增原因级模板 `refused` / `direct_command_required` 与 `refused` / `dispatch_lease_rejected`，ADR 0061 表同步；`docs/ai/agent.md`（中英文）补充说明。

- 884d827: 确认 / 取消词规范化去掉末尾标点与空白时改为逐字符从末尾扫描（线性时间），不再用 `[...]+$` 正则，避免一长串空白后接其他字符时回溯变慢（CodeQL：多项式正则）。
- Updated dependencies [0899424]
- Updated dependencies [7f39b10]
- Updated dependencies [50b577d]
- Updated dependencies [49f9042]
- Updated dependencies [a05eb73]
- Updated dependencies [ee51324]
- Updated dependencies [58ce469]
- Updated dependencies [45dcb9e]
  - @zhin.js/im-contract@1.3.1
  - @zhin.js/adapter@1.6.0
  - @zhin.js/plugin-runtime@1.5.0
  - @zhin.js/command@1.5.0
  - @zhin.js/permission@1.3.0
  - @zhin.js/kernel@1.6.0
  - @zhin.js/jsx@1.1.16
  - @zhin.js/feature-kit@1.1.21
  - @zhin.js/handler@1.1.22
  - @zhin.js/component@1.2.2
  - @zhin.js/middleware@1.1.22
  - @zhin.js/schedule-feature@1.1.21

## 1.13.1

### Patch Changes

- 23eb6ef: 前几批审查遗留的低危项（#1250 第 56 批）。

  - **移除工具预执行**（ADR 0067 遗留）：`preExecutable` 工具原先在模型调用前被执行，输出作为「Pre-fetched data」注入提示词，不经工具运行时、不记来源。Plugin Runtime 路径本就不保留这个标记，只有旧的 `ZhinAgent.process` / `processTurn` / `processStream` 能走到，而这条路径没有来源门禁，因此直接删除该机制：回合不再注入预取数据；`@zhin.js/agent/tool` 的 `planToolRun()` 与 `ToolRunPlan` 已弃用、不再起作用（不执行任何工具，总是返回空的预执行结果），下一个 minor 删除；`AgentTool.preExecutable`（`@zhin.js/ai`）、`Tool.preExecutable` 与 `SceneManagementMethodSpec.preExecutable`（`@zhin.js/core`）保留为 `@deprecated`、不再起作用，成员列表 / 场景信息工具不再标记它。`ai.agent.preExecTimeout` 改为已弃用键（启动告警、`zhin config check` 报告、`--fix` 删除），从 `@zhin.js/runtime` 的配置 schema 与默认配置中移除。
  - `TriggerTimeoutError` 合并为一个类：`@zhin.js/agent/runtime` 重新导出 `@zhin.js/agent/turn` 的实现，工具运行时把入站超时正确认作 harness 错误。构造函数以超时毫秒数为主（`new TriggerTimeoutError(60000)`），旧的 `(sessionKey, timeoutMs)` 写法仍可用（已弃用），消息统一为「AI 处理超时（Nms）」。
  - 网络请求被重定向到不允许的地址，或重定向那一跳出现其他网络错误（DNS 解析失败、TLS 证书主机名不符等）时，错误原因改为固定文案，不再带出重定向目标的主机名或解析出的地址（原因只写 debug 日志）；首个 URL 的错误原因不变。
  - `zhin update` 的 pnpm overrides 同步（`@zhin.js/gateway`，`zhin update --dry-run` 的 `@zhin.js/cli` 同步一致）：`pnpm-workspace.yaml` 中值为 YAML 块标量（`>-` / `|`）、带锚点且被别名引用、或本身是别名的 Zhin 条目，一律列为「需要手动修改」并给出文件行号，不再自动剪下（块标量原先会多剪下一条，锚点剪掉后别名悬空）。
  - 协作：有协作的根回合在流式回复的每次中间更新和收尾时都过滤 `[[no_reply]]` 标记（含大小写、反引号变体；生成中结尾可能成为标记的残片先暂缓发出，只暂缓最后一个已删标记之后新增的内容；只剩空白的段在生成中也先暂缓，前导空白加纯标记的回答不再发出空白消息），已发内容不被改写，不会因前缀变化被平台流拒绝；actor 回合结束和根回合结束后迟到的委派读取不再登记，结果邮件立即照常处理，不再空等 120 秒。

## 1.13.0

### Minor Changes

- 1414572: 协议端自己端口上的媒体地址不再因端口限制被拒（#1250 第 48 批端口限制的后续）。

  - 端点的 `inboundMedia` 新增可选 `origins()`：声明 Endpoint 配置的协议端地址（`http(s)://` 或 `ws(s)://`，后者按同主机同端口的 `http(s)://` 处理）。`roots()` 改为可选，只声明 `origins()` 的端点同样有效。
  - `fetchPublicMediaBytes()`（kernel）新增 `trustedOrigins`：URL 本身就在其中某个 origin 上（scheme、主机、端口完全相同）时，这个 origin 内的各跳不受默认端口限制；从别处重定向进来、或重定向到别的端口，仍只认默认端口。私网 / 回环、scheme 与 DNS 固定检查照旧。
  - 适用范围：协议端部署在**公网**主机的非默认端口上。协议端与实例同机或在内网时，地址因私网规则被拒，与本次无关；识图下载仍只走 https，平台语音链接允许 http。
  - 入站识图与平台语音转写会带上产出端点声明的 origin；用户输入的地址（`[audio:URL]`、`voice_stt`）不受影响。
  - Satori、Milky 声明 `baseUrl`；OneBot11、NapCat 的正向 WebSocket 声明 `url`，NapCat 的 HTTP 方式声明 `http_url`；反向连接没有配置地址，不声明。

### Patch Changes

- 7131501: 出站 / 入站媒体下载只连默认端口（#1250 第 48 批，第 46 批安全审查 L3；**行为变化**）。

  - `fetchPublicMediaBytes()`（kernel）与 `fetchOutboundMedia()`（core）默认只接受 https 的 443，以及 `allowHttp` 时 http 的 80（URL 不写端口或写默认端口都算）；其他端口（如 `https://public-host:22/`、`:8443`、`:0`）一律拒绝，重定向的每一跳同样检查，防止借实例对任意公网主机和端口发起 TLS 握手做端口探测。
  - 被拒时沿用 `blocked` / `outbound_media_url_blocked`，附 `reason: 'port'`（`PublicMediaFetchResult` 与 `OutboundMediaFetchError` 新增可选 `reason`，日志行带 `reason=port`）；说明文字和日志只含主机名，不含完整 URL。
  - 新增可选参数 `allowedPorts?: readonly number[]`（`PublicMediaFetchOptions` / `OutboundMediaFetchOptions`）用于注入额外端口；只对首个 URL 的 origin（scheme、host、port 都相同，`allowHttp` 时的 http 同样）生效，重定向到其他 origin 仍只允许默认端口；默认不放开，不提供配置项。
  - `ai.imageStorage.publicBaseUrl`（R2）带非默认端口时，启动时直接报错（`imageStorage.publicBaseUrl must use the default HTTPS port 443`），不再等到发布的图片逐张被拒。
  - 入站识图 `fetchUrlAsBase64()`（agent）与语音转写下载随之生效；语音下载失败日志的 `reason` 为 `blocked:port`。

  **可能出现回退的场景**：公网部署的协议端（OneBot / Satori / Milky 等）在非默认端口上提供语音或文件服务；自建图床使用非默认端口；R2 `publicBaseUrl` 带了端口。这些下载现在会被拒绝。排查：媒体下载日志里出现 `reason=port`（`outbound_media_url_blocked`），或语音下载日志里出现 `blocked:port`。协议端可信来源（为平台自带地址放行端口）的支持会在后续 PR 补上。

- 257d289: 等待中的提问不再吞掉消息（#1250 `interaction-prompt-swallows-messages`，ADR 0061 决定 11 修订）：`select`、多选、数字、列表提问认取消词「取消」「退出」「cancel」「exit」「quit」（中英文通用，提示里写明「回复『取消』退出」；列表回复恰好是一个取消词时按取消处理，多项里的「取消」仍是数据；带校验规则的 `text` 在回答没通过校验时也认取消词），取消后 `ask()` 以 `UserInteractionCancelledError` 结束并回复「已取消」；等待期间被问者发了能匹配到指令的消息或带图片 / 文件 / 语音 / 视频的消息（单独 @ 机器人不算退出：有的平台必须 @ 才投递或把回复当作 @，「@机器人 3」这类无效回答照样重发提问；去掉开头 @ 后能匹配到指令才退出；指令匹配同样检查 `adapter` 限制；已收下的有效回答不会被顶掉），提问结束、回复一次「已退出上一个选择」（每人每分钟最多一次），这条消息按正常流程处理；其余无效回答限频提醒（每次提问最多 2 次、间隔至少 20 秒），不再静默等待。

  提问超时、取消、被打断、被顶替不再记成 `internal_error`（#1250 `interaction-timeout-reported-as-internal-error`）：入站结局新增 `interaction_timeout` 与 `interaction_cancelled`，日志为 INFO，不算故障；指令阶段的结局记下提问方插件，诊断里不算一次指令执行，被新提问顶替时说明「被新提问替代」。Agent 工具审批的提问被取消或打断时按用户拒绝处理；提醒插件把被打断的提问当作已结束。

- Updated dependencies [7131501]
- Updated dependencies [1414572]
- Updated dependencies [257d289]
  - @zhin.js/kernel@1.5.0
  - @zhin.js/adapter@1.5.0
  - @zhin.js/command@1.4.2

## 1.12.0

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

- 4ff83f3: 命名空间下的参数指令、超过 10 项的选择、猜谜与地牢远征的入口（#1250 第 37 批）。

  - `command-namespace-param-commands-swallowed`：路由顺序原先是「所有静态路由先于所有带参数段的路由」，于是只要有一条更短的静态路由（例如另一个插件或根项目里的 `60s`）能匹配开头，`60s fanyi 你好`、`60s douyin`、`60s fuel 四川` 就会被它吃掉，无参数的指令又会忽略多出来的词，日志照样是 `command_replied | executed`。现在按字面路径长度优先：字面词更多的路由先匹配，字面长度相同时静态路由仍先于参数路由。`<命名空间>` 与 `<命名空间> --help`（以及任意指令组的 `<组> --help`）列出该组下发送者能用的全部指令；某条指令的 `--help` 也列出它下面（至少多一个字面词）的子指令，参数指令不会把自己列进去。插件的 `commandNamespace` 与它自己的指令同名（命名空间 `60s` + 指令 `60s` → `60s 60s`）时，实例启动时记一条 `command_namespace_collision` 警告。
  - `select-over-10-options-no-buttons`：core 不再只给 ≤10 项的 `select` 生成按钮，所有选项都交给端点；选择提示改为「回复序号或选项名称。」，不再声称「可以点击按钮」。适配器能力画像新增可选的 `segments.interactiveLimits.maxButtons`（`@zhin.js/adapter` 新增类型 `AdapterInteractiveLimits`）：原生按钮的端点超过上限时，前 N 项保留按钮，其余选项改成紧挨按钮的序号列表（回复序号或名称照常生效；整块键盘一起登记序号，列出的序号接在按钮之后，回复「1」仍是第一个按钮）；纯文本端点照旧降级为序号列表。QQ 官方、Discord、Slack 声明 25，Telegram 声明 100；Sandbox 不设上限，按钮较多时在气泡内滚动。`@zhin.js/core` 新增导出 `resolveOutboundMaxButtons()` / `applyOutboundButtonLimit()`。该字段与 Sandbox 全能力 ADR 草案 P3 的 `interactive` 对象形式（`{ buttons: { maxTotal } }`）对应：`maxButtons` 将折进 `maxTotal`，字符串形式的 `interactive` 继续作为简写有效；本批不新增 `select` 段。
  - 猜谜（字谜 / 猜成语）：直接回复「提示」「跳过」「结束」（以及 hint / skip / end）按对应操作处理，卡片上写明可以这样回复。提示给出真实信息：成语给第 1 个字，字谜给包含答案的 4 个候选字；提示扣 3 分（分数不会低于 0）、不再清零连击，每局最多 3 次（分数为 0 时提示也不是无限免费）。「结束」（按钮或 `猜谜 quit`）公布当前题的答案并结算本局（已答题数、得分、最佳连击）。题库去掉重复的标点（「……活下去。。」）。
  - `dungeon-entry-unhelpful`：`dungeon` / `地牢远征` / `地牢` 不带参数且当前频道没有队伍时显示帮助与开局方式（`dungeon start`）；指令新增别名「地牢」。群里的卡片是整个频道共用的，所以所有人看到同一套按钮、同样的序号（大厅：加入队伍 / 准备 / 开始远征 / 解散队伍），非队长点「开始」或「解散」会收到明确的拒绝；大厅里提示其他人回复「加入队伍」入队。结束远征先要求队长确认：确认请求记录在新的会话版本上，只有这张确认卡（或队长在它仍是最新状态时回复「确认结束」/ 序号）能结束远征，队伍之后有任何动作或选择「继续远征」都会让它失效；结束后给出结算（到达层数、清理房间数、队伍金币）。「你是不是想用」在指令名都不相近时也和插件显示名比对（带指令前缀时 `地牢探险` → 显示名为「地牢远征」的插件）；没有前缀（私聊、@机器人）时只按前一半逐字相同放宽的匹配要求这一半至少 4 个字，`天气不错`、`天气` 这类聊天不会被显示名「天气预报」截走。
  - `60s-gold-currency-mixed`：金价按接口返回的单位写货币符号（美元用 `$`、人民币用 `¥`，其他币种不加符号）。

- 4bd5b64: 入站消息里的本机路径不再绕过文件策略被 Agent 读盘（#1250 第 44 批）。

  - Agent 只读一种入站本机路径（`MediaRef kind: 'path'`，包括平台引用物化出的路径）：产出这条消息的端点在 specification 里声明了入站媒体目录（新增可选钩子 `inboundMedia: { roots() }`，`@zhin.js/adapter` 导出 `EndpointInboundMediaPort`、`endpointInboundMediaOf`、`endpointInboundMediaRoots`，`AdapterIndex.inboundMediaRoots`，`ImRuntime.inboundMediaRoots`），且解析符号链接和 `..` 后的真实路径落在目录内；即使在目录内，仍要通过文件策略的敏感检查（`.zhin/`、`.env*`、密钥、数据库等）。可信入口把目录写进 `TurnInput.inboundMediaRoots`。
  - 其他路径一律不读：记录 `op=inbound_media_rejected`（`reason=inbound_path_not_owned` 或 `inbound_path_sensitive`，不含路径），模型看到「这条消息里有个文件无法读取」的占位，回合照常进行。
  - weixin-ilink 声明 `<dataDir>/<端点>/media/inbound`，email 在开启附件时声明 `attachments.downloadPath`，它们原有的入站媒体照常可读。其他适配器入站不产出本机路径。
  - core 的旧字段兼容不再把 `data.file` 以 `/`、`./`、`~/` 开头的值猜成本机路径，统一视为平台不透明引用（`kind: 'file'`）；`data.path`、`data.file_path` 和 `media.kind: 'path'` 不变。可信插件代码若用 `data.file` 写本地文件，请改用 `data.path`。icqq 的 CQ 文本解析（如频道消息里用户写的 `[image:/root/.env]`）同样不再产出本机路径。Sandbox 端点继续拒绝形如本机路径的 `data.file`（`sandbox_media_rejected`），它本身不会签发这种标识。
  - `normalizeMediaRefsToPayloads()`、`publishOutboundElements()`、`authorizeOutboundMediaPath()` 不传 authority 时改为不读任何本地路径（与 `NO_MEDIA_AUTHORITY` 相同，URL 抓取规则不变）；仓内调用点都已显式传入。第三方插件直接调用它们读工作区文件时，需要显式传 `{ filesystem: { workspaceRoot }, fileRole }`。
  - 行为变化：NapCat / OneBot 实现给出的 `data.path`（实现端本机路径）不再被读取，没有 URL 的语音、文件在 Agent 里显示为无法读取的占位。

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

### Patch Changes

- 9ce43fe: 出站段策略按会话类型生效，GitHub 评论保留 Markdown 格式（ADR 0064 P0）。

  - F1：适配器画像里按会话类型（`private` / `group` / `channel`，有 `threadId` 时再加 `thread`）声明的 `messaging.segments` 现在会生效：类型段写了 `segments` 就整段替换 `default` 的那份。之前出站投影只读 `default`。`resolveOutboundHtmlPolicy`、`resolveOutboundMediaPolicy`、`resolveOutboundInteractivePolicy`、`resolveOutboundMarkdownPolicy`、`resolveOutboundSupportedSegments` 新增可选参数 `conversation`；`resolveAiOutboundSegments` 的第三个参数也可以直接传会话。不传会话时行为不变。`projectOutboundPayload`、指令菜单翻页和 Agent 的回复段解析都按当前会话解析。
  - 受影响的官方适配器只有 QQ 官方：频道会话不再接受图文卡片（`card` / `share`），模型在频道里也看不到这两种段；手写的图文卡片在发送前就以 `unsupported_operation` 拒绝。私聊、群聊和其他适配器不变。
  - F2：GitHub 适配器声明 `markdown: 'native'`。`markdown` 段在 Issue / PR 评论里原样发送并保留格式，不再先被转成纯文本；它作为单独的块写进评论，和相邻文字之间空一行。

- 1dc5324: 中间件 / handler 里 `context.project<CommandIndex>(commandFeatureId).dispatch({ input, source: context.input })` 不再抛 `Message author binding belongs to another generation operation`（#1250 第 38 批）：命令表是按投影时的快照视图建的，和消息操作实际运行的已提交快照不是同一个对象；未显式传 `snapshot` 时，`dispatch` 改用 `source` 消息自己的操作快照（新的内部钩子 `readOperationInputSnapshot`），并带上该操作的资源。命令仍以原消息的真实发送者执行并照常检查 `permit`；传入别的快照、或拿着不属于该消息 generation 的命令表调用，仍然拒绝，报错会说明应在当前上下文里调用 `context.project()`。这条路径同样遵守按 endpoint / 会话关闭插件（ADR 0050）：被关插件的命令返回 `unmatched`，与 Core 自己的派发一致。
- Updated dependencies [661cc7c]
- Updated dependencies [c2cc4ba]
- Updated dependencies [4ff83f3]
- Updated dependencies [1dc5324]
- Updated dependencies [4bd5b64]
- Updated dependencies [2534b1d]
  - @zhin.js/adapter@1.4.0
  - @zhin.js/plugin-runtime@1.4.1
  - @zhin.js/command@1.4.1
  - @zhin.js/feature-kit@1.1.20
  - @zhin.js/kernel@1.4.0
  - @zhin.js/component@1.2.1
  - @zhin.js/handler@1.1.21
  - @zhin.js/middleware@1.1.21
  - @zhin.js/permission@1.2.4
  - @zhin.js/schedule-feature@1.1.20

## 1.11.0

### Minor Changes

- f370ec5: 认领码（ADR 0060 §3.3，zhinjs/zhin#1250 第 23 批）：

  - 在私聊中直接发送「认领 <码>」/「claim <码>」即可认领，不再需要适配器的命令前缀（带前缀的 `#认领 <码>` 仍然有效）。此前配了 `commandPrefix` 的账号上，按提示发送的消息没有匹配到命令，被当作普通聊天交给了 AI。
  - 认领开启期间（尚无全局 owner），含有当前认领码的消息（不论写法）在入站最早处由认领处理器接手：不交给 AI，不写入会话历史、trace、日志与诊断（日志与消息事件里只显示 `认领 ***`）；群聊里的码立即作废；被丢弃的带码消息（其他机器人贴出、会话未就绪）也作废码；含码的原生 `platform.receive` 事件不派发给原生 Handler。只有整条文本恰好代表一个码时才授予（`认领 <码>`、`认领:码`、`認領 码`、全角、码被空格或 `-` 拆开、末尾标点都算）；含码但还带了别的文字（`认领 码 谢谢`、码藏在长单词里）只作废码并提示，不授予，这样一条消息只比较一个候选，错误次数限制仍然有效。私聊里「认领 <一个词>」但码不对时回复错误并计次。不含当前码的消息（如群聊「claim it」）照常进 AI；已有 owner 后完全不拦截。
  - 会话记录（`conversation_events`、Agent 会话消息）与 trace 的写入端加了兜底：只把当前开启的认领码写成 `***`，没有开启的认领时不做替换。
  - `zhin status`、启动日志、「需要你处理」与自助提示的用法改为「在私聊中直接发送」。
  - 新增公开导出：`@zhin.js/kernel` 的 `matchChatOwnerClaimText()` / `containsChatOwnerClaimCode()` / `registerChatOwnerClaimCode()` / `redactChatOwnerClaimText()`；`@zhin.js/core/runtime` 的 `InboundSecretGuard`（`match` / `inspectNative`）/ `InboundSecretMatch`（`handle` / `discard`）与 `ImRuntimeOptions.inboundSecret`。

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

### Patch Changes

- 48dc650: 认领码入站保护加固（ADR 0060 §3.3，zhinjs/zhin#1250 第 24 批，#1289 复审建议）：

  - 自己账号发出的带码消息（`origin === 'self'`，自回声）被丢弃时也作废认领码，与会话未就绪、其他机器人、成员账号、去重失败几条丢弃分支一致。
  - 写入端兜底登记表改为挂在 `globalThis` 的 `Symbol.for('zhin.kernel.chat-owner-claim-codes')` 上：项目里装了两份 `@zhin.js/kernel` 时，一份登记的码另一份也能脱敏。
  - `redactChatOwnerClaimText()` 只替换命中的那一段：只有 NFKC 形式命中时（全角码）不再把整条文本换成 NFKC 形式，其它字符保持原样。
  - 码比较时忽略的字符扩为空白、`-`、格式字符 `\p{Cf}`（U+2061–2064、U+200E/200F、U+180E 等）与组合符号 `\p{M}`（U+034F、U+FE0F 等）；认领的精确比较使用同一口径（新增 `foldChatOwnerClaimText()`），码中间夹着可见标点（`ABCD.2345`）时两边都不认作该码，能授予的文本一定会被识别为含码。
  - 原生事件检查扩大到 `message.receive` 以外的所有 Endpoint 事件（`platform.receive` 及其它原生侧边事件、通知、请求附言、系统事件），含码则不记录、不派发。检查不再截断：读遍字符串、数字、字节缓冲（按 UTF-8）、数组、对象、Map 与 Set，超出预算（深度 32、5 万个值、400 万字符）、读取抛错或字节缓冲（含 `SharedArrayBuffer` 及其视图）无法解码时按含码处理（fail-closed），并按事件名限频记 warn（同一事件名 10 分钟至多一条，不带载荷内容）。被扣下的通知、请求、系统事件确实含码时还会作废码（新增 `InboundSecretGuard.discardNative`）：平台上其他人（如看入群附言的管理员）已经看到；`platform.receive` 只扣下不作废。每个字符串只折叠一次，仅非 ASCII 时做 NFKC（新增 `createChatOwnerClaimCodeScanner()`）。

- 2ab7fb9: 协作 id 跨重启唯一，并修复 `zhin trace --engagements` 读错数据库（#1250 第 35 批）。

  - `engagement-id-reused-across-restarts`：Engagement、信件与预算授权 id 原先是每次启动从头计数的 `m1`、`m2`……（授权 `g1`……），重启后重复，一个 `engagement_events` id 下混进几次重启里互不相干的协作（Workroom `?engagementId=m17`、`zhin trace --engagements` 都会混在一起）。现在 id 形如 `m-<运行 id>-<序号>` / `g-<运行 id>-<序号>`：运行 id 在每次实例启动时由启动时间（base36）加随机字符生成，Agent 的 Harness 与预算账本共用同一个运行 id。id 对 Console 协议、Workroom 与 CLI 仍是不透明字符串，格式没有对外约定。`@zhin.js/harness` 新增 `createRunId`、`createRunScopedIdFactory`、`isLegacyCounterId`，`createHarness` / `InMemoryBudgetLedger` 未传 `newId` / `idFactory` 时也改用运行 id。
  - 一次性数据迁移：新增 `migrateEngagementEventIds`（标记表 `engagement_event_migrations`），只由实例在启动后于后台执行，把同一个旧 id 下的记录按 `seq` 顺序、在每条 `engagement_opened` 处拆成各自的 Engagement，换上新 id，并改写记录里的信件 id（`mailId`、`rootMailId`、`causationId`、`mails` 等）、授权 id（`grantId`、`rootGrantId`、`parentId`）以及协作之间的 `carriedBy` 引用。分批执行，每批一个事务、按主键读写：读者看到的每个旧 id 要么完整未拆、要么已全部拆完；每批核对行数，不丢行；中途停止或崩溃时已提交的批次保留，下次启动接着做；全部完成后写标记，之后再运行是空操作。迁移不阻塞实例启动（大表在远程数据库上可能超过网关的就绪超时），进行中协作日志照常读写。只含一次协作的旧 id 不变。支持 SQLite、MySQL、PostgreSQL（与协作事件日志相同）；失败只记日志，下次启动重试。`zhin trace` 等 CLI 只读：不执行迁移、不建也不写标记表；库里还有未拆分的旧 id 时照常展示，并在标准错误输出提示「旧版协作记录尚未拆分，重启实例后会自动整理」（先查标记，有标记就不再检测）。Console SQL 不能写这张标记表。
  - `trace-engagements-crash` 复测：1.5.0（2cf215e0）里 CLI 仍把数据库 Host 直接交给日志，修复在第 21 批（a460a46f0）才合入、晚于 1.5.0，当前版本已不再报 `this[#db].select is not a function`。另外修复 `zhin trace --engagements --cwd <dir>`（以及 `zhin usage report` 的服务名查找）把相对的 SQLite 路径按当前目录解析、打开一个新的空库的问题：现在按项目根目录解析，与网关一致（绝对路径、`:memory:` 与 `file:` URI 原样使用）；数据库文件不存在时（拼错的 `filename`、从未启动过的项目）CLI 不再新建空库，而是报告无法打开。`zhin trace --engagements <id>` 与 `zhin trace <id>` 都优先精确匹配，再按前缀匹配。
  - 文档（第 33 批的无人值守自动审核）：`execApprovalMode` 默认就是 `auto`，所以定时任务等无人值守回合里需要审批的工具默认交给审核 Agent 判断；不想要时设 `ai.agent.execApprovalMode: ask`（人工审批），无人值守时这些调用直接拒绝（没有只关掉无人值守审核的单独开关）。只要 `confirmHighRisk` 保持默认的 `external_content`，任何模式下读取外部内容之后的高危动作在无人值守时一律拒绝，审核 Agent 也不能放行。`docs/ai/index.md` 示例里把默认值误写成 `ask`，已改正。

- Updated dependencies [d216b84]
- Updated dependencies [f370ec5]
- Updated dependencies [48dc650]
- Updated dependencies [2386370]
- Updated dependencies [7288cd1]
- Updated dependencies [19526a6]
- Updated dependencies [cbe2c3f]
- Updated dependencies [f1affdd]
  - @zhin.js/plugin-runtime@1.4.0
  - @zhin.js/kernel@1.3.0
  - @zhin.js/command@1.4.0
  - @zhin.js/component@1.2.0
  - @zhin.js/adapter@1.3.3
  - @zhin.js/feature-kit@1.1.19
  - @zhin.js/handler@1.1.20
  - @zhin.js/middleware@1.1.20
  - @zhin.js/permission@1.2.3
  - @zhin.js/schedule-feature@1.1.19

## 1.10.0

### Minor Changes

- 816c3f3: #1250 第 18 批：入站消息结局与群聊插话（ADR 0061 P1/P2/P5、ADR 0062 §23）。

  - 每条入站消息在处理结束时恰好得到一个结局（`InboundOutcomeLedger`，`finally` 提交）：命令、中间件、处理器、交互态、准入、去重、近似指令、发送失败与 Agent 入口都上报候选，按优先级取主结局，其余记为 facets；抛错记为 `internal_error` 并带错误号（`err_` + 12 位十六进制，`createErrorId` 移入 `@zhin.js/logger`），原样重新抛出。结局不存消息正文，管理员补充 ≤ 200 字并按决策审计同一套规则脱敏（`redactDecisionPayload` 下移到 `@zhin.js/kernel`，Agent 原名再导出）。
  - 结局保存在进程内（2000 条 / 24 小时，静默结局每会话每分钟超过 30 条时聚合），附在消息诊断记录上（`RuntimeMessageDiagnostic.outcome`），并写一行实例日志 `op=inbound_outcome`。
  - 没被 @、不是指令、本群又没开插话的群消息记 `not_addressed`（`unaddressed-message-no-record`）；旁听判定不插话记 `ambient_silent`；控制面 / 禁言记 `filtered_by_policy`。
  - 群插话纳入功能开关：`ai.trigger.ambient.conversations` 是全局默认值，适配器 / 账号 / 会话层开关存进 `feature_overrides`；群管理员可在群里发「功能 关闭 / 开启 / 重置 插话」（`ambient-allowlist-only`）。
  - 交互态：提问可声明 `answeredBy: 'target' | 'anyone'`（默认 `target`）；回答无效时提示最多重发一次。提醒插件的确认步骤只接受「确认」/「取消」，期间的闲聊不再让整段确认提示反复出现（`reminder-confirm-captures-chat`）。
  - group-suite：`mypoints` 增加中文别名「积分」「我的积分」，`rank` 增加「排行」「积分排行」（`group-suite-zh-alias-partial`）。

### Patch Changes

- Updated dependencies [816c3f3]
- Updated dependencies [d21754f]
  - @zhin.js/kernel@1.2.0
  - @zhin.js/logger@1.3.0
  - @zhin.js/im-contract@1.3.0
  - @zhin.js/database@1.2.2
  - @zhin.js/adapter@1.3.2
  - @zhin.js/command@1.3.1
  - @zhin.js/handler@1.1.19
  - @zhin.js/jsx@1.1.15

## 1.9.0

### Minor Changes

- bc31cd3: 聊天角色的引导与种子导入（ADR 0060 P1）：

  - 公共 API：`isOwner(sender, { level })`（默认全局 owner）、`hasChatRole(sender, role, { level })`，以及只读的 `chatRolesToken`（`ChatRoleReader`：`roleOf` / `principalOf` / `holders` / `factsOf` / `subscribe`），插件不再需要自建 `masters` 名单。
  - 认领码：没有全局 owner 且数据库为关系型时，实例日志与 `zhin status` 给出一次性认领码；在真实平台私聊机器人发送 `认领 <码>`（`claim <code>`）成为全局 owner。群聊中发送正确的码会立即作废，连错 5 次轮换，模拟适配器上不接受；审计 `chat-roles.claim` 只记码哈希前 8 位。
  - 配置中的人员名单（适配器 `master` / `trusted`、`ai.trigger.*`）在导入完成后再次出现不再启动失败：不自动授予，记入迁移记录后从配置移除，等待持有全局 `iam.manage` 的 Console 用户通过新 RPC `chat-roles.imports.list|resolve` 逐条导入或忽略（审计 `chat-roles.import`）。导入只升不降；迁移记录升为版本 2，原版本 1 保存为 `.zhin/chat-roles-migration.v1.json` 供回滚。
  - 「需要你处理」新增 `chat-roles.no-owner`、`chat-roles.imported`、`chat-roles.import-pending`（仅全局 `iam.manage` 可见）。

- 760e9f5: 聊天身份的「人」模型（ADR 0060 P2）：

  - 角色授予属于「人」：新实例表 `chat_principals`、`chat_identities`（一个平台身份至多属于一个人）、`chat_principal_console_links`（Console 用户与人一对一，缓存 Console 显示名）。全局授予对一个人的全部平台身份生效；低于全局的授予只对该作用范围所属适配器上的身份生效。
  - `chat_roles` 原地新增 `principal_id` 列：首次启动为已有授予的身份各建一个人并回填（幂等），迁移前全部授予导出到 `.zhin/backups/chat-roles-<时间>.json`；过渡期双写 `adapter` / `user_id` 并保持原行 id，降级到旧版本角色不变（回滚见升级指南）。
  - 入站消息新增 Runtime 写入的只读 `sender.chatPrincipal`，适配器或插件自带的同名字段被丢弃；`ChatRoleReader.principalOf` / `holders` 返回真实的人，`subscribe` 新增 `merge` / `split` 变化，`factsOf` 返回 `chatPrincipal`。
  - 新 Console RPC：`chat-principals.list|get|merge|split|rename|link-console|unlink-console|export|import`、`chat-identities.recent|me|bind-code.create`，全部登记到权限表；新权限 `self.chat-identity`（所有内置角色默认带）。归并 / 拆分持有全局角色的人、链接 Console 用户、导出导入需要全局 `iam.manage`。`chat-roles.*` 条目新增 `grantedByName`（授予者显示名的规范字段：已链接的人名优先）与 `principalId`；1.3.0 已发布的 `grantedByDisplayName` 保留并标记为 deprecated，取值始终与 `grantedByName` 相同。
  - 聊天侧新增 `绑定 <码>`（`bind <code>`）：只接受私聊，群聊中发送的正确码立即作废，模拟适配器不接受；审计 `chat-identities.bind`、`chat-principals.merge|split|rename|link-console|unlink-console`。
  - 最近发言时间与显示名缓存保留 90 天（供选择器，不参与鉴权）。
  - CLI：`zhin chat-roles export [文件]` / `zhin chat-roles import <文件>`（经运行中实例；导入只新增或提升）。结果（含跳过的条目）写到 stdout，错误写到 stderr。
  - 网关：Console 用户被删除或禁用时若实例不在线，在实例重新就绪后补发通知，实例据此删除该用户的链接。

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

- 809c6ee: 出站历史与消息预览不再把组件调用显示成 JSON（#1250）：`/card` 返回的 `component('status-card', props)` 在 Sandbox 历史里曾显示为 `{"$content":"zhin.component-call/1","name":"status-card",…}`。`flattenContent` 现在把组件调用读作其文本子节点，没有时读作 `[组件名] 标题`（`title` / `text` / `label`）或 `[组件名]`；`untrustedContent` 读作它包装的内容，`raw()` 读作 `[raw]`。
- Updated dependencies [8bf8dfa]
- Updated dependencies [35e5d89]
  - @zhin.js/logger@1.2.0
  - @zhin.js/database@1.2.1
  - @zhin.js/adapter@1.3.1

## 1.8.0

### Minor Changes

- 7cd299e: 指令执行中抛出的「面向用户」的拒绝不再被静默吞掉（#1250）：`@zhin.js/command` 新增 `UserFacingError`（及 `isUserFacingError` / `userFacingErrorText`，经 `zhin.js/command` 导出），指令分发把它转成该指令的回复，经正常出站链（`$reply`）发出，按发送者语言调用 `format(locale)`；其他错误照旧抛给入站运行时记录日志，不把错误信息或堆栈回给用户。`GameSessionConflictError` 改为继承 `UserFacingError`，群里已有一局「guess」时发「rps 开始」会收到「你在当前频道已有进行中的「guess」对局…」，不再只在适配器日志里出现 `sandbox_gateway_receive_failed`。
- c6b5563: `zhin.config.yml` 的 `<适配器>.endpoints` 与已保存账号不一致时给出提示并可显式处理（#1250）。`endpoints` 只在还没有账号快照时作为首次种子，之后以数据库中的加密账号文档为准；此前在 yml 里增删账号既不生效也没有提示。

  - 启动与配置重载时比对 yml 与已保存账号（按账号 id；字段比较不解析 `${VAR}`，引用只与同一引用相等，只输出路径不输出值），有差异时记一条 `endpoint_config_drift` 警告，并进入 Console「需要你处理」（新条目类型 `endpoint.config-drift`，需该适配器实例的 `endpoint.view`）。
  - 新增适配器账号 RPC：`plugin.<实例>.endpoint-drift`（只读，`endpoint.view`）、`endpoint-import { id, expectedRevision, expectedGeneration?, start? }`（把 yml 账号写入已保存账号，`${VAR}` 保存为引用、启动时才解析）、`endpoint-writeback { ids }`（把已保存账号写回 yml，密钥只写成 `${VAR}` 引用或占位引用，绝不写明文）。两者都需要 `endpoint.manage` 并进入审计；`endpoint-writeback` 会改写 `zhin.config.yml`，因此**还需要全局的 `ops.config.write`**（与其他配置写入相同），只有适配器级 `endpoint.manage` 的账号运维者会被拒绝（403）。
  - 新增 `Adapter.configDrift()` / `importConfigured()` / `writeBackConfigured()`、`endpointConfigSourceToken` 与 `EndpointConfigSource` 等比对工具；实例提供配置文件端口与 `${VAR}` 账号引用解析器（`endpointSecretResolverToken`）。
  - 账号启动失败原因：`startFailure` 新增 `category`（auth / network / timeout / config / process_exit / unknown）与只由类别和错误码组成的 `message`；core Endpoint 列表与 Console `endpoint.list` / `endpoint.info` 新增 `lastError { category, message, at }`（与 MCP 失败形状一致）。`endpoint_start_failed` 警告日志带类别和脱敏后的原因（屏蔽该账号凭据、URL 凭据与查询串、类令牌片段），启动摘要里因失败离线的账号以 warn 写出原因。
  - 权限：`@zhin.js/console-protocol` 的 `ConsoleRpcPermissionRule`（`exact`）新增可选 `alsoRequires`（还需全局持有的权限）与 `grantsAllowAlsoRequired()`；`endpoint-writeback` 的规则带 `alsoRequires: ['ops.config.write']`，实例插件 RPC 分发与 `@zhin.js/host-http` 的 `pluginRpcWriteAllowed()` 都会检查。
  - Console「需要你处理」：启动失败（`failed`）或等待重试（`retrying`）的账号也列为 `endpoint.offline`，详情附上分类后的失败原因。

- e0b4e51: 账号（Endpoint）启动不再阻塞实例就绪（#1250）。实例提交 generation 后即就绪；每个账号最多等约 3 秒宽限期，其余在后台继续启动，失败的账号按退避自动重试（5 秒起翻倍，封顶 5 分钟，±20% 抖动，不限次数）。`Endpoint.start()` 合同不变，适配器无需改动。

  行为变化：

  1. 实例 ready 与 `/pub/ready` 返回 200 不再意味着账号在线；需要账号在线才算就绪时用 `http.readiness.endpoints`。网关 `gateway.readyTimeout` 不再覆盖账号登录时间。
  2. 账号 start 失败不再导致实例启动失败或热重载回滚：改坏账号配置的热重载**会提交**（以前会回滚、旧账号继续在线），旧账号下线，新账号进入 `failed` / `retrying` 并按策略处理。账号停止时清理失败只把该账号标为失败（`endpoint_cleanup_failed`，等待人工处理），不再作为整个 Root 的完整性失败。
  3. 宽限期内没完成登录的慢账号，热重载从“先上新再下旧”变为“先下旧再上新”；宽限期内完成的不受影响。
  4. `zhin start --once` 是启动检查：宽限期后最多再等 30 秒，直到每个账号的首次启动尝试有结果；有启用账号处于 `failed` 或 `retrying`（首次尝试已失败）时以非零码退出，`stderr` 以首个失败账号的脱敏报错开头并列出全部失败账号；仍在 `starting` 或等待交互式登录（`awaiting_assist`）的账号不算失败。
  5. 账号上线前向它发送仍立即失败（`endpoint_inactive`，`not_sent`）。
  6. 自动重试会产生周期性的 `endpoint_start_failed` 日志（错误类名、错误码、类别与脱敏后的原始报错 `reason`）；配置错误与交互式登录（`login.mode: interactive`，如 ICQQ）不自动重试，等 Console「重新登录」/「启动」，重新登录也会立即唤醒等待中的重试。

  新增：`AdapterEndpointPhase` 的 `failed` / `retrying`，Endpoint 行与 `Adapter.list()` 的 `startAttempt` / `startFailure` / `nextRetryAt`，`Adapter.retryStart()`；core Endpoint 列表把等待登录验证的启动中账号报告为 `awaiting_assist`；需鉴权的 `{api}/system/readiness` 详情新增不参与就绪判断的 `endpoints[]`；Console 协议 `ConsoleEndpointPhase` 新增 `retrying` / `awaiting_assist`，账号页显示「启动中 / 启动失败 / 等待重试」；TTY 启动摘要分 online / starting / failed 列出账号。账号 start 作为 Console 变更执行时，首次尝试失败的执行码由 `endpoint_execution_failed` 改为 `endpoint_start_failed`。

  `AdapterIndex.activate()`（Root generation 交接）按上述规则后台启动；`AdapterIndex.start()` 保留给工具与测试，仍等待每个账号的首次尝试，并以 `Endpoint.start()` 原样抛出的首个错误拒绝（随后停止全部账号，不留后台重试）。

- 704c7a4: Sandbox 会话页与功能自助反馈（#1250）：

  - 审批标记：`UserInteractionRequest` 新增可选 `purpose: 'approval'`，Core 渲染为 keyboard 段 `data.purpose`（经正常出站链）；IM 审批端口（`createRuntimeApprovalPort`）发出的「操作确认」带此标记。Sandbox 页面只给带 `data.purpose === 'approval'` 的收到消息标「需要你的确认」，游戏卡片的「放弃」、菜单分页等普通按钮消息不再被误标。
  - Sandbox 输入区：顶栏只保留状态、停止 / 重试、对话与轨迹，其余（模拟发送者、运行环境、运行检查器、清空会话）收进「更多」菜单；底部快捷键提示改为可折叠；快捷命令不再写死 `/help`、`ping`、`/status`，改由新接口 `GET /api/conversations/workspaces/commands`（权限 `endpoint.view`）按该会话的命令索引与 endpoint 实际 `commandPrefix` 生成（菜单的真实命令名优先，无前缀不带 `/`，未注册的命令不出现）。
  - 功能覆盖记录操作者：`feature_overrides.updated_by` 在同一文本列内记录结构化写入者（来源 `chat` / `console` / `cli`、聊天身份 adapter + 平台用户 ID + 显示名，或 Console 用户 principal id + 显示名），旧记录照常读取（`chat:…` / `user:…` 推出身份）。`feature.get` 与 `feature.conversations` 返回可选 `operator`：只有对该层级有 `feature.configure` 的调用方看到完整写入者（Console 用户 id 与显示名、聊天身份与名字），仅有 `feature.view` 的只看到来源（`{ source }`）。能解析时返回会话显示名（Sandbox 会话名），只按该会话所属的 Sandbox Endpoint（适配器 + Endpoint）及其当前 owner 匹配，且只返回给同时有 `endpoint.view` 的调用方（与工作区目录同一权限）。**降级注意**：写入过结构化写入者的行，在旧版本里 `updatedBy` 会原样显示为 JSON 字符串（`{"f":1,"by":…,"op":…}`），不影响读取与覆盖生效。
  - Sandbox 输入区新增「@ 机器人」按钮：插入对当前机器人（ready 帧的 endpoint id）的 mention，文本形式为 `[@<机器人 id>]`，与入站 `[@机器人名]` 解析一致；@ 候选列表里的机器人条目改为真实 id；快捷操作帮助同步说明。
  - 页面兜底渲染：不认识的段不再只显示 `[type]`——`markdown` 显示原文，keyboard 与未渲染的 JSX（`{"$jsx":…}`）读出文本、按钮降级为 `[按钮标签]`，不再出现原始 JSX 对象。

  已知限制：Sandbox 页面的「需要你的确认」标记只用于展示，依据收到消息里 keyboard 段的 `data.purpose`；能自行构造该段的插件可以让普通按钮也显示这个标记（不影响审批本身的鉴权）。

### Patch Changes

- 7cd299e: 指令菜单降噪（#1250）：「子插件」只列出子树里有当前发送者可用指令的插件，不再列出适配器（如 icqq、github）和无指令的纯服务插件（仍可用「菜单 <插件名>」直接查看）；根菜单标题不再显示内部实例名「=== root 指令菜单 ===」，改用项目显示名（`metadata.displayName`）或「=== 指令菜单 ===」。会话历史回放带原生按钮的回复时，未渲染的 JSX 不再被序列化成 `[markdown]{"$jsx":"zhin.jsx/1",…}`：Markdown 取原文，按钮（键盘行与 `<button>`）降级为 `[标签]`。
- 9026329: 未命中的消息首词与已注册指令名 / 别名高度相似时（私聊、@机器人或带指令前缀；忽略大小写与 `-` / `_` / 空格，默认 1 次编辑且名称至少 5 个字符或 3 个汉字），经正常回复链直接回复「没有这个指令，你是不是想用：X、Y」，不再交给 AI 编造指令名（#1250）。只列出发送者有权使用的指令；根配置 `commandSuggestion: false` 关闭，`{ maxDistance, limit }` 调整。Agent 提示在有指令菜单时引导模型不确定就让用户发送菜单，而不是猜指令名。

  只有带指令前缀的消息才按首词命名空间匹配（`/rss foo` → `rss-list`）；私聊与 @机器人 但未带前缀时，只匹配与指令名本身相近、且简短像指令的消息（不含「是什么 / 怎么 / 吗 / 啥 / ？」等疑问词或问号，名称后只跟指令声明的参数），所以「rss 是什么」「process 太慢了」之类的问题仍交给 AI。

- ccab2c1: Console Host 侧诊断数据修正（#1250），新字段均为可选、旧客户端不受影响：

  - `endpoint.friends` / `groups` / `channels` / `group_members`：适配器不提供该读取时不再返回 `{ error }`，而是空列表加 `status: 'unsupported'`、`capability`、`message`（协议类型 `ConsoleEndpointCapabilityUnsupported` / `ConsoleEndpointListReply`，判定函数 `isConsoleEndpointCapabilityUnsupported`）。
  - `endpoint.send_message` 失败时在 `data` 中带出 `{ code, reason, status, retryable? }`（`ConsoleSendFailure`；`reason` 为 `no_live_client` / `endpoint_offline` / `endpoint_not_found` / `target_not_found` / `policy_rejected` / `platform_rejected` / `unsupported` / `invalid_content` / `delivery_unknown` / `failed`），`error` 改为对应中文原因；Core 失败回执的消息带上失败码（`Outbound delivery failed (<code>).`）。
  - MCP 客户端记录最近一次连接失败（`auth` / `network` / `timeout` / `config` / `process_exit` / `sdk_missing` / `unknown` + 脱敏短消息 + 退出码），写入 warn 日志（`op=mcp_connect_failed`），并经 Agent introspection 与 `GET /api/introspection/mcp` 返回 `status`（`connected` / `failed` / `idle` / `not_loaded`）与 `lastError`。
  - 进程资源：`GET /api/system/status` 新增 `process`（`role: 'instance'`，与 `memory` 同一次采样）；`gateway.instance.status` 新增 `gateway`（`role: 'gateway'`，网关进程自身）。协议类型 `ConsoleProcessSample`。
  - `gateway.packages.list` 每个已安装依赖带 `kind`（`plugin` / `feature` / `library`，取自 `package.json#zhin.type`），Console 只应把 `plugin` 当插件。
  - `chat-roles.*` 条目新增 `grantedByDisplayName`：调用者本人授予的记录显示其显示名，聊天内授予、配置迁移、初始化令牌给出可读标签；其他 Console 账号不解析（实例不读取网关账号库）。

- 07bd3dc: `UserFacingError` 扩展到中间件与事件处理器（#1250）：入站中间件（`defineMiddleware`）或事件处理器（`defineHandler`）抛出的 `UserFacingError` 会经正常出站链回复到该会话（中间件以自身为回复作者；处理器在消息 / 通知 / 请求的会话里回复，然后继续下一个处理器）；其他错误仍只记日志。新增内部扩展点：`MiddlewareResultPolicy.refuse` 与 `HandlerDispatchOptions.recover`。
- Updated dependencies [7cd299e]
- Updated dependencies [7cd299e]
- Updated dependencies [9026329]
- Updated dependencies [e6d7cc1]
- Updated dependencies [c6b5563]
- Updated dependencies [f1a9745]
- Updated dependencies [e0b4e51]
- Updated dependencies [7cc703a]
- Updated dependencies [cca4427]
- Updated dependencies [70ddaf4]
- Updated dependencies [704c7a4]
- Updated dependencies [b56cca9]
- Updated dependencies [07bd3dc]
  - @zhin.js/command@1.3.0
  - @zhin.js/plugin-runtime@1.3.0
  - @zhin.js/adapter@1.3.0
  - @zhin.js/im-contract@1.2.0
  - @zhin.js/schedule-feature@1.1.18
  - @zhin.js/middleware@1.1.19
  - @zhin.js/handler@1.1.18
  - @zhin.js/component@1.1.19
  - @zhin.js/feature-kit@1.1.18
  - @zhin.js/permission@1.2.2
  - @zhin.js/jsx@1.1.14

## 1.7.0

### Minor Changes

- ce8edf5: 网关存储隔离（ADR 0059）：

  - Console 的用户、角色、绑定、会话、API 令牌与审计从项目数据库移到网关自己的 `.zhin/gateway.db`（SQLite，`0600`），与项目库方言无关；redis / memory 项目也能建 Console 账号（删除 `IAM_DIALECTS`）。网关不再常驻连接项目库。
  - 升级后网关在连接阶段自动迁移旧表：备份为 `.zhin/backups/gateway-db-<时间>/console-tables.json`，在 gateway.db 事务内复制并按行数与校验和核对，再从项目库删除；完成前 `/auth/*` 回 503 `iam_unavailable`，初始化令牌被拒。`zhin console migrate [--revert]` 手动迁移与降级前回退。
  - `@zhin.js/database`：SQLite 方言 `denyAttach`（事务内发现 `ATTACH` 回滚并作废事务、再 `DETACH`）与 `backupTo`；`console-credential`：受限账号的建号语句、`planConsoleRole` / `provisionConsoleRole` / `probeConsoleCredential` / `refreshConsoleGrants`；MongoDB `listCollections` 操作。
  - `@zhin.js/core`：实例 SQLite 连接强制 `denyAttach`；PostgreSQL / MySQL 的 Console 原始 SQL 只在 `database.console` 受限账号的独立连接池上执行（启动探针、PostgreSQL 补授权、失败后最多每 5 分钟重试），没有可用账号时 `capabilities.sql = false` 并给出 `sqlReason`；新增 `capabilities.sqlIsolation`；删除 `gatewayTableHost()`。
  - `@zhin.js/cli`：新增 `zhin db console-role [--print-sql] [--role]`、`zhin console migrate [--revert]`；`zhin console …` 网关未运行时打开 gateway.db；`zhin doctor` 检查 gateway.db 权限、迁移状态、项目库里重新出现的旧表与受限账号（`--fix` 建号）。
  - `zhin.js/instance`：`--standalone` 的 Console 访问控制改用 gateway.db（不经 DatabaseHost）。
  - `@zhin.js/plugin-runtime`：`DatabaseHostConsoleCapabilities` 新增 `sqlReason`、`sqlIsolation`。`@zhin.js/runtime`：主机配置 Schema 新增 `database.console`（`password` 标为密钥）。`@zhin.js/agent`：补测试固定 Agent 文件 / bash 工具拒绝 `.zhin/gateway.db*` 与 `.zhin/keys/`。
  - `@zhin.js/host-http`：Console 数据库 RPC 的驱动错误回复带上 SQLSTATE（`data.sqlState`，如受限账号的 42501），Console 据此提示改用结构编辑器。
  - 评审加固：项目库标记表 `zhin_gateway_store` 记录 gateway.db 的 id，gateway.db 丢失 / 被替换时 Console 保持关闭，`zhin console init --reset-store` 显式重置；需要运维处理的迁移失败不再自动重试（`zhin doctor` 报告），暂时性失败指数退避，同一快照只备份一次；受限连接由 `consoleConnectionOptions` 构造（去掉连接串 / URI 中的主账号凭据与查询开关）并在归还前重置会话；PostgreSQL 探针检查 CVE-2018-1058 前提、对象所有权、角色设置与网关表授权，60 秒过期并在出错后重探；MySQL 探针检查角色、PROXY 与表 / 列权限；建号用 SCRAM 校验值，错误信息擦除口令；匿名响应只给类别码；插件原始句柄为冻结视图；Agent `bash` 按命令文本拒绝间接读取 `.zhin`。
  - PostgreSQL 探针拒绝受限账号可执行的、其他角色拥有的 SECURITY DEFINER 函数（函数名只写日志；不替用户撤销 PUBLIC 的 EXECUTE，`--print-sql` 附检查与撤销提示）。
  - 第三轮评审：SQLite 首次运行即写标记（网关创建项目库文件，建所有者 / 实例就绪后再补写）；插件原始句柄改为显式门面、`denyAttach` 构造时捕获；Agent `bash` 拒绝通配 / 引号拆分 / `find` 模式触及 `.zhin` 与网关表名，Docker 沙箱隐藏 `.zhin/`；PG 标记表撤销 PUBLIC 与被授予者权限，探针补文件 / 远程函数、列级权限、大对象、其他模式；驱动错误一律按暂时性重试。
  - 第四轮评审：Docker 沙箱的只读回合也隐藏 `.zhin/`，`useDocker: 'auto'` 回退宿主时记警告；插件原始句柄与事务句柄的每个方法、每个字符串类参数都做网关表名检查（`trx.queryStatement` 等）；网关运行中发现 `store_mismatch` 时关闭 Console；Agent `bash` 文本检查解码 `$'…'` 并展开花括号；PostgreSQL / MySQL live 测试各用独立数据库，可并行运行。
  - 第五轮评审：Agent `bash` 文本检查覆盖反斜杠、续行、参数默认值与扩展通配；插件原始句柄参数总是以检查过的副本交给驱动；运行中因 store 不匹配关闭 Console 时一并结束用户连接与终端；ADR 写明动态 SQL 与文本检查的限度。

### Patch Changes

- f74b4a5: Console 数据库页：服务端排序筛选、SQL 控制台与表结构编辑：

  - `db:select` 支持 `orderBy: { column, direction }`（全表排序，主键作为次序键保证分页稳定）；`where` 只接受表中存在的列与 `$eq/$ne/$gt/$gte/$lt/$lte/$like/$nlike/$in/$nin`（`null` 表示为空/不为空），修复列名未转义可拼入 SQL 的问题。`db:info` 返回 `capabilities`，Console 据此判断 Host 是否支持新功能。
  - 新增 `db:query`（`ops.database.schema`，与写 SQL 相同只给 `owner`：共用数据库上按文本判断只读不能当安全边界，其他角色保留 `db:select` 结构化浏览）：单条只读语句（SELECT / WITH / EXPLAIN / SHOW / 只读 PRAGMA），在只读事务中执行（SQLite `query_only`、PostgreSQL `READ ONLY` + `SET LOCAL statement_timeout`、MySQL `START TRANSACTION READ ONLY` + `max_execution_time`），最多返回 1000 行且只读取这些行（PostgreSQL 游标、MySQL 流式、SQLite 逐行）；SQLite 文件库在子进程中用只读连接执行，超时即强制结束，不阻塞事件循环。
  - 新增权限 `ops.database.schema`（内置角色中仅 `owner` 拥有）与 `db:execute`（写 SQL，可多语句，`dryRun` 在事务中执行后回滚以预估影响行数）、`db:schema:describe` / `db:schema:preview` / `db:schema:apply`（加列、改列名、删列、改类型/可空/默认值、建表、建/删索引；删除类操作需输入名称确认）。网关 `console_*` 表、迁移记录表与引擎系统表拒绝写入与结构调整；SQL 与结构调整的语句文本（字符串字面量脱敏为 `'…'`，失败的结构调整也记录所尝试的 DDL）写入审计日志，不记录结果行。代码声明的表不能在 Console 删列或改列名。MySQL 改列时其余列定义（完整类型、字符集/排序规则、`ON UPDATE`、注释、表达式默认值）取自 `information_schema`。MongoDB / Redis / memory 方言返回不支持。
  - 未由代码声明的物理表（Console 新建或已卸载插件留下的表）在启动时被发现并出现在表列表中。
  - `@zhin.js/database`：PostgreSQL / MySQL 事务支持 `readOnly`；PostgreSQL 查询结果数组带不可枚举的 `command` / `rowCount`。
  - Console SQL 一律经单语句协议执行（PostgreSQL 扩展查询协议、MySQL 预处理语句、SQLite `prepare`），并拒绝事务控制、`PREPARE`/`EXECUTE`、定义函数/过程/规则/扩展、PostgreSQL `U&` 写法、动态 SQL 与文件/设置函数（`*_to_xml*`、`xpath`、`dblink*`、`lo_*`、`pg_read_*`、`set_config` 等，按规范化后的函数名比对）、MySQL `/*! */` 与 `/*+ */`；词法器修正 PostgreSQL `E'…'`、嵌套注释、带数字的 `$tag$` 与 MySQL `--`。
  - `@zhin.js/database`：事务新增可选 `queryStatement(sql, { maxRows })`（单语句协议、按行数截断）；SQLite 方言新增 `queryReadOnlyIsolated()`（子进程只读连接，超时 SIGKILL）；MySQL `escapeString` / `formatDefaultValue` / `formatJson` 转义反斜杠（此前含 `\` 的默认值与 JSON 会被改写）；`referencesGatewayOwnedTable` 解码 `U&`、`E''` 与反斜杠转义后再判断。PostgreSQL 的单语句执行需要 `pg` 8.11 及以上（`queryMode: 'extended'`）。
  - `@zhin.js/gateway`：审计详情超过 4096 字符时改存可解析的 `{ truncated, length, preview }`，不再截断成非法 JSON。
  - 复审加固：统计视图（`pg_stats*`、`pg_statistic*`、`sqlite_stat*`、MySQL `column_statistics`）、角色密码哈希与大对象（`pg_authid`、`pg_shadow`、`pg_largeobject`、`mysql.*`）在 SQL 控制台读写两侧都拒绝；`DROP OWNED`、`REASSIGN OWNED`、数据库与模式的建改删、`DROP/TRUNCATE … CASCADE`、`ALTER … OWNER TO`、表空间、用户与角色、MySQL 服务端管理语句、触发器（含 `DEFINER=` 写法）一律拒绝；服务端字符串语义与默认不同（PostgreSQL `standard_conforming_strings = off`、MySQL `NO_BACKSLASH_ESCAPES` / `ANSI_QUOTES`）时 SQL 控制台关闭并说明原因；SQLite 只读查询改在子进程中执行并在超时时强制结束（不拖住实例进程），内存库不提供 SQL 控制台；审计脱敏改用控制台词法器并去掉注释。

- f2fa3d7: ICQQ 改用登录辅助 v2 的登录流程（ADR 0058 P2）：每次登录一条流程（连接 → 挑战 → 验证中 → 在线 / 失败），声明 `login: { mode: 'interactive', relogin: true, refreshQr: true }` 并实现「重新登录」「刷新二维码」钩子。扫码时自动跟踪扫码状态（已扫码提示、确认后自动继续、过期自动换码两次）；滑块带托管验证码辅助页（`media.captcha`）和手动提取 ticket 的分步说明，NT 登录提交 `ticket,randstr`、旧版只提交 ticket；设备锁提供「我已在手机完成验证」和「改用短信验证码」（6 位验证码、60 秒后可重新发送，发送失败报 `rate_limited` / `unknown` 并留在设备锁）；身份验证提供设备 JSON（敏感，只在活动挑战上）、验证链接二维码和只在 `accounts.qq.com/login/attack` 运行的静态辅助脚本。`system.login.error` 按一张表映射到错误码，验证码错误留在原挑战；需要人处理的失败不再自动重新登录，只有被踢下线、网络错误等不需要验证的失败保留退避重试并记入时间线。QQ 命令 `icqq login confirm / code / status / qr` 按挑战作答（设备锁 `code sms`、短信 `code resend`），`code` 支持带 QQ 号。core：流程挑战的兼容待办 `payload.message` 带上简短说明，`payload.url` 在没有 `media.link` 时取第一个链接块。

  adapter：`AdapterIndex.loginControl` 的登录钩子（重新登录、刷新挑战）在账号启动中（卡在登录挑战上）也能调用，新增 `acquireLogin` 租约；已停止的账号和被替换的旧 incarnation 仍然拒绝。

  验证链接带会话标识：icqq 日志只记录挑战类型和链接主机名；core 的 `withoutLoginMedia`（`endpoint.login.flow` 事件与历史）去掉滑块 / 设备锁 / 身份验证 / link_verify 挑战的 `media.link`、`media.captcha` 和链接块，并标 `linkOmitted: true`（console-protocol 增加该字段）。

  复审修正：NT 滑块答错后重新登录拿新滑块（NT / 旧版格式按挑战记录，不再重新判断）；「ticket 已过期」映射为 `challenge_expired`；`system.receive` 的登录挑战副事件只带 `{ kind, host }`；包装 icqq SDK 日志，去掉链接查询串和手机号（SDK 直接写控制台的终端二维码和 237 分支 `console.log` 无法拦截，已在 README 说明）；自动重新登录 8 次用尽后流程失败并通知；扫码时 SDK 的 `internal.error.qrcode` 转为结果；登录钩子随租约中止；token 不兼容提示删除 token 文件；`icqq login code` 在多账号时不回显参数；短信冷却跨重新登录保留。core：纯字符串等于某个无输入操作的 id 时选择该操作（旧 Console 输入 `sms` 仍可用）。

- eba2566: 登录辅助加固（ADR 0058 复审）：登录 RPC 与权限表读同一组 `adapter` / `endpointKey` 字段（`data` 与顶层不一致即拒绝），只凭适配器 / 账号范围授权的调用方，`login.list`、`login.flow.list` / `get`、`login.submit` / `cancel`、`login.relogin` / `refresh` 都限定在被授权的账号，不能再借 `data` 里的目标读取或应答其他账号的挑战；终端只把敏感块和验证链接写到不被采集的终端（TTY stderr 或 `/dev/tty`），`zhin start --foreground` 管道输出里不再出现，没有控制终端时提示改在 Console 查看；兼容事件 `endpoint.login.pending` / `expired` 去掉二维码图片（`imageOmitted: true`）；超过约 24.8 天的挑战截止时间不再立即过期；终端绑定在流程结束后释放其记录。
- ac72706: 登录辅助 v2 第一期（ADR 0058）：每个账号一条登录流程（`LoginAssist.beginFlow`、时间线、提交后自动「验证中」与「结果待确认」、错误码与 `next`），挑战描述符带分步引导、复制 / 链接 / 提示块（敏感块只在活动挑战上）、`parseLoginTicket()` 与托管验证码辅助页的共享函数；`defineAdapter({ login })` 能力声明与 Endpoint `login` 钩子；Console 新事件 `endpoint.login.flow` 与 RPC `login.flow.list` / `login.flow.get` / `login.relogin` / `login.refresh`，`login.submit` 支持 `{ action, values }` 与 `wait: true`；登录操作审计结果类别；终端按流程逐行显示进度、按编号选择操作；账号行填写 `pendingLogin` / `loginStep` / `login`；配置 `console.loginAssist.captchaHelperUrl`。旧 `waitForInput` / `login.list` / `login.submit` 行为不变。
- 8f237bd: `login.list` / `login.flow.list` / `login.flow.get` return live challenge material (QR image, sensitive copy blocks, verification links, legacy `payload.image` / `payload.url`) only to callers holding `endpoint.operate` on that Endpoint; read-only (`endpoint.view`) callers get the event-safe form (ADR 0058 §8). `LoginAssist.eventSafeFlow()` exposes `withoutLoginMedia` to the Console host.
- b2aae3c: 登录流程事件与历史不再带验证链接：`withoutLoginMedia` 去掉滑块 / 设备锁 / 授权 / 链接验证挑战的 `media.link`、`media.captcha` 与链接块（它们带 sid），标记 `media.linkOmitted: true`，需要时用 `login.flow.get` 读取；二维码挑战不变。icqq 登录辅助日志只记录挑战类型与链接主机名。
- 3c14aeb: MariaDB 兼容性修复（由新增的 MariaDB 实库验证发现）：
  - 索引文本列的排序规则按服务器选择：MySQL 8.0+ 用 `utf8mb4_0900_bin`，MariaDB 用 `utf8mb4_nopad_bin`（MariaDB 11.4 之前没有 0900 排序规则，建表会报 `Unknown collation`），MySQL 5.7 用 `utf8mb4_bin`。
  - Console 只读 SQL 的超时在 MariaDB 上改用 `max_statement_time`（秒）；MariaDB 没有 `max_execution_time`，之前每条只读查询都会失败。
  - 结构编辑器修改列时，按 MariaDB 的 `COLUMN_DEFAULT` 写法（带引号的字面量、裸表达式、字符串 `NULL`）还原默认值；之前会把 `current_timestamp()` 当成字符串，导致 `Invalid default value`。
- Updated dependencies [f74b4a5]
- Updated dependencies [f28d8b9]
- Updated dependencies [a86bdc7]
- Updated dependencies [ce8edf5]
- Updated dependencies [f2fa3d7]
- Updated dependencies [ac72706]
- Updated dependencies [3c14aeb]
- Updated dependencies [cdf04b2]
  - @zhin.js/plugin-runtime@1.2.1
  - @zhin.js/database@1.2.0
  - @zhin.js/adapter@1.1.34
  - @zhin.js/command@1.2.2
  - @zhin.js/component@1.1.18
  - @zhin.js/feature-kit@1.1.17
  - @zhin.js/handler@1.1.17
  - @zhin.js/middleware@1.1.18
  - @zhin.js/permission@1.2.1
  - @zhin.js/schedule-feature@1.1.17

## 1.6.0

### Minor Changes

- d80964d: 修复 1.2 发版撞号：`@zhin.js/core` 与 `@zhin.js/agent` 按 minor 升到 1.2.0 时，npm 上早已有同号的旧架构版本（core 1.2.0–1.5.16、agent 1.2.0–1.2.1），`changeset publish` 只提示 already published 就跳过，导致 `zhin.js@1.1.26` 等已发布的包依赖了旧 core / agent，启动时缺少 `CHAT_ROLES`。

  本次把 core 发为 1.6.0、agent 发为 1.3.0（npm 上第一个空闲的 minor），并重新发布所有直接依赖它们的包，让依赖版本与 peer 范围指向新版本（`^1.6.0` / `^1.3.0`，不再落进旧架构版本）。

### Patch Changes

- Updated dependencies [73ef48b]
- Updated dependencies [fa22d4b]
  - @zhin.js/command@1.2.1
  - @zhin.js/schema@1.1.7
  - @zhin.js/adapter@1.1.33

## 1.2.0

### Minor Changes

- a9c7a13: 聊天角色安全审查修复（ADR 0056 修订）：

  - 角色的作用范围：Runtime 在 `sender.chatRole` 之外写入 `sender.chatRoleLevels`（每个角色最高来自哪一层）。宿主全局能力——Agent 危险工具 / exec / 文件策略、主人审批的接收人、重启实例、写全局 / 平台记忆、定时任务的高信任运行、聊天改项目配置、`icqq login` 跨适配器恢复——只认**全局层** `owner`；增删适配器账号需要适配器层或以上的 `owner`。会话 / 账号 / 适配器层的 owner 在 Agent 信任档位上按 `admin` 计（`principal.roles`），链上角色保留在 `principal.chatRole` / `chatRoleLevels`。`@zhin.js/im-contract` / `@zhin.js/core` 新增 `chatRoleHeldAt`、`hostChatRole`、`ChatRoleLevels`。
  - permit 新增层级限定写法 `<角色>@<层级>`（`owner@global`、`owner@adapter`、`admin@endpoint`……，也可写在 `role(…)` 中）；不带层级的 `owner` 含义不变。
  - 聊天 `角色 授予 / 撤销`：被替换或撤销的已有角色同样计入「被触及的角色」，低角色的授予不能覆盖同级或更高的角色，触及 owner 需更高层 owner；`角色 列表` 需要 admin，上级条目不显示身份。
  - Console `chat-roles.grant|revoke`：涉及 owner（授予、替换、撤销）需要全局 `iam.manage`；`chat-roles.list` 对调用者作用域之外的条目脱敏（`redacted: true`，`ConsoleChatRoleEntry.adapter` / `userId` 变为可选）。
  - 非关系型数据库时授予 / 撤销被拒绝（RPC 503 `chat-roles-unpersisted`，聊天回复「未保存」）；迁移来的授予只在内存生效、记录保持 pending 并标记，不再「撤销后复活」。
  - 迁移保持旧语义：适配器 `master` 迁为「没有自己 master 的账号」的账号层 owner（不再建适配器层 owner）；`ai.trigger.masters / trusted` 不再登记到声明 `runtime.sandbox` 的模拟适配器与无法判断的适配器（写日志）。
  - 线程 / 子话题沿用父会话键：Discord 线程上报为父频道 + `threadId`（出站仍发到线程）；会话无法生成会话键时退回账号层链解析，全局 owner 不再丢失角色。
  - 执行时复检重新读取发言者当前角色与机器人身份（`PermissionHost.setSenderRoleResolver` / `currentSenderRoles`）；定时任务记录创建者所在会话，到期按创建者当前角色运行，普通用户的任务以普通成员信任运行。
  - `AdapterIndex.selfStanding` 的 `cachedOnly` 读到过期缓存视为未知；入站时丢弃适配器上报的 `chatRole`，事件流发布增强后的 sender。`@zhin.js/testing` 的 `PluginTestKit` 声明的角色按全局层处理。
  - 跨群 / 账号级 Agent 工具改用层级限定：钉钉 `add_chat_members` / `update_chat`、Slack `unarchive` 要求 `owner@global`；NapCat `delete_friend` 要求 `owner@endpoint`。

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

### Patch Changes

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

- 63595fc: 功能配置新增第四级「会话」（ADR 0055），并引入聊天角色（ADR 0056）。

  - `@zhin.js/plugin-runtime`：会话解析键与转义、会话覆盖读取令牌，门禁与缓存按会话判断；锁定可来自账号层。
  - `@zhin.js/runtime`：`x-zhin-config.levels` 支持 `conversation`，新增 `conversationFields` / `selfServiceFields` / `chatAdminFields` 声明与会话覆盖校验；`configFor` / `isEnabledFor` 解析到会话层；Host 配置新增 `features.selfService`。
  - `@zhin.js/console-protocol`：`feature.*` 支持 `level: 'conversation'`，新增 `feature.conversations`、`chat-roles.list|grant|revoke` 与 `featureScopeTarget`；被上级锁定的写入返回 409 `locked`；`iam.manage` 可按作用域绑定（仅 `chat-roles.*`）。
  - `@zhin.js/core`：命令、中间件、处理器的门禁按消息所在会话判断。
  - `@zhin.js/agent`：Agent 工具与技能披露按会话层功能开关判断。
  - `@zhin.js/schema`：新增 `Schema.object(...).featureLevels(...)`，声明插件根的分层级别与会话字段。
  - `zhin.js`：实例新增会话级功能覆盖存储、聊天角色、`chat-roles.*` RPC 与群内「功能」「角色」命令（默认关闭）；所有层级的启停按「上级停用则下级锁定」执行。
  - `@zhin.js/plugin-repeater`：支持按群覆盖复读阈值与冷却，群管理员可在聊天中调整阈值。
  - `@zhin.js/plugin-rss`：支持按群关闭 RSS，被关闭的会话不再收到推送。

- c2bbdcf: 三级功能配置（ADR 0050）：插件配置按「全局 ← 适配器 ← 账号」合并，覆盖写在插件配置块的 `overrides.adapters.<别名>` / `overrides.endpoints.<别名>/<账号>` 里；上级禁用锁定下级，`null` 清空、数组整体替换。消息分发、中间件与 Agent 工具按目标账号的启用状态门禁；Console 新增 `feature.*` RPC 读写各层配置。

  **破坏性变更**

  - `overrides` 成为插件配置的保留键（与 `commandNamespace`、`disabledCommands` 一样由框架注入 Schema）；原来把 `overrides` 当普通字段的插件需要改名。
  - `PluginSetupContext` 新增必需成员 `configFor(target)` 与 `isEnabledFor(target)`；自行构造或实现该接口的代码（测试替身等）需要补齐。

  **迁移步骤**

  1. 检查插件 Schema 里是否有名为 `overrides` 的字段，有则改名并迁移配置。
  2. 自建的 `PluginSetupContext` 替身补上 `configFor` / `isEnabledFor`（可直接返回全局配置与 `true`）。
  3. 需要按账号区分配置时，在插件 Schema 字段上声明 `x-zhin-config.levels`，再在 Console 功能页或配置文件 `overrides` 里填写。

- 663473b: Agent 模型输出不能再借出站媒体段发送宿主文件（ADR 0056 §2）：

  - 此前模型可以在回复里写 `{"kind":"file","value":"file:///etc/passwd"}`（或 `/etc/passwd`）这样的「平台文件引用」，Agent 发布层原样放行，OneBot / NapCat 会把它当作本地文件读取上传；模型以 `path` 引用工作区文件时也只做了工作区与敏感文件名检查，没有按发起人角色做 `read_file` 的读取判定（普通成员可发出 `.git/config`、`package.json`）。
  - Core 新增不可信来源的出站媒体策略：`untrustedContent(content, trust)` 包装的内容在渲染器里（出站中间件与 Endpoint 之前，出站链仍唯一）只允许 http(s) 链接、有上限的内联数据（默认 25 MiB）与裸平台文件标识；本地路径（含 `file://`）只在 `trust.authorizePath` 认可或由可信代码 `trustedMediaRef()` 构造时放行；嵌套的本地来源拒绝，`html` 只保留文字，不做 `${…}` 模板替换。被拒的段替换为可见提示（「[图片未发送：媒体来源不被允许]」）并记录 `op=outbound_media_refused`。
  - Agent 的回复、流式回复（`OpenReplyStreamOptions.mediaTrust`）、场景事件回复、主动发送与 QQ / ICQQ / Telegram / Discord / NapCat / 企业微信的 Agent 工具发送都按不可信来源投递；模型引用的本地路径按发起人文件角色（只有全局 `owner` 是 `owner`）做与 `read_file` 相同的判定，需要确认的敏感读取直接拒绝。插件代码自己构造的内容不受影响；工作区内工具生成的截图、图表与 Agent 落盘的大附件照常发送。

- c606d51: 平台身份归一（ADR 0056 §1）：`@zhin.js/im-contract` 新增 `PlatformStanding`（`standing` 为 `owner` / `admin` / `member` / `guest`，可选平台原生 `roles` 与 `permissions`）及 `normalizePlatformStanding`，入站消息的发送者身份挂在 `sender.platform` 上；能力画像新增 `scene.platformStanding`，声明适配器上报其中哪些字段。适配器不再能通过 `sender.roles` 上报身份：入站时框架只保留发送者的 `id`、`name` 与校验后的 `platform`，`sender.roles` 已删除（聊天角色见 `sender.chatRole`，ADR 0056）。平台身份检查（`platform:admin` 等）、发言门控与参与者标签读 `sender.platform`（平台身份不映射为 zhin 角色），不再读取元数据里的 `senderRole` / `role` / `roles` / `senderPermissions`；`OperationSession.sender.platformRoles` 改为 `platform`。
- 1e54b1e: 安全加固：实例侧数据库宿主（Console 数据库页、原始 SQL、模型定义与事务）拒绝访问网关的 `console_*` 表，独立模式改用仅根可用的 `gatewayTableHost()`；Agent 文件工具把 SQLite 数据库文件视为敏感文件。SSH 终端目标必须配置 `hostFingerprint`，只有显式 `insecureAcceptAnyHostKey: true` 才跳过校验并在 Console 标为不安全。新增 `http.trustProxy`（受信任代理时从 `X-Forwarded-For` / `Forwarded` 推导客户端地址，用于限速、审计、协议鉴权与桥接）；带转发头的请求不再算本机连接（未配 `access_token` 的反向 WebSocket、MCP / A2A 本机免鉴权一律拒绝）。
- Updated dependencies [53932e5]
- Updated dependencies [57c6cdc]
- Updated dependencies [e1fda87]
- Updated dependencies [a9c7a13]
- Updated dependencies [120e225]
- Updated dependencies [c2bbdcf]
- Updated dependencies [63595fc]
- Updated dependencies [fd22375]
- Updated dependencies [cc7a5f9]
- Updated dependencies [518cd79]
- Updated dependencies [c2bbdcf]
- Updated dependencies [eae4ea8]
- Updated dependencies [c606d51]
- Updated dependencies [5cd9d3d]
- Updated dependencies [d655ef0]
- Updated dependencies [1e54b1e]
  - @zhin.js/adapter@1.1.33
  - @zhin.js/kernel@1.1.7
  - @zhin.js/logger@1.1.3
  - @zhin.js/feature-kit@1.1.16
  - @zhin.js/middleware@1.1.17
  - @zhin.js/command@1.2.0
  - @zhin.js/component@1.1.17
  - @zhin.js/database@1.1.8
  - @zhin.js/handler@1.1.16
  - @zhin.js/jsx@1.1.13
  - @zhin.js/permission@1.2.0
  - @zhin.js/plugin-runtime@1.2.0
  - @zhin.js/schedule-feature@1.1.16
  - @zhin.js/schema@1.1.6
  - @zhin.js/im-contract@1.1.14

## 1.1.60

### Patch Changes

- Updated dependencies [0d76a7c]
  - @zhin.js/adapter@1.1.32

## 1.1.59

### Patch Changes

- 8adce16: fix: post-refactor audit fixes across runtime, console blueprints, AI setup, and plugin stores

  - **Agent & Runtime**: adapt `DatabaseHost` models for `DatabaseEngagementJournal` after `DatabaseHost.start()` (`this[#db].select is not a function`), suppress deferred database warning in `seedInitialAiPlanIfEmpty`, lazy-load `@zhin.js/agent/runtime` in `agent-console.ts`, wrap `#receiveSideEvent` with `withEndpointEventPayload` and `captureInteraction`, select only `('id', 'timestamp')` in `SystemLogDatabaseTransport.prune()`, and surface clear install errors when optional AI/protocol packages are absent.
  - **Console Blueprints & RPC**: bundle `.ts` blueprint page entries via `esbuild` in `TypeScriptClientBuilder` so `spec`, `fields`, `dictionary`, `pollMs`, and `reviewSpec` are preserved in browser bundles; wire `CommentReviewSession` in `DeclarativePageView`; authorize `zhin.game` / `zhin.feature.game` in `plugin-console-rpc.ts`; forward `locale` in `entry-routes.ts`; pass `pluginId: entry.owner ?? entry.id` in `loadConsoleEntries.ts`.
  - **Plugin Store & Capabilities**: make `deriveStoreDisposer` idempotent in `@zhin.js/plugin-runtime`, guard nullish `carrier.resources`, handle `{ dispose }` return shapes in isolate `bootstrap.ts`, remove duplicate manual disposals in `answers`/`earthquake`, guard optional `projectLocaleToken` in `calendar`/`reminder`/`rss`/`lottery`, migrate `process-monitor` to `definePluginStore`, and align `capabilityGraph` declarations across plugins.
  - **Architectural Enhancements**:
    1. **Model Capability Baseline Catalog + Override Layer** (`@zhin.js/ai`, `@zhin.js/scaffold-wizard`, `@zhin.js/cli`): add `MODEL_CAPABILITY_CATALOG`, `inferModelCapabilities`, and `applyModelCapabilityDefaults` so built-in models carry accurate `input`/`streaming`/`toolCalling`/`thinking` baselines while preserving explicit `provider.capabilities` overrides.
    2. **Zero-Bundler Declarative Blueprint Protocol** (`@zhin.js/console-contract`, `@zhin.js/client`, `@zhin.js/pagemanager`): add JSON-serializable `DeclarativeValueExpr` operators (`$path`, `$count`, `$sum`, `$format`, `$map`, `$join`, `$coalesce`) evaluated identically across Web, IM Card, and CLI Panel projections, plus in-process `ts.transpileModule` synthesis (`synthesizePureBlueprintModule`) in `TypeScriptClientBuilder`.
    3. **Auto CapabilityGraph Convention Merge & Codegen** (`@zhin.js/plugin-runtime`, `@zhin.js/runtime`, `@zhin.js/cli`): add `mergePluginCapabilityGraph`, `scanConventionCapabilityFeatures` (auto-merged during `PluginScopeAssembler.setupTree`), and `zhin runtime codegen [dir] --write --json`.
    4. **Durable Turn Step Checkpointing** (`@zhin.js/agent`): add `TurnCheckpointStore` and `DatabaseTurnCheckpointStorage` (`agent_turn_checkpoints`) so multi-step tool turns interrupted mid-flight record completed `(assistant[toolCall] -> toolResult[])` rounds and resume from the last committed `toolResult` boundary on retry or `"继续"`/`"continue"`.
  - **UI Component System & Developer Preview Workbench** (`@zhin.js/client`, `@zhin.js/components`, `@zhin.js/cli`, `create-zhin-app`):
    - Expand `@zhin.js/client/ui` and `@zhin.js/components` with unified design tokens (`UI_DESIGN_TOKENS`), option icons (`RadioGroup`/`CheckboxGroup`), custom chart images/logos (`BarChart`/`Sparkline`/`DonutChart`/`GaugeBar`), batch table selection & sticky columns (`DataTable`), responsive viewport presets (`CardCanvas`), and shared layout/display primitives.
    - Add `zhin preview [dir]` command in `@zhin.js/cli` (and `"preview": "zhin preview"` in `create-zhin-app`) for zero-build live SSE component & page blueprint previewing, interactive `previewProps` JSON editing, canvas width/background presets, and box-model outline debugging.
  - **IM Chat Controlled Restart & Post-Restart Channel Receipt** (`@zhin.js/cli`):
    - Add `installRestartHost` (`restart` / `重启` / `reboot` command for Bot owners) and `deliverPendingRestartReceipt` so owners can trigger a supervised process restart from any IM conversation and automatically receive the restart completion summary in the originating channel once the endpoint reconnects.
    - Ignore `SIGHUP` in `NativeTypeScriptSupervisor` when running in `--daemon` mode.

- Updated dependencies [8adce16]
  - @zhin.js/plugin-runtime@1.1.23
  - @zhin.js/adapter@1.1.31
  - @zhin.js/command@1.1.17
  - @zhin.js/component@1.1.16
  - @zhin.js/feature-kit@1.1.15
  - @zhin.js/handler@1.1.15
  - @zhin.js/middleware@1.1.16
  - @zhin.js/permission@1.1.15
  - @zhin.js/schedule-feature@1.1.15

## 1.1.58

### Patch Changes

- 008ccad: Consolidate fragmented IM micro-packages (`@zhin.js/interaction` into `@zhin.js/im-contract`, `@zhin.js/ai-provider` into `@zhin.js/ai/provider`, and `@zhin.js/config-file` + `@zhin.js/isolate` into `@zhin.js/runtime`), and expose `zhin.js/schedule` convenience subpath.
- a1f1028: Sink runtime, HTTP, IM, database, inference, and agent host installers from `@zhin.js/cli` into their owning runtime packages (`@zhin.js/runtime`, `@zhin.js/host-http`, `@zhin.js/core/runtime`, `@zhin.js/agent/runtime`), extract the canonical `executeInboundTurnSpine` with `InboundTurnRecord` in `@zhin.js/core/runtime`, and unify `ZhinAgent.hostMailbox`, `AgentTurnIngressRoute`, and `EngagementJournal` onto a single Actor/Mailbox runtime spine.
- Updated dependencies [008ccad]
- Updated dependencies [a1f1028]
- Updated dependencies [5419b88]
  - @zhin.js/command@1.1.16
  - @zhin.js/handler@1.1.14
  - @zhin.js/im-contract@1.1.13
  - @zhin.js/plugin-runtime@1.1.22
  - @zhin.js/adapter@1.1.30
  - @zhin.js/jsx@1.1.12
  - @zhin.js/component@1.1.15
  - @zhin.js/feature-kit@1.1.14
  - @zhin.js/middleware@1.1.15
  - @zhin.js/permission@1.1.14
  - @zhin.js/schedule-feature@1.1.14

## 1.1.57

### Patch Changes

- 6163abc: Complete ADR 0048 (Agent Harness H4 & H5): migrate multi-Bot Venue routing, floor control, and visibility projection (`visible | summary | backstage`) into `@zhin.js/core/venue`, add shared Engagement blackboard (`board_read` / `board_write`), `follow_up`, `collaboration.budget`, Engagement Journal persistence/compaction, `zhin trace <engagement>` collaboration graph, Console engagement routes & UI, and A2A Remote Mailbox transport (`A2AMailboxTransport`), and remove `@zhin.js/workroom` and legacy `five-agent` orchestration.
- bc6ccb1: Deep audit bug fixes and 7 architectural improvements:
  - Sink Agent Turn ingress pipeline from `@zhin.js/cli` into `@zhin.js/agent/runtime` (`plugin-runtime/ingress/`) and decompose `ingress-route.ts` into modular pipeline stages.
  - Bind Session State Plane (`JsxButtonRegistry`, `InteractionRuntime`, `RuntimeInteractiveRouter`) to `PluginIncarnationRef` so active buttons and interactions survive unrelated-plugin HMR while expiring when the owning plugin reloads, and support per-conversation fallback numbering (`numberingScope: 'conversation'`).
  - Establish `conversation_events` as the canonical message SSOT and reference `conversation_event_id`, `conversation_key`, `platform_message_id`, and `message_key` in `agent_messages` (`AGENT_MESSAGE_QUERY_VERSION = 2`), threading `conversationSequence` across inbound and outbound delivery receipts.
  - Push down `DatabaseContextRepository` and `DatabaseScheduleJobStorage` full-session/full-table memory scans to indexed SQL queries.
  - Add kernel-level inbound `replyTo` and `mentioned` auto-promotion (`promoteInboundMessagePayload`) plus reusable `InboundDeduper` and `TtlLookupCache` primitives in `@zhin.js/adapter`.
  - Add `MiddlewareContext.dispatch` (`InboundDispatchSummary`) and `onAfterDispatch` hooks for `after-dispatch` middlewares, and support incremental rendering of in-place `envelope.payload` array mutations in `OutboundDeliveryRuntime`.
  - Unify `HistoryWindowTracker` and `AgentCompactionRuntime` token/message budgets (`resolveUnifiedHistoryAndCompactionBudget`).
  - Fix schema validation, database transaction connection cleanup and SQLite WAL mode, schedule timer wheel head-of-line blocking, security policy bash read paths and subagent guard propagation, group merge window permission carrier handoff, micro-compact namespaced tool matching, and WebSocket force-close / inbound segment mapping across adapters.
- 72b5a12: Improve plugin authoring DX, operator/CLI onboarding, IM/AI chat UX, CI reliability, and documentation narrative across the workspace:

  - **Plugin Authoring DX**:
    - Compare `mtimeMs` between `src/*.ts` and compiled `lib/*.js` in native TypeScript development runtime so stale `lib/` build outputs never shadow newer source edits.
    - Support `@zhin.js/schema` `Schema.object()` directly in `defineAgentTool` (`inputSchema`) with full TypeScript type inference and default value population.
    - Allow equivalent `definePlugin({ config })` and `schema.json` to coexist without throwing `PluginConfigSourceConflictError`.
    - Add `.withConfig<TConfig>()` helpers to `defineMiddleware`, `defineHandler`, `defineComponent`, `defineSchedule`, and `defineMcp`, and expose `has(token)` on `CapabilityContext`.
    - Enhance `@zhin.js/testing` with `createFakeInteraction`, automatic positional/option default parsing in `runCommand`, and `$sendTo` / `$replyTo*` helpers on `FakeMessage`.
  - **CLI, Wizard & Local Sandbox UX**:
    - Automatically seed `ai.plan.yml` into the Host database on first startup when the inference graph is empty.
    - Add domestic and aggregator AI provider presets (`qwen` / DashScope, `siliconflow`, `volcengine`, `minimax`, `openrouter`) and automatic capability pre-filling in `@zhin.js/scaffold-wizard`.
    - Add `/sandbox?token=...` query bootstrap and header token input UI for zero-DevTools local sandbox debugging, plus `zhin start` alias and unset `${ENV_VAR}` config warnings.
  - **IM Command, Interactive Fallback & AI Chat UX**:
    - Reset per-conversation fallback button numbering once previous interactive prompts finish and ignore TTL-expired bare numeric messages in group chats.
    - Deduplicate numbered option lists in text-fallback `user-interaction` prompts.
    - Support out-of-the-box `菜单` / `帮助` / `help` / `menu` aliases, flattened root command menus (when ≤ 8 commands), `-h` help flag, distinct missing-parameter diagnostics, and `@Bot /cmd` mention stripping in group chats.
    - Preserve `<header>` / `<footer>` in HTML text fallback, format Markdown tables cleanly in plain-text fallback, bind tool approval prompts to master senders, and lower turn progress feedback interval to 15s.

- Updated dependencies [fed2c27]
- Updated dependencies [bc6ccb1]
- Updated dependencies [72b5a12]
  - @zhin.js/plugin-runtime@1.1.21
  - @zhin.js/schema@1.1.5
  - @zhin.js/database@1.1.7
  - @zhin.js/im-contract@1.1.12
  - @zhin.js/adapter@1.1.29
  - @zhin.js/middleware@1.1.14
  - @zhin.js/command@1.1.15
  - @zhin.js/component@1.1.14
  - @zhin.js/feature-kit@1.1.13
  - @zhin.js/handler@1.1.13
  - @zhin.js/schedule-feature@1.1.13
  - @zhin.js/permission@1.1.13
  - @zhin.js/kernel@1.1.6
  - @zhin.js/jsx@1.1.11

## 1.1.56

### Patch Changes

- b249e5e: ADR 0044 C4：事件映射迁出 core。新增 `@zhin.js/adapter-onebot-events`，承载 OneBot v11 / NapCat / icqq 的原始通知与请求 → 标准事件映射（`receiveOneBotLikeSideEvent`、`mapNoticeParts`、`mapRequestParts`、`resolveSideEventDedupeKey` 及 OneBot 映射表，icqq 差异用覆盖表表达）；KOOK、Slack 的映射迁入各自适配器；`@zhin.js/core` 只保留标准事件名、类型与 `buildNotice` / `buildRequest` / `buildSystem` / `senderFromId`，不再含任何平台名。core 不再导出上述映射函数与 `ONEBOT_/KOOK_/SLACK_NOTICE_PARTS_MAP`、`SideEventPlatform`、`OneBotLike*` 类型，适配器改从共享包导入。
- 57661f6: core 转出 ADR 0044 能力类型（`TurnCapabilities` 等）与 `adapterFeatureId` / `isAdapterIndex`，agent 层经 core 读取，遵守依赖分层（agent 不直接依赖 adapter）。
- cbd3f14: ADR 0044 integration and C6 guard. `delivery.spool` now reproduces the pre-0044 media rule (icqq `false`, every other official adapter `true`). icqq narrows `actions.recall.others` unless the Bot is admin or owner, and declares recall for groups. Endpoint kind capabilities merge the Endpoint's `operations` (Discord reactions keep working; Discord declares reaction feedback). Adapters in the `@zhin.js/` scope are trusted: their custom prompt text is not labelled `external_content`. Core no longer keeps a telegram/discord interactive-policy table (adapters declare `segments.interactive`). New `pnpm check:no-platform-branches` blocks platform-name branches in runtime code.
- b652db3: Keep default Database, Core and Agent declarations independent of unselected external database drivers. Memory and SQLite remain available from the root; native MySQL, PostgreSQL, MongoDB and Redis classes/configuration move to their precise `@zhin.js/database/dialects/*` entries. TypeScript `Registry.create()` callers select the corresponding dialect types, and third-party dialects augment the single `@zhin.js/database/registry` contract.

  This updates author imports: plugins using these new entries need `@zhin.js/database >=1.1.6` (pending this patch release). Built-in registration, synchronous creation, connection-time driver loading and existing Host database configuration remain unchanged. No drivers, type peers, data migration or version bump are added by this change.

- 0315ba0: 用统一的 Service／Account／Profile 运行时替换旧 Provider／Catalog 选型入口；支持 Host 订阅账号、固定模型、结构化决策多用途与动态持久选择。命令、工具及委派任务绑定真实 operation／generation，权限、配额与取消不通过全局最新对象传递。

  新增显式导入与恢复 journal、只读预览及旧 Session 完整身份绑定；向导单独生成 ai.plan.yml。旧插件接口需要与本次配套 patch 一起迁移，最低版本／旧支持上限与恢复流程见 docs/ai/provider-upgrade.md。本声明不表示版本已经发布，不执行版本提升、登录、真实模型调用、迁移用户数据或部署。

- Updated dependencies [cbd3f14]
- Updated dependencies [299863a]
- Updated dependencies [aaa93d7]
- Updated dependencies [4fe49b5]
- Updated dependencies [b652db3]
- Updated dependencies [0315ba0]
  - @zhin.js/adapter@1.1.28
  - @zhin.js/im-contract@1.1.11
  - @zhin.js/plugin-runtime@1.1.20
  - @zhin.js/feature-kit@1.1.12
  - @zhin.js/database@1.1.6
  - @zhin.js/command@1.1.14
  - @zhin.js/component@1.1.13
  - @zhin.js/handler@1.1.12
  - @zhin.js/middleware@1.1.13
  - @zhin.js/schedule-feature@1.1.12
  - @zhin.js/jsx@1.1.10
  - @zhin.js/permission@1.1.12

## 1.1.55

### Patch Changes

- b0c02a2: Keep the published `Keyboard` / `Action` JSX helper declarations on their leaf type module instead of `import("../index.js")`, so consumers of `zhin.js/command` / `zhin.js/adapter` no longer type-check core's full entry (which needs `@zhin.js/ai` and optional database drivers).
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

- 032dc96: Only replay a failed scheduled task when its actual tool calls can be proven safe to repeat. Preserve committed or unknown effects, original attempt results and canonical delivery receipts instead of retrying the whole task after an observation or notification failure.

  Add generation-owned execution history for run times, attempts, basic progress, final output and separate delivery outcomes. Use the configured file or SQL backend, retain a UTC calendar month, and expose full-scope Console read and expired-history cleanup endpoints. Deleted task definitions do not delete their execution history; unfinished records are shown as unsettled or interrupted without automatic recovery.

  Keep observation writes independent of business execution. Coalesce snapshots through one bounded owner, including audit and optional activity projections. At most 128 completed runs / 16 MiB of unpersisted terminal snapshots are retained, including an in-flight snapshot; oversized or overloaded records produce visible recording gaps and never replay work. Shutdown does not wait indefinitely for an unabortable observation write.

  The optional internal Tool effect reporter grants no authority and does not require a plugin API floor change. Existing tools continue to work without it; undeclared effect safety is not inferred from their names or returned text. The Console execution-history UI requires the corresponding new Host endpoints; this changeset does not publish or deploy either application.

- Updated dependencies [b88e988]
- Updated dependencies [c15cef9]
- Updated dependencies [af8f803]
- Updated dependencies [26fda97]
- Updated dependencies [976886c]
- Updated dependencies [032dc96]
  - @zhin.js/adapter@1.1.27
  - @zhin.js/im-contract@1.1.10
  - @zhin.js/middleware@1.1.12
  - @zhin.js/plugin-runtime@1.1.19
  - @zhin.js/jsx@1.1.9
  - @zhin.js/command@1.1.13
  - @zhin.js/component@1.1.12
  - @zhin.js/feature-kit@1.1.11
  - @zhin.js/handler@1.1.11
  - @zhin.js/permission@1.1.11
  - @zhin.js/schedule-feature@1.1.11

## 1.1.54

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

- f8505b0: Expose a read-only projection of current conversational prompts for the live Sandbox connection. Recover only delivered, unanswered prompts bound to the original scene, subject, deadline and active generation; answers continue through the existing single-settlement IM interaction path.
- Updated dependencies [2c3610a]
- Updated dependencies [a9f4e48]
- Updated dependencies [2c3610a]
  - @zhin.js/adapter@1.1.26
  - @zhin.js/feature-kit@1.1.10
  - @zhin.js/command@1.1.12
  - @zhin.js/handler@1.1.10
  - @zhin.js/middleware@1.1.11
  - @zhin.js/plugin-runtime@1.1.18
  - @zhin.js/component@1.1.11
  - @zhin.js/schedule-feature@1.1.10
  - @zhin.js/permission@1.1.10

## 1.1.53

### Patch Changes

- c58c589: Group deferred tools by their canonical plugin or MCP server instead of installation paths. Omit already represented delivered text and ledger facts only from the current model projection, preserving full history and restoring facts when their covering reply leaves the active context. Allow tools to declare a synchronous, read-only availability predicate before turn disclosure, with execution-time checks remaining authoritative.

  Preserve every confirmed platform message identity across Agent replies and ICQQ split sends. Give each bubble its own stable single-message alias while retaining the reply's ordered association; preserve confirmed prefixes on partial delivery without retrying or inventing unknown message IDs.

- Updated dependencies [6345a38]
- Updated dependencies [ff3efe7]
- Updated dependencies [c58c589]
  - @zhin.js/adapter@1.1.25
  - @zhin.js/im-contract@1.1.9
  - @zhin.js/jsx@1.1.8

## 1.1.52

### Patch Changes

- f67883e: feat(group-rules): ADR 0039 切片 E — content-moderation 迁移到群规执行器（有意的行为收紧）

  - content-moderation 只判定广告 / 辱骂，判定后经新的 `groupRuleViolationToken`（`@zhin.js/core/runtime`，Agent host 提供）交给群规执行器；插件自身不再调用平台禁言 / 踢人。
  - 迁移：`groupModeration` 名单里的群首次有消息时，按默认模板「提醒 → 警告 → 禁言 600 秒，冷静期 30 分钟」为广告、辱骂各生成一条**待确认**规则并在群里出预览卡；**群主 / 管理员确认前只提醒 / 警告，不再自动禁言**。未装 Agent 时插件也只提醒 / 警告。
  - **新人发广告不再直接踢**：入群 10 分钟内的明确广告改为出一张踢人审批卡（每次人批），驳回或超时不踢。
  - 升级须知：原先自动禁言 / 踢人的群，升级后需群主或管理员在群里发 `/rule approve <短码>`（或 Console 批准）一次才恢复自动禁言；踢人始终逐次人批。

- 4d728c0: ADR 0043 §4 + §5 (H4) and the ADR 0041 actor-only amendment. Participant headers are no longer stored: user messages keep only `actor`, assistant messages keep `assistantActor` (plus the delivered `messageId`), and the header is rendered at the LLM boundary; legacy rows that still carry `name` are read as before. Headers now use session message aliases `id:m<n>` (an ordinal over the stored active path, so already-sent prefixes never change), `time:HH:mm` shown only when a minute has passed since the last shown time (the first message and the first message of a day also carry `date`), and `reply_to:m<n>` when the message replies to one inside the visible window. A reply to a message outside the window gets one `[quote id:…;user_id:…;time:…;] <first 120 chars>` line (media as placeholders, a forward expanded one level) so the model no longer needs `inspect_conversation_reference` for ordinary quotes; the quote is resolved by the ingress through the reference port (3 s timeout) and stored as structured `UserMessage.quote`. Tool arguments named `message_id` / `message_ids` / `*_message_id` / `reference` and `reply` segments accept the alias as well as the platform id; `inspect_conversation_reference` also accepts the quoted message id.
- 24a2b71: Danmaku mode (ADR 0038 slice E1): adapters can declare the `liveDanmaku` capability. In their conversations every danmaku is a candidate; the Agent collects them in one window (`ai.agent.inboundQueue.live`: `windowMs` 10000, at least `minIntervalMs` 15000 after the previous danmaku reply, newest 100 kept) and replies once — `mode: pick-one` (default) picks one danmaku and `@`s its viewer, `summary` answers the window as a whole. Danmaku turns run as an anonymous viewer with only tools that declare the new `readOnly: true` flag (native file reads, web search / fetch, knowledge and memory search are marked), no skills, sub-agents, MCP or shell, and never an approval card. Replies are audited as `danmaku_window_picked` with the candidate count and the viewers picked.
- 3771f7a: 修复同一群先后两人入群时后一次入群被当重复事件丢掉：side event 去重键（core 与 icqq）加入成员与操作人。
- 4f96ad5: Fix member-join welcome display: icqq now sends the mention's display name as the `at` element text, the joining member's nickname from the notice is threaded into `target.name`, and icqq group messages populate `conversation.name` from `group_name` so `{group}` renders the group name instead of the group number.
- Updated dependencies [e23cabc]
- Updated dependencies [24a2b71]
- Updated dependencies [d0e1fac]
- Updated dependencies [4f96ad5]
  - @zhin.js/adapter@1.1.24
  - @zhin.js/im-contract@1.1.8
  - @zhin.js/jsx@1.1.7

## 1.1.51

### Patch Changes

- 18296cf: 群欢迎 A9 方案 ②（#1012）：新增 `memberWelcomeOwnerToken`，Agent host 在根作用域提供。group-suite 欢迎发送前询问归属；会话开启 session-ops `welcome.enabled` 时让路不发，由 MemberLifecycle 发唯一一条，两边同时开启不再双发。未装 Agent 或会话未开启时行为不变。
- 08e64de: Expose current ICQQ conversation and bot-role inspection through a private Agent skill. Add conversation-scoped quote, merged-forward, own/member recall, and owner-approved leave-group tools with live platform checks and documented guild-channel limitations.

  Include real message IDs in the existing turn and conversation context so message operations can target actual messages without guessing.

- 9cade30: 修复国际化调用链遗漏：Agent 审批、管理命令和错误反馈采用可信语言及实际命令前缀；游戏快捷帮助、工具反馈、平台默认卡片和后台通知贯通语言。协议即时回复复用受运行代约束的个人语言查询，业务验证支持不改变审批身份的双语展示元数据。

  AI 正文、进度与耗尽摘要统一优先遵从用户明确语言要求，再跟随实际输入；个人／项目语言仅作兜底，固定界面文案继续使用配置语言，不增加翻译调用。

  GitHub 工作区为 Git clone/pull/fetch/ls-remote 显式分隔选项与位置参数，保留仓库和分支校验；顺序写入 Bot 名称和邮箱，避免竞争同一配置文件锁。

- 53bc6a0: 提供简体中文和英文的项目与个人语言能力，复用 SQL 用户状态并固定多轮交互语言。命令提示使用当前命令索引、实例命名空间和实际前缀；可信语言贯穿消息、工具与计划任务。新增双语目录和 Schema 显示元数据，创建及配置向导支持语言选择；保留既有配置、权限、时区与投递语义。修复 Root Feature 热更新时 setup 能力丢失，并为已有任务表显式增补语言字段。
- 66b6404: 让活动反馈、内容审核默认提示和后台任务通知保持发起操作或任务创建时的语言，并将语言沿现有 Host、精确投递目标与主动发送链传给适配器。

  显式配置的提示、用户及模型原文保持不变；审核默认提示仅在未配置模板时本地化，异步审核固定入队时语言，不修改审核规则、调度、权限或重试行为。

- adb4af2: 允许应用 Root 显式选择命令反馈、菜单展示与按完整会话区分的出站展示偏好。未配置、返回 undefined 或策略函数异常时沿用默认展示；保留权限、30 项分页、代际隔离和统一发送链，投递失败不重试。
- 69f9ef6: Scene awareness (#996): high-priority social events (bot muted/unmuted, join request, member joined/left, group notice updated, bot poked) now wake one short Agent turn on their own after a 3–5 s coalesce window (at most one wake per scene every 15 s), without waiting for the next human message. Low-priority events (reactions, card/title/remark changes, person-to-person pokes) never wake alone. Every turn carries the recent scene events as a short ephemeral `[Scene events]` block (≤5 lines / ≤200 chars) that is never stored in `agent_messages`. When the bot cannot speak, the wake only updates the session profile and skips the model, same as the session-profile speak gate. Configure with `ai.trigger.sceneEvents` (`conversations` defaults to `ai.trigger.ambient.conversations`).
- 17d1301: 新增危险工具硬闸（ADR 0036 切片 E，fail-closed）：

  - 工具可以声明 `risk: 'dangerous' | 'safe'` 和 `riskCategory: 'member' | 'publish' | 'funds' | 'identity'`。宿主内置一份危险工具清单，`ai.toolHardGate.dangerousTools` 只能把工具调高为危险，插件声明 `safe` 不能调低。
  - 危险工具执行前必须拿到一次全新的人工审批（`humanOnly`），`execApprovalMode: bypass`、自动审核、主人自动放行和已记住的授权都不能越过。拒绝、超时（默认 5 分钟）、无人可批都按拒绝处理，本轮不再重试同一工具或同一类别。
  - 资金类（`funds`）默认禁用；打开 `ai.toolHardGate.allowFunds` 后仍需审批。
  - 无人值守的轮次会排进审批队列，Console 通过 `plugin.root.tool-approvals` 查看、`plugin.root.resolve-tool-approval` 批准或拒绝（权限 `tool_approvals:read` / `tool_approvals:resolve`），批准后下一次同参数调用只放行一次。
  - 结果写进 `ai_decision_events`：`tool_hard_gate`（allow / deny）、`tool_approval`（defer / allow / deny），safe / 只读工具放行但仍写 `tool_call`（allow）；新增码 `tool_approval_requested`、`tool_approval_approved`、`tool_funds_disabled`、`tool_hard_gate_latched`、`tool_safe_allowed`（追加在码表末尾）。

- Updated dependencies [334e92d]
- Updated dependencies [0fc0219]
- Updated dependencies [560c549]
- Updated dependencies [144a17b]
- Updated dependencies [9cade30]
- Updated dependencies [53bc6a0]
- Updated dependencies [e7b72a4]
- Updated dependencies [b8e594e]
- Updated dependencies [66b6404]
- Updated dependencies [adb4af2]
- Updated dependencies [69f9ef6]
  - @zhin.js/adapter@1.1.23
  - @zhin.js/plugin-runtime@1.1.17
  - @zhin.js/command@1.1.11
  - @zhin.js/permission@1.1.9
  - @zhin.js/schema@1.1.4
  - @zhin.js/im-contract@1.1.7
  - @zhin.js/component@1.1.10
  - @zhin.js/feature-kit@1.1.9
  - @zhin.js/handler@1.1.9
  - @zhin.js/middleware@1.1.10
  - @zhin.js/schedule-feature@1.1.9
  - @zhin.js/jsx@1.1.6

## 1.1.50

### Patch Changes

- f98025b: 自动输出统一的每轮 Agent 用量汇总，DEBUG 展示模型调用与首请求上下文预算。沿用 TurnTrace 汇总主回合及子回合，传递缓存写入、模型身份和用量可用性；未知或部分数据明确标记，日志不包含消息、提示词或工具内容。
- 66ec1a5: Batch queued group moderation by conversation and sender while allowing ordinary inbound handling to continue. Preserve original-message evidence, notice-based escalation, model-owned recall and generation cancellation. Bound each group's pending buffer, explicitly audit reviews skipped at capacity, and attribute shared completions proportionally without counting the group request more than once. Older completion hosts retain per-message attribution.
- 7d68df6: 精简 Agent 内置固定提示词与消息说明，保留工具、审批和结构化回复能力。适配器 Skill 按会话场景拆分，群／频道管理仅向对应场景披露；提示段与模型消息段支持场景声明，沿用当前回合权限和 generation 投影。
- bf0fa9f: Say failures in a chat voice. In IM turns a failed reply no longer reads "模型服务当前限流，已自动重试仍未成功…", "模型调用失败：…请检查 API 密钥与网络后重试", "模型未能生成符合消息格式的回复…" or "❌ AI 处理失败: …"; the bot says something like "刚卡了一下，你再说一遍？" (tired / confused / refusing lines for quota, overlong context and safety blocks, nothing for a cancelled request). The owner (master) also gets a short cause in brackets. Full errors stay in the logs, non-chat origins keep the precise messages, and a configured `ai.trigger.errorTemplate` is still honoured.
- 3326db3: 减少已加载 Skill、工作区规则和工具参数 Schema 的重复上下文；保留原始记录、更新版本和压缩检查点。合并等价消息输出 Schema，稳定请求前缀与工具顺序，并沿现有开关扩展 Anthropic 历史缓存标记。上下文追踪包含输出 Schema 和去重后的消息估算。
- e91235e: Let the bot answer with a reaction, the way a person taps 👍 instead of typing. Adapters declare reactions with `segments.reaction` (values with meanings, optional scopes); the reply schema then has a `reaction` field limited to those values, the instruction says when a reaction alone is enough, and the reply port applies it to the message being answered before any words. icqq offers 21 QQ face reactions in groups.
- 3781f1c: 支持多模态感知备用模型和 ICQQ 原创表情识图；增强语音回复的使用指引与错误提示，让已启用的 TTS 回复无需逐次审批。ICQQ 踢人工具使用 human 策略，每次都要求独立人工审批，不能由自动审核或历史授权替代。

  内容审核支持按账号和群显式开启广告、辱骂审核：提醒、警告、10 分钟禁言，通知通过 @ 对应成员说明处理结果，30 分钟无新违规重置；提醒/警告是否撤回原消息由模型结合上下文决定。入群 10 分钟内的明确广告可直接踢出，执行前刷新权限和入群时间；审核、通知或平台操作结果不确定时不盲目重试。

  并发消息独立审核并按到达顺序保存上下文，仅处罚和通知使用成员预留；重复投递不覆盖正在等待的撤回决定。接受完整 JSON 代码块，记录无效审核结果。人工确认显示具体参数，并在等待确认时隔离参数，确保批准对象与执行对象一致。

- Updated dependencies [7d68df6]
- Updated dependencies [e91235e]
- Updated dependencies [6da2bad]
- Updated dependencies [3781f1c]
  - @zhin.js/adapter@1.1.22
  - @zhin.js/database@1.1.5
  - @zhin.js/plugin-runtime@1.1.16
  - @zhin.js/im-contract@1.1.6
  - @zhin.js/command@1.1.10
  - @zhin.js/component@1.1.9
  - @zhin.js/feature-kit@1.1.8
  - @zhin.js/handler@1.1.8
  - @zhin.js/middleware@1.1.9
  - @zhin.js/permission@1.1.8
  - @zhin.js/schedule-feature@1.1.8
  - @zhin.js/jsx@1.1.5

## 1.1.49

### Patch Changes

- 974fa85: Add ambient group engagement (`ai.trigger.ambient`): for a group message nobody addressed, wait for the burst to settle, apply a per-group cooldown and hourly cap, and let a judge model decide whether the bot would naturally chime in. Engaged turns tell the Agent nobody called it, so it can still return no messages. Mentions, quotes and DMs are unchanged and always reach the Agent. Off unless groups are listed; `mode: shadow` logs judgments without replying.
- 1e9b3d6: Keep the bot's own messages in conversation context, labeled `You (this bot)`, instead of dropping them. Without them the Agent could not tell its own words from the members', missed what it sent outside its reply (command replies, music cards, scheduled notices) and lost the order of the chat. Progress updates (`⏳`), messages the bot later recalled (activity indicators) and interaction prompts with their answers stay out. An inbound message without a sender is now recorded as `Unknown sender` so it is never mistaken for the bot's own.
- Updated dependencies [070bb6b]
  - @zhin.js/kernel@1.1.5

## 1.1.48

### Patch Changes

- db06de8: An outbound payload that fails to render (for example a JSX card given an object as a child) is still rejected without leaking details to chat, but now logs a warning with the reason instead of failing silently. `ZHIN_LOG_LEVEL` / `LOG_LEVEL` now take effect even when the config sets no `log_level`; an empty variable counts as unset.

## 1.1.47

### Patch Changes

- 5be09ae: Re-export the `ConversationRef`, `DeliveryReceipt`, `CapabilityContext` and `OperationClientPort` types from `@zhin.js/core` and `zhin.js`, so toolkits such as `@zhin.js/testing` can type against the app's single `zhin.js` tree instead of depending on `@zhin.js/im-contract` and `@zhin.js/feature-kit` directly (#899). Type-only and additive.
- a3ab153: Adapters can declare `segments.model` per segment type (extra optional string fields the model may fill, plus a prompt hint) that only that platform's Agent replies see. icqq now declares the segment types its encoder supports and a share extension, so the Agent can send music share cards from tool results.
- e8f7309: Agent structured replies now offer only the segment types the reply endpoint delivers (derived from the adapter's `segments.supported`), and the model can send quick-reply keyboard buttons. reply / forward / face are no longer offered to the model because it has no reliable source for their platform IDs.
- 5afc18f: 引用一条消息再发送指令（例如引用入群申请通知回复「同意」）现在能正常匹配指令。平台把引用段放在文本之前，此前没有指令前缀时引用段挡在指令名前面导致不匹配、消息落到 AI；现在开头的引用段会移到指令文本之后参与参数解析，`message.replyTo` 不变。
- d3563d9: Plugins can now import the AI completion contract from the `zhin.js` main entry without depending on `@zhin.js/agent` (#877). `@zhin.js/core` defines `aiCompletionToken` (same id, and `@zhin.js/agent` re-exports the same object), the `AiCompletion*` / `UsageSubject` types, `usageSubjectFromMessage(message)` (same quota key rules as Agent turns; returns `undefined` when the message has no sender), `isAiCompletionQuotaError(error)` and `hasResource(context, token)`. Construction and capability contexts gain an optional `has(token)` member (the built-in ones and the `@zhin.js/testing` fake plugin implement it), so plugins can check for optional resources without try/catch.
- c618eb7: IM conversation turns now get a chat prompt: the workspace persona (SOUL.md) leads, a chat style section replaces the report-style one, and the coding-workflow sections are reduced to a short "workspace tasks" note; critical rules no longer claim to override the persona. Structured replies become `{"messages":[{"segments":[...]}]}` so the model can send several short messages, delivered in order with a short pause; a legacy single `{segments}` reply is still accepted. Workspace prompt files may use a `{{nickname}}` slot filled from `ai.agents.<name>.nickname` (default `Zhin`).
- fbfefb7: Share segments accept `data.platform` (the song's music service: qq, netease, kugou, kuwo, migu). icqq maps it to the matching music app id when `config.appid` is absent and offers it to the Agent; adapters that cannot render share app metadata reject it like `audio` and `config`.
- Updated dependencies [8302701]
- Updated dependencies [9943df6]
- Updated dependencies [a3ab153]
- Updated dependencies [de5b2a1]
- Updated dependencies [c5741c0]
- Updated dependencies [d3563d9]
- Updated dependencies [584161e]
- Updated dependencies [2a1a3d9]
- Updated dependencies [e40899f]
- Updated dependencies [fbfefb7]
  - @zhin.js/command@1.1.9
  - @zhin.js/adapter@1.1.21
  - @zhin.js/feature-kit@1.1.7
  - @zhin.js/im-contract@1.1.5
  - @zhin.js/component@1.1.8
  - @zhin.js/handler@1.1.7
  - @zhin.js/middleware@1.1.8
  - @zhin.js/schedule-feature@1.1.7
  - @zhin.js/jsx@1.1.4

## 1.1.46

### Patch Changes

- c407bd2: 安装 HTML 渲染能力时，内置指令菜单通过统一发送链生成菜单图；渲染失败或平台无法投递图片时保留原有文本菜单。菜单采用可自定义标题、配色与背景的三列主题，每页最多 30 项，支持根菜单与插件菜单翻页。平台同时支持原生 Markdown 与按钮时自动附加上一页、下一页控件，在边界禁用；其他平台保留文本导航。Telegram 禁用按钮映射为 Bot API 10.3 DisabledButton。补充中英文文档。
- 064b06d: 通过中立的 operation input 生命周期 hook 将真实入站运行代的退休信号传给 CommandContext.signal，使补问与确认能及时取消。
  保留旧 lease 普通操作和已开始发送的正常排空语义，不全局拦截回复。
- b58548a: 为命令增加可选冷却、并发准入与一次进度提示，以真实发送者和完整会话身份隔离；Root 预算跨热更新共用，并在业务、渲染、中间件和已启动发送真正结束后释放。准入拒绝通过 limited 状态与有界原因进入消息诊断，避免回落到 AI。
- e914a93: 新增按消息查看的有界运行诊断，关联真实入站决策与发送结果，保留平台降级原因且不存储消息正文或原始异常。
- e914a93: 改善跨平台富消息的文本降级：保留安全链接、列表层级、表格列和图片描述，避免输出嵌入媒体与链接凭据；代码内容和作者指定的 HTML 备用文本继续保留。

  文本键盘降级不再为禁用按钮注册可执行编号或别名；启用按钮的显示编号与当前会话、generation 的实际映射保持一致。

- 064b06d: 提供只读 SnapshotLease.retirementSignal，在运行代退休时及时结束交互等待，同时保留旧操作的 lease 排空语义。
  问答在发送提示前建立精确会话与发送者约束，发送异常撤销等待；原生回答使用每题独立的短 callback token，避免旧按钮回答新问题。
- Updated dependencies [c407bd2]
- Updated dependencies [064b06d]
- Updated dependencies [a50fc8a]
- Updated dependencies [b58548a]
- Updated dependencies [9816c18]
- Updated dependencies [064b06d]
- Updated dependencies [7edd04c]
  - @zhin.js/command@1.1.8
  - @zhin.js/feature-kit@1.1.6
  - @zhin.js/permission@1.1.7
  - @zhin.js/plugin-runtime@1.1.15
  - @zhin.js/handler@1.1.6
  - @zhin.js/adapter@1.1.20
  - @zhin.js/component@1.1.7
  - @zhin.js/middleware@1.1.7
  - @zhin.js/schedule-feature@1.1.6

## 1.1.45

### Patch Changes

- dd7f25f: Agent 的 IM 最终回复默认使用统一的 segments JSON Schema，贯通校验、终态事件与统一发送链路，支持文字、Markdown、真实用户 mention 与图片等媒体段。拒绝非法结构并保留媒体策略、泄漏检查和非 IM 调用边界。

## 1.1.44

### Patch Changes

- 75e26a6: Raise the supported Node.js range to `>=22.19.0` (was `^20.19.0 || >=22.12.0`). `@zhin.js/ai` depends on undici 8, whose `engines` require Node >=22.19.0; on Node 20 it crashes at import (`webidl.util.markAsUncloneable is not a function`). CI already tests only Node 22 / 24 / 26. `zhin doctor`, `zhin new`, `zhin migrate` and `create-zhin-app` now check for and write the same range.
- fdc2148: Unblock external plugin authors.

  - Published manifests no longer expose the source-only `development` export condition (it pointed at `./src/*.ts`, which is not in the tarball, so Vitest 4 and other tools that enable `development` failed to import Zhin packages). Each package now carries `publishConfig.exports` without that condition; `pnpm publish` swaps it in when packing, and the monorepo keeps source-level development.
  - `zhin new` no longer crashes without arguments (uses inquirer `select` instead of the removed `list` prompt; same fix for `zhin onboard` and `zhin pub`). The generated package.json uses `^x.y.z` ranges derived from installed versions instead of `latest`, declares capability packages as optional peers (plus devDependencies for local tests) instead of dependencies, sets `zhin.entry` to `./plugin.js` and builds sibling JavaScript on `prepack`, fixes the adapter template test, and adds `--package-name`. `--skip-install` now also skips the project-root install.

- Updated dependencies [75e26a6]
- Updated dependencies [fdc2148]
  - @zhin.js/adapter@1.1.19
  - @zhin.js/command@1.1.7
  - @zhin.js/component@1.1.6
  - @zhin.js/database@1.1.4
  - @zhin.js/feature-kit@1.1.5
  - @zhin.js/handler@1.1.5
  - @zhin.js/im-contract@1.1.4
  - @zhin.js/interaction@1.1.2
  - @zhin.js/jsx@1.1.3
  - @zhin.js/kernel@1.1.4
  - @zhin.js/middleware@1.1.6
  - @zhin.js/permission@1.1.6
  - @zhin.js/plugin-runtime@1.1.14
  - @zhin.js/schedule-feature@1.1.5
  - @zhin.js/logger@1.1.2
  - @zhin.js/schema@1.1.3

## 1.1.43

### Patch Changes

- bf52b40: 修复 IM 会话事件背景污染当前回复：机器人撤回自己发出的消息（如活动指示「正在处理中...」的 autoRemove）不再进入下一轮的会话事件上下文；超过 30 分钟的积压消息不再注入；事件块明确标注为背景、不要直接回答，并提示下一条用户消息才是需要回复的当前消息。
- bf52b40: Harness 组合修复：直接调用被策略移除的 bash 不再被自动加载进会话；standalone 子 loop 支持传入父 turn 策略以同样隐藏 bash；交互提示的回答（如审批回复 y）不再作为背景事件进入下一轮上下文。
- bf52b40: 修复 IM 审批静默拒绝：审批结果区分「用户拒绝 / 审核器拒绝 / 超时 / 无审批通道」，并以不诱导重试的文案返回给模型；审批提示支持回复 y/同意、n/拒绝；超时不再被当作用户拒绝记忆；owner 读取工作区内 package.json、锁文件等非机密项目文件不再需要确认（.env、密钥等仍需确认，写入审批不变）。
- 386150d: Unify command parameters, options, validation and help; provide IM middleware defaults, exact persistent delivery targets and owner-scoped atomic state. Derive plugin configuration types, defaults, validation and Console metadata from one declaration, preserve plugin ownership and generation admission, and keep process database, scheduler and outbound resources private to the root. Reject inline configuration in isolated plugins inside their own realm; isolated configuration uses schema.json.

  Reject ambiguous optional/rest routes and undefined dynamic defaults, preserve optional parameter types and help handling, and validate Console edits with the Runtime configuration engine. Keep unrelated plugin entries cached during helper reloads, expose initial configuration metadata before login completes, and drain admitted Host operations while rejecting retired or failed-generation access.

  Keep schedule activation and hot reload atomic, preserving published jobs when a candidate fails; preserve immutable database query branches and path-only command parameters. Report background unhandled rejections for the Runtime Process Host, observe ICQQ heartbeat and reconnect login failures through the SDK reconnect policy, and normalize inline image data URLs before ICQQ file or base64 delivery.

- 9891e66: 入站消息 `origin` 标签（self / member / peer_bot / human）与出站 ledger 兜底：

  - 新增 `Message.origin`（仅由 InboundRuntime 经 Peer Registry、出站 ledger 与 `roomMembershipToken` 端口可信判定，绝不读取正文或 metadata）。
  - self / member / peer_bot 来源的消息只记录（self 不重复记录），不触发命令、handlers、middleware、ingressRoute 或 agent turn；无法判定时 fail closed 为 peer_bot。
  - `[sender:...]` 标签增加 `origin=`（缺省时输出不变）；`createRuntimeTurnAccess` 对非 human 来源抛错。
  - `stripUserSpoofedSenderPrefix` 改为转义正文中所有伪造的 `[sender:` / `[origin:` 标签（全角 `［`），不再剥离开头。
  - 新增 `roomMembershipToken` 端口；Room 成员端口的实现、“Registry 未就绪的 Room 不开始协作”以及背景上下文块中 peer_bot 消息的标签留给后续条目（Room 激活 / Room Bus）。

- 9891e66: 入站来源判定的摘要兜底仅用于 group/channel 会话；Registry 就绪且账号已知的发送者不再走摘要匹配；摘要命中最多映射为 peer_bot / member（只记录），不再映射为被丢弃的 self，修复真人复读 Bot 文本被静默丢弃。plugin-runtime/im 入口改为具名导出 MessageOrigin、isMessageOrigin、RoomMembershipPort、roomMembershipToken，来源分类器实现细节标 @internal。
- 4778587: 补齐 Console 安装配置闭环所需的精确配置路径、端点身份、平台就绪与验证计划失效语义，并保存历史消息的方向及实际投递诊断。

  修复真实 ICQQ 入站目标保存了插件 owner 而非平台标识、导致提醒投递被身份校验拒绝的问题；无关插件配置变更保留原有适配器连接。

  保证候选事件在当前代快照发布后准入，并避免安装过程中依赖文件变动提前中断插件管理操作。

  明确 Adapter/MCP 客户端创建仅提供所属 owner 的配置与资源，跨 Feature 查询由当前 operation 上下文负责；入站诊断记录接收时刻，避免慢指令的回复在历史中先于指令。

- 40537e3: 修正 Console 配置 Schema 的本地包、实例别名和嵌套插件解析，按 Runtime 的包解析规则定位；合并继承插件后检查重复实例。缺失 Schema 与非法 Schema 分别反馈。校验 required 元数据，递归拒绝插件文件中表单不支持的引用、组合、动态字段与 JSON Schema 元组，避免丢弃约束后展示不完整表单。内置 Host 配置保留既有字段投影，复杂配置仍可使用配置文件或源码编辑器；不将该投影视为完整 JSON Schema 编辑器。

  业务 Outbound Host 发送会拒绝失败、拦截、不支持或结果未知的投递，避免转为成功的空消息 ID；回执保留明确的平台拒绝状态与未知状态，不凭错误码覆盖投递证据。可选状态提示仍由调用方处理发送失败。

  RSS 从公开 Message 字段提取会话，以端点隔离订阅，拒绝缺失或不支持的父频道/线程地址，避免改投其他会话。无效来源的 extractChannelInfo 返回 null，移除伪造会话的 SMOKE_CHANNEL 导出。修正实用插件的安装命令与实例配置示例。

- 681abf3: 补齐 ScheduleContext，保留命名目录定时任务并使用现有持久状态保存业务数据。

  新增持久提醒与公开插件测试夹具，完善群运营的关键词、欢迎和状态卡片；统一 CLI 与 Console Host 的安装状态、应用计划和显式业务验证。

  增加目标端点渲染预览、实际出站降级诊断与过期交互反馈，修复已加载插件入口变更被误判为进程重启的问题。

  收紧验证计划与 Console 凭据的访问边界，修复插件安装计划、更新校验、handler 打包、跨进程配置锁及预览取消；完善流式测试载荷、词库容量、线程查询和重叠统计刷新回归。

- 9891e66: `RoomMembershipPort` 新增可选 `hasRoom(conversation)`：返回 true 时，同一会话的多个 Endpoint 收到的同一条人类消息（按平台+会话+发送者+消息 id）只路由一次，其余只记录；不实现 `hasRoom`（目前没有实现）则行为不变，普通群、私聊、无消息 id 的消息仍由每个 Endpoint 各自处理。去重判定出错时 fail-closed：记录并 publish、告警、不路由。
- 9891e66: Room Router 与 Room Bus（B2b）。`@zhin.js/core`：`RoomMembershipPort` 新增可选 `route(input)`，必须与 `hasRoom` 成对实现（同步、无副作用，按消息缓存决策，返回目标 Endpoint 与按优先级排序的 `fallbackEndpointIds`）；Room 会话中处理消息的目标 Endpoint 改由 Router 决定，目标副本强制 `mentioned=true`，其余副本只记录。core 无法预知哪个 Endpoint 会收到副本（例如隐私模式），目标没收到副本时，非目标成员副本在宽限期（默认 2s）后按 fallback 优先级接管，保证消息恰好处理一次、不静默丢失；`route` 抛错退化为先到先得。带 action 段的平台按钮回调只由接收它的 Endpoint 处理，绕过 Room 路由和去重；无消息 id / 无发送者 / 私聊（unkeyed）保持逐 Endpoint 处理；待回答探测仅在本条消息能解析到该 Endpoint 的按钮或有该发送者的待回答 claim 时为 true。没有 `route` 时保持 B2 的先到先得去重。`ImRuntimeOptions` 新增 `inboundClaimPending`。`@zhin.js/workroom`：新增 Room Registry、Room Router（待回答 > @ > 回复 > coordinator > 按角色匹配，@alias 使用 Unicode 边界）、`createRoomMembershipPort`、Room Bus（handoff 事件 + 经正常发送链的群内可见投影）。

  `hasRoom` 按“会话 + 接收 Endpoint”判定，只对成员 Endpoint 的副本为 true，非成员 Bot 按普通群处理（不 claim、不强制 mentioned）；decision 之外已投递副本的成员作为最低优先级接管候选（带 `room_unlisted_member_takeover` 告警），不再静默丢弃。

- Updated dependencies [9891e66]
- Updated dependencies [bf52b40]
- Updated dependencies [386150d]
- Updated dependencies [2dfe5fa]
- Updated dependencies [2dfe5fa]
- Updated dependencies [4778587]
- Updated dependencies [40537e3]
- Updated dependencies [681abf3]
  - @zhin.js/adapter@1.1.18
  - @zhin.js/interaction@1.1.1
  - @zhin.js/schema@1.1.2
  - @zhin.js/command@1.1.6
  - @zhin.js/middleware@1.1.5
  - @zhin.js/permission@1.1.5
  - @zhin.js/plugin-runtime@1.1.13
  - @zhin.js/schedule-feature@1.1.4
  - @zhin.js/kernel@1.1.3
  - @zhin.js/feature-kit@1.1.4
  - @zhin.js/handler@1.1.4
  - @zhin.js/component@1.1.5

## 1.1.42

### Patch Changes

- 5ab6307: 修正 JSX 的默认语义为消息排版：内置小写标签无需导入并提供属性类型，标签与属性映射为 Segment；只有显式 html / Html 子树序列化为 HTML。支持注册组件标签、原生 share 与平台 card，以及 Button onClick 回跳与返回值自动回复；同步脚手架、示例和文档。

  运行实例统一分配递增、不重复的按钮降级编号，会话交错发送时允许跳号，回调有效期为一小时，发送确认前的点击可正常执行；等待文字输入不会吞掉 JSX 按钮事件。修复 Card 原生 key 载荷、带 MIME 参数的图片 data URI、注册组件递归深度和媒体/HTML 类型约束。原有裸 HTML 布局需要显式包裹 `<html>` / `<Html>`。

- Updated dependencies [36f1d02]
- Updated dependencies [5ab6307]
  - @zhin.js/database@1.1.3
  - @zhin.js/jsx@1.1.2

## 1.1.41

### Patch Changes

- badcc1f: Unify lazy JSX and HTML delivery across commands, inbound middleware and registered components. Remove the former JSX/template component runtimes, respect declared adapter HTML policies, and preserve author/generation ownership for automatic and explicit replies.

  Add the optional @zhin.js/components library with composable JSXRenderable display props, shared themes, symmetric spacing and local style/text overrides. Include tables, lists, Markdown with highlighted code blocks, and display-only checkbox, radio, switch and button states; provide a reusable preview gallery. Update scaffolds, examples and public authoring documentation together.

  Add optional official Tailwind static-utility compilation to inline styles. Consolidate raster rendering on @pixel.js/shotium, remove the Satori image toolkit, and align raster format contracts with actual PNG/JPEG/WebP results.

  Reject cascade-dependent Tailwind values including unset, track the installed Tailwind version in the bundled theme provenance, and preserve both repository and upstream MIT attribution. Keep optional gallery dependency failures visible and document asynchronous Tailwind initialization.

- Updated dependencies [badcc1f]
  - @zhin.js/command@1.1.5
  - @zhin.js/component@1.1.4
  - @zhin.js/feature-kit@1.1.3
  - @zhin.js/jsx@1.1.1
  - @zhin.js/plugin-runtime@1.1.12
  - @zhin.js/middleware@1.1.4
  - @zhin.js/adapter@1.1.17
  - @zhin.js/handler@1.1.3
  - @zhin.js/schedule-feature@1.1.3
  - @zhin.js/permission@1.1.4

## 1.1.40

### Patch Changes

- b9b3953: Fix adapter connection races, transport health reporting, candidate rollback and delivery acknowledgement boundaries. Separate generation admission from locally observed connectivity, reject unconfirmed message receipts, and mark uncertain delivery results without recommending automatic replay.

  Class and compact endpoints should expose a `transportState` getter to report physical connection or local listener health. Unobserved endpoints now report an unknown transport and remain offline in diagnostics. Platform stability tiers remain unchanged until real account acceptance evidence is available.

- b9b3953: Resolve command permissions and command/component contexts from the current operation snapshot when unchanged projections are reused after hot reload. Preserve old snapshots for draining operations.
- b9b3953: Validate persisted Workroom Endpoint bindings against the exact projected candidate generation, including adapters authored by the project root. Defer file-backed Endpoint validation until candidate activation. Resolve Console Endpoint package aliases consistently with discovery and reject ambiguous aliases instead of selecting an account.

  Resolve Workroom human ingress from the canonical Endpoint capability identity and the operation Endpoint projection so root-local adapters use the same Catalog address as Console discovery. Unknown or duplicate canonical identities cannot select another account.

- b9b3953: 修复框架生命周期与消息处理的竞态：HMR 停止等待异步 watcher 清理，并在清理失败时仍等待在途 reload；命令前缀通过端点能力所属插件读取配置，前导空白不再丢失结构化参数；工具在异步策略检查后再次检查取消信号；文件缓存遇到超限替换时删除旧内容并保持字节计数一致。
- b9b3953: Bind reused middleware projections to the current operation snapshot after capability hot reload, while retaining the old snapshot for draining operations.
- b9b3953: Bound QQ startup to 30 seconds with cancellation and late-client cleanup, own asynchronous CLI startup failures, and patch qq-official-bot session startup so authentication/receiver failures reject the returned promise without orphan rejection or lost synchronous readiness.

  Encode native QQ callback buttons with official action type 1, subscribe to interaction events by default, and map SDK action notices into canonical clicks with platform ACK and honest source-message association metadata.

  Reject outbound messages containing segments excluded by an explicit adapter supported policy, and reject unimplemented QQ share cards instead of silently dropping title/description/URL while confirming neighboring text.

- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
  - @zhin.js/adapter@1.1.16
  - @zhin.js/im-contract@1.1.3
  - @zhin.js/command@1.1.4
  - @zhin.js/component@1.1.3
  - @zhin.js/middleware@1.1.3
  - @zhin.js/kernel@1.1.2

## 1.1.39

### Patch Changes

- 43eda99: Unify Notice and Request payloads with their public types and runtime exports. Use camelCase fields, preserve native data under metadata, and bind canonical endpoint identity and request actions to the held generation. Remove legacy data aliases and from factories.

  Keep login and lifecycle signals as independent SystemEvent payloads on system.receive, without chat conversation fields or user interaction. Update built-in adapter projections and authoring guidance.

- 0de4836: Expose the canonical Plugin Runtime `Message` contract from `@zhin.js/core`, `@zhin.js/core/runtime`, and the `zhin.js` root entries, and migrate Agent, permission, and GitHub integrations to the fields middleware actually receives. Document and lock the `EndpointEvent<Notice | Request>` handler boundary so side-event payload fields match editor inference.
- Updated dependencies [0de4836]
- Updated dependencies [fa542a2]
  - @zhin.js/permission@1.1.3
  - @zhin.js/schema@1.1.1
  - @zhin.js/command@1.1.3
  - @zhin.js/adapter@1.1.15

## 1.1.38

### Patch Changes

- 5b5d270: Complete the canonical share segment contract and preserve native ICQQ share delivery through Core and AI outbound pipelines.
- Updated dependencies [5b5d270]
- Updated dependencies [36c2eb9]
- Updated dependencies [a417170]
  - @zhin.js/im-contract@1.1.2
  - @zhin.js/database@1.1.2
  - @zhin.js/plugin-runtime@1.1.11
  - @zhin.js/adapter@1.1.15
  - @zhin.js/command@1.1.2
  - @zhin.js/component@1.1.2
  - @zhin.js/handler@1.1.2
  - @zhin.js/middleware@1.1.2
  - @zhin.js/permission@1.1.2
  - @zhin.js/schedule-feature@1.1.2

## 1.1.37

### Patch Changes

- c861789: Own the Agent lifecycle event contract inside the Agent package and remove the
  classic Plugin event subscription bridges. Runtime consumers now subscribe
  through explicit event targets instead of Plugin AsyncLocalStorage. Agent event
  publication no longer double-writes into `Plugin.dispatch()`, and Core no longer
  declares Agent or Schedule events in `Plugin.Lifecycle`. Replace the process-global
  activity bus with a generation-owned Resource, and remove concrete Plugin objects
  from ZhinAgent and its tool security path.
- 1414ccb: Make `UserMessage.actor` the sole participant identity authority across IM trigger, Agent ingress, persistence, LLM rendering, session-tree previews, and compaction. Remove sender identity from `agent_messages.extra`, delete text-based sender recovery and duplicate sender types/helpers, and keep Core AI trigger results limited to canonical user content.
- 743d470: Make `@zhin.js/tool` the sole owner of Agent Tool input Schema admission, JSON Schema projection, and pre-execution parsing. Require an object-root JSON Schema or the public Zod 4 `safeParse` plus `toJSONSchema` contract, remove Zod 3 structural compatibility, and delete the duplicate `@zhin.js/core/tool-zod` entry point.
- 62dee52: Rename the Agent Tool policy field from `approval` to `requiresApproval`, so values such as `never` and `always` state when human approval is required. Remove the old field without a compatibility alias and migrate built-in, adapter, feature, and utility Tools to the canonical contract.
- cd54131: Remove the deleted `usePlugin`, `getPlugin`, and host-root registry signatures
  from the public runtime instead of retaining throwing or no-op compatibility
  exports. Remove the module-global `registerAIHook` compatibility registry;
  Agent hooks now belong to generation-owned resources and canonical stream events.
- 5855db7: Decouple canonical Message, Side Event, and middleware contracts from the classic Adapter class registry. Adapter identity now follows the Plugin Runtime string contract, and the unused `RegisteredAdapters`, adapter-message inference, and classic Endpoint config aliases are removed.
- ec921d2: Move conversational claims, typed question sequences, action routing, and keyboard fallback state into a dedicated runtime-owned interaction coordinator. `ImRuntime` now delegates interaction behavior instead of implementing a second state machine inside the message gateway.
- 9110ab8: Move optional Speech loading and pipeline ownership into the CLI composition root. Agent media handling now depends on an explicitly injected `AudioTranscriptionPort`; Core no longer exposes a process-global Speech loader, and Logger no longer exposes the process-global warn-once registry.
- b853dba: Remove process-global ScheduleEngine and Scheduler getters and setters. Each assistant ScheduleJobEngine now owns and disposes an isolated scheduler, preventing cross-runtime job collisions and stale timers.
- e561309: Give each IM runtime one dedicated conversation owner for event-store replacement, inbound and outbound fact recording, notice normalization, reference lookup, context aggregation, and consumer cursors. Split the conversation contract into reader and writer ports so Agent and CLI receive only the read capability while Core retains mutation authority.
- d4c6175: Move generation-leased Endpoint discovery, capability lookup, Console delivery, controls, and management into a dedicated `EndpointRuntime`. Remove the flat Endpoint methods from `ImRuntime`, migrate Host composition to `im.endpoints`, and narrow the outbound Host dependency to its required runtime port.
- 7a0e1ca: Move Endpoint ingress normalization, generation leases, inbound middleware, handlers, interaction and command routing, Agent fallback, and side-event action scopes into one `InboundRuntime`. Remove the flat `ImRuntime.receiveEndpointEvent()` entry and require Adapter ingress through the canonical `endpointEvents.receive()` gateway.
- 103b5d3: Move rendering, outbound policy projection, middleware execution, Endpoint delivery, conversation recording, and observer publication into one `OutboundDeliveryRuntime`. Replace the flat `ImRuntime.onMessage()` method with a read-only `messageEvents` subscription source and narrow Console message and Inbox dependencies to explicit ports.
- 5a7a7f7: Remove the duplicate classic interactive handler registry and process-global keyboard fallback store. `ImRuntime` now owns one encapsulated interactive router whose handlers and fallback mappings are isolated by runtime instance, generation, and conversation.
- b076eae: Replace the permission host factory with an explicitly owned `PermissionHost` class. Each IM runtime now holds a private permission registry, so platform and custom checkers cannot leak between roots or generations.

  Remove Core's duplicate permit parser, checker, legacy `PermissionFeature`, and process-global platform permit registry. Permit syntax and evaluation now have one owner in `@zhin.js/permission`, and scene-management tool construction no longer mutates global authorization state.

- 1cb1163: Remove the unused process-global `Adapter.Registry`, `Adapter.register`, and `Adapter.Factory` APIs. Adapter definitions and live instances are now discovered and owned only by the current generation's `AdapterIndex`.
- be3061e: Remove the classic Core `Adapter` class, Core `Endpoint` compatibility type, capability WeakMap, and their connection and lifecycle helpers. Platform integrations now have one model: `defineAdapter`, `Endpoint<TClient>`, and the current generation's `AdapterIndex` from `zhin.js/adapter`.
- 75f8332: Remove the classic `MessageCommand` and `CommandFeature` runtime, its Plugin extension, legacy Endpoint command registration, and the command branch in the classic dispatcher. Commands now have one execution model: `defineCommand` definitions projected into the generation-owned `CommandIndex`.
- 81935e2: Remove the unused classic `ComponentFeature` registry and `Plugin.addComponent` extension. Component definitions are discovered and projected by the generation-owned Component Feature, while Core keeps only the message and JSX rendering primitives it owns.
- f9ed01b: Remove the unmounted classic Config and Schema Feature registries, schema-driven Endpoint provisioning service, and their service-locator based Adapter hooks. Runtime configuration now has one generation-owned authority through `ConfigComposer`, `ConfigView`, and `primaryConfigToken`; adapter endpoint configuration remains owned by `@zhin.js/adapter` and its explicit command surface.
- ac0ab50: Remove the closed classic Core Plugin runtime, its duplicate dispatcher and inbound pipeline, and the public types that only described those dead paths. Handler authoring now derives canonical IM event types directly from the generation-owned Runtime contract.
- 5140ce1: Remove the unmounted classic Database Feature, its `defineModel` extension, and the process-global post-start migration hook. Database tables and lifecycle now have one authority through the generation-owned Database Host. Also remove the inactive online `bot_id` compatibility migration; supported schemas must use `endpoint_id` directly.
- 522d75f: Remove the classic `Plugin.adapters` directory and `Plugin.injectAdapter()` service-locator helper. Live Endpoint discovery now belongs exclusively to the current generation's `AdapterIndex`.
- a7611b3: Remove the unmounted classic `ProcessAdapter`, `ProcessEndpoint`, and process stdin runtime helpers. Local interaction is owned by the Sandbox Adapter and CLI Host, so Core no longer exposes a second process-global transport path.
- 8823044: Remove the disconnected classic Rich Segment class hierarchy, mutable registry, renderer policies, optional-peer loaders, and adapter contract facade. `segment.html`, `segment.markdown`, `segment.qrcode`, and `segment.tts` now create canonical message segments directly; Plugin Runtime's generation-owned outbound normalization remains the sole rendering and media-negotiation path.
- 379439b: Remove the unmounted classic Core `ToolFeature` and `SkillFeature` registries and the unused Agent bridge that copied them into a mutable resource hub. Tool and Skill authority now comes only from generation-owned Feature projections consumed by Plugin Runtime `CapabilityIngress`; Core retains only the stateless IM access predicate used by the current path.
- 11c9352: Remove dead deprecated aliases from Core and Agent, including legacy Tool and outbound segment types, the old interactive segment helper, duplicate Session and Schedule names, obsolete log formatters, and the process-global Task Executor drain shim. Current APIs now expose one name and one ownership model for each behavior.
- 135ac91: Remove the unmounted classic Schedule, AgentPreset, and MessageFilter Feature registries. Plugin Runtime scheduling now has one owner-scoped authority through `scheduleHostToken`, Agent presets have one authority in the Agent Feature and Resource Hub, and message admission remains in the active middleware and guardrail pipeline.
- 140cf0f: Remove the legacy composed side-event mapping aliases in favor of structured `mapNoticeParts` and `mapRequestParts`. Delete unmounted Agent default hook, tool, and subagent modules that exposed no runtime behavior.
- 251e4d2: Remove the unused Plugin Runtime service tokens that referenced classic Core Feature registries. Runtime capabilities are exposed through their generation snapshot projections and owned resources instead of inert compatibility tokens.
- 203ad34: Remove process-global expression and proxy caches from Kernel evaluation. Every evaluation now compiles independently and owns its proxy identity map for the lifetime of one sandbox, so unrelated runtimes cannot share hidden evaluator state.
- e6c5113: Remove the unused Kernel PluginBase, mutable Feature registry, string-based dependency injection, and prototype extension registry. Plugin lifecycle now belongs solely to the generation-owned Plugin Runtime, while capability discovery and projection belong to Feature Kit.
- e0f6478: Remove plugin.yml build detection, package-name heuristics, and the unused Core PluginManifest type. Smart builds now recognize plugins through the canonical package.json zhin manifest and applications through an explicit zhin.js dependency.
- 5c3858e: Make `@zhin.js/im-contract` the explicit zero-dependency owner of transport identities, canonical segments, media guards, conversation facts, stores, and delivery contracts. Platform adapters now read media contracts from that foundation instead of reaching through Core.
- Updated dependencies [13f7301]
- Updated dependencies [a9e4a40]
- Updated dependencies [ef92a6d]
- Updated dependencies [8740059]
- Updated dependencies [9110ab8]
- Updated dependencies [3d42fc9]
- Updated dependencies [eb3227a]
- Updated dependencies [b853dba]
- Updated dependencies [e561309]
- Updated dependencies [b076eae]
- Updated dependencies [73a24b7]
- Updated dependencies [4380cf9]
- Updated dependencies [2dbbc15]
- Updated dependencies [31b42a8]
- Updated dependencies [203ad34]
- Updated dependencies [e6c5113]
- Updated dependencies [65d0391]
- Updated dependencies [5c3858e]
- Updated dependencies [cf83528]
- Updated dependencies [df9f76b]
- Updated dependencies [0724ddd]
  - @zhin.js/plugin-runtime@1.1.10
  - @zhin.js/command@1.1.1
  - @zhin.js/adapter@1.1.14
  - @zhin.js/middleware@1.1.1
  - @zhin.js/handler@1.1.1
  - @zhin.js/component@1.1.1
  - @zhin.js/schedule-feature@1.1.1
  - @zhin.js/logger@1.1.1
  - @zhin.js/kernel@1.1.1
  - @zhin.js/im-contract@1.1.1
  - @zhin.js/permission@1.1.1
  - @zhin.js/database@1.1.1

## 1.1.36

### Patch Changes

- Updated dependencies [769e67f]
  - @zhin.js/adapter@1.1.13

## 1.1.35

### Patch Changes

- 1fc6270: Reset all 88 published official packages onto the owner-governed 1.1.x stable line. Packages whose historical 1.1.0 version is still available publish as 1.1.0; packages where npm permanently reserves that version use the next available 1.1.x patch. Historical higher version lines remain installable but are superseded, and routine releases after this reset are patch-only.
- Updated dependencies [1fc6270]
  - @zhin.js/adapter@1.1.12
  - @zhin.js/command@1.1.0
  - @zhin.js/component@1.1.0
  - @zhin.js/database@1.1.0
  - @zhin.js/handler@1.1.0
  - @zhin.js/im-contract@1.1.0
  - @zhin.js/interaction@1.1.0
  - @zhin.js/kernel@1.1.0
  - @zhin.js/logger@1.1.0
  - @zhin.js/middleware@1.1.0
  - @zhin.js/permission@1.1.0
  - @zhin.js/plugin-runtime@1.1.9
  - @zhin.js/schema@1.1.0

## 1.5.16

### Patch Changes

- Updated dependencies [f7ee28d]
  - @zhin.js/adapter@1.2.2

## 1.5.15

### Patch Changes

- ba7e17a: Prevent concurrent Workroom discussions from losing their Orchestrator handoff, route those handoffs before ordinary commands, resolve cross-Endpoint projection replies through their canonical message reference, respect the global AI trigger switch, and reject unknown canonical Console session keys when the durable inbox is available.
- 7108d0b: Resolve uniquely mentioned Workroom members to their active Assignment, isolate Orchestrator turns from ordinary room sessions and conversation tails, remove classic subagent delegation from Workroom capabilities, deliver replies through the canonical Orchestrator Endpoint, reject untrusted bot identity metadata, and recognize implicit default Endpoints during Catalog validation.
- Updated dependencies [a5ee497]
  - @zhin.js/database@1.0.81

## 1.5.14

### Patch Changes

- 54bfd6b: Introduce Prompt Sections as a generation-owned Plugin Runtime Feature. Projects can declare typed context under `agent/prompt-sections/`, select interactive or scheduled profiles and IM platforms, and govern presentation order separately from required/preferred/opportunistic budget retention. In-flight turns remain pinned to their original generation across hot reloads, required policy fails explicitly when it cannot fit, duplicate identities are rejected, and the previous mutable Agent-local discovery and platform contributor APIs are removed. ICQQ and GitHub platform guidance now use the same Feature instead of a module-global registry.

  Expose a content-free Prompt Section catalog through Console introspection, including owner, source, generation, profiles, and budget policy without disclosing prompt text. New AI projects mount the Feature automatically, and the full-bot example plus Chinese and English product documentation demonstrate the supported configuration.

- 12025ee: Project exact Endpoint control capabilities through the outbound Host and connect native typing, editable progress, ordered Agent/subagent/tool events, and transient Schedule completion states to IM activity feedback. Gate event ingress by the committed Runtime generation, pin Endpoint operations and retirement cleanup to that generation's IM snapshot, and guarantee terminal cleanup across public Agent error and cancellation paths.
- 09b14d6: Publish clearer package and authoring API documentation for generated references and editor IntelliSense.
- 1fc78bc: Unify native platform Client access behind the literal `adapter` discriminant. Handlers infer both native events and Clients, while command, inbound/outbound middleware, and both Agent tool authoring surfaces expose the exact operation-scoped Client through a lazy `$client` getter. Definitions without `adapter` keep `$client` typed as `unknown`, and runtime dispatch rejects adapter mismatches before resolving the Client. Bundled platform tools now use this single path instead of model-provided endpoint ids and adapter-specific dependency wrappers. Every adapter registers one Client/EventMap contract, and protocol adapters including NapCat, Milky, OneBot and Satori now produce transport-independent Client objects rather than letting Endpoint instances impersonate Clients.
- Updated dependencies [4e8117c]
- Updated dependencies [12025ee]
- Updated dependencies [09b14d6]
- Updated dependencies [1fc78bc]
  - @zhin.js/adapter@1.2.1
  - @zhin.js/plugin-runtime@1.1.8
  - @zhin.js/command@1.0.16
  - @zhin.js/component@1.0.13
  - @zhin.js/handler@1.0.4
  - @zhin.js/logger@1.0.77
  - @zhin.js/middleware@1.0.13
  - @zhin.js/permission@1.0.4
  - @zhin.js/database@1.0.80
  - @zhin.js/kernel@1.0.8

## 1.5.13

### Patch Changes

- f2c532f: Expose exact per-Endpoint message operations through one validated Adapter capability model, route Core control calls through declared active capabilities, and connect existing recall, edit, reaction, and typing implementations across platform adapters.
- Updated dependencies [f2c532f]
  - @zhin.js/adapter@1.2.0

## 1.5.12

### Patch Changes

- 5969c5b: Remove legacy compound-string message targets and Endpoint control probing. Endpoint control and outbound Host operations now carry structured `MessageRef` identities. Endpoint send has one exact result contract (a platform message id), which IM Runtime projects into `DeliveryReceipt.message`; arbitrary result guessing is removed.
- 5969c5b: Wire ICQQ login challenges (QR / slider / SMS / auth) through LoginAssist so pending tasks survive Console refresh; add login.list/submit/cancel RPC and TTY stdin consumer.
- 974772e: Replace the user-facing `Prompt` vocabulary with the `UserInteraction` authoring surface for input, confirmation, and selection. Commands and handlers now expose `interaction`; IM Runtime exposes `createInteraction`; schema-driven endpoint collection is named `SchemaInteraction`. The old prompt-named interaction types and properties are removed rather than aliased. User interactions render through one canonical Markdown and keyboard/list presentation module shared by commands and Agent `ask_user` turns.

  Extract the transport-neutral interaction contract into `@zhin.js/interaction`. A discriminated `ask()` API supports text, number, confirmation, single-select, multi-select, and typed lists with structured `title`, `description`, and `tip` content. Typed `sequence()` interactions return one result object keyed by step id, render progress, and retry invalid replies without leaking invalid values to callers.

  Preserve AI Markdown and card command actions through outbound publishing. QQ delivers Markdown with native command buttons; KOOK, Discord, Telegram, DingTalk, and Lark/Feishu now declare and encode their native Markdown dialects while retaining each adapter's interaction policy. Correct QQ callback button action encoding and button style mapping.

- 5969c5b: Add SideEventGateway so adapters forward notice/request/system into HandlerIndex. HandlerContext now exposes only generation-safe capabilities and prompt ports; live Endpoint escape hatches are removed.
- 2f786bd: Replace text-only IM context and metadata-based quote handling with canonical
  conversation events, scoped reference resolution, explicit Endpoint content
  ports, and typed multimedia outcomes. Conversation notices are projected as
  untrusted context data rather than model-authority system instructions.
  The process-global passive-group buffer is removed: prior inbound conversation messages
  are now consumed from the same event store and cursor, with the current Turn
  message excluded from its own context projection.
  The unused `ConversationMemory` topic-memory runtime, its timers, legacy tables,
  and topic-window configuration are removed; `ContextRepository` is the only
  Agent conversation-history authority.
- Updated dependencies [67ef8c4]
- Updated dependencies [5969c5b]
- Updated dependencies [5969c5b]
- Updated dependencies [974772e]
- Updated dependencies [5969c5b]
- Updated dependencies [2f786bd]
  - @zhin.js/plugin-runtime@1.1.7
  - @zhin.js/im-contract@1.0.4
  - @zhin.js/adapter@1.1.11
  - @zhin.js/command@1.0.15
  - @zhin.js/handler@1.0.3
  - @zhin.js/interaction@1.0.1
  - @zhin.js/component@1.0.12
  - @zhin.js/middleware@1.0.12
  - @zhin.js/permission@1.0.3

## 1.5.11

### Patch Changes

- Updated dependencies [b9e6302]
  - @zhin.js/handler@1.0.2

## 1.5.10

### Patch Changes

- d3920e9: Extract the `handlers/` convention into a dedicated Feature package `@zhin.js/handler`, and mount it as a platform Stable Feature on `@zhin.js/core` (inherited by Roots via `platformFeatures` / `zhin runtime start`).

  Also add the `zhin.js/middleware` facade re-export so Stable Feature authoring is consistent with `zhin.js/command` / `adapter` / `component` / `handler`.

  `@zhin.js/feature-kit` is now kit-only: handler authoring, `HandlerIndex`, and the Feature provider entry are removed. Do not list `@zhin.js/feature-kit` in `zhin.features`.

  **Authoring:** apps and plugins that depend on `zhin.js` should import `definePlugin` from the main entry (`zhin.js`) and other `define*` from facade subpaths (`zhin.js/command`, `zhin.js/middleware`, `zhin.js/handler`, `zhin.js/adapter`, `zhin.js/component`) — do not separately install `@zhin.js/plugin-runtime` or the `@zhin.js/*` Feature implementation packages. Workspace plugins/examples/adapters were updated accordingly (imports + deps; child plugins keep `zhin.features` mounts and peer `zhin.js`). CLI `zhin new` / migrate cutover scaffolds follow the same rule.

  BREAKING CHANGE: `@zhin.js/feature-kit` no longer exports handler APIs and is no longer a `type: "feature"` package.

- Updated dependencies [d3920e9]
  - @zhin.js/handler@1.0.1
  - @zhin.js/adapter@1.1.10
  - @zhin.js/command@1.0.14
  - @zhin.js/component@1.0.11
  - @zhin.js/middleware@1.0.11

## 1.5.9

### Patch Changes

- e4757a8: fix: bump
- c3c0ebf: fix: jiagouyouhau
- Updated dependencies [e4757a8]
- Updated dependencies [c3c0ebf]
  - @zhin.js/feature-kit@1.0.10
  - @zhin.js/command@1.0.13
  - @zhin.js/adapter@1.1.9
  - @zhin.js/component@1.0.10
  - @zhin.js/middleware@1.0.10

## 1.5.8

### Patch Changes

- 63253bb: Restrict Root consumers to the read-only `SnapshotReader` lease interface and
  remove public `RootRuntime.controller` access. Generation commit, transaction,
  close, and stop authority now remain inside the Root lifecycle.

  Close Root admission when rollback cleanup or retired-generation disposal can
  no longer prove lifecycle integrity. Existing leases may drain, but new
  operations and generation transactions fail closed until the Process Host
  stops the Root.

  Bind externally driven capability resources to lifecycle-owned generation admission gates.
  Adapter candidates can establish Endpoint connections during readiness while their IM ingress
  remains invisible; snapshot commit atomically retires the old ingress and publishes the new one,
  without closing the old Endpoint before the transaction succeeds.
  Admitted HTTP, WebSocket, IM, isolated-RPC, Endpoint control, and Endpoint management operations
  now retain their exact generation until settlement instead of escaping with a live object.

  Remove inert unconfigured Endpoints and deferred soft-start. Configured Endpoint creation,
  connection readiness, and local admission are required generation prerequisites; any failure
  disposes the complete candidate set and leaves the previous generation serving traffic.

  Move the HTTP listener to Process Host ownership. Generation scopes now receive only an
  `HttpHost` routing port (without `listen`/`close` authority), and HTTP/WS registrations are tagged
  with generation admission so candidate routes cannot shadow committed routes before publish.

  Remove the fallible post-commit `openNext` phase and all pre-commit old-generation
  quiesce/resume hooks. Handoff now performs candidate readiness and reversible candidate cleanup
  only; the previous generation remains untouched until the single synchronous snapshot/admission
  publish point, then drains through its existing leases.
  Candidate setup, Feature projection, Endpoint readiness, MCP connection, isolation activation,
  database activation, and config commit now receive the Root transaction `AbortSignal`; Root Stop
  fails closed and awaits candidate cancellation cleanup.

- 953cfe1: Remove the obsolete Collaboration Scene/Cell domain after Agent coordination
  moved to the Orchestration Kernel. This deletes `/collab`, the initialization
  wizard, Scene identity and membership repositories, archived Cell pipeline
  state, seven Collaboration database tables, and their public exports.

  The top-level `collaboration` configuration key is no longer accepted and now
  fails schema validation. Agent startup is selected only by `ai` or `assistant`.

  Keep the optional Five-Agent workflow as an independent Agent module with
  `FiveAgentRole`, role binding, and role capability policy interfaces. It no
  longer depends on IM scenes, Bot membership, or text handback conventions.

  Remove `StructuredOutboundDetectInput.collaborationCell`; structured outbound
  selection is based only on tool, handoff, and Adapter capability requirements.

- 0e73866: Remove the classic Message-based Collaboration Cell execution seam. IM now
  serves only as canonical turn ingress and reply delivery; Agent-to-Agent work is
  executed by the Orchestration Kernel through `local` Agent bindings or
  `remote_mesh` A2A agents.

  Remove peer mention routing, synthetic Message bridging, Cell prompt injection,
  IM projection executors, `internal_room`, and the dead Collaboration outbound
  parser APIs. Orchestration executor and persisted source parsing now fail closed
  for removed legacy shapes instead of silently changing execution domains.

  `AITriggerConfig.peerMode` and the public `internal_room` / `im_projection`
  executor variants are removed. Local task `assignedTo` values now name an Agent
  binding; remote tasks name an A2A Agent.

- Updated dependencies [63253bb]
  - @zhin.js/plugin-runtime@1.1.6
  - @zhin.js/adapter@1.1.8
  - @zhin.js/command@1.0.12
  - @zhin.js/component@1.0.9
  - @zhin.js/middleware@1.0.9
  - @zhin.js/permission@1.0.2

## 1.5.7

### Patch Changes

- 36cb1ca: fix(core): 入站 Message 的 sender.roles 携带 master/trusted 框架角色

  ImRuntime 新增 `enrichSender` 选项，在构造 Message 前由组合根（start-command）注入，
  从 config 的 `ai.trigger.masters`/`ai.trigger.trusted` 及 endpoint 级 master/trusted 判定后
  将框架角色合并进 `sender.roles`。整个下游链路（命令分发、agent ingress）均可直接读取。

## 1.5.6

### Patch Changes

- Updated dependencies [7945544]
  - @zhin.js/command@1.0.11
  - @zhin.js/adapter@1.1.7

## 1.5.5

### Patch Changes

- Updated dependencies [2d0a622]
  - @zhin.js/command@1.0.10
  - @zhin.js/adapter@1.1.7

## 1.5.4

### Patch Changes

- b0f37ae: refactor(core): integrate permission host and canonical endpoint control

  Adapter now routes recall/edit operations through the canonical EndpointControl
  port, with classic $-prefixed methods bridged via resolveEndpointControl.
  CommandFeature and MessageCommand accept PermissionHost for declarative
  permit checks. Dispatcher accepts an optional permissionHost option.
  ImRuntime provides the permission host via DI. MessageCommand uses
  toPermissionSubject for duck-typed subject projection.

- 36c7400: Replace `AgentPromptBuildContext.commMessage` with an authenticated platform projection and make Agent prompt assembly consume canonical Turn identity. Platform contributors and prompt hooks no longer receive a classic IM `Message`.

  Remove the unused Message field and active-context escape hatch from PromptController; turn scheduling is keyed only by canonical session identity.

- 162fa34: Publish `ask_user` as a generation-owned ToolFeature backed by a Root-owned, origin-neutral InteractionRouter.

  Tool execution now receives an optional turn-scoped QuestionPort. The IM composition root binds that port to the canonical session and authenticated sender, and ImRuntime can claim pending interaction replies before middleware, commands, or Agent fallback. Invalid replies use the current message's delivery authority; the router never retains an expired Runtime Message or Adapter handle. Missing interactive authority, ambiguous sessions, delivery failures, cancellation, and Root shutdown fail closed.

  BREAKING CHANGE: canonical Agent turns no longer rely on Plugin Prompt middleware or mutable global ask-user registries for `ask_user`. Ingress adapters that support interactive questions must provide a QuestionPort; unattended turns cannot expose one.

- e40b048: Require generation leases at the IM ingress route instead of exposing a bare
  snapshot. Snapshot leases are store-owned, expose their active state, and can
  be rejected when presented to an Agent Runtime attached to another Root.

  Project configured MCP clients into the generation lifecycle. Configured
  servers must become ready during candidate activation; activation failure is
  fail-closed and leaves the previous generation serving traffic. Agent bindings
  filter the MCP servers visible to a turn, and MCP tools use owner-qualified
  `${qualifiedServer}__${tool}` names with fail-closed approval metadata.

- f1708c3: 将彩票 Agent 工具迁入正式 `tools/*.ts` ToolFeature 约定目录。

  删除已移除的 `AgentToolsHost` 动态注册桥与 `agent/runtime-tools` 中间层；工具现在由 Plugin Runtime 在候选 generation 中发现，并由标准 prepack 构建器生成可发布的 JavaScript 入口。

  Agent capability catalog 现在发布全树、owner-qualified 的 Tool identity（例如 `lottery__history`），避免子插件工具不可见及跨 owner 同名碰撞；执行边界会运行 Zod-like `safeParse` schema，非法输入在进入工具前 fail-closed。

  Lottery 的 Tool、Command、pipeline 与 outbound 全部从 owner capability runtime 读取资源；删除进程级 DB、Agent deps、push 注册表和 fallback，多实例与跨 generation 执行因此保持隔离。插件将 `zod` 声明为真实运行时依赖，保证 ToolFeature 在不安装 Agent 的合法部署中也可被发现。

  Tool approval 的 `on-risk` 语义现在完整贯穿 Core transport 与 Agent approval gate，不再在 Plugin Runtime capability 投影中丢失。

- e53444f: refactor!: 架构债第二轮（asPrivate 零强转、窄接口域拆分、JSX 全局冲突根治、测试面真迁移）

  - **agent**：`asPrivate` 强转彻底去除——门面类与 `ZhinAgentPrivate` 全量对齐，编译期校验恢复；接口按域拆窄（`AgentSessionHost` / `AgentContextHost` / `AgentTurnLifecycleHost` / `AgentEmitterHost`）；`HostPromptController.schedule` 伪泛型修正（toolCalls 收紧为 `ToolCallRecord[]`）；零调用门面成员删除。
  - **core + satori**：两处全局 `JSX.Element` 声明改为模块作用域 `export namespace JSX`（语义不同的两套 JSX 模型不再互斥），`zhin.js/jsx-runtime` 类型前转补齐；examples components 回归 type-check 编译面。
  - **ai**：OpenAI wire 类型（`ChatCompletionRequest/Response/Choice`、`ToolDefinition`/`ChatToolDefinition`）与 **`ContentPart` 本体及全部 shim**（`processMultimodal`、`normalizeContentPartsToPayloads`、`summarizeContentParts`、`prepareMultimodalBlocks`、`createInboundTurnPipeline` 兼容门面）从公共面彻底删除——agent 测试 mock 已迁 ai-sdk 原生面（`wireMockLlmApi` 直注册 ai-sdk stream，断言面收敛到 AgentMessage 层）；`ChatMessage.content` 收窄为 `string`；891 行死沙箱 `sandbox-enhanced.ts` 连文件删除；init 镜像入口的 `as unknown as` 强转消除。

  BREAKING CHANGE：上述公共导出收窄项；JSX 全局命名空间不再由 `@zhin.js/core`/`@zhin.js/satori` 提供（经 jsxImportSource 的消费链不受影响）。

- 92b0dd7: refactor: complete plugin dual-track elimination (Slices 3–4)

  Remove all `getHostRootPlugin()` call sites (30+ occurrences across security,
  collaboration, media, memory, prompt, and orchestrator modules); dead branches
  collapse to defaults/fallbacks. Expand harness to ban `getHostRootPlugin()` in
  all packages.

  Stub `initAgentModule()` and `registerAI()` as throwing — the Plugin Runtime
  (`zhin runtime start`) is the sole entry path; `basic/cli` assembles the Agent
  stack directly.

  Mark `PluginBase.provide()` / `.inject()` as `@deprecated @internal`; the
  service bus is superseded by Scope + Token (introduced in Slice 2).

  Simplify `host-plugin-registry.ts` to minimal no-op signatures. Move
  `AIServiceRefs` type to `internal/` so live collaboration/orchestrator code
  no longer depends on dead `init/` modules.

  Clean `setHostRootPlugin` / `getHostRootPlugin` mocks from 8 test files;
  update agent README to remove `initAgentModule` usage examples.

- a7df753: refactor!: Wave 2 架构债清理（ContentPart 终结 + 死面清剿 + agent 结构收敛）

  **AI 层**

  - `preprocessInboundMedia` / `buildSubagentInboundTask` 入参收窄为 canonical 单形态（ContentPart union 臂删除）。
  - 删除死面：`INBOUND_MEDIA_PARTS_EXTRA_KEY`、`userMessageToFilterText`、tool-policy `always/once/never` 别名、ContentPart `face` 变体、`describeVisionPartsAsText`；`processMultimodal` 等公网 shim 标 `@deprecated`（下个大版本删除）。
  - 测试桥归位：`createOpenAiCompletionsStreamFn` 及 wire 转换器移出公共 API（入 agent 测试目录）；`openai-bridge` 只剩 `assistantText`；`legacy-tool-bridge.ts` 正名 `tool-bridge.ts`。
  - 类型修复：`ModelApi = 'ai-sdk' | (string & {})`；`AgentTool.execute` 与实现对齐为三参（删 `as` 强转）。

  **core 层**

  - 死导出整批删除（均零引用）：`AITool`、撞名 `ToolDefinition`、`NoticeType/RequestType`、Interactive 别名全簇、`PermissionService`/`ConfigService` 别名、`getLiveEndpoint`、`qrcode-segment` 整文件；热路径不再自用 deprecated 别名（`resolveInteractiveSegments` 删除，改 `resolveKeyboardSegments`）。
  - im-contract 双 legacy 格式化函数二合一（`formatLegacyMessageRef` 为唯一公开 API）；ai-outbound 的 legacy `kind` 回退分支删除。

  **agent 层**

  - `ZhinAgentPrivate` 58 → 43 成员：死成员/零读取成员删除，deferred 族收敛为 `DeferredTurnState` 模块，三份手工镜像改为权威接口 Pick，`readonly` 名不副实纠偏，AutoContinueHost 单参化。
  - 4 个值导入循环解环（纯函数下沉 collab-utils / ask-user-format / memory-layers）；prompt 双轨收敛（3 个零调用导出 + 死分支删除）；死文件删除；`sandbox-enhanced` 挂 `@deprecated` 摘出公共导出；`tokenUsageToLegacy` 合一、`AGENT_ROLE_CONFIGS` 拆表。

  BREAKING CHANGE：上述删除项均为公共导出面的收窄，详见各条。

- Updated dependencies [c106ecc]
- Updated dependencies [ca92e03]
- Updated dependencies [daffd4c]
- Updated dependencies [e40b048]
- Updated dependencies [92b0dd7]
- Updated dependencies [a7df753]
  - @zhin.js/permission@1.0.1
  - @zhin.js/im-contract@1.0.3
  - @zhin.js/adapter@1.1.7
  - @zhin.js/plugin-runtime@1.1.5
  - @zhin.js/command@1.0.9
  - @zhin.js/kernel@1.0.7
  - @zhin.js/component@1.0.8
  - @zhin.js/middleware@1.0.8

## 1.5.3

### Patch Changes

- f8c7a54: fix: im
- Updated dependencies [f8c7a54]
  - @zhin.js/database@1.0.79
  - @zhin.js/logger@1.0.76
  - @zhin.js/schema@1.0.73
  - @zhin.js/adapter@1.1.6
  - @zhin.js/command@1.0.8
  - @zhin.js/component@1.0.7
  - @zhin.js/im-contract@1.0.2
  - @zhin.js/kernel@1.0.6
  - @zhin.js/middleware@1.0.7
  - @zhin.js/plugin-runtime@1.1.4

## 1.5.2

### Patch Changes

- afc0e66: feat!: IM 寻址全量统一为 ConversationRef（BREAKING，无兼容双轨）

  - `SendRequest` / `IncomingMessage` / `OutboundEnvelope` / `EndpointSendRequest` / `RuntimeMessageEvent` 全部收敛为 `conversation: ConversationRef` 单一寻址；`adapter` / `target` / `parent`（ChannelParent）/ `DeliveryMessageGateway` / `synthesizeConversation` / `parseLegacyConversationTarget`（core 侧）全部删除。
  - 20 个平台适配器入站直接构造 `ConversationRef`（endpoint/kind/id/parent，guild 容器与群临时会话归位）；`endpoint.send` 改读 `request.conversation`，legacy 字符串仅存在于平台 SDK 边界内部。
  - `Message` 类改为 conversation 原生（`adapter`/`target` 字段删除，`id` 为 `message?.id` getter）；owner 判定、interactive 频道键、CommandMessage 鸭式契约同步统一。
  - OutboundHost / sendEndpointMessage / console RPC / inbox / activity-feedback / 游戏插件全部 conversation 化；`MessageGateway.send` 返回 `DeliveryReceipt`。

  迁移：自定义适配器/插件的 `gateway.receive` 传 `{ conversation: { endpoint: { id, adapter }, kind, id }, content }`；发消息处 `conversation` 替代 `target`+`channelType`。

- Updated dependencies [afc0e66]
- Updated dependencies [2e41ad5]
- Updated dependencies [9f57124]
  - @zhin.js/adapter@1.1.5
  - @zhin.js/im-contract@1.0.1
  - @zhin.js/plugin-runtime@1.1.3
  - @zhin.js/command@1.0.7
  - @zhin.js/component@1.0.6
  - @zhin.js/middleware@1.0.6

## 1.5.1

### Patch Changes

- Updated dependencies [c8f4d45]
  - @zhin.js/plugin-runtime@1.1.2
  - @zhin.js/adapter@1.1.4
  - @zhin.js/command@1.0.6
  - @zhin.js/component@1.0.5
  - @zhin.js/middleware@1.0.5

## 1.5.0

### Minor Changes

- 5b94d9c: refactor!: 清除 AI 双栈残留（BREAKING，无兼容层）

  - **删除 legacy 直连 HTTP Provider 栈**：`@zhin.js/ai` 的 `providers/` 目录（OpenAI/Anthropic/Ollama/DeepSeek/Google/Cloudflare/Zhipu/Moonshot 及 openai-sse/base）整体移除。生产 provider 实例早已统一经 `createSdkProviderAdapter`（AI SDK 传输）创建，旧栈为零调用死代码；Provider 类与 `OpenAIConfig` 等配置类型导出同步删除。图像生成走 `SdkProviderAdapter.generateImage`（ai-sdk-image 桥）。
  - **删除已死的 collaboration 入站管线**：`createInboundTurnPipeline` 及其 enrich/route/execute/outbound-stage、`registerAiTrigger`、`extractMediaParts`（旧 `$content` 形状读取）、`processMultimodalTurn` 主实现。`ZhinAgent.processMultimodal` 保留为薄 shim（委托 canonical 路径）；`createInboundTurnPipeline` 保留薄门面（内部走 `agent.process`）。
  - **媒体面统一到 canonical MediaRef**：新增 `normalizeMediaRefsToPayloads`（url fetch / path 读盘 / base64 直取 / 大小预检），orchestrator（bootstrap-executors）、subagent-inbound、analyze-media-tool 全部改吃 canonical refs；`payloadToVisionPart` 产出 `MediaContentBlock`；`normalizeMatchRules` 拆分为独立模块 `routing/match-rules`（行为不变）。

  迁移：若仍从 `@zhin.js/ai` import 具体 Provider 类（如 `OpenAIProvider`），改为配置驱动（`ai.providers` + `createSdkProviderAdapter`）。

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
  - @zhin.js/command@1.0.5
  - @zhin.js/adapter@1.1.3

## 1.4.3

### Patch Changes

- 45b3256: fix: resolve master/trusted identity from plugins.\<adapter\> config

  Authorization previously only checked a top-level `endpoints[]` array for
  master/trusted fields. When `master` was declared at the adapter level
  (e.g. `plugins.icqq.master`), the sender was never recognized as master.

  Two changes:

  1. **authorization.ts** — `findEndpointEntryFromConfig` now also reads
     `plugins.<adapter>` and merges adapter-level `master`/`trusted` onto the
     matched endpoint entry so `resolveSenderRoles` sees them.

  2. **config-composer.ts** — Adapter plugins (schemas with array-typed
     `endpoints`) automatically receive `master` and `trusted` schema
     properties when not already declared, so all adapters accept these
     framework-level fields without needing to manually add them to their
     own `schema.json`.

## 1.4.2

### Patch Changes

- Updated dependencies [d5cd4aa]
  - @zhin.js/command@1.0.4
  - @zhin.js/adapter@1.1.2
  - @zhin.js/component@1.0.4
  - @zhin.js/middleware@1.0.4

## 1.4.1

### Patch Changes

- f0ec5ab: 五分钟首跑闭环（P1-2.1）。

  - `create-zhin-app`：依赖安装完成后自动运行项目内 `zhin doctor` 做安装后自检（Node 版本 / pnpm / 配置文件 / Console 登录条件 / 端口占用），自检失败不阻断创建流程。
  - `@zhin.js/cli`：`zhin runtime start` 启动成功后输出醒目的首跑指引（Remote Console 地址、Host `http://127.0.0.1:<port>`、token 在 `.env` 的 `HTTP_TOKEN`、Sandbox 页发送 hello），新增 `--open` / `ZHIN_OPEN=1` 自动打开浏览器（CI 与无显示环境自动跳过）；`zhin doctor` 的 pnpm 修复提示补充 corepack 方式、端口占用提示补充 `http.port` 换端口方案，AI 引导文件（SOUL/TOOLS/AGENTS）检查改为仅在启用 AI 时执行，避免 IM-only 首跑项目收到误导性警告。
  - `@zhin.js/core`：`MessageGateway` 接口新增 `setUnmatchedHandler`（此前仅 `ImRuntime` 实现类上有，Host AI 回退同款钩子），支撑单文件 bot 在无 `commands/` 约定目录时响应消息。
  - 新增 `examples/single-file-bot`：一个 `bot.ts` 即完整机器人（definePlugin + defineCommand + sandbox adapter），附 README 说明单文件与约定目录布局的取舍。

- fa66c4c: Use `segment-matcher` as the CommandIndex engine, add typed canonical segment parameters and
  expose unmatched structured segments through CommandContext. Preserve structured command input
  while stripping adapter command prefixes in the Core message dispatcher.
- 6cb6152: 统一消息元素通道（UNI-Channel）落地：

  - **入站契约**：`IncomingMessage.segments`（canonical Segment[]，与 content 纯文本视图同源双轨），Message 透传；AI 兜底链路经 `collectSegmentMedia` 把图片/语音/视频/文件 MediaRef 写入会话 extra——多模态输入不再丢失。
  - **出站协商**：`normalizeOutboundPayload` 升级全量 canonical 归一（复用 generic-segment-mapper），html→image 按端点 `segments.outboundMedia` 声明降级（base64 直发 / url-or-text / passthrough 自行物化）；`MediaRef.kind` 新增 `'file'` 承载平台不透明引用（file_id/resource_id）。
  - **能力声明**：`defineAdapter.segments` policy（outboundMedia / interactive），三道段门禁复活（探测点改 adapters/\*.ts，豁免名单渐进收敛）。
  - **首批迁移**：icqq 全保真出入站（CQ ↔ canonical，quote→reply 段）；milky/telegram/discord 入站媒体段恢复（附件/贴纸/callback action）；napcat/onebot11/onebot12 出站 canonical→OneBot 数组段；wechat-mp/wecom `/cgi-bin/media/upload` 与 lark `/im/v1/images` 上传通路（base64/URL 图片不再静默丢图，失败降级文本）。

- Updated dependencies [cdf64e7]
- Updated dependencies [5691aba]
- Updated dependencies [078e3f7]
- Updated dependencies [50497a5]
- Updated dependencies [9c997b2]
- Updated dependencies [09d4f25]
- Updated dependencies [fa66c4c]
- Updated dependencies [fa66c4c]
- Updated dependencies [6cb6152]
  - @zhin.js/command@1.0.3
  - @zhin.js/plugin-runtime@1.1.1
  - @zhin.js/schema@1.0.72
  - @zhin.js/database@1.0.78
  - @zhin.js/adapter@1.1.1
  - @zhin.js/component@1.0.3
  - @zhin.js/middleware@1.0.3
  - @zhin.js/kernel@1.0.5

## 1.4.0

### Minor Changes

- 7db69c1: 命令前缀改为适配器配置项：`MessageDispatcher` 不再硬编码 `/`，默认按消息所属适配器实例 config 的 `commandPrefix` 解析（默认 `''` 无前缀，任意文本按命令匹配），`endpoints[i].commandPrefix` 逐项覆盖；`ImRuntime({ commandPrefix })` 仍可设全局静态前缀。全部 20 个平台适配器 schema 新增 `commandPrefix` 属性。

  BREAKING（行为变化）：未配置时命令不再需要 `/` 前缀——原 `/zt` 写法不再命中，直接发 `zt` 即可；需要斜杠风格的适配器请在配置里显式设 `commandPrefix: '/'`。

- ac9da66: 深化 Remote Console wire contract：统一 canonical Endpoint RPC/SSE 名称与旧别名规范化，新增共享 `ConsoleEndpointSummary`、EndpointManagement 能力词汇和方法派生能力清单。Plugin Runtime Host 与 legacy Host 现在都会在 `endpoint.list` / `endpoint.info` 返回 `managementCapabilities`，Console SDK 与官方 UI 不再按适配器名称猜测管理能力。

  发布时必须同时发布 `@zhin.js/console-protocol` 与 `@zhin.js/client`；Client 从既有 protocol 运行时依赖重导出协议常量、规范化函数和 Endpoint wire 类型。

### Patch Changes

- Updated dependencies [e5c84ed]
- Updated dependencies [3ea84a0]
- Updated dependencies [1ddcd70]
- Updated dependencies [ac9da66]
  - @zhin.js/adapter@1.1.0
  - @zhin.js/plugin-runtime@1.1.0
  - @zhin.js/command@1.0.2
  - @zhin.js/component@1.0.2
  - @zhin.js/middleware@1.0.2

## 1.3.5

### Patch Changes

- 16ec4e8: Harden Plugin Runtime migration boundaries: make process-level registries, the game
  catalog, and game-record storage generation-owned so HMR replacement cannot unregister the
  active generation, discover workspace agents without mutating `process.cwd()`, and
  require authentication for production A2A endpoints.

  Game SessionServices and Group Suite mutable state now live in owner-scoped
  resources. Lottery database, Agent dependencies, and outbound push bindings use
  generation registrations with rollback-safe disposal.

  The Plugin Runtime Console demo scope now follows ADR 0016 and rejects project
  file, environment, and database RPCs, closing both direct and file-manager paths
  that could expose `.env` values.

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

- Updated dependencies [cc5c94d]
- Updated dependencies [447f3e2]
  - @zhin.js/logger@1.0.75
  - @zhin.js/database@1.0.77
  - @zhin.js/plugin-runtime@1.0.1
  - @zhin.js/kernel@1.0.4
  - @zhin.js/adapter@1.0.1
  - @zhin.js/command@1.0.1
  - @zhin.js/component@1.0.1
  - @zhin.js/middleware@1.0.1

## 1.3.4

### Patch Changes

- 872c583: Slack 适配器 Phase 1/2：mrkdwn 出站、长消息切分、斜杠/按钮 ephemeral 反馈、入站 mrkdwn→Markdown、editMessage 对齐 core。

  Logger 表格日志与 string-width 列宽；Agent AI Handler 框线表格与 introspection/MCP 导出；Core side-event 归一化；Schedule 时区规划；多适配器 side-event 与 API surface 更新。

- 872c583: fix: 代码格式优化
- Updated dependencies [872c583]
- Updated dependencies [872c583]
  - @zhin.js/kernel@1.0.3
  - @zhin.js/logger@1.0.74
  - @zhin.js/database@1.0.76

## 1.3.3

### Patch Changes

- 5b08052: fix: 架构优化
- 5cc9c03: fix: ai 优化
- 36d6db2: fix: agent 互联
- b9b3881: fix: 增加游戏引擎以及部分游戏
- 7700903: fix: 游戏强化
- Updated dependencies [5b08052]
- Updated dependencies [5cc9c03]
  - @zhin.js/kernel@1.0.2
  - @zhin.js/database@1.0.75
  - @zhin.js/logger@1.0.73
  - @zhin.js/schema@1.0.71

## 1.3.2

### Patch Changes

- c4575c9: fix: 输入输出优化,文档优化
- c4575c9: Add optional peer `@zhin.js/speech`: inbound STT (`audio.strategy: transcribe` default), outbound TTS (`segment.tts` + `voice_stt`/`voice_tts` tools), TTS providers edge/openai/azure/custom. Remove `@zhin.js/plugin-voice`; use `speech:` config key instead of `voice:`.
- Updated dependencies [c4575c9]
  - @zhin.js/logger@1.0.72
  - @zhin.js/kernel@1.0.1

## 1.3.1

### Patch Changes

- 609da24: fix: 规范安全开发
- 93e58d9: refactor: 网络策略统一、core 导出整理、Disposable 接口、Bot 图标修复

  - 新增 `security/network-policy.ts` 统一 SSRF 防护、域名匹配、网络命令检测
  - `core/index.ts` 移除死导出、统一结构
  - 新增 `Disposable` 接口替代 `as any` dispose 调用
  - `bridge.ts` MCP inputSchema 类型安全
  - 脚手架依赖版本锁定（latest → ^major.minor.0）
  - 修复 icqq/sandbox 客户端缺失 Bot 图标导入

- ae5239c: fix: 核心包瘦身

## 1.3.0

### Minor Changes

- db38da4: refactor: remove legacy Agent class (1199 lines), migrate ChatMessage → AgentMessage, extract plugin-context.ts

  - Delete legacy `Agent` class and its tests from `@zhin.js/ai`
  - Extract `userMessageToFilterText()` as standalone utility
  - Migrate `ChatMessage` → `AgentMessage` in prompt, session-io, task-continuation modules
  - Remove Agent-related re-exports from ai/agent/core/zhin packages
  - Extract AsyncLocalStorage + getPlugin into `plugin-context.ts` in core

### Patch Changes

- Updated dependencies [db38da4]
  - @zhin.js/ai@1.3.0

## 1.2.1

### Patch Changes

- d8def69: fix: 性能优化
- 2ef4896: fix: 更新概念 Bot=>Endpoint,已适配后续更多的业务场景;统一角色权限
- Updated dependencies [d8def69]
- Updated dependencies [2ef4896]
  - @zhin.js/database@1.0.74
  - @zhin.js/ai@1.2.1
  - @zhin.js/logger@0.1.71
  - @zhin.js/kernel@0.1.1

## 1.2.0

### Minor Changes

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

### Patch Changes

- e62c23a: fix: update pnpm-lock.yaml and vitest configurations- Added new dependencies for the full-bot example, including multiple Zhin.js adapters and TypeScript.- Updated the test-bot example to include '@puniyu/system-info' and other necessary packages.- Modified vitest configuration to include additional module directories for better dependency resolution.- Enhanced documentation for the KOOK adapter, including new features like typing indicators and system notifications.- Removed unused test assets and scripts from the test-bot example to streamline the project.
- Updated dependencies [65f4b0a]
- Updated dependencies [e62c23a]
  - @zhin.js/kernel@0.1.0
  - @zhin.js/ai@1.2.0

## 1.1.33

### Patch Changes

- d8547d2: fix: ai 串行改并行
- Updated dependencies [d8547d2]
  - @zhin.js/kernel@0.0.50
  - @zhin.js/ai@1.1.31

## 1.1.32

### Patch Changes

- 3735e96: fix: 智能家居控制
- Updated dependencies [3735e96]
- Updated dependencies [238de62]
  - @zhin.js/kernel@0.0.49
  - @zhin.js/ai@1.1.30

## 1.1.31

### Patch Changes

- c8f8207: fix: 修复内存泄露问题
- a26e496: fix: 增加群旁听模式
- Updated dependencies [c8f8207]
- Updated dependencies [a26e496]
  - @zhin.js/database@1.0.73
  - @zhin.js/logger@0.1.70
  - @zhin.js/schema@1.0.70
  - @zhin.js/ai@1.1.29
  - @zhin.js/kernel@0.0.48

## 1.1.30

### Patch Changes

- c78d2cd: fix: cli 更新,文档更新
- Updated dependencies [c78d2cd]
  - @zhin.js/kernel@0.0.47
  - @zhin.js/ai@1.1.28

## 1.1.29

### Patch Changes

- Updated dependencies [90d9efd]
  - @zhin.js/database@1.0.72
  - @zhin.js/logger@0.1.69
  - @zhin.js/schema@1.0.69
  - @zhin.js/ai@1.1.27
  - @zhin.js/kernel@0.0.46

## 1.1.28

### Patch Changes

- 6295cbd: fix: @优化
- 7e14f8d: fix: 统一发个版,优化一些列安全问题
- 996ebb3: fix: ai 优化
- Updated dependencies [7e14f8d]
- Updated dependencies [996ebb3]
  - @zhin.js/database@1.0.71
  - @zhin.js/logger@0.1.68
  - @zhin.js/schema@1.0.68
  - @zhin.js/ai@1.1.26
  - @zhin.js/kernel@0.0.45

## 1.1.27

### Patch Changes

- @zhin.js/database@1.0.70
- @zhin.js/logger@0.1.67
- @zhin.js/schema@1.0.67
- @zhin.js/ai@1.1.25
- @zhin.js/kernel@0.0.44

## 1.1.26

### Patch Changes

- 0db9fed: fix: deno deploy
- f19d2e0: fix: remove multiple runtime support
- 2d24338: fix: ai 优化
- Updated dependencies [0db9fed]
- Updated dependencies [f19d2e0]
- Updated dependencies [2d24338]
  - @zhin.js/kernel@0.0.43
  - @zhin.js/database@1.0.69
  - @zhin.js/logger@0.1.66
  - @zhin.js/ai@1.1.24
  - @zhin.js/schema@1.0.66

## 1.1.25

### Patch Changes

- 775427e: fix: edge 支持
- Updated dependencies [775427e]
  - @zhin.js/kernel@0.0.42
  - @zhin.js/database@1.0.68
  - @zhin.js/logger@0.1.65
  - @zhin.js/schema@1.0.65
  - @zhin.js/ai@1.1.23

## 1.1.24

### Patch Changes

- 32049f5: fix: init publish
- Updated dependencies [32049f5]
  - @zhin.js/database@1.0.67
  - @zhin.js/logger@0.1.64
  - @zhin.js/schema@1.0.64
  - @zhin.js/ai@1.1.22
  - @zhin.js/kernel@0.0.41

## 1.1.23

### Patch Changes

- 8086ccb: fix: ai 增强/优化
- Updated dependencies [8086ccb]
  - @zhin.js/ai@1.1.21
  - @zhin.js/database@1.0.66
  - @zhin.js/logger@0.1.63
  - @zhin.js/schema@1.0.63
  - @zhin.js/kernel@0.0.40

## 1.1.22

### Patch Changes

- @zhin.js/database@1.0.65
- @zhin.js/logger@0.1.62
- @zhin.js/schema@1.0.62
- @zhin.js/ai@1.1.20
- @zhin.js/kernel@0.0.39

## 1.1.21

### Patch Changes

- @zhin.js/database@1.0.64
- @zhin.js/logger@0.1.61
- @zhin.js/schema@1.0.61
- @zhin.js/ai@1.1.19
- @zhin.js/kernel@0.0.38

## 1.1.20

### Patch Changes

- 88caeb2: fix: ask user 护栏
  - @zhin.js/database@1.0.63
  - @zhin.js/logger@0.1.60
  - @zhin.js/schema@1.0.60
  - @zhin.js/ai@1.1.18
  - @zhin.js/kernel@0.0.37

## 1.1.19

### Patch Changes

- Updated dependencies [fcad030]
  - @zhin.js/ai@1.1.17
  - @zhin.js/database@1.0.62
  - @zhin.js/logger@0.1.59
  - @zhin.js/schema@1.0.59
  - @zhin.js/kernel@0.0.36

## 1.1.18

### Patch Changes

- Updated dependencies [cb9fbf1]
  - @zhin.js/ai@1.1.16
  - @zhin.js/database@1.0.61
  - @zhin.js/logger@0.1.58
  - @zhin.js/schema@1.0.58
  - @zhin.js/kernel@0.0.35

## 1.1.17

### Patch Changes

- Updated dependencies [efad4ef]
  - @zhin.js/ai@1.1.15
  - @zhin.js/database@1.0.60
  - @zhin.js/logger@0.1.57
  - @zhin.js/schema@1.0.57
  - @zhin.js/kernel@0.0.34

## 1.1.16

### Patch Changes

- c9dec38: fix: ai 架构优化,文档更新
- Updated dependencies [c9dec38]
  - @zhin.js/kernel@0.0.33
  - @zhin.js/ai@1.1.14
  - @zhin.js/database@1.0.59
  - @zhin.js/logger@0.1.56
  - @zhin.js/schema@1.0.56

## 1.1.15

### Patch Changes

- @zhin.js/database@1.0.58
- @zhin.js/logger@0.1.55
- @zhin.js/schema@1.0.55
- @zhin.js/ai@1.1.13
- @zhin.js/kernel@0.0.32

## 1.1.14

### Patch Changes

- e28fd7c: fix: 重新发版
- Updated dependencies [e28fd7c]
  - @zhin.js/database@1.0.57
  - @zhin.js/logger@0.1.54
  - @zhin.js/schema@1.0.54
  - @zhin.js/ai@1.1.12
  - @zhin.js/kernel@0.0.31

## 1.1.13

### Patch Changes

- 4304825: fix: 重新发版
- Updated dependencies [4304825]
  - @zhin.js/database@1.0.56
  - @zhin.js/logger@0.1.53
  - @zhin.js/schema@1.0.53
  - @zhin.js/ai@1.1.11
  - @zhin.js/kernel@0.0.30

## 1.1.12

### Patch Changes

- Updated dependencies [bcd56d5]
  - @zhin.js/database@1.0.56
  - @zhin.js/logger@0.1.53
  - @zhin.js/schema@1.0.53
  - @zhin.js/ai@1.1.11
  - @zhin.js/kernel@0.0.30

## 1.1.11

### Patch Changes

- 7b0227a: fix: ai 优化,定时任务优化

## 1.1.10

### Patch Changes

- d0250e8: fix: 修复 onebot11 的反向 bug,优化 cli
  - @zhin.js/database@1.0.55
  - @zhin.js/logger@0.1.52
  - @zhin.js/schema@1.0.52
  - @zhin.js/ai@1.1.10
  - @zhin.js/kernel@0.0.29

## 1.1.9

### Patch Changes

- 0eba6d6: fix: 完善生命周期,确保生产稳定
- Updated dependencies [0eba6d6]
  - @zhin.js/ai@1.1.9
  - @zhin.js/database@1.0.54
  - @zhin.js/logger@0.1.51
  - @zhin.js/schema@1.0.51
  - @zhin.js/kernel@0.0.28

## 1.1.8

### Patch Changes

- Updated dependencies [9aa08c3]
  - @zhin.js/ai@1.1.8
  - @zhin.js/database@1.0.53
  - @zhin.js/logger@0.1.50
  - @zhin.js/schema@1.0.50
  - @zhin.js/kernel@0.0.27

## 1.1.7

### Patch Changes

- Updated dependencies [d73a3b7]
  - @zhin.js/ai@1.1.7
  - @zhin.js/database@1.0.52
  - @zhin.js/logger@0.1.49
  - @zhin.js/schema@1.0.49
  - @zhin.js/kernel@0.0.26

## 1.1.6

### Patch Changes

- 9577eba: fix: tool 收集 bug,升级 ts 到 6.0.2
- Updated dependencies [9577eba]
  - @zhin.js/database@1.0.51
  - @zhin.js/logger@0.1.48
  - @zhin.js/schema@1.0.48
  - @zhin.js/ai@1.1.6
  - @zhin.js/kernel@0.0.25

## 1.1.5

### Patch Changes

- @zhin.js/database@1.0.50
- @zhin.js/logger@0.1.47
- @zhin.js/schema@1.0.47
- @zhin.js/ai@1.1.5
- @zhin.js/kernel@0.0.24

## 1.1.4

### Patch Changes

- @zhin.js/database@1.0.49
- @zhin.js/logger@0.1.46
- @zhin.js/schema@1.0.46
- @zhin.js/ai@1.1.4
- @zhin.js/kernel@0.0.23

## 1.1.3

### Patch Changes

- @zhin.js/database@1.0.48
- @zhin.js/logger@0.1.45
- @zhin.js/schema@1.0.45
- @zhin.js/ai@1.1.3
- @zhin.js/kernel@0.0.22

## 1.1.2

### Patch Changes

- 5073d4c: chore: chore: update TypeScript version to ^5.9.3 across all plugins and packages
  feat: enhance ai-text-as-image output registration with off handler for cleanup
  fix: remove unnecessary logging in ensureBuiltinFontsCached function
  refactor: simplify action handlers in html-renderer tools
  chore: add README files for queue-sandbox-poc and event-delivery packages
  chore: adjust pnpm workspace configuration to exclude games directory
  chore: update tsconfig to include plugins directory for TypeScript compilation
- Updated dependencies [5073d4c]
  - @zhin.js/kernel@0.0.21
  - @zhin.js/database@1.0.47
  - @zhin.js/logger@0.1.44
  - @zhin.js/schema@1.0.44
  - @zhin.js/ai@1.1.2

## 1.1.1

### Patch Changes

- c212bf7: fix: 适配器优化
- Updated dependencies [c212bf7]
  - @zhin.js/database@1.0.46
  - @zhin.js/logger@0.1.43
  - @zhin.js/schema@1.0.43
  - @zhin.js/ai@1.1.1
  - @zhin.js/kernel@0.0.20

## 1.1.0

### Minor Changes

- 8280fe7: feat: ModelRegistry 模型自动发现与智能选择

  - 新增 ModelRegistry：自动发现 Provider 可用模型，Tier 评分（0-100）智能排序
  - 支持 Ollama 详细元数据（参数量、量化）和 OpenAI 兼容 API 启发式推断
  - 支持 API 聚合/中转服务的 prefix/model-name 格式（如 9router）
  - providers.models 配置现为可选 — 框架自动发现并按评分排序
  - 新增 chatModel / visionModel 配置项，留空自动选择最优模型
  - 自动模型降级：Chat / Vision / Agent 三条路径均支持失败自动切换
  - Agent 新增 modelFallbacks 配置和 chatWithFallback() 降级引擎

### Patch Changes

- Updated dependencies [8280fe7]
  - @zhin.js/ai@1.1.0
  - @zhin.js/database@1.0.45
  - @zhin.js/logger@0.1.42
  - @zhin.js/schema@1.0.42
  - @zhin.js/kernel@0.0.19

## 1.0.57

### Patch Changes

- c606a57: fix: ask_user 优化
  - @zhin.js/database@1.0.44
  - @zhin.js/logger@0.1.41
  - @zhin.js/schema@1.0.41
  - @zhin.js/ai@1.0.18
  - @zhin.js/kernel@0.0.18

## 1.0.56

### Patch Changes

- Updated dependencies [20ab379]
  - @zhin.js/ai@1.0.17
  - @zhin.js/database@1.0.43
  - @zhin.js/logger@0.1.40
  - @zhin.js/schema@1.0.40
  - @zhin.js/kernel@0.0.17

## 1.0.55

### Patch Changes

- 75709e1: fix: ai 强化,文档梳理
  - @zhin.js/database@1.0.42
  - @zhin.js/logger@0.1.39
  - @zhin.js/schema@1.0.39
  - @zhin.js/ai@1.0.16
  - @zhin.js/kernel@0.0.16

## 1.0.54

### Patch Changes

- 16c8f92: fix: 统一发一次版
- Updated dependencies [16c8f92]
  - @zhin.js/database@1.0.41
  - @zhin.js/logger@0.1.38
  - @zhin.js/schema@1.0.38
  - @zhin.js/ai@1.0.15
  - @zhin.js/kernel@0.0.15

## 1.0.53

### Patch Changes

- Updated dependencies [daee7f6]
  - @zhin.js/database@1.0.40
  - @zhin.js/logger@0.1.37
  - @zhin.js/schema@1.0.37
  - @zhin.js/ai@1.0.14
  - @zhin.js/kernel@0.0.14

## 1.0.52

### Patch Changes

- bb6bfa8: feat: MessageDispatcher 双轨分流（指令+AI）、出站润色管道；技能扫描含插件包 `skills/`
- bb6bfa8: feat: 技能全面文件化——仓库内插件/适配器使用 `skills/<name>/SKILL.md`；Core 已移除 `plugin.declareSkill` / `Adapter.declareSkill` API
  - @zhin.js/database@1.0.39
  - @zhin.js/logger@0.1.36
  - @zhin.js/schema@1.0.36
  - @zhin.js/ai@1.0.13
  - @zhin.js/kernel@0.0.13

## 1.0.51

### Patch Changes

- @zhin.js/database@1.0.38
- @zhin.js/logger@0.1.35
- @zhin.js/schema@1.0.35
- @zhin.js/ai@1.0.12
- @zhin.js/kernel@0.0.12

## 1.0.50

### Patch Changes

- @zhin.js/database@1.0.37
- @zhin.js/logger@0.1.34
- @zhin.js/schema@1.0.34
- @zhin.js/ai@1.0.11
- @zhin.js/kernel@0.0.11

## 1.0.49

### Patch Changes

- b00b6c9: fix: 代码逃逸拦截增强
- Updated dependencies [b00b6c9]
  - @zhin.js/kernel@0.0.10
  - @zhin.js/database@1.0.36
  - @zhin.js/logger@0.1.33
  - @zhin.js/schema@1.0.33
  - @zhin.js/ai@1.0.10

## 1.0.48

### Patch Changes

- 7d09e5e: fix: 代码安全漏洞修复
- Updated dependencies [7d09e5e]
  - @zhin.js/kernel@0.0.9
  - @zhin.js/database@1.0.35
  - @zhin.js/logger@0.1.32
  - @zhin.js/schema@1.0.32
  - @zhin.js/ai@1.0.9

## 1.0.47

### Patch Changes

- de3e352: fix: 新增 request 和 notice 抽象,新增消息过滤支持
  - @zhin.js/database@1.0.34
  - @zhin.js/logger@0.1.31
  - @zhin.js/schema@1.0.31
  - @zhin.js/ai@1.0.8
  - @zhin.js/kernel@0.0.8

## 1.0.46

### Patch Changes

- 7394603: fix: cli 优化, windows 用户体验优化
  fix: 新增消息过滤系统
- Updated dependencies [7394603]
  - @zhin.js/ai@1.0.7
  - @zhin.js/database@1.0.33
  - @zhin.js/logger@0.1.30
  - @zhin.js/schema@1.0.30
  - @zhin.js/kernel@0.0.7

## 1.0.45

### Patch Changes

- 63b83ef: fix: 自定义 schema
- Updated dependencies [63b83ef]
  - @zhin.js/ai@1.0.6
  - @zhin.js/database@1.0.32
  - @zhin.js/logger@0.1.29
  - @zhin.js/schema@1.0.29
  - @zhin.js/kernel@0.0.6

## 1.0.44

### Patch Changes

- @zhin.js/database@1.0.31
- @zhin.js/logger@0.1.28
- @zhin.js/schema@1.0.28
- @zhin.js/ai@1.0.5
- @zhin.js/kernel@0.0.5

## 1.0.43

### Patch Changes

- 72ec4ba: fix: 新增插件,控制台调优
  - @zhin.js/database@1.0.30
  - @zhin.js/logger@0.1.27
  - @zhin.js/schema@1.0.27
  - @zhin.js/ai@1.0.4
  - @zhin.js/kernel@0.0.4

## 1.0.42

### Patch Changes

- Updated dependencies [0999ca6]
  - @zhin.js/ai@1.0.3
  - @zhin.js/database@1.0.29
  - @zhin.js/logger@0.1.26
  - @zhin.js/schema@1.0.26
  - @zhin.js/kernel@0.0.3

## 1.0.41

### Patch Changes

- 5a68249: fix: 文档优化
  - @zhin.js/database@1.0.28
  - @zhin.js/logger@0.1.25
  - @zhin.js/schema@1.0.25
  - @zhin.js/ai@1.0.2
  - @zhin.js/kernel@0.0.2

## 1.0.40

### Patch Changes

- 7ef9057: fix: 架构调整优化
  - @zhin.js/database@1.0.27
  - @zhin.js/logger@0.1.24
  - @zhin.js/schema@1.0.24
  - @zhin.js/ai@1.0.1
  - @zhin.js/kernel@0.0.1

## 1.0.39

### Patch Changes

- 04f76ac: fix: 工具命名格式优化
  - @zhin.js/database@1.0.26
  - @zhin.js/logger@0.1.23
  - @zhin.js/schema@1.0.23

## 1.0.38

### Patch Changes

- ab5c54a: fix: ai 架构优化
  - @zhin.js/database@1.0.25
  - @zhin.js/logger@0.1.22
  - @zhin.js/schema@1.0.22

## 1.0.37

### Patch Changes

- a8ce720: fix: ai 优化,github 优化
  - @zhin.js/database@1.0.24
  - @zhin.js/logger@0.1.21
  - @zhin.js/schema@1.0.21

## 1.0.36

### Patch Changes

- 6d94111: fix: 增加 github 适配器,更改 auth 为 token auth
  - @zhin.js/database@1.0.23
  - @zhin.js/logger@0.1.20
  - @zhin.js/schema@1.0.20

## 1.0.35

### Patch Changes

- 8502351: fix: token 优化
  - @zhin.js/database@1.0.22
  - @zhin.js/logger@0.1.19
  - @zhin.js/schema@1.0.19

## 1.0.34

### Patch Changes

- 634e2d7: fix: ai 强化
  - @zhin.js/database@1.0.21
  - @zhin.js/logger@0.1.18
  - @zhin.js/schema@1.0.18

## 1.0.33

### Patch Changes

- 4abae79: fix: msg compile
  - @zhin.js/database@1.0.20
  - @zhin.js/logger@0.1.17
  - @zhin.js/schema@1.0.17

## 1.0.32

### Patch Changes

- 10d8bdc: fix: win 下 dev 错误
  - @zhin.js/database@1.0.19
  - @zhin.js/logger@0.1.16
  - @zhin.js/schema@1.0.16

## 1.0.31

### Patch Changes

- 771706d: fix: 技能优化
  - @zhin.js/database@1.0.18
  - @zhin.js/logger@0.1.15
  - @zhin.js/schema@1.0.15

## 1.0.30

### Patch Changes

- @zhin.js/database@1.0.17
- @zhin.js/logger@0.1.14
- @zhin.js/schema@1.0.14

## 1.0.29

### Patch Changes

- 4ec9176: fix: ai
  - @zhin.js/database@1.0.16
  - @zhin.js/logger@0.1.13
  - @zhin.js/schema@1.0.13

## 1.0.28

### Patch Changes

- 05a514d: fix: ai 增强,cli 增强
  - @zhin.js/database@1.0.15
  - @zhin.js/logger@0.1.12
  - @zhin.js/schema@1.0.12

## 1.0.27

### Patch Changes

- b27e633: fix: cli 优化
  - @zhin.js/database@1.0.14
  - @zhin.js/logger@0.1.11
  - @zhin.js/schema@1.0.11

## 1.0.26

### Patch Changes

- 106d357: fix: ai
- Updated dependencies [106d357]
  - @zhin.js/database@1.0.13
  - @zhin.js/logger@0.1.10
  - @zhin.js/schema@1.0.10

## 1.0.25

### Patch Changes

- 26d2942: fix: ai
- 6b02c41: fix: ai
- Updated dependencies [26d2942]
- Updated dependencies [6b02c41]
  - @zhin.js/database@1.0.12
  - @zhin.js/logger@0.1.9
  - @zhin.js/schema@1.0.9

## 1.0.24

### Patch Changes

- 6108e5d: fix: component
  - @zhin.js/database@1.0.11
  - @zhin.js/logger@0.1.8
  - @zhin.js/schema@1.0.8

## 1.0.23

### Patch Changes

- 52ae08a: fix: 更新消息处理流程
  - @zhin.js/database@1.0.10
  - @zhin.js/logger@0.1.7
  - @zhin.js/schema@1.0.7

## 1.0.22

### Patch Changes

- @zhin.js/database@1.0.9
- @zhin.js/logger@0.1.6
- @zhin.js/schema@1.0.6

## 1.0.21

### Patch Changes

- 3960e70: fix: runtime err
  - @zhin.js/database@1.0.8
  - @zhin.js/logger@0.1.5
  - @zhin.js/schema@1.0.5

## 1.0.20

### Patch Changes

- 5141137: fix: 修复适配器读取配置 bug
- Updated dependencies [a3b7673]
  - @zhin.js/dependency@1.0.5
  - @zhin.js/database@1.0.7
  - @zhin.js/logger@0.1.4
  - @zhin.js/schema@1.0.4

## 1.0.19

### Patch Changes

- f9faa1d: fix: test release
- Updated dependencies [f9faa1d]
  - @zhin.js/database@1.0.6
  - @zhin.js/dependency@1.0.4
  - @zhin.js/logger@0.1.3
  - @zhin.js/schema@1.0.3

## 1.0.18

### Patch Changes

- d16a69c: fix: test trust publish
- Updated dependencies [d16a69c]
  - @zhin.js/database@1.0.5
  - @zhin.js/dependency@1.0.3
  - @zhin.js/logger@0.1.2
  - @zhin.js/schema@1.0.2

## 1.0.17

### Patch Changes

- 3bc5d56: fix: 内存优化
- Updated dependencies [3bc5d56]
  - @zhin.js/hmr@1.0.8

## 1.0.16

### Patch Changes

- e733fab: fix: 异步组件优化

## 1.0.15

### Patch Changes

- f9e75ce: fix: 一致性调整,文档调整
- e783f90: fix:保护 bun
- f9e75ce: fix: recall,文档统一,mcp,githubnotifiy

## 1.0.14

### Patch Changes

- 547028f: fix: 优化包结构,优化客户端支持
- Updated dependencies [547028f]
  - @zhin.js/database@1.0.4
  - @zhin.js/hmr@1.0.7

## 1.0.13

### Patch Changes

- a2e1ebc: fix: 优化监听
- Updated dependencies [a2e1ebc]
  - @zhin.js/hmr@1.0.6

## 1.0.12

### Patch Changes

- ff5a7ed: fix: 文件监听
- Updated dependencies [ff5a7ed]
  - @zhin.js/hmr@1.0.5

## 1.0.11

### Patch Changes

- Updated dependencies [ae680db]
  - @zhin.js/hmr@1.0.4

## 1.0.10

### Patch Changes

- c8c3996: fix: 修复 segment-matcher
- Updated dependencies [c8c3996]
  - @zhin.js/logger@0.1.1
  - @zhin.js/hmr@1.0.3

## 1.0.9

### Patch Changes

- c490260: fix: 更新脚手架结构,优化包依赖

## 1.0.8

### Patch Changes

- 551c4d2: fix: 插件支持配置文件读取,优化 test 用例
- Updated dependencies [551c4d2]
  - @zhin.js/database@1.0.3
  - @zhin.js/hmr@1.0.2

## 1.0.7

### Patch Changes

- 47845fb: fix: err
- Updated dependencies [47845fb]
  - @zhin.js/database@1.0.2

## 1.0.6

### Patch Changes

- c2d9047: fix: 重复插件 bug
- c2d9047: fix: 优化中间件逻辑

## 1.0.5

### Patch Changes

- f347667: fix: runtime error

## 1.0.4

### Patch Changes

- 15be776: fix: 修改 cli 错误,增加 permit

## 1.0.3

### Patch Changes

- 89bc676: fix: 类型反射优化
- Updated dependencies [727963c]
  - @zhin.js/database@1.0.1
  - @zhin.js/hmr@1.0.1

## 1.0.2

### Patch Changes

- 15fc934: fix: 支持 jsx
- 3ecd487: fix: 函数式组件,更新文档

## 1.0.1

### Patch Changes

- efdd58a: fix: init
- Updated dependencies [efdd58a]
  - @zhin.js/hmr@1.0.1
