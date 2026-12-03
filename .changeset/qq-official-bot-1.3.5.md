---
"@zhin.js/adapter-qq": patch
---

本仓库 lockfile 里 QQ 官方适配器的 `qq-official-bot` 从 1.3.3 升到 1.3.5（依赖范围仍是 `^1.3.3`，已有 lockfile 的项目可能继续用 1.3.3，适配器对两者都适用）。1.3.4 起同一条 v2 消息不能再混用富媒体和 markdown，SDK 会直接拒绝；适配器本来就会拆成两条再发。图文卡片、@全体成员、收发、notice 和群事件 subtype 沿用现有适配器实现，不另写一套。
