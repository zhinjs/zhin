---
title: Repo Structure
---

# Repo Structure

Cloning this repo for the first time, the 20-odd top-level directories can feel overwhelming. In reality they are just a few logical blocks carved out by a pnpm workspace (pnpm 9, build orchestration via Turbo) according to responsibility. After reading this page you will know exactly where to look when making changes. The workspace scope is defined by the root `pnpm-workspace.yaml`.

## Top-Level Directories

| Directory | Contents |
| --- | --- |
| `basic/` | Foundation layer: `cli`, `database`, `logger`, `schedule`, `schema` (logging, database, config validation, CLI) |
| `packages/im/` | IM core layer: `adapter`, `agent`, `ai`, `command`, `component`, `core`, `handler`, `im-contract`, `kernel` (plugin model, Feature providers and shared primitives), `mcp-feature`, `middleware`, `runtime` (including `config-file` and `isolate`), `skill`, `tool`, `zhin`, etc. |
| `packages/console/` | Remote Console support packages (`client`, `console`, `layout`, `page`, `pagemanager`, `ui`). The Host only provides the API; the UI lives in a separate repo [zhin-console](https://github.com/zhinjs/console) (console.zhin.dev) |
| `packages/host/` | Host runtime: `http` (`@zhin.js/http`), `mcp` (MCP Server), `a2a` (A2A Server), `gateway` (`@zhin.js/gateway`, management gateway, ADR 0054) |
| `packages/toolkit/` | `create-zhin` (`pnpm create zhin-app`; `src/wizard/` is the shared config wizard), `components` (pure JSX visuals; `/tailwind` static utilities, `/html` renders images with Shotium), `speech` |
| `packages/game-kit/` | Game development kit (used by `plugins/games/`) |
| `plugins/adapters/` | Platform adapters: sandbox, qq, icqq, napcat, onebot11/12, discord, telegram, slack, kook, dingtalk, lark, line, wecom, email, github, satori, etc. |
| `plugins/features/` | Feature plugins (e.g. `process-monitor`) |
| `plugins/games/` | Game plugins (blackjack, guess-number, idiom-chain, rps, tic-tac-toe, etc.) |
| `plugins/services/` | Service plugins (e.g. `activity-feedback`) |
| `plugins/utils/` | Utility plugins (rss, repeater, lottery, music, qrcode, short-url, code-runner, etc.) |
| `examples/` | Reference implementations, tiered by complexity: `single-file-bot` (a single `plugin.ts`) -> `minimal-bot` (Stable convention directories, IM only) -> `full-bot` (L4) -> `test-bot` (maintainer kitchen sink, not a user template) |
| `deploy/` | Deployment examples (e.g. `huggingface/`) |
| `scripts/` | Harness CI gate scripts and build/publish helpers (`check-*.mjs`, `run-*.mjs`, `sync-*.mjs`) |
| `tests/` | Cross-package contract tests, doc/config alignment tests, snapshots (`contracts/`, `docs/`, `snapshots/`) |
| `docs/` | This documentation site (VitePress) |
| `config/` | Reference `zhin.config.yml` used by the repo itself |
| `data/` | Local runtime data (database, media, memory, etc. -- not committed) |

Every workspace package has its own `package.json`. Internal directory conventions are also consistent: Node-side source goes in `src/`, build output in `lib/`; browser-side source goes in `client/`, output in `dist/`.

## Layering and Dependency Direction

Dependencies between core packages are strictly unidirectional, enforced by `pnpm check:architecture` (`scripts/check-architecture-layers.mjs`). [Architecture](../concepts/architecture.md) is the SSOT; the common paths are:

```mermaid
flowchart BT
  basic["logger · schema · schedule · database"] --> kernel["kernel"]
  contract["im-contract · interaction"] --> features
  kernel --> features["adapter · command · component · middleware · handler"]
  features --> core["core"]
  kernel --> core
  basic --> ai["ai"]
  ai --> agent["agent"]
  core --> agent
  core --> zhin["zhin.js"]
  kernel --> runtime["runtime"]
  runtime --> instance["zhin.js/instance (instance composition root)"]
  agent --> instance
  runtime --> gateway["@zhin.js/gateway (management gateway)"]
  gateway --> cli["@zhin.js/cli"]
```

`kernel` is the foundation (plugin model, Feature providers and shared primitives); `im-contract` and `interaction` are the IM contracts. Feature packages describe one capability above them, while `core` assembles the IM path. `kernel` and `ai` depend on no IM layer. The only cross-layer assembly point is `packages/im/zhin/src/instance/` (`zhin.js/instance`, ADR 0054 §0), which composes IM, Agent, and Console Host. `@zhin.js/gateway` (`packages/host/gateway`: Console accounts and permissions, terminal, project configuration and package transactions) and `@zhin.js/cli` do not depend on `zhin.js` or IM layers.

## Four packages and two processes

| Package | Directory | Where it runs |
| --- | --- | --- |
| `create-zhin-app` | `packages/toolkit/create-zhin` | Only when creating a project |
| `@zhin.js/cli` (`zhin`) | `basic/cli` | The user's terminal; after `zhin start` launches the gateway, `stop / status / logs / install` call it over `.zhin/gateway.sock` |
| `@zhin.js/gateway` | `packages/host/gateway` | Gateway process: the only HTTP port, authentication, `console_*` tables, setup and onboarding, terminal, instance supervision, dependency transactions, logs |
| `zhin.js` | `packages/im/zhin` (instance composition root `src/instance/`) | Instance process: launched by the gateway as a child; IM Runtime, plugins, adapters, Agent, most Console APIs |

The two processes talk over a Node IPC control channel whose protocol (route table, chunked requests / responses, WebSocket frames, `restart-request`, `shutdown`, `catalog`, `audit`) lives in `packages/host/http/src/bridge/` (`@zhin.js/http/bridge`) and is shared by both. Change both sides together and bump the protocol version; gateway and instance releases must ship together. Process model and ownership: [Layered architecture](../concepts/architecture.md#gateway-and-instance).

| To change | Look in |
| --- | --- |
| Sign-in, users, roles, API tokens, audit | `packages/host/gateway/src/iam/` |
| Gateway HTTP server, forwarding and `gateway.*` RPC | `packages/host/gateway/src/http/` |
| Instance supervision, log collection | `packages/host/gateway/src/supervisor/` |
| Local control socket | `packages/host/gateway/src/local/` |
| Dependency transactions | `packages/host/gateway/src/packages/`, `plugin-management/` |
| Setup and onboarding | `packages/host/gateway/src/onboarding/`, `iam/` (setup service) |
| Terminal | `packages/host/gateway/src/terminal/` |
| The gateway's own database connection | `packages/host/gateway/src/database/` |
| Permission maps | `packages/console/console/src/permissions.ts` |
| Instance-side Console RPC and routes | `packages/im/zhin/src/instance/console/` |
| CLI commands | `basic/cli/src/commands/` |

## AGENTS.md Overview

Before making code changes, read [`AGENTS.md`](https://github.com/zhinjs/zhin/blob/main/AGENTS.md) in the repo root -- it is the minimal entry point for AI coding agents and contributors. It contains the project overview and version constraints (Node `>=22.19.0`, pnpm 9, changesets release flow), common commands (`pnpm dev` / `pnpm build` / `pnpm test` / `pnpm check:all`, detailed in [Development Workflow](./development.md)), mandatory code conventions (`.js` extension imports, **new plugins use `definePlugin` / convention directories**, legacy `usePlugin`/`getPlugin` residual rules, unified message chain, etc., detailed in [Code Conventions](./conventions.md)), and a task routing table: which packages and docs to read based on the area of change (core -> `packages/im/core`, AI engine -> `packages/im/ai`, orchestration -> `packages/im/agent`, adapters -> `plugins/adapters`...), plus a list of high-value files that change most often (`plugin.ts`, `adapter.ts`, `dispatcher.ts`, etc.).

Some subdirectories also have their own `AGENTS.md` or `CONTEXT.md` (e.g. `packages/im/kernel/CONTEXT.md` describes the terminology and constraints around generation / Root lifecycle). When working in a specific package, prioritize the closest one.
