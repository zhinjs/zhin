---
"@zhin.js/client": patch
"@zhin.js/adapter-icqq": patch
"@zhin.js/adapter-qq": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-discord": patch
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-dingtalk": patch
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-kook": patch
"@zhin.js/adapter-line": patch
"@zhin.js/adapter-email": patch
"@zhin.js/adapter-bilibili-live": patch
"@zhin.js/adapter-wechat-mp": patch
"@zhin.js/adapter-wecom": patch
"@zhin.js/adapter-weixin-ilink": patch
---

Add reusable revealable `SecretInput` component in `@zhin.js/client` and adopt it across adapter account forms so users can inspect pasted tokens, secrets, and `${ENV_VAR}` references while keeping masked placeholders disabled; polish ICQQ `AccountFormDialog` protocol version presets (`Chip`) and QSign hint copy.
