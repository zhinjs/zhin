---
'@zhin.js/adapter-icqq': patch
---

Bound `IcqqContentResolver` observed-message cache with an LRU capacity cap (default 2000 entries) and TTL eviction (default 24 hours) to prevent unbounded memory growth in long-running bots.
