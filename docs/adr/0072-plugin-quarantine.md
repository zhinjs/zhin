---
sidebar: false
---

# ADR 0072：启动失败的插件只停它自己

状态：已实施（2026-12-25）

关联：[ADR 0054](./0054-management-gateway.md)（网关监管实例）、[ADR 0061](./0061-inbound-message-outcomes.md)（消灭静默失败）。

## 1. 背景

此前任何一个插件的模块加载、`setup`、配置校验或约定目录能力加载抛错，整个 generation 就提交不了：实例退出，网关反复重启直到 `crashed`。一个聊天小游戏的拼写错误会让所有账号一起下线。

全部容忍同样不对：内容审核插件没起来，机器人照常放行消息，比停机更糟。

## 2. 决策

1. **默认隔离。** 错误能直接归到某个顶层插件实例时，去掉它（连同其子插件）重新准备这一代，直到成功；机器人在没有它的情况下运行。「隔离」指本次运行不装配它，与 `zhin.runtime: "isolated"`（独立进程运行）无关；配置文件不改，`disable_plugins` 不动。
2. **守卫类插件必须在场。** 插件清单声明 `zhin.required: true`，或部署者在主配置写 `required_plugins: [实例名]`，该实例失败时整个启动失败。`@zhin.js/plugin-content-moderation` 已声明。
3. **说不准就失败。** 错误归不到某个插件、归到 Root、包清单读不出来、`required_plugins` 格式不对时，保持原来的整体失败。
4. **不静默。** 日志写插件、包、原因、堆栈和 `zhin disable` 提示；`zhin status`、Console 插件详情与待处理事项、健康接口（`degraded`，`plugin_quarantined`）、`crash` 告警都会报告。
5. **何时重试。** 该插件的包引用或配置块变化、它包内的源码变化（开发模式）、实例重启时重试。与它无关的热重载不会反复执行它的 `setup`。
6. **已在运行的插件，热重载仍是全有或全无。** 改坏正在运行的插件时，候选代被拒绝，旧版本继续服务，不会因此被隔离。
7. **包事务照旧回滚。** 安装、更新、启用后如果出现新的被隔离插件，或操作的正是被隔离的那个，按启动失败处理并回滚；事务之前就坏着的插件不影响别的操作。

## 3. 只在有人看着时放宽

实例仅在网关声明支持（`ZHIN_PLUGIN_QUARANTINE=1`）时放宽；旧版网关、`--standalone`、`--once` 仍然严格启动，因为那里没有人接收报告，或者「能否启动」本身就是要的答案。

旧配置的一次性迁移（聊天身份、功能覆盖）尚未完成的那次启动也严格：迁移要靠完整的插件树判断哪些字段属于谁，缺一个插件就会漏迁。

## 4. 落点

| 位置 | 职责 |
| --- | --- |
| `packages/im/runtime/src/plugin-quarantine.ts` | 隔离名单、是否允许隔离、何时重试 |
| `packages/im/runtime/src/root-runtime.ts` | 启动时去掉失败插件重试；重载时按需重试 |
| `packages/im/zhin/src/instance/plugin-quarantine-reporter.ts` | 何时启用；写日志、报告网关 |
| `packages/host/http/src/bridge/protocol.ts` | IPC 消息 `quarantine` |
| `packages/host/gateway/src/supervisor/`、`packages/service.ts` | 状态、健康、告警、事务回滚 |

## 5. 已知边界

- `setup` 一直不返回、调用 `process.exit`、耗尽内存，不会被隔离；仍由网关的就绪超时和崩溃策略处理。
- 切换阶段（`handoff` 激活）和跨插件的能力冲突目前不归因，仍整体失败。
- 声明了但没有安装的包仍整体失败，并提示安装。
- 重试时其他插件的 `setup` 会再执行一次（上一次的清理函数先执行），所以 `setup` 里的副作用必须可清理。
- 第三方守卫插件如果没有声明 `required`，升级后会从「整体失败」变成「放行」。部署者应把它们写进 `required_plugins`。
- `zhin enable` 对未停用的插件不做任何事；修好被隔离的插件后用 `zhin restart`。

## 6. 否决的方案

- **自动写入 `disable_plugins`**：改了用户的配置，修好后还要记得手动启用。
- **默认严格、逐个声明可选**：绝大多数插件不是守卫，等于没有解决问题。
- **每个插件独立进程**：成本和 API 变化都大，且已有 `isolated` 供需要者选用。
