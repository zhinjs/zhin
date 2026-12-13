---
"@zhin.js/ai": patch
"@zhin.js/agent": patch
---

修复当前 Claude 模型的请求兼容与压缩状态增长（#1250 `anthropic-legacy-thinking-400`、`capability-catalog-claude-5`、`compaction-state-unbounded`）：

- 原生 Anthropic 编码器对 Opus/Sonnet 4.6 及以后、Claude 5、Fable、Mythos 改发 `thinking: { type: 'adaptive' }` 与 `output_config.effort`，不再发会被拒的 `budget_tokens`；默认开着思考的模型不再强制 `tool_choice`（结构化输出改走提示词），Opus 4.7 及以后不再发 `temperature`。
- 能力目录补上 Claude 5 系列与 Opus/Sonnet 4.6+：1M 上下文、128K 输出、支持思考。
- 压缩状态按 `maxSessions` 淘汰最久未用的会话，不再随会话数无限增长。
