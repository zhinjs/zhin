---
'zhin.js': patch
---

**Console 发消息接口只收字符串和消息段**：`POST /api/message/send`（`zhin send`）和 Console RPC `endpoint.send_message` 的 `content` 现在只接受字符串、canonical Segment（`{ type, data }`）及其数组，带 `$content` / `$jsx` 标记的对象（`zhin.raw-content/1` 原始负载、组件调用、伪造的 JSX 元素）一律以 400 / 错误拒绝，不再绕过渲染器直接交给出站中间件和 Endpoint，也不能借此以任意 props 调用已注册组件。通过校验的内容按 `untrustedContent`（来源 `console:send`）投递：媒体只能是 http(s) 链接、限长的内联数据或平台文件令牌，不能引用宿主机本地文件；文本里的 `${…}` 模板路径不再展开。
