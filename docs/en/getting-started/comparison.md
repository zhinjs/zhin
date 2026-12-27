---
title: How Zhin.js Compares
description: Zhin.js next to Koishi, NoneBot2 and AstrBot, which situations each one suits, and where Zhin.js falls short today
---

# How Zhin.js compares

All of these frameworks can run a chatbot on several platforms. They differ mostly in language, plugin ecosystem, and where AI sits. The facts below were checked on 2026-12-25 against each project's own README and package page, linked at the end. These projects move quickly, so check the originals before you decide.

## Short answer {#choose}

| Your situation | Look at first |
| --- | --- |
| You want to install ready-made plugins, and need many of them | Koishi (TypeScript) or AstrBot (Python) |
| Your team writes Python and builds its own bots | NoneBot2 |
| You mainly want an LLM inside chat apps, with little code of your own | AstrBot |
| You write TypeScript and run several platforms and accounts from one codebase, with or without AI | Zhin.js |
| One platform and a feature or two | That platform's own SDK, which is usually simpler |

## Basics {#facts}

| | Zhin.js | Koishi | NoneBot2 | AstrBot |
| --- | --- | --- | --- | --- |
| Language | TypeScript | TypeScript | Python | Python |
| Runtime | Node.js 22.19 or later | Node.js | Python 3.11 or later | Python 3.12 or later |
| License | MIT | MIT | MIT | AGPL-3.0 |
| Web console | Yes, open [console.zhin.dev](https://console.zhin.dev) and connect it to your bot | Yes, built in | None described in its README | Yes, built in |
| Plugins | Fewer than 60 in the marketplace, almost all official | README says over 3,000 | Has a plugin store | README says over 3,000 |
| AI | Optional, installed separately | Through plugins | Through plugins | Core feature |

## What Zhin.js focuses on {#differences}

Multiple accounts, cross-platform messaging and hot reload on save are also available in Koishi. If you already have a Koishi project, see [Migrating from Koishi](../migrations/from-koishi.md). Zhin.js puts its weight on these:

- **Features managed per account and per group.** Plugins can be switched at four levels: global, adapter, account and group. The settings a plugin opens up can also be changed per group, and a lower level cannot re-enable what a higher level turned off. You do this in the Console; chat commands for it have to be enabled first. See [Feature matrix](../console/features.md).
- **A file is a feature.** Commands, middlewares, schedules and AI tools are discovered by directory, with no registration code. If new code fails to load during hot reload, the old version keeps serving. See [Convention directories](../authoring/conventions.md).
- **AI is optional and has permission boundaries.** Without it there are no model dependencies. With it, tool calls are authorized by chat role and dangerous actions need approval. See [Agent security](../ai/agent.md).

## Where Zhin.js falls short today {#gaps}

- **Few plugins.** There is no ready-made image search, and some group moderation features are missing. You would write them yourself.
- **Uneven maturity.** There are 25 adapters, but no real platform has passed the [stability certification](../../contributing/platform-acceptance.md) yet. Check the [platform tiers](../adapters/index.md) first.
- **A small community.** Help comes mainly from the docs and [GitHub Discussions](https://github.com/zhinjs/zhin/discussions).
- **It needs a long-running process.** Function platforms such as Vercel and Cloudflare Workers do not work. See [Known limitations](../operations/limitations.md) for the rest.

## Sources {#sources}

- Koishi: [GitHub README](https://github.com/koishijs/koishi), [npm](https://www.npmjs.com/package/koishi)
- NoneBot2: [PyPI](https://pypi.org/project/nonebot2/)
- AstrBot: [PyPI](https://pypi.org/project/AstrBot/)

If something here is wrong or out of date, please [open an issue](https://github.com/zhinjs/zhin/issues/new/choose).
