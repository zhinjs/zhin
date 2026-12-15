---
"@zhin.js/adapter-discord": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-wecom": patch
"@zhin.js/adapter-dingtalk": patch
"@zhin.js/adapter-lark": patch
---

Migrate Discord, Telegram, WeCom, DingTalk, and Lark console workbenches to the unified soft-card `AdapterWorkbenchShell` + `AdapterAccountCard` + `AdapterEmptyGuide`, allow blank secret reuse on `endpoint-replace`, and auto-start previously running accounts after replace and migration confirmation.
