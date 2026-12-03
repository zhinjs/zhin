---
"@zhin.js/logger": patch
"@zhin.js/gateway": patch
---

**实例日志打码**（#1250 `log-masking-never-applied`）：网关在收集实例 stdout / stderr 时逐行打码，`.zhin/logs/instance.log`、前台回显和 `gateway.instance.logs`（Console）不再显示插件误写进日志的密钥。

- 规则由 `@zhin.js/logger` 新导出的 `maskLogSecrets()` / `isSensitiveLogKey()` 提供，开启 `maskSensitive` 的输出器（如 `FileTransport`）也改用这套规则；`ConsoleTransport` 默认仍不打码。
- 覆盖 JSON 引号键（`"token"`、`"appSecret"`、`"apiKey"`、`"access_token"` 等，大小写与下划线 / 连字符 / 驼峰均识别）、`Authorization: Bearer|Basic|Token …`、URL 查询参数（`access_token`、`key`、`secret`、`sign` 等）以及 `token=` / `token:`；值替换为 `[redacted]`。
- `key` 只作为完整键名或 `apiKey` / `api_key` 这类组合时匹配，`monkey: banana42` 不再被误打码；按行线性扫描，无灾难性回溯。
- 与 `redactSecretText()` 共用一套无键名规则（URL 口令、JWT、`sk-` / `ghp_` / `AKIA` / `AIza` 前缀令牌、PEM 块、Telegram `/bot<id>:<token>`），并补上 `_authToken` 这类下划线开头的键、中文键名与全角冒号；裸值不再在 `# & ; |` 等处提前截断（URL 查询除外），独占一行的键值对取到行尾，对象 / 数组值整段替换，超长值打码到结束符或行尾；裸 `Bearer` 不再吞掉后面的键名或普通单词；打码幂等，二次打码结果不变。网关切分超过 64 KiB 的行时在空白或分隔符处切，切点落在值里时该行余下部分整体打码；多行 PEM 私钥正文逐行打码。
- **可见的行为变化**：`FileTransport` 默认打码（`maskSensitive` 默认开启，未改），现在用的是上面这套规则，打码格式从保留首尾字符的 `ab****yz` 改为 `[redacted]`，命中范围也比旧的五条正则更广。
- 新导出的 `maskLogSecrets` / `isSensitiveLogKey` / `LOG_MASK` 也会经 `@zhin.js/core` 的 `export *` 对外暴露。
