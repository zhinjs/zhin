---
"@zhin.js/gateway": patch
"@zhin.js/host-http": patch
"zhin.js": patch
---

实例侧配置写入（Console 配置 RPC、对话改配置、自我变更回写）提交根配置文件时持有网关依赖事务锁：依赖事务进行中这些写入会被拒绝并提示稍后再试，不再被事务失败回滚的旧快照静默覆盖。
