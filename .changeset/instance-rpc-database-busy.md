---
"@zhin.js/core": patch
"@zhin.js/http": patch
"zhin.js": patch
---

fix(console): instance RPCs answer an exhausted SQLite busy retry with `503 database_busy` and `Retry-After`, like the management gateway, instead of the raw driver error

Approving or rejecting a friend / group request also no longer reports a failure when the platform accepted it and only the inbox row could not be updated.

A committed Console schema change is no longer reported as failed when only re-reading the tables fails afterwards.
