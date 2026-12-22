---
"@zhin.js/adapter-milky": patch
"@zhin.js/adapter-onebot11": patch
"@zhin.js/adapter-onebot12": patch
"@zhin.js/adapter-napcat": patch
"@zhin.js/adapter-satori": patch
"@zhin.js/adapter-bilibili-live": patch
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-wechat-mp": patch
"@zhin.js/adapter-weixin-ilink": patch
"@zhin.js/adapter-email": patch
---

Adapters no longer stay silently offline. Milky, OneBot 12, Bilibili Live and Lark long connections detect a link that died without a close and reconnect; WebSocket handshakes give up after 30 s instead of blocking the reconnect loop. Personal WeChat (iLink) receives messages again right after a new QR login instead of up to an hour later. Email decodes 8bit and split multi-byte text correctly and recovers from a dead IMAP link. Milky, Satori, WeChat MP and Lark upload requests now time out.
