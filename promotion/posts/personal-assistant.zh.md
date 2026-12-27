---
title: 用本地模型给自己搭一个聊天助手：能查笔记、记事、按时提醒
summary: 用 Zhin.js 和 Ollama 在自己的电脑上跑一个私人助手，聊天内容和笔记都不出本机，以后还能接进 QQ、Telegram。
tags: [TypeScript, Ollama, AI Agent, 开源]
keywords: [Zhin.js, 本地大模型, 私人助手, 知识库]
---

<!-- 草稿：推广门槛达成前不发布，定稿前按推广基线版本重跑一遍文中步骤。发布前删掉这行注释。 -->

我想要一个跑在自己电脑上的助手：能聊天，能查我的笔记，能按时提醒我，而且聊天内容不发给云厂商。
直接调 Ollama 的接口很快就能聊起来，但会话历史、笔记检索、定时任务和权限都得自己写。这篇用 Zhin.js 把这些拼起来。

## 准备

- Node.js 22.19 以上
- [Ollama](https://ollama.com)，并下载一个支持工具调用的模型，例如 `ollama pull qwen3:8b`

## 第一步：先让机器人跑起来

```bash
npm create zhin-app my-assistant -- -y
cd my-assistant
npx zhin start
```

终端会给出一个 Console 链接。打开它，按向导创建所有者账号，再到「会话」里发 `/hello`。收到回复，说明机器人本身没问题，这一步还没有用到任何模型。

## 第二步：接上本地模型

```bash
npx zhin setup --ai
```

向导里选 Ollama，模型填刚下载的那个。装完重启一次，私聊机器人就会由模型回答。

## 第三步：让它读你的笔记

在项目里建一个 `knowledge` 目录，把 Markdown 笔记放进去，再到 `zhin.config.yml` 里指定它。上一步的向导已经写好了 `ai:` 这一段，把 `knowledge` 两行加进去就行，不要再写一个 `ai:`：

```yaml
ai:
  # 向导写好的其他内容保持不变
  knowledge:
    baseDir: knowledge
```

问到相关内容时，助手会自己去检索这些文件。大文档拆小一些，命中率会明显更好。

## 第四步：让它提醒你

直接说「每天早上九点提醒我看日程」。任务会保存下来，重启后还在，也能在 Console 的「定时任务」里查看和删除。

## 用下来要注意的

- **小模型会犯错。** 8B 级别的模型调用工具不总是准，重要的提醒创建后到 Console 里看一眼时间对不对。
- **上下文有限。** 会话太长时 Zhin 会自动压缩历史，细节可能丢失。
- **电脑要开着。** 它是常驻进程，关机就不会提醒。
- **执行命令要审批。** 助手想在你的电脑上运行命令时，会按安全策略拒绝或先问你，建议保持默认设置。

## 接下来

这个助手目前只在浏览器里能聊。想在 QQ 或 Telegram 里用，加一个对应的适配器就行，前面的配置不用改。

- 完整案例和配置：https://zhin.js.org/showcase/personal-assistant
- 示例代码：https://github.com/zhinjs/zhin/tree/main/examples/life-assistant-bot
- 已知限制：https://zhin.js.org/operations/limitations
