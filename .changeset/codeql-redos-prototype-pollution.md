---
"@zhin.js/agent": patch
"@zhin.js/adapter": patch
---

Resolve CodeQL alerts: strip trailing punctuation from numeric suspension replies with a linear backward scan instead of a backtracking regex, and write declared configuration paths with `Object.defineProperty` after rejecting `__proto__`, `prototype` and `constructor` segments.
