---
title: 已知限制
description: 选型和上线前需要知道的边界：平台成熟度、私有依赖、版本要求、配置生效方式、AI 用量、内存与 Windows 托管
---

# 已知限制

这里列出现在就存在、短期内不会消失的边界，方便你在选型时判断。部署后遇到的反直觉行为见[常见问题与反直觉行为](./gotchas.md)，报错怎么处理见[故障排查中心](../troubleshooting/index.md)。

## 平台支持 {#platforms}

- **有适配器不等于同样成熟。** 只有本地测试用的 Sandbox 是 Stable；QQ 官方、ICQQ、OneBot v11、Discord、Telegram、Slack、KOOK、钉钉、飞书、微信公众号是 Advanced；其余是 Experimental。目前没有真实平台通过[平台稳定认证](../contributing/platform-acceptance.md)。上线前请用自己的账号把收消息、发消息、断线重连各验一遍，档位表见[平台适配器](../adapters/index.md)。
- **各平台能力不同。** 撤回、编辑、表情回应、按钮等只在部分平台可用；平台显示不了的消息会降级成文字。以[统一消息操作能力](../adapters/index.md#统一消息操作能力)为准。
- **ICQQ 和微信 iPad 依赖私有源。** 它们的 SDK 发布在 GitHub Packages，安装时要有读取权限的令牌（[ICQQ](../adapters/icqq.md)、[微信 iPad](../adapters/ipad-wechat.md)）。替别人部署时可用 [`zhin vendor`](../cli/index.md#vendor) 把它们打包进项目，对方不需要令牌。
- **非官方协议有账号风险。** ICQQ、微信 iPad，以及 NapCat 这类协议桥不是平台提供的机器人接口，账号可能被限制或要求重新验证。能用官方接口时优先用官方接口。

## 运行环境 {#runtime}

- **Node.js 必须是 22.19.0 或更高版本**，更低版本无法创建项目，也无法启动。
- **一个项目同一时间只能运行一份。** 账号连接和 `.zhin/` 里的状态不能由多台机器共用，不支持多副本负载均衡。要跑多个 Bot，请建多个项目，各用各的端口。
- **内存**：只有 Sandbox、没有启用 AI 的新项目，网关和实例合计约 180MB；插件、AI 和 HTML 转图片会继续增加。1GB 内存的机器跑一个 Bot 比较稳妥。测量方法和调整办法见[内存占用与测量](./memory.md)。
- **Windows 上建议前台运行或用 NSSM 托管。** `zhin service install` 创建的计划任务在没有用户登录时不会启动，运行中崩溃后也不会被重新拉起，详见 [CLI：service](../cli/index.md#service)。

## 配置生效 {#configuration}

- **保存成功不代表已经生效。** 昵称、功能开关等可以在运行中生效；监听端口、数据库连接、`.env`、依赖版本要重启。重启实例用 `zhin restart`；改了 `http` 监听端口或升级了网关，用 `zhin restart --gateway`。哪些配置能在运行中生效见[配置参考](../configuration/index.md)。
- **默认不监听文件变化。** 只有带 `--watch` 启动才会热重载，脚手架的 `pnpm dev` 已经带上，`pnpm start` 和 `zhin start` 没有。
- **`endpoints` 只在首次启动时导入。** 之后以数据库里的账号为准，原因和处理办法见[改了 yml 里的 `endpoints`，账号没变](./gotchas.md#endpoints-seed)。

## AI {#ai}

- **用量配额默认关闭，也不是费用硬上限。** `ai.agent.usageQuota` 可以限制每个用户和群的 token，计数存在内存里，重启后清零。要严格控制费用，请在模型服务商后台设置消费上限。
- **Claude 订阅和 Antigravity 是实验渠道**，不受官方支持，可能违反供应商条款。正式使用请用 API Key，见[模型服务](../ai/providers.md)。

## 版本与兼容 {#compatibility}

- **日常发布走 patch，不兼容的改动会放进 minor。** 升级前先看[版本兼容与迁移](./upgrades.md)，生产环境请提交锁文件。
- **旧教程和旧插件可能跑不起来。** `usePlugin()`、`zhin.js/node`、`bootstrapNode` 和 `http.tokens` 都已删除，对照表见[迁移指南总览](../migrations/index.md)。
