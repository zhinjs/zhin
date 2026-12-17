---
"@zhin.js/cli": patch
---

对齐 CLI 构建命令与新插件模板至极致低内存产物标准（`minify: true`、无 `keepNames`、`legalComments: 'none'`、保留外部 `.map`）：
- `zhin build` 生产模式下使用 esbuild 压缩构建服务端 `src/`（保留外部 `.js.map`）并用 `tsc --emitDeclarationOnly` 生成类型声明；客户端 `client/` 生产构建同步保留外部 `.map` 以便堆栈还原。
- `zhin build --aot` 开启 `minify: true`、`legalComments: 'none'` 与外部 `.js.map`。
- `zhin new` 生成的 `scripts/build-runtime-entries.mjs` 在检测到 `esbuild` 时自动压缩运行时入口并输出外部 `.map`（`--clean` 同步清理）。
