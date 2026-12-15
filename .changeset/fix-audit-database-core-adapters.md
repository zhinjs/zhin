---
"@zhin.js/database": patch
"@zhin.js/core": patch
"@zhin.js/adapter-github": patch
"@zhin.js/adapter-onebot11": patch
"@zhin.js/adapter-onebot12": patch
"@zhin.js/adapter-qq": patch
---

Fix SQL $or precedence, pooled transaction commit-failure double-release, filtered count fallback, GitHub EPIPE/UTF-8/token redaction, OneBot fragmented WS frames, and QQ partial-delivery error reporting.
