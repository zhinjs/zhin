---
"@zhin.js/runtime": patch
"@zhin.js/cli": patch
---

`zhin start` 和 `zhin runtime start` 的参数写错时，改为用中文说明原因和可选值，提示相近的选项（如 `--forground` → `--foreground`），并给出查看用法的命令。
