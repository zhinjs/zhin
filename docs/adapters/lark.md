---
title: "@zhin.js/adapter-lark"
package: "@zhin.js/adapter-lark"
tier: Advanced
---

::: info 文档同步
本页由 [`plugins/adapters/lark/README.md`](https://github.com/zhinjs/zhin/tree/main/plugins/adapters/lark/README.md) 自动生成。请修改包内 README 后运行 `pnpm sync:adapter-docs`。
:::

<!-- sync-adapter-docs:sha256=c1ded3d6d29ccebd -->

# @zhin.js/adapter-lark

Zhin.js 飞书 / Lark 适配器（Plugin Runtime），通过 Runtime Host HTTP Webhook 收发消息。

## 功能

- Webhook 事件接收（`httpHostToken` POST + verificationToken / encryptKey 校验，至少配一个）；配置 `encryptKey` 后自动解密 `{"encrypt": ...}` 事件体（AES-256-CBC）
- URL 验证挑战（`url_verification`）
- Tenant Access Token 自动刷新
- 支持飞书与 Lark 国际版 API 基址
- canonical `markdown` 段编码为 `interactive` JSON 2.0 卡片中的 `markdown`
- 约定式 `defineAdapter` / `definePlugin`（无需 `usePlugin`）

## 渐进式回复

`streaming` 默认 `true`，可在插件或单个 endpoint 配置中设为 `false`，恢复普通完整发送。正文和 Markdown 使用 CardKit JSON 2.0 流式卡片：先创建实体并发送卡片引用，随后以累计正文更新同一组件，结束时关闭 `streaming_mode`。内容更新与收尾共用严格递增的 `sequence`。

需要应用具有 CardKit 创建与更新卡片及当前会话发送权限。引用目标和 @ 前缀保持不变；资源创建成功不等于聊天消息已经送达，消息发送或更新结果未知时不重新创建或发布。媒体和按钮继续经统一发送链按原始顺序处理。

`streamingIntervalMs` 默认 `1000` 毫秒，用于后续回复更新间隔；首段立即发送，中间更新由统一回复控制器合并。

平台明确拒绝已有卡片的更新并报告流式超时或容量超限时，纯文字回复保留已确认正文，再用新卡片继续未发送部分。首条内容自身超限时明确报错，不重复创建或截断原文。卡片流式模式在开启 10 分钟后自动关闭，详见[流式更新卡片](https://open.feishu.cn/document/cardkit-v1/streaming-updates-openapi-overview)。

纯文字可以在已确认的容量或时限边界续条。Markdown 保留单容器内的流式发送；已确认的 Markdown 卡片需要续容器时，无法恢复其渲染状态，会停止并保留已确认部分，不降级为纯文本。关闭流式模式失败时，正文的确认记录会保留，关闭结果仍明确记录为失败或未知。

## 安装

```bash
pnpm add @zhin.js/adapter-lark
```

## Plugin Runtime

`LarkEndpoint` 继承真实飞书 SDK `Client`；长连接组合 SDK `WSClient`。SDK 原生 API 与事件接口不被框架覆盖，框架生命周期与事件入口放在 `endpointSpec`。所属 `Adapter` 是账号期望状态与运行实例的唯一管理者，目录按实际内部身份路由。

- `@zhin.js/adapter` — 约定式 `adapters/lark/index.ts`（`defineAdapter`）
- `@zhin.js/core` — `endpointSpec.events` 入站、`outboundMessageToken` 出站
- `@zhin.js/http` — `httpHostToken` 注册 Webhook 路由（**非** legacy host-router/Koa）
- `zhin.js` — `plugin.ts`（`definePlugin`）
- 配置经插件 `schema.json` 落到顶层 `<instanceKey>`

入站：`endpoint[endpointSpec].events.emit('message.receive', { conversation, message: { conversation, id }, content: text, sender, metadata })`

出站：`send({ conversation, payload })` → `im/v1/messages`

入站 `mentioned`：按 bot 自身比对。消息的 `mentions[]` 里有个人 @（非 `@_all`）时，适配器用 `bot/v3/info` 拿到的 bot open_id 与 `mentions[].id.open_id` 比对，只有 @ 本机器人才记为 `mentioned: true`，群里 @ 别人不再算提及。open_id 查询结果会缓存，单次查询 5 秒超时，失败时记一条 `lark_bot_open_id_lookup_failed` 警告（只含 HTTP 状态 / 平台错误码），60 秒内不再重试；暂时拿不到 open_id 时退回旧规则（任一非 `@_all` 的 @ 都记为提及）。

## 前置条件

1. 在 [飞书开放平台](https://open.feishu.cn/)（或 Lark）创建企业自建应用
2. 获取 **App ID**、**App Secret**
3. 启用机器人能力并配置事件订阅 URL：`https://your-domain/lark/webhook`
4. Runtime Host（`http`）须已 listen，Webhook 才可达

必填字段（`endpoints[i]`）：`id`、`appId`、`appSecret`。

## 最小配置

```yaml
configVersion: 2
# zhin.config.yml（Plugin Runtime）
plugins:
  lark: "@zhin.js/adapter-lark"
lark:
  webhookPath: /lark/webhook # 可选，默认 /lark/webhook
  isFeishu: true # 可选，默认 true
  # apiBaseUrl: https://open.feishu.cn/open-apis
  endpoints:
    - id: my-lark-bot
      appId: ${LARK_APP_ID}
      appSecret: ${LARK_APP_SECRET}
      # encryptKey: ${LARK_ENCRYPT_KEY}          # Webhook 模式与 verificationToken 至少配一个
      # verificationToken: ${LARK_VERIFY_TOKEN}  # 都不配时拒绝所有远端回调
```

主配置 `plugins` 映射需引用 `@zhin.js/adapter-lark`（`instanceKey: lark`）。

## 环境变量

| 变量 | 说明 |
|------|------|
| `LARK_APP_ID` | 示例中由 YAML `${LARK_APP_ID}` 引用的 App ID；变量名可自行定义 |
| `LARK_APP_SECRET` | 示例中由 YAML `${LARK_APP_SECRET}` 引用的 App Secret；变量名可自行定义 |

## 消息类型映射

| 飞书类型 | 入站 content（文本摘要） | 出站 wire |
|----------|--------------------------|-----------|
| text | 原文 | text |
| markdown | 原文 | interactive（JSON 2.0 `markdown`） |
| image | `[image]` | image（需 `file_key`） |
| file | `[file: name]` | file |
| audio / video / sticker | `[audio]` / `[video]` / `[sticker]` | — |
| card | — | interactive |

## Agent 工具

`agents/lark/skills/lark/tools/`（3 个）与 `agents/lark/skills/lark-group-admin/tools/`（5 个）提供 get_user、群聊、管理员、上传文件等 Tool。工具声明 `adapter: 'lark'` 后，通过惰性的 `context.$client` 自动取得当前操作的 `LarkClient`；无需把 Endpoint id 暴露给模型。

## 平台权限（platform permit）

`plugin.ts` 在 generation setup 注册 `src/platform-permit.ts` checker，并在 dispose 注销；CapabilityIngress 与 ToolSystem 统一经 Core `canAccessTool()` 消费工具权限。

## 测试

```bash
pnpm --filter @zhin.js/adapter-lark build
pnpm --filter @zhin.js/adapter-lark test
```

## Console 页面

在所属插件的 Console 页面管理账号：查看配置与运行状态，添加、编辑、启动、停止、替换或删除账号。首次修改启动账号前，管理员需确认迁移清单；保留原身份与历史。此后保存到 Host 运行时存储，不改启动配置或 `.env`，无需重启进程。

新增仅保存，需手动启动；运行账号的普通配置更新只重连该账号。身份变化走明确替换，新账号不会继承旧 Session 或登录状态。账号凭据变化先按平台实际只读接口核验；平台无法核验时需明确替换。只换 appSecret 时只用新密钥读取一次机器人信息（`bot/v3/info`）核验，不用旧密钥请求飞书，所以旧密钥已重置或吊销时也能完成。账号身份为 `appId` 加平台区域（API origin）：飞书（open.feishu.cn）与 Lark Suite（open.larksuite.com）是两个独立平台，`apiBaseUrl` 换到另一个 origin 会被当作换账号。空白或遮蔽的密码不会覆盖既有密码。

读取需要 `lark:read`（`read` 级别，内置角色 `viewer` 及以上都有），写入需要 `lark:write`（`operate` 级别，`operator` 及以上都有，绑定到本适配器的角色也算）；首次迁移还需管理员身份，见[插件权限的级别](https://zhin.js.org/console/#插件权限的级别)。无持久化存储时管理操作不可用，提交结果未知时先刷新核实，不重复提交。

## 故障排查

| 现象 | 排查 |
| --- | --- |
| URL 验证失败 | 检查公网 HTTPS、`webhookPath`、verification token 与 encrypt key |
| Tenant Token 获取失败 | 检查 `appId`、`appSecret` 与应用版本是否已发布 |
| 群里 @机器人不触发 AI | 确认应用已开启机器人能力并有读取机器人信息的权限（`bot/v3/info` 失败时按旧规则判定）；仍不触发时使用显式 AI 前缀 |
| 能收不能发 | 检查机器人消息权限、可见范围与应用是否已加入群聊 |


## 表情回复

Console 聊天窗口和工具可以给消息加表情回复，也会显示别人加的回复。需要在开发者后台订阅 `im.message.reaction.created_v1`（消息被 reaction）和 `im.message.reaction.deleted_v1`（消息被取消 reaction），并开通 `im:message.reactions:read`（读）与 `im:message.reactions:write_only`（写）权限。飞书的 `emoji_type` 与常见表情互转（`THUMBSUP` ↔ 👍），对不上的平台表情原样显示为 emoji_type。反应事件不带会话，适配器先按见过或发过的消息找会话，找不到时调用获取消息接口查。
## 飞书长连接接收

`endpoints[].mode` 支持 `webhook`（兼容默认）和 `websocket`。长连接适用于企业自建飞书应用；开发者后台「事件与回调」选择「使用长连接接收事件」，订阅 `im.message.receive_v1`，启用机器人并发布到测试范围。

```yaml
mode: websocket
endpoints:
  - id: feishu-bot
    appId: ${LARK_APP_ID}
    appSecret: ${LARK_APP_SECRET}
```

长连接不注册 HTTP 路由，也不需要公网域名、`verificationToken` 或 `encryptKey`。出站仍走 OpenAPI。SDK 处理协议 ACK 和心跳；共享 `createEndpointLifecycle` 负责停止与重连，SDK 内建重连关闭。连接启动只在 SDK `onReady` 握手完成后成功，30 秒未完成则失败；运行中每秒读取 SDK 连接状态，心跳发出后 30 秒没有任何回包也按断线重连。每个 endpoint 对消息 ID 做 5 分钟去重（最多 10,000 项）；这是进程内平台重推防护，跨重启业务去重由应用自己的持久化记录负责。

启动到 generation 开放之间最多缓存 100 条消息，停止清空；超过上限会明确告警。事件处理不等待下游回复，保证 SDK ACK 不被回复链路阻塞。同应用多客户端是集群分发，不能用于验证两个 Bot 的账号隔离，应使用不同应用。

官方说明：[Node SDK 长连接](https://github.com/larksuite/node-sdk#long-connection)。长连接实现及发布 SDK 合同有本地回归；实机接收、断线恢复与平台权限仍需实际应用验收。

出站 canonical `reply` 段使用飞书原消息 `message_id` 调用正式回复接口，引用标记不作为正文发送。图片需授予 `im:resource:upload`（或平台兼容的 `im:resource`）并完成发布。上传被拒绝或缺失真实 `image_key` 时整次发送失败，不发送文字替代品以冒充图片成功；诊断仅输出数值 status/code。撤回仍走 DELETE message API，平台权限或业务拒绝会向调用方透传。

文本与图片混排、多图片使用原生 `post`，保留文本和图片的原始顺序；单图片仍使用原生图片消息。回复元数据可与 post 组合。

### 原生 Markdown、分享与按钮

Canonical `markdown` 使用飞书 `interactive` JSON 2.0 消息中的 `markdown` 组件；普通文字保留为 `plain_text`，图片上传后可放入同一张卡片。`share` 映射为标题、描述和打开 URL 的原生卡片按钮，不声称提供平台网页预览抓取。Canonical `keyboard` 按行映射为原生 action/button，回传 `value.zhin_payload`；禁用按钮映射为 `disabled: true`。Markdown 与按钮或分享混发时使用 JSON 1.0 卡片，Markdown 以 `lark_md` 呈现，标题行显示为加粗。

应用后台须启用 **card.action.trigger** 卡片回调，与消息接收使用同样的长连接或 HTTP 回调入口。适配器立即返回 ACK，不等待业务回复。回调映射真实 operator.open_id、context.open_chat_id 和 sourceMessageId，且只关联当前端点近 5 分钟内成功发送的卡片，保留原会话/线程信息。重启后未关联的旧卡片点击会丢弃；重复回调去重。仅本地 SDK/HTTP 合同与回归已验证，实机点击和权限配置仍需验收。

参考：[飞书卡片回调结构](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-callback-communication)、[按钮组件](https://open.feishu.cn/document/common-capabilities/message-card/add-card-interaction/interactive-components/button)。

Markdown 单独卡片使用 JSON 2.0，以支持行内代码；v1 `lark_md` 的反引号实机显示为字面量，不能作为完整 Markdown 通过证据。当前 Markdown 与 share/keyboard 混排明确 unsupported，避免退回 v1 丢失代码样式。JSON2 行内代码仍须新的客户端实机验收，不因本地结构回归算通过。
# 长连接 TCP 故障验收

可选 `streamProxy: { port: 18443, serverName: "实际网关域名" }` 仅将 WSS TCP 路由到 `127.0.0.1`；已安装 SDK 的 WSClient `agent` 只传给 WebSocket，discovery/OpenAPI 不使用它。HTTP Host、私有 URL/query、TLS SNI 和证书链/域名校验仍为真实平台，不关闭验证；域名变化明确拒绝且只输出安全 hostname，不回退直连。Agent 随连接关闭销毁，重连仍由统一 Endpoint lifecycle 管理。

验收 example 支持进程覆盖 `LARK_STREAM_PROXY_PORT` / `LARK_STREAM_PROXY_SERVER_NAME`，需同时填写，留空正常直连。先用占位域名获取拒绝日志中的实际 gateway hostname，再启动 `scripts/platform-acceptance/tcp-fault-proxy.mjs --upstream-host 实际网关域名 --upstream-port 443 --port 18443 --control-port 18444` 并将 serverName 同步为此域名。保留已有 `.env`，只在启动命令临时覆盖变量。

确认正常入站后 POST 代理 `/cut`，观察 WSS 关闭及 transportState 进入重连；POST `/recover` 后等待重新 open，再发送唯一新 probe并确认入站/可见回包。切断的仅 WSS，OpenAPI出站仍直连，不足以证明所有网络恢复、发送重试或离线消息无损。网关变化应停止并更新固定上游；完成后停止代理、移除临时覆盖。实机结果单独记录，本地 SDK/TLS 回归不当作平台通过。

### 出站 HTTP 故障边界

本地真实 HTTP 服务回归覆盖服务器收到请求后断连接、500、408、429、403 与成功 HTTP 中明确平台拒绝；每个样本只有一个消息 POST。408/5xx/丢失结果保持 unknown，平台拒绝为 rejected；不自动重发。现有 Stream 代理只用于 WSS，不能证明 API 故障。`apiBaseUrl` 能用于本地无凭据 HTTP fixture，但把真实 HTTPS 换成本地 HTTP 会改变 TLS 身份，不应这样做实机验收；保留真实身份的 API 专用 TLS 路由入口仍需独立实现。

### 飞书出站 API 受控故障代理（默认关闭）

可选 `webApiProxy: { port: 18094 }` 仅改变出站 API 的 TCP 连接地址为 `127.0.0.1`。API URL、HTTP Host 和 TLS SNI 仍为 `open.feishu.cn`，始终验证证书链与该域名；不支持配置 hostname、CA 或关闭 TLS 校验。仅允许官方 `https://open.feishu.cn/open-apis`，不改变 `apiBaseUrl`，不兼容 Larksuite origin。与长连接 `streamProxy` 独立。依赖 Undici Dispatcher，只支持 Node.js；在 Bun 上配置后 Endpoint 会报错并拒绝启动，不会改走直连。Endpoint 停止会销毁自身 dispatcher/连接，重启可建立新连接；没有自动发送重试。

隔离验收启动方式（不改 `.env`）：

```sh
node scripts/platform-acceptance/tcp-fault-proxy.mjs --upstream-host open.feishu.cn --upstream-port 443 --port 18094 --control-port 18095
LARK_WEB_API_PROXY_PORT=18094 pnpm --filter platform-acceptance-bot start:lark
```

控制端使用工具指南的 cut/recover。恢复后发送新 probe；断线发生在 POST 接收后时结果保持 unknown，不自动重投旧样本。此入口适用于专用测试实例，不能用本地 TLS fixture 冒充真实飞书恢复。默认未配置时仍使用原有 global fetch 直连。代理使用同一依赖版本的 [undici fetch](https://github.com/nodejs/undici/blob/v6.28.0/docs/docs/api/Fetch.md) 与 dispatcher，避免 Node 内置版本的 handler 合同差异；采用 [undici 6.x Agent connect 合同](https://github.com/nodejs/undici/blob/v6.28.0/docs/docs/api/Agent.md)。

## 成员身份

群消息按 `chat.get`（群主 `owner_id`、群管理员列表，按群缓存）归一为 `sender.platform.standing`（`owner` / `admin` / `member`）；私聊不上报。飞书群没有原生角色与权限位。能力画像：`group.scene.platformStanding = { standing: true }`。详见 [ADR 0056 §1](https://github.com/zhinjs/zhin/blob/main/docs/adr/0056-chat-roles.md)。
