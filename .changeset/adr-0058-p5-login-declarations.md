---
'@zhin.js/adapter-telegram': patch
'@zhin.js/adapter-discord': patch
'@zhin.js/adapter-slack': patch
'@zhin.js/adapter-lark': patch
'@zhin.js/adapter-dingtalk': patch
'@zhin.js/adapter-wecom': patch
'@zhin.js/adapter-kook': patch
'@zhin.js/adapter-line': patch
'@zhin.js/adapter-github': patch
'@zhin.js/adapter-email': patch
'@zhin.js/adapter-wechat-mp': patch
'@zhin.js/adapter-qq': patch
'@zhin.js/adapter-napcat': patch
'@zhin.js/adapter-onebot11': patch
'@zhin.js/adapter-onebot12': patch
'@zhin.js/adapter-milky': patch
'@zhin.js/adapter-satori': patch
---

ADR 0058 P5: token adapters declare `login: { mode: 'credential' }` and protocol-client adapters (NapCat, OneBot 11/12, Milky, Satori) declare `login: { mode: 'external' }`, so the Console explains how each account signs in instead of waiting for a QR code.
