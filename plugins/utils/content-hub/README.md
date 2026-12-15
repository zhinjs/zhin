# 内容中枢

把 [PostDeck](https://github.com/lc-cn/postdeck)（多平台发布的浏览器扩展）和自影 AutoReel（内容工厂）接进 zhin：在聊天里收发布与出片通知，查看状态，让 PostDeck 马上读一遍信箱。后续版本会加上日程查看、跳过、改时间、立即发、重发、下生产单和 AI 改稿。

```
zhin 内容中枢 ──生产单──▶ 自影 ──内容包──▶ 信箱仓库 ◀──读── PostDeck
      ▲                                                     │
      └────────── 事件 ◀── WebSocket（PostDeck 主动连 zhin） ──▶ 指令
```

## 安装

```bash
pnpm add @zhin.js/command
zhin install @zhin.js/plugin-content-hub
```

需要持久数据库（保存事件和通知订阅）、支持精确 DeliveryTarget 的 Outbound Host，以及 zhin 的 HTTP Host。

```yaml
configVersion: 2
plugins:
  content-hub: "@zhin.js/plugin-content-hub"
content-hub:
  postdeckToken: ${CONTENT_HUB_TOKEN}
  # postdeckPath: /content-hub/postdeck
  # eventsPath: /content-hub/events
  eventsToken: ${CONTENT_HUB_EVENTS_TOKEN}     # 给自影用，建议和 postdeckToken 不同；不填沿用 postdeckToken
```

## 连接 PostDeck

在 PostDeck 设置页填 zhin 的地址：

```
wss://你的域名/content-hub/postdeck?access_token=<CONTENT_HUB_TOKEN>
```

- 令牌在握手时校验（浏览器的 WebSocket 设不了请求头，所以放在查询串）。前面有反向代理时，请关掉这个地址查询串的访问日志，或者把 `access_token` 打码。
- 没配令牌时只接受本机回环连接，不会对外开放。
- 同一时间只认一个 PostDeck 连接，新连接会顶掉旧的。
- 协议见 PostDeck 仓库的 `docs/ZHIN-PROTOCOL.md`：PostDeck 每 20 秒 ping，60 秒没动静算断线；事件处理完才回 ack，PostDeck 重连后补发没 ack 的事件，这边按事件 id 去重。

## 事件 Webhook

没开 WebSocket 的 PostDeck 和自影出片通知走 HTTP：

```
POST /content-hub/events
Authorization: Bearer <令牌>

{ "id": "evt-…", "kind": "factory.produced", "level": "quiet", "time": 1797310812000,
  "title": "…", "source": { "tag": "clip-2026-12-16-chengyu", "order": "ord-…" } }
```

请求体可以是裸事件，也可以是 `{ "v": 1, "type": "event", "event": { … } }`，最大 64 KiB（WebSocket 单条消息同样）。读不懂的事件也返回 2xx（`rejected: true`），发送方不会一直重试。令牌只认 `Authorization: Bearer`，不认查询串。返回 2xx 即算收到；重复的事件返回 `duplicate: true`，不会再通知一次。

自影这边：在 `autoreel.config.json` 的通知里用 `zhin` 预设，地址填 `https://你的域名/content-hub/events`，令牌放环境变量 `ZHIN_HUB_TOKEN`（值等于这里的 `eventsToken`）。

## 指令

| 你说 | 指令 | 权限 |
|---|---|---|
| `内容 状态` | `hub status` | owner |
| `内容 事件` | `hub events` | owner |
| `内容 订阅 [级别]` | `hub subscribe [levels]` | owner |
| `内容 取消订阅` | `hub unsubscribe` | owner |
| `内容 刷新` | `hub refresh` | owner |

级别：`紧急`（验证码、登录失效、结果不明）、`普通`（失败、错过、填好待发）、`安静`（已发布、新内容），也可以写 `全部`。默认紧急和普通。在要收通知的会话里发一次 `内容 订阅` 即可，私聊和群都行。

事件里的标题、原因等文字来自 PostDeck 和自影，一律按原文发送，不做模板展开，并去掉控制字符和双向文本控制符。每条事件单独保存 30 天用于去重，`内容 事件` 列最近 200 条里的前 10 条。

## 开发

```bash
pnpm vitest run plugins/utils/content-hub
```
