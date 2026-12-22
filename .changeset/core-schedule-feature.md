---
'@zhin.js/core': minor
'@zhin.js/runtime': patch
'@zhin.js/cli': patch
'@zhin.js/gateway': patch
'zhin.js': patch
'@zhin.js/testing': patch
'@zhin.js/plugin-roulette': patch
'@zhin.js/plugin-group-suite': patch
'@zhin.js/plugin-ledger': patch
'@zhin.js/plugin-reminder': patch
---

`@zhin.js/schedule-feature` is merged into `@zhin.js/core` and removed. `defineSchedule` and the rest of its exports now come from `@zhin.js/core/feature/schedule` (`zhin.js/schedule` is unchanged), and the schedule Feature provider is the named provider `schedule` of `@zhin.js/core`: reference it as `{ "package": "@zhin.js/core", "feature": "schedule" }` in `zhin.features`, or omit `features` and let a `schedules/` directory infer it. Convention inference, `zhin create`, `zhin plugin check` and `zhin doctor` / `zhin migrate` (retired-package list) follow the new reference.
