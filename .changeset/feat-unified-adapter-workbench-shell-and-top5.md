---
"@zhin.js/client": patch
"@zhin.js/adapter-github": patch
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-icqq": patch
"@zhin.js/adapter-qq": patch
"@zhin.js/adapter-weixin-ilink": patch
---

Fix GitHub endpoint `transportState` reporting so `endpoint.list` accurately reflects `online` when running, introduce unified minimal `AdapterWorkbenchShell` / `AdapterAccountCard` / `AdapterEmptyGuide` primitives in `@zhin.js/client`, and migrate the Top 5 adapters (`github`, `slack`, `icqq`, `qq`, `weixin-ilink`) and generic `AdapterConsolePage` onto the unified workbench shell.
