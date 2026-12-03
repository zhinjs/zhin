---
"@zhin.js/adapter-lark": patch
---

飞书 / Lark Webhook 在路由已经挂上、输入尚未 open 时收到的消息会先排队，generation 准入后只发布一次；回滚或停机则丢弃。关闭之后才到的消息不再留到下次 open。加密、签名和 verification token 的拒绝行为不变。
