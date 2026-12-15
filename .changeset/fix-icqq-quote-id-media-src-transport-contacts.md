---
"@zhin.js/adapter-icqq": patch
"@zhin.js/client": patch
"@zhin.js/console-protocol": patch
"@zhin.js/core": patch
"@zhin.js/adapter-discord": patch
"@zhin.js/adapter-satori": patch
"@zhin.js/adapter-wechat-mp": patch
"@zhin.js/adapter-wecom": patch
"@zhin.js/adapter-line": patch
"@zhin.js/adapter-milky": patch
"@zhin.js/adapter-onebot12": patch
"@zhin.js/adapter-kook": patch
---

Fix ICQQ QQNT quote ID resolution and three adapter/console audit gaps:

- **ICQQ QQNT quote ID**: `resolveQuoteIdFromIcqqSource()` now generates the standard 28-char base64 group `message_id` (and standard DM `message_id`) from `group_id`/`user_id`/`seq`/`rand`/`time`, falls back to `seq`/`seq:rand` when fields are incomplete, and only uses 64-bit `msg_id` as a last resort so `getMsg()`/`deleteMsg()`/`getChatHistory(seq)` and inbound `message.id` matching work reliably under QQNT.
- **Console voice playback**: `resolveMediaSrc()` in `@zhin.js/client` strips optional MIME parameters (such as `;codecs=opus` produced by browser `MediaRecorder`) before checking `SAFE_DATA_MIME`, while continuing to reject unsafe MIME types such as `image/svg+xml`.
- **Non-WS adapter `transportState`**: Expose live `transportState` on Discord Interactions, Satori (WS & Webhook), WeChat MP, WeCom, LINE, Milky Webhook, OneBot 12 Webhook, and KOOK Webhook endpoints so they report online status accurately and participate in profile/avatar warming.
- **Endpoint `contacts` counts**: Extend `ConsoleEndpointSummary.contacts` with `channels?: number` and add a non-blocking, 60s TTL-cached `warmContacts()` warmup on `EndpointRuntime` (triggered alongside `warmProfiles()`) so `endpoint.list` and `endpoint.info` include friend/group/channel counts without blocking on network I/O.
