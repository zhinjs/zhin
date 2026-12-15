---
"@zhin.js/adapter-bilibili-live": patch
"@zhin.js/adapter-douyin-live": patch
"@zhin.js/adapter-ipad-wechat": patch
"@zhin.js/adapter-milky": patch
---

Migrate bilibili-live, douyin-live, ipad-wechat, and milky console workbenches onto the unified soft-card `AdapterWorkbenchShell`, `AdapterAccountCard`, and `AdapterEmptyGuide` primitives from `@zhin.js/client`, removing legacy `WorkbenchHero`, `PipelineFlow`, `MasterDetailWorkbench`, and `BotRailItem` layouts while preserving all live-room, QR login, SSE/Webhook diagnostics, blank-secret-on-replace, and auto-start behaviors.
