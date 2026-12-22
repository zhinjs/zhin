---
"@zhin.js/gateway": patch
"@zhin.js/cli": patch
"zhin.js": patch
---

`pnpm dev` (`zhin start --foreground --watch source`) no longer retries a bot that cannot start: it names the problem once, waits, and starts again when a source or configuration file is saved. The Console setup link is printed last, a taken port and a stale control socket say what to do, and internal JSON lines no longer appear in interactive terminals.
