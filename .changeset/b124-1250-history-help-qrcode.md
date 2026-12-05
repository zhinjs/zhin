---
"@zhin.js/core": patch
"@zhin.js/command": patch
"@zhin.js/adapter-sandbox": patch
"@zhin.js/plugin-qrcode": patch
---

修复 #1250 体验巡检的三处问题：

- **沙盒历史里的回复图片不再变成 `[raw]`**（`sandbox-history-image-as-raw`）：渲染后的正文无法直接记录时（如 `raw({ type: 'image', … })`、单个段、或因内联字节被快照拒绝的规范段），聊天记录改为按发送内容保存段结构；`data:` / base64 内联媒体的字节仍然不写入记录，只保留不带媒体的同类型段（及 `alt` / `name`）。Sandbox 回放这类段时显示「[图片（未保存）]」等说明（中英文），可公开访问的 http(s) 图片照常显示。非段结构的平台原始载荷仍记为 `[raw]`；消息预览里段结构的 `raw()` 载荷读作 `[image]` 等。
- **命令 `--help` 列出参数声明的 `suggestions`**（`command-help-ignores-suggestions`）：按当前语言优先使用 `suggestionsI18n`，显示为「可选值：开始、继续、退出」/「values: start, continue, quit」；默认值为空字符串时不再显示「默认值：""」。所有游戏插件的 `[[action]]` 命令随之生效。
- **二维码工具页面**（`qrcode-page-records`）：「最近生成记录」的时间按查看者本地时区显示；聊天命令、Agent 工具与 Console 统一使用默认尺寸 300px（共享常量 `QR_DEFAULT_SIZE`）；三处入口写入同一份记录，「近期生成数」与表格都计入聊天和 Agent 生成的二维码，页面说明注明统计范围（本次运行期间最近 20 条）。
