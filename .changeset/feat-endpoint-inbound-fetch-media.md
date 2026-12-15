---
"@zhin.js/adapter": patch
"@zhin.js/core": patch
"@zhin.js/host-http": patch
"zhin.js": patch
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-wecom": patch
---

Add platform-agnostic `EndpointInboundMediaPort.fetchMedia` hook (`endpointFetchMedia`, `AdapterIndex.fetchInboundMedia`, `EndpointRuntime.fetchMedia`) and wire it into SSRF-safe `proxySafeMediaUrl` / `endpoint.proxy_media` with 10 MiB cap and magic-byte validation, plus authenticated media fetching for Slack (`files.slack.com` / `*.slack-files.com` / `files-origin.slack.com`), Lark (`open.feishu.cn` / `open.larksuite.com`), and WeCom (`qyapi.weixin.qq.com`).
