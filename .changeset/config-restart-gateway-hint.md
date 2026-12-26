---
"@zhin.js/cli": patch
---

`zhin config set` / `unset` 保存后需要重启时，列出待生效的配置项并给出确切命令：`http.port` 等由网关读取的配置用 `zhin restart --gateway`，其余用 `zhin restart`。`http.port` 已改而网关仍在监听旧端口时，`zhin restart`、`zhin status` 和 `zhin doctor` 会提示重启网关。
