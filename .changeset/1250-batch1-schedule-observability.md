---
"@zhin.js/agent": patch
"@zhin.js/cli": patch
---

Improve schedule observability and CLI validation (#1250 Batch 1):
- Add `describeScheduleDeliveryTarget` and `formatScheduleJobSummary` in `@zhin.js/agent` assistant services to surface resolved targets and missing/unavailable endpoints.
- Include redacted `jobId`, `provider`, and `model` context in `schedule_preview` and schedule execution provider/auth failure warnings and results.
- Clean up stale `schedule-jobs.json` comments/errors in assistant schedule storage modules.
- Reject empty `--target ""` with a direct validation error in `zhin schedule add`.
