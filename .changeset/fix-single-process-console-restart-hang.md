---
"zhin.js": patch
---

Fix `--single-process` / `--standalone` Console restart hanging after retiring the old generation by tearing down cleanly within the shutdown budget and re-bootstrapping a fresh instance in-process (while preserving dual-process gateway-supervised restart and unsupervised programmatic stop behavior).
