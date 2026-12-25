---
"@zhin.js/agent": patch
"@zhin.js/gateway": patch
"@zhin.js/cli": patch
"zhin.js": patch
---

fix(ai): AI can be set up from the Console alone. Installing `@zhin.js/agent` (Console or `zhin install`) now adds the AI stack, its Features and an `ai` section instead of failing with "is a Feature package"; `/key/prepare` takes `replace: true` so a mistyped or rotated API key can be replaced after confirmation; a model service with missing or invalid options (e.g. no `baseUrl`) is refused with 400 and the option's path instead of 503
