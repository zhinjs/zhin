---
"@zhin.js/core": patch
"@zhin.js/plugin-runtime": patch
---

**Console 数据库页里 zhin 自己的表改为只读**（#1250 / zhinjs/console#64 `database-system-tables-editable`）：AI 账号凭据与模型用途（`agent_inference_*`）、定时任务、会话与用量（其他 `agent_*`）、聊天身份与角色（`chat_identities`、`chat_principals`、`chat_principal_console_links`、`chat_roles`）、会话事件、协作事件、功能覆盖和记忆表，Console 仍可查看，但新增、编辑、删除记录、删表、改结构和写入 SQL 一律拒绝，提示「zhin system table … read-only」。`db:tables` 的表行新增可选字段 `system: true`，Console 据此隐藏写操作。
