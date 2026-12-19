---
"@zhin.js/game-kit": patch
"@zhin.js/plugin-guess-number": patch
"@zhin.js/plugin-dice-duel": patch
"@zhin.js/plugin-blackjack": patch
"@zhin.js/plugin-rps": patch
"@zhin.js/plugin-tic-tac-toe": patch
"@zhin.js/plugin-group-suite": patch
"zhin.js": patch
---

每条消息少查几次库：猜数字、骰子对决、21 点、石头剪刀布、井字棋的文字入口先判断这条消息能不能对上某个选项（序号或按钮文字），对不上就直接放行，不再为普通聊天查一次会话表（game-kit 新增 `matchesGameTextFallback`）；group-suite 的问答自动回复按会话把规则缓存在内存里（本插件写入即失效，外部改动最多 30 秒生效），没有规则的群不再每条消息查 `teach_qa`，精确匹配仍由数据库比较；Console 日志页的 SystemLog 不再每行单独写库，改为缓冲 0.5 秒（或满 200 行）后批量写入：SQLite / MySQL / PostgreSQL 用一个事务，事务失败或其他方言逐行写，只丢写不进去的那一行；进程停止前写完缓冲。
