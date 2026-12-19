---
"@zhin.js/database": patch
---

SQLite `denyAttach`：Node 22（无 `setAuthorizer`）下不再在每条查询前后各跑一次 `PRAGMA database_list`，只在语句文本含 `attach` 时检查；防 ATTACH 语义不变。
