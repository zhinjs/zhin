---
"@zhin.js/plugin-runtime": patch
"@zhin.js/cli": patch
---

**pnpm 10.16 以前不再误报发布冷却**（#1250，zhinjs/zhin#1488、zhinjs/zhin#1490 的 Sourcery 审查）：`minimumReleaseAge` 从 pnpm 10.16 起才生效。

- 判断用的 pnpm 版本：先看 `packageManager` 固定的版本；没有固定时用本机 `pnpm --version` 的完整版本号。
- 判断出的版本早于 10.16（如 pnpm 9、10.15）时，`pnpm-workspace.yaml`、`.npmrc`、`package.json#pnpm` 里的 `minimumReleaseAge` 都不算数：`zhin install` / `zhin update` 不再把没装上的版本说成「发布冷却暂缓」，`zhin doctor` 与 `zhin migrate` 的版本不一致说明也不再归咎于冷却，`zhin migrate` 不写 `minimumReleaseAgeExclude`，并说明原因。
- 工作区 `minimumReleaseAge: 0` 照旧直接判定为没有冷却，不询问 pnpm。
- 新增 `pnpmReadsReleaseAge(version)`，供 CLI 与其他调用方共用这条规则。
