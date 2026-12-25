---
"@zhin.js/a2a": patch
"zhin.js": patch
---

fix(a2a): the remote mailbox accepts the credentials its documentation names (`a2a.token` and Console API tokens with `a2a.access`), so peers can be given a `token`; `mailbox.secret` keeps working as Bearer and peers without a `token` are named in a startup warning. Upgrade the receiving Host before giving its peers a `token`. Replay protection now lasts for the whole timestamp window and survives hot reloads and restarts (`.zhin/a2a-mailbox-nonces`), a peer with its own `secret` is no longer sent this Host's one (if you configured such a peer without a `token`, rotate `a2a.mailbox.secret`), and an over-nested envelope is answered with 400. `verifyMailboxEnvelope` no longer trims a plain `Set` passed as `seenNonces`; pass an `A2AMailboxNonceCache` for a bounded one
