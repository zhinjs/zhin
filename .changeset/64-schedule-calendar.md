---
'@zhin.js/host-http': patch
'zhin.js': patch
---

`schedule:add` and `schedule:update` take an optional `scheduleKind` (`solar`, `lunar`, `workday`, `freeDay`), so the Console form can create workday, free-day and lunar tasks; workday and free-day calendars keep only the time of day from the cron, as the Agent's `schedule_add` does (console#64 `schedule-create-form-incomplete`).
