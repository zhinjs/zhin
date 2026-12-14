---
"@zhin.js/client": patch
"@zhin.js/adapter-dingtalk": patch
"@zhin.js/adapter-discord": patch
"@zhin.js/adapter-email": patch
"@zhin.js/adapter-icqq": patch
"@zhin.js/adapter-ipad-wechat": patch
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-line": patch
"@zhin.js/adapter-qq": patch
"@zhin.js/adapter-sandbox": patch
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-wecom": patch
"@zhin.js/process-monitor": patch
"@zhin.js/plugin-calendar": patch
"@zhin.js/plugin-content-moderation": patch
"@zhin.js/plugin-lottery": patch
---

Fix 6 console and plugin workbench page bugs:

- Wrap `plugin.<id>.*` RPC payloads in `{ data }` via `pluginRpc` in `ipad-wechat` workbench so all account mutations succeed.
- Add `referrerPolicy="no-referrer"` to external `<img>` tags in `AdapterConsolePage` (with `onError` monogram fallback) and Sandbox media/card segments.
- Eliminate double-polling across `icqq`, `process-monitor`, `calendar`, `lottery`, and `content-moderation` workbenches.
- Guard read-only/permission banners with `hasLoaded && !loadError` across 8 adapter workbenches so initial load and RPC errors do not display misleading permission banners.
- Route Sandbox HTTP requests through `@zhin.js/client`'s `apiFetch`/`resolveApiUrl` and preserve reverse-proxy base path prefixes in `buildSandboxWebSocketUrl`.
- Guard async fetches with monotonic sequence counters and unmount invalidation in `WorkroomRunsPage`, `TraceArchivePage`, `DiscordWorkbench`, `QqWorkbench`, and `icqq` workbench.
