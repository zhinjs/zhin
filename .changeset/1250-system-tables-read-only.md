---
"@zhin.js/core": patch
"@zhin.js/plugin-runtime": patch
"zhin.js": patch
---

**Console 数据库页里 zhin 自己的表改为只读**（#1250 / zhinjs/console#64 `database-system-tables-editable`）：AI 账号凭据与模型用途（`agent_inference_*`）、定时任务、会话与用量（其他 `agent_*`）、聊天身份与角色（`chat_identities`、`chat_principals`、`chat_principal_console_links`、`chat_roles`）、会话事件、协作事件、功能覆盖和记忆表，Agent 的持久化表（`ai_*`）、系统日志 `SystemLog` 和统一收件箱 `unified_inbox_*`，按表名逐个列出（用户自己的 `agent_notes` 表或 `agent_id` 列不受影响），Console 仍可查看（未在本次运行声明的也照常列出），但新增、编辑、删除记录、删表、改结构和写入 SQL（包括它们的索引和序列）一律拒绝，提示「zhin system table … read-only」。`db:tables` 的表行新增可选字段 `system: true`，Console 据此隐藏写操作。


Console RPC 的 HTTP 错误回复现在带上分派器给出的稳定 `code`（如 `workroom_catalog_unavailable`、`env-write-required`），Console 不再只拿到英文开发者文本。
