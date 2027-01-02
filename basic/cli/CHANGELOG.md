# @zhin.js/cli

## 1.10.33

### Patch Changes

- 01f939e: `zhin status` 把手动停用的适配器账号显示为「- 已停用」，不再显示成「✗ 离线」或（重启实例后）「✗ 等待启动」；汇总行注明停用个数，`--json` 的账号行带 `disabled: true`。实例的 `endpoint.list` / `endpoint.info` 增加 `desiredEnabled`，表示账号是否应当运行（`false` 为已手动停用）。
- Updated dependencies [b6a0f56]
- Updated dependencies [01f939e]
- Updated dependencies [71159e2]
- Updated dependencies [a0555ee]
  - @zhin.js/runtime@1.9.8
  - @zhin.js/console@3.2.6
  - @zhin.js/pagemanager@1.3.28
  - @zhin.js/gateway@1.9.33
  - create-zhin-app@1.3.31
  - @zhin.js/http@1.9.10

## 1.10.32

### Patch Changes

- Updated dependencies [af9b616]
  - @zhin.js/http@1.9.9
  - @zhin.js/gateway@1.9.32
  - @zhin.js/runtime@1.9.7

## 1.10.31

### Patch Changes

- Updated dependencies [538718e]
  - @zhin.js/gateway@1.9.31
  - @zhin.js/runtime@1.9.7

## 1.10.30

### Patch Changes

- Updated dependencies [67c38d2]
  - create-zhin-app@1.3.30
  - @zhin.js/gateway@1.9.30
  - @zhin.js/runtime@1.9.7

## 1.10.29

### Patch Changes

- bef1abd: Surface hidden `TurnTrace` diagnostics (`model_selection`, `model_fallbacks`, `model_fallback_skips`, `claim_without_tool_call`, `unexecuted_tool_notice`) in `formatTurnTrace()`, add `zhin ai purposes [list]` with `--json` support, include daily & window token totals in `zhin usage report`, and allow offline `zhin doctor --json`.
- 18a1b44: `zhin config set` / `unset` 保存后需要重启时，列出待生效的配置项并给出确切命令：`http.port` 等由网关读取的配置用 `zhin restart --gateway`，其余用 `zhin restart`。`http.port` 已改而网关仍在监听旧端口时，`zhin restart`、`zhin status` 和 `zhin doctor` 会提示重启网关。
- da745d6: Wave-2 DX, onboarding, and schedule dry-run backend upgrades:

  - Add non-mutating, non-delivering `TimerScheduler.dryRunJob` / `AssistantRuntimeHandle.jobs.dryRun`, `dryRun?: boolean` support on `POST /api/schedules/run`, and WS Console RPC `schedule:run` (`dryRun: true`).
  - Extend `zhin create` with `schedule`, `skill`, and multi-file `agent` scaffolding with atomic existence checks and optional peer declarations.
  - Streamline `configureAI` into a 3-step quickstart with empty API key placeholder support, provider-scoped env vars, and a non-blocking live connectivity probe.

- 9ebcb90: Fix ICQQ silent zombie `reconnecting` state when waiting on human login intervention or after relogin retries are exhausted, harden framework `EndpointRuntime` and `collectAttention` to surface `endpoint.offline` for `failed`/`expired` interactive login flows, add `zhin endpoint relogin|refresh <adapter> <endpointKey>` CLI commands, and guard `ReminderService.cancel()` against overwriting non-active reminders while showing 8-char short IDs in `numberedReminderList`.
- 9fbb8dc: `zhin start` 和 `zhin runtime start` 的参数写错时，改为用中文说明原因和可选值，提示相近的选项（如 `--forground` → `--foreground`），并给出查看用法的命令。
- Updated dependencies [bb8e1a0]
- Updated dependencies [da745d6]
- Updated dependencies [c2d3c1a]
- Updated dependencies [b54f7ef]
- Updated dependencies [9fbb8dc]
  - @zhin.js/runtime@1.9.7
  - @zhin.js/http@1.9.8
  - create-zhin-app@1.3.29
  - @zhin.js/gateway@1.9.29
  - @zhin.js/pagemanager@1.3.27

## 1.10.28

### Patch Changes

- 266f756: feat: a plugin that fails to start no longer keeps the whole bot down (ADR 0072): the bot starts without it, and `zhin status`, the Console, the health endpoint and alerts name the plugin and the error. Plugins the bot must not run without declare `zhin.required: true` in `package.json` (content moderation does), or are listed in `required_plugins`; when one of them fails, the start fails as before. Installs, updates and enables that break a plugin are still rolled back
- d17d64a: Projects created by `create-zhin-app` 1.3.19 or earlier start again after an update.

  - The runtime reads `@zhin.js/page` and `@zhin.js/layout` in `zhin.features` as the `@zhin.js/console` providers, and Console pages may still import `definePage` from `@zhin.js/console-contract` or `@zhin.js/page`, so `pnpm update` no longer breaks these projects.
  - `zhin migrate` moves the imports, `zhin.features` and dependencies of these packages to `@zhin.js/console` itself.
  - `zhin migrate` no longer prints 「迁移完成」 while edits are left to you or the configuration is still v1: it says what is left and exits with code 1.

- 4b31380: Fewer silent failures while writing a plugin:

  - An edit under `src/` takes effect even when the plugin has an older build in `lib/`, and `.tsx` capabilities reload when a module they import changes.
  - A command that throws is logged with its name, plugin and stack, and the person who sent it gets a reply with the error number.
  - Permission field names of commands, middlewares and tools are checked when they load; the error names the field to use.
  - `config` in commands, middlewares and message handlers is the effective configuration of the conversation. A plugin that is switched off for one conversation no longer runs its message handlers there.
  - `pages/` is loaded without listing the Console Feature, and convention directories or files that are not loaded are named in the log and by `zhin plugin check`.
  - Writing an id that contains a NUL character to a plugin table is reported once per column.
  - The in-memory database of `@zhin.js/testing` supports `transaction()`.
  - `@zhin.js/schedule` ships as one bundled file, which makes an installation smaller.

- Updated dependencies [266f756]
- Updated dependencies [1c7f31d]
- Updated dependencies [d17d64a]
- Updated dependencies [4b31380]
  - @zhin.js/runtime@1.9.6
  - @zhin.js/http@1.9.7
  - @zhin.js/gateway@1.9.28
  - @zhin.js/console@3.2.5
  - @zhin.js/kernel@1.8.8
  - @zhin.js/pagemanager@1.3.26
  - create-zhin-app@1.3.28

## 1.10.27

### Patch Changes

- b64284c: Fix several commands that reported success or asked questions they should not:

  - `zhin setup -y --adapter <name>` and `create-zhin-app -y --adapter <name>` no longer prompt. Credentials stay empty in `.env` and are listed at the end; an adapter that is already configured, and values already in `.env`, are kept.
  - `zhin install zhin.js-<name>` declares the plugin under a valid alias (`<name>`), never one the runtime rejects.
  - `zhin create tool` and `zhin new` declare `@zhin.js/tool` and `@zhin.js/skill` as required peers, so an app that installs the plugin gets them and starts. The plugin check reports required Features that are only optional peers, and the startup error names the `pnpm add` command that fixes it.
  - New projects and `zhin new` plugins use the same `@types/node` range, so a workspace plugin no longer installs a second copy of the Zhin packages.
  - `zhin search` also reads the marketplace index, so Chinese names and descriptions match.

- 92f1441: fix(ai): AI can be set up from the Console alone. Installing `@zhin.js/agent` (Console or `zhin install`) now adds the AI stack, its Features and an `ai` section instead of failing with "is a Feature package"; `/key/prepare` takes `replace: true` so a mistyped or rotated API key can be replaced after confirmation; a model service with missing or invalid options (e.g. no `baseUrl`) is refused with 400 and the option's path instead of 503
- 64f3049: fix: a start that fails because of one plugin names the plugin and its package, prints the stack of the original error (it rejects with `PluginStartupError`, the original error is its `cause`), and suggests `zhin disable <name>`; `zhin status` and `zhin doctor` show the same lines, and a failed hot reload logs the plugin
- 69ab28d: fix(cli): `zhin setup --enable-ai` no longer replaces the project's `database` or its existing `ai` settings, installs Feature packages such as `@zhin.js/agent` without an error, and a failed install rolls back even when the lockfile was older than package.json; the interactive database step first offers to keep the database in use
- Updated dependencies [b457d14]
- Updated dependencies [f3d8023]
- Updated dependencies [b64284c]
- Updated dependencies [5d202a0]
- Updated dependencies [92f1441]
- Updated dependencies [e97b936]
- Updated dependencies [64f3049]
- Updated dependencies [69ab28d]
  - @zhin.js/runtime@1.9.5
  - @zhin.js/console@3.2.4
  - create-zhin-app@1.3.27
  - @zhin.js/kernel@1.8.7
  - @zhin.js/gateway@1.9.27
  - @zhin.js/pagemanager@1.3.25
  - @zhin.js/http@1.9.6

## 1.10.26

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
  - @zhin.js/runtime@1.9.4
  - @zhin.js/http@1.9.5
  - create-zhin-app@1.3.26
  - @zhin.js/gateway@1.9.26
  - @zhin.js/console@3.2.3
  - @zhin.js/pagemanager@1.3.24

## 1.10.25

### Patch Changes

- 24206f3: Node.js 低于 22.19.0 时，`npm create zhin-app` 和 `zhin` 命令直接提示需要升级，不再报依赖的语法错误或 `bad option: --experimental-strip-types`。

  NapCat 适配器的 README 不再链接已下线的 NapCat 文档站。Slack 适配器的 README 补上 SDK 升级后的代理说明（只支持 Node.js）。

- Updated dependencies [24206f3]
- Updated dependencies [61204d3]
  - create-zhin-app@1.3.25
  - @zhin.js/runtime@1.9.3
  - @zhin.js/gateway@1.9.25
  - @zhin.js/pagemanager@1.3.23

## 1.10.24

### Patch Changes

- 734d8da: chore(deps): upgrade the Lark adapter's Undici to 8 and generate new plugins with Vitest 5
- 8a98271: chore(deps): upgrade chalk 6, cross-spawn 8, dotenv 18, entities 9, he 2, marked 18, shiki 4 and string-width 9, and align lucide-react on 1.x
- Updated dependencies [8a98271]
  - @zhin.js/logger@1.3.4
  - @zhin.js/gateway@1.9.24
  - create-zhin-app@1.3.24
  - @zhin.js/runtime@1.9.2
  - @zhin.js/http@1.9.4
  - @zhin.js/kernel@1.8.5
  - @zhin.js/console@3.2.2
  - @zhin.js/pagemanager@1.3.22

## 1.10.23

### Patch Changes

- Updated dependencies [240a9df]
- Updated dependencies [237625f]
  - @zhin.js/logger@1.3.3
  - @zhin.js/gateway@1.9.23
  - @zhin.js/http@1.9.3
  - @zhin.js/runtime@1.9.1
  - @zhin.js/kernel@1.8.4
  - @zhin.js/console@3.2.1
  - @zhin.js/pagemanager@1.3.21
  - create-zhin-app@1.3.23

## 1.10.22

### Patch Changes

- 9cf4313: `@zhin.js/html-renderer` and `@zhin.js/tailwind` are merged into `@zhin.js/components` as the `/html` and `/tailwind` subpaths, with unchanged exports.

  **Action needed if you installed `@zhin.js/html-renderer`:** the native engine `@pixel.js/shotium` is now an optional peer of `@zhin.js/components`. Replace the old dependency with `pnpm add @zhin.js/components@latest @pixel.js/shotium` (earlier `@zhin.js/components` releases have no `/html`); without the engine, outbound HTML falls back to text. The instance logs a warning at startup when it still finds the old package, `zhin doctor` asks for the two new packages (`--fix` writes them), and `zhin doctor` / `zhin migrate` list both old packages with the imports to rewrite.

- a0b9ba5: `@zhin.js/schedule-feature` is merged into `@zhin.js/core` and removed. `defineSchedule` and the rest of its exports now come from `@zhin.js/core/feature/schedule` (`zhin.js/schedule` is unchanged), and the schedule Feature provider is the named provider `schedule` of `@zhin.js/core`: reference it as `{ "package": "@zhin.js/core", "feature": "schedule" }` in `zhin.features`, or omit `features` and let a `schedules/` directory infer it. Convention inference, `zhin create`, `zhin plugin check` and `zhin doctor` / `zhin migrate` (retired-package list) follow the new reference.

  A plugin with a `schedules/` directory and no `zhin.features` list now needs `@zhin.js/core` as a dependency (or optional peer) instead of `@zhin.js/schedule-feature`; a plugin that still depends only on the removed package fails to load with a missing-dependency error, and `zhin doctor` names the fix. Root apps need nothing: they get the schedule provider through `zhin.js`.

- 38b1085: Start faster and stay smaller. The gateway (`zhin start`) no longer loads the whole CLI command tree. The host config schema validates without Ajv again (`if` / `then` / `else` and `multipleOf` are now supported natively). From the second start on, unchanged project `.ts` / `.tsx` files and (with `--no-watch`) unchanged Console pages come from `.zhin/cache/`, so the instance keeps neither the TypeScript compiler nor Node's type stripper in memory and starts no esbuild process. Measured on minimal-bot: ready in 0.8 s instead of 1.5 s, gateway plus instance about 115–136 MB instead of 186–189 MB. Container deployments should keep `.zhin/` on a persistent volume, otherwise every start is a first start.
- bc2523f: `@zhin.js/game-kit` 并入 `@zhin.js/plugin-game-hub`，旧包不再发布。游戏工具包改从 `@zhin.js/plugin-game-hub/kit` 导入；`zhin.features` 里的 `{ "package": "@zhin.js/game-kit" }` 改成 `{ "package": "@zhin.js/plugin-game-hub", "feature": "game" }`。依赖这个包不会自动启用大厅插件。升级时请把 `zhin.js` 和所有游戏插件一起升级：新版游戏需要同批发布的运行时，也不能和仍依赖 `@zhin.js/game-kit` 的旧版或第三方游戏同时启用（启动会报 `Conflicting Feature provider: zhin.game`）。`zhin doctor` 会提示仍在使用旧包的项目。
- 0a440bc: Fix plugins with a `hooks/` directory and no `zhin.features` failing to load with `PackageResolutionError`: the directory no longer infers the non-existent `@zhin.js/hook-feature` package. `zhin plugin check` now warns that `hooks/` (at the root or inside a Skill / Agent) is not loaded yet.
- 3fb6992: Rename `@zhin.js/im-contract` to `@zhin.js/im` (package regrouping: core packages carry one-word names). The exports and the `/interaction` subpath are unchanged; the old package is removed from the repository with no re-export shell. `zhin doctor` / `zhin migrate` list `@zhin.js/im-contract` as renamed and rewrite its imports (`docs/migrations/retired-packages.md`). Dependents only switch the dependency and their imports.
- d14eaf0: New projects include the Sandbox adapter unless `--adapter` lists others, so the first onboarding step ("try a chat") opens a working chat. `zhin new` mounts the created plugin in the project configuration, and `zhin create` run in a bot project only changes `package.json` when the capability is not built into `zhin.js` (tools go to `dependencies`).
- d14eaf0: `pnpm dev` (`zhin start --foreground --watch source`) no longer retries a bot that cannot start: it names the problem once, waits, and starts again when a source or configuration file is saved. The Console setup link is printed last, a taken port and a stale control socket say what to do, and internal JSON lines no longer appear in interactive terminals.
- d14eaf0: Loading errors name the file they come from and say how to fix it: missing or wrong default exports, two capabilities with the same name (both files are listed), Feature packages that are declared but not installed, and commands run outside a project.
- eceb86d: A package can ship several named Feature providers: `zhin.providers` lists each provider's `entry` (and an optional `featureApi`, defaulting to the package's), and a Plugin references one as `{ "package": "...", "feature": "<name>" }` in `zhin.features`. A Feature package with only named providers may omit `entry`, and a Plugin package may ship named providers next to its own entry. The Runtime keys providers by package root plus provider name (`FeatureRequirementNode.key`), so each loads, hot-reloads and mounts on its own; `selectFeatureProvider` / `featureProviderKey` are exported for tooling. Existing single-entry Feature packages are unchanged.

  A package may reference its own named providers without listing itself as a dependency (also accepted by `zhin plugin check`), and a change to a named provider's `featureApi` restarts the process like a package-level `featureApi` change.

- 76fe303: `@zhin.js/scaffold-wizard` is merged into `create-zhin-app` as the `create-zhin-app/wizard` subpath. The exports are unchanged: replace the import and drop the old dependency. `create-zhin-app` now packs the release version ranges it writes into new projects itself. `zhin doctor` and `zhin migrate` list the old package and point at each import to rewrite.

  If `pnpm-workspace.yaml` sets `minimumReleaseAge` and exempts Zhin with `minimumReleaseAgeExclude: ['zhin.js', '@zhin.js/*']`, add `create-zhin-app` to that list: the CLI and the gateway now depend on it, and the `@zhin.js/*` pattern does not cover it.

- Updated dependencies [f7b2ca2]
- Updated dependencies [9f62aca]
- Updated dependencies [9cf4313]
- Updated dependencies [8246bb4]
- Updated dependencies [b9c4e0c]
- Updated dependencies [a0b9ba5]
- Updated dependencies [38b1085]
- Updated dependencies [bc2523f]
- Updated dependencies [69de0ad]
- Updated dependencies [0a440bc]
- Updated dependencies [3fb6992]
- Updated dependencies [461fefd]
- Updated dependencies [d14eaf0]
- Updated dependencies [d14eaf0]
- Updated dependencies [d14eaf0]
- Updated dependencies [d14eaf0]
- Updated dependencies [ece0786]
- Updated dependencies [4c38c63]
- Updated dependencies [eceb86d]
- Updated dependencies [76fe303]
  - @zhin.js/gateway@1.9.22
  - @zhin.js/runtime@1.9.0
  - create-zhin-app@1.3.22
  - @zhin.js/kernel@1.8.3
  - @zhin.js/http@1.9.2
  - @zhin.js/console@3.2.0
  - @zhin.js/pagemanager@1.3.20

## 1.10.21

### Patch Changes

- Updated dependencies [685715d]
- Updated dependencies [02669c6]
- Updated dependencies [b2d50f9]
  - @zhin.js/kernel@1.8.2
  - @zhin.js/runtime@1.8.12
  - @zhin.js/pagemanager@1.3.19
  - @zhin.js/gateway@1.9.21
  - @zhin.js/http@1.9.1
  - @zhin.js/scaffold-wizard@1.4.20

## 1.10.20

### Patch Changes

- acee1a9: `zhin install`（`-g` 除外）、`zhin uninstall`、`zhin migrate` 先检查是否在项目根目录，规则同 `zhin start`：非 Zhin 项目或项目子目录里运行时说明原因（子目录给出项目根和重跑命令）并以 1 退出。此前 install / uninstall 会在当前目录跑依赖事务，失败后留下空 `.zhin/` 并报误导的「run zhin setup」；migrate 在本地插件包（如 `plugins/foo/`）里会把它当项目改写 `package.json`、补 `data/` `plugins/` 目录并运行 `pnpm install`。
- 391b2ed: `zhin start` / `zhin console` / `zhin doctor` treat a pnpm workspace member with its own `zhin.config.*` as its own project, so `pnpm dev` in the zhin monorepo (examples/minimal-bot) starts again instead of refusing with "当前目录不是项目根".
- e549854: `@zhin.js/console-protocol`, `@zhin.js/console-contract` and `@zhin.js/contract` are merged into `@zhin.js/console` (3.1.0; the name's 3.0.x releases were an early Console service plugin): the wire contract is the main entry, the plugin Page / Layout contract is `@zhin.js/console/plugin`, and the browser entry registration types are `@zhin.js/console/entries` (the `SIDE_EVENT_*`, `INBOX_RPC` and `ENDPOINT_RPC` re-exports are gone; import them from `@zhin.js/console`). `@zhin.js/console-ui` is published as `@zhin.js/ui` with the same API and subpaths; change plugin `peerDependencies` too. The remote Console updates separately from projects: the UI library registers itself under both `@zhin.js/ui` and the old `@zhin.js/console-ui` shared-module id, and newly built plugin pages fall back to the old id on a Console that has not updated yet. Plugin page sources must import `@zhin.js/ui` and `@zhin.js/console/plugin` to build with this `@zhin.js/pagemanager`. `zhin doctor` and `zhin migrate` list the four old packages and point at each import to rewrite.
- f781ef9: Add `gateway.alerts`: the gateway notifies the person who runs a deployment when the instance crashes (recovered, stuck in `crashed`, or not back within `downAfter`), when a bot account stays offline, when `gateway.memoryAlert` fires, and when things recover. Channels: webhooks sent by the gateway itself (generic JSON, WeCom, DingTalk, Feishu, ServerChan, Bark, Slack, Discord) and `type: bot` channels sent by another account of the running instance through the outbound send chain. The instance reports account state to the gateway over the control channel (`endpoints`) and answers `alert.send`. `zhin alert test` sends a test notification to every channel.
- 2d968b3: `@zhin.js/host-http` is published as `@zhin.js/http`, and `@zhin.js/host-http-contract` is merged into it as the `@zhin.js/http/contract` subpath. The API is unchanged: replace `@zhin.js/host-http` with `@zhin.js/http` (the `/node` and `/bridge` subpaths stay) and `@zhin.js/host-http-contract` with `@zhin.js/http/contract`, then drop the old dependencies. `@zhin.js/http/contract` still imports nothing outside itself, so protocol hosts and adapter webhooks can use it without loading the HTTP Host. `zhin doctor` and `zhin migrate` list both old packages and point at each import and `declare module` to rewrite.
- 7a9880b: fix(gateway): onboarding 的「连上聊天渠道」（adapters）步骤不再把 Sandbox 当成已配置的真实渠道。新项目只装了 Sandbox 时，网关首次读取 onboarding 状态不会再自动把 adapters 记为 done；`zhin setup` 只选 Sandbox 时也不再把该步骤写成 done。适配器目录新增 `simulated` 标记区分本地模拟渠道。
- 73637fa: 生产环境（`NODE_ENV=production`，如官方生产容器模板）下通过 Console 安装、卸载或升级插件时，pnpm 9 和 npm 会顺带删掉 `devDependencies`（输出 "devDependencies: skipped because NODE_ENV is set to production"），其中的 `typescript` 被删后实例编译 Console 页面报「Console Page/Layout compilation requires the optional typescript peer dependency」，起不来。现在网关执行依赖变更时保留 `devDependencies`（pnpm 设 `npm_config_production=false`，npm 设 `npm_config_include=dev`；环境里已显式配置这些项时不覆盖）。`create-zhin-app` 生成的项目把 `typescript` 放进 `dependencies`，`--prod` 安装也不会丢；`zhin runtime migrate` 不再给这种项目往 devDependencies 重复补 typescript，`zhin doctor` 的修复建议改为 `pnpm add typescript`。
- d8f9549: Bump `semver` to 7.8.6 to pick up the fix for GHSA-rfgr-cjwv-66j6 (ReDoS in range parsing).
- 6c864a9: 统一单文件和约定目录的能力写法：两处用同一个函数。单文件 `plugin.ts` 里 `command('hello', fn, opts)`；挪到 `commands/hello/index.ts` 时去掉名字并默认导出 `export default command(fn, opts)`。`handler`、`middleware`、`component`、`schedule` 同理。

  - `plugin.ts` 同时 `export default definePlugin(...)` 时，顶层 `command('hello', ...)` 和带能力品牌的命名导出现在也会注册（以前会被静默忽略）；同一个定义在 `setup` 里再 `addCommand` 一次不会重复注册，同名不同定义会启动报错。
  - `command(fn, opts)`、`middleware(fn, opts)` 新增不带名字的形式；`defineCommand(execute, options)` 同步支持。
  - `command.withConfig<Config>()` 等与 `defineX.withConfig` 相同；`zhin.js/command`、`/handler`、`/middleware`、`/schedule` 子路径也导出短名。文档、示例和 `zhin new` / `zhin create` 模板统一改用短名，`defineX` / `addX` 留作底层 API。
  - `zhin.js/handler` 的 `defineHandler` 支持 `(event, handle)` 简写。
  - 入口的命名导出也能声明已挂载 Feature 的其他能力（如 `defineAgentTool`）。
  - 行为变更：`plugin.ts` 有 `export default definePlugin` 时，只为复用或测试而导出的能力定义会按导出名注册；请改为不导出或放到别的模块。

- 220cff0: feat(cli): `zhin vendor` packs private-registry dependencies (`@icqqjs/*`, `@wchats/*` on GitHub Packages) with their private dependency closure into the project's `vendor/`, points `package.json` at the tarballs and writes the package-manager overrides, so a bot delivered to someone else's server installs without the registry token. pnpm projects get the native binaries for the target platforms only (`--platform`, default `linux-x64`). `zhin vendor --check` verifies a project offline. A Console install of a package listed in `vendor/zhin-vendor.json` installs the tarball instead of asking the private registry.
- Updated dependencies [e549854]
- Updated dependencies [014c5f6]
- Updated dependencies [f781ef9]
- Updated dependencies [43ce5b6]
- Updated dependencies [4871da2]
- Updated dependencies [2d968b3]
- Updated dependencies [9d62ed9]
- Updated dependencies [7a9880b]
- Updated dependencies [eb31ec9]
- Updated dependencies [73637fa]
- Updated dependencies [e0b49db]
- Updated dependencies [8f326b6]
- Updated dependencies [d8f9549]
- Updated dependencies [6c864a9]
- Updated dependencies [220cff0]
  - @zhin.js/console@3.1.0
  - @zhin.js/pagemanager@1.3.18
  - @zhin.js/gateway@1.9.20
  - @zhin.js/http@1.9.0
  - @zhin.js/kernel@1.8.1
  - @zhin.js/runtime@1.8.11
  - @zhin.js/scaffold-wizard@1.4.19

## 1.10.19

### Patch Changes

- 607e9b2: Run on Bun 1.5+ (experimental), through one runtime adapter layer. The new `@zhin.js/kernel/js-runtime` subpath is the only place that adapts Zhin to the JavaScript runtime (Node.js, Bun): `currentRuntime()` returns a profile with the version requirement (`assertSupported`), child process commands (`childCommand`, `childExecArguments`), module hook installation (`installModuleHooks`: Node `module.registerHooks()` / `module.register()`, Bun `Bun.plugin()`) and TypeScript stripping (`stripTypeScriptTypes`). On Bun, HMR generation revisions reach a module's relative imports and package-name imports of changed workspace Plugin files (#1250), and local `.tsx` / `.jsx` keep the same JSX settings as on Node. The gateway, the CLI daemon, the isolate transport, the self-change sandbox, the plugin check and the native-module probe spawn children through the profile; `zhin start`, `zhin doctor` and `zhin onboard` check the runtime's own version (Bun 1.4 used to pass as "Node 24" and fail later on `node:sqlite`). `pnpm check:runtime-branches` keeps runtime checks out of every other package.
- 075ecc7: Merge `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` into `@zhin.js/kernel`. The kernel is now the one base package for plugins, Feature packages and Hosts: the plugin model (plugin tree, Scope, tokens, snapshots, generations and Host contracts), the Feature provider kit (`defineFeatureProvider`, convention discovery, owner-aware projection) and the shared primitives it already had. The JavaScript runtime adapter moves from `@zhin.js/plugin-runtime/js-runtime` to `@zhin.js/kernel/js-runtime`. Every export keeps its name; rewrite `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` imports and `declare module` augmentations (such as `AdapterRegistry`) to `@zhin.js/kernel`. `zhin doctor` and `zhin migrate` list both old packages as merged and point at each import and `declare module` to rewrite. `zhin.js` re-exports the whole kernel.
- Updated dependencies [607e9b2]
- Updated dependencies [075ecc7]
- Updated dependencies [b528523]
  - @zhin.js/kernel@1.8.0
  - @zhin.js/runtime@1.8.10
  - @zhin.js/gateway@1.9.19
  - @zhin.js/console-protocol@1.10.11
  - @zhin.js/host-http@1.8.19
  - @zhin.js/pagemanager@1.3.17
  - @zhin.js/scaffold-wizard@1.4.18

## 1.10.18

### Patch Changes

- c210db8: 非项目目录里运行 `zhin send` / `schedule` / `chat-roles` / `watch`、`zhin enable` / `disable` 和 `zhin uninstall` 时，报错改用与 `zhin start` / `zhin doctor` 相同的说明：说清本目录及上级都不是 Zhin 项目，并给出下一步（`npm create zhin-app` 新建，或先 cd 到项目根）；在项目子目录里运行（Host 命令；enable/disable、uninstall 限子目录本身没有 package.json 时）会指出项目根在哪。退出码仍为 1。
- 72ca7ae: `zhin update`（含 `--dry-run`）先检查是否在项目根目录，规则同 `zhin start`：非 Zhin 项目或项目子目录里运行时说明原因（子目录给出项目根和重跑命令）并以 1 退出，不再备份、跑包管理器、回滚失败，也不再留下空 `.zhin/` 目录；项目根同时有多个配置文件时同样报错。
- 8b263bd: fix: 给已有项目安装 Sandbox（`zhin install @zhin.js/adapter-sandbox` 或 Console 插件中心）以及交互式脚手架写入的种子配置补上 `commandPrefix: '/'`，与非交互脚手架一致，文档里的 `/hello` 不再 `not_addressed / no_command`。三条路径共用 `sandboxSeedConfig()`；CLI 的 `zhin onboard` 重置、`zhin doctor` 补建配置和全局 `~/.zhin` 配置也写上 `commandPrefix: /`。
- Updated dependencies [cc616cf]
- Updated dependencies [d1ccaa6]
- Updated dependencies [8b263bd]
  - @zhin.js/runtime@1.8.9
  - @zhin.js/scaffold-wizard@1.4.17
  - @zhin.js/gateway@1.9.18
  - @zhin.js/pagemanager@1.3.16

## 1.10.17

### Patch Changes

- Updated dependencies [ff7f2fd]
  - @zhin.js/runtime@1.8.8
  - @zhin.js/pagemanager@1.3.15
  - @zhin.js/gateway@1.9.17
  - @zhin.js/scaffold-wizard@1.4.16
  - @zhin.js/host-http@1.8.18

## 1.10.16

### Patch Changes

- 6f49f4f: Second-wave V8 heap memory optimizations:
  - Emit pure ASCII JS bundles (`charset: 'ascii'`) so V8 stores `Script.source` as 1-byte Latin1 instead of 2-byte UTF-16 (~5–6 MB saved across Zhin packages).
  - Transpile local `.tsx`/`.jsx` files directly in `@zhin.js/runtime`'s shared ESM loader hook without `tsx/esm/api` namespace cloning (`?tsx-namespace=...`), eliminating duplicate `node_modules` loading and inline base64 source map bloat (~8–12 MB saved).
  - Bundle the remaining 7 core packages (`@zhin.js/database`, `@zhin.js/adapter`, `@zhin.js/command`, `@zhin.js/host-http`, `@zhin.js/gateway`, `@zhin.js/runtime`, `@zhin.js/plugin-runtime`) with `bundle-package.mjs` (~4–5 MB saved).
- Updated dependencies [6f49f4f]
  - @zhin.js/gateway@1.9.16
  - @zhin.js/host-http@1.8.17
  - @zhin.js/plugin-runtime@1.5.7
  - @zhin.js/runtime@1.8.7
  - @zhin.js/pagemanager@1.3.14
  - @zhin.js/scaffold-wizard@1.4.15

## 1.10.15

### Patch Changes

- af334f3: 对齐 CLI 构建命令与新插件模板至极致低内存产物标准（`minify: true`、无 `keepNames`、`legalComments: 'none'`、保留外部 `.map`）：
  - `zhin build` 生产模式下使用 esbuild 压缩构建服务端 `src/`（保留外部 `.js.map`）并用 `tsc --emitDeclarationOnly` 生成类型声明；客户端 `client/` 生产构建同步保留外部 `.map` 以便堆栈还原。
  - `zhin build --aot` 开启 `minify: true`、`legalComments: 'none'` 与外部 `.js.map`。
  - `zhin new` 生成的 `scripts/build-runtime-entries.mjs` 在检测到 `esbuild` 时自动压缩运行时入口并输出外部 `.map`（`--clean` 同步清理）。
- Updated dependencies [59c53a2]
  - @zhin.js/host-http@1.8.16
  - @zhin.js/console-protocol@1.10.10
  - @zhin.js/runtime@1.8.6
  - @zhin.js/gateway@1.9.15
  - @zhin.js/pagemanager@1.3.13

## 1.10.14

### Patch Changes

- Updated dependencies [5e5da1e]
  - @zhin.js/plugin-runtime@1.5.6
  - @zhin.js/host-http@1.8.15
  - @zhin.js/console-protocol@1.10.9
  - @zhin.js/pagemanager@1.3.12
  - @zhin.js/gateway@1.9.14
  - @zhin.js/runtime@1.8.6
  - @zhin.js/scaffold-wizard@1.4.14

## 1.10.13

### Patch Changes

- 17aaf1c: 修复 `zhin migrate` 在固定 pnpm 10 且未设置 `minimumReleaseAge` 的工作区里，扫描升级 `plugins/*` 子包时仍向 `pnpm-workspace.yaml` 写入 `minimumReleaseAgeExclude` 的问题：根包与工作区子包共用同一套 `shouldWriteMinimumReleaseAgeExclude` 判定。
- Updated dependencies [9871d4f]
- Updated dependencies [175b82e]
- Updated dependencies [dbeb74d]
- Updated dependencies [07b2f9b]
  - @zhin.js/console-protocol@1.10.8
  - @zhin.js/host-http@1.8.14
  - @zhin.js/gateway@1.9.13
  - @zhin.js/runtime@1.8.5
  - @zhin.js/pagemanager@1.3.11

## 1.10.12

### Patch Changes

- Updated dependencies [553e666]
  - @zhin.js/host-http@1.8.13
  - @zhin.js/runtime@1.8.5
  - @zhin.js/gateway@1.9.12

## 1.10.11

### Patch Changes

- Updated dependencies [ff77021]
- Updated dependencies [5c4911e]
  - @zhin.js/console-protocol@1.10.7
  - @zhin.js/host-http@1.8.12
  - @zhin.js/gateway@1.9.11
  - @zhin.js/runtime@1.8.5
  - @zhin.js/pagemanager@1.3.10

## 1.10.10

### Patch Changes

- Updated dependencies [a9876f2]
  - @zhin.js/host-http@1.8.11
  - @zhin.js/gateway@1.9.10
  - @zhin.js/runtime@1.8.5

## 1.10.9

### Patch Changes

- 9dc8cae: Fix runtime gen-0 snapshot access, gateway supervisor disposal, HTTP lease/SSE leak handling, SQLite log pruning batching, and bounded log tail reading.
- Updated dependencies [4689513]
- Updated dependencies [ce9129f]
- Updated dependencies [9dc8cae]
  - @zhin.js/plugin-runtime@1.5.5
  - @zhin.js/host-http@1.8.10
  - @zhin.js/console-protocol@1.10.6
  - @zhin.js/gateway@1.9.9
  - @zhin.js/pagemanager@1.3.9
  - @zhin.js/runtime@1.8.5
  - @zhin.js/scaffold-wizard@1.4.13

## 1.10.8

### Patch Changes

- 548bcaa: Fix four new-user onboarding friction points:

  - Support `-h` / `--help` in `create-zhin-app` with localized usage text and exit code 0.
  - Remove hardcoded `packageManager` from generated user `package.json` to avoid Corepack version-mismatch prompts.
  - Avoid false `Sandbox 首跑` warnings in `zhin doctor` on fresh minimal projects that have not installed `@zhin.js/adapter-sandbox`.
  - Auto-enable `@zhin.js/adapter-sandbox` with default `{ endpoints: [{ id: 'sandbox-bot' }] }` config during `zhin install`.

- 8a24f9a: 网关和 CLI 自己写根配置文件 / `package.json` 的入口也持有依赖事务锁：Console 初始化向导保存数据库、`zhin config set|unset --offline`、`zhin console` 本地管理、`zhin db console-role`、`zhin config check --fix`、`zhin doctor --fix`、`zhin setup`、`zhin onboard`（重置）、`zhin ai migrate --write`、`zhin ai purposes revert ambient-judge`。依赖事务进行中这些写入会被拒绝并提示稍后再试（文件不变，向导保存数据库时 `.env` 也还原），不再被事务失败回滚的旧快照静默覆盖。
  两个保存同时拿锁时，后到的一方最多等 2 秒再写，不再直接被拒绝；依赖事务持有的锁仍然立即拒绝。
- Updated dependencies [73c5227]
- Updated dependencies [bc73e6a]
- Updated dependencies [9042cfe]
- Updated dependencies [86fac5e]
- Updated dependencies [763c74c]
- Updated dependencies [105ef01]
- Updated dependencies [7c0c5d4]
- Updated dependencies [1b9ac0f]
- Updated dependencies [8f962db]
- Updated dependencies [548bcaa]
- Updated dependencies [8a24f9a]
- Updated dependencies [466a747]
- Updated dependencies [0135611]
  - @zhin.js/host-http@1.8.9
  - @zhin.js/plugin-runtime@1.5.4
  - @zhin.js/console-protocol@1.10.5
  - @zhin.js/gateway@1.9.8
  - @zhin.js/runtime@1.8.4
  - @zhin.js/pagemanager@1.3.8
  - @zhin.js/scaffold-wizard@1.4.12

## 1.10.7

### Patch Changes

- Updated dependencies [5c725e8]
  - @zhin.js/host-http@1.8.8
  - @zhin.js/gateway@1.9.7

## 1.10.6

### Patch Changes

- 24171f6: **pnpm 10.16 以前不再误报发布冷却**（#1250，zhinjs/zhin#1488、zhinjs/zhin#1490 的 Sourcery 审查）：`minimumReleaseAge` 从 pnpm 10.16 起才生效。

  - 判断用的 pnpm 版本：先看 `packageManager` 固定的版本；没有固定时用本机 `pnpm --version` 的完整版本号。
  - 判断出的版本早于 10.16（如 pnpm 9、10.15）时，`pnpm-workspace.yaml`、`.npmrc`、`package.json#pnpm` 里的 `minimumReleaseAge` 都不算数：`zhin install` / `zhin update` 不再把没装上的版本说成「发布冷却暂缓」，`zhin doctor` 与 `zhin migrate` 的版本不一致说明也不再归咎于冷却，`zhin migrate` 不写 `minimumReleaseAgeExclude`，并说明原因。
  - 工作区 `minimumReleaseAge: 0` 照旧直接判定为没有冷却，不询问 pnpm。
  - 新增 `pnpmReadsReleaseAge(version)`，供 CLI 与其他调用方共用这条规则。

- 6bc62fe: 网关现在会记录实例的内存趋势，并可在超过阈值时告警：

  - 实例每 30 秒通过控制通道发送一次 `memory` 样本（`process.memoryUsage()`）。旧网关不认识这个消息会直接忽略，不需要升级协议版本。
  - 网关保留最近一小时（120 个样本）。`gateway.instance.status` 新增 `memory` 字段，包含当前值、峰值、窗口内的 RSS 增减、采样历史和告警状态；`zhin status` 的实例下面多一行内存摘要。
  - 新增配置 `gateway.memoryAlert`（MB）：RSS 连续 3 次采样都超过它时，网关日志记 `instance_memory_alert`，`zhin status` 标出告警；降到 90% 以下后解除。只告警，不会重启实例。

- 60f7a08: Memory alert follow-ups: an unreadable or half-written config no longer clears `gateway.memoryAlert` (the gateway keeps its current settings), raising the threshold during an alert uses the same 90 % clear rule as samples do, an active alert shows the latest RSS, and `zhin status` no longer prints "-0MB".
- Updated dependencies [24171f6]
- Updated dependencies [a401463]
- Updated dependencies [89790c2]
- Updated dependencies [6bc62fe]
- Updated dependencies [60f7a08]
- Updated dependencies [bc0f3d2]
  - @zhin.js/plugin-runtime@1.5.3
  - @zhin.js/scaffold-wizard@1.4.11
  - @zhin.js/host-http@1.8.7
  - @zhin.js/gateway@1.9.6
  - @zhin.js/console-protocol@1.10.4
  - @zhin.js/runtime@1.8.3
  - @zhin.js/pagemanager@1.3.7

## 1.10.5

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

- 92fccbb: 修复 #1250 CLI 实测报告的七处输出问题：

  - **卸载没有安装的包不再报成功**（`uninstall-unknown-package-reports-success`）：`zhin uninstall plugin|adapter <名字>` 的名字既不是本项目的依赖、也不是已声明或已安装的插件实例时，报「<名字> 没有安装…」并以非零状态退出；经网关时在事务锁内、停实例之前拒绝，不再停启实例。`PluginManagementWorkflow.uninstall` 同样拒绝（`PluginNotInstalledError`）。
  - **`zhin uninstall <包名>` 自动判断类型**（`uninstall-package-arg-unknown-command`）：与 `zhin install <包名>` 对称；本项目的依赖或已声明实例按写法卸载（包名含 `adapter-` 的按适配器），否则按官方适配器简称（`icqq` → `@zhin.js/adapter-icqq`）查找；都不是时报错并给出 `zhin uninstall plugin` / `adapter` 的写法。按写法的名字与它代表的官方适配器在项目里都有且是不同的包时（如库 `icqq` 与 `@zhin.js/adapter-icqq`）报歧义、不卸载任何内容，请用 `plugin` / `adapter` 子命令写明；选适配器的规则与 `zhin uninstall adapter` 相同。「已安装」统一为 package.json 依赖里有这个包（按写法或解析后的包名）、已声明实例或有配置段（`uninstallPresence`，CLI、网关与 workflow 共用），只能从 node_modules 解析到的间接依赖不算，不再停实例、跑 remove 再回滚。`zhin uninstall help` 显示帮助。
  - **`zhin config get` 只在确实打码时提示 `--reveal`**（`config-get-redaction-note-always`）：`config:get-project` 的 `redacted` 只在回复里有值被打码时为真（不存在的路径为假）；CLI 同时检查输出里是否有打码值，旧版 Host 也不再误报。
  - **`zhin config set` 校验失败写到标准错误输出**（`config-set-validation-on-stdout`）：非 `--json` 模式下被拒绝的值（退出码 5）写 stderr；`--json` 仍只在 stdout 输出一个 JSON 对象。
  - **网关托管的实例启动时写一条普通日志**（`instance-startup-json-in-logs`）：「实例已就绪：第 N 代，P 个插件，C 项能力」，不再把多行无时间戳的 JSON 写进 instance.log / `zhin logs` / Console；`--once` 与输出不是终端的 `--standalone` 照旧输出 `{ "started": true, … }`。
  - **安装失败直接说明 404**（`install-failure-debug-lines`）：`zhin install` 的 `detect | cmd: install …` 等内部行只在 `--verbose` 时输出；包管理器输出里是 registry 404（`ERR_PNPM_FETCH_404`、`E404`、`404 Not Found` 等）时报「registry 上找不到这个包（404）：`<包名>`」，经网关与直连安装都如此；只在添加包时识别（回滚的 install、update、remove 保留包管理器原来的错误），404 的不是所请求的包时说明是依赖链里某个包找不到，作用域包另提示私有包可能需要先登录 registry。
  - **Commander 自带文案改为中文**（`cli-commander-english-messages`）：缺参数、未知选项等错误保留英文开头并附中文说明与「查看用法：<命令> --help」（与未知子命令的提示同一风格），「你是不是想用」替代 `Did you mean`；帮助里的 `-h, --help`、`help [command]`、`-V, --version` 说明及「（默认：…）」「（可选值：…）」为中文，所有子命令生效。
  - 二维码工具页面合入 main 的新版声明式页面（对话框生成、图片预览列、表格排序与复制）：只有 Console 生成的记录保留图片用于预览列，聊天与 Agent 生成的记录仍不保存内容和图片。
  - `HOST_CONFIG_SCHEMA` 的类型声明改为结构类型 `HostConfigSchemaNode`，不再把整个 Host schema 内联进 `config-composer.d.ts`（154 KB → 4 KB），@zhin.js/runtime 生产安装体积回到 7 MB 预算以内；运行时的值不变。

- Updated dependencies [dd6f283]
- Updated dependencies [92fccbb]
  - @zhin.js/scaffold-wizard@1.4.10
  - @zhin.js/host-http@1.8.6
  - @zhin.js/plugin-runtime@1.5.2
  - @zhin.js/gateway@1.9.5
  - @zhin.js/runtime@1.8.2
  - @zhin.js/console-protocol@1.10.3
  - @zhin.js/pagemanager@1.3.6

## 1.10.4

### Patch Changes

- 211a3ed: Improve schedule observability and CLI validation (#1250 Batch 1):
  - Add `describeScheduleDeliveryTarget` and `formatScheduleJobSummary` in `@zhin.js/agent` assistant services to surface resolved targets and missing/unavailable endpoints.
  - Include redacted `jobId`, `provider`, and `model` context in `schedule_preview` and schedule execution provider/auth failure warnings and results.
  - Clean up stale `schedule-jobs.json` comments/errors in assistant schedule storage modules.
  - Reject empty `--target ""` with a direct validation error in `zhin schedule add`.
- 76d47ab: Resolve remaining #1250 items:
  - Log non-fatal warnings when turn trace persistence or `AgentEventBus` listeners fail (`agent-silent-trace-and-event-failures`).
  - Fix `MemoryDialect` query/update/aggregate edge cases and add full `memory-dialect.test.ts` coverage (`memory-dialect-untested`).
  - Clarify `zhin packages remove/update` as skill-pack commands with non-zero exit and `zhin uninstall`/`zhin update` hints (`packages-remove-update-skillpack-only`).
  - Detect `createRequire` / `require.resolve` calls in `scripts/lib/parse-imports.mjs` so `check:architecture` cannot be bypassed (`arch-check-create-require-bypass`).
  - Align `scaffold-wizard` and `adapter-weixin-ilink` QR login headers and protocol handling (`weixin-ilink-login-duplicated`).
  - Fall back to persisted `platformUserId` / active `selfUserId` in `sameConfigurationIdentity` when rotating revoked credentials across adapters (`revoked-credential-rotation-other-adapters`).
- Updated dependencies [76d47ab]
- Updated dependencies [48d337a]
- Updated dependencies [1a6cab8]
  - @zhin.js/scaffold-wizard@1.4.9
  - @zhin.js/logger@1.3.2
  - @zhin.js/host-http@1.8.5
  - @zhin.js/gateway@1.9.4
  - @zhin.js/runtime@1.8.1
  - @zhin.js/pagemanager@1.3.5

## 1.10.3

### Patch Changes

- fa908f4: AI architecture redesign (Phases 1–6) and production runtime fixes:
  - **Native 4-protocol LLM engine (`@zhin.js/ai`)**: hardened OpenAI Chat/Responses, Anthropic, and Gemini protocol handling; refactored into 4 pluggable `LlmProtocolDriver` modules with unified `ProtocolDecoderSession`, structured `WireHook` (Codex/Antigravity zero-clone/zero-reencode), Anthropic native `synthetic_tool` structured output, `NormalizedProviderError`, 4-provider `CachePlanEmitter` (including Gemini `systemInstruction` stable/dynamic split and OpenAI `prompt_cache_key`), `toolChoice: 'none'` on answering steps, and append-only tool ordering.
  - **Cache-First prompt, capability slimming & compaction loop (`@zhin.js/agent`)**: deferred collaboration tools (0 resident in casual chat) and decoupled `platforms` eligibility from auto-pinning; added `use_capability`; removed Anthropic serial tool-call restriction; compacted outbound JSON schema & omitted empty placeholders; moved master-scoped `§11_bootstrap` and schedule timestamps to L3 dynamic tail; enabled prompt cache on Google & DeepSeek; wired `ContextBudgetCoordinator` to close the 8k–90k history window compaction gap with `previousSummary` and plain-text assistant history projection; introduced authoritative `ResolvedModelDescriptor`.
  - **Unified Turn Pipeline, Suspension & Durable Orchestration (`@zhin.js/agent`, `@zhin.js/harness`, `@zhin.js/a2a`)**: added first-class `WorkingModeSpec` 5-stage `TurnPipeline`, lane-releasing `TurnContinuationStore` with silent expired-prompt cleanup, durable `AgentTask` (A2A 6-state) `TaskSupervisor` decoupled from foreground `rootTurn.signal`, CAS `Board`, Barrier `Join`, cross-layer `input-required` bubbling, cascade cancel, boot recovery, and 5 orthogonal collaboration primitives; fixed remote actor `ALL` authority escalation in `@zhin.js/harness` to enforce monotonic attenuation; implemented `PeerDirectory`, standard outbound `A2aHttpTransport` with `X-Zhin-Call-Stack` loop guard, and `PersistentA2aTaskStore` in `@zhin.js/a2a`.
  - **Orthogonal AI config & CLI (`@zhin.js/agent`, `@zhin.js/cli`)**: added Layer 1/2 `OrthogonalAiConfig` schema with lossless `normalizeAiConfig`/`expandOrthogonalAiConfig` compatibility, `zhin ai migrate-config`, and fixed `zhin build --aot` pnpm workspace nested `node_modules` symlinking & root `package.json#imports` preservation.
  - **Gateway & HTTP performance (`@zhin.js/gateway`, `@zhin.js/host-http`)**: cached `PluginManagementWorkflow` config path/YAML reads and `NodePackageResolver` / `RuntimeSnapshot` declarations to eliminate $O(N^2)$ inspect overhead; fixed `GET /logs` fallback pagination to apply `.limit(offset + pageSize)` and select only `'source'` with short TTL cache when `q` is empty.
- Updated dependencies [fa908f4]
- Updated dependencies [0b8b205]
- Updated dependencies [b29ce7c]
  - @zhin.js/gateway@1.9.3
  - @zhin.js/host-http@1.8.4
  - @zhin.js/pagemanager@1.3.4
  - @zhin.js/scaffold-wizard@1.4.8

## 1.10.2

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
  - @zhin.js/console-protocol@1.10.2
  - @zhin.js/gateway@1.9.2
  - @zhin.js/host-http@1.8.3
  - @zhin.js/pagemanager@1.3.3
  - @zhin.js/plugin-runtime@1.5.1
  - @zhin.js/runtime@1.8.1
  - @zhin.js/scaffold-wizard@1.4.7

## 1.10.1

### Patch Changes

- b94c3cc: **项目根检查、`zhin update` 未声明的包、会话迁移坏行**（#1250）。

  - `zhin start`（后台与 `--foreground`）、`zhin runtime start`、`zhin restart` 先确认当前目录是项目根：带 `package.json` 且有 `zhin.config.*`（当前目录也认 `config.*`）或 `package.json` 依赖 `zhin.js` 的目录；pnpm 工作区成员归属工作区根；上级目录里零散的 `config.json` 或两个配置文件不会抢走下面的项目，也不会让命令抛异常。在非项目目录提示用 `npm create zhin-app` 新建项目（只有配置文件时提示补 `package.json`），在项目子目录（如 `plugins/x/`）给出项目根路径与带原参数、路径加引号的重跑命令，项目根有多个配置文件时提示只保留一个，都以退出码 1 结束，不启动网关、不监听端口、不写 `.zhin/`。
  - `zhin console init` / `console user …` / `console migrate` 从当前目录向上找到项目根，在子目录运行也操作项目根的 `.zhin/gateway.db`，并在标准错误输出打印实际使用的路径；找不到项目时提示并以退出码 1 结束，不再在当前目录新建孤立的 `gateway.db`。
  - `zhin doctor` 在非项目目录第一条就报「Zhin 项目」错误并建议 `npm create zhin-app`（子目录给出项目根），只检查 Node 与 pnpm（`--upgrade-l4` 也一样）、以退出码 1 结束，不再建议 `pnpm init`；`--fix` 此时不写文件，诊断 gateway.db 也不再建出空的 `.zhin/`（`resolveProjectDatabaseConfig` 新增 `{ createDirectory: false }` 只读选项）。
  - `zhin update <包名>`（不带版本）对根项目和工作区成员都没声明的包报错「不是本项目的依赖；安装请用 zhin install <包名>」并以退出码 1 结束，在拿到依赖事务锁之后、停止实例之前检查（锁内读清单，不与另一事务的修改交错）；工作区成员按 `pnpm-workspace.yaml` 的 glob 逐段展开查找（`packages/**` 不限深度，不进入 glob 之外的目录）。以前会报「✓ update 完成」却什么都没改。
  - 启动迁移 `migrateConversationColumns` 遇到解析不了的 `event_json`（`invalid_event_json`），或解析出来不是有效会话事件（类型未知或缺失、缺地址或引用，`invalid_event`）时跳过该行并记 warn（表名、行 id 与原因，不含内容；逐行只报前 20 条，其余只计入汇总），其余行照常回填、索引照常创建，结束时汇总跳过的行数；坏行保持原样（`event_json` 不动、`query_version` 仍为空），不会丢数据，下次启动会再次提示。以前一行坏 JSON 就让实例这一代激活失败。
  - 读取端同样跳过坏行：`DatabaseConversationEventStore` 的 `listBetween` / `listMessages` / `getMessage` / 事件去重与 Console 聊天记录接口遇到解析不了或不是有效事件的行时跳过（每行只报一次，每个 store 最多报 20 行，之后一条「已抑制」提示；报告只含行 id 与原因），分页会越过坏行补满一页，`hasMore` 仍然准确；以前这类行会让该会话的历史读取失败（Console 返回 503）。新增导出 `readStoredConversationEvent` / `isConversationEvent`（`@zhin.js/im-contract`），构造参数新增可选的 `{ onInvalidRow }`。
  - `@zhin.js/gateway/supervisor` 的 `runSupervisedInstance` 标为 `@deprecated`：`zhin start` 早已改用 `@zhin.js/gateway/server` 的 `runGateway`，保留导出只为兼容外部调用，并列入 Public API 清单的 Deprecated 表；补充退出码与 `.zhin.pid` 的行为测试。

- feec361: **Console 定时任务**：`POST /api/assistant/jobs` 与 `POST /api/assistant/jobs/update` 的 `schedule.atMs` 现在只接受 365 天以内的未来整数毫秒，与 Agent schedule 工具的 365 天上限相同；更远的时间（包括超过 `Date` 上限 8.64e15 的值）返回 400 `invalid_argument`，不再写进调度器（#1250）。

  **CLI**：`zhin schedule add --at` / `zhin schedule update --at` 在本地按同样的 365 天上限检查，超过时直接报错退出，不再发请求（#1250）。

- 1c7014e: **周期任务间隔上限、`zhin packages list` 的框架包、确认卡遗留问题**（#1250 b113）。

  - 周期任务（`every`）的间隔最多 365 天，与一次性任务的上限相同，在保存前拒绝：Console / `POST /api/assistant/jobs`（含 `jobs/update`）返回 400 `invalid_argument`「执行间隔（schedule.everyMs）最多 365 天」；`zhin schedule add/update --every` 在本地报错「执行间隔（--every）最多 365 天（与实例的上限相同）」、不发请求（`0s` 这类不足 1 秒的间隔也在本地拒绝）；`TimerScheduler.addJob` / `updateJob` 以 `schedule_invalid` 拒绝「执行间隔（everyMs）最多 365 天」，任务不保存、原有计划不变；Profile 的 `routines.heartbeat.everyMs` 超出（或不是数字）时启动日志给出警告「配置超限，已停用 heartbeat」且不同步该任务，以前同步过的 heartbeat 任务被停用并记录原因，不再按旧间隔继续运行；`validateAssistantProfile` 报告的就是 `scheduleEveryMsError` 的原文（超限或不是数字）。`scheduleEveryMsError` 只是共用的 365 天上限（另拒绝非数字），正数、整数由各调用方检查，文案与实现一致。内核 `ScheduleEngine.register('every', …)` 遇到会让下次运行时间超出 `Date` 范围（8.64e15）的 `everyMs`（含 `Infinity`）时抛出 `RangeError`、不登记该任务。以前过大的间隔会先保存，之后下次运行时间变成 Invalid Date。
  - `zhin packages list` 把 `@zhin.js/core` 与 `zhin.js` 一起归入「Zhin 框架与功能包」，不再算作插件：两者虽然声明 `zhin.type: "plugin"`，运行时把它们当作平台本身（特性载体与安装门面），Console 也从不把它们列为插件。网关 `gateway.packages.list` 的 `kind` 保持按 `zhin.type` 报告（契约取值仍为 `plugin | feature | library`）。
  - 旧的工具审批路径（`requiresApproval` 走 `runToolApprovalGate`）的确认卡把工具名与参数原样拼进 Markdown；现在两者都按其他审批卡的方式以行内代码原样显示（`markdownLiteral`），命令、工作目录、目标文件与「本次参数」里的密钥都打码，链接、图片、标题、HTML 与 `<@…>` 提及都不会生效。显示规则与主审批卡一致：有命令 / 工作目录 / 目标文件时各占一行；`human` 策略或参数里既没有命令也没有路径时显示打码后的完整参数（以前只有 `human` 才显示参数，其他策略下等于盲批）。
  - 审批卡参数打码（`redactApprovalDisplay`）对嵌套超过 8 层的对象 / 数组显示 `[max depth]`（独立的上限，与 `redactDecisionPayload` 的 5 层不同，只是用同一个占位文字）；以前原样返回，深层的密钥会明文显示。
  - 交互卡片（确认 / 选择 / 审批）判断「选项列表已在正文里、不显示按钮」时不再在描述文字里搜「1. 选项名」：模型写的编号列表或审批问题里引用的参数与选项同名时，按钮曾被误删。现在只有 `projectUserInteraction` 真的把编号选项列表放进正文时（选项带说明）才省略按钮（`UserInteractionView.optionsInDescription`）。
  - Slack：超过一条消息块数上限的长卡片，按钮全部放在最后一条、与正文末尾同一条消息，后续各条留在卡片原来的会话里（以前会自动建成第一条消息的话题，按钮进入话题后点击到达的是另一个会话，等待中的确认收不到回答）；每条都带自己的通知文字，不再是空白。编辑长卡片时截掉正文、在截断处加「[内容过长，已截断]」并保留按钮（以前超出部分连同按钮一起丢弃）；编辑只修改多条中的第一条。按钮行较多（如 25 行以上）且正文较长时，最后一条不再超出 48 块上限：最后一条只放能和按钮一起装下的正文；按钮行多到放不下正文时按原顺序拆分。不需要拆分时块顺序保持不变（以前按钮会被挪到末尾）。详见 `docs/adapters/slack.md`「长消息与卡片拆分」。

- dc9c02c: fix(sandbox,cli,permission): 第二个 Sandbox 账号不再重复回复，`/sandbox` 始终有账号接管；migrate 提示用最新 CLI 并清理旧版多写的内容；只有 Sandbox 时的 owner 提示（#1250 b116）

  - adapter-sandbox：多个账号共用一个 HTTP Host 时，`/sandbox` 路径认领表按插件拿到的 HttpHost 对象去重，而 `context.use(httpHostToken)` 每次都返回一个新的 admission 绑定外壳，两个账号都挂到了 `/sandbox`，每条消息（含 `/restart`）被处理两次。认领表改以同一 Host 共享的 token registry 为键（放在 `globalThis`，热重载后仍是同一张表），按 owner（endpoint canonical id + 账号）区分：同一 owner 跨 generation 交接时共享路径，不同插件实例里的同名账号退到 `-2`、`-3`。每个账号都挂自己的 `/sandbox/<id>`；`/sandbox` 由最早启动、仍在运行的账号挂上，它停用、删除或改名时交给仍在运行的下一个账号（按启动顺序）补挂，只要 Host 上还有 Sandbox 账号，`/sandbox` 就能连上且只由一个账号处理。`ready` 帧新增 `endpoints`（`id`、`path`、`default`），Console 会话页有多个账号时显示账号选择（按路径区分），切换后连到所选账号的路径：选择按 Host（apiBase）记在本浏览器；断线不清除选择，连续 3 次在 `ready` 前断开后先连 `/sandbox` 看 `endpoints`，确认账号不在列表里才回到 `/sandbox`。页面只连 `/sandbox` 或 `/sandbox/<段>`，段内只允许 `[A-Za-z0-9._~-]` 与合法 `%XX`，拒绝 `.`、`..`、`%2e` 与反斜杠，构造的 URL 路径必须与原路径一致。
  - cli：`zhin migrate` 在改动前比较正在运行的 CLI 与 registry 上最新的 `@zhin.js/cli`；落后时 `--dry-run` 和正式执行都只打印醒目的黄色提示，首选 `npx @zhin.js/cli@latest migrate`（或 `pnpm dlx`），并说明启用 `minimumReleaseAge` 时刚发布的版本可能装不上，然后继续执行（不中断，不影响锁定的精确版本、发布冷却和 CI）。migrate 还清理 1.9.x 多写的内容并在 dry-run 中列出：值与旧 CLI 写入完全一致的 `scripts.daemon`（改过的保留，删除时提示改用 `pnpm start` 或 `zhin start --mode production --no-watch`），以及 pnpm 发布冷却不生效的项目里 zhin 包的 `name@版本` `minimumReleaseAgeExclude` 条目（其他条目保留）。
  - permission / core / agent / zhin.js：只装了模拟适配器（按能力画像 `runtime.sandbox` 判断，新增 `isSimulationOnlyAdapterIndex`，chat owner 认领的 `simulationOnly` 也改用它）时，`/restart`、`config`、`owner@global` 指令与按钮、`/approve` 的拒绝提示改为引导在 Sandbox 打开「以我的聊天身份发言」再授予全局 owner，不再提「绑定 / 认领 <码>」（`describeGlobalOwnerRequired` / `PermitDenialOptions` 新增可选 `simulationOnly`）。

- 876b4a6: `zhin send` 的帮助说明改为现行说法：经本项目网关向运行中的实例发送，网关未运行时用 `zhin start` 启动，或用 `--host` 指定 Host（#1250 `send-help-stale-daemon`）。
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

- c5c1254: **组件库改为「柔光卡片」设计规范**（ADR 0063 增补 D34–D41）：黑白主色、浅色多彩的内容，大圆角、无描边卡片、胶囊按钮，浅色和深色两套。已有组件的 API 不变。`--background`、`--primary` 等原有名字都映射到新颜色，但 Console 自己的 `theme-tokens.css` / `design-system.css` 在本包之后加载、会覆盖同名变量：**要等 Console 删掉自己的调色板（`:root`、`[data-palette]`、`.dark` 颜色块）和与本包同名的 `--console-*` 尺寸覆盖之后**（ADR 0063 第 37 条），Console 和插件页面才会换上新外观。

  令牌：

  - **颜色**：新增柔光卡片调色板 `--console-bg`、`-surface`、`-sunken`、`-raised`、`-line`、`-control`、`-ink`、`-muted`、`-faint`、`-primary`（浅色黑、深色白）、`-on-primary`、`-primary-hover`、`-primary-soft`、`-primary-line`、`-focus`、`-tint-1`…`5`、`-accent-1`…`5`、`-ok` / `-warn` / `-danger` 及其 `-bg`、`-danger-solid`、`-progress`、`-inverse`、`-on-inverse`，以及 `-scrim`、`-gradient-hero(-2)`、`-hero-overlay`、`-aurora-1`…`4`。`--background`、`--card`、`--primary`、`--muted-foreground`、`--border`、`--destructive` 等原有名字都映射到新颜色；Tailwind 主题新增 `bg-surface`、`text-ink`、`bg-tint-2`、`text-accent-2`、`bg-ok-bg` 等颜色类。`data-palette` 不再改变颜色；品牌色只用于 `BrandMark`，主按钮改为黑 / 白；信号色与图表色改用调色板（不含蓝紫；`chart-2` 孔雀青与 `ok` 绿拉开色相，`chart-7` 改为暖色赭石，每个图表色在卡片上 ≥ 3:1）。
  - **主题**：浅色 `:root` / `.light` / `[data-theme="light"]`，深色 `.dark` / `[data-theme="dark"]`；**什么都不写仍是浅色**（和以前一样，只切 `.dark` 的宿主不受影响）。跟随系统改为可选：`<html data-theme="system">`。Tailwind 的 `dark:` 同步，并且在 `.light` / `[data-theme="light"]` 岛内不生效。
  - **字号**：8 档 `xs` 12、`sm` 13、`md` 14、`lg` 15、`xl` 17、`2xl` 22、`title` 26、`display` 32（取代「最多 5 种字号」）；`label` / `body` / `section` 是 `sm` / `md` / `xl` 的别名（`section` 16 → 17，`title` 22 → 26，`display` 28 → 32）。
  - **其他**：间距新增 20、40（Tailwind `p-5`、`p-10`）；圆角新增 `r-5` 20、`r-6` 24、`r-7` 28，卡片 24 / 28、输入框 14、按钮胶囊；阴影改为暖色 shadow-sm / md / lg，深色用内描边；卡片无描边、静态卡片带 shadow-sm；控件高 36 / 40 / 48；新增 `--console-motion-exit`、`-motion-pulse`、`-ease-fast`、`-ease-exit`，`--console-ease-out` 改为 `cubic-bezier(0.2, 0, 0, 1)`；`data` 内容宽度改为 80rem（1280px）。

  组件：

  - **改外观**：`Badge variant="success"` 与 `StatusBadge` / `StatusDot` 的 `ok` 从不着色改为 ok 绿（修订 ADR 0063 D15 第 1 条）；`Button` 胶囊（新增变体 `white`、`text`、`danger-text`、`danger`，尺寸 `icon-sm`，`loading`）；`Card` 无描边白卡；`Badge` 浅底胶囊（新增 `neutral`、`solid`、`tone`）；`StatusBadge` 改为「点 + 文字」，五种 `ok` / `warn` / `danger` / `neutral` / `progress`（旧状态名照常可用）；输入框、下拉、日期框高 48、圆角 14；`Switch` 46 × 28、`Checkbox`、`Radio` 按新设计；`Tabs` 改为分段样式（默认按文字宽度排列，`<Tabs fill>` 才占满等宽）；`Dialog` 圆角 28、从 96% 放大；`Sheet` 网页端是右侧 480 宽浮起抽屉、手机是底部弹层；`DropdownMenu` 圆角 20、每项 46（新增 `variant="danger"` 菜单项）；菜单项与下拉选项的键盘焦点是 primary-soft 底加 2px 焦点环，指针悬停只有 sunken 填充；`Table`、`Skeleton`、`Alert`（提示条）、`EmptyState`（图标块 + 标题 + 按钮，新增 `presets`）、`PageHeader`、`StatCard` 按新规范调整。
  - **新增**：`Tile`、`Chip`、`Segmented`（`role="tablist"`，纯筛选可用 `role="radiogroup"`；使用方的 `onKeyDown` 先执行）、`Stepper`（到上下限时 `aria-disabled`，焦点不丢）、`StatusDot`（及 `statusTone()`）、`Banner`、`Toast` / `Toaster` / `useToast` / `createToastStore` / `toastDuration` / `TOAST_DURATION_MS` / `TOAST_UNDO_DURATION_MS`（带「撤销」至少 5 秒；悬停或焦点在内时暂停；`Toaster` 是唯一的 live region；没有 `Toaster` 时 `useToast()` 不显示，开发模式下告警一次）、`HeroCard`、`ListGroup` / `ListRow` / `ListCaption` / `ChangedDot`（按钮行选中写 `aria-pressed`，`disabled` 的链接行不再跳转）、`NavPill` / `NavIcon` / `IconButton`、`TabBar` / `TabBarItem`、`Aurora`、`ActionBar`。
  - 动画在 `prefers-reduced-motion: reduce` 下只保留淡入。

  护栏：stylelint、ESLint 与 Tailwind 类名白名单、`scale.json` 和布局审计按新尺度更新（8 档字号、`r-0`…`r-7`、间距键 `5` / `10`、卡片允许 shadow-sm；一致性只按本包 `button` / `badge` / `icon-button` / `tile` / `hero` 的已知变体细分，`aria-current="false"` 不算选中；描边、选中竖条、输入框焦点这几种复合阴影只允许出现在对应组件上；新导出 `AUDIT_VARIANT_SLOTS`、`AUDIT_RING_SLOTS`）。审计的 `setConsoleTheme()` 改为 Console 的切换方式（深色 `.dark`、浅色什么都不写）。`zhin plugin check` 第 5 条的间距键同步加入 `5` 和 `10`（`@zhin.js/cli`）。

- Updated dependencies [824d264]
- Updated dependencies [b94c3cc]
- Updated dependencies [0d3f57b]
- Updated dependencies [4bd27d8]
- Updated dependencies [24de3f2]
- Updated dependencies [876b4a6]
- Updated dependencies [3759a1c]
- Updated dependencies [b499d3c]
  - @zhin.js/gateway@1.9.1
  - @zhin.js/host-http@1.8.2
  - @zhin.js/console-protocol@1.10.1
  - @zhin.js/logger@1.3.1
  - @zhin.js/runtime@1.8.0
  - @zhin.js/pagemanager@1.3.2

## 1.10.0

### Minor Changes

- d2ca29a: #1250 第 90 批：就地修改定时任务与确认卡编号。

  - 就地修改定时任务（schedule-update-missing）：新增 Agent 工具 `schedule_update`，按 `id` 修改 `cron`、`schedule_kind`、`delay_minutes`、`label`（空字符串清除）与 `enabled`，任务的 Agent、提示词、投递目标、创建者、执行计划、预算与来源记录一律保持不变；只给 `cron` 时沿用原来的 `schedule_kind`（以及时区、节假日设置），只给 `schedule_kind` 时沿用原来的 cron。谁能修改与 `schedule_remove` / `schedule_pause` / `schedule_resume` 相同（非 owner 只能改自己在聊天里创建的任务，非 IM 来源和 Console / CLI 创建的任务只有 owner 能改，Profile 例程一律指向 Profile 文件）；它与 `schedule_add` 同属定时类高危操作，按写操作确认。`schedule_add` 的说明提示修改已有任务请用 `schedule_update`，不要删除后重建（重建会丢掉隐藏的 Agent 等设置）。`schedule_update` 列入保留工具名（预演里同样没有它）。`@zhin.js/agent`：`TimerScheduler` 新增 `updateJob(id, update)`（重新注册计时并重算下次运行时间；停用等同暂停），新增类型 `ScheduleJobUpdate`，Assistant 运行时 `jobs` 端口新增可选 `update`。修复 `schedule_kind: 'freeDay'` 因大小写归一化退回 `solar` 的问题（`schedule_add` 与 Profile 例程同样受影响）。`schedule_update` 在写库之前校验新计划：无效 cron 直接报错（任务与原计时不变，`updateJob` 也会拒绝），`delay_minutes` 须大于 0 且不能与 `cron` / 其他 `schedule_kind` 同时给，`schedule_kind` 不区分大小写，`at_ms`、`tz` 等未提供的参数会被拒绝；沿用或显式给出的 `solar` 不再因周字段 `1-5` 被推断为 `workday`（`buildJobScheduleFromCronInput` 新增可选参数 `inferWorkday`，`schedule_add` 行为不变）；保存后仍启用却算不出下次运行时间时结果带 `warning`。任务执行中被修改时，执行结束后按最新任务计算下次运行时间与自动重试（计划已改则不按旧计划重试），改了计划的一次性任务不会在执行结束后被删除；只改标签不再重新注册计时（不重置 `every` / `scatter` 的间隔起点）。
  - CLI：新增 `zhin schedule update <id> [cron] [--cron <expr>] [--kind <kind>] [--at <iso8601> | --every <interval>] [--label <label>] [--enable | --disable]`，经新路由 `POST /api/assistant/jobs/update`（与其他任务写操作一样需要 `ops.schedule.write`，由已有的 `/assistant/jobs` 前缀规则覆盖）；任务修改后仍会运行且有 IM 投递目标时，与 `resume` / `set-agent` 一样要求该账号上的 `endpoint.operate`（改标签也需要，只停用不需要，拒绝提示里写明），Profile 例程返回 400 `schedule_update_profile`。成功时输出新的计划、状态与下次运行时间，并说明 Agent、提示词与投递目标未变。
  - 确认卡编号不再一直增长（interaction-number-keeps-growing）：同一会话里没有仍在等待回答的卡片时，新卡片的数字按钮从 1 重新编号；仍有待答卡片时，新卡片接着往后编号，不与待答卡片冲突。卡片的提问结束（回答、取消、超时）后即不再占用编号；两次无效回答后只发提醒文字、不重发卡片时，仍在显示的卡片继续占用编号，直到提问真正结束或被新卡片替换；已结束卡片的旧编号在过期前仍会被认出并提示已过期，新卡片的同号按钮优先。
  - 复核修复：`TimerScheduler` 的 `updateJob` / `removeJob` / `pauseJob` / `resumeJob` / `setJobAgent` 与任务执行结束后的状态写入（重读任务、记录结果与下次运行时间、删除已完成的一次性任务）按任务 id 串行，修改不再被旧计划的下次运行时间覆盖，一次性任务也不会在修改后连同新计时被删除（执行本身不持锁，执行期间的修改不被阻塞）；一次性任务已执行完并删除后到达的修改得到「未找到」。`POST /api/assistant/jobs/update` 与 `POST /api/assistant/jobs` 按与 `schedule_update` 相同的规则构造并校验计划（`@zhin.js/agent` 新增 `buildCronJobSchedule`）：`workday` / `freeDay` / `holiday` 只取 cron 的时分秒（`0 0 9 * * 1-5` 不再在调度器里抛错成 500），计划类型不区分大小写并支持 `holiday`，求值失败返回 400 `schedule_invalid`，修改后仍启用却算不出下次运行时间时响应带 `warning`；CLI 打印该 warning，对 `schedule_invalid` 说明原因并提示从 workday 改回 solar 需给出完整 cron，`--kind` 不区分大小写并支持 `holiday`。确认卡在只发提醒文字的阶段沿用仍在显示的卡片的按钮（原生按钮不再提示已过期）；卡片结束时若在提问会话里找不到它（出站会话与提问会话不同），会在所有会话里查找并释放编号。

### Patch Changes

- 8fb5872: #1250 第 87 批：角色与 Sandbox（ADR 0060 §5.4）。

  - 「以我的聊天身份发言」第一条消息即生效（sandbox-speak-as-me）：还没有 Sandbox 身份时，服务端在处理这条消息前为已登录的 Console 用户建立 `console-<用户 id>`（与 `chat-identities.simulated.ensure` 同一次写入与同一门槛），并以它发言，不再依赖页面先发 RPC。（行为变化）Sandbox 的「以我的聊天身份发言」现在与该 RPC 一样**需要 Console 权限 `self.chat-identity`**（内置角色都带）：没有时消息按模拟身份发送，回显 `asMeUnavailable: 'needs-self-chat-identity'`，页面关闭开关并说明缺这项权限。这一写能力不放在插件可读的 `chatRolesToken` 上：`@zhin.js/adapter` 新增 Root 私有（仅 Adapter Feature 投影时可读）的 `simulatedConsoleSpeakerToken` 与类型 `SimulatedConsoleSpeakerHost` / `AdapterConsoleSpeakerPort`，实例提供它，Adapter Feature 只给**受信的**模拟适配器（新增 `declaresLocalSimulation` / `isTrustedSimulationAdapter` / `isTrustedSimulationAdapterPackage` / `TRUSTED_SIMULATION_ADAPTER_PACKAGES`：能力画像声明 `runtime.sandbox` 且所属包是 `@zhin.js/adapter-sandbox`；第三方插件声明 `runtime.sandbox` 仍按模拟适配器对待，但拿不到端口）一个按所属插件绑定的 `AdapterContext.consoleSpeaker`（`ensure(conversation, principal)`）。适配器交出的 principal 不被信任其内容：`@zhin.js/host-http` 的路由新增（不在插件可见的按代绑定 Host 上的）`isHostIssuedPrincipal(value)`，按 Host 实例记录它交给路由 / socket 的 principal 对象（深度冻结），`createBridgedHttpHost` 与 Node Host（含多监听组）同样提供；实例只接受自己的 Host 交出的那个对象，适配器构造的同形对象（哪怕带全局 `iam.manage`）、拷贝或别的 Host 的 principal 一律拒绝（`not-host-issued`），不写任何人、身份或链接；之后 `self.chat-identity` 与全局 `iam.manage` 才从该 principal 判断，且只写该插件的模拟适配器、该适配器上的会话。建立失败或 10 秒内未完成时消息按模拟身份发送，回显带 `asMeUnavailable: 'identity-failed'` 与 `asMeError`；Sandbox 页面在这种情况（以及 `needs-global-iam`）下关闭开关并显示原因。同一连接上的消息按到达顺序处理；连接关闭（含 `principal-revoked`）后已排队、尚未执行的帧不再派发。
  - 不再给模拟发送者授予角色（grant-owner-to-simulated-identity-silent）：模拟适配器上只有 Console Sandbox 身份（其人链接了 Console 用户）会发言，`chat-roles.grant` 给 `sandbox-user` 这类自填 id 授予时返回 400 `simulated-identity` 并指引「以我的聊天身份发言」，聊天中的 `角色 授予` 同样拒绝（撤销照常）。「是否已有全局 owner」（认领、「需要你处理」、`zhin status`、`suggestGlobalOwner`、聊天无主提示）不再把只落在这类 id 上的 owner 授予算作有效。
  - `绑定 <码>` 免命令前缀（bind-hint-omits-command-prefix）：与 `认领 <码>` 一样在入站最早处接手（带前缀也有效）。（行为变化）**只在存在开放的绑定码时才免前缀接手**：有效码一律接手（不进会话历史、日志脱敏；群聊中作废并提示改私聊），私聊里形如绑定码的错码也接手（回复「不正确或已过期」并计数，5 次锁 10 分钟）；没有任何开放码时什么都不接手、也不计失败，`bind username`、`绑定 82345678` 与项目自己的 `绑定 <QQ号>` 之类命令照常到达命令和 Agent。被接手的消息在处理前被丢弃时，它携带的开放码作废。`@zhin.js/permission` 的全局 owner 说明改为固定的「绑定 <码>（不需要命令前缀）」，`bindCommand` / `commandPrefix` 仍接受但不再影响文案；「需要你处理」的绑定提示同步。`@zhin.js/agent`：主人 `approve` 指令的拒绝文案随之变为「绑定 <码>（不需要命令前缀）」（原为带本账号前缀的「/绑定 <码>」/「!bind <code>」），不再向 `describeGlobalOwnerRequired` 传 `commandPrefix`。
  - 只装了模拟适配器时的引导（owner-hints-dead-end-sandbox-only）：`zhin status`、启动日志、「需要你处理」的 `chat-roles.no-owner`（`state.simulationOnly`）、聊天中的无主提示，以及认领 / 绑定在模拟适配器上的拒绝文案，都改为指向「在 Sandbox 打开『以我的聊天身份发言』，再到『聊天角色』把全局 owner 授予这个身份」。每次换代（适配器增减）都会重新判断是否已有全局 owner 并刷新认领码文件与日志中的 `simulationOnly` 引导（已开放的认领码不轮换）。
  - 最近发言人（chat-recent-speakers-empty）：模拟发送者按设计不记录；`@zhin.js/console-protocol` 的 `ConsoleChatIdentitiesRecentResult` 新增 `simulatedSendersOmitted`（作用范围内的模拟适配器别名），`ConsoleChatIdentity` 新增 `simulatedSender`（模拟适配器上永不发言的 id），供 Console 显示「模拟发送者不出现在这里」，代替空列表与「90 天内没有发言」。

- 1bbed63: #1250 第 88 批：CLI 无终端时不再卡住、迁移脚本与脚手架一致、Console 新增账号不算配置漂移、CLI 输出不夹数据库日志。

  - `@zhin.js/cli`：标准输入不是终端（管道、`< /dev/null`、CI）时，`zhin console user create` / `user passwd` 不带 `--password-stdin`、`zhin console init` 的交互向导（或只给 `--owner` 没给 `--password-stdin`）、`zhin console init --reset-store` 不带 `--yes` 不再进入交互提问一直等待，而是直接报错退出（退出码 1）并提示改用 `--password-stdin` / `--owner` / `--yes`。`zhin setup` 的交互步骤、`zhin onboard`、不带插件名的 `zhin install` 同样直接报错；`zhin setup --global` 在无终端时直接报错，不再先创建一个空的 `~/.zhin`；`zhin setup --bootstrap` 遇到已存在的引导文件与 `--yes` 一样跳过；`zhin uninstall plugin` 无终端时不再询问、保留本地插件目录，新增 `--remove-dir` 直接删除本地插件目录且不询问（交互终端同样）。`ConsoleCliIo` 新增可选 `interactive()`。
  - `@zhin.js/cli`：`zhin migrate` 不再给项目加 `scripts.daemon`，补齐的 scripts 与 `create-zhin-app` 新项目完全一致（`dev` / `start` / `stop` / `preview` / `build`，已有的不动）；`RECOMMENDED_START_SCRIPTS` 去掉 `daemon`，新增 `RECOMMENDED_PROJECT_SCRIPTS` / `LEGACY_PROJECT_SCRIPTS`，测试直接与脚手架的 `CREATE_BOT_SCRIPTS` 比对。
  - `@zhin.js/scaffold-wizard`：`zhin setup` 无终端时的报错文案加入 `WIZARD_MESSAGES`，`--locale en` 显示英文。
  - `create-zhin-app`：新项目的 scripts 抽成 `src/scripts.ts` 的 `CREATE_BOT_SCRIPTS`（内容不变）。
  - `@zhin.js/adapter`：在 Console 新增的账号（`Adapter.add`）记 `origin: 'console'`，替换账号时沿用，从配置导入或写回配置文件时去掉（写回失败则保留），所以写回后再从配置文件删掉仍算漂移。这样的账号不在配置文件里不算漂移：`configDrift()` 仍把它列为 `snapshot_only` 并带 `origin: 'console'`（可写回），启动日志的 `endpoint_config_drift` 警告不再列它；新增 `isEndpointConfigDivergence()`。账号元数据（`list()`）不含 `origin`。
  - `zhin.js`：Console「需要你处理」的账号差异项（以及据此计数的 `zhin status` / `zhin doctor`）不再包含 Console 新增的账号；「已不在配置文件（仍按已保存账号运行）」改为「仅存在于已保存账号中（配置文件里没有，仍按已保存账号运行；若是有意删除，请在账号页删除该账号，或写回配置文件）」，英文同步。
  - `@zhin.js/database`：`Database disconnected from dialect: …`、PostgreSQL / MySQL 的连接池创建与关闭、MongoDB 的连接关闭、Redis 的连接建立 / 就绪 / 关闭日志降为 debug，`zhin doctor` 等 CLI 命令的输出里不再出现 `[INFO] [database] …` 行。

- c6edbc1: #1250 第 96 批：部署者知识收回上游（deployment-knowledge-upstream）。

  - `schedule_add` 的说明写明何时用它（到点由 AI 生成内容、调用工具，或按日历 cron 运行），只是到点发固定文案的提醒时若有 `reminder_create` 优先用它，提醒必须真正建任务、不要只写进记忆，并说明没有 `cron_add` 工具；`tools` 参数说明写明其实际语义：写明后到点只能用这些工具，省略且没给 `skills` 时按 prompt 关键词自动挑选（可能漏选），只给 `skills` 不给 `tools` 时到点没有任何工具。后一种情况 `schedule_add` 的结果现在带 `warning`。
  - `bash`：隔离执行环境（Docker 或其镜像）不可用时，工具返回「Shell is unavailable on this host … Do not retry bash in this conversation」，不再与被沙箱拒绝的单条命令混在一起；`SandboxResult` 新增可选字段 `isolationUnavailable`。bash 可用时行为不变。
  - 脚手架生成的 `BOT.md` 与 `zhin migrate` 生成的 `AGENTS.md` 不再写不存在的 `cron_add`，改为说明 `reminder_create`、`schedule_add`、`schedule_update` 的分工。
  - 文档：新增「常见问题与反直觉行为」（`docs/operations/gotchas.md`，中英），从生产部署页链接。

- 466d5b9: #1250 第 97 批：已并入、改名或停更的 `@zhin.js` 包与已删除的子路径（retired-package-not-flagged），以及 `zhin migrate` 的 pnpm 设置。

  - `@zhin.js/gateway/project` 新增公开导出：常量 `RETIRED_ZHIN_PACKAGES`、`REMOVED_ZHIN_SUBPATHS`、`RETIRED_PACKAGES_DOCS_URL`，函数 `findRetiredZhinPackage(name)`、`findRemovedZhinSubpath(specifier)`、`findRetiredDependencies(manifest)`、`findRetiredImports(source)`，类型 `RetiredZhinPackage`、`RetiredPackageImport`、`RemovedZhinSubpath`、`RetiredDependency`、`RetiredImportUse`。
  - 清单按仓库历史覆盖 registry 上已不在工作区的 28 个 `@zhin.js` 包：并入（`@zhin.js/config-yaml`、`@zhin.js/config-file`、`@zhin.js/isolate` 并入 `@zhin.js/runtime`，`@zhin.js/interaction` 并入 `@zhin.js/im-contract/interaction`，`@zhin.js/ai-provider` 并入 `@zhin.js/ai/provider`，`@zhin.js/console-types` 并入 `@zhin.js/contract`）、改名（`@zhin.js/plugin-test-kit` → `@zhin.js/testing`，`@zhin.js/adapter-process` → `@zhin.js/adapter-sandbox`，`@zhin.js/game-shared` → `@zhin.js/game-kit`，`@zhin.js/console-core` → `@zhin.js/pagemanager`，`@zhin.js/plugin-github-notify` → `@zhin.js/adapter-github`）、删除并由其他包接手（`@zhin.js/plugin-voice` → `@zhin.js/speech`，`@zhin.js/plugin-html-renderer`、`@zhin.js/satori` → `@zhin.js/html-renderer`，`@zhin.js/sensitive-filter` → `@zhin.js/plugin-content-moderation`）、删除且由 `zhin start` 装配取代（`@zhin.js/console`、`@zhin.js/console-app`、`@zhin.js/http`、`@zhin.js/http-host`、`@zhin.js/host-api`、`@zhin.js/host-router`、`@zhin.js/workroom`），历史里找不到接手者的（`@zhin.js/dependency`、`@zhin.js/devteam`、`@zhin.js/hmr`、`@zhin.js/queue-runtime`、`@zhin.js/storage-port`、`@zhin.js/types`）统一标为「已停更，无直接替代」，只提示删除依赖。`@zhin.js/config-yaml` 条目写明 `YamlConfigDocumentError` 改名为 `ConfigFileDocumentError`、两个错误类改为继承它。已删除的子路径 `@zhin.js/agent/tools` 指向 `@zhin.js/tool`（`defineAgentTool`）。文档新增「升级：已并入或停更的包」。
  - `findRetiredImports` 线性扫描源码：跳过行注释与块注释，整体读取字符串字面量，所以注释和其他字符串里的写法不算；表达式起始处（运算符、`(`、`,`、`=`、`return` 等之后）的 `/` 按正则字面量整体跳过（含字符类与转义），其中的反引号或 `/*` 不再吞掉后面几行的 import；JSX 文本里的引号与反引号仍按代码读取（已知局限）。停更包只导出包根时，带子路径的 import 只给操作、不给替代路径。
  - 源码扫描另外跳过 `build`、`out`；`lib` 在所在包的 `main` / `module` / `exports` 指向其中的 `.js` 且没有 `src` 时照常扫描；最多读 5000 个源文件、访问 20000 个目录条目，达到上限时 doctor 与 migrate 提示「仅扫描了前 N 个源文件」。migrate 的这一步出错时与 doctor 一样只给警告，迁移继续。
  - `zhin doctor` 新增「已停更的 Zhin 包」：根目录或 pnpm 工作区成员的 `package.json` 直接依赖清单中的包时给出警告，写明改用什么、删除这个依赖；源码 import 已删除的子路径时同样警告并列出文件与行号。
  - 「Zhin 包单实例」报重复时，先沿依赖链指出是根项目或工作区成员的哪个直接依赖拖进了旧版本（如 `@zhin.js/config-yaml@1.1.0 → @zhin.js/runtime@1.1.0 → @zhin.js/plugin-runtime@1.1.9`），这份旧版本同时被工作区成员直接依赖时也照样指出；该依赖已停更时直接给出替代改法，同一个停更包拖进多份旧版本时只给一条，`pnpm.overrides` 只作为最后一条建议。
  - `zhin migrate` 不再升级清单中的包，新增「已停更的 Zhin 包」一步，列出声明它们的 `package.json` 与项目源码中要改写的 import（文件与行号，含已删除的子路径）；不自动改写源码、不删除依赖。
  - （行为变化）`zhin migrate`（含 `--include-pinned`）只在冷却期生效时才写 `minimumReleaseAgeExclude`：项目把 `minimumReleaseAge` 设为大于 0，或未设置但项目可能用 pnpm 11+。pnpm 版本只看 `packageManager`：没有固定 pnpm 时，即使本机是 pnpm 10 也按可能是 pnpm 11 处理（部署或 CI 可能用 pnpm 11），只有 `pnpm-workspace.yaml` 的 `minimumReleaseAge: 0` 能让它不写。pnpm 11+ 只读 `pnpm-workspace.yaml` 的设置（不读 `package.json#pnpm`，`.npmrc` 只读认证与 registry 类设置）；`packageManager` 固定 pnpm 10 及更早时还读项目 `.npmrc`（`minimum-release-age`）与 `package.json#pnpm`。`zhin doctor` / migrate 解释版本未装上的原因时按同样规则读取。
  - （行为变化）`packageManager` 固定 pnpm 10 及更早、且项目有 pnpm 会读的 `onlyBuiltDependencies` 列表时，网关原生依赖 `node-pty`、`ssh2`、`cpu-features` 一律只写进该列表，不再另写 `allowBuilds`；其余情况（固定 pnpm 11，或没有固定 pnpm）照写 `allowBuilds`（pnpm 11 只读 `allowBuilds`，旧版 pnpm 忽略该键）。本机 `pnpm --version` 不参与这一判断：本机是 pnpm 10、部署或 CI 是 pnpm 11 时，不写就不会构建这三个包。

- Updated dependencies [8fb5872]
- Updated dependencies [1bbed63]
- Updated dependencies [99947de]
- Updated dependencies [aadbab4]
- Updated dependencies [c6edbc1]
- Updated dependencies [466d5b9]
  - @zhin.js/host-http@1.8.1
  - @zhin.js/console-protocol@1.10.0
  - @zhin.js/scaffold-wizard@1.4.6
  - @zhin.js/runtime@1.8.0
  - @zhin.js/gateway@1.9.0
  - @zhin.js/pagemanager@1.3.1

## 1.9.2

### Patch Changes

- 64612cf: 会话列表与审批卡片显示来自哪个聊天（zhinjs/zhin#1250 第 63 批）。全部是新增的可选字段，已有字段含义不变，不新增权限。

  - `@zhin.js/agent`：trace 会话摘要（`TurnTraceArchive.sessions()`，Console `GET /api/agent/trace-archive/sessions`，权限仍是 `agent.view`）新增 `origin`（最近一个记录了来源的回合的来源，与回合 `origin` 同形状）、可读名 `platform`、`scope_kind`、`scene_label`、`display_name`（如 `sandbox · 私聊 Developer`、`定时任务 每日早报`，与用量统计 `bySession[].displayName` 同格式）与 `conversations`（一个会话跨多段聊天时每段的 `{ origin, turns, last_started_at }` 加同样的可读名字段，最近的在前，最多 10 段，超出时给 `conversations_total`；只有 IM 会话、定时任务与内部来源分段，A2A / MCP / HTTP 回合同一会话只算一段）；旧 trace 没有来源时这些字段不出现。trace 的 `origin.conversation` 现在记录会话名 `name`（最长 128 个码点）；平台给的名字（群名、发起人显示名）在记录与生成可读名时清理控制字符、U+2028/2029 与双向控制符（转义为 `\uXXXX`）并按码点截断，新增导出 `sanitizeOriginText()`。工具审批队列的卡片（`ToolApprovalEntry`）新增 `turnOrigin` 与 `turnOriginLabel`。`@zhin.js/agent/trace` 新增导出 `turnOriginLabelOf()`、`turnOriginDisplayName()`、`turnOriginKey()`、`withScheduleJobLabel()`、`summarizeTraceSessions()`、`sessionLabelFields()`、`withSessionScheduleLabels()`、`TURN_TRACE_SESSION_CONVERSATION_LIMIT` 与类型 `TurnOriginLabel`、`TurnTraceSessionConversation`、`TurnTraceSessionLabelFields`。
  - `zhin.js`：Console `plugin.root.tool-approvals` 的卡片（`ToolApprovalCard`）新增 `origin`（与 trace `origin` 同形状）与可读名 `platform`、`scopeKind`、`sceneLabel`、`displayName`（卡片的 IM `origin` 只保留 `platform`、`endpoint`、`scope`、`sceneId` 与 `conversation: { kind, id, name? }`，新增导出类型 `ToolApprovalCardOrigin`）；trace 会话摘要里的定时任务会话、用量统计 `bySession` 里的 `schedule:<id>` 会话在实例还认得该任务时用任务的 `label` 命名（之前显示 `sched_<id>`）。
  - `@zhin.js/gateway`：用量统计新增可选 resolver `resolveScheduleJob`（导出类型 `UsageScheduleJobResolver`），定时任务会话的 `sceneLabel` / `displayName` 用任务名；会话名清理控制字符与双向控制符（新增导出 `sanitizeSessionText()`、`formatSessionDisplayName()`），缺 `platform` 时取会话的适配器，空白的 `scope` / `sceneId` 退回 `conversation.kind` / `conversation.id`。
  - `@zhin.js/cli`：`zhin trace --sessions` 每行显示 `平台 · 私聊/群 名称（短会话键）`（与 `zhin usage report` 同格式，输出前转义控制字符），跨多段聊天的会话在下面缩进列出每段聊天；没有记录来源的旧 trace 仍显示完整会话键。

- af70997: 安全相关行为修正（#1250）：`zhin migrate` 不再推翻项目对安装脚本的明确禁止。列在 `ignoredBuiltDependencies` / `neverBuiltDependencies`（`package.json#pnpm` 或 `pnpm-workspace.yaml`；项目位于上层 pnpm workspace 内时也读取根目录的这两个文件）中的包，或 `allowBuilds` 里写成 `false` 的包（含 `ssh2@1.16.0: false` 这类带版本的键），不会被加入 `allowBuilds` 或 `onlyBuiltDependencies`；名单项按包名比较（`ssh2@1.16.0`、带空格的项、标量写法都算，标量写法另给警告），计划中显示「已跳过：在 ignoredBuiltDependencies 中」或「已跳过：在 neverBuiltDependencies 中」，`--dry-run` 与实际执行一致。只有 pnpm 11 的占位值 `set this to true or false` 与空值会改成 `true`，`'false'`、`no` 等其他非布尔值保留并警告，且不论写在项目或上层 workspace 根的 `pnpm-workspace.yaml` / `package.json#pnpm` 中，该包都不加入任何允许名单；带首尾空白的 `allowBuilds` 键不改写、不另建新键；`allowBuilds` 不是映射、或存在 `onlyBuiltDependenciesFile` 时给出提示；嵌套 workspace 成员的 `package.json#pnpm.onlyBuiltDependencies` 不再追加（pnpm 不读），改为提示；workspace 文件无法读取（如 EACCES）或解析时整步放弃并提示，上层根 `package.json` 解析失败时警告。被禁止的包同时在允许名单里时不自动修改，只打印冲突警告（两处位置、pnpm 10 / 11 各按哪处生效）。嵌套 workspace 的提示只列未被拒绝的包。

  `zhin update --dry-run` 末尾另列已锁定精确版本（`dependencies` / `devDependencies`，与 `zhin migrate` 一致）、registry `latest` 标签更新的 Zhin 包：显示实际安装版本（未安装显示「未安装」）→ 最新；根项目提示 `zhin migrate --include-pinned`，工作区成员提示「`zhin migrate` 会随根升级」（根目录的写法是否算锁定与 `zhin migrate` 用同一判定）；registry 查询失败时省略该段。

  `zhin migrate --include-pinned` 不再把 `npm:` 别名（以及 `link:`、`file:`、git、`gitlab:`、`bitbucket:`、`gist:`、`jsr:`、`user/repo#ref` 简写等非 registry 来源）改写成 `^x.y.z`：这些依赖保留并给出提示。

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

- ee51324: 统一 `${VAR}` / `env://` 环境变量引用的识别（#1250 第 79 批）：所有识别、提取与「缺少环境变量」检查都改用 `@zhin.js/plugin-runtime` 里与展开器共用同一解析器的函数，规则与展开完全一致。

  - `@zhin.js/plugin-runtime` 新增 `parseEnvironmentReference()`（整段引用，含 `:-` / `:=` 默认值）、`isWholeEnvironmentReference()`、`environmentReferencesIn()`（提取所有引用及是否带默认值）、`parseEnvUri()`（`env://NAME`）、`isEnvironmentVariableName()`、`findUnsetEnvironmentReferences()` 与 `createEnvironmentLookup()`。
  - 「缺少环境变量」只有一个实现：实例启动警告与网关配置校验的 `missingEnv` 都调用 `findUnsetEnvironmentReferences()`；带默认值的引用（`${VAR:-…}` / `${VAR:=…}`，即使默认值为空）不再被报缺失。
  - `@zhin.js/host-http` 删除导出 `ENVIRONMENT_REFERENCE_PATTERN`，改用 `isWholeEnvironmentReference()`。
  - 密钥字段识别（`isConfigEnvironmentReference`）只把展开器会替换的引用或合法的 `env://NAME` 当作引用：`p${ss`、`${1KEY}`、`env://bad-name` 这类文字现在按字面值密钥处理（启动警告、`zhin doctor --fix`、Console 写入 `.env`）。
  - 网关：密钥字段原本是 `${HTTP_TOKEN:-默认值}` 时，写入新值会原地更新该字段自己的变量（不再另起 `_2`），配置改为 `${HTTP_TOKEN}`；数据库初始化向导里整段带默认值的引用按引用保留，不再写入 `.env`。
  - AI：`${VAR:-默认值}` 凭据表达式的默认值与展开一致，可以包含 `{`；旧配置迁移只把整段 `${VAR}` / `env://VAR` 转成 `env://` 账号来源（写错的 `${…` 仍然拦下，不当作字面密钥）。
  - 适配器 Console：环境变量字段只在值为不带默认值的整段 `${VAR}` 时显示原文，带默认值时按密钥遮蔽（默认值可能就是密钥）。
  - 适配器账号导入（`zhin.config.yml` → 持久化账号）：含 `${` 的值仍一律作为引用存入 `secretRefs`（与旧版一致，按密钥遮蔽、不进入保存的配置），即使它不是合法引用。启动时，旧版本已存储的不合法引用（如没有闭合的 `${QQ_SECRET`，或本身含 `${` 的真实令牌）按原文作为字面值使用，并记一条警告（只含账号 ID，不含值）提示改正后重新导入；过去这类值同样按原文生效，升级后账号照常启动。
  - 网关 `.env` 视图：`isReference` 只标记不带默认值的整段 `${NAME}`（与协议说明一致）；Console 配置遮蔽只遮蔽解析器认可的引用，其他含 `${` 的文字在普通字段按原文显示，密钥字段仍遮蔽。
  - 脚手架数据库校验、`@zhin.js/plugin-code-runner` 与 `@zhin.js/plugin-calendar` 的「未展开占位符」判断改用同一解析器（插件经 `zhin.js` 主入口拿到 `isWholeEnvironmentReference()`）：`${1KEY}` 这类文字现在按真实值处理，`${VAR:-}` 仍视为未配置。
  - 实例：`readConfiguredEndpointKeys()` 新增可选的环境查找参数，实例传入自己的 EnvStore，未生效配置里的端点 ID 能读到 `.env` 里的变量（过去只读进程环境）；`resolveAiConfig()`、Speech 与协议 Host 的配置读取不再对已展开的配置做第二次只读进程环境的展开（过去会把 `.env` 值里的 `${…}` 文字再展开一次）；`http` 配置改为与网关 / CLI 相同，从未展开的配置文档只展开一次（过去 `${B:-${C}}` 在 `B` 未设置时会被二次展开成 `C` 的值）。实例内部删除了从未被读取的 `secureCredentialProvider` 选项。

- 58ce469: #1250 第 80 批：小型去重，统一多轨实现。

  - **重试、退避与可中断等待**：`@zhin.js/plugin-runtime` 新增 `sleep(ms, signal?)`（中止时清理计时器并以 `signal.reason` 拒绝）、`parseRetryAfterMs()`（解析秒数与 HTTP 日期：接受小数秒、`.5`、`5.` 与前导 `+`；负数、`1e3`、`0x10` 等非法值返回 `undefined`，AI 路径遇到这类值退回普通退避）和 `computeBackoffDelay()`（指数退避，默认等量抖动，可选对称抖动比例），插件经 `zhin.js` 导入。AI Provider 重试、OAuth 刷新冷却、适配器启动重试、地震与网络工具插件的 HTTP 重试、B 站直播 / QQ 扫码 / Telegram 轮询 / 微信 iLink 的等待全部改用它们；`@zhin.js/kernel` 删除不支持中止的 `sleep`，`@zhin.js/ai` 不再导出 `computeBackoffDelay` / `parseRetryAfterMs`，地震、网络工具和微信 iLink 插件不再导出各自的副本。
  - **HTML 转义**：`@zhin.js/plugin-runtime` 新增 `escapeHtml()`（转义 `& < > " '`），AI 输出、Console 页面外壳、`segment.escape`、链接海报和日历回调页改用它；`@zhin.js/pagemanager` 不再导出自己的 `escapeHtml`。`@zhin.js/jsx` 因只依赖 IM 契约保留同一实现，由契约测试锁定一致。
  - **`MarkdownView`**：`@zhin.js/components` 的 `Markdown` 组件改名为 `MarkdownView`（`MarkdownProps` → `MarkdownViewProps`，主题组件名同步），与 `zhin.js/jsx` 输出 Markdown 消息段的 `Markdown` 标签区分，不保留旧名。
  - **会话键**：`@zhin.js/console-protocol` 新增四段会话键 `parseConversationSessionKey()` / `formatConversationSessionKey()` / `isHashedSessionKey()`，网关用量统计（`parseSessionKey` 改名为 `sessionAddressOf`；endpoint 段为空的会话键照常解析，三段键只给出 platform）、实例的聊天记录与收件箱校验、沙盒页面都改用它。功能会话键在 plugin-runtime 与 console-protocol 中各保留一份（两者都是零依赖契约），由契约测试锁定语法、转义与错误文案一致。
  - **聊天角色导出格式**：`@zhin.js/console-protocol` 新增 `CHAT_ROLES_EXPORT_FORMAT`、`CHAT_ROLES_EXPORT_VERSION`、`CHAT_ROLES_BACKUP_DIRECTORY_SEGMENTS`、`chatRolesBackupFileName()` 与 `isConsoleChatRolesExport()`，`zhin chat-roles export|import` 与实例的导出、导入和迁移前备份共用；实例导入现在与 CLI 一样要求四个列表都存在。

- Updated dependencies [64612cf]
- Updated dependencies [63d7fd9]
- Updated dependencies [7f39b10]
- Updated dependencies [49f9042]
- Updated dependencies [a05eb73]
- Updated dependencies [ee51324]
- Updated dependencies [58ce469]
- Updated dependencies [74eb13a]
  - @zhin.js/gateway@1.8.0
  - @zhin.js/pagemanager@1.3.0
  - @zhin.js/scaffold-wizard@1.4.5
  - @zhin.js/plugin-runtime@1.5.0
  - @zhin.js/console-protocol@1.9.0
  - @zhin.js/host-http@1.8.0
  - @zhin.js/runtime@1.7.2

## 1.9.1

### Patch Changes

- 23eb6ef: 前几批审查遗留的低危项（#1250 第 56 批）。

  - **移除工具预执行**（ADR 0067 遗留）：`preExecutable` 工具原先在模型调用前被执行，输出作为「Pre-fetched data」注入提示词，不经工具运行时、不记来源。Plugin Runtime 路径本就不保留这个标记，只有旧的 `ZhinAgent.process` / `processTurn` / `processStream` 能走到，而这条路径没有来源门禁，因此直接删除该机制：回合不再注入预取数据；`@zhin.js/agent/tool` 的 `planToolRun()` 与 `ToolRunPlan` 已弃用、不再起作用（不执行任何工具，总是返回空的预执行结果），下一个 minor 删除；`AgentTool.preExecutable`（`@zhin.js/ai`）、`Tool.preExecutable` 与 `SceneManagementMethodSpec.preExecutable`（`@zhin.js/core`）保留为 `@deprecated`、不再起作用，成员列表 / 场景信息工具不再标记它。`ai.agent.preExecTimeout` 改为已弃用键（启动告警、`zhin config check` 报告、`--fix` 删除），从 `@zhin.js/runtime` 的配置 schema 与默认配置中移除。
  - `TriggerTimeoutError` 合并为一个类：`@zhin.js/agent/runtime` 重新导出 `@zhin.js/agent/turn` 的实现，工具运行时把入站超时正确认作 harness 错误。构造函数以超时毫秒数为主（`new TriggerTimeoutError(60000)`），旧的 `(sessionKey, timeoutMs)` 写法仍可用（已弃用），消息统一为「AI 处理超时（Nms）」。
  - 网络请求被重定向到不允许的地址，或重定向那一跳出现其他网络错误（DNS 解析失败、TLS 证书主机名不符等）时，错误原因改为固定文案，不再带出重定向目标的主机名或解析出的地址（原因只写 debug 日志）；首个 URL 的错误原因不变。
  - `zhin update` 的 pnpm overrides 同步（`@zhin.js/gateway`，`zhin update --dry-run` 的 `@zhin.js/cli` 同步一致）：`pnpm-workspace.yaml` 中值为 YAML 块标量（`>-` / `|`）、带锚点且被别名引用、或本身是别名的 Zhin 条目，一律列为「需要手动修改」并给出文件行号，不再自动剪下（块标量原先会多剪下一条，锚点剪掉后别名悬空）。
  - 协作：有协作的根回合在流式回复的每次中间更新和收尾时都过滤 `[[no_reply]]` 标记（含大小写、反引号变体；生成中结尾可能成为标记的残片先暂缓发出，只暂缓最后一个已删标记之后新增的内容；只剩空白的段在生成中也先暂缓，前导空白加纯标记的回答不再发出空白消息），已发内容不被改写，不会因前缀变化被平台流拒绝；actor 回合结束和根回合结束后迟到的委派读取不再登记，结果邮件立即照常处理，不再空等 120 秒。

- 8e34118: `zhin schedule resume` 被投递目标拒绝（403 `schedule_target_forbidden`）时说明原因（你没有权限向该任务的投递目标发消息，需要哪个账号上的 `endpoint.operate`）并以非零状态退出；`add` / `set-agent` 遇到 `schedule_agent_not_found` 时列出实例返回的可用 Agent（`data.available`）并提示如何改选（zhinjs/zhin#1250 第 61 批）。

  `/assistant/jobs` 的 `schedule_target_forbidden` 对没有指明账号（缺 `scene.platform` / `scene.endpointKey`）的投递目标不再拼出「需要 undefined / undefined 上的 endpoint.operate」，改为与 Console RPC 一致的「投递目标需要指明账号」。

- Updated dependencies [dff78e6]
- Updated dependencies [23eb6ef]
- Updated dependencies [c922f64]
- Updated dependencies [19eeb90]
  - @zhin.js/host-http@1.7.1
  - @zhin.js/runtime@1.7.1
  - @zhin.js/gateway@1.7.0
  - @zhin.js/console-protocol@1.8.0
  - @zhin.js/pagemanager@1.2.4
  - @zhin.js/scaffold-wizard@1.4.4

## 1.9.0

### Minor Changes

- c7f6285: 定时任务可以指定由哪个 Agent 执行（#1250 第 52 批 `schedule-agent-no-creation-path`）。运行时早已支持 `action.agent`，但没有任何入口能设置它，只能停服改数据库 `agent_schedule_jobs.agent`。不指定 Agent 时行为不变（默认 `zhin`）。

  - CLI：`zhin schedule add --agent <名称>`；新增 `zhin schedule set-agent <id> <名称>` 与 `set-agent <id> --clear`（恢复默认）。`zhin schedule list` 每个任务多一行 `Agent:`（未指定时为「zhin（默认）」）。
  - 实例接口：`POST /api/assistant/jobs` 接受可选 `agent`；新增 `POST /api/assistant/jobs/set-agent`（`{ id, agent }`，`agent: null` 清除）。名称必须是已配置的 Agent（`zhin` 与 `ai.agents` 的键），否则 400 `schedule_agent_not_found`，错误里列出可用的 Agent；心跳任务不能指定 Agent。权限沿用 `ops.schedule.write`。`GET /api/assistant/jobs` 新增 `agents`（可用的 Agent 名称）。
  - Console RPC：`cron:add` 接受可选 `agent`（同样校验）；新增 `cron:set-agent`（`ops.schedule.write`，已登记到 `CONSOLE_RPC_PERMISSIONS`）；`schedule:list` 的持久化任务行新增 `agent`，返回值新增 `agents`。`ConsoleScheduleEngine` 新增可选 `listAgents()` / `setJobAgent()`。
  - 对话工具：`schedule_add` 新增可选参数 `agent`，`schedule_list` 的持久化任务带 `agent`。聊天里只能指定当前会话里自己能用的 Agent：与 `@名称` 点名时的可见范围相同（Agent 包的 `platforms` / `scopes` / `permissions` 过滤），外加默认的 `zhin`；看不到的 Agent 与不存在的一样被拒绝。不在运行时回合内调用（如外部工具协议）时只接受默认 Agent。
  - `@zhin.js/agent`：`AgentTurnConfiguration` 新增可选 `availableAgents`（回合内可见的专家 Agent 名称）；`TimerScheduler` 新增 `setJobAgent()`；`AssistantRuntimeHandle.jobs` 新增可选 `agents()` / `setAgent()`；`ScheduleManager` 新增可选 `agents`；`ScheduleAddInput` 新增可选 `agent`。
  - `set-agent`（CLI / `POST /api/assistant/jobs/set-agent` / `cron:set-agent`）与创建时一样检查任务投递目标账号上的 `endpoint.operate`，没有时 403 `schedule_target_forbidden`（RPC：`data.code` 同名、`data.status: 403`）；`cron:add` 的同一拒绝也带上这个 `data`。
  - Profile 例程（`source: profile`）拒绝 `set-agent`（400 `schedule_agent_profile`，错误里说明去 Profile 文件改）：它们每次启动按 Profile 重新声明，原地修改会被静默还原。Profile 的 cron 例程新增可选 `agent` 字段，同步时写入 `action.agent`。心跳任务的拒绝码为 `schedule_agent_heartbeat`；调度器抛出的这两类拒绝在 HTTP 路由返回 400，不再是 500。`TimerScheduler.setJobAgent()` 对这两类抛 `ScheduleJobAgentError`（带 `code`）。
  - Agent 已从 `ai.agents` 删除的任务：`zhin schedule list` 标出「⚠ Agent 不存在」；`schedule:list` 的持久化任务行带 `agentMissing: true`；`schedule_list` 工具带 `agent_missing: true`。
  - 文档：CLI 与 Agent 文档（中英文）补充 `--agent`、`set-agent`、Profile 例程的 `agent`、聊天里的权限规则（可见性只在创建时检查，撤销权限后任务仍由原 Agent 执行）。
  - `TimerScheduler.stop()` 等正在进行的任务写完状态、投递与历史再返回（以前只等队列，关闭存储或删除数据目录时可能还有写入）。

### Patch Changes

- a73fd9c: #1250 第 50 批：`zhin doctor` 列出名称是泛化的 `service` 的模型服务（旧版 `zhin ai account add` 留下的），给出建议名称（驱动名，与已有服务或其他建议重名时加序号，如「Anthropic 2」）和 Console「模型」页的改名入口；`zhin ai account add --name` 的说明写明名称也用于新建的服务。
- e234015: `zhin update` 同步 pnpm overrides 里 Zhin 包的版本锁（`update-overrides-not-synced`）。原来带 `pnpm.overrides` 锁住 Zhin 包的项目执行 `zhin update` 后，要么什么都没升级（override 把版本留在旧值），要么 `zhin update zhin.js@x.y.z` 装上新版 zhin.js、其依赖却被旧锁固定，`zhin doctor` 的「Zhin 包单实例」检查失败。现在更新涉及 Zhin 包（不带包名，或指定了 `zhin.js` / `@zhin.js/*`）时，网关在包管理器运行前去掉能同步的 Zhin 条目（`package.json#pnpm.overrides` 与 `pnpm-workspace.yaml#overrides`，按包名的键和单级 `>` 选择器），运行后按已安装版本写回（保留 `1.2.3` / `^` / `~` 写法与条目顺序）并重新安装一次；非 Zhin 条目与 `link:` 等本地接线不动，无法自动同步的写法打印要手改的文件、行号和键。改动在事务快照里，失败时一起回滚。`zhin update --dry-run` 按「Zhin 包」「其他依赖」分组（Zhin 包在前），并单独列出 overrides 会怎么改。

  只在用 pnpm 安装的项目里同步（npm / yarn / bun 不读 pnpm overrides）。写回后的重装带 `--no-frozen-lockfile`，`CI=true` 时 pnpm 不再以 `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH` 拒绝（npm / yarn / bun 没有这个参数，子进程里去掉 `CI`）。`zhin update @zhin.js/x@版本` 而 override 会把它钉回 zhin.js 依赖的版本时，直接失败并回滚，提示改为升级 zhin.js 或要手改的文件与行；重装后还会核对请求的包实际装上的版本，不符同样失败回滚。`pnpm-workspace.yaml` 按文本原位改写，引号、注释、flow 序列与无关条目的格式保持不变，只有版本号变化。手改提示的行号定位到 `pnpm.overrides` 里的条目。`--dry-run` 对会被同步的 override 按写回后的值显示最终版本，单包升级会冲突时提前说明。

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

- Updated dependencies [e234015]
- Updated dependencies [c7f6285]
- Updated dependencies [2f49a9c]
  - @zhin.js/gateway@1.6.2
  - @zhin.js/host-http@1.7.0
  - @zhin.js/console-protocol@1.7.0
  - @zhin.js/runtime@1.7.0
  - @zhin.js/pagemanager@1.2.3
  - @zhin.js/scaffold-wizard@1.4.3

## 1.8.0

### Minor Changes

- 5cfb5d7: 「旁听」用途和决策「旁听参与判断」合成一项「插话判断」`purposes.ambient`，旧配置自动迁移（ADR 0066 P1，行为变更）。

  - 新的配置形状 `purposes.ambient: { profile, fallbacks, compare, minConfidence, mode, timeoutMs }`：主判断与备用链可以混排语言模型和决策模型（判断器按 Profile 的模型类型分派），`compare` 是只记录的对照模型，`minConfidence`（默认 0.7）是唯一的门槛，`mode: shadow` 是唯一的「只记录不插话」，`timeoutMs` 是决策模型成员的单次超时。字符串写法 `ambient: <profile>` 仍然有效；写入总是整项替换，`null` 清除。没写 `profile` 时继承部署聊天的主项和备用链（此时不能单独写 `fallbacks`）。只允许这 6 个键，Profile 必须存在、属于 Host、不能是图像模型，链内不能重复、不能包含 `profile`，`compare` 不能在链内；错误带路径（如 `purposes.ambient.fallbacks[1]`）。
  - **行为变化**：旧配置在 Host 加载模型配置时自动迁移一次（一个 CAS 事务，同时写迁移记录，`before` 保存迁移前完整的 `purposes`）。原来决策「启用」并单独配置了旁听语言模型的部署，该语言模型成为第一个备用：决策模型超时、网络错误、5xx、回答无效或配额用完时由它接手插话（以前直接不插话）。门槛取原来两道门槛中较大的值，插话不会因此变多。决策「仅评估」迁移为对照模型，主判断与插话行为不变；决策「关闭」的 Profile 不迁移。`zhin.config.yml` 的 `ai.trigger.ambient.minConfidence` / `mode` 在迁移时读入一次，之后不再生效（每个 generation 启动时警告一次）。迁移失败时不写数据库，本次按同一张表在内存里转换后运行，记 `ambient_judge_migration_failed`，下次加载重试。
  - **降级前必须先回退**：新增 `zhin ai purposes revert ambient-judge`（只能经本机网关执行），在 `purposes.ambient` 自迁移后没被修改时恢复迁移前的旧写法；旧版本读不了含 `purposes.ambient` 的模型配置。回退后当前版本仍按旧写法换算运行，不会自动再迁移。
  - `DecisionEngagementJudge` 不再设内部门槛（`DecisionEngagementJudgeOptions` 新增 `timeoutMs` / `mode`，`policy` 废弃），`AmbientEngagement` 只按 `purposes.ambient` 的门槛判一次，语言模型与决策模型都是 `engage && confidence ≥ minConfidence` 才插话。`DecisionPurpose` / `DECISION_TASKS` 去掉 `ambient`（决策用途剩五类）。
  - 废弃期（本 minor 和下一个 minor）：导入 `purposes.decisions.ambient` 时按迁移表合并进 `purposes.ambient`，导入结果带警告（`warnings`，路径 `purposes.decisions.ambient`）；导出只写新形状。自我变更和聊天里的 `config set` 不能再写 `ai.trigger.ambient.minConfidence` / `mode`。
  - 新增 `GET {base}/agent/inference/ambient-judge`（生效的插话判断与迁移记录，Host 管理员）、`POST …/ambient-judge/migration/noticed`、`POST …/cli/purposes/revert-ambient-judge`（本机 CLI）。
  - `@zhin.js/runtime`：配置 schema 中两键的描述改为「已废弃」。

- 8c0d262: 插话判断（ADR 0066）审查修复：yml 的「只观察」和门槛在所有路径上都不丢，回退能完整还原。

  **BREAKING（已批准的 minor）与迁移路径**

  - `EngagementJudgment.source` 由字符串改为对象 `{ kind, profile, model, fallbackFrom? }`：读显示文字改用 `sourceLabel`，判断模型类型改用 `source.kind`，按模型分组改用 `source.profile` / `source.model`。无法在不破坏类型的前提下同时保留字符串；`ref`（与 `source` 同一对象）和字符串 `fallbackFrom` 保留到废弃期结束。`EngagementJudgeCall` / `EngagementJudgeFailure` 的字符串 `source` 不变。
  - `DecisionPurpose`、`InferencePurpose` 的 `decision:ambient`、`DecisionTask` / `DECISION_TASKS` 去掉 `ambient`：改用 `PurposePolicy.ambient`（插话判断）。存储里的旧 `decisions.ambient` 仍会读取并自动迁移。
  - 联合类型新增成员：`PurposeIgnoredReason`（`ambient-not-configured` / `no-conversations` / `mode-off`）、`ProviderErrorKind` 与 `ModelFallbackReason`（`invalid_response`）。对这些类型做穷举（`switch`、`Record<…>`）的代码需要补上分支。

  **行为变更**

  - 判断结果没有 `gate`（自定义判断器）时，`AmbientEngagement` 回退读已废弃的 `ai.trigger.ambient.minConfidence` / `mode`，不会比以前多插话；直接构造 `DecisionEngagementJudge({ policy: { minConfidence } })` 时仍在判断器内按它把关（判断器链不设，门槛只判一次）。
  - 迁移完成后再写 `ai.trigger.ambient.mode` / `minConfidence`（旧版 Console、手工编辑、导入的配置）会在下次加载时转到 `purposes.ambient`，记 info 日志 `ambient_trigger_write_converted`，不再静默失效。
  - 空库首次启动从 `ai.plan.yml` seed 的 `purposes.ambient`，以及旧键仍生效时（未迁移、迁移失败、已回退）写入的 `purposes.ambient`，都会补上 yml 里仍生效的 `mode` / `minConfidence`；管理视图、`purposeEffects`、导出和插话状态按实际生效的值显示。
  - 废弃期内的旧写法：`purposes.decisions.ambient` 的 `off` / `null` 撤销决策模型与原「仅评估」的对照模型，恢复原来的旁听语言模型；字符串写法 `purposes.ambient: <profile>` 只替换语言模型，保留 `mode`、`compare`、`minConfidence`。
  - `zhin doctor`：只有运行中实例的迁移记录为 `migrated`、键已被迁移读入且值未再改动时，才提示 `ai.trigger.ambient.minConfidence` / `mode` 不再生效并允许 `--fix` 删除；实例未运行、未迁移、迁移失败或已回退时只给警告，拒绝 `--fix`。启动日志 `ambient_trigger_keys_retired` 只在已迁移时出现。
  - `zhin ai purposes revert ambient-judge`：先经配置写锁把迁移读入、之后被删掉的 yml 旧键写回，写不回则不回退并给出手工步骤，回退被拒时撤销写回；旧形状已不成立时拒绝并给出路径。
  - 迁移记录的 `noticedAt` 用 CAS 写入，与回退并发时回退优先。`FallbackEngagementJudge`（已废弃）恢复原有退避：成功清除退避，取消不记退避。插话状态的判断器链读请求所在 generation 的模型配置。判断器链和对照模型使用合并了 generation 停止信号的 `signal`。
  - `@zhin.js/service-typesafe`：失败请求只保留 `Retry-After` 响应头。`@zhin.js/scaffold-wizard`：决策用途检查改为五个，`purposes.decisions.ambient` 提示已废弃。
  - 复审修复：yml 里写回迁移时读入的原值（或已处理过的值）不再被当成新写入，`purposes.ambient` 不变、回退仍可成功；回退命令执行期间在迁移记录上标记 `revertPending`（CAS 写入，10 分钟后失效），期间暂停转换，结束时无论成败都清除。迁移前 seed 过的 `purposes.ambient` 回退时按 D5 表反向换成旧字段，门槛和模式写入 yml；旧版本表达不了的部分逐条列出，此时 CLI 不再提示「可以降级」并以非零状态退出。`zhin doctor` 比较 yml 值时两边都按运行时规则规范化，并按 `triggerSeen` 判断是否已处理。新增路由 `POST {base}/agent/inference/cli/purposes/revert-ambient-judge/pending`（本机 CLI）。
  - 第三次复审修复：旧 Console 先关「只观察」再打开时，写回的原值按新写入转换，最终仍是 shadow（只有存储的插话判断该键仍是迁移写下的值时，原值才不算新写入；`zhin doctor` 同样判断）。回退顺序改为：取得 `revertPending` 标记 → 干跑（`dryRun`，返回 yml 应有的值和旧版本表达不了的项）→ 写 yml（与现有值不同时以当前实际运行的值为准覆盖，并列出覆盖项；写不了就不回退）→ 提交回退（被拒时撤销 yml 写入）→ 清除标记；取不到标记时中止。回退相关路由写审计。
  - 第四次复审修复：回退时如果配置文件里有实例还没转换的旧键写入，拒绝回退（`pending-trigger-writes`，列出键），提示先重新加载实例，避免用迁移原值覆盖新写入；CLI 写入前再按同一规则检查一次文件。已从 yml 转换的门槛 / 模式不阻止回退，回退后按当前值运行。回退请求没有回应时先重读迁移状态再决定保留还是撤销 yml，读不到时不动 yml 并给出手工步骤；提交返回的 yml 与干跑不一致时撤销；撤销失败时列出原值和恢复步骤。回退进行中 `zhin doctor --fix` 不删旧键。
  - 第五次复审修复：回退已提交但返回的 yml 与干跑不一致时，按最终结果更新配置文件并报告已回退（写不进去时列出手工修改的值）；提交无回应时两次查询都仍是已迁移才撤销 yml；因配置文件里缺少已生效的门槛 / 模式而拒绝回退时，提示把哪一项改回什么值后就可以回退。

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

- c86e2f6: Console 只显示真正生效的插话判断，`zhin doctor` 检查插话判断迁移与废弃配置项（ADR 0066 P3）。

  - 管理视图（`GET {base}/agent/inference`）的 `purposeEffects` 新增 `ambient`：实际使用的判断器链（成员与模型类型，跟随聊天时标 `inheritedFrom: 'chat'`）、对照模型，以及插话根本不运行时的忽略原因 `ambient-not-configured`（配置里没有 `ai.trigger.ambient`）/ `no-conversations`（没有任何群开启、也没有功能开关打开）；新增 `decisions.<task>`，关闭的决策用途标 `mode-off`。`PurposeIgnoredReason` 新增这三个值（新增类型 `AgentPurposeIgnoredReason`、`AmbientDeploymentView`，导出 `ambientPurposeEffects()`）。
  - Console 群聊插话状态的 `judges` 改为实际判断器链（决策模型判断时不再显示从未被调用的语言模型），新增结构化的 `judgeChain`（成员、类型、角色、是否在跳过期）和 `minConfidence`；`mode` 读 `purposes.ambient.mode`。`HostInference.ambientModels()` 返回 `AmbientJudgeStatusView`，新增导出 `ambientJudgeStatusView()`。
  - `zhin doctor`：迁移结果只提示一次（`--verbose` 可再看），迁移失败报错并给出要修正的位置，`ai.trigger.ambient.minConfidence` / `mode` 给出警告并可用 `--fix` 删除（其他键和注释保留），`purposes.ambient.minConfidence < 0.5` 时提示它对决策模型不起作用。
  - 文档：`docs/ai/index.md` 的「群聊旁听」改为「插话」，「判断模型」改写为「插话判断」（含切换表和置信度说明）；结构化决策改为五个用途；`provider-upgrade` 补废弃键；新增迁移说明 `docs/migrations/ambient-judge.md`（含英文版）。

- c2cc4ba: `zhin runtime` 子命令写明计划与作用范围，`zhin search` / `zhin info` 不再推荐无关包与弃用命令（#1250 第 36 批）。

  - `runtime-publish-silent-noop`：`zhin runtime publish`（dry-run）与 `zhin runtime build` 先打印计划：会处理哪些包、版本、目标 dist-tag（`--execute` 时还有临时 dist-tag），以及跳过了哪些 workspace 包和原因（`private: true` / 没有 `build` 脚本）。计划为空时明确说明（「没有可发布的包：N 个 workspace 包都是 private」）。新增 `--json`：只输出计划（含 `empty`、`packages`、`skipped`），不运行任何 pnpm 命令，不能与 `--execute` / `--resume` 同用。退出码：dry-run（含 `--json`）计划为空时为 0，这是正确的检查结果；`--execute` / `--resume` 计划为空时为 1（要求发布却没有任何包发出），且不再写入空的发布日志。
  - `runtime-subcommands-undocumented`：`inspect`、`migrate`、`build`、`publish` 补充描述并写明作用范围（整个 workspace；单个插件用 `zhin build` / `zhin pub`），`--execute` / `--resume` 的帮助写清会发哪些包、需要 npm 登录、发布日志位置与恢复方式；`zhin build` / `zhin pub` 的帮助反过来指向 `zhin runtime build` / `publish`。
  - `runtime-inspect-raw-json-only`：`zhin runtime inspect` 默认输出实例表（实例、包、来源、启用状态、features 数），`disable_plugins` 中的实例也列出并标「已停用」；`--json` 输出原来的完整结构，并增加 `disabled` 列表。
  - `verification-plan-empty-unexplained`：`zhin packages verification-plan` 默认输出可读文本：离线时说明 generation 为空、不列检查是因为没有连接运行中的实例（加 `--live`）；在线且没有检查时说明插件没有声明业务检查（在 `definePlugin` 的 `setup` 中返回 `verification`），并非查询失败；有检查时列出作用范围、副作用和对应的 `zhin packages verify` 命令。`--json` 输出原始结构。
  - `cli-search-generic-plugin-keyword`：生态关键词去掉通用的 `plugin`（新增 `zhin-package`），`@maptiler/weather` 这类无关包不再出现在 `zhin search` 结果里；带关键词搜索时额外查询 `@zhin.js` scope，官方包仍按包名识别。`--official` 只保留 `@zhin.js/*`。
  - `cli-search-author-unknown`：`packageAuthorName`（`@zhin.js/plugin-runtime`）与 CLI 的 `packagePersonName` 同时识别 `username`，npm 搜索结果的作者不再显示「未知」。
  - `cli-search-suggests-deprecated-commands`：`zhin search` / `zhin info` 的安装与详情提示改为 `zhin install <包>` / `zhin info <包>`；`zhin plugin install` 的纠错提示与 `search` / `info` 的命令描述不再提及弃用的 `zhin packages install|info|search`。
  - `chat-roles-export-summary-omits-identities`：`zhin chat-roles export` 的成功行与导入口径一致，报告人、聊天身份、角色授予和 Console 链接四类数量。
  - `cli-info-local-workspace-plugin`：`zhin info` 先查本项目 workspace 包（含项目根包）与已安装的包，本地读取 `package.json`、约定目录与 `schema.json`，以与 npm 包相同的格式显示命令、Agent 工具和配置项，并标明来源；都没有时再查 npm。npm 查询失败不再打印原始的 `Command failed: npm view …`：区分「npm 上没有这个包」与「无法查询 npm registry」，退出码 1，提示改为 `zhin search`。

- 000bec6: `zhin packages status` 读取运行中实例的当前 generation，不再一律报「待重启」；trace 的 `tool_result` 记模型实际拿到的大小（#1250 第 39 批）。

  - `plugin-status-always-pending-restart`：CLI 不带 `--live` 时只检查本地文件，没有运行中实例的 snapshot，`published` 永远是 `false`、`restartRequired` 永远是 `true`，于是整套服务刚重启完所有插件也显示 `pending-restart`。现在 `zhin packages status` / `verification-plan` / `apply` / `verify` 省略 `--live` 时经本项目网关的本地套接字转给受监管的实例（与 Console 相同的 `plugin:*` RPC），由持有当前 snapshot 的实例计算状态与 generation；`apply` / `verify` 的 `--live` 因此变为可选，没有连上实例时直接拒绝且不执行任何操作。
  - 拿不到 snapshot 时（网关未运行、实例没有应答、实例尚未上报 generation），声明且启用的插件 `status` 为新的 `unknown`，`restartRequired: false`，并在新增的可选字段 `statusReason`（`PluginManagementState`，`@zhin.js/host-http`）说明原因（「没有连上运行中的实例……」「实例尚未上报 generation……」，CLI 离线时再附上网关未运行等具体原因），不再说 `pending-restart`。`install` / `declare` / 启用停用与 `apply` 判断「这次改动是否需要重启」时，对 `unknown` 仍按需要启动处理，行为不变。
  - `verification-plan-empty-unexplained`（同一原因）：经网关读取时计划来自运行中的实例，输出标明「经本项目网关读取运行中的实例」，给出的 `zhin packages verify` 命令不再需要 `--live`；离线时额外说明没有连上实例的原因。
  - `trace-tool-result-size-pre-strip`：trace 中工具调用的 `result_size` 与时间线 `tool_result` 改为模型实际收到的字符数（拆出媒体、省略内嵌二进制、追加提示之后），与工具原始输出大小不同时另记 `raw_result_size`（时间线写成 `… 240 chars (raw 11559 chars)`，`formatTurnTrace` 写成「240 字符（工具原始输出 11559 字符）」）。

- a8377d4: 已连接却没有任何 Agent 绑定的 MCP 服务器会被明确提示（zhinjs/zhin#1250 第 41 批 `mcp-connected-but-unbound`）：

  - 原因：每一轮的 MCP 工具只取当前 Agent 在 `ai.agents.<name>.mcpServers` 里点名的服务器，`ai.mcpServers` 只负责连接。项目配了 `ai.mcpServers` 的 GitHub MCP、`zhin status` 显示「已连接，49 个工具」，但 `ai.agents.zhin: {}` 没写 `mcpServers`，Agent 一个 GitHub 工具都拿不到，只能默默改走网页搜索；文档和配置说明却写成「连接成功后进入工具池」。
  - 文档与配置说明：中英文 `ai/index`、`configuration/index`、`ai/agent` 写清「`ai.mcpServers` 只负责连接，在 `ai.agents.<name>.mcpServers` 里绑定才能用」，并给出连接 + 绑定的完整示例；`ai.mcpServers` 与 `ai.agents.<key>.mcpServers` 的配置说明（Host 配置 Schema 与 `AgentStartupConfig` / `AgentBindingConfig` 注释）同步改写，`docs/configuration/generated.md` 由 `pnpm docs:config` 重新生成。
  - `GET /introspection/mcp` 的每一行新增 `boundAgents`（`ConsoleMcpServerRow.boundAgents`，绑定该服务器的 Agent；运行中的 Agent 优先，没有时读配置文件；绑定项写成服务器名或 `{ name, … }` 对象都算绑定，ADR 0065 的对象写法落地后不会误报未绑定）。
  - Console「需要你处理」新增 `mcp.unbound`（已登记到 `CONSOLE_ATTENTION_KINDS` 与 `CONSOLE_ATTENTION_KIND_PERMISSIONS`，权限 `status.view`）：已连接但没有任何 Agent 绑定的服务器列为「MCP 服务 github 已连接但没有 Agent 能用」，说明在 `ai.agents.<name>.mcpServers` 里绑定（例如 `ai.agents.zhin.mcpServers: [github]`）；实例运行时 `zhin doctor` 经同一个列表列出它。
  - `zhin status` 的 MCP 行对这种服务器标 `!` 并注明「已连接但没有 Agent 能用，在 ai.agents.<name>.mcpServers 里绑定」，已绑定的服务器列出绑定它的 Agent。
  - Agent 就绪日志的 `mcp:` 段只列这个 Agent 真正绑定的服务器，没绑定的另起一段写成 `未绑定: github(待连接)`（如 `ready | zhin | mcp: - | 未绑定: github(待连接) | …`），不再像是已经绑给了它；调试日志相应写成 `mcp configured:`。
  - MCP 工具本身的权限过滤不变。

- Updated dependencies [3cf5a4f]
- Updated dependencies [49a1136]
- Updated dependencies [5cfb5d7]
- Updated dependencies [8c0d262]
- Updated dependencies [c2cc4ba]
- Updated dependencies [000bec6]
- Updated dependencies [a8377d4]
- Updated dependencies [4760a96]
  - @zhin.js/pagemanager@1.2.2
  - @zhin.js/runtime@1.6.1
  - @zhin.js/gateway@1.6.1
  - @zhin.js/scaffold-wizard@1.4.2
  - @zhin.js/plugin-runtime@1.4.1
  - @zhin.js/host-http@1.6.1
  - @zhin.js/console-protocol@1.6.1

## 1.7.1

### Patch Changes

- 56e0b57: `zhin pub` 不再强制传 `--access public`：未指定 `--access` 时沿用包的 `publishConfig.access`（包没有声明时仍为 `public`），写了 `"publishConfig": { "access": "restricted" }` 的 scoped 私有包不会被意外公开发布。发布确认会显示访问级别，非法取值直接拒绝。文档：插件完整交付新增「私有插件包」一节。

## 1.7.0

### Minor Changes

- c9187c2: `zhin plugin check` 新增页面 UI 检查（ADR 0063 决策 4 与 D20 第 1–6 条），检查插件的 `pages/**`：原生 `<select>`、自定义页头（`<h1>`，或从 `@zhin.js/client/ui` 引入 `PageHeader` / `PluginPage`）、固定内容宽度、原始样式数值、尺度外的 Tailwind 类名（任意值、尺度外的间距键、默认 `shadow-*`）和原生基础控件（`<button>`、`<input>`、`<textarea>`、`<table>`、`<dialog>`）。每条都说明含义并给出 `@zhin.js/console-ui` 组件或令牌的替换建议；它们只是提示，不计入错误和警告，`--strict` 与 `zhin pub` 不受影响。确需保留的写法用行内注释 `zhin-ui-ignore <检查项>: <理由>` 豁免；`--json` 的结果新增 `ui` 与 `hintCount`。
- d216b84: CLI 与聊天身份（zhinjs/zhin#1250 第 22 批）：

  - `ai.personalPrincipals`（ADR 0060 P3）：首次导入时因键不是 `user:<id>` 而跳过（`not-a-user`）的条目不再算作已迁移。在首次导入后 30 天内改正键，`adapterId` 与 `subjectId` 相同的条目在下次启动按首次导入处理，不进入「等待 Console 确认」；每个身份只能改正一次，首次导入之后被确认、忽略或导入过的身份不再适用，改键时新加的身份、首次导入之后才出现的无效键仍需确认，持有授予的人仍不会被自动链接，改正导入写审计并重新显示在「需要你处理」里。首次导入之后新增、适配器当时未加载的条目，加载后也改为等待确认（此前会被自动链接；1.4.0 记录里晚于首次导入的这类条目同样）。1.4.0 写下的记录里已在等待确认或已被忽略的条目保持原状。
  - 键无效时，实例警告说明改正后会怎样；网关在实例启动后把建议的键写进网关自己的日志（前台运行时的终端、后台运行时的 `.zhin/logs/gateway.log`；不写进 Console 可读的实例日志，实例日志只提示运行 `zhin console user list`）：键正好是某个用户名时给出该用户的 `user:<id>`，只有一个所有者时给出「当前唯一的所有者是 …，可改为 `user:<id>`」。不接受用户名作键：用户删除后同名可被别人重新注册。`@zhin.js/gateway/iam` 新增 `personalPrincipalKeyHints()`、`personalPrincipalKeysOf()`。
  - `zhin console user list` 显示用户 id，新增 `--json`（`{ users: [{ id, username, displayName, disabled, roles }] }`）；状态改为「启用 / 已禁用」并加表头。
  - 导入日志带账号：同一 openid 挂在同一适配器的两个账号上时写成 `qq:<openid>（账号 <endpoint id>）`。
  - `zhin agent info` 按来源统计：项目根目录的约定目录（`tools/`、`skills/`、`agents/*/tools` …）、本地插件（`plugins/`）与已安装的插件（`node_modules` 中带 `package.json#zhin` 清单的包，不再计入没有清单的包），报告新增 `source` 与 `bySource`；帮助为中英双语，输出按项目 `locale`（新增 `--locale`）显示中文或英文。`@zhin.js/agent` 的 `formatAgentSurfaceInfoReport()` 新增可选参数 `locale`，新增导出类型 `AgentSurfaceSource`、`AgentSurfaceCounts`。
  - CLI 日期时间统一为本地时区的 `2026-11-15 00:15:56`（24 小时制），中英文相同：`zhin trace -l` / `--sessions` / 回合详情、`zhin schedule list`（下次运行与 `at`）、`zhin watch`（`at` 此前显示的是 UTC 时间）、`zhin doctor` 的「上次运行」、`zhin search` / `info` 的日期，以及 `zhin usage report` 的日期。`@zhin.js/plugin-runtime` 新增 `formatDateTime()` 与 `FormatDateTimeOptions`。
  - `zhin trace -l` 的会话列显示与 `zhin usage report` 相同的可读名称加短键（如 `sandbox · 私聊 Developer（personal-session:ab12cd34）`）；`--json` 保留完整 `session_key` 并加上 `session_display_name`。`@zhin.js/agent/trace` 的 `formatTurnTraceList()` 新增可选参数 `{ sessionLabel }`（类型 `FormatTurnTraceListOptions`）；`@zhin.js/gateway/usage` 新增 `shortSessionKey()`、`sessionLabelOf()`。

- cbe2c3f: CLI 与插件作者流程（zhinjs/zhin#1250 第 32 批）：

  - `zhin packages status <插件>` 不再把框架字段 `commandNamespace`、`disabledCommands`（以及 `overrides`）报成「不支持的字段」（`missing-config`）：网关校验插件配置时和 Runtime 使用同一份带框架字段的 schema，`additionalProperties: false` 的插件也能写这些字段；Console 保存、安装 / 启用前的配置检查同样生效。`@zhin.js/runtime` 新增 `withFrameworkPluginConfigFields()`。
  - `zhin preview`：组件的渲染上下文有了 `use()` / `has()`（此前报 `context.use is not a function`）。组件可以用新的可选字段 `previewServices: [{ token, value }]` 为插件服务提供预览替身；没有替身的 token 会报「预览环境没有提供 <token>，可在组件的 previewServices 里给一个替身」。实例运行时始终使用真实服务。`@zhin.js/component` 新增类型 `ComponentPreviewService`。
  - 新增 `zhin ai account list [--json]`：列出 Host 模型账号的 id、名称、服务、引用的环境变量名（不含值）与状态。模型服务管理接口的每个错误码都有中文说明；Host 管理员传入不存在的账号 id 时返回 `account-not-found`，把服务 id 当账号 id 传入时返回 `account-id-is-service`（HTTP 404，此前为笼统的 403 `forbidden`）。
  - `zhin watch` 按进程分别显示内存：instance（`/system/status` 的同一次采样）与 gateway（经本机网关套接字读取 `gateway.instance.status`，与 Console 首页「进程与资源」同源），每个数字都标明所属进程；同一次采样中 rss 小于 heapUsed 时给出说明（部分堆内存被系统压缩或换出）。
  - `zhin schedule list`：多行内容逐行缩进，超过 2 行截断并提示用新增的 `--json` 查看完整内容。日期时间在 `LANG=en_US` 等任何系统区域下都是 `YYYY-MM-DD HH:mm:ss`（第 22 批的 `formatDateTime()`，本批补了在美国区域与其他时区下运行的测试）。
  - `zhin new --help` 说明非交互环境（CI、脚本、无 TTY）必须给出 `--type`；普通插件模板的示例子命令改为 `commands/<name>/echo/[text]`（`<name> echo <文本>`），不再是平级的 `commands/<name>-echo/[text]`。

### Patch Changes

- f370ec5: 认领码（ADR 0060 §3.3，zhinjs/zhin#1250 第 23 批）：

  - 在私聊中直接发送「认领 <码>」/「claim <码>」即可认领，不再需要适配器的命令前缀（带前缀的 `#认领 <码>` 仍然有效）。此前配了 `commandPrefix` 的账号上，按提示发送的消息没有匹配到命令，被当作普通聊天交给了 AI。
  - 认领开启期间（尚无全局 owner），含有当前认领码的消息（不论写法）在入站最早处由认领处理器接手：不交给 AI，不写入会话历史、trace、日志与诊断（日志与消息事件里只显示 `认领 ***`）；群聊里的码立即作废；被丢弃的带码消息（其他机器人贴出、会话未就绪）也作废码；含码的原生 `platform.receive` 事件不派发给原生 Handler。只有整条文本恰好代表一个码时才授予（`认领 <码>`、`认领:码`、`認領 码`、全角、码被空格或 `-` 拆开、末尾标点都算）；含码但还带了别的文字（`认领 码 谢谢`、码藏在长单词里）只作废码并提示，不授予，这样一条消息只比较一个候选，错误次数限制仍然有效。私聊里「认领 <一个词>」但码不对时回复错误并计次。不含当前码的消息（如群聊「claim it」）照常进 AI；已有 owner 后完全不拦截。
  - 会话记录（`conversation_events`、Agent 会话消息）与 trace 的写入端加了兜底：只把当前开启的认领码写成 `***`，没有开启的认领时不做替换。
  - `zhin status`、启动日志、「需要你处理」与自助提示的用法改为「在私聊中直接发送」。
  - 新增公开导出：`@zhin.js/kernel` 的 `matchChatOwnerClaimText()` / `containsChatOwnerClaimCode()` / `registerChatOwnerClaimCode()` / `redactChatOwnerClaimText()`；`@zhin.js/core/runtime` 的 `InboundSecretGuard`（`match` / `inspectNative`）/ `InboundSecretMatch`（`handle` / `discard`）与 `ImRuntimeOptions.inboundSecret`。

- 81d5fda: 技能与知识库的可发现性（#1250 第 27 批）：

  - `skill-catalog-drops-triggers`：系统提示的 `## Available skills` 目录不再每条只留描述第一句的前 40 个字符。每条保留第一句、`Use when …` 句、`Triggers:` 触发词和 SKILL.md frontmatter 的 `keywords`（格式 `- name: 说明 | Use when … | Triggers: …`；单个触发词 / 关键词超过 32 字符丢弃）；截断改为整个目录共用约 4000 字符预算（单条最多 320 字符），超出时先截说明，再截 `Use when`，触发词最后截。toolSearch 编排层的技能目录（`skillsSummaryXML` / 技能注册表）用同一格式和预算，XML 里可选的 `<keywords>` 也会列出。脚手架的 `github` 技能此前在目录里只剩 `Prepare GitHub issues, pull requests,…`，「帮我写一个 PR 描述」现在能在目录里对上 `PR 描述`。
  - 公开技能的 `keywords` 命中当前消息时，在本条消息的运行时尾部加一句「建议加载技能 X」（`## Suggested skill`），只是提示，不自动激活：按关键词自动激活仍只用于 Agent 私有技能，因为公开技能是第三方说明，激活会注入正文并解锁它的工具。缓存前缀不变。为防关键词堆砌，只看每个技能前 12 个关键词、按命中的最长一个计分，忽略单字、不足 3 个字符的英文词、常见寒暄与虚词。新增 `suggestPublicSkillsForIntent()`，`buildCapabilityContext()` 新增可选参数 `intent`。
  - `knowledge-search-not-advertised`：配置了 `ai.knowledge.baseDir`、且本回合的 `knowledge_search` 对所有发送者都可用（没有权限或机器人角色限制）时，系统提示附一段知识库索引（`## Knowledge base`：文件名与一、二级标题，约 1500 字符以内，先舍二级标题再舍文件），并写明关于本机器人、本项目的问题先查知识库。索引排在稳定段末尾、scene 之前（知识库变化只让它之后的缓存失效），段上限 2000 字符；只放标题和路径，去掉 Markdown 与尖括号、逐项截断，放在 `<knowledge_index>` 里标注为数据；与检索共用缓存，目录文件变化时失效。上下文预算新增 `knowledge_index` 段（`zhin trace` 显示为「知识库索引」，网关用量统计计入固定段）。`KnowledgeIndex` 新增可选 `outline()`。
  - `knowledge_search` 的工具描述与 `query` 参数说明改写；不带空格的中文问题按字的二元组部分匹配，计分前去掉「怎么、可以、这个、一下、知道、我想……」等虚词，不会靠虚词命中无关文档。标题抽取按 CommonMark 处理围栏（闭合围栏后面只能有空白）。
  - 知识库目录视为 owner 可信内容：与 `skills/` 一样列入受保护目录，Agent 的文件写入工具写到这里每次都要真人批准。
  - 脚手架模板（`create-zhin-app`）：技能的中文触发词同时写进 `keywords`，`skill-creator` 说明了目录保留哪些部分。

- a7f3a7c: MCP 状态口径与安装预览（zhinjs/zhin#1250 第 28 批）：

  - `mcp-status-not-loaded-contradicts-agent`（根因）：Plugin Runtime 下 `ai.mcpServers` 的服务作为本代（generation）的 MCP 特性运行，在代激活时连接；Agent 的内省却只读自己的 `resourceHub.mcps` 注册表，而这些服务从不进入该表，于是 Console「运行时能力 → MCP 服务」、`zhin status` 都把已连接的 github 显示成「未加载」（`not_loaded`），「需要你处理」也报「未连接」。现在由 `HostMcpStatusBoard` 记录每个配置服务客户端的实际连接结果（跨代保留：被沿用的代仍算已连接，候选代连接失败不影响旧代），内省按它报告：已连接（含工具数）/ 连接失败（附分类原因）/ 尚未连接（`idle`，显示为「待连接」：配置的服务在代激活时就连接，这是激活前的短暂状态）。发布新的一代时清掉已从配置删除的服务的失败记录，删掉再加回来不会显示旧原因。
  - 「需要你处理」只列连接失败的 MCP 服务并附失败原因，标题改为「MCP 服务 … 连接失败」；尚未连接、未加载的服务只在 MCP 页显示。`zhin status` 中 `idle` 显示为「待连接」。
  - 启动日志 `ready | … | mcp:` 改为与状态一致的写法（如 `github(待连接)`；日志写出时客户端尚未连接），连接结果另记 `mcp_connected`（工具数）/ `mcp_connect_failed`（分类与原因）。
  - 新增 MCP 连接测试：`POST {base}/introspection/mcp/test`（body `{ name }`，权限 `agent.configure`，已登记到 `CONSOLE_HTTP_PERMISSIONS`）用一次性客户端连接、列工具后断开，不改变 Agent 自己的连接与行状态；未配置的名字返回 404，同一服务测试进行中返回 409，Agent 未运行返回 503；全局最多同时 2 个测试，同一服务每次测试后冷却 5 秒，超出返回 429 并带 `Retry-After`；每次测试写入 Console 审计日志（`mcp.test`：操作者、服务名、结果与失败分类，不含失败消息）。注意：对 `stdio` 服务，测试会在 Agent 已有进程之外再启动一个同名命令，独占资源（锁文件、固定端口）的服务测试时可能冲突。新增导出：`@zhin.js/console-protocol` 的 `CONSOLE_MCP_TEST_PATH` / `ConsoleMcpConnectTestResult`；`@zhin.js/host-http` 的 `ConsoleAgentIntrospection.testMcp()`（Agent 不可用时返回 `'agent-unavailable'`）与 `ConsoleRestPagesOptions.mcpTestMaxConcurrent` / `mcpTestCooldownMs`；`@zhin.js/agent/runtime` 的 `HostMcpStatusBoard`（`probe()`）及相关类型，`AgentHostIntrospectionPort.testMcpServer()`。
  - `install-dry-run-dumps-whole-config`：`zhin install … --dry-run` 的配置预览改为 unified diff，只含改动的行和上下 3 行，由真正写入时（逐键补丁、保留注释与顺序）会产生的文本计算，不再重新序列化打印整份配置（此前注释几乎全部丢失，看起来像安装会抹掉注释）。
  - 安装插件时跟随项目的精确版本写法：项目 `dependencies` / `devDependencies` / `optionalDependencies` 里的 `zhin.js` / `@zhin.js/*` 注册表依赖全部是不带 `^` / `~` 等范围的精确版本（`=1.5.0` 也算精确）（`workspace:`、`link:`、`file:`、`catalog:`、`npm:` 别名、git / 路径来源与 `latest` 这类标签不参与判断；至少要有一条注册表依赖）时，`pnpm add` 加 `--save-exact`（npm `--save-exact`，yarn / bun `--exact`）。只对 npm 注册表包生效，请求本身写了范围（如 `foo@^1.2.0`）时按原样安装、不加；`--dry-run` 显示的命令同样带上。`@zhin.js/gateway/plugin-management` 新增 `projectPinsExactZhinVersions()`、`isRegistryPackageRequest()`、`installSavesExact()`。
  - 预览的 diff 也显示行尾差异：文件末尾无换行输出 `\ No newline at end of file`；只有行尾不同的单行标出 ` (CRLF)` / ` (LF)`；整个文件换了行尾时在文件头后用一行 `# line endings: CRLF -> LF` 说明。

- fd06037: 定时任务可靠性（zhinjs/zhin#1250 第 33 批；工作日 9:00 天气早报没发出来）：

  - `schedule-empty-plan-no-tools`：执行计划里 `tools` / `skills` 都为空时（`schedule_add` 只带了 `execution_plan.prompt` 或 `refined_prompt`），到点不再拿到空工具列表，而是和没有计划的任务一样按提示词自动挑选工具；trace 的 `capability_resolution` 记 `resolvedBy: affinity` 并带 `warnings: ["empty_execution_plan"]`，一个工具都没选到时带 `no_tools` 并写一条 warn 日志。`schedule_add` 仍接受空计划（不破坏已有任务和调用方），但在结果里提示先用 `schedule_preview` 预演。
  - `schedule-tools-blocked-unattended`（所有者已批准纳入本批）：`execApprovalMode: auto` 时，无人值守回合（定时任务）的审批请求交给已有的自动审核 Agent，只有批准才执行；审核拒绝、要求转问人、超时或出错一律拒绝（fail closed），不会去问任何人，结果写进 trace（`unattended_review`）。`ask` / `bypass` 下行为不变，仍直接拒绝；`requiresApproval: 'human'`、危险工具硬闸和「读取外部内容后的高危动作」确认在无人值守时仍一律拒绝。插件工具声明 `readOnly: true` 后，在默认 `on-risk` 下不再要求审批；只读只放宽这一项，不绕过角色 / 信任过滤、ExecPolicy、FilePolicy、网络白名单和硬闸；显式写的 `requiresApproval: always | once | human` 优先；写文件、执行命令、发消息、写记忆、改配置的内置工具（含插件里同名的工具）、带 `shell` / `outbound` / `config` / `schedule` 类别或 `risk: 'dangerous'` 的工具声明只读也不生效。`schedule_preview` 的结果新增 `unattended_approval`，列出到点会被拒的工具和要交给自动审核的工具。
  - `schedule-failed-run-marked-ok`：一次运行用了兜底文案、没有任何工具结果且回复为空、或有工具被拒时，任务状态记为 `degraded`（未完成），`last_error` 写明原因、相关工具和 `zhin trace <回合 id>`；不重试（回复已送达）。开启 `notifyOnFailure` 时发「[任务未完成]」提醒；送达的回复本身就是兜底说明时不重复提醒。`zhin watch` 显示 `last:degraded` 和原因，`zhin schedule list` 新增「上次」一行。
  - `empty-reply-fallback-misleading`：模型没有给出回复时，兜底文案按实际原因区分：没有可用工具 / 哪个工具被拒（不再把给模型的拒绝原文发给用户）/ 模型空回复。定时任务的兜底文案带任务名、任务 id 和 `zhin trace <回合 id>`，不再建议 `/reset`；普通对话的空回复文案不变。
  - `unexecuted-tool-notice-name-mangled`：给模型的「未执行」工具结果里，工具名改用行内代码（`` `api60s__skill__60s-life__weather` ``），模型照抄时 Markdown 不会再吃掉 `__`。

- 2ab7fb9: 协作 id 跨重启唯一，并修复 `zhin trace --engagements` 读错数据库（#1250 第 35 批）。

  - `engagement-id-reused-across-restarts`：Engagement、信件与预算授权 id 原先是每次启动从头计数的 `m1`、`m2`……（授权 `g1`……），重启后重复，一个 `engagement_events` id 下混进几次重启里互不相干的协作（Workroom `?engagementId=m17`、`zhin trace --engagements` 都会混在一起）。现在 id 形如 `m-<运行 id>-<序号>` / `g-<运行 id>-<序号>`：运行 id 在每次实例启动时由启动时间（base36）加随机字符生成，Agent 的 Harness 与预算账本共用同一个运行 id。id 对 Console 协议、Workroom 与 CLI 仍是不透明字符串，格式没有对外约定。`@zhin.js/harness` 新增 `createRunId`、`createRunScopedIdFactory`、`isLegacyCounterId`，`createHarness` / `InMemoryBudgetLedger` 未传 `newId` / `idFactory` 时也改用运行 id。
  - 一次性数据迁移：新增 `migrateEngagementEventIds`（标记表 `engagement_event_migrations`），只由实例在启动后于后台执行，把同一个旧 id 下的记录按 `seq` 顺序、在每条 `engagement_opened` 处拆成各自的 Engagement，换上新 id，并改写记录里的信件 id（`mailId`、`rootMailId`、`causationId`、`mails` 等）、授权 id（`grantId`、`rootGrantId`、`parentId`）以及协作之间的 `carriedBy` 引用。分批执行，每批一个事务、按主键读写：读者看到的每个旧 id 要么完整未拆、要么已全部拆完；每批核对行数，不丢行；中途停止或崩溃时已提交的批次保留，下次启动接着做；全部完成后写标记，之后再运行是空操作。迁移不阻塞实例启动（大表在远程数据库上可能超过网关的就绪超时），进行中协作日志照常读写。只含一次协作的旧 id 不变。支持 SQLite、MySQL、PostgreSQL（与协作事件日志相同）；失败只记日志，下次启动重试。`zhin trace` 等 CLI 只读：不执行迁移、不建也不写标记表；库里还有未拆分的旧 id 时照常展示，并在标准错误输出提示「旧版协作记录尚未拆分，重启实例后会自动整理」（先查标记，有标记就不再检测）。Console SQL 不能写这张标记表。
  - `trace-engagements-crash` 复测：1.5.0（2cf215e0）里 CLI 仍把数据库 Host 直接交给日志，修复在第 21 批（a460a46f0）才合入、晚于 1.5.0，当前版本已不再报 `this[#db].select is not a function`。另外修复 `zhin trace --engagements --cwd <dir>`（以及 `zhin usage report` 的服务名查找）把相对的 SQLite 路径按当前目录解析、打开一个新的空库的问题：现在按项目根目录解析，与网关一致（绝对路径、`:memory:` 与 `file:` URI 原样使用）；数据库文件不存在时（拼错的 `filename`、从未启动过的项目）CLI 不再新建空库，而是报告无法打开。`zhin trace --engagements <id>` 与 `zhin trace <id>` 都优先精确匹配，再按前缀匹配。
  - 文档（第 33 批的无人值守自动审核）：`execApprovalMode` 默认就是 `auto`，所以定时任务等无人值守回合里需要审批的工具默认交给审核 Agent 判断；不想要时设 `ai.agent.execApprovalMode: ask`（人工审批），无人值守时这些调用直接拒绝（没有只关掉无人值守审核的单独开关）。只要 `confirmHighRisk` 保持默认的 `external_content`，任何模式下读取外部内容之后的高危动作在无人值守时一律拒绝，审核 Agent 也不能放行。`docs/ai/index.md` 示例里把默认值误写成 `ask`，已改正。

- Updated dependencies [d216b84]
- Updated dependencies [2386370]
- Updated dependencies [81d5fda]
- Updated dependencies [a7f3a7c]
- Updated dependencies [f145963]
- Updated dependencies [19526a6]
- Updated dependencies [cbe2c3f]
- Updated dependencies [f1affdd]
  - @zhin.js/gateway@1.6.0
  - @zhin.js/plugin-runtime@1.4.0
  - @zhin.js/console-protocol@1.6.0
  - @zhin.js/host-http@1.6.0
  - @zhin.js/scaffold-wizard@1.4.1
  - @zhin.js/runtime@1.6.0
  - @zhin.js/pagemanager@1.2.1

## 1.6.0

### Minor Changes

- e7cf228: 命令行看得到运行状态，升级不留半截（zhinjs/zhin#1250 第 15 批）：

  - `zhin status` 经本项目网关的本地套接字读取 `endpoint.list`、MCP 状态与 `attention.list`，逐个显示适配器账号是否在线、MCP 服务状态和「需要你处理」的数量；每次读取都有超时，读不到时显示「无法读取」，不影响退出码。`--json` 新增 `endpoints`、`mcp`、`attention`。
  - 运行中的网关版本与已安装的 `@zhin.js/gateway` 不一致时，`zhin status` / `zhin doctor` 给出确切的重启命令：后台网关 `zhin restart --gateway`，systemd `systemctl [--user] restart <unit>`，launchd `launchctl kickstart -k gui/<uid>/<label>`，PM2 `pm2 restart <name>`；`zhin update` 结束时如果网关包有变化也会提示。`zhin restart --gateway` 能识别由 launchd 托管的前台网关。
  - `zhin doctor` 在网关运行时把「需要你处理」的每一项和读不到的来源列为警告；网关未运行时读取 `.zhin/runtime-failures.json`（由实例 zhin.js 记录各模型账号、适配器账号与 MCP 服务的最近一次失败），显示为「上次运行」；文件不存在时不显示、不报错。有警告时不再显示「所有检查通过」；`--fix` 没有可自动修复的项时会明确说明，并列出每项的手动修复方法。TypeScript 检查改为读取项目自己安装的版本和 package.json 声明的范围，不再看 PATH 上的全局 `tsc`。
  - 「Zhin 包单实例」检查列出每个副本由谁依赖（例如 `zhin.js ×2：1.4.0 ← 根项目；1.2.0 ← plugins/foo ("~1.2.0")`），并给出具体修复（改哪个 package.json，或运行 `zhin migrate`）。
  - `zhin migrate` 按 `pnpm-workspace.yaml` 的 `packages` 一并升级工作区里每个包的 zhin 依赖（精确版本同样升级、保持精确；`workspace:` / `link:` / `file:` 跳过），并同步 `pnpm-workspace.yaml` 的 `overrides:`。
  - 未知子命令加 `--help` 时也报错并以非 0 退出，附最接近的命令；`zhin plugin list` 提示 `zhin plugin` 是插件作者工具，查看已安装插件用 `zhin packages list`。
  - `zhin chat-roles export|import` 新增 `--host` / `--allow-unverified-host`，与 send / schedule 一致。
  - `*.localhost` 不再视为可以明文发送 Console 令牌的回环地址（Node 经系统解析器解析它）；核对项目标识时仍算本机。显式 `--host` 的主机名会先做一次带超时的 DNS 解析，解析到本机时同样核对项目标识（解析结果从不用来放行明文令牌）。

- d21754f: 日志、升级预览与包列表（zhinjs/zhin#1250 第 19b 批）：

  - `zhin logs` 新增 `--level`（该级别及以上）、`--since` / `--until`（`10m`、`1h`、`09:00`、`2026-11-15 09:00` 或带时区的 ISO 时间）、`--grep`（不区分大小写）和 `--name`（行首 `[来源]` 段，前缀匹配）。带过滤条件时依次搜索实例日志文件及其轮转文件，不受 1000 行缓冲限制，`-n` 表示匹配的行数（最多 100000）；`-f` 只输出匹配的新行；堆栈等续行跟随所属日志，`--grep` 命中续行时先输出所属日志行；日志行不带时区偏移，时间按运行 `zhin logs` 的机器的本地时区解释。日志行没有插件字段，也不是结构化格式，因此没有 `--plugin` 和 `--json`。
  - `zhin update --dry-run`：按根项目和每个 pnpm 工作区成员列出「当前 → 目标」版本与范围，最新版本超出范围时说明，pnpm overrides 按 override 的版本显示（无法预览的单独说明）；不写文件，也不停止或重启实例。
  - `zhin packages list` 在项目任意子目录里分组列出项目依赖（适配器 / 插件 / Zhin 框架与功能包 / 其他依赖 / 未安装）与技能包，新增 `--json`；不再在装了几十个插件时显示「无已安装 zhin-package」。`zhin packages install <npm 包>`、`packages search`、`packages info` 行为不变，但提示已弃用，改用 `zhin install` / `search` / `info`（ADR 0062 第 11 项）。
  - `zhin doctor`：HTTP 端口被占用时按配置的 `http.host` 与 TLS 经 `/pub/health`（不带凭据）判断占用者是不是 Zhin 网关，是另一个项目时写出项目目录与 pid；项目根目录里有旧版脚手架按项目名生成的服务文件（`<name>.service`、`com.zhinjs.<name>.plist`、`install-service.ps1`、`<name>-task.xml`；`ecosystem.config.*` 只在项目不用 PM2 时）时提示可以删除，改用 `zhin service install`（只提示，不删除）。

- fd3800c: #1250 第 19a 批（ADR 0062 §1 / §2）：

  - `zhin service install` 按当前系统现场生成服务文件，不再依赖脚手架生成的模板：写入当前 `node` 与项目内 `@zhin.js/cli` 的绝对路径（nvm / fnm / volta 安装的 Node 也能开机启动，不再经过 `npx`），只在异常退出时重启（systemd `Restart=on-failure`，launchd `KeepAlive.SuccessfulExit=false`），macOS 改用 `launchctl bootstrap` / `bootout`；Windows 生成计划任务 XML 并给出 NSSM 命令。新增 `zhin service start` / `stop` / `restart`。
  - `zhin stop` 遇到由服务托管的前台网关时（按网关进程确认它确实由该 systemd unit / launchd 任务启动）：旧版服务文件（退出后总是重启）拒绝执行并提示 `zhin service stop`（用户级 unit 带 `--user`）；新版服务文件正常停止并说明何时会再启动。
  - 服务文件拒绝含控制字符的路径，systemd 的 `%` / `$` 已转义；打印给用户复制的 `sudo cp`、`schtasks`、NSSM 命令按 POSIX / PowerShell 单引号转义；目标是符号链接时拒绝写入。
  - 后台 `zhin start`、`zhin status` 与 `zhin restart --gateway` 在 Console 未初始化时（仅交互终端）直接打印带 `#token=` 的初始化链接。
  - `zhin console init --status` 默认输出中文说明，JSON 改为 `--status --json`；选择与当前一致的数据库时提示「未改动配置，无需重启」。

### Patch Changes

- 92e6c1e: 更正上一版发布说明：认领码只由 `zhin status` 显示（或读 `.zhin/chat-owner-claim.json`），实例日志里只记它的哈希前 8 位，不会出现认领码本身。1.4.0 / 1.5.0 发布说明中「实例日志与 `zhin status` 给出一次性认领码」的写法有误（ADR 0060「安全复核」）。
- 0e6a82f: 普通插件启停热生效，不再重启实例（zhinjs/zhin#1250 `toggle-plugin-restarts-instance`，ADR 0054 修订 2026-11-15）：实例运行时 `zhin enable` / `zhin disable` 与 Console 全局开关先写 `disable_plugins`，再经控制通道 `plugins.apply` 让实例按该修订换代（退役或装配该插件实例的全部能力），实例不重启、适配器不重新登录。插件声明 `package.json#zhin.toggle: "restart"`、含原生模块、实例启动后依赖有变化、实例不支持或热应用失败时，自动回退为停止 → 启动实例（启动失败照旧恢复配置并启动原实例），结果的 `plugin.apply` / `restartReason` / `restartDetail` 与新阶段 `apply-hot` 说明生效方式和原因；Console RPC 的 `restartRequired` 只在实例确实重启时为 true；CLI 输出「已热生效，实例未重启」或重启原因。
- Updated dependencies [941d534]
- Updated dependencies [941d534]
- Updated dependencies [efa87bf]
- Updated dependencies [efa87bf]
- Updated dependencies [e7cf228]
- Updated dependencies [816c3f3]
- Updated dependencies [d21754f]
- Updated dependencies [92e6c1e]
- Updated dependencies [fd3800c]
- Updated dependencies [0e6a82f]
- Updated dependencies [fd3800c]
  - @zhin.js/pagemanager@1.2.0
  - @zhin.js/gateway@1.5.0
  - @zhin.js/console-protocol@1.5.0
  - @zhin.js/logger@1.3.0
  - @zhin.js/host-http@1.5.0
  - @zhin.js/runtime@1.5.0
  - @zhin.js/scaffold-wizard@1.4.0

## 1.5.0

### Minor Changes

- 8bf8dfa: #1250 第 10 批（试用反馈、关键修复与 AI 账号）的公开 API 新增按 minor 发布：Console 协议的功能未启用状态、功能矩阵分类与传输状态文字；Host 端口校验与 owner 判定导出；网关项目标识与插件候选；Agent 运行时的连接测试与 Host 环境变量引用授权；模型请求首响应时限；`zhin ai` 命令与 `--allow-unverified-host`；日志单行转义导出；Host 根配置新增 `firstResponseTimeoutMs`，icqq 新增 `logLevel` 配置（按 commandSuggestion 先例为 minor）。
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

- 39db402: AI 账号与 Host 环境变量（#1250）：Console 账号可以引用 Host 环境变量（账号来源 `env://NAME`，或在设置密钥中填写 `${NAME}` / `${NAME:-}`），规则为：仅全局 owner（owner 本就能读写 `.env`），且变量名以 `_API_KEY` 结尾（避免把无关机密发往任意地址）；服务地址不限，自定义中转地址可用（其他 Console 用户与不合规的变量名返回明确中文原因 `reason`）；新增本机命令 `zhin ai account add / rename-env / test`（只经网关控制套接字，写审计，不回显值）及对应实例路由 `POST {base}/agent/inference/cli/account/add`、`/cli/account/rename-env`；新增 `POST /agent/inference/probe` 与 `/account/test` 连通性探测（带 tools 的最小请求，成功时激活凭据）。账号状态新增 `environment`（`env://` 账号无凭据时的环境变量就绪情况）与 `lastCall`（本进程最近一次真实调用结果）。`@zhin.js/host-http` 导出 `isLocalSocketPrincipal`、`isGlobalOwnerPrincipal`、`LOCAL_SOCKET_USER_ID`、`LOCAL_SOCKET_CREDENTIAL_ID`。
- 603b892: #1250 安全复核修复：配置补丁把敏感字段的值移入 `.env` 需要 `ops.env.write`，否则以 `env-write-required` 拒绝（聊天自助与 Agent 自改同样拒绝），且只更新字段自己的规范变量、绝不覆盖字段仅仅引用的其他变量；CLI 的 `/pub/health` 项目核对在探测失败时按"未验证"处理（默认拒绝，`--allow-unverified-host` 时警告后继续），本机判定覆盖 `0.0.0.0`、`::ffff:127.x`、`*.localhost` 与本机网卡地址，`hostFetch` 不再以明文 HTTP 向非回环地址发送令牌；模型连接测试（`/probe`、`/account/test`）按账号限流（每分钟 6 次，超出返回 429 与 `retryAfterMs`）。
- bc31cd3: 聊天角色的引导与种子导入（ADR 0060 P1）：

  - 公共 API：`isOwner(sender, { level })`（默认全局 owner）、`hasChatRole(sender, role, { level })`，以及只读的 `chatRolesToken`（`ChatRoleReader`：`roleOf` / `principalOf` / `holders` / `factsOf` / `subscribe`），插件不再需要自建 `masters` 名单。
  - 认领码：没有全局 owner 且数据库为关系型时，实例日志与 `zhin status` 给出一次性认领码；在真实平台私聊机器人发送 `认领 <码>`（`claim <code>`）成为全局 owner。群聊中发送正确的码会立即作废，连错 5 次轮换，模拟适配器上不接受；审计 `chat-roles.claim` 只记码哈希前 8 位。
  - 配置中的人员名单（适配器 `master` / `trusted`、`ai.trigger.*`）在导入完成后再次出现不再启动失败：不自动授予，记入迁移记录后从配置移除，等待持有全局 `iam.manage` 的 Console 用户通过新 RPC `chat-roles.imports.list|resolve` 逐条导入或忽略（审计 `chat-roles.import`）。导入只升不降；迁移记录升为版本 2，原版本 1 保存为 `.zhin/chat-roles-migration.v1.json` 供回滚。
  - 「需要你处理」新增 `chat-roles.no-owner`、`chat-roles.imported`、`chat-roles.import-pending`（仅全局 `iam.manage` 可见）。

- 5c7f9c5: CLI 不再落到别的项目的网关上（#1250，安全）：

  - `zhin config get/set/unset/list`、`zhin send`、`zhin schedule …`、`zhin watch` 在本项目网关未运行时直接报「本项目的网关未运行（zhin start 启动；`zhin config` 还可加 `--offline`）」，不再按配置的 `http.port` 去请求 `127.0.0.1` 并带上 `ZHIN_CONSOLE_TOKEN` / `HTTP_TOKEN`——那个端口上可能是另一个正在运行的项目，原先可能改到它的配置。`zhin console init` 判断「Host 是否运行」也只看本项目网关。
  - 确需连接其他地址时显式 `--host <url>`（`zhin send`、`zhin schedule`、`zhin watch` 新增该选项；`zhin config --host`、`zhin packages … --live` 原有）。本机地址会先读对方 `GET /pub/health` 的新字段 `project.id`（`GatewayHealth.project`，项目根路径的哈希，`@zhin.js/gateway/project` 的 `projectIdentity()`），与当前项目不一致就拒绝，不发送请求和令牌；没有报告项目标识的旧版网关或 `--standalone` 实例默认同样拒绝（只发出 `/pub/health` 探测，不发送令牌，非零退出），提示升级并用 `zhin start` 启动；确认目标无误时可加新选项 `--allow-unverified-host`（`zhin config`、`zhin send`、`zhin schedule`、`zhin watch`、`zhin packages … --live` 均支持）改为警告后继续。非本机地址仍不核对。

- e2b04b7: `zhin enable` / `zhin disable`（以及 Console 的插件开关）找不到插件实例时，不再把用户输入拼成 `zhin install <输入>`（#1250）：例如 `zhin enable reminder` 原先提示 `zhin install reminder`，而 npm 上的 `reminder` 是无关的第三方包。现在只从官方目录（目录中的适配器、用途入口的插件）和项目里已安装的 `@zhin.js/*` 包中找名称相近的候选（如 `@zhin.js/plugin-reminder`）；没有候选时只说「找不到插件实例 X（配置中没有声明）」。
- 9d3f50b: 依赖事务回滚后不再让机器人停在 `stopped`（#1250）：

  - 回滚时即使恢复文件或重新安装依赖失败，只要实例原来在运行就仍尝试拉起；拉起失败单独记入新字段 `restartError`（`GatewayPackageTransactionResult`），`rollbackError` 只描述恢复文件 / 重新安装依赖。
  - pnpm 11 在依赖已安装完成、只是跳过了未放行的构建脚本时以 `ERR_PNPM_IGNORED_BUILDS` 退出 1。网关（以及没有网关时的 `zhin install`）在确认依赖已就位（`node_modules/.modules.yaml` 存在且 `add` 的包都在）后不再把它当成安装失败，而是在结果里给出 `ignoredBuilds` 并提示用 `allowBuilds` 放行后 `pnpm rebuild`。
  - CLI 打印事务时，包管理器的原文逐行加 `│` 前缀放在对应步骤下，与「· 步骤」行分开；回滚失败时分别说明回滚错误与实例是否已重新启动。

- 11ef8ce: `zhin config set|unset` 与 Console 配置补丁的错误说明（#1250）：未知顶层键提示「没有这个配置项」并列出相近的配置项，插件声明键说明去 Console「插件」页或配置文件修改（不再出现 `gateway.plugins.declare` 等 RPC 名）；数组下标越界或该写下标处写了键名时返回 `invalid` 和中文原因（当前长度、如何追加），不再抛出英文的 `Config path … out of bounds`。CLI 只在退出码 6（结果未知）或全局 `--debug` 时在 stderr 打印 `requestId` / `expectedRevision`；校验错误的路径按 `a.b.c` 显示。
- ea480f8: `zhin doctor` / `zhin config check` 不再在配置有 `database:` 块时误报 ❌ 缺少 `@zhin.js/database`：它是 `zhin.js` 自己的依赖，能经已安装的 `zhin.js` 解析时视为已提供（诊断结果新增 `providedByZhin`）。依赖修复命令在 pnpm workspace 根（脚手架项目都有 `pnpm-workspace.yaml`）里改为 `pnpm add -w …`，避免 `ERR_PNPM_ADDING_TO_ROOT`。`@zhin.js/scaffold-wizard` 新增导出 `formatPnpmAddCommand`、`resolvesThroughZhin`，`formatZhinStackFixCommand` / `formatAIDependencyFixCommand` 新增可选参数 `cwd`（#1250）。
- 00ca418: 没装或没启用 AI 时，Console 读取不再显示「暂时无法读取」（#1250）：`GET /api/assistant/jobs` 与 `GET /api/conversations/results` 在功能关闭时返回 200 `{ success: true, data: { status: 'disabled', reason, message, …空列表 } }`，`reason` 为 `agent-not-installed`（未安装 `@zhin.js/agent`）、`agent-disabled`（已安装但 AI 未启用）或 `assistant-disabled`（`assistant.enabled` 为 false），替代原来的 404 `assistant.enabled is false` 与 503 `result_store_unavailable`（存储损坏等真实读取失败仍是 503）。任务写入（`POST /api/assistant/jobs*`）仍返回 404 与旧的 `error: 'assistant.enabled is false'`（兼容旧 CLI），新增 `code: 'unavailable'` 与 `data`（同样的 `ConsoleFeatureDisabled`）。`@zhin.js/console-protocol` 新增 `ConsoleFeatureDisabled`、`ConsoleFeatureDisabledReason`、`consoleFeatureDisabled()`、`isConsoleFeatureDisabled()`；`zhin schedule` / `zhin watch` 识别新形状并打印原因。
- 817b2bf: `http.port` 校验与默认端口（#1250）：

  - `http.port` / `http.listeners[].port` 只接受 1–65535 的整数，或展开后为该范围整数的 `${VAR}` 引用（`0` 保留原含义：由系统分配空闲端口，供测试与嵌入使用）。Host 配置 Schema 收紧（`integer` + `minimum`/`maximum` + 只允许整串 `${VAR}` 的 `pattern`），`zhin config set`、Console 保存与 `plugin:validate-config` 一致拒绝并给出中文原因（如「字段 port 只接受数值或 ${VAR} 形式的环境变量引用」「字段 port 不能大于 65535」）；`zhin config check` 报 `http.port_invalid` 错误（含引用展开后的值）。
  - 启动时非法端口直接报错退出，不再悄悄监听默认端口；`${PORT}` 展开得到的数字字符串现在会被正确使用（此前被忽略而回退到默认端口）。
  - **未配置 `http.port` 时的默认端口从 8086 改为 8068**，与脚手架写入、文档和 Console 链接一致（8086 常被 InfluxDB 等占用）。已在配置中写了端口的项目不受影响；依赖旧默认值的项目请显式写 `http.port: 8086`。
  - `zhin doctor` 按启动方式解析端口（展开 `.env` 中的 `${VAR}`），检查真实生效的端口；无法解析或非法时报错并给出 `zhin config set http.port 8068 --offline`，不再悄悄检查 8086。
  - 配置里的端口已损坏且网关未运行时，CLI 配置命令给出离线修复提示，而不是 `Invalid URL`；网关运行时经本地 socket 照常工作。
  - `@zhin.js/host-http` 新增导出 `DEFAULT_HTTP_PORT`、`parseHttpPort`、`describeInvalidPortValue`、`InvalidHttpPortError`、`ENVIRONMENT_REFERENCE_PATTERN`。

- 6616d07: `zhin migrate` 核对实际安装的版本（#1250）：pnpm 11 默认不安装发布不满一天的版本（`minimumReleaseAge`），刚发布的 Zhin 版本会停在旧版本。migrate 现在把升级目标以 `name@version` 写进 `pnpm-workspace.yaml#minimumReleaseAgeExclude`（与 pnpm 写入新脚手架的形式一致，已覆盖的条目不重复；没有该文件的项目不创建），把 pnpm 11 留下的 `allowBuilds` 占位值改为 `true`，安装后读取 `node_modules` 列出每个包升级前后的实际版本，没装上声明版本时以失败退出并说明原因（发布冷却期、`overrides` 冲突）。`zhin doctor` 新增「Zhin 已安装版本」检查：已安装版本不满足 `package.json` 声明时警告并给出修复命令。migrate 不再创建 `src/plugins`，未使用 AI 的项目不再生成 `SOUL.md` / `TOOLS.md` / `AGENTS.md`，输出统一为中文。
- 9cd764a: 敏感配置不再以明文写进配置文件（#1250）：经 `config:patch-project` / `config:patch` / `config:set`（`zhin config set` 与 Console 保存共用的 Host 写入路径）写入 Schema 标为敏感的字段（`x-zhin-secret`、`writeOnly`、`format: password`、`x-zhin-config.secret`，以及 token / 密码类键名）时，值写入项目 `.env`，配置里保留或改为 `${VAR}` 引用：沿用该字段原来引用的变量名，原来不是引用时按路径生成规范名（`http.token` → `HTTP_TOKEN`，重名加 `_2`）；`.env.<环境>` 已定义该变量时写到那里；配置写入失败时 `.env` 恢复原样。保存结果新增 `envSecrets: [{ path, variable }]`（只有变量名，从不含值）；补丁请求新增可选 `secretStorage: 'env' | 'plain'`（`ConsoleConfigPatchRequest`），`zhin config set --plain` 以明文写入并打印警告。
- Updated dependencies [39db402]
- Updated dependencies [8bf8dfa]
- Updated dependencies [603b892]
- Updated dependencies [bc31cd3]
- Updated dependencies [760e9f5]
- Updated dependencies [5d90159]
- Updated dependencies [73475bd]
- Updated dependencies [5c7f9c5]
- Updated dependencies [39d5b88]
- Updated dependencies [e2b04b7]
- Updated dependencies [9d3f50b]
- Updated dependencies [35e5d89]
- Updated dependencies [48fdf0d]
- Updated dependencies [11ef8ce]
- Updated dependencies [ea480f8]
- Updated dependencies [00ca418]
- Updated dependencies [e690123]
- Updated dependencies [817b2bf]
- Updated dependencies [6616d07]
- Updated dependencies [9cd764a]
- Updated dependencies [b2ed753]
  - @zhin.js/host-http@1.4.0
  - @zhin.js/gateway@1.4.0
  - @zhin.js/console-protocol@1.4.0
  - @zhin.js/scaffold-wizard@1.3.0
  - @zhin.js/logger@1.2.0
  - @zhin.js/runtime@1.4.0
  - @zhin.js/pagemanager@1.1.29

## 1.4.0

### Minor Changes

- 7126d03: CLI 输出与实例错误说明（#1250）：

  - CLI 的命令结果（`zhin packages info`、`zhin search`、`zhin schedule list/add/…` 等）写到 stdout，不再带 `[时间][INFO] [CLI]` 前缀；诊断日志写到 stderr，前缀只在全局 `--verbose` 时出现。**行为变更**：CLI 的日志输出（`logger.info` / `success` / `warn` 等，包括成功与提示行）从 stdout 移到了 stderr——只捕获 stdout 的脚本不会再看到这些成功 / 提示行，需要时请同时捕获 stderr（`2>&1`），或改为解析命令结果本身。`zhin packages info` 正确读取字符串形式的 `author` 与 `maintainers`，并列出已安装包的命令、Agent 工具与配置项（静态读取约定目录与 `schema.json`）。
  - 实例 HTTP API（`/message/send`、`/assistant/jobs`）区分预期失败与意外异常：预期失败返回 `code`（`delivery_failed`、`delivery_unknown`、`endpoint_not_found`、`notify_target_missing`、`invalid_argument`、`not_found`、`unavailable`）和中文说明，发送失败的 `data` 为 `ConsoleSendFailure`；意外异常仍只返回 `Internal error`，但带日志关联 `errorId`。`zhin send` / `zhin schedule` 显示具体原因，`--debug` 显示 `errorId` 并从实例日志找出对应行。
    - **行为变更**：这些预期失败的 `error` 文本改为中文说明，且今后可能调整措辞——程序请按 `code`（以及 `data.reason`）判断，不要匹配 `error` 文本。
    - **新错误码 `delivery_unknown`**（HTTP 502）：`/message/send` 的投递结果未知（平台可能已经收到）时不再归入 `delivery_failed`，而是返回独立的顶层 `code: 'delivery_unknown'`（`data.reason: 'delivery_unknown'`、`data.status: 'unknown'`）。`delivery_failed` 表示确定未发送、可以重试；`delivery_unknown` 不应自动重试，否则可能重复发送。
    - **行为变更**：`/assistant/jobs` 收到 `notify.channel: im` 时直接以 HTTP 400（`code: 'notify_target_missing'`）拒绝——这个接口无法指定目标会话，以前会接受后在调度时才失败；请在聊天中让机器人创建需要 IM 投递的任务，或改用 `log` / `silent`。CLI 的 `--notify-channel im` 同样被拒绝。
  - 网关终端区分 node-pty「未安装」与「已安装但原生模块未构建」，后者提示在 `allowBuilds` 放行后 `pnpm rebuild node-pty`（或 `zhin migrate`）。
  - 脚手架 `knowledge/faq.md` 写明换模型的两个入口（Console「AI 与模型 → 用途」与 `ai.plan.yml`）及实际优先级；`ai.agents.zhin.model` 已不再决定模型。
  - Introspection 的命令、中间件、组件、工具、Prompt Section 条目带 `owner`、`pluginInstance`、`pluginPackage`（`ConsoleIntrospectionOwner`）。
  - 决策审计：gate 写出的 `model_skip` 在 payload 中带 `parent`（如 `ambient_decision`），回放可折叠为一条。

### Patch Changes

- 0e998fd: Agent 性能与 trace 改进（#1250）：

  - 按需加载的工具在会话内只增不减：常驻工具按名称排在最前，已加载工具按首次加载顺序追加；本回合策略较窄、看不到的已加载工具仍保留在会话快照里，下一回合原样回到列表，相邻请求的 `tools` 前缀不变。超出 `maxLoadedPerSession` 时按最早加载淘汰并写日志（`touchToolInSnapshot` / `touchToolsInSnapshot` 新增可选 `onEvict`）。
  - 子 Agent（`ask` / `follow_up`）回合里工具产出的图片、音频、视频、文件作为结构化附件随回复交回提问方，并入提问方的回复经正常出站链发送，不再依赖子 Agent 正文复述 URL。只收工具产出的媒体（子 Agent 正文里的链接不算），并先用子 Agent 自己收窄后的权限判定每个附件（本地路径须通过它的文件权限）。
  - `zhin trace` 记录子 Agent 的模型调用与用量（之前显示 0 次），父回合汇总写成「合计（自身 N，子 agent M）」，新增 `subagent_usage` 字段；`ai.usage` 与用量记录同样计入且不重复计。
  - 同一次模型请求在时间线、`requests`、`model_calls` 与 `ai.usage` 里记录同一个 provider（实际解析出的服务 ID），`zhin trace` 显示服务名。
  - 每次模型调用记录请求前缀哈希（system + 工具定义，`prefix_hash`）；某服务长期没有缓存命中而相邻请求前缀相同时，Console 用量统计（`promptCacheHints`）、`zhin usage report` 与 `zhin doctor` 提示「该服务可能不支持或未透传 prompt 缓存」并给出前缀相同的比例。

- 0e998fd: 机器人专用引导文件 `BOT.md`（#1250）：项目根目录有非空的 `BOT.md` 时（只认根目录，`data/BOT.md` 不读），机器人只读 `BOT.md`（与 `SOUL.md`、`TOOLS.md`），不再读任何 `AGENTS.md`，`AGENTS.md` 留给开发者与编码代理；没有 `BOT.md` 时行为不变。新项目生成 `BOT.md`（机器人指令与记忆）和面向开发者的 `AGENTS.md`；`zhin setup --bootstrap` / `zhin doctor --fix` 在已有 `AGENTS.md` 且无 `BOT.md` 时继续用 `AGENTS.md`。修改 `BOT.md` 与修改根 `AGENTS.md` 一样需要审批。新增导出 `BOT_BOOTSTRAP_FILENAME`、`BOT_BOOTSTRAP_FILENAMES`、`botBootstrapFilenames()`、`hasBotBootstrapFile()`。

  `BOT.md` 列入 `DEFAULT_SELF_FILES`：`self` 硬闸、未注入项目根时的按名匹配与隔离 shell 的只读挂载都覆盖它，与 `AGENTS.md` 相同。只读挂载只覆盖已存在的文件；隔离 shell（`workspace-write`）运行后，项目根下新出现的自我文件（`BOT.md`、`AGENTS.md`、根配置等）会被改名为 `<文件名>.quarantined-<时间戳>`，记警告日志并在工具结果里报告。Agent 宿主、`hasBotBootstrapFile()` 与 CLI 都只认项目根目录的非空 `BOT.md`。修改根目录 `BOT.md` 与修改 `SOUL.md` / `AGENTS.md` 一样触发 Root 重建并重新读取。

- 8609906: 网关原生依赖的构建脚本（#1250）：pnpm 10+ 默认跳过依赖的构建脚本（pnpm 11 直接让安装失败），`node-pty` 装上却无法加载，Console 本地终端不可用。`create-zhin-app` 生成的 `pnpm-workspace.yaml` 现在在 `allowBuilds` 中放行 `node-pty`、`ssh2`、`cpu-features`（pnpm 11 不再读取 `package.json` 的 `pnpm` 字段，`onlyBuiltDependencies` 也被忽略）；`zhin migrate` 为声明了 `@zhin.js/gateway` 的 pnpm 项目补齐这些条目（已有条目保留、`false` 不改，空的 `allowBuilds:` 也能补齐，已有的 `onlyBuiltDependencies` 列表同样追加，不重排文件中的长字符串；`--dry-run` 只预览）；项目没有 `pnpm-workspace.yaml` 时，只有确认使用 pnpm 10+（`packageManager` 为 pnpm 10 及以上，或 `pnpm --version` ≥ 10）才会创建它——只含 `allowBuilds` 的该文件会让 pnpm 9 报 `packages field missing or empty`，而 pnpm 9 本来就会运行依赖构建脚本，此时只打印提示；项目位于上级目录的 pnpm workspace 内时（向上查找到文件系统根或用户主目录为止）也不在项目中创建该文件（否则它会变成独立的 workspace 根），而是提示把 `allowBuilds` 条目加到上级的 `pnpm-workspace.yaml`；`zhin doctor` 在项目目录的子进程中加载网关的 `node-pty`，失败时警告并给出修复命令，未安装网关时跳过。
- 3472f3a: `zhin restart --gateway` 遇到前台网关（`zhin start --foreground`）时给出明确说明与替代命令并以退出码 1 结束：在 Linux 上从网关进程的环境变量识别 systemd（`INVOCATION_ID`，单元名取自 cgroup）与 PM2（`pm_id`），分别提示 `systemctl restart <单元>` / `pm2 restart <应用名>`，否则提示经服务管理器重启或按 Ctrl+C 后用原启动参数重新执行 `zhin start --foreground`（#1250）。
- f863a21: `zhin doctor`（#1250）：「Zhin 包单实例」解析依赖时跳过 pnpm 隐藏提升目录 `node_modules/.pnpm/node_modules`，其中残留的旧版本不再被误报为重复实例；端口被本项目管理网关监听时报 ok，不再建议 kill；Console 已初始化（网关报告，或离线时 `.zhin/console-iam.initialized` 存在）后 `HTTP_TOKEN` 降为提示「初始化后此令牌一律被拒绝，可从 .env 删除」，`--fix` 也不再改写它。`zhin config check` 对 `disable_plugins` 中插件实例配置块里未设置的 `${ENV}` 降为 info。
- 3914747: `zhin migrate` 不再把 zhin 依赖写成 dist-tag `latest`：按项目 npm 配置（含镜像）用 `npm view` 查询 registry，范围写成 `^x.y.z`，原来是精确版本的保持精确（`--include-pinned` 同样适用），已写成 `latest` 的旧项目也会被改正；dry-run 显示真实版本；查询失败时保留原值并提示；从不降级——现有范围的最低版本已高于 registry 最新版本时（预发布版如 `^6.0.0-beta.3`、镜像同步滞后、`--include-pinned` 下更高的精确版本）保留原值并提示一行；包名不是合法 npm 包名的依赖不会被查询（Windows 上 `npm` 经 shell 运行）。迁移同时把 `package.json#pnpm.overrides` 中的 `@zhin.js/*` 按目标 `zhin.js` 版本的 dependencies 对齐（依赖本身已是 registry 最新版本时也会同步过期的 overrides；不在其依赖中的跟随该包的 registry 版本；`workspace:` / `link:` / `file:` / `$ref` 与选择器键保持不变），避免升级后 overrides 钉住旧版本导致包重复（#1250）。
- cca4427: IM 渠道审批（#1250）：回合内审批提示按会话决定谁能确认——全局 owner 本人、群聊里的 Bot 主人（与之前相同），开启 `ai.agent.approval.adminSelfApprove`（默认关闭）后，管理员自己的私聊里主人无法作答时，由在场的端点层 zhin `admin` 发起人本人确认标为管理员可批的操作（仅「允许一次 / 拒绝」，不记住；其余仍需主人，见安全修订）；其他用户只能对「读取外部内容后的高危动作」确认自己的意图，这一确认（`scope: 'intent'`）不能代替普通审批。确认消息走原出站链，只认同一平台用户 ID 在同一会话（端点 / 会话 / 话题）里的「确认 / 取消 / yes / no」或按钮回调，他人回复、跨会话、过期按钮无效，超时按拒绝。私聊里非主人且无管理员身份的审批不再空等超时，直接说明原因。给模型的拒绝原因区分无人值守、此会话没有确认渠道、被拒 / 超时，并提示可在 Console 操作（定时任务：「运维 → 定时任务」），不再让模型把工具名当聊天命令推荐。审批提示里的密钥字段与令牌打码（执行仍用原参数）。每次回合内确认写 `tool_approval` 决策审计（`channel: turn_prompt`、`purpose`；新增原因码 `tool_approval_unavailable`）。`ApprovalRequestInput.purpose`、`ApprovalOutcome.scope`、`formatApprovalDenial` 的可选上下文参数、`formatApprovalBlocked`、`resolveImApprover`、`describeApprovalChannelConflicts` 为新增 API。`execApprovalMode: ask`，或 `confirmHighRisk` 未关闭且启用了定时任务 / 助理提醒时，启动日志提示一次配置冲突；`zhin doctor` 新增「审批渠道」检查。`UserInteractionRequest` 新增可选字段 `purpose?: 'approval'`（`UserInteractionPurpose`），审批确认消息带上它。
- 627fb5e: 插件市场元数据不再阻止实例启动（#1250 review）：实例加载包时，`zhin.metadata.category` 不在枚举内、`descriptionI18n` 无效、`displayNameI18n` / `descriptionI18n` 含 `zh-CN` / `en` 以外的语言键，只记一条结构化警告（`manifest_metadata_dropped`，带包名与字段）并丢弃该值；`displayNameI18n` 形状错误、空字符串和未知的 `metadata` 键仍然报错。`zhin plugin check` 与发布流程保持严格校验。`parsePackageJson` 新增可选参数 `{ metadata: 'strict' | 'lenient', onWarning }`（默认 strict），`NodePackageResolver.create` / `RootRuntime` / `RootHost` 新增 `onManifestWarning`。

  `zhin search` 识别文档推荐的 keywords `zhin.js`，以及 `zhinjs`、`zhin-plugin`（不区分大小写）和带 `zhin` 清单字段的搜索结果。

  会话选择器：没有 `endpoint.view` 时可以手动填写适配器、账号 ID（规范 endpoint ID，`\0` 表示分隔符）与会话 ID，并提示缺少的权限；没有 Provider 的 `ConversationLabel` / `useConversationDirectory` 共享同一对进行中的请求，并按连接缓存 10 秒。声明式页面动作带 `result` 时，未设置 `result.tone` 则沿用计算出的语气（如 `passed: false` 为 danger），并在内联结果中显示返回的 `message`（结果本身已渲染 `message` 时不重复）。

- 70ddaf4: 插件市场元数据（#1250 marketplace-metadata）：`package.json#zhin.metadata` 新增可选的 `descriptionI18n: { 'zh-CN'?, en? }`（本地化描述）与 `category`（`adapter`、`ai`、`admin`、`community`、`entertainment`、`game`、`information`、`moderation`、`service`、`utility` 之一），校验方式与 `displayNameI18n` 相同：只接受这两个语言键、值为非空字符串、分类必须在枚举内。这两个字段只能写在清单里，插件市场才能从发布的 `package.json` 读到。`@zhin.js/plugin-runtime` 导出 `PLUGIN_CATEGORIES`、`PLUGIN_CATEGORY_LABELS`、`informativeKeywords`、`packageAuthorName`、`readPluginMarketplaceMetadata` 等读取工具。

  市场读取侧：`/pub/marketplace/search` 带出 `displayNameI18n` / `descriptionI18n`，分类读声明的 `category`（旧索引的 `util` 等按别名映射），可选 `locale=zh-CN|en` 按语言解析显示名与描述，并按两种语言的名称与描述搜索；`/pub/marketplace/detail/*` 带出发布清单的显示名、描述翻译与分类。作者一律取 `author`（没有时取 `maintainers`），不再显示发布账号——此前 `plugins.json` 生成脚本优先读 `_npmUser`，CI 可信发布的包因此都显示为「GitHub Actions」。keywords 去掉 `zhin`、`zhin.js`、`bot` 等通用词后展示与参与搜索。`zhin search` / `zhin info` 同样显示中文描述、分类和维护者，`zhin info` 不再读不存在的 `zhin.displayName` / `zhin.category`。

  官方插件与适配器：显示名移到 `package.json#zhin.metadata`，补齐中英文描述、分类、3–6 个有信息量的 keywords，author 统一为 `{ name: "lc-cn", url: "https://github.com/zhinjs/zhin" }`（不再发布邮箱）；npm `description` 与英文描述一致。

- f3910f1: 定时任务（#1250）：持久任务现在记录并显示下次运行时间（`state.nextRunAtMs`）——启动时为已启用的任务重新计算（修复升级后为空的旧数据并记 info），每次运行、`resume` 后都会重新计算，`pause` 清空；已启用却算不出下次运行时间的任务记 warn，并作为「需要你处理」的 `schedule.unschedulable` 条目出现。重启时 assistant profile 同步不再清空任务的运行记录（`state`）与创建时间；`routines.heartbeat.enabled: false`（或 profile 不再声明心跳）会把已持久化的 `assistant-profile-heartbeat` 停用，profile 改变任务启用状态时记 info。`zhin schedule list`、`GET /assistant/jobs` 与 Console `schedule:list` 的持久任务返回 `target: { resolved, display?, reason? }`（账号显示名 + 会话；账号已不存在时 `resolved: false`），CLI 以「⚠ 无效」标出，并显示已启用任务的下次运行时间。`zhin schedule add` 新增 `--target <adapter>:<endpoint>:<kind>:<id>`（省略时沿用 `assistant.defaults.notify` / profile `defaults.notify`）；`--notify-channel im` 缺目标或目标账号不存在时，Host 返回 400 与错误码 `schedule_target_required` / `schedule_target_not_found` / `schedule_target_invalid` 和中文说明，不再是 Internal error。数据库迁移完成后 `data/schedule-jobs.json` 改名为 `schedule-jobs.json.migrated`（记 info）；`schedule_list` 工具描述改为真实存储位置。
- b3ba941: Token 用量（#1250）：`plugin.root.usage-stats` 与 `zhin usage report` 按（服务, 模型）合并行，`services:<id>` 与 `accounts:<id>` 两条记录路径不再拆成两行，并给出「服务名 · 模型」显示名（RPC 行新增可选 `displayName` / `providerLabel` / `providerIds`，顶层新增 `modelLabels`）；读不到服务名时只显示模型名。两个输入总数分别标注口径（`totals.inputBasis: 'reported-all-calls'`，新增 `inputBreakdown`：首次请求估算含 `other` 与对应的真实输入）。日期 / 小时分桶按请求 `timeZone` 或实例时区（`TZ`，否则系统时区）计算，CLI 新增 `--tz`。会话显示 trace 里记录的会话名（`bySession[].displayName`、CLI `display_name`）。`zhin trace` 的模型列不再显示 `services:<uuid>/`。
- Updated dependencies [0e998fd]
- Updated dependencies [b3ba941]
- Updated dependencies [5232fd8]
- Updated dependencies [8c92bda]
- Updated dependencies [0e998fd]
- Updated dependencies [8609906]
- Updated dependencies [7126d03]
- Updated dependencies [9026329]
- Updated dependencies [1d1746e]
- Updated dependencies [e6d7cc1]
- Updated dependencies [71aa159]
- Updated dependencies [ccab2c1]
- Updated dependencies [b00725c]
- Updated dependencies [c6b5563]
- Updated dependencies [f1a9745]
- Updated dependencies [e0b4e51]
- Updated dependencies [4f6b8b9]
- Updated dependencies [7cc703a]
- Updated dependencies [0d8da71]
- Updated dependencies [627fb5e]
- Updated dependencies [70ddaf4]
- Updated dependencies [b08cff2]
- Updated dependencies [dbdfca3]
- Updated dependencies [704c7a4]
- Updated dependencies [b56cca9]
- Updated dependencies [f3910f1]
- Updated dependencies [b3ba941]
- Updated dependencies [19ff36c]
  - @zhin.js/gateway@1.3.0
  - @zhin.js/host-http@1.3.0
  - @zhin.js/runtime@1.3.0
  - @zhin.js/console-protocol@1.3.0
  - @zhin.js/scaffold-wizard@1.2.0
  - @zhin.js/plugin-runtime@1.3.0
  - @zhin.js/pagemanager@1.1.28

## 1.3.0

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

- Updated dependencies [f74b4a5]
- Updated dependencies [a86bdc7]
- Updated dependencies [ce8edf5]
- Updated dependencies [f2fa3d7]
- Updated dependencies [eba2566]
- Updated dependencies [ac72706]
- Updated dependencies [8f237bd]
- Updated dependencies [b2aae3c]
  - @zhin.js/plugin-runtime@1.2.1
  - @zhin.js/host-http@1.2.2
  - @zhin.js/console-protocol@1.2.2
  - @zhin.js/gateway@1.2.0
  - @zhin.js/runtime@1.2.2
  - @zhin.js/pagemanager@1.1.27
  - @zhin.js/scaffold-wizard@1.1.21

## 1.2.1

### Patch Changes

- 6330443: 新增 `zhin create <command|middleware|handler|tool|component> <name>`：在当前插件包生成约定目录能力文件（`commands/<path>/index.ts`、`middlewares/<name>/index.ts`、`handlers/<path>/index.ts`、`tools/<name>/index.ts`、`components/<name>/index.tsx`），模板是能通过类型检查的最小默认导出；同时在 `package.json#zhin.features` 声明对应 Feature 包，插件尚未依赖时按 `zhin new` 的规则写进可选 `peerDependencies` 与 `devDependencies`。已存在的文件默认不覆盖（`--force` 覆盖），名称每段需匹配 `/^[a-z][a-z0-9-]*$/`（命令末段可为 `[param]`），`--cwd` 指定插件目录，`--event` 指定 handler 事件。`zhin add <包名>` 保留为 `zhin install` 的旧写法（提示后照常安装）。
- cfa3dbf: 新增 `zhin enable <plugin>` / `zhin disable <plugin>`：把已安装并已声明的插件实例移出或加入 `disable_plugins`（实例键，或只声明一次的包名）。网关运行时经新的 `gateway.plugins.enable` / `gateway.plugins.disable`（`plugin.manage`）执行只写配置的事务：停实例、写配置、启实例，启动失败时恢复配置并启动旧实例；网关未运行时直接写配置，下次 `zhin start` 生效。已是目标状态时成功且不改动；未声明、保留键、项目根插件，以及启用时包未安装、依赖无法解析或配置不通过插件 Schema 时报错（退出码 1）。`PluginManagementWorkflow` 新增 `planSetEnabled` / `setEnabled`；事务结果新增 `plugin` 字段，包来源新增 `local`（本地插件只限所有者启停）。
- fa22d4b: 配置存放规则落地（ADR 0057 第 1 步）：声明放 `zhin.config.yml`，运行时状态放数据库，密钥放 `.env`。

  - 密钥字段统一由 `@zhin.js/runtime` 的 `isSecretConfigKey` / `isSecretConfigSchema` 判定：Schema 标注 `x-zhin-secret: true`（主机 Schema 的 `http.token`、`database.password`、`mcp.token`、`a2a.token` 等已标注，`Schema.string().secret()` 同时输出该标注，Ajv 将其登记为注解关键字），没有标注时按字段名兜底（`token`、`password`、`secret`、`apiKey`、`privateKey`、`*Token` 等）。网关的配置脱敏、聊天配置策略、Console 表单与配置说明共用这一判定。
  - 实例启动（`zhin start` 与 `--standalone`）发现密钥字段是字面值而不是 `${…}` 引用时打一条警告，只列路径不打印值，提示运行 `zhin doctor --fix`。
  - `zhin doctor` 报告明文密钥；`zhin doctor --fix` 把字面值写进 `.env`（`ZHIN_<路径大写下划线>`，相同值复用，名字被其他值占用时追加 `_2`），并把配置值换成 `${变量名}`；配置经配置文件事务写入。
  - `.env` 改为加锁原子写（临时文件 + fsync + rename），保留原文件权限，新文件为 `0600`；网关 Console、`zhin console init`、`zhin doctor` 与脚手架向导都使用同一个写入函数。YAML/JSON 配置的原子替换同样会 fsync。

- ab49bbe: 插件包可以省略 `plugin.ts`：`type: "plugin"` 的清单既不写 `zhin.entry` 也不写 `exports["./zhin"]` 时，清单记录为无入口，运行时（普通与隔离加载路径）按 `definePlugin({ name: <去掉 scope 的包名> })` 装配，约定目录照常从包根目录发现。包名去掉 scope 后不符合 `/^[a-z][a-z0-9-]*$/` 时启动报错并提示添加带显式 `name` 的 `plugin.ts`。Feature 包仍必须声明入口，已声明但不存在的入口仍然报错。`zhin plugin check`、`check:plugin` 与网关插件安装检查接受无入口插件；`zhin plugin check` 对存在 `plugin.ts` 却未声明入口的情况给出警告。`@zhin.js/testing` 的测试应用根仍需声明入口（用于挂载测试端点），缺失时给出明确错误。

  `package.json#zhin.features` 可以省略：省略时运行时按包根目录下存在的约定目录（`commands/` → `@zhin.js/command`、`tools/` → `@zhin.js/tool` 等，映射表 `CONVENTION_FEATURE_PACKAGES` 由 `@zhin.js/runtime` 统一导出）推断要挂载的 Feature 包；推断出的引用不带 `api` 范围，找不到时报与显式声明缺失相同的 `PackageResolutionError` 并写明是哪个目录推断出来的。写了 `features`（包括 `[]`）的插件不做推断，行为不变；隔离插件不推断；Root 继承的 Stable Features 优先。最小插件清单为 `"zhin": { "protocol": 1, "type": "plugin" }`。`zhin plugin check` 要求推断出的 Feature 已声明为依赖，`zhin create` 在省略 `features` 时不再写出 `features` 列表，网关卸载检查与仓库依赖检查同样计入推断出的 Feature。

- Updated dependencies [cfa3dbf]
- Updated dependencies [fa22d4b]
- Updated dependencies [7fb1ee7]
- Updated dependencies [ab49bbe]
  - @zhin.js/gateway@1.1.2
  - @zhin.js/console-protocol@1.2.1
  - @zhin.js/runtime@1.2.1
  - @zhin.js/scaffold-wizard@1.1.20
  - @zhin.js/host-http@1.2.1
  - @zhin.js/pagemanager@1.1.26

## 1.2.0

### Minor Changes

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

- c2bbdcf: Console 终端（ADR 0051）：Host 配置新增顶层 `console.terminal`（`enabled`、`shell`、`cwd`、`idleTimeout`、`maxSessions`、白名单 `ssh` 目标），开启后 Console 可打开宿主 Shell（`node-pty`）或 SSH 会话（`ssh2`），两者都是 CLI 的可选依赖。只有持有 `ops.terminal` 的所有者能用，初始化令牌不可用；票据一次性、30 秒有效；会话开始与结束写入审计日志；改密码、禁用或删除用户、变更其角色绑定时立即结束该用户的终端会话。默认关闭，关闭时不注册任何路由，也不加载可选模块。`console.terminal` 列入自我变更禁改名单。
- 9f4b996: 拆包（ADR 0054 §0）：新增管理网关包 `@zhin.js/gateway`，承载 Console 账号与权限、终端、项目配置与 `.env`、依赖事务与实例监管，不依赖 zhin.js 与 IM 层；实例装配根迁到 `zhin.js/instance`（另有 `zhin.js/instance/cli`）；`@zhin.js/cli` 不再依赖 IM 层，`zhin runtime start` 等命令按项目解析 `zhin.js/instance`。迁移：原先从 `@zhin.js/cli` 导入的 `runStartCommand` / `RootHost` 改从 `zhin.js/instance` 导入。

### Patch Changes

- 1a5c569: 安装缺少必填配置的插件（如需要账号的适配器）时只安装依赖、不声明，结果报告 `needsConfiguration`（缺少的字段与环境变量），事务不再回滚；新增 `gateway.plugins.declare`（`plugin.manage`，按插件 Schema 校验、原子写入声明与配置、重启实例、失败回滚配置）。回滚日志尾部只含本次事务期间的实例输出。`zhin install` / `zhin setup` 对需要先配置的插件给出提示；经网关安装时显示网关阶段输出，不再打印本地 pnpm 命令行。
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

- 4e8ba38: 网关与实例之间的 HTTP / WebSocket 桥接（ADR 0054 §2 / §3，B1.2）

  - host-http：`@zhin.js/host-http/bridge` 协议升到 2——路由表（`routes`、`ready.routes`：`revision`、`generation`、`apiBase`、HTTP `pattern`、WebSocket `path` 与 `auth: 'host' | 'protocol'`）、按信用额度背压的分块请求 / 响应体、WebSocket 帧与 `ws.drain`、随请求转发的主体、帧 / 头 / 流数量上限、双向取消。实例侧 `createBridgedHttpHost` 复用共享路由器（新增 `authentication: 'forwarded'`：网关认证，实例仍按 Console 权限表授权）；网关侧 `IpcInstanceTransport` 实现 `InstanceTransport`（`ready`、`routes()`、`fetch()`、`openWebSocket()`、`setAddresses()`），失败以 `InstanceTransportError` 报告（`instance-offline` / `timeout` / `instance-error` / `overloaded`）。
  - gateway：`InstanceSupervisor.transport` 在实例重启之间保持不变。
  - zhin.js：受监管时实例用 `BridgedHttpHost` 承载路由，不监听端口、不加载 `node:http` / `ws`；没有控制通道时拒绝启动（开发 / 测试用 `--standalone` 或 `runStartCommand({ standaloneHttp: true })`）。
  - runtime / cli：新增 `zhin runtime start --standalone`。

- f8bf684: - 网关运行时，`zhin config`、`zhin schedule`、`zhin send`、`zhin watch` 经本地控制套接字 `.zhin/gateway.sock`（新 RPC `gateway.http.request`）以本机所有者身份访问实例，Console 初始化后不再因 `http.token` 失效而 401；网关未运行时仍走 HTTP，401 时提示签发 API 令牌（`ZHIN_CONSOLE_TOKEN`）。
  - `zhin doctor --fix` 生成随机初始化令牌（32 字节），不再写入固定的 `zhin-local-token`；提示改为「初始化令牌只在创建首个所有者前有效」，并检查网关是否运行、Console 是否已初始化。
  - `zhin start --help` 的示例与实际行为一致：只有 `-f, --foreground`、`--once`、`--standalone` 在前台运行，生产示例写成 `zhin start --foreground --mode production --no-watch`；`-d, --daemon` 不再重复列出。`zhin status --help` 写明网关未运行时退出码为 3。
  - 新增配置 `gateway.readyTimeout`（整数秒，1–3600，默认 60）：实例启动、重启与依赖事务等待就绪的最长时间。
  - `zhin start --foreground`（含 `zhin runtime start`）在 stdin 是 TTY 时把终端输入交给实例，终端类适配器可以在网关下读到输入；后台网关仍不给实例 stdin。
  - `zhin migrate` 与插件迁移（package cutover / verify）以 `zhin start` 为准：`dev` 写成 `zhin start --foreground --watch source config`，`start` 写成 `zhin start --foreground --mode production --no-watch`，`daemon` 写成 `zhin start --mode production --no-watch`；已有的 `zhin start …` 与别名 `zhin runtime start …` 不再被改写。
- c2bbdcf: 页面元数据新增可选 `section`（`overview` / `conversations` / `features` / `plugins` / `ops` / `access`，ADR 0052），声明页面在 Console 导航里属于哪个分区；`definePage` 校验取值，Host 的 `/entries` 与客户端 `resolveEntryRegister` 把它透传到路由 `meta.section`，未知值被丢弃。
- fd055d2: 修复依赖安全告警：传递依赖 zod 升到 4.6.7 以上、@hono/node-server 升到 2.1.7 以上、qs 升到 6.16.1 以上（经 MCP SDK 引入），rimraf 升到 6.1.4（随之使用已修复的 glob），开发工具链的 minimatch 升到 11.x；新建插件模板的 rimraf 范围同步更新。
- 4e8ba38: `zhin runtime start` 经网关对外服务（ADR 0054 §1 / §3）

  - cli：`zhin runtime start` / `pnpm dev` 的监管进程同时启动网关 HTTP 服务器，监听配置的 `http.port`（含额外端口），经实例传输把请求转发给受监管的实例；不再需要 `--standalone` 就能访问 Console 与 Webhook。
  - gateway：新增子路径 `@zhin.js/gateway/server`（`GatewayHttpServer`、`startGateway`、`runGateway`）；`@zhin.js/gateway/http` 只保留响应工具，实例导入它时不会加载 Node HTTP 栈。网关改用 `@zhin.js/host-http/bridge` 的传输类型，转发失败按错误码映射：实例离线 `503 instance_unavailable`（带 `state`、`Retry-After`）、超时 `504 instance_timeout`、其他 `502 instance_error`。`POST {base}/console/request` 中的 `gateway.*` RPC 由网关处理（载荷在 `data`），其他类型原样转发给实例。经 Console 停止实例或依赖事务进行中，监管进程不会因实例停止而退出。
  - host-http：桥接协议新增过渡消息 `auth.authenticate` / `auth.result` / `auth.state` / `auth.audit`——Console 账号迁到网关（B1.4）之前，由实例解析用户会话与 API 令牌、上报是否已有所有者，网关侧审计写入实例；`createDelegatedAccessProvider` 把它装成网关 TokenRegistry 的访问提供者（未收到上报前按“已有所有者”处理）。没有所有者且未配置 `http.token` 时，网关转发 `{ kind: 'bootstrap', open: true }`。

- cc7a5f9: Console 访问控制迁到网关（ADR 0054 §3 / §7，B1.4）

  - gateway：网关自己打开项目数据库（新子路径 `@zhin.js/gateway/database`，按实例同一规则解析 `database`；SQLite 为 WAL，网关连接遇忙时异步退避重试（5 秒，不使用同步 busy*timeout），超时返回 `503 database_busy` 与 Retry-After，写入都是单语句自动提交），持有 `console*_` 表，本地认证会话、API 令牌与初始化令牌；`{base}/auth/_`、`iam.\*`、`onboarding.update`、初始化向导（切换数据库后网关重连并重启实例）、终端与审计都挂在网关上，没有实例时也能登录与初始化。数据库连接或重连期间按初始化标记失败即关闭。网关运行时另一个进程（`zhin console init`）创建了所有者，网关按初始化标记立即关闭开放 Host 并重读所有者状态，不再等 30 秒的定时刷新。网关接管 `{base}/events`（合并 `gateway.packages.progress`，实例离线时只含网关事件）与 `{base}/gateway/packages/progress`。
  - host-http：桥接协议升到 3：删除过渡消息 `auth.*`；实例上报插件权限目录（`catalog`）与审计条目（`audit`），网关下发 `principal-revoked`，实例关闭该用户的 SSE 与 WebSocket。
  - console-protocol：新增 `GATEWAY_PACKAGES_PROGRESS_PATH`，网关事件说明更新。
  - database：SQLite 文件库总是开启 WAL，新增 `busyTimeoutMs`；未设置同步等待的连接（实例）对事务外语句与 `BEGIN IMMEDIATE` 遇到 `SQLITE_BUSY` 时做有界的异步退避重试（默认 5 秒，`busyRetryMs`），事务默认 `BEGIN IMMEDIATE`，声明 `readOnly` 的事务用 `BEGIN DEFERRED` + `query_only`，网关短暂持有写锁时实例写入不再报错。
  - zhin.js：受监管实例不再安装 Console 账号与终端，只对网关转发的主体授权（`--standalone` 照旧自带）。
  - mcp / a2a：配合实例不再持有 Console 令牌注册表。
  - cli：`zhin console` 经网关模块打开项目数据库。

- 518cd79: 网关 SQLite 连接改为异步遇忙重试（不再用同步 busy_timeout 阻塞事件循环），超时返回 `503 database_busy` 与 Retry-After，认证簿记写入遇忙跳过；事务新增 `readOnly` 选项（SQLite 以 `BEGIN DEFERRED` + `query_only` 开启，不拿写锁）。网关运行时 `zhin console init` / `zhin console user` 经本地套接字由网关自身的初始化与账号服务执行（切换数据库由网关重连并重启实例，所有者状态立即生效），`zhin setup --install` 经 `gateway.packages.install` 安装并显示进度；无网关时保持直连。
- cc7a5f9: 常驻网关与 `zhin start` / `stop` / `restart` / `status` / `logs`（ADR 0054 §5 / §6，B1.6）

  - gateway：`runGateway` 移到 `@zhin.js/gateway/server` 的独立模块；实例崩溃、风暴保护进入 `crashed` 或经 RPC 停止时网关照常运行，只在 SIGINT / SIGTERM、`gateway.shutdown` 或 `--once` 时结束。实例输出总是写入 `.zhin/logs/instance.log`，前台运行时同时回显。新子路径 `@zhin.js/gateway/local`：本地控制套接字 `.zhin/gateway.sock`（Windows 为命名管道，仅当前用户可连接），清理残留套接字、拒绝第二个网关，JSON 行协议（主体 `local`，另有 `gateway.info` / `gateway.shutdown` 与依赖事务进度流），状态文件 `.zhin/gateway.json` 与 CLI 客户端。
  - console-protocol：`gateway.packages.uninstall` 新增 `removeDependency`。
  - cli：`zhin start` 默认后台运行，`--foreground` 前台运行；新增 `zhin stop`、`restart [--gateway]`、`status [--json]`（未运行时退出码 3）、`logs [-f] [-n]`、`update`；网关运行时 `install` / `uninstall` 经网关执行。`zhin runtime start` 保留为前台别名。
  - zhin.js：提示改为 `zhin start`；网关前台运行时实例按交互终端输出。
  - runtime / scaffold-wizard / create-zhin-app：脚本与服务模板（systemd、Docker、PM2）改用 `zhin start --foreground`，README 附 Console 链接。

- e0bc008: 管理网关审查修复：

  - `zhin migrate`：旧的 `"start": "zhin start"`（或 `--daemon`）会改写为前台的 `zhin start --foreground --mode production --no-watch`——`zhin start` 现在默认后台，容器 / PM2 / systemd 会立即退出；迁移校验要求 `start` 带 `--foreground` 或使用 `zhin runtime start`。新增的 `@zhin.js/gateway` 版本按项目 CLI 的发布线推导（CLI 锁在旧发布线时用 `~主.次.0`），`^0.0.0` 占位不再被说成「dependencies 已声明」。
  - 本地控制套接字：`gateway.http.request` 走与 HTTP 相同的路由表（网关自有路由可达，`http.base: /` 正常），只取路径与查询，拒绝含 `\` 的路径与带 body 的 GET，事件流返回「改用 HTTP」；设置了 `ZHIN_CONSOLE_TOKEN` 时由网关按该令牌认证并以其主体执行与审计，`http.token` 不再经套接字发送。大小上限按 JSON 编码后的 UTF-8 字节计（中文不再触发协议错误），超限提示改用 HTTP。Windows 命名管道每次启动带随机名，CLI 校验 `.zhin/gateway.json` 中密钥的握手 HMAC。网关把实际端点（含 `os.tmpdir()` 回退路径）通过 `ZHIN_GATEWAY_SOCKET` 告诉实例，Agent 文件工具与 `bash` 拒绝触及它。
  - 开放 Host：地址未知的请求不再算本机（进程内调用需显式 `inProcess`）；`http.host` 非回环且既无 `http.token` 也无所有者时，网关拒绝启动并提示设置 `HTTP_TOKEN` 或 `zhin console init`。
  - `zhin doctor`：`HTTP_TOKEN` 按行读取（空值不再吞掉下一行），`change-me`、`zhin-local-token` 等弱值告警并可 `--fix` 替换，写入后 `.env` 为 `0600`。
  - `zhin console init`：先校验所有者用户名与密码，再切换数据库、写 `.env`。
  - 前台网关只在自己是终端前台作业时把标准输入交给实例，实例退出 / 崩溃后恢复终端设置；登录辅助提示改为整行输出，不再卡在按行转发里。
  - `gateway.readyTimeout` 在每次启动、重启实例与每笔依赖事务前重新读取，修改后无需重启网关。
  - Console 客户端：依赖事务回滚（`ok: false`）时安装 / 卸载 / 更新 hook 设置 `error`；事务请求的超时随 `gateway.packages.progress` 事件续期，实例启动阶段放宽到最长就绪等待，仍超时则报「结果未知，请核对」。

- 5cd9d3d: 实例监管改为 IPC 控制通道，删除退出码 75 重启路径（ADR 0054 §3，B1.1）

  - host-http：新增 `@zhin.js/host-http/bridge`，定义控制通道协议（`ready`、`restart-request`、`shutdown`，带协议版本）与实例侧 `openInstanceControlChannel`；只有网关启动的子进程（带 `ZHIN_RUNTIME_CHILD` 标记）才打开控制通道，测试框架或进程管理器建立的 IPC 通道不会被误当作网关。
  - gateway：`InstanceSupervisor` 取代 `NativeTypeScriptSupervisor`——advanced 序列化 IPC、`ready` 握手与版本校验、先优雅停止再 SIGTERM / SIGKILL、按请求重启、崩溃退避与重启风暴保护；`InstanceLogCollector` 采集实例日志（内存环形缓冲 + 按大小轮转的 `.zhin/logs/instance.log`）；`zhin runtime start` 经 `runSupervisedInstance` 启动。删除 `planRespawn`、`processRestartExitCode`、`ZHIN_SUPERVISOR_PID` 与孤儿看门狗（网关包尚未发布，删除不算破坏性变更）。
  - zhin.js：实例启动完成后发 `ready`，收到 `shutdown` 时停止，重启（Console、聊天、依赖变更、自我变更）改为向网关发 `restart-request`；网关断开时实例自行停止，不再残留进程；未受监管时的重启请求只停止实例、不强制退出进程（嵌入方可通过 `exit` 选项接管退出）。
  - cli / runtime / agent：相应更新启动参数、自我变更生效与文档说明。

- c2bbdcf: 三级功能配置（ADR 0050）：插件配置按「全局 ← 适配器 ← 账号」合并，覆盖写在插件配置块的 `overrides.adapters.<别名>` / `overrides.endpoints.<别名>/<账号>` 里；上级禁用锁定下级，`null` 清空、数组整体替换。消息分发、中间件与 Agent 工具按目标账号的启用状态门禁；Console 新增 `feature.*` RPC 读写各层配置。

  **破坏性变更**

  - `overrides` 成为插件配置的保留键（与 `commandNamespace`、`disabledCommands` 一样由框架注入 Schema）；原来把 `overrides` 当普通字段的插件需要改名。
  - `PluginSetupContext` 新增必需成员 `configFor(target)` 与 `isEnabledFor(target)`；自行构造或实现该接口的代码（测试替身等）需要补齐。

  **迁移步骤**

  1. 检查插件 Schema 里是否有名为 `overrides` 的字段，有则改名并迁移配置。
  2. 自建的 `PluginSetupContext` 替身补上 `configFor` / `isEnabledFor`（可直接返回全局配置与 `true`）。
  3. 需要按账号区分配置时，在插件 Schema 字段上声明 `x-zhin-config.levels`，再在 Console 功能页或配置文件 `overrides` 里填写。

- 518cd79: README 更新为 `zhin start` 网关启动模型与 Console 初始化流程（修正 zhin.js README 中的端口为 8068），新增网关升级指南链接。
- 5cd9d3d: 引导服务核心（ADR 0053，B2）

  - gateway：新增 `@zhin.js/gateway/onboarding`——引导状态（`.zhin/onboarding.json`，原子写入，自动识别已配置的数据库、适配器、AI 与所有者）、`OnboardingService`（`status` / `markStep` / `complete`）、按 scaffold-wizard 目录生成的安装白名单、`authorizeInstall`（无所有者时只允许装数据库驱动，之后需要 `plugin.manage`；包名 / 版本 / dist-tag 严格校验），以及经依赖事务安装、流式输出事件、失败回滚。
  - cli：`zhin setup` 新增非交互参数 `--adapter`（可重复）、`--enable-ai`、`--skip-ai`、`--skip-adapters`、`--install`、`-y`，记录引导步骤并与 Console 走同一安装服务；`zhin console init` 记录第 1–2 步。
  - scaffold-wizard / create-zhin-app：共用 `buildDefaultAdapterSetup`；可以只启用 AI 而暂不配置模型 Provider。

- 0e35afd: 发版收尾：功能与文档对齐网关、访问控制的新语义。

  - `zhin migrate` 与 `zhin runtime migrate` 的 cutover 把项目的 `zhin.js`、`@zhin.js/cli`、`@zhin.js/gateway` 同批放进 `dependencies`：只写在 `devDependencies` 的连同版本挪过去，重复项删除；缺少网关时补上（CLI 用 `latest` 等标签时沿用同一标签，否则用与当前 CLI 同批发布的版本范围）。插件包（无项目配置 / 公开发布包）的 CLI 仍是开发依赖。
  - `zhin console init` 新增 `--database-password-stdin`（标准输入第一行；与 `--password-stdin` 同用时第二行是所有者密码），三种数据库密码来源只能选一个；`--database-password <值>` 保留但帮助与文档标为不推荐，使用时打印警告。
  - 脚手架生成的 `.env` / `.env.example` 把 `HTTP_TOKEN` 注释改为「初始化令牌：仅在创建首个所有者之前有效」，自动化改用账号签发的 API 令牌。
  - 文档：插件安装、更新、卸载统一写为网关 `gateway.packages.*`（实例内的 `plugin:install | update | uninstall` 已删除）；MCP / A2A 鉴权改为 `mcp.token` / `a2a.token`，或全局持有 `mcp.access` / `a2a.access` 的账号签发的 API 令牌，`http.token` 不再作为协议凭据（中英）；示例 `full-bot` 改用 `MCP_TOKEN` / `A2A_TOKEN`，各示例把 CLI 与网关放进 `dependencies`。

- Updated dependencies [1a5c569]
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
- Updated dependencies [5120367]
- Updated dependencies [fd055d2]
- Updated dependencies [fd22375]
- Updated dependencies [4e8ba38]
- Updated dependencies [cc7a5f9]
- Updated dependencies [518cd79]
- Updated dependencies [4e8ba38]
- Updated dependencies [cc7a5f9]
- Updated dependencies [f8bf684]
- Updated dependencies [9f4b996]
- Updated dependencies [4e8ba38]
- Updated dependencies [e0bc008]
- Updated dependencies [3fcfc0e]
- Updated dependencies [5cd9d3d]
- Updated dependencies [5cd9d3d]
- Updated dependencies [e0f857e]
- Updated dependencies [c2bbdcf]
- Updated dependencies [518cd79]
- Updated dependencies [5cd9d3d]
- Updated dependencies [f8bf684]
- Updated dependencies [5cd9d3d]
- Updated dependencies [0e35afd]
- Updated dependencies [f8bf684]
- Updated dependencies [1e54b1e]
- Updated dependencies [a7c31a6]
  - @zhin.js/gateway@1.1.1
  - @zhin.js/console-protocol@1.2.0
  - @zhin.js/logger@1.1.3
  - @zhin.js/host-http@1.2.0
  - @zhin.js/pagemanager@1.1.25
  - @zhin.js/scaffold-wizard@1.1.19
  - @zhin.js/plugin-runtime@1.2.0
  - @zhin.js/runtime@1.2.0

## 1.1.32

### Patch Changes

- 0d76a7c: Overhaul Console interactive workbenches, platform-specific adapter account onboarding/login flows, DeclarativePageView visual/interactive capabilities, and official utility plugin Console pages.
- Updated dependencies [0d76a7c]
  - @zhin.js/adapter@1.1.32
  - @zhin.js/core@1.1.60
  - @zhin.js/runtime@1.1.21

## 1.1.31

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
  - @zhin.js/pagemanager@1.1.24
  - @zhin.js/host-http@1.1.17
  - @zhin.js/ai@1.1.54
  - @zhin.js/core@1.1.59
  - @zhin.js/plugin-runtime@1.1.23
  - @zhin.js/runtime@1.1.21
  - @zhin.js/scaffold-wizard@1.1.18
  - @zhin.js/adapter@1.1.31
  - @zhin.js/command@1.1.17
  - @zhin.js/component@1.1.16
  - @zhin.js/feature-kit@1.1.15
  - @zhin.js/middleware@1.1.16
  - @zhin.js/permission@1.1.15
  - @zhin.js/prompt-section@1.1.15

## 1.1.30

### Patch Changes

- cbf1fb1: Unify Console page blueprints (`definePageBlueprint`, `defineAdapterPage`, `defineCommentReviewPage`, `projectBlueprintToImCard`, `projectBlueprintToCliPanel`) into `@zhin.js/console-contract` and `@zhin.js/page`, add zero-esbuild pure Blueprint synthesis + static client bundle mounting to `@zhin.js/pagemanager`, remove `@zhin.js/client` (React 19) and `.tsx` from all 30 server-side plugins and adapters (including `bilibili` and `juejin`), and remove legacy Era-1 Koa `PageManager` code.
- 008ccad: Consolidate fragmented IM micro-packages (`@zhin.js/interaction` into `@zhin.js/im-contract`, `@zhin.js/ai-provider` into `@zhin.js/ai/provider`, and `@zhin.js/config-file` + `@zhin.js/isolate` into `@zhin.js/runtime`), and expose `zhin.js/schedule` convenience subpath.
- a1f1028: Sink runtime, HTTP, IM, database, inference, and agent host installers from `@zhin.js/cli` into their owning runtime packages (`@zhin.js/runtime`, `@zhin.js/host-http`, `@zhin.js/core/runtime`, `@zhin.js/agent/runtime`), extract the canonical `executeInboundTurnSpine` with `InboundTurnRecord` in `@zhin.js/core/runtime`, and unify `ZhinAgent.hostMailbox`, `AgentTurnIngressRoute`, and `EngagementJournal` onto a single Actor/Mailbox runtime spine.
- 3b2c7dc: Migrate stored API-key material fingerprints from the legacy sha256 form to the scrypt form introduced in 1.1.29 before authorization compares them, so an unchanged API key (including `env://` keys) is no longer treated as an identity change and locked in `reauthorize`. Rows already locked by the algorithm change are restored when the current environment key is exactly the one fingerprinted; real key rotations stay locked.
- Updated dependencies [cbf1fb1]
- Updated dependencies [008ccad]
- Updated dependencies [a1f1028]
- Updated dependencies [5419b88]
  - @zhin.js/pagemanager@1.1.23
  - @zhin.js/ai@1.1.53
  - @zhin.js/command@1.1.16
  - @zhin.js/core@1.1.58
  - @zhin.js/im-contract@1.1.13
  - @zhin.js/runtime@1.1.20
  - @zhin.js/scaffold-wizard@1.1.17
  - @zhin.js/plugin-runtime@1.1.22
  - @zhin.js/host-http@1.1.16
  - @zhin.js/adapter@1.1.30
  - @zhin.js/component@1.1.15
  - @zhin.js/feature-kit@1.1.14
  - @zhin.js/middleware@1.1.15
  - @zhin.js/permission@1.1.14
  - @zhin.js/prompt-section@1.1.14

## 1.1.29

### Patch Changes

- 8de6080: Recognize adapter encryption keys and app/verification tokens in the shared configuration sensitivity check. Mask these fields in default project reads and conflict evidence, and reject chat reads and writes. Explicit administrator reveal and ordinary token-budget fields retain their existing behavior.
- c563f3b: ADR 0048 H3 PR-2: every IM / ZhinAgent turn is a Mail turn of a long-lived host Mailbox. Same-session admission (#725), the ADR 0038 merge / danmaku windows, stale-reply checks and supersede are now the harness inbox policy; scene-event wakes post one event Mail on the scene lane. The mid-turn delivery API is `harness.deliver` (`open` is the same call). `TurnAdmissionGate`, `InboundTurnQueue` and `harness.attach` are removed.

  **Breaking config rename:** `ai.agent.inboundQueue` is now `ai.agent.mailbox` (same `groupMode` / `ttlMs` / `maxQueuedTurns` / `merge` / `live` fields; `coalesceWindowMs` is dropped). A config that still sets `ai.agent.inboundQueue` fails startup validation with a migration message.

- bf00459: ADR 0048 H3 PR-3 (closes #1179): due timers become `timer` Mail on the host Mailbox (lane `timer:<jobId>`). `TimerScheduler` + `createTimerMailDueHandler` replace `ScheduleJobEngine` / `JobWorker` / `job-scheduler` / `job-utils`. Kernel `ScheduleEngine` remains the clock; N retries / dead-letter stay a projection over `ScheduleExecutionQueue`. Event ingress triggers timer / event Mail. Eval Gap A `deliverTimerMailInbound` is real; harness-timer-\*×4 unskipped.

  **Breaking removals:** `ScheduleJobEngine`, `JobWorker`, and the `assistant.queue` config key. A config that still sets `assistant.queue` fails startup with a migration hint (retries are internal to `TimerScheduler`; Mailbox policy stays under `ai.agent.mailbox`).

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

- 8de6080: Refresh OAuth credentials on demand near expiry using a lifetime-bounded window. Persist account-wide rate-limit cooldowns, preserve normalized token response facts, and retain encrypted recovery material for interrupted exchanges without automatically replaying refresh tokens or authorization codes.
- aa41889: Upgrade official business plugins with declarative Console pages & AI skills/tools, decompose core monolith modules, and polish scaffolding DX:

  - **Official Plugin Ecosystem Upgrade**: Add declarative Console pages (`pages/index/index.ts`), `definePluginConsoleRpc` handlers (`src/console.ts`), and progressive-disclosure AI skills/tools (`skills/<name>/tools/`) across `@zhin.js/plugin-ledger`, `@zhin.js/plugin-reminder`, `@zhin.js/plugin-rss`, `@zhin.js/plugin-calendar`, `@zhin.js/plugin-group-suite`, `@zhin.js/plugin-content-moderation`, `@zhin.js/process-monitor`, and `@zhin.js/plugin-game-hub`.
  - **Core Monolith Decomposition**: Decompose 9 core monolith modules (`agent-core-run.ts`, `full-agent-turn-engine.ts`, `ingress-route.ts`, `request.ts`, `root-runtime.ts`, `account-runtime.ts`, `page-renderer.ts`, `console-rpc.ts`, and `console-rest-pages.ts`) into cohesive, acyclic submodules (`< 620` lines each) while preserving 100% of public exports.
  - **Scaffolding & First-Screen DX**: Upgrade `create-zhin-app` and `@zhin.js/scaffold-wizard` to generate declarative `ConsolePageBlueprint` homepages and `definePluginConsoleRpc` status/ping endpoints in both `zh-CN` and `en`; upgrade `zhin new` (`@zhin.js/cli`) to include `pages/` and compile progressive-disclosure tools under `skills/**/tools/` and `agents/**/tools/`.

- 8de6080: Preserve complete environment-default API key expressions as private encrypted sources during migration and explicit credential repair. Resolve them through the Host environment store only at authorization, keep fallback values out of public metadata, and preserve account identity checks when resolved credentials change.
- 8de6080: Expose read-only discovery availability from each exact held Provider Driver declaration. The Console can show model discovery only when the Driver implements it, without probing a provider or reading credentials during metadata requests.
- Updated dependencies [3a8504b]
- Updated dependencies [6347b19]
- Updated dependencies [5ec4728]
- Updated dependencies [d3a297d]
- Updated dependencies [c563f3b]
- Updated dependencies [bf00459]
- Updated dependencies [6163abc]
- Updated dependencies [fed2c27]
- Updated dependencies [bc6ccb1]
- Updated dependencies [72b5a12]
- Updated dependencies [8de6080]
- Updated dependencies [8de6080]
- Updated dependencies [8de6080]
- Updated dependencies [aa41889]
- Updated dependencies [8de6080]
  - @zhin.js/harness@1.0.1
  - @zhin.js/ai@1.1.52
  - @zhin.js/runtime@1.1.19
  - @zhin.js/core@1.1.57
  - @zhin.js/console-protocol@1.1.14
  - @zhin.js/pagemanager@1.1.22
  - @zhin.js/plugin-runtime@1.1.21
  - @zhin.js/database@1.1.7
  - @zhin.js/schedule@1.1.4
  - @zhin.js/im-contract@1.1.12
  - @zhin.js/adapter@1.1.29
  - @zhin.js/middleware@1.1.14
  - @zhin.js/host-http@1.1.15
  - @zhin.js/command@1.1.15
  - @zhin.js/component@1.1.14
  - @zhin.js/feature-kit@1.1.13
  - @zhin.js/scaffold-wizard@1.1.16
  - @zhin.js/config-file@1.1.13
  - @zhin.js/permission@1.1.13
  - @zhin.js/prompt-section@1.1.13

## 1.1.28

### Patch Changes

- 299863a: ADR 0044 C3: runtime consumers read capabilities instead of platform names. Scene facts (group info, member profile) are queried where the profile declares `scene.groupInfo` / `scene.memberProfile`; activity feedback (reaction, typing, status message, refresh interval, quote-only delivery) follows `feedback`, `actions.reaction` and `delivery.proactive` and the per-platform table is gone; large inline media is spooled only where `delivery.spool` is declared; the sandbox ingress and its console shell follow a new additive `runtime.sandbox` capability. `defineAgentTool` and Skill frontmatter accept `requiresCapabilities` (for example `actions.mute`), evaluated against the per-turn `TurnCapabilities`, so moderation tools disappear when the Bot is not an administrator and return when it is; the icqq/qq keyword boost in tool selection is removed and the icqq group-admin tools are tagged. The `icqq` command-line special case in the exec policy is now a generic `registerSensitiveExecCommand` rule registered by the icqq plugin. `EndpointCapabilities` gains a serializable per-kind `kinds` view. Adapters without a profile keep their previous behaviour (their derived profile also reads the management ports they implement).
- aaa93d7: ADR 0044 C1: adapter capability profile spec. `defineAdapter({ profile, resolveCapabilities })` declares seven capability groups (messaging, scene, actions, events, feedback, delivery, prompt) per conversation kind with inheritance from `default`, validated at definition time. `resolveTurnCapabilities` merges the sections and narrows them (Bot role, mute state, passive window, and the adapter's narrow-only patch), and the IM ingress attaches the result to the turn input as `platformCapabilities` (`has` / `get`). A declared action without its management/control port fails at assembly. Adapters without a profile get a conservative one derived from `capabilities`, `operations` and `segments`; `segments` and `liveDanmaku` remain as aliases. No behaviour change for existing adapters.
- 9e6d70d: Ambient engagement no longer drops a burst that lands inside `judgeIntervalMs`: it waits for the window to end on the same ticket (a newer message still supersedes it), re-checks cooldown, hourly cap and conversation state, then judges the latest messages. Previously such a burst was skipped with `judge_interval` and never re-judged unless someone spoke again.
- 3ac06aa: 补全聊天配置标量数组的 tuple 各位置、尾部及实际值校验，拒绝对象或嵌套数组绕过，同时保留正常标量 tuple 和已有权限范围。
- bd524d1: **行为变更：Host 未运行时 `zhin config get|set|unset|list` 现在以退出码 7 失败，不再静默写本地文件；离线操作需显式加 `--offline`。**

  `zhin config get|set|unset|list` 默认连接运行中的 Host（`config:get-project` / `config:patch-project`）；新增 `--offline` 显式本地保存（与 Host 相同的 patchProject 校验，不启动 Runtime）、`--host` / `--token-env` 连接选项（推导地址时通配监听 `0.0.0.0` / `::` 改连 loopback）、`unset` 子命令（`delete`/`del` 为别名）、按 Schema 脱敏读取与 `--reveal`，以及公开退出码 0/3/4/5/6/7。写请求发出后只有 Host 的权威拒绝（HTTP 400 且回显 requestId）才算未保存，网关 502/504 等一律为结果未知（6），并输出 `requestId` / `expectedRevision` 供核对。新增 full-scope `config:get-project` RPC，读取失败不回显原始错误；`config:patch-project` 保存后事件发布失败不再变成拒绝。

- 66af7f7: 可信项目补丁（`config:patch-project`，即 `zhin config set/unset`）的冲突回显在 Schema 无法证明安全的分支下整体打码：`if`/`then`/`else`、`not`、`contains`、`dependencies`/`dependentSchemas`、`unevaluated*`、动态引用、嵌套 `$id` 资源与非本地 `$ref` 不再回显原值，与聊天字段策略的证明边界一致；`config get`/`list` 读取打码规则不变。新增 Console + CLI + IM 跨入口集成回归（三方 CAS、离线保存后 Console 应用、生效结果未确认的一致性）。
- 126ae99: 新增可信项目配置补丁 `config:patch-project`（仅 full 权限，Demo 写入黑名单）：与 `config:patch` 共用单次修订 CAS、整份候选校验与按组生效链，跨分组一次提交；页面 `config:patch` 与 `HOST_CONFIG_PATCH_PATHS` 白名单保持不变。项目补丁拒绝写入 `configVersion` / `plugins` / `disable_plugins` / 根插件 `plugin` 及未声明实例（结构化 `invalid`），冲突回显中的秘密、writeOnly、`${…}` 引用与疑似凭据键一律遮蔽；提交确认丢失返回结构化 `unconfirmed`，不重试、不回滚。
- 8690751: 修复项目配置默认读取与深层 Schema 引用的脱敏遗漏，并修复聊天配置字段展示上限阻断精确写入、特殊字段路径无法按展示结果使用的问题。
- 5d26486: 新增 Bot 主人私聊配置指令 `config fields|get|set|unset`（别名 `配置`）：入口按适配器——仅接收消息的同一适配器实例上任一已配置端点的 `master`（端点级，未设置时继承插件级）在私聊中可用，其他适配器与 `ai.trigger.masters` 首版不认；授权后字段范围按项目——全项目聊天安全叶子字段加 Host 白名单 `HOST_CONFIG_PATCH_PATHS`（任一合法主人可管全局，不限于授权适配器所属插件）。拒绝权限字段（包含/前后缀匹配，如 `adminIds`、`whitelist`、`bypassMasters`）、`endpoints[*].id|name` 身份重映射、敏感字段与声明写入，`set` 不得写入新的 `${…}`/`env://` 引用，只读写单个叶子字段，复用项目补丁的单次 CAS 与按组应用（Refs #1139 P2）。
- 4fe49b5: 支持配置按需生效：分离保存与有效版本，独立变更先应用，账号资料更新保留连接，模型按回合使用确定版本；Console 返回结构化应用结果。监听改为仅显式 --watch 启用，开发模板显式选择源码和配置监听。

  自变更消费配置应用回执，避免已处理配置被二次重载；持久化本次写入修订和应用结果，未知结果或修订冲突时停止自动续作并保留现场，恢复不会覆盖未经本次变更确认的配置。

- 509902b: ADR 0038 R0-fix (#1133): mergeable group wakes (plain-text `@bot` from non-master members, merge window on) now wait in the shared scene Session, so two people `@`-ing the Bot in one group are answered by one merged turn again. Masters, DMs, prefix/commands, stop words, `clear`, media/quote/forward and `merge.enabled: false` keep their #1104 personal Session. A stop word also stops the sender's merged scene turn.
- 0315ba0: 用统一的 Service／Account／Profile 运行时替换旧 Provider／Catalog 选型入口；支持 Host 订阅账号、固定模型、结构化决策多用途与动态持久选择。命令、工具及委派任务绑定真实 operation／generation，权限、配额与取消不通过全局最新对象传递。

  新增显式导入与恢复 journal、只读预览及旧 Session 完整身份绑定；向导单独生成 ai.plan.yml。旧插件接口需要与本次配套 patch 一起迁移，最低版本／旧支持上限与恢复流程见 docs/ai/provider-upgrade.md。本声明不表示版本已经发布，不执行版本提升、登录、真实模型调用、迁移用户数据或部署。

- d086ff3: Add optional display-only Provider support metadata. Mark Claude subscription and Antigravity as experimental, and disclose that Codex has no explicit OpenAI authorization for third-party clients. Project only declared public support fields into exact held Driver and deployment views; registration, authentication, permissions and inference behavior remain unchanged.
- be5c36e: 自变更跨 #1146 升级：旧版本遗留的 `applying` / `verifying` 记录若带配置补丁但缺少 `configRevision`，恢复时不再自动续作（无论是否存在配置快照或配置端口，回滚前即停止，不改动任何文件），记录转为 `failed` 并保留现场等待人工核验（补充回归测试）。配置回执出现 `restart-pending` 分组但保存结果 `restartRequired` 不为 true 时，按 `unconfirmed` 处理。文档说明 `change_config_unconfirmed` / `change_config_superseded` 下记录为 `failed`、决策事件 outcome 保持 `defer`。
- 5d12234: Self-change approval visibility follow-up (#1142): IM diff excerpts redact secret-like `key = value` / `key: value` assignments (`redactSecretAssignments`, `isSecretLikeKey`; prompt-like config paths use `isPromptPayloadKey`) and keep content lines that look like file headers; line-ending-only changes are marked; an unreadable rollback snapshot is reported instead of diffing the disk. `plugin.root.self-change-detail` returns every trial check (each redacted), redacts config values without hitting the depth limit, and no longer carries an unredacted `change.trial`.

  The Console detail diff (`files[].diff`) now goes through the same secret-assignment redaction as the IM excerpt; the scanner skips escaped quotes and redacts unquoted values past spaces (up to `,` `;` `)` `]` `}` or the line end). The nested `change.trial` is allow-listed to the documented trial fields, and `change.error` / trial check messages are redacted with the audit masking plus secret assignments.

- 44a6456: Self-change approval visibility (#1142, ADR 0040 F3): `buildSelfChangeDetailDiff` / `selfChangeDiffExcerpt` / `skippedTrialChecks` in `@zhin.js/agent`; self-change approval cards now carry a bounded diff excerpt (≤ 40 lines / 2 KB) and the skipped check names, also after `restore()`. The CLI host adds the `plugin.root.self-change-detail` Console RPC (`ops:approve` only: per-file unified diff ≤ 64 KB, redacted config values, full trial checks) and shows the excerpt plus a blind-approval warning on the IM card; `plugin.root.tool-approvals` drops the excerpt from its read-only list.
- 8be6c23: Preserve actual model error/aborted terminals, observed partial results and accumulated usage across standalone Agent tasks. Subagents and deferred workers now report those terminals as errors, and Workroom planning rejects failed responses before parsing JSON. Cancellation retains the caller's original rejection reason and exposes a copied interruption snapshot without retrying tools or changing continuation policies.

  Update synchronous subagent callers to read `spawnSync()`'s structured status/result/toolCalls/terminal outcome instead of a string. The built-in waiting tool reports the actual outcome without exposing routing metadata. A failed deferred re-completion now reaches existing main-agent failure gates, which can stop segment continuation that previously proceeded after the hidden error.

- Updated dependencies [b249e5e]
- Updated dependencies [57661f6]
- Updated dependencies [cbd3f14]
- Updated dependencies [299863a]
- Updated dependencies [aaa93d7]
- Updated dependencies [9e6d70d]
- Updated dependencies [bd524d1]
- Updated dependencies [126ae99]
- Updated dependencies [4fe49b5]
- Updated dependencies [b652db3]
- Updated dependencies [0315ba0]
- Updated dependencies [d086ff3]
- Updated dependencies [8be6c23]
  - @zhin.js/core@1.1.56
  - @zhin.js/adapter@1.1.28
  - @zhin.js/im-contract@1.1.11
  - @zhin.js/plugin-runtime@1.1.20
  - @zhin.js/ai@1.1.51
  - @zhin.js/runtime@1.1.18
  - @zhin.js/host-http@1.1.14
  - @zhin.js/console-protocol@1.1.13
  - @zhin.js/feature-kit@1.1.12
  - @zhin.js/database@1.1.6
  - @zhin.js/command@1.1.14
  - @zhin.js/component@1.1.13
  - @zhin.js/middleware@1.1.13
  - @zhin.js/scaffold-wizard@1.1.15
  - @zhin.js/workroom@0.0.16
  - @zhin.js/pagemanager@1.1.21
  - @zhin.js/config-file@1.1.12
  - @zhin.js/permission@1.1.12
  - @zhin.js/prompt-section@1.1.12

## 1.1.27

### Patch Changes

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

- 3c1912f: Restore legacy Sandbox streaming history updates while preserving revision precedence, creation order, recall boundaries and browser-cache provenance. Report empty QQ send plans as not sent before any platform call.

  Seek past completed conversation-history backfill batches instead of re-scanning the migrated prefix. Preserve original event data, retention and compatible older writers.

  Report terminal provider quota and billing failures after publication without regeneration, and isolate synchronous diagnostic failures from provider outcomes and retry/fallback decisions.

- 032dc96: Only replay a failed scheduled task when its actual tool calls can be proven safe to repeat. Preserve committed or unknown effects, original attempt results and canonical delivery receipts instead of retrying the whole task after an observation or notification failure.

  Add generation-owned execution history for run times, attempts, basic progress, final output and separate delivery outcomes. Use the configured file or SQL backend, retain a UTC calendar month, and expose full-scope Console read and expired-history cleanup endpoints. Deleted task definitions do not delete their execution history; unfinished records are shown as unsettled or interrupted without automatic recovery.

  Keep observation writes independent of business execution. Coalesce snapshots through one bounded owner, including audit and optional activity projections. At most 128 completed runs / 16 MiB of unpersisted terminal snapshots are retained, including an in-flight snapshot; oversized or overloaded records produce visible recording gaps and never replay work. Shutdown does not wait indefinitely for an unabortable observation write.

  The optional internal Tool effect reporter grants no authority and does not require a plugin API floor change. Existing tools continue to work without it; undeclared effect safety is not inferred from their names or returned text. The Console execution-history UI requires the corresponding new Host endpoints; this changeset does not publish or deploy either application.

- 1d5b869: MySQL schedule-history indexes no longer put a 128-character prefix on VARCHAR(64) `id` / `run_id` columns (that raised `ER_WRONG_SUB_KEY`). Keep the prefix only on unbounded TEXT `job_id`.
- Updated dependencies [b88e988]
- Updated dependencies [c15cef9]
- Updated dependencies [b0c02a2]
- Updated dependencies [af8f803]
- Updated dependencies [26fda97]
- Updated dependencies [976886c]
- Updated dependencies [3c1912f]
- Updated dependencies [032dc96]
  - @zhin.js/adapter@1.1.27
  - @zhin.js/im-contract@1.1.10
  - @zhin.js/core@1.1.55
  - @zhin.js/ai@1.1.50
  - @zhin.js/scaffold-wizard@1.1.14
  - @zhin.js/middleware@1.1.12
  - @zhin.js/plugin-runtime@1.1.19
  - @zhin.js/runtime@1.1.17
  - @zhin.js/workroom@0.0.15
  - @zhin.js/pagemanager@1.1.20
  - @zhin.js/host-http@1.1.13
  - @zhin.js/command@1.1.13
  - @zhin.js/component@1.1.12
  - @zhin.js/config-file@1.1.11
  - @zhin.js/feature-kit@1.1.11
  - @zhin.js/permission@1.1.11
  - @zhin.js/prompt-section@1.1.11

## 1.1.26

### Patch Changes

- Updated dependencies [5e878ba]
  - @zhin.js/pagemanager@1.1.19
  - @zhin.js/runtime@1.1.16

## 1.1.25

### Patch Changes

- 7629ed8: 修复 Console Host 页面路由（如 `/sandbox`）返回 503：`topology.resolve()` 现在在 `runView` 视图租约内调用。
  Fix Console Host page routes (e.g. `/sandbox`) returning 503 by resolving the route inside the `runView` lease.

## 1.1.24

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

- f8505b0: Persist Console conversation names and runtime configuration in the Host database, scoped to the live Sandbox endpoint and its server-owned user. Add full-scope reads and revision-checked writes without migrating browser caches or changing canonical message history.
- f8505b0: Expose a read-only projection of current conversational prompts for the live Sandbox connection. Recover only delivered, unanswered prompts bound to the original scene, subject, deadline and active generation; answers continue through the existing single-settlement IM interaction path.
- fc33495: master 私聊审批改为先问人：`masterShell: isolated` 不再把审批强制成 `auto`，新增 `ai.agent.masterShellApprovalMode`（默认 `ask`，可选 `auto` / `inherit` 沿用 `execApprovalMode`）；master 私聊中自动审核拒绝会转问 master；群管冷却不再作用于私聊；拒绝提示与安全提示词要求在 master 私聊里请求批准而不是放弃。
- 2c3610a: Add owner-scoped personal AI Sessions and a closed model policy hierarchy. Compile legacy providers and bindings into immutable, revision-leased connection/model/preset invocations while keeping Agent tool authority separate.

  Provide authenticated personal model management, encrypted Host-private credentials, public HTTPS transport with DNS pinning and same-origin redirects, and persistent per-Session model selection. Deployment tasks and summaries retain deployment model authority. Preserve legacy history and configured perception fallback chains. Keep every chat turn on its selected model, including legacy configuration, while retaining same-model retries.

  Extend trusted Host generation leases to resolve Root-private resources without publishing them in snapshots or child Plugin Scopes.

- f8505b0: Recover completed Sandbox output from the existing journal with separate scoped delivery facts. Preserve confirmed, partial and unknown delivery, including interrupted final projection, without resending output or changing journal retention. Read results in pages of fifty; media recovery stores authorized URL references rather than bytes.
- f1d4d66: Record the authorized target of successful file writes and edits in their tool settlements. Project file links through the current Host's existing file-manager policy, so Console can open the actual file without inferring its identity from raw model arguments or tool output text.
- Updated dependencies [2c3610a]
- Updated dependencies [a9f4e48]
- Updated dependencies [6749002]
- Updated dependencies [c7944a5]
- Updated dependencies [f8505b0]
- Updated dependencies [fc33495]
- Updated dependencies [2c3610a]
- Updated dependencies [4949b90]
- Updated dependencies [4c05a4e]
  - @zhin.js/adapter@1.1.26
  - @zhin.js/feature-kit@1.1.10
  - @zhin.js/command@1.1.12
  - @zhin.js/middleware@1.1.11
  - @zhin.js/core@1.1.54
  - @zhin.js/plugin-runtime@1.1.18
  - @zhin.js/runtime@1.1.16
  - @zhin.js/host-http@1.1.12
  - @zhin.js/scaffold-wizard@1.1.13
  - @zhin.js/ai@1.1.49
  - @zhin.js/pagemanager@1.1.18
  - @zhin.js/component@1.1.11
  - @zhin.js/prompt-section@1.1.10
  - @zhin.js/workroom@0.0.14
  - @zhin.js/config-file@1.1.10
  - @zhin.js/permission@1.1.10

## 1.1.23

### Patch Changes

- c58c589: Group deferred tools by their canonical plugin or MCP server instead of installation paths. Omit already represented delivered text and ledger facts only from the current model projection, preserving full history and restoring facts when their covering reply leaves the active context. Allow tools to declare a synchronous, read-only availability predicate before turn disclosure, with execution-time checks remaining authoritative.

  Preserve every confirmed platform message identity across Agent replies and ICQQ split sends. Give each bubble its own stable single-message alias while retaining the reply's ordered association; preserve confirmed prefixes on partial delivery without retrying or inventing unknown message IDs.

- Updated dependencies [6345a38]
- Updated dependencies [ff3efe7]
- Updated dependencies [c58c589]
  - @zhin.js/adapter@1.1.25
  - @zhin.js/ai@1.1.48
  - @zhin.js/core@1.1.53
  - @zhin.js/im-contract@1.1.9
  - @zhin.js/runtime@1.1.15
  - @zhin.js/workroom@0.0.13
  - @zhin.js/pagemanager@1.1.17

## 1.1.22

### Patch Changes

- 05dded3: Release gate: `versionCandidate` no longer treats pure leftover changeset deletions as a generated version tree, so private-package-only entries cannot deadlock publish after a version PR.

## 1.1.21

### Patch Changes

- e0f991c: ADR 0039 slice A: add the `ai_group_rules` table and `AiGroupRules` store for dynamic group-ops rules — `draft → pending → active` with `rejected` / `expired` / `disabled` side states, optimistic `revision`, a canonical `content_hash` (any edit returns to draft), at most one active rule per group and trigger (approving a new one supersedes the old), and 24 h approval expiry. Adds audit kinds `group_rule` / `rule_enforcement` and the `rule_*` reason codes. Storage is bounded: per-field limits, at most 20 open drafts per group, terminal rows lose their summary immediately and are deleted after 30 days or beyond 50 per group (on startup and hourly). No behaviour change yet: drafting tools, approval cards and the executor land in later slices.
- 8846d5d: ADR 0039 slice B: group owners and admins can now set group moderation rules. A new `rule_draft` tool (`risk: safe`, group chats only) turns "remind advertisers first, then mute for 10 minutes" into a rule and submits it for approval; it refuses anyone who is not the group owner or an admin (by the live platform role on the message) and records `rule_draft_forbidden`. Each submitted rule posts a preview card to its group (trigger, ladder, durations, cool-down, exemptions and a short `content_hash` code), gated by the control plane. In the group, the owner/admins (plus `toolHardGate.imApproval.approverIds`) answer with `/rule approve <code>` / `/rule reject <code>` / `/rule disable <code|trigger>`, and anyone can list rules with `/rules`; the code changes whenever the rule changes, so an old card can't approve new content. The Console gets `plugin.root.group-rules` / `group-rule` (read, `control:read`), `group-rule-create` / `group-rule-disable` (`control:write`) and `group-rule-approve` / `group-rule-reject` (`ops:approve`). `AiGroupRules` gains `onTransition` listeners and `recordDraftForbidden`. No new disk state: rules use the existing bounded `ai_group_rules` table. Rules are not enforced yet; the executor lands in slice C.
- 8c85a2b: ADR 0039 slice C: approved group rules are now enforced. A new host-side `GroupRuleEnforcer` (reached through `AgentTurnIngressRoute.enforceGroupRule`) takes a reported violation and runs the current stage of the group's active rule for that trigger: `remind` / `warn` send a template reminder that @-mentions the member (control plane + session profile gated, optional recall of the original message); `mute` runs automatically with **no approval card**, using the rule's approval as the hard-gate approval (`ToolHardGate.checkPreApproved` now accepts `source: 'rule'`, reports `rule_hash_mismatch` for a tampered rule, and passes `ops_cooldown` when the gate has one), still stopped by `emergency_stop` / `read_only`; `suggest_kick` never kicks by itself — it raises a fresh `member` hard-gate card (deduplicated by `ops_cooldown`) and kicks only after a human approves. Owners/admins and whitelisted members are skipped (`rule_hit_exempt`); when the bot cannot moderate, it records `rule_hit_bot_not_admin` and tells the group once a day. Every hit writes one `kind=rule_enforcement` audit row that shares its `turn_id` with the hard-gate and outbound rows. Ladder progress is in memory only, capped and pruned after the quiet window; nothing new is written to disk. No detector calls the enforcer yet: `flood` (slice D) and the content-moderation migration (slice E) come next.
- d2288ee: ADR 0039 slice D: `flood` (repeat spam) detection. Every human group message is fingerprinted by a new in-process `GroupFloodDetector`: when the **same member** sends the same or a highly similar message 3 times within 60 seconds, the hit is handed to the group-rule enforcer, which applies the group's active `flood` rule (no active rule → nothing happens). Several members each repeating a line once (joining in on a meme) never counts. Text is compared after NFKC / lower-casing / stripping whitespace and punctuation; lines of 6+ characters also match when their character-bigram similarity is ≥ 0.8; pure images / faces are compared by a content digest; reply quotes are ignored. A detector hit writes a `rule_enforcement` / `rule_hit_flood` audit row on the same `turn_id` as the action row. Detection is local (no model call), does not delay the message, and stores nothing on disk: at most 20 recent fingerprints per member and 5 000 tracked members, least-recent evicted, expired windows pruned.
- f67883e: feat(group-rules): ADR 0039 切片 E — content-moderation 迁移到群规执行器（有意的行为收紧）

  - content-moderation 只判定广告 / 辱骂，判定后经新的 `groupRuleViolationToken`（`@zhin.js/core/runtime`，Agent host 提供）交给群规执行器；插件自身不再调用平台禁言 / 踢人。
  - 迁移：`groupModeration` 名单里的群首次有消息时，按默认模板「提醒 → 警告 → 禁言 600 秒，冷静期 30 分钟」为广告、辱骂各生成一条**待确认**规则并在群里出预览卡；**群主 / 管理员确认前只提醒 / 警告，不再自动禁言**。未装 Agent 时插件也只提醒 / 警告。
  - **新人发广告不再直接踢**：入群 10 分钟内的明确广告改为出一张踢人审批卡（每次人批），驳回或超时不踢。
  - 升级须知：原先自动禁言 / 踢人的群，升级后需群主或管理员在群里发 `/rule approve <短码>`（或 Console 批准）一次才恢复自动禁言；踢人始终逐次人批。

- 2cc80df: ADR 0040 slice A: self-change staging area `.zhin/changes/` — change object, forward-only state machine, `content_hash`, writable-target whitelist and forbidden config keys, `self_change` audit kind and `change_*` reason codes. Disk use is bounded (terminal states drop staged files, 14-day metadata retention, 24-hour idle expiry, 5 MB / 50 files per change, 50 MB total) with pruning at start-up and every 6 hours.
- 97bf337: ADR 0040 切片 B：`change_draft` 工具起草受控自我变更（只进暂存区，不生效），宿主生成预览——文件 diff 摘要、`InvalidationPlanner` 影响面、配置补丁重载级别（宿主段需重启、插件段热重载）。
- 43560d0: ADR 0040 切片 C1：`change_draft` 起草后宿主自动试跑静态检查（语法 / 约定默认导出 / harness 禁止导入 / SKILL.md 与 agent.json），通过进 `ready`，失败进 `trial_failed` 并把错误交回 Agent；`.tsx` 用 esbuild 检查，全程内存、不落临时文件。
- 1bf0253: ADR 0040 切片 C2：试跑沙箱加载（§3.3）——静态检查通过后把草稿所在插件根拷到系统临时目录、在一次性子进程的试跑运行时（只装 IM 运行时，无端点、无模型、无令牌，60 秒超时杀进程组）里装配，校验 `sandbox_load` 与 `capability_discovered`；拷贝用完即删，崩溃残留 1 小时后清理。同时补上 `stripComments` 的线性扫描（CodeQL js/polynomial-redos，#1064 合入时漏掉），指令目录里的非 `index.*` 辅助模块不再要求默认导出 `defineCommand`。
- ee9d38a: ADR 0040 slice C3: the self-change trial runs the drafted plugin's own tests in an isolated, offline container (read-only dependencies, writable throwaway copy) after the sandbox load; skipped without Docker, without tests, or when the tests fail even without the draft.
- eb306e1: ADR 0040 slice D: a self-change that passes its trial is submitted for approval as a `self` card in the hard-gate approval queue — always delivered to the owner's private chat (never settled in a business group), human-only, bound to the content hash, one pending change per conversation, 24-hour timeout, re-issued after restart; Console lists, approves and rejects changes.
- 5d61e3c: ADR 0040 切片 E2：受控自我进化生效的宿主接线——`RootHost.reloadSources()`（`--no-watch` 也走 HMR 路径）、受控 exit 75、健康检查、Console 配置补丁、回报（不可达改投主人私聊）与启动时 `recover()`。
- 5efb4e9: ADR 0041 §6: two-level cache for group info and member profiles. Level 1 stays the in-memory 60 s cache; level 2 is the database. Facts are read L1 → L2 → platform and every platform result (and every side event) is written to both levels; the bot's own role is still read fresh each turn and only written through. A level-2 row older than 24 h is served and refreshed once in the background (de-duplicated, bounded concurrency, cancelled with the generation). Group facts extend `ai_session_profiles` with `owner_id`, `member_count` and `facts_updated_at` (additive migration); member facts live in the new `ai_scene_members` table. Storage is bounded: a member row is deleted on leave or kick, rows untouched for 90 days are pruned, each scene keeps at most 2000 rows (oldest `updated_at` evicted), pruning runs at startup and every 6 hours, and stored text is cleaned and capped at 128 characters.
- b5071e7: ADR 0041 slice A: participant headers. The trusted host stores the full `[id:…;user_id:…;name:…;role:…;group_nickname:…;group_title:…;mute_time:…;time:…;]` header in `UserMessage.name` / `AssistantMessage.name` (built from the conversation actor and the turn's bot facts, never from model output). At the LLM boundary `projectPromptContext` now sends the full header on a `user_id`'s first appearance in the visible window, the short `[id;user_id;time]` form afterwards, and synthesizes a `member_changed` event before a message whose sender facts changed without a recorded event; the header is the first line of the text and stored history is never mutated. Replaces the `[User]{…}` JSON and `[sender:…]` labels (`buildActorPrefix` is removed); `normalizeUserMessageForStorage` strips the new header line. Legacy messages without `name` derive the header from `actor`.
- e23cabc: ADR 0041 slice B: the turn context now carries real scene facts. `EndpointManagement` gains `inspectGroupScene` (name, owner, admins, member count, global mute) and `inspectGroupMemberProfile` (role, card, title, mute expiry; one lookup), implemented by the ICQQ adapter from uncached group/member reads. The CLI resolves them per turn (bot role always fresh; group and sender facts reuse a 60 s, 256-entry in-memory cache scoped to the generation; failures omit fields) and the inbound actor now carries `groupNickname` / `groupTitle` / `mutedUntil` plus the platform role. The Session / Bot state blocks are replaced by one projected scene line `[scene_id:…;scene_type:…;scene_name:…;owner_id:…;admins:…;member_count:…;global_mute:…;assistant_role:…;]` (values escaped and clipped to 64 chars). No new on-disk state.
- 3c4178d: ADR 0041 slice C: member state changes enter the session history. Join / leave and card / title / role / mute changes from the scene side events are written to `agent_messages` as `event` messages (`<operator> changed <user_id> <field> to "<value>"`, `<user_id> join <scene_id> on <HH:mm:ss.SSS> by <self|operator_id>`), in arrival order, with the existing compaction and retention; member-controlled values are always quoted, escaped and clipped to 64 characters. At the LLM boundary they render as one `[state change]` message per run of events: a system / developer message where the provider accepts it mid-conversation, otherwise a user message headed `user_id:system` (merged into an adjacent user message as a separate block). Events never sit between an assistant `tool_calls` message and its tool results and are never moved earlier. New provider capability `compat.midConversationSystem` (`system` / `developer` / `none`; OpenAI and remote OpenAI-compatible default `system`, o-series / gpt-5 `developer`, local servers, Anthropic and Gemini `none`). Join / leave and profile changes no longer appear in the ephemeral `[Scene events]` block (a bare join still wakes a turn). The system prompt states that quoted values in `[state change]` lines are data.
- 825e4dc: ADR 0042 §1: the IM system prompt is now built as a byte-stable prefix (system / environment / role_rules / platform, plus the platform reply instruction and exploration guidance) and a per-turn scene tail (scene line, network note, pre-fetched data). The AI request context carries `systemPromptCacheBreakpoint`; Anthropic receives two system blocks with `cache_control` on the stable block only, Gemini receives two system parts, and other providers still get one string with the stable part first. Gemini explicit context caching now caches only the stable system part plus tools (the scene tail moves into `contents`), treats a 404/unsupported `createCachedContent` as permanent for that model, and logs the reason once per model with the API error message instead of on every prefix change.
- f1eb75c: ADR 0042 W2: resident tools are tiered by scene (group and ordinary private chats keep chat essentials only; master private chat adds development and delegation tools; non-IM turns keep the old default set). Calling an authorized deferred tool by exact name auto-loads it, and `discover` attaches and loads the schemas of its best 1-3 matches. The provider tool list is now stable for prompt caching: resident tools sorted by name, loaded tools in first-load order (new `loadedOrder` in the deferred tool snapshot), new tools only append.
- a67ec84: Bot 自身的群成员资料（角色、名片、禁言）与普通成员同节奏走两级缓存（内存 60 秒 → 数据库 → 平台），不再每轮实时查询；平台结果与角色变更事件同步写入两级缓存并刷新会话画像中的 Bot 角色。
- d093b9d: ADR 0043 §6: add `zhin usage report`, a read-only ledger over `data/agent-traces/*.jsonl`. Per day it prints turns, model calls, calls-per-turn and per-call input p50/p90/max, cache-read share, history / fixed / user prompt shares, turns that hit the iteration limit and the top 5 sessions by input tokens (`--days`, `--since`, `--until`, `--session`, `--json`, `--dir`). Files are streamed line by line, malformed lines are counted, nothing is written.
- f0e1df7: Group merge window (ADR 0038 slice A): with `ai.agent.inboundQueue.merge.enabled`, plain-text mentions from several group members within a short window (`quietMs` 1500 / `maxWaitMs` 6000, up to `maxSenders` 5) are answered by one turn instead of one reply each. Off by default until merged turns narrow permissions per sender. The master, private chats, commands, stop words and messages with media, quotes or forwards keep their own turns. New audit codes `merge_window_joined` / `merge_window_flushed` (plus the other ADR 0038 codes reserved for later slices).
- 7f34293: Merged turns narrow permissions to every sender (ADR 0038 slice B1): when a group merge window answers several members in one turn, the tools, skills and sub-agents the model sees are the intersection of what each member sees on their own, and the turn's roles and permissions are intersected as well. Merging can only narrow what a turn may do, never widen it. `ai.agent.inboundQueue.merge.enabled` stays off by default until slice B2 (`onBehalfOf` review and approval-card limits).
- d9672ec: ADR 0038 切片 B2：合并回合里有副作用的工具调用按 `onBehalfOf` 指向的发送者复核（缺省按权限最低者），不通过写 `merge_on_behalf_denied`；合并回合最多 1 张新审批卡；新增 `ai.agent.toolHardGate.maxPendingPerScene`（默认 3），每群待审卡超限 fail closed（`hard_gate_scene_pending_cap`）；群聊合流 `inboundQueue.merge.enabled` 默认改为开启。
- 42e630d: ADR 0038 slice C: a merged group turn now tells the model who it is answering. The turn context carries a `[Merged turn]` list (sender id, name, message ids, text) and asks for one reply that @-mentions each sender it answers and skips nobody by pretending; the outbound audit records how many senders were merged and how many the reply answered.
- 1096173: ADR 0038 slice D: before sending, a turn whose sender followed up into a merge window drops its stale reply (audit `merge_reply_stale_discarded`) and the next merged turn answers old and new messages together; replies of turns that called a tool or hit the hard gate, and a sender chain already dropped once, are sent anyway (`merge_reply_stale_sent`).
- 24a2b71: Danmaku mode (ADR 0038 slice E1): adapters can declare the `liveDanmaku` capability. In their conversations every danmaku is a candidate; the Agent collects them in one window (`ai.agent.inboundQueue.live`: `windowMs` 10000, at least `minIntervalMs` 15000 after the previous danmaku reply, newest 100 kept) and replies once — `mode: pick-one` (default) picks one danmaku and `@`s its viewer, `summary` answers the window as a whole. Danmaku turns run as an anonymous viewer with only tools that declare the new `readOnly: true` flag (native file reads, web search / fetch, knowledge and memory search are marked), no skills, sub-agents, MCP or shell, and never an approval card. Replies are audited as `danmaku_window_picked` with the candidate count and the viewers picked.
- 119e9e6: ADR 0043 §2/§3: the history sent to the model is bounded by a token budget (`ai.context.historyTokens`: group 8000, ordinary private 12000, master private 24000, a number for all scenes or per-scene overrides, `0` = off; `ai.context.maxRecentMessages` stays as a message-count upper bound). The budget is measured after projection, the window starts on a turn boundary, and it only moves — in one block leaving 25% headroom — when the budget is exceeded, so the prompt-cache prefix stays stable. Tool results of finished turns (and very long call arguments) reach the model as their first 200 characters plus `…(已省略 N 字)`; the current turn and stored history are unchanged.
- 907d1a9: Fix start without `@zhin.js/agent`: Console `self-changes` no longer statically imports the optional agent peer, so napcat / non-AI created-project acceptance can reach development readiness again.
- 0937eeb: Add the read-only Console RPC `plugin.root.usage-stats` (`control:read`) for token-usage charts: totals, per-model, per-session (top 50), a zero-filled hour/day series, context-budget segment sums and cache-hit shares, read from `data/agent-traces/*.jsonl`. The trace reading and aggregation of `zhin usage report` moved into the shared `usage/aggregate.ts` (CLI output unchanged). Ranges are capped at 31 days; results are cached in memory for 60 s (32 entries max) and never include message text.
- 900bc4d: Expose read-only canonical conversation history to Console, with full message text, exact scene isolation, sequence pagination, and safe media projections.
- f2bbab5: Stop the bot from reacting with an emoji on every turn. The structured-reply instruction now says reactions are occasional (`""` is the default), and the host paces reactions per session: at most one per `ai.agent.reactions.cooldownMs` (default 10 min) and only with `probability` (default 0.35; 0 disables). Paced-out reactions are not sent, count as handled, and are audited as `{ reaction: true, applied: false, paced: true }`. Memory only, bounded to 1024 sessions.
- 44eb3f8: Align the host self-configuration hard gate with the final #1030 P0 spec. `node_modules/**` (any depth), package-manager lockfiles and the plugin lifecycle file are now denied outright for every role, with no approval card. The `self` hard gate is anchored to the project root (symlink-, `..`- and case-safe) and covers the root config files, `package.json`, `schema.json`, the root plugin entry, `AGENTS.md`, the skills directories, `.git/`, `.pnpmfile.cjs` and `assistant.profile.yml`; nested files such as `plugins/x/package.json` are no longer gated, and `pnpm-workspace.yaml` / `tsconfig*.json` are not managed. The host provides the project root and extras per generation through `hostProtectedPathsToken` (carried on each Turn); without it the gate fails closed to name matching at any depth.
- b223a51: Record redacted model inputs per request for local conversation traces, with reported usage kept separate from context estimates. Preserve trusted conversation and source-message identity, expose details through full-scope read-only Console APIs, and enforce bounded trace retention. Request-body recording is enabled by default and can be disabled with `ai.agent.recordRequestBodies: false`.
- d0e1fac: Keep stable prompt instructions ahead of turn-specific capabilities, project unchanged context without placeholder text, and retain scoped state snapshots with readable updates and compaction recovery. Preserve native conversation/tool chronology and separate participant identity from runtime guidance.

  Resolve the ICQQ bot account and current-group role before capability discovery, and support explicitly declared current-conversation bot-role requirements without changing existing requester permissions or approvals. Keep role lookup failures unknown and preserve execution-time platform checks.

- 4f96ad5: Fix member-join welcome display: icqq now sends the mention's display name as the `at` element text, the joining member's nickname from the notice is threaded into `target.name`, and icqq group messages populate `conversation.name` from `group_name` so `{group}` renders the group name instead of the group number.
- Updated dependencies [f67883e]
- Updated dependencies [b5071e7]
- Updated dependencies [e23cabc]
- Updated dependencies [3c4178d]
- Updated dependencies [825e4dc]
- Updated dependencies [f1eb75c]
- Updated dependencies [5621f75]
- Updated dependencies [2b8b408]
- Updated dependencies [4d728c0]
- Updated dependencies [f0e1df7]
- Updated dependencies [d9672ec]
- Updated dependencies [24a2b71]
- Updated dependencies [119e9e6]
- Updated dependencies [f2bbab5]
- Updated dependencies [ab2263a]
- Updated dependencies [1bdbc08]
- Updated dependencies [df6442c]
- Updated dependencies [b223a51]
- Updated dependencies [d0e1fac]
- Updated dependencies [1ca669a]
- Updated dependencies [3771f7a]
- Updated dependencies [945303c]
- Updated dependencies [4f96ad5]
  - @zhin.js/core@1.1.52
  - @zhin.js/ai@1.1.47
  - @zhin.js/adapter@1.1.24
  - @zhin.js/runtime@1.1.15
  - @zhin.js/host-http@1.1.11
  - @zhin.js/im-contract@1.1.8
  - @zhin.js/workroom@0.0.12
  - @zhin.js/pagemanager@1.1.16
  - @zhin.js/config-file@1.1.9
  - @zhin.js/scaffold-wizard@1.1.12

## 1.1.20

### Patch Changes

- 5be6f3a: Add optional public R2 publishing for generated and outbound inline images, plus approval-gated workspace image uploads. Keep image bytes out of tool results and subsequent context when storage is enabled.

  Keep MCP image originals in a scoped local store with seven-day retention and bounded capacity. Expose on-demand inspection through `get_local_assets`, projecting images only into the next model request and sharing perception limits with authorized child turns.

- 334e92d: 公告：草稿 → 审批 → 发送（ADR 0037 第 1 期切片 B）。

  - 新表 `ai_announcements` 与 `AiAnnouncements`：状态只前进 `draft` → `pending` → `approved` → `sent`，旁路 `rejected` / `expired` / `failed`；`revision` 乐观并发；改正文回到 `draft` 并重算 `content_hash`；待审批默认 24 小时超时。
  - 新工具 `announcement_draft`（`risk: safe`）：模型只能建草稿，不能提交、审批或发送。
  - Console `plugin.root.announcements` / `announcement`（读）与 `announcement-create` / `-edit` / `-submit` / `-approve` / `-reject` / `-resend`（动作，暂用 `control:read` / `control:write`）。
  - 批准即发送：摘要复核 → 控制面 → 会话画像 → 硬闸以公告审批记录作批准（`ToolHardGate.checkPreApproved`，不弹第二张卡）→ `EndpointManagement.sendGroupNotice`（icqq / napcat）。被拦或失败置 `failed`，不自动重试；重发回到 `pending` 需再批一次；摘要不符拒绝（`announcement_hash_mismatch`）。
  - 审计追加 kind `announcement` 与码 `announcement_drafted` / `_submitted` / `_approved` / `_rejected` / `_expired` / `_sent` / `_send_failed` / `_resend` / `_hash_mismatch`。

- 0bdd5df: 冷场 → 会话临时 `mention_only`（ADR 0037 第 1 期切片 C，§1.3）。

  - 会话运营配置新增 `coldField.enabled`（默认关，只能按会话打开）/ `coldField.threshold`（默认 20）/ `coldField.durationMs`（默认 30 分钟）；读库失败时视为关闭。
  - 只统计群消息：未点名且旁听判定不参与计 1；点名、旁听参与、Bot 主动发言（scene event 唤醒、模板欢迎、公告）清零。命中阈值给该会话加控制面临时 `mention_only`（`actor=policy`、`expiresAt`），到期自动撤销。
  - 临时覆盖与运营者手动覆盖分存、只会更严、不进 `revision`，在 `control` 查询的 `temporary[]` 里可见；`control-set` 显式写 `mention_only: false` 时一并清除。计数与临时覆盖只在进程内存。
  - 审计复用 `control_change` / `control_gate`，追加码 `cold_field_mention_only_on` / `cold_field_mention_only_expired` / `cold_field_mention_only_cleared`；决策回放 `decisions` / `decisions-export` 新增可选 `reasonCode` 过滤（`DecisionEventQuery.reasonCode`）。

- 08e64de: Shorten operation confirmation prompts: display action descriptions and exact arguments, omit internal approval-policy boilerplate, and render choices once with their existing authorization scopes visible in the labels.
- f3b7c9f: 新增 Console RPC `config:patch`：按路径写入配置，供面向普通用户的简单页面使用（#970）。

  - 路径白名单：带 `instanceKey` 时只能写该插件实例自己的配置块，以及插件 `schema.json` 根部 `x-zhin-config.patchPaths` 声明的 Host 子路径；省略时只能写 `HOST_CONFIG_PATCH_PATHS`（目前为 `ai.trigger.ambient`）。
  - `expectedRevision` 必填；文件已变时返回 `status: 'conflict'` 和最新值，不覆盖。
  - 写入前按 schema 校验每个被改动的配置块；成功响应带 `restartRequired`，`config:updated` 事件新增 `paths` 与 `revision` 字段。
  - `@zhin.js/client` 新增 `patchConfig()`；`@zhin.js/service-typesafe` 声明可写 `ai.decisions`。

  纯新增能力：`config:set`、`config:replace-source` 与 YAML 编辑器行为不变，无需迁移。`config:patch` 只接受 full scope Token，Demo 部署不可用。

- 560c549: Console 页面现在可以读到群聊插话和技能助手的真实状态：`plugin.root.ambient`（需要 `ambient:read`）和 `plugin.root.skills`（需要 `skills:read`）。只返回最近 24 小时的结果统计，不含聊天内容、提示词或判断理由。插件 RPC 新增 `queries`，可以注册多个只读查询。
- 658a5fb: Console access is now per token. Entries in `http.tokens` can set `permissions` and `roles`. The Console filters navigation and page lists (`/entries`, `/console/api/pages`, `/console/api/topology`, page shells and the `pages:list` RPC) by the caller's token. Plugin `status` RPC is open to a non-admin token that holds the bound page's requirements. Full-scope tokens, and Hosts with no tokens configured, still see everything. Page lists are no longer evaluated with empty access, so pages that declare `requiredPermissions` are now visible to the users allowed to see them.
- 144a17b: Console 令牌新增 `scope: user`（与 `demo` 等价，表示普通用户）。普通用户现在可以执行插件 Console 动作，前提是动作自己声明了 `requiredPermissions` 或 `requiredRoles`，并且令牌全部满足；没有声明要求的动作仍然只给管理员。用户仍然就是 `zhin.config.yml` 里的 `http.tokens` 条目。
- 291cf6e: 控制面四开关（ADR 0036 切片 D）：`emergency_stop` / `muted` / `read_only` / `mention_only`。

  - 两级：实例默认 + 会话覆盖（`platform + scene_id`），会话覆盖只能更严；生效顺序 `emergency_stop → 实例 muted → 会话 muted → read_only → mention_only → 常规策略`，先命中先返回。
  - 接入 IM 入站、旁听、scene event 唤醒（位于 #995 会话画像发言判定之前，拦下时不调模型），回合中途变更时回复 / scene event / 主动出站在发送前再判一次止损类开关。
  - Console `plugin.root.control`（`control:read`）/ `plugin.root.control-set`（`control:write`，必须带 `expectedRevision`，不符返回 conflict）。拦截写 `control_gate`，变更写 `control_change`（`actor=operator`，前后值）。
  - 持久化到新表 `ai_control_state`；读不出时 fail closed（按 `emergency_stop` 处理）并拒绝写入，直到重新读成功。模型没有任何工具能读写这些开关。

- ff87195: 决策审计 Console 回放（ADR 0036 切片 C）：

  - Host 新增只读查询 `plugin.root.decisions`（倒序列表，按平台 / 会话 / kind / outcome / 时间过滤，`nextBefore` 翻页）、`plugin.root.decision-turn`（按 `turn_id` 展开时间线）、`plugin.root.decisions-export`（时间窗导出 JSON，字段与表结构一致，`nextSince` 分页），都需要 `decisions:read`；入口在「机器人状态」页。
  - `DecisionEventLog` 增加 `query` / `turn` / `prune` 读取与保留期清理；新增配置 `ai.audit.retentionDays`（默认 14 天），启动时与之后每小时清理过期行，并为 `ts`、`turn_id` 建索引（SQLite / MySQL / PostgreSQL）。
  - 不含控制面开关（切片 D）与危险工具硬闸（切片 E）。

- d507e5f: 决策审计开始写入 `ai_decision_events`（ADR 0036 切片 B，写路径埋点）：

  - 每条 IM 入站与每次 scene event 唤醒按回合写 append-only 记录，同一回合共享 `turn_id`：入站唤醒（`inbound_wake`）、会话画像不能发言（`speak_gate` + `model_skip`，码 `cannot_speak_muted` / `cannot_speak_muted_all` / `cannot_speak_restricted`，scene event 唤醒同码）、旁听判定（`ambient_decision`）、scene event 无新内容（`scene_event_nothing_new`）、模型调用摘要（`model_run`：模型、耗时、状态、是否发言，不记提示词）、出站（`outbound`：已发 / 抑制 / 失败）。
  - 码表追加写路径用码（只增不改）。
  - 审计写失败只记日志，不阻断、不拖慢回合；现有日志不变。

- 18296cf: 群欢迎 A9 方案 ②（#1012）：新增 `memberWelcomeOwnerToken`，Agent host 在根作用域提供。group-suite 欢迎发送前询问归属；会话开启 session-ops `welcome.enabled` 时让路不发，由 MemberLifecycle 发唯一一条，两边同时开启不再双发。未装 Agent 或会话未开启时行为不变。
- a3b636d: 危险工具硬闸 IM 审批通道（G6，#1013）：`ai.agent.toolHardGate.imApproval`，默认关闭。

  - 配置：`enabled`、`approverIds`（扁平列表或 `platform → userIds`）、`delivery: dm | approver_group`、`approverGroupId`（审批群模式必填，且不能是业务会话）。
  - 新审批卡片经触发调用的 Endpoint 私聊投递给 allowlist 审批人（或发到专用审批群），内容含工具、类别、会话、脱敏参数摘要、卡片 id、过期时间；投递失败不重试，卡片照常留给 Console、超时拒绝。
  - 审批人私聊 `/approve <id>` / `/deny <id>` 结算同一个 `ToolApprovalQueue`，与 Console 先到先得；群 / 频道消息与触发会话一律不能结算；仍是 humanOnly、一次一批，不提供本会话 / 永久授权，`bypass` 与审核 Agent 不能放行。
  - 审计：`tool_approval` 结算记录 `payload.channel`（`console` / `im_dm` / `im_approver_group` / `turn_prompt`），IM 操作者记 `actor_id = im:<platform>:<userId>`；Console 审批卡片 RPC 返回 `channel`。

- 9cade30: 修复国际化调用链遗漏：Agent 审批、管理命令和错误反馈采用可信语言及实际命令前缀；游戏快捷帮助、工具反馈、平台默认卡片和后台通知贯通语言。协议即时回复复用受运行代约束的个人语言查询，业务验证支持不改变审批身份的双语展示元数据。

  AI 正文、进度与耗尽摘要统一优先遵从用户明确语言要求，再跟随实际输入；个人／项目语言仅作兜底，固定界面文案继续使用配置语言，不增加翻译调用。

  GitHub 工作区为 Git clone/pull/fetch/ls-remote 显式分隔选项与位置参数，保留仓库和分支校验；顺序写入 Bot 名称和邮箱，避免竞争同一配置文件锁。

- 53bc6a0: 提供简体中文和英文的项目与个人语言能力，复用 SQL 用户状态并固定多轮交互语言。命令提示使用当前命令索引、实例命名空间和实际前缀；可信语言贯穿消息、工具与计划任务。新增双语目录和 Schema 显示元数据，创建及配置向导支持语言选择；保留既有配置、权限、时区与投递语义。修复 Root Feature 热更新时 setup 能力丢失，并为已有任务表显式增补语言字段。
- e7b72a4: 群管冷却与 `ops:approve` 审批权限（ADR 0037 第 1 期切片 E，§3）。

  - 会话运营配置新增 `ops.cooldownMs`（实例默认 60 秒 + 会话覆盖，`0` 关闭）；同一 `platform + scene_id + 工具名` 在冷却期内只能发起一张硬闸审批卡。冷却记录为进程内，重启清空。
  - 冷却判定在控制面之后、生成新审批卡之前：命中不入队、不弹卡，本回合同类危险工具 latch，模型收到"冷却中、勿重试/换工具"说明。冷却表自身出错时不拦（冷却是节流不是授权）。
  - 审计新增 kind `ops_cooldown` 与码 `ops_cooldown_passed` / `ops_cooldown_hit`；命中同时写一条 `tool_hard_gate` 拒绝，回放串成一条链。
  - Console 新权限点 `ops:approve`：结算硬闸审批卡（与旧的 `tool_approvals:resolve` 任一即可）、读审批卡（与 `tool_approvals:read` 任一即可），以及公告 approve / reject / resend（不再接受只有 `control:write` 的令牌）。
  - `PluginConsoleRpcMethod` 新增可选 `anyOfPermissions`：持有其中任一权限即满足，对动作算作方法自身的要求。

- b8e594e: Plugins can register Console status and limited actions with `definePluginConsoleRpc` and `pluginConsoleRpcToken`. Pages call them as `plugin.<pluginId>.status` and `plugin.<pluginId>.<action>` through the existing Console request, using `pluginRpc()` from `@zhin.js/client`. Access follows the bound page's `requiredPermissions` and `requiredRoles`. Actions need the full-scope token, and the demo token can read status only when the plugin opts in. Input, output and run time are bounded, and raw errors never reach the page.
- 66b6404: 让活动反馈、内容审核默认提示和后台任务通知保持发起操作或任务创建时的语言，并将语言沿现有 Host、精确投递目标与主动发送链传给适配器。

  显式配置的提示、用户及模型原文保持不变；审核默认提示仅在未配置模板时本地化，异步审核固定入队时语言，不修改审核规则、调度、权限或重试行为。

- 69f9ef6: Scene awareness (#996): high-priority social events (bot muted/unmuted, join request, member joined/left, group notice updated, bot poked) now wake one short Agent turn on their own after a 3–5 s coalesce window (at most one wake per scene every 15 s), without waiting for the next human message. Low-priority events (reactions, card/title/remark changes, person-to-person pokes) never wake alone. Every turn carries the recent scene events as a short ephemeral `[Scene events]` block (≤5 lines / ≤200 chars) that is never stored in `agent_messages`. When the bot cannot speak, the wake only updates the session profile and skips the model, same as the session-profile speak gate. Configure with `ai.trigger.sceneEvents` (`conversations` defaults to `ai.trigger.ambient.conversations`).
- 9dfdaf4: 会话日程 `ai_session_events` 与到点提醒（ADR 0037 第 1 期切片 D，§2）。

  - 新表 `ai_session_events`（`revision` 乐观并发）与存储 `AiSessionEvents`：`at` 本身总会提醒，`remind_before` 追加提前量；已触发的偏移记入 `fired`，全部触发后 `done`；创建 / 修改时已过去的偏移直接记为已触发。
  - 模型工具 `session_event_create`（`risk: safe`）只能为当前群 / 频道建事件；修改 / 取消只经 Console RPC `session-events` / `session-event` / `session-event-create` / `session-event-update` / `session-event-cancel`（`control:read` / `control:write`）。
  - 到点唤醒复用 job-scheduler 的 `ScheduleEngine` 计时（不写 `schedule-jobs.json`）：`inbound_wake` / `schedule_wake_fired` → 控制面（按被点名判定，`mention_only` 不拦）→ 会话画像 → 模板直发（不调模型）。被拦 / 失败记为已触发、不补发；同一会话同一分钟的提醒合并为一条；重启后错过超过 10 分钟（`DEFAULT_SESSION_EVENT_GRACE_MS`）的写 `schedule_wake_missed` 不发。Bot 经日程发言后旁听窗口与冷场计数清零。
  - 审计新增 kind `schedule` 与码 `schedule_event_created` / `_updated` / `_cancelled`、`schedule_wake_fired` / `_missed` / `_merged`；决策回放可按 `kind=schedule` 过滤。

- a5f0381: 入群欢迎 / 退群记录（ADR 0037 第 1 期切片 A）。

  - 会话运营配置 `AiSessionOps` 与新表 `ai_session_ops`：按 `platform + scene_id` 存放，与会话画像分开；`welcome.enabled`（默认关）/ `template` / `mergeWindowMs`（60s）/ `maxPerHour`（10）/ `rulesUrl`，`leave.record`（默认开，只写审计）/ `leave.notify`（默认关，本期不发）。读不出时一律不发欢迎。
  - 模板变量白名单 `{members}` `{nickname}` `{group}` `{rules_url}`，未知变量原样保留。
  - 欢迎：入群 → 合并窗口 → 小时上限 → 控制面 → 会话画像发言判定 → 出站；被拦只写审计不补发，失败不重试。会话开启欢迎后 scene event 不再因入群唤醒模型（避免双发）。
  - 审计追加 kind `member_lifecycle` 与码 `welcome_sent` / `welcome_merged` / `welcome_rate_limited` / `welcome_disabled` / `member_leave_recorded`。
  - Console `plugin.root.session-ops` / `session-ops-preview`（只渲染，不发送不审计）/ `session-ops-set`（`expectedRevision`，变更写 `config_change`）。

- 17d1301: 新增危险工具硬闸（ADR 0036 切片 E，fail-closed）：

  - 工具可以声明 `risk: 'dangerous' | 'safe'` 和 `riskCategory: 'member' | 'publish' | 'funds' | 'identity'`。宿主内置一份危险工具清单，`ai.toolHardGate.dangerousTools` 只能把工具调高为危险，插件声明 `safe` 不能调低。
  - 危险工具执行前必须拿到一次全新的人工审批（`humanOnly`），`execApprovalMode: bypass`、自动审核、主人自动放行和已记住的授权都不能越过。拒绝、超时（默认 5 分钟）、无人可批都按拒绝处理，本轮不再重试同一工具或同一类别。
  - 资金类（`funds`）默认禁用；打开 `ai.toolHardGate.allowFunds` 后仍需审批。
  - 无人值守的轮次会排进审批队列，Console 通过 `plugin.root.tool-approvals` 查看、`plugin.root.resolve-tool-approval` 批准或拒绝（权限 `tool_approvals:read` / `tool_approvals:resolve`），批准后下一次同参数调用只放行一次。
  - 结果写进 `ai_decision_events`：`tool_hard_gate`（allow / deny）、`tool_approval`（defer / allow / deny），safe / 只读工具放行但仍写 `tool_call`（allow）；新增码 `tool_approval_requested`、`tool_approval_approved`、`tool_funds_disabled`、`tool_hard_gate_latched`、`tool_safe_allowed`（追加在码表末尾）。

- f821029: 新增会话画像。私聊是一个人的会话，群和频道是多人会话，两者共用一套模型：

  - **人物关系与好感度**（新表 `ai_user_relations`，按 `platform + user_id` 合并同一个人）：称呼、短笔记、语气标签、好感度 -100 ～ 100、关系 stranger/acquaintance/familiar/close。好感度按规则变化（聊天/夸奖加分，辱骂与连续只当工具用扣分，加分有冷却和每日上限，主人恒定满分），回合结束后异步写回，不阻塞回复。
  - **会话上下文与发言限制**（新表 `ai_session_profiles`，按 `platform + scene_key`）：话题、管理员、成员概况、Bot 自己的禁言/全员禁言/宿主限制。由会话事件和发送者角色按规则维护；话题由模型经 `session_profile` 工具更新。Bot 在会话里不能发言时，入站消息直接不进 AI 回合，也不跑旁听判定。
  - **注入很短且只对本轮有效**：`[Relationship]` 只放本条消息的发起人（旁听时再加 1 个最近活跃的人），`[Session]` 只有一行；两者作为 ephemeral 内容块发给模型，存入 `agent_messages` 前丢弃，不会在之后的回合重放。`@zhin.js/ai` 的 `TextContentBlock` 新增 `ephemeral` 标记。
  - `user_profile` 工具新增 `note` / `unnote` / `call_me` / `tone`，并拒绝保存疑似密钥或证件号的内容。
  - `ai_user_profiles` 偏好收紧为 8 个固定维度（name/language/timezone/style/interests/dislikes/occupation/location，常见别名归一化），同维度覆盖写入，其他键拒绝，值 ≤80 字；笔记、语气标签、话题都是去重 + 固定上限，不会无限增长。

- 7051ead: Welcome templates still send when mention_only is on (Fin); emergency_stop / muted / read_only still block.
- Updated dependencies [5be6f3a]
- Updated dependencies [334e92d]
- Updated dependencies [0fc0219]
- Updated dependencies [f3b7c9f]
- Updated dependencies [560c549]
- Updated dependencies [658a5fb]
- Updated dependencies [144a17b]
- Updated dependencies [ff87195]
- Updated dependencies [af29996]
- Updated dependencies [18296cf]
- Updated dependencies [a3b636d]
- Updated dependencies [08e64de]
- Updated dependencies [9cade30]
- Updated dependencies [53bc6a0]
- Updated dependencies [e7b72a4]
- Updated dependencies [b8e594e]
- Updated dependencies [66b6404]
- Updated dependencies [adb4af2]
- Updated dependencies [dcd4982]
- Updated dependencies [69f9ef6]
- Updated dependencies [17d1301]
- Updated dependencies [f821029]
  - @zhin.js/runtime@1.1.14
  - @zhin.js/adapter@1.1.23
  - @zhin.js/plugin-runtime@1.1.17
  - @zhin.js/console-protocol@1.1.12
  - @zhin.js/host-http@1.1.10
  - @zhin.js/pagemanager@1.1.15
  - @zhin.js/ai@1.1.46
  - @zhin.js/core@1.1.51
  - @zhin.js/command@1.1.11
  - @zhin.js/permission@1.1.9
  - @zhin.js/scaffold-wizard@1.1.11
  - @zhin.js/im-contract@1.1.7
  - @zhin.js/workroom@0.0.11
  - @zhin.js/config-file@1.1.9
  - @zhin.js/component@1.1.10
  - @zhin.js/middleware@1.1.10
  - @zhin.js/prompt-section@1.1.9

## 1.1.19

### Patch Changes

- 0dd657d: Let the structured-decision provider decide group ambient engagement. New `ai.decisions.ambient` policy (`off` / `shadow` / `active`, plus `timeoutMs` and `minConfidence`): in `active` mode the DecisionProvider (for example TypeSafe Jev) answers one binary `engage` / `stay_quiet` choice over the same recent messages the chat-model judge sees, and the `ai.trigger.ambient.judge` list takes over when it fails, times out or answers invalidly; in `shadow` mode the judge list still decides and the decision is logged as `ambient_decision_shadow`. Quiet time, cooldown, hourly caps, conversation window, judge interval, `ambient.minConfidence` and ambient shadow mode are unchanged, and addressed turns still skip the ambient judge. Without `ai.decisions.ambient` nothing changes.
- c991823: 修复 Agent 持久化在 `activateNext` 里调用已 seal 的 `DisposeStack.add` 导致启动立即退出（`DisposeStack is sealed`）。清理回调改在 setup 阶段注册，激活阶段只做数据库与 admission 接线。
- Updated dependencies [0dd657d]
- Updated dependencies [5d099f5]
- Updated dependencies [f9ab410]
  - @zhin.js/ai@1.1.45
  - @zhin.js/runtime@1.1.13
  - @zhin.js/scaffold-wizard@1.1.10
  - @zhin.js/workroom@0.0.10
  - @zhin.js/core@1.1.50
  - @zhin.js/pagemanager@1.1.14
  - @zhin.js/config-file@1.1.8

## 1.1.18

### Patch Changes

- 9e21404: Ambient engagement no longer goes silent mid-conversation. After the bot speaks, the group is in a conversation with it for `conversationWindowMs` (default 3 minutes): members replying to it are answered whenever the judge agrees, without the interjection cooldown or hourly cap (a 30-per-hour safety ceiling remains). `cooldownMs` and `maxPerHour` now limit only unprompted interjections, and the judge is told when the bot is in a conversation and which lines are its own.
- de39053: Spare the ambient judge's quota: `judge` accepts a list of models tried in order when one fails or is rate limited (a failed one is passed over for a minute), an idle group is judged at most once per `judgeIntervalMs` (default 30 s), and chat lines sent to the judge are trimmed to 200 characters.
- 7d68df6: 精简 Agent 内置固定提示词与消息说明，保留工具、审批和结构化回复能力。适配器 Skill 按会话场景拆分，群／频道管理仅向对应场景披露；提示段与模型消息段支持场景声明，沿用当前回合权限和 generation 投影。
- bf0fa9f: Say failures in a chat voice. In IM turns a failed reply no longer reads "模型服务当前限流，已自动重试仍未成功…", "模型调用失败：…请检查 API 密钥与网络后重试", "模型未能生成符合消息格式的回复…" or "❌ AI 处理失败: …"; the bot says something like "刚卡了一下，你再说一遍？" (tired / confused / refusing lines for quota, overlong context and safety blocks, nothing for a cancelled request). The owner (master) also gets a short cause in brackets. Full errors stay in the logs, non-chat origins keep the precise messages, and a configured `ai.trigger.errorTemplate` is still honoured.
- e91235e: Let the bot answer with a reaction, the way a person taps 👍 instead of typing. Adapters declare reactions with `segments.reaction` (values with meanings, optional scopes); the reply schema then has a `reaction` field limited to those values, the instruction says when a reaction alone is enough, and the reply port applies it to the message being answered before any words. icqq offers 21 QQ face reactions in groups.
- 6da2bad: 新增独立于日志的 Agent 用量分字段存储，默认保留 30 天；为消息与会话增加可查询身份及状态字段。提醒、管理员 RSS 和 Agent 计划任务使用事务化 SQL 表，迁移保留认领与回执，未知投递不自动重发。修复跨连接事务隔离、拒绝传播和 PostgreSQL 长度字段兼容。支持 SQLite、MySQL、PostgreSQL，升级需备份并完整重启，不能与旧版本进程混写。
- 3781f1c: 支持多模态感知备用模型和 ICQQ 原创表情识图；增强语音回复的使用指引与错误提示，让已启用的 TTS 回复无需逐次审批。ICQQ 踢人工具使用 human 策略，每次都要求独立人工审批，不能由自动审核或历史授权替代。

  内容审核支持按账号和群显式开启广告、辱骂审核：提醒、警告、10 分钟禁言，通知通过 @ 对应成员说明处理结果，30 分钟无新违规重置；提醒/警告是否撤回原消息由模型结合上下文决定。入群 10 分钟内的明确广告可直接踢出，执行前刷新权限和入群时间；审核、通知或平台操作结果不确定时不盲目重试。

  并发消息独立审核并按到达顺序保存上下文，仅处罚和通知使用成员预留；重复投递不覆盖正在等待的撤回决定。接受完整 JSON 代码块，记录无效审核结果。人工确认显示具体参数，并在等待确认时隔离参数，确保批准对象与执行对象一致。

- Updated dependencies [f98025b]
- Updated dependencies [9e21404]
- Updated dependencies [de39053]
- Updated dependencies [66ec1a5]
- Updated dependencies [7d68df6]
- Updated dependencies [250b026]
- Updated dependencies [bff8e31]
- Updated dependencies [bf0fa9f]
- Updated dependencies [3326db3]
- Updated dependencies [e91235e]
- Updated dependencies [6da2bad]
- Updated dependencies [3781f1c]
  - @zhin.js/ai@1.1.44
  - @zhin.js/core@1.1.50
  - @zhin.js/runtime@1.1.12
  - @zhin.js/adapter@1.1.22
  - @zhin.js/prompt-section@1.1.8
  - @zhin.js/database@1.1.5
  - @zhin.js/plugin-runtime@1.1.16
  - @zhin.js/im-contract@1.1.6
  - @zhin.js/workroom@0.0.9
  - @zhin.js/pagemanager@1.1.13
  - @zhin.js/config-file@1.1.8
  - @zhin.js/scaffold-wizard@1.1.9
  - @zhin.js/host-http@1.1.9
  - @zhin.js/command@1.1.10
  - @zhin.js/component@1.1.9
  - @zhin.js/middleware@1.1.9
  - @zhin.js/permission@1.1.8

## 1.1.17

### Patch Changes

- 974fa85: Add ambient group engagement (`ai.trigger.ambient`): for a group message nobody addressed, wait for the burst to settle, apply a per-group cooldown and hourly cap, and let a judge model decide whether the bot would naturally chime in. Engaged turns tell the Agent nobody called it, so it can still return no messages. Mentions, quotes and DMs are unchanged and always reach the Agent. Off unless groups are listed; `mode: shadow` logs judgments without replying.
- 070bb6b: Skip the assistant-profile heartbeat while HEARTBEAT.md is missing or has no task, the way the kernel scheduler's own heartbeat already did. The default heartbeat prompt only reads that file, so each idle run was a wasted model turn (about 40k prompt tokens every 30 minutes). Heartbeats with a custom prompt still run.
- Updated dependencies [974fa85]
- Updated dependencies [1e9b3d6]
- Updated dependencies [d9cc732]
  - @zhin.js/ai@1.1.43
  - @zhin.js/core@1.1.49
  - @zhin.js/runtime@1.1.11
  - @zhin.js/workroom@0.0.8
  - @zhin.js/pagemanager@1.1.12
  - @zhin.js/config-file@1.1.7
  - @zhin.js/scaffold-wizard@1.1.8

## 1.1.16

### Patch Changes

- db06de8: An outbound payload that fails to render (for example a JSX card given an object as a child) is still rejected without leaking details to chat, but now logs a warning with the reason instead of failing silently. `ZHIN_LOG_LEVEL` / `LOG_LEVEL` now take effect even when the config sets no `log_level`; an empty variable counts as unset.
- Updated dependencies [db06de8]
  - @zhin.js/core@1.1.48
  - @zhin.js/workroom@0.0.7

## 1.1.15

### Patch Changes

- 6fdd30b: Fix the occasional 5 s stall on an Agent turn (`SessionSystem waitForPersistence: timeout`) when `@zhin.js/workroom` is not installed. Only the Workroom persistence coordinator marked Agent persistence ready, so in Agent-only setups the first turn of every new Agent generation waited for the fallback timer. The Agent host now marks readiness itself when Workroom is absent, and `waitForPersistence` clears its fallback timer once readiness arrives (#857).
- 90057de: `zhin doctor --fix`（含 `--upgrade-l4 --fix`）补写依赖和 `~/.zhin` 全局实例初始化不再写 `latest`，改为使用 `@zhin.js/scaffold-wizard` 随发布生成的真实版本范围（如 `^1.1.11`）；拿不到版本的包仍保留 `latest`。
- 58b46ba: `zhin plugin check` 新增三项检查：用 Runtime 同一解析器校验 `zhin` 清单（protocol / engine / runtime / features / plugins，engine 需被当前 Runtime 满足，features 引用的包必须已声明依赖）；`peerDependencies` 策略与范围（需声明 `zhin.js`，禁止 `latest` / `*` / `file:`，本地安装版本不在范围时警告）；借用插件 `node_modules` 对打包后的 `zhin.entry` 做 import 冒烟测试。`zhin pub` 发布前自动运行 `zhin plugin check`，有错误时停止发布，可用 `--skip-check` 跳过。
- 36d2880: 新增 `zhin plugin check [dir]`：在插件目录检查 `package.json` / `zhin.entry` / `files` 白名单 / 约定目录与 prepack 脚本，并默认实际 `npm pack` 后按 `check:pack-imports` 的同一套规则检查发布包（入口与 exports 已打包、相对 import 可解析、无测试与配置、约定目录 `.ts` 均有 `.js`）。支持 `--no-pack`、`--json`、`--strict`。
- 8302701: Make the plugin config source conflict actionable. When a trusted plugin declares both `definePlugin({ config })` and a root `schema.json`, startup still stops (Zhin never picks one), and the error now names the entry file and the `schema.json` path and explains which file to delete for each choice. `zhin new` templates keep `schema.json` as their only config source and say so in `plugin.ts` and the README.
- b8317b0: `zhin runtime start --help` now lists the start options (`--mode`, `--environment`, `--no-watch`, `--once`, `--open`, `-d, --daemon`, `--log-file`) with common examples. Argument parsing is unchanged.
- 9943df6: Type the plugin config in convention commands and tools without losing inference (#857). `defineCommand.withConfig<Config>()({...})` fixes the config type and still infers `params`, `options` and the result; `defineAgentTool.withConfig<Config>()({...})` (or `defineAgentTool.withConfig<Config>()<Input>({...})` with a JSON Schema) does the same for tools. The returned definer can be shared across a plugin's files. The existing forms are unchanged: `defineCommand({...})`, `defineCommand<Config>({...})` (whose `params` still fall back to `Record<string, CommandParameterValue>`, because TypeScript has no partial type-argument inference) and `defineAgentTool<Input, Result, Config>({...})`. To get `params` inferred together with a typed config, change `defineCommand<Config>({` to `defineCommand.withConfig<Config>()({`.

  `zhin new` normal plugins now declare an `echoPrefix` option in `schema.json` and a matching `<Name>Config` type in `src/index.ts`, and use it in the echo command through `defineCommand.withConfig<<Name>Config>()`; the generated tests cover the typed config.

- a3ab153: Adapters can declare `segments.model` per segment type (extra optional string fields the model may fill, plus a prompt hint) that only that platform's Agent replies see. icqq now declares the segment types its encoder supports and a share extension, so the Agent can send music share cards from tool results.
- 61cca0b: AI 回复里引用的本地文件和 URL 媒体现在受本轮权限约束：`path` 必须通过与 `read_file` 相同的工作区与敏感路径检查，`url` 需要本轮出网权限并在每一跳都遵守 `allowedDomains`；不满足时以「附件不可用」占位。此前结构化回复可在禁止出网的回合里下载任意 https 地址，旧的 `<audio>` / `<video>` / `<file>` 写法还能把任意本地文件作为附件发出。`publishOutboundElements` 新增可选 `authority` 参数，IM 回合的回复入口已传入本轮权限。
- e8f7309: Agent structured replies now offer only the segment types the reply endpoint delivers (derived from the adapter's `segments.supported`), and the model can send quick-reply keyboard buttons. reply / forward / face are no longer offered to the model because it has no reliable source for their platform IDs.
- d87ada2: `zhin dev link <plugin-dir>` connects a standalone plugin to a bot for hot-reload development: links it under `plugins/`, declares `./plugins/<instance>`, and points the plugin's own `zhin.js` / `@zhin.js/*` at the bot's copies; `zhin dev unlink <instance>` reverts exactly that.
- 53a3f35: `zhin pub` works inside a standalone plugin (`npx @zhin.js/cli pub`), accepts a plugin directory argument, recognises plugins by their `zhin` manifest, needs `--yes` instead of hanging in non-interactive shells, rejects `private: true`, and `zhin --version` reports the real CLI version. The standalone template README and hints use `npx @zhin.js/cli pub`.
- a2ed9ce: `zhin new` templates use `@zhin.js/testing` (no `as never`) and ship every convention directory (`tools/`, `middlewares/`, …) without extra `files`/tsconfig edits; missing arguments fail fast without a TTY; standalone hints no longer suggest `pnpm add <plugin dir>`, which creates duplicate zhin package instances; `zhin search` links to npm instead of a 404 page.
- c5741c0: `runCommand(fake, definition, { source })`：传入命令的 `commands/.../index.ts`（路径或 `new URL(..., import.meta.url)`）时，先走运行时同一套约定路径校验（新导出的 `bindCommandSource`），`commands/term/[word]/[...definition]` 这类运行时会拒绝的布局在单测里也会报错；不传 `source` 行为不变。`zhin new` 生成的测试默认传 `source`。
- a13029a: `zhin new --standalone` 的提示与 README 模板：`npx zhin` 从 `zhin@4` 起等同 `npx @zhin.js/cli`，不再称其为"另一个旧包"，只提醒残留的 `zhin@3.x`。
- d13b1d7: `config:explain` now explains a list of scalars (`{ type: 'array', items: <scalar or literal choice> }`) as a single field compared as a whole, instead of refusing the whole plugin as `complex-schema`. This keeps every plugin explainable now that the framework injects the `disabledCommands` string list next to `commandNamespace`. Arrays of objects, tuples, nested arrays, dictionaries, other unions and references are still reported as `complex-schema`.
- 1971e0c: `config:explain` now explains fixed string-literal choice fields (the `anyOf` of string `const`s the Console form edits as options) as string scalars, instead of refusing the whole plugin as `complex-schema`. Other unions, arrays, dictionaries and references are still reported as `complex-schema`.

  The `@zhin.js/console-protocol` README documents that literal-choice fields are explainable.

- f7c7bdc: `zhin dev link` 先打包到临时目录再写入备份与状态，首次 link 失败时回滚且不留下缺少 `state.json` 的 `.zhin-local/`；`zhin dev unlink` 能安全清理只有 backup 没有 state.json 的残留目录。
- c618eb7: IM conversation turns now get a chat prompt: the workspace persona (SOUL.md) leads, a chat style section replaces the report-style one, and the coding-workflow sections are reduced to a short "workspace tasks" note; critical rules no longer claim to override the persona. Structured replies become `{"messages":[{"segments":[...]}]}` so the model can send several short messages, delivered in order with a short pause; a legacy single `{segments}` reply is still accepted. Workspace prompt files may use a `{{nickname}}` slot filled from `ai.agents.<name>.nickname` (default `Zhin`).
- a383380: 修复 source map：这些包之前的 `.js.map` / `.d.ts.map` 指向没有发布的 `src/`，调试和"跳转到定义"都找不到源码。现在 `.js.map` 内联了源码（`inlineSources`），也不再生成指不到源码的 `.d.ts.map`。运行时行为不变。

  预告：下一个大版本会移除发布包里冗余的 `.ts` 源码（很多包里的 `src/**/*.ts`，以及插件约定目录里与 `index.js` 并排的 `index.ts`），本次不做改动。深导入 `.ts` 文件的代码请改用包的 `exports` 入口，详见根目录 `CHANGELOG.md`。

  Source maps now embed their sources (`inlineSources`); dangling `.d.ts.map` files are no longer emitted. Heads-up: redundant published `.ts` sources will be removed in the next major. Switch any deep `.ts` imports to the package's `exports` entry.

- b3bbada: 子 agent 结果投递与主动出站（`sendElements`）也不再读取或下载模型在文本中引用的本地路径和 URL（新增 `NO_MEDIA_AUTHORITY`）；工具生成的图片 / 语音是内联 base64，不受影响。补齐 #892 只覆盖 IM 回合回复入口的缺口。
- 2264a99: **从 1.1.13 及更早版本升级（configVersion 2）**：先停止 Bot，再升级依赖，然后运行 `zhin migrate instances` 预览、`zhin migrate instances --apply` 迁移配置，最后 `zhin config check` 后重新启动。指南：https://zhin.js.org/operations/upgrades#configversion-2

  降低 v1 配置升级成本：启动、`zhin config check` 和 `zhin doctor` 检测到 v1 配置（缺少 `configVersion: 2` 或仍有 `package.json#zhin.plugins`）时，直接说明是 v1 配置，并给出停机与迁移命令和文档链接，不再报通用解析错误。`zhin migrate instances` 默认输出按键名列出的可读预览（不含任何配置值，`--json` 保留机器输出）；`--apply` 写入前把原文件复制到 `.zhin/backups/config-v2-<时间戳>/` 并打印路径与恢复方式。`zhin migrate` 默认保留精确版本、`link:`、`file:` 等锁定依赖（`--include-pinned` 才改为 latest），dry-run 结束时明确提示未做任何改动，帮助文本指向配置迁移并区分 `zhin runtime migrate`。

- c9087a9: `zhin new` 生成的插件改为按发布包目录规范构建：

  - `src/` 是库代码，编译到 `lib/`（`.js` + `.d.ts`），`main`、`types`、`exports` 都指向 `lib/`。
  - `plugin.ts` 和约定目录在打包时（`prepack`）由自带的 `scripts/build-runtime-entries.mjs` 编译成同目录 `.js`，其中对 `src/` 的导入改写为 `lib/`；`postpack` 清除这些生成文件。
  - `files` 改为白名单，不再发布 `.ts` 源码、测试和配置。

  已生成的插件不受影响。如果想迁移，可以用新版 `zhin new` 生成一个同类型的插件，对照它的 `package.json`（`main`、`types`、`exports`、`files`、`scripts`）、`tsconfig.build.json` 和 `scripts/build-runtime-entries.mjs` 修改。

  `zhin new` plugins now build `src/` into `lib/` with `.d.ts`, generate runtime-entry JavaScript at pack time, and whitelist only built files in `files`.

- Updated dependencies [8302701]
- Updated dependencies [f974c91]
- Updated dependencies [1a11207]
- Updated dependencies [8302701]
- Updated dependencies [90057de]
- Updated dependencies [9943df6]
- Updated dependencies [5be09ae]
- Updated dependencies [a3ab153]
- Updated dependencies [e8f7309]
- Updated dependencies [de5b2a1]
- Updated dependencies [5afc18f]
- Updated dependencies [29d0be9]
- Updated dependencies [c5741c0]
- Updated dependencies [d3563d9]
- Updated dependencies [d13b1d7]
- Updated dependencies [1971e0c]
- Updated dependencies [584161e]
- Updated dependencies [2a1a3d9]
- Updated dependencies [c618eb7]
- Updated dependencies [a383380]
- Updated dependencies [e40899f]
- Updated dependencies [33fa6d3]
- Updated dependencies [fbfefb7]
  - @zhin.js/command@1.1.9
  - @zhin.js/scaffold-wizard@1.1.7
  - @zhin.js/runtime@1.1.10
  - @zhin.js/core@1.1.47
  - @zhin.js/adapter@1.1.21
  - @zhin.js/console-protocol@1.1.11
  - @zhin.js/workroom@0.0.6
  - @zhin.js/ai@1.1.42
  - @zhin.js/pagemanager@1.1.11
  - @zhin.js/im-contract@1.1.5
  - @zhin.js/config-file@1.1.7
  - @zhin.js/component@1.1.8
  - @zhin.js/middleware@1.1.8
  - @zhin.js/prompt-section@1.1.7
  - @zhin.js/host-http@1.1.8

## 1.1.14

> **⚠️ 升级须知（configVersion 2）**：本版本起 Runtime 只接受 `configVersion: 2`，旧配置会被拒绝启动。先停止 Bot，再升级依赖，然后运行 `zhin migrate instances` 预览、`zhin migrate instances --apply` 迁移（自动备份），最后 `zhin config check` 后启动。恢复：`zhin migrate instances --recover rollback`。指南：https://zhin.js.org/operations/upgrades#configversion-2

### Patch Changes

- 1336c1a: 将独立管理员 RSS 订阅接入任务中心：完整目标、持久 CAS 与操作对账；新建和恢复首次抓取只建基线，投递未确认时停止且不自动重试，保留原聊天订阅归属。

  共享用途目录与 CLI 帮助新增 RSS 订阅入口，复用任务中心的实例与管理员任务流程。

- 7edd04c: 新增当前运行代内的管理员任务 REST 读写接口，使用插件自己的持久化 CAS 与幂等回执，并严格校验完整投递目标、权限与生命周期。
- 2b4d6dc: 为已保存的插件配置提供只读字段来源与当前代一致性解释。复用同一次文件/运行代观察，仅返回有界 metadata；敏感字段、环境引用和不能证明的来源保持隐藏或未知。配置解释要求完整权限，不开放给 demo，也不执行应用或发送操作。
- a50fc8a: 群欢迎可配置完整账号与会话的精确白名单，区分全部、空范围及具体会话，修正欢迎出站 requester 身份。新增只读命令权限说明与内置规则假设检查，共享真实准入的主体投影与匹配语义，不执行命令、动态默认值、平台或自定义权限检查；显式区分未知、未评估与条件匹配。
- e914a93: 为完整权限 Console 提供只读单消息诊断查询，按完整会话与消息 ID 精确过滤，不回放消息或保存正文。
- 9816c18: 将应用插件装配改为 configVersion: 2：主配置 plugins 映射实例名到包，disable_plugins 控制启停，业务配置使用顶层同名块。package.json 继续保留 features、entry、engine 等包契约，并支持静态 displayName/icon。

  这是配置格式的破坏性更新：旧配置不能继续运行，请先停止 Bot，运行 `zhin migrate instances` 预览，再使用 `--apply` 转换；提供备份与中断继续/回滚，无法无损转换的嵌套、optional 和别名碰撞需人工迁移。Runtime、Console、CLI 与创建向导统一使用新声明。

  保留框架顶层 `menuKeyword` / `menuStyle`，通过当前 generation 的 Root 配置视图供 Command Feature 消费；严格校验和配置修改不会丢失菜单设置，子实例配置保持隔离。

- 8550f17: 补齐 Host 配置字段定义与未配置区块入口，完整投影对象、字典、联合、元组和本地引用，避免 Console 丢字段或整份退回源码。原始 Runtime Schema 继续负责校验。日历、提醒、复读和短链接发布静态配置定义，禁用时也可安全配置，无需执行插件代码。
- 064b06d: 新增个人提醒 create 指令，按实例 IANA 时区解析有限中文自然时间，缺少时间或正文时逐项补问，核对纯文字预览后明确确认才保存。保留完整发送者和会话身份；取消、超时、运行代切换及不确定投递不自动创建或重试。补充中英文使用指南与入口。
- 502fc0b: 插件应用证据的声明、校验和当前代比较绑定同一配置快照；读取期间文件或运行代变化时要求重新读取，避免旧应用结果配上新文件版本。
- e9d4940: 修复 migrate 从工作区子包运行时把显式 workspace: 依赖替换为 latest 的问题，预演与实际升级均保留原依赖来源。

  恢复默认依赖安装，只有 --no-install 才跳过；pnpm 安装同步更新迁移后的锁文件；npm 锁文件与 workspace: 协议冲突时，在修改清单前给出明确提示。

- Updated dependencies [7edd04c]
- Updated dependencies [c407bd2]
- Updated dependencies [064b06d]
- Updated dependencies [2b4d6dc]
- Updated dependencies [a50fc8a]
- Updated dependencies [b58548a]
- Updated dependencies [e914a93]
- Updated dependencies [e914a93]
- Updated dependencies [e914a93]
- Updated dependencies [9816c18]
- Updated dependencies [064b06d]
- Updated dependencies [8550f17]
- Updated dependencies [7edd04c]
  - @zhin.js/console-protocol@1.1.10
  - @zhin.js/command@1.1.8
  - @zhin.js/core@1.1.46
  - @zhin.js/runtime@1.1.9
  - @zhin.js/host-http@1.1.7
  - @zhin.js/permission@1.1.7
  - @zhin.js/config-file@1.1.7
  - @zhin.js/plugin-runtime@1.1.15
  - @zhin.js/scaffold-wizard@1.1.6
  - @zhin.js/adapter@1.1.20
  - @zhin.js/workroom@0.0.5
  - @zhin.js/pagemanager@1.1.10
  - @zhin.js/component@1.1.7
  - @zhin.js/middleware@1.1.7
  - @zhin.js/prompt-section@1.1.6

## 1.1.13

### Patch Changes

- Updated dependencies [d033076]
  - @zhin.js/ai@1.1.41
  - @zhin.js/core@1.1.45
  - @zhin.js/workroom@0.0.4
  - @zhin.js/pagemanager@1.1.9

## 1.1.12

### Patch Changes

- dd7f25f: Agent 的 IM 最终回复默认使用统一的 segments JSON Schema，贯通校验、终态事件与统一发送链路，支持文字、Markdown、真实用户 mention 与图片等媒体段。拒绝非法结构并保留媒体策略、泄漏检查和非 IM 调用边界。
- Updated dependencies [dd7f25f]
  - @zhin.js/ai@1.1.40
  - @zhin.js/core@1.1.45
  - @zhin.js/runtime@1.1.8
  - @zhin.js/workroom@0.0.3
  - @zhin.js/pagemanager@1.1.8
  - @zhin.js/config-file@1.1.6

## 1.1.11

### Patch Changes

- a64716a: IM 回合的出网权限改为独立开关 `ai.agent.network`（`enabled`、`allowedDomains`），默认关闭；未设置 `enabled` 时仍兼容 `execPreset: network`。没有出网权限的回合不再向模型提供 `web_fetch` / `web_search`，并在提示词里写明真正的开启方式；拒绝信息也带上同样的修复说明，模型不再编造开关位置。
- 3ffc73d: Add `zhin dev link <zhin-path>` / `zhin dev unlink`: switch an external plugin project to a local zhin checkout by packing the full workspace dependency closure and overriding every package, so each zhin package resolves to a single instance. `zhin doctor` gains a "Zhin 包单实例" check that detects duplicate zhin package instances and suggests `zhin dev link`.
- 0c35b96: `zhin doctor` 的端口占用提示不再建议 `kill -9`，改为正常停止或 SIGTERM；缺少 `@zhin.js/tool` 时报错直接给出 `pnpm add @zhin.js/tool`；脚手架生成的 `.gitignore` 加入 `.zhin/`。
- 75e26a6: Raise the supported Node.js range to `>=22.19.0` (was `^20.19.0 || >=22.12.0`). `@zhin.js/ai` depends on undici 8, whose `engines` require Node >=22.19.0; on Node 20 it crashes at import (`webidl.util.markAsUncloneable is not a function`). CI already tests only Node 22 / 24 / 26. `zhin doctor`, `zhin new`, `zhin migrate` and `create-zhin-app` now check for and write the same range.
- cc9959e: 新增插件用的纯文本补全 `aiCompletionToken`（`zhin.js/agent` / `@zhin.js/agent/runtime`）：`completeText()` 只做一次补全、不带任何工具，复用 provider 的重试、超时和同 provider 模型降级；`untrusted` 内容按数据块渲染且不能提前闭合；传 `onBehalfOf` 时计入用量配额。`AIProvider` 新增可选的 `completeTextResult()`，返回实际作答的模型与用量。

  **行为变化**：`AIService.createAgent()` / `runAgent()` 默认不再带 `registerTool()` 注册的工具（`includeRegisteredTools` 默认改为 `false`）；需要时显式传 `includeRegisteredTools: true`。

- fdc2148: Unblock external plugin authors.

  - Published manifests no longer expose the source-only `development` export condition (it pointed at `./src/*.ts`, which is not in the tarball, so Vitest 4 and other tools that enable `development` failed to import Zhin packages). Each package now carries `publishConfig.exports` without that condition; `pnpm publish` swaps it in when packing, and the monorepo keeps source-level development.
  - `zhin new` no longer crashes without arguments (uses inquirer `select` instead of the removed `list` prompt; same fix for `zhin onboard` and `zhin pub`). The generated package.json uses `^x.y.z` ranges derived from installed versions instead of `latest`, declares capability packages as optional peers (plus devDependencies for local tests) instead of dependencies, sets `zhin.entry` to `./plugin.js` and builds sibling JavaScript on `prepack`, fixes the adapter template test, and adds `--package-name`. `--skip-install` now also skips the project-root install.

- ec526ae: 独立插件的官方创建入口统一为 `zhin new <name> --standalone`（外部插件作者用 `npx @zhin.js/cli new my-plugin --standalone`，在当前目录生成 `./<name>/`，不依赖也不修改 Bot 项目；Bot 项目内的本地插件继续用 `zhin new <name>`）。已删除 `zhin runtime init` 和 `zhin runtime create`（及导出的 `ProjectScaffolder`）：新建插件请改用 `zhin new`，新建项目用 `npm create zhin-app`。`create-zhin-app` 完成提示里 404 的“写插件”链接改为有效页面，插件开发提示改为 `zhin new`。
- Updated dependencies [a64716a]
- Updated dependencies [75e26a6]
- Updated dependencies [0c35b96]
- Updated dependencies [75e26a6]
- Updated dependencies [cc9959e]
- Updated dependencies [fdc2148]
  - @zhin.js/ai@1.1.39
  - @zhin.js/runtime@1.1.7
  - @zhin.js/adapter@1.1.19
  - @zhin.js/command@1.1.7
  - @zhin.js/component@1.1.6
  - @zhin.js/config-file@1.1.6
  - @zhin.js/console-protocol@1.1.9
  - @zhin.js/core@1.1.44
  - @zhin.js/database@1.1.4
  - @zhin.js/host-http@1.1.6
  - @zhin.js/im-contract@1.1.4
  - @zhin.js/interaction@1.1.2
  - @zhin.js/middleware@1.1.6
  - @zhin.js/pagemanager@1.1.7
  - @zhin.js/plugin-runtime@1.1.14
  - @zhin.js/prompt-section@1.1.5
  - @zhin.js/scaffold-wizard@1.1.5
  - @zhin.js/schedule@1.1.3
  - @zhin.js/workroom@0.0.2
  - @zhin.js/logger@1.1.2

## 1.1.10

### Patch Changes

- bf52b40: 修复 IM 审批静默拒绝：审批结果区分「用户拒绝 / 审核器拒绝 / 超时 / 无审批通道」，并以不诱导重试的文案返回给模型；审批提示支持回复 y/同意、n/拒绝；超时不再被当作用户拒绝记忆；owner 读取工作区内 package.json、锁文件等非机密项目文件不再需要确认（.env、密钥等仍需确认，写入审批不变）。
- bf52b40: fix(agent): 本轮策略无法执行 Shell 时不再向模型提供 bash（工具列表与目录同时过滤，load_tool 也无法再加载），万一触发会返回明确、不可重试的错误。新增 `ai.agent.masterShell`（默认 `off`）：设为 `isolated` 时，仅 IM 私聊中的 master 可在 Docker 容器内执行 bash（工作区可写、无网络、development 白名单、白名单外命令需审批），宿主无 Docker 时直接失败、不降级到宿主机。
- e4fbfb2: Semantic memory retrieval uses BM25 (#734). `memory_search` ranks with BM25 (word tokens plus CJK bigrams), and each turn now recalls the top-k entries relevant to the current message from the initiator's visible scopes into the turn context, bounded by `ai.memory.semantic.recall` (`topK` 5, `maxTokens` 400 by default), so memory cost per turn no longer grows with the number of entries. Users can view and forget memory about themselves with `/memory` and `/forget`; `SemanticMemoryRuntime` gains `list` / `delete` for management surfaces.
- 4ce55db: Add a minimal per-turn trace: `TurnTrace` collector (model calls and tokens, redacted tool-call summaries with duration and result size, denials, budget extensions and auto-continuations, nested sub-agent turns, termination) fed from the turn journal, the last 50 traces kept in `data/agent-traces/recent.json`, a new `zhin trace <turnId|last>` command, and traces attached to failing eval reports.
- 56bafda: feat(agent): 多模态感知预处理 `ai.multimodal.perception`。主模型收不了的图片 / 视频 / PDF，由配置的感知模型（如 Gemini Flash-Lite）经 provider 韧性层描述后，以 `[图片描述]` 等不可信外部内容注入，并写入会话历史；按字节 sha256 缓存，每回合有上限，失败回到原占位。描述会让回合进入“已接触外部内容”状态（高危动作需审批），`media_resolution` 事件带上来源模型。不配置时行为不变；配置错误时启动失败，`zhin config check` 同样报错。

  fix(agent): 模型 fallback 跳过不支持本回合媒体类型的候选（已接收的图片不会在 fallback 时悄悄变成占位）；带图片的回合仍以绑定的模型（`ai.agents.<name>.model`）为第一候选。

  deprecate（仍兼容，下一个 minor 移除）：

  - `ai.agents.<name>.priority` / `match`（含 `hasMedia` 等全部条件）从未生效：IM 消息总是交给 `ai.agents.zhin`。仍接受，启动时告警，不再因此校验报错；`zhin config check` 报 `ai.agent_routing_deprecated`，`--fix` 自动删除。`ai.routes` 的 `--fix` 改为直接删除。删除未导出的 `routing/route-matcher` / `match-rules`；`RouteMatchConfig` 与相关字段标记 `@deprecated`。
  - `ZhinAgentConfig.visionModel`（仅代码可设置的残留）：仍作为图片回合的后备候选，设置时告警。
  - `AgentCore.runVision` / `runVisionTurn`、`runAgentLoopVisionTurn` / `runAgentLoopVisionTurnRun` 及其类型：无生产调用方，标记 `@deprecated`。

- dbc1456: feat(agent): 后台任务插话、改向与叫停，`/tasks`、`/task stop|redirect` 命令，并从 `@zhin.js/agent` 导出后台任务模块（#732）
- a62acca: Ordinary IM turns now have a clear policy for messages that arrive while a turn is running (#725). A sender's follow-up replaces their own unanswered turn and is answered together with the earlier text, or merges into their queued turn. Other members' messages always queue and never interrupt or merge into someone else's turn. The initiator or master can stop a turn with `取消` / `cancel`. Queues are bounded by the new `ai.agent.inboundQueue.maxQueuedTurns` (default 5) and `ttlMs`, and queue waits and merges are recorded on the TurnTrace.
- 4778587: 重启与 Ctrl+C 退出时完整停止并释放端口/资源：Console 重启只设置退出码 75 后自然退出；停止流程幂等；SIGINT/SIGTERM 超过 5 秒未停完时输出仍在停止的组件并以 130/143 强制退出，停止期间再次收到信号立即退出。
- 386150d: Unify command parameters, options, validation and help; provide IM middleware defaults, exact persistent delivery targets and owner-scoped atomic state. Derive plugin configuration types, defaults, validation and Console metadata from one declaration, preserve plugin ownership and generation admission, and keep process database, scheduler and outbound resources private to the root. Reject inline configuration in isolated plugins inside their own realm; isolated configuration uses schema.json.

  Reject ambiguous optional/rest routes and undefined dynamic defaults, preserve optional parameter types and help handling, and validate Console edits with the Runtime configuration engine. Keep unrelated plugin entries cached during helper reloads, expose initial configuration metadata before login completes, and drain admitted Host operations while rejecting retired or failed-generation access.

  Keep schedule activation and hot reload atomic, preserving published jobs when a candidate fails; preserve immutable database query branches and path-only command parameters. Report background unhandled rejections for the Runtime Process Host, observe ICQQ heartbeat and reconnect login failures through the SDK reconnect policy, and normalize inline image data URLs before ICQQ file or base64 delivery.

- 8e26cf1: 配置面收敛（#735）：弃用运行时未读取的 `ai.agent.maxSkills`、`policyDenialStopAfter`、`deferredToolMaxResults`、`taskExecApprovalMode`（启动告警，`zhin config check --fix` 可移除），新增《默认行为规范》权威文档与开关清单门禁。
- 9891e66: 入站消息 `origin` 标签（self / member / peer_bot / human）与出站 ledger 兜底：

  - 新增 `Message.origin`（仅由 InboundRuntime 经 Peer Registry、出站 ledger 与 `roomMembershipToken` 端口可信判定，绝不读取正文或 metadata）。
  - self / member / peer_bot 来源的消息只记录（self 不重复记录），不触发命令、handlers、middleware、ingressRoute 或 agent turn；无法判定时 fail closed 为 peer_bot。
  - `[sender:...]` 标签增加 `origin=`（缺省时输出不变）；`createRuntimeTurnAccess` 对非 human 来源抛错。
  - `stripUserSpoofedSenderPrefix` 改为转义正文中所有伪造的 `[sender:` / `[origin:` 标签（全角 `［`），不再剥离开头。
  - 新增 `roomMembershipToken` 端口；Room 成员端口的实现、“Registry 未就绪的 Room 不开始协作”以及背景上下文块中 peer_bot 消息的标签留给后续条目（Room 激活 / Room Bus）。

- 9891e66: Move the Workroom runtime composition (`workroom-runtime`) from `@zhin.js/agent` into `@zhin.js/workroom`; the dependency direction is now `@zhin.js/workroom` -> `@zhin.js/agent`.

  - Workroom exports were removed from `@zhin.js/agent`, `@zhin.js/agent/runtime` and `zhin.js/agent`; the `zhin.js/agent` re-export surface shrank, so users who imported Workroom exports through `zhin.js/agent` must import them from `@zhin.js/workroom` instead (the export names are unchanged). `@zhin.js/agent` no longer depends on `@zhin.js/workroom`.
  - The `Local*` assignment authority types declared by the authority provider module (`WorkroomLocalAssignmentAuthorityInput`, `WorkroomLocalAssignmentResolvedAuthority`, `WorkroomLocalAssignmentAuthorityPort`) clash with the domain contracts of the same name in a single barrel; the provider variants are exported with a `WorkroomProvider` prefix.
  - Compatibility stubs at the old internal agent paths and the `./workroom/*.js`, `./portfolio/*.js`, `./data-governance/*.js` deep exports of `@zhin.js/workroom` are removed. Use the package root.
  - `@zhin.js/agent` gains three narrow host-integration exports: `collectAgentLoopTurnRun` and type `ZhinAgentPrivate` (`@zhin.js/agent/core`; `ZhinAgentPrivate` is an internal host-integration type, not a stable API), and `runWithAgentTurnConfiguration` (`@zhin.js/agent/turn`).
  - `@zhin.js/cli` and `@zhin.js/a2a` declare `@zhin.js/workroom` as an optional/dev + peer dependency (like `@zhin.js/agent`), so installing the core no longer pulls in agent/workroom.

- 9891e66: The CLI now loads `@zhin.js/workroom` optionally. Without it, `zhin runtime start` still starts the Agent and the Console Workroom endpoints return 503. A Workroom that is installed but fails to load or activate (for example a corrupt journal) still refuses startup. `zhin agent workroom|legacy-*` print an install hint when the package is missing.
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

- 9891e66: 删除 legacy 迁移代码：移除 `zhin agent legacy-runs` / `legacy-payloads` 子命令，以及 `@zhin.js/workroom` 导出的 `scanLegacyEmbeddedPayloads`、`buildLegacyRunOfflineReport`、`createLegacyRunMigrationProposal` 及相关类型。旧格式 Journal 在读取和激活时仍然 fail-closed，报错信息改为说明旧格式不再受支持。

  Projector 遇到旧明文 Projection 快照时的报错同步改为‘不再受支持’，不再引导 offline export / purge；Journal legacy guard 恢复 recordRef 重复检查。

- 0f59e70: Fix a startup race (#742): a Console restart or a signal that arrives after HTTP is listening but before the first generation finishes starting no longer crashes the process with an unhandled `Root lifecycle is stopping` error (exit code 1). The aborted start is now treated as part of the requested shutdown, so the process exits with the restart code (75) or the signal code as intended.
- 9891e66: Separate Workroom runtime code from the generic Agent runtime (`src/workroom-runtime/`) and remove Agent-core reverse dependencies on Workroom.

  Migration notes:

  - `validateWorkroomDefinitions` is no longer exported from `@zhin.js/agent/config`; import it from `@zhin.js/workroom`.
  - Workroom console fields (`workroom`, `workroomCatalog`, `workroomControl`, `workroomProfiles`, `workroomKnowledge`, `portfolioSponsor`, `effectSponsor`, `dataLifecycle`) moved from `AgentHostConsolePort` to the new `workroomHostToken` (`@zhin.js/workroom`).
  - `defineAiDatabaseModels` now registers only Agent tables; call `defineWorkroomDatabaseModels` for Workroom tables. `activateAiDatabaseStorage` no longer activates the Workroom journal/catalog; use `prepareWorkroomDatabaseStorage` (validates persisted journal headers) before it and `.activate(...)` after.
  - `plugin-runtime/deferred-capability-plan.ts` is now Workroom-free: the Workroom realization/authority code moved to `workroom-runtime/workroom-capability-realization.ts` (exported from `@zhin.js/workroom`); `createDeferredCapabilityPlan` takes an injected `ceiling` (`DeferredCapabilityCeiling`) instead of `authority`, and `isReservedControlToolName` is exported.
  - `createDeferredCapabilityPlan` now throws if the legacy `authority` option is passed (it used to be silently ignored; use `createWorkroomDeferredCapabilityPlan`), and it throws if the injected `ceiling` returns tools or skills that are not a subset of its input (by reference).
  - `RESERVED_CONTROL_TOOL_PREFIX` ('workroom\_') is exported from `@zhin.js/agent/runtime` next to `isReservedControlToolName`.

- b3fea8c: Agent turn traces are now persisted in `data/agent-traces/<day>.jsonl`, kept for 7 days with a 64 MB size cap (`ZHIN_TRACE_RETENTION_DAYS`, `ZHIN_TRACE_MAX_MB`), and redacted again when written. `zhin trace` can filter by session and time (`--sessions`, `--session`, `--since`, `--until`). A new read-only host API (`/api/agent/trace-archive/*`, full scope) backs the Console Agent Trace page (`TraceArchivePage`), which goes from sessions to turns to a turn detail with a waterfall and the raw record. Failing agent evals print a `zhin trace` command that opens the failing case's trace (#728).
- 9891e66: Harden the `@zhin.js/agent` -> `@zhin.js/workroom` boundary and tidy Workroom packaging (no runtime behavior change).

  - The architecture check now delegates the agent -> workroom source and manifest rules to pure functions (`scripts/lib/agent-workroom-boundary.mjs`) with unit tests covering bare/sub-path specifiers, barrels, type-only and dynamic imports, relative paths into Workroom directories, and all four manifest dependency sections.
  - CLI Workroom tests use the public `module.js` entry where it is reachable; the remaining internal-coordinator tests are kept (with a documented reason each) and guarded by an allowlist in `module-boundary.test.ts`. The a2a path now has tests for "package missing -> install hint with `cause`" and "other errors rethrown unchanged".
  - `@zhin.js/workroom` keeps `@zhin.js/agent` and `@zhin.js/plugin-runtime` as regular dependencies (single workspace instance; a peer-dependency move needs a lockfile update to be evaluated with the CLI peer graph).
  - The `@zhin.js/workroom` deep-path exports were fully removed in A4b; only the package root is exported.

- 9891e66: data-governance（payload vault、disclosure manifest/authority、payload lifecycle）与 `workroom-data-*`、`workroom-payload-*` 运行时装配导出从 `@zhin.js/workroom` 包根移到冻结的 `./data-governance` 子路径（C4c）。这是仅移出包根导出：默认 Workroom 装配（旧 Kernel 路径）仍然创建它们，行为不变，留到 C2 之后处理；新 Room 核心不依赖它们。`LegacyEmbeddedPayloadDetectedError` 与明文载荷拒绝（journal payload composition）仍在包根且行为不变。`@zhin.js/cli` 的导入方改为从子路径导入；没有新增可选加载器（`workroom/*` 目录外只有 type 导入）。
- 9891e66: Workroom optional-load errors: Console and a2a now degrade only when the package is truly missing; other errors surface; Console agent module assigned atomically; boundary test hardened.
- 9891e66: remote dispatch / callback / assignment 导出从 `@zhin.js/workroom` 包根移到 `@zhin.js/workroom/remote` 子路径并冻结（A2A 扩展）。默认 Workroom 装配仍会创建 Remote Callback Runtime 与 Remote Assignment Authority（旧 Kernel/runtime 路径依赖），留到 C2 之后处理；仅 A2A callback/executor HTTP transport 接线在配置 `a2a.workroomCallbacks.enabled` 时懒加载该子路径。内核事件格式与历史事件校验（fail-closed）不变。
- 9891e66: 合并 Agent 与 Workroom Console 端口时断言 key 不重叠，并补充持久化激活顺序不变量测试、架构检查与 Host token 文档。
- 9891e66: scheduler / preemption / priority authority 与 portfolio（journal、admission、capacity control outbox、sponsor、runtime 装配）导出从 `@zhin.js/workroom` 包根移到 `./scheduler`、`./portfolio` 子路径并冻结（C4b）。这是仅移出包根导出：默认 Workroom 装配（旧 Kernel 路径）仍然创建它们，行为不变，留到 C2 之后处理；新 Room 核心不依赖它们。`@zhin.js/cli` 的导入方改为从子路径导入，并新增 `loadWorkroomSchedulerPackage`。
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [c829031]
- Updated dependencies [0c17e0b]
- Updated dependencies [bf52b40]
- Updated dependencies [55811d1]
- Updated dependencies [bf52b40]
- Updated dependencies [bf52b40]
- Updated dependencies [bf52b40]
- Updated dependencies [bf52b40]
- Updated dependencies [bf52b40]
- Updated dependencies [fc75499]
- Updated dependencies [2a9d08b]
- Updated dependencies [e4fbfb2]
- Updated dependencies [56bafda]
- Updated dependencies [7d2263c]
- Updated dependencies [27da0e8]
- Updated dependencies [7d2263c]
- Updated dependencies [d91d21a]
- Updated dependencies [a62acca]
- Updated dependencies [9ab9ffb]
- Updated dependencies [1280631]
- Updated dependencies [bd78a94]
- Updated dependencies [acfaaef]
- Updated dependencies [57ea5f7]
- Updated dependencies [6e035e5]
- Updated dependencies [57ea5f7]
- Updated dependencies [55db42d]
- Updated dependencies [f48ba72]
- Updated dependencies [386150d]
- Updated dependencies [9891e66]
- Updated dependencies [3237f63]
- Updated dependencies [8e26cf1]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [4778587]
- Updated dependencies [40537e3]
- Updated dependencies [681abf3]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
- Updated dependencies [9891e66]
  - @zhin.js/adapter@1.1.18
  - @zhin.js/workroom@0.0.1
  - @zhin.js/ai@1.1.38
  - @zhin.js/core@1.1.43
  - @zhin.js/interaction@1.1.1
  - @zhin.js/runtime@1.1.6
  - @zhin.js/command@1.1.6
  - @zhin.js/middleware@1.1.5
  - @zhin.js/plugin-runtime@1.1.13
  - @zhin.js/console-protocol@1.1.8
  - @zhin.js/host-http@1.1.5
  - @zhin.js/config-file@1.1.5
  - @zhin.js/pagemanager@1.1.6
  - @zhin.js/component@1.1.5
  - @zhin.js/prompt-section@1.1.4
  - @zhin.js/scaffold-wizard@1.1.4

## 1.1.9

### Patch Changes

- 36f1d02: 修复 MySQL 8.4 初始化：TEXT/JSON 默认值生成表达式语法，文本主键与唯一键使用可完整索引的 VARCHAR，并避免向数据库驱动透传框架的 dialect 配置。

  文本索引保留大小写与末尾空格区别，并在建表前校验长度和 InnoDB 页大小；新表固定使用 DYNAMIC 行格式。

- Updated dependencies [36f1d02]
- Updated dependencies [5ab6307]
  - @zhin.js/database@1.1.3
  - @zhin.js/core@1.1.42
  - @zhin.js/ai@1.1.37

## 1.1.8

### Patch Changes

- badcc1f: Unify lazy JSX and HTML delivery across commands, inbound middleware and registered components. Remove the former JSX/template component runtimes, respect declared adapter HTML policies, and preserve author/generation ownership for automatic and explicit replies.

  Add the optional @zhin.js/components library with composable JSXRenderable display props, shared themes, symmetric spacing and local style/text overrides. Include tables, lists, Markdown with highlighted code blocks, and display-only checkbox, radio, switch and button states; provide a reusable preview gallery. Update scaffolds, examples and public authoring documentation together.

  Add optional official Tailwind static-utility compilation to inline styles. Consolidate raster rendering on @pixel.js/shotium, remove the Satori image toolkit, and align raster format contracts with actual PNG/JPEG/WebP results.

  Reject cascade-dependent Tailwind values including unset, track the installed Tailwind version in the bundled theme provenance, and preserve both repository and upstream MIT attribution. Keep optional gallery dependency failures visible and document asynchronous Tailwind initialization.

- b36452a: Add an optional TypeSafe AI Jev structured-decision provider with typed Choice, Score and Noul results, bounded cancellation-aware requests, response validation, and generation-owned cleanup. Add explicit TypeSafe setup and local doctor checks; preserve chat configuration, store credentials as environment references, and begin recommendation in shadow mode.
- Updated dependencies [badcc1f]
- Updated dependencies [b36452a]
- Updated dependencies [b36452a]
  - @zhin.js/command@1.1.5
  - @zhin.js/component@1.1.4
  - @zhin.js/core@1.1.41
  - @zhin.js/plugin-runtime@1.1.12
  - @zhin.js/middleware@1.1.4
  - @zhin.js/scaffold-wizard@1.1.3
  - @zhin.js/runtime@1.1.5
  - @zhin.js/ai@1.1.37
  - @zhin.js/adapter@1.1.17
  - @zhin.js/pagemanager@1.1.5
  - @zhin.js/prompt-section@1.1.3
  - @zhin.js/host-http@1.1.4
  - @zhin.js/config-file@1.1.4

## 1.1.7

### Patch Changes

- b9b3953: Fix adapter connection races, transport health reporting, candidate rollback and delivery acknowledgement boundaries. Separate generation admission from locally observed connectivity, reject unconfirmed message receipts, and mark uncertain delivery results without recommending automatic replay.

  Class and compact endpoints should expose a `transportState` getter to report physical connection or local listener health. Unobserved endpoints now report an unknown transport and remain offline in diagnostics. Platform stability tiers remain unchanged until real account acceptance evidence is available.

- b8c0f46: Keep native TypeScript process supervision at the CLI entry point so programmatic runtime startup does not respawn its caller. Pair the Lark proxy dispatcher with its Undici fetch implementation to support newer Node versions while retaining TLS verification and delivery uncertainty handling.
- b9b3953: Expose optional author-provided component previewProps in Console component descriptors, allowing the existing renderer to preview components with explicit sample parameters.
- b9b3953: Store the current DefaultFormatter output in Console's SystemLog transport instead of silently dropping it. Preserve the previous formatter syntax and ANSI stripping while accepting current level/category lines and multiline messages.
- b9b3953: Expose the immutable Host configuration schema to Console and use the project's root schema for its plugin configuration form. Prefer available Chinese field descriptions and enforce numeric bounds and integer constraints during Console validation.
- b9b3953: Validate persisted Workroom Endpoint bindings against the exact projected candidate generation, including adapters authored by the project root. Defer file-backed Endpoint validation until candidate activation. Resolve Console Endpoint package aliases consistently with discovery and reject ambiguous aliases instead of selecting an account.

  Resolve Workroom human ingress from the canonical Endpoint capability identity and the operation Endpoint projection so root-local adapters use the same Catalog address as Console discovery. Unknown or duplicate canonical identities cannot select another account.

- b9b3953: Return permission-aware plugin management metadata for Demo connections and expose a readOnly flag on plugin details, so Console can hide configuration and management actions that the current connection cannot use.
- b9b3953: Return HTTP 403 for Console RPC operations rejected by an authenticated Demo token, preserving 401 for invalid credentials and preventing denied operations from acquiring runtime resources.
- b9b3953: Keep foreground runtime starts under the process supervisor even when Node supports native TypeScript, so an authorized Console restart restores the Host instead of leaving it stopped with exit code 75. Ordinary foreground failures and once-mode exits keep their existing behavior.
- b9b3953: Bound QQ startup to 30 seconds with cancellation and late-client cleanup, own asynchronous CLI startup failures, and patch qq-official-bot session startup so authentication/receiver failures reject the returned promise without orphan rejection or lost synchronous readiness.

  Encode native QQ callback buttons with official action type 1, subscribe to interaction events by default, and map SDK action notices into canonical clicks with platform ACK and honest source-message association metadata.

  Reject outbound messages containing segments excluded by an explicit adapter supported policy, and reject unimplemented QQ share cards instead of silently dropping title/description/URL while confirming neighboring text.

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
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
- Updated dependencies [b9b3953]
  - @zhin.js/adapter@1.1.16
  - @zhin.js/im-contract@1.1.3
  - @zhin.js/core@1.1.40
  - @zhin.js/console-protocol@1.1.7
  - @zhin.js/host-http@1.1.3
  - @zhin.js/ai@1.1.36
  - @zhin.js/command@1.1.4
  - @zhin.js/component@1.1.3
  - @zhin.js/config-file@1.1.3
  - @zhin.js/schedule@1.1.2
  - @zhin.js/runtime@1.1.4
  - @zhin.js/middleware@1.1.3
  - @zhin.js/pagemanager@1.1.4

## 1.1.6

### Patch Changes

- c93181c: Start the Console control plane before Adapter activation so QR codes, sliders, and other login challenges can be completed from the web Console while the first Runtime generation is still starting.
- Updated dependencies [43eda99]
- Updated dependencies [0de4836]
- Updated dependencies [f12e39a]
  - @zhin.js/core@1.1.39
  - @zhin.js/runtime@1.1.3
  - @zhin.js/pagemanager@1.1.3
  - @zhin.js/command@1.1.3
  - @zhin.js/config-file@1.1.2
  - @zhin.js/adapter@1.1.15

## 1.1.5

### Patch Changes

- 36c2eb9: Add schema-driven database setup with explicit live-tested server and driver versions, validate environment-backed connection options before startup, and generate safe database examples for new projects.

  Make durable timestamp columns portable across SQL dialects, preserve dialect-specific identity syntax, migrate legacy inbox tables before their first millisecond timestamp write, and encode canonical conversation keys at the database boundary so PostgreSQL accepts them.

  Keep legacy durable conversation rows readable, normalize transaction results consistently, and make production mode select the matching environment overlay by default.

- a417170: Fix MySQL, PostgreSQL, MongoDB, and Redis behavior found by live database integration tests, including deterministic table initialization on single database connections. Generate endpoint IDs consistently, emit pnpm 11 workspace build permissions from new projects, and report the selected AI session database accurately during initialization.
- 7a65d32: Load server TSX features through the active process loader or the CLI's scoped fallback loader, preserve explicit loaders across supervised restarts, and scaffold the JSX compiler settings advertised by the feature conventions.
- Updated dependencies [5b5d270]
- Updated dependencies [36c2eb9]
- Updated dependencies [95b24d4]
- Updated dependencies [a417170]
- Updated dependencies [7a65d32]
  - @zhin.js/im-contract@1.1.2
  - @zhin.js/core@1.1.38
  - @zhin.js/database@1.1.2
  - @zhin.js/plugin-runtime@1.1.11
  - @zhin.js/ai@1.1.35
  - @zhin.js/scaffold-wizard@1.1.2
  - @zhin.js/runtime@1.1.2
  - @zhin.js/adapter@1.1.15
  - @zhin.js/pagemanager@1.1.2
  - @zhin.js/host-http@1.1.2
  - @zhin.js/command@1.1.2
  - @zhin.js/component@1.1.2
  - @zhin.js/config-file@1.1.2
  - @zhin.js/middleware@1.1.2
  - @zhin.js/prompt-section@1.1.2

## 1.1.4

### Patch Changes

- e27d227: Make package cutover add the Feature declarations and direct provider dependencies required by discovered capability directories in existing plugins, while preserving customized plugin entry files.

## 1.1.3

### Patch Changes

- a450714: Move Agent Host MCP declaration validation and normalization into the Agent Host configuration boundary.
- 6f3f2b9: Move Agent turn identity, inbound media transcription, terminal outcome handling, and outbound text fallback conversion into a cohesive content boundary.
- c861789: Own the Agent lifecycle event contract inside the Agent package and remove the
  classic Plugin event subscription bridges. Runtime consumers now subscribe
  through explicit event targets instead of Plugin AsyncLocalStorage. Agent event
  publication no longer double-writes into `Plugin.dispatch()`, and Core no longer
  declares Agent or Schedule events in `Plugin.Lifecycle`. Replace the process-global
  activity bus with a generation-owned Resource, and remove concrete Plugin objects
  from ZhinAgent and its tool security path.
- 5913cd1: Extract Agent Tool Feature publication from the composition root into one cohesive publisher. MCP, Host extension, schedule, home, native, todo, interaction, knowledge, image, and semantic-memory tools now enter a candidate generation through the same explicit boundary.
- 62dee52: Rename the Agent Tool policy field from `approval` to `requiresApproval`, so values such as `never` and `always` state when human approval is required. Remove the old field without a compatibility alias and migrate built-in, adapter, feature, and utility Tools to the canonical contract.
- eb0100a: Model per-turn tool execution, Workroom priority authorization, and generation-owned governed dispatch as concrete classes with private dependencies. Construct these implementations directly and remove their anonymous-object factories.
- 13f7301: Model owner-scoped database and schedule hosts as concrete classes over a shared abstract resource-host base. Construct the classes directly and remove the anonymous-object host factories.
- 6b0415a: Move Agent Host composition, database activation, runtime introspection, and MCP lifecycle helpers to `@zhin.js/agent/runtime`, and remove the classic `ToolRuntime` machinery from the package root. `composeZhinAgentRuntime` now returns the composed runtime carrying its internal Host contract, so the CLI no longer imports or calls `asPrivate` itself.
- cdcdc18: Separate Agent Host configuration parsing, Workroom startup policy, and storage-mode validation from the runtime installer.
- 4cdc603: Move Sponsor Room control target resolution and Catalog space identity into the Workroom Projection boundary.
- 7d1c0be: Expose Workroom startup as one cohesive Host composition boundary instead of assembling every subsystem in the Agent Host installer.
- 244e475: Add a shared CLI and Console plugin-management transaction for install, update,
  uninstall, configuration validation, lifecycle control, diagnostics, Marketplace
  discovery, and Endpoint connectivity checks. Console mutations use revision checks,
  exact-version plans, post-operation verification, and recoverable manifest and
  lockfile snapshots.
- ab9bdb4: Construct each Agent Host candidate as one validated runtime foundation that owns AI services, Agent composition, semantic memory, schedules, Home integration, traces, and lifecycle cleanup.
- 1886d15: Encapsulate Agent Host ports, turn infrastructure, and late-bound Console controls behind one generation-owned publisher.
- 36d089f: Centralize Workroom acceptance projections, risk evidence, context release, effect authorization, and accepted-source replay in one coordinator.
- 8bf94f5: Encapsulate Workroom Assignment authority, planning supply, capability projection, and local execution lifecycle behind one coordinator.
- 534028e: Centralize Workroom data-governance authority resolution, storage activation, lifecycle publication, payload verification, and generation reconciliation in one coordinator.
- c0035b0: Encapsulate durable Workroom Effect composition, blocker ownership, activation, and cleanup behind one coordinator.
- 3327f45: Centralize Workroom scheduler, preemption, Portfolio control, and remote callback lifecycle ownership in one coordinator.
- 20f3d04: Centralize Workroom portfolio, assignment, projection, scheduler, preemption, and remote callback lifecycle ownership in one coordinator.
- 85ecb3c: Encapsulate durable Workroom human ingress authorization, proposal application, recovery, and turn handoff behind one coordinator.
- 255f795: Encapsulate governed Project Knowledge, generation leases, Assignment context projection, and Sponsor control behind one coordinator.
- b1712df: Move Workroom planning readiness, bootstrap publication, disclosure authority, and authenticated Console controls into a dedicated coordinator.
- 6d51c25: Encapsulate durable Workroom Portfolio state, Sponsor authority, governance, and capacity admission behind one coordinator.
- 205b716: Centralize Workroom Profile publication authority, generation views, run pinning, and acceptance projection in a dedicated coordinator.
- 16eaeee: Encapsulate Workroom projection persistence, outbound delivery, binding renewal, and scheduler lifecycle behind one coordinator.
- 8ededb6: Remove the classic Plugin-tree Agent discovery path. Workspace Agent discovery now accepts only a project root, package Agent surface discovery accepts a filesystem descriptor, and plugin-packaged Agents remain owned by the generation Feature provider.
- f3c3cfc: Separate Agent instance construction and Assistant Schedule/Home runtime composition from the Agent Host installer.
- 249c0d2: Move IM-to-Agent turn mapping, identity policy, interaction ports, intent resolution, and delivery receipt mapping into one cohesive runtime module.
- c5d6ea6: Move Workroom planning bootstrap, acceptance policy, capability pack, profile overlay, and scheduler policy construction into one cohesive module.
- 520f400: Move Workroom Projection binding, convergence, reply provenance, and ingress ownership policy into one cohesive runtime module.
- d199cad: Replace the anonymous Agent ingress route with a generation-owned class that encapsulates trigger, authorization, reply, capability, and turn execution state.
- 96ade3e: Encapsulate Console message bridging, event history, and SSE stream lifecycle in one event delivery module.
- 4e6addc: Encapsulate Console login-assist subscriptions in an installation-owned class and isolate durable conversation lookup.
- 79620bc: Encapsulate each Console RPC request's generation lease and capability context in a lifecycle-owned request scope.
- 18b3bd6: Separate Console schema conversion from plugin manifest and filesystem lookup, and encapsulate project schema discovery in a reusable catalog.
- fed5a27: Encapsulate native TypeScript process supervision, startup option parsing, and environment loading behind the CLI start-process module boundary.
- 8740059: Standardize TypeScript capabilities on named module directories such as `commands/foo/index.ts`, `middlewares/audit/index.ts`, `handlers/message-receive/index.ts`, `pages/workroom/index.tsx`, and `mcps/filesystem/index.ts`. Only the fixed `index` entry is discovered; sibling files remain private helpers.

  Command route segments come from directories, while `[name]`, `[[name]]`, `[...name]`, and `[[...name]]` directories declare dynamic parameters. Plugin owners do not enter the route unless their config explicitly sets `commandNamespace`; Endpoint `commandPrefix` remains platform-owned and defaults to an empty string.

  Migrate the built-in adapters, plugins, examples, generators, migration tooling, hot reload classification, Agent authoring surfaces, documentation, and release artifacts to the explicit entry convention.

  Make Tool ownership and progressive disclosure explicit across all four supported locations: plugin-public `tools/`, Agent-private `agents/<name>/tools/`, Skill-private `skills/<name>/tools/`, and Agent-Skill-private `agents/<name>/skills/<name>/tools/`. Move adapter and group-suite operations that require domain instructions into their owning Skills so `load_skill` is the only path that unlocks their schemas.

  Remove the package-root `agent/` convention. Public capabilities now use named package-root directories, schedules use `schedules/<name>/index.ts` or `plugin.ts` injection, MCP connections use `mcps/<name>/index.ts`, Prompt Sections use `prompt-sections/<name>/index.ts`, Agent definitions use `agents/<name>/`, and permission vocabulary is published as `PERMITS.md`.

- 3744c57: Extract Workroom persistence selection and activation from the Agent Host composition root into a lifecycle coordinator that owns file/database activation, migration, and readiness.
- 63d1f7a: Require `$`-prefixed Markdown Agent entries and generate `$`-prefixed plugin Agent skills. Unprefixed files in both directories remain ordinary colocated documentation and support files.

  This completes the explicit convention-entry rule across file-discovered framework capabilities; `skills/<name>/SKILL.md` remains a directory-bundle convention whose supporting files are already ignored.

- 25a845a: Unify Skills on `skills/<name>/SKILL.md`, support Agent-private Skills and nested Skill-private Tools, publish and mount existing plugin Skills, add governed Skill metadata and Turn access filtering, unlock only already-admitted same-owner Tools, and make `on-risk` and `once` approval behavior precise.
- 9110ab8: Move optional Speech loading and pipeline ownership into the CLI composition root. Agent media handling now depends on an explicitly injected `AudioTranscriptionPort`; Core no longer exposes a process-global Speech loader, and Logger no longer exposes the process-global warn-once registry.
- 7570bc7: Extract Console RPC request handling into a dedicated route-registration module without changing its public API or behavior.
- 3d42fc9: Replace the YAML-only configuration adapter with the format-neutral `@zhin.js/config-file` module. YAML and JSON Root configurations now share one transactional file lifecycle with revision checks, atomic commit, rollback, and generation handoff; JSON is no longer loaded as a non-transactional startup snapshot. Configuration document ports and canonical immutable patch semantics now live in the foundational Plugin Runtime contract, so persistence adapters do not depend on schema composition and generation implementations.
- eb3227a: Move Endpoint project-configuration persistence behind the root-owned `EndpointConfigurationStore` resource. The Adapter package now owns only command semantics and no longer imports Node filesystem, path, or YAML APIs; CLI owns canonical YAML and `.env` persistence, while QQ and ICQQ special binding flows use the same injected boundary. Remove the old direct persistence helpers and reject legacy `plugins` arrays instead of promoting them at runtime.
- 193614d: Replace the positional Console route registration API with a self-describing named dependency contract.
- 4ca0ac6: Route Agent turns through a narrow Workroom port instead of depending on internal execution, ingress, and projection coordinators.
- d844144: Move Bash execution to a native generation ToolFeature backed by an explicit execution port and the typed Turn policy. Remove the classic Bash tool API, hidden input authority channel, and `createBuiltinTools` Bash entry.
- c8d5a49: Organize Agent Host configuration, runtime composition, publication, tools, and turn routing behind one cohesive internal module.
- 771d6de: Organize Console Host composition behind a narrow module boundary and encapsulate project configuration I/O with per-host write serialization.
- aa73470: Organize Workroom Host implementation behind a cohesive module directory and narrow internal entry point.
- 1fa1c09: Replace the process-wide proxy URL and fetch cache with provider-owned `AiHttpTransport` instances. Model discovery, text generation, image generation, and generated-image downloads now use the owning provider's transport, and disposing `AIService` waits for proxy agents to close.
- 056d8a7: Separate Console API installation from route composition and bind IM message subscriptions to generation lifecycle ownership.
- e561309: Give each IM runtime one dedicated conversation owner for event-store replacement, inbound and outbound fact recording, notice normalization, reference lookup, context aggregation, and consumer cursors. Split the conversation contract into reader and writer ports so Agent and CLI receive only the read capability while Core retains mutation authority.
- d4c6175: Move generation-leased Endpoint discovery, capability lookup, Console delivery, controls, and management into a dedicated `EndpointRuntime`. Remove the flat Endpoint methods from `ImRuntime`, migrate Host composition to `im.endpoints`, and narrow the outbound Host dependency to its required runtime port.
- 103b5d3: Move rendering, outbound policy projection, middleware execution, Endpoint delivery, conversation recording, and observer publication into one `OutboundDeliveryRuntime`. Replace the flat `ImRuntime.onMessage()` method with a read-only `messageEvents` subscription source and narrow Console message and Inbox dependencies to explicit ports.
- f4387ef: Publish `generate_image` as a generation-owned native Tool Feature for both main and subagent turns. Provider lookup and image defaults now stay with the Host-owned `AIService`, execution follows the canonical `ToolIndex` and `TurnToolRuntime` path, and the detached class-based implementation is removed.
- 75920c4: Replace the process-global LLM provider, transport, live-model resolver, and language-model caches with owner-scoped `LlmApiRuntime` instances. Agent loops and compaction now require an explicit completion port; AIService, ZhinAgent, subagents, deferred workers, and the CLI composition root retain and inject their own runtime. Remove the global registration, lookup, resolver, cache-reset, and test-reset APIs.
- 5c1ea6c: Replace the process-global Owner approval helpers with `OwnerApprovalRuntime`, owned by each `ZhinAgent` and injected into command handling and exec policy evaluation. Remove classic `Plugin` lookup wrappers, the unreachable pending-approval map and shorthand, and its misleading stability metric.

  Split strict V2 persistence into a private store that validates complete documents and writes atomically. V1 files are rejected without online migration or rewriting; retained approvals must be recreated explicitly.

- cd4f240: Replace the detached class-based `knowledge_search` implementation with a generation-owned Tool Feature backed by the explicit `KnowledgeIndex` contract and encapsulated `MarkdownKnowledgeIndex`. The CLI publishes it to main and subagent turns only when `ai.knowledge.baseDir` is explicitly configured inside the project root. Knowledge indexing is bounded, abort-aware, deterministic, and shared by both execution paths.
- 666fca5: Make the process composition explicitly own and dispose the Console system log transport and cleanup timer.
- a35fa68: Encapsulate generation-scoped Workroom journals, catalogs, Kernel authorities, governed projections, and data-governance binding behind one runtime foundation.
- ddbb92e: Isolate adapter Skills under platform-specific Agents and automatically select the matching platform Agent for IM ingress, preventing unrelated adapter Skills from entering another platform's prompt surface.
- 2dbbc15: Classify watched Root configuration changes by their actual Host and Plugin projections, reload only affected Plugin subtrees, and request a process restart for Host configuration changes. Reload project dotenv layers as Runtime inputs so environment references are re-expanded without mutating global process state.
- f19d598: Remove the remaining classic Agent Tool rail and the unmounted `install_skill` and retired `activate_skill` protocols. Skill loading now uses the polymorphic `SkillInstructionSource` contract and typed read results, `spawn_task` owns its explicit turn-bound definition, and Web, file, orchestration, spawn, and Skill modules replace the former catch-all `builtin` directory. Remove the unused ToolSelection collector and its compatibility exports so the generation Tool catalog remains the only production selection path.
- 6b70e46: Remove deprecated runtime authoring aliases instead of carrying two names for one concept. AI setup now accepts only `agentProvider` and exposes `resolveAgentProviderFromConfig`, HTTP Host consumers use the canonical Console endpoint contract directly, and activity feedback resolution goes through `ActivityFeedbackPolicy`.
- cb61227: Remove the implicit classic `web_search` Tool from standalone `AIService` agents. Standalone capabilities are now explicit through per-agent `tools` or the service-owned registration boundary, while the generation runtime remains the sole owner of native Web Tool Features. Move shared Web search infrastructure into the cohesive `web` module and reject ambiguous duplicate registrations.
- e0f6478: Remove plugin.yml build detection, package-name heuristics, and the unused Core PluginManifest type. Smart builds now recognize plugins through the canonical package.json zhin manifest and applications through an explicit zhin.js dependency.
- 019f5ff: Make the generation `ToolIndex` the sole Agent Tool catalog. Remove the empty ResourceHub Tool registry, its builder and Capability Seam adapter, and stop merging its empty projection into Console introspection. Agent support resources now own only Skill, SubAgent, MCP, and Hook state; plugins register Tools through `tools/<name>/index.ts` or `context.addTool()`.
- 77d5a46: Remove the retired `tool_search` and `run_deferred_task` orchestration protocol from the Agent and CLI. `discover`, `load_tool`, and `spawn_task` are now the only documented and executable orchestration vocabulary; obsolete config migration, result formatting, prompt redaction, reserved names, subagent filtering, and the detached class-based tool are removed. Config repair now preserves canonical `ai.agent` fields while removing retired model fields.
- baef56b: Require canonical dot-named Console RPCs with top-level camelCase request and response payloads, and remove legacy aliases and normalization paths.
- 65d0391: Make the instance-keyed `zhin.config.*#plugins` map a shared Plugin Runtime contract. Runtime startup helpers, Console configuration, onboarding, setup, install/uninstall, dependency diagnosis, and scaffolding now reject legacy package-name arrays instead of ignoring or promoting them; only the explicit migration pipeline reads that old shape. Remove the legacy `normalizePluginsMap` authoring API and dead create-project configuration reader, then add a repository gate that prevents compatibility branches from returning to normal configuration paths.
- 1fed817: Require the composition root to inject one `NotificationRouter` into Schedule execution and delivery. Remove the duplicate `resolveAdapter` construction path and the Task Executor adapter resolver exposure so scheduled output has one outbound routing authority.
- 698f16f: Replace ambiguous command approval modes with `ask`, `auto`, and `bypass`, add a fail-closed review Agent, and scope remembered human decisions to the current invocation, sender, or conversation.
- e5d9795: Separate Workroom, Portfolio, and Data Governance domain contracts from Agent runtime composition. Assignment grants, disclosure authority, remote execution, governed dispatch reasons, catalog validation, and effect blocker ports now belong to their domain modules; the local model assignment adapter moves to `@zhin.js/agent/runtime`. Remove the deprecated Workroom catalog config aliases and enforce the domain dependency direction in the architecture harness.
- 3066912: Separate generation-owned Agent Console ports from command, middleware, component, tool, prompt, and MCP read projections.
- 2e18385: Separate generation feature projections, persisted Agent configuration, and lease-owned Console Agent runtime assembly.
- 87756cd: Move Assistant, Agent, and Workroom HTTP endpoints into a dedicated Console route module with shared response primitives.
- 24ba833: Separate generation-bound Agent Console access and read-only Host projections from Console HTTP route orchestration.
- 872c158: Separate Console configuration documents, environment files, and plugin schema conversion behind a small project store facade. Emit only the canonical `object` field for converted object schemas.
- 30adcc4: Separate Console Host installation from static asset delivery and HTML page rendering.
- 3fa0670: Split Console entry, system, plugin, path, and runtime snapshot projections into focused modules, and replace legacy plugin detail aliases and empty context placeholders with the canonical `packageRoot` field.
- 4c0faef: Separate Console entry discovery, system overview, and plugin catalog read routes into focused modules.
- 6754319: Separate Console RPC composition contracts, extended capabilities, and Workroom Catalog operations from the request lease scope.
- 0989913: Separate authenticated Workroom governance endpoints from Assistant and Agent task routes in the Console Host.
- f0b02b3: Separate Workroom run operations from Portfolio, lifecycle, and effect governance routes in the Console Host.
- f76ca71: Separate Portfolio Sponsor, Data Lifecycle, and Effect Sponsor Console routes behind a small Workroom governance composition module.
- fcc852e: Make Agent Host installation generation-owned and fail closed: configuration comes only from the active Primary Config, Workroom planning and governance use installed generation resources, sender authorization requires the typed Message sender, and turn timeouts require a cancellation-aware callback. Move trigger and specialist-routing policy into a dedicated module.
- 507d602: Make the Root `ConfigFileDocument` the sole configuration authority for Runtime, Endpoint commands, and Console. Console source editing now preserves the active YAML or JSON format, uses optimistic revision checks, returns one consistent source-and-key snapshot, and exposes canonical `config:get-source` / `config:replace-source` RPCs without the former YAML-only compatibility names.
- df9f76b: Make Endpoint configuration persistence asynchronous and route it through the canonical transactional Root configuration port. Endpoint management now supports both YAML and JSON, materializes a missing Root config safely, serializes concurrent mutations, restores `.env` when the config commit fails, and restarts the development process after environment-file changes.
- 0724ddd: Define one Root configuration file contract across Runtime, CLI, Console, and scaffolding. Root projects now accept the documented YAML and JSON filenames, reject multiple configuration authorities, preserve JSON when edited through Console, and no longer expose TOML or TypeScript formats that Runtime cannot load.
- 0ddf7fa: Unify token-bound Workroom request authorization and split Run queries from typed control commands.
- Updated dependencies [c861789]
- Updated dependencies [1414ccb]
- Updated dependencies [743d470]
- Updated dependencies [62dee52]
- Updated dependencies [13f7301]
- Updated dependencies [cd54131]
- Updated dependencies [244e475]
- Updated dependencies [a9e4a40]
- Updated dependencies [5855db7]
- Updated dependencies [ef92a6d]
- Updated dependencies [ec921d2]
- Updated dependencies [8740059]
- Updated dependencies [25a845a]
- Updated dependencies [103f2c3]
- Updated dependencies [9110ab8]
- Updated dependencies [cd2a888]
- Updated dependencies [3d42fc9]
- Updated dependencies [eb3227a]
- Updated dependencies [44cf8cb]
- Updated dependencies [1fa1c09]
- Updated dependencies [b853dba]
- Updated dependencies [9a32872]
- Updated dependencies [e561309]
- Updated dependencies [d4c6175]
- Updated dependencies [7a0e1ca]
- Updated dependencies [103b5d3]
- Updated dependencies [5a7a7f7]
- Updated dependencies [75920c4]
- Updated dependencies [b076eae]
- Updated dependencies [cd4f240]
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
- Updated dependencies [4bc3d3c]
- Updated dependencies [31b42a8]
- Updated dependencies [135ac91]
- Updated dependencies [140cf0f]
- Updated dependencies [251e4d2]
- Updated dependencies [203ad34]
- Updated dependencies [e6c5113]
- Updated dependencies [e0f6478]
- Updated dependencies [77d5a46]
- Updated dependencies [baef56b]
- Updated dependencies [65d0391]
- Updated dependencies [698f16f]
- Updated dependencies [da0a8e3]
- Updated dependencies [2fd8017]
- Updated dependencies [5c3858e]
- Updated dependencies [cf83528]
- Updated dependencies [33ea736]
- Updated dependencies [507d602]
- Updated dependencies [df9f76b]
- Updated dependencies [0724ddd]
- Updated dependencies [0b95351]
  - @zhin.js/core@1.1.37
  - @zhin.js/ai@1.1.34
  - @zhin.js/plugin-runtime@1.1.10
  - @zhin.js/runtime@1.1.1
  - @zhin.js/console-protocol@1.1.6
  - @zhin.js/host-http@1.1.1
  - @zhin.js/command@1.1.1
  - @zhin.js/adapter@1.1.14
  - @zhin.js/middleware@1.1.1
  - @zhin.js/component@1.1.1
  - @zhin.js/prompt-section@1.1.1
  - @zhin.js/scaffold-wizard@1.1.1
  - @zhin.js/logger@1.1.1
  - @zhin.js/config-file@1.1.1
  - @zhin.js/schedule@1.1.1
  - @zhin.js/im-contract@1.1.1
  - @zhin.js/pagemanager@1.1.1
  - @zhin.js/database@1.1.1

## 1.1.2

### Patch Changes

- 33b1582: Update vulnerable dependencies and replace unsafe HTML and protocol-text regular expressions with bounded scanners.
- Updated dependencies [769e67f]
  - @zhin.js/adapter@1.1.13
  - @zhin.js/core@1.1.36
  - @zhin.js/runtime@1.1.0

## 1.1.1

### Patch Changes

- aec523c: Add authenticated GitHub Issue admission through the standard Workroom Host, isolated coding execution and Git object upload, and a digest-bound GitHub Actions candidate provider. Keep missing service identities and deployment prerequisites blocked, with durable recovery and cancellation checks.

## 1.1.0

### Minor Changes

- 1fc6270: Reset all 88 published official packages onto the owner-governed 1.1.x stable line. Packages whose historical 1.1.0 version is still available publish as 1.1.0; packages where npm permanently reserves that version use the next available 1.1.x patch. Historical higher version lines remain installable but are superseded, and routine releases after this reset are patch-only.

### Patch Changes

- a34bf91: Publish internal peer dependencies as compatible caret ranges instead of exact versions, preventing compatible internal minor releases from forcing unrelated major bumps.
- Updated dependencies [a34bf91]
- Updated dependencies [1fc6270]
  - @zhin.js/scaffold-wizard@1.1.0
  - @zhin.js/adapter@1.1.12
  - @zhin.js/ai@1.1.33
  - @zhin.js/command@1.1.0
  - @zhin.js/component@1.1.0
  - @zhin.js/config-yaml@1.1.0
  - @zhin.js/core@1.1.35
  - @zhin.js/database@1.1.0
  - @zhin.js/host-http@1.1.0
  - @zhin.js/im-contract@1.1.0
  - @zhin.js/interaction@1.1.0
  - @zhin.js/logger@1.1.0
  - @zhin.js/middleware@1.1.0
  - @zhin.js/pagemanager@1.1.0
  - @zhin.js/plugin-runtime@1.1.9
  - @zhin.js/prompt-section@1.1.0
  - @zhin.js/runtime@1.1.0
  - @zhin.js/schedule@1.1.0

## 4.0.1

### Patch Changes

- f7ee28d: Add snapshot-scoped readiness probes and `zhin doctor --live` for required database, endpoint slots and Agent bindings. Load optional Agent and Workroom dependencies on demand so IM-only projects can start without the AI stack, while preserving Agent command help.
- Updated dependencies [f7ee28d]
- Updated dependencies [f7ee28d]
  - @zhin.js/adapter@1.2.2
  - @zhin.js/runtime@1.0.19
  - @zhin.js/core@1.5.16
  - @zhin.js/pagemanager@2.0.23
  - @zhin.js/config-yaml@1.0.19
  - @zhin.js/a2a@4.0.1
  - @zhin.js/agent@1.2.1
  - @zhin.js/speech@3.0.16

## 4.0.0

### Patch Changes

- d19e976: Repair Workroom bootstrap, planning, governed payload, Portfolio assignment, scheduling, projection, acceptance, and graceful shutdown flows so fresh self-hosted projects can execute `/work` end to end.
- Updated dependencies [12325e1]
- Updated dependencies [d19e976]
  - @zhin.js/agent@1.2.0
  - @zhin.js/a2a@4.0.0

## 3.0.23

### Patch Changes

- a728a20: Expose the token-bound Console principal for safe Workroom sponsor initialization, generate the missing governed Console disclosure sink, use one canonical Catalog binding digest, and renew stale Project disclosure authorities after Catalog or Sponsor changes.
- Updated dependencies [a728a20]
  - @zhin.js/host-http@1.0.17
  - @zhin.js/agent@1.1.22
  - @zhin.js/a2a@3.0.22

## 3.0.22

### Patch Changes

- fcbff21: Add durable Console plugin lifecycle controls and support secure multi-listener HTTP, HTTPS, and WebSocket hosts.
- Updated dependencies [fcbff21]
  - @zhin.js/host-http@1.0.16
  - @zhin.js/runtime@1.0.18
  - @zhin.js/a2a@3.0.20
  - @zhin.js/pagemanager@2.0.23
  - @zhin.js/config-yaml@1.0.18

## 3.0.21

### Patch Changes

- 882a08a: Complete first-run Workroom disclosure setup with explicit model-processor contracts, a self-hosted Root-private AES/HMAC authority, Catalog-bound P12 publication, Console diagnostics, and fail-closed regression coverage.
- Updated dependencies [882a08a]
  - @zhin.js/agent@1.1.20
  - @zhin.js/ai@1.5.9
  - @zhin.js/runtime@1.0.17
  - @zhin.js/a2a@3.0.20
  - @zhin.js/core@1.5.15
  - @zhin.js/pagemanager@2.0.23
  - @zhin.js/config-yaml@1.0.17

## 3.0.20

### Patch Changes

- c9823b7: Pass the digest-free Capability Pack manifest input through first-time Workroom bootstrap instead of re-submitting the canonical published shape.

## 3.0.19

### Patch Changes

- d85eddd: Add an end-to-end first-time Workroom planning setup flow: configure trusted Pack publishers, diagnose token/Catalog/Profile/Policy joins in Console, and bootstrap a governed Capability Pack, active Project Profile, and Planning Policy from the exact current generation.
- Updated dependencies [d85eddd]
  - @zhin.js/ai@1.5.8
  - @zhin.js/agent@1.1.19
  - @zhin.js/host-http@1.0.15
  - @zhin.js/runtime@1.0.16
  - @zhin.js/core@1.5.15
  - @zhin.js/a2a@3.0.19
  - @zhin.js/pagemanager@2.0.22
  - @zhin.js/config-yaml@1.0.16

## 3.0.18

### Patch Changes

- a5ee497: Stop Workroom feedback loops in shared IM rooms by consuming trusted Bot principals without confusing Endpoint aliases with platform user IDs. Admit explicit mentions on member Bot endpoints, route projection replies through each member's configured or default primary endpoint, and keep governed `/work` requests inside Workroom when planning is unavailable. Converge stale Workroom projection bindings to the interaction binding revision with monotonic idempotent replay, and preserve Sponsor bindings when one Agent definition occupies multiple member roles.
- a5ee497: Validate persisted Workroom catalogs against Endpoint identities read from the candidate config instead of the previous live Adapter generation.
- ba7e17a: Prevent concurrent Workroom discussions from losing their Orchestrator handoff, route those handoffs before ordinary commands, resolve cross-Endpoint projection replies through their canonical message reference, respect the global AI trigger switch, and reject unknown canonical Console session keys when the durable inbox is available.
- d9eea4b: Continue durable Workroom discussions into the catalog Orchestrator turn instead of stopping after an inbox receipt, bypass ordinary group trigger filtering for that one-shot handoff, and only surface application results belonging to the current proposal.
- 7108d0b: Resolve uniquely mentioned Workroom members to their active Assignment, isolate Orchestrator turns from ordinary room sessions and conversation tails, remove classic subagent delegation from Workroom capabilities, deliver replies through the canonical Orchestrator Endpoint, reject untrusted bot identity metadata, and recognize implicit default Endpoints during Catalog validation.
- Updated dependencies [a5ee497]
- Updated dependencies [a5ee497]
- Updated dependencies [ba7e17a]
- Updated dependencies [a5ee497]
- Updated dependencies [7108d0b]
  - @zhin.js/agent@1.1.18
  - @zhin.js/host-http@1.0.14
  - @zhin.js/core@1.5.15
  - @zhin.js/database@1.0.81
  - @zhin.js/a2a@3.0.18
  - @zhin.js/speech@3.0.15
  - @zhin.js/ai@1.5.7

## 3.0.17

### Patch Changes

- 736fa04: Fix Workroom human-ingress replay for runtime Endpoint identities containing canonical separators, add per-member Bot/App message routes for shared rooms, acknowledge applied human input, and expose exact application errors in runtime logs.
- Updated dependencies [736fa04]
  - @zhin.js/agent@1.1.17
  - @zhin.js/a2a@3.0.17

## 3.0.16

### Patch Changes

- Updated dependencies [45d4f24]
  - @zhin.js/runtime@1.0.15
  - @zhin.js/pagemanager@2.0.21
  - @zhin.js/config-yaml@1.0.15

## 3.0.15

### Patch Changes

- c92286c: Make the Host configuration Schema a machine-readable Runtime contract so validation, generated configuration reference pages, and Console configuration projection share one source of truth.
- 54bfd6b: Introduce Prompt Sections as a generation-owned Plugin Runtime Feature. Projects can declare typed context under `agent/prompt-sections/`, select interactive or scheduled profiles and IM platforms, and govern presentation order separately from required/preferred/opportunistic budget retention. In-flight turns remain pinned to their original generation across hot reloads, required policy fails explicitly when it cannot fit, duplicate identities are rejected, and the previous mutable Agent-local discovery and platform contributor APIs are removed. ICQQ and GitHub platform guidance now use the same Feature instead of a module-global registry.

  Expose a content-free Prompt Section catalog through Console introspection, including owner, source, generation, profiles, and budget policy without disclosing prompt text. New AI projects mount the Feature automatically, and the full-bot example plus Chinese and English product documentation demonstrate the supported configuration.

- 12025ee: Project exact Endpoint control capabilities through the outbound Host and connect native typing, editable progress, ordered Agent/subagent/tool events, and transient Schedule completion states to IM activity feedback. Gate event ingress by the committed Runtime generation, pin Endpoint operations and retirement cleanup to that generation's IM snapshot, and guarantee terminal cleanup across public Agent error and cancellation paths.
- 1fc78bc: Unify native platform Client access behind the literal `adapter` discriminant. Handlers infer both native events and Clients, while command, inbound/outbound middleware, and both Agent tool authoring surfaces expose the exact operation-scoped Client through a lazy `$client` getter. Definitions without `adapter` keep `$client` typed as `unknown`, and runtime dispatch rejects adapter mismatches before resolving the Client. Bundled platform tools now use this single path instead of model-provided endpoint ids and adapter-specific dependency wrappers. Every adapter registers one Client/EventMap contract, and protocol adapters including NapCat, Milky, OneBot and Satori now produce transport-independent Client objects rather than letting Endpoint instances impersonate Clients.
- Updated dependencies [e9c6a73]
- Updated dependencies [4e8117c]
- Updated dependencies [2719580]
- Updated dependencies [902fa35]
- Updated dependencies [c92286c]
- Updated dependencies [54bfd6b]
- Updated dependencies [12025ee]
- Updated dependencies [09b14d6]
- Updated dependencies [1fc78bc]
  - @zhin.js/agent@1.1.16
  - @zhin.js/adapter@1.2.1
  - @zhin.js/runtime@1.0.14
  - @zhin.js/prompt-section@0.0.1
  - @zhin.js/core@1.5.14
  - @zhin.js/host-http@1.0.13
  - @zhin.js/scaffold-wizard@0.2.6
  - @zhin.js/plugin-runtime@1.1.8
  - @zhin.js/ai@1.5.7
  - @zhin.js/command@1.0.16
  - @zhin.js/component@1.0.13
  - @zhin.js/logger@1.0.77
  - @zhin.js/middleware@1.0.13
  - @zhin.js/a2a@3.0.16
  - @zhin.js/pagemanager@2.0.21
  - @zhin.js/config-yaml@1.0.14
  - @zhin.js/speech@3.0.14
  - @zhin.js/database@1.0.80

## 3.0.14

### Patch Changes

- b10d058: Preserve standard SSE event metadata, expose typed resumable Console event history, recover missed events before reconnecting the live stream, and allow durable unread notices to be rebuilt after a history gap.
- a94584f: Add authenticated `zhin agent workroom runs` and `zhin agent workroom run` commands for content-free online Run, Task, and Assignment status inspection, with explicit missing-token and offline-Host diagnostics.
- 3dbf990: Add content-free Workroom readiness diagnostics and authenticated Sponsor controls for exact-sequence Run cancellation and durable replan requests.
- Updated dependencies [b10d058]
- Updated dependencies [f2c532f]
- Updated dependencies [3dbf990]
  - @zhin.js/host-http@1.0.12
  - @zhin.js/adapter@1.2.0
  - @zhin.js/core@1.5.13
  - @zhin.js/agent@1.1.15
  - @zhin.js/a2a@3.0.15
  - @zhin.js/runtime@1.0.13
  - @zhin.js/speech@3.0.13
  - @zhin.js/pagemanager@2.0.20

## 3.0.13

### Patch Changes

- 67ef8c4: Publish each generation as one committed snapshot-and-state record so Runtime ownership and model sidecars cannot lag behind commit observers. `GenerationCommitEvent` now exposes `previous` and `current` committed records through their `snapshot` and `state` fields.

  Make HMR shutdown close admission and await the active reload, stop accepting generation work after a process restart is required, and isolate post-commit observer failures from the committed reload outcome.

- 5969c5b: Remove legacy compound-string message targets and Endpoint control probing. Endpoint control and outbound Host operations now carry structured `MessageRef` identities. Endpoint send has one exact result contract (a platform message id), which IM Runtime projects into `DeliveryReceipt.message`; arbitrary result guessing is removed.
- d336a3f: Remove the process-global Assistant, legacy orchestration, and session-tree registries. Host and Console operations resolve narrow projections exclusively from the request's generation-owned `AgentHostPort`; the Workroom major changeset removes `OrchestrationService` itself rather than retaining another mutable command authority. Shadow generations can no longer publish operational state before commit, retired generations cannot leak back into service, and Console no longer receives concrete mutable repositories, engines, ingress objects, or orchestration services.

  Also remove the unused process-global bootstrap gate, connection authorization queue, session agent-state store, and the empty `@zhin.js/agent/connection` compatibility subpath. The inert state-authoring contract is removed in full: `defineState`, its public definition/discovery types, `DiscoveredPluginAgentSurface.states`, `AgentSurfacePluginInfo.states`, and `agent/state/*` discovery/reporting no longer exist. These experimental APIs had no production authority or lifecycle owner; connection authorization and durable state must be supplied by explicit generation-owned ports instead.

  Remove the equally inert `defineDynamic` contract, `agent/dynamic.ts` discovery, process-global resolver registry, and per-turn prompt scratch field. Although files were reported as discovered, no production composition path ever registered them. Dynamic turn policy must be modeled as an explicit generation-owned projection rather than a latest-live module registry.

  Make the Schedule `JobWorker` the sole owner of a narrow private `ScheduleExecutionQueue`, removing the public generic orchestrator `TaskQueue`, module-level latest-generation lookup, implicit queue/timer construction fallback, speculative DAG/priority/listener APIs, and the direct-execution bypass. Queue timeout and disposal now propagate cancellation through `TaskExecutor` into the Schedule Turn, retain their concurrency/lifecycle slot until the real operation settles, settle every queued waiter, and reject use after disposal. Remove the deprecated `AssistantJob*`, `createAssistantJobStore`, `getAssistantJobsPath`, `legacyDualWrite`, and inert `jobsFile` configuration surfaces; Schedule naming and the fixed `schedule-jobs.json` path are now the only contracts.

- 0c82a7e: Remove the process-global remote Agent and task-poller registries. Remote orchestration now receives an explicitly generation-owned `RemoteAgentRegistry`; configured Agent Cards are validated and must be ready before a candidate generation can publish. Delegation, SSE continuations, non-streaming polling, and persisted-task recovery are tracked and drained by that owner, while the old public poller API has been deleted.
- b9217e4: Replace the process-global semantic-memory repository and classic memory tools with a generation-owned `SemanticMemoryRuntime` and native ToolFeature definitions. Enabling semantic memory now requires a ready Database Host and `memory_entries` model; invalid candidates fail closed instead of silently using process-global or ephemeral memory.

  Completed orchestration runs are no longer written to semantic memory implicitly. Persisting a run summary now requires an explicit, authorized memory write through the generation-owned tool/runtime, so orchestration completion and durable user memory no longer share a hidden side effect.

- 5969c5b: Wire ICQQ login challenges (QR / slider / SMS / auth) through LoginAssist so pending tasks survive Console refresh; add login.list/submit/cancel RPC and TTY stdin consumer.
- 974772e: Replace the user-facing `Prompt` vocabulary with the `UserInteraction` authoring surface for input, confirmation, and selection. Commands and handlers now expose `interaction`; IM Runtime exposes `createInteraction`; schema-driven endpoint collection is named `SchemaInteraction`. The old prompt-named interaction types and properties are removed rather than aliased. User interactions render through one canonical Markdown and keyboard/list presentation module shared by commands and Agent `ask_user` turns.

  Extract the transport-neutral interaction contract into `@zhin.js/interaction`. A discriminated `ask()` API supports text, number, confirmation, single-select, multi-select, and typed lists with structured `title`, `description`, and `tip` content. Typed `sequence()` interactions return one result object keyed by step id, render progress, and retry invalid replies without leaking invalid values to callers.

  Preserve AI Markdown and card command actions through outbound publishing. QQ delivers Markdown with native command buttons; KOOK, Discord, Telegram, DingTalk, and Lark/Feishu now declare and encode their native Markdown dialects while retaining each adapter's interaction policy. Correct QQ callback button action encoding and button style mapping.

- 5969c5b: Preserve shared-session participant attribution through conversation persistence and compaction, add explicit turn intent routing, expose the compatible supersede/FIFO overlap policy, and retain causal participants on tool journal events.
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

- Updated dependencies [67ef8c4]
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
  - @zhin.js/plugin-runtime@1.1.7
  - @zhin.js/runtime@1.0.13
  - @zhin.js/im-contract@1.0.4
  - @zhin.js/core@1.5.12
  - @zhin.js/adapter@1.1.11
  - @zhin.js/agent@1.1.14
  - @zhin.js/host-http@1.0.11
  - @zhin.js/command@1.0.15
  - @zhin.js/interaction@1.0.1
  - @zhin.js/ai@1.5.6
  - @zhin.js/a2a@3.0.14
  - @zhin.js/pagemanager@2.0.19
  - @zhin.js/component@1.0.12
  - @zhin.js/config-yaml@1.0.13
  - @zhin.js/middleware@1.0.12
  - @zhin.js/speech@3.0.12

## 3.0.12

### Patch Changes

- @zhin.js/core@1.5.11
- @zhin.js/agent@1.1.13
- @zhin.js/speech@3.0.11

## 3.0.11

### Patch Changes

- 3556601: Declare Stable Feature packages referenced by `zhin.features` as optional `peerDependencies` on official plugins/adapters (`@zhin.js/runtime` ≥1.0.12 requires features to be declared in deps/peers). Keeps authoring via `zhin.js` facades without installing Feature implementation packages into `dependencies`, and removes the need for consumer postinstall peer-patch scripts. `zhin new` scaffolds the same peer shape.
- Updated dependencies [0b8b5bd]
  - @zhin.js/ai@1.5.5
  - @zhin.js/agent@1.1.12
  - @zhin.js/core@1.5.10
  - @zhin.js/pagemanager@2.0.18

## 3.0.10

### Patch Changes

- d3920e9: Extract the `handlers/` convention into a dedicated Feature package `@zhin.js/handler`, and mount it as a platform Stable Feature on `@zhin.js/core` (inherited by Roots via `platformFeatures` / `zhin runtime start`).

  Also add the `zhin.js/middleware` facade re-export so Stable Feature authoring is consistent with `zhin.js/command` / `adapter` / `component` / `handler`.

  `@zhin.js/feature-kit` is now kit-only: handler authoring, `HandlerIndex`, and the Feature provider entry are removed. Do not list `@zhin.js/feature-kit` in `zhin.features`.

  **Authoring:** apps and plugins that depend on `zhin.js` should import `definePlugin` from the main entry (`zhin.js`) and other `define*` from facade subpaths (`zhin.js/command`, `zhin.js/middleware`, `zhin.js/handler`, `zhin.js/adapter`, `zhin.js/component`) — do not separately install `@zhin.js/plugin-runtime` or the `@zhin.js/*` Feature implementation packages. Workspace plugins/examples/adapters were updated accordingly (imports + deps; child plugins keep `zhin.features` mounts and peer `zhin.js`). CLI `zhin new` / migrate cutover scaffolds follow the same rule.

  BREAKING CHANGE: `@zhin.js/feature-kit` no longer exports handler APIs and is no longer a `type: "feature"` package.

- eb84b77: fix: 更新文档,建立正确的依赖关系
- Updated dependencies [d3920e9]
  - @zhin.js/core@1.5.10
  - @zhin.js/pagemanager@2.0.17
  - @zhin.js/adapter@1.1.10
  - @zhin.js/command@1.0.14
  - @zhin.js/component@1.0.11
  - @zhin.js/runtime@1.0.12
  - @zhin.js/agent@1.1.11
  - @zhin.js/speech@3.0.10
  - @zhin.js/config-yaml@1.0.12

## 3.0.9

### Patch Changes

- e4757a8: fix: bump
- c3c0ebf: fix: jiagouyouhau
- Updated dependencies [e4757a8]
- Updated dependencies [c3c0ebf]
  - @zhin.js/scaffold-wizard@0.2.5
  - @zhin.js/command@1.0.13
  - @zhin.js/runtime@1.0.11
  - @zhin.js/host-http@1.0.10
  - @zhin.js/agent@1.1.10
  - @zhin.js/core@1.5.9
  - @zhin.js/ai@1.5.4
  - @zhin.js/pagemanager@2.0.16
  - @zhin.js/adapter@1.1.9
  - @zhin.js/component@1.0.10
  - @zhin.js/config-yaml@1.0.11
  - @zhin.js/speech@3.0.9

## 3.0.8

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

- 6fb24dd: Replace the concrete `AIService` and `ZhinAgent` escape hatches on `AgentHostPort`
  with a canonical protocol port that lists immutable Agent bindings and executes
  `TurnRequest`s. `AgentRuntime` selections now require the immutable binding for
  the turn so provider/model state remains isolated across concurrent requests.

  Route A2A tasks through the canonical Agent runtime without synthetic IM
  messages or shared `agent.configure()` mutation. A2A callers now enter as a
  fail-closed `user` principal, cancellation propagates through the turn
  `AbortSignal`, and task completion continues to project through the A2A event
  bus.

- d162216: Replace Message-shaped session management with canonical session-key interfaces.
  `ZhinAgent.archiveSession`, `ZhinAgent.compactSession`, and the session-tree
  helpers now accept a stable session key instead of a synthetic IM Message.

  Route Plugin Runtime transcript recording, passive group context, management
  commands, and Owner approval through immutable Turn access/address data. Owner
  approval persistence now has one origin-neutral implementation shared by the
  canonical command path and the remaining classic policy adapter. Ordinary IM
  turns no longer construct a synthetic Message; that projection is isolated to
  configured collaboration Cell orchestration.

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
- Updated dependencies [6fb24dd]
- Updated dependencies [d162216]
- Updated dependencies [7427818]
- Updated dependencies [90da255]
- Updated dependencies [953cfe1]
- Updated dependencies [0e73866]
  - @zhin.js/plugin-runtime@1.1.6
  - @zhin.js/runtime@1.0.10
  - @zhin.js/core@1.5.8
  - @zhin.js/adapter@1.1.8
  - @zhin.js/host-http@1.0.9
  - @zhin.js/agent@1.1.9
  - @zhin.js/pagemanager@2.0.15
  - @zhin.js/command@1.0.12
  - @zhin.js/component@1.0.9
  - @zhin.js/config-yaml@1.0.10
  - @zhin.js/speech@3.0.8

## 3.0.7

### Patch Changes

- 36cb1ca: fix(core): 入站 Message 的 sender.roles 携带 master/trusted 框架角色

  ImRuntime 新增 `enrichSender` 选项，在构造 Message 前由组合根（start-command）注入，
  从 config 的 `ai.trigger.masters`/`ai.trigger.trusted` 及 endpoint 级 master/trusted 判定后
  将框架角色合并进 `sender.roles`。整个下游链路（命令分发、agent ingress）均可直接读取。

- Updated dependencies [36cb1ca]
  - @zhin.js/core@1.5.7
  - @zhin.js/agent@1.1.8
  - @zhin.js/speech@3.0.7

## 3.0.6

### Patch Changes

- Updated dependencies [7945544]
  - @zhin.js/command@1.0.11
  - @zhin.js/agent@1.1.7
  - @zhin.js/adapter@1.1.7
  - @zhin.js/core@1.5.6
  - @zhin.js/runtime@1.0.9
  - @zhin.js/speech@3.0.6

## 3.0.5

### Patch Changes

- Updated dependencies [2d0a622]
  - @zhin.js/command@1.0.10
  - @zhin.js/adapter@1.1.7
  - @zhin.js/core@1.5.5
  - @zhin.js/runtime@1.0.9
  - @zhin.js/agent@1.1.6
  - @zhin.js/speech@3.0.5

## 3.0.4

### Patch Changes

- 0de46a8: 删除进程级 `AgentRuntimeRegistry` 与按 Endpoint 复制 `ZhinAgent` 的运行时子图。

  Plugin Runtime 现在只有一个 generation-owned Agent 权威；协作任务通过显式 binding 在该 Agent 的 SubAgent 系统中执行，不再通过 Endpoint key 查找或隐式回退到另一个可变 Agent 实例。持久化就绪状态也只提交给当前 generation 的 Agent。

  Console 的 Agent 工具、MCP、会话树、Assistant 与 Orchestration 端口统一从其正在观察的 `RuntimeSnapshot` 根资源读取 `agentHostToken`，不再拼接多个“最新 generation”全局 store。相应移除公开的 registry/bootstrap API。

  Console Host 的 Agent runtime 接口改为 lease-bound `acquireAgentRuntime`；所有异步 Session、Assistant 与 Orchestration 操作在完成前持有 generation lease，避免 HMR 中途销毁正在使用的旧代资源。

- aea1f37: Make the IM Agent route consume Host tools only through the fixed-generation capability projection. Remove the duplicate route-local `extraTools` and Bash assembly path.
- 931435e: refactor(cli): use provide pattern for agent host registries

  Agent host installer now uses provideOrchestrationService,
  provideOrchestrationRuntime, provideSessionTreeRuntime,
  provideScheduleManager, and provideAssistantRuntime with lifecycle-bound
  disposal instead of legacy set*/register* pattern. Start command removes
  deprecated env.ts and node-warnings.ts utilities (inlined as constants).
  Uninstall command recognizes config.yml/config.yaml in addition to
  zhin.config.yml. readCapabilities now awaited for proper async handling.

- daffd4c: 建立 generation-owned Agent Turn 基建并删除第二工具注册权威。

  - Tool capability 统一由 `tools/*.ts` 或 `context.addTool()` 写入候选 generation，并在 commit 后通过唯一 `ToolIndex` 发布；删除 experimental `agentToolsHostToken`。
  - Tool execution context 现必须携带 Turn AbortSignal、trace/turn/session identity 与 principal；生产工具执行等待真实 settlement 后再释放 generation lease。
  - 新增 durable Turn Journal 与 crash-safe File Journal Store，按 sequence 原子发布、跨实例拒绝 stale writer，并保留可 replay 的 terminal facts。
  - MCP 外部工具调用改走固定 snapshot 的 canonical Tool ingress、统一审批/Journal/取消链；删除 `allowApprovalTools` 绕过开关。
  - ApprovalPort 现在必须消费所属 Turn 的 AbortSignal，取消审批等待时 fail closed。

  BREAKING CHANGE: `ToolIndex.execute()` 新增必需的 invocation context；`JournalStore.append()` 新增 expected previous sequence；MCP 删除 `allowApprovalTools`；`agentToolsHostToken` 不再导出，条件式工具改用 `context.addTool()`。

- c8de3ef: Replace Home Assistant's legacy `ZhinTool` and IM `Message` execution boundary with native generation-owned Agent Tool definitions. Home authorization now consumes the authenticated canonical tool principal, and the CLI publishes Home tools only through the Tool Feature projection.

  Configured Agent and Home candidate initialization now fail closed instead of publishing a generation with the requested capability silently absent.

- 60f0fc8: Route production IM Agent turns through the Root-owned `AgentRuntime` and the
  generation-owned full `AgentTurnEngine`. Add canonical deferred capability
  loading for projected tools and skills, keep policy/audit execution under the
  turn authority, and remove the production `ZhinAgent.processTurn` bridge.
- d096f16: Replace schedule management tools' legacy `ZhinTool` and IM `Message` boundary with native Agent Tool definitions and canonical invocation identity. Schedule creation now derives creator and delivery target from the authenticated tool principal and origin.

  Remove the process-global Schedule manager registry. Every generated Schedule Tool set closes over its own generation manager, preventing in-flight old-generation turns from crossing into a newer engine.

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

- d254a81: Publish the built-in file capability family as native, generation-owned ToolFeatures on the canonical IM Turn path.

  File execution now requires explicit Turn workspace authority. The shared policy facade canonicalizes existing targets, symlinks, and missing write targets before checking workspace containment and sensitive paths, then passes that exact authorized input to the executor. Missing authority, home-relative paths, directory escape, and symlink escape fail closed. Native read, write, edit, list, glob, and grep tools consume ToolExecutionContext and AbortSignal directly; glob and grep no longer spawn shell commands.

  BREAKING CHANGE: `runTurnToolPolicies` is asynchronous and successful/approval decisions carry the authorized input. `createRuntimeTurnRequest` requires `workspaceRoot`, and canonical file tools no longer permit paths outside that workspace.

- 7123c47: Publish `web_fetch` and `web_search` as native generation-owned ToolFeatures on the canonical IM Turn path.

  Both tools now use one Turn-scoped network module that authorizes every redirect hop, rejects non-public DNS results, pins the socket connection to the reviewed address while preserving HTTPS SNI and Host, enforces cancellation, timeout, redirect, and response-size limits, and records transport policy rejection as a canonical denied tool event. Interactive IM turns receive HTTPS authority only from the explicit `network` execution preset.

  BREAKING CHANGE: the canonical web tools no longer consume ambient AsyncLocalStorage network policy or automatic fetch redirects. Deployments must explicitly select the `network` preset, and non-public or non-HTTPS targets fail closed.

- 5eedd26: Publish `todo_read` and `todo_write` as native generation-owned ToolFeatures backed by a session-addressed, crash-safe TodoStore.

  The canonical session key is now the only TODO identity. Storage filenames are hashes, replacements are serialized and atomically renamed, aborted writes are never published, and model input cannot select a chat identifier or filesystem path. `.zhin/` is now runtime-private state and generic file tools cannot read or enumerate journals, TODO documents, or other authority-owned files.

  BREAKING CHANGE: `todo_read` and `todo_write` no longer accept `chat_id`; TODO state is isolated by the canonical Turn session and moved to `.zhin/todos`.

- e1b7c01: Commit the durable Agent terminal before conversation, session, metrics, and IM
  reply projections. Projection failures are isolated diagnostics and cannot
  rewrite the committed `TurnOutcome`.
- 9b94f87: Replace Message-keyed deferred tool state with a turn-owned deferred controller. Deferred meta tools are now created by the Agent turn, concurrent turns and subagents receive isolated state, and the legacy WeakMap binding API has been removed.
- Updated dependencies [6f9c366]
- Updated dependencies [373a56b]
- Updated dependencies [0de46a8]
- Updated dependencies [c106ecc]
- Updated dependencies [ca92e03]
- Updated dependencies [b0f37ae]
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
  - @zhin.js/adapter@1.1.7
  - @zhin.js/plugin-runtime@1.1.5
  - @zhin.js/command@1.0.9
  - @zhin.js/core@1.5.4
  - @zhin.js/runtime@1.0.9
  - @zhin.js/pagemanager@2.0.14
  - @zhin.js/component@1.0.8
  - @zhin.js/config-yaml@1.0.9
  - @zhin.js/speech@3.0.4

## 3.0.3

### Patch Changes

- f8c7a54: fix: im
- Updated dependencies [f8c7a54]
  - @zhin.js/database@1.0.79
  - @zhin.js/logger@1.0.76
  - @zhin.js/schedule@0.0.5
  - @zhin.js/pagemanager@2.0.13
  - @zhin.js/host-http@1.0.7
  - @zhin.js/adapter@1.1.6
  - @zhin.js/agent@1.1.4
  - @zhin.js/command@1.0.8
  - @zhin.js/component@1.0.7
  - @zhin.js/config-yaml@1.0.8
  - @zhin.js/core@1.5.3
  - @zhin.js/plugin-runtime@1.1.4
  - @zhin.js/runtime@1.0.8
  - @zhin.js/scaffold-wizard@0.2.4
  - @zhin.js/speech@3.0.3

## 3.0.2

### Patch Changes

- afc0e66: feat!: IM 寻址全量统一为 ConversationRef（BREAKING，无兼容双轨）

  - `SendRequest` / `IncomingMessage` / `OutboundEnvelope` / `EndpointSendRequest` / `RuntimeMessageEvent` 全部收敛为 `conversation: ConversationRef` 单一寻址；`adapter` / `target` / `parent`（ChannelParent）/ `DeliveryMessageGateway` / `synthesizeConversation` / `parseLegacyConversationTarget`（core 侧）全部删除。
  - 20 个平台适配器入站直接构造 `ConversationRef`（endpoint/kind/id/parent，guild 容器与群临时会话归位）；`endpoint.send` 改读 `request.conversation`，legacy 字符串仅存在于平台 SDK 边界内部。
  - `Message` 类改为 conversation 原生（`adapter`/`target` 字段删除，`id` 为 `message?.id` getter）；owner 判定、interactive 频道键、CommandMessage 鸭式契约同步统一。
  - OutboundHost / sendEndpointMessage / console RPC / inbox / activity-feedback / 游戏插件全部 conversation 化；`MessageGateway.send` 返回 `DeliveryReceipt`。

  迁移：自定义适配器/插件的 `gateway.receive` 传 `{ conversation: { endpoint: { id, adapter }, kind, id }, content }`；发消息处 `conversation` 替代 `target`+`channelType`。

- 9f57124: feat!: 命令动态参数文件名改为 Next.js 风格（BREAKING）

  - 文件名不再携带类型：`[name:type=default].ts` → `[name].ts`（必需）/ `[[name]].ts`（可选）；类型与默认值统一在 `defineCommand({ params })` 中声明（`params.<name>.type` 必填，`default` 可选）。
  - 新增捕获所有段：`[...slug].ts` / `[[...slug]].ts`，运行时 `params.slug` 为数组；元素粒度随 `params.slug.type`——`text` 逐消息段，`word`/`string` 逐词切分，`number`/`integer`/`float`/`boolean` 逐词转换（任一词失败即不匹配），结构化类型逐消息段。
  - 旧格式文件名在发现期即抛 `CommandPathSyntaxError`；动态文件名缺少对应 `params` 声明、或必需文件名的 `params` 带 `default` 同样抛错。
  - `zhin new` 模板与 `zhin runtime migrate` 产物同步输出新格式；仓库内全部适配器 / 游戏 / 工具插件命令文件已迁移。

- Updated dependencies [afc0e66]
- Updated dependencies [2e41ad5]
- Updated dependencies [9f57124]
  - @zhin.js/core@1.5.2
  - @zhin.js/adapter@1.1.5
  - @zhin.js/plugin-runtime@1.1.3
  - @zhin.js/command@1.0.7
  - @zhin.js/host-http@1.0.6
  - @zhin.js/agent@1.1.3
  - @zhin.js/speech@3.0.2
  - @zhin.js/runtime@1.0.7
  - @zhin.js/pagemanager@2.0.12
  - @zhin.js/component@1.0.6
  - @zhin.js/config-yaml@1.0.7

## 3.0.1

### Patch Changes

- c8f4d45: fix(plugin-runtime): 发布 database host 新导出（`createPluginDatabaseHost` / `databaseRootHostToken`）

  cli@3.0.0 的 `database-host-installer` 依赖这些导出，但当前 npm 上的 plugin-runtime@1.1.1 tarball 发布于导出加入之前，导致消费端 `SyntaxError: ... does not provide an export named 'createPluginDatabaseHost'`。需先发 plugin-runtime，再发 cli 使其锁到新版本。

- Updated dependencies [c8f4d45]
  - @zhin.js/plugin-runtime@1.1.2
  - @zhin.js/pagemanager@2.0.11
  - @zhin.js/host-http@1.0.5
  - @zhin.js/adapter@1.1.4
  - @zhin.js/agent@1.1.1
  - @zhin.js/command@1.0.6
  - @zhin.js/component@1.0.5
  - @zhin.js/config-yaml@1.0.6
  - @zhin.js/core@1.5.1
  - @zhin.js/runtime@1.0.6
  - @zhin.js/speech@3.0.1

## 3.0.0

### Patch Changes

- 4fbff5d: feat!: 多模态双向 Segment 一贯制（BREAKING，无兼容层）

  全框架唯一媒体表达统一为 canonical `Segment` + `MediaRef{kind: url|path|base64|file, value, mime_type?, file_name?, size?}`，新增 audio/video/file 段类型；所有第二形状（legacy `data.url/file/base64` 字段、`mediaRefFromLegacyData`/`mediaRefToLegacyFields` 桥、双写）全部删除。

  - **core**：`SendContent` 一等支持 `Segment[]`；endpoint 出站载荷只含 canonical 段；`resolveOutboundMediaPolicy` 改为纯声明驱动（adapter definition `segments.outboundMedia`），内置策略表删除，未声明回退 `url-or-text`；`ImageContent` 旧桥删除。
  - **ai**：新增 `MediaContentBlock`/`MediaBlockRef`（Segment 同构）与 `UserMessage.media`（当前 turn 媒体，**不持久化**——存储层自动剥离）；`createUserMessage(text, media?)` 签名变更（`ImageContent` 删除）；provider 边界序列化器 `filterMediaBlocksForProvider` + 能力表（缺省 image-only，不支持类型降级占位文本）；ai-sdk 桥媒体块 → SDK image/file parts。
  - **agent**：入站 turn 注入（`turn/inbound-media.ts`）——commMessage 媒体段 → 当前 turn `UserMessage.media`；图片 path 物化、音频默认 STT（`@zhin.js/speech` 可选，失败降级占位）、视频/文件占位；`publishOutboundElements` 产出 canonical Segment；`transcribeAudioPayload` 导出。
  - **cli**：`bridgeRuntimeMessage` 回复链路媒体段透传，不再压平为文本（`$reply` 直达 normalize → adapter）。
  - **全部 20 个平台适配器**：出站媒体只消费 `data.media`（url 直发 / base64 直发 / 平台上传 / 读盘），入站媒体产出 canonical `data.media`；`segments.outboundMedia` 声明与实际消费逐一核对修正；QQ 入站新增 canonical segments（image/audio/video/file/mention/face/reply），图片/语音/视频不再丢失。

  迁移：适配器/插件产媒体一律用 `{ type, data: { media: MediaRef } }`；发送 legacy `data.url/file/base64` 形状的段会被 warn 丢弃。

- 5b94d9c: refactor!: 清除 AI 双栈残留（BREAKING，无兼容层）

  - **删除 legacy 直连 HTTP Provider 栈**：`@zhin.js/ai` 的 `providers/` 目录（OpenAI/Anthropic/Ollama/DeepSeek/Google/Cloudflare/Zhipu/Moonshot 及 openai-sse/base）整体移除。生产 provider 实例早已统一经 `createSdkProviderAdapter`（AI SDK 传输）创建，旧栈为零调用死代码；Provider 类与 `OpenAIConfig` 等配置类型导出同步删除。图像生成走 `SdkProviderAdapter.generateImage`（ai-sdk-image 桥）。
  - **删除已死的 collaboration 入站管线**：`createInboundTurnPipeline` 及其 enrich/route/execute/outbound-stage、`registerAiTrigger`、`extractMediaParts`（旧 `$content` 形状读取）、`processMultimodalTurn` 主实现。`ZhinAgent.processMultimodal` 保留为薄 shim（委托 canonical 路径）；`createInboundTurnPipeline` 保留薄门面（内部走 `agent.process`）。
  - **媒体面统一到 canonical MediaRef**：新增 `normalizeMediaRefsToPayloads`（url fetch / path 读盘 / base64 直取 / 大小预检），orchestrator（bootstrap-executors）、subagent-inbound、analyze-media-tool 全部改吃 canonical refs；`payloadToVisionPart` 产出 `MediaContentBlock`；`normalizeMatchRules` 拆分为独立模块 `routing/match-rules`（行为不变）。

  迁移：若仍从 `@zhin.js/ai` import 具体 Provider 类（如 `OpenAIProvider`），改为配置驱动（`ai.providers` + `createSdkProviderAdapter`）。

- Updated dependencies [7c1e63a]
- Updated dependencies [4fbff5d]
- Updated dependencies [5b94d9c]
  - @zhin.js/command@1.0.5
  - @zhin.js/adapter@1.1.3
  - @zhin.js/core@1.5.0
  - @zhin.js/agent@1.1.0
  - @zhin.js/runtime@1.0.5
  - @zhin.js/speech@3.0.0
  - @zhin.js/pagemanager@2.0.10

## 2.0.7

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

- 9df22ff: fix(cli): `bridgeRuntimeMessage` 的 `$sender.id` 优先取 `metadata.userId`，修复 QQ/KOOK/Discord 私聊会话以昵称为 key 的问题

  QQ/KOOK/Discord 适配器入站 `sender` 传显示名、稳定平台 ID 经 `metadata.userId` 传递；此前 `$sender.id` 直接用显示名，导致私聊 sceneId 与记忆作用域随昵称变化而丢失历史。未提供 `metadata.userId` 的适配器（OneBot/ICQQ/Milky 等 sender 本身即平台 ID）行为不变。注意：升级后 QQ/KOOK/Discord 私聊会按稳定 ID 新建会话，旧昵称会话不再命中。

## 2.0.6

### Patch Changes

- d8bf702: fix: resolve GitHub security alerts (XSS, ReDoS, vulnerable dependencies)

  - Sanitize URL schemes in `resolveMediaSrc` to reject `javascript:` and other dangerous protocols
  - Replace polynomial regex patterns with loop-based `trimTrailingSlashes` to prevent ReDoS
  - Use `String.trimEnd()` instead of `/\s*$/` regex in env text merging
  - Fix incomplete URL substring sanitization in tests
  - Upgrade `adm-zip` to ^0.6.0 (fixes GHSA-xcpc-8h2w-3j85)
  - Add pnpm override to force `axios ^1.19.0` for `qq-official-bot`
  - Update transitive dependencies via `pnpm update`

- Updated dependencies [d8bf702]
  - @zhin.js/host-http@1.0.4
  - @zhin.js/scaffold-wizard@0.2.3
  - @zhin.js/agent@1.0.10
  - @zhin.js/core@1.4.3
  - @zhin.js/pagemanager@2.0.9

## 2.0.5

### Patch Changes

- Updated dependencies [45b3256]
  - @zhin.js/core@1.4.3
  - @zhin.js/runtime@1.0.5
  - @zhin.js/agent@1.0.9
  - @zhin.js/speech@2.0.3
  - @zhin.js/pagemanager@2.0.8
  - @zhin.js/config-yaml@1.0.5

## 2.0.4

### Patch Changes

- Updated dependencies [f346346]
  - @zhin.js/agent@1.0.8
  - @zhin.js/core@1.4.2
  - @zhin.js/pagemanager@2.0.8

## 2.0.3

### Patch Changes

- Updated dependencies [2a86259]
  - @zhin.js/scaffold-wizard@0.2.2

## 2.0.2

### Patch Changes

- Updated dependencies [d5cd4aa]
  - @zhin.js/runtime@1.0.4
  - @zhin.js/command@1.0.4
  - @zhin.js/pagemanager@2.0.7
  - @zhin.js/config-yaml@1.0.4
  - @zhin.js/adapter@1.1.2
  - @zhin.js/component@1.0.4
  - @zhin.js/core@1.4.2
  - @zhin.js/agent@1.0.7
  - @zhin.js/speech@2.0.2

## 2.0.1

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

- 078e3f7: 架构统一批（AURA）：

  - **EndpointLifecycle 基座**（@zhin.js/adapter 新增 `createEndpointLifecycle`）：WS/SSE 端点的 start 失败复位、仅曾 open 才退避重连（指数+jitter 可配）、stop 不重连、PONG 看门狗、定时器集中清理、陈旧事件防叠套；napcat/milky/onebot11/onebot12/satori 已迁移（删除各自手写状态机），从此同类竞态在结构上不可能再犯。
  - **Generation-store**（@zhin.js/plugin-runtime 新增 `createGenerationStore`）：模块级运行时状态的一等能力，provide 自动挂 lifecycle 反注册（代际结束自动清理）；lottery deps 与 rss db 已迁移，公开 API 兼容。
  - **Resolver 管线收敛**（@zhin.js/runtime）：解析规则统一为 local path → workspace → node_modules 单管线；optional 引用对所有 PackageResolutionError 容错（消除 message 前缀补丁）。
  - **工具目录准入统一**（@zhin.js/agent）：RegisteredToolSource 与 ExternalToolSource 共用同一 `canAccessTool` 准入（platforms/scopes/permissions/hidden 四元组全链路透传），同名覆盖 warn；AgentToolRegistration 补 platforms/scopes。两条注册通道（静态约定 vs 动态注册）职责边界已文档化。

- 5b439e6: 插件包生命周期命令补全：`zhin uninstall` 注册进 CLI 并现代化——卸载时从新格式配置（`plugins.<instanceKey>` 映射，兼容 legacy 数组）和 package.json 的 `zhin.plugins` 挂载清单中同时移除，本地插件目录 `./plugins/<name>` 改为确认后删除（替代旧 src/plugins 路径）。`zhin install` 修复"只写配置不挂载"：启用后同步把 `{package, instanceKey}` 合并进 `zhin.plugins` 清单（此前插件不会真正加载）。至此 `new / build / pub / install / uninstall / search` 全部可用且对齐 Plugin Runtime 约定。
- 43485a9: 架构对齐修复（platformFeatures 继承落地）：

  - `zhin.js` 主包 `zhin.plugins` 清空：host-router/host-api 是 legacy 插件包（`usePlugin` 入口），经 graph 加载会崩溃；新 Runtime 的 Console 由 cli 装配，门面保持纯 re-export。
  - `@zhin.js/runtime` package-resolver：`declaredDependency` 接受 `peerDependencies`（optional peer 是合法声明，未安装时由 `optional` 引用容错）。
  - `@zhin.js/cli` PackageCutover 检查器适配继承形态：依赖 zhin.js/core 时 manifest `features` 可省略 command/component/middleware（platformFeatures 继承），不再误报 blocked。
  - 文档：新增 `docs/architecture/package-topology.md`（包结构依赖图与各层 zhin 字段配置指南）。

- f0ec5ab: 五分钟首跑闭环（P1-2.1）。

  - `create-zhin-app`：依赖安装完成后自动运行项目内 `zhin doctor` 做安装后自检（Node 版本 / pnpm / 配置文件 / Console 登录条件 / 端口占用），自检失败不阻断创建流程。
  - `@zhin.js/cli`：`zhin runtime start` 启动成功后输出醒目的首跑指引（Remote Console 地址、Host `http://127.0.0.1:<port>`、token 在 `.env` 的 `HTTP_TOKEN`、Sandbox 页发送 hello），新增 `--open` / `ZHIN_OPEN=1` 自动打开浏览器（CI 与无显示环境自动跳过）；`zhin doctor` 的 pnpm 修复提示补充 corepack 方式、端口占用提示补充 `http.port` 换端口方案，AI 引导文件（SOUL/TOOLS/AGENTS）检查改为仅在启用 AI 时执行，避免 IM-only 首跑项目收到误导性警告。
  - `@zhin.js/core`：`MessageGateway` 接口新增 `setUnmatchedHandler`（此前仅 `ImRuntime` 实现类上有，Host AI 回退同款钩子），支撑单文件 bot 在无 `commands/` 约定目录时响应消息。
  - 新增 `examples/single-file-bot`：一个 `bot.ts` 即完整机器人（definePlugin + defineCommand + sandbox adapter），附 README 说明单文件与约定目录布局的取舍。

- 3e925d0: 删除 legacy 插件包 `@zhin.js/host-api` 与 `@zhin.js/host-router`（legacy `usePlugin` 插件栈下线）：

  - **包删除**：`@zhin.js/host-api`、`@zhin.js/host-router` 从仓库移除，后续版本不再发布。Console / HTTP Host 由 `@zhin.js/cli`（composition root）用 `@zhin.js/host-http` + `@zhin.js/pagemanager` 自动装配，用户无需、也不能再安装这两个插件。
  - **zhin.js**：移除对 host-api / host-router 的 optional peer 依赖；`shutdown.ts` 不再动态导入 host-api 的 `stopSseHub`（SSE Hub 生命周期由 CLI 装配层管理）。
  - **@zhin.js/mcp / @zhin.js/a2a**：移除对 host-router 的 peer 依赖；legacy `usePlugin` 入口改为本地结构类型（运行时走 `./runtime` 子路径，由 CLI 经 host-http 装配，行为不变）。
  - **@zhin.js/cli**：`config check` / `doctor` / `setup` 不再检查或写入 host 插件；全局实例（~/.zhin）脚手架不再声明 host-api / host-router。
  - **@zhin.js/scaffold-wizard**：移除 `CONSOLE_HOST_PLUGINS` 导出与 `ConsoleConfigDiagnosis.missingHostPlugins` 字段；`zhin-stack-deps` 不再含 host 包；`stack-versions.generated.json` 同步移除。
  - **@zhin.js/agent**：稳定性监控移除 host-api SSE 订阅数采集（`collectStabilityMetrics` 不再支持 `includeSse`，快照不再有 `sseSubscribers`）。

- 6cb6152: 统一消息元素通道（UNI-Channel）落地：

  - **入站契约**：`IncomingMessage.segments`（canonical Segment[]，与 content 纯文本视图同源双轨），Message 透传；AI 兜底链路经 `collectSegmentMedia` 把图片/语音/视频/文件 MediaRef 写入会话 extra——多模态输入不再丢失。
  - **出站协商**：`normalizeOutboundPayload` 升级全量 canonical 归一（复用 generic-segment-mapper），html→image 按端点 `segments.outboundMedia` 声明降级（base64 直发 / url-or-text / passthrough 自行物化）；`MediaRef.kind` 新增 `'file'` 承载平台不透明引用（file_id/resource_id）。
  - **能力声明**：`defineAdapter.segments` policy（outboundMedia / interactive），三道段门禁复活（探测点改 adapters/\*.ts，豁免名单渐进收敛）。
  - **首批迁移**：icqq 全保真出入站（CQ ↔ canonical，quote→reply 段）；milky/telegram/discord 入站媒体段恢复（附件/贴纸/callback action）；napcat/onebot11/onebot12 出站 canonical→OneBot 数组段；wechat-mp/wecom `/cgi-bin/media/upload` 与 lark `/im/v1/images` 上传通路（base64/URL 图片不再静默丢图，失败降级文本）。

- Updated dependencies [cdf64e7]
- Updated dependencies [2d0a159]
- Updated dependencies [5691aba]
- Updated dependencies [078e3f7]
- Updated dependencies [50497a5]
- Updated dependencies [9c997b2]
- Updated dependencies [09d4f25]
- Updated dependencies [43485a9]
- Updated dependencies [f0ec5ab]
- Updated dependencies [8c7d03d]
- Updated dependencies [3e925d0]
- Updated dependencies [fa66c4c]
- Updated dependencies [fa66c4c]
- Updated dependencies [6cb6152]
  - @zhin.js/runtime@1.0.3
  - @zhin.js/command@1.0.3
  - @zhin.js/agent@1.0.6
  - @zhin.js/plugin-runtime@1.1.1
  - @zhin.js/host-http@1.0.3
  - @zhin.js/scaffold-wizard@0.2.1
  - @zhin.js/config-yaml@1.0.3
  - @zhin.js/database@1.0.78
  - @zhin.js/schedule@0.0.4
  - @zhin.js/speech@2.0.1
  - @zhin.js/adapter@1.1.1
  - @zhin.js/core@1.4.1
  - @zhin.js/component@1.0.3
  - @zhin.js/pagemanager@2.0.6

## 2.0.0

### Patch Changes

- e5c84ed: Adapter 多账号：插件实例 config 支持 `endpoints: [{name, ...覆盖}]` 数组，`expandEndpointConfigs` 将一个实例展开为多个 endpoint record（id 为 `<slotId>~<name>`，顶层字段共享、逐项覆盖），替代多 `instanceKey` 方案；Console `/api/plugins` 收敛为一个插件卡片 + 多 endpoint。icqq / qq schema 与 README 补 `endpoints` 配置。

  Plugin Runtime Console Host：补 `/esm/*` React/router ESM 代理路由（legacy `consoleApiRouter` 对齐），TypeScriptClientBuilder 裸导入改写为 `/esm/<enc>.mjs`。

- 3ea84a0: Plugin Runtime 插件 agent 工具接线：新增 `agentToolsHostToken`（generation 作用域的 Agent Tools Host），插件 `setup()` 可经闭包向 Agent Host 注册工具（桥接 zod inputSchema → JSON parameters + execute 前校验），解决 Runtime 下插件 `agent/tools` 不被发现、`lottery agent deps not initialized` 的问题。lottery 7 个 `lottery_*` 工具已按此接线（`agent/runtime-tools.ts`）；`/api/introspection/tools` 合并 agent 注册工具。
- 1ddcd70: Console/契约扫尾批：

  - adapter：多 endpoint record name 改为 entry.name（Console 展示/resolve/inbox 按名唯一命中）；`expandEndpointConfigs` 增加缺名/非法字符/重名校验与告警；slack endpoint 补 `name` getter；inbox-installer / agent-host 解析 `slot~entry` 展开 id（activity-feedback 随之恢复）。
  - host-http：`schema:get`/`config:get` 兼容 `data.plugin`；extended RPC 参数顶层与 `data` 合并（cron 写操作修复）；请求审批认 `requestId`、已读认单值 `id`；`endpoint:requests`/`inboxRequests`/`inboxNotices` 行补 camelCase/扁平别名；cron 列表补 `expression/running/plugin/nextExecution/createdAt/context`。
  - cli：装配 `setOrchestrationRuntime`/`setSessionTreeRuntime`（agent-sessions/orchestration 页恢复）；`/api/stats` 补 commands/components 计数；console REST databaseHost.started 改动态 getter；`wrapModel` 支持 orderBy/limit 链式查询；接线 SystemLog 模型 + 日志 transport（logs 页有真实数据，带 7 天/1 万条清理）。
  - plugin-runtime：`DatabaseHostModel.select` 升级为链式 `DatabaseHostSelection`；新增 `system-log`（SystemLog 表定义/写入助手）。
  - agent：导出 `asPrivate`（Runtime Host 装配 session tree runtime 用）。

- ac9da66: 深化 Remote Console wire contract：统一 canonical Endpoint RPC/SSE 名称与旧别名规范化，新增共享 `ConsoleEndpointSummary`、EndpointManagement 能力词汇和方法派生能力清单。Plugin Runtime Host 与 legacy Host 现在都会在 `endpoint.list` / `endpoint.info` 返回 `managementCapabilities`，Console SDK 与官方 UI 不再按适配器名称猜测管理能力。

  发布时必须同时发布 `@zhin.js/console-protocol` 与 `@zhin.js/client`；Client 从既有 protocol 运行时依赖重导出协议常量、规范化函数和 Endpoint wire 类型。

- Updated dependencies [7db69c1]
- Updated dependencies [e5c84ed]
- Updated dependencies [3ea84a0]
- Updated dependencies [1ddcd70]
- Updated dependencies [ac9da66]
- Updated dependencies [713445c]
- Updated dependencies [15bbdb3]
- Updated dependencies [0356aa1]
  - @zhin.js/core@1.4.0
  - @zhin.js/pagemanager@2.0.5
  - @zhin.js/plugin-runtime@1.1.0
  - @zhin.js/agent@1.0.5
  - @zhin.js/host-http@1.0.2
  - @zhin.js/scaffold-wizard@0.2.0
  - @zhin.js/speech@2.0.0
  - @zhin.js/runtime@1.0.2
  - @zhin.js/command@1.0.2
  - @zhin.js/component@1.0.2
  - @zhin.js/config-yaml@1.0.2

## 1.0.95

### Patch Changes

- 90f301d: fix: log format

## 1.0.94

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

- Updated dependencies [16ec4e8]
- Updated dependencies [cc5c94d]
- Updated dependencies [447f3e2]
  - @zhin.js/core@1.3.5
  - @zhin.js/agent@1.0.4
  - @zhin.js/host-http@1.0.1
  - @zhin.js/schedule@0.0.3
  - @zhin.js/pagemanager@2.0.4
  - @zhin.js/scaffold-wizard@0.1.9
  - @zhin.js/logger@1.0.75
  - @zhin.js/database@1.0.77
  - @zhin.js/plugin-runtime@1.0.1
  - @zhin.js/speech@1.0.4
  - @zhin.js/config-yaml@1.0.1
  - @zhin.js/runtime@1.0.1

## 1.0.93

### Patch Changes

- 872c583: fix: 代码格式优化
- Updated dependencies [872c583]
- Updated dependencies [872c583]
  - @zhin.js/agent@1.0.3
  - @zhin.js/logger@1.0.74
  - @zhin.js/scaffold-wizard@0.1.8

## 1.0.92

### Patch Changes

- 5cc9c03: fix: ai 优化
- b9b3881: fix: 增加游戏引擎以及部分游戏
- Updated dependencies [5cc9c03]
- Updated dependencies [b9b3881]
  - @zhin.js/logger@1.0.73
  - @zhin.js/scaffold-wizard@0.1.7

## 1.0.91

### Patch Changes

- b2c73bd: fix: 初始化项目后,安装依赖失败
- c4575c9: fix: 输入输出优化,文档优化
- Updated dependencies [b2c73bd]
- Updated dependencies [c4575c9]
  - @zhin.js/scaffold-wizard@0.1.6
  - @zhin.js/logger@1.0.72

## 1.0.90

### Patch Changes

- 7dfafc2: fix: ai 提示词缓存优化
- ae5239c: fix: 核心包瘦身
- Updated dependencies [7dfafc2]
- Updated dependencies [ae5239c]
  - @zhin.js/scaffold-wizard@0.1.5

## 1.0.89

### Patch Changes

- d8def69: fix: 性能优化
- 2ef4896: fix: 更新概念 Bot=>Endpoint,已适配后续更多的业务场景;统一角色权限
- Updated dependencies [d8def69]
- Updated dependencies [2ef4896]
  - @zhin.js/logger@0.1.71
  - @zhin.js/scaffold-wizard@0.1.4

## 1.0.88

### Patch Changes

- Updated dependencies [d8547d2]
  - @zhin.js/scaffold-wizard@0.1.3

## 1.0.87

### Patch Changes

- 3735e96: fix: 智能家居控制
- 238de62: fix: 内置命令优化
- Updated dependencies [3735e96]
  - @zhin.js/scaffold-wizard@0.1.2

## 1.0.86

### Patch Changes

- c8f8207: fix: 修复内存泄露问题
- Updated dependencies [c8f8207]
  - @zhin.js/logger@0.1.70
  - @zhin.js/scaffold-wizard@0.1.1

## 1.0.85

### Patch Changes

- c78d2cd: fix: cli 更新,文档更新

## 1.0.84

### Patch Changes

- ccb6e24: fix: zhin.js 瘦身

## 1.0.83

### Patch Changes

- 90d9efd: fix: 处理包名
- Updated dependencies [90d9efd]
  - @zhin.js/logger@0.1.69

## 1.0.82

### Patch Changes

- 7e14f8d: fix: 统一发个版,优化一些列安全问题
- Updated dependencies [7e14f8d]
  - @zhin.js/logger@0.1.68
  - zhin.js@1.0.86

## 1.0.81

### Patch Changes

- zhin.js@1.0.85
- @zhin.js/logger@0.1.67

## 1.0.80

### Patch Changes

- 0db9fed: fix: deno deploy
- f19d2e0: fix: remove multiple runtime support
- Updated dependencies [0db9fed]
- Updated dependencies [f19d2e0]
  - zhin.js@1.0.84
  - @zhin.js/logger@0.1.66

## 1.0.79

### Patch Changes

- 775427e: fix: edge 支持
- Updated dependencies [775427e]
  - zhin.js@1.0.83
  - @zhin.js/logger@0.1.65

## 1.0.78

### Patch Changes

- 32049f5: fix: init publish
- Updated dependencies [32049f5]
  - @zhin.js/logger@0.1.64
  - zhin.js@1.0.82

## 1.0.77

### Patch Changes

- Updated dependencies [8086ccb]
  - zhin.js@1.0.81
  - @zhin.js/logger@0.1.63

## 1.0.76

### Patch Changes

- zhin.js@1.0.80
- @zhin.js/logger@0.1.62

## 1.0.75

### Patch Changes

- zhin.js@1.0.79
- @zhin.js/logger@0.1.61

## 1.0.74

### Patch Changes

- zhin.js@1.0.78
- @zhin.js/logger@0.1.60

## 1.0.73

### Patch Changes

- zhin.js@1.0.77
- @zhin.js/logger@0.1.59

## 1.0.72

### Patch Changes

- Updated dependencies [cb9fbf1]
  - zhin.js@1.0.76
  - @zhin.js/logger@0.1.58

## 1.0.71

### Patch Changes

- zhin.js@1.0.75
- @zhin.js/logger@0.1.57

## 1.0.70

### Patch Changes

- c9dec38: fix: ai 架构优化,文档更新
- Updated dependencies [c9dec38]
  - zhin.js@1.0.74
  - @zhin.js/logger@0.1.56

## 1.0.69

### Patch Changes

- zhin.js@1.0.73
- @zhin.js/logger@0.1.55

## 1.0.68

### Patch Changes

- abc75a4: fix: 优化,客户端构建优化

## 1.0.67

### Patch Changes

- e28fd7c: fix: 重新发版
- Updated dependencies [e28fd7c]
  - @zhin.js/logger@0.1.54
  - zhin.js@1.0.72

## 1.0.66

### Patch Changes

- 4304825: fix: 重新发版
- cea7a33: fix: cli 优化
- Updated dependencies [4304825]
  - @zhin.js/logger@0.1.53
  - zhin.js@1.0.71

## 1.0.65

### Patch Changes

- d0250e8: fix: 修复 onebot11 的反向 bug,优化 cli
  - zhin.js@1.0.68
  - @zhin.js/logger@0.1.52

## 1.0.64

### Patch Changes

- zhin.js@1.0.67
- @zhin.js/logger@0.1.51

## 1.0.63

### Patch Changes

- zhin.js@1.0.66
- @zhin.js/logger@0.1.50

## 1.0.62

### Patch Changes

- zhin.js@1.0.65
- @zhin.js/logger@0.1.49

## 1.0.61

### Patch Changes

- 9577eba: fix: tool 收集 bug,升级 ts 到 6.0.2
- Updated dependencies [9577eba]
  - @zhin.js/logger@0.1.48
  - zhin.js@1.0.64

## 1.0.60

### Patch Changes

- zhin.js@1.0.63
- @zhin.js/logger@0.1.47

## 1.0.59

### Patch Changes

- zhin.js@1.0.62
- @zhin.js/logger@0.1.46

## 1.0.58

### Patch Changes

- zhin.js@1.0.61
- @zhin.js/logger@0.1.45

## 1.0.57

### Patch Changes

- Updated dependencies [5073d4c]
  - zhin.js@1.0.60
  - @zhin.js/logger@0.1.44

## 1.0.56

### Patch Changes

- c212bf7: fix: 适配器优化
- Updated dependencies [c212bf7]
  - @zhin.js/logger@0.1.43
  - zhin.js@1.0.59

## 1.0.55

### Patch Changes

- zhin.js@1.0.58
- @zhin.js/logger@0.1.42

## 1.0.54

### Patch Changes

- zhin.js@1.0.57
- @zhin.js/logger@0.1.41

## 1.0.53

### Patch Changes

- zhin.js@1.0.56
- @zhin.js/logger@0.1.40

## 1.0.52

### Patch Changes

- zhin.js@1.0.55
- @zhin.js/logger@0.1.39

## 1.0.51

### Patch Changes

- 16c8f92: fix: 统一发一次版
- Updated dependencies [16c8f92]
  - @zhin.js/logger@0.1.38
  - zhin.js@1.0.54

## 1.0.50

### Patch Changes

- zhin.js@1.0.53
- @zhin.js/logger@0.1.37

## 1.0.49

### Patch Changes

- bb6bfa8: feat: `zhin new` 为插件创建 `skills/<name>/` 与 `SKILL.md` 模板；生成 `package.json` 的 `files`/`exports`（含 `development`、`./package.json`）与仓库插件约定对齐
- Updated dependencies [bb6bfa8]
- Updated dependencies [bb6bfa8]
  - zhin.js@1.0.52
  - @zhin.js/logger@0.1.36

## 1.0.48

### Patch Changes

- zhin.js@1.0.51
- @zhin.js/logger@0.1.35

## 1.0.47

### Patch Changes

- zhin.js@1.0.50
- @zhin.js/logger@0.1.34

## 1.0.46

### Patch Changes

- zhin.js@1.0.49
- @zhin.js/logger@0.1.33

## 1.0.45

### Patch Changes

- zhin.js@1.0.48
- @zhin.js/logger@0.1.32

## 1.0.44

### Patch Changes

- Updated dependencies [de3e352]
  - zhin.js@1.0.47
  - @zhin.js/logger@0.1.31

## 1.0.43

### Patch Changes

- 7394603: fix: cli 优化, windows 用户体验优化
  fix: 新增消息过滤系统
- Updated dependencies [7394603]
  - zhin.js@1.0.46
  - @zhin.js/logger@0.1.30

## 1.0.42

### Patch Changes

- zhin.js@1.0.45
- @zhin.js/logger@0.1.29

## 1.0.41

### Patch Changes

- zhin.js@1.0.44
- @zhin.js/logger@0.1.28

## 1.0.40

### Patch Changes

- Updated dependencies [72ec4ba]
  - zhin.js@1.0.43
  - @zhin.js/logger@0.1.27

## 1.0.39

### Patch Changes

- zhin.js@1.0.42
- @zhin.js/logger@0.1.26

## 1.0.38

### Patch Changes

- zhin.js@1.0.41
- @zhin.js/logger@0.1.25

## 1.0.37

### Patch Changes

- Updated dependencies [7ef9057]
  - zhin.js@1.0.40
  - @zhin.js/logger@0.1.24

## 1.0.36

### Patch Changes

- 04f76ac: fix: 工具命名格式优化
  - zhin.js@1.0.39
  - @zhin.js/logger@0.1.23

## 1.0.35

### Patch Changes

- Updated dependencies [ab5c54a]
  - zhin.js@1.0.38
  - @zhin.js/logger@0.1.22

## 1.0.34

### Patch Changes

- zhin.js@1.0.37
- @zhin.js/logger@0.1.21

## 1.0.33

### Patch Changes

- 6d94111: fix: 增加 github 适配器,更改 auth 为 token auth
  - zhin.js@1.0.36
  - @zhin.js/logger@0.1.20

## 1.0.32

### Patch Changes

- 8502351: fix: token 优化
  - zhin.js@1.0.35
  - @zhin.js/logger@0.1.19

## 1.0.31

### Patch Changes

- 634e2d7: fix: ai 强化
  - zhin.js@1.0.34
  - @zhin.js/logger@0.1.18

## 1.0.30

### Patch Changes

- zhin.js@1.0.33
- @zhin.js/logger@0.1.17

## 1.0.29

### Patch Changes

- 48481a8: fix: @zhin.js/adapter-icqq 内置点赞工具
  fix: create-zhin-app 默认增加 send 指令
  fix: @zhin.js/cli 重命名 onborading 为 onborad 并重写实现,新增 zhin send 命令，用于直接通过 send 命令发送消息
  fix: @zhin.js/host-router 新增消息发送 api

## 1.0.28

### Patch Changes

- zhin.js@1.0.32
- @zhin.js/logger@0.1.16

## 1.0.27

### Patch Changes

- 771706d: fix: 技能优化
  - zhin.js@1.0.31
  - @zhin.js/logger@0.1.15

## 1.0.26

### Patch Changes

- Updated dependencies [460a6c6]
  - zhin.js@1.0.30
  - @zhin.js/logger@0.1.14

## 1.0.25

### Patch Changes

- zhin.js@1.0.29
- @zhin.js/logger@0.1.13

## 1.0.24

### Patch Changes

- 05a514d: fix: ai 增强,cli 增强
  - zhin.js@1.0.28
  - @zhin.js/logger@0.1.12

## 1.0.23

### Patch Changes

- 2b44e18: fix: change version

## 1.0.22

### Patch Changes

- Updated dependencies [b27e633]
  - zhin.js@1.0.27
  - @zhin.js/logger@0.1.11

## 1.0.21

### Patch Changes

- 106d357: fix: ai
- Updated dependencies [106d357]
  - zhin.js@1.0.26
  - @zhin.js/logger@0.1.10

## 1.0.20

### Patch Changes

- 26d2942: fix: ai
- 6b02c41: fix: ai
- Updated dependencies [26d2942]
- Updated dependencies [6b02c41]
  - @zhin.js/logger@0.1.9
  - zhin.js@1.0.25

## 1.0.19

### Patch Changes

- zhin.js@1.0.24
- @zhin.js/logger@0.1.8

## 1.0.18

### Patch Changes

- 52ae08a: fix: 更新消息处理流程
- Updated dependencies [52ae08a]
  - zhin.js@1.0.23
  - @zhin.js/logger@0.1.7

## 1.0.17

### Patch Changes

- Updated dependencies [26aba27]
  - zhin.js@1.0.22
  - @zhin.js/logger@0.1.6

## 1.0.16

### Patch Changes

- zhin.js@1.0.21
- @zhin.js/logger@0.1.5

## 1.0.15

### Patch Changes

- 7aa94b1: fix: 更新 create-bot

## 1.0.14

### Patch Changes

- a3b7673: fix: 调整依赖项
- Updated dependencies [a3b7673]
- Updated dependencies [5141137]
  - @zhin.js/logger@0.1.4
  - zhin.js@1.0.20

## 1.0.13

### Patch Changes

- f9faa1d: fix: test release
- Updated dependencies [f9faa1d]
  - @zhin.js/logger@0.1.3
  - zhin.js@1.0.19

## 1.0.12

### Patch Changes

- d16a69c: fix: test trust publish
- Updated dependencies [d16a69c]
  - @zhin.js/logger@0.1.2
  - zhin.js@1.0.18

## 1.0.11

### Patch Changes

- 3bc5d56: fix: 内存优化

## 1.0.10

### Patch Changes

- cda76be: fix: add adapters

## 1.0.9

### Patch Changes

- 8b367ab: fix: cli err

## 1.0.8

### Patch Changes

- 547028f: fix: 优化包结构,优化客户端支持

## 1.0.7

### Patch Changes

- c1a539e: fix: cli 优化,console 优化
- Updated dependencies [c8c3996]
  - @zhin.js/logger@0.1.1

## 1.0.6

### Patch Changes

- c490260: fix: 更新脚手架结构,优化包依赖

## 1.0.5

### Patch Changes

- f347667: fix: runtime error

## 1.0.4

### Patch Changes

- d291005: fix: 更新 cli,更新 http

## 1.0.3

### Patch Changes

- ffa9cbc: fix: create-zhin-app 查询 cli 路径错误

## 1.0.2

### Patch Changes

- 15fc934: fix: 支持 jsx
- ebf852c: fix: change docs,add @types/node
- cd8c8a8: fix: 更改默认配置的插件查找目录

## 1.0.1

### Patch Changes

- efdd58a: fix: init
