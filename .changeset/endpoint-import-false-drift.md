---
"@zhin.js/adapter": patch
"@zhin.js/adapter-github": patch
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-wecom": patch
---

从配置文件导入账号后，不再因为该账号已从 `zhin.config.yml` 自动清理而提示「与配置文件不一致」；写回过的账号再从配置文件删掉，仍会提示。旧版本导入的账号没有标记，仍可能提示，不影响运行。GitHub、飞书、企业微信账号页也不再把 Console 新增的账号当成不一致。
