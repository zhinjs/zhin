---
title: "Zhin.js 是什么"
description: "用一页说清 Zhin.js 解决什么问题、适合谁、一个 Bot 由哪些部分组成，以及接下来该读哪里"
---

# Zhin.js 是什么

**Zhin.js 是一个用 TypeScript 写聊天机器人的框架。** 你写一次业务逻辑（命令、自动回复、定时推送、AI 对话），就能同时跑在 QQ、微信、Discord、Telegram、Slack、钉钉、飞书等 20 多个平台上。

用一句话概括它和“直接调平台 SDK”的区别：**平台差异交给适配器，你的代码只面对一种统一的消息。**

## 它适合做什么

| 场景 | 例子 |
| --- | --- |
| 社区 / 群管理 Bot | 签到、抽奖、小游戏、关键词回复、入群欢迎 |
| 个人或团队助手 | 提醒、日程、RSS 订阅、每日简报推送 |
| 多平台客服 / 通知 | 同一套逻辑同时接 QQ 群、企业微信和 Telegram |
| AI 对话助手 | 接入 OpenAI / Ollama 等模型，让 AI 调用你写的工具 |

它**不是**代码编辑器里的编程 Agent（例如 Cursor、Claude Code）。Zhin 的 AI 能力服务于聊天平台里的机器人。

## 一个 Bot 由什么组成

先记住这张图，其余文档都是在展开其中某一格：

```text
  聊天平台                       你的项目（插件）                        聊天平台
┌──────────┐   ┌──────────┐   ┌──────────────────────────────┐   ┌──────────┐
│ QQ / 微信 │──▶│  适配器   │──▶│ 中间件 → 命令 → （可选）AI Agent │──▶│  适配器   │──▶ 回复
│ Discord… │   │ Adapter  │   │      ↑ 工具 / 组件 / 定时任务   │   │          │
└──────────┘   └──────────┘   └──────────────────────────────┘   └──────────┘
                                         ▲
                        Console（浏览器）：看日志、改配置、发测试消息
```

| 组成部分 | 它是什么 | 你需要做什么 |
| --- | --- | --- |
| **插件** | 你的项目本身就是一个插件；功能多了可拆成子插件或直接装现成插件 | 放进约定目录或装 npm 包，在 `zhin.config.yml` 里启用 |
| **命令** | 用户发 `/hello` 时执行的函数 | 在 `commands/hello/index.ts` 里写 `command()` |
| **中间件** | 每条消息都会经过的拦截器，适合关键词回复、过滤 | 在 `middlewares/` 里写 `middleware()` |
| **适配器** | 把某个聊天平台接进来的插件包，如 `@zhin.js/adapter-qq` | 在 Console 或 `npx zhin setup --adapters` 里选择并填凭据 |
| **AI Agent**（可选） | 没匹配到命令的消息交给大模型回答，模型还能调用你写的工具 | 运行 `npx zhin setup --ai`，在 `tools/` 里写工具 |
| **Console** | 浏览器里的管理后台 [console.zhin.dev](https://console.zhin.dev) | 无需部署，填入 Bot 的地址即可管理账号、配置与日志 |

每个名词的简明解释见 [核心概念速览](./concepts.md)。

## 三个设计取舍

1. **默认轻量，按需加装。** `zhin.js` 包连同依赖不到 10MB，加上命令行和管理网关的完整项目约 100 到 200MB；需要 AI、图片渲染、语音时再装对应包，没有模型 Key 也能完整开发和测试。
2. **按目录约定发现能力。** 把文件放进 `commands/`、`middlewares/`、`tools/` 等目录就会自动注册，不用手写冗长的注册清单。
3. **改代码不用重启。** 保存文件后自动热重载；新代码加载失败时旧版本继续服务，不会把 Bot 弄挂（实现原理见 [Generation 生命周期](../concepts/generation-lifecycle.md)）。

## 你应该从哪里开始

文档按你的目标分为三条主线：**使用指南**、**开发指南** 和 **架构与原理**。

| 你想做什么 | 先读 | 然后 |
| --- | --- | --- |
| 第一次接触，想先跑起来 | [快速开始](./index.md)（10 分钟，不需要任何账号或 Key） | [核心概念速览](./concepts.md) |
| 无代码运营与群管 | [运营与群管指南](../customer/index.md) | [Console 管理后台](../console/index.md) |
| 接真实聊天平台 / 加 AI | [平台适配器](../adapters/index.md) · [AI 总览](../ai/index.md) | [部署与恢复](../operations/production.md) |
| 写自己的命令、插件或工具 | [第一个插件](./first-plugin.md) | [definePlugin 全景](../authoring/define-plugin.md) · [命令](../authoring/commands.md) |
| 了解内部架构或参与贡献 | [从零理解 zhin](../concepts/what-zhin-is.md) · [分层架构](../concepts/architecture.md) | [开发流程与门禁](../contributing/development.md) |

在犹豫用不用 Zhin.js？看[和同类框架怎么选](./comparison.md)，里面也写了它目前的短板。

## 1 分钟演示 {#demo}

创建项目、打开 Console、聊第一句、加一条新命令，全程不需要平台账号和模型 Key。

<video controls preload="none" playsinline poster="/media/quick-start.jpg" src="/media/quick-start.mp4" style="width: 100%; border-radius: 8px"></video>
