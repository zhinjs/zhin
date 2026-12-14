---
'zhin.js': patch
---

**Console 发消息接口只收字符串和消息段**：`POST /api/message/send`（`zhin send`）和 Console RPC `endpoint.send_message` 的 `content` 现在只接受字符串、canonical Segment（`{ type, data }`，`type` 限 text / at / mention / face / image / video / audio / record / file）及其数组，`node` / `forward` / `json` 等容器或平台扩展段同样拒绝，带 `$content` / `$jsx` 标记的对象（`zhin.raw-content/1` 原始负载、组件调用、伪造的 JSX 元素）一律以 400 / 错误拒绝，不再绕过渲染器直接交给出站中间件和 Endpoint，也不能借此以任意 props 调用已注册组件。通过校验的内容按 `untrustedContent`（来源 `console:send`）投递：媒体只能是 http(s) 链接、`data:` URL / `base64` 字段这类限长内联数据或平台文件令牌（OneBot 风格的 `base64://` 不再放行），不能引用宿主机本地文件；文本里的 `${…}` 模板路径不再展开。
