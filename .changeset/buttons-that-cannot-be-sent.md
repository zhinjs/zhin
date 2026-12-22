---
"@zhin.js/adapter": patch
"@zhin.js/core": patch
"@zhin.js/adapter-kook": patch
"@zhin.js/adapter-dingtalk": patch
"@zhin.js/adapter-lark": patch
---

Messages with buttons a platform cannot show are no longer refused as a whole. KOOK sends disabled buttons as buttons without an event and splits rows wider than four. DingTalk without a card template (or without an inbound message yet) sends buttons as numbered text, and with a template writes disabled and extra buttons as text. Lark sends Markdown prompts together with their buttons and disables disabled buttons. Endpoints can narrow native buttons per conversation with `EndpointHooks.interactiveLimits`.
