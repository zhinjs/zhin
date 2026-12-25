---
"@zhin.js/cli": patch
"create-zhin-app": patch
"@zhin.js/gateway": patch
---

fix(cli): `zhin setup --enable-ai` no longer replaces the project's `database` or its existing `ai` settings, installs Feature packages such as `@zhin.js/agent` without an error, and a failed install rolls back even when the lockfile was older than package.json; the interactive database step defaults to the database in use
