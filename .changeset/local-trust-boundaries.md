---
"@zhin.js/http": patch
"@zhin.js/gateway": patch
"@zhin.js/mcp": patch
"@zhin.js/a2a": patch
---

Credential-free local access no longer extends to web pages from other origins: before the first owner exists, the Host also checks the request's `Origin` and `Host` (local names and `http.corsOrigins` are accepted), and adapter sockets check `Origin`, and MCP and A2A check both. Login throttling counts password checks that are still running.
