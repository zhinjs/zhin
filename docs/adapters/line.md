---
title: "@zhin.js/adapter-line"
package: "@zhin.js/adapter-line"
tier: Experimental
---

::: info 文档同步
本页由 [`plugins/adapters/line/README.md`](https://github.com/zhinjs/zhin/tree/main/plugins/adapters/line/README.md) 自动生成。请修改包内 README 后运行 `pnpm sync:adapter-docs`。
:::

<!-- sync-adapter-docs:sha256=f8a5b911f4287e94 -->

# @zhin.js/adapter-line

Zhin.js LINE Messaging API 适配器（Plugin Runtime），通过 Runtime Host HTTP Webhook 收发消息。

## 功能

- Webhook 事件接收（`httpHostToken` POST + HMAC-SHA256 签名验证）
- 解析 text / image / video / audio / file / location / sticker
- 支持私聊、群组、多人聊天（room）
- Reply API（有 replyToken 时）/ Push API 发送
- 约定式 `defineAdapter` / `definePlugin`（无需 `usePlugin`）

## 安装

```bash
pnpm add @zhin.js/adapter-line
```

## Plugin Runtime

`LineEndpoint` 的 Client 实际拥有 Messaging API HTTP 与签名 Webhook；未安装 LINE SDK。原始事件保留，框架只经 `endpointSpec` 接入。所属 `Adapter` 是账号期望状态与运行实例的唯一管理者，目录按实际内部身份路由。

- `@zhin.js/adapter` — 约定式 `adapters/line/index.ts`（`defineAdapter`）
- `@zhin.js/core` — `endpointSpec.events` 入站、`outboundMessageToken` 出站
- `@zhin.js/http` — `httpHostToken` 注册 Webhook 路由（**非** legacy host-router/Koa）
- `zhin.js` — `plugin.ts`（`definePlugin`）
- 配置经插件 `schema.json` 落到顶层 `<instanceKey>`

入站：`endpoint[endpointSpec].events.emit('message.receive', { conversation, message: { conversation, id }, content: text, sender, metadata })`

出站：`send({ conversation, payload })` → Reply API（缓存 replyToken）或 Push API

## 前置条件

1. 在 [LINE Developers Console](https://developers.line.biz/) 创建 Messaging API Channel
2. 获取 **Channel Secret** 和 **Channel Access Token**
3. 设置 Webhook URL 为 `https://your-domain/line/webhook`
4. 在 Console 中启用 **Use webhooks** 并关闭 **Auto-reply messages**
5. Runtime Host（`http`）须已 listen，Webhook 才可达

必填字段（`endpoints[i]`）：`id`、`channelSecret`、`channelAccessToken`。

## 最小配置

```yaml
configVersion: 2
# zhin.config.yml（Plugin Runtime）
plugins:
  line: "@zhin.js/adapter-line"
line:
  webhookPath: /line/webhook # 可选，默认 /line/webhook
  apiBaseUrl: https://api.line.me # 可选，调试时可改为 LINE API 沙盒地址
  endpoints:
    - id: my-line-bot
      channelSecret: ${LINE_CHANNEL_SECRET}
      channelAccessToken: ${LINE_CHANNEL_ACCESS_TOKEN}
```

主配置 `plugins` 映射需引用 `@zhin.js/adapter-line`（`instanceKey: line`）。

## 环境变量

| 变量 | 说明 |
|------|------|
| `LINE_CHANNEL_SECRET` | 示例中由 YAML `${LINE_CHANNEL_SECRET}` 引用的 Channel Secret；变量名可自行定义 |
| `LINE_CHANNEL_ACCESS_TOKEN` | 示例中由 YAML `${LINE_CHANNEL_ACCESS_TOKEN}` 引用的 Channel Access Token；变量名可自行定义 |

## Webhook URL 配置

LINE 要求 Webhook URL 以 HTTPS 开头。常见方案：

- **反向代理**：Nginx/Caddy 将 `https://your-domain/line/webhook` 转发到本地 zhin 端口
- **Cloudflare Tunnel**：`cloudflared tunnel --url http://localhost:端口`
- **ngrok**：调试用 `ngrok http 端口`

设置完成后在 LINE Developers Console 点击 **Verify** 验证连通性。

## 消息类型映射

| LINE 类型 | 入站 content（文本摘要） | 出站 wire |
|-----------|--------------------------|-----------|
| text | 原文 | text |
| image | `[image]` | image（需 `url`） |
| video | `[video]` | video（需 `url`） |
| audio | `[audio]` | audio（需 `url`） |
| file | `[file: name]` | — |
| location | address 或坐标 | location |
| sticker | `[sticker: pkg/id]` | sticker |

## AI 工具

| 类别 | 路径 |
|------|------|
| Permit 词汇 | `PERMITS.md` |
| 平台工具（2 个） | `agents/line/skills/line/tools/`（`line_get_profile`）、`agents/line/skills/line-group-directory/tools/`（`line_get_group_members`） |
| 技能说明 | `agents/line/skills/line/SKILL.md`、`agents/line/skills/line-group-directory/SKILL.md` |

## 已知限制

- **不支持消息撤回**：LINE Messaging API 不提供撤回已发送消息的接口
- **图片/视频/音频**：收到的媒体消息仅包含 message_id，需通过 Content API 下载（未实装）
- **单次最多 5 条消息**：LINE 限制单次 Reply/Push 最多 5 条
- **文本长度限制**：单条文本消息最多 5000 字符

## Console 页面

在所属插件的 Console 页面管理账号：查看配置与运行状态，添加、编辑、启动、停止、替换或删除账号。首次修改启动账号前，管理员需确认迁移清单；保留原身份与历史。此后保存到 Host 运行时存储，不改启动配置或 `.env`，无需重启进程。

新增仅保存，需手动启动；运行账号的普通配置更新只重连该账号。身份变化走明确替换，新账号不会继承旧 Session 或登录状态。账号凭据变化先按平台实际只读接口核验；平台无法核验时需明确替换。空白或遮蔽的密码不会覆盖既有密码。

读取需要 `line:read`（`read` 级别，内置角色 `viewer` 及以上都有），写入需要 `line:write`（`operate` 级别，`operator` 及以上都有，绑定到本适配器的角色也算）；首次迁移还需管理员身份，见[插件权限的级别](https://zhin.js.org/console/#插件权限的级别)。无持久化存储时管理操作不可用，提交结果未知时先刷新核实，不重复提交。

## 故障排查

| 问题 | 排查方法 |
|------|---------|
| Webhook Verify 失败 | 检查 HTTPS 证书、域名解析、端口是否可达；确认 `@zhin.js/http` 已 listen |
| 签名验证 403 | 确认 Channel Secret 与 Console 一致 |
| 发送 401 | 确认 Channel Access Token 未过期 |
| 发送 400 | 检查消息格式是否符合 LINE API 规范 |
| 事件未到达 | Console 中 Webhook 是否已启用、是否关闭 Auto-reply |

### Webhook 重放边界

Webhook 在验签、解析通过并把事件交给 Runtime 后立即返回 200，不等待 Agent 回合结束；之后的处理失败只记日志，不影响已返回的 200。交接失败（端点关闭、实例退役）返回 503，由 LINE 重投。

实例内按官方 `webhookEventId` 去重：并发重复请求共享同一次 admission；成功后保留 24 小时，失败释放后可重试。缓存最多 10,000 项，满载时拒绝新 admission，由 HTTP 返回 503；不会驱逐正在处理的事件。重复事件不会重新缓存已消费的 replyToken。未提供事件 ID 的旧事件保持原行为。

缓存随端点停止清空，不提供跨重启或跨实例去重；业务处理可能在失败前已有副作用，因此重试仍需业务幂等。Core 的会话事件存储幂等不等同于命令处理幂等。持久去重需要 Host 提供带租约、完成状态及未知状态处理的 inbox，再按端点身份与事件 ID 认领，不能只写一条数据库记录后宣称 exactly-once。

协议依据：[LINE webhook redelivery](https://developers.line.biz/en/docs/messaging-api/receiving-messages/#webhook-redelivery)。

## 成员身份

LINE 事件不带成员身份，不上报 `sender.platform`，能力画像也不声明 `scene.platformStanding`。详见 [ADR 0056 §1](https://github.com/zhinjs/zhin/blob/main/docs/adr/0056-chat-roles.md)。
