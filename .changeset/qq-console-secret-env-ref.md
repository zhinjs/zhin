---
"@zhin.js/adapter-qq": patch
---

在 Console 添加或替换 QQ 账号时，AppSecret 填 `${QQ_SECRET}` 这样的环境变量引用可以正常保存并启动，不再报 “Endpoint credential reference is invalid”。
