# create-zhin-app

## 1.3.31

### Patch Changes

- Updated dependencies [b6a0f56]
- Updated dependencies [71159e2]
- Updated dependencies [a0555ee]
  - @zhin.js/runtime@1.9.8

## 1.3.30

### Patch Changes

- 67c38d2: 脚手架自带的插件技能不再要求 `plugin.ts` 必须默认导出 `definePlugin()`：顶层直接写 `command('hello', fn, opts)` 的单文件插件同样合规（包名带点时仍需写 `definePlugin({ name })`），AI 不会再把它当成缺陷改掉。
  - @zhin.js/runtime@1.9.7

## 1.3.29

### Patch Changes

- da745d6: Wave-2 DX, onboarding, and schedule dry-run backend upgrades:

  - Add non-mutating, non-delivering `TimerScheduler.dryRunJob` / `AssistantRuntimeHandle.jobs.dryRun`, `dryRun?: boolean` support on `POST /api/schedules/run`, and WS Console RPC `schedule:run` (`dryRun: true`).
  - Extend `zhin create` with `schedule`, `skill`, and multi-file `agent` scaffolding with atomic existence checks and optional peer declarations.
  - Streamline `configureAI` into a 3-step quickstart with empty API key placeholder support, provider-scoped env vars, and a non-blocking live connectivity probe.

- c2d3c1a: Replace polynomial trim regular expressions in AI wizard with linear-time trimming.
- b54f7ef: MySQL 驱动 `mysql2` 的最低版本提高到 3.25.0，修复服务器开启 `NO_BACKSLASH_ESCAPES` 模式时的 SQL 注入漏洞（GHSA-f763-mv98-7rv9）。新建项目和在 Console 里安装 MySQL 驱动时改用 `^3.27.0`。已经装了旧版的项目，请先升级 `@zhin.js/database`，再在项目目录运行 `pnpm add mysql2@^3.27.0`。

  `mysql2` 3.26 起，没有 TLS 时默认拒绝 MySQL 8 默认账号的首次登录。数据库在本机时 Zhin 会自动处理，不需要改配置；数据库在其他主机（包括 Docker Compose 里的服务名）且报 `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` 时，请在 `database` 下配置 `ssl`，或在可信网络里设置 `allowPublicKeyRetrieval: true`。

- Updated dependencies [bb8e1a0]
- Updated dependencies [9fbb8dc]
  - @zhin.js/runtime@1.9.7

## 1.3.28

### Patch Changes

- Updated dependencies [266f756]
- Updated dependencies [1c7f31d]
- Updated dependencies [d17d64a]
- Updated dependencies [4b31380]
  - @zhin.js/runtime@1.9.6
  - @zhin.js/kernel@1.8.8

## 1.3.27

### Patch Changes

- b64284c: Fix several commands that reported success or asked questions they should not:

  - `zhin setup -y --adapter <name>` and `create-zhin-app -y --adapter <name>` no longer prompt. Credentials stay empty in `.env` and are listed at the end; an adapter that is already configured, and values already in `.env`, are kept.
  - `zhin install zhin.js-<name>` declares the plugin under a valid alias (`<name>`), never one the runtime rejects.
  - `zhin create tool` and `zhin new` declare `@zhin.js/tool` and `@zhin.js/skill` as required peers, so an app that installs the plugin gets them and starts. The plugin check reports required Features that are only optional peers, and the startup error names the `pnpm add` command that fixes it.
  - New projects and `zhin new` plugins use the same `@types/node` range, so a workspace plugin no longer installs a second copy of the Zhin packages.
  - `zhin search` also reads the marketplace index, so Chinese names and descriptions match.

- e97b936: 发版期间创建项目不再失败：同一次发布的 CLI、Agent 或适配器还没在 npm 上架时，安装前会提示并等待，上架后自动继续。
- 69ab28d: fix(cli): `zhin setup --enable-ai` no longer replaces the project's `database` or its existing `ai` settings, installs Feature packages such as `@zhin.js/agent` without an error, and a failed install rolls back even when the lockfile was older than package.json; the interactive database step first offers to keep the database in use
- Updated dependencies [b457d14]
- Updated dependencies [b64284c]
- Updated dependencies [5d202a0]
- Updated dependencies [64f3049]
  - @zhin.js/runtime@1.9.5
  - @zhin.js/kernel@1.8.7

## 1.3.26

### Patch Changes

- a596d27: 官方插件的回复不再按消息模板展开：回复里带的用户输入和外部接口文字按原文发出。

  - `definePlugin()` 新增 `messageTemplates`（默认 `true`）；写 `false` 后该插件发出的所有文字按原文发送。除 `group-suite` 外的官方插件都已关闭。
  - 命令报错、`UserFacingError` 文字、菜单提示、会话管理和功能设置命令的回复，以及定时任务中除 `template` 模式外的输出，都按原文发送；Agent 的 `thinkingMessage` 与 `errorTemplate` 也不再展开 `${…}`（`{error}` 照常替换）。
  - 出站中间件改写消息并加入组件时，已经展开过的文字不再被二次展开。
  - 新增 `literalText()`；`zhin new` 生成的插件默认带 `messageTemplates: false`。
  - 需要同时升级 `zhin.js` 和插件才会生效。仍使用模板的第三方插件，回复里引用的外部文字要用 `untrustedContent()` 单独分段，或关闭模板。

- Updated dependencies [d6f6d7c]
- Updated dependencies [a596d27]
  - @zhin.js/kernel@1.8.6
  - @zhin.js/runtime@1.9.4

## 1.3.25

### Patch Changes

- 24206f3: Node.js 低于 22.19.0 时，`npm create zhin-app` 和 `zhin` 命令直接提示需要升级，不再报依赖的语法错误或 `bad option: --experimental-strip-types`。

  NapCat 适配器的 README 不再链接已下线的 NapCat 文档站。Slack 适配器的 README 补上 SDK 升级后的代理说明（只支持 Node.js）。

- Updated dependencies [61204d3]
  - @zhin.js/runtime@1.9.3

## 1.3.24

### Patch Changes

- 8a98271: chore(deps): upgrade chalk 6, cross-spawn 8, dotenv 18, entities 9, he 2, marked 18, shiki 4 and string-width 9, and align lucide-react on 1.x
  - @zhin.js/runtime@1.9.2
  - @zhin.js/kernel@1.8.5

## 1.3.23

### Patch Changes

- @zhin.js/runtime@1.9.1
- @zhin.js/kernel@1.8.4

## 1.3.22

### Patch Changes

- 9f62aca: `@zhin.js/agent-feature`, `@zhin.js/mcp-feature` and `@zhin.js/prompt-section` are merged into `@zhin.js/agent` and removed. Their APIs now come from `@zhin.js/agent/feature/agent`, `@zhin.js/agent/feature/mcp` and `@zhin.js/agent/feature/prompt-section` (`defineAgentPromptSection` is also exported by `@zhin.js/agent` and `zhin.js/agent`), and the providers are the named providers `agent`, `mcp` and `prompt-section` of `@zhin.js/agent`: reference them as `{ "package": "@zhin.js/agent", "feature": "<name>" }` in `zhin.features`.

  `@zhin.js/agent` stays an optional install tier: the official adapters list it as an optional peer and mount the `agent` Feature with `"optional": true`, and the references inferred from `agents/`, `mcps/` and `prompt-sections/` are optional, so a project without the Agent loads those plugins and skips the directories. The AI setup wizard declares `{ package: '@zhin.js/agent', feature: 'prompt-section' }` instead of installing `@zhin.js/prompt-section`, and the Console's Prompt Section listing no longer imports the Agent at all.

- 9cf4313: `@zhin.js/html-renderer` and `@zhin.js/tailwind` are merged into `@zhin.js/components` as the `/html` and `/tailwind` subpaths, with unchanged exports.

  **Action needed if you installed `@zhin.js/html-renderer`:** the native engine `@pixel.js/shotium` is now an optional peer of `@zhin.js/components`. Replace the old dependency with `pnpm add @zhin.js/components@latest @pixel.js/shotium` (earlier `@zhin.js/components` releases have no `/html`); without the engine, outbound HTML falls back to text. The instance logs a warning at startup when it still finds the old package, `zhin doctor` asks for the two new packages (`--fix` writes them), and `zhin doctor` / `zhin migrate` list both old packages with the imports to rewrite.

- b9c4e0c: `@zhin.js/page` and `@zhin.js/layout` are merged into `@zhin.js/console` and removed. Their providers are now the named providers `page` and `layout` of `@zhin.js/console` (subpaths `@zhin.js/console/feature/page` and `@zhin.js/console/feature/layout`, Node only): reference them as `{ "package": "@zhin.js/console", "feature": "page" }` in `zhin.features`, and import `definePage` from `@zhin.js/console/plugin` (`zhin doctor` / `zhin migrate` rewrite `@zhin.js/page` imports there). The wire-contract entries (`@zhin.js/console`, `/plugin`, `/entries`) still import nothing; only the `/feature/*` subpaths use `@zhin.js/kernel`, now the package's single dependency.

  Official plugins and adapters with Console pages depend on `@zhin.js/console` instead of the two removed packages, and new projects from `create-zhin-app` no longer install them.

- d14eaf0: New projects include the Sandbox adapter unless `--adapter` lists others, so the first onboarding step ("try a chat") opens a working chat. `zhin new` mounts the created plugin in the project configuration, and `zhin create` run in a bot project only changes `package.json` when the capability is not built into `zhin.js` (tools go to `dependencies`).
- 76fe303: `@zhin.js/scaffold-wizard` is merged into `create-zhin-app` as the `create-zhin-app/wizard` subpath. The exports are unchanged: replace the import and drop the old dependency. `create-zhin-app` now packs the release version ranges it writes into new projects itself. `zhin doctor` and `zhin migrate` list the old package and point at each import to rewrite.

  If `pnpm-workspace.yaml` sets `minimumReleaseAge` and exempts Zhin with `minimumReleaseAgeExclude: ['zhin.js', '@zhin.js/*']`, add `create-zhin-app` to that list: the CLI and the gateway now depend on it, and the `@zhin.js/*` pattern does not cover it.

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

## 1.3.21

### Patch Changes

- Updated dependencies [685715d]
- Updated dependencies [02669c6]
- Updated dependencies [b2d50f9]
  - @zhin.js/kernel@1.8.2
  - @zhin.js/scaffold-wizard@1.4.20

## 1.3.20

### Patch Changes

- e549854: `@zhin.js/console-protocol`, `@zhin.js/console-contract` and `@zhin.js/contract` are merged into `@zhin.js/console` (3.1.0; the name's 3.0.x releases were an early Console service plugin): the wire contract is the main entry, the plugin Page / Layout contract is `@zhin.js/console/plugin`, and the browser entry registration types are `@zhin.js/console/entries` (the `SIDE_EVENT_*`, `INBOX_RPC` and `ENDPOINT_RPC` re-exports are gone; import them from `@zhin.js/console`). `@zhin.js/console-ui` is published as `@zhin.js/ui` with the same API and subpaths; change plugin `peerDependencies` too. The remote Console updates separately from projects: the UI library registers itself under both `@zhin.js/ui` and the old `@zhin.js/console-ui` shared-module id, and newly built plugin pages fall back to the old id on a Console that has not updated yet. Plugin page sources must import `@zhin.js/ui` and `@zhin.js/console/plugin` to build with this `@zhin.js/pagemanager`. `zhin doctor` and `zhin migrate` list the four old packages and point at each import to rewrite.
- 9d62ed9: Implement zero-dependency isomorphic `next-intl`-style multi-language i18n across Node and Browser (ADR 0071):

  - Open BCP-47 `Locale` (`BuiltInLocale | (string & {})`) with deterministic fallback chains (`zh-HK → zh-TW → zh-CN → en`, `ja-JP → ja → zh-CN → en`, etc.)
  - Nested JSON namespaces, lightweight single-pass ICU `{var}` / `plural` / `select` formatting, and native `Intl` formatters (`createTranslator`, `createFormatter`, `formatMessage`)
  - React `IntlProvider`, `useTranslations` (static + lazy per-locale loaders), `useCurrentLocale`, and `useFormatter` in `@zhin.js/client`
  - Full zero-legacy migration of all server `createMessages` and browser `useLocale` call sites across the entire monorepo and removal of both legacy APIs

- 73637fa: 生产环境（`NODE_ENV=production`，如官方生产容器模板）下通过 Console 安装、卸载或升级插件时，pnpm 9 和 npm 会顺带删掉 `devDependencies`（输出 "devDependencies: skipped because NODE_ENV is set to production"），其中的 `typescript` 被删后实例编译 Console 页面报「Console Page/Layout compilation requires the optional typescript peer dependency」，起不来。现在网关执行依赖变更时保留 `devDependencies`（pnpm 设 `npm_config_production=false`，npm 设 `npm_config_include=dev`；环境里已显式配置这些项时不覆盖）。`create-zhin-app` 生成的项目把 `typescript` 放进 `dependencies`，`--prod` 安装也不会丢；`zhin runtime migrate` 不再给这种项目往 devDependencies 重复补 typescript，`zhin doctor` 的修复建议改为 `pnpm add typescript`。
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
- Updated dependencies [7a9880b]
- Updated dependencies [6c864a9]
  - @zhin.js/kernel@1.8.1
  - @zhin.js/scaffold-wizard@1.4.19

## 1.3.19

### Patch Changes

- 075ecc7: Merge `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` into `@zhin.js/kernel`. The kernel is now the one base package for plugins, Feature packages and Hosts: the plugin model (plugin tree, Scope, tokens, snapshots, generations and Host contracts), the Feature provider kit (`defineFeatureProvider`, convention discovery, owner-aware projection) and the shared primitives it already had. The JavaScript runtime adapter moves from `@zhin.js/plugin-runtime/js-runtime` to `@zhin.js/kernel/js-runtime`. Every export keeps its name; rewrite `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` imports and `declare module` augmentations (such as `AdapterRegistry`) to `@zhin.js/kernel`. `zhin doctor` and `zhin migrate` list both old packages as merged and point at each import and `declare module` to rewrite. `zhin.js` re-exports the whole kernel.
- Updated dependencies [607e9b2]
- Updated dependencies [075ecc7]
  - @zhin.js/kernel@1.8.0
  - @zhin.js/scaffold-wizard@1.4.18

## 1.3.18

### Patch Changes

- Updated dependencies [8b263bd]
  - @zhin.js/scaffold-wizard@1.4.17

## 1.3.17

### Patch Changes

- @zhin.js/scaffold-wizard@1.4.16

## 1.3.16

### Patch Changes

- Updated dependencies [6f49f4f]
  - @zhin.js/plugin-runtime@1.5.7
  - @zhin.js/scaffold-wizard@1.4.15

## 1.3.15

### Patch Changes

- Updated dependencies [5e5da1e]
  - @zhin.js/plugin-runtime@1.5.6
  - @zhin.js/scaffold-wizard@1.4.14

## 1.3.14

### Patch Changes

- Updated dependencies [4689513]
  - @zhin.js/plugin-runtime@1.5.5
  - @zhin.js/scaffold-wizard@1.4.13

## 1.3.13

### Patch Changes

- 548bcaa: Fix four new-user onboarding friction points:

  - Support `-h` / `--help` in `create-zhin-app` with localized usage text and exit code 0.
  - Remove hardcoded `packageManager` from generated user `package.json` to avoid Corepack version-mismatch prompts.
  - Avoid false `Sandbox 首跑` warnings in `zhin doctor` on fresh minimal projects that have not installed `@zhin.js/adapter-sandbox`.
  - Auto-enable `@zhin.js/adapter-sandbox` with default `{ endpoints: [{ id: 'sandbox-bot' }] }` config during `zhin install`.

- Updated dependencies [bc73e6a]
- Updated dependencies [9042cfe]
  - @zhin.js/plugin-runtime@1.5.4
  - @zhin.js/scaffold-wizard@1.4.12

## 1.3.12

### Patch Changes

- a401463: 移除已废弃的 `@types/inquirer` 开发依赖。npm 已将它标记为废弃的 stub 类型包，`inquirer` 自身已带类型声明，类型解析不受影响。
- Updated dependencies [24171f6]
- Updated dependencies [a401463]
  - @zhin.js/plugin-runtime@1.5.3
  - @zhin.js/scaffold-wizard@1.4.11

## 1.3.11

### Patch Changes

- dd6f283: **发布冷却不再静默；`zhin update --dry-run` 以 `latest` 标签为准**（#1250）。

  - `zhin install` / `zhin update` 完成后读取 `node_modules`，把实际装上的版本与目标比较（`latest` 标签，或指定的精确版本 / dist-tag；`update` 不带包名时检查根项目声明的全部 Zhin 包，`latest` 超出声明范围时取范围内不高于它的最高版本），逐个列出没装上的包与原因：pnpm 发布冷却（`minimumReleaseAge`）时写明「发布不足 24 小时，已暂缓，当前为 …（约 … 后可安装）；需要立即升级请运行 zhin migrate」，其他包提示写 `minimumReleaseAgeExclude`，非冷却原因单独说明；项目 `locale: en` 时用英文。`update` 此时报「! update 部分完成」而不是「✓ update 完成」，退出码仍为 0（事务成功并保留，冷却是 pnpm 的有意策略）。registry 不可达时跳过检查。
  - 脚手架（create-zhin-app）安装依赖后同样列出因冷却停在旧版本的 Zhin 包，并提示 `pnpm exec zhin migrate`。
  - `zhin update --dry-run` 的「最新」改为 registry 的 `latest` 标签（`npm view <name> dist-tags versions`），不再把版本号最大的稳定版当成最新：高于 `latest` 的废弃版本线（如 `latest` 1.1.38 时的 5.0.1）不再显示为「超出范围」的升级建议；范围内的目标与 pnpm 一致（`latest` 在范围内就取它）。
  - Console 的 `GET /api/marketplace/updates` 覆盖项目依赖中已安装的全部插件（以前只读已废弃的 `package.json#zhin.plugins`，Console 插件详情的「注册表 latest」因此退回显示本地版本），并在 `latest` 仍处于 pnpm 发布冷却期时附带可选字段 `releaseCooldown: { publishedAt, availableAt, minimumReleaseAge }`。
  - `@zhin.js/scaffold-wizard` 新增共享的冷却检查 `findReleaseShortfalls` / `formatReleaseShortfalls` 等导出。
  - 审查修正：`install` 不带版本时目标固定为 `latest`（精确版本项目、新大版本在冷却期时也会提示）；`update <包名>` 对只由工作区成员声明的包读该成员的 `node_modules`，读不到已安装版本时不判为未达标；别名、`workspace:`、`link:` 等不查询 registry。整个核对约 10 秒截止，首个查询连不上 registry 即放弃，核对前输出「正在核对 registry latest…」；提示按场景给出 `zhin stop` 后再 migrate、`--include-pinned`，或（dist-tag 安装）`minimumReleaseAgeExclude` 写法；「部分完成」标题在标准输出、明细在标准错误输出，直连安装同样处理。
  - 冷却时长由 `@zhin.js/plugin-runtime` 新增的 `readProjectReleaseCooldown` 统一读取（`pnpm-workspace.yaml`、pnpm 10 的 `.npmrc` / `package.json#pnpm`、pnpm 11 默认 1 天），CLI、脚手架与 Console 共用；目标版本已在 `minimumReleaseAgeExclude` 中时不归因于冷却。
  - Console `/api/marketplace/updates` 只查询以 registry 版本范围声明的依赖，跳过 `.npmrc` 指向私有 registry 的 scope，并发上限 4；`releaseCooldown` 只在 `latest` 高于已装版本时附带，发布时间优先取 `/latest` 的 `publish_time`。
  - Console 更新检查同时遵循 `.npmrc` 默认 `registry=`（私有默认源时不查询无 scope 的插件，npmjs 与常见公共镜像视为同源），放行 dist-tag 声明的插件，整体约 15 秒截止；`minimumReleaseAgeExclude` 跨行的 `[...]` 写法可正确读取；`npm view` 关闭重试并按剩余时间设置 `--fetch-timeout`，断网时尽快失败。
  - 机器人审查修正：`install name@=1.2.3` / `name@v1.2.3` 按精确版本、`install name@^1` 按该范围内最新版本核对；指定版本未装上时提示 `minimumReleaseAgeExclude` 而不是 `zhin migrate`；多个工作区成员声明同一包时核对已安装版本最低的那个；范围要求预发布时回退目标保留预发布；`pnpm --version` 计入核对时限；`zhin update --dry-run` 回退目标不高于 `latest`、不显示降级；脚手架按 semver 处理 `^0.0.z` 等范围并回退到范围内最新版本；Console 读取 `NPM_CONFIG_USERCONFIG` 指定的用户 `.npmrc`；`minimumReleaseAgeExclude` 比较版本时忽略构建元数据；`package.json` 为 `null` 时不再抛错。

- Updated dependencies [dd6f283]
  - @zhin.js/scaffold-wizard@1.4.10
  - @zhin.js/plugin-runtime@1.5.2

## 1.3.10

### Patch Changes

- Updated dependencies [76d47ab]
  - @zhin.js/scaffold-wizard@1.4.9

## 1.3.9

### Patch Changes

- Updated dependencies [b29ce7c]
  - @zhin.js/scaffold-wizard@1.4.8

## 1.3.8

### Patch Changes

- 6fdf09d: - 统一调度能力与 CLI 收口：整合 `schedule` 调度体系，新增确定性模板/工具定时任务执行、安全 `${...}` 模板表达式求值与系统运行属性暴露，精简 CLI 重复子命令。
  - 极简插件与命令开发语法糖：支持省略 `definePlugin` 的单文件顶层声明与 `command`/`component`/`handler`/`middleware`/`schedule`/`tool` 极简写法，补全完整类型推导，同步适配 `@zhin.js/testing`。
  - 修复群聊交互超时残留问题：超时或结算后的数字文本交互立即清理并重置编号，避免无关群消息反复触发「交互已过期」。
  - 全面升级 `/chat` 沙盒与内置插件 Console 页面：提供 `/chat` 路由与 WS 别名、行内所见即所得 Markdown 编辑器与前缀指令面板、三标签吸顶调试抽屉、诊断深链、账号卡片快捷会话入口与 Fresh Airy Cyan-Teal 视觉体系。
- Updated dependencies [6fdf09d]
- Updated dependencies [f87c94a]
  - @zhin.js/plugin-runtime@1.5.1
  - @zhin.js/scaffold-wizard@1.4.7

## 1.3.7

### Patch Changes

- 24de3f2: **文档**（#1250 `send-chain-docs-stale-names`）：发送链改用现行名字描述——`Message.$reply` / Runtime 出站端口 → `OutboundRenderer` → 出站中间件 → 平台 `Endpoint`，不再写已不存在的 `Adapter.sendMessage` → `renderSendMessage` → `before.sendMessage`（core README、项目模板 Skill）。

## 1.3.6

### Patch Changes

- 1bbed63: #1250 第 88 批：CLI 无终端时不再卡住、迁移脚本与脚手架一致、Console 新增账号不算配置漂移、CLI 输出不夹数据库日志。

  - `@zhin.js/cli`：标准输入不是终端（管道、`< /dev/null`、CI）时，`zhin console user create` / `user passwd` 不带 `--password-stdin`、`zhin console init` 的交互向导（或只给 `--owner` 没给 `--password-stdin`）、`zhin console init --reset-store` 不带 `--yes` 不再进入交互提问一直等待，而是直接报错退出（退出码 1）并提示改用 `--password-stdin` / `--owner` / `--yes`。`zhin setup` 的交互步骤、`zhin onboard`、不带插件名的 `zhin install` 同样直接报错；`zhin setup --global` 在无终端时直接报错，不再先创建一个空的 `~/.zhin`；`zhin setup --bootstrap` 遇到已存在的引导文件与 `--yes` 一样跳过；`zhin uninstall plugin` 无终端时不再询问、保留本地插件目录，新增 `--remove-dir` 直接删除本地插件目录且不询问（交互终端同样）。`ConsoleCliIo` 新增可选 `interactive()`。
  - `@zhin.js/cli`：`zhin migrate` 不再给项目加 `scripts.daemon`，补齐的 scripts 与 `create-zhin-app` 新项目完全一致（`dev` / `start` / `stop` / `preview` / `build`，已有的不动）；`RECOMMENDED_START_SCRIPTS` 去掉 `daemon`，新增 `RECOMMENDED_PROJECT_SCRIPTS` / `LEGACY_PROJECT_SCRIPTS`，测试直接与脚手架的 `CREATE_BOT_SCRIPTS` 比对。
  - `@zhin.js/scaffold-wizard`：`zhin setup` 无终端时的报错文案加入 `WIZARD_MESSAGES`，`--locale en` 显示英文。
  - `create-zhin-app`：新项目的 scripts 抽成 `src/scripts.ts` 的 `CREATE_BOT_SCRIPTS`（内容不变）。
  - `@zhin.js/adapter`：在 Console 新增的账号（`Adapter.add`）记 `origin: 'console'`，替换账号时沿用，从配置导入或写回配置文件时去掉（写回失败则保留），所以写回后再从配置文件删掉仍算漂移。这样的账号不在配置文件里不算漂移：`configDrift()` 仍把它列为 `snapshot_only` 并带 `origin: 'console'`（可写回），启动日志的 `endpoint_config_drift` 警告不再列它；新增 `isEndpointConfigDivergence()`。账号元数据（`list()`）不含 `origin`。
  - `zhin.js`：Console「需要你处理」的账号差异项（以及据此计数的 `zhin status` / `zhin doctor`）不再包含 Console 新增的账号；「已不在配置文件（仍按已保存账号运行）」改为「仅存在于已保存账号中（配置文件里没有，仍按已保存账号运行；若是有意删除，请在账号页删除该账号，或写回配置文件）」，英文同步。
  - `@zhin.js/database`：`Database disconnected from dialect: …`、PostgreSQL / MySQL 的连接池创建与关闭、MongoDB 的连接关闭、Redis 的连接建立 / 就绪 / 关闭日志降为 debug，`zhin doctor` 等 CLI 命令的输出里不再出现 `[INFO] [database] …` 行。

- Updated dependencies [1bbed63]
- Updated dependencies [c6edbc1]
  - @zhin.js/scaffold-wizard@1.4.6

## 1.3.5

### Patch Changes

- 49f9042: 统一显示语言类型、语言解析与列表分隔（zhinjs/zhin#1250 第 77 批）。

  - 新增：`@zhin.js/plugin-runtime` 导出 `formatList(locale, items, { separator? })`（`list` 默认 `、` / `, `，`comma` 为 `，` / `, `，`semicolon` 为 `；` / `; `；只拼接，英文不加 `and`），经 `zhin.js` 主入口与 `zhin.js/i18n` 再导出；`queryLocale()` 严格解析 `?locale=`；`projectLocale()` 从 `@zhin.js/core/runtime` 移入（core 不再导出）。
  - 命令的语言回退改走与消息相同的项目语言（先取 generation 投影的项目语言，再取根配置 `locale`）；之前命令只读根配置。消息自带的语言不合法时回退项目语言，而不是固定的 `zh-CN`。
  - Console 接口：`/conversations/workspaces/commands`、`/conversations/outcomes`、`/entries`、`/console/api/pages`、Console 首页与插件市场搜索的 `?locale=` 之前把非法值当作中文（或忽略），现在与任务、权限说明接口一样严格：不支持或重复的值返回 400（`invalid_locale`）。缺省行为不变。400 响应由 `@zhin.js/host-http` 新增导出的 `invalidLocaleResponse()` 统一给出（实例路由与插件市场共用，错误文案中英文一致：`locale 只能是 zh-CN 或 en（locale must be zh-CN or en）`；插件市场之前只有英文）。页面标题按 `titleI18n[locale]` 精确取值：`titleI18n` 的键只能是 `zh-CN` / `en`，不再按 `zh` / `en-US` 等前缀或其他键猜测。
  - 删除别名类型（不留兼容）：`@zhin.js/client` 的 `PluginUiLocale`（改为再导出 `@zhin.js/console-protocol` 新增的 `ConsoleLocale`），`@zhin.js/console-contract` 的 `PageKeywordLocale` 与 `DeclarativeUiLocale`（合并为本包零依赖的 `ConsoleLocale`），`@zhin.js/page` 对这两个类型的再导出；内部别名 `PlatformGuidanceLocale`、`CreateLocale`、`SandboxLocale`、`AdapterConsoleLocale` 一并删除。其余内联的 `'zh-CN' | 'en'` 改用 `Locale` / `ConsoleLocale`。
  - 语言判定改用 `resolveLocale()`：Agent 未执行工具提示与协作补充文案不再按 `en` 前缀猜测（`en-US` 之类的值回退中文；实际传入的都是已解析的语言）；系统提示的平台说明在缺少语言时改为中文（之前英文）；重启回执、消息结局文案、create-zhin、ICQQ 辅助脚本、成语接龙动作词同样改用统一解析。成语接龙的开局动作词（`chainStartAction`）之前把任何不以 `zh` 开头的值（如 `en-US`、`fr`）当作英文、给出 `pinyin` / `char`；现在只有 `en` 给出英文，其余不支持的值与缺省一样回退中文的「同音」/「同字」（`zh-CN` 与 `en` 不变）。B 站与掘金 Console RPC 删除各自的 `localeOf`。
  - 列表分隔统一用 `formatList`，输出不变：命令建议、回复兜底的工具列表、工具审批卡、群规豁免、账号命令字段、Console 提醒、地震订阅地区与数据源告警、游戏大厅、轮盘、文字冒险、猜词选项、内容审核动作、网络工具与 RSS 任务详情。`@zhin.js/command` 与 Agent 文案表中的分隔符条目（`suggestionSeparator`、`toolSeparator`、`listSeparator`、`detailSeparator`、猜词 `separator`）删除。

  `@zhin.js/console-ui`：仅补充 `ConsoleUiLocale` 与 `resolveConsoleUiLocale` 的说明注释（本地声明的理由、为何对浏览器语言标签保持宽松），行为不变。

- Updated dependencies [63d7fd9]
- Updated dependencies [7f39b10]
- Updated dependencies [49f9042]
- Updated dependencies [ee51324]
- Updated dependencies [58ce469]
  - @zhin.js/scaffold-wizard@1.4.5
  - @zhin.js/plugin-runtime@1.5.0

## 1.3.4

### Patch Changes

- @zhin.js/scaffold-wizard@1.4.4

## 1.3.3

### Patch Changes

- @zhin.js/scaffold-wizard@1.4.3

## 1.3.2

### Patch Changes

- Updated dependencies [8c0d262]
  - @zhin.js/scaffold-wizard@1.4.2

## 1.3.1

### Patch Changes

- 81d5fda: 技能与知识库的可发现性（#1250 第 27 批）：

  - `skill-catalog-drops-triggers`：系统提示的 `## Available skills` 目录不再每条只留描述第一句的前 40 个字符。每条保留第一句、`Use when …` 句、`Triggers:` 触发词和 SKILL.md frontmatter 的 `keywords`（格式 `- name: 说明 | Use when … | Triggers: …`；单个触发词 / 关键词超过 32 字符丢弃）；截断改为整个目录共用约 4000 字符预算（单条最多 320 字符），超出时先截说明，再截 `Use when`，触发词最后截。toolSearch 编排层的技能目录（`skillsSummaryXML` / 技能注册表）用同一格式和预算，XML 里可选的 `<keywords>` 也会列出。脚手架的 `github` 技能此前在目录里只剩 `Prepare GitHub issues, pull requests,…`，「帮我写一个 PR 描述」现在能在目录里对上 `PR 描述`。
  - 公开技能的 `keywords` 命中当前消息时，在本条消息的运行时尾部加一句「建议加载技能 X」（`## Suggested skill`），只是提示，不自动激活：按关键词自动激活仍只用于 Agent 私有技能，因为公开技能是第三方说明，激活会注入正文并解锁它的工具。缓存前缀不变。为防关键词堆砌，只看每个技能前 12 个关键词、按命中的最长一个计分，忽略单字、不足 3 个字符的英文词、常见寒暄与虚词。新增 `suggestPublicSkillsForIntent()`，`buildCapabilityContext()` 新增可选参数 `intent`。
  - `knowledge-search-not-advertised`：配置了 `ai.knowledge.baseDir`、且本回合的 `knowledge_search` 对所有发送者都可用（没有权限或机器人角色限制）时，系统提示附一段知识库索引（`## Knowledge base`：文件名与一、二级标题，约 1500 字符以内，先舍二级标题再舍文件），并写明关于本机器人、本项目的问题先查知识库。索引排在稳定段末尾、scene 之前（知识库变化只让它之后的缓存失效），段上限 2000 字符；只放标题和路径，去掉 Markdown 与尖括号、逐项截断，放在 `<knowledge_index>` 里标注为数据；与检索共用缓存，目录文件变化时失效。上下文预算新增 `knowledge_index` 段（`zhin trace` 显示为「知识库索引」，网关用量统计计入固定段）。`KnowledgeIndex` 新增可选 `outline()`。
  - `knowledge_search` 的工具描述与 `query` 参数说明改写；不带空格的中文问题按字的二元组部分匹配，计分前去掉「怎么、可以、这个、一下、知道、我想……」等虚词，不会靠虚词命中无关文档。标题抽取按 CommonMark 处理围栏（闭合围栏后面只能有空白）。
  - 知识库目录视为 owner 可信内容：与 `skills/` 一样列入受保护目录，Agent 的文件写入工具写到这里每次都要真人批准。
  - 脚手架模板（`create-zhin-app`）：技能的中文触发词同时写进 `keywords`，`skill-creator` 说明了目录保留哪些部分。

- Updated dependencies [a7f3a7c]
  - @zhin.js/scaffold-wizard@1.4.1

## 1.3.0

### Minor Changes

- fd3800c: #1250 第 19a 批（ADR 0062 §2）：新项目不再生成 `<name>.service`、`com.zhinjs.<name>.plist`、`install-service.ps1`、`<name>-task.xml`，也不再加入 PM2；需要开机自启时运行 `npx zhin service install`。PM2 改为可选：`--with pm2`。8068 端口被占用时（例如同一台机器上另一个 Zhin 项目正在运行）改用其后第一个空闲端口，并说明占用者是不是 Zhin 网关。

### Patch Changes

- Updated dependencies [fd3800c]
  - @zhin.js/scaffold-wizard@1.4.0

## 1.2.4

### Patch Changes

- 6616d07: 创建项目时 `pnpm install` 以非零状态退出、但 `package.json` 里的依赖都已装进 `node_modules`（pnpm 11 跳过依赖构建脚本时就是这样，`ERR_PNPM_IGNORED_BUILDS`）时，不再打印笼统的「创建项目失败」并以 1 退出：改为说明 pnpm 跳过了哪些包的构建脚本（读 pnpm 写在 `allowBuilds` 里的 `set this to true or false` 占位值）与修复办法，然后继续自检并打印 Console 链接（#1250）。
- Updated dependencies [8bf8dfa]
- Updated dependencies [ea480f8]
- Updated dependencies [6616d07]
  - @zhin.js/scaffold-wizard@1.3.0

## 1.2.3

### Patch Changes

- 0e998fd: 机器人专用引导文件 `BOT.md`（#1250）：项目根目录有非空的 `BOT.md` 时（只认根目录，`data/BOT.md` 不读），机器人只读 `BOT.md`（与 `SOUL.md`、`TOOLS.md`），不再读任何 `AGENTS.md`，`AGENTS.md` 留给开发者与编码代理；没有 `BOT.md` 时行为不变。新项目生成 `BOT.md`（机器人指令与记忆）和面向开发者的 `AGENTS.md`；`zhin setup --bootstrap` / `zhin doctor --fix` 在已有 `AGENTS.md` 且无 `BOT.md` 时继续用 `AGENTS.md`。修改 `BOT.md` 与修改根 `AGENTS.md` 一样需要审批。新增导出 `BOT_BOOTSTRAP_FILENAME`、`BOT_BOOTSTRAP_FILENAMES`、`botBootstrapFilenames()`、`hasBotBootstrapFile()`。

  `BOT.md` 列入 `DEFAULT_SELF_FILES`：`self` 硬闸、未注入项目根时的按名匹配与隔离 shell 的只读挂载都覆盖它，与 `AGENTS.md` 相同。只读挂载只覆盖已存在的文件；隔离 shell（`workspace-write`）运行后，项目根下新出现的自我文件（`BOT.md`、`AGENTS.md`、根配置等）会被改名为 `<文件名>.quarantined-<时间戳>`，记警告日志并在工具结果里报告。Agent 宿主、`hasBotBootstrapFile()` 与 CLI 都只认项目根目录的非空 `BOT.md`。修改根目录 `BOT.md` 与修改 `SOUL.md` / `AGENTS.md` 一样触发 Root 重建并重新读取。

- 8609906: 网关原生依赖的构建脚本（#1250）：pnpm 10+ 默认跳过依赖的构建脚本（pnpm 11 直接让安装失败），`node-pty` 装上却无法加载，Console 本地终端不可用。`create-zhin-app` 生成的 `pnpm-workspace.yaml` 现在在 `allowBuilds` 中放行 `node-pty`、`ssh2`、`cpu-features`（pnpm 11 不再读取 `package.json` 的 `pnpm` 字段，`onlyBuiltDependencies` 也被忽略）；`zhin migrate` 为声明了 `@zhin.js/gateway` 的 pnpm 项目补齐这些条目（已有条目保留、`false` 不改，空的 `allowBuilds:` 也能补齐，已有的 `onlyBuiltDependencies` 列表同样追加，不重排文件中的长字符串；`--dry-run` 只预览）；项目没有 `pnpm-workspace.yaml` 时，只有确认使用 pnpm 10+（`packageManager` 为 pnpm 10 及以上，或 `pnpm --version` ≥ 10）才会创建它——只含 `allowBuilds` 的该文件会让 pnpm 9 报 `packages field missing or empty`，而 pnpm 9 本来就会运行依赖构建脚本，此时只打印提示；项目位于上级目录的 pnpm workspace 内时（向上查找到文件系统根或用户主目录为止）也不在项目中创建该文件（否则它会变成独立的 workspace 根），而是提示把 `allowBuilds` 条目加到上级的 `pnpm-workspace.yaml`；`zhin doctor` 在项目目录的子进程中加载网关的 `node-pty`，失败时警告并给出修复命令，未安装网关时跳过。
- Updated dependencies [0e998fd]
- Updated dependencies [8609906]
- Updated dependencies [7126d03]
  - @zhin.js/scaffold-wizard@1.2.0

## 1.2.2

### Patch Changes

- @zhin.js/scaffold-wizard@1.1.21

## 1.2.1

### Patch Changes

- Updated dependencies [fa22d4b]
  - @zhin.js/scaffold-wizard@1.1.20

## 1.2.0

### Minor Changes

- c2bbdcf: 创建项目只问语言、项目名与初始化令牌（ADR 0053），数据库、适配器与 AI 等改到 Console 初始化向导里完成；原有命令行参数仍然生效，结束时打印带 Host 地址的 Console 链接。

  **迁移**：依赖交互式提问选择数据库、适配器或 AI 的脚本改用对应命令行参数（`--yes` 时按默认值），或在 Console 里完成。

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

- cc7a5f9: 常驻网关与 `zhin start` / `stop` / `restart` / `status` / `logs`（ADR 0054 §5 / §6，B1.6）

  - gateway：`runGateway` 移到 `@zhin.js/gateway/server` 的独立模块；实例崩溃、风暴保护进入 `crashed` 或经 RPC 停止时网关照常运行，只在 SIGINT / SIGTERM、`gateway.shutdown` 或 `--once` 时结束。实例输出总是写入 `.zhin/logs/instance.log`，前台运行时同时回显。新子路径 `@zhin.js/gateway/local`：本地控制套接字 `.zhin/gateway.sock`（Windows 为命名管道，仅当前用户可连接），清理残留套接字、拒绝第二个网关，JSON 行协议（主体 `local`，另有 `gateway.info` / `gateway.shutdown` 与依赖事务进度流），状态文件 `.zhin/gateway.json` 与 CLI 客户端。
  - console-protocol：`gateway.packages.uninstall` 新增 `removeDependency`。
  - cli：`zhin start` 默认后台运行，`--foreground` 前台运行；新增 `zhin stop`、`restart [--gateway]`、`status [--json]`（未运行时退出码 3）、`logs [-f] [-n]`、`update`；网关运行时 `install` / `uninstall` 经网关执行。`zhin runtime start` 保留为前台别名。
  - zhin.js：提示改为 `zhin start`；网关前台运行时实例按交互终端输出。
  - runtime / scaffold-wizard / create-zhin-app：脚本与服务模板（systemd、Docker、PM2）改用 `zhin start --foreground`，README 附 Console 链接。

- 518cd79: README 更新为 `zhin start` 网关启动模型与 Console 初始化流程（修正 zhin.js README 中的端口为 8068），新增网关升级指南链接。
- 5cd9d3d: 引导服务核心（ADR 0053，B2）

  - gateway：新增 `@zhin.js/gateway/onboarding`——引导状态（`.zhin/onboarding.json`，原子写入，自动识别已配置的数据库、适配器、AI 与所有者）、`OnboardingService`（`status` / `markStep` / `complete`）、按 scaffold-wizard 目录生成的安装白名单、`authorizeInstall`（无所有者时只允许装数据库驱动，之后需要 `plugin.manage`；包名 / 版本 / dist-tag 严格校验），以及经依赖事务安装、流式输出事件、失败回滚。
  - cli：`zhin setup` 新增非交互参数 `--adapter`（可重复）、`--enable-ai`、`--skip-ai`、`--skip-adapters`、`--install`、`-y`，记录引导步骤并与 Console 走同一安装服务；`zhin console init` 记录第 1–2 步。
  - scaffold-wizard / create-zhin-app：共用 `buildDefaultAdapterSetup`；可以只启用 AI 而暂不配置模型 Provider。

- f8bf684: 新项目把 `zhin.js`、`@zhin.js/cli` 与 `@zhin.js/gateway` 同批写进 `dependencies`（CLI 不再放在 `devDependencies`）：`zhin start` 在生产环境同样需要 CLI 与网关，`pnpm install --prod` 后也能启动，锁文件把三者固定在同一批版本（ADR 0054 §0）。
- Updated dependencies [57c6cdc]
- Updated dependencies [e1fda87]
- Updated dependencies [120e225]
- Updated dependencies [cc7a5f9]
- Updated dependencies [5cd9d3d]
- Updated dependencies [0e35afd]
- Updated dependencies [f8bf684]
  - @zhin.js/scaffold-wizard@1.1.19

## 1.1.19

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
  - @zhin.js/scaffold-wizard@1.1.18

## 1.1.18

### Patch Changes

- Updated dependencies [008ccad]
  - @zhin.js/scaffold-wizard@1.1.17

## 1.1.17

### Patch Changes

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

- aa41889: Upgrade official business plugins with declarative Console pages & AI skills/tools, decompose core monolith modules, and polish scaffolding DX:

  - **Official Plugin Ecosystem Upgrade**: Add declarative Console pages (`pages/index/index.ts`), `definePluginConsoleRpc` handlers (`src/console.ts`), and progressive-disclosure AI skills/tools (`skills/<name>/tools/`) across `@zhin.js/plugin-ledger`, `@zhin.js/plugin-reminder`, `@zhin.js/plugin-rss`, `@zhin.js/plugin-calendar`, `@zhin.js/plugin-group-suite`, `@zhin.js/plugin-content-moderation`, `@zhin.js/process-monitor`, and `@zhin.js/plugin-game-hub`.
  - **Core Monolith Decomposition**: Decompose 9 core monolith modules (`agent-core-run.ts`, `full-agent-turn-engine.ts`, `ingress-route.ts`, `request.ts`, `root-runtime.ts`, `account-runtime.ts`, `page-renderer.ts`, `console-rpc.ts`, and `console-rest-pages.ts`) into cohesive, acyclic submodules (`< 620` lines each) while preserving 100% of public exports.
  - **Scaffolding & First-Screen DX**: Upgrade `create-zhin-app` and `@zhin.js/scaffold-wizard` to generate declarative `ConsolePageBlueprint` homepages and `definePluginConsoleRpc` status/ping endpoints in both `zh-CN` and `en`; upgrade `zhin new` (`@zhin.js/cli`) to include `pages/` and compile progressive-disclosure tools under `skills/**/tools/` and `agents/**/tools/`.

- Updated dependencies [72b5a12]
- Updated dependencies [aa41889]
  - @zhin.js/scaffold-wizard@1.1.16

## 1.1.16

### Patch Changes

- 4fe49b5: 支持配置按需生效：分离保存与有效版本，独立变更先应用，账号资料更新保留连接，模型按回合使用确定版本；Console 返回结构化应用结果。监听改为仅显式 --watch 启用，开发模板显式选择源码和配置监听。

  自变更消费配置应用回执，避免已处理配置被二次重载；持久化本次写入修订和应用结果，未知结果或修订冲突时停止自动续作并保留现场，恢复不会覆盖未经本次变更确认的配置。

- 0315ba0: 用统一的 Service／Account／Profile 运行时替换旧 Provider／Catalog 选型入口；支持 Host 订阅账号、固定模型、结构化决策多用途与动态持久选择。命令、工具及委派任务绑定真实 operation／generation，权限、配额与取消不通过全局最新对象传递。

  新增显式导入与恢复 journal、只读预览及旧 Session 完整身份绑定；向导单独生成 ai.plan.yml。旧插件接口需要与本次配套 patch 一起迁移，最低版本／旧支持上限与恢复流程见 docs/ai/provider-upgrade.md。本声明不表示版本已经发布，不执行版本提升、登录、真实模型调用、迁移用户数据或部署。

- Updated dependencies [0315ba0]
  - @zhin.js/scaffold-wizard@1.1.15

## 1.1.15

### Patch Changes

- af8f803: Use the current Endpoint's platform profile for Agent account identity, with per-field configured fallbacks and scoped, identity-approved profile tools. Keep SOUL first-person and independent of account names. Profile ports preserve the source Client, cancellation, truthful update outcomes and private image authority.

  Adapter Feature API 2.1 and Tool Feature API 1.1 describe the additive profile requirements; new Core, official adapters and generated plugins declare the corresponding floors. Existing compatible API-2.0/API-1.0 plugins remain accepted by the newer providers. npm releases remain patch.

  Private IM assets now bind to the full canonical conversation and principal. Existing IM asset records that contain only the earlier lossy hash remain on disk until their original expiry, but cannot be safely rebound; recapture them. No automatic file deletion, platform profile mutation or workspace SOUL rewrite occurs during upgrade.

- Updated dependencies [af8f803]
  - @zhin.js/scaffold-wizard@1.1.14

## 1.1.14

### Patch Changes

- a9f4e48: PATCH COMPATIBILITY CUTOVER: this batch intentionally changes plugin APIs. The maintainer explicitly chose patch releases with declared version boundaries. Upgrade the complete tested dependency set; patch numbering does not promise compatibility with the removed interfaces.

  The first planned floors are zhin.js 1.1.19, Core 1.1.54, Adapter 1.1.26, FeatureKit 1.1.10, Plugin Runtime 1.1.18, Runtime/Isolate 1.1.16 and Agent 1.1.45. Keep old-interface plugins with the earlier locked stack until they are migrated. Adapter's independent Feature API changes from 1.0.0 to 2.0.0; official consumers declare ^2.0.0. Existing Feature API admission rejects explicitly incompatible ranges; omitted API metadata keeps its existing behavior and does not certify compatibility. Runtime engine and patch-only release gates remain unchanged.

  Use the native-Client Adapter target contract, canonical FeatureKit AdapterRegistry augmentation and named Endpoint control/management requests. Route message controls from canonical message/conversation refs; retain exact source authority and propagate caller/account/explicit-Root-stop cancellation. Replace removed Agent activity feedback exports with source-bound feedback. HMR pause/resume belongs to concrete plugin instances; plugins choose accepted-work policy without changing Controller commit/rollback authority. Cooperative worker/process control cancellation does not kill an isolate or reopen retired business admission.

  Provide authenticated historical-data preview, exact selected binding, transactional application, authoritative inspection and explicit resumption, including active games. Preserve before-images and journals; never replay an unconfirmed effect, infer an account from an alias, or reuse historical permission grants. Owner V2 approvals remain inactive legacy data, while new writes use V3. Rollback requires matching software, lockfile and verified data; installing old code alone cannot read a new V3 approval file. Conflicting after-images are never overwritten.

  See docs/plans/adapter-operation-version-boundaries.md and the Chinese/English upgrade guide for the complete version inventory, custom-plugin changes, acceptance and recovery sequence. These code and metadata changes do not authorize merging, publication, deployment, login, production migration or removal of installed workspace patches.

- Updated dependencies [2c3610a]
- Updated dependencies [a9f4e48]
  - @zhin.js/scaffold-wizard@1.1.13

## 1.1.13

### Patch Changes

- 88c82d0: ADR 0042 W4: bootstrap section scopes. A section of `AGENTS.md` / `SOUL.md` / `TOOLS.md` can carry `<!-- scope: group -->` (also `private`, `channel`, `master`, `master-private`, comma lists) on the line under its heading; the host injects only the sections matching the turn's scene (conversation type + master or not), byte-stable per scene kind. Unannotated sections apply everywhere. `zhin trace` lists skipped section titles (`bootstrap_skipped`).
  - @zhin.js/scaffold-wizard@1.1.12

## 1.1.12

### Patch Changes

- 53bc6a0: 提供简体中文和英文的项目与个人语言能力，复用 SQL 用户状态并固定多轮交互语言。命令提示使用当前命令索引、实例命名空间和实际前缀；可信语言贯穿消息、工具与计划任务。新增双语目录和 Schema 显示元数据，创建及配置向导支持语言选择；保留既有配置、权限、时区与投递语义。修复 Root Feature 热更新时 setup 能力丢失，并为已有任务表显式增补语言字段。
- Updated dependencies [53bc6a0]
  - @zhin.js/scaffold-wizard@1.1.11

## 1.1.11

### Patch Changes

- Updated dependencies [0dd657d]
  - @zhin.js/scaffold-wizard@1.1.10

## 1.1.10

### Patch Changes

- @zhin.js/scaffold-wizard@1.1.9

## 1.1.9

### Patch Changes

- @zhin.js/scaffold-wizard@1.1.8

## 1.1.8

### Patch Changes

- 8302701: Stop printing the full HTTP token when a project is created. The summary now shows a masked value with its length and points to `HTTP_TOKEN` in the project `.env`, so the token no longer ends up in CI logs.
- f974c91: 新建项目写入真实依赖版本范围（如 `zhin.js: ^1.1.11`），不再写 `latest`：范围在 scaffold-wizard 打包时由 `prepack` 从工作区版本生成，AI 栈第三方包沿用 Zhin 自身 peer 范围；拿不到版本的依赖仍保留 `latest`。doctor / config check 诊断基线不变。
- a383380: 修复 source map：这些包之前的 `.js.map` / `.d.ts.map` 指向没有发布的 `src/`，调试和"跳转到定义"都找不到源码。现在 `.js.map` 内联了源码（`inlineSources`），也不再生成指不到源码的 `.d.ts.map`。运行时行为不变。

  预告：下一个大版本会移除发布包里冗余的 `.ts` 源码（很多包里的 `src/**/*.ts`，以及插件约定目录里与 `index.js` 并排的 `index.ts`），本次不做改动。深导入 `.ts` 文件的代码请改用包的 `exports` 入口，详见根目录 `CHANGELOG.md`。

  Source maps now embed their sources (`inlineSources`); dangling `.d.ts.map` files are no longer emitted. Heads-up: redundant published `.ts` sources will be removed in the next major. Switch any deep `.ts` imports to the package's `exports` entry.

- Updated dependencies [f974c91]
- Updated dependencies [90057de]
- Updated dependencies [33fa6d3]
  - @zhin.js/scaffold-wizard@1.1.7

## 1.1.7

### Patch Changes

- 9816c18: 将应用插件装配改为 configVersion: 2：主配置 plugins 映射实例名到包，disable_plugins 控制启停，业务配置使用顶层同名块。package.json 继续保留 features、entry、engine 等包契约，并支持静态 displayName/icon。

  这是配置格式的破坏性更新：旧配置不能继续运行，请先停止 Bot，运行 `zhin migrate instances` 预览，再使用 `--apply` 转换；提供备份与中断继续/回滚，无法无损转换的嵌套、optional 和别名碰撞需人工迁移。Runtime、Console、CLI 与创建向导统一使用新声明。

  保留框架顶层 `menuKeyword` / `menuStyle`，通过当前 generation 的 Root 配置视图供 Command Feature 消费；严格校验和配置修改不会丢失菜单设置，子实例配置保持隔离。

- Updated dependencies [9816c18]
  - @zhin.js/scaffold-wizard@1.1.6

## 1.1.6

### Patch Changes

- 0c35b96: `zhin doctor` 的端口占用提示不再建议 `kill -9`，改为正常停止或 SIGTERM；缺少 `@zhin.js/tool` 时报错直接给出 `pnpm add @zhin.js/tool`；脚手架生成的 `.gitignore` 加入 `.zhin/`。
- 75e26a6: Raise the supported Node.js range to `>=22.19.0` (was `^20.19.0 || >=22.12.0`). `@zhin.js/ai` depends on undici 8, whose `engines` require Node >=22.19.0; on Node 20 it crashes at import (`webidl.util.markAsUncloneable is not a function`). CI already tests only Node 22 / 24 / 26. `zhin doctor`, `zhin new`, `zhin migrate` and `create-zhin-app` now check for and write the same range.
- ec526ae: 独立插件的官方创建入口统一为 `zhin new <name> --standalone`（外部插件作者用 `npx @zhin.js/cli new my-plugin --standalone`，在当前目录生成 `./<name>/`，不依赖也不修改 Bot 项目；Bot 项目内的本地插件继续用 `zhin new <name>`）。已删除 `zhin runtime init` 和 `zhin runtime create`（及导出的 `ProjectScaffolder`）：新建插件请改用 `zhin new`，新建项目用 `npm create zhin-app`。`create-zhin-app` 完成提示里 404 的“写插件”链接改为有效页面，插件开发提示改为 `zhin new`。
- Updated dependencies [75e26a6]
- Updated dependencies [fdc2148]
  - @zhin.js/scaffold-wizard@1.1.5

## 1.1.5

### Patch Changes

- @zhin.js/scaffold-wizard@1.1.4

## 1.1.4

### Patch Changes

- 5ab6307: 修正 JSX 的默认语义为消息排版：内置小写标签无需导入并提供属性类型，标签与属性映射为 Segment；只有显式 html / Html 子树序列化为 HTML。支持注册组件标签、原生 share 与平台 card，以及 Button onClick 回跳与返回值自动回复；同步脚手架、示例和文档。

  运行实例统一分配递增、不重复的按钮降级编号，会话交错发送时允许跳号，回调有效期为一小时，发送确认前的点击可正常执行；等待文字输入不会吞掉 JSX 按钮事件。修复 Card 原生 key 载荷、带 MIME 参数的图片 data URI、注册组件递归深度和媒体/HTML 类型约束。原有裸 HTML 布局需要显式包裹 `<html>` / `<Html>`。

## 1.1.3

### Patch Changes

- badcc1f: Unify lazy JSX and HTML delivery across commands, inbound middleware and registered components. Remove the former JSX/template component runtimes, respect declared adapter HTML policies, and preserve author/generation ownership for automatic and explicit replies.

  Add the optional @zhin.js/components library with composable JSXRenderable display props, shared themes, symmetric spacing and local style/text overrides. Include tables, lists, Markdown with highlighted code blocks, and display-only checkbox, radio, switch and button states; provide a reusable preview gallery. Update scaffolds, examples and public authoring documentation together.

  Add optional official Tailwind static-utility compilation to inline styles. Consolidate raster rendering on @pixel.js/shotium, remove the Satori image toolkit, and align raster format contracts with actual PNG/JPEG/WebP results.

  Reject cascade-dependent Tailwind values including unset, track the installed Tailwind version in the bundled theme provenance, and preserve both repository and upstream MIT attribution. Keep optional gallery dependency failures visible and document asynchronous Tailwind initialization.

- Updated dependencies [badcc1f]
- Updated dependencies [b36452a]
  - @zhin.js/scaffold-wizard@1.1.3

## 1.1.2

### Patch Changes

- 36c2eb9: Add schema-driven database setup with explicit live-tested server and driver versions, validate environment-backed connection options before startup, and generate safe database examples for new projects.

  Make durable timestamp columns portable across SQL dialects, preserve dialect-specific identity syntax, migrate legacy inbox tables before their first millisecond timestamp write, and encode canonical conversation keys at the database boundary so PostgreSQL accepts them.

  Keep legacy durable conversation rows readable, normalize transaction results consistently, and make production mode select the matching environment overlay by default.

- a417170: Fix MySQL, PostgreSQL, MongoDB, and Redis behavior found by live database integration tests, including deterministic table initialization on single database connections. Generate endpoint IDs consistently, emit pnpm 11 workspace build permissions from new projects, and report the selected AI session database accurately during initialization.
- 7a65d32: Load server TSX features through the active process loader or the CLI's scoped fallback loader, preserve explicit loaders across supervised restarts, and scaffold the JSX compiler settings advertised by the feature conventions.
- Updated dependencies [36c2eb9]
- Updated dependencies [a417170]
  - @zhin.js/scaffold-wizard@1.1.2

## 1.1.1

### Patch Changes

- 8740059: Standardize TypeScript capabilities on named module directories such as `commands/foo/index.ts`, `middlewares/audit/index.ts`, `handlers/message-receive/index.ts`, `pages/workroom/index.tsx`, and `mcps/filesystem/index.ts`. Only the fixed `index` entry is discovered; sibling files remain private helpers.

  Command route segments come from directories, while `[name]`, `[[name]]`, `[...name]`, and `[[...name]]` directories declare dynamic parameters. Plugin owners do not enter the route unless their config explicitly sets `commandNamespace`; Endpoint `commandPrefix` remains platform-owned and defaults to an empty string.

  Migrate the built-in adapters, plugins, examples, generators, migration tooling, hot reload classification, Agent authoring surfaces, documentation, and release artifacts to the explicit entry convention.

  Make Tool ownership and progressive disclosure explicit across all four supported locations: plugin-public `tools/`, Agent-private `agents/<name>/tools/`, Skill-private `skills/<name>/tools/`, and Agent-Skill-private `agents/<name>/skills/<name>/tools/`. Move adapter and group-suite operations that require domain instructions into their owning Skills so `load_skill` is the only path that unlocks their schemas.

  Remove the package-root `agent/` convention. Public capabilities now use named package-root directories, schedules use `schedules/<name>/index.ts` or `plugin.ts` injection, MCP connections use `mcps/<name>/index.ts`, Prompt Sections use `prompt-sections/<name>/index.ts`, Agent definitions use `agents/<name>/`, and permission vocabulary is published as `PERMITS.md`.

- 25a845a: Unify Skills on `skills/<name>/SKILL.md`, support Agent-private Skills and nested Skill-private Tools, publish and mount existing plugin Skills, add governed Skill metadata and Turn access filtering, unlock only already-admitted same-owner Tools, and make `on-risk` and `once` approval behavior precise.
- 6b70e46: Remove deprecated runtime authoring aliases instead of carrying two names for one concept. AI setup now accepts only `agentProvider` and exposes `resolveAgentProviderFromConfig`, HTTP Host consumers use the canonical Console endpoint contract directly, and activity feedback resolution goes through `ActivityFeedbackPolicy`.
- 65d0391: Make the instance-keyed `zhin.config.*#plugins` map a shared Plugin Runtime contract. Runtime startup helpers, Console configuration, onboarding, setup, install/uninstall, dependency diagnosis, and scaffolding now reject legacy package-name arrays instead of ignoring or promoting them; only the explicit migration pipeline reads that old shape. Remove the legacy `normalizePluginsMap` authoring API and dead create-project configuration reader, then add a repository gate that prevents compatibility branches from returning to normal configuration paths.
- 2fd8017: Make root `AGENTS.md` the main Agent contract and `agents/<name>/agent.json` plus `system.md`, `boundaries.md`, and `conventions.md` the only named sub-agent authoring shape. Standardize Agent and Skill private Tools, Skills, and Hooks as nested named directories, enforce access predicates and governed Tool activation, and keep supporting-file changes on Agent Slot hot reloads.
- 33ea736: Use `tools/<name>/index.ts` and `defineAgentTool` from `@zhin.js/tool` as the sole Agent Tool authoring model. Remove the duplicate `@zhin.js/tools` definition, context, bridge, export, and discovery path; migrate plugin manifests, examples, scaffolding, HMR, and prepack compilation to the generation-owned Tool Feature.
- 0724ddd: Define one Root configuration file contract across Runtime, CLI, Console, and scaffolding. Root projects now accept the documented YAML and JSON filenames, reject multiple configuration authorities, preserve JSON when edited through Console, and no longer expose TOML or TypeScript formats that Runtime cannot load.
- Updated dependencies [25a845a]
- Updated dependencies [6b70e46]
- Updated dependencies [65d0391]
- Updated dependencies [0724ddd]
  - @zhin.js/scaffold-wizard@1.1.1

## 1.1.0

### Minor Changes

- 1fc6270: Reset all 88 published official packages onto the owner-governed 1.1.x stable line. Packages whose historical 1.1.0 version is still available publish as 1.1.0; packages where npm permanently reserves that version use the next available 1.1.x patch. Historical higher version lines remain installable but are superseded, and routine releases after this reset are patch-only.

### Patch Changes

- Updated dependencies [a34bf91]
- Updated dependencies [1fc6270]
  - @zhin.js/scaffold-wizard@1.1.0

## 1.0.65

### Patch Changes

- f7ee28d: Fix generated Sandbox endpoint IDs and fallback configuration. Pin generated projects to pnpm 9, validate the Node 22.12+ runtime requirement before creating files, and support `--skip-install`. Validate packed candidate packages through clean installation, Sandbox messages, command hot reload and production restart.

## 1.0.64

### Patch Changes

- 54bfd6b: Introduce Prompt Sections as a generation-owned Plugin Runtime Feature. Projects can declare typed context under `agent/prompt-sections/`, select interactive or scheduled profiles and IM platforms, and govern presentation order separately from required/preferred/opportunistic budget retention. In-flight turns remain pinned to their original generation across hot reloads, required policy fails explicitly when it cannot fit, duplicate identities are rejected, and the previous mutable Agent-local discovery and platform contributor APIs are removed. ICQQ and GitHub platform guidance now use the same Feature instead of a module-global registry.

  Expose a content-free Prompt Section catalog through Console introspection, including owner, source, generation, profiles, and budget policy without disclosing prompt text. New AI projects mount the Feature automatically, and the full-bot example plus Chinese and English product documentation demonstrate the supported configuration.

- Updated dependencies [54bfd6b]
  - @zhin.js/scaffold-wizard@0.2.6

## 1.0.63

### Patch Changes

- eb84b77: fix: 更新文档,建立正确的依赖关系

## 1.0.62

### Patch Changes

- Updated dependencies [e4757a8]
- Updated dependencies [c3c0ebf]
  - @zhin.js/scaffold-wizard@0.2.5

## 1.0.61

### Patch Changes

- f8c7a54: fix: im
- Updated dependencies [f8c7a54]
  - @zhin.js/scaffold-wizard@0.2.4

## 1.0.60

### Patch Changes

- Updated dependencies [d8bf702]
  - @zhin.js/scaffold-wizard@0.2.3

## 1.0.59

### Patch Changes

- Updated dependencies [2a86259]
  - @zhin.js/scaffold-wizard@0.2.2

## 1.0.58

### Patch Changes

- cdf64e7: 多方向审计修复批（8 面 30+ bug）：

  - **安全**：钉钉 webhook 验签绕过修复（缺 timestamp/sign 一律 403 + ±1h 防重放）；exec-policy fail-closed（换行/`$(`/反引号拒绝、管道逐段过白名单、env dump 复合拆段）；wecom 验签改 timingSafeEqual；config:set 拒绝 `__proto__` 等魔术键、host 键优先防覆写。
  - **P0 功能**：`zhin packages` scoped 包名解析为空导致 rm -rf 风险；命令数字参数解析失败炸断消息链路（dispatch 捕获 continue）；TaskQueue 监听器首个事件自摘除导致 assistant 队列挂死（+超时后完成不覆盖终态）；DatabaseHost 跨世代共享崩溃（define 幂等 + stop 改进程级）；rss 按不存在 id 列删除改业务键。
  - **Runtime/HMR**：native watcher 过滤忽略目录（lib/.zhin 不再触发重载风暴）；host 段配置 patch（http.port 等）存在 installResources 时全量重建；capability 目录非 entry 支持文件升级进程重启；documentTransaction 失败回滚。
  - **CLI 写侧**：config/setup 对 toml 静默假成功改统一 config-file（不支持格式报错）；doctor/onboard 默认配置改新形态 plugins 映射；schedule add 改 --prompt；migrate engines/中文模板误伤/覆盖前备份。
  - **适配器生命周期**：napcat/milky start 失败竞态与僵尸连接、心跳 close 清理、stop-during-connect settle；slack webhook 二次 writeHead + messageChannelMap LRU。
  - **Host/向导**：logs/stats 与 inbox 查询改 DB 侧 count/orderBy/limit 下推；save-yaml 写入前校验；zhipu/moonshot baseUrl 必填预填；.env 写入转义 + 幂等合并；setup 数据库密码不再明文落 config；60s fetch 超时与 JSON 守卫。

- 2d0a159: 审计尾账清零（P2 批）：

  - Runtime：reload 前重读配置文档消除陈旧快照；组合式根 schema 显式报错（不再静默空 view）；ConfigPatch 支持数组数字索引（`endpoints.0.url`）；console 配置读写单一数据源 + 写入串行化；watch tick 防重叠 + fetch 超时。
  - Host/MCP：MCP client stop 成功才标记 + handoff 补 quiescePrevious/resumePrevious（独占端口不再新旧并存）；readJsonBody 超限保留连接回 413；dispatchHttp 统一 HttpBodyError 状态码；inbox endpoint 名仅命中才缓存；create_plugin 工具生成物改 definePlugin 新格式。
  - Agent：CapabilityIngress 按 projection 归属记账（key 振荡不再泄漏/误 purge）；敏感目录 `data` 锚定工作区根（src/data 不再误伤）；passive-group-buffer 死 key 清扫；tool scopes 数组校验。
  - 插件：blackjack 终局「回复 1」复活（getLatestForUser）；60s apiBase 改运行时求值（弃 process.env）；rss \_db lifecycle 清理；group-suite flush 不丢计数 + checkin 串行化防双签；milky SSE start 失败复位。
  - 工具链：applyAdaptersToConfig 改合并（重跑 wizard 不丢手工 endpoint）；html-renderer 提示识别 plugins 映射；create-zhin CLI 项目名校验 + task XML/NSSM 修复；setup --ai 补 @zhin.js/tool；layout 发现支持 .ts。

- f0ec5ab: 五分钟首跑闭环（P1-2.1）。

  - `create-zhin-app`：依赖安装完成后自动运行项目内 `zhin doctor` 做安装后自检（Node 版本 / pnpm / 配置文件 / Console 登录条件 / 端口占用），自检失败不阻断创建流程。
  - `@zhin.js/cli`：`zhin runtime start` 启动成功后输出醒目的首跑指引（Remote Console 地址、Host `http://127.0.0.1:<port>`、token 在 `.env` 的 `HTTP_TOKEN`、Sandbox 页发送 hello），新增 `--open` / `ZHIN_OPEN=1` 自动打开浏览器（CI 与无显示环境自动跳过）；`zhin doctor` 的 pnpm 修复提示补充 corepack 方式、端口占用提示补充 `http.port` 换端口方案，AI 引导文件（SOUL/TOOLS/AGENTS）检查改为仅在启用 AI 时执行，避免 IM-only 首跑项目收到误导性警告。
  - `@zhin.js/core`：`MessageGateway` 接口新增 `setUnmatchedHandler`（此前仅 `ImRuntime` 实现类上有，Host AI 回退同款钩子），支撑单文件 bot 在无 `commands/` 约定目录时响应消息。
  - 新增 `examples/single-file-bot`：一个 `bot.ts` 即完整机器人（definePlugin + defineCommand + sandbox adapter），附 README 说明单文件与约定目录布局的取舍。

- Updated dependencies [cdf64e7]
- Updated dependencies [2d0a159]
- Updated dependencies [3e925d0]
  - @zhin.js/scaffold-wizard@0.2.1

## 1.0.57

### Patch Changes

- Updated dependencies [713445c]
- Updated dependencies [15bbdb3]
- Updated dependencies [0356aa1]
  - @zhin.js/scaffold-wizard@0.2.0

## 1.0.56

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

- Updated dependencies [cc5c94d]
  - @zhin.js/scaffold-wizard@0.1.9

## 1.0.55

### Patch Changes

- 872c583: Slack 适配器 Phase 1/2：mrkdwn 出站、长消息切分、斜杠/按钮 ephemeral 反馈、入站 mrkdwn→Markdown、editMessage 对齐 core。

  Logger 表格日志与 string-width 列宽；Agent AI Handler 框线表格与 introspection/MCP 导出；Core side-event 归一化；Schedule 时区规划；多适配器 side-event 与 API surface 更新。

- 872c583: fix: 代码格式优化
- Updated dependencies [872c583]
  - @zhin.js/scaffold-wizard@0.1.8

## 1.0.54

### Patch Changes

- 5cc9c03: fix: ai 优化
- b9b3881: fix: 增加游戏引擎以及部分游戏
- Updated dependencies [5cc9c03]
- Updated dependencies [b9b3881]
  - @zhin.js/scaffold-wizard@0.1.7

## 1.0.53

### Patch Changes

- b2c73bd: fix: 初始化项目后,安装依赖失败
- c4575c9: fix: 输入输出优化,文档优化
- Updated dependencies [b2c73bd]
- Updated dependencies [c4575c9]
  - @zhin.js/scaffold-wizard@0.1.6

## 1.0.52

### Patch Changes

- 7dfafc2: fix: ai 提示词缓存优化
- ae5239c: fix: 核心包瘦身
- Updated dependencies [7dfafc2]
- Updated dependencies [ae5239c]
  - @zhin.js/scaffold-wizard@0.1.5

## 1.0.51

### Patch Changes

- d8def69: fix: 性能优化
- 2ef4896: fix: 更新概念 Bot=>Endpoint,已适配后续更多的业务场景;统一角色权限
- Updated dependencies [2ef4896]
  - @zhin.js/scaffold-wizard@0.1.4

## 1.0.50

### Patch Changes

- d8547d2: fix: ai 串行改并行
- Updated dependencies [d8547d2]
  - @zhin.js/scaffold-wizard@0.1.3

## 1.0.49

### Patch Changes

- 3735e96: fix: 智能家居控制
- Updated dependencies [3735e96]
  - @zhin.js/scaffold-wizard@0.1.2

## 1.0.48

### Patch Changes

- c8f8207: fix: 修复内存泄露问题
- Updated dependencies [c8f8207]
  - @zhin.js/scaffold-wizard@0.1.1

## 1.0.47

### Patch Changes

- c78d2cd: fix: cli 更新,文档更新

## 1.0.46

### Patch Changes

- ccb6e24: fix: zhin.js 瘦身
- fdd6653: fix: change inquire list => select

## 1.0.45

### Patch Changes

- 7e14f8d: fix: 统一发个版,优化一些列安全问题

## 1.0.44

### Patch Changes

- b0e0a71: fix: 提示词优化,create-zhin 引导优化

## 1.0.43

### Patch Changes

- f19d2e0: fix: remove multiple runtime support

## 1.0.42

### Patch Changes

- 775427e: fix: edge 支持

## 1.0.41

### Patch Changes

- 32049f5: fix: init publish

## 1.0.40

### Patch Changes

- 88caeb2: fix: ask user 护栏

## 1.0.39

### Patch Changes

- abc75a4: fix: 优化,客户端构建优化

## 1.0.38

### Patch Changes

- e28fd7c: fix: 重新发版

## 1.0.37

### Patch Changes

- 4304825: fix: 重新发版

## 1.0.36

### Patch Changes

- 9577eba: fix: tool 收集 bug,升级 ts 到 6.0.2

## 1.0.35

### Patch Changes

- 5073d4c: chore: chore: update TypeScript version to ^5.9.3 across all plugins and packages
  feat: enhance ai-text-as-image output registration with off handler for cleanup
  fix: remove unnecessary logging in ensureBuiltinFontsCached function
  refactor: simplify action handlers in html-renderer tools
  chore: add README files for queue-sandbox-poc and event-delivery packages
  chore: adjust pnpm workspace configuration to exclude games directory
  chore: update tsconfig to include plugins directory for TypeScript compilation

## 1.0.34

### Patch Changes

- c212bf7: fix: 适配器优化

## 1.0.33

### Patch Changes

- 16c8f92: fix: 统一发一次版

## 1.0.32

### Patch Changes

- 7394603: fix: cli 优化, windows 用户体验优化
  fix: 新增消息过滤系统

## 1.0.31

### Patch Changes

- 5f5127c: fix: web url 调整

## 1.0.30

### Patch Changes

- 6d94111: fix: 增加 github 适配器,更改 auth 为 token auth

## 1.0.29

### Patch Changes

- 8502351: fix: token 优化

## 1.0.28

### Patch Changes

- 634e2d7: fix: ai 强化

## 1.0.27

### Patch Changes

- 48481a8: fix: @zhin.js/adapter-icqq 内置点赞工具
  fix: create-zhin-app 默认增加 send 指令
  fix: @zhin.js/cli 重命名 onborading 为 onborad 并重写实现,新增 zhin send 命令，用于直接通过 send 命令发送消息
  fix: @zhin.js/host-router 新增消息发送 api

## 1.0.26

### Patch Changes

- 1107f69: fix: sys service

## 1.0.25

### Patch Changes

- cca7815: fix: esm 兼容

## 1.0.24

### Patch Changes

- 05a514d: fix: ai 增强,cli 增强

## 1.0.23

### Patch Changes

- 2b44e18: fix: change version

## 1.0.22

### Patch Changes

- b27e633: fix: cli 优化

## 1.0.21

### Patch Changes

- 106d357: fix: ai

## 1.0.20

### Patch Changes

- 26d2942: fix: ai
- 6b02c41: fix: ai

## 1.0.19

### Patch Changes

- 52ae08a: fix: 更新消息处理流程

## 1.0.18

### Patch Changes

- 26aba27: fix: error default config

## 1.0.17

### Patch Changes

- 7aa94b1: fix: 更新 create-bot

## 1.0.16

### Patch Changes

- f9faa1d: fix: test release

## 1.0.15

### Patch Changes

- d16a69c: fix: test trust publish

## 1.0.14

### Patch Changes

- cda76be: fix: add adapters

## 1.0.13

### Patch Changes

- 547028f: fix: 优化包结构,优化客户端支持

## 1.0.12

### Patch Changes

- a86424e: fix: 增加 sqlite3 构建提示

## 1.0.11

### Patch Changes

- c1a539e: fix: cli 优化,console 优化

## 1.0.10

### Patch Changes

- 27eb109: fix: 模板项目增加 web 示例

## 1.0.9

### Patch Changes

- 59c84ba: fix: 优化 http 插件配置

## 1.0.8

### Patch Changes

- c490260: fix: 更新脚手架结构,优化包依赖

## 1.0.7

### Patch Changes

- 551c4d2: fix: 插件支持配置文件读取,优化 test 用例

## 1.0.6

### Patch Changes

- Updated dependencies [f347667]
  - @zhin.js/cli@1.0.5

## 1.0.5

### Patch Changes

- Updated dependencies [d291005]
  - @zhin.js/cli@1.0.4

## 1.0.4

### Patch Changes

- 15be776: fix: 修改 cli 错误,增加 permit

## 1.0.3

### Patch Changes

- Updated dependencies [ffa9cbc]
  - @zhin.js/cli@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [15fc934]
- Updated dependencies [ebf852c]
- Updated dependencies [cd8c8a8]
  - @zhin.js/cli@1.0.2

## 1.0.1

### Patch Changes

- efdd58a: fix: init
- Updated dependencies [efdd58a]
  - @zhin.js/cli@1.0.1
