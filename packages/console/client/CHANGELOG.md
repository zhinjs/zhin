# @zhin.js/client

## 1.5.28

### Patch Changes

- Updated dependencies [01f939e]
  - @zhin.js/console@3.2.6

## 1.5.27

### Patch Changes

- 51748b5: Console 请求失败时，错误的 `details.httpStatus` 带上 HTTP 状态码（例如 403 没有权限、502 网关错误），页面不用再按错误文字猜原因。`code` 仍是 `SERVER_ERROR` / `MESSAGE_ERROR`；没有收到回复（超时、断网）时没有这个字段。
- db2fecd: 修复 `WorkroomRunsPage`（以及 `TraceArchivePage` 的「多 Agent 协作图谱」视图）有协作记录时整页崩溃：页面现在能显示 Host 实际返回的协作摘要、事件和共享黑板。

## 1.5.26

### Patch Changes

- e76fd8d: 添加或编辑账号失败时，原因直接显示在弹窗里，不再被弹窗挡住；需要刷新账号清单时，弹窗里可以直接点「刷新」，已填内容保留。账号 ID 重复时提示「账号 ID 已存在，请核对账号清单或换一个 ID」，不再误报为账号清单已变化。
- 0b44f9b: 修复适配器页面批量导入账号和配置差异提醒：

  - 从 `zhin.config.yml` 一次导入多个账号时，不再从第二个账号起报「账号清单已变化」或「运行代次已变化」。中途失败时，页面会写明哪些账号已经导入、在哪个账号失败；批量导入期间页面不会自动刷新。
  - Discord、KOOK、OneBot 12：账号从配置文件里删掉后，现在会计入差异提醒。
  - Email、LINE、Slack 的指引卡片不再把在控制台添加的账号算成差异。
  - Telegram：唯一的差异是账号从配置文件里删掉时，指引卡片不再说「保持一致」；还没有任何已保存账号、配置文件里却有账号时，页面会提示并提供导入按钮。

- 5e2355a: 中文界面的适配器账号面板不再显示英文：账号 ID 提示和格式错误、侧栏动作名称和说明、字段快捷选项、动作表单字段名和选项都显示适配器给的中文原文，英文界面仍用英文译文。日文、韩文等界面在适配器没有提供对应译文时，也由英文改为显示中文原文，与面板其他文字一致。
- Updated dependencies [8a26aba]
  - @zhin.js/ui@1.3.6

## 1.5.25

### Patch Changes

- Updated dependencies [266f756]
  - @zhin.js/console@3.2.5

## 1.5.24

### Patch Changes

- feccc90: fix(console): 回调地址用机器人自己的地址，不再用 Console 网站的域名；NapCat、OneBot、Milky、Satori 账号页状态自动刷新，反向连接写明正在等对方连过来，常见连接错误改成中文
- 02deb8d: 统计卡放不下的数值换行显示，不再被截成「12/26 …」；分段筛选的文字不再折成两行；表格的展开按钮改用图标；单选按钮的已选项更明显。
- Updated dependencies [f3d8023]
- Updated dependencies [02deb8d]
  - @zhin.js/console@3.2.4
  - @zhin.js/ui@1.3.5

## 1.5.23

### Patch Changes

- @zhin.js/console@3.2.3

## 1.5.22

### Patch Changes

- @zhin.js/console@3.2.2

## 1.5.21

### Patch Changes

- @zhin.js/console@3.2.1

## 1.5.20

### Patch Changes

- e788819: Plugin pages in the Console match the shell more closely. Sortable table headers line up with their cells and use the same text as other headers; a selected rail item uses the Console's one selected state; the submit button of an action dialog is solid (dangerous actions keep the red outline button), and on phones the dialog no longer leaves a gap on the right. The sandbox conversation page keeps a gap to the sidebar and top bar and uses the page panel radius. It now also follows the Console's own primary and selected colours (the send button keeps readable contrast in dark mode), and its message box shows a single focus frame instead of two.
- Updated dependencies [e788819]
  - @zhin.js/ui@1.3.4

## 1.5.19

### Patch Changes

- Updated dependencies [b9c4e0c]
- Updated dependencies [3fb6992]
  - @zhin.js/console@3.2.0

## 1.5.18

### Patch Changes

- 02669c6: Keep `createMessages` (`zhin.js/i18n`) and `useLocale` / `detectLocale` / `translate` (`@zhin.js/client`) as deprecated compatibility APIs so third-party plugins written against them keep working after the ADR 0071 i18n migration; docs now teach `createTranslator` / `useTranslations`.

## 1.5.17

### Patch Changes

- e549854: `@zhin.js/console-protocol`, `@zhin.js/console-contract` and `@zhin.js/contract` are merged into `@zhin.js/console` (3.1.0; the name's 3.0.x releases were an early Console service plugin): the wire contract is the main entry, the plugin Page / Layout contract is `@zhin.js/console/plugin`, and the browser entry registration types are `@zhin.js/console/entries` (the `SIDE_EVENT_*`, `INBOX_RPC` and `ENDPOINT_RPC` re-exports are gone; import them from `@zhin.js/console`). `@zhin.js/console-ui` is published as `@zhin.js/ui` with the same API and subpaths; change plugin `peerDependencies` too. The remote Console updates separately from projects: the UI library registers itself under both `@zhin.js/ui` and the old `@zhin.js/console-ui` shared-module id, and newly built plugin pages fall back to the old id on a Console that has not updated yet. Plugin page sources must import `@zhin.js/ui` and `@zhin.js/console/plugin` to build with this `@zhin.js/pagemanager`. `zhin doctor` and `zhin migrate` list the four old packages and point at each import to rewrite.
- 2d968b3: `@zhin.js/host-http` is published as `@zhin.js/http`, and `@zhin.js/host-http-contract` is merged into it as the `@zhin.js/http/contract` subpath. The API is unchanged: replace `@zhin.js/host-http` with `@zhin.js/http` (the `/node` and `/bridge` subpaths stay) and `@zhin.js/host-http-contract` with `@zhin.js/http/contract`, then drop the old dependencies. `@zhin.js/http/contract` still imports nothing outside itself, so protocol hosts and adapter webhooks can use it without loading the HTTP Host. `zhin doctor` and `zhin migrate` list both old packages and point at each import and `declare module` to rewrite.
- 9d62ed9: Implement zero-dependency isomorphic `next-intl`-style multi-language i18n across Node and Browser (ADR 0071):

  - Open BCP-47 `Locale` (`BuiltInLocale | (string & {})`) with deterministic fallback chains (`zh-HK → zh-TW → zh-CN → en`, `ja-JP → ja → zh-CN → en`, etc.)
  - Nested JSON namespaces, lightweight single-pass ICU `{var}` / `plural` / `select` formatting, and native `Intl` formatters (`createTranslator`, `createFormatter`, `formatMessage`)
  - React `IntlProvider`, `useTranslations` (static + lazy per-locale loaders), `useCurrentLocale`, and `useFormatter` in `@zhin.js/client`
  - Full zero-legacy migration of all server `createMessages` and browser `useLocale` call sites across the entire monorepo and removal of both legacy APIs

- eb31ec9: Declarative plugin pages can manage their records, not only list, create and delete them. A row action with `fields` opens an edit dialog prefilled from the row and sends `{ id, ...values }`; `hidden` leaves a row action out for some rows (pause / resume). A section takes `emptyDescription`, `emptyAction` (a page action offered in the empty state) and `totalKey` (says when the list is cut short). The `{ $cron: path }` value expression reads a cron expression in plain words (「每 5 分钟」), and `describeCron` is exported. With more than two header actions, only primary ones stay buttons and the rest go to a 「更多」 menu; `overflow` overrides.
- e0b49db: RSS Console page: subscription health (fetch / delivery failures), latest article, edit (rename / move conversation), check one feed now, read-only list of administrator subscriptions. Adding a subscription from the Console now reads the feed first, keeps old posts from flooding the chat and respects the per-conversation limit. Declarative pages gain badge `labels`, line-broken expanded rows, a "Save" submit button on row edit dialogs and a non-wrapping actions column.
- Updated dependencies [e549854]
- Updated dependencies [43ce5b6]
- Updated dependencies [4871da2]
- Updated dependencies [9d62ed9]
- Updated dependencies [eb31ec9]
- Updated dependencies [e0b49db]
- Updated dependencies [765a673]
  - @zhin.js/console@3.1.0
  - @zhin.js/ui@1.3.3

## 1.5.16

### Patch Changes

- Updated dependencies [075ecc7]
- Updated dependencies [b528523]
  - @zhin.js/console-protocol@1.10.11
  - @zhin.js/console-ui@1.3.2
  - @zhin.js/contract@1.1.45

## 1.5.15

### Patch Changes

- Updated dependencies [59c53a2]
  - @zhin.js/console-protocol@1.10.10
  - @zhin.js/contract@1.1.44

## 1.5.14

### Patch Changes

- Updated dependencies [5e5da1e]
  - @zhin.js/console-protocol@1.10.9
  - @zhin.js/contract@1.1.43

## 1.5.13

### Patch Changes

- 085f9c1: Replace Tailwind v3.4 `size-*` and `ring-2` classes in `AdapterWorkbenchShell` / `AdapterAccountCard` / `AdapterEmptyGuide` with standard `h-* w-*` utilities and explicit inline dimensions, status dot positioning/styling, and soft selected-card elevation, and add explicit inline layout/positioning styles to `SecretInput` so avatars, status dots, icons, and reveal toggles never overflow or misposition when host Tailwind CSS omits utility classes.
- dbeb74d: Console 安装插件时实例直接重启、看不到原因：

  - `@zhin.js/adapter-ipad-wechat`：`plugin.ts` 不再重复声明 `metadata.displayName`（package.json 已声明），此前运行时拒绝加载，实例启动即退出、安装回滚。新增全仓检查，官方插件不能在清单和代码里同时声明 displayName / displayNameI18n / icon。
  - `@zhin.js/gateway`：实例启动失败时，依赖事务的 `error` 带上实例自己打印的致命错误（`zhin: …` 行），不再只有「Instance exited unexpectedly (code 1)」。
  - `@zhin.js/client`：依赖事务进行中（`gateway.packages.progress` start → result）以及调用方 `holdReload()` 期间，`hmr:reload` / `system:restarting` 推迟到释放后再刷新页面，事务回执和失败原因不再被整页刷新清掉。

- Updated dependencies [9871d4f]
- Updated dependencies [175b82e]
  - @zhin.js/console-protocol@1.10.8
  - @zhin.js/contract@1.1.42

## 1.5.12

### Patch Changes

- 1333036: Add reusable revealable `SecretInput` component in `@zhin.js/client` and adopt it across adapter account forms so users can inspect pasted tokens, secrets, and `${ENV_VAR}` references while keeping masked placeholders disabled; polish ICQQ `AccountFormDialog` protocol version presets (`Chip`) and QSign hint copy.
- 9dafeea: Default `AdapterWorkbenchShell` to compact embedded mode (`embedded = true`) without duplicate `<h1>`, platform icon, or refresh button when hosted inside Console's scope layout, and add automatic `?edit=<id>` deep-link handling with URL cleanup.

## 1.5.11

### Patch Changes

- 90f95fc: Fix GitHub endpoint `transportState` reporting so `endpoint.list` accurately reflects `online` when running, introduce unified minimal `AdapterWorkbenchShell` / `AdapterAccountCard` / `AdapterEmptyGuide` primitives in `@zhin.js/client`, and migrate the Top 5 adapters (`github`, `slack`, `icqq`, `qq`, `weixin-ilink`) and generic `AdapterConsolePage` onto the unified workbench shell.
- 5c4911e: Fix ICQQ QQNT quote ID resolution and three adapter/console audit gaps:

  - **ICQQ QQNT quote ID**: `resolveQuoteIdFromIcqqSource()` now generates the standard 28-char base64 group `message_id` (and standard DM `message_id`) from `group_id`/`user_id`/`seq`/`rand`/`time`, falls back to `seq`/`seq:rand` when fields are incomplete, and only uses 64-bit `msg_id` as a last resort so `getMsg()`/`deleteMsg()`/`getChatHistory(seq)` and inbound `message.id` matching work reliably under QQNT.
  - **Console voice playback**: `resolveMediaSrc()` in `@zhin.js/client` strips optional MIME parameters (such as `;codecs=opus` produced by browser `MediaRecorder`) before checking `SAFE_DATA_MIME`, while continuing to reject unsafe MIME types such as `image/svg+xml`.
  - **Non-WS adapter `transportState`**: Expose live `transportState` on Discord Interactions, Satori (WS & Webhook), WeChat MP, WeCom, LINE, Milky Webhook, OneBot 12 Webhook, and KOOK Webhook endpoints so they report online status accurately and participate in profile/avatar warming.
  - **Endpoint `contacts` counts**: Extend `ConsoleEndpointSummary.contacts` with `channels?: number` and add a non-blocking, 60s TTL-cached `warmContacts()` warmup on `EndpointRuntime` (triggered alongside `warmProfiles()`) so `endpoint.list` and `endpoint.info` include friend/group/channel counts without blocking on network I/O.

- Updated dependencies [ff77021]
- Updated dependencies [5c4911e]
  - @zhin.js/console-protocol@1.10.7
  - @zhin.js/contract@1.1.41

## 1.5.10

### Patch Changes

- e0540e5: Fix adapter framework onboarding blockers:
  - Expand `${ENV_VAR}` references into `secretRefs` on Console mutations (`add`, `replace`, `update`, `patchConfiguration`) and validate against resolved environment values.
  - Resolve `${ENV_VAR}` references before `validateConfiguration` in `Adapter.importConfigured()`, reporting missing environment variables clearly.
  - Only mask secret fields in Console views (keeping non-secret `env` fields such as `corpId` readable) and reuse unchanged saved secrets on `endpoint-replace`.
  - Improve `AdapterConsolePage` error handling (surface backend error messages, stop locking out buttons on ordinary mutation errors) and edit/add UX.

## 1.5.9

### Patch Changes

- Updated dependencies [ce9129f]
  - @zhin.js/console-protocol@1.10.6
  - @zhin.js/contract@1.1.40

## 1.5.8

### Patch Changes

- 9042cfe: `db:info` adds an optional `name`: the SQLite file's base name or the configured database name (never a path, host or credential), so the Console database page can title itself 「bot.db（SQLite）」 (console#64 `database-subtitle-copy`).
- Updated dependencies [763c74c]
- Updated dependencies [7c0c5d4]
- Updated dependencies [8f962db]
  - @zhin.js/console-protocol@1.10.5
  - @zhin.js/contract@1.1.39

## 1.5.7

### Patch Changes

- 473640f: Fix 6 console and plugin workbench page bugs:

  - Wrap `plugin.<id>.*` RPC payloads in `{ data }` via `pluginRpc` in `ipad-wechat` workbench so all account mutations succeed.
  - Add `referrerPolicy="no-referrer"` to external `<img>` tags in `AdapterConsolePage` (with `onError` monogram fallback) and Sandbox media/card segments.
  - Eliminate double-polling across `icqq`, `process-monitor`, `calendar`, `lottery`, and `content-moderation` workbenches.
  - Guard read-only/permission banners with `hasLoaded && !loadError` across 8 adapter workbenches so initial load and RPC errors do not display misleading permission banners.
  - Route Sandbox HTTP requests through `@zhin.js/client`'s `apiFetch`/`resolveApiUrl` and preserve reverse-proxy base path prefixes in `buildSandboxWebSocketUrl`.
  - Guard async fetches with monotonic sequence counters and unmount invalidation in `WorkroomRunsPage`, `TraceArchivePage`, `DiscordWorkbench`, `QqWorkbench`, and `icqq` workbench.

- Updated dependencies [6bc62fe]
  - @zhin.js/console-protocol@1.10.4
  - @zhin.js/contract@1.1.38

## 1.5.6

### Patch Changes

- Updated dependencies [92fccbb]
  - @zhin.js/console-protocol@1.10.3
  - @zhin.js/contract@1.1.37

## 1.5.5

### Patch Changes

- Updated dependencies [87f24fc]
- Updated dependencies [37d9fdc]
  - @zhin.js/console-ui@1.3.1

## 1.5.4

### Patch Changes

- 69ce81c: Upgrade `<DeclarativePageView>` with dialog-triggered form actions, inline image/QR preview & download, unified 14px hairline card tokens, and single-shell embedding; upgrade 6 lightweight tool plugins (`reminder`, `rss`, `group-suite`, `qrcode`, `short-url`, `game-hub`), rewrite 4 heavy plugins (`process-monitor`, `lottery`, `content-moderation`, `calendar`) as dedicated TSX workbenches, and deliver native custom Bot management & login workbenches for `icqq` and `github`.

## 1.5.3

### Patch Changes

- 6fdf09d: - 统一调度能力与 CLI 收口：整合 `schedule` 调度体系，新增确定性模板/工具定时任务执行、安全 `${...}` 模板表达式求值与系统运行属性暴露，精简 CLI 重复子命令。
  - 极简插件与命令开发语法糖：支持省略 `definePlugin` 的单文件顶层声明与 `command`/`component`/`handler`/`middleware`/`schedule`/`tool` 极简写法，补全完整类型推导，同步适配 `@zhin.js/testing`。
  - 修复群聊交互超时残留问题：超时或结算后的数字文本交互立即清理并重置编号，避免无关群消息反复触发「交互已过期」。
  - 全面升级 `/chat` 沙盒与内置插件 Console 页面：提供 `/chat` 路由与 WS 别名、行内所见即所得 Markdown 编辑器与前缀指令面板、三标签吸顶调试抽屉、诊断深链、账号卡片快捷会话入口与 Fresh Airy Cyan-Teal 视觉体系。
- Updated dependencies [6fdf09d]
  - @zhin.js/console-protocol@1.10.2
  - @zhin.js/contract@1.1.36

## 1.5.2

### Patch Changes

- Updated dependencies [824d264]
- Updated dependencies [b499d3c]
- Updated dependencies [c5c1254]
  - @zhin.js/console-protocol@1.10.1
  - @zhin.js/console-ui@1.3.0
  - @zhin.js/contract@1.1.35

## 1.5.1

### Patch Changes

- Updated dependencies [8fb5872]
- Updated dependencies [99947de]
  - @zhin.js/console-protocol@1.10.0
  - @zhin.js/contract@1.1.34

## 1.5.0

### Minor Changes

- 49f9042: 统一显示语言类型、语言解析与列表分隔（zhinjs/zhin#1250 第 77 批）。

  - 新增：`@zhin.js/plugin-runtime` 导出 `formatList(locale, items, { separator? })`（`list` 默认 `、` / `, `，`comma` 为 `，` / `, `，`semicolon` 为 `；` / `; `；只拼接，英文不加 `and`），经 `zhin.js` 主入口与 `zhin.js/i18n` 再导出；`queryLocale()` 严格解析 `?locale=`；`projectLocale()` 从 `@zhin.js/core/runtime` 移入（core 不再导出）。
  - 命令的语言回退改走与消息相同的项目语言（先取 generation 投影的项目语言，再取根配置 `locale`）；之前命令只读根配置。消息自带的语言不合法时回退项目语言，而不是固定的 `zh-CN`。
  - Console 接口：`/conversations/workspaces/commands`、`/conversations/outcomes`、`/entries`、`/console/api/pages`、Console 首页与插件市场搜索的 `?locale=` 之前把非法值当作中文（或忽略），现在与任务、权限说明接口一样严格：不支持或重复的值返回 400（`invalid_locale`）。缺省行为不变。400 响应由 `@zhin.js/host-http` 新增导出的 `invalidLocaleResponse()` 统一给出（实例路由与插件市场共用，错误文案中英文一致：`locale 只能是 zh-CN 或 en（locale must be zh-CN or en）`；插件市场之前只有英文）。页面标题按 `titleI18n[locale]` 精确取值：`titleI18n` 的键只能是 `zh-CN` / `en`，不再按 `zh` / `en-US` 等前缀或其他键猜测。
  - 删除别名类型（不留兼容）：`@zhin.js/client` 的 `PluginUiLocale`（改为再导出 `@zhin.js/console-protocol` 新增的 `ConsoleLocale`），`@zhin.js/console-contract` 的 `PageKeywordLocale` 与 `DeclarativeUiLocale`（合并为本包零依赖的 `ConsoleLocale`），`@zhin.js/page` 对这两个类型的再导出；内部别名 `PlatformGuidanceLocale`、`CreateLocale`、`SandboxLocale`、`AdapterConsoleLocale` 一并删除。其余内联的 `'zh-CN' | 'en'` 改用 `Locale` / `ConsoleLocale`。
  - 语言判定改用 `resolveLocale()`：Agent 未执行工具提示与协作补充文案不再按 `en` 前缀猜测（`en-US` 之类的值回退中文；实际传入的都是已解析的语言）；系统提示的平台说明在缺少语言时改为中文（之前英文）；重启回执、消息结局文案、create-zhin、ICQQ 辅助脚本、成语接龙动作词同样改用统一解析。成语接龙的开局动作词（`chainStartAction`）之前把任何不以 `zh` 开头的值（如 `en-US`、`fr`）当作英文、给出 `pinyin` / `char`；现在只有 `en` 给出英文，其余不支持的值与缺省一样回退中文的「同音」/「同字」（`zh-CN` 与 `en` 不变）。B 站与掘金 Console RPC 删除各自的 `localeOf`。
  - 列表分隔统一用 `formatList`，输出不变：命令建议、回复兜底的工具列表、工具审批卡、群规豁免、账号命令字段、Console 提醒、地震订阅地区与数据源告警、游戏大厅、轮盘、文字冒险、猜词选项、内容审核动作、网络工具与 RSS 任务详情。`@zhin.js/command` 与 Agent 文案表中的分隔符条目（`suggestionSeparator`、`toolSeparator`、`listSeparator`、`detailSeparator`、猜词 `separator`）删除。

  `@zhin.js/console-ui`：仅补充 `ConsoleUiLocale` 与 `resolveConsoleUiLocale` 的说明注释（本地声明的理由、为何对浏览器语言标签保持宽松），行为不变。

### Patch Changes

- Updated dependencies [49f9042]
- Updated dependencies [a05eb73]
- Updated dependencies [58ce469]
  - @zhin.js/console-protocol@1.9.0
  - @zhin.js/console-ui@1.2.1
  - @zhin.js/contract@1.1.33

## 1.4.2

### Patch Changes

- Updated dependencies [19eeb90]
  - @zhin.js/console-protocol@1.8.0
  - @zhin.js/contract@1.1.32

## 1.4.1

### Patch Changes

- 4c8f617: 内嵌的 `AdapterConsolePage` 在宿主接管账号（`hostAccounts`）时，不再渲染空的页面导航和空的账号区块。原来这两个空元素各占一个区块间距，Console 的「管理连接」区块因此多出约 48px 空白。
- Updated dependencies [c7f6285]
  - @zhin.js/console-protocol@1.7.0
  - @zhin.js/contract@1.1.31

## 1.4.0

### Minor Changes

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

- 661cc7c: ADR 0064 P1：Sandbox 全能力渲染与回归守卫（含 P1b 非段能力）。

  - `@zhin.js/core`：新增出站段目录 `OUTBOUND_SEGMENT_CATALOG`（类型名、所属 `messaging.segments.*` 能力、最小合法示例、归一后的类型），canonical 校验的 Core 扩展类型与 IM 投递过滤 `segmentsForImDelivery` 改为从目录派生，三处名单不再漂移；`card` 因此成为 IM 可见段（AI 出站段中的 `card` 不再被过滤）。`html: 'direct'` 的端点收到的 HTML 段没有 `width` 时，Core 盖章设计宽度 540（与 `image` 端点渲染图片的宽度一致，D5）。
  - `@zhin.js/adapter`：能力画像 `messaging` 新增 `streaming: { mode, formats? } | false`（`mode` 与端点 `EndpointStreaming.mode` 同名：native / draft / card / edit，`none` 表示不流式；`formats` 为 text / markdown），可按会话类型声明，运行期只能收窄。装配期比较画像与端点 spec 的流式声明，不一致时记 `profile_streaming_mismatch` 警告（D11：先告警，P4 后改为装配失败）。新增导出 `profileStreamingMismatch()` 与类型 `ProfileStreamingMode`。
  - `@zhin.js/client`：Markdown 解析器补齐行内图片 `![alt](src)`、嵌套行内格式（链接里的粗体、强调里的链接、`***粗斜体***`、徽章 `[![]()]()`）与嵌套列表；行内扫描改为不回溯的单遍扫描，未闭合的定界符保持线性。图片只接受 http(s) / blob 与栅格图片 base64 data URL（与媒体段同一白名单，拒绝 SVG 与脚本类型），不安全的链接与图片地址原样显示为文字，仍不注入任何原始 HTML。`MarkdownInline` 新增 `image` 与可选 `children`（`value` 始终是纯文本，忽略 `children` 的调用方仍可读），列表项新增可选 `children`；新增导出 `safeMarkdownImageSrc` 与类型 `MarkdownListItem`。IM 可见段补 `card`。
  - `@zhin.js/adapter-sandbox`：页面的段渲染拆到 `pages/index/segments/`，导出覆盖整个出站段目录的 `SANDBOX_SEGMENT_RENDERERS`；新增文件卡片（名称、大小、下载链接；base64 以 `application/octet-stream` 下载，不渲染）、链接卡片、本地生成的二维码（与 Core 同一库，SVG，不联网）、TTS（浏览器朗读）；音乐卡片的 `audio` 可直接播放；HTML 卡片没有宽度时按 540 设计宽度排版再等比缩放；合并转发里的段用同一套渲染器显示。兜底渲染只用于历史数据与第三方命名空间段，开发构建中每种类型告警一次。画像声明 `messaging.streaming`（native，text / markdown）、`mention: { user, all }`、`quote`。P1b：端点 control 端口以 `recall` / `edit` / `reaction` 帧实现撤回（含他人消息）、编辑与表情回应（可取消），画像与 `actions` 同步声明，页面就地应用并持久化表情回应；没有在线页面时与发送一样返回未执行。新增依赖 `qrcode`（Core 已依赖，不增加安装体积）。朗读一条 TTS 消息时不会再被另一条消息的清理停掉；畸形的 card / keyboard 数据（`null` 条目、非数组的 rows）跳过该条目，不再让整个页面渲染失败。有设计宽度的 HTML 卡片（如 1080px 的指令菜单）按消息栏可用宽度缩放：iframe 改为绝对定位，不再参与外层宽度计算，所在气泡占满消息栏，页面不再被撑宽（#1250 `command-menu-unreadable-in-sandbox`）。
  - `@zhin.js/adapter-lark` / `-qq` / `-slack` / `-telegram`：画像声明 `messaging.streaming`，与端点已有的流式实现一致（飞书 card、QQ 单聊 native、Slack native、Telegram 私聊 draft），避免新的装配期不一致告警。
  - Sandbox 交互与真实平台一致（#1250 评论 6910730259）：
    - `sandbox-action-button-id-dropped`：点击按钮发出的 action 段原先用 payload 顶替了按钮自己的 `id`，按按钮 id 识别按钮的插件（如 `activity:<id>:<n>`）在 Sandbox 里失效。现在与平台回调一致，`id` 是按钮 id、`payload` 是 payload（按钮没有 id 时才退回 payload）。
    - `sandbox-submitted-without-feedback`：「已提交本次选择」只表示已送达。网关处理入站失败（`sandbox_gateway_receive_failed`）时端点把错误推回页面，显示在被点击的卡片旁；页面按消息结局（`/api/conversations/outcomes`）跟踪这次点击，`internal_error` 等失败显示为错误，一段时间内机器人既没有回复也没有结局时提示「没有收到机器人的处理结果」。同一张卡片上的多个按钮点一次后不再全部置灰（只有审批提示仍是单选），已点过的按钮带勾号。

### Patch Changes

- Updated dependencies [3cf5a4f]
- Updated dependencies [a8377d4]
- Updated dependencies [4760a96]
- Updated dependencies [6c7e79c]
  - @zhin.js/console-ui@1.2.0
  - @zhin.js/console-protocol@1.6.1
  - @zhin.js/contract@1.1.30

## 1.3.1

### Patch Changes

- Updated dependencies [d7f8100]
  - @zhin.js/console-ui@1.1.1

## 1.3.0

### Minor Changes

- 8941172: ADR 0063 P2：声明式渲染器改用 `@zhin.js/console-ui`，`@zhin.js/client/ui` 弃用。

  `@zhin.js/client`：

  - `DeclarativePageView`、`AdapterConsolePage`、`CommentReviewPage` 只渲染内容区块：标题、说明、无表单的动作、状态徽标和 `RefreshControl`（更新于 hh:mm:ss、手动 / 5s / 15s / 30s 自动、刷新）通过 `usePageChrome` 交给 Console 的页面外壳；外层没有 `PageChromeProvider`（旧版 Console）时在内容区内自己画页头。`AdapterConsolePage embedded` 不上报页头。宿主可读 `DECLARATIVE_PAGE_CAPABILITIES` / `ADAPTER_CONSOLE_PAGE_CAPABILITIES` 的 `pageChrome: true` 判断。
  - 删除首字母方块：蓝图与评论审批 spec 的 `mark` 被忽略，使用时控制台告警一次（后续 minor 删除）。

  `@zhin.js/console-contract`：蓝图与评论审批 spec 的 `mark` 标注为弃用，评论审批 spec 的 `mark` 改为可选，`defineCommentReviewPage` 不再把它写进蓝图。`@zhin.js/adapter-bilibili`、`@zhin.js/adapter-juejin`：评论审批页不再设置 `mark`。

  - `variant: 'danger'` 的动作（页头、表单、行操作、批量操作）渲染为 `destructive-outline` 描边按钮并弹出确认对话框，没写 `confirm` 时自动补「确认<动作名>？」；实心红色只在确认按钮上；`confirmText` 照常可用。
  - 渲染器里不再有原生 `<select>`（选择字段、自动刷新间隔、适配器页布尔字段与平台动作选项均为 Radix 下拉），也不再注入 `zk-` 样式；删除 `adapter-console/styles.ts`、`review-console/styles.ts`。统计卡片为弹性网格，`DataTable` 基于新表格组件并在窄容器里每行变成一张卡片（列的 `fixed`、`responsiveStack` 不再起作用），原始 ID 与 JSON 默认收起，正常状态的徽标弱化。
  - 非 UI 导出迁到根入口：`usePluginRpc`、`usePluginData`、`useRpcResource`、`useLocale`、`detectLocale`、`translate`、`formatClock`、`resolvePluginId`、`resolveSyncPluginId`、`resolveAdapterConsolePluginId`、`DeclarativePageView`、`createDeclarativePage`、`DataTable` 及类型。`@zhin.js/client/ui` 改为弃用的再导出层（原样再导出这些名字和旧 `zk-` 组件，首次导入告警一次，`zk-` 类名弃用），升级对照见 docs/authoring/console-pages.md「从 @zhin.js/client/ui 升级」。`adapterConsoleStyles`、`conversationPickerStyles` 弃用期内为空字符串。
  - 独立的适配器页与评论审批页的定时刷新改由 `RefreshControl` 驱动（适配器页默认 6 秒、评论审批页默认 10 秒，扫码登录等待时评论审批页仍每 2 秒轮询）；嵌入模式与 `AdapterAccountsProvider` 照旧自己轮询。

  `@zhin.js/console-ui`：新增内容区块 `ContentStack`、`FormField`、`KeyValueList`、`ProgressMeter`、`Sparkline`、`Timeline`、`Disclosure`、`CodeText`、`JsonBlock`、`MediaPreview`、`RecordCard`（由 `Card` + `KeyValueList` 组成）、`LoadingBlock`（按所在 `.console-cq` 容器宽度切换布局，只用语义令牌，样式在 `styles.css` 里）；分区、网格、统计卡片与表格卡片直接复用 P1b 的 `Section`、`Grid`、`StatGrid` / `StatCard`、`Table`，不另设组件：`Section`、`Grid` 透传 HTML 属性，`StatGrid` 透传 `data-*`，`StatCard` 新增可选 `unit` / `badge` / `footer`，`icon` 改为可选并接受元素或图片 URL；`usePageChrome` 可上报 `title` / `description`；`RefreshControl` 新增 `onAutoRefresh`（自动刷新与手动刷新做的事不同时使用）。

  另：`DeclarativePageView` 现在也接受函数形式的蓝图（`definePageBlueprint` / `defineCommentReviewPage` 返回的页面函数本身），评论审批蓝图不再被误当成普通蓝图渲染。

### Patch Changes

- Updated dependencies [94dcb49]
- Updated dependencies [9dbddcc]
- Updated dependencies [021d052]
- Updated dependencies [8941172]
- Updated dependencies [2386370]
- Updated dependencies [a7f3a7c]
- Updated dependencies [f145963]
- Updated dependencies [19526a6]
  - @zhin.js/console-ui@1.1.0
  - @zhin.js/console-protocol@1.6.0
  - @zhin.js/contract@1.1.29

## 1.2.2

### Patch Changes

- a257dae: 新增 `@zhin.js/console-ui`（ADR 0063 P1a，首发 1.0.0：package.json 记 1.0.0-0，由本 patch 升到 1.0.0）：Console 与插件页面共用的组件库。从 Console 迁入 `components/ui/*`（含 `SearchableSelectField`）、`PageShell`、`PageHeader`、`ConfirmDialog` / `useConfirm`、`StatCard`、`EmptyState`、`ErrorAlert`、`InfoHint`，属性与 Console 原组件一致、外观不变；新增 `RefreshControl`（「更新于 hh:mm:ss」+ 手动 / 5s / 15s / 30s 自动刷新 + 刷新按钮）、`usePageChrome({ actions, refresh })` 及外壳侧的 `PageChromeProvider` / `PageChromeActions`、`Button` 的 `variant="destructive-outline"`、语言 Provider `ConsoleUiI18nProvider`（内置 zh-CN / en，宿主可注入语言与覆盖文案）。发布产物带编译好的 `@zhin.js/console-ui/styles.css`（令牌 + 组件样式，使用方不需要 Tailwind）和只含令牌的 `tokens.css`。

  `@zhin.js/client`：`cn()` 移入 `@zhin.js/console-ui`，`@zhin.js/client` 改为再导出，原有导入不变；`--zk-*` 变量标注为指向 `@zhin.js/console-ui` 令牌的弃用别名（取值不变）。

- 941d534: `definePage()` 新增 `keywords`（ADR 0063 决策 3）：命令面板搜索别名，可以是一组，也可以按 `zh-CN` / `en` 分语言（例如 `{ 'zh-CN': ['抽奖'], en: ['lottery'] }`）；`definePage` 校验并去重，`@zhin.js/page` 原样透传。`keywords` 和 `section` 走同一路径：register 包装与 `@zhin.js/client` 的 `resolveEntryRegister` 写进路由 `meta.keywords`，Host 的 `/entries` 在每条 entry 顶层与 `meta` 中都带上 `keywords`；每条 entry 另带所属插件的 `packageName` 和 `pluginDescription`（插件 package.json 的 `description`），供 Console 命令面板按插件名与说明搜索插件页面。
- Updated dependencies [a257dae]
- Updated dependencies [941d534]
- Updated dependencies [efa87bf]
- Updated dependencies [92e6c1e]
- Updated dependencies [0e6a82f]
  - @zhin.js/console-ui@1.0.0
  - @zhin.js/contract@1.1.28
  - @zhin.js/console-protocol@1.5.0

## 1.2.1

### Patch Changes

- 9d3f50b: 依赖事务回滚后不再让机器人停在 `stopped`（#1250）：

  - 回滚时即使恢复文件或重新安装依赖失败，只要实例原来在运行就仍尝试拉起；拉起失败单独记入新字段 `restartError`（`GatewayPackageTransactionResult`），`rollbackError` 只描述恢复文件 / 重新安装依赖。
  - pnpm 11 在依赖已安装完成、只是跳过了未放行的构建脚本时以 `ERR_PNPM_IGNORED_BUILDS` 退出 1。网关（以及没有网关时的 `zhin install`）在确认依赖已就位（`node_modules/.modules.yaml` 存在且 `add` 的包都在）后不再把它当成安装失败，而是在结果里给出 `ignoredBuilds` 并提示用 `allowBuilds` 放行后 `pnpm rebuild`。
  - CLI 打印事务时，包管理器的原文逐行加 `│` 前缀放在对应步骤下，与「· 步骤」行分开；回滚失败时分别说明回滚错误与实例是否已重新启动。

- Updated dependencies [8bf8dfa]
- Updated dependencies [603b892]
- Updated dependencies [bc31cd3]
- Updated dependencies [760e9f5]
- Updated dependencies [5d90159]
- Updated dependencies [73475bd]
- Updated dependencies [5c7f9c5]
- Updated dependencies [9d3f50b]
- Updated dependencies [00ca418]
- Updated dependencies [e690123]
- Updated dependencies [9cd764a]
- Updated dependencies [b2ed753]
  - @zhin.js/console-protocol@1.4.0
  - @zhin.js/contract@1.1.27

## 1.2.0

### Minor Changes

- ab14f22: 适配器 Console 页：新增 headless 账号 API，宿主可以把账号的状态、启停开关和操作并进自己的账号列表（zhinjs/zhin#1250）。`AdapterAccountsProvider` + `useAdapterAccounts()` 返回账号行（状态、开关文字「运行中 / 已停止」、`setEnabled` / `start` / `stop` / `edit` / `remove` / `test`、`can` / `busy` / `disabled`）与 `notice`、迁移确认、`blocked`、`add`、`editing`，内部沿用页面原有的 revision、迁移确认与 `commit_unknown` 处理；`AdapterAccountEditor` 只渲染编辑表单。`AdapterConsolePage` 新增 `renderRow`（每行插槽）与 `hostAccounts`（账号列表、编辑表单与账号提示交给宿主），`ADAPTER_CONSOLE_PAGE_CAPABILITIES` 相应标明。账号卡片的开关改为带文字说明的可键盘操作开关，去掉与开关重复的「启动 / 停止」按钮；账号头像改为适配器显示名首字。需要迁移时提示里加「立即迁移」（确认后提交一次不改字段的更新）并说明迁移后账号以数据库为准、配置文件中的 `endpoints` 不再生效；不能这样迁移的适配器说明会在第一次编辑或启停时确认。页面在弹性 / 网格父容器里撑满宿主内容列，不再缩成一列窄卡片。
- 252d5dc: `useEnvFiles` 适配打码后的 `env:get`（#1250）：新增 `getView(filename)`（返回 `ConsoleEnvFileView`，旧 Host 返回 `null`）、`reveal(filename, key)`（`env:reveal`，单变量原值，Host 侧校验 `ops.env.write` + `ops.env.read` 并审计）与按键保存 `saveChanges(filename, changes)`（`env:save { changes }`，提交前拒绝打码占位值）；`getFile` 保持可用，在打码 Host 上返回打码后的文本；`saveFile` 改为显式整文件替换（`mode: 'replace'`），含打码占位时会被 Host 拒绝。`ConsoleTransport` 新增 `revealEnvValue` / `saveEnvChanges`，`getEnvFile` 的返回类型改为两种形状的联合。

### Patch Changes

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

- 627fb5e: 插件市场元数据不再阻止实例启动（#1250 review）：实例加载包时，`zhin.metadata.category` 不在枚举内、`descriptionI18n` 无效、`displayNameI18n` / `descriptionI18n` 含 `zh-CN` / `en` 以外的语言键，只记一条结构化警告（`manifest_metadata_dropped`，带包名与字段）并丢弃该值；`displayNameI18n` 形状错误、空字符串和未知的 `metadata` 键仍然报错。`zhin plugin check` 与发布流程保持严格校验。`parsePackageJson` 新增可选参数 `{ metadata: 'strict' | 'lenient', onWarning }`（默认 strict），`NodePackageResolver.create` / `RootRuntime` / `RootHost` 新增 `onManifestWarning`。

  `zhin search` 识别文档推荐的 keywords `zhin.js`，以及 `zhinjs`、`zhin-plugin`（不区分大小写）和带 `zhin` 清单字段的搜索结果。

  会话选择器：没有 `endpoint.view` 时可以手动填写适配器、账号 ID（规范 endpoint ID，`\0` 表示分隔符）与会话 ID，并提示缺少的权限；没有 Provider 的 `ConversationLabel` / `useConversationDirectory` 共享同一对进行中的请求，并按连接缓存 10 秒。声明式页面动作带 `result` 时，未设置 `result.tone` 则沿用计算出的语气（如 `passed: false` 为 danger），并在内联结果中显示返回的 `message`（结果本身已渲染 `message` 时不重复）。

- b08cff2: 官方插件 Console 页面与命令可用性（#1250 反馈八、九）。

  - `@zhin.js/client` 新增会话选择器与会话显示名：`ConversationPicker`（从机器人账号与最近会话中选择、可搜索、「手动填写（高级）」）、`ConversationLabel`、`useConversationDirectory` / `useSharedConversationDirectory`、`parseConversationAddress`、`formatConversationLabel` 等。数据来自已有的 `endpoint.list` 与 `inbox.recent`，按现有 Console 权限表鉴权（没有 `endpoint.view` 时退回原始 ID 与手动填写）。
  - 声明式页面（`@zhin.js/console-contract` 与渲染端）新增：表单字段 `type: 'date' | 'time' | 'conversation'`（`conversationKinds`）、列类型 `conversation`、条目 `muted` / `badge`、取值表达式 `$i18n`（按查看者语言取 `{ 'zh-CN', en }`）、动作 `result`（结果紧贴表单内联显示，不再是页顶横幅）。页面构建桩同步支持 `$i18n`。
  - 群管套件：会话列显示会话名而不是 `["conversation-v1", …]` 键，签到排行显示昵称；问答与关键词按 `teach-list` / `keyword-list` 口径分别统计并合计，持久关键词经插件级索引计入（索引建立前保存的词库在该群下次修改后出现）。持有 `group-suite:read` 的账号可以在页面看到持久关键词的回复内容（与 `teach` 问答表相同）。
  - RSS：添加订阅用会话选择器选择推送会话并保存精确目标（`target_json`），不再手填平台与目标 ID；订阅列表按会话名显示。旧的 `adapter` / `targetType` / `targetId` 参数仍可用。
  - 进程监控：区分「本次运行」与「累计（自某日起）」，新增近 24 小时崩溃 / 重启数（状态文件记录带时间戳的事件，旧文件兼容，起点按文件创建时间估算并注明），详情标签全部本地化。
  - 日历：新建日程使用日期 / 时间选择器（服务端校验 `HH:mm`），删除放到日程列表每一行。
  - 彩票：显示定时推荐开关；关闭时 Cron 置灰并标注「未启用」。
  - 内容审核：「检测文本」干跑结果紧贴输入框、本地化显示判定、严重度、命中词、审核源与按当前 `actions` 配置将执行的动作（干跑接口新增可选字段 `hits`、`flaggedSources`、`decisionI18n`、`severityI18n`、`actionsI18n`、`hitsText`、`sourcesText`）。
  - 成语接龙：帮助与游戏大厅提示中文写法 `接龙 同音` / `接龙 同字`（英文 `pinyin` / `char`），`start_pinyin` / `start_char` 仍可用。

- Updated dependencies [8c92bda]
- Updated dependencies [7126d03]
- Updated dependencies [1d1746e]
- Updated dependencies [e6d7cc1]
- Updated dependencies [71aa159]
- Updated dependencies [ccab2c1]
- Updated dependencies [b00725c]
- Updated dependencies [c6b5563]
- Updated dependencies [f1a9745]
- Updated dependencies [e0b4e51]
- Updated dependencies [704c7a4]
- Updated dependencies [f3910f1]
  - @zhin.js/console-protocol@1.3.0
  - @zhin.js/contract@1.1.26

## 1.1.34

### Patch Changes

- Updated dependencies [f74b4a5]
- Updated dependencies [a86bdc7]
- Updated dependencies [f2fa3d7]
- Updated dependencies [ac72706]
- Updated dependencies [b2aae3c]
  - @zhin.js/console-protocol@1.2.2
  - @zhin.js/contract@1.1.25

## 1.1.33

### Patch Changes

- 7fb1ee7: Console 的插件全局开关改由管理网关作为启停事务执行（ADR 0054 §4）：网关在转发前拦截 `plugin:set-enabled` 与 `level: 'global'` 的 `feature.set-enabled`，按 `plugin.manage` 授权，执行与 `gateway.plugins.enable` / `disable` 相同的事务（停实例 → 写 `disable_plugins` → 启实例，失败回滚），并用两者原有的回复形状作答（另带 `transaction`；失败时为 `transaction_failed` / `rollback_failed` 错误信封）；成功变更后在事件流补发 `plugin:lifecycle-updated`。权限表中 `plugin:set-enabled` 改为 `plugin.manage`，`feature.set-enabled` 的全局层细化为 `plugin.manage`（其余层仍是 `feature.toggle`），新增 `isGlobalFeatureSwitch` / `FEATURE_GLOBAL_SWITCH_PERMISSION`。实例不再写全局开关：`plugin:set-enabled` 与 Console 路径上的全局 `feature.set-enabled`（409 `gateway-required`）一律拒绝，`--standalone` 下请用 `zhin enable` / `zhin disable`；`RuntimeConsoleRpcContext.setPluginEnabled` 已移除。`@zhin.js/client` 的 `setPluginEnabled` 改用依赖事务的可续期超时。聊天命令的全局开关暂不变。
- Updated dependencies [cfa3dbf]
- Updated dependencies [7fb1ee7]
  - @zhin.js/console-protocol@1.2.1
  - @zhin.js/contract@1.1.24

## 1.1.32

### Patch Changes

- 540a7f2: `AdapterConsolePage` 新增嵌入模式，供宿主页面（例如 Console 的适配器概览）把它放进自己的页面：`embedded` 不再渲染 SDK 页头（标题、标识、说明与「刷新」），也去掉页面内边距与宽度上限；`toolbar` 把页面动作（文档链接、添加账号的开关与禁用状态、刷新）交给宿主用自己的按钮渲染，不传时显示 SDK 自带的「文档」「添加」；`refreshKey` 变化时重读状态、连接与登录待办，供宿主的「刷新」按钮驱动。宿主可读 `AdapterConsolePage.capabilities` 或 `ADAPTER_CONSOLE_PAGE_CAPABILITIES` 判断支持情况；不传这些属性时页面与之前完全相同。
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

- c2bbdcf: 页面元数据新增可选 `section`（`overview` / `conversations` / `features` / `plugins` / `ops` / `access`，ADR 0052），声明页面在 Console 导航里属于哪个分区；`definePage` 校验取值，Host 的 `/entries` 与客户端 `resolveEntryRegister` 把它透传到路由 `meta.section`，未知值被丢弃。
- 5120367: `schema:get` 支持按包名读取已安装但未声明插件的 Schema（返回 `declared: false`；以最新配置复核，经本地路径或别名已声明同一包的视为已声明）；`gateway.plugins.declare` 校验失败时返回结构化 `errors`（`path` / `message`）与 `missingEnv`，事务内复核失败时同样写入事务结果，提示文字保持不变。`@zhin.js/client` 的 `ConsoleTransportError` 新增 `details`（`serverCode`、`errors`、`missingEnv`）。
- fd055d2: 修复依赖安全告警：传递依赖 zod 升到 4.6.7 以上、@hono/node-server 升到 2.1.7 以上、qs 升到 6.16.1 以上（经 MCP SDK 引入），rimraf 升到 6.1.4（随之使用已修复的 glob），开发工具链的 minimatch 升到 11.x；新建插件模板的 rimraf 范围同步更新。
- f8bf684: 插件的安装、更新、卸载只走网关依赖事务 `gateway.packages.install | update | uninstall`（先停实例、失败回滚、需要配置的插件只装不声明）。删除实例内直接运行包管理器的 `plugin:install` / `plugin:update` / `plugin:uninstall` RPC 及其权限登记（`PLUGIN_RPC.INSTALL|UPDATE|UNINSTALL` 不再导出），实例只保留只读的 `plugin:plan-*`。`@zhin.js/client` 的 `installPlugin(packages, request?, options?)` / `updatePlugin(name, version, request?, options?)` / `uninstallPlugin(packages, request?, options?)` 改为调用网关 RPC，返回 `GatewayPackageTransactionResult`（`ok`、`status`、`needsConfiguration`、`errors`、`missingEnv`、`logTail`），不再接受 `expectedRevision`；新增 `planPackages()`（`gateway.packages.plan`），包事务默认超时改为 300 秒。

  网关转发失败的响应统一为 `GatewayInstanceErrorReply`：`503 instance_unavailable`（带 `Retry-After`）、`504 instance_timeout`、`502 instance_error`，都带 `requestOutcome`（`not-dispatched` / `unknown`）与实例 `state`；`GET /pub/health`（`GatewayHealth`）不缓存，可供 Console 在实例离线时轮询。

- e0bc008: 管理网关审查修复：

  - `zhin migrate`：旧的 `"start": "zhin start"`（或 `--daemon`）会改写为前台的 `zhin start --foreground --mode production --no-watch`——`zhin start` 现在默认后台，容器 / PM2 / systemd 会立即退出；迁移校验要求 `start` 带 `--foreground` 或使用 `zhin runtime start`。新增的 `@zhin.js/gateway` 版本按项目 CLI 的发布线推导（CLI 锁在旧发布线时用 `~主.次.0`），`^0.0.0` 占位不再被说成「dependencies 已声明」。
  - 本地控制套接字：`gateway.http.request` 走与 HTTP 相同的路由表（网关自有路由可达，`http.base: /` 正常），只取路径与查询，拒绝含 `\` 的路径与带 body 的 GET，事件流返回「改用 HTTP」；设置了 `ZHIN_CONSOLE_TOKEN` 时由网关按该令牌认证并以其主体执行与审计，`http.token` 不再经套接字发送。大小上限按 JSON 编码后的 UTF-8 字节计（中文不再触发协议错误），超限提示改用 HTTP。Windows 命名管道每次启动带随机名，CLI 校验 `.zhin/gateway.json` 中密钥的握手 HMAC。网关把实际端点（含 `os.tmpdir()` 回退路径）通过 `ZHIN_GATEWAY_SOCKET` 告诉实例，Agent 文件工具与 `bash` 拒绝触及它。
  - 开放 Host：地址未知的请求不再算本机（进程内调用需显式 `inProcess`）；`http.host` 非回环且既无 `http.token` 也无所有者时，网关拒绝启动并提示设置 `HTTP_TOKEN` 或 `zhin console init`。
  - `zhin doctor`：`HTTP_TOKEN` 按行读取（空值不再吞掉下一行），`change-me`、`zhin-local-token` 等弱值告警并可 `--fix` 替换，写入后 `.env` 为 `0600`。
  - `zhin console init`：先校验所有者用户名与密码，再切换数据库、写 `.env`。
  - 前台网关只在自己是终端前台作业时把标准输入交给实例，实例退出 / 崩溃后恢复终端设置；登录辅助提示改为整行输出，不再卡在按行转发里。
  - `gateway.readyTimeout` 在每次启动、重启实例与每笔依赖事务前重新读取，修改后无需重启网关。
  - Console 客户端：依赖事务回滚（`ok: false`）时安装 / 卸载 / 更新 hook 设置 `error`；事务请求的超时随 `gateway.packages.progress` 事件续期，实例启动阶段放宽到最长就绪等待，仍超时则报「结果未知，请核对」。

- Updated dependencies [1a5c569]
- Updated dependencies [e1fda87]
- Updated dependencies [a9c7a13]
- Updated dependencies [120e225]
- Updated dependencies [c2bbdcf]
- Updated dependencies [c2bbdcf]
- Updated dependencies [c2bbdcf]
- Updated dependencies [63595fc]
- Updated dependencies [5120367]
- Updated dependencies [fd22375]
- Updated dependencies [cc7a5f9]
- Updated dependencies [cc7a5f9]
- Updated dependencies [f8bf684]
- Updated dependencies [4e8ba38]
- Updated dependencies [c2bbdcf]
- Updated dependencies [5cd9d3d]
  - @zhin.js/console-protocol@1.2.0
  - @zhin.js/contract@1.1.23

## 1.1.31

### Patch Changes

- 0c62176: Upgrade Console UI optical elevation tokens (`--zk-shadow-sm/md/lg/xl` bridged to `--console-shadow-*`), frosted backdrop scrims and entrance transitions for `Modal` / `Drawer`, and interactive `BarChart` / `DonutChart` legend progress cards.

## 1.1.30

### Patch Changes

- 8ff7d44: Upgrade Adapter Console UI with Diana-inspired Bot Profile Tiles (`.zk-bot-grid` / `.zk-bot-tile`), elevated card surface tokens, mode-driven conditional form field filtering, human-first field labels, and deduplicated protocol pills.
- f948af1: feat(client): redesign AdapterConsolePage with Diana-grade Master-Detail (list ↔ edit) workflow, sticky onboarding guide sidebar, and unified 18px/12px aesthetic radii

## 1.1.29

### Patch Changes

- Redesign `AdapterConsolePage` and `@zhin.js/client/ui` with Diana-grade Master-Detail (`list` ↔ `edit`) page organization, 2-column form + sticky right onboarding guide sidebar, uniform `.zk-bot-tile` cards with top-right switch toggles and dashed `+ 新增平台账号` tile, grouped 2-column field blocks, and refined `18px`/`12px` card/control radii and soft shadows.

## 1.1.28

### Patch Changes

- 0d76a7c: Overhaul Console interactive workbenches, platform-specific adapter account onboarding/login flows, DeclarativePageView visual/interactive capabilities, and official utility plugin Console pages.

## 1.1.27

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
  - @zhin.js/contract@1.1.22

## 1.1.26

### Patch Changes

- cbf1fb1: Unify Console page blueprints (`definePageBlueprint`, `defineAdapterPage`, `defineCommentReviewPage`, `projectBlueprintToImCard`, `projectBlueprintToCliPanel`) into `@zhin.js/console-contract` and `@zhin.js/page`, add zero-esbuild pure Blueprint synthesis + static client bundle mounting to `@zhin.js/pagemanager`, remove `@zhin.js/client` (React 19) and `.tsx` from all 30 server-side plugins and adapters (including `bilibili` and `juejin`), and remove legacy Era-1 Koa `PageManager` code.
  - @zhin.js/contract@1.1.21

## 1.1.25

### Patch Changes

- 6163abc: Complete ADR 0048 (Agent Harness H4 & H5): migrate multi-Bot Venue routing, floor control, and visibility projection (`visible | summary | backstage`) into `@zhin.js/core/venue`, add shared Engagement blackboard (`board_read` / `board_write`), `follow_up`, `collaboration.budget`, Engagement Journal persistence/compaction, `zhin trace <engagement>` collaboration graph, Console engagement routes & UI, and A2A Remote Mailbox transport (`A2AMailboxTransport`), and remove `@zhin.js/workroom` and legacy `five-agent` orchestration.
- fed2c27: Upgrade Console Host, Plugin Pages compiler/DX, and `/sandbox` workbench:

  - Populate React 19, `react-dom/client`, and `react-router-dom` named exports and standalone ESM fallback in `@zhin.js/pagemanager`.
  - Re-export `definePage` from `@zhin.js/page`, forward all `PageMetadata` fields (`group`, `order`, `parent`, `fullWidth`, `titleI18n`), and inject `{ pluginId, owner, localName, route, title }` props into page components.
  - Add `definePluginConsoleRpc.withConfig<TConfig>()` and `@zhin.js/client` `createDeclarativePage` helper.
  - Upgrade local Console shell (`page-renderer.ts`), live `log:entry` SSE broadcasts, and `/sandbox` simulated sender identity/role switching and rich segment rendering.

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

- 4427e72: 新增 `@zhin.js/client/ui` 插件页 UI 套件（Button/Badge/Notice/状态组件/ConfirmButton/Field、`usePluginRpc`、`useLocale`、`resolvePluginId` 与基于 Console 主题变量的样式），并用它重写通用适配器页：加载/失败/过期状态分离，原生 `confirm` 改为行内确认，按操作独立的忙碌状态，修复数据未到达时误显示“配置里还没有账号”的问题。
- 22bd14a: Add `createCommentReviewPage(spec)` (plus `ReviewResourceList` and the `CommentReviewSpec` / `ReviewContext` types): one shared comment-review Console page built only on the `@zhin.js/client/ui` kit, for adapters that draft replies for human approval. It resolves the PluginId, keeps the last good status as stale on refresh failure, sends discard through an inline `ConfirmButton`, keeps error notices until dismissed, and shows overflow as text ("超出 N 字"). The legacy `ac-*` review styles are removed from `adapterConsoleStyles`.
- Updated dependencies [6163abc]
- Updated dependencies [fed2c27]
  - @zhin.js/console-protocol@1.1.14
  - @zhin.js/contract@1.1.20

## 1.1.24

### Patch Changes

- cce07db: Refresh adapter Console pages with lightweight black/white/gray surfaces, clearer account and login workflows, responsive layouts, accessible focus states, and self-contained light/dark styling. Apply the shared visual language to Sandbox conversations and Bilibili comment review while preserving runtime authority and platform send paths.
- 0315ba0: 用统一的 Service／Account／Profile 运行时替换旧 Provider／Catalog 选型入口；支持 Host 订阅账号、固定模型、结构化决策多用途与动态持久选择。命令、工具及委派任务绑定真实 operation／generation，权限、配额与取消不通过全局最新对象传递。

  新增显式导入与恢复 journal、只读预览及旧 Session 完整身份绑定；向导单独生成 ai.plan.yml。旧插件接口需要与本次配套 patch 一起迁移，最低版本／旧支持上限与恢复流程见 docs/ai/provider-upgrade.md。本声明不表示版本已经发布，不执行版本提升、登录、真实模型调用、迁移用户数据或部署。

- Updated dependencies [bd524d1]
- Updated dependencies [126ae99]
- Updated dependencies [4fe49b5]
  - @zhin.js/console-protocol@1.1.13
  - @zhin.js/contract@1.1.19

## 1.1.23

### Patch Changes

- f78eb84: fix(client): resolve adapter Console pages from npm `adapter-{key}/pages/` sources as well as workspace `adapters/{key}/pages/`, so qq/icqq/github pages stop showing "找不到页面所属插件" after install from registry.
  - @zhin.js/contract@1.1.18

## 1.1.22

### Patch Changes

- 2c3610a: Move account lifecycle ownership into the generic Adapter base and let native Endpoints retain their SDK Client inheritance. Infer platform-specific operation Sessions from a single adapter registry while preserving command parameter, option, configuration and factory inference.

  Bind message replies, management ports, login challenges and Agent cancellation to the captured account incarnation. Persist runtime account intent with encrypted, revision-checked Host storage; keep account management independent of Root process restarts. Require explicit operator confirmation before importing existing accounts, and give replacement accounts a new identity without inheriting previous Sessions.

  Expose account save, start, stop, update and replacement through the existing adapter Console, with exact account ownership, truthful pending/unknown outcomes and no startup configuration or environment-file rewrites.

  Complete the target migration across every adapter, the public authoring API, generators, examples and Console. This intentionally removes the old create factory, inheritable Endpoint/ClientEndpoint classes, Client descriptors and file-rewrite account management; plugin authors must use createAdapter, native Client inheritance and the single AdapterRegistry. Satori and OneBot12 require explicit platform/userId selection, and WeCom requires a separate agentId.

  Verify opaque credential changes before the same configuration snapshot is committed. Drain admitted native callbacks across close/rollback, cancel target work on stop, and keep raw transport parsing, platform ACK timing and SDK native methods under their existing owners. Account metadata conceals credentials carried in URLs.

  - @zhin.js/contract@1.1.17

## 1.1.21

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
  - @zhin.js/contract@1.1.16

## 1.1.20

### Patch Changes

- @zhin.js/contract@1.1.15

## 1.1.19

### Patch Changes

- f3b7c9f: 新增 Console RPC `config:patch`：按路径写入配置，供面向普通用户的简单页面使用（#970）。

  - 路径白名单：带 `instanceKey` 时只能写该插件实例自己的配置块，以及插件 `schema.json` 根部 `x-zhin-config.patchPaths` 声明的 Host 子路径；省略时只能写 `HOST_CONFIG_PATCH_PATHS`（目前为 `ai.trigger.ambient`）。
  - `expectedRevision` 必填；文件已变时返回 `status: 'conflict'` 和最新值，不覆盖。
  - 写入前按 schema 校验每个被改动的配置块；成功响应带 `restartRequired`，`config:updated` 事件新增 `paths` 与 `revision` 字段。
  - `@zhin.js/client` 新增 `patchConfig()`；`@zhin.js/service-typesafe` 声明可写 `ai.decisions`。

  纯新增能力：`config:set`、`config:replace-source` 与 YAML 编辑器行为不变，无需迁移。`config:patch` 只接受 full scope Token，Demo 部署不可用。

- 658a5fb: Console access is now per token. Entries in `http.tokens` can set `permissions` and `roles`. The Console filters navigation and page lists (`/entries`, `/console/api/pages`, `/console/api/topology`, page shells and the `pages:list` RPC) by the caller's token. Plugin `status` RPC is open to a non-admin token that holds the bound page's requirements. Full-scope tokens, and Hosts with no tokens configured, still see everything. Page lists are no longer evaluated with empty access, so pages that declare `requiredPermissions` are now visible to the users allowed to see them.
- af29996: 为 Page 元数据增加可选 titleI18n，在页面目录、导航与 Console 客户端注册链路中保留显式标题翻译。Sandbox 页面提供英文导航标题，缺少对应语言时保留插件原题，不修改路由或访问规则。
- b8e594e: Plugins can register Console status and limited actions with `definePluginConsoleRpc` and `pluginConsoleRpcToken`. Pages call them as `plugin.<pluginId>.status` and `plugin.<pluginId>.<action>` through the existing Console request, using `pluginRpc()` from `@zhin.js/client`. Access follows the bound page's `requiredPermissions` and `requiredRoles`. Actions need the full-scope token, and the demo token can read status only when the plugin opts in. Input, output and run time are bounded, and raw errors never reach the page.
- Updated dependencies [f3b7c9f]
- Updated dependencies [af29996]
- Updated dependencies [b8e594e]
  - @zhin.js/console-protocol@1.1.12
  - @zhin.js/contract@1.1.14

## 1.1.18

### Patch Changes

- @zhin.js/contract@1.1.13

## 1.1.17

### Patch Changes

- @zhin.js/contract@1.1.12

## 1.1.16

### Patch Changes

- @zhin.js/contract@1.1.11

## 1.1.15

### Patch Changes

- f30be42: Stop publishing unit test files (`src/**/*.test.ts`, `client/**/*.test.ts`) in the npm tarball.
- Updated dependencies [d13b1d7]
- Updated dependencies [1971e0c]
  - @zhin.js/console-protocol@1.1.11
  - @zhin.js/contract@1.1.10

## 1.1.14

### Patch Changes

- Updated dependencies [7edd04c]
- Updated dependencies [2b4d6dc]
- Updated dependencies [b58548a]
- Updated dependencies [e914a93]
  - @zhin.js/console-protocol@1.1.10
  - @zhin.js/contract@1.1.9

## 1.1.13

### Patch Changes

- @zhin.js/contract@1.1.8

## 1.1.12

### Patch Changes

- @zhin.js/contract@1.1.7

## 1.1.11

### Patch Changes

- 75e26a6: Raise the supported Node.js range to `>=22.19.0` (was `^20.19.0 || >=22.12.0`). `@zhin.js/ai` depends on undici 8, whose `engines` require Node >=22.19.0; on Node 20 it crashes at import (`webidl.util.markAsUncloneable is not a function`). CI already tests only Node 22 / 24 / 26. `zhin doctor`, `zhin new`, `zhin migrate` and `create-zhin-app` now check for and write the same range.
- Updated dependencies [75e26a6]
- Updated dependencies [fdc2148]
  - @zhin.js/console-protocol@1.1.9
  - @zhin.js/contract@1.1.6

## 1.1.10

### Patch Changes

- b3fea8c: Agent turn traces are now persisted in `data/agent-traces/<day>.jsonl`, kept for 7 days with a 64 MB size cap (`ZHIN_TRACE_RETENTION_DAYS`, `ZHIN_TRACE_MAX_MB`), and redacted again when written. `zhin trace` can filter by session and time (`--sessions`, `--session`, `--since`, `--until`). A new read-only host API (`/api/agent/trace-archive/*`, full scope) backs the Console Agent Trace page (`TraceArchivePage`), which goes from sessions to turns to a turn detail with a waterfall and the raw record. Failing agent evals print a `zhin trace` command that opens the failing case's trace (#728).
- Updated dependencies [4778587]
- Updated dependencies [681abf3]
  - @zhin.js/console-protocol@1.1.8
  - @zhin.js/contract@1.1.5

## 1.1.9

### Patch Changes

- @zhin.js/contract@1.1.4

## 1.1.8

### Patch Changes

- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
  - @zhin.js/console-protocol@1.1.7
  - @zhin.js/contract@1.1.3

## 1.1.7

### Patch Changes

- 5b5d270: Complete the canonical share segment contract and preserve native ICQQ share delivery through Core and AI outbound pipelines.
  - @zhin.js/contract@1.1.2

## 1.1.6

### Patch Changes

- 244e475: Add a shared CLI and Console plugin-management transaction for install, update,
  uninstall, configuration validation, lifecycle control, diagnostics, Marketplace
  discovery, and Endpoint connectivity checks. Console mutations use revision checks,
  exact-version plans, post-operation verification, and recoverable manifest and
  lockfile snapshots.
- f474b1d: Replace the process-wide Console application, runtime environment, and WebSocket singleton with an explicitly created `ConsoleClient` that owns its application registry and REST/SSE transport. React transport hooks now resolve that owner through `ConsoleClientProvider`, and the obsolete `addPage` compatibility alias is removed from the plugin registration contract.
- 2dbbc15: Classify watched Root configuration changes by their actual Host and Plugin projections, reload only affected Plugin subtrees, and request a process restart for Host configuration changes. Reload project dotenv layers as Runtime inputs so environment references are re-expanded without mutating global process state.
- baef56b: Require canonical dot-named Console RPCs with top-level camelCase request and response payloads, and remove legacy aliases and normalization paths.
- 507d602: Make the Root `ConfigFileDocument` the sole configuration authority for Runtime, Endpoint commands, and Console. Console source editing now preserves the active YAML or JSON format, uses optimistic revision checks, returns one consistent source-and-key snapshot, and exposes canonical `config:get-source` / `config:replace-source` RPCs without the former YAML-only compatibility names.
- Updated dependencies [244e475]
- Updated dependencies [f474b1d]
- Updated dependencies [baef56b]
- Updated dependencies [507d602]
  - @zhin.js/console-protocol@1.1.6
  - @zhin.js/contract@1.1.1

## 1.1.5

### Patch Changes

- 1fc6270: Reset all 88 published official packages onto the owner-governed 1.1.x stable line. Packages whose historical 1.1.0 version is still available publish as 1.1.0; packages where npm permanently reserves that version use the next available 1.1.x patch. Historical higher version lines remain installable but are superseded, and routine releases after this reset are patch-only.
- Updated dependencies [1fc6270]
  - @zhin.js/console-protocol@1.1.5
  - @zhin.js/contract@1.1.0

## 2.1.14

### Patch Changes

- 882a08a: Complete first-run Workroom disclosure setup with explicit model-processor contracts, a self-hosted Root-private AES/HMAC authority, Catalog-bound P12 publication, Console diagnostics, and fail-closed regression coverage.
  - @zhin.js/contract@1.0.19

## 2.1.13

### Patch Changes

- d85eddd: Add an end-to-end first-time Workroom planning setup flow: configure trusted Pack publishers, diagnose token/Catalog/Profile/Policy joins in Console, and bootstrap a governed Capability Pack, active Project Profile, and Planning Policy from the exact current generation.
  - @zhin.js/contract@1.0.18

## 2.1.12

### Patch Changes

- @zhin.js/contract@1.0.17

## 2.1.11

### Patch Changes

- b10d058: Preserve standard SSE event metadata, expose typed resumable Console event history, recover missed events before reconnecting the live stream, and allow durable unread notices to be rebuilt after a history gap.
- Updated dependencies [b10d058]
- Updated dependencies [f2c532f]
  - @zhin.js/console-protocol@1.1.4
  - @zhin.js/contract@1.0.16

## 2.1.10

### Patch Changes

- 974772e: Replace the user-facing `Prompt` vocabulary with the `UserInteraction` authoring surface for input, confirmation, and selection. Commands and handlers now expose `interaction`; IM Runtime exposes `createInteraction`; schema-driven endpoint collection is named `SchemaInteraction`. The old prompt-named interaction types and properties are removed rather than aliased. User interactions render through one canonical Markdown and keyboard/list presentation module shared by commands and Agent `ask_user` turns.

  Extract the transport-neutral interaction contract into `@zhin.js/interaction`. A discriminated `ask()` API supports text, number, confirmation, single-select, multi-select, and typed lists with structured `title`, `description`, and `tip` content. Typed `sequence()` interactions return one result object keyed by step id, render progress, and retry invalid replies without leaking invalid values to callers.

  Preserve AI Markdown and card command actions through outbound publishing. QQ delivers Markdown with native command buttons; KOOK, Discord, Telegram, DingTalk, and Lark/Feishu now declare and encode their native Markdown dialects while retaining each adapter's interaction policy. Correct QQ callback button action encoding and button style mapping.

- 1312ca0: Replace the legacy mutable orchestration stack with the event-sourced Workroom Kernel.

  - `@zhin.js/agent` now exposes versioned Workroom events, pure replay/decision state transitions, CAS journals, and a read-only runtime projection. The public `OrchestrationService`, mutable repositories, `AgentDispatcher`, executor/workflow APIs, remote Agent registry/poller, old orchestration tools/constants, and five-agent workflow strategy are removed.
  - `zhin.js/agent` no longer exports the immediate-execution `runPipeline`, `runParallel`, or `route` helpers. Use `AIService.runAgent` for an ordinary one-shot model call; durable multi-Agent collaboration must enter a Workroom Plan and Assignment lifecycle.
  - `spawn_task` is now only an ordinary chat subtask facility. It no longer accepts Run/Task identifiers, creates Runs from IM sessions, dispatches remote tasks, or writes Workroom state.
  - `@zhin.js/ai` no longer owns IM Agent orchestration database models or the unused `ai.remoteAgents` configuration. Workroom persistence belongs to `@zhin.js/agent` as `workroom_events` or an atomic file journal.
  - The Workroom journal backend is fixed for the process lifetime. Changing `ai.sessions.useDatabase` requires a process restart; an unavailable selected database rejects generation activation instead of falling back to another authority.
  - The CLI exposes the read-only Project-scoped Console API at `/api/agent/workroom/runs`; the old `/api/agent/orchestration/runs` route is removed. No model-writable Workroom compatibility tools are published: future command adapters must hold an authenticated Project capability and dedicated Scheduler/Executor/Acceptance ports.
  - The Console client now queries Workroom Runs by `projectId` and renders the replayed Task revision/attempt state. `registerOrchestrationConsole`, `OrchestrationRunsPage`, and `/console/orchestration` are removed in favor of the Workroom-named surface.

  Execution completion and acceptance are separate durable facts. All writes use `append(runId, expectedSequence, events)`; no mutable Task projection can act as a second authority.

- 985fa22: Remove `ai.workrooms` as a restart-bound configuration surface. Workroom definitions now live in the persistent Workroom Catalog, are validated against the exact active Plugin Runtime generation, and can be managed through the Console without rewriting process configuration.

  Remove the `AgentOrchestrator` and `ResourceHub` compatibility exports in favor of `AgentResourceHub`. The renamed resource hub is only the generation-scoped registry for Tool, Skill, SubAgent, MCP, and Hook capabilities; durable Workroom orchestration and Run/Task/Assignment state remain exclusively owned by the Workroom Kernel and its typed ports.

  Route durable IM ingress through canonical Interaction Space bindings before commands or ordinary chat Agents. Workroom and Sponsor spaces produce content-free Project Inbox or Task Input proposals; they never fall through to the ordinary chat Agent authority path.

  Add the authenticated Remote A2A callback host and the first durable outbound dispatch admission boundary. Remote dispatches preregister exact Assignment authority before transport, bind delivered remote task/context receipts before accepting callbacks, and recover crash windows without resending an already-bound dispatch. Missing or uncertain transport outcomes remain `reconcile_required` and cannot complete a Task.

  Persist each Workroom member's Assignment locality in the Catalog. Omitted routes retain the legacy local meaning; remote routes name one exact A2A endpoint and remain deterministic when several endpoint transports are enabled. Catalog/Profile/Grant authority is rechecked before either local or remote claim, so local and remote providers can coexist without first-wins or lexicographic routing.

  Replace the legacy file-backed Workroom Journal array format with content-addressed immutable v3 segments and database envelopes. The v3 schema uses an event-specific closed payload schema, stores only opaque control references beside governed payload receipts, and rejects unknown future fields before publication. Existing `.zhin/workroom-journal` data and database rows—including the blacklist-era v2 format—must be exported and migrated offline before starting this release; the runtime deliberately rejects legacy records instead of guessing their schema or silently upgrading historical `completed` work into accepted Project state.

  Replace arbitrary Effect Sponsor decision `reason` text with the closed v2 `reasonCode` contract. An exact pending-Intent resubmission first publishes a content-free, digest-bound quarantine/supersession receipt, durably replaces the legacy plaintext slot with that tombstone, and then publishes to a dedicated v2 slot. Partial migrations fail closed and resume idempotently after restart, while existing v2 records in the former slot remain replay-compatible. Human rationale must use a governed payload surface and is never persisted in the content-free decision repository.

  Require a full-scope token-bound principal plus current Catalog and P12 metadata authority for Portfolio Sponsor projections. Add the Root-authorized Data Steward/Privacy/Compliance Console plane for content-free lifecycle display, Hold review/release, subject erasure/export, retention purge, and reconciliation; identity and authority fields supplied by callers are rejected.

  Add an optional persistent `sponsorConversation` delivery view to Workroom Catalog entries. Multiple Projects may share one portfolio-level Sponsor Room address, while controls require an explicit Project id and every outbound item remains Project-scoped. The Host bootstraps the exact current Endpoint binding before the first outbound alert; queued projections revalidate current Catalog membership/binding plus the Sponsor-specific P12 channel and manifest immediately before delivery.

  Deliver content-free Portfolio lane, queue-head, grant/reclaim, budget, blocker, and fairness cards through that same governed Sponsor Room outbox. Strict Project-scoped Portfolio lane/status/budget-transfer controls use the authenticated Sponsor ingress path; a current card reply may supply the Project selector, switching Projects never rewrites a room-wide binding, and conflicting/stale explicit or reply targets are clarified without mutation.

  Keep Local Assignment recovery scans independent from long-running executors, and use one locale-independent canonical comparator throughout Workroom, Portfolio, and Data Governance authority ordering.

  Add `zhin agent legacy-runs <input>` and `zhin agent legacy-payloads <input> --kind <kind>` as offline recovery aids. Both commands read legacy data without mutating it and write create-only audit/proposal output; they never promote a legacy `completed` Run to accepted state, write a new Workroom Journal, delete embedded payloads, or perform an automatic migration. Any replacement work still requires explicit admission through the new Kernel.

- Updated dependencies [5969c5b]
- Updated dependencies [974772e]
- Updated dependencies [985fa22]
  - @zhin.js/console-protocol@1.1.3
  - @zhin.js/contract@1.0.15

## 2.1.9

### Patch Changes

- @zhin.js/contract@1.0.14

## 2.1.8

### Patch Changes

- Updated dependencies [e4757a8]
  - @zhin.js/console-protocol@1.1.2
  - @zhin.js/contract@1.0.13

## 2.1.7

### Patch Changes

- @zhin.js/contract@1.0.12

## 2.1.6

### Patch Changes

- @zhin.js/contract@1.0.11

## 2.1.5

### Patch Changes

- f8c7a54: fix: im
- Updated dependencies [f8c7a54]
  - @zhin.js/contract@1.0.10
  - @zhin.js/console-protocol@1.1.1

## 2.1.4

### Patch Changes

- @zhin.js/contract@1.0.9

## 2.1.3

### Patch Changes

- @zhin.js/contract@1.0.8

## 2.1.2

### Patch Changes

- @zhin.js/contract@1.0.7

## 2.1.1

### Patch Changes

- 5691aba: 第二轮全量审计修复批（8 面 ~60 bug）：

  - **安全**：email 附件路径穿越修复（basename + downloadPath 约束）；lark/telegram/satori webhook 鉴权（缺密钥告警、timingSafeEqual、±5min 时效窗、chat_type 修正）；onebot wss/webhook 缺 token 告警；qq webhook 改原始字节验签；renderJsx/JSX 转义注入修复；console runtime token 401 死循环。
  - **P0 功能**：sandbox 多 endpoint 解析 + WS 路径隔离；short-url expand（undici opaqueredirect）改 follow；AI 压缩摘要失败不再静默丢历史（熔断恢复生效）；console-ui 实时推送事件名归一化 + IndexedDB schema 对齐；process-monitor 热重载不再误判崩溃。
  - **生命周期**：email IMAP 断线重连 + 在飞锁；onebot11/12 start 失败清理；line replyToken TTL + push 兜底；wechat-mp token 过期重试 + MsgId 去重；weixin-ilink buf 推进/防抖写盘/媒体 TTL/QR abort；satori PONG 看门狗；退避自毁修复。
  - **游戏**：text-adventure 终局 restart 复活 + requires 服务端校验；tic-tac-toe PvP 占用/restart/队列清理/TTL；idiom-chain/word-riddle 闲聊不扣失误；别名中间件不劫持普通聊天。
  - **共享库**：schema falsy 默认值/date/tuple/union 修复；database parseCondition Date/未知操作符、sqlite TEXT 往返、query 分派、belongsToMany 方言、migration dry-run；schedule DST 回拨死循环、重复 id 去重、flush 串行化；game-kit fallback 编号/onboarding 提示/尾缀边界/活引用拷贝。
  - **渲染语音**：fetch 全部超时 + 渲染并发闸；sanitizeHtml form 保文本；STT 扩展名映射 + 删临时文件；TTS 未知 provider 报错；emojiCache LRU 负缓存/fontCache style/clearFonts 恢复；register 错误分类收窄。
  - @zhin.js/contract@1.0.6

## 2.1.0

### Minor Changes

- ac9da66: 深化 Remote Console wire contract：统一 canonical Endpoint RPC/SSE 名称与旧别名规范化，新增共享 `ConsoleEndpointSummary`、EndpointManagement 能力词汇和方法派生能力清单。Plugin Runtime Host 与 legacy Host 现在都会在 `endpoint.list` / `endpoint.info` 返回 `managementCapabilities`，Console SDK 与官方 UI 不再按适配器名称猜测管理能力。

  发布时必须同时发布 `@zhin.js/console-protocol` 与 `@zhin.js/client`；Client 从既有 protocol 运行时依赖重导出协议常量、规范化函数和 Endpoint wire 类型。

### Patch Changes

- 5849336: 修复 console hooks 自动加载的零退避死循环：`useConfig` / `useConfigYaml` / `useFiles` / `useEnvFiles` / `useDatabase` 在 RPC 失败时会以全速反复请求 `/api/console/request`（状态为空 → effect 立即重试）。新增 `useAutoLoadOnce`：每次连接会话对同一 key 只自动加载一次，断连重置，手动重试仍可用。
- Updated dependencies [ac9da66]
  - @zhin.js/console-protocol@1.1.0
  - @zhin.js/contract@1.0.5

## 2.0.6

### Patch Changes

- @zhin.js/contract@1.0.4

## 2.0.5

### Patch Changes

- 872c583: Slack 适配器 Phase 1/2：mrkdwn 出站、长消息切分、斜杠/按钮 ephemeral 反馈、入站 mrkdwn→Markdown、editMessage 对齐 core。

  Logger 表格日志与 string-width 列宽；Agent AI Handler 框线表格与 introspection/MCP 导出；Core side-event 归一化；Schedule 时区规划；多适配器 side-event 与 API surface 更新。

- 872c583: fix: 代码格式优化
- Updated dependencies [872c583]
- Updated dependencies [872c583]
  - @zhin.js/contract@1.0.3

## 2.0.4

### Patch Changes

- 5cc9c03: fix: ai 优化
- Updated dependencies [5cc9c03]
  - @zhin.js/contract@1.0.2

## 2.0.3

### Patch Changes

- 2ef4896: fix: 更新概念 Bot=>Endpoint,已适配后续更多的业务场景;统一角色权限

## 2.0.2

### Patch Changes

- c8f8207: fix: 修复内存泄露问题
- Updated dependencies [c8f8207]
  - @zhin.js/contract@1.0.1

## 2.0.1

### Patch Changes

- c78d2cd: fix: cli 更新,文档更新

## 1.1.4

### Patch Changes

- 7e14f8d: fix: 统一发个版,优化一些列安全问题
- Updated dependencies [7e14f8d]
  - @zhin.js/console-types@0.1.5

## 1.1.3

### Patch Changes

- f19d2e0: fix: remove multiple runtime support
- Updated dependencies [f19d2e0]
  - @zhin.js/console-types@0.1.4

## 1.1.2

### Patch Changes

- 775427e: fix: edge 支持
- Updated dependencies [775427e]
  - @zhin.js/console-types@0.1.3

## 1.1.1

### Patch Changes

- 32049f5: fix: init publish
- Updated dependencies [32049f5]
  - @zhin.js/console-types@0.1.2

## 1.1.0

### Minor Changes

- Remote Console 与 Host 分离：zhin 主仓仅保留 Console **API**，静态 UI 迁至独立仓库 [zhinjs/console](https://github.com/zhinjs/console)。

  ### @zhin.js/console-core (major)

  - 移除 `./browser` 导出；包仅含 Node 侧 PageManager、`/entries`、`/@dev`、`/esm` 打包管线。
  - 不再依赖 `console-app` 内置壳；`registerBuiltinAppShellServer` 已删除。

  ### @zhin.js/client (minor)

  - 合并原 `@zhin.js/console-core/browser` 能力：`loadConsoleEntries`、`apiFetch`、`getApiBase`、`createRegistryStore` 等。
  - Remote Console UI 应依赖本包 + `zhin-console` 静态站，勿再 `import from '@zhin.js/console-core/browser'`。

  ### @zhin.js/console (major)

  - Host 默认 **api_only**（`serveClientHost: false`），不再捆绑 Farm 静态页。
  - 移除对 `@zhin.js/console-app` 的依赖；`PageManager` 的 esbuild 解析根目录改为机器人项目根（`ZHIN_PROJECT_ROOT` / `cwd`）。
  - 删除 `plugins/services/console/client` 内置 UI 源码（已迁至 zhin-console）。

## 1.0.18

### Patch Changes

- e28fd7c: fix: 重新发版
- Updated dependencies [e28fd7c]
  - @zhin.js/console-core@0.1.1
  - @zhin.js/console-types@0.1.1

## 1.0.17

### Patch Changes

- 4304825: fix: 重新发版

## 1.0.16

### Patch Changes

- 9577eba: fix: tool 收集 bug,升级 ts 到 6.0.2

## 1.0.15

### Patch Changes

- c212bf7: fix: 适配器优化

## 1.0.14

### Patch Changes

- 16c8f92: fix: 统一发一次版

## 1.0.13

### Patch Changes

- bb6bfa8: chore: 控制台路由 key、client tsc、页面模块化拆分；client/satori 的 clean 与构建产物约定对齐

## 1.0.12

### Patch Changes

- 353de3d: fix: 控制台优化

## 1.0.11

### Patch Changes

- 72ec4ba: fix: 新增插件,控制台调优

## 1.0.10

### Patch Changes

- 05a514d: fix: ai 增强,cli 增强

## 1.0.9

### Patch Changes

- 106d357: fix: ai

## 1.0.8

### Patch Changes

- 26d2942: fix: ai
- 6b02c41: fix: ai

## 1.0.7

### Patch Changes

- f9faa1d: fix: test release

## 1.0.6

### Patch Changes

- d16a69c: fix: test trust publish

## 1.0.5

### Patch Changes

- c490260: fix: 更新脚手架结构,优化包依赖

## 1.0.4

### Patch Changes

- 551c4d2: fix: 插件支持配置文件读取,优化 test 用例

## 1.1.0 (2024-10-22)

### Major Features

- ✨ **插件配置系统** - 基于 Schema 的自动化配置表单

  - 完整支持 15 种 Schema 数据类型
  - 智能 UI 组件自动选择
  - 支持任意深度的嵌套结构
  - 实时配置读取和保存

- 🏗️ **组件模块化重构**
  - PluginConfigForm 拆分为 8 个模块（17 个独立渲染器）
  - 职责单一，易于测试和扩展
  - 向后兼容，使用方式不变

### Improvements

- 🎨 表单布局优化

  - 使用 ScrollArea 控制高度
  - 使用 Accordion 折叠复杂字段
  - 统一组件尺寸（size="1"）
  - 智能分组（简单字段 vs 复杂字段）

- 📝 文档完善
  - 新增 `DEVELOPMENT.md` 开发文档
  - 更新 `README.md` 添加配置系统说明
  - 详细的 API 参考和最佳实践

### Bug Fixes

- 🐛 修复 Schema 格式兼容性问题（dict vs properties）
- 🐛 修复嵌套字段状态管理问题
- 🐛 修复 definitions 字段名称问题

## 1.0.3

### Patch Changes

- c2d9047: fix: 重复插件 bug
- c2d9047: fix: 优化中间件逻辑
- b213bbc: fix: 更新 kook 报错

## 1.0.2

### Patch Changes

- d291005: fix: 更新 cli,更新 http

## 1.0.1

### Patch Changes

- 727963c: fix: 修复 sqlite 数据错误;优化 console 展示
