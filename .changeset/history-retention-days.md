---
"@zhin.js/kernel": patch
"@zhin.js/ai": patch
"@zhin.js/core": patch
"@zhin.js/agent": patch
"@zhin.js/runtime": patch
"@zhin.js/gateway": patch
"zhin.js": patch
---

Add `database.historyRetentionDays`: when set, chat history (message events, inbox messages and reactions, Agent messages and summaries) older than that many days is deleted at startup and hourly. Not set by default, which keeps everything as before.
