---
"zhin.js": patch
"@zhin.js/http": patch
---

Mask tokens and secrets in system logs. Log rows are masked with `maskLogSecrets()` before they are stored in the `SystemLog` table, and `GET /api/logs` masks them again when reading (including keyword search), so rows stored before this version are covered too.
