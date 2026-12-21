---
"@zhin.js/agent": patch
---

读过工作区文件、网页等内容之后，没有副作用的 `bash` 命令（`echo noop`、`true`、`cat`、`grep`、`ls` 等，按执行策略的只读判定）不再弹「操作确认」；`confirmHighRisk.shell: always` 照旧每次确认，有写入或执行副作用的命令照旧确认。只由 `echo` / `printf` / `true` / `false` / `:` 组成的命令，输出不再记作新来源，不会让同回合后面的调用因此重新确认。
