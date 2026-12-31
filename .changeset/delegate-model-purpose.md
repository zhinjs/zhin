---
"@zhin.js/ai": patch
"@zhin.js/agent": patch
---

Add dedicated `purposes.delegate` (with `delegateFallbacks`) model routing for ephemeral `delegate` workers and preserve non-`zhin` entry binding fallback (`agent:<binding>`) for `self#worker` turns when `purposes.delegate` is unset.
