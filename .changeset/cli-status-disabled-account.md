---
"@zhin.js/cli": patch
"@zhin.js/adapter": patch
"@zhin.js/core": patch
"@zhin.js/console": patch
---

`zhin status` 把手动停用的适配器账号显示为「- 已停用」，不再显示成「✗ 离线」或（重启实例后）「✗ 等待启动」；汇总行注明停用个数，`--json` 的账号行带 `disabled: true`。实例的 `endpoint.list` / `endpoint.info` 增加 `desiredEnabled`，表示账号是否应当运行（`false` 为已手动停用）。
