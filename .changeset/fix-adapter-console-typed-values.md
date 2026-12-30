---
"@zhin.js/adapter": patch
---

Unify typed field handling (`string` / `number` / `boolean` / `json`) in adapter console RPC (`endpoint-add` / `endpoint-update` / `endpoint-replace`) so callers can pass native typed values directly while remaining backward-compatible with string-encoded values.
