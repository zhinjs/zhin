# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **See also**: `AGENTS.md` for the universal agent entry point; `.github/copilot-instructions.md` for detailed API patterns and plugin examples.

## Communication

- 与仓库所有者沟通一律用中文（回复、汇报、提问、PR 与 issue 评论）。代码、标识符和提交前缀照常用英文。

## Project Overview

Zhin.js is a TypeScript chatbot framework — AI-driven, plugin-based, hot-reload, multi-platform. ESM-only (`"type": "module"`), targets Node.js >=22.19.0.

## Commands

```bash
pnpm build              # Full build (Turborepo: basic/ → packages/ → plugins/)
pnpm test               # Run all Vitest tests
pnpm test:watch         # Watch mode
pnpm test:coverage      # Coverage report
pnpm test:e2e:gateway   # Slow process-level gateway suite (tests/e2e-gateway, after pnpm build); skipped by pnpm test, run in full-validation.yml and on PRs that affect minimal-bot
pnpm lint               # ESLint (.ts,.tsx)
pnpm type-check         # tsc --noEmit -p tsconfig.typecheck.json, then tsconfig.typecheck-pages.json (adapter pages)
pnpm dev                # Start minimal-bot (examples/minimal-bot); use pnpm dev:test for test-bot
pnpm clean              # Clean all lib/ dist/ directories
pnpm eval:chat --workspace <dir> --model <profile-id> --judge <profile-id>  # Real-model chat quality eval (local, not CI); takes runtime Profile IDs

# Bootstrap (first-time or after clean)
pnpm prepare:logger     # Build @zhin.js/logger + install CLI deps
pnpm prepare:cli        # Build create-zhin-app (setup wizard) + CLI + reinstall

# Single package
pnpm --filter @zhin.js/core build
pnpm vitest run packages/im/core        # @zhin.js/core has no `test` script; run its tests from the root

# Run a single test file
pnpm vitest run packages/im/core/tests/message.test.ts
```

Custom lint checks:
- `pnpm check:harness-paths` — 检测插件、示例与宿主代码是否绕过发送链直调平台发送接口（`$sendMessage`、`endpoint`/`lease`/`bot` 上的 send 系方法、`client`/`transport`/`sdk` 上的 IM 专用发送方法等，规则见 `scripts/lib/send-bypass-rules.mjs`，与 self-change trial 共用；适配器自身 `src/`、`adapters/` 实现除外），以及适配器 Agent 工具（`plugins/adapters/*/agents/**`）是否绕过出站端口（白名单 `scripts/agent-send-bypass-allowlist.json`）
- `pnpm check:no-koa` — 检测插件是否直接 import koa（应使用 RouterContext）
- `pnpm check:prod` — 检查生产环境配置（无 console.log/debugger/TODO/FIXME）
- `pnpm check:plugin` — 检查插件是否符合标准规范（入口文件、测试、README）
- `pnpm check:no-platform-branches` — 检测运行时代码（含 `plugins/{features,games,services,utils}`）是否出现平台名分支（应读适配器能力画像，ADR 0044；白名单 `scripts/no-platform-branches-allowlist.json`）
- `pnpm check:runtime-branches` — 只有 `@zhin.js/kernel/js-runtime` 的适配器（`packages/im/kernel/src/js-runtime/adapters/`）能判断 Bun / Node、使用 `process.execPath` 和 `node:module` 钩子；其他代码用 `currentRuntime()`（白名单 `scripts/runtime-branches-allowlist.json`）
- `pnpm check:no-removed-plugin-api` — 检测是否重新调用已从 public surface 删除的 Plugin lookup API
- `pnpm check:plugin-capability-publish` — 带 agent/ 的插件发布清单（files、prepublishOnly）；`@zhin.js/agent` 为可选 peer 的插件不得静态导入它的运行时值
- `pnpm check:bundle-integrity` — esbuild 打包发布的官方包（ADR 0068，目前 `@zhin.js/agent`，构建脚本 `scripts/bundle-package.mjs`）：源文件不重复、不遗漏，exports 导出名与 `tsc` 一致；先构建再跑（`--build` 自动构建）
- `pnpm check:all` — 运行所有 harness 检查（含 type-check / lint / test）

## Architecture

Monorepo managed with **pnpm 9.0.2 workspaces** + **Turborepo** (`turbo.json`). Versioning via **Changesets**.

Build pipeline (`turbo.json`): `build` depends on `^build` (topological), outputs `lib/**` and `dist/**`. `test` depends on `build`. Root `type-check` / `lint` are plain root scripts (`tsc` / `eslint`), not turbo tasks.

### Dependency layers (bottom → top)

```
basic/                      # @zhin.js/logger, schema, database, cli
  ↓
packages/im/kernel          # Plugin tree, Scope, generations, Host contracts, Feature provider kit,
                            #   scheduling, errors, redaction, utilities; /js-runtime adapts Node / Bun
  ↓
packages/im/ai              # AI engine (providers, agents, memory, compaction)
  ↓
packages/im/core            # Canonical IM runtime and message contracts
  ↓
packages/im/agent           # Agent orchestration (ZhinAgent, security policies, MCP client)
  ↓
packages/im/zhin            # Main entry — IM core; agent via optional peer + zhin.js/agent
                            #   src/instance/ = instance composition root (zhin.js/instance, ADR 0054)

packages/host/gateway       # Management gateway (ADR 0054): IAM, terminal, project files; no zhin.js / IM layers
basic/cli                   # `zhin` CLI: depends on the gateway, never on IM layers

packages/console/{console,page,layout,pagemanager,client,ui}  # 控制台栈（平行，不经 IM 发送链）；console = @zhin.js/console（契约，/plugin、/entries 子路径）；ui = @zhin.js/ui（浏览器组件库，ADR 0063）
packages/toolkit/{create-zhin,components}                                # 脚手架与渲染库
```

**禁止的导入**：kernel 不能导入 ai/core/agent/zhin；ai 不能导入 core/agent/zhin；core 不能导入 agent/zhin；kernel 是插件与 Feature 包的底座，插件可以直接导入它（普通插件优先从 `zhin.js` 导入）。

### Key packages at a glance

| Package | Path | Role |
|---------|------|------|
| kernel | `packages/im/kernel/src/` | Plugin tree / Scope / generations / Host tokens (`plugin.ts`, `token.ts`, `snapshot.ts`), Feature provider kit (`feature/`), ScheduleEngine, redaction, network, shared utilities; `js-runtime/` adapts Node / Bun |
| ai | `packages/im/ai/src/` | Provider abstraction, agent loop, sessions, memory, compaction |
| core | `packages/im/core/src/` | ImRuntime, messages, side events, rendering, interaction |
| agent | `packages/im/agent/src/` | ZhinAgent orchestrator, security (ExecPolicy, FilePolicy), MCP client |
| http | `packages/host/http/src/` | 极简 HTTP/WS Host（Bearer、CORS，无 Koa）、Console 访问控制门禁；Console/管理面由 `zhin.js/instance` 装配 |
| gateway | `packages/host/gateway/src/` | 管理网关（ADR 0054）：Console 账号与权限（`iam/`）、终端（`terminal/`）、项目配置与 `.env`、依赖事务、实例监管；不依赖 `zhin.js` 与 IM 层 |
| instance | `packages/im/zhin/src/instance/` | Zhin 实例装配根（`zhin.js/instance`）：IM Runtime、Agent Host、运行时侧 Console 后端 |
| mcp / a2a | `packages/host/{mcp,a2a}/src/` | MCP Server、A2A Server |

### Outbound send chain (do not bypass)

`Message.$reply` / Runtime outbound port → `OutboundRenderer` → outbound middleware → platform `Endpoint`. No parallel send path.

### Console access control (ADR 0049)

- Users, roles, sessions, API tokens and the audit log live in the gateway's own SQLite store `.zhin/gateway.db` (ADR 0059; `packages/host/gateway/src/iam/`, `database/gateway-store.ts`), not in the project database and not in config; a supervised instance never opens it (its SQLite connection refuses `ATTACH`), and PostgreSQL / MySQL raw Console SQL runs only on a restricted account (`database.console`, `zhin db console-role`). `http.token` is only a **bootstrap token**: valid until the first owner exists (Console wizard or `zhin console init`), refused everywhere afterwards. `http.tokens` is removed (startup fails). Automation uses user-issued API tokens via `ZHIN_CONSOLE_TOKEN`.
- Every `/api` route and every Console RPC must be listed in the permission map of `@zhin.js/console` (`CONSOLE_HTTP_PERMISSIONS`, `CONSOLE_RPC_PERMISSIONS`, `CONSOLE_WS_PERMISSIONS`); unlisted ones are denied to every signed-in principal (owners included). Register a permission whenever you add a route, RPC or host-authenticated socket.
- Plugin routes outside the Console (Webhooks, adapter reverse WebSockets) authenticate themselves: `http.ws(path, { auth: 'protocol' })` plus the plugin's own credential (`verifyProtocolAccessToken`).

### Plugin system (Plugin Runtime — current)

Start a project with **`zhin start`** (ADR 0054): it runs the management gateway (`@zhin.js/gateway`) and the gateway supervises the Zhin instance (`zhin.js/instance`). `zhin start` runs in the background by default (`zhin status` / `logs` / `stop` / `restart` reach it over `.zhin/gateway.sock`); `--foreground` attaches (production templates and `pnpm start` use it); `zhin runtime start` is an alias for `zhin start --foreground`; `--standalone` (instance with its own HTTP server, no gateway) is for tests and development only. The gateway owns the HTTP port, the Console account store `.zhin/gateway.db` and Console authentication (`/auth/*`, `iam.*`, terminal, audit); the instance never authenticates — it only authorizes the principal the gateway forwards. Plugins are **packages**: `package.json#zhin` declares the manifest (`entry`, `engine`, `runtime`, `features`, `plugins`), and `plugin.ts` (if present) must **default-export a `definePlugin()` definition**, or **declare capabilities at top level** with `command` / `handler` / `middleware` / `component` / `schedule`, or both. Without a default export the loader assembles the declared capabilities as `definePlugin({ name: <unscoped package name> })`, so that name must match `/^[a-z][a-z0-9-]*$/`; for a package such as `zhin.js-foo`, add `export default definePlugin({ name: 'foo' })` next to the top-level calls. An entry with neither throws `does not default-export a Plugin definition`. Isolated plugins (`runtime: "isolated"`) read only the default export. A `type: "plugin"` package may omit `plugin.ts` (no `zhin.entry` / `exports["./zhin"]`): it is assembled as `definePlugin({ name: <unscoped package name> })` and contributes only its convention directories.

Single-file root plugin (no default export; see `examples/single-file-bot`). A child plugin must also list each Feature it uses in `zhin.features`, because top-level calls are not inferred:

```ts
// plugin.ts
import { command } from 'zhin.js';

command('hello', () => 'Hello!', { description: 'Say hello' });
```

The name is always the first argument: `handler('on-join', 'notice.receive', fn)`, `schedule('morning', '0 0 9 * * *', fn)`, `middleware('audit', fn)`, `component('card', render)`. Without it (`handler('notice.receive', fn)`) nothing is registered. Multi-word subcommands and `[param]` routes need `commands/` directories.

Plugin with resources or lifecycle:

```ts
// plugin.ts — thin wiring only
import { definePlugin } from 'zhin.js';

export default definePlugin({
  name: 'my-plugin',                      // /^[a-z][a-z0-9-]*$/
  metadata: { displayName: 'My Plugin' },
  setup(context) {
    // context.plugin / config / resources (Scope) / lifecycle / handoff
    context.resources.provide(someToken, value);
    return () => cleanup();               // or context.lifecycle.add(...)
  },
});
```

When a plugin is split into files, capabilities are **discovered from convention directories** — one per file, default-exported. It is the same call without the name, which comes from the directory: `export default command(fn, opts)`. The short names are the public authoring API; `defineCommand()` and the other `defineX()` counterparts are the lower-level API underneath. Use `setup({ addCommand })` only for names computed at runtime.

| Directory | Authoring API |
|---|---|
| `commands/**/index.ts` | `command()` (`zhin.js/command`) — directory path is the route; Next.js-style param directories `[name]/` / `[[name]]/` (optional) / `[...name]/` (catch-all), type and default declared in `command({ params })` |
| `middlewares/<name>/index.ts` | `middleware()` (`zhin.js/middleware`) |
| `handlers/<name>/index.ts` | `handler()` (`zhin.js/handler`) — one directory level only; declare dotted events explicitly: `handler('notice.receive', fn)`; `this.prompt` available |
| `components/<name>/index.tsx` | `component()` (`zhin.js/component`) |
| `schedules/<name>/index.ts` | `schedule()` (`zhin.js/schedule`) |
| `tools/<name>/index.ts` | `defineAgentTool()` (`@zhin.js/tool`) |
| `pages/<name>/index.tsx` | `definePage()` (`nav/index.tsx` / `footer/index.tsx` for chrome) |
| `skills/<name>/SKILL.md` | Markdown Skill package |
| `skills/<name>/tools/<name>/index.ts` | Skill-private Tool, disclosed after Skill activation |
| `agents/<name>/tools/<name>/index.ts` | Agent-private Tool |
| `agents/<name>/skills/<name>/tools/<name>/index.ts` | Agent-Skill-private Tool |
| `agents/<name>/` | `agent.json` + core Markdown sub-agent package |

DI is **Scope + Token** based (`context.resources`), generation-scoped rather than a global registry. See `.github/skills/migrate-zhin-plugin-runtime/references/migration-map.md` for the full old→new mapping.

### Removed legacy APIs (`usePlugin()` / `getPlugin()` / `bootstrapNode`)

`zhin.js/node` and `bootstrapNode` have been **deleted and are no longer exported**. The **sole entry path** is a Plugin Runtime `plugin.ts` (above) or convention-directory package + `zhin start` (Plugin Runtime under the gateway). Do not author or call legacy plugin APIs.

### Build output

- Most packages: `src/` → `lib/` (via `tsc`)
- Browser-side packages (e.g. console client): `client/` → `dist/`
- Dual exports: `./lib/index.js` (production) + `./src/index.ts` (development condition)
- Module resolution uses `conditions: ['development']` in tests to resolve `src/` directly

### TypeScript configuration

All packages extend `tsconfig.base.json`（根目录，相对路径按包深度调整），只需设置 `outDir`、`rootDir`、`types`：

```json
{
  "extends": "../../../tsconfig.base.json",
  "compilerOptions": {
    "types": ["node"],
    "outDir": "./lib",
    "rootDir": "./src"
  },
  "include": ["src/**/*"],
  "exclude": ["lib", "node_modules"]
}
```

`pnpm type-check` uses a separate `tsconfig.typecheck.json` with explicit path aliases and limited scope — see its `include` list (selected `basic/` and `packages/im/` sources, examples, plugin convention directories, docs snippets and type fixtures), not every workspace package. Adapter Console pages (`plugins/adapters/*/pages`) use the React JSX runtime and are checked by `tsconfig.typecheck-pages.json` in the same command.

## Testing

**Vitest 5.x** with globals enabled (no need to import `describe`, `it`, `expect`).

Key config (`vitest.config.ts`):
- Environment: `node`
- Isolation: `true` (avoids `vi.spyOn` leakage across files)
- Timeout: 10s
- Test pattern: `**/*.test.ts`
- Excludes: `**/lib/**`
- Coverage thresholds: lines 45%, branches 35%
- Setup file sets `process.env.NODE_ENV = 'test'` and `L4_SKIP_PLATFORM=1`

## Key Conventions

- **Import paths**: Use `.js` extensions for TS files (`import { foo } from './bar.js'`)
- **TypeScript**: Strict mode, ES2022 target, ESNext modules, bundler resolution, decorators enabled
- **JSX**: Plugins use `jsx: "react-jsx"` with `jsxImportSource: "zhin.js"` (not React)
- **Type augmentation**: Extend `zhin.js` module for custom contexts, adapters, models
- **Workspace filtering**: `pnpm --filter <package-name>` for targeted commands

## CI

GitHub Actions (`ci.yml`): PR/push/merge-queue gate on `ubuntu-latest` — `plan` (affected scope) → `contracts` (type-check + source-only `check:all` + changed-file lint) → `build` → `test` (4 shards) + `package-verify` + `gateway-e2e` (when affected) → `checks`; 10–15 min timeouts, concurrency-cancelled per ref.

Full validation (`full-validation.yml`): nightly / manual / reusable. Matrix OS (ubuntu/windows) × Node.js (22/24/26), `fail-fast: false`, 25-min timeout. Coverage + codecov upload only on `ubuntu-latest` + Node 24.

Publish workflow (`publish.yml`): On push to `main`, auto-bumps versions via Changesets and publishes to npm.

## Harness Engineering

详细文档请参考：
- [Harness Engineering 指南](docs/contributing/development.md) — 项目级 harness engineering
- [Agent Harness Engineering 指南](docs/ai/agent.md) — Agent 安全策略

### 核心原则

1. **架构约束优先** — 通过自动化检查强制执行架构边界
2. **早期发现** — 在 CI 中捕获问题，而非生产环境
3. **明确规范** — 所有约束必须文档化并可验证
4. **最小化例外** — 任何绕过检查都需要明确的理由和审批

### Agent 安全策略

Agent harness engineering 提供多层安全防护：执行策略（5 层防御）、文件策略（4 层防御）、网络策略（域名白名单、私有 IP 阻止）、预算限制、沙箱环境。

### 架构层级检查

项目依赖层级必须严格遵守（详见上述依赖层级图）。`pnpm check:architecture` 自动验证。

### 插件规范

每个插件必须包含：`package.json`（name, main/exports）、`src/`、`tests/`（至少一个 `.test.ts`）、`README.md`。

## Important Paths

| What | Where |
|------|-------|
| Plugin definition (`definePlugin`) | `packages/im/kernel/src/plugin.ts` |
| Outbound send chain (`OutboundRenderer`) | `packages/im/core/src/plugin-runtime/im/outbound-renderer.ts` |
| Message dispatcher | `packages/im/core/src/plugin-runtime/im/message-dispatcher.ts` |
| Agent runtime / turn engine | `packages/im/agent/src/plugin-runtime/` (`agent-runtime.ts`, `full-agent-turn-engine.ts`) |
| Agent ingress (mailbox spine) | `packages/im/agent/src/plugin-runtime/ingress/unified-mailbox-spine.ts` |
| Security policies | `packages/im/agent/src/security/` |
| Sandbox environment | `packages/im/agent/src/security/sandbox.ts` |
| Prompt assembly | `packages/im/agent/src/prompt/system-prompt.ts`, `assembly.ts` |
| AI providers | `packages/im/ai/src/providers/` |
| Instance composition root | `packages/im/zhin/src/instance/` (`start-command.ts`, `console/`, `*-host-installer.ts`) |
| Management gateway | `packages/host/gateway/src/` (`iam/`, `terminal/`, `config/`, `plugin-management/`, `project/`, `supervisor/`) |
| Architecture docs index | `docs/concepts/architecture.md` |
| Architecture overview | `docs/concepts/architecture.md` |
| Repo structure | `docs/contributing/repo-structure.md` |
| Harness engineering | `docs/contributing/development.md` |
| Agent harness engineering | `docs/ai/agent.md` |
| Plugin agent/ authoring | `docs/authoring/agent-tools.md` |
| Plugin/package instructions | `.github/instructions/zhin-plugin.instructions.md`, `zhin-packages.instructions.md` |

## Guardrails

These rules are non-negotiable — violating them will break the project:

1. **Never bypass the send chain** — All outbound messages must flow through `Message.$reply` / Runtime outbound port → `OutboundRenderer` → outbound middleware → platform `Endpoint`.
2. **Respect the dependency direction** — `basic → kernel → ai → core → agent → zhin`. Lower layers must never import from higher layers. Exception: the Zhin instance composition root `packages/im/zhin/src/instance/` (`zhin.js/instance`, ADR 0054 §0) assembles IM/Agent/Console hosts and may import every `packages/im` layer, the protocol Hosts and the Console stack; this exception is scoped to that directory only. `@zhin.js/cli` and `@zhin.js/gateway` must not import `zhin.js` or IM layers (only `@zhin.js/kernel` contracts and `@zhin.js/runtime` config / project-file tools); the CLI resolves `zhin.js/instance` from the project at run time (`check:architecture` enforces both).
3. **`plugin.ts`, if present, must be a Plugin Runtime entry** — it default-exports `definePlugin()`, declares capabilities with top-level `command` / `handler` / `middleware` / `component` / `schedule` calls (name first), or does both; the loader rejects an entry with neither (an entry-less plugin omits `plugin.ts` and its entry entirely). The single-file form is supported and recommended: do not rewrite it into `definePlugin()` + directories; add `definePlugin({ name })` only when the unscoped package name is not a valid plugin name, or when the plugin needs `setup()`, an isolated runtime or another `definePlugin()` option. Other capabilities belong in convention directories (`commands/`, `middlewares/`, `tools/`, …); never register through removed Plugin APIs or outside the Plugin Runtime.
4. **Legacy startup is removed** — `zhin.js/node` / `bootstrapNode` and Plugin lookup APIs no longer exist; use a Plugin Runtime entry (guardrail 3) + `zhin start` (gateway + supervised instance; `zhin runtime start` is its foreground alias) only. `check:no-removed-plugin-api` prevents their reintroduction.
5. **Use `.js` extensions in imports** — TypeScript local imports require `.js` suffix (`import { x } from './y.js'`).
6. **Build order matters** — When building incrementally, follow: logger/schema/database → kernel → ai → core → agent → zhin.
7. **No git submodules** — This is a pnpm workspace monorepo; all packages live under `basic/`, `packages/`, `plugins/`, or `examples/`.
