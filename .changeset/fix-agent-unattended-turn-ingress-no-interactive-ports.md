---
"@zhin.js/agent": patch
---

Fix unattended `TurnIngress` construction in `SceneEventIngress.wakeScene` (and guard unattended `TurnRequest`/`ActorTurn` paths) so unattended turns never pass interactive ports (`reply`, `approval`, `question`) to `createTurnIngress()`, preserving non-interactive outbound delivery.
