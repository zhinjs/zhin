---
title: Migration Overview
description: Removed or renamed APIs and configuration with their replacements, and which upgrade steps apply to your version
---

# Migration overview

Start here when code from an old tutorial does not run, or when you upgrade an old project. For the general upgrade steps (rehearse, back up, verify, roll back) see [Compatibility and Migration](../operations/upgrades.md).

Coming from another framework? See [Migrating from Koishi](./from-koishi.md).

## Where are you upgrading from? {#start}

| Your project | What to do |
| --- | --- |
| The main configuration has no `configVersion: 2` (1.1.13 and earlier) | Stop the bot, then follow [Upgrading to configVersion 2](../operations/upgrades.md#configversion-2) |
| `package.json` has no `@zhin.js/gateway` (the old single-process start) | [Upgrading to the Management Gateway](./management-gateway.md) |
| The code uses `usePlugin()` or `zhin.js/node` | Move to `definePlugin()` and convention directories, see the table below |
| It already has `configVersion: 2` and has `@zhin.js/gateway` installed | Rehearse with `npx @zhin.js/cli@latest migrate --dry-run`, then run it without `--dry-run` |

Run `npx zhin doctor` afterwards. It points out leftover configuration and retired packages.

## Removed or renamed APIs and configuration {#removed}

| Old | Use instead | Guide |
| --- | --- | --- |
| `usePlugin()`, `getPlugin()` | `plugin.ts` default-exports `definePlugin()`; commands, middlewares and tools go into convention directories | [definePlugin](../authoring/define-plugin.md), [Convention directories](../authoring/conventions.md) |
| `zhin.js/node`, `bootstrapNode` | `zhin start` | [Upgrading to the Management Gateway](./management-gateway.md) |
| Plugins mounted in the application's `package.json#zhin.plugins`, `plugins` as an array | The `plugins` map in `zhin.config.yml`, with `configVersion: 2` | [Flat plugin configuration](./plugin-instance-declarations.md) |
| `http.tokens` | Console accounts; API tokens in `ZHIN_CONSOLE_TOKEN` for automation | [Upgrading to Console Access Control](./console-access-control.md) |
| `master` / `trusted` configuration, `ai.trigger.masters`, `role(master)` | The chat roles `owner` / `admin` / `trusted` | [Upgrading to Chat Roles](./chat-roles.md) |
| `scene_admin`, `scene_owner` in permissions (the platform's group admins and owner) | `platform:admin`, `platform:owner` | [Permit mapping](./chat-roles.md#permits) |
| `overrides` in a plugin's configuration block | Feature overrides in the database, edited on the Console feature page | [Feature Overrides Move to the Database](./feature-overrides.md) |
| `ai.trigger.ambient.minConfidence`, `mode` (deprecated, migrated automatically) | The interjection judge purpose | [Interjection Judge Merge](./ambient-judge.md) |
| `@zhin.js/*` packages merged into others, such as `@zhin.js/html-renderer` and `@zhin.js/plugin-runtime` | The package that took over | [Merged and Retired Packages](./retired-packages.md) |

## Data that migrates by itself {#data}

- **Console accounts** moved to `.zhin/gateway.db`. The gateway migrates them when it starts, see [Console Accounts Move to .zhin/gateway.db](./gateway-storage.md). Back up the whole `.zhin/` directory.
- **MCP tools** are now authorized by chat role. After upgrading, check who may use each tool, see [MCP Tools Authorized by Chat Role](./mcp-tool-permit.md).
