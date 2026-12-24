---
"@zhin.js/ai": patch
---

fix(ai): make `AiHttpTransport` use its proxy on Bun; requests ignored the configured proxy and `dispose()` threw a TypeError
