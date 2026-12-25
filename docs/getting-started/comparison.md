---
title: 和同类框架怎么选
description: Zhin.js 与 Koishi、NoneBot2、AstrBot 的差异、各自适合的场景，以及 Zhin.js 目前的短板
---

# 和同类框架怎么选

这几个框架都能写跨平台聊天机器人，差别主要在语言、插件生态和 AI 的位置。下面的信息查于 2026-12-25，来自各项目自己的 README 和包页面，链接在文末；它们更新很快，决定前请再看一眼原文。

## 先看结论 {#choose}

| 你的情况 | 建议先看 |
| --- | --- |
| 想装现成插件就用，对插件数量要求高 | Koishi（TypeScript）或 AstrBot（Python） |
| 团队写 Python，想自己开发机器人 | NoneBot2 |
| 主要想把大模型接进聊天软件，自己少写代码 | AstrBot |
| 写 TypeScript，要用一份代码管多个平台、多个账号，AI 可有可无 | Zhin.js |
| 只做一个平台、一两个功能 | 直接用该平台的 SDK，通常更简单 |

## 基本情况 {#facts}

| | Zhin.js | Koishi | NoneBot2 | AstrBot |
| --- | --- | --- | --- | --- |
| 语言 | TypeScript | TypeScript | Python | Python |
| 运行环境 | Node.js 22.19 以上 | Node.js | Python 3.11 以上 | Python 3.12 以上 |
| 许可证 | MIT | MIT | MIT | AGPL-3.0 |
| 网页后台 | 有，浏览器打开 [console.zhin.dev](https://console.zhin.dev) 连接自己的机器人 | 有，自带控制台 | README 没有介绍内置后台 | 有，自带 WebUI |
| 插件数量 | 市场里不到 60 个，几乎都是官方的 | README 写超过 3000 个 | 有插件商店 | README 写超过 3000 个 |
| AI | 可选，单独安装 | 由插件提供 | 由插件提供 | 核心功能 |

## Zhin.js 的特点 {#differences}

多账号、跨平台和保存后热重载，Koishi 也有；已经有 Koishi 项目的，见[从 Koishi 迁移](../migrations/from-koishi.md)。Zhin.js 更看重下面几点：

- **按账号、按群管理功能。** 插件可以在全局、适配器、账号、群四级分别开关，插件开放的配置项也能按群改；上级关掉的，下级打不开。在 Console 里操作，聊天命令需要先开启。见[功能与分层配置](../console/features.md)。
- **放一个文件就是一个功能。** 命令、中间件、定时任务、AI 工具都按目录自动发现，不用手写注册；热重载时新代码加载失败，旧版本继续服务。见[约定目录](../authoring/conventions.md)。
- **AI 是可选的，并且带权限边界。** 不装 AI 时没有任何模型依赖；装上以后，工具调用按聊天角色授权，危险操作要审批。见 [Agent 安全策略](../ai/agent.md)。

## Zhin.js 目前的短板 {#gaps}

- **插件少。** 搜图、部分群管功能还没有现成插件，要自己写。
- **成熟度参差不齐。** 适配器有 25 个，但还没有真实平台通过[稳定认证](../contributing/platform-acceptance.md)。选型前先看[平台分级](../adapters/index.md)。
- **社区小。** 遇到问题主要靠文档和 [GitHub Discussions](https://github.com/zhinjs/zhin/discussions)。
- **需要常驻进程。** 不能部署到 Vercel、Cloudflare Workers 这类函数平台。其他边界见[已知限制](../operations/limitations.md)。

## 资料来源 {#sources}

- Koishi：[GitHub README](https://github.com/koishijs/koishi)、[npm](https://www.npmjs.com/package/koishi)
- NoneBot2：[PyPI](https://pypi.org/project/nonebot2/)
- AstrBot：[PyPI](https://pypi.org/project/AstrBot/)

发现写错或过时，欢迎[提 issue](https://github.com/zhinjs/zhin/issues/new/choose) 指出。
