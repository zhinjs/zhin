---
"@zhin.js/scaffold-wizard": patch
"@zhin.js/gateway": patch
---

fix: 给已有项目安装 Sandbox（`zhin install @zhin.js/adapter-sandbox` 或 Console 插件中心）以及交互式脚手架写入的种子配置补上 `commandPrefix: '/'`，与非交互脚手架一致，文档里的 `/hello` 不再 `not_addressed / no_command`。三条路径共用 `sandboxSeedConfig()`。
