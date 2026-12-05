---
"@zhin.js/core": patch
"@zhin.js/command": patch
"@zhin.js/adapter-sandbox": patch
"@zhin.js/plugin-qrcode": patch
---

修复 #1250 体验巡检的三处问题：

- **沙盒历史里的回复图片不再变成 `[raw]`**（`sandbox-history-image-as-raw`）：渲染后的正文无法直接记录时（如 `raw({ type: 'image', … })`、单个段、或因内联字节被快照拒绝的规范段），聊天记录按白名单投影保存段结构：只保留严格 canonical 段自己的字段（不含 `platform`）；媒体段只保留公开 http(s) 链接及 `alt` / `name` / `duration`，内联字节（`base64`、`data:`、`base64://`）、宿主路径、`file:` 链接一律不入库，只留不带媒体的同类型段；合并转发只记 `forward_id` / `title`；命名空间扩展段与 `raw()` 里的裸字符串（如 CQ 码）仍记为 `[raw]`。出站快照同样把 `base64://` 视为内联字节。Sandbox 回放不带媒体的段时显示「[图片（历史中不可显示）]」等说明（中英文），公开 http(s) 图片照常显示。已经存为 `[raw]` 的旧聊天记录无法恢复。
- **命令 `--help` 列出参数声明的 `suggestions`**（`command-help-ignores-suggestions`）：按当前语言优先使用 `suggestionsI18n`，显示为「建议值：开始、继续、退出」/「suggested: start, continue, quit」（建议值不限制输入）；默认值为空字符串时不再显示「默认值：""」。所有游戏插件的 `[[action]]` 命令随之生效。
- **二维码工具页面**（`qrcode-page-records`）：「最近生成记录」的时间按查看者本地时区显示；聊天命令、Agent 工具与 Console 统一使用默认尺寸 300px（共享常量 `QR_DEFAULT_SIZE`）；三处入口写入同一份记录，「近期生成数」与表格都计入聊天和 Agent 生成的二维码。聊天与 Agent 来源只记来源、尺寸和时间，不记内容（页面显示「聊天中生成（内容不显示）」），Console 自己生成的照旧记内容；记录不再保存图片数据，Console 生成动作当次仍返回图片。页面说明注明统计范围（本次运行期间最近 20 条）。
