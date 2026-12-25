---
"zhin.js": patch
"@zhin.js/command": patch
"@zhin.js/core": patch
"@zhin.js/console": patch
---

新增「拉黑某人」：主人或管理员在聊天里发 `拉黑 @某人`（`block`），机器人就不再处理对方的消息，命令、插件和 AI 都不触发；`取消拉黑`（`unblock`）恢复。可按会话、账号、适配器或全局拉黑，项目自己已有同名指令时以项目的为准，本功能可用 `chat-block` / `chat-unblock` 调用。Console 可通过 `chat-blocks.list|add|remove` 管理。
