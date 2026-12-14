---
'@zhin.js/adapter-line': patch
'@zhin.js/adapter-github': patch
---

A canonical `reply` segment is no longer sent as the literal text `[reply]`: LINE quotes by quoteToken and GitHub comments have no quote-reply, so the marker is dropped.
