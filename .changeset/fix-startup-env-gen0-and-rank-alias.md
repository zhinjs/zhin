---
"zhin.js": patch
"@zhin.js/plugin-group-suite": patch
---

- `zhin.js`: fall back to `hostEnvironment` in `currentEnvironment()` while `host.runtime.snapshot.generation === 0` so initial startup handoff account environment resolution does not call `snapshots.acquire()` before generation 1 is published.
- `@zhin.js/plugin-group-suite`: add `'排行榜'` as a Chinese alias for the `rank` command alongside `'checkin rank'` and `'积分排行'` (without colliding with `game-hub`'s `'排行'`).
