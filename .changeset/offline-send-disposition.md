---
'@zhin.js/adapter': patch
'@zhin.js/adapter-discord': patch
'@zhin.js/adapter-kook': patch
'@zhin.js/adapter-slack': patch
---

Discord、KOOK、Slack 的平台接口连不上时（DNS 解析失败、连接被拒绝、网络不可达），发送失败现在报告为「离线、确定没发出」（`endpoint_disconnected` / `not_sent`），官方插件的掉线补发因此对它们生效；请求可能已经发出的失败，以及分不清是连接还是响应阶段的请求超时，仍然是「结果不明」，不会补发。`@zhin.js/adapter` 新增 `createEndpointOperation({ singleAttempt })` 和 `endpointUnreachableError`，供单次请求、不自动重试的适配器使用。
