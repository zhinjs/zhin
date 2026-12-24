---
"@zhin.js/ai": patch
---

fix(ai): make `AiHttpTransport` use its proxy on Bun; requests ignored the configured proxy and `dispose()` threw a TypeError. Bun still connects directly to hosts listed in `NO_PROXY`
