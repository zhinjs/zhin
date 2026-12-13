---
"@zhin.js/host-http": patch
"@zhin.js/gateway": patch
---

依赖事务回滚不再覆盖事务期间在 Console 文件管理器里保存的 `package.json` / 根配置文件：文件管理器保存这两类文件时会持有网关依赖事务锁（`.zhin/gateway-packages.lock`），事务进行中保存会被拒绝并提示稍后重试，保存过程中也不会开始新的事务（zhin#1496 review）。
