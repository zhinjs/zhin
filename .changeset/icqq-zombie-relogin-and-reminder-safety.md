---
"@zhin.js/adapter-icqq": patch
"@zhin.js/core": patch
"zhin.js": patch
"@zhin.js/cli": patch
"@zhin.js/plugin-reminder": patch
---

Fix ICQQ silent zombie `reconnecting` state when waiting on human login intervention or after relogin retries are exhausted, harden framework `EndpointRuntime` and `collectAttention` to surface `endpoint.offline` for `failed`/`expired` interactive login flows, add `zhin endpoint relogin|refresh <adapter> <endpointKey>` CLI commands, and guard `ReminderService.cancel()` against overwriting non-active reminders while showing 8-char short IDs in `numberedReminderList`.
