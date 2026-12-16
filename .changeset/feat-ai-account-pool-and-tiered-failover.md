---
"@zhin.js/ai": patch
"@zhin.js/agent": patch
---

Support ordered service-level account pools (`ProviderAccount.priority`) and 4-bucket account-vs-service failover:
- Account-level failures (`401` credential rejection, `402` billing, `quota_exhausted`, and `429` `rate_limit` when a healthy sibling account exists on the same service) cool down only the failed `[accountId, model]` and step through ordered sibling accounts on the same service before falling back to another service/model.
- Service/model-level outages (`5xx` `server`, `network`, repeated `timeout`, `no_response`) skip remaining sibling accounts on the same service + model and jump directly to the next configured fallback service/model.
