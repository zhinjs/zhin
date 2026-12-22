---
"@zhin.js/adapter-onebot12": patch
"@zhin.js/adapter-milky": patch
"@zhin.js/adapter-napcat": patch
"@zhin.js/adapter-satori": patch
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-wechat-mp": patch
---

**Behaviour change on upgrade:** OneBot12, Milky, NapCat, Satori and Lark webhooks refuse callbacks from other hosts, containers or reverse proxies until a credential is configured. Set `access_token` (OneBot12, Milky, NapCat), `token` (Satori), or `verificationToken` / `encryptKey` (Lark) and enter the same value on the platform; without one, only direct loopback callbacks are accepted, as the reverse WebSocket modes already do.

NapCat's signed HTTP reports are accepted. Telegram registers a secret derived from the bot token when `webhook.secretToken` is omitted. WeChat MP rejects unencrypted messages in secure mode, and every callback while `encodingAESKey` is missing there.
