---
"@zhin.js/adapter-weixin-ilink": patch
"@zhin.js/adapter-wecom": patch
"@zhin.js/adapter-discord": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-dingtalk": patch
"@zhin.js/adapter-onebot11": patch
---

Fix 9 IM adapter protocol bugs:

- `weixin-ilink`: read canonical `markdown` `data.content`, reset `#disconnecting` and `#pollPromise` across reconnect cycles, and clean up materialized outbound temp files in a `finally` block.
- `wecom`: match XML CDATA non-greedily so brackets/JSON/Markdown links parse intact, and use Unix seconds for `CreateTime` fallback.
- `discord`, `telegram`, `lark`, `dingtalk`, `wecom`: support canonical outbound `mention` segments (`data.target ?? data.id`), including Lark cards/markdown and DingTalk `at.atUserIds`.
- `telegram`: protect generated `<a>` tags in `markdownToTelegramHtml` before running emphasis regexes so URLs with `_`, `*`, or `~` are not corrupted.
- `discord`: map `reply` to `message_reference` and upload `files` via `multipart/form-data` (fetching URLs via `fetchOutboundMedia`) in `DiscordRestClient.createMessage`.
- `onebot11`: detect `[CQ:at,qq=<selfId>]` mentions in CQ string mode in `isOneBot11BotMentioned` (excluding `qq=all`).
