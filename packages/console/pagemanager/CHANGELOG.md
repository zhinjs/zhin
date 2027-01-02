# @zhin.js/pagemanager

## 1.3.28

### Patch Changes

- Updated dependencies [b6a0f56]
- Updated dependencies [01f939e]
- Updated dependencies [71159e2]
- Updated dependencies [a0555ee]
  - @zhin.js/runtime@1.9.8
  - @zhin.js/console@3.2.6

## 1.3.27

### Patch Changes

- Updated dependencies [bb8e1a0]
- Updated dependencies [9fbb8dc]
  - @zhin.js/runtime@1.9.7

## 1.3.26

### Patch Changes

- d17d64a: Projects created by `create-zhin-app` 1.3.19 or earlier start again after an update.

  - The runtime reads `@zhin.js/page` and `@zhin.js/layout` in `zhin.features` as the `@zhin.js/console` providers, and Console pages may still import `definePage` from `@zhin.js/console-contract` or `@zhin.js/page`, so `pnpm update` no longer breaks these projects.
  - `zhin migrate` moves the imports, `zhin.features` and dependencies of these packages to `@zhin.js/console` itself.
  - `zhin migrate` no longer prints 「迁移完成」 while edits are left to you or the configuration is still v1: it says what is left and exits with code 1.

- Updated dependencies [266f756]
- Updated dependencies [1c7f31d]
- Updated dependencies [d17d64a]
- Updated dependencies [4b31380]
  - @zhin.js/runtime@1.9.6
  - @zhin.js/console@3.2.5
  - @zhin.js/kernel@1.8.8

## 1.3.25

### Patch Changes

- Updated dependencies [b457d14]
- Updated dependencies [f3d8023]
- Updated dependencies [b64284c]
- Updated dependencies [5d202a0]
- Updated dependencies [64f3049]
  - @zhin.js/runtime@1.9.5
  - @zhin.js/console@3.2.4
  - @zhin.js/kernel@1.8.7

## 1.3.24

### Patch Changes

- Updated dependencies [d6f6d7c]
- Updated dependencies [a596d27]
  - @zhin.js/kernel@1.8.6
  - @zhin.js/runtime@1.9.4
  - @zhin.js/console@3.2.3

## 1.3.23

### Patch Changes

- Updated dependencies [61204d3]
  - @zhin.js/runtime@1.9.3

## 1.3.22

### Patch Changes

- @zhin.js/runtime@1.9.2
- @zhin.js/kernel@1.8.5
- @zhin.js/console@3.2.2

## 1.3.21

### Patch Changes

- @zhin.js/runtime@1.9.1
- @zhin.js/kernel@1.8.4
- @zhin.js/console@3.2.1

## 1.3.20

### Patch Changes

- b9c4e0c: `@zhin.js/page` and `@zhin.js/layout` are merged into `@zhin.js/console` and removed. Their providers are now the named providers `page` and `layout` of `@zhin.js/console` (subpaths `@zhin.js/console/feature/page` and `@zhin.js/console/feature/layout`, Node only): reference them as `{ "package": "@zhin.js/console", "feature": "page" }` in `zhin.features`, and import `definePage` from `@zhin.js/console/plugin` (`zhin doctor` / `zhin migrate` rewrite `@zhin.js/page` imports there). The wire-contract entries (`@zhin.js/console`, `/plugin`, `/entries`) still import nothing; only the `/feature/*` subpaths use `@zhin.js/kernel`, now the package's single dependency.

  Official plugins and adapters with Console pages depend on `@zhin.js/console` instead of the two removed packages, and new projects from `create-zhin-app` no longer install them.

- 38b1085: Start faster and stay smaller. The gateway (`zhin start`) no longer loads the whole CLI command tree. The host config schema validates without Ajv again (`if` / `then` / `else` and `multipleOf` are now supported natively). From the second start on, unchanged project `.ts` / `.tsx` files and (with `--no-watch`) unchanged Console pages come from `.zhin/cache/`, so the instance keeps neither the TypeScript compiler nor Node's type stripper in memory and starts no esbuild process. Measured on minimal-bot: ready in 0.8 s instead of 1.5 s, gateway plus instance about 115–136 MB instead of 186–189 MB. Container deployments should keep `.zhin/` on a persistent volume, otherwise every start is a first start.
- d14eaf0: The Sandbox says why a message got no reply (no command prefix, unknown command, a failed handler) and points to the command menu. Enter sends a command that is typed in full, the emoji list is only fetched when the picker opens, and the standalone page no longer suggests the bootstrap token, which it never accepts.
- Updated dependencies [9f62aca]
- Updated dependencies [9cf4313]
- Updated dependencies [b9c4e0c]
- Updated dependencies [a0b9ba5]
- Updated dependencies [38b1085]
- Updated dependencies [69de0ad]
- Updated dependencies [0a440bc]
- Updated dependencies [3fb6992]
- Updated dependencies [d14eaf0]
- Updated dependencies [ece0786]
- Updated dependencies [4c38c63]
- Updated dependencies [eceb86d]
  - @zhin.js/runtime@1.9.0
  - @zhin.js/kernel@1.8.3
  - @zhin.js/console@3.2.0

## 1.3.19

### Patch Changes

- Updated dependencies [685715d]
- Updated dependencies [02669c6]
- Updated dependencies [b2d50f9]
  - @zhin.js/kernel@1.8.2
  - @zhin.js/runtime@1.8.12
  - @zhin.js/layout@1.1.36
  - @zhin.js/page@1.3.12

## 1.3.18

### Patch Changes

- e549854: `@zhin.js/console-protocol`, `@zhin.js/console-contract` and `@zhin.js/contract` are merged into `@zhin.js/console` (3.1.0; the name's 3.0.x releases were an early Console service plugin): the wire contract is the main entry, the plugin Page / Layout contract is `@zhin.js/console/plugin`, and the browser entry registration types are `@zhin.js/console/entries` (the `SIDE_EVENT_*`, `INBOX_RPC` and `ENDPOINT_RPC` re-exports are gone; import them from `@zhin.js/console`). `@zhin.js/console-ui` is published as `@zhin.js/ui` with the same API and subpaths; change plugin `peerDependencies` too. The remote Console updates separately from projects: the UI library registers itself under both `@zhin.js/ui` and the old `@zhin.js/console-ui` shared-module id, and newly built plugin pages fall back to the old id on a Console that has not updated yet. Plugin page sources must import `@zhin.js/ui` and `@zhin.js/console/plugin` to build with this `@zhin.js/pagemanager`. `zhin doctor` and `zhin migrate` list the four old packages and point at each import to rewrite.
- 2d968b3: `@zhin.js/host-http` is published as `@zhin.js/http`, and `@zhin.js/host-http-contract` is merged into it as the `@zhin.js/http/contract` subpath. The API is unchanged: replace `@zhin.js/host-http` with `@zhin.js/http` (the `/node` and `/bridge` subpaths stay) and `@zhin.js/host-http-contract` with `@zhin.js/http/contract`, then drop the old dependencies. `@zhin.js/http/contract` still imports nothing outside itself, so protocol hosts and adapter webhooks can use it without loading the HTTP Host. `zhin doctor` and `zhin migrate` list both old packages and point at each import and `declare module` to rewrite.
- eb31ec9: Declarative plugin pages can manage their records, not only list, create and delete them. A row action with `fields` opens an edit dialog prefilled from the row and sends `{ id, ...values }`; `hidden` leaves a row action out for some rows (pause / resume). A section takes `emptyDescription`, `emptyAction` (a page action offered in the empty state) and `totalKey` (says when the list is cut short). The `{ $cron: path }` value expression reads a cron expression in plain words (「每 5 分钟」), and `describeCron` is exported. With more than two header actions, only primary ones stay buttons and the rest go to a 「更多」 menu; `overflow` overrides.
- Updated dependencies [e549854]
- Updated dependencies [f781ef9]
- Updated dependencies [43ce5b6]
- Updated dependencies [4871da2]
- Updated dependencies [2d968b3]
- Updated dependencies [9d62ed9]
- Updated dependencies [eb31ec9]
- Updated dependencies [e0b49db]
- Updated dependencies [d8f9549]
- Updated dependencies [6c864a9]
  - @zhin.js/console@3.1.0
  - @zhin.js/layout@1.1.35
  - @zhin.js/page@1.3.11
  - @zhin.js/kernel@1.8.1
  - @zhin.js/runtime@1.8.11

## 1.3.17

### Patch Changes

- 075ecc7: Merge `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` into `@zhin.js/kernel`. The kernel is now the one base package for plugins, Feature packages and Hosts: the plugin model (plugin tree, Scope, tokens, snapshots, generations and Host contracts), the Feature provider kit (`defineFeatureProvider`, convention discovery, owner-aware projection) and the shared primitives it already had. The JavaScript runtime adapter moves from `@zhin.js/plugin-runtime/js-runtime` to `@zhin.js/kernel/js-runtime`. Every export keeps its name; rewrite `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` imports and `declare module` augmentations (such as `AdapterRegistry`) to `@zhin.js/kernel`. `zhin doctor` and `zhin migrate` list both old packages as merged and point at each import and `declare module` to rewrite. `zhin.js` re-exports the whole kernel.
- Updated dependencies [607e9b2]
- Updated dependencies [075ecc7]
  - @zhin.js/kernel@1.8.0
  - @zhin.js/runtime@1.8.10
  - @zhin.js/console-contract@1.5.3
  - @zhin.js/layout@1.1.34
  - @zhin.js/page@1.3.10
  - @zhin.js/contract@1.1.45

## 1.3.16

### Patch Changes

- Updated dependencies [cc616cf]
- Updated dependencies [d1ccaa6]
  - @zhin.js/runtime@1.8.9

## 1.3.15

### Patch Changes

- Updated dependencies [ff7f2fd]
  - @zhin.js/runtime@1.8.8

## 1.3.14

### Patch Changes

- Updated dependencies [6f49f4f]
  - @zhin.js/plugin-runtime@1.5.7
  - @zhin.js/runtime@1.8.7
  - @zhin.js/layout@1.1.33
  - @zhin.js/page@1.3.9
  - @zhin.js/feature-kit@1.1.28

## 1.3.13

### Patch Changes

- @zhin.js/runtime@1.8.6
- @zhin.js/contract@1.1.44

## 1.3.12

### Patch Changes

- Updated dependencies [5e5da1e]
  - @zhin.js/plugin-runtime@1.5.6
  - @zhin.js/layout@1.1.32
  - @zhin.js/page@1.3.8
  - @zhin.js/feature-kit@1.1.27
  - @zhin.js/runtime@1.8.6
  - @zhin.js/contract@1.1.43

## 1.3.11

### Patch Changes

- @zhin.js/contract@1.1.42
- @zhin.js/runtime@1.8.5

## 1.3.10

### Patch Changes

- @zhin.js/contract@1.1.41
- @zhin.js/runtime@1.8.5

## 1.3.9

### Patch Changes

- Updated dependencies [4689513]
  - @zhin.js/plugin-runtime@1.5.5
  - @zhin.js/layout@1.1.31
  - @zhin.js/page@1.3.7
  - @zhin.js/feature-kit@1.1.26
  - @zhin.js/runtime@1.8.5
  - @zhin.js/contract@1.1.40

## 1.3.8

### Patch Changes

- Updated dependencies [bc73e6a]
- Updated dependencies [9042cfe]
- Updated dependencies [1b9ac0f]
  - @zhin.js/plugin-runtime@1.5.4
  - @zhin.js/runtime@1.8.4
  - @zhin.js/layout@1.1.30
  - @zhin.js/page@1.3.6
  - @zhin.js/feature-kit@1.1.25
  - @zhin.js/contract@1.1.39

## 1.3.7

### Patch Changes

- Updated dependencies [24171f6]
- Updated dependencies [6bc62fe]
  - @zhin.js/plugin-runtime@1.5.3
  - @zhin.js/runtime@1.8.3
  - @zhin.js/layout@1.1.29
  - @zhin.js/page@1.3.5
  - @zhin.js/feature-kit@1.1.24
  - @zhin.js/contract@1.1.38

## 1.3.6

### Patch Changes

- Updated dependencies [dd6f283]
- Updated dependencies [92fccbb]
  - @zhin.js/plugin-runtime@1.5.2
  - @zhin.js/runtime@1.8.2
  - @zhin.js/layout@1.1.28
  - @zhin.js/page@1.3.4
  - @zhin.js/feature-kit@1.1.23
  - @zhin.js/contract@1.1.37

## 1.3.5

### Patch Changes

- Updated dependencies [69ce81c]
  - @zhin.js/console-contract@1.5.2
  - @zhin.js/runtime@1.8.1
  - @zhin.js/layout@1.1.27
  - @zhin.js/page@1.3.3

## 1.3.4

### Patch Changes

- 0b8b205: 多个纯 Blueprint 模块一起转译失败时，`transpileBlueprintGraph` 抛出按发现顺序最早的那个错误。已经开始的转译仍会全部结束。

## 1.3.3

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
  - @zhin.js/feature-kit@1.1.22
  - @zhin.js/plugin-runtime@1.5.1
  - @zhin.js/runtime@1.8.1
  - @zhin.js/contract@1.1.36
  - @zhin.js/layout@1.1.26
  - @zhin.js/page@1.3.2

## 1.3.2

### Patch Changes

- Updated dependencies [24de3f2]
  - @zhin.js/console-contract@1.5.1
  - @zhin.js/contract@1.1.35
  - @zhin.js/runtime@1.8.0
  - @zhin.js/layout@1.1.25
  - @zhin.js/page@1.3.1

## 1.3.1

### Patch Changes

- aadbab4: #1250 第 94 批：生产实例的常驻内存。

  API 变化：**`officialPluginCatalog()` 改为异步（不兼容）**；新增 `NativeDevelopmentModuleRuntime` 选项 `dependencyTracking` 与 `ModuleRuntime` / `NativeDevelopmentModuleRuntime` 的 `prepareInvalidation()`。版本级别暂按 patch，是否升 minor 待所有者决定。

  - `--no-watch` 不再分析依赖（prod-runs-dependency-index）：`NativeDevelopmentModuleRuntime` 新增选项 `dependencyTracking: 'eager' | 'lazy'`（开 `watch` 时默认 `eager`，否则 `lazy`）。`lazy` 时加载模块不做导入分析，也不加载 `es-module-lexer`（它的 WebAssembly 内存涨上去就不回落）和依赖索引；第一次显式重载（Agent 自改代码经 `RootHost.reloadSources()`）时才按已提交的入口分析一次，此后随加载保持更新；之后每次重载前还会补分析尚未进图的已提交入口（例如在依赖索引就绪前开始、之后才提交的加载），分析失败的入口会以 Node 进程警告报出（类型 `ZhinModuleRuntimeWarning`、代码 `ZHIN_DEPENDENCY_ANALYSIS_FAILED`，消息含入口路径与错误），在仍加载时让其它可被导入的文件（Markdown、YAML 除外；JSON 可经 `with { type: 'json' }` 导入，仍在保守范围内）的重载保守地要求重启，并在下次重载时重试；依赖索引加载失败不缓存，下次重载重试。`?zhin-generation=` 的版本号照旧记录，显式重载仍能换代。新增公开 API：`ModuleRuntime` 可选方法 `prepareInvalidation()`（HMR 协调器在每个重载事务的依赖查询前等待它）、`NativeDevelopmentModuleRuntime.prepareInvalidation()` 与选项 `dependencyTracking`；`@zhin.js/pagemanager` 的 `ClientBuildModuleRuntime` 与 `@zhin.js/testing` 的测试模块运行时转发该方法，并补上此前漏转发的 `staleDependents()` 与 `updateRevisionableRoots()`（真实实例经 `ClientBuildModuleRuntime` 包装模块运行时，漏转发时跨包重载会静默失效：导入已挂载工作区插件包的入口重载后仍拿到旧实例）。依赖图建立前，`affectedSources()` 只返回文件本身，`requiresProcessRestart()` 对辅助模块保守地要求重启。
  - 实例不再加载脚手架向导（instance-still-loads-cli-bits）：网关里实例也会导入的模块（`@zhin.js/gateway/iam` 的 Console 初始化服务、`@zhin.js/gateway/plugin-management` 的插件事务与官方插件候选）改为首次用到时才动态加载 `@zhin.js/scaffold-wizard`。**不兼容：`officialPluginCatalog()` 改为异步**，返回 `Promise`，调用方需要 `await`。打开 Console 后，插件检查、官方插件候选或 Console 初始化第一次用到脚手架向导时才加载它，此后驻留到进程退出；首次用到才加载是设计本意。`puppeteer-core` 不是本仓库任何包的依赖（`@zhin.js/html-renderer` 用 `@pixel.js/shotium`），实例里的它来自项目里的第三方插件。新增测试检查 `zhin.js/instance` 的静态导入图里没有 `@zhin.js/scaffold-wizard`、`@zhin.js/cli`、`puppeteer-core`、`inquirer`、`typescript` 和 `es-module-lexer`。
  - 文档（tsx-loader-for-one-jsx-file）：命令编写页写明项目里的 `.tsx` 文件会让实例常驻 tsx 和 esbuild 子进程（约 16MB），以及不用 JSX 的 `.ts` 写法；生产部署页说明 `--no-watch` 的实例不分析依赖。tsx 加载器本来就只在第一次加载 `.tsx` 失败后才注册，没有 `.tsx` 的项目不受影响。

- Updated dependencies [aadbab4]
  - @zhin.js/runtime@1.8.0
  - @zhin.js/contract@1.1.34

## 1.3.0

### Minor Changes

- 58ce469: #1250 第 80 批：小型去重，统一多轨实现。

  - **重试、退避与可中断等待**：`@zhin.js/plugin-runtime` 新增 `sleep(ms, signal?)`（中止时清理计时器并以 `signal.reason` 拒绝）、`parseRetryAfterMs()`（解析秒数与 HTTP 日期：接受小数秒、`.5`、`5.` 与前导 `+`；负数、`1e3`、`0x10` 等非法值返回 `undefined`，AI 路径遇到这类值退回普通退避）和 `computeBackoffDelay()`（指数退避，默认等量抖动，可选对称抖动比例），插件经 `zhin.js` 导入。AI Provider 重试、OAuth 刷新冷却、适配器启动重试、地震与网络工具插件的 HTTP 重试、B 站直播 / QQ 扫码 / Telegram 轮询 / 微信 iLink 的等待全部改用它们；`@zhin.js/kernel` 删除不支持中止的 `sleep`，`@zhin.js/ai` 不再导出 `computeBackoffDelay` / `parseRetryAfterMs`，地震、网络工具和微信 iLink 插件不再导出各自的副本。
  - **HTML 转义**：`@zhin.js/plugin-runtime` 新增 `escapeHtml()`（转义 `& < > " '`），AI 输出、Console 页面外壳、`segment.escape`、链接海报和日历回调页改用它；`@zhin.js/pagemanager` 不再导出自己的 `escapeHtml`。`@zhin.js/jsx` 因只依赖 IM 契约保留同一实现，由契约测试锁定一致。
  - **`MarkdownView`**：`@zhin.js/components` 的 `Markdown` 组件改名为 `MarkdownView`（`MarkdownProps` → `MarkdownViewProps`，主题组件名同步），与 `zhin.js/jsx` 输出 Markdown 消息段的 `Markdown` 标签区分，不保留旧名。
  - **会话键**：`@zhin.js/console-protocol` 新增四段会话键 `parseConversationSessionKey()` / `formatConversationSessionKey()` / `isHashedSessionKey()`，网关用量统计（`parseSessionKey` 改名为 `sessionAddressOf`；endpoint 段为空的会话键照常解析，三段键只给出 platform）、实例的聊天记录与收件箱校验、沙盒页面都改用它。功能会话键在 plugin-runtime 与 console-protocol 中各保留一份（两者都是零依赖契约），由契约测试锁定语法、转义与错误文案一致。
  - **聊天角色导出格式**：`@zhin.js/console-protocol` 新增 `CHAT_ROLES_EXPORT_FORMAT`、`CHAT_ROLES_EXPORT_VERSION`、`CHAT_ROLES_BACKUP_DIRECTORY_SEGMENTS`、`chatRolesBackupFileName()` 与 `isConsoleChatRolesExport()`，`zhin chat-roles export|import` 与实例的导出、导入和迁移前备份共用；实例导入现在与 CLI 一样要求四个列表都存在。

### Patch Changes

- 63d7fd9: fix: 实例不再常驻 TypeScript 编译器与 CLI 命令树（#1250 第 66 批）

  - `@zhin.js/pagemanager`：纯 Blueprint 页面改用已有的 esbuild `transform`（CommonJS、ES2022，与原 `ts.transpileModule` 选项对应）转译，不再在实例里加载 TypeScript；Page / Layout 静态元数据的解析移到短时 worker 线程，空闲 2 秒后结束 worker 并释放其中的 TypeScript（主线程加载过的 TypeScript 会被 V8 编译缓存留住，卸载模块也不释放）；worker 起不来时照旧在进程内解析。结果与报错不变。
  - `@zhin.js/cli`：网关拉起的实例子进程（`zhin runtime start` + 实例子进程环境变量）不再加载 CLI 的全部命令模块，只加载启动实例所需的部分。
  - `@zhin.js/scaffold-wizard`：`inquirer` 改为第一次提问时才加载；网关与实例只用到适配器列表、版本表等数据，不再连带加载交互提示库。

- 49f9042: 统一显示语言类型、语言解析与列表分隔（zhinjs/zhin#1250 第 77 批）。

  - 新增：`@zhin.js/plugin-runtime` 导出 `formatList(locale, items, { separator? })`（`list` 默认 `、` / `, `，`comma` 为 `，` / `, `，`semicolon` 为 `；` / `; `；只拼接，英文不加 `and`），经 `zhin.js` 主入口与 `zhin.js/i18n` 再导出；`queryLocale()` 严格解析 `?locale=`；`projectLocale()` 从 `@zhin.js/core/runtime` 移入（core 不再导出）。
  - 命令的语言回退改走与消息相同的项目语言（先取 generation 投影的项目语言，再取根配置 `locale`）；之前命令只读根配置。消息自带的语言不合法时回退项目语言，而不是固定的 `zh-CN`。
  - Console 接口：`/conversations/workspaces/commands`、`/conversations/outcomes`、`/entries`、`/console/api/pages`、Console 首页与插件市场搜索的 `?locale=` 之前把非法值当作中文（或忽略），现在与任务、权限说明接口一样严格：不支持或重复的值返回 400（`invalid_locale`）。缺省行为不变。400 响应由 `@zhin.js/host-http` 新增导出的 `invalidLocaleResponse()` 统一给出（实例路由与插件市场共用，错误文案中英文一致：`locale 只能是 zh-CN 或 en（locale must be zh-CN or en）`；插件市场之前只有英文）。页面标题按 `titleI18n[locale]` 精确取值：`titleI18n` 的键只能是 `zh-CN` / `en`，不再按 `zh` / `en-US` 等前缀或其他键猜测。
  - 删除别名类型（不留兼容）：`@zhin.js/client` 的 `PluginUiLocale`（改为再导出 `@zhin.js/console-protocol` 新增的 `ConsoleLocale`），`@zhin.js/console-contract` 的 `PageKeywordLocale` 与 `DeclarativeUiLocale`（合并为本包零依赖的 `ConsoleLocale`），`@zhin.js/page` 对这两个类型的再导出；内部别名 `PlatformGuidanceLocale`、`CreateLocale`、`SandboxLocale`、`AdapterConsoleLocale` 一并删除。其余内联的 `'zh-CN' | 'en'` 改用 `Locale` / `ConsoleLocale`。
  - 语言判定改用 `resolveLocale()`：Agent 未执行工具提示与协作补充文案不再按 `en` 前缀猜测（`en-US` 之类的值回退中文；实际传入的都是已解析的语言）；系统提示的平台说明在缺少语言时改为中文（之前英文）；重启回执、消息结局文案、create-zhin、ICQQ 辅助脚本、成语接龙动作词同样改用统一解析。成语接龙的开局动作词（`chainStartAction`）之前把任何不以 `zh` 开头的值（如 `en-US`、`fr`）当作英文、给出 `pinyin` / `char`；现在只有 `en` 给出英文，其余不支持的值与缺省一样回退中文的「同音」/「同字」（`zh-CN` 与 `en` 不变）。B 站与掘金 Console RPC 删除各自的 `localeOf`。
  - 列表分隔统一用 `formatList`，输出不变：命令建议、回复兜底的工具列表、工具审批卡、群规豁免、账号命令字段、Console 提醒、地震订阅地区与数据源告警、游戏大厅、轮盘、文字冒险、猜词选项、内容审核动作、网络工具与 RSS 任务详情。`@zhin.js/command` 与 Agent 文案表中的分隔符条目（`suggestionSeparator`、`toolSeparator`、`listSeparator`、`detailSeparator`、猜词 `separator`）删除。

  `@zhin.js/console-ui`：仅补充 `ConsoleUiLocale` 与 `resolveConsoleUiLocale` 的说明注释（本地声明的理由、为何对浏览器语言标签保持宽松），行为不变。

- Updated dependencies [7f39b10]
- Updated dependencies [49f9042]
- Updated dependencies [ee51324]
- Updated dependencies [58ce469]
- Updated dependencies [74eb13a]
- Updated dependencies [45dcb9e]
  - @zhin.js/plugin-runtime@1.5.0
  - @zhin.js/console-contract@1.5.0
  - @zhin.js/page@1.3.0
  - @zhin.js/runtime@1.7.2
  - @zhin.js/contract@1.1.33
  - @zhin.js/feature-kit@1.1.21
  - @zhin.js/layout@1.1.24

## 1.2.4

### Patch Changes

- Updated dependencies [23eb6ef]
  - @zhin.js/runtime@1.7.1
  - @zhin.js/contract@1.1.32

## 1.2.3

### Patch Changes

- Updated dependencies [2f49a9c]
  - @zhin.js/runtime@1.7.0
  - @zhin.js/contract@1.1.31

## 1.2.2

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

- Updated dependencies [3cf5a4f]
- Updated dependencies [49a1136]
- Updated dependencies [5cfb5d7]
- Updated dependencies [c2cc4ba]
- Updated dependencies [1dc5324]
- Updated dependencies [a8377d4]
  - @zhin.js/console-contract@1.4.0
  - @zhin.js/runtime@1.6.1
  - @zhin.js/plugin-runtime@1.4.1
  - @zhin.js/feature-kit@1.1.20
  - @zhin.js/layout@1.1.23
  - @zhin.js/page@1.2.2
  - @zhin.js/contract@1.1.30

## 1.2.1

### Patch Changes

- Updated dependencies [8941172]
- Updated dependencies [d216b84]
- Updated dependencies [cbe2c3f]
- Updated dependencies [f1affdd]
  - @zhin.js/console-contract@1.3.1
  - @zhin.js/plugin-runtime@1.4.0
  - @zhin.js/runtime@1.6.0
  - @zhin.js/layout@1.1.22
  - @zhin.js/page@1.2.1
  - @zhin.js/feature-kit@1.1.19
  - @zhin.js/contract@1.1.29

## 1.2.0

### Minor Changes

- 941d534: `definePage()` 新增 `keywords`（ADR 0063 决策 3）：命令面板搜索别名，可以是一组，也可以按 `zh-CN` / `en` 分语言（例如 `{ 'zh-CN': ['抽奖'], en: ['lottery'] }`）；`definePage` 校验并去重，`@zhin.js/page` 原样透传。`keywords` 和 `section` 走同一路径：register 包装与 `@zhin.js/client` 的 `resolveEntryRegister` 写进路由 `meta.keywords`，Host 的 `/entries` 在每条 entry 顶层与 `meta` 中都带上 `keywords`；每条 entry 另带所属插件的 `packageName` 和 `pluginDescription`（插件 package.json 的 `description`），供 Console 命令面板按插件名与说明搜索插件页面。
- 941d534: Console 共享模块版本核对（ADR 0063 D3）：`@zhin.js/console-ui` 与 React 一样由 Console 提供单例，插件页面打包时不再打进去（`@zhin.js/console-ui/cn` 并入根导入，`styles.css` / `tokens.css` 的导入变为空模块）。页面的 `/esm/@zhin.js~console-ui.mjs` 地址带上插件 `peerDependencies` 中的范围、插件包名和用到的具名导出；代理模块拿 Console 在 `globalThis.__ZHIN_CONSOLE_SHARED_MODULE_VERSIONS__` 登记的版本比对：主版本不兼容时明确报错，版本偏低时在控制台告警并记录到 `__ZHIN_CONSOLE_SHARED_MODULE_ISSUES__`（同时派发 `zhin:console-shared-module-issue` 事件），缺少的具名导出按名字报出、调用时抛错，不再静默给出 `undefined`。`zhin.js` 的 `/esm/*` 把查询参数交给 pagemanager。

### Patch Changes

- Updated dependencies [941d534]
- Updated dependencies [0e6a82f]
  - @zhin.js/console-contract@1.3.0
  - @zhin.js/page@1.2.0
  - @zhin.js/contract@1.1.28
  - @zhin.js/runtime@1.5.0
  - @zhin.js/layout@1.1.21

## 1.1.29

### Patch Changes

- 39d5b88: 独立 Sandbox 页面（`/sandbox`）在 Console 初始化后不再「看起来能用、发了却没反应」（#1250）：

  - 未连接时禁用输入框、发送按钮和快捷指令，并在输入框上方说明原因：需要有「操作账号」权限的 Console API 令牌（顶栏用户名 →「个人设置」`/account` 签发，粘贴到右上角后重连），初始化之前才可用 `.env` 的 `HTTP_TOKEN`，或者直接用 Console 的「会话 → 沙盒」。连接中途断开时单独提示；未连接时按回车不再清空输入、不再静默丢弃。
  - 页面右上角的令牌框占位文字改为「Console API 令牌」，不再写 `HTTP_TOKEN（可选）`；`--standalone` 启动时打印的 Sandbox 提示同步改写。
  - README 与快速开始文档（中英）第 2 / 3 步改为优先在 Console 的「会话 → 沙盒」里发 `/hello`，并说明独立页面在初始化后需要 API 令牌。

- Updated dependencies [8bf8dfa]
- Updated dependencies [48fdf0d]
- Updated dependencies [817b2bf]
  - @zhin.js/runtime@1.4.0
  - @zhin.js/contract@1.1.27

## 1.1.28

### Patch Changes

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

- Updated dependencies [5232fd8]
- Updated dependencies [9026329]
- Updated dependencies [e6d7cc1]
- Updated dependencies [e0b4e51]
- Updated dependencies [7cc703a]
- Updated dependencies [0d8da71]
- Updated dependencies [627fb5e]
- Updated dependencies [70ddaf4]
- Updated dependencies [b08cff2]
- Updated dependencies [b56cca9]
  - @zhin.js/runtime@1.3.0
  - @zhin.js/plugin-runtime@1.3.0
  - @zhin.js/console-contract@1.2.0
  - @zhin.js/contract@1.1.26
  - @zhin.js/layout@1.1.20
  - @zhin.js/page@1.1.20
  - @zhin.js/feature-kit@1.1.18

## 1.1.27

### Patch Changes

- Updated dependencies [f74b4a5]
- Updated dependencies [a86bdc7]
- Updated dependencies [ce8edf5]
- Updated dependencies [ac72706]
  - @zhin.js/plugin-runtime@1.2.1
  - @zhin.js/runtime@1.2.2
  - @zhin.js/layout@1.1.19
  - @zhin.js/page@1.1.19
  - @zhin.js/feature-kit@1.1.17
  - @zhin.js/contract@1.1.25

## 1.1.26

### Patch Changes

- Updated dependencies [fa22d4b]
- Updated dependencies [ab49bbe]
  - @zhin.js/runtime@1.2.1
  - @zhin.js/contract@1.1.24

## 1.1.25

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

- c2bbdcf: 页面元数据新增可选 `section`（`overview` / `conversations` / `features` / `plugins` / `ops` / `access`，ADR 0052），声明页面在 Console 导航里属于哪个分区；`definePage` 校验取值，Host 的 `/entries` 与客户端 `resolveEntryRegister` 把它透传到路由 `meta.section`，未知值被丢弃。
- fd055d2: 修复依赖安全告警：传递依赖 zod 升到 4.6.7 以上、@hono/node-server 升到 2.1.7 以上、qs 升到 6.16.1 以上（经 MCP SDK 引入），rimraf 升到 6.1.4（随之使用已修复的 glob），开发工具链的 minimatch 升到 11.x；新建插件模板的 rimraf 范围同步更新。
- Updated dependencies [57c6cdc]
- Updated dependencies [e1fda87]
- Updated dependencies [4e8ba38]
- Updated dependencies [a9c7a13]
- Updated dependencies [120e225]
- Updated dependencies [f8bf684]
- Updated dependencies [c2bbdcf]
- Updated dependencies [c2bbdcf]
- Updated dependencies [c2bbdcf]
- Updated dependencies [63595fc]
- Updated dependencies [fd055d2]
- Updated dependencies [fd22375]
- Updated dependencies [cc7a5f9]
- Updated dependencies [e0bc008]
- Updated dependencies [3fcfc0e]
- Updated dependencies [5cd9d3d]
- Updated dependencies [5cd9d3d]
- Updated dependencies [e0f857e]
- Updated dependencies [c2bbdcf]
- Updated dependencies [c606d51]
- Updated dependencies [5cd9d3d]
- Updated dependencies [1e54b1e]
  - @zhin.js/feature-kit@1.1.16
  - @zhin.js/console-contract@1.1.6
  - @zhin.js/contract@1.1.23
  - @zhin.js/plugin-runtime@1.2.0
  - @zhin.js/runtime@1.2.0
  - @zhin.js/page@1.1.18
  - @zhin.js/layout@1.1.18

## 1.1.24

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
  - @zhin.js/plugin-runtime@1.1.23
  - @zhin.js/layout@1.1.17
  - @zhin.js/page@1.1.17
  - @zhin.js/contract@1.1.22

## 1.1.23

### Patch Changes

- cbf1fb1: Unify Console page blueprints (`definePageBlueprint`, `defineAdapterPage`, `defineCommentReviewPage`, `projectBlueprintToImCard`, `projectBlueprintToCliPanel`) into `@zhin.js/console-contract` and `@zhin.js/page`, add zero-esbuild pure Blueprint synthesis + static client bundle mounting to `@zhin.js/pagemanager`, remove `@zhin.js/client` (React 19) and `.tsx` from all 30 server-side plugins and adapters (including `bilibili` and `juejin`), and remove legacy Era-1 Koa `PageManager` code.
- Updated dependencies [cbf1fb1]
- Updated dependencies [a1f1028]
- Updated dependencies [5419b88]
  - @zhin.js/console-contract@1.1.4
  - @zhin.js/page@1.1.16
  - @zhin.js/plugin-runtime@1.1.22
  - @zhin.js/layout@1.1.16
  - @zhin.js/contract@1.1.21

## 1.1.22

### Patch Changes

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

- Updated dependencies [fed2c27]
  - @zhin.js/page@1.1.15
  - @zhin.js/contract@1.1.20
  - @zhin.js/plugin-runtime@1.1.21
  - @zhin.js/layout@1.1.15

## 1.1.21

### Patch Changes

- Updated dependencies [299863a]
- Updated dependencies [4fe49b5]
  - @zhin.js/plugin-runtime@1.1.20
  - @zhin.js/layout@1.1.14
  - @zhin.js/page@1.1.14
  - @zhin.js/contract@1.1.19

## 1.1.20

### Patch Changes

- Updated dependencies [976886c]
  - @zhin.js/plugin-runtime@1.1.19
  - @zhin.js/contract@1.1.18
  - @zhin.js/layout@1.1.13
  - @zhin.js/page@1.1.13

## 1.1.19

### Patch Changes

- 5e878ba: fix(console): match Page/Layout projections by `$projection` brand instead of prototype identity, so Console topology no longer comes back empty when the runtime loads feature packages with a `?zhin-generation` query (Sandbox and other plugin pages were missing).
- Updated dependencies [5e878ba]
  - @zhin.js/page@1.1.12
  - @zhin.js/layout@1.1.12

## 1.1.18

### Patch Changes

- Updated dependencies [2c3610a]
- Updated dependencies [a9f4e48]
- Updated dependencies [2c3610a]
  - @zhin.js/plugin-runtime@1.1.18
  - @zhin.js/layout@1.1.11
  - @zhin.js/page@1.1.11
  - @zhin.js/contract@1.1.17

## 1.1.17

### Patch Changes

- @zhin.js/contract@1.1.16

## 1.1.16

### Patch Changes

- @zhin.js/contract@1.1.15

## 1.1.15

### Patch Changes

- 658a5fb: Console access is now per token. Entries in `http.tokens` can set `permissions` and `roles`. The Console filters navigation and page lists (`/entries`, `/console/api/pages`, `/console/api/topology`, page shells and the `pages:list` RPC) by the caller's token. Plugin `status` RPC is open to a non-admin token that holds the bound page's requirements. Full-scope tokens, and Hosts with no tokens configured, still see everything. Page lists are no longer evaluated with empty access, so pages that declare `requiredPermissions` are now visible to the users allowed to see them.
- af29996: 为 Page 元数据增加可选 titleI18n，在页面目录、导航与 Console 客户端注册链路中保留显式标题翻译。Sandbox 页面提供英文导航标题，缺少对应语言时保留插件原题，不修改路由或访问规则。
- b8e594e: Plugins can register Console status and limited actions with `definePluginConsoleRpc` and `pluginConsoleRpcToken`. Pages call them as `plugin.<pluginId>.status` and `plugin.<pluginId>.<action>` through the existing Console request, using `pluginRpc()` from `@zhin.js/client`. Access follows the bound page's `requiredPermissions` and `requiredRoles`. Actions need the full-scope token, and the demo token can read status only when the plugin opts in. Input, output and run time are bounded, and raw errors never reach the page.
- Updated dependencies [0fc0219]
- Updated dependencies [560c549]
- Updated dependencies [658a5fb]
- Updated dependencies [144a17b]
- Updated dependencies [af29996]
- Updated dependencies [9cade30]
- Updated dependencies [53bc6a0]
- Updated dependencies [e7b72a4]
- Updated dependencies [b8e594e]
- Updated dependencies [66b6404]
  - @zhin.js/plugin-runtime@1.1.17
  - @zhin.js/console-contract@1.1.3
  - @zhin.js/page@1.1.10
  - @zhin.js/contract@1.1.14
  - @zhin.js/layout@1.1.10

## 1.1.14

### Patch Changes

- @zhin.js/contract@1.1.13

## 1.1.13

### Patch Changes

- Updated dependencies [6da2bad]
  - @zhin.js/plugin-runtime@1.1.16
  - @zhin.js/contract@1.1.12
  - @zhin.js/layout@1.1.9
  - @zhin.js/page@1.1.9

## 1.1.12

### Patch Changes

- @zhin.js/contract@1.1.11

## 1.1.11

### Patch Changes

- a383380: 修复 source map：这些包之前的 `.js.map` / `.d.ts.map` 指向没有发布的 `src/`，调试和"跳转到定义"都找不到源码。现在 `.js.map` 内联了源码（`inlineSources`），也不再生成指不到源码的 `.d.ts.map`。运行时行为不变。

  预告：下一个大版本会移除发布包里冗余的 `.ts` 源码（很多包里的 `src/**/*.ts`，以及插件约定目录里与 `index.js` 并排的 `index.ts`），本次不做改动。深导入 `.ts` 文件的代码请改用包的 `exports` 入口，详见根目录 `CHANGELOG.md`。

  Source maps now embed their sources (`inlineSources`); dangling `.d.ts.map` files are no longer emitted. Heads-up: redundant published `.ts` sources will be removed in the next major. Switch any deep `.ts` imports to the package's `exports` entry.

  - @zhin.js/layout@1.1.8
  - @zhin.js/page@1.1.8
  - @zhin.js/contract@1.1.10

## 1.1.10

### Patch Changes

- Updated dependencies [9816c18]
- Updated dependencies [064b06d]
- Updated dependencies [7edd04c]
  - @zhin.js/plugin-runtime@1.1.15
  - @zhin.js/contract@1.1.9
  - @zhin.js/layout@1.1.7
  - @zhin.js/page@1.1.7

## 1.1.9

### Patch Changes

- @zhin.js/contract@1.1.8

## 1.1.8

### Patch Changes

- @zhin.js/contract@1.1.7

## 1.1.7

### Patch Changes

- 75e26a6: Raise the supported Node.js range to `>=22.19.0` (was `^20.19.0 || >=22.12.0`). `@zhin.js/ai` depends on undici 8, whose `engines` require Node >=22.19.0; on Node 20 it crashes at import (`webidl.util.markAsUncloneable is not a function`). CI already tests only Node 22 / 24 / 26. `zhin doctor`, `zhin new`, `zhin migrate` and `create-zhin-app` now check for and write the same range.
- fdc2148: Unblock external plugin authors.

  - Published manifests no longer expose the source-only `development` export condition (it pointed at `./src/*.ts`, which is not in the tarball, so Vitest 4 and other tools that enable `development` failed to import Zhin packages). Each package now carries `publishConfig.exports` without that condition; `pnpm publish` swaps it in when packing, and the monorepo keeps source-level development.
  - `zhin new` no longer crashes without arguments (uses inquirer `select` instead of the removed `list` prompt; same fix for `zhin onboard` and `zhin pub`). The generated package.json uses `^x.y.z` ranges derived from installed versions instead of `latest`, declares capability packages as optional peers (plus devDependencies for local tests) instead of dependencies, sets `zhin.entry` to `./plugin.js` and builds sibling JavaScript on `prepack`, fixes the adapter template test, and adds `--package-name`. `--skip-install` now also skips the project-root install.

- Updated dependencies [75e26a6]
- Updated dependencies [fdc2148]
  - @zhin.js/console-contract@1.1.2
  - @zhin.js/contract@1.1.6
  - @zhin.js/layout@1.1.6
  - @zhin.js/page@1.1.6
  - @zhin.js/plugin-runtime@1.1.14

## 1.1.6

### Patch Changes

- Updated dependencies [386150d]
- Updated dependencies [4778587]
- Updated dependencies [40537e3]
- Updated dependencies [681abf3]
  - @zhin.js/plugin-runtime@1.1.13
  - @zhin.js/contract@1.1.5
  - @zhin.js/layout@1.1.5
  - @zhin.js/page@1.1.5

## 1.1.5

### Patch Changes

- Updated dependencies [badcc1f]
  - @zhin.js/plugin-runtime@1.1.12
  - @zhin.js/layout@1.1.4
  - @zhin.js/page@1.1.4
  - @zhin.js/contract@1.1.4

## 1.1.4

### Patch Changes

- b9b3953: Load the optional TypeScript compiler only when Page/Layout source metadata is parsed. Allow pure JavaScript CLI projects without client pages to start without TypeScript, and report an explicit optional-peer installation error when compilation is requested.
  - @zhin.js/contract@1.1.3

## 1.1.3

### Patch Changes

- f12e39a: Track each loaded Feature entry's transitive local imports so edits to imported helper files reload only the affected capabilities, including helpers outside the entry directory, while refreshing the complete ESM import closure. Cache clean dependency graphs, resolve package imports with ESM conditions, handle `.mts` and `.cts` entries consistently, keep CommonJS require closures on the process-restart boundary, and discard removed-entry mappings only after a generation commits.
- Updated dependencies [fa542a2]
  - @zhin.js/console-contract@1.1.1
  - @zhin.js/layout@1.1.3
  - @zhin.js/page@1.1.3

## 1.1.2

### Patch Changes

- Updated dependencies [36c2eb9]
  - @zhin.js/plugin-runtime@1.1.11
  - @zhin.js/layout@1.1.2
  - @zhin.js/page@1.1.2
  - @zhin.js/contract@1.1.2

## 1.1.1

### Patch Changes

- Updated dependencies [13f7301]
- Updated dependencies [ef92a6d]
- Updated dependencies [8740059]
- Updated dependencies [3d42fc9]
- Updated dependencies [f474b1d]
- Updated dependencies [2dbbc15]
- Updated dependencies [31b42a8]
- Updated dependencies [65d0391]
- Updated dependencies [cf83528]
- Updated dependencies [df9f76b]
- Updated dependencies [0724ddd]
  - @zhin.js/plugin-runtime@1.1.10
  - @zhin.js/page@1.1.1
  - @zhin.js/contract@1.1.1
  - @zhin.js/layout@1.1.1

## 1.1.0

### Minor Changes

- 1fc6270: Reset all 88 published official packages onto the owner-governed 1.1.x stable line. Packages whose historical 1.1.0 version is still available publish as 1.1.0; packages where npm permanently reserves that version use the next available 1.1.x patch. Historical higher version lines remain installable but are superseded, and routine releases after this reset are patch-only.

### Patch Changes

- Updated dependencies [1fc6270]
  - @zhin.js/console-contract@1.1.0
  - @zhin.js/contract@1.1.0
  - @zhin.js/layout@1.1.0
  - @zhin.js/page@1.1.0
  - @zhin.js/plugin-runtime@1.1.9

## 2.0.23

### Patch Changes

- @zhin.js/contract@1.0.19

## 2.0.22

### Patch Changes

- @zhin.js/contract@1.0.18

## 2.0.21

### Patch Changes

- Updated dependencies [12025ee]
- Updated dependencies [09b14d6]
  - @zhin.js/plugin-runtime@1.1.8
  - @zhin.js/layout@1.0.13
  - @zhin.js/page@1.0.13
  - @zhin.js/contract@1.0.17

## 2.0.20

### Patch Changes

- @zhin.js/contract@1.0.16

## 2.0.19

### Patch Changes

- Updated dependencies [67ef8c4]
  - @zhin.js/plugin-runtime@1.1.7
  - @zhin.js/layout@1.0.12
  - @zhin.js/page@1.0.12
  - @zhin.js/contract@1.0.15

## 2.0.18

### Patch Changes

- @zhin.js/contract@1.0.14

## 2.0.17

### Patch Changes

- @zhin.js/layout@1.0.11
- @zhin.js/page@1.0.11

## 2.0.16

### Patch Changes

- @zhin.js/contract@1.0.13
- @zhin.js/layout@1.0.10
- @zhin.js/page@1.0.10

## 2.0.15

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

- Updated dependencies [63253bb]
  - @zhin.js/plugin-runtime@1.1.6
  - @zhin.js/layout@1.0.9
  - @zhin.js/page@1.0.9
  - @zhin.js/contract@1.0.12

## 2.0.14

### Patch Changes

- Updated dependencies [c106ecc]
- Updated dependencies [daffd4c]
- Updated dependencies [e40b048]
  - @zhin.js/plugin-runtime@1.1.5
  - @zhin.js/layout@1.0.8
  - @zhin.js/page@1.0.8
  - @zhin.js/contract@1.0.11

## 2.0.13

### Patch Changes

- f8c7a54: fix: im
- Updated dependencies [f8c7a54]
  - @zhin.js/contract@1.0.10
  - @zhin.js/layout@1.0.7
  - @zhin.js/page@1.0.7
  - @zhin.js/console-contract@1.0.1
  - @zhin.js/plugin-runtime@1.1.4

## 2.0.12

### Patch Changes

- Updated dependencies [afc0e66]
  - @zhin.js/plugin-runtime@1.1.3
  - @zhin.js/layout@1.0.6
  - @zhin.js/page@1.0.6

## 2.0.11

### Patch Changes

- Updated dependencies [c8f4d45]
  - @zhin.js/plugin-runtime@1.1.2
  - @zhin.js/layout@1.0.5
  - @zhin.js/page@1.0.5

## 2.0.10

### Patch Changes

- @zhin.js/contract@1.0.9

## 2.0.9

### Patch Changes

- @zhin.js/contract@1.0.8

## 2.0.8

### Patch Changes

- @zhin.js/contract@1.0.7

## 2.0.7

### Patch Changes

- @zhin.js/layout@1.0.4
- @zhin.js/page@1.0.4

## 2.0.6

### Patch Changes

- Updated dependencies [cdf64e7]
- Updated dependencies [2d0a159]
- Updated dependencies [078e3f7]
- Updated dependencies [fa66c4c]
  - @zhin.js/plugin-runtime@1.1.1
  - @zhin.js/layout@1.0.3
  - @zhin.js/page@1.0.3
  - @zhin.js/contract@1.0.6

## 2.0.5

### Patch Changes

- e5c84ed: Adapter 多账号：插件实例 config 支持 `endpoints: [{name, ...覆盖}]` 数组，`expandEndpointConfigs` 将一个实例展开为多个 endpoint record（id 为 `<slotId>~<name>`，顶层字段共享、逐项覆盖），替代多 `instanceKey` 方案；Console `/api/plugins` 收敛为一个插件卡片 + 多 endpoint。icqq / qq schema 与 README 补 `endpoints` 配置。

  Plugin Runtime Console Host：补 `/esm/*` React/router ESM 代理路由（legacy `consoleApiRouter` 对齐），TypeScriptClientBuilder 裸导入改写为 `/esm/<enc>.mjs`。

- Updated dependencies [3ea84a0]
- Updated dependencies [1ddcd70]
  - @zhin.js/plugin-runtime@1.1.0
  - @zhin.js/layout@1.0.2
  - @zhin.js/page@1.0.2
  - @zhin.js/contract@1.0.5

## 2.0.4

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

- Updated dependencies [447f3e2]
  - @zhin.js/plugin-runtime@1.0.1
  - @zhin.js/layout@1.0.1
  - @zhin.js/page@1.0.1
  - @zhin.js/contract@1.0.4

## 2.0.3

### Patch Changes

- 872c583: fix: 代码格式优化
- Updated dependencies [872c583]
- Updated dependencies [872c583]
  - @zhin.js/contract@1.0.3

## 2.0.2

### Patch Changes

- 5cc9c03: fix: ai 优化
- Updated dependencies [5cc9c03]
  - @zhin.js/contract@1.0.2

## 2.0.1

### Patch Changes

- c8f8207: fix: 修复内存泄露问题
- Updated dependencies [c8f8207]
  - @zhin.js/contract@1.0.1

## 1.0.4

### Patch Changes

- 7e14f8d: fix: 统一发个版,优化一些列安全问题
- Updated dependencies [7e14f8d]
  - @zhin.js/console-types@0.1.5

## 1.0.3

### Patch Changes

- 0db9fed: fix: deno deploy
- f19d2e0: fix: remove multiple runtime support
- Updated dependencies [f19d2e0]
  - @zhin.js/console-types@0.1.4

## 1.0.2

### Patch Changes

- 775427e: fix: edge 支持
- Updated dependencies [775427e]
  - @zhin.js/console-types@0.1.3

## 1.0.1

### Patch Changes

- 32049f5: fix: init publish
- Updated dependencies [32049f5]
  - @zhin.js/console-types@0.1.2

## 1.0.0

### Major Changes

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

## 0.1.1

### Patch Changes

- e28fd7c: fix: 重新发版
- Updated dependencies [e28fd7c]
  - @zhin.js/console-types@0.1.1
