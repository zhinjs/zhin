---
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-ipad-wechat": patch
---

The Console workbench builds its translator once at module load instead of caching it in a mutable module binding, which `check:adapter-endpoint-boundaries` rejects.
