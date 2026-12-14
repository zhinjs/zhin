---
title: "核心概念速览"
description: "用大白话解释 Zhin.js 日常会用到的核心概念：插件、约定目录、命令、适配器、配置与 Console"
---

# 核心概念速览

本页用最平实的话解释日常使用 Zhin.js 时会遇到的名词，以及**你什么时候需要关心它**。初次上手时，先看下面 6 个核心概念就够了。

## 日常必知的 6 个概念

### 1. 插件（Plugin）

Zhin 里**一切功能都装在插件里，你的项目本身就是一个插件**。新建项目后，只需要放文件到约定目录就能跑；需要初始化或清理逻辑时，再写一个 `plugin.ts`：

```ts
// plugin.ts
import { definePlugin } from 'zhin.js';

export default definePlugin({
  name: 'my-bot',
  setup() {
    // 可选：启动时要做的事；返回的函数会在热重载或卸载时执行。
  },
});
```

功能变多后，可以在 `zhin.config.yml` 的 `plugins:` 下挂载多个子插件或第三方插件。

### 2. 约定目录

**把文件放进特定目录，能力就自动注册**，不用在入口里手写注册代码。每个能力一个目录，入口叫 `index.ts`：

| 放在这里 | 得到 | 写法 |
| --- | --- | --- |
| `commands/hello/index.ts` | `/hello` 命令 | `defineCommand()` |
| `middlewares/<name>/index.ts` | 每条消息都会经过的中间件 | `defineMiddleware()` |
| `components/<name>/index.tsx` | 可复用的消息卡片（JSX） | `defineComponent()` |
| `handlers/<name>/index.ts` | 平台事件处理（入群、撤回…） | `defineHandler()` |
| `schedules/<name>/index.ts` | 定时任务 | `defineSchedule()` |
| `tools/<name>/index.ts` | 给 AI 调用的工具 | `defineAgentTool()` |
| `pages/<name>/index.tsx` | Console 里的自定义页面 | `definePage()` |

完整目录清单见 [约定目录](../authoring/conventions.md)。

### 3. 命令（Command）

用户发 `/hello`、`/remind 10 喝水` 这类消息时执行的函数。参数、选项、权限和 `--help` 都在 `defineCommand()` 里声明；命令前缀按平台账号单独配置（默认 Sandbox 为 `/`）。详见 [命令](../authoring/commands.md)。

### 4. 平台适配器与账号（Adapter）

- **适配器**是接入某个聊天平台的插件包，例如 `@zhin.js/adapter-qq`、`@zhin.js/adapter-telegram`。
- 一个适配器下可以连接**多个账号**（文档中常称为 **Endpoint**），所以一个 Bot 能同时登录多个 QQ 或 Telegram 账号。

本地开发默认使用 **Sandbox** 适配器：浏览器里的模拟聊天窗口，不需要任何平台账号。详见 [平台适配器](../adapters/index.md)。

### 5. 配置与密钥

一个 Zhin 项目涉及三个分工明确的文件：

| 文件 | 作用 | 典型内容 |
| --- | --- | --- |
| `zhin.config.yml` | **启用哪些插件与怎么配** | 挂载的子插件与适配器（`plugins:`）、端口、各插件配置项 |
| `.env` | **存放密钥** | Token、API Key，在 yml 里用 `${HTTP_TOKEN}` 引用 |
| `package.json` | **项目依赖与插件声明** | 安装的 npm 包与 `zhin` 字段（通常由脚手架自动维护） |

详见 [配置参考](../configuration/index.md)。

### 6. Console 管理后台

浏览器里的管理后台，地址固定为 [console.zhin.dev](https://console.zhin.dev)，**不需要你自行部署**。Bot 启动后会打印本地管理地址（默认 `http://127.0.0.1:8068`），填入 Console 并完成首次初始化后，就能在浏览器里发测试消息、管理平台账号、改配置、看日志。详见 [Console 管理后台](../console/index.md)。

## 用到 AI 时才需要的概念

| 名词 | 一句话解释 | 深入 |
| --- | --- | --- |
| **Agent** | 接管没匹配到命令的消息，用大模型回答；私聊默认触发，群聊按前缀或 @ 触发 | [AI 总览](../ai/index.md) |
| **Provider** | 模型服务与账号（OpenAI、DeepSeek、Ollama…），可通过 `npx zhin setup --ai` 与 Console 管理 | [模型服务与订阅账号](../ai/providers.md) |
| **Tool** | 让 AI 可以调用的函数（查天气、查数据库等），权限与审批由框架策略控制 | [Agent 工具](../authoring/agent-tools.md) |
| **Skill** | 一份 `SKILL.md` 操作说明书，AI 需要时按需加载 | [Agent 工具](../authoring/agent-tools.md) |
| **MCP** | 让 AI 使用外部 MCP 工具，或把你的 Bot 暴露为 MCP 服务器 | [AI 总览](../ai/index.md) |
| **多 Agent 协作** | 多个 Agent 互相提问、委派任务；权限只减不增，审批始终归人 | [多 Agent 协作与场所](../ai/multi-agent-harness.md) |

## 想了解内部原理？

日常使用和写简单插件时，不需要先啃框架内部机制。当你准备做深度定制、写自定义适配器或参与框架贡献时，可以转到 **架构与原理** 深入阅读：

- **分层架构与包边界**：[分层架构](../concepts/architecture.md) · [从零理解 zhin](../concepts/what-zhin-is.md)
- **热重载如何做到不断流（Generation）**：[Generation 生命周期](../concepts/generation-lifecycle.md)
- **消息收发与出站渲染管线**：[消息流](../concepts/message-flow.md)
- **Plugin / Feature 与能力接缝**：[插件模型](../concepts/plugin-model.md) · [能力接缝](../concepts/capability-seams.md)

## 下一步

- 还没跑过？[快速开始（10 分钟）](./index.md)
- 写第一个功能：[第一个插件](./first-plugin.md)
- 了解无代码管理方式：[运营与群管指南](../customer/index.md)
