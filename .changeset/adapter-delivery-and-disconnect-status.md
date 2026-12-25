---
'@zhin.js/adapter-bilibili-live': patch
'@zhin.js/adapter-dingtalk': patch
'@zhin.js/adapter-discord': patch
'@zhin.js/adapter-email': patch
'@zhin.js/adapter-github': patch
'@zhin.js/adapter-ipad-wechat': patch
'@zhin.js/adapter-juejin': patch
'@zhin.js/adapter-lark': patch
'@zhin.js/adapter-line': patch
'@zhin.js/adapter-milky': patch
'@zhin.js/adapter-napcat': patch
'@zhin.js/adapter-onebot12': patch
'@zhin.js/adapter-qq': patch
'@zhin.js/adapter-satori': patch
'@zhin.js/adapter-telegram': patch
'@zhin.js/adapter-wechat-mp': patch
'@zhin.js/adapter-wecom': patch
'@zhin.js/adapter-weixin-ilink': patch
---

发送失败和断线状态按实际情况显示：

- 其余走 HTTP 的适配器（钉钉、飞书、LINE、Milky、Satori、OneBot 12、NapCat、企业微信、微信公众号、Telegram、微信 iLink、QQ、邮件、GitHub）连不上平台时（DNS 解析失败、连接被拒绝），发送失败报告为「离线、确定没发出」（`endpoint_disconnected` / `not_sent`），官方插件的掉线补发因此对它们生效。请求可能已经发出的失败仍是「结果不明」，不会补发；同一条流式回复（飞书卡片、Telegram 草稿、QQ 流式消息）已经显示出来后再断网，也不会报成没发出。
- 掘金：审批草稿时连不上平台，不再标记为「可能已经发布」。
- B 站直播：第一条弹幕超时、断线或遇到 5xx 时，以前误报「没发出」，现在报告为「结果不明」。
- Discord：网关断线重连期间显示「重连中」（以前一直显示在线）；Token、Intents 或分片配置错误导致 Discord 关闭连接时显示「已断开」，并在日志写明关闭码和处理办法。
- ipad-wechat：SDK 自己停止后点「重新登录」现在会真正重新登录；在线时重新登录后不再收不到消息。
