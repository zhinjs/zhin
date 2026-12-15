---
"@zhin.js/adapter-qq": patch
"@zhin.js/adapter-github": patch
"@zhin.js/adapter-kook": patch
"@zhin.js/adapter-line": patch
"@zhin.js/adapter-email": patch
"@zhin.js/adapter-wechat-mp": patch
"@zhin.js/adapter-douyin-live": patch
"@zhin.js/adapter-icqq": patch
"@zhin.js/adapter-satori": patch
"@zhin.js/adapter-milky": patch
---

Allow blank secret fields during adapter `endpoint-replace` so saved credentials are preserved, fix `douyin-live` `endpoint-start` after `endpoint-add`, auto-start newly added `icqq`/`satori`/`milky` endpoints, and auto-restart running endpoints after `endpoint-replace` across these adapters.
