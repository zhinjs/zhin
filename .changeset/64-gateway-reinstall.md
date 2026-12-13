---
"@zhin.js/console-protocol": patch
"@zhin.js/gateway": patch
---

New gateway transaction `gateway.packages.reinstall` (zhinjs/console#64 「重载依赖」): runs the package manager's `install` on the current manifests, then starts the instance in a fresh process (`startInstance` defaults to true). A failed install or start restores the files and the previous instance like every dependency transaction. Owners only, like updating every dependency.
