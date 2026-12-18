---
"@zhin.js/adapter": patch
"@zhin.js/core": patch
"@zhin.js/runtime": patch
---

Harden adapter, core, and runtime lifecycle boundaries:
- `@zhin.js/adapter`: replace boolean `#reconnectRunning` with a monotonic `#activeReconnectToken` in `EndpointLifecycle` so rapid `stop()` → `start()` never wedges permanently in `'reconnecting'`.
- `@zhin.js/runtime`: escalate `ProcessTransport.close()` from `SIGTERM` to `SIGKILL` after a 2s grace timer; clean up pending timers on synchronous `transport.send()` failure; and guard `#handleHostCall` against closed transports to prevent unhandled rejections.
- `@zhin.js/core`: hook `gate.onDeactivate(unregister)` for `ImRuntime` interactive handlers to prevent generation-reload leaks; and forward `operationSignal` into `InboundDeduper.arbitrate()` so stopping Room endpoints drain immediately without stealing takeover from live members.
