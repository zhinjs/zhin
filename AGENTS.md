# Zhin.js Agent Guide

本文件是本仓库给 AI 编码代理的最小入口。详细说明尽量链接到现有文档，不在这里重复展开。

## 项目概览

**Zhin.js** 是 TypeScript 多通道 IM Bot 框架（私聊、群聊、记忆、定时、通知），定位是生活/工作助手 Bot——**不是** Cursor / Claude Code 类 coding agent。核心特性：插件热重载、Sandbox、Remote Console、可选 AI Agent 栈。

- 版本：1.x 稳定线（2026-07 起重置到 1.1.0；常规发布只走 patch，含不兼容公开 API 变更的发布经所有者批准走 minor，登记在 `.changeset/version-policy.json`，major 一律不发，所以各包版本可能已到 1.10、1.14 等，以 dist-tag `latest` 为准）。默认安装仅 IM 核心（production `node_modules` <10MB），AI 按需加装 `@zhin.js/agent` + `zod` + `ai` + 所选 `@ai-sdk/*`（ADR 0019 安装分层）。
- 这是 pnpm workspace monorepo（pnpm 9，`pnpm-workspace.yaml` 为准），构建编排用 turbo。
- Node 版本要求：`>=22.19.0`（@zhin.js/ai 依赖的 undici 8 不支持更低版本）。
- 发布流：changesets（`pnpm release` 记 changeset，`pnpm bump` 升版本，`pnpm pub` 发布）。

## 先读哪些文件

按这个顺序建立心智模型：

1. [docs/concepts/architecture.md](docs/concepts/architecture.md)
2. [docs/concepts/plugin-model.md](docs/concepts/plugin-model.md)
3. [docs/contributing/repo-structure.md](docs/contributing/repo-structure.md)
4. [README.md](README.md)
5. 与当前改动最近的包 README 或 docs 页面

如果任务属于插件实现，再读 [.github/instructions/zhin-plugin.instructions.md](.github/instructions/zhin-plugin.instructions.md)。

## 仓库结构与技术栈

- 全仓库 TypeScript（ESM），测试 Vitest，Lint ESLint 10 + typescript-eslint，构建产物经 turbo 并行。
- workspace 覆盖：`basic/*`、`packages/im/*`、`packages/console/*`、`packages/toolkit/*`、`packages/host/*`、`plugins/{adapters,features,games,services,utils}/*`、`examples/*`、`docs`。
- `basic/`：基础层（cli / database / logger / schedule / schema）。
- `packages/im/`：IM 核心层（adapter、agent、ai、command、component、core、kernel、middleware、runtime、skill、tool、zhin 等子包）。
- `packages/host/`：Host 运行时（http / mcp / a2a / gateway；legacy router / api 插件包已删除）。`gateway` 是管理网关（ADR 0054：Console 账号与权限、终端、项目配置、依赖事务、实例监管），不依赖 `zhin.js` 与 IM 层；Console Host 由 `zhin.js/instance` 装配。
- `packages/console/`：Remote Console（Host 只提供 API，UI 在 console.zhin.dev）。
- `packages/toolkit/`：create-zhin（`pnpm create zhin-app`，`src/wizard/` 是共享配置向导）、components（纯 JSX 样式组件；`/tailwind` 静态工具类、`/html` 用 Shotium 出图）、speech。
- `plugins/adapters/`：平台适配器（Sandbox / QQ / ICQQ / NapCat / OneBot11·12 / Discord / Telegram / Slack / KOOK / 钉钉 / 飞书 / GitHub / Email / 企微 / LINE / Satori 等）。
- `examples/`：参考实现，见下方「示例分层」。

### 分层架构（依赖方向单向，由 harness 强制）

架构 SSOT 是 [docs/concepts/architecture.md](docs/concepts/architecture.md)，实际依赖以各包
`package.json` 为准。阅读代码时使用下面的最小依赖图：

```
logger / schedule → kernel → adapter / command / component / middleware / handler
im ────────────────────────────────────────→ adapter / core / agent
kernel ─────────────────────→ ai ─────────→ agent
feature packages + kernel ────────────────→ core → zhin
kernel ───────────────────────────────────→ runtime → gateway → cli
```

| 层 | 包 | 一句话 |
|----|-----|--------|
| 内核 | `@zhin.js/kernel` | 插件树、Scope、generation、显式能力图（`definePluginCapabilityGraph`）、Host 契约，Feature provider 与约定发现，以及调度、错误、脱敏、网络等通用原语；`/js-runtime` 子路径收口 Node / Bun 差异 |
| IM 契约 | `@zhin.js/im`（含 `/interaction`） | 身份、消息段、会话与交互语义；零依赖 |
| Feature 包 | adapter / command / component / middleware / handler / tool / skill 等 | 在 kernel 的 Feature 机制上各自描述一种能力 |
| 基础服务 | `basic/logger` `schema` `schedule` `database` | 日志、校验、存储、日历调度 |
| AI 引擎 | `@zhin.js/ai`（含 `provider-auth` 与 `model-registry`） | Provider、认证、模型注册表、agentLoop、会话、记忆；无 IM 概念 |
| IM 组装 | `@zhin.js/core`（含 `handler`、`actor` 与 `@zhin.js/core/runtime`） | 组合 Adapter、Command、Component、Middleware、多 Bot 同场 Venue、入站脊柱（`inbound-spine`）与 Database/Outbound/Inbox Host |
| Agent Harness | `@zhin.js/harness` | Actor 邮局（Mail / Mailbox / Engagement）、权限单调衰减、预算守恒、GuardKernel 与 Engagement Journal（ADR 0048） |
| Agent | `@zhin.js/agent`（含 `@zhin.js/agent/runtime`） | 统一信箱入站脊柱（`unified-mailbox-spine`）、ZhinAgent、多模型编排、安全沙箱、MCP 与 Agent/Inference Host |
| Console | `@zhin.js/console`、`@zhin.js/console/plugin`、`@zhin.js/pagemanager`、`@zhin.js/client`、`@zhin.js/ui` | RPC/事件协议常量、Server-Driven Blueprints（`definePageBlueprint`）、Web / IM Card / CLI TUI 多端投影与 Console 外壳（`renderPageShell` / `renderConsoleIndex`） |
| 门面与运行时 | `zhin.js`（含 `zhin.js/instance` 实例装配根）、`@zhin.js/runtime`（含 `config-file` / `isolate` 子路径）、`@zhin.js/gateway`、`@zhin.js/cli` | 公共入口、generation 编排、Root Host 与进程生命周期；HTTP/Protocol/Speech/HTML-Renderer Host 由 `zhin.js/instance` 装配；CLI 管理项目并按项目解析实例入口 |

`pnpm check:architecture` 强制依赖方向。`packages/im/zhin/src/instance/`（`zhin.js/instance`，ADR 0054 §0）是唯一
composition root，可装配 IM、Agent 与 Console Host；`@zhin.js/cli` 与 `@zhin.js/gateway` 不得导入 `zhin.js` 与 IM 层；
其他低层包不跨层取用上层实现。

### 示例分层（跑哪个 example 取决于任务层级）

- **Stable 黄金路径**：[examples/minimal-bot](examples/minimal-bot/)（仅 IM；根目录 `pnpm dev` 指向它）。更短的入口：[examples/single-file-bot](examples/single-file-bot/)（一个 `plugin.ts`；Zhin 里一个插件配一份配置就是一个可运行的机器人，所以入口统一叫 `plugin.ts`）。**推荐首跑**。
- **L4 参考**：[examples/full-bot](examples/full-bot/)（分维度 L4 DoD；`pnpm check:l4`）。
- [examples/test-bot](examples/test-bot/)：维护者厨房水槽（多 Endpoint / Advanced 能力），**非默认模板**；根目录用 `pnpm dev:test` 进入。
- 进阶路径：**单文件（single-file-bot）→ Stable（minimal-bot）→ L4（full-bot）→ 厨房水槽（test-bot）**。

### zhin.js 1.x 安装分档

- 默认安装仅 IM（<10MB）；AI 另装 `@zhin.js/agent` + `zod` + `ai` + 所选 `@ai-sdk/*`。
- 用户向分档表 SSOT：[`docs/snippets/install-tiers.md`](docs/snippets/install-tiers.md)（中文 [`README.zh-CN.md`](README.zh-CN.md) 的 Install tiers 表必须与之一致，`pnpm check:install-tiers-ssot` 门禁；根 [`README.md`](README.md) 为英文入口）。
- 安装分档（IM 核心 <10MB）见 [docs/snippets/install-tiers.md](docs/snippets/install-tiers.md)。1.x 稳定线中 `import from 'zhin.js'` 不含 `ZhinAgent` / `AIService`；请 `import from 'zhin.js/agent'` 或 `zhin.js/ai`。
- `pnpm check:install-size`：IM 核心 production `node_modules` ≤10MB。

### 项目脚手架

- 新建 workspace 用 `pnpm create zhin-app`（`create-zhin-app`，源码在 `packages/toolkit/create-zhin`）；已有项目增量配置用 `zhin setup`。二者共用 [`create-zhin-app/wizard`](packages/toolkit/create-zhin/src/wizard/)。

## 常用命令

- 在仓库根 `pnpm install` 后执行 `pnpm dev`（指向 [examples/minimal-bot](examples/minimal-bot/)，Sandbox + 控制台）。
- `pnpm dev:test` / `pnpm dev:full`：维护者厨房水槽 test-bot / L4 full-bot。**勿将 test-bot 配置当作用户模板**；对外文档与脚手架以 minimal-bot / full-bot 为准。
- `pnpm build`：按 basic → packages → plugins 的顺序构建全部包（turbo）。
- `pnpm test`：运行 Vitest。
- `pnpm check:all`：全套 harness（**含** `type-check` / `lint` / `test`）+ 架构门禁；CI coverage 作业可用 `HARNESS_SKIP_TEST=1` 跳过其中单测。
- `pnpm type-check` / `pnpm lint` / `pnpm test`：也可单独跑（已含于 check:all）。
- `pnpm check:doc-links`：检查文档相对链接是否断裂。
- `pnpm sync:adapter-docs` / `pnpm check:adapter-docs`：平台适配器文档与 `plugins/adapters/*/README.md` 同步。
- `pnpm check:plugin-capability-publish`：插件 `package.json` 须发布实际存在的能力目录与文档，并用 `prepublishOnly` 先构建。声明 `@zhin.js/agent` 为可选 peer 的插件只能 `import type` 或在调用时动态导入它。
- `pnpm --filter <pkg> build|test`：只验证单个包。
- `pnpm check:l4-ci`：PR 门禁 L4 确定性子集（编排/记忆/full-bot 契约）。
- `pnpm check:l4`：L4 全维度验收（编排 + 语义记忆 + full-bot 契约 + MCP 鉴权 + adapter L4；实机 IM 项 `L4_SKIP_PLATFORM=1` 跳过）；nightly workflow（`full-validation.yml` 的 `checks` 作业）跑全量。
- 暂无官方 Docker 镜像；自建容器使用 [`docs/public/deploy/production/`](docs/public/deploy/production/) 中由 `pnpm check:deployment-templates` 校验的模板，并参考[生产部署与运维](docs/operations/production.md)。
- `pnpm check:install-size`：zhin.js IM 核心 production `node_modules` ≤10MB（ADR 0019）。
- `pnpm check:install-tiers-ssot`：根 `README` Install tiers 表与 `docs/snippets/install-tiers.md` 一致。
- 改 **CLI** 或 **create-zhin-app** 前，若报找不到 `create-zhin-app/wizard`，先执行 `pnpm --filter create-zhin-app build`（或 `pnpm prepare:cli` / 全量 `pnpm build`）。该包产物在 `lib/`，未构建时 Node 无法解析。
- **Harness**：IM 会话命令见 [examples/test-bot/TOOLS.md](examples/test-bot/TOOLS.md)；`zhin packages` 见 [docs/cli/index.md](docs/cli/index.md)。

优先做最小范围验证，不要默认跑全量构建。

## 必须遵守的约束（代码约定）

- TypeScript 本地导入通常必须使用 `.js` 扩展名。
- JSX 使用 `zhin.js/jsx`（`jsxImportSource: "zhin.js"`）；默认排版消息并转为有序 Segment，小写原生标签（`text/image/mention/share/card/button/markdown/face` 等）无需导入且有属性类型提示；注册组件可用 `<music />` 调用，自定义组件返回 `null` 则省略。只有 `<html>` / `<Html>` 内部的 JSX 转为 HTML 段，HTML 样式组件必须放在该边界内。原生 `button.onClick` 接收点击 Message，返回值通过统一链路回复；回调仅在原会话和当前 generation 有效。`execute`、入站 `handle`、组件 `render` 可返回 JSX；出站使用 `envelope.replace(JSX)` + `next()`，不返回内容。组件 API 从 `zhin.js/component` 导入；可选 HTML 样式从 `@zhin.js/components` 导入。
- **唯一入口：Plugin Runtime**：`plugin.ts`（如果有）可以 default-export `definePlugin()`，也可以只在顶层调用 `command` / `handler` / `middleware` / `component` / `schedule`（名字写在第一个参数，如 `command('hello', fn, opts)`，见 [examples/single-file-bot](examples/single-file-bot/)），两者可并存，都没有会装配报错；单文件写法是推荐写法，不要「改正」成 `definePlugin()` 加目录。省略 default export 时插件名取去掉 scope 的包名，包名不符合 `/^[a-z][a-z0-9-]*$/`（如 `zhin.js-foo`）时要补 `export default definePlugin({ name: 'foo' })`；各短名的参数顺序见[单文件写法](docs/authoring/conventions.md#single-file)。只有约定目录的插件可以省略 `plugin.ts` 与 `zhin.entry`（插件名取去掉 scope 的包名），用 `zhin start` 启动（ADR 0054：管理网关 `@zhin.js/gateway` 监管 Zhin 实例；默认后台运行，`--foreground` 前台运行，生产模板与 `pnpm start` 用它；`zhin runtime start` 是 `zhin start --foreground` 的别名；`--standalone` 仅用于测试与开发）。网关持有 HTTP 端口、Console 账号存储 `.zhin/gateway.db`（ADR 0059）与 Console 认证（`/auth/*`、`iam.*`、终端、审计），实例只对网关转发的主体做授权；拆成多文件时，代码能力统一使用命名目录与固定入口（同一个调用去掉名字：`export default command(fn, opts)`）：`commands/**/index.ts`、`adapters|components|handlers|middlewares|pages|mcps|schedules/<name>/index.ts`、`tools|hooks/<name>/index.ts`。Skill 使用 `skills/<name>/SKILL.md`，Agent 使用 `agents/<name>/agent.json`。同一能力目录的其他文件都是 helper。Tool 的四个正式位置是根 `tools/`、`agents/<name>/tools/`、`skills/<name>/tools/`、`agents/<name>/skills/<name>/tools/`；后三者只随 Agent 选择或 Skill 激活渐进披露。主 Agent 使用插件根 `AGENTS.md`；子 Agent 必须同时包含 `system.md`、`boundaries.md`、`conventions.md`，后者只能延伸根规则。`zhin.js/node` 与 `bootstrapNode` **已删除且不再导出**。
- 服务端 TSX 只负责 JSX 转译；不支持直接导入 `.css`、CSS Modules、`?raw`，不包含 Sass/SCSS、Less、Stylus、PostCSS 等样式构建。使用原生内联 `style`、组件主题与 `custom.style`；可选 `@zhin.js/components/tailwind` 的 `createTailwindStyle()` 将静态工具类转内联样式，不接管 `className` 或 CSS 文件。图片渲染统一为 `@zhin.js/components/html` → `@pixel.js/shotium`。
- **Legacy API 已移除**：`usePlugin()` / `getPlugin()` 已不再导出，也勿导入已不存在的 `zhin.js/node`；门禁 `pnpm check:no-removed-plugin-api` 防止仓库内重新引入这些调用。
- 发送消息不能绕过统一链路：`Message.$reply` / Runtime 出站端口 → `OutboundRenderer` → 出站中间件 → 平台 `Endpoint`（`pnpm check:harness-paths` 门禁）。
- Endpoint 可按 `capabilities`（`inbound` / `outbound`）拆分 IO；跨平台出站用 `inject(adapter).sendMessage`，见 [docs/concepts/message-flow.md](docs/concepts/message-flow.md)。
- 保持 [架构 SSOT](docs/concepts/architecture.md) 中的依赖方向；契约与运行时底座不依赖 Core/Agent。例外仅限实例装配根 `packages/im/zhin/src/instance/`（见上）。
- 代级运行时状态必须通过 snapshot Resource / 当前 operation 的 Generation View 解析；禁止新增裸模块级单例或 latest-value stack；`createGenerationStore` 已删除并由门禁禁止回归。WS 类端点的 start/stop/重连/心跳统一走 `createEndpointLifecycle`（`zhin.js/adapter`），不要手写状态机。
- Node 侧源码放 `src/`，产物放 `lib/`；浏览器侧源码放 `client/`，产物放 `dist/`。
- 新增 workspace 包必须落在 `pnpm-workspace.yaml` 覆盖的目录里，并带独立 `package.json`。
- 依赖策略受 `pnpm check:dependency-policy` 门禁约束；根 `package.json` 的 `pnpm.overrides` 承担大量安全版本抬升（pnpm 9 只读取这里，不读取 `pnpm-workspace.yaml` 的 `overrides`），不要随手删改。

## 测试约定

- 测试用 Vitest，配置在根 `vitest.config.ts`：`globals: true`（无需 import `describe/it/expect`），Node 环境，匹配 `**/*.test.ts`，文件级隔离开启（`isolate: true`，避免 `vi.spyOn`/`vi.mock` 跨文件泄漏）。
- 覆盖率阈值：lines 45% / branches 35%（v8 provider）。
- 单包测试优先 `pnpm --filter <pkg> test`；全量 `pnpm test`，CI 走 `pnpm check:all`（可用 `HARNESS_SKIP_TEST=1` 跳过单测段）。
- 文档/配置对齐类测试在 `tests/docs/`（如 `pnpm check:config-docs`）。

## 安全注意事项

- 密钥走环境变量并在 `zhin.config.yml` 中以 `${VAR}` 引用（如 `apiKey: ${AI_API_KEY}`），不要硬编码。
- Console 访问控制（ADR 0049）：用户、角色、会话、API 令牌与审计在项目数据库里；`http.token` 只是初始化令牌（创建第一个所有者之前有效），`http.tokens` 已删除；自动化用 `ZHIN_CONSOLE_TOKEN` 里的 API 令牌。每条 `/api` 路由、每个 Console RPC 与需要 Host 鉴权的 WebSocket 都必须登记在 `@zhin.js/console` 的权限表里，未登记的对所有账号一律拒绝（所有者也不例外）。适配器 Webhook / 反向 WS 用 `ws(path, { auth: 'protocol' })` 与自己的凭据鉴权（`verifyProtocolAccessToken`）。
- Agent 执行安全：builtin 工具默认 `execSecurity: allowlist`、`execApprovalMode: ask`；工具安全检查统一走 `packages/im/agent/src/security/policy-facade.ts` 的 `runToolPolicies`，新增策略只在声明式策略表注册，builtin 工具不再手写策略链。
- 新增依赖时注意根 `package.json` 的 `pnpm.overrides` 中已有的安全抬升条目（undici / hono / tar / js-yaml / nodemailer 等）。

## 任务路由

- 框架核心、Plugin/Adapter/Dispatcher：看 packages/im/core。
- AI 引擎、Session、Compaction、Provider、ModelRegistry、`getModel`：看 [packages/im/ai](packages/im/ai/README.md) 与 [docs/ai/index.md](docs/ai/index.md)。
- AI 编排、工具发现、安全策略、MCP client：看 [packages/im/agent](packages/im/agent/README.md)。
- **插件 AI 创作面**（`tools/<name>/index.ts`、`skills/<name>/SKILL.md`、`agents/<name>/`、`hooks/<name>/index.ts`（预留，运行时目前不加载））：看 [docs/authoring/agent-tools.md](docs/authoring/agent-tools.md)。
- 应用入口（IM 核心 + 可选 agent 子路径）：看 [packages/im/zhin](packages/im/zhin/README.md)（canonical `conversation_events` 由 CLI Database Host 装配）。
- Host 运行时（http / mcp / a2a）：看 packages/host。
- 可选服务插件：看 plugins/services。
- 平台适配器：看 plugins/adapters。
- 插件开发样例和本地验证：优先 examples/minimal-bot；L4 全维度见 examples/full-bot；全量见 examples/test-bot。
- **项目创建 / 配置向导**（适配器、AI、database 交互与写配置）：看 `packages/toolkit/create-zhin/src/wizard/`；`create-zhin-app` 与 `basic/cli` 的 `setup` 均依赖它。

## 高价值路径

- packages/im/kernel/src/plugin.ts（`definePlugin`、`definePluginCapabilityGraph`）；Resource Token 在同目录 `token.ts`（`createToken`）
- packages/im/core/src/feature/adapter.ts
- packages/im/core/src/plugin-runtime/im/inbound-spine.ts（IM 入站准入、去重、分发与渐进回复脊柱）
- packages/im/core/src/plugin-runtime/im/inbound-runtime.ts（入站编排、交互协调器与会话事实运行时）
- packages/im/agent/src/plugin-runtime/ingress/unified-mailbox-spine.ts（统一单会话串行信箱、回合执行与主动唤醒脊柱）
- packages/console/console/src/plugin/page.ts（`definePage`、`definePageBlueprint`、`projectBlueprintToImCard`、`projectBlueprintToCliPanel`）
- packages/console/pagemanager/src/shell/page-renderer.ts（`renderPageShell` / `renderConsoleIndex` 外壳与 Blueprint 挂载）
- packages/im/runtime/src/host/（Root Host、进程生命周期、readiness、start options）；HTTP / Protocol / Speech / HTML-Renderer Host 安装器在 packages/host/http/src/host-installer.ts 与 packages/im/zhin/src/instance/*-host-installer.ts
- packages/im/agent/src/plugin-runtime/（`agent-runtime.ts`、`full-agent-turn-engine.ts`：Agent 运行时与回合引擎）
- packages/im/agent/src/security/（工具安全检查统一走 `policy-facade.ts` 的 `runToolPolicies`；新增策略只在声明式策略表注册，builtin 工具不再手写策略链）
- packages/im/agent/src/bootstrap.ts
- packages/im/zhin/src/index.ts
- packages/im/im/src/conversation-store.ts（`CONVERSATION_EVENT_MODEL`；canonical `conversation_events` 在 packages/im/zhin/src/instance/start-command.ts 由 Database Host 装配）
- packages/im/ai/src/provider/（Provider driver / runtime / selection）与 packages/im/ai/src/llm/llm-api-runtime.ts（流式调用契约）
- packages/im/agent/src/service.ts（`AIService`）与 packages/im/agent/src/model-runtime/
- packages/toolkit/create-zhin/src/wizard/（`adapter.ts`、`ai.ts`、`apply.ts` — 改向导时优先改这里）
- packages/toolkit/create-zhin/src/workspace.ts（生成项目文件树，不含向导逻辑）
- basic/cli/src/commands/setup.ts（已有项目增量向导入口）

## 现成自定义能力

- 自定义 agents 在 .github/agents/。
- 自定义 skills 在 .github/skills/。
- 插件文件专用说明在 .github/instructions/zhin-plugin.instructions.md。

根据任务优先复用这些现成能力，而不是重复发明提示词。

## Issue 与流程约定

- Issue 与发版流程见 [docs/contributing/development.md](docs/contributing/development.md)。
- Triage 标签只使用 needs-triage、needs-info、ready-for-agent、ready-for-human、wontfix。
