---
"@zhin.js/runtime": patch
"zhin.js": patch
---

修复 Linux 上热重载跟丢文件：源文件被「写临时文件再 rename 覆盖」保存过一次（vim、JetBrains safe write、`sed -i`）后，Node 的递归 `fs.watch` 不再报告它的后续修改。Linux 上改为逐目录非递归监听，按文件名上报，新建或删除的子目录同步增减监听。热重载失败（语法错误、配置校验失败）时额外打一行结构化的 `hmr_failed` 日志。
