---
"@zhin.js/plugin-content-hub": patch
---

新增内容中枢插件 `@zhin.js/plugin-content-hub`：PostDeck 通过 WebSocket（`?access_token=` 握手鉴权）连到 zhin，上报发布事件；自影和未开 WebSocket 的 PostDeck 用 Bearer Webhook 发事件。事件按 id 去重、持久保存，并按紧急 / 普通 / 安静级别推送到订阅的会话。指令：`内容 状态`、`内容 事件`、`内容 订阅`、`内容 取消订阅`、`内容 刷新`。
