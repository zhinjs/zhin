---
"zhin.js": patch
"@zhin.js/agent": patch
"@zhin.js/ai": patch
"@zhin.js/core": patch
"@zhin.js/adapter-icqq": patch
"@zhin.js/plugin-idiom-chain": patch
"@zhin.js/plugin-word-riddle": patch
---

大幅降低生产实例 V8 堆内存基线占用：
- 核心包打包脚本（`scripts/bundle-package.mjs`）开启完整 `minify`（空白、语法与标识符压缩）并移除 `keepNames` 与注释，保留外部 `.map` source map 供排错还原；新增对官方插件约定目录入口（`plugin.ts`、`commands/`、`adapters/` 等）及 `--entry` 独立子进程脚本的自动支持。
- 将 `@zhin.js/core`、`@zhin.js/ai`、`zhin.js` 以及首批官方插件（`@zhin.js/adapter-icqq`、`@zhin.js/plugin-idiom-chain`、`@zhin.js/plugin-word-riddle`）接入 `bundle-package.mjs`，并同步在 `scripts/build-plugin-runtime-entries.mjs` 中为全部官方插件的运行时入口开启 `minify` 与外部 `.map`。
- `@zhin.js/plugin-idiom-chain` 与 `@zhin.js/plugin-word-riddle` 改为首次使用指令时按需懒加载词典/字库，并支持 30 分钟空闲自动释放缓存池，消除启动即常驻的 ~16.7 MB / 35.6 万个词典活对象。
