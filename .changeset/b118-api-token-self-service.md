---
"@zhin.js/gateway": patch
---

**Console 访问控制**：签发 / 吊销 API 令牌和修改 / 重置密码只接受登录会话（#1250）。

- `POST {base}/auth/tokens`、`POST {base}/auth/tokens/revoke`、`POST {base}/auth/password`，以及 RPC `iam.tokens.create`、`iam.tokens.revoke`、`iam.users.reset-password`，用 API 令牌（如 `ZHIN_CONSOLE_TOKEN`）调用时一律返回 403 `session_required`，即便令牌持有 `iam.manage`。泄露的令牌不能再给自己签发后继令牌、吊销账号的其他令牌或改掉密码。
- 登录会话的行为不变；初始化令牌照旧只能用于首个所有者创建前的初始化；查看令牌列表等只读接口不受影响。
