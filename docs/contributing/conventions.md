---
title: 代码约定
---

# 代码约定

这些约定不是风格偏好——大多有对应的 harness 门禁（见[开发流程](./development.md)），违反会直接红 CI。改动前先读根目录 `AGENTS.md`。

## TypeScript 与模块

- 全仓库 TypeScript ESM。**本地相对导入必须带 `.js` 扩展名**：

```ts
import { DisposeStack } from './dispose.js';        // ✅
import { DisposeStack } from './dispose';           // ❌
```

- Node 侧源码放 `src/`，构建产物放 `lib/`；浏览器侧源码放 `client/`，产物放 `dist/`。
- 新增 workspace 包必须落在 `pnpm-workspace.yaml` 覆盖的目录内，并带独立 `package.json`。
- 根 `package.json` 的 `pnpm.overrides`（pnpm 9 不读取 `pnpm-workspace.yaml` 的 `overrides`）承担大量安全版本抬升（undici、hono、tar、js-yaml、nodemailer 等），不要随手删改；新增依赖注意 `pnpm check:dependency-policy` 的约束。

### 模块边界与源码布局

- 对外导入只经过包的公开入口或已声明的子路径；禁止跨包导入另一个包的 `src/`。包内文件可以调整，但使用方的导入路径应保持稳定。
- 默认使用一层、按能力命名的源码文件。只有一个能力已经形成独立入口、内部还有多个协作模块时，才建立子目录；不要先按 `types/`、`utils/`、`services/` 等泛化类别分层。
- 按职责拥有的状态和决策拆分文件，而不是按行数拆分。一个模块应隐藏一组相关实现细节，并提供比内部实现更小的接口。
- 纯契约模块可以依赖其他类型契约，但不能反向依赖生命周期、注册表或运行时编排。推荐依赖方向为“运行时编排 → 能力实现 → 边界契约”。
- 避免新增 `utils.ts`、`common.ts`、`helpers.ts`。用能力命名模块，例如 `content-resolver.ts`、`endpoint-lifecycle.ts`，让调用方从文件名就能判断边界。
- 包含多个主要模块的包，应在 README 提供“源码地图”，说明从哪个文件开始阅读，以及模块之间的单向依赖关系。
- 已形成深模块的目录以 `index.ts` 作为唯一外部入口。模块内部可以直接引用协作文件，模块外只能引用入口，不能依赖 `contracts.ts`、Repository 或状态机等内部布局。`pnpm check:domain-module-boundaries` 当前保护 Host Extended Console RPC；新增受保护模块时同步登记目录，不以文件行数作为拆分门槛。

## 新插件：Plugin Runtime（默认）

唯一启动路径是 `zhin start`（管理网关拉起实例；`zhin runtime start` 是 `zhin start --foreground` 的别名）。新插件：

- `plugin.ts` default-export `definePlugin()`（从 `zhin.js` 导入）
- 能力放在约定目录（`commands/` → `defineCommand`，`tools/` → `defineAgentTool`，…），一个文件一个 default export
- **不要**调用已移除的 `usePlugin()` / `getPlugin()`，也不要导入已删除的 `zhin.js/node`

见 [编写第一个插件](../getting-started/first-plugin.md)、[definePlugin](../authoring/define-plugin.md)。

## Removed：`usePlugin()` / `getPlugin()` / `bootstrapNode`

`zhin.js/node`、`bootstrapNode`、`usePlugin()` 与 `getPlugin()` **已删除且不再导出**。唯一入口是 `definePlugin()` + `zhin start`。门禁 `pnpm check:no-removed-plugin-api` 阻止重新引入这些调用。迁移：`.github/skills/migrate-zhin-plugin-runtime`。
## 代级状态：Snapshot Resource

共享连接、数据库和其他有状态对象必须在 setup 中通过 `context.resources.provide`
发布，并由当前 operation 持有的 Generation View 解析。禁止新增模块级 `let` 单例、
latest-value stack 或 `createGenerationStore`；这些形式会跨 Root 串扰，也会让 shadow
candidate 在 commit 前可见。`createGenerationStore` 已从公开 API 删除，门禁会阻止其
重新进入生产源码。详见[模块状态](../authoring/module-state.md)。

## WS/SSE 端点：createEndpointLifecycle

长连接端点（napcat、milky、onebot11/12 这类 WS/SSE 适配器）的 start/stop/重连/心跳统一走 `createEndpointLifecycle`（`@zhin.js/adapter`），不要手写状态机：

- 状态机：`idle → connecting → open → reconnecting → open … → stopped / closed`。
- `start(connectFn)`：连接失败自动复位回 `idle` 且不武装重连。
- `stop()`：清全部定时器、调用强关函数、唤醒竞态等待，绝不重连。
- `handle.notifyClosed()`：对端断开时由适配器调用，仅在连接曾 open 时按指数退避 + jitter 重连。
- `startHeartbeat(fn, interval)`：心跳 + 看门狗，连续 N 轮无回包（未 `notifyHeartbeatAck()`）时主动强关，由 close 事件驱动重连。
- 退避参数可配：`initialIntervalMs`（默认 5000）、`multiplier`（默认 2）、`maxIntervalMs`（默认 60000）、`jitterMs`、`maxAttempts`（默认 Infinity）。

适配器专有的逻辑（如 agent 注册/反注册）留在适配器侧，`start` 失败时要对称反注册。

## 消息统一链路

所有出站消息必须走统一链路，禁止旁路发送（门禁 `pnpm check:harness-paths`）：

```mermaid
flowchart LR
  reply["Message.$reply /<br/>Runtime 出站端口"] --> render["OutboundRenderer"]
  render --> middleware["出站中间件<br/>target: 'outbound'"]
  middleware --> endpoint["平台 Endpoint"]
```

跨平台出站（从一个平台发到另一个平台）用 `root.inject(adapter).sendMessage`，不要直接操作 Endpoint。

适配器 Agent 工具（`plugins/adapters/<name>/agents/**`）同样不能直调平台 SDK / Client 的发送接口：用 `context.use(outboundMessageToken).send({ requester, conversation, content })` 发往当前会话；平台特有内容用适配器的命名空间段表达（如 `discord:embed`、`telegram:poll`、`telegram:sticker`、`napcat:node`），由该适配器的出站编码器渲染。`check:harness-paths` 会扫描这类直调；确实无法由出站链表达的调用（如创建论坛帖、工作通知）登记在 `scripts/agent-send-bypass-allowlist.json` 并写明理由。

插件代码（`plugins/**` 中适配器 `src/`、`adapters/` 实现以外的部分，含 games、services、utils，以及 `examples/**`）与框架宿主源码同样由 `check:harness-paths` 扫描。会报错的写法：

- 直调 `$sendMessage()`（含 `obj['$sendMessage'](`、`$sendMessage?.(`）；
- `endpoint` / `lease` / `$client` / `bot` 上的发送系方法（`send`、`send*Message`、`send*Msg`、`sendPhoto` 等，`sendLike` 一类平台动作不算）；
- `client` / `transport` / `sdk` 上的 IM 专用方法（`send*Message`、`send*Msg`、`sendPhoto` / `sendFile` 等、`postMessage`）。这三个名字也是 AWS SDK client、WebSocket、MCP / A2A transport 的常用名，单独的 `.send(`（如 `client.send(new PutObjectCommand())`、`transport.send(frame)`）不算；
- `adapterIndex` / `adapters` 上的 `send` / `sendTarget`。

`obj!.send(`、`(obj as T).send(`、`obj?.send?.(`、`obj['send'](` 和跨行的链式调用都算：规则对整份文件匹配，命中换算成行号；注释先由识别字符串、模板字面量和正则的 `scripts/lib/strip-comments.mjs` 换成空格，`'a//'`、`"/*"` 不会把后面的代码藏掉。规则定义在 `scripts/lib/send-bypass-rules.mjs`，自改代码试运行（`packages/im/agent/src/self-change/trial.ts`）用同一组模式和同一份去注释逻辑（由测试保证两边一致），并且对原文再跑一遍，注释里写出的禁止写法也会让草稿试跑失败。例外登记在同一白名单文件 `scripts/agent-send-bypass-allowlist.json`：插件 / 宿主例外写 `{ file, rule, text, reason }`（`rule` 为规则 id），适配器 Agent 工具（`plugins/adapters/*/agents/**`）例外写 `{ file, call, text, reason }`（`call` 为调用名）；`text` 是只放行包含该片段的行的文本片段：`rule` 条目必须写（缺了会被测试拒绝），`call` 条目可选。

这是 lint 级护栏，管不了解构（`const { send } = endpoint`）、别名、`.bind` / `.call` 等间接写法。真正的约束是运行时不把 Endpoint 交给插件代码（插件经出站端口或 `$reply` / `$sendTo` 发送；`Message.$client` 仍暴露平台原生客户端，其上的发送调用由上述规则拦截），以及每个自改草稿都要主人人工批准。

`check:no-removed-plugin-api` 拦截已删除的 `zhin.js/node` 入口：`from`、`import()`、`require()`、`require.resolve()`、`import.meta.resolve()`，引号或反引号，含子路径；运行时拼出来的说明符（`import(base + '/node')`）不处理。自改代码试运行用同一个正则（测试保证一致）。

## Host token 模式

HTTP Host（`@zhin.js/host-http`）统一用 Bearer 凭据鉴权：

- 客户端请求带 `Authorization: Bearer <token>`（会话令牌、API 令牌，或初始化前的 `http.token`）；服务端用 `TokenRegistry`（`packages/host/http/src/token-registry.ts`）解析，`extractBearerToken` 解析头。
- token 比对走 `timingSafeEqualString`（常数时间比较），不要手写 `===` 比对。
- 访问控制在数据库里（ADR 0049）：`http.token` 只是初始化令牌（创建第一个所有者之前有效）；用户登录得到会话令牌，自动化用用户签发的 API 令牌。`TokenRegistry.authenticate` 把凭据解析为主体（`ConsolePrincipal`）。
- 每条 `/api` 路由和每个 Console RPC 都必须登记在 `@zhin.js/console-protocol` 的权限表（`CONSOLE_HTTP_PERMISSIONS` / `CONSOLE_RPC_PERMISSIONS`）里，未登记的对所有账号一律拒绝（所有者也不例外）；新增路由或 RPC 时同时登记权限。
- 插件的 Webhook、反向 WebSocket 不走 Console 账号：用 `ws(path, { auth: 'protocol' })` 挂载，并用自己的凭据鉴权（如 `verifyProtocolAccessToken`）。

## 测试约定

- 测试用 Vitest，配置在根 `vitest.config.ts`：`globals: true`（无需 import `describe`/`it`/`expect`）、`environment: 'node'`、匹配 `**/*.test.ts`。
- 文件级隔离开启（`isolate: true`），避免 `vi.spyOn` / `vi.mock` 跨文件泄漏；写测试时不要依赖跨文件的全局状态。
- 覆盖率阈值（v8 provider）：lines 45% / branches 35%。
- **数据库回归优先用真实 SQLite**：`basic/database` 的测试用 Node 内置 `node:sqlite` 的 `DatabaseSync` 跑真实方言（需要 Node 22.5+，推荐 24+；版本不足时跳过），而不是 mock 掉 SQL 层。
- 单包测试优先 `pnpm --filter <pkg> test`；全量 `pnpm test`。
