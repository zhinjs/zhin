---
"@zhin.js/http": patch
"zhin.js": patch
---

Console 文件页保存文件（`files:save`）后，回复会说明运行中的实例是否要重启才会用上这次修改（`restartRequired`），配置没通过校验时返回 `applicationError: 'invalid'`。实例以 `--watch` 监听对应范围、或改动不影响运行（例如只改注释、README、`SOUL.md`）时不提示重启。
