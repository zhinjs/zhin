---
"@zhin.js/schedule": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-icqq": patch
---

Fix critical schedule planning, SQLite job store, Telegram polling, and ICQQ relogin bugs:
- `@zhin.js/schedule`: fix `second <= parts.second` off-by-one in `solar-planner.ts` (daily midnight crons `0 0 0 * * *` no longer return `null` and self-delete, and `:59` boundaries no longer skip `:00`); advance calendar-cron days via `clock.nextLocalDayStart` to prevent skipping DST spring-forward days; and harden `SqliteJobStore` with memoized `open()`, `PRAGMA busy_timeout = 5000`, `close()`, and paused-job filtering in `listDue()`.
- `@zhin.js/adapter-telegram`: skip persistently failing poison-pill updates after 3 attempts instead of wedging long-polling for up to 24h.
- `@zhin.js/adapter-icqq`: only schedule `relogin_failed` retry in `#startRelogin` when `#performRelogin` actually rejects, avoiding spurious concurrent `login()` races while the async handshake is in flight.
