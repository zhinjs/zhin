---
"@zhin.js/cli": patch
---

`zhin install`（`-g` 除外）、`zhin uninstall`、`zhin migrate` 先检查是否在项目根目录，规则同 `zhin start`：非 Zhin 项目或项目子目录里运行时说明原因（子目录给出项目根和重跑命令）并以 1 退出。此前 install / uninstall 会在当前目录跑依赖事务，失败后留下空 `.zhin/` 并报误导的「run zhin setup」；migrate 在本地插件包（如 `plugins/foo/`）里会把它当项目改写 `package.json`、补 `data/` `plugins/` 目录并运行 `pnpm install`。
