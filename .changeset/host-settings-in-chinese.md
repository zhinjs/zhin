---
"@zhin.js/agent": patch
"@zhin.js/runtime": patch
---

基础配置（数据库、AI、A2A、语音）里只有英文的 28 处字段说明补上中文，中文 Console 和中文配置参考文档不再显示英文，英文说明保留。同时按实际行为更正过时或不准确的说明：`ai.githubMcp` 已不再生效，`ai.personalPrincipals` 只用于首次导入，媒体识别预处理使用 `perception` 用途选定的模型，`database.ssl.servername` 只在 PostgreSQL 主机填 IP 时生效，重试等待和自动压缩的说明补充了实际规则。
