---
"@zhin.js/database": patch
"@zhin.js/kernel": patch
"@zhin.js/core": patch
---

fix(database): several instances starting together on one empty PostgreSQL database no longer fail on tables another instance is creating, nor on a new SQLite file another process is creating; instances upgrading together no longer fail on added columns, repaired auto-increment columns or renamed plugin tables another instance has just migrated; MariaDB snapshot write conflicts (`ER_CHECKREAD`, on by default in 11.8) are retried like deadlocks, so they no longer fail a start either
