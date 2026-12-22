---
"@zhin.js/http": patch
"@zhin.js/core": patch
---

Console chat reads only the requested page of a conversation instead of its whole stored history, and the inbox tables get the indexes for it, so opening a chat no longer slows down as messages accumulate.
