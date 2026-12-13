---
"@zhin.js/cli": patch
"@zhin.js/gateway": patch
"zhin.js": patch
"@zhin.js/plugin-qrcode": patch
"@zhin.js/runtime": patch
"@zhin.js/console-protocol": patch
---

修复 #1250 CLI 实测报告的七处输出问题：

- **卸载没有安装的包不再报成功**（`uninstall-unknown-package-reports-success`）：`zhin uninstall plugin|adapter <名字>` 的名字既不是本项目的依赖、也不是已声明或已安装的插件实例时，报「<名字> 没有安装…」并以非零状态退出；经网关时在事务锁内、停实例之前拒绝，不再停启实例。`PluginManagementWorkflow.uninstall` 同样拒绝（`PluginNotInstalledError`）。
- **`zhin uninstall <包名>` 自动判断类型**（`uninstall-package-arg-unknown-command`）：与 `zhin install <包名>` 对称；本项目的依赖或已声明实例按写法卸载（包名含 `adapter-` 的按适配器），否则按官方适配器简称（`icqq` → `@zhin.js/adapter-icqq`）查找；都不是时报错并给出 `zhin uninstall plugin` / `adapter` 的写法。按写法的名字与它代表的官方适配器在项目里都有且是不同的包时（如库 `icqq` 与 `@zhin.js/adapter-icqq`）报歧义、不卸载任何内容，请用 `plugin` / `adapter` 子命令写明；选适配器的规则与 `zhin uninstall adapter` 相同。「已安装」统一为 package.json 依赖里有这个包（按写法或解析后的包名）、已声明实例或有配置段（`uninstallPresence`，CLI、网关与 workflow 共用），只能从 node_modules 解析到的间接依赖不算，不再停实例、跑 remove 再回滚。`zhin uninstall help` 显示帮助。
- **`zhin config get` 只在确实打码时提示 `--reveal`**（`config-get-redaction-note-always`）：`config:get-project` 的 `redacted` 只在回复里有值被打码时为真（不存在的路径为假）；CLI 同时检查输出里是否有打码值，旧版 Host 也不再误报。
- **`zhin config set` 校验失败写到标准错误输出**（`config-set-validation-on-stdout`）：非 `--json` 模式下被拒绝的值（退出码 5）写 stderr；`--json` 仍只在 stdout 输出一个 JSON 对象。
- **网关托管的实例启动时写一条普通日志**（`instance-startup-json-in-logs`）：「实例已就绪：第 N 代，P 个插件，C 项能力」，不再把多行无时间戳的 JSON 写进 instance.log / `zhin logs` / Console；`--once` 与输出不是终端的 `--standalone` 照旧输出 `{ "started": true, … }`。
- **安装失败直接说明 404**（`install-failure-debug-lines`）：`zhin install` 的 `detect | cmd: install …` 等内部行只在 `--verbose` 时输出；包管理器输出里是 registry 404（`ERR_PNPM_FETCH_404`、`E404`、`404 Not Found` 等）时报「registry 上找不到这个包（404）：`<包名>`」，经网关与直连安装都如此；只在添加包时识别（回滚的 install、update、remove 保留包管理器原来的错误），404 的不是所请求的包时说明是依赖链里某个包找不到，作用域包另提示私有包可能需要先登录 registry。
- **Commander 自带文案改为中文**（`cli-commander-english-messages`）：缺参数、未知选项等错误保留英文开头并附中文说明与「查看用法：<命令> --help」（与未知子命令的提示同一风格），「你是不是想用」替代 `Did you mean`；帮助里的 `-h, --help`、`help [command]`、`-V, --version` 说明及「（默认：…）」「（可选值：…）」为中文，所有子命令生效。
- 二维码工具页面合入 main 的新版声明式页面（对话框生成、图片预览列、表格排序与复制）：只有 Console 生成的记录保留图片用于预览列，聊天与 Agent 生成的记录仍不保存内容和图片。
- `HOST_CONFIG_SCHEMA` 的类型声明改为结构类型 `HostConfigSchemaNode`，不再把整个 Host schema 内联进 `config-composer.d.ts`（154 KB → 4 KB），@zhin.js/runtime 生产安装体积回到 7 MB 预算以内；运行时的值不变。
