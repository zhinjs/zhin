---
"@zhin.js/cli": patch
---

`zhin status` 把手动停用的适配器账号显示为「- 已停用」，不再显示成「✗ 离线」；汇总行注明停用个数，`--json` 的账号行增加 `transportState` 和 `disabled`。
