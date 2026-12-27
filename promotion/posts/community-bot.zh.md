---
title: 一个进程管多个平台、多个账号的社区机器人
summary: 五个 QQ 号、一个 QQ 官方机器人，再加 Slack 和 GitHub，以前要跑好几个进程。这篇讲怎么用一份 TypeScript 代码全部接住，以及踩过的坑。
tags: [TypeScript, QQ 机器人, 多平台, 开源]
keywords: [Zhin.js, 多账号, QQ 机器人, 社区运营]
---

<!-- 草稿：推广门槛达成前不发布，定稿前按推广基线版本重跑一遍文中步骤。发布前删掉这行注释。 -->

社区大了以后，机器人往往也跟着变多：几个 QQ 小号分管不同的群，官方机器人一个，Slack 工作区一个，GitHub 通知又一个。每个平台一套代码，改一句欢迎语要改好几处。

Zhin.js 的做法是把「平台」和「账号」分开：一个平台装一个适配器，适配器下面挂多个账号，命令和插件只写一份，所有账号共用。

## 配置长这样

```yaml
configVersion: 2

plugins:
  icqq: "@zhin.js/adapter-icqq"
  qq: "@zhin.js/adapter-qq"

icqq:
  endpoints:
    - id: "${ICQQ_ACCOUNT}"
    - id: "${ICQQ_ACCOUNT_2}"

qq:
  mode: websocket
  endpoints:
    - id: community
      appid: "${QQ_APPID}"
      secret: "${QQ_SECRET}"
```

`endpoints` 里的账号在首次启动时导入数据库。之后要加账号，到 Console 的「连接管理」里新增，或者改完文件后在那里从配置导入，只改文件不会生效。密钥都放 `.env`，这份配置可以进 Git。

## 命令只写一次

```ts
// commands/luck/index.ts
import { command } from 'zhin.js/command'

export default command({
  description: '今日运势',
  execute: () => {
    const all = ['大吉', '中吉', '小吉', '末吉']
    return `今天的运势：${all[Math.floor(Math.random() * all.length)]}`
  },
})
```

开发时用 `pnpm dev` 启动，保存后所有账号立刻可用，不用重启。

## 不同的群要不同的设置

这是多群运营最常见的麻烦。在 Console 里点开某个群，可以只对这个群关掉某个插件，或者改插件开放给群的那几项参数，别的群不受影响。上级关掉的功能，下级不能再打开，所以「全站禁用」是可靠的。

## 踩过的坑

1. **公共字段写在外层，账号自己的字段写在账号里。** 我们把某个账号专用的网关地址写到了外层，结果另一个账号也连了过去。
2. **发消息前看清是哪个账号。** 账号多了以后，在 Console 里手动发通知容易选错。
3. **个人号协议有风险。** 用个人 QQ 号接入的方式不是平台官方支持的，可能掉线或被限制。重要的群优先用官方机器人。

## 适不适合你

如果只有一个平台、一两个功能，直接用平台的 SDK 更简单。Zhin.js 的插件目前也不多，常见的搜图之类要自己写。它适合愿意写一点 TypeScript、账号和平台又比较多的人。

- 完整案例：https://zhin.js.org/showcase/community-bot
- 和同类框架的对比：https://zhin.js.org/getting-started/comparison
- 各平台的成熟程度：https://zhin.js.org/adapters/
