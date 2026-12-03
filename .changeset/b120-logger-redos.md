---
"@zhin.js/logger": patch
---

日志脱敏的键名拆词改为线性扫描，修复长串大写字母键名触发的正则回溯（CodeQL polynomial-redos）；拆词结果与之前一致。
