---
"create-zhin-app": patch
"@zhin.js/gateway": patch
"@zhin.js/cli": patch
---

生产环境（`NODE_ENV=production`，如官方生产容器模板）下通过 Console 安装、卸载或升级插件时，pnpm 9 和 npm 会顺带删掉 `devDependencies`（输出 "devDependencies: skipped because NODE_ENV is set to production"），其中的 `typescript` 被删后实例编译 Console 页面报「Console Page/Layout compilation requires the optional typescript peer dependency」，起不来。现在网关执行依赖变更时保留 `devDependencies`（pnpm 设 `npm_config_production=false`，npm 设 `npm_config_include=dev`；环境里已显式配置这些项时不覆盖）。`create-zhin-app` 生成的项目把 `typescript` 放进 `dependencies`，`--prod` 安装也不会丢；`zhin runtime migrate` 不再给这种项目往 devDependencies 重复补 typescript，`zhin doctor` 的修复建议改为 `pnpm add typescript`。
