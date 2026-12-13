---
"@zhin.js/plugin-runtime": patch
---

**pnpm 10.16 以前不再误报发布冷却**（#1250，zhinjs/zhin#1488 的 Sourcery 审查）：`minimumReleaseAge` 从 pnpm 10.16 起才生效。项目 `packageManager` 固定在这之前的 pnpm（如 pnpm 9），或未固定且本机 pnpm 低于 10 时，`zhin install` / `zhin update` 不再因为 `pnpm-workspace.yaml`、`.npmrc` 或 `package.json#pnpm` 里写了 `minimumReleaseAge` 就把没装上的版本说成「发布冷却暂缓」。
