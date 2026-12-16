---
"@zhin.js/ai": patch
"@zhin.js/agent": patch
---

Prune driver-declared unsupported request options (and driver-owned prompt cache routing hints) when switching to a cross-driver fallback model at request time, and continue to the next fallback candidate if a fallback rejects with `ProviderProtocolError('unsupported-parameter')`. Direct calls to a primary model preserve strict parameter validation.
