---
"@zhin.js/database": patch
"@zhin.js/gateway": patch
"create-zhin-app": patch
---

MySQL 驱动 `mysql2` 的最低版本提高到 3.25.0，修复服务器开启 `NO_BACKSLASH_ESCAPES` 模式时的 SQL 注入漏洞（GHSA-f763-mv98-7rv9）。新建项目和在 Console 里安装 MySQL 驱动时改用 `^3.27.0`。已经装了旧版的项目，请先升级 `@zhin.js/database`，再在项目目录运行 `pnpm add mysql2@^3.27.0`。

`mysql2` 3.26 起，没有 TLS 时默认拒绝 MySQL 8 默认账号的首次登录。数据库在本机时 Zhin 会自动处理，不需要改配置；数据库在其他主机（包括 Docker Compose 里的服务名）且报 `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED` 时，请在 `database` 下配置 `ssl`，或在可信网络里设置 `allowPublicKeyRetrieval: true`。
