---
"@zhin.js/host-http": patch
"@zhin.js/gateway": patch
"@zhin.js/console-protocol": patch
"@zhin.js/cli": patch
"@zhin.js/runtime": patch
---

网关现在会记录实例的内存趋势，并可在超过阈值时告警：

- 实例每 30 秒通过控制通道发送一次 `memory` 样本（`process.memoryUsage()`）。旧网关不认识这个消息会直接忽略，不需要升级协议版本。
- 网关保留最近一小时（120 个样本）。`gateway.instance.status` 新增 `memory` 字段，包含当前值、峰值、窗口内的 RSS 增减、采样历史和告警状态；`zhin status` 的实例下面多一行内存摘要。
- 新增配置 `gateway.memoryAlert`（MB）：RSS 连续 3 次采样都超过它时，网关日志记 `instance_memory_alert`，`zhin status` 标出告警；降到 90% 以下后解除。只告警，不会重启实例。
