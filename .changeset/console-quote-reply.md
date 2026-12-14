---
'@zhin.js/im-contract': patch
'@zhin.js/adapter': patch
'@zhin.js/core': patch
'@zhin.js/console-protocol': patch
'@zhin.js/host-http': patch
'@zhin.js/agent': patch
'zhin.js': patch
---

Console quote becomes a native quote-reply where the platform has one.

- `EndpointKindCapabilities.quote` (optional): the Endpoint sends a canonical `reply` segment as its native quote-reply in that conversation kind (`messaging.quote`).
- Endpoint rows (`ImRuntime.endpoints.list()` / `get()`, Console `endpoint.list` / `endpoint.info`) carry `kinds: { private?, group?, channel?: { quote } }` (`ConsoleEndpointKindFeatures`).
- `endpoint.send_message` and `RuntimeEndpointSendInput` take an optional `replyTo: { messageId }`. The Host puts a `reply` segment in front of the content only where the Endpoint declares `messaging.quote` for that kind; elsewhere the send fails with `outbound_unsupported` before anything reaches the platform. Content that already has a `reply` segment plus `replyTo` is refused (`invalid_payload`). The send still goes through the outbound renderer, middleware and Endpoint.
- Scheduled-task notifications now honour their saved `quoteId` (it was stored but never sent): it becomes a quote-reply where the Endpoint has one, and is left out elsewhere instead of failing the notification.
