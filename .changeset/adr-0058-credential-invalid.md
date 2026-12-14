---
"@zhin.js/core": patch
"@zhin.js/console-protocol": patch
---

ADR 0058 P5: an account whose adapter declares `login: { mode: 'credential' }` and whose last start was refused as an authentication failure (`lastError.category === 'auth'`) now carries `loginFailure: { code: 'credential_invalid', next: 'relogin' }` on its endpoint row, so the Console can tell the person to fix the configured token instead of waiting for a login step.
