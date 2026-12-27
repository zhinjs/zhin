---
title: 迁移指南总览
description: 已删除或改名的旧 API 与配置对照表，以及按当前版本选择升级步骤
---

# 迁移指南总览

照着旧教程写的代码跑不起来，或者要升级一个老项目，先在这里找到对应的指南。通用的升级步骤（预演、备份、验证、回滚）见[版本兼容与迁移](../operations/upgrades.md)。

从其他框架过来的，看[从 Koishi 迁移](./from-koishi.md)。

## 先看你从哪里升级 {#start}

| 你的项目 | 做什么 |
| --- | --- |
| 主配置里没有 `configVersion: 2`（1.1.13 及更早） | 先停 Bot，再按[升级到 configVersion 2](../operations/upgrades.md#configversion-2) 操作 |
| `package.json` 里没有 `@zhin.js/gateway`（旧的单进程启动方式） | [升级到管理网关](./management-gateway.md) |
| 代码里有 `usePlugin()` 或 `zhin.js/node` | 按下表改成 `definePlugin()` 和约定目录 |
| 已经是 `configVersion: 2`，也装了 `@zhin.js/gateway` | `npx @zhin.js/cli@latest migrate --dry-run` 预演，再去掉 `--dry-run` 执行 |

升级后运行 `npx zhin doctor`，它会指出残留的旧配置和已停更的包。

## 已删除或改名的 API 与配置 {#removed}

| 旧写法 | 现在用什么 | 指南 |
| --- | --- | --- |
| `usePlugin()`、`getPlugin()` | `plugin.ts` 默认导出 `definePlugin()`；命令、中间件、工具放进约定目录 | [definePlugin](../authoring/define-plugin.md)、[约定目录](../authoring/conventions.md) |
| `zhin.js/node`、`bootstrapNode` | `zhin start` | [升级到管理网关](./management-gateway.md) |
| 应用 `package.json#zhin.plugins` 里挂载的插件、数组形式的 `plugins` | `zhin.config.yml` 里的 `plugins` 映射，加 `configVersion: 2` | [迁移到扁平插件配置](./plugin-instance-declarations.md) |
| `http.tokens` | Console 账号；自动化用 API 令牌 `ZHIN_CONSOLE_TOKEN` | [升级到 Console 访问控制](./console-access-control.md) |
| `master` / `trusted` 配置、`ai.trigger.masters`、`role(master)` | 聊天角色 `owner` / `admin` / `trusted` | [升级到聊天角色](./chat-roles.md) |
| 权限里的 `scene_admin`、`scene_owner`（平台的群管理员、群主） | `platform:admin`、`platform:owner` | [permit 对照](./chat-roles.md#permits) |
| 插件配置块里的 `overrides` | 数据库里的功能覆盖，在 Console「功能」页修改 | [功能覆盖迁入数据库](./feature-overrides.md) |
| `ai.trigger.ambient.minConfidence`、`mode`（已弃用，会自动迁移） | 「插话判断」用途 | [插话判断合并](./ambient-judge.md) |
| 已并入其他包的 `@zhin.js/*` 包，例如 `@zhin.js/html-renderer`、`@zhin.js/plugin-runtime` | 接手它的包 | [已并入或停更的包](./retired-packages.md) |

## 自动迁移的数据 {#data}

- **Console 账号**移到了 `.zhin/gateway.db`，网关启动时自动迁移，见[Console 账号移入 .zhin/gateway.db](./gateway-storage.md)。备份时要包含整个 `.zhin/` 目录。
- **MCP 工具**改为按聊天角色授权，升级后要确认每个工具对谁开放，见[MCP 工具按聊天角色授权](./mcp-tool-permit.md)。
