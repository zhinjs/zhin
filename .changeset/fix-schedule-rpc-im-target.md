---
"@zhin.js/host-http": patch
---

Normalize Console/legacy `context.target` payloads in `schedule:add` and `schedule:update` RPCs into canonical `IMDeliveryTarget` (`{ channel: 'im', scene: { platform, endpointKey, sceneId, kind, ... } }`) and ensure `deliveryForbidden` resolves endpoint identity across both raw and normalized target shapes.
