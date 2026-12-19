---
"@zhin.js/ai": patch
---

Keep the Agent's hot context cache across appends: `DatabaseContextRepository.appendMessages` now extends the cached tail with the rows it just wrote instead of dropping it, so the next turn's `loadContext` is a single latest-id probe rather than a re-read of the session tree and tail payloads.
