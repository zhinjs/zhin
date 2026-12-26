# @zhin.js/kernel

## 1.8.8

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

- Updated dependencies [4b31380]
  - @zhin.js/schedule@1.1.8

## 1.8.7

### Patch Changes

- 5d202a0: fix(database): several instances starting together on one empty PostgreSQL database no longer fail on tables another instance is creating, nor on a new SQLite file another process is creating; instances upgrading together no longer fail on added columns, repaired auto-increment columns or renamed plugin tables another instance has just migrated; MariaDB snapshot write conflicts (`ER_CHECKREAD`, on by default in 11.8) are retried like deadlocks, so they no longer fail a start either
- 64f3049: fix: a start that fails because of one plugin names the plugin and its package, prints the stack of the original error (it rejects with `PluginStartupError`, the original error is its `cause`), and suggests `zhin disable <name>`; `zhin status` and `zhin doctor` show the same lines, and a failed hot reload logs the plugin

## 1.8.6

### Patch Changes

- d6f6d7c: feat(ai): price every model request, split the spend by customer and refuse requests past `ai.budget` limits; the ledger lives in the project database, so several instances share one limit; scheduled jobs in a SQL database now keep the chat they were created in, so a due run also re-reads the creator's current role as documented
- a596d27: 官方插件的回复不再按消息模板展开：回复里带的用户输入和外部接口文字按原文发出。

  - `definePlugin()` 新增 `messageTemplates`（默认 `true`）；写 `false` 后该插件发出的所有文字按原文发送。除 `group-suite` 外的官方插件都已关闭。
  - 命令报错、`UserFacingError` 文字、菜单提示、会话管理和功能设置命令的回复，以及定时任务中除 `template` 模式外的输出，都按原文发送；Agent 的 `thinkingMessage` 与 `errorTemplate` 也不再展开 `${…}`（`{error}` 照常替换）。
  - 出站中间件改写消息并加入组件时，已经展开过的文字不再被二次展开。
  - 新增 `literalText()`；`zhin new` 生成的插件默认带 `messageTemplates: false`。
  - 需要同时升级 `zhin.js` 和插件才会生效。仍使用模板的第三方插件，回复里引用的外部文字要用 `untrustedContent()` 单独分段，或关闭模板。

## 1.8.5

### Patch Changes

- Updated dependencies [8a98271]
  - @zhin.js/logger@1.3.4

## 1.8.4

### Patch Changes

- Updated dependencies [240a9df]
  - @zhin.js/logger@1.3.3

## 1.8.3

### Patch Changes

- 9cf4313: `@zhin.js/html-renderer` and `@zhin.js/tailwind` are merged into `@zhin.js/components` as the `/html` and `/tailwind` subpaths, with unchanged exports.

  **Action needed if you installed `@zhin.js/html-renderer`:** the native engine `@pixel.js/shotium` is now an optional peer of `@zhin.js/components`. Replace the old dependency with `pnpm add @zhin.js/components@latest @pixel.js/shotium` (earlier `@zhin.js/components` releases have no `/html`); without the engine, outbound HTML falls back to text. The instance logs a warning at startup when it still finds the old package, `zhin doctor` asks for the two new packages (`--fix` writes them), and `zhin doctor` / `zhin migrate` list both old packages with the imports to rewrite.

- 69de0ad: Add `database.historyRetentionDays`: when set, chat history (message events, inbox messages and reactions, Agent messages and summaries) older than that many days is deleted at startup and hourly. Not set by default, which keeps everything as before.
- 3fb6992: Rename `@zhin.js/im-contract` to `@zhin.js/im` (package regrouping: core packages carry one-word names). The exports and the `/interaction` subpath are unchanged; the old package is removed from the repository with no re-export shell. `zhin doctor` / `zhin migrate` list `@zhin.js/im-contract` as renamed and rewrite its imports (`docs/migrations/retired-packages.md`). Dependents only switch the dependency and their imports.
- d14eaf0: Loading errors name the file they come from and say how to fix it: missing or wrong default exports, two capabilities with the same name (both files are listed), Feature packages that are declared but not installed, and commands run outside a project.
- ece0786: Make the official plugins survive offline accounts and stalled services. Proactive pushes that find their account offline are kept and delivered once it is back (`DeliveryRetryQueue` and `isOfflineDeliveryError`, new in `@zhin.js/kernel` / `zhin.js`); reminders and administrator RSS tasks stay scheduled instead of failing. Calendar, lottery and process-monitor requests are bounded in time. `b23.tv` links produce posters again, clean restarts are no longer counted as crashes, the repeater and keyword replies no longer swallow commands, and 60s failures tell the user the reason.
- 4c38c63: The Console media proxy and scheduled webhook actions connect only to the addresses their SSRF check approved, through the new `pinnedFetch` in `@zhin.js/kernel`, instead of resolving the host name again.

## 1.8.2

### Patch Changes

- 685715d: Promote `locales/<locale>.json` into a built-in Core Feature (`localeFeature` / `zhin.locale`, ADR 0071 Phase 2) with automatic runtime mounting, HMR reload, strict proximity lookup (`current plugin -> parent plugin -> ... -> root`), programmatic `context.addLocale(locale, messages)`, and automatic `context.t` / `context.useTranslator` injection across capability contexts.
- 02669c6: Keep `createMessages` (`zhin.js/i18n`) and `useLocale` / `detectLocale` / `translate` (`@zhin.js/client`) as deprecated compatibility APIs so third-party plugins written against them keep working after the ADR 0071 i18n migration; docs now teach `createTranslator` / `useTranslations`.
- b2d50f9: Harden the built-in `locales/` Feature: a locale file with invalid JSON, or a second file for the same language (`zh_CN.json` next to `zh-CN.json`), is skipped and non-string values (numbers, arrays, `null`) are ignored, each with a warning, instead of failing the whole generation; `addLocale` may repeat a language or add to one `locales/` already provides (merged: later `addLocale` keys win, a `locales/` file keeps its own keys) and canonicalizes the tag (`zh_CN` → `zh-CN`); inbound Middleware and Component `context.t` now follow the operation's language; the FakePlugin fallback translator keeps the namespace prefix.

## 1.8.1

### Patch Changes

- e549854: `@zhin.js/console-protocol`, `@zhin.js/console-contract` and `@zhin.js/contract` are merged into `@zhin.js/console` (3.1.0; the name's 3.0.x releases were an early Console service plugin): the wire contract is the main entry, the plugin Page / Layout contract is `@zhin.js/console/plugin`, and the browser entry registration types are `@zhin.js/console/entries` (the `SIDE_EVENT_*`, `INBOX_RPC` and `ENDPOINT_RPC` re-exports are gone; import them from `@zhin.js/console`). `@zhin.js/console-ui` is published as `@zhin.js/ui` with the same API and subpaths; change plugin `peerDependencies` too. The remote Console updates separately from projects: the UI library registers itself under both `@zhin.js/ui` and the old `@zhin.js/console-ui` shared-module id, and newly built plugin pages fall back to the old id on a Console that has not updated yet. Plugin page sources must import `@zhin.js/ui` and `@zhin.js/console/plugin` to build with this `@zhin.js/pagemanager`. `zhin doctor` and `zhin migrate` list the four old packages and point at each import to rewrite.
- 2d968b3: `@zhin.js/host-http` is published as `@zhin.js/http`, and `@zhin.js/host-http-contract` is merged into it as the `@zhin.js/http/contract` subpath. The API is unchanged: replace `@zhin.js/host-http` with `@zhin.js/http` (the `/node` and `/bridge` subpaths stay) and `@zhin.js/host-http-contract` with `@zhin.js/http/contract`, then drop the old dependencies. `@zhin.js/http/contract` still imports nothing outside itself, so protocol hosts and adapter webhooks can use it without loading the HTTP Host. `zhin doctor` and `zhin migrate` list both old packages and point at each import and `declare module` to rewrite.
- 9d62ed9: Implement zero-dependency isomorphic `next-intl`-style multi-language i18n across Node and Browser (ADR 0071):

  - Open BCP-47 `Locale` (`BuiltInLocale | (string & {})`) with deterministic fallback chains (`zh-HK → zh-TW → zh-CN → en`, `ja-JP → ja → zh-CN → en`, etc.)
  - Nested JSON namespaces, lightweight single-pass ICU `{var}` / `plural` / `select` formatting, and native `Intl` formatters (`createTranslator`, `createFormatter`, `formatMessage`)
  - React `IntlProvider`, `useTranslations` (static + lazy per-locale loaders), `useCurrentLocale`, and `useFormatter` in `@zhin.js/client`
  - Full zero-legacy migration of all server `createMessages` and browser `useLocale` call sites across the entire monorepo and removal of both legacy APIs

## 1.8.0

### Minor Changes

- 075ecc7: Merge `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` into `@zhin.js/kernel`. The kernel is now the one base package for plugins, Feature packages and Hosts: the plugin model (plugin tree, Scope, tokens, snapshots, generations and Host contracts), the Feature provider kit (`defineFeatureProvider`, convention discovery, owner-aware projection) and the shared primitives it already had. The JavaScript runtime adapter moves from `@zhin.js/plugin-runtime/js-runtime` to `@zhin.js/kernel/js-runtime`. Every export keeps its name; rewrite `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` imports and `declare module` augmentations (such as `AdapterRegistry`) to `@zhin.js/kernel`. `zhin doctor` and `zhin migrate` list both old packages as merged and point at each import and `declare module` to rewrite. `zhin.js` re-exports the whole kernel.

### Patch Changes

- 607e9b2: Run on Bun 1.5+ (experimental), through one runtime adapter layer. The new `@zhin.js/kernel/js-runtime` subpath is the only place that adapts Zhin to the JavaScript runtime (Node.js, Bun): `currentRuntime()` returns a profile with the version requirement (`assertSupported`), child process commands (`childCommand`, `childExecArguments`), module hook installation (`installModuleHooks`: Node `module.registerHooks()` / `module.register()`, Bun `Bun.plugin()`) and TypeScript stripping (`stripTypeScriptTypes`). On Bun, HMR generation revisions reach a module's relative imports and package-name imports of changed workspace Plugin files (#1250), and local `.tsx` / `.jsx` keep the same JSX settings as on Node. The gateway, the CLI daemon, the isolate transport, the self-change sandbox, the plugin check and the native-module probe spawn children through the profile; `zhin start`, `zhin doctor` and `zhin onboard` check the runtime's own version (Bun 1.4 used to pass as "Node 24" and fail later on `node:sqlite`). `pnpm check:runtime-branches` keeps runtime checks out of every other package.
- Updated dependencies [075ecc7]
  - @zhin.js/schedule@1.1.7

## 1.7.5

### Patch Changes

- c41801a: 认领码开放时，写入端脱敏（`redactChatOwnerClaimText`）和入站识别（`containsChatOwnerClaimCode`）先做廉价预检：文本里没有任何可能折叠成码字符的字符（全角字母数字、带圈数字、连字、`ı` / `ſ` 等），且码的字母按顺序只隔着空白、`-` 或非 ASCII 字符出现都不成立时，直接判定不含码，不再对整段文本做 NFKC 和大写折叠。结果与原先的完整折叠一致（测试逐个检查全部 Unicode 码位并与完整折叠对拍），3.4K 字的中文文本从约 270µs 降到约 20µs，18K 字中英混排从约 1.45ms 降到约 65µs。未分配码位一律当作可能折叠（以后的 Unicode 版本可能给它们加分解映射），走完整折叠。

## 1.7.4

### Patch Changes

- Updated dependencies [28c47f2]
  - @zhin.js/schedule@1.1.6

## 1.7.3

### Patch Changes

- Updated dependencies [48d337a]
  - @zhin.js/logger@1.3.2

## 1.7.2

### Patch Changes

- 6fdf09d: - 统一调度能力与 CLI 收口：整合 `schedule` 调度体系，新增确定性模板/工具定时任务执行、安全 `${...}` 模板表达式求值与系统运行属性暴露，精简 CLI 重复子命令。
  - 极简插件与命令开发语法糖：支持省略 `definePlugin` 的单文件顶层声明与 `command`/`component`/`handler`/`middleware`/`schedule`/`tool` 极简写法，补全完整类型推导，同步适配 `@zhin.js/testing`。
  - 修复群聊交互超时残留问题：超时或结算后的数字文本交互立即清理并重置编号，避免无关群消息反复触发「交互已过期」。
  - 全面升级 `/chat` 沙盒与内置插件 Console 页面：提供 `/chat` 路由与 WS 别名、行内所见即所得 Markdown 编辑器与前缀指令面板、三标签吸顶调试抽屉、诊断深链、账号卡片快捷会话入口与 Fresh Airy Cyan-Teal 视觉体系。

## 1.7.1

### Patch Changes

- 4bd27d8: **失败原因不再丢失**（#1250 b111）。

  - 定时任务：失败通知本身发不出去时（发送抛错，或平台拒收），记一条 warn 日志 `schedule_failure_notice_undelivered`（任务 id、脱敏后的目标 `im:平台/账号/类型:前两位***`、先脱敏再截断的原因），并在该次运行的 `lastError` 末尾标注「；失败通知未送达（原因）」（有待执行的自动重试说明时放在它之前）。平台可能已收到但未确认（`deliveryUnknown`）时写「失败通知送达未确认」（日志 `schedule_failure_notice_unconfirmed`）；出站中间件有意压下（`suppressed`）的通知不算失败，只记 info 日志、不加备注。运行本身没有错误文本（未完成的运行）时，`lastError` 只写这条备注，不再写成 `unknown error`。一次性任务运行后已被删除时，没有地方可标注，只留日志。以前两处都是 `.catch(() => {})`，什么都不留。
  - `schedule_add` / `schedule_update`：`delay_minutes` 是大于 0 的有限分钟数，可以是小数（`0.5` 即 30 秒），最少 1 秒、最多 525600（365 天），换算成毫秒时取整；`at_ms` 必须是 365 天以内的未来时间；`budget_timeout_ms` 不能超过 Node 定时器上限（约 24.8 天）。不合规时工具返回明确错误，新建时不保存、修改时不改动（文案分别是「任务未保存」「任务未修改」）。`schedule_add` 同时给 `cron` 和非 0 的 `delay_minutes` 时报错（与 `schedule_update` 一致），不再悄悄把周期任务建成一次性任务；`delay_minutes` 为 0 或不传时仍按 cron 建任务。以前：`schedule_add` 只认数字型的正 delay（小数照常接受），负数与字符串的 delay 被忽略（有 cron 时按 cron 建任务，没有时报「请提供 6 段 cron 表达式」），数字型的正 delay 和 cron 同时给时建成一次性任务；`schedule_update` 接受任意正数（含小数和数字字符串）；两处都没有上限，过大的值会先保存任务、之后才抛 RangeError，可能留下重复任务。
  - 企业微信、GitHub、飞书、OneBot 11 / 12 的身份核验错误带上平台的错误码与消息，屏蔽账号的 secret、token、access token、私钥与 JWT，且一律先屏蔽再截断（横跨截断边界的密钥不会留下半截）。飞书非 2xx 响应会读取响应体里的 `code` / `msg`（脱敏后）附进错误（`Lark HTTP 400: <msg> (code <code>)`），读不出时仍只有状态码。GitHub 的 `token <值>` 规则只在值里含数字时屏蔽，`token expiration` 这类普通文本不再被误伤。企业微信获取 access token 失败的文案改为 `Failed to get access token (errcode N): <msg>` / `(HTTP N)`。
  - 保存账号时身份核验失败，适配器层记一条 warn 日志（脱敏原因）；Console 的回复仍是固定文案。屏蔽集合除了经 secretRefs 解析出的密钥，还包括新旧两份配置里探针字段的值与所有长度 ≥ 8 的字符串（Console 新填的密钥以明文写在配置里）；文本规则改用与内核相同的 `redactSecretText`（覆盖 `token=…`、`{"secret":"…"}`、`access_token=…`、`Authorization: token …` 等）。
  - `redactSecretText` 的文本规则下沉到 `@zhin.js/logger`（新导出 `redactSecretText`），`@zhin.js/kernel` 原样转出，供不能依赖内核的提供方层包使用；新增 PEM 规则：`-----BEGIN … ----- … -----END …-----` 整块屏蔽（单行或多行），缺 END 的私钥块屏蔽到文本末尾。

- 1c7014e: **周期任务间隔上限、`zhin packages list` 的框架包、确认卡遗留问题**（#1250 b113）。

  - 周期任务（`every`）的间隔最多 365 天，与一次性任务的上限相同，在保存前拒绝：Console / `POST /api/assistant/jobs`（含 `jobs/update`）返回 400 `invalid_argument`「执行间隔（schedule.everyMs）最多 365 天」；`zhin schedule add/update --every` 在本地报错「执行间隔（--every）最多 365 天（与实例的上限相同）」、不发请求（`0s` 这类不足 1 秒的间隔也在本地拒绝）；`TimerScheduler.addJob` / `updateJob` 以 `schedule_invalid` 拒绝「执行间隔（everyMs）最多 365 天」，任务不保存、原有计划不变；Profile 的 `routines.heartbeat.everyMs` 超出（或不是数字）时启动日志给出警告「配置超限，已停用 heartbeat」且不同步该任务，以前同步过的 heartbeat 任务被停用并记录原因，不再按旧间隔继续运行；`validateAssistantProfile` 报告的就是 `scheduleEveryMsError` 的原文（超限或不是数字）。`scheduleEveryMsError` 只是共用的 365 天上限（另拒绝非数字），正数、整数由各调用方检查，文案与实现一致。内核 `ScheduleEngine.register('every', …)` 遇到会让下次运行时间超出 `Date` 范围（8.64e15）的 `everyMs`（含 `Infinity`）时抛出 `RangeError`、不登记该任务。以前过大的间隔会先保存，之后下次运行时间变成 Invalid Date。
  - `zhin packages list` 把 `@zhin.js/core` 与 `zhin.js` 一起归入「Zhin 框架与功能包」，不再算作插件：两者虽然声明 `zhin.type: "plugin"`，运行时把它们当作平台本身（特性载体与安装门面），Console 也从不把它们列为插件。网关 `gateway.packages.list` 的 `kind` 保持按 `zhin.type` 报告（契约取值仍为 `plugin | feature | library`）。
  - 旧的工具审批路径（`requiresApproval` 走 `runToolApprovalGate`）的确认卡把工具名与参数原样拼进 Markdown；现在两者都按其他审批卡的方式以行内代码原样显示（`markdownLiteral`），命令、工作目录、目标文件与「本次参数」里的密钥都打码，链接、图片、标题、HTML 与 `<@…>` 提及都不会生效。显示规则与主审批卡一致：有命令 / 工作目录 / 目标文件时各占一行；`human` 策略或参数里既没有命令也没有路径时显示打码后的完整参数（以前只有 `human` 才显示参数，其他策略下等于盲批）。
  - 审批卡参数打码（`redactApprovalDisplay`）对嵌套超过 8 层的对象 / 数组显示 `[max depth]`（独立的上限，与 `redactDecisionPayload` 的 5 层不同，只是用同一个占位文字）；以前原样返回，深层的密钥会明文显示。
  - 交互卡片（确认 / 选择 / 审批）判断「选项列表已在正文里、不显示按钮」时不再在描述文字里搜「1. 选项名」：模型写的编号列表或审批问题里引用的参数与选项同名时，按钮曾被误删。现在只有 `projectUserInteraction` 真的把编号选项列表放进正文时（选项带说明）才省略按钮（`UserInteractionView.optionsInDescription`）。
  - Slack：超过一条消息块数上限的长卡片，按钮全部放在最后一条、与正文末尾同一条消息，后续各条留在卡片原来的会话里（以前会自动建成第一条消息的话题，按钮进入话题后点击到达的是另一个会话，等待中的确认收不到回答）；每条都带自己的通知文字，不再是空白。编辑长卡片时截掉正文、在截断处加「[内容过长，已截断]」并保留按钮（以前超出部分连同按钮一起丢弃）；编辑只修改多条中的第一条。按钮行较多（如 25 行以上）且正文较长时，最后一条不再超出 48 块上限：最后一条只放能和按钮一起装下的正文；按钮行多到放不下正文时按原顺序拆分。不需要拆分时块顺序保持不变（以前按钮会被挪到末尾）。详见 `docs/adapters/slack.md`「长消息与卡片拆分」。

- Updated dependencies [4bd27d8]
- Updated dependencies [24de3f2]
- Updated dependencies [3759a1c]
  - @zhin.js/logger@1.3.1

## 1.7.0

### Minor Changes

- 99947de: fix(1250): 共享 Sandbox 不再泄露绑定码；`attention.list` 下发 `state.simulationOnly`（第 89 批）

  - sandbox-transcript-shared-bind-code：新增 `redactChatIdentityBindText` / `isChatIdentityBindText`（`@zhin.js/kernel`，经 `@zhin.js/core` / `zhin.js` 导出），按形态（「绑定 / bind」后只有一个形如绑定码的参数：8 位绑定码字母表，至少含一位数字（绑定码生成时总含数字，无数字则重抽），至多用空白或 `-` 拆成两段；带不带命令前缀）把绑定消息改成 `绑定 ***`，不看码是否仍有效；`bind username`、`绑定 ABCDEFGH`、`BIND ME PLEASE` 等照常保留，形如绑定码的参数（如 `绑定 23456789`）在 Sandbox 中也会被改写。Sandbox 端点在回显、广播、日志、`platform.receive` 与交给 Runtime 之前就脱敏，发送者气泡由回显替换为脱敏文本；Core 会话记录、`receive` / `dispatch_miss` 日志、Agent 会话消息与 trace 写入时按形态兜底；会话历史接口回放时再脱敏一次，覆盖已落盘的旧记录。认领码行为不变。
  - `chat-roles.no-owner` 的「需要你处理」条目下发 `state: { simulationOnly }`（`ConsoleAttentionItem.state` / `ConsoleAttentionItemState`，可选字段），供 Console 显示「打开 Sandbox」（客户端后续接入，目前尚无消费方）；revision 计算不变。
  - ADR 0060 与中英文文档记录后续项「沙盒会话按 Console 用户隔离」。

## 1.6.0

### Minor Changes

- 58ce469: #1250 第 80 批：小型去重，统一多轨实现。

  - **重试、退避与可中断等待**：`@zhin.js/plugin-runtime` 新增 `sleep(ms, signal?)`（中止时清理计时器并以 `signal.reason` 拒绝）、`parseRetryAfterMs()`（解析秒数与 HTTP 日期：接受小数秒、`.5`、`5.` 与前导 `+`；负数、`1e3`、`0x10` 等非法值返回 `undefined`，AI 路径遇到这类值退回普通退避）和 `computeBackoffDelay()`（指数退避，默认等量抖动，可选对称抖动比例），插件经 `zhin.js` 导入。AI Provider 重试、OAuth 刷新冷却、适配器启动重试、地震与网络工具插件的 HTTP 重试、B 站直播 / QQ 扫码 / Telegram 轮询 / 微信 iLink 的等待全部改用它们；`@zhin.js/kernel` 删除不支持中止的 `sleep`，`@zhin.js/ai` 不再导出 `computeBackoffDelay` / `parseRetryAfterMs`，地震、网络工具和微信 iLink 插件不再导出各自的副本。
  - **HTML 转义**：`@zhin.js/plugin-runtime` 新增 `escapeHtml()`（转义 `& < > " '`），AI 输出、Console 页面外壳、`segment.escape`、链接海报和日历回调页改用它；`@zhin.js/pagemanager` 不再导出自己的 `escapeHtml`。`@zhin.js/jsx` 因只依赖 IM 契约保留同一实现，由契约测试锁定一致。
  - **`MarkdownView`**：`@zhin.js/components` 的 `Markdown` 组件改名为 `MarkdownView`（`MarkdownProps` → `MarkdownViewProps`，主题组件名同步），与 `zhin.js/jsx` 输出 Markdown 消息段的 `Markdown` 标签区分，不保留旧名。
  - **会话键**：`@zhin.js/console-protocol` 新增四段会话键 `parseConversationSessionKey()` / `formatConversationSessionKey()` / `isHashedSessionKey()`，网关用量统计（`parseSessionKey` 改名为 `sessionAddressOf`；endpoint 段为空的会话键照常解析，三段键只给出 platform）、实例的聊天记录与收件箱校验、沙盒页面都改用它。功能会话键在 plugin-runtime 与 console-protocol 中各保留一份（两者都是零依赖契约），由契约测试锁定语法、转义与错误文案一致。
  - **聊天角色导出格式**：`@zhin.js/console-protocol` 新增 `CHAT_ROLES_EXPORT_FORMAT`、`CHAT_ROLES_EXPORT_VERSION`、`CHAT_ROLES_BACKUP_DIRECTORY_SEGMENTS`、`chatRolesBackupFileName()` 与 `isConsoleChatRolesExport()`，`zhin chat-roles export|import` 与实例的导出、导入和迁移前备份共用；实例导入现在与 CLI 一样要求四个列表都存在。

## 1.5.0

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

## 1.4.0

### Minor Changes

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

## 1.3.0

### Minor Changes

- f370ec5: 认领码（ADR 0060 §3.3，zhinjs/zhin#1250 第 23 批）：

  - 在私聊中直接发送「认领 <码>」/「claim <码>」即可认领，不再需要适配器的命令前缀（带前缀的 `#认领 <码>` 仍然有效）。此前配了 `commandPrefix` 的账号上，按提示发送的消息没有匹配到命令，被当作普通聊天交给了 AI。
  - 认领开启期间（尚无全局 owner），含有当前认领码的消息（不论写法）在入站最早处由认领处理器接手：不交给 AI，不写入会话历史、trace、日志与诊断（日志与消息事件里只显示 `认领 ***`）；群聊里的码立即作废；被丢弃的带码消息（其他机器人贴出、会话未就绪）也作废码；含码的原生 `platform.receive` 事件不派发给原生 Handler。只有整条文本恰好代表一个码时才授予（`认领 <码>`、`认领:码`、`認領 码`、全角、码被空格或 `-` 拆开、末尾标点都算）；含码但还带了别的文字（`认领 码 谢谢`、码藏在长单词里）只作废码并提示，不授予，这样一条消息只比较一个候选，错误次数限制仍然有效。私聊里「认领 <一个词>」但码不对时回复错误并计次。不含当前码的消息（如群聊「claim it」）照常进 AI；已有 owner 后完全不拦截。
  - 会话记录（`conversation_events`、Agent 会话消息）与 trace 的写入端加了兜底：只把当前开启的认领码写成 `***`，没有开启的认领时不做替换。
  - `zhin status`、启动日志、「需要你处理」与自助提示的用法改为「在私聊中直接发送」。
  - 新增公开导出：`@zhin.js/kernel` 的 `matchChatOwnerClaimText()` / `containsChatOwnerClaimCode()` / `registerChatOwnerClaimCode()` / `redactChatOwnerClaimText()`；`@zhin.js/core/runtime` 的 `InboundSecretGuard`（`match` / `inspectNative`）/ `InboundSecretMatch`（`handle` / `discard`）与 `ImRuntimeOptions.inboundSecret`。

### Patch Changes

- 48dc650: 认领码入站保护加固（ADR 0060 §3.3，zhinjs/zhin#1250 第 24 批，#1289 复审建议）：

  - 自己账号发出的带码消息（`origin === 'self'`，自回声）被丢弃时也作废认领码，与会话未就绪、其他机器人、成员账号、去重失败几条丢弃分支一致。
  - 写入端兜底登记表改为挂在 `globalThis` 的 `Symbol.for('zhin.kernel.chat-owner-claim-codes')` 上：项目里装了两份 `@zhin.js/kernel` 时，一份登记的码另一份也能脱敏。
  - `redactChatOwnerClaimText()` 只替换命中的那一段：只有 NFKC 形式命中时（全角码）不再把整条文本换成 NFKC 形式，其它字符保持原样。
  - 码比较时忽略的字符扩为空白、`-`、格式字符 `\p{Cf}`（U+2061–2064、U+200E/200F、U+180E 等）与组合符号 `\p{M}`（U+034F、U+FE0F 等）；认领的精确比较使用同一口径（新增 `foldChatOwnerClaimText()`），码中间夹着可见标点（`ABCD.2345`）时两边都不认作该码，能授予的文本一定会被识别为含码。
  - 原生事件检查扩大到 `message.receive` 以外的所有 Endpoint 事件（`platform.receive` 及其它原生侧边事件、通知、请求附言、系统事件），含码则不记录、不派发。检查不再截断：读遍字符串、数字、字节缓冲（按 UTF-8）、数组、对象、Map 与 Set，超出预算（深度 32、5 万个值、400 万字符）、读取抛错或字节缓冲（含 `SharedArrayBuffer` 及其视图）无法解码时按含码处理（fail-closed），并按事件名限频记 warn（同一事件名 10 分钟至多一条，不带载荷内容）。被扣下的通知、请求、系统事件确实含码时还会作废码（新增 `InboundSecretGuard.discardNative`）：平台上其他人（如看入群附言的管理员）已经看到；`platform.receive` 只扣下不作废。每个字符串只折叠一次，仅非 ASCII 时做 NFKC（新增 `createChatOwnerClaimCodeScanner()`）。

- 7288cd1: #1250 第 26 批：`redactSecretText` 补充脱敏 JSON 字段（`"token":"…"`、`"api_key": "…"`）、YAML / 文本字段（`api_key: …`、`password: '…'`，纯数字值如 `max_tokens: 100` 不受影响）、URL 查询参数 `?key=…` / `&key=…`，以及 Telegram Bot API 路径 `/bot<id>:<token>/`。

## 1.2.0

### Minor Changes

- 816c3f3: #1250 第 18 批：入站消息结局与群聊插话（ADR 0061 P1/P2/P5、ADR 0062 §23）。

  - 每条入站消息在处理结束时恰好得到一个结局（`InboundOutcomeLedger`，`finally` 提交）：命令、中间件、处理器、交互态、准入、去重、近似指令、发送失败与 Agent 入口都上报候选，按优先级取主结局，其余记为 facets；抛错记为 `internal_error` 并带错误号（`err_` + 12 位十六进制，`createErrorId` 移入 `@zhin.js/logger`），原样重新抛出。结局不存消息正文，管理员补充 ≤ 200 字并按决策审计同一套规则脱敏（`redactDecisionPayload` 下移到 `@zhin.js/kernel`，Agent 原名再导出）。
  - 结局保存在进程内（2000 条 / 24 小时，静默结局每会话每分钟超过 30 条时聚合），附在消息诊断记录上（`RuntimeMessageDiagnostic.outcome`），并写一行实例日志 `op=inbound_outcome`。
  - 没被 @、不是指令、本群又没开插话的群消息记 `not_addressed`（`unaddressed-message-no-record`）；旁听判定不插话记 `ambient_silent`；控制面 / 禁言记 `filtered_by_policy`。
  - 群插话纳入功能开关：`ai.trigger.ambient.conversations` 是全局默认值，适配器 / 账号 / 会话层开关存进 `feature_overrides`；群管理员可在群里发「功能 关闭 / 开启 / 重置 插话」（`ambient-allowlist-only`）。
  - 交互态：提问可声明 `answeredBy: 'target' | 'anyone'`（默认 `target`）；回答无效时提示最多重发一次。提醒插件的确认步骤只接受「确认」/「取消」，期间的闲聊不再让整段确认提示反复出现（`reminder-confirm-captures-chat`）。
  - group-suite：`mypoints` 增加中文别名「积分」「我的积分」，`rank` 增加「排行」「积分排行」（`group-suite-zh-alias-partial`）。

## 1.1.7

### Patch Changes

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

- Updated dependencies [e1fda87]
  - @zhin.js/schedule@1.1.5

## 1.1.6

### Patch Changes

- Updated dependencies [bc6ccb1]
  - @zhin.js/schedule@1.1.4

## 1.1.5

### Patch Changes

- 070bb6b: Skip the assistant-profile heartbeat while HEARTBEAT.md is missing or has no task, the way the kernel scheduler's own heartbeat already did. The default heartbeat prompt only reads that file, so each idle run was a wasted model turn (about 40k prompt tokens every 30 minutes). Heartbeats with a custom prompt still run.

## 1.1.4

### Patch Changes

- 75e26a6: Raise the supported Node.js range to `>=22.19.0` (was `^20.19.0 || >=22.12.0`). `@zhin.js/ai` depends on undici 8, whose `engines` require Node >=22.19.0; on Node 20 it crashes at import (`webidl.util.markAsUncloneable is not a function`). CI already tests only Node 22 / 24 / 26. `zhin doctor`, `zhin new`, `zhin migrate` and `create-zhin-app` now check for and write the same range.
- fdc2148: Unblock external plugin authors.

  - Published manifests no longer expose the source-only `development` export condition (it pointed at `./src/*.ts`, which is not in the tarball, so Vitest 4 and other tools that enable `development` failed to import Zhin packages). Each package now carries `publishConfig.exports` without that condition; `pnpm publish` swaps it in when packing, and the monorepo keeps source-level development.
  - `zhin new` no longer crashes without arguments (uses inquirer `select` instead of the removed `list` prompt; same fix for `zhin onboard` and `zhin pub`). The generated package.json uses `^x.y.z` ranges derived from installed versions instead of `latest`, declares capability packages as optional peers (plus devDependencies for local tests) instead of dependencies, sets `zhin.entry` to `./plugin.js` and builds sibling JavaScript on `prepack`, fixes the adapter template test, and adds `--package-name`. `--skip-install` now also skips the project-root install.

- Updated dependencies [75e26a6]
- Updated dependencies [fdc2148]
  - @zhin.js/schedule@1.1.3
  - @zhin.js/logger@1.1.2

## 1.1.3

### Patch Changes

- 2dfe5fa: 修复 ScheduleEngine every/at 任务回调异常未被捕获、超长延时被 Node 截断立即触发、at 回调内同 id 重注册被误删；修复微信公众号 access_token 并发刷新互相顶掉、expires_in 缺失时永不过期。
- 2dfe5fa: ScheduleEngine 的 pause/resume 现在同样作用于 every/at 任务（暂停期间不触发、恢复后按原周期继续、不补发）；飞书长连接重复 connect() 时清理旧的健康检查定时器。

## 1.1.2

### Patch Changes

- Updated dependencies [b9b3953]
  - @zhin.js/schedule@1.1.2

## 1.1.1

### Patch Changes

- b853dba: Remove process-global ScheduleEngine and Scheduler getters and setters. Each assistant ScheduleJobEngine now owns and disposes an isolated scheduler, preventing cross-runtime job collisions and stale timers.
- 203ad34: Remove process-global expression and proxy caches from Kernel evaluation. Every evaluation now compiles independently and owns its proxy identity map for the lifetime of one sandbox, so unrelated runtimes cannot share hidden evaluator state.
- e6c5113: Remove the unused Kernel PluginBase, mutable Feature registry, string-based dependency injection, and prototype extension registry. Plugin lifecycle now belongs solely to the generation-owned Plugin Runtime, while capability discovery and projection belong to Feature Kit.
- Updated dependencies [9110ab8]
- Updated dependencies [9a32872]
- Updated dependencies [0b95351]
  - @zhin.js/logger@1.1.1
  - @zhin.js/schedule@1.1.1

## 1.1.0

### Minor Changes

- 1fc6270: Reset all 88 published official packages onto the owner-governed 1.1.x stable line. Packages whose historical 1.1.0 version is still available publish as 1.1.0; packages where npm permanently reserves that version use the next available 1.1.x patch. Historical higher version lines remain installable but are superseded, and routine releases after this reset are patch-only.

### Patch Changes

- Updated dependencies [1fc6270]
  - @zhin.js/logger@1.1.0
  - @zhin.js/schedule@1.1.0
  - @zhin.js/schema@1.1.0

## 1.0.8

### Patch Changes

- Updated dependencies [09b14d6]
  - @zhin.js/logger@1.0.77

## 1.0.7

### Patch Changes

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

## 1.0.6

### Patch Changes

- f8c7a54: fix: im
- Updated dependencies [f8c7a54]
  - @zhin.js/logger@1.0.76
  - @zhin.js/schedule@0.0.5
  - @zhin.js/schema@1.0.73

## 1.0.5

### Patch Changes

- Updated dependencies [5691aba]
  - @zhin.js/schema@1.0.72
  - @zhin.js/schedule@0.0.4

## 1.0.4

### Patch Changes

- Updated dependencies [cc5c94d]
  - @zhin.js/schedule@0.0.3
  - @zhin.js/logger@1.0.75

## 1.0.3

### Patch Changes

- 872c583: Slack 适配器 Phase 1/2：mrkdwn 出站、长消息切分、斜杠/按钮 ephemeral 反馈、入站 mrkdwn→Markdown、editMessage 对齐 core。

  Logger 表格日志与 string-width 列宽；Agent AI Handler 框线表格与 introspection/MCP 导出；Core side-event 归一化；Schedule 时区规划；多适配器 side-event 与 API surface 更新。

- 872c583: fix: 代码格式优化
- Updated dependencies [872c583]
- Updated dependencies [872c583]
  - @zhin.js/logger@1.0.74
  - @zhin.js/schedule@0.0.2

## 1.0.2

### Patch Changes

- 5b08052: fix: 架构优化
- 5cc9c03: fix: ai 优化
- Updated dependencies [5cc9c03]
  - @zhin.js/logger@1.0.73
  - @zhin.js/schedule@0.0.1
  - @zhin.js/schema@1.0.71

## 1.0.1

### Patch Changes

- Updated dependencies [c4575c9]
  - @zhin.js/logger@1.0.72

## 1.0.0

### Patch Changes

- chore: align stable version line to 1.0.x (no API change from 0.1.1)

## 0.1.1

### Patch Changes

- 2ef4896: fix: 更新概念 Bot=>Endpoint,已适配后续更多的业务场景;统一角色权限
- Updated dependencies [d8def69]
- Updated dependencies [2ef4896]
  - @zhin.js/logger@0.1.71

## 0.1.0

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

## 0.0.50

### Patch Changes

- d8547d2: fix: ai 串行改并行

## 0.0.49

### Patch Changes

- 3735e96: fix: 智能家居控制

## 0.0.48

### Patch Changes

- c8f8207: fix: 修复内存泄露问题
- Updated dependencies [c8f8207]
  - @zhin.js/logger@0.1.70
  - @zhin.js/schema@1.0.70

## 0.0.47

### Patch Changes

- c78d2cd: fix: cli 更新,文档更新

## 0.0.46

### Patch Changes

- Updated dependencies [90d9efd]
  - @zhin.js/logger@0.1.69
  - @zhin.js/schema@1.0.69

## 0.0.45

### Patch Changes

- 7e14f8d: fix: 统一发个版,优化一些列安全问题
- Updated dependencies [7e14f8d]
  - @zhin.js/logger@0.1.68
  - @zhin.js/schema@1.0.68

## 0.0.44

### Patch Changes

- @zhin.js/logger@0.1.67
- @zhin.js/schema@1.0.67

## 0.0.43

### Patch Changes

- 0db9fed: fix: deno deploy
- f19d2e0: fix: remove multiple runtime support
- Updated dependencies [f19d2e0]
  - @zhin.js/logger@0.1.66
  - @zhin.js/schema@1.0.66

## 0.0.42

### Patch Changes

- 775427e: fix: edge 支持
- Updated dependencies [775427e]
  - @zhin.js/logger@0.1.65
  - @zhin.js/schema@1.0.65

## 0.0.41

### Patch Changes

- 32049f5: fix: init publish
- Updated dependencies [32049f5]
  - @zhin.js/logger@0.1.64
  - @zhin.js/schema@1.0.64

## 0.0.40

### Patch Changes

- @zhin.js/logger@0.1.63
- @zhin.js/schema@1.0.63

## 0.0.39

### Patch Changes

- @zhin.js/logger@0.1.62
- @zhin.js/schema@1.0.62

## 0.0.38

### Patch Changes

- @zhin.js/logger@0.1.61
- @zhin.js/schema@1.0.61

## 0.0.37

### Patch Changes

- @zhin.js/logger@0.1.60
- @zhin.js/schema@1.0.60

## 0.0.36

### Patch Changes

- @zhin.js/logger@0.1.59
- @zhin.js/schema@1.0.59

## 0.0.35

### Patch Changes

- @zhin.js/logger@0.1.58
- @zhin.js/schema@1.0.58

## 0.0.34

### Patch Changes

- @zhin.js/logger@0.1.57
- @zhin.js/schema@1.0.57

## 0.0.33

### Patch Changes

- c9dec38: fix: ai 架构优化,文档更新
  - @zhin.js/logger@0.1.56
  - @zhin.js/schema@1.0.56

## 0.0.32

### Patch Changes

- @zhin.js/logger@0.1.55
- @zhin.js/schema@1.0.55

## 0.0.31

### Patch Changes

- e28fd7c: fix: 重新发版
- Updated dependencies [e28fd7c]
  - @zhin.js/logger@0.1.54
  - @zhin.js/schema@1.0.54

## 0.0.30

### Patch Changes

- 4304825: fix: 重新发版
- Updated dependencies [4304825]
  - @zhin.js/logger@0.1.53
  - @zhin.js/schema@1.0.53

## 0.0.29

### Patch Changes

- @zhin.js/logger@0.1.52
- @zhin.js/schema@1.0.52

## 0.0.28

### Patch Changes

- @zhin.js/logger@0.1.51
- @zhin.js/schema@1.0.51

## 0.0.27

### Patch Changes

- @zhin.js/logger@0.1.50
- @zhin.js/schema@1.0.50

## 0.0.26

### Patch Changes

- @zhin.js/logger@0.1.49
- @zhin.js/schema@1.0.49

## 0.0.25

### Patch Changes

- 9577eba: fix: tool 收集 bug,升级 ts 到 6.0.2
- Updated dependencies [9577eba]
  - @zhin.js/logger@0.1.48
  - @zhin.js/schema@1.0.48

## 0.0.24

### Patch Changes

- @zhin.js/logger@0.1.47
- @zhin.js/schema@1.0.47

## 0.0.23

### Patch Changes

- @zhin.js/logger@0.1.46
- @zhin.js/schema@1.0.46

## 0.0.22

### Patch Changes

- @zhin.js/logger@0.1.45
- @zhin.js/schema@1.0.45

## 0.0.21

### Patch Changes

- 5073d4c: chore: chore: update TypeScript version to ^5.9.3 across all plugins and packages
  feat: enhance ai-text-as-image output registration with off handler for cleanup
  fix: remove unnecessary logging in ensureBuiltinFontsCached function
  refactor: simplify action handlers in html-renderer tools
  chore: add README files for queue-sandbox-poc and event-delivery packages
  chore: adjust pnpm workspace configuration to exclude games directory
  chore: update tsconfig to include plugins directory for TypeScript compilation
- Updated dependencies [5073d4c]
  - @zhin.js/logger@0.1.44
  - @zhin.js/schema@1.0.44

## 0.0.20

### Patch Changes

- c212bf7: fix: 适配器优化
- Updated dependencies [c212bf7]
  - @zhin.js/logger@0.1.43
  - @zhin.js/schema@1.0.43

## 0.0.19

### Patch Changes

- @zhin.js/logger@0.1.42
- @zhin.js/schema@1.0.42

## 0.0.18

### Patch Changes

- @zhin.js/logger@0.1.41
- @zhin.js/schema@1.0.41

## 0.0.17

### Patch Changes

- @zhin.js/logger@0.1.40
- @zhin.js/schema@1.0.40

## 0.0.16

### Patch Changes

- @zhin.js/logger@0.1.39
- @zhin.js/schema@1.0.39

## 0.0.15

### Patch Changes

- 16c8f92: fix: 统一发一次版
- Updated dependencies [16c8f92]
  - @zhin.js/logger@0.1.38
  - @zhin.js/schema@1.0.38

## 0.0.14

### Patch Changes

- @zhin.js/logger@0.1.37
- @zhin.js/schema@1.0.37

## 0.0.13

### Patch Changes

- @zhin.js/logger@0.1.36
- @zhin.js/schema@1.0.36

## 0.0.12

### Patch Changes

- @zhin.js/logger@0.1.35
- @zhin.js/schema@1.0.35

## 0.0.11

### Patch Changes

- @zhin.js/logger@0.1.34
- @zhin.js/schema@1.0.34

## 0.0.10

### Patch Changes

- b00b6c9: fix: 代码逃逸拦截增强
  - @zhin.js/logger@0.1.33
  - @zhin.js/schema@1.0.33

## 0.0.9

### Patch Changes

- 7d09e5e: fix: 代码安全漏洞修复
  - @zhin.js/logger@0.1.32
  - @zhin.js/schema@1.0.32

## 0.0.8

### Patch Changes

- @zhin.js/logger@0.1.31
- @zhin.js/schema@1.0.31

## 0.0.7

### Patch Changes

- @zhin.js/logger@0.1.30
- @zhin.js/schema@1.0.30

## 0.0.6

### Patch Changes

- @zhin.js/logger@0.1.29
- @zhin.js/schema@1.0.29

## 0.0.5

### Patch Changes

- @zhin.js/logger@0.1.28
- @zhin.js/schema@1.0.28

## 0.0.4

### Patch Changes

- @zhin.js/logger@0.1.27
- @zhin.js/schema@1.0.27

## 0.0.3

### Patch Changes

- @zhin.js/logger@0.1.26
- @zhin.js/schema@1.0.26

## 0.0.2

### Patch Changes

- @zhin.js/logger@0.1.25
- @zhin.js/schema@1.0.25

## 0.0.1

### Patch Changes

- @zhin.js/logger@0.1.24
- @zhin.js/schema@1.0.24
