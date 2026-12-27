---
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-wecom": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-github": patch
---

飞书、企业微信、Telegram、GitHub 的账号页不再把在 Console 里添加、从未写进 `zhin.config.yml` 的账号误报为「配置不一致」；从配置文件删掉、只在文件里或内容有差异的账号仍照常提示。

GitHub 账号页的「写回 YAML」只处理真正有差异的账号，不再包含在 Console 里添加的账号：这类账号以数据库为准，不需要写回配置文件（ADR 0069）。
