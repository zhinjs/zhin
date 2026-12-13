---
"create-zhin-app": patch
"@zhin.js/scaffold-wizard": patch
---

移除已废弃的 `@types/inquirer` 开发依赖。npm 已将它标记为废弃的 stub 类型包，`inquirer` 自身已带类型声明，类型解析不受影响。
