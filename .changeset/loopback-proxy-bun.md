---
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-discord": patch
---

fix(adapters): refuse Lark `webApiProxy` and Discord `restApiProxy` on runtimes without Undici dispatchers (Bun) instead of silently connecting to the real host
