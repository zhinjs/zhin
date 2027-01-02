# @zhin.js/service-activity-feedback

## 1.1.78

### Patch Changes

- Updated dependencies [a0555ee]
  - @zhin.js/agent@1.12.14

## 1.1.77

### Patch Changes

- Updated dependencies [fa58a09]
  - @zhin.js/agent@1.12.13

## 1.1.76

### Patch Changes

- Updated dependencies [6e7c2b6]
  - @zhin.js/agent@1.12.12

## 1.1.75

### Patch Changes

- Updated dependencies [ddeea51]
  - @zhin.js/agent@1.12.11

## 1.1.74

### Patch Changes

- @zhin.js/agent@1.12.10

## 1.1.73

### Patch Changes

- @zhin.js/agent@1.12.9

## 1.1.72

### Patch Changes

- Updated dependencies [bef1abd]
- Updated dependencies [da745d6]
- Updated dependencies [0c1374f]
  - @zhin.js/agent@1.12.8

## 1.1.71

### Patch Changes

- Updated dependencies [266f756]
  - @zhin.js/agent@1.12.7

## 1.1.70

### Patch Changes

- Updated dependencies [78e7900]
- Updated dependencies [b457d14]
- Updated dependencies [92f1441]
- Updated dependencies [f6ddaef]
  - @zhin.js/agent@1.12.6

## 1.1.69

### Patch Changes

- a596d27: 官方插件的回复不再按消息模板展开：回复里带的用户输入和外部接口文字按原文发出。

  - `definePlugin()` 新增 `messageTemplates`（默认 `true`）；写 `false` 后该插件发出的所有文字按原文发送。除 `group-suite` 外的官方插件都已关闭。
  - 命令报错、`UserFacingError` 文字、菜单提示、会话管理和功能设置命令的回复，以及定时任务中除 `template` 模式外的输出，都按原文发送；Agent 的 `thinkingMessage` 与 `errorTemplate` 也不再展开 `${…}`（`{error}` 照常替换）。
  - 出站中间件改写消息并加入组件时，已经展开过的文字不再被二次展开。
  - 新增 `literalText()`；`zhin new` 生成的插件默认带 `messageTemplates: false`。
  - 需要同时升级 `zhin.js` 和插件才会生效。仍使用模板的第三方插件，回复里引用的外部文字要用 `untrustedContent()` 单独分段，或关闭模板。

- Updated dependencies [d6f6d7c]
- Updated dependencies [a596d27]
  - @zhin.js/agent@1.12.5

## 1.1.68

### Patch Changes

- Updated dependencies [1a88c34]
  - @zhin.js/agent@1.12.4

## 1.1.67

### Patch Changes

- 9255720: chore(deps): develop and test with Vitest 5; no runtime change
- Updated dependencies [311dd5b]
- Updated dependencies [8a98271]
- Updated dependencies [9255720]
  - @zhin.js/agent@1.12.3
  - @zhin.js/logger@1.3.4

## 1.1.66

### Patch Changes

- Updated dependencies [240a9df]
  - @zhin.js/logger@1.3.3
  - @zhin.js/agent@1.12.2

## 1.1.65

### Patch Changes

- @zhin.js/agent@1.12.1

## 1.1.64

### Patch Changes

- Updated dependencies [9f62aca]
- Updated dependencies [4dd97a6]
- Updated dependencies [fb3cc86]
- Updated dependencies [40d57ba]
- Updated dependencies [69de0ad]
- Updated dependencies [3fb6992]
- Updated dependencies [4c38c63]
- Updated dependencies [14027f4]
- Updated dependencies [a6781a9]
- Updated dependencies [6e27b87]
- Updated dependencies [4ef1136]
- Updated dependencies [d47ee5f]
  - @zhin.js/agent@1.12.0

## 1.1.63

### Patch Changes

- Updated dependencies [5a0774b]
  - @zhin.js/agent@1.11.23

## 1.1.62

### Patch Changes

- 9d62ed9: Implement zero-dependency isomorphic `next-intl`-style multi-language i18n across Node and Browser (ADR 0071):

  - Open BCP-47 `Locale` (`BuiltInLocale | (string & {})`) with deterministic fallback chains (`zh-HK → zh-TW → zh-CN → en`, `ja-JP → ja → zh-CN → en`, etc.)
  - Nested JSON namespaces, lightweight single-pass ICU `{var}` / `plural` / `select` formatting, and native `Intl` formatters (`createTranslator`, `createFormatter`, `formatMessage`)
  - React `IntlProvider`, `useTranslations` (static + lazy per-locale loaders), `useCurrentLocale`, and `useFormatter` in `@zhin.js/client`
  - Full zero-legacy migration of all server `createMessages` and browser `useLocale` call sites across the entire monorepo and removal of both legacy APIs

- Updated dependencies [4871da2]
- Updated dependencies [9d62ed9]
- Updated dependencies [d3c30b0]
- Updated dependencies [38a83ab]
  - @zhin.js/agent@1.11.22

## 1.1.61

### Patch Changes

- Updated dependencies [607e9b2]
- Updated dependencies [075ecc7]
  - @zhin.js/agent@1.11.21

## 1.1.60

### Patch Changes

- Updated dependencies [a16f4f9]
- Updated dependencies [3555eb1]
  - @zhin.js/agent@1.11.20

## 1.1.59

### Patch Changes

- @zhin.js/agent@1.11.19

## 1.1.58

### Patch Changes

- Updated dependencies [98ea627]
  - @zhin.js/agent@1.11.18

## 1.1.57

### Patch Changes

- Updated dependencies [e143522]
  - @zhin.js/agent@1.11.17

## 1.1.56

### Patch Changes

- @zhin.js/agent@1.11.16

## 1.1.55

### Patch Changes

- 6f49f4f: Second-wave V8 heap memory optimizations:
  - Emit pure ASCII JS bundles (`charset: 'ascii'`) so V8 stores `Script.source` as 1-byte Latin1 instead of 2-byte UTF-16 (~5–6 MB saved across Zhin packages).
  - Transpile local `.tsx`/`.jsx` files directly in `@zhin.js/runtime`'s shared ESM loader hook without `tsx/esm/api` namespace cloning (`?tsx-namespace=...`), eliminating duplicate `node_modules` loading and inline base64 source map bloat (~8–12 MB saved).
  - Bundle the remaining 7 core packages (`@zhin.js/database`, `@zhin.js/adapter`, `@zhin.js/command`, `@zhin.js/host-http`, `@zhin.js/gateway`, `@zhin.js/runtime`, `@zhin.js/plugin-runtime`) with `bundle-package.mjs` (~4–5 MB saved).
- Updated dependencies [6f49f4f]
  - @zhin.js/agent@1.11.15

## 1.1.54

### Patch Changes

- 2a9d269: 大幅降低生产实例 V8 堆内存基线占用：
  - 核心包与官方插件打包脚本（`scripts/bundle-package.mjs`）开启完整 `minify`（空白、语法与标识符压缩）并移除 `keepNames` 与注释，保留外部 `.map` source map 供排错还原；新增对官方插件约定目录入口（`plugin.ts`、`commands/`、`adapters/` 等）及 `--entry` 独立子进程脚本的自动支持。
  - 将 `@zhin.js/core`、`@zhin.js/ai`、`zhin.js` 以及全部 57 个官方插件接入 `bundle-package.mjs`，并同步在 `scripts/build-plugin-runtime-entries.mjs` 中为全部官方插件的运行时入口开启 `minify` 与外部 `.map`。
  - `@zhin.js/plugin-idiom-chain` 与 `@zhin.js/plugin-word-riddle` 改为首次使用指令时按需懒加载词典/字库，并支持 30 分钟空闲自动释放缓存池，消除启动即常驻的 ~16.7 MB / 35.6 万个词典活对象。
- Updated dependencies [2a9d269]
  - @zhin.js/agent@1.11.14

## 1.1.53

### Patch Changes

- @zhin.js/agent@1.11.13

## 1.1.52

### Patch Changes

- Updated dependencies [cc1d91f]
- Updated dependencies [cc2f07e]
- Updated dependencies [e9fd1cb]
- Updated dependencies [168cbd3]
  - @zhin.js/agent@1.11.12

## 1.1.51

### Patch Changes

- @zhin.js/agent@1.11.11

## 1.1.50

### Patch Changes

- @zhin.js/agent@1.11.10

## 1.1.49

### Patch Changes

- @zhin.js/agent@1.11.9

## 1.1.48

### Patch Changes

- Updated dependencies [88d7184]
- Updated dependencies [e0683da]
- Updated dependencies [01a94a5]
  - @zhin.js/agent@1.11.8

## 1.1.47

### Patch Changes

- 1b9ac0f: Trim verbose config schema descriptions and Console page copy across official plugins and shared runtime framework fields (`commandNamespace`, `disabledCommands`).
- Updated dependencies [280913a]
- Updated dependencies [8f962db]
- Updated dependencies [bf1cfd5]
- Updated dependencies [853b6ff]
- Updated dependencies [eea6c17]
- Updated dependencies [f34922b]
  - @zhin.js/agent@1.11.7

## 1.1.46

### Patch Changes

- Updated dependencies [8e5b96f]
- Updated dependencies [89790c2]
- Updated dependencies [bd3f014]
  - @zhin.js/agent@1.11.6

## 1.1.45

### Patch Changes

- @zhin.js/agent@1.11.5

## 1.1.44

### Patch Changes

- Updated dependencies [211a3ed]
- Updated dependencies [76d47ab]
- Updated dependencies [48d337a]
  - @zhin.js/agent@1.11.4
  - @zhin.js/logger@1.3.2

## 1.1.43

### Patch Changes

- Updated dependencies [fa908f4]
  - @zhin.js/agent@1.11.3

## 1.1.42

### Patch Changes

- Updated dependencies [6fdf09d]
- Updated dependencies [f87c94a]
  - @zhin.js/agent@1.11.2

## 1.1.41

### Patch Changes

- Updated dependencies [ba53bef]
- Updated dependencies [cc906ef]
- Updated dependencies [3cf69de]
- Updated dependencies [1641406]
- Updated dependencies [53ff3ec]
- Updated dependencies [0d3f57b]
- Updated dependencies [4bd27d8]
- Updated dependencies [1c7014e]
- Updated dependencies [dc9c02c]
- Updated dependencies [24de3f2]
- Updated dependencies [3759a1c]
- Updated dependencies [b499d3c]
  - @zhin.js/agent@1.11.1
  - @zhin.js/logger@1.3.1

## 1.1.40

### Patch Changes

- Updated dependencies [20aa347]
- Updated dependencies [8fb5872]
- Updated dependencies [99947de]
- Updated dependencies [d2ca29a]
- Updated dependencies [699da76]
- Updated dependencies [b483c83]
- Updated dependencies [c6edbc1]
- Updated dependencies [7572286]
- Updated dependencies [b947d1b]
  - @zhin.js/agent@1.11.0

## 1.1.39

### Patch Changes

- Updated dependencies [64612cf]
- Updated dependencies [0899424]
- Updated dependencies [ea1195f]
- Updated dependencies [4bb60d7]
- Updated dependencies [7f39b10]
- Updated dependencies [53d2523]
- Updated dependencies [637383b]
- Updated dependencies [50b577d]
- Updated dependencies [00bebe8]
- Updated dependencies [49f9042]
- Updated dependencies [a05eb73]
- Updated dependencies [ee51324]
- Updated dependencies [58ce469]
- Updated dependencies [d3aae4d]
- Updated dependencies [74eb13a]
- Updated dependencies [93c5172]
- Updated dependencies [45dcb9e]
- Updated dependencies [a5ac09e]
  - @zhin.js/agent@1.10.0

## 1.1.38

### Patch Changes

- Updated dependencies [dff78e6]
- Updated dependencies [23eb6ef]
- Updated dependencies [a4b52bd]
  - @zhin.js/agent@1.9.1

## 1.1.37

### Patch Changes

- Updated dependencies [7131501]
- Updated dependencies [1414572]
- Updated dependencies [a73fd9c]
- Updated dependencies [c7f6285]
- Updated dependencies [2f49a9c]
- Updated dependencies [257d289]
  - @zhin.js/agent@1.9.0

## 1.1.36

### Patch Changes

- Updated dependencies [9ce43fe]
- Updated dependencies [49a1136]
- Updated dependencies [f5bf768]
- Updated dependencies [5cfb5d7]
- Updated dependencies [3b88aa7]
- Updated dependencies [c86e2f6]
- Updated dependencies [8c0d262]
- Updated dependencies [5889197]
- Updated dependencies [000bec6]
- Updated dependencies [cccf20f]
- Updated dependencies [a8377d4]
- Updated dependencies [4760a96]
- Updated dependencies [4bd5b64]
- Updated dependencies [14bf59c]
- Updated dependencies [2534b1d]
- Updated dependencies [14d752e]
- Updated dependencies [b944f80]
  - @zhin.js/agent@1.8.0

## 1.1.35

### Patch Changes

- Updated dependencies [a460a46]
- Updated dependencies [d216b84]
- Updated dependencies [f370ec5]
- Updated dependencies [e929d34]
- Updated dependencies [81d5fda]
- Updated dependencies [a7f3a7c]
- Updated dependencies [f145963]
- Updated dependencies [3c6fc08]
- Updated dependencies [fd06037]
- Updated dependencies [2ab7fb9]
  - @zhin.js/agent@1.7.0

## 1.1.34

### Patch Changes

- Updated dependencies [efa87bf]
- Updated dependencies [816c3f3]
- Updated dependencies [d21754f]
- Updated dependencies [d21754f]
  - @zhin.js/agent@1.6.0
  - @zhin.js/logger@1.3.0

## 1.1.33

### Patch Changes

- Updated dependencies [39db402]
- Updated dependencies [8bf8dfa]
- Updated dependencies [07f9d01]
- Updated dependencies [da9dc8a]
- Updated dependencies [5d90159]
- Updated dependencies [35e5d89]
- Updated dependencies [48fdf0d]
  - @zhin.js/agent@1.5.0
  - @zhin.js/logger@1.2.0

## 1.1.32

### Patch Changes

- e6d7cc1: 配置表单与插件显示名的多语言约定（#1250）：Schema 节点沿用已有的 `x-i18n`（`Schema#i18n()`），按 `zh-CN` / `en` 分别声明字段的 `title`、`description` 与 `enumLabels`；插件 `metadata`（`definePlugin` 或 `package.json#zhin.metadata`）新增可选的 `displayNameI18n: { 'zh-CN'?, en? }`，与 `displayName` 一样只能在一处声明，清单只接受这两个键且值必须是非空字符串。Console 插件列表（`/api/plugins`、插件详情）和 `feature.list` / `feature.matrix` 原样带出 `displayNameI18n`，由 Console 按界面语言选择（当前语言 → `en` → `displayName` → 实例 key）。没有这些字段时行为不变。

  官方插件补齐中英文配置字段标题与说明（group-suite、repeater、roulette、answers、calendar、ledger、reminder、rss、earthquake、bilibili、content-moderation、lottery、nettools、60s、process-monitor、activity-feedback）以及全部官方插件的中英文显示名。

- 70ddaf4: 插件市场元数据（#1250 marketplace-metadata）：`package.json#zhin.metadata` 新增可选的 `descriptionI18n: { 'zh-CN'?, en? }`（本地化描述）与 `category`（`adapter`、`ai`、`admin`、`community`、`entertainment`、`game`、`information`、`moderation`、`service`、`utility` 之一），校验方式与 `displayNameI18n` 相同：只接受这两个语言键、值为非空字符串、分类必须在枚举内。这两个字段只能写在清单里，插件市场才能从发布的 `package.json` 读到。`@zhin.js/plugin-runtime` 导出 `PLUGIN_CATEGORIES`、`PLUGIN_CATEGORY_LABELS`、`informativeKeywords`、`packageAuthorName`、`readPluginMarketplaceMetadata` 等读取工具。

  市场读取侧：`/pub/marketplace/search` 带出 `displayNameI18n` / `descriptionI18n`，分类读声明的 `category`（旧索引的 `util` 等按别名映射），可选 `locale=zh-CN|en` 按语言解析显示名与描述，并按两种语言的名称与描述搜索；`/pub/marketplace/detail/*` 带出发布清单的显示名、描述翻译与分类。作者一律取 `author`（没有时取 `maintainers`），不再显示发布账号——此前 `plugins.json` 生成脚本优先读 `_npmUser`，CI 可信发布的包因此都显示为「GitHub Actions」。keywords 去掉 `zhin`、`zhin.js`、`bot` 等通用词后展示与参与搜索。`zhin search` / `zhin info` 同样显示中文描述、分类和维护者，`zhin info` 不再读不存在的 `zhin.displayName` / `zhin.category`。

  官方插件与适配器：显示名移到 `package.json#zhin.metadata`，补齐中英文描述、分类、3–6 个有信息量的 keywords，author 统一为 `{ name: "lc-cn", url: "https://github.com/zhinjs/zhin" }`（不再发布邮箱）；npm `description` 与英文描述一致。

- Updated dependencies [19fe076]
- Updated dependencies [f560972]
- Updated dependencies [0e998fd]
- Updated dependencies [2e35f72]
- Updated dependencies [5232fd8]
- Updated dependencies [0e998fd]
- Updated dependencies [7126d03]
- Updated dependencies [9026329]
- Updated dependencies [ccab2c1]
- Updated dependencies [7cc703a]
- Updated dependencies [cca4427]
- Updated dependencies [0228fb2]
- Updated dependencies [4922472]
- Updated dependencies [704c7a4]
- Updated dependencies [f3910f1]
- Updated dependencies [f3910f1]
- Updated dependencies [b5884b3]
- Updated dependencies [9026329]
- Updated dependencies [b3ba941]
  - @zhin.js/agent@1.4.0

## 1.1.31

### Patch Changes

- Updated dependencies [ce8edf5]
  - @zhin.js/agent@1.3.1

## 1.1.30

### Patch Changes

- d80964d: 修复 1.2 发版撞号：`@zhin.js/core` 与 `@zhin.js/agent` 按 minor 升到 1.2.0 时，npm 上早已有同号的旧架构版本（core 1.2.0–1.5.16、agent 1.2.0–1.2.1），`changeset publish` 只提示 already published 就跳过，导致 `zhin.js@1.1.26` 等已发布的包依赖了旧 core / agent，启动时缺少 `CHAT_ROLES`。

  本次把 core 发为 1.6.0、agent 发为 1.3.0（npm 上第一个空闲的 minor），并重新发布所有直接依赖它们的包，让依赖版本与 peer 范围指向新版本（`^1.6.0` / `^1.3.0`，不再落进旧架构版本）。

- Updated dependencies [d80964d]
  - @zhin.js/agent@1.3.0

## 1.1.29

### Patch Changes

- fd22375: 修复功能分层配置（ADR 0050 / 0055）审查发现的问题：

  - 覆盖校验：值为 `null` 的键（显式清空）不再绕过字段白名单，下级层不能借此清掉仅全局字段，嵌套清空也必须指向 Schema 中存在的字段。
  - 环境变量引用：聊天自助在任何层级都拒绝写入 `${…}` / `env://`；Console 的 `feature.set-override` 只允许具备 `ops.env.write` 的用户写入，防止借 `feature.configure` 读取密钥。
  - 会话覆盖存储：数据库写入检查影响行数，0 行或并发插入同一键时重新加载并返回冲突；删除保留墓碑行，修订号单调递增（无 ABA）；Console 读取时节流重新加载以看到其他进程的写入；`feature.get` / `feature.conversations` 新增 `persistent`，非持久数据库在回复中提示重启后丢失。
  - Console：嵌套插件的开关沿祖先链计算锁定（409 `locked`）；会话键按各部分校验，不再限制总长 512；最近会话按事件 id 倒序扫描最近窗口并去重。
  - 推送门禁：管理员 RSS 任务按目标会话开关跳过并记录 `featureDisabled`；记账私信推送检查私聊会话开关；彩票推送目标先按 `AdapterIndex.resolve` 解析为账号再判断（`isEnabledFor` 新增 `{ endpoint: { adapter, endpointKey } }` 目标），无法解析时按原方式投递；活动反馈按事件携带的 `conversationRef`（Endpoint CapabilityId 与原始会话）判断。

- eae4ea8: 官方插件接入分层功能配置（ADR 0050 / 0055）：所有带配置 Schema 的官方插件都声明全部四级（全局 / 适配器 / 账号 / 会话），Console 的适配器、账号与会话页面都能开关它们；密钥、调度与全局资源类字段收窄为仅全局。answers 与 group-suite 可按会话覆盖字段并开放群内自助字段（答题超时、科目一开关；欢迎语、排行条数、教学冷却与分页），ledger 的 `reportWhenEmpty` 可按订阅者会话覆盖。主动推送在发送前按目标会话检查开关：提醒（含管理员提醒）、日历授权通知、地震速报、记账日报、彩票推送、B 站开播 / 动态推送、activity-feedback 的状态提示在已停用的账号或会话上不再发送；roulette 的超时扫描在已停用的会话里静默结束对局（不结算、不禁言、不发消息）。`@zhin.js/schema` 新增 `.fieldLevels(levels)` 用于收窄单个字段的层级；`@zhin.js/testing` 的假插件上下文提供 `isEnabledFor` / `configFor`（`feature` 选项可模拟按会话停用与字段覆盖）。
- Updated dependencies [53932e5]
- Updated dependencies [57c6cdc]
- Updated dependencies [e1fda87]
- Updated dependencies [571f5c6]
- Updated dependencies [a9c7a13]
- Updated dependencies [120e225]
- Updated dependencies [c2bbdcf]
- Updated dependencies [63595fc]
- Updated dependencies [fd055d2]
- Updated dependencies [fd22375]
- Updated dependencies [e0bc008]
- Updated dependencies [5cd9d3d]
- Updated dependencies [c2bbdcf]
- Updated dependencies [663473b]
- Updated dependencies [c606d51]
- Updated dependencies [de0f08c]
- Updated dependencies [1e54b1e]
  - @zhin.js/agent@1.2.0
  - @zhin.js/logger@1.1.3

## 1.1.28

### Patch Changes

- @zhin.js/agent@1.1.51

## 1.1.27

### Patch Changes

- Updated dependencies [8adce16]
  - @zhin.js/agent@1.1.50

## 1.1.26

### Patch Changes

- Updated dependencies [008ccad]
- Updated dependencies [a1f1028]
  - @zhin.js/agent@1.1.49

## 1.1.25

### Patch Changes

- 6347b19: ADR 0048 H2: delete the sub-agent runtime, `spawn_task`, deferred workers, detached tasks, the standalone `AIService.createAgent` / `runAgent` / `createAgentSession` loop and the `ai.subagent.*` / `subagent_*` events. `ai.agent.subagentTurnMode`, `maxParallelSubagents`, `subagentAutoContinue`, `subagentDirectImDelivery`, `subagentTools`, `subagentTurnWaitMs`, `subagentExecApprovalMode`, `workerExecApprovalMode`, `workerBaseTools`, `deferredAutoContinue`, `deferredAutoContinueMaxDepth` and `ai.agents.<name>.permission.task` now fail startup with a migration hint; declare collaboration in `agents/<name>/agent.json` instead.
- Updated dependencies [3a8504b]
- Updated dependencies [6347b19]
- Updated dependencies [c563f3b]
- Updated dependencies [bf00459]
- Updated dependencies [4e646a2]
- Updated dependencies [6163abc]
- Updated dependencies [8de6080]
- Updated dependencies [bc6ccb1]
- Updated dependencies [72b5a12]
- Updated dependencies [5ebef1a]
- Updated dependencies [3c3c1ee]
- Updated dependencies [8de6080]
- Updated dependencies [8de6080]
- Updated dependencies [aa41889]
- Updated dependencies [8de6080]
  - @zhin.js/agent@1.1.48

## 1.1.24

### Patch Changes

- 299863a: ADR 0044 C3: runtime consumers read capabilities instead of platform names. Scene facts (group info, member profile) are queried where the profile declares `scene.groupInfo` / `scene.memberProfile`; activity feedback (reaction, typing, status message, refresh interval, quote-only delivery) follows `feedback`, `actions.reaction` and `delivery.proactive` and the per-platform table is gone; large inline media is spooled only where `delivery.spool` is declared; the sandbox ingress and its console shell follow a new additive `runtime.sandbox` capability. `defineAgentTool` and Skill frontmatter accept `requiresCapabilities` (for example `actions.mute`), evaluated against the per-turn `TurnCapabilities`, so moderation tools disappear when the Bot is not an administrator and return when it is; the icqq/qq keyword boost in tool selection is removed and the icqq group-admin tools are tagged. The `icqq` command-line special case in the exec policy is now a generic `registerSensitiveExecCommand` rule registered by the icqq plugin. `EndpointCapabilities` gains a serializable per-kind `kinds` view. Adapters without a profile keep their previous behaviour (their derived profile also reads the management ports they implement).
- Updated dependencies [ebfdafb]
- Updated dependencies [57661f6]
- Updated dependencies [cbd3f14]
- Updated dependencies [299863a]
- Updated dependencies [aaa93d7]
- Updated dependencies [4fe49b5]
- Updated dependencies [17272ec]
- Updated dependencies [b652db3]
- Updated dependencies [0315ba0]
- Updated dependencies [e4d9538]
- Updated dependencies [be5c36e]
- Updated dependencies [5d12234]
- Updated dependencies [44a6456]
- Updated dependencies [8be6c23]
  - @zhin.js/agent@1.1.47

## 1.1.23

### Patch Changes

- Updated dependencies [b88e988]
- Updated dependencies [af8f803]
- Updated dependencies [26fda97]
- Updated dependencies [976886c]
- Updated dependencies [af8f803]
- Updated dependencies [032dc96]
  - @zhin.js/agent@1.1.46

## 1.1.22

### Patch Changes

- a9f4e48: PATCH COMPATIBILITY CUTOVER: this batch intentionally changes plugin APIs. The maintainer explicitly chose patch releases with declared version boundaries. Upgrade the complete tested dependency set; patch numbering does not promise compatibility with the removed interfaces.

  The first planned floors are zhin.js 1.1.19, Core 1.1.54, Adapter 1.1.26, FeatureKit 1.1.10, Plugin Runtime 1.1.18, Runtime/Isolate 1.1.16 and Agent 1.1.45. Keep old-interface plugins with the earlier locked stack until they are migrated. Adapter's independent Feature API changes from 1.0.0 to 2.0.0; official consumers declare ^2.0.0. Existing Feature API admission rejects explicitly incompatible ranges; omitted API metadata keeps its existing behavior and does not certify compatibility. Runtime engine and patch-only release gates remain unchanged.

  Use the native-Client Adapter target contract, canonical FeatureKit AdapterRegistry augmentation and named Endpoint control/management requests. Route message controls from canonical message/conversation refs; retain exact source authority and propagate caller/account/explicit-Root-stop cancellation. Replace removed Agent activity feedback exports with source-bound feedback. HMR pause/resume belongs to concrete plugin instances; plugins choose accepted-work policy without changing Controller commit/rollback authority. Cooperative worker/process control cancellation does not kill an isolate or reopen retired business admission.

  Provide authenticated historical-data preview, exact selected binding, transactional application, authoritative inspection and explicit resumption, including active games. Preserve before-images and journals; never replay an unconfirmed effect, infer an account from an alias, or reuse historical permission grants. Owner V2 approvals remain inactive legacy data, while new writes use V3. Rollback requires matching software, lockfile and verified data; installing old code alone cannot read a new V3 approval file. Conflicting after-images are never overwritten.

  See docs/plans/adapter-operation-version-boundaries.md and the Chinese/English upgrade guide for the complete version inventory, custom-plugin changes, acceptance and recovery sequence. These code and metadata changes do not authorize merging, publication, deployment, login, production migration or removal of installed workspace patches.

- Updated dependencies [a9f4e48]
- Updated dependencies [6749002]
- Updated dependencies [fc33495]
- Updated dependencies [2c3610a]
- Updated dependencies [4949b90]
- Updated dependencies [4c05a4e]
- Updated dependencies [4042a72]
- Updated dependencies [f8505b0]
- Updated dependencies [f1d4d66]
  - @zhin.js/agent@1.1.45

## 1.1.21

### Patch Changes

- Updated dependencies [c58c589]
  - @zhin.js/agent@1.1.44

## 1.1.20

### Patch Changes

- Updated dependencies [e0f991c]
- Updated dependencies [8846d5d]
- Updated dependencies [8c85a2b]
- Updated dependencies [2cc80df]
- Updated dependencies [97bf337]
- Updated dependencies [43560d0]
- Updated dependencies [1bf0253]
- Updated dependencies [ee9d38a]
- Updated dependencies [eb306e1]
- Updated dependencies [b76317d]
- Updated dependencies [c9775fb]
- Updated dependencies [5efb4e9]
- Updated dependencies [b5071e7]
- Updated dependencies [e23cabc]
- Updated dependencies [3c4178d]
- Updated dependencies [3fd758c]
- Updated dependencies [16896fe]
- Updated dependencies [825e4dc]
- Updated dependencies [f1eb75c]
- Updated dependencies [5621f75]
- Updated dependencies [88c82d0]
- Updated dependencies [e37f30f]
- Updated dependencies [2b8b408]
- Updated dependencies [4d728c0]
- Updated dependencies [eb8feeb]
- Updated dependencies [f0e1df7]
- Updated dependencies [7f34293]
- Updated dependencies [d9672ec]
- Updated dependencies [42e630d]
- Updated dependencies [1096173]
- Updated dependencies [24a2b71]
- Updated dependencies [119e9e6]
- Updated dependencies [8ce6cd2]
- Updated dependencies [f2bbab5]
- Updated dependencies [44eb3f8]
- Updated dependencies [ab2263a]
- Updated dependencies [dfa14b5]
- Updated dependencies [b223a51]
- Updated dependencies [d0e1fac]
- Updated dependencies [1ca669a]
  - @zhin.js/agent@1.1.43

## 1.1.19

### Patch Changes

- 66b6404: 让活动反馈、内容审核默认提示和后台任务通知保持发起操作或任务创建时的语言，并将语言沿现有 Host、精确投递目标与主动发送链传给适配器。

  显式配置的提示、用户及模型原文保持不变；审核默认提示仅在未配置模板时本地化，异步审核固定入队时语言，不修改审核规则、调度、权限或重试行为。

- Updated dependencies [5be6f3a]
- Updated dependencies [334e92d]
- Updated dependencies [0bdd5df]
- Updated dependencies [08e64de]
- Updated dependencies [291cf6e]
- Updated dependencies [ff87195]
- Updated dependencies [d6158d5]
- Updated dependencies [d507e5f]
- Updated dependencies [cffaa8f]
- Updated dependencies [a3b636d]
- Updated dependencies [08e64de]
- Updated dependencies [9cade30]
- Updated dependencies [53bc6a0]
- Updated dependencies [7595136]
- Updated dependencies [e7b72a4]
- Updated dependencies [66b6404]
- Updated dependencies [dcd4982]
- Updated dependencies [69f9ef6]
- Updated dependencies [9dfdaf4]
- Updated dependencies [a5f0381]
- Updated dependencies [17d1301]
- Updated dependencies [f821029]
  - @zhin.js/agent@1.1.42

## 1.1.18

### Patch Changes

- Updated dependencies [0dd657d]
  - @zhin.js/agent@1.1.41

## 1.1.17

### Patch Changes

- Updated dependencies [f98025b]
- Updated dependencies [66ec1a5]
- Updated dependencies [7d68df6]
- Updated dependencies [250b026]
- Updated dependencies [bf0fa9f]
- Updated dependencies [9bc3285]
- Updated dependencies [3326db3]
- Updated dependencies [e91235e]
- Updated dependencies [6da2bad]
- Updated dependencies [3781f1c]
  - @zhin.js/agent@1.1.40

## 1.1.16

### Patch Changes

- Updated dependencies [974fa85]
- Updated dependencies [deeb964]
- Updated dependencies [d9cc732]
- Updated dependencies [d3fc1a6]
- Updated dependencies [070bb6b]
  - @zhin.js/agent@1.1.39

## 1.1.15

### Patch Changes

- @zhin.js/agent@1.1.38

## 1.1.14

### Patch Changes

- Updated dependencies [6fdd30b]
- Updated dependencies [1a11207]
- Updated dependencies [a3ab153]
- Updated dependencies [61cca0b]
- Updated dependencies [e8f7309]
- Updated dependencies [ade0f33]
- Updated dependencies [d3563d9]
- Updated dependencies [b15c86b]
- Updated dependencies [3224ba3]
- Updated dependencies [f91cc89]
- Updated dependencies [1148821]
- Updated dependencies [4dd081c]
- Updated dependencies [c618eb7]
- Updated dependencies [a383380]
- Updated dependencies [b3bbada]
- Updated dependencies [12d9a03]
  - @zhin.js/agent@1.1.37

## 1.1.13

### Patch Changes

- 9816c18: 将应用插件装配改为 configVersion: 2：主配置 plugins 映射实例名到包，disable_plugins 控制启停，业务配置使用顶层同名块。package.json 继续保留 features、entry、engine 等包契约，并支持静态 displayName/icon。

  这是配置格式的破坏性更新：旧配置不能继续运行，请先停止 Bot，运行 `zhin migrate instances` 预览，再使用 `--apply` 转换；提供备份与中断继续/回滚，无法无损转换的嵌套、optional 和别名碰撞需人工迁移。Runtime、Console、CLI 与创建向导统一使用新声明。

  保留框架顶层 `menuKeyword` / `menuStyle`，通过当前 generation 的 Root 配置视图供 Command Feature 消费；严格校验和配置修改不会丢失菜单设置，子实例配置保持隔离。

- Updated dependencies [18de875]
  - @zhin.js/agent@1.1.36

## 1.1.12

### Patch Changes

- Updated dependencies [d033076]
  - @zhin.js/agent@1.1.35

## 1.1.11

### Patch Changes

- Updated dependencies [dd7f25f]
  - @zhin.js/agent@1.1.34

## 1.1.10

### Patch Changes

- 75e26a6: Raise the supported Node.js range to `>=22.19.0` (was `^20.19.0 || >=22.12.0`). `@zhin.js/ai` depends on undici 8, whose `engines` require Node >=22.19.0; on Node 20 it crashes at import (`webidl.util.markAsUncloneable is not a function`). CI already tests only Node 22 / 24 / 26. `zhin doctor`, `zhin new`, `zhin migrate` and `create-zhin-app` now check for and write the same range.
- fdc2148: Unblock external plugin authors.

  - Published manifests no longer expose the source-only `development` export condition (it pointed at `./src/*.ts`, which is not in the tarball, so Vitest 4 and other tools that enable `development` failed to import Zhin packages). Each package now carries `publishConfig.exports` without that condition; `pnpm publish` swaps it in when packing, and the monorepo keeps source-level development.
  - `zhin new` no longer crashes without arguments (uses inquirer `select` instead of the removed `list` prompt; same fix for `zhin onboard` and `zhin pub`). The generated package.json uses `^x.y.z` ranges derived from installed versions instead of `latest`, declares capability packages as optional peers (plus devDependencies for local tests) instead of dependencies, sets `zhin.entry` to `./plugin.js` and builds sibling JavaScript on `prepack`, fixes the adapter template test, and adds `--package-name`. `--skip-install` now also skips the project-root install.

- b947298: testing 新增类型化的假运行环境：`createFakePlugin` / `runPluginSetup` 提供真实 Scope 与内存版数据库、定时（可控时钟）、出站记录，`runCommand` / `runMiddleware` / `runHandler` 直接执行约定目录里的定义，`fakeOf` 取代 `as never`。activity-feedback 的测试已迁移。

  包名由 `@zhin.js/plugin-test-kit` 改为 `@zhin.js/testing`（目录 `packages/toolkit/testing`）。旧名 `@zhin.js/plugin-test-kit` 不再更新，请改用新包；API 与 `PluginTestKit` 类名不变。

- Updated dependencies [a64716a]
- Updated dependencies [75e26a6]
- Updated dependencies [cc9959e]
- Updated dependencies [fdc2148]
  - @zhin.js/agent@1.1.33
  - @zhin.js/logger@1.1.2

## 1.1.9

### Patch Changes

- Updated dependencies [9891e66]
- Updated dependencies [c829031]
- Updated dependencies [0c17e0b]
- Updated dependencies [bf52b40]
- Updated dependencies [1f24fbf]
- Updated dependencies [55811d1]
- Updated dependencies [9b8b586]
- Updated dependencies [a6ea7b4]
- Updated dependencies [9486586]
- Updated dependencies [2b5e5ae]
- Updated dependencies [bf52b40]
- Updated dependencies [bf52b40]
- Updated dependencies [bf52b40]
- Updated dependencies [bf52b40]
- Updated dependencies [bf52b40]
- Updated dependencies [fc75499]
- Updated dependencies [bf52b40]
- Updated dependencies [2a9d08b]
- Updated dependencies [e4fbfb2]
- Updated dependencies [4ce55db]
- Updated dependencies [ba56e74]
- Updated dependencies [56bafda]
- Updated dependencies [7d2263c]
- Updated dependencies [1ea299a]
- Updated dependencies [27da0e8]
- Updated dependencies [7d2263c]
- Updated dependencies [dbc1456]
- Updated dependencies [d91d21a]
- Updated dependencies [a62acca]
- Updated dependencies [9ab9ffb]
- Updated dependencies [1280631]
- Updated dependencies [bd78a94]
- Updated dependencies [57ea5f7]
- Updated dependencies [f48ba72]
- Updated dependencies [417ec5b]
- Updated dependencies [7f0f8ca]
- Updated dependencies [d38d38c]
- Updated dependencies [8e26cf1]
- Updated dependencies [9891e66]
- Updated dependencies [f768296]
- Updated dependencies [9891e66]
- Updated dependencies [bc09928]
- Updated dependencies [779750f]
- Updated dependencies [9891e66]
- Updated dependencies [b3fea8c]
  - @zhin.js/agent@1.1.32

## 1.1.8

### Patch Changes

- @zhin.js/agent@1.1.31

## 1.1.7

### Patch Changes

- Updated dependencies [b36452a]
  - @zhin.js/agent@1.1.30

## 1.1.6

### Patch Changes

- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
  - @zhin.js/agent@1.1.29

## 1.1.5

### Patch Changes

- Updated dependencies [0de4836]
  - @zhin.js/agent@1.1.28

## 1.1.4

### Patch Changes

- Updated dependencies [36c2eb9]
- Updated dependencies [95b24d4]
- Updated dependencies [cce3d5b]
  - @zhin.js/agent@1.1.27

## 1.1.3

### Patch Changes

- c861789: Own the Agent lifecycle event contract inside the Agent package and remove the
  classic Plugin event subscription bridges. Runtime consumers now subscribe
  through explicit event targets instead of Plugin AsyncLocalStorage. Agent event
  publication no longer double-writes into `Plugin.dispatch()`, and Core no longer
  declares Agent or Schedule events in `Plugin.Lifecycle`. Replace the process-global
  activity bus with a generation-owned Resource, and remove concrete Plugin objects
  from ZhinAgent and its tool security path.
- 6b70e46: Remove deprecated runtime authoring aliases instead of carrying two names for one concept. AI setup now accepts only `agentProvider` and exposes `resolveAgentProviderFromConfig`, HTTP Host consumers use the canonical Console endpoint contract directly, and activity feedback resolution goes through `ActivityFeedbackPolicy`.
- Updated dependencies [c861789]
- Updated dependencies [1414ccb]
- Updated dependencies [e1d77d2]
- Updated dependencies [743d470]
- Updated dependencies [62dee52]
- Updated dependencies [eb0100a]
- Updated dependencies [6b0415a]
- Updated dependencies [cd54131]
- Updated dependencies [8ededb6]
- Updated dependencies [8740059]
- Updated dependencies [25a845a]
- Updated dependencies [103f2c3]
- Updated dependencies [9110ab8]
- Updated dependencies [d844144]
- Updated dependencies [2a2b5d7]
- Updated dependencies [1fa1c09]
- Updated dependencies [b853dba]
- Updated dependencies [e561309]
- Updated dependencies [f4387ef]
- Updated dependencies [75920c4]
- Updated dependencies [5c1ea6c]
- Updated dependencies [cd4f240]
- Updated dependencies [535fed1]
- Updated dependencies [5d990be]
- Updated dependencies [cd55ee6]
- Updated dependencies [98dbc85]
- Updated dependencies [3abdc90]
- Updated dependencies [2b7b271]
- Updated dependencies [f19d598]
- Updated dependencies [ba0ba3c]
- Updated dependencies [5140ce1]
- Updated dependencies [379439b]
- Updated dependencies [11c9352]
- Updated dependencies [4bc3d3c]
- Updated dependencies [6012e3c]
- Updated dependencies [31b42a8]
- Updated dependencies [cb61227]
- Updated dependencies [140cf0f]
- Updated dependencies [774ed26]
- Updated dependencies [adecba9]
- Updated dependencies [019f5ff]
- Updated dependencies [77d5a46]
- Updated dependencies [da17137]
- Updated dependencies [659b61d]
- Updated dependencies [91adaa5]
- Updated dependencies [1fed817]
- Updated dependencies [698f16f]
- Updated dependencies [e5d9795]
- Updated dependencies [444ea45]
- Updated dependencies [2fd8017]
- Updated dependencies [5c3858e]
- Updated dependencies [33ea736]
  - @zhin.js/agent@1.1.26
  - @zhin.js/logger@1.1.1

## 1.1.2

### Patch Changes

- Updated dependencies [33b1582]
  - @zhin.js/agent@1.1.25

## 1.1.1

### Patch Changes

- Updated dependencies [28b7375]
- Updated dependencies [aec523c]
  - @zhin.js/agent@1.1.24

## 1.1.0

### Minor Changes

- 1fc6270: Reset all 88 published official packages onto the owner-governed 1.1.x stable line. Packages whose historical 1.1.0 version is still available publish as 1.1.0; packages where npm permanently reserves that version use the next available 1.1.x patch. Historical higher version lines remain installable but are superseded, and routine releases after this reset are patch-only.

### Patch Changes

- a34bf91: Publish internal peer dependencies as compatible caret ranges instead of exact versions, preventing compatible internal minor releases from forcing unrelated major bumps.
- Updated dependencies [1fc6270]
- Updated dependencies [a34bf91]
  - @zhin.js/agent@1.1.23
  - @zhin.js/logger@1.1.0

## 4.0.1

### Patch Changes

- zhin.js@7.0.1
- @zhin.js/agent@1.2.1

## 4.0.0

### Patch Changes

- Updated dependencies [12325e1]
- Updated dependencies [d19e976]
  - @zhin.js/agent@1.2.0
  - zhin.js@7.0.0

## 3.0.23

### Patch Changes

- Updated dependencies [a728a20]
  - @zhin.js/agent@1.1.22
  - zhin.js@6.0.15

## 3.0.22

### Patch Changes

- Updated dependencies [337fd05]
  - @zhin.js/agent@1.1.21
  - zhin.js@6.0.15

## 3.0.21

### Patch Changes

- Updated dependencies [882a08a]
  - @zhin.js/agent@1.1.20
  - zhin.js@6.0.15

## 3.0.20

### Patch Changes

- Updated dependencies [d85eddd]
  - @zhin.js/agent@1.1.19
  - zhin.js@6.0.15

## 3.0.19

### Patch Changes

- Updated dependencies [a5ee497]
- Updated dependencies [7108d0b]
  - @zhin.js/agent@1.1.18
  - zhin.js@6.0.15

## 3.0.18

### Patch Changes

- Updated dependencies [736fa04]
  - @zhin.js/agent@1.1.17
  - zhin.js@6.0.14

## 3.0.17

### Patch Changes

- 45d4f24: Fix direct ICQQ password configuration, keep Plugin-local JSON Schema references and UI annotations valid during runtime config composition, and make activity feedback rollback safe before generation activation.
  - zhin.js@6.0.14

## 3.0.16

### Patch Changes

- 2719580: Publish source-aligned configuration enums for Agent execution policies and the complete activity feedback Schema, including lifecycle phases, Schedule aliases, conversation scenes, presentation types, defaults, dynamic override paths, and localized field descriptions.
- 902fa35: Separate Adapter definitions from live Endpoint responsibilities in activity feedback. Runtime feedback now depends on a narrow outbound send port and the concrete Endpoint control surface instead of fabricating the legacy all-in-one Adapter class.
- 12025ee: Project exact Endpoint control capabilities through the outbound Host and connect native typing, editable progress, ordered Agent/subagent/tool events, and transient Schedule completion states to IM activity feedback. Gate event ingress by the committed Runtime generation, pin Endpoint operations and retirement cleanup to that generation's IM snapshot, and guarantee terminal cleanup across public Agent error and cancellation paths.
- Updated dependencies [e9c6a73]
- Updated dependencies [902fa35]
- Updated dependencies [54bfd6b]
- Updated dependencies [12025ee]
- Updated dependencies [09b14d6]
- Updated dependencies [1fc78bc]
  - @zhin.js/agent@1.1.16
  - @zhin.js/logger@1.0.77
  - zhin.js@6.0.14

## 3.0.15

### Patch Changes

- Updated dependencies [3dbf990]
  - @zhin.js/agent@1.1.15
  - zhin.js@6.0.13

## 3.0.14

### Patch Changes

- 5969c5b: Remove legacy compound-string message targets and Endpoint control probing. Endpoint control and outbound Host operations now carry structured `MessageRef` identities. Endpoint send has one exact result contract (a platform message id), which IM Runtime projects into `DeliveryReceipt.message`; arbitrary result guessing is removed.
- Updated dependencies [d336a3f]
- Updated dependencies [0c82a7e]
- Updated dependencies [b9217e4]
- Updated dependencies [974772e]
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
  - @zhin.js/agent@1.1.14
  - zhin.js@6.0.12

## 3.0.13

### Patch Changes

- @zhin.js/agent@1.1.13
- zhin.js@6.0.11

## 3.0.12

### Patch Changes

- @zhin.js/agent@1.1.12
- zhin.js@6.0.10

## 3.0.11

### Patch Changes

- eb84b77: fix: 更新文档,建立正确的依赖关系
- Updated dependencies [d3920e9]
  - zhin.js@6.0.10
  - @zhin.js/agent@1.1.11

## 3.0.10

### Patch Changes

- e4757a8: fix: bump
- c3c0ebf: fix: jiagouyouhau
- Updated dependencies [e4757a8]
- Updated dependencies [c3c0ebf]
  - @zhin.js/agent@1.1.10
  - zhin.js@6.0.9

## 3.0.9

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
  - @zhin.js/agent@1.1.9
  - zhin.js@6.0.8

## 3.0.8

### Patch Changes

- @zhin.js/agent@1.1.8
- zhin.js@6.0.7

## 3.0.7

### Patch Changes

- Updated dependencies [7945544]
  - @zhin.js/agent@1.1.7
  - zhin.js@6.0.6

## 3.0.6

### Patch Changes

- @zhin.js/agent@1.1.6
- zhin.js@6.0.5

## 3.0.5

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
  - @zhin.js/plugin-runtime@1.1.5
  - zhin.js@6.0.4

## 3.0.4

### Patch Changes

- f8c7a54: fix: im
- Updated dependencies [f8c7a54]
  - @zhin.js/logger@1.0.76
  - @zhin.js/agent@1.1.4
  - @zhin.js/plugin-runtime@1.1.4
  - zhin.js@6.0.3

## 3.0.3

### Patch Changes

- Updated dependencies [afc0e66]
- Updated dependencies [2e41ad5]
  - @zhin.js/plugin-runtime@1.1.3
  - @zhin.js/agent@1.1.3
  - zhin.js@6.0.2

## 3.0.2

### Patch Changes

- Updated dependencies [696ab1b]
  - @zhin.js/agent@1.1.2
  - zhin.js@6.0.1

## 3.0.1

### Patch Changes

- Updated dependencies [c8f4d45]
  - @zhin.js/plugin-runtime@1.1.2
  - @zhin.js/agent@1.1.1
  - zhin.js@6.0.1

## 3.0.0

### Patch Changes

- Updated dependencies [4fbff5d]
- Updated dependencies [5b94d9c]
  - @zhin.js/agent@1.1.0
  - zhin.js@6.0.0

## 2.0.5

### Patch Changes

- @zhin.js/agent@1.0.10
- zhin.js@5.0.3

## 2.0.4

### Patch Changes

- @zhin.js/agent@1.0.9
- zhin.js@5.0.3

## 2.0.3

### Patch Changes

- Updated dependencies [f346346]
  - @zhin.js/agent@1.0.8
  - zhin.js@5.0.2

## 2.0.2

### Patch Changes

- d5cd4aa: Publish Plugin Runtime entry points and convention modules as JavaScript so
  installed npm plugins load on Node without TypeScript stripping. Workspace
  development continues to prefer TypeScript sources for local HMR.

  Remove the unconsumed legacy game hub APIs from game-kit; game navigation and
  records now use ordinary convention commands owned by the game hub plugin.

  - zhin.js@5.0.2
  - @zhin.js/agent@1.0.7

## 2.0.1

### Patch Changes

- c730fd0: 移除 activity-feedback 遗留的 legacy host Plugin 路径（依赖旧 `@zhin.js/core` `Plugin` 类型的死代码）：

  - 删除 `bindActivityFeedbackToAIEvents`、`mountActivityFeedbackService`、`createActivityFeedbackOrchestratorFromPlugin`（`src/ai-event-binder.ts`）——这些接收旧 `Plugin`/`Plugin.root`、走 ALS 版 `subscribeAIEvents`，无任何运行时消费者与测试覆盖。
  - 删除 `createRootEndpointAccess`（`src/executor.ts`）——legacy root path 专用的 endpoint 访问器，随上述函数一并成为孤儿。
  - 从桶文件 `src/index.ts` 移除对应 re-export。

  运行时入口 `plugin.ts` 走的是 Plugin Runtime 路径（`activityFeedbackAiBus` + OutboundHost），不受影响；插件层不再有对旧 core `Plugin` 类型的依赖。

- Updated dependencies [cdf64e7]
- Updated dependencies [2d0a159]
- Updated dependencies [5691aba]
- Updated dependencies [078e3f7]
- Updated dependencies [43485a9]
- Updated dependencies [3e925d0]
- Updated dependencies [fa66c4c]
  - @zhin.js/agent@1.0.6
  - @zhin.js/plugin-runtime@1.1.1
  - zhin.js@5.0.1

## 2.0.0

### Patch Changes

- Updated dependencies [3ea84a0]
- Updated dependencies [1ddcd70]
  - @zhin.js/plugin-runtime@1.1.0
  - @zhin.js/agent@1.0.5
  - zhin.js@5.0.0

## 1.0.2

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
  - @zhin.js/agent@1.0.4
  - zhin.js@4.1.3
  - @zhin.js/logger@1.0.75
  - @zhin.js/plugin-runtime@1.0.1

## 1.0.1

### Patch Changes

- 872c583: fix: 代码格式优化
- Updated dependencies [872c583]
- Updated dependencies [872c583]
  - @zhin.js/agent@1.0.3
  - zhin.js@4.1.2
