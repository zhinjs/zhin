---
"@zhin.js/console-protocol": patch
"@zhin.js/host-http": patch
"@zhin.js/core": patch
"zhin.js": patch
"@zhin.js/adapter-icqq": patch
---

Console chat can recall (撤回) a message and add an emoji reaction (回应): new `endpoint.recall_message` and `endpoint.react_message` RPCs (permission `endpoint.operate`) reach the account's existing recall / reaction control through `EndpointRuntime.recallAt` / `reactAt`. The platform decides who may recall and until when; an account without the operation answers 「当前账号不支持…」.

Endpoint summaries' `kinds` also say per conversation kind whether recall (`recall.timeLimitSeconds`, the window for a plain member's own messages) and reactions (`reaction.emojis`, the platform's vocabulary with labels) are offered, so the Console can show 撤回 / 回应 only where they work.

icqq: guild channels also turn off `messaging.recall`, so no surface offers recall there.
