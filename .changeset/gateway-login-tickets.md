---
'@zhin.js/gateway': patch
'@zhin.js/console-protocol': patch
'@zhin.js/runtime': patch
'@zhin.js/agent': patch
---

feat(gateway): trusted login tickets. `console.loginTickets.issuers` lists issuers whose short-lived signed tickets (compact JWT: EdDSA, ES256, RS256 or HS256) sign in to an existing Console account through `POST {base}/auth/ticket`. The configured key fixes the algorithm, `iss` / `aud` / `exp` / `iat` / `jti` are required, each ticket works once (used ones are kept in `.zhin/gateway.db` until they expire), `sub` maps to a username (or through `subjects`), and permissions still come from that account's role bindings. Every exchange is audited as `auth.ticket` with the refusal reason; refusals all answer the same 401 and are rate-limited per IP. Agent self-change treats `console.loginTickets` as security-sensitive.
