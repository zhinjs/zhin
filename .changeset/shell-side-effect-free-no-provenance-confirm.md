---
"@zhin.js/agent": patch
---

读过工作区文件、网页等内容之后，没有副作用的 `bash` 命令（`echo noop`、`true`、`cat`、`grep`、`ls` 等，按执行策略的只读判定）不再弹「操作确认」；`confirmHighRisk.shell: always` 照旧每次确认，有写入或执行副作用的命令照旧确认。只由 `echo` / `printf` / `true` / `false` / `:` 组成的命令，输出不再记作新来源，不会让同回合后面的调用因此重新确认。

执行策略的只读判定同时收紧：`printf -v`、带数组下标或 `$[...]` 的参数展开（即使命令替换写在单引号里也会被 bash 求值执行）、访问 `/dev/tcp` / `/dev/udp`、`tail -f`、`ack --output` 不再算只读，不再免审批放行。
