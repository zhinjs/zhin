---
"@zhin.js/adapter-icqq": patch
---

The ICQQ adapter loads again in projects that do not install the optional `@zhin.js/agent` package. The sensitive `icqq` command rule is still registered whenever the Agent is installed.
