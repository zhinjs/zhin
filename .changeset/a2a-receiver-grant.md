---
"@zhin.js/a2a": patch
"@zhin.js/agent": patch
"@zhin.js/ai": patch
"zhin.js": patch
---

fix(a2a): 接收方真正执行远程调用随信给出的工具范围和预算（`modelCalls`、`tokens`、`sideEffects`），与文档一致；此前只执行时长和网络范围。发送方没有给远程 Agent 声明工具范围时，这一轮不再有任何工具；回给发送方的用量改为实际用量。需要同时升级 `@zhin.js/a2a` 和 `@zhin.js/agent`。
