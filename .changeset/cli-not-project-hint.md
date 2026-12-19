---
"@zhin.js/cli": patch
---

非项目目录里运行 `zhin send` / `schedule` / `chat-roles` / `watch`、`zhin enable` / `disable` 和 `zhin uninstall` 时，报错改用与 `zhin start` / `zhin doctor` 相同的说明：说清本目录及上级都不是 Zhin 项目，并给出下一步（`npm create zhin-app` 新建，或先 cd 到项目根）；在项目子目录里运行（Host 命令；enable/disable、uninstall 限子目录本身没有 package.json 时）会指出项目根在哪。退出码仍为 1。
