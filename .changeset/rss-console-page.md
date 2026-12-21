---
"@zhin.js/client": patch
"@zhin.js/console-contract": patch
"@zhin.js/plugin-rss": patch
---

RSS Console page: subscription health (fetch / delivery failures), latest article, edit (rename / move conversation), check one feed now, read-only list of administrator subscriptions. Adding a subscription from the Console now reads the feed first, keeps old posts from flooding the chat and respects the per-conversation limit. Declarative pages gain badge `labels`, line-broken expanded rows, a "Save" submit button on row edit dialogs and a non-wrapping actions column.
