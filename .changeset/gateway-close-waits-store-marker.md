---
"@zhin.js/gateway": patch
---

网关关闭时等待在途的 store marker 检查结束：创建第一个 owner 后网关会异步检查项目数据库里的 store marker（打开 `.zhin/data.sqlite`），此前这个检查可能在 `close()` 返回后才开始，关闭后仍写项目数据库文件（测试里删项目目录时偶发 `ENOTEMPTY`）。关闭后不再发起新的检查。
