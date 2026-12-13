---
"@zhin.js/console-protocol": patch
"@zhin.js/gateway": patch
---

New gateway transaction `gateway.packages.reinstall` (zhinjs/console#64 「重载依赖」): runs the package manager's `install` on the current manifests, then starts the instance in a fresh process (`startInstance` defaults to true). The install is never frozen (also under `CI`). A failed install or start restores the project files and starts the instance again; it does not reinstall, because the snapshot already holds the manifest the install failed on. Owners only, like updating every dependency.
