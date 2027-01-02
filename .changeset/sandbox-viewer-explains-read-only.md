---
"@zhin.js/adapter-sandbox": patch
---

没有 `endpoint.operate` 权限的身份（例如内置「只读」角色）打开 Sandbox 试聊时，页面会说明当前身份只能查看、发消息需要什么权限，并禁用输入框、示例和附件按钮；被 Host 拒绝后不再无限重连，可点「重新检查权限」恢复。权限规则不变。
