---
"@zhin.js/host-http": patch
"@zhin.js/core": patch
---

Log why a Console send failed: the `endpoint.send_message` RPC now writes `console_message_send_failed` (adapter, endpoint, target, code, reason, error and its cause) like the HTTP route, and the outbound delivery runtime logs `outbound_endpoint_error` when an endpoint throws a plain error that becomes an unknown delivery. Before, such failures showed 「发送结果未知」 in the Console with nothing in the log.
