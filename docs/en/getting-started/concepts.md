---
title: "Core concepts at a glance"
description: "Plain-language definitions of the everyday concepts in Zhin.js — plugins, convention directories, commands, adapters, config, and Console"
---

# Core concepts at a glance

This page explains the everyday terms you will run into when using Zhin.js, and **when you actually need to care about each one**. On your first read, the six core concepts below are all you need.

## The six everyday concepts

### 1. Plugin

In Zhin, **every feature lives in a plugin, and your project is itself a plugin**. For a new project, dropping files into convention folders is enough; add a `plugin.ts` when you need startup or cleanup logic:

```ts
// plugin.ts
import { definePlugin } from 'zhin.js';

export default definePlugin({
  name: 'my-bot',
  setup() {
    // Optional startup work. The function you return runs on hot reload or unload.
  },
});
```

As your bot grows, mount child plugins or third-party packages under `plugins:` in `zhin.config.yml`.

### 2. Convention directories

**Put a file in a known folder and the capability registers itself** — no boilerplate registration code. One folder per capability, with `index.ts` as the entry:

| Put it here | You get | Author with |
| --- | --- | --- |
| `commands/hello/index.ts` | a `/hello` command | `defineCommand()` |
| `middlewares/<name>/index.ts` | middleware every message passes through | `defineMiddleware()` |
| `components/<name>/index.tsx` | a reusable message card (JSX) | `defineComponent()` |
| `handlers/<name>/index.ts` | platform event handling (joins, recalls…) | `defineHandler()` |
| `schedules/<name>/index.ts` | a scheduled job | `defineSchedule()` |
| `tools/<name>/index.ts` | a tool the AI can call | `defineAgentTool()` |
| `pages/<name>/index.tsx` | a custom page in Console | `definePage()` |

Full list: [Convention directories](../authoring/conventions.md).

### 3. Command

A function that runs when a user sends something like `/hello` or `/remind 10 drink water`. Params, options, permissions and `--help` are declared in `defineCommand()`. Command prefixes are configured per platform account (the default Sandbox uses `/`). More: [Commands](../authoring/commands.md).

### 4. Platform adapters & accounts (Adapter)

- An **adapter** is a plugin package that connects one chat platform, such as `@zhin.js/adapter-qq` or `@zhin.js/adapter-telegram`.
- One adapter can host **multiple accounts** (called **Endpoints** in the docs), so one bot can stay signed into several accounts at once.

For local development, use the **Sandbox** adapter — a simulated chat window in the browser that needs no platform account. More: [Adapters](../adapters/index.md).

### 5. Config & secrets

A Zhin project uses three files with clear roles:

| File | Purpose | Typical contents |
| --- | --- | --- |
| `zhin.config.yml` | **What plugins run & how they are configured** | Mounted child plugins and adapters (`plugins:`), port, per-plugin settings |
| `.env` | **Secrets** | Tokens and API keys, referenced in yml as `${HTTP_TOKEN}` |
| `package.json` | **Dependencies & plugin manifest** | Installed npm packages and the `zhin` field (managed by the scaffold) |

More: [Configuration](../configuration/index.md).

### 6. Console

The browser admin UI at [console.zhin.dev](https://console.zhin.dev) — **nothing to deploy**. On startup, your bot prints its local management address (defaults to `http://127.0.0.1:8068`). Connect from Console to send test messages, manage platform accounts, edit config, and inspect logs. More: [Console](../console/index.md).

## Only when you use AI

| Term | In one sentence | More |
| --- | --- | --- |
| **Agent** | Handles messages that match no command with an LLM; triggers by default in DMs, or via prefix / mention in groups | [AI overview](../ai/index.md) |
| **Provider** | Model services and accounts (OpenAI, DeepSeek, Ollama…), configured via `npx zhin setup --ai` and Console | [Model Services & Subscription Accounts](../ai/providers.md) |
| **Tool** | A function the AI can call (weather lookup, DB query, etc.), governed by framework permissions and approvals | [Agent tools](../authoring/agent-tools.md) |
| **Skill** | A `SKILL.md` playbook loaded on demand when the AI needs a specific procedure | [Agent tools](../authoring/agent-tools.md) |
| **MCP** | Let the AI call external MCP servers, or expose your bot as an MCP server | [AI overview](../ai/index.md) |
| **Multi-Agent collaboration** | Several Agents ask and delegate within one collaboration; authority only narrows and approvals stay with humans | [Multi-Agent Collaboration & Venues](../ai/multi-agent-harness.md) |

## Want to see how it works under the hood?

You do not need internal framework details to run a bot or write everyday plugins. When you are ready for deep customization, custom adapters, or contributing, head to the **Architecture** track:

- **Layered architecture & package boundaries**: [Layered architecture](../concepts/architecture.md) · [What zhin Is](../concepts/what-zhin-is.md)
- **Zero-downtime hot reload (Generations)**: [Generation lifecycle](../concepts/generation-lifecycle.md)
- **Inbound & outbound message pipeline**: [Message flow](../concepts/message-flow.md)
- **Plugin / Feature model & capability seams**: [Plugin model](../concepts/plugin-model.md) · [Capability Seam](../concepts/capability-seams.md)

## Next steps

- Haven't run it yet? [Quick start (10 min)](./index.md)
- Build your first feature: [First plugin](./first-plugin.md)
- Manage bots without coding: [Operator & Group Admin Guide](../customer/index.md)
