---
"@zhin.js/gateway": patch
"@zhin.js/host-http": patch
"@zhin.js/cli": patch
---

网关和 CLI 自己写根配置文件 / `package.json` 的入口也持有依赖事务锁：Console 初始化向导保存数据库、`zhin config set|unset --offline`、`zhin console` 本地管理、`zhin db console-role`、`zhin config check --fix`、`zhin doctor --fix`、`zhin setup`、`zhin onboard`（重置）、`zhin ai migrate --write`、`zhin ai purposes revert ambient-judge`。依赖事务进行中这些写入会被拒绝并提示稍后再试（文件不变，向导保存数据库时 `.env` 也还原），不再被事务失败回滚的旧快照静默覆盖。
两个保存同时拿锁时，后到的一方最多等 2 秒再写，不再直接被拒绝；依赖事务持有的锁仍然立即拒绝。
