---
"@zhin.js/agent": patch
---

发布产物改为 esbuild 打包（ADR 0068 P1）：23 个 exports 子路径在同一次构建里多入口输出，共享代码进 `lib/_chunks/`，原来 604 个 JS 文件变成 83 个；声明文件仍由 `tsc --emitDeclarationOnly` 生成，公开 API 不变。带 AI 的 minimal-bot 启动后已加载模块从 2353 个降到 1870 个，堆约少 1.8MB。另外包内默认 prompts（`orchestrator.md` 等）以前没有随包发布，生产环境一直退回内置的简短编排说明；现在随包发布，与开发环境、测试一致。
