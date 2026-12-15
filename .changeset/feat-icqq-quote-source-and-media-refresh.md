---
"@zhin.js/adapter-icqq": patch
---

Preserve quoted `senderName` and `summary` from ICQQ `source` on inbound `reply` segments, and implement `inboundMedia.refreshMediaUrl` on `IcqqEndpoint` to refresh expired QQNT media download `rkey` tokens via `Client#refreshNTPicRkey`.
