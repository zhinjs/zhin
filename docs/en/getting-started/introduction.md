---
title: "What is Zhin.js"
description: "One page on what Zhin.js solves, who it is for, what a bot is made of, and where to read next"
---

# What is Zhin.js

**Zhin.js is a TypeScript framework for building chat bots.** You write your bot logic once — commands, auto-replies, scheduled pushes, AI chat — and run it on QQ, WeChat, Discord, Telegram, Slack, DingTalk, Lark and 20+ other platforms at the same time.

The one-line difference from calling platform SDKs directly: **adapters absorb the platform differences, so your code only ever sees one kind of message.**

## What it is good for

| Scenario | Examples |
| --- | --- |
| Community / group bots | Check-ins, raffles, mini-games, keyword replies, welcome messages |
| Personal or team assistants | Reminders, calendars, RSS feeds, daily briefings |
| Multi-platform support / notifications | One codebase serving a QQ group, WeCom and Telegram together |
| AI chat assistants | Connect OpenAI / Ollama and let the model call tools you write |

It is **not** an in-editor coding agent like Cursor or Claude Code. Zhin's AI features exist to power bots that live on chat platforms.

## What a bot is made of

Keep this picture in mind — the rest of the docs zoom into one box at a time:

```text
  Chat platform                 Your project (a plugin)                       Chat platform
┌──────────┐   ┌─────────┐   ┌──────────────────────────────────┐   ┌─────────┐
│ QQ / WeCh│──▶│ Adapter │──▶│ Middleware → Command → (opt.) AI │──▶│ Adapter │──▶ reply
│ Discord… │   │         │   │   ↑ tools / components / schedules│   │         │
└──────────┘   └─────────┘   └──────────────────────────────────┘   └─────────┘
                                          ▲
                     Console (browser): logs, config, send test messages
```

| Part | What it is | What you do |
| --- | --- | --- |
| **Plugin** | Your project itself is a plugin; split into child plugins or install ready-made ones as it grows | Drop files into convention folders or enable packages in `zhin.config.yml` |
| **Command** | A function that runs when a user sends `/hello` | Write `command()` in `commands/hello/index.ts` |
| **Middleware** | An interceptor every message passes through — keyword replies, filters | Write `middleware()` in `middlewares/` |
| **Adapter** | A plugin package that connects one chat platform, e.g. `@zhin.js/adapter-qq` | Pick it and fill in credentials in Console or via `npx zhin setup --adapters` |
| **AI Agent** (optional) | Messages that match no command go to an LLM, which can call your tools | Run `npx zhin setup --ai` and write tools in `tools/` |
| **Console** | A browser admin UI at [console.zhin.dev](https://console.zhin.dev) | Nothing to deploy — connect to your bot's address to manage accounts, config and logs |

Plain definitions live in [Core concepts at a glance](./concepts.md).

## Three design choices

1. **Small by default, add what you need.** The `zhin.js` package with its dependencies is under 10MB; a full project with the CLI and the management gateway takes about 200MB. AI, image rendering and speech are separate packages. You can build and test everything without a model key.
2. **Capabilities are discovered from folders.** Drop a file in `commands/`, `middlewares/`, `tools/`… and it is registered — no long list of registration calls in your entry file.
3. **No restarts while you code.** Saving a file hot-reloads the bot; if the new code fails to load, the previous version keeps serving (see [Generation lifecycle](../concepts/generation-lifecycle.md) for how it works).

## Where to start {#demo}

The documentation is organized into three tracks: **Guide**, **Develop**, and **Architecture**.

| What you want to do | Read first | Then |
| --- | --- | --- |
| New here and want to see it run | [Quick start](./index.md) (10 minutes, no accounts or keys) | [Core concepts](./concepts.md) |
| Operate bots & groups without coding | [Operator & Group Admin Guide](../customer/index.md) | [Console](../console/index.md) |
| Connect real platforms or add AI | [Adapters](../adapters/index.md) · [AI overview](../ai/index.md) | [Deployment and recovery](../operations/production.md) |
| Write your own commands, plugins or tools | [First plugin](./first-plugin.md) | [definePlugin overview](../authoring/define-plugin.md) · [Commands](../authoring/commands.md) |
| Understand internals or contribute | [What zhin Is](../concepts/what-zhin-is.md) · [Layered architecture](../concepts/architecture.md) | [Development workflow](../contributing/development.md) |

Not sure Zhin.js is the right choice? See [How Zhin.js compares](./comparison.md), which also lists where it falls short today.
