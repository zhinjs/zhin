---
title: Zhin.js：用 TypeScript 写一次，跑在 20+ 聊天平台的机器人框架
summary: 一份 TypeScript 插件代码同时接入 QQ、微信、钉钉、飞书、Discord、Telegram 等平台，热重载、可选 AI Agent、浏览器 Console 统一管理。
tags: [TypeScript, 聊天机器人, 开源, Node.js]
keywords: [Zhin.js, QQ 机器人, 微信机器人, 机器人框架]
---

<!-- 草稿：推广门槛达成前不发布，正文在推广基线版本确定后定稿。发布前删掉这行注释。 -->

Zhin.js 是一个 TypeScript 聊天机器人框架：一份插件代码同时接入 QQ、微信、企业微信、钉钉、飞书、Discord、Telegram 等平台，
命令按文件约定发现，改代码即热重载，可以按需开启 AI Agent，并在浏览器里的 Console 统一管理。

## 10 行跑起来

```ts
import { command } from 'zhin.js'

command('hello', () => 'Hello from Zhin! 👋', { description: 'Say hello' })
```

- 文档：https://zhin.js.org
- 1 分钟演示：https://zhin.js.org/getting-started/introduction#demo
- GitHub：https://github.com/zhinjs/zhin
