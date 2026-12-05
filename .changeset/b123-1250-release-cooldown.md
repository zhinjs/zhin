---
"@zhin.js/cli": patch
"@zhin.js/scaffold-wizard": patch
"create-zhin-app": patch
"@zhin.js/host-http": patch
"@zhin.js/plugin-runtime": patch
---

**发布冷却不再静默；`zhin update --dry-run` 以 `latest` 标签为准**（#1250）。

- `zhin install` / `zhin update` 完成后读取 `node_modules`，把实际装上的版本与目标比较（`latest` 标签，或指定的精确版本 / dist-tag；`update` 不带包名时检查根项目声明的全部 Zhin 包，`latest` 超出声明范围时取范围内不高于它的最高版本），逐个列出没装上的包与原因：pnpm 发布冷却（`minimumReleaseAge`）时写明「发布不足 24 小时，已暂缓，当前为 …（约 … 后可安装）；需要立即升级请运行 zhin migrate」，其他包提示写 `minimumReleaseAgeExclude`，非冷却原因单独说明；项目 `locale: en` 时用英文。`update` 此时报「! update 部分完成」而不是「✓ update 完成」，退出码仍为 0（事务成功并保留，冷却是 pnpm 的有意策略）。registry 不可达时跳过检查。
- 脚手架（create-zhin-app）安装依赖后同样列出因冷却停在旧版本的 Zhin 包，并提示 `pnpm exec zhin migrate`。
- `zhin update --dry-run` 的「最新」改为 registry 的 `latest` 标签（`npm view <name> dist-tags versions`），不再把版本号最大的稳定版当成最新：高于 `latest` 的废弃版本线（如 `latest` 1.1.38 时的 5.0.1）不再显示为「超出范围」的升级建议；范围内的目标与 pnpm 一致（`latest` 在范围内就取它）。
- Console 的 `GET /api/marketplace/updates` 覆盖项目依赖中已安装的全部插件（以前只读已废弃的 `package.json#zhin.plugins`，Console 插件详情的「注册表 latest」因此退回显示本地版本），并在 `latest` 仍处于 pnpm 发布冷却期时附带可选字段 `releaseCooldown: { publishedAt, availableAt, minimumReleaseAge }`。
- `@zhin.js/scaffold-wizard` 新增共享的冷却检查 `findReleaseShortfalls` / `formatReleaseShortfalls` 等导出。
- 审查修正：`install` 不带版本时目标固定为 `latest`（精确版本项目、新大版本在冷却期时也会提示）；`update <包名>` 对只由工作区成员声明的包读该成员的 `node_modules`，读不到已安装版本时不判为未达标；别名、`workspace:`、`link:` 等不查询 registry。整个核对约 10 秒截止，首个查询连不上 registry 即放弃，核对前输出「正在核对 registry latest…」；提示按场景给出 `zhin stop` 后再 migrate、`--include-pinned`，或（dist-tag 安装）`minimumReleaseAgeExclude` 写法；「部分完成」标题在标准输出、明细在标准错误输出，直连安装同样处理。
- 冷却时长由 `@zhin.js/plugin-runtime` 新增的 `readProjectReleaseCooldown` 统一读取（`pnpm-workspace.yaml`、pnpm 10 的 `.npmrc` / `package.json#pnpm`、pnpm 11 默认 1 天），CLI、脚手架与 Console 共用；目标版本已在 `minimumReleaseAgeExclude` 中时不归因于冷却。
- Console `/api/marketplace/updates` 只查询以 registry 版本范围声明的依赖，跳过 `.npmrc` 指向私有 registry 的 scope，并发上限 4；`releaseCooldown` 只在 `latest` 高于已装版本时附带，发布时间优先取 `/latest` 的 `publish_time`。
