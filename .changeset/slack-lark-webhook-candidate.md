---
"@zhin.js/adapter-lark": patch
---

飞书 / Lark Webhook 在路由已经挂上、输入尚未 open 时收到的消息会先排队，generation 准入后连同平台事件只发布一次；回滚或停机则丢弃。启动队列超过 100 条，或请求跨越 open、close、重启时，返回 503，不把没保住的消息当成已接收。关闭之后才到的消息不再留到下次 open。加密、签名和 verification token 的拒绝行为不变。
