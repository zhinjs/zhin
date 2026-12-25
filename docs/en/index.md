---
layout: home
---

<ZhinHero tagline="Write once in TypeScript. Run your bot on QQ, WeChat, Lark, DingTalk, Discord, Telegram, and 20+ chat platforms. File-based commands, cross-platform JSX cards, leak-free hot reload, and opt-in AI agents — managed from the browser." />

<ZhinTerminal>
<b>$</b> npm create zhin-app my-bot -- -y && cd my-bot && pnpm dev<br>
<span>✔ Bot started — open the Console link in the terminal and chat in the Sandbox (no platform account or model key needed)</span>
</ZhinTerminal>

<ZhinRolePaths heading="Start With What You Need" intro="No need to learn everything upfront — pick a goal and go." :items="[
  { eyebrow: 'SINGLE FILE', title: 'Start in 10 lines', description: 'Write commands in one plugin.ts — no config file, database, or API key.', href: '/en/getting-started/#start-simple', action: 'See 10-line example' },
  { eyebrow: 'MULTI-PLATFORM', title: 'Build a multi-platform bot', description: 'Scaffold with npm create zhin-app for hot reload, JSX cards, and 20+ platforms.', href: '/en/getting-started/', action: 'Quick Start' },
  { eyebrow: 'OPT-IN AI', title: 'Add an AI assistant', description: 'Run npx zhin setup --ai and paste one API key to chat and call tools.', href: '/en/ai/', action: 'Add AI' },
  { eyebrow: 'WEB CONSOLE', title: 'Deploy & manage in browser', description: 'Manage groups, toggle features, and inspect chats in Remote Console.', href: '/en/customer/', action: 'Operator Guide' },
]" />

<ZhinFeatureGrid heading="Why Zhin.js" :features="[
  { title: 'One codebase, 20+ platforms', desc: 'QQ, WeChat, WeCom, DingTalk, Lark, Discord, Telegram, Slack, KOOK, LINE… Your code sees one unified message; adapters handle platform differences.' },
  { title: 'A feature is a file', desc: '<code>commands/hello/index.ts</code> is the <code>/hello</code> command. Middleware, JSX components, schedules, and AI tools work the same way — zero registration boilerplate.' },
  { title: 'Generation-isolated hot reload', desc: 'Save to hot-reload. In-flight messages finish on the old version, and if new code throws on startup, the previous version keeps serving.' },
  { title: 'Develop with zero accounts', desc: 'Every new project comes with the Sandbox, a simulated chat window — build and test everything without a platform account or model key.' },
  { title: 'Managed in the browser', desc: 'Connect <code>console.zhin.dev</code> to your bot: send test messages, inspect logs, edit schema forms, and manage plugins with zero frontend deployment.' },
  { title: 'Opt-in AI', desc: 'The default install has no LLM dependencies. Run <code>npx zhin setup --ai</code> to add LLMs, tools, 3-layer memory, and MCP.' },
]" />

<ZhinDuo heading="What building with Zhin.js feels like">
<template #left>

**File-based command + Cross-platform JSX card** (`commands/poll/index.tsx`): renders native interactive buttons where supported, and automatically degrades to numbered text choices on plain-text platforms.

```tsx
import { command } from 'zhin.js/command';

export default command({
  description: 'Start a quick poll',
  params: { topic: { type: 'text', default: 'Ship v1.2 today?' } },
  execute: ({ params }) => (
    <card title={`📊 ${params.topic}`}>
      <text>Click a button (or reply with its number):</text>
      <button label="👍 Yes" onClick={(m) => `${m.sender?.name} voted Yes`} />
      <button label="🤔 Wait" onClick={(m) => `${m.sender?.name} voted Wait`} />
    </card>
  ),
});
```

**Auto-discovered convention folders**: no manual wiring, hot-reloaded on save.

```text
my-bot/
├── plugin.ts                 # Root plugin entry: definePlugin()
├── commands/poll/index.tsx   # /poll command (auto-discovered)
├── middlewares/…             # runs on every message
├── tools/weather/index.ts    # tools the AI can call (optional)
└── zhin.config.yml           # configVersion: 2 (plugins & platforms)
```

</template>
<template #right>

**Up and running in 3 steps** (no platform accounts or API keys):

```bash
npm create zhin-app my-bot -- -y
cd my-bot && pnpm dev
```

1. **Create your account**: Open the Console link printed in the terminal, keep the default database and create the owner account
2. **Start chatting**: In the Console, open **Conversations** in the sidebar and send `/hello`
3. **Hot-reload on save**: Edit any file under `commands/` and test immediately without restarting

**Where to go next**

- New to Zhin terms? → [Core concepts at a glance](/en/getting-started/concepts)
- Add commands, JSX cards, and AI tools → [Quick Start (with 1→2 examples)](/en/getting-started/)
- Extract a reusable sub-plugin package → [Write your first plugin](/en/getting-started/first-plugin)
- Connect Discord / Telegram / QQ / Lark → [Platform adapters](/en/adapters/)
- Add LLMs and tools → [AI overview](/en/ai/)
- Non-coder operator or group admin? → [Operator guide](/en/customer/)
- Compared with Koishi, NoneBot2 and AstrBot → [How Zhin.js compares](/en/getting-started/comparison)
- Questions and ideas → [GitHub Discussions](https://github.com/zhinjs/zhin/discussions)

</template>
</ZhinDuo>
