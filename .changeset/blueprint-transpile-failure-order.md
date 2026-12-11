---
"@zhin.js/pagemanager": patch
---

多个纯 Blueprint 模块一起转译失败时，`transpileBlueprintGraph` 抛出按发现顺序最早的那个错误。已经开始的转译仍会全部结束。
