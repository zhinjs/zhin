---
"@zhin.js/agent": patch
---

fix(agent): model requests, sign-in and model discovery of Host accounts use `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` again on Node.js; since the operation-owned provider runtime they connected directly unless Node ran with `NODE_USE_ENV_PROXY=1`. Local model servers (loopback, private IPs, host names without a dot, `.local`, `.internal`) are still reached directly
