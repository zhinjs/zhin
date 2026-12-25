---
"@zhin.js/database": patch
"@zhin.js/kernel": patch
"@zhin.js/ai": patch
"@zhin.js/core": patch
"@zhin.js/agent": patch
"@zhin.js/runtime": patch
"zhin.js": patch
---

feat(ai): price every model request, split the spend by customer and refuse requests past `ai.budget` limits; the ledger lives in the project database, so several instances share one limit
