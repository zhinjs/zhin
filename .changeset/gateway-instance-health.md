---
'@zhin.js/gateway': patch
'@zhin.js/console-protocol': patch
---

Add `GET {base}/gateway/health` (`status.view`): the deployment's health as the gateway sees it, answered by the gateway itself so it also works while the instance is down. It folds the instance process (state, PID, uptime, recent restarts, last failure), every bot account's state and the latest memory sample into `ok` / `degraded` / `down` (HTTP 200 / 200 / 503), using the same rules as `gateway.alerts`: an account counts as offline after `gateway.alerts.offlineAfter`, memory once the `gateway.memoryAlert` alert is raised. Meant for monitoring and control planes that poll many deployments; `/pub/health` and `/pub/ready` are unchanged.
