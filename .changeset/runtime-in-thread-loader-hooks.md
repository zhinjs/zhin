---
"@zhin.js/runtime": patch
---

启动提速：TypeScript 导入重映射改用同步的进程内 `module.registerHooks()` 注册，不再用 `module.register()`。主线程的每次 import 不再跨线程同步等待加载线程：test-bot 实测主线程启动 CPU 从约 2.3–2.7s 降到 1.6–1.8s，加载线程约 0.6s CPU 消失，RSS 少约 25MB。缺少 `registerHooks` 的运行时仍回退到 `module.register()`；`require()` 仍不经过这些钩子。
