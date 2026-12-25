# zhin.js

Zhin.js **IM 核心**主入口（1.x 稳定线）：多通道 **Endpoint**、Plugin、Adapter、命令与热重载。`zhin.js` 包连同依赖的 production 安装预算 **<10MB**（不含命令行、管理网关和适配器）。

AI / Agent 能力在 **`@zhin.js/agent`**（及 `@zhin.js/ai`），须显式安装或通过 `npm create zhin-app` 向导写入依赖。详见 ADR 0019（安装体积分层）。

## Install tiers

> **SSOT**：[`docs/snippets/install-tiers.md`](../../../docs/snippets/install-tiers.md)（含 Host 行扩展表）。站点：[快速开始](https://zhin.js.org/getting-started/#install-tiers)。

| 档位 | 安装 | 能力 |
|------|------|------|
| **IM** | `pnpm add zhin.js` | `@zhin.js/core` 全部 API |
| **AI** | `+ @zhin.js/agent zod ai` | ZhinAgent、`ctx.ai`、会话与工具 |
| **Provider** | `+ @ai-sdk/openai` 等 | 大模型调用 |
| **Host** | 无需安装，由 `zhin.js/instance` 自动装配 | Console API（可选 peer） |

## 子路径导出

| 子路径 | 内容 |
|--------|------|
| `zhin.js` | `@zhin.js/core`、`@zhin.js/kernel`、日志，以及 `checkPermissions` / `permissionHostToken` 和对应权限上下文类型 |
| `zhin.js/agent` | `@zhin.js/agent` 的 Agent 与多 Agent 协作（Agent Harness）能力 |
| `zhin.js/ai` | `@zhin.js/ai` 引擎 API |
| `zhin.js/runtime` | `@zhin.js/runtime` optional-peer facade；不进入默认 IM 闭包 |
| `zhin.js/jsx*` | 消息 JSX / 原生 Segment 标签 / 显式 Html 边界 |
| `zhin.js/instance` | Zhin 实例装配根（ADR 0054 §0，原 `@zhin.js/cli` 的 `runStartCommand` / `RootHost`）：IM Runtime、Agent Host、运行时侧 Console 后端；由管理网关（`zhin start`）按项目解析并以子进程拉起。需要项目安装 `@zhin.js/runtime`、`@zhin.js/gateway`、`@zhin.js/pagemanager`（随 `@zhin.js/cli` 安装）；MCP / A2A / 语音按需安装 `@zhin.js/mcp`、`@zhin.js/a2a`、`@zhin.js/speech` |
| `zhin.js/instance/cli` | `@zhin.js/cli` 在运行时从项目加载的 IM 侧辅助（`zhin console`、`zhin preview`、`zhin trace`、`zhin agent info`、`zhin migrate inference`），不是插件 API |

**4.x breaking**：`import from 'zhin.js'` 不再含 `ZhinAgent`、`AIService`、`ModelRegistry`。请改用 `zhin.js/agent` 或 `zhin.js/ai`。

### Plugin Runtime

`@zhin.js/runtime` 是目标插件架构的 Root 生命周期权威。它从静态 manifest 构建 Plugin
instance tree，按 owner 组合 schema/config/env，通过 Feature provider 发现 capability，
并用 immutable snapshot、CAS generation 与 lease 驱动局部 HMR。

```ts
import { EsmModuleRuntime, RootRuntime } from '@zhin.js/runtime';

const runtime = new RootRuntime({
  projectRoot: process.cwd(),
  modules: new EsmModuleRuntime(),
  environment: { mode: 'development' },
});

await runtime.start();
```

Root Runtime 不静态依赖具体 Command、Agent、Page 或 Adapter provider；这些能力由插件
manifest 动态装配。Feature definition 校验失败时不会提交候选 generation，旧 lease 可继续
完成，最后一个 lease 释放后才回收旧资源。

## 快速开始

三步（无需平台账号与模型 Key）：

```bash
npm create zhin-app my-bot -- -y
cd my-bot
pnpm dev          # zhin start --foreground：管理网关 + 实例，热重载
```

打开终端打印的 Console 链接（`https://console.zhin.dev/?apiBaseUrl=http%3A%2F%2F127.0.0.1%3A8068#token=…`）→ 初始化向导（保持默认 SQLite，创建所有者）→侧栏「会话」发 `/hello`。

想看「一个 `plugin.ts` 就是 bot」：仓库 [`examples/single-file-bot`](../../../examples/single-file-bot/)。完整安装与路径说明：[快速开始](https://zhin.js.org/getting-started/)。

向导可选启用 AI（去掉 `-y`，自动写入 agent 栈与 provider 依赖）。

### 配置文件（IM 最小示例）

```yaml
# zhin.config.yml
endpoints: []

plugins:
  - "@zhin.js/adapter-sandbox"
  - hello

ai:
  enabled: false   # 仅 IM；启用 AI 见下节
```

### 启用 AI

```bash
pnpm add @zhin.js/agent zod ai @ai-sdk/openai
```

```yaml
ai:
  enabled: true
  providers:
    openai-main:
      sdk: openai
      apiKey: "${OPENAI_API_KEY}"
  agents:
    zhin:
      provider: openai-main
      model: gpt-4o
```

参考：[examples/full-bot](../../../examples/full-bot/)、[AI 模块文档](https://zhin.js.org/ai/)。

## 编写插件

唯一启动路径：`zhin start`（管理网关拉起实例；开发、systemd、容器用 `zhin start --foreground`）。入口统一为 `plugin.ts`（Zhin 里一个插件配一份配置就是一个可运行的机器人）；能力按约定目录发现。

```typescript
// plugin.ts — 装配入口
import { definePlugin } from 'zhin.js/plugin-runtime';

export default definePlugin({
  name: 'hello-bot',
  metadata: { displayName: 'Hello Bot' },
  setup() {
    // 命令放到 commands/；单文件 demo 可用 setup({ addCommand })
  },
});
```

```typescript
// commands/hello/[name]/index.ts — 路径即路由，类型在 params 中声明
import { defineCommand } from 'zhin.js/command';

export default defineCommand({
  description: '打招呼',
  params: {
    name: { type: 'string' },
  },
  execute({ params }) {
    return `Hello, ${params.name}!`;
  },
});
```

```typescript
// tools/get_weather/index.ts — 须已安装 @zhin.js/agent 且挂载 tool Feature
import { defineAgentTool } from '@zhin.js/tool';

export default defineAgentTool({
  description: '查询天气',
  inputSchema: {
    type: 'object',
    properties: { city: { type: 'string', description: '城市名' } },
    required: ['city'],
  },
  async execute({ city }) {
    return `${city}：晴，25°C`;
  },
});
```

最短示例：[examples/single-file-bot](../../../examples/single-file-bot/)。编排 API 从 **`zhin.js/agent`** 引入。

## 已移除：`zhin.js/node`

`zhin.js/node`、`bootstrapNode` 与 `MessageCommand` **已删除且不再导出**。唯一入口为 `definePlugin()` + `zhin start`，命令使用 `defineCommand()`。迁移见 `.github/skills/migrate-zhin-plugin-runtime`。

## 核心概念

- **Plugin** — `definePlugin` + `package.json#zhin`；约定目录发现能力
- **Feature** — Command、Tool、Skill、Middleware、Adapter 等可挂载提供者
- **Adapter / Endpoint** — 多平台接入（QQ、Discord、Sandbox 等）
- **MessageDispatcher** — 入站消息调度（命令 vs AI 触发）
- **ZhinAgent** — `@zhin.js/agent` 提供的 IM 编排运行时（非主包默认导出）

## 多 Agent 编排

安装 agent 栈后，从 **`zhin.js/agent`** 使用 Agent API（见 [AI 模块文档](https://zhin.js.org/ai/)）。旧的执行型 `runPipeline` / `runParallel` / `route` 已删除；普通一次性调用使用 `AIService.runAgent`，多 Agent 协作使用 `ask` / `delegate` 等协作工具（ADR 0048）。

## 常用命令

```bash
pnpm dev          # 开发模式（前台，热重载）
pnpm start        # 生产模式（前台，供 systemd / Docker / PM2）
npx zhin start    # 后台运行网关与实例
npx zhin status   # 网关与实例状态
npx zhin logs -f  # 实例日志
npx zhin restart  # 只重启实例，网关与 Console 不断开
npx zhin stop     # 停止实例与网关
npx zhin console init   # 首次创建 Console 所有者（之后 http.token 失效）
npx zhin doctor   # 诊断（含 AI 依赖）
```

## 文档

- [zhin.js.org](https://zhin.js.org/)
- [快速开始](https://zhin.js.org/getting-started/)
- [Install tiers / ADR 0019](https://zhin.js.org/adr/0019-install-size-layering)
- [AI 模块](https://zhin.js.org/ai/)

## 许可证

MIT License

## 定制内置展示

应用 Root 可从 `zhin.js/command` 选择 `commandFeedbackToken`、`commandMenuPresentationToken`，从 `zhin.js/middleware` 选择 `outboundPresentationToken`。保留默认反馈、分页、权限与平台能力；不绑定或返回 `undefined` 继续使用内置展示。具体上下文、JSX 作者和失败边界见[定制内置展示](../../../docs/authoring/behavior-customization.md)。

## 中英文与命令指引

从 `zhin.js/i18n` 导入 `createTranslator` 和 `Locale`（旧的 `createMessages` 已弃用），使用命令上下文或 Message 的 `locale` 生成文案。命令指引使用 `context.formatCommand()` 或 `message.formatCommand()`，让当前命令索引处理前缀、挂载路径和实际别名；环境未知时返回 `undefined`。项目语言、个人语言、后台通知与 Schema 标签见[语言与本地化](../../../docs/configuration/localization.md)。
