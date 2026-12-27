---
title: Known Limitations
description: Boundaries to know before choosing Zhin or going live — platform maturity, private dependencies, version requirements, when configuration applies, AI usage, memory and Windows hosting
---

# Known limitations

These boundaries exist today and will not go away soon, so weigh them when you choose. For surprising behavior after deployment see [Gotchas](./gotchas.md); for errors see the [Troubleshooting Center](../troubleshooting/index.md).

## Platform support {#platforms}

- **Having an adapter does not mean equal maturity.** Only Sandbox, which is for local testing, is Stable. QQ Official, ICQQ, OneBot v11, Discord, Telegram, Slack, KOOK, DingTalk, Lark and WeChat MP are Advanced; the rest are Experimental. No real platform has passed the [platform stability certification](../../contributing/platform-acceptance.md) yet. Before going live, use your own account to check receiving, sending and reconnecting. See the tiers in [Platform Adapters](../adapters/index.md).
- **Capabilities differ by platform.** Recall, edit, reactions and buttons work only on some platforms; content a platform cannot show degrades to text. See [Unified message operations](../adapters/index.md#unified-message-operations).
- **ICQQ and iPad WeChat need a private registry.** Their SDKs are published on GitHub Packages, so installing them takes a token with read access ([ICQQ](../adapters/icqq.md), [iPad WeChat](../adapters/ipad-wechat.md)). When you deploy for someone else, [`zhin vendor`](../cli/index.md#vendor) packs them into the project so the other side needs no token.
- **Unofficial protocols put the account at risk.** ICQQ, iPad WeChat and protocol bridges such as NapCat are not bot interfaces offered by the platform. The account may be restricted or asked to verify again. Prefer the official interface when there is one.

## Runtime environment {#runtime}

- **Node.js 22.19.0 or later is required.** Older versions can neither create nor start a project.
- **One project runs in one place at a time.** Account connections and the state in `.zhin/` cannot be shared between machines, and load-balanced replicas are not supported. To run several bots, create several projects with different ports.
- **Memory**: a new project with only Sandbox and no AI uses about 180MB for the gateway and the instance together. Plugins, AI and HTML-to-image rendering add to that. A machine with 1GB of memory is a safe choice for one bot. See [Memory Usage and Measurement](./memory.md).
- **On Windows, run in the foreground or host with NSSM.** The scheduled task that `zhin service install` creates does not start while no user is signed in, and does not restart the gateway after a crash. See [CLI: service](../cli/index.md#service).

## When configuration applies {#configuration}

- **Saved does not mean applied.** Nicknames and feature switches can apply while running. The listening port, the database connection, `.env` and dependency versions need a restart: `zhin restart` for the instance, `zhin restart --gateway` after changing the `http` port or upgrading the gateway. See the [configuration reference](../configuration/index.md) for what applies while running.
- **File changes are not watched by default.** Hot reload needs `--watch`. The generated `pnpm dev` has it; `pnpm start` and `zhin start` do not.
- **`endpoints` is imported only on the first start.** After that the accounts in the database win. See [Editing `endpoints` in the yml does not change the accounts](./gotchas.md#endpoints-seed).

## AI {#ai}

- **Usage quotas are off by default and are not a hard spending cap.** `ai.agent.usageQuota` can limit tokens per user and per group, but the counters live in memory and reset on restart. To control cost strictly, set a spending limit with your model provider.
- **Claude subscription and Antigravity are experimental channels.** They are not officially supported and may violate vendor terms. Use an API key in production, see [AI providers](../ai/providers.md).

## Versions and compatibility {#compatibility}

- **Regular releases are patches; incompatible changes go into minors.** Read [Compatibility and Migration](./upgrades.md) before upgrading, and commit the lockfile for production.
- **Old tutorials and plugins may not run.** `usePlugin()`, `zhin.js/node`, `bootstrapNode` and `http.tokens` are gone. See the [migration overview](../migrations/index.md) for replacements.
