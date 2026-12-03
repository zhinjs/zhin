---
"@zhin.js/adapter-milky": patch
"@zhin.js/adapter-onebot11": patch
"@zhin.js/adapter-onebot12": patch
"@zhin.js/adapter-satori": patch
---

协议 Client 从 imhelper 1.0.7 升到 1.0.10。`imhelper`、`@imhelper/satori-v1`、`@imhelper/onebot-v11`、`@imhelper/onebot-v12` 和 `@imhelper/milky-v1` 仍精确钉在同一版本。Endpoint 继续使用 manual 接收，适配器自己的发送端口仍按会话里的 channel id 调用协议 API。OneBot 11 的 Endpoint 名不是 QQ 号；1.0.10 要求 Client 的 selfId 是数字，非数字的 Endpoint 名会传 `0`（未知账号）。升级后的 Client 在目录查询失败时抛出结构化错误，不再把协议错误伪装成空列表；Satori Client 的私聊发送会先创建直接消息频道，回复、撤回、编辑和 reaction 使用事件上的 `channel_id`。1.0.10 不再导出旧的 `*ClientConfig` 和 `SatoriV1Response`，适配器仍用原名导出：配置名指向现在的 `*AdapterConfig`，`SatoriV1Response` 仍是响应体本身。
