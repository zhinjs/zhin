---
"@zhin.js/console-protocol": patch
"@zhin.js/host-http": patch
"@zhin.js/core": patch
"zhin.js": patch
---

Console chat can recall (撤回) a message and add an emoji reaction (回应): new `endpoint.recall_message` and `endpoint.react_message` RPCs (permission `endpoint.operate`) reach the account's existing recall / reaction control through `EndpointRuntime.recallAt` / `reactAt`. The platform decides who may recall and until when; an account without the operation answers 「当前账号不支持…」.
