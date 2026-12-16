---
"@zhin.js/adapter-ipad-wechat": patch
"@zhin.js/gateway": patch
"@zhin.js/client": patch
---

Console 安装插件时实例直接重启、看不到原因：

- `@zhin.js/adapter-ipad-wechat`：`plugin.ts` 不再重复声明 `metadata.displayName`（package.json 已声明），此前运行时拒绝加载，实例启动即退出、安装回滚。新增全仓检查，官方插件不能在清单和代码里同时声明 displayName / displayNameI18n / icon。
- `@zhin.js/gateway`：实例启动失败时，依赖事务的 `error` 带上实例自己打印的致命错误（`zhin: …` 行），不再只有「Instance exited unexpectedly (code 1)」。
- `@zhin.js/client`：依赖事务进行中（`gateway.packages.progress` start → result）以及调用方 `holdReload()` 期间，`hmr:reload` / `system:restarting` 推迟到释放后再刷新页面，事务回执和失败原因不再被整页刷新清掉。
