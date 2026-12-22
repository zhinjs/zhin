---
"@zhin.js/kernel": patch
"zhin.js": patch
"@zhin.js/adapter-icqq": patch
"@zhin.js/process-monitor": patch
"@zhin.js/plugin-60s": patch
"@zhin.js/plugin-bilibili": patch
"@zhin.js/plugin-calendar": patch
"@zhin.js/plugin-earthquake": patch
"@zhin.js/plugin-group-suite": patch
"@zhin.js/plugin-ledger": patch
"@zhin.js/plugin-link-poster": patch
"@zhin.js/plugin-lottery": patch
"@zhin.js/plugin-reminder": patch
"@zhin.js/plugin-repeater": patch
"@zhin.js/plugin-rss": patch
"@zhin.js/plugin-short-url": patch
---

Make the official plugins survive offline accounts and stalled services. Proactive pushes that find their account offline are kept and delivered once it is back (`DeliveryRetryQueue` and `isOfflineDeliveryError`, new in `@zhin.js/kernel` / `zhin.js`); reminders and administrator RSS tasks stay scheduled instead of failing. Calendar, lottery and process-monitor requests are bounded in time. `b23.tv` links produce posters again, clean restarts are no longer counted as crashes, the repeater and keyword replies no longer swallow commands, and 60s failures tell the user the reason.
