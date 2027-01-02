# @zhin.js/plugin-ledger

## 1.0.35

### Patch Changes

- Updated dependencies [01f939e]
  - @zhin.js/console@3.2.6

## 1.0.34

### Patch Changes

- b7054e4: Upgrade C-end chat experience across reminder, game-hub, and ledger plugins:
  - `@zhin.js/plugin-reminder`: add one-tap interactive Snooze 10m and Cancel buttons to `remind list` with strict owner verification and full plain-text fallback.
  - `@zhin.js/plugin-game-hub`: add clickable game launcher buttons to the `games` / `游戏大厅` listing that dispatch game quick-start commands while keeping plain-text fallback intact.
  - `@zhin.js/plugin-ledger`: render visual spending summary cards (`segment.html` with `@zhin.js/components`) for `ledger-stats`, `ledger-month`, and `ledger-week` in private chats while preserving exact plain-text fallback and group privacy.
- Updated dependencies [bb8e1a0]
- Updated dependencies [3fe97c4]
  - @zhin.js/components@1.2.9

## 1.0.33

### Patch Changes

- Updated dependencies [266f756]
- Updated dependencies [4b31380]
  - @zhin.js/console@3.2.5
  - @zhin.js/tool@1.1.43
  - @zhin.js/skill@1.1.38

## 1.0.32

### Patch Changes

- Updated dependencies [f3d8023]
  - @zhin.js/console@3.2.4
  - @zhin.js/skill@1.1.37
  - @zhin.js/tool@1.1.42

## 1.0.31

### Patch Changes

- a596d27: 官方插件的回复不再按消息模板展开：回复里带的用户输入和外部接口文字按原文发出。

  - `definePlugin()` 新增 `messageTemplates`（默认 `true`）；写 `false` 后该插件发出的所有文字按原文发送。除 `group-suite` 外的官方插件都已关闭。
  - 命令报错、`UserFacingError` 文字、菜单提示、会话管理和功能设置命令的回复，以及定时任务中除 `template` 模式外的输出，都按原文发送；Agent 的 `thinkingMessage` 与 `errorTemplate` 也不再展开 `${…}`（`{error}` 照常替换）。
  - 出站中间件改写消息并加入组件时，已经展开过的文字不再被二次展开。
  - 新增 `literalText()`；`zhin new` 生成的插件默认带 `messageTemplates: false`。
  - 需要同时升级 `zhin.js` 和插件才会生效。仍使用模板的第三方插件，回复里引用的外部文字要用 `untrustedContent()` 单独分段，或关闭模板。
  - @zhin.js/console@3.2.3
  - @zhin.js/skill@1.1.36
  - @zhin.js/tool@1.1.41

## 1.0.30

### Patch Changes

- 9255720: chore(deps): develop and test with Vitest 5; no runtime change
  - @zhin.js/console@3.2.2
  - @zhin.js/skill@1.1.35
  - @zhin.js/tool@1.1.40

## 1.0.29

### Patch Changes

- @zhin.js/console@3.2.1
- @zhin.js/skill@1.1.34
- @zhin.js/tool@1.1.39

## 1.0.28

### Patch Changes

- b9c4e0c: `@zhin.js/page` and `@zhin.js/layout` are merged into `@zhin.js/console` and removed. Their providers are now the named providers `page` and `layout` of `@zhin.js/console` (subpaths `@zhin.js/console/feature/page` and `@zhin.js/console/feature/layout`, Node only): reference them as `{ "package": "@zhin.js/console", "feature": "page" }` in `zhin.features`, and import `definePage` from `@zhin.js/console/plugin` (`zhin doctor` / `zhin migrate` rewrite `@zhin.js/page` imports there). The wire-contract entries (`@zhin.js/console`, `/plugin`, `/entries`) still import nothing; only the `/feature/*` subpaths use `@zhin.js/kernel`, now the package's single dependency.

  Official plugins and adapters with Console pages depend on `@zhin.js/console` instead of the two removed packages, and new projects from `create-zhin-app` no longer install them.

- a0b9ba5: `@zhin.js/schedule-feature` is merged into `@zhin.js/core` and removed. `defineSchedule` and the rest of its exports now come from `@zhin.js/core/feature/schedule` (`zhin.js/schedule` is unchanged), and the schedule Feature provider is the named provider `schedule` of `@zhin.js/core`: reference it as `{ "package": "@zhin.js/core", "feature": "schedule" }` in `zhin.features`, or omit `features` and let a `schedules/` directory infer it. Convention inference, `zhin create`, `zhin plugin check` and `zhin doctor` / `zhin migrate` (retired-package list) follow the new reference.

  A plugin with a `schedules/` directory and no `zhin.features` list now needs `@zhin.js/core` as a dependency (or optional peer) instead of `@zhin.js/schedule-feature`; a plugin that still depends only on the removed package fails to load with a missing-dependency error, and `zhin doctor` names the fix. Root apps need nothing: they get the schedule provider through `zhin.js`.

- ece0786: Make the official plugins survive offline accounts and stalled services. Proactive pushes that find their account offline are kept and delivered once it is back (`DeliveryRetryQueue` and `isOfflineDeliveryError`, new in `@zhin.js/kernel` / `zhin.js`); reminders and administrator RSS tasks stay scheduled instead of failing. Calendar, lottery and process-monitor requests are bounded in time. `b23.tv` links produce posters again, clean restarts are no longer counted as crashes, the repeater and keyword replies no longer swallow commands, and 60s failures tell the user the reason.
- Updated dependencies [b9c4e0c]
- Updated dependencies [3fb6992]
  - @zhin.js/console@3.2.0
  - @zhin.js/tool@1.1.38
  - @zhin.js/skill@1.1.33

## 1.0.27

### Patch Changes

- Updated dependencies [685715d]
  - @zhin.js/tool@1.1.37
  - @zhin.js/page@1.3.12
  - @zhin.js/skill@1.1.32

## 1.0.26

### Patch Changes

- e549854: `@zhin.js/console-protocol`, `@zhin.js/console-contract` and `@zhin.js/contract` are merged into `@zhin.js/console` (3.1.0; the name's 3.0.x releases were an early Console service plugin): the wire contract is the main entry, the plugin Page / Layout contract is `@zhin.js/console/plugin`, and the browser entry registration types are `@zhin.js/console/entries` (the `SIDE_EVENT_*`, `INBOX_RPC` and `ENDPOINT_RPC` re-exports are gone; import them from `@zhin.js/console`). `@zhin.js/console-ui` is published as `@zhin.js/ui` with the same API and subpaths; change plugin `peerDependencies` too. The remote Console updates separately from projects: the UI library registers itself under both `@zhin.js/ui` and the old `@zhin.js/console-ui` shared-module id, and newly built plugin pages fall back to the old id on a Console that has not updated yet. Plugin page sources must import `@zhin.js/ui` and `@zhin.js/console/plugin` to build with this `@zhin.js/pagemanager`. `zhin doctor` and `zhin migrate` list the four old packages and point at each import to rewrite.
- 9d62ed9: Implement zero-dependency isomorphic `next-intl`-style multi-language i18n across Node and Browser (ADR 0071):

  - Open BCP-47 `Locale` (`BuiltInLocale | (string & {})`) with deterministic fallback chains (`zh-HK → zh-TW → zh-CN → en`, `ja-JP → ja → zh-CN → en`, etc.)
  - Nested JSON namespaces, lightweight single-pass ICU `{var}` / `plural` / `select` formatting, and native `Intl` formatters (`createTranslator`, `createFormatter`, `formatMessage`)
  - React `IntlProvider`, `useTranslations` (static + lazy per-locale loaders), `useCurrentLocale`, and `useFormatter` in `@zhin.js/client`
  - Full zero-legacy migration of all server `createMessages` and browser `useLocale` call sites across the entire monorepo and removal of both legacy APIs

- b90c47d: Ledger Console page: subscribers shown by name instead of raw owner keys, language and "not sent yet" in words, report time as "every day 22:00", an operator can stop one person's daily report, and an empty state explaining how users subscribe. The manual "send today's reports" action now says how many were sent.
- Updated dependencies [e549854]
- Updated dependencies [43ce5b6]
- Updated dependencies [4871da2]
- Updated dependencies [9d62ed9]
- Updated dependencies [eb31ec9]
- Updated dependencies [e0b49db]
  - @zhin.js/console@3.1.0
  - @zhin.js/page@1.3.11
  - @zhin.js/skill@1.1.31
  - @zhin.js/tool@1.1.36

## 1.0.25

### Patch Changes

- Updated dependencies [075ecc7]
  - @zhin.js/console-contract@1.5.3
  - @zhin.js/page@1.3.10
  - @zhin.js/skill@1.1.30
  - @zhin.js/tool@1.1.35

## 1.0.24

### Patch Changes

- 6f49f4f: Second-wave V8 heap memory optimizations:
  - Emit pure ASCII JS bundles (`charset: 'ascii'`) so V8 stores `Script.source` as 1-byte Latin1 instead of 2-byte UTF-16 (~5–6 MB saved across Zhin packages).
  - Transpile local `.tsx`/`.jsx` files directly in `@zhin.js/runtime`'s shared ESM loader hook without `tsx/esm/api` namespace cloning (`?tsx-namespace=...`), eliminating duplicate `node_modules` loading and inline base64 source map bloat (~8–12 MB saved).
  - Bundle the remaining 7 core packages (`@zhin.js/database`, `@zhin.js/adapter`, `@zhin.js/command`, `@zhin.js/host-http`, `@zhin.js/gateway`, `@zhin.js/runtime`, `@zhin.js/plugin-runtime`) with `bundle-package.mjs` (~4–5 MB saved).
  - @zhin.js/page@1.3.9
  - @zhin.js/skill@1.1.29
  - @zhin.js/tool@1.1.34

## 1.0.23

### Patch Changes

- 2a9d269: 大幅降低生产实例 V8 堆内存基线占用：
  - 核心包与官方插件打包脚本（`scripts/bundle-package.mjs`）开启完整 `minify`（空白、语法与标识符压缩）并移除 `keepNames` 与注释，保留外部 `.map` source map 供排错还原；新增对官方插件约定目录入口（`plugin.ts`、`commands/`、`adapters/` 等）及 `--entry` 独立子进程脚本的自动支持。
  - 将 `@zhin.js/core`、`@zhin.js/ai`、`zhin.js` 以及全部 57 个官方插件接入 `bundle-package.mjs`，并同步在 `scripts/build-plugin-runtime-entries.mjs` 中为全部官方插件的运行时入口开启 `minify` 与外部 `.map`。
  - `@zhin.js/plugin-idiom-chain` 与 `@zhin.js/plugin-word-riddle` 改为首次使用指令时按需懒加载词典/字库，并支持 30 分钟空闲自动释放缓存池，消除启动即常驻的 ~16.7 MB / 35.6 万个词典活对象。

## 1.0.22

### Patch Changes

- @zhin.js/page@1.3.8
- @zhin.js/skill@1.1.28
- @zhin.js/tool@1.1.33

## 1.0.21

### Patch Changes

- @zhin.js/page@1.3.7
- @zhin.js/skill@1.1.27
- @zhin.js/tool@1.1.32

## 1.0.20

### Patch Changes

- 1b9ac0f: Trim verbose config schema descriptions and Console page copy across official plugins and shared runtime framework fields (`commandNamespace`, `disabledCommands`).
- Updated dependencies [853b6ff]
  - @zhin.js/tool@1.1.31
  - @zhin.js/page@1.3.6
  - @zhin.js/skill@1.1.26

## 1.0.19

### Patch Changes

- @zhin.js/page@1.3.5
- @zhin.js/skill@1.1.25
- @zhin.js/tool@1.1.30

## 1.0.18

### Patch Changes

- @zhin.js/page@1.3.4
- @zhin.js/skill@1.1.24
- @zhin.js/tool@1.1.29

## 1.0.17

### Patch Changes

- Updated dependencies [69ce81c]
  - @zhin.js/console-contract@1.5.2
  - @zhin.js/page@1.3.3

## 1.0.16

### Patch Changes

- 6fdf09d: - 统一调度能力与 CLI 收口：整合 `schedule` 调度体系，新增确定性模板/工具定时任务执行、安全 `${...}` 模板表达式求值与系统运行属性暴露，精简 CLI 重复子命令。
  - 极简插件与命令开发语法糖：支持省略 `definePlugin` 的单文件顶层声明与 `command`/`component`/`handler`/`middleware`/`schedule`/`tool` 极简写法，补全完整类型推导，同步适配 `@zhin.js/testing`。
  - 修复群聊交互超时残留问题：超时或结算后的数字文本交互立即清理并重置编号，避免无关群消息反复触发「交互已过期」。
  - 全面升级 `/chat` 沙盒与内置插件 Console 页面：提供 `/chat` 路由与 WS 别名、行内所见即所得 Markdown 编辑器与前缀指令面板、三标签吸顶调试抽屉、诊断深链、账号卡片快捷会话入口与 Fresh Airy Cyan-Teal 视觉体系。
- Updated dependencies [6fdf09d]
- Updated dependencies [f87c94a]
  - @zhin.js/tool@1.1.28
  - @zhin.js/skill@1.1.23
  - @zhin.js/page@1.3.2

## 1.0.15

### Patch Changes

- Updated dependencies [24de3f2]
  - @zhin.js/console-contract@1.5.1
  - @zhin.js/tool@1.1.27
  - @zhin.js/page@1.3.1

## 1.0.14

### Patch Changes

- @zhin.js/tool@1.1.26

## 1.0.13

### Patch Changes

- 00bebe8: 日期统一用 `formatDateTime`（zhinjs/zhin#1250 第 76 批）。不新增导出。

  - 修复：彩票插件的每日推荐、待评预测与"今天"判断，以及 B 站 `bili-login` 的登录过期日期，之前用 `toISOString()` 取 UTC 日期，北京时间 0–8 点会显示成前一天；现在按进程时区（`TZ`，否则系统时区）取日历日。彩票的 `predict_date` 也按同一时区记录，升级前在 0–8 点记下的待评预测仍是 UTC 日期。
  - 修复：Agent 的今日笔记文件 `data/memory/global/<YYYY-MM-DD>.md` 与好感度"每日增长上限"之前按 UTC 日，现在按进程时区的本地日（本地零点重置）。升级当天东八区 0–8 点会从前一天（UTC 日）的笔记文件切到本地日文件，此前这段时间写入的笔记留在前一天的文件里，不再作为"今日笔记"注入；好感度当日已用额度在升级后的第一次本地换日时重置一次。
  - 修复：日历插件创建全天事件时，Google（`date`）与 CalDAV（`VALUE=DATE`）之前取起止时刻的 UTC 日，配置时区在 UTC 以东时写成前一天；现在按插件配置的 `timezone` 取日期。Microsoft Graph 全天事件改为该日零点并带配置时区（之前是 UTC 时刻，非零点）。定时事件不变。
  - 文档：彩票 README 与生产部署文档说明按进程时区取日的功能，Docker 部署需设置 `TZ`（如 `TZ=Asia/Shanghai`）。
  - 显示改为仓库统一的 `YYYY-MM-DD HH:mm:ss`：`schedule_add` 一次性任务的执行时间（之前 `zh-CN` 本地格式）、RSS 预览条目时间（之前随语言变化，无法解析的日期原样显示）、GitHub `whoami` 的绑定时间、提醒任务详情（之前 `dateStyle: 'short'`，仍用配置的时区）。地震事件时间输出不变，零点不再可能显示为 `24`。
  - 记账、答案之书、进程监控与会话提醒的日期键改用 `formatDateTime`，输出不变。

- Updated dependencies [49f9042]
  - @zhin.js/console-contract@1.5.0
  - @zhin.js/page@1.3.0
  - @zhin.js/tool@1.1.25
  - @zhin.js/skill@1.1.22

## 1.0.12

### Patch Changes

- 2f49a9c: 读取外部内容后的高危动作确认按类别分级，第一方声明 `readOnly` 的工具结果算受信输出（#1250 第 53 批，[ADR 0067](https://github.com/zhinjs/zhin/blob/main/docs/adr/0067-high-risk-confirm-tiers.md)）。

  - `ai.agent.injectionGuard.confirmHighRisk` 改为按类别分级：执行命令 `shell`、写文件 `fileWrite`（新增类别）、外发 / 跨会话发送 `outbound`、修改配置 `config`、定时任务 / 提醒 `schedule`，每类可设 `off` / `untrusted_content` / `any_content` / `always`。默认 `schedule: untrusted_content`，其余 `any_content`。
  - 工具结果的来源判定：第一方插件（包名为 `zhin.js` 或在 `@zhin.js/` 作用域下）声明了有效 `readOnly: true`（无 `risk: 'dangerous'`、无 `riskCategory`、名称不属于高危类别）、且不是 MCP 工具、没有 `external_content` 标签的工具，其结果算**受信输出**；MCP 工具（即使上游 `readOnlyHint: true`）、网页、文件、记忆、子 Agent 报告、群聊背景仍算外部内容。
  - `@zhin.js/agent/config` 新增类型导出 `InjectionGuardConfig`、`ConfirmHighRiskSetting`、`HighRiskConfirmTiers`、`HighRiskConfirmLevel`（`injectionGuard.confirmHighRisk` 的配置形状）；`ZhinAgentConfig.injectionGuard` 改为 `InjectionGuardConfig`；`ToolCapability` 新增可选 `firstParty`；审批策略指纹 `APPROVAL_POLICY_REVISION` 升为 3（旧规则下被拒的调用会提示「策略已变更」）。级别解析、来源判定等函数属于内部实现，不对外导出。
  - `@zhin.js/runtime`：`host-config-schema.json` 中 `confirmHighRisk` 改为「字符串 | 按类别对象」，字符串新增 `always`，并去掉 `default`（让「没写」与「显式写了 `external_content`」可以区分）。
  - `@zhin.js/cli`：`zhin doctor`「审批渠道」一项按类别描述；所有类别都关闭时报 `warn` 并给出更窄的替代写法，部分关闭时列出关闭的类别，显式写了字符串 `external_content` 时提示迁移方式；默认说明里写明定时任务放宽的范围（只放宽创建，到点运行与预演仍按读过外部内容处理，`schedule_preview` 不放宽）；无法识别的级别（如 `Always`）或未知类别（如 `file_write`）报 `warn`。
  - 定时任务记住创建时的来源（ADR 0067 D2.1）：模型在读过任何内容（含受信输出）的回合里用 `schedule_add` / `schedule_preview` 建的任务带上 `ScheduleJob.provenance`，到点运行与预演一开始就按读过外部内容处理（来源 `scheduled_prompt`）；SQL 存储新增可空列 `provenance_json`（启动时自动给旧表补列），JSON 存储同样保存；没有该字段的旧任务按原行为运行。`schedule_preview` 至少按 `any_content` 确认。`@zhin.js/agent` 新增类型导出 `ScheduleJobProvenance`、`SchedulePreviewOptions`。
  - `confirmHighRisk` 的解析改为幂等：已解析的策略（`file_write` 键）再解析一次不再把 `always` / `off` 改回默认值。
  - 官方插件：`@zhin.js/plugin-60s` 的天气、汇率、金价、油价、摸鱼日历工具补 `readOnly: true`，其中摸鱼日历、油价、金价原样拼接上游自由文本，另加 `external_content`（不算受信输出）；`@zhin.js/plugin-ledger` 的 `ledger_list`、`ledger_summary` 加 `external_content`（分类名、备注是以前回合写入的文本）；`@zhin.js/adapter-qq` 的群信息 / 群成员 / 禁言列表 / 黑名单 / 加群申请 / 会话信息工具与 `@zhin.js/plugin-content-moderation` 的 `moderation_check` 补 `external_content` 标签（返回他人可写的文本，不算受信输出）。

  **兼容性**：原来的字符串写法照旧可用——`external_content` 保持原来的严格程度（映射为所有类别 `any_content`，不享受定时任务的放宽，并同样覆盖新增的写文件类别），`off` 映射为所有类别 `off`，新增的 `always` 映射为所有类别 `always`；无法识别的值按 `any_content` 处理。已有的显式配置都不会被放宽。

  **行为变化**：

  - 默认配置（不写 `confirmHighRisk`）下，「查天气 + 建提醒」不用再确认：只读过第一方只读工具的结果后建定时任务 / 提醒，不确认、也不会因为没有确认渠道或无人值守而被拒。读过网页、MCP 结果、文件内容等外部内容后建提醒仍要确认；执行命令、写文件、外发、改配置在读过任何内容（含受信输出）后仍要确认。
  - 收紧：写文件新增为高危类别，读过任何内容后要确认，无人值守回合中直接拒绝；已有的「读网页后写文件」的无人值守任务会被拒绝，需要恢复原行为可设 `confirmHighRisk: { fileWrite: off }`。
  - 收紧：模型在读过任何内容（网页，或天气这类受信输出）之后新建的定时任务，每次到点运行时写文件、外发、改配置、执行命令都会被拒绝（无人值守，审核 Agent 不能放行），任务记为 `degraded`；需要无人值守写文件 / 外发的任务请在 Console 创建。`schedule_preview` 不享受定时任务的放宽：读过任何内容后预演要确认，预演回合同样带着来源运行。
  - 收紧：`@zhin.js/plugin-60s` 的摸鱼日历、油价、金价与 `@zhin.js/plugin-ledger` 的账目列表 / 汇总算外部内容：读过它们之后建定时任务也要确认（无确认渠道或无人值守时拒绝）。
  - 收紧：工具失败的文本也算来源（ADR 0067 D1 第 5 条）。工具抛出的错误（如 `web_fetch` 的 `HTTP 503: <服务端给的原因短语>`、MCP 服务端的 JSON-RPC 错误消息）、返回的 `{ error }` 或 MCP `isError` 结果会交给模型，以前抛错的路径不记来源；现在不在受信清单（`trustedOutputTools`、`trusted_output` 标签、harness 工具）里的工具失败一律记为外部内容，第一方受信工具的失败也不例外。随后建定时任务要确认，执行命令、写文件、外发、改配置照常确认，无人值守时拒绝。本地策略拒绝（网络白名单、MCP 权限）、回合取消与超时中止不计入。

## 1.0.11

### Patch Changes

- Updated dependencies [3cf5a4f]
  - @zhin.js/console-contract@1.4.0
  - @zhin.js/page@1.2.2
  - @zhin.js/skill@1.1.21
  - @zhin.js/tool@1.1.24

## 1.0.10

### Patch Changes

- c9187c2: 官方插件页面补充命令面板别名 `keywords`（ADR 0063 P3，中英文各一组，例如彩票推荐补「抽奖」「双色球」，飞书适配器补「飞书」/ `feishu`），Console 的命令面板可以按别名找到这些页面。
- Updated dependencies [8941172]
  - @zhin.js/console-contract@1.3.1
  - @zhin.js/page@1.2.1
  - @zhin.js/skill@1.1.20
  - @zhin.js/tool@1.1.23

## 1.0.9

### Patch Changes

- Updated dependencies [941d534]
  - @zhin.js/console-contract@1.3.0
  - @zhin.js/page@1.2.0
  - @zhin.js/tool@1.1.22

## 1.0.8

### Patch Changes

- e6d7cc1: 配置表单与插件显示名的多语言约定（#1250）：Schema 节点沿用已有的 `x-i18n`（`Schema#i18n()`），按 `zh-CN` / `en` 分别声明字段的 `title`、`description` 与 `enumLabels`；插件 `metadata`（`definePlugin` 或 `package.json#zhin.metadata`）新增可选的 `displayNameI18n: { 'zh-CN'?, en? }`，与 `displayName` 一样只能在一处声明，清单只接受这两个键且值必须是非空字符串。Console 插件列表（`/api/plugins`、插件详情）和 `feature.list` / `feature.matrix` 原样带出 `displayNameI18n`，由 Console 按界面语言选择（当前语言 → `en` → `displayName` → 实例 key）。没有这些字段时行为不变。

  官方插件补齐中英文配置字段标题与说明（group-suite、repeater、roulette、answers、calendar、ledger、reminder、rss、earthquake、bilibili、content-moderation、lottery、nettools、60s、process-monitor、activity-feedback）以及全部官方插件的中英文显示名。

- 9026329: 官方插件指令补中文名与本地化说明，并统一子命令写法（#1250）：游戏指令新增中文别名（猜数字、玩石头剪刀布、游戏大厅 / 游戏列表、玩二十一点、骰子对决、地牢远征、成语接龙、文字冒险、井字游戏、猜谜语、俄罗斯轮盘），中文菜单显示中文名，说明改为中文并附英文 `descriptionI18n`；连字符指令新增空格子命令写法并在菜单中显示（`rss add` / `rss list` …、`lottery today` …、`keyword add` / `stats week` …、`ledger add` …、`repeater status`、`process status`、`game stats` / `game ranking`、`bili draft list` / `bili login status` …、`juejin draft list` …），旧的连字符名称继续可用。`teach-list` 因 `teach <问题> <答案>` 接收自由文本而保留原名。

  过于通用的顶层指令增加带插件名的形式（旧名保留为别名）：二维码 `qrcode gen` / `生成二维码`、`qrcode scan` / `识别二维码`；短链 `生成短链 <url>`、`short expand <url>` / `还原短链 <url>`，菜单显示新形式。未配置指令前缀时日常群聊里的高频词不会被当成指令：不使用单独的「游戏」「二十一点」（也是时间）「石头剪刀布」「短链」「short」作别名。

  **升级注意**：新增的别名与项目里已有的同名指令（或其他插件的别名）冲突时，启动会以 `Duplicate Command route` 失败；可用 `disabledCommands` 停用其中一条，或用 `commandNamespace` 给插件指令加命名空间。

- 70ddaf4: 插件市场元数据（#1250 marketplace-metadata）：`package.json#zhin.metadata` 新增可选的 `descriptionI18n: { 'zh-CN'?, en? }`（本地化描述）与 `category`（`adapter`、`ai`、`admin`、`community`、`entertainment`、`game`、`information`、`moderation`、`service`、`utility` 之一），校验方式与 `displayNameI18n` 相同：只接受这两个语言键、值为非空字符串、分类必须在枚举内。这两个字段只能写在清单里，插件市场才能从发布的 `package.json` 读到。`@zhin.js/plugin-runtime` 导出 `PLUGIN_CATEGORIES`、`PLUGIN_CATEGORY_LABELS`、`informativeKeywords`、`packageAuthorName`、`readPluginMarketplaceMetadata` 等读取工具。

  市场读取侧：`/pub/marketplace/search` 带出 `displayNameI18n` / `descriptionI18n`，分类读声明的 `category`（旧索引的 `util` 等按别名映射），可选 `locale=zh-CN|en` 按语言解析显示名与描述，并按两种语言的名称与描述搜索；`/pub/marketplace/detail/*` 带出发布清单的显示名、描述翻译与分类。作者一律取 `author`（没有时取 `maintainers`），不再显示发布账号——此前 `plugins.json` 生成脚本优先读 `_npmUser`，CI 可信发布的包因此都显示为「GitHub Actions」。keywords 去掉 `zhin`、`zhin.js`、`bot` 等通用词后展示与参与搜索。`zhin search` / `zhin info` 同样显示中文描述、分类和维护者，`zhin info` 不再读不存在的 `zhin.displayName` / `zhin.category`。

  官方插件与适配器：显示名移到 `package.json#zhin.metadata`，补齐中英文描述、分类、3–6 个有信息量的 keywords，author 统一为 `{ name: "lc-cn", url: "https://github.com/zhinjs/zhin" }`（不再发布邮箱）；npm `description` 与英文描述一致。

- b56cca9: 定时任务（#1250）：`ScheduleJobRegistration` / `defineSchedule()` 新增可选 `title`、`titleI18n`、`kind`（`plugin-internal` 默认 / `user-task`）；实例 Schedule Host 记录每个任务最近一次实际执行的开始 / 结束时间与成功 / 失败（`lastRun`）。`schedule:list` / `cron:list` 的内存任务行新增可选 `kind`、`title`（按请求 `locale` 解析）、`titleI18n`、`displayName`、`lastExecutedAt`、`lastFinishedAt`、`lastDurationMs`、`lastStatus`、`lastError`，持久任务行新增 `kind: 'user-task'`。官方插件的内部轮询任务补中文标题。
- Updated dependencies [b08cff2]
  - @zhin.js/console-contract@1.2.0
  - @zhin.js/page@1.1.20
  - @zhin.js/skill@1.1.19
  - @zhin.js/tool@1.1.21

## 1.0.7

### Patch Changes

- @zhin.js/page@1.1.19
- @zhin.js/skill@1.1.18
- @zhin.js/tool@1.1.20

## 1.0.6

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

- fd22375: 修复功能分层配置（ADR 0050 / 0055）审查发现的问题：

  - 覆盖校验：值为 `null` 的键（显式清空）不再绕过字段白名单，下级层不能借此清掉仅全局字段，嵌套清空也必须指向 Schema 中存在的字段。
  - 环境变量引用：聊天自助在任何层级都拒绝写入 `${…}` / `env://`；Console 的 `feature.set-override` 只允许具备 `ops.env.write` 的用户写入，防止借 `feature.configure` 读取密钥。
  - 会话覆盖存储：数据库写入检查影响行数，0 行或并发插入同一键时重新加载并返回冲突；删除保留墓碑行，修订号单调递增（无 ABA）；Console 读取时节流重新加载以看到其他进程的写入；`feature.get` / `feature.conversations` 新增 `persistent`，非持久数据库在回复中提示重启后丢失。
  - Console：嵌套插件的开关沿祖先链计算锁定（409 `locked`）；会话键按各部分校验，不再限制总长 512；最近会话按事件 id 倒序扫描最近窗口并去重。
  - 推送门禁：管理员 RSS 任务按目标会话开关跳过并记录 `featureDisabled`；记账私信推送检查私聊会话开关；彩票推送目标先按 `AdapterIndex.resolve` 解析为账号再判断（`isEnabledFor` 新增 `{ endpoint: { adapter, endpointKey } }` 目标），无法解析时按原方式投递；活动反馈按事件携带的 `conversationRef`（Endpoint CapabilityId 与原始会话）判断。

- eae4ea8: 官方插件接入分层功能配置（ADR 0050 / 0055）：所有带配置 Schema 的官方插件都声明全部四级（全局 / 适配器 / 账号 / 会话），Console 的适配器、账号与会话页面都能开关它们；密钥、调度与全局资源类字段收窄为仅全局。answers 与 group-suite 可按会话覆盖字段并开放群内自助字段（答题超时、科目一开关；欢迎语、排行条数、教学冷却与分页），ledger 的 `reportWhenEmpty` 可按订阅者会话覆盖。主动推送在发送前按目标会话检查开关：提醒（含管理员提醒）、日历授权通知、地震速报、记账日报、彩票推送、B 站开播 / 动态推送、activity-feedback 的状态提示在已停用的账号或会话上不再发送；roulette 的超时扫描在已停用的会话里静默结束对局（不结算、不禁言、不发消息）。`@zhin.js/schema` 新增 `.fieldLevels(levels)` 用于收窄单个字段的层级；`@zhin.js/testing` 的假插件上下文提供 `isEnabledFor` / `configFor`（`feature` 选项可模拟按会话停用与字段覆盖）。
- 5cd9d3d: 插件权限按级别授予内置角色，插件 Console RPC 按方法鉴权（ADR 0049 修订）

  - console-protocol：插件权限（`<plugin>:<action>`）分为 read / operate / manage 三级，可在 `definePluginConsoleRpc({ permissions })` 声明，未声明时按后缀推断；新增目录权限 `plugin.perms.read|operate|manage`：viewer 得到 read，operator 得到 read + operate，admin 与 owner 得到全部。
  - gateway / host-http：自定义角色与 API 令牌可以写入插件权限；`iam.roles.list` 返回各角色实际生效的插件权限与当前运行时的插件权限目录（`pluginPermissions`）；`/auth/me` 按已加载插件展开级别授予。
  - zhin.js：已登录用户与 API 令牌调用 `plugin.<id>.<method>` 时，按方法自身、所属页面或目录兜底权限逐一检查（此前只检查 `feature.view` / `feature.configure`，operator 可以审批 `ops:approve` 操作）；门禁放行但无插件分发器应答的请求一律拒绝并记审计。
  - adapter：账号类方法的授权目标与处理函数选择账号的方式一致（`consoleAccountTarget`，先看 `data.instanceId`），`id` / `instanceId` 不一致或放在 `data` 之外时拒绝，避免按一个账号授权、却操作另一个账号；适配器 / 账号作用域的绑定可满足目录与插件权限。
  - plugin-runtime：`definePluginConsoleRpc` 支持声明权限级别。
  - rss / reminder / ledger / calendar / qrcode / short-url：补充权限级别声明（写操作为 operate 级）。

- 68659cd: `zod` 改为运行时依赖（原为可选对等依赖）：插件运行时在启动时就会加载这些包的约定目录（Agent 工具、命令等），其中静态导入了 `zod`；生成的项目里没有安装可选对等依赖，启动会报 `Cannot find package 'zod'`。范围为 `^4.6.7`（已修复的版本）。
- Updated dependencies [e1fda87]
- Updated dependencies [120e225]
- Updated dependencies [c2bbdcf]
- Updated dependencies [fd055d2]
  - @zhin.js/console-contract@1.1.6
  - @zhin.js/skill@1.1.17
  - @zhin.js/tool@1.1.19
  - @zhin.js/page@1.1.18

## 1.0.5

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
  - @zhin.js/console-contract@1.1.5
  - @zhin.js/page@1.1.17
  - @zhin.js/skill@1.1.16
  - @zhin.js/tool@1.1.18

## 1.0.4

### Patch Changes

- cbf1fb1: Unify Console page blueprints (`definePageBlueprint`, `defineAdapterPage`, `defineCommentReviewPage`, `projectBlueprintToImCard`, `projectBlueprintToCliPanel`) into `@zhin.js/console-contract` and `@zhin.js/page`, add zero-esbuild pure Blueprint synthesis + static client bundle mounting to `@zhin.js/pagemanager`, remove `@zhin.js/client` (React 19) and `.tsx` from all 30 server-side plugins and adapters (including `bilibili` and `juejin`), and remove legacy Era-1 Koa `PageManager` code.
- Updated dependencies [cbf1fb1]
  - @zhin.js/console-contract@1.1.4
  - @zhin.js/page@1.1.16
  - @zhin.js/tool@1.1.17
  - @zhin.js/skill@1.1.15

## 1.0.3

### Patch Changes

- aa41889: Upgrade official business plugins with declarative Console pages & AI skills/tools, decompose core monolith modules, and polish scaffolding DX:

  - **Official Plugin Ecosystem Upgrade**: Add declarative Console pages (`pages/index/index.ts`), `definePluginConsoleRpc` handlers (`src/console.ts`), and progressive-disclosure AI skills/tools (`skills/<name>/tools/`) across `@zhin.js/plugin-ledger`, `@zhin.js/plugin-reminder`, `@zhin.js/plugin-rss`, `@zhin.js/plugin-calendar`, `@zhin.js/plugin-group-suite`, `@zhin.js/plugin-content-moderation`, `@zhin.js/process-monitor`, and `@zhin.js/plugin-game-hub`.
  - **Core Monolith Decomposition**: Decompose 9 core monolith modules (`agent-core-run.ts`, `full-agent-turn-engine.ts`, `ingress-route.ts`, `request.ts`, `root-runtime.ts`, `account-runtime.ts`, `page-renderer.ts`, `console-rpc.ts`, and `console-rest-pages.ts`) into cohesive, acyclic submodules (`< 620` lines each) while preserving 100% of public exports.
  - **Scaffolding & First-Screen DX**: Upgrade `create-zhin-app` and `@zhin.js/scaffold-wizard` to generate declarative `ConsolePageBlueprint` homepages and `definePluginConsoleRpc` status/ping endpoints in both `zh-CN` and `en`; upgrade `zhin new` (`@zhin.js/cli`) to include `pages/` and compile progressive-disclosure tools under `skills/**/tools/` and `agents/**/tools/`.

- Updated dependencies [6163abc]
- Updated dependencies [fed2c27]
- Updated dependencies [bc6ccb1]
- Updated dependencies [72b5a12]
- Updated dependencies [4427e72]
- Updated dependencies [22bd14a]
  - @zhin.js/client@1.1.25
  - @zhin.js/page@1.1.15
  - @zhin.js/tool@1.1.16
  - @zhin.js/skill@1.1.14

## 1.0.2

### Patch Changes

- 9cade30: 修复国际化调用链遗漏：Agent 审批、管理命令和错误反馈采用可信语言及实际命令前缀；游戏快捷帮助、工具反馈、平台默认卡片和后台通知贯通语言。协议即时回复复用受运行代约束的个人语言查询，业务验证支持不改变审批身份的双语展示元数据。

  AI 正文、进度与耗尽摘要统一优先遵从用户明确语言要求，再跟随实际输入；个人／项目语言仅作兜底，固定界面文案继续使用配置语言，不增加翻译调用。

  GitHub 工作区为 Git clone/pull/fetch/ls-remote 显式分隔选项与位置参数，保留仓库和分支校验；顺序写入 Bot 名称和邮箱，避免竞争同一配置文件锁。

- 53bc6a0: 官方工具插件与游戏支持中英文反馈、帮助和配置标签；提醒增加与中文对应的有限英文时间语法。聊天后台任务记录创建者当时语言，管理员任务记录项目语言，旧任务保持中文；多轮选择与游戏使用开始时语言，保留第三方内容和已生成报告。

## 1.0.1

### Patch Changes

- 58e5a7e: 记账在私聊中把用户真实的私聊会话保存到新表 `ledger_private_targets`（不改动已有的 `ledger_users`，已部署的数据库无需迁移），群聊私信与记账日报优先投递到该会话；Discord、飞书等私聊会话 ID 不等于用户 ID 的平台不再投递失败（尚未私聊过时仍回退到用户 ID）。
- fb222b0: 新增个人记账插件 `@zhin.js/plugin-ledger`：`记 <类别> <金额> [备注]` 记账（金额按整数分保存，拒绝负数与非法写法），`今日消费`/`本周消费`/`本月消费` 汇总与分类明细，`分类统计`、`账单`、`删账 <编号>`（只能删除自己的账目）。数据按适配器、Bot 账号与发送者隔离；群聊中不显示金额，优先私信，无法私信时隐藏金额。可用 `记账日报 开启` 订阅按配置时区与时间发送的每日私信日报。
