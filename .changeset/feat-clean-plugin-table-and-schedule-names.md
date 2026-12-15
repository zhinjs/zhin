---
"@zhin.js/plugin-runtime": patch
"@zhin.js/core": patch
"@zhin.js/host-http": patch
"zhin.js": patch
---

Replace verbose `__zhin_plugin__...` physical database table names and plugin schedule IDs with clean, readable names (`rss_subscriptions`, `group_suite__checkins`, `group-suite:flush-stats`), with automatic idempotent startup table migration and an offline SQLite migration helper script.
