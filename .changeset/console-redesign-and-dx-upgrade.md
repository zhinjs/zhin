---
"@zhin.js/adapter": patch
"@zhin.js/adapter-sandbox": patch
"@zhin.js/agent": patch
"@zhin.js/cli": patch
"@zhin.js/client": patch
"@zhin.js/command": patch
"@zhin.js/component": patch
"@zhin.js/console-protocol": patch
"@zhin.js/core": patch
"@zhin.js/feature-kit": patch
"@zhin.js/gateway": patch
"@zhin.js/handler": patch
"@zhin.js/host-http": patch
"@zhin.js/kernel": patch
"@zhin.js/middleware": patch
"@zhin.js/pagemanager": patch
"@zhin.js/plugin-calendar": patch
"@zhin.js/plugin-content-moderation": patch
"@zhin.js/plugin-game-hub": patch
"@zhin.js/plugin-group-suite": patch
"@zhin.js/plugin-ledger": patch
"@zhin.js/plugin-lottery": patch
"@zhin.js/plugin-qrcode": patch
"@zhin.js/plugin-reminder": patch
"@zhin.js/plugin-rss": patch
"@zhin.js/plugin-short-url": patch
"@zhin.js/plugin-runtime": patch
"@zhin.js/process-monitor": patch
"@zhin.js/runtime": patch
"@zhin.js/scaffold-wizard": patch
"@zhin.js/schedule-feature": patch
"@zhin.js/testing": patch
"@zhin.js/tool": patch
"create-zhin-app": patch
"zhin.js": patch
---

- 统一调度能力与 CLI 收口：整合 `schedule` 调度体系，新增确定性模板/工具定时任务执行、安全 `${...}` 模板表达式求值与系统运行属性暴露，精简 CLI 重复子命令。
- 极简插件与命令开发语法糖：支持省略 `definePlugin` 的单文件顶层声明与 `command`/`component`/`handler`/`middleware`/`schedule`/`tool` 极简写法，补全完整类型推导，同步适配 `@zhin.js/testing`。
- 修复群聊交互超时残留问题：超时或结算后的数字文本交互立即清理并重置编号，避免无关群消息反复触发「交互已过期」。
- 全面升级 `/chat` 沙盒与内置插件 Console 页面：提供 `/chat` 路由与 WS 别名、行内所见即所得 Markdown 编辑器与前缀指令面板、三标签吸顶调试抽屉、诊断深链、账号卡片快捷会话入口与 Fresh Airy Cyan-Teal 视觉体系。
