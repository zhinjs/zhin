---
"@zhin.js/logger": patch
"@zhin.js/gateway": patch
---

**实例日志打码**（#1250 `log-masking-never-applied`）：网关在收集实例 stdout / stderr 时逐行打码，`.zhin/logs/instance.log`、前台回显和 `gateway.instance.logs`（Console）不再显示插件误写进日志的密钥。

- 规则由 `@zhin.js/logger` 新导出的 `maskLogSecrets()` / `isSensitiveLogKey()` 提供，开启 `maskSensitive` 的输出器（如 `FileTransport`）也改用这套规则；`ConsoleTransport` 默认仍不打码。
- 覆盖 JSON 引号键（`"token"`、`"appSecret"`、`"apiKey"`、`"access_token"` 等，大小写与下划线 / 连字符 / 驼峰均识别）、`Authorization: Bearer|Basic|Token …`、URL 查询参数（`access_token`、`key`、`secret`、`sign` 等）以及 `token=` / `token:`；值替换为 `[redacted]`。
- `key` 只作为完整键名或 `apiKey` / `api_key` 这类组合时匹配，`monkey: banana42` 不再被误打码；按行线性扫描，无灾难性回溯。
