---
"@zhin.js/agent": patch
---

Agent 每回合的 git 状态摘要不再起两个 git 子进程：只跑一次 `git status --short --branch`，并按工作目录缓存 2 秒，同一时刻的并发回合共享同一次读取。
