---
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-wecom": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-github": patch
---

飞书、企业微信、Telegram、GitHub 的账号页不再把在 Console 里添加、从未写进 `zhin.config.yml` 的账号误报为「配置不一致」；从配置文件删掉、只在文件里或内容有差异的账号仍照常提示。
