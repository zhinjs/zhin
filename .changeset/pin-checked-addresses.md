---
"@zhin.js/kernel": patch
"@zhin.js/http": patch
"@zhin.js/agent": patch
---

The Console media proxy and scheduled webhook actions connect only to the addresses their SSRF check approved, through the new `pinnedFetch` in `@zhin.js/kernel`, instead of resolving the host name again.
