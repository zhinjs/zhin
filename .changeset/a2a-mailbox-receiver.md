---
"@zhin.js/a2a": patch
---

fix(a2a): remote mailbox envelopes now name the Host they are addressed to; an envelope addressed to one Host is not valid on another that shares its `a2a.mailbox.secret`. Nothing to configure; the first contact with a Host takes one extra round trip. Older and newer versions keep interoperating, but the check needs both sides to be upgraded, so upgrade every Host that shares a secret
