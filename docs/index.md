---
layout: home
---

<ZhinHero tagline="用 TypeScript 写一次，让你的 Bot 同时跑在 QQ、微信、飞书、钉钉、Discord、Telegram 等 20+ 平台。文件即能力、跨平台 JSX 互动卡片、Generation 热重载、按需 AI Agent —— 浏览器里一站管理。" />

<ZhinTerminal>
<b>$</b> npm create zhin-app my-bot -- -y && cd my-bot && pnpm dev<br>
<span>✔ Bot 已启动 —— 打开终端里的 Console 链接即可在沙盒开聊（无需平台账号或模型 Key）</span>
</ZhinTerminal>

<ZhinRolePaths heading="从眼下的需求开始" intro="不用先学完整套概念，挑一个目标直接动手。" :items="[
  { eyebrow: '单文件起步', title: '10 行跑起来', description: '一个 plugin.ts 写命令，不要配置文件、数据库或模型 Key。', href: '/getting-started/#start-simple', action: '看 10 行示例' },
  { eyebrow: '多平台 Bot', title: '搭建多平台机器人', description: '用 npm create zhin-app 创建项目，支持热重载、互动卡片与 20+ 平台。', href: '/getting-started/', action: '快速开始' },
  { eyebrow: '按需 AI', title: '接入 AI 助手', description: '运行 npx zhin setup --ai，填一个 API Key 即可聊天和调用工具。', href: '/ai/', action: '接入 AI' },
  { eyebrow: '网页后台', title: '部署与网页管理', description: '在浏览器 Remote Console 里管理多群、开关功能和查看消息。', href: '/customer/', action: '运营指南' },
]" />

<ZhinFeatureGrid />

<ZhinDuo heading="直观感受 Zhin.js 开发体验">
<template #left>

**文件即命令 + 跨平台 JSX 互动卡片**（`commands/poll/index.tsx`）：支持按钮的平台渲染原生按钮，纯文本平台自动降级为数字选项。

```tsx
import { command } from 'zhin.js/command';

export default command({
  description: '发起快速投票',
  params: { topic: { type: 'text', default: '今天发版吗？' } },
  execute: ({ params }) => (
    <card title={`📊 ${params.topic}`}>
      <text>点击按钮（或回复对应序号）：</text>
      <button label="👍 赞成" onClick={(m) => `${m.sender?.name} 投了赞成`} />
      <button label="🤔 再议" onClick={(m) => `${m.sender?.name} 投了再议`} />
    </card>
  ),
});
```

**约定目录自动发现**：无需手写注册样板，保存文件即热重载。

```text
my-bot/
├── plugin.ts                 # Root 插件入口：definePlugin()
├── commands/poll/index.tsx   # /poll 命令（自动发现）
├── middlewares/…             # 每条消息经过的拦截器
├── tools/weather/index.ts    # 给 AI 调用的工具（可选）
└── zhin.config.yml           # configVersion: 2（插件与平台配置）
```

</template>
<template #right>

**3 步跑通本地开发**（无需任何平台账号或模型 Key）：

```bash
npm create zhin-app my-bot -- -y
cd my-bot && pnpm dev
```

1. **创建账号**：打开终端打印的 Console 链接，保持默认数据库，创建所有者账号
2. **直接开聊**：在 Console 打开侧栏「会话」，发送 `/hello`
3. **热重载扩展**：修改 `commands/` 下的文件并保存，无需重启即刻生效

**接下来读哪里**

- 第一次接触，想弄懂核心名词？→ [核心概念速览](/getting-started/concepts)
- 在项目里加命令、卡片、AI 工具 → [快速开始（含 1→2 进阶）](/getting-started/)
- 抽离可复用的独立子插件包 → [编写第一个插件](/getting-started/first-plugin)
- 接入 QQ / 微信 / Discord 等平台 → [平台适配器](/adapters/)
- 接入大模型与工具 → [AI 总览](/ai/)
- 群主 / 运营无代码管理 → [运营与群管指南](/customer/)
- 先看看效果 → [1 分钟演示](/getting-started/introduction#demo)
- 和 Koishi、NoneBot2、AstrBot 比较 → [怎么选](/getting-started/comparison)
- 提问和讨论 → [GitHub Discussions](https://github.com/zhinjs/zhin/discussions)

</template>
</ZhinDuo>
