---
'@zhin.js/core': patch
'@zhin.js/plugin-runtime': patch
'@zhin.js/client': patch
---

`db:info` adds an optional `name`: the SQLite file's base name or the configured database name (never a path, host or credential), so the Console database page can title itself 「bot.db（SQLite）」 (console#64 `database-subtitle-copy`).
