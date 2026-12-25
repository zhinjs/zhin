---
"@zhin.js/http": patch
"zhin.js": patch
---

fix(console): instance RPCs answer an exhausted SQLite busy retry with `503 database_busy` and `Retry-After`, like the management gateway, instead of the raw driver error
