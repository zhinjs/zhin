---
"@zhin.js/logger": patch
"@zhin.js/gateway": patch
"@zhin.js/core": patch
---

Mask more secrets in logs: values that span several lines (objects and arrays printed by `util.inspect`, YAML block scalars), also when the gateway captures them line by line; `EncodingAESKey` / `encrypt_key`; and `--token SECRET`. Browsing the `SystemLog` table with `db:select` masks rows stored before masking existed, and filters or sorts on log text leave those rows out so they cannot be used to guess a secret. `@zhin.js/logger` adds `maskLogChunk()` for line-by-line input.
