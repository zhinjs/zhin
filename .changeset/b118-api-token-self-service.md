---
"@zhin.js/gateway": patch
"zhin.js": patch
---

**Console 访问控制**：API 令牌只能读 IAM，所有 IAM 写操作只接受登录会话（#1250）。

- 用 API 令牌（如 `ZHIN_CONSOLE_TOKEN`）调用时，只有只读查询 `iam.users.list`、`iam.roles.list`、`iam.tokens.list`、`iam.audit.list` 与 `GET {base}/auth/tokens` 照常应答；`iam.users.create` / `update` / `disable` / `delete` / `reset-password`、`iam.bindings.set`、`iam.roles.create` / `update` / `delete`、`iam.tokens.create` / `revoke`，以及 `POST {base}/auth/tokens`、`POST {base}/auth/tokens/revoke`、`POST {base}/auth/password` 都不接受 API 令牌：上述 `iam.*` 写 RPC 对缺少 `iam.manage` 的令牌照旧先由权限门返回 403 `forbidden`（审计原因 `insufficient_permission`，只在其他作用域持有时为 `scope_denied`），对持有 `iam.manage` 的令牌返回 403 `session_required`；三个 HTTP 路由对 API 令牌一律返回 403 `session_required`。每次 `session_required` 拒绝都会写一条审计（`outcome: 'denied'`，`detail.reason: 'session_required'`，主体为 `api-token:<令牌 id>`），泄露令牌的试探因此可见。泄露的令牌不能再签发后继令牌、改掉密码，也不能新建一个绑定所有者的用户再登录签发令牌，或停用原所有者。
- 只读类型是白名单：以后新增的 `iam.*` RPC 默认只接受登录会话。网关与实例的 Console RPC 都经同一入口，规则一致。
- 登录会话的行为不变；初始化令牌照旧只能用于首个所有者创建前的初始化；`zhin console …` 经本地控制套接字以本地所有者执行，不受影响。
