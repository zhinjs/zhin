---
"@zhin.js/adapter-onebot12": patch
"@zhin.js/adapter-milky": patch
"@zhin.js/adapter-napcat": patch
"@zhin.js/adapter-satori": patch
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-wechat-mp": patch
---

Webhook callbacks always verify their caller. OneBot12, Milky, NapCat, Satori and Lark accept only direct loopback callbacks until a credential (`access_token`, `token`, `verificationToken` or `encryptKey`) is configured, as the reverse WebSocket modes already do; NapCat's signed HTTP reports are accepted; configure one if the platform calls back from another host or container. Telegram registers a secret derived from the bot token when `webhook.secretToken` is omitted. WeChat MP rejects unencrypted messages in secure mode, and every callback while `encodingAESKey` is missing there.
