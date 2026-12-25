---
"@zhin.js/runtime": patch
"@zhin.js/gateway": patch
---

fix(runtime): start projects located under a Windows 8.3 short path (`C:\Users\RUNNER~1\...`); package roots now match the paths Node's module loader uses, so packages are no longer loaded twice
