---
"@zhin.js/adapter-icqq": patch
---

Preserve saved ICQQ disk session tokens across transient network/heartbeat outages by taking over network reconnects with exponential backoff and resetting SDK `token_retry_count` so brief disconnects recover automatically instead of forcing a QR rescan.
