---
"@zhin.js/client": patch
---

Console 请求失败时，错误的 `details.httpStatus` 带上 HTTP 状态码（例如 403 没有权限、502 网关错误），页面不用再按错误文字猜原因。`code` 仍是 `SERVER_ERROR` / `MESSAGE_ERROR`；没有收到回复（超时、断网）时没有这个字段。
