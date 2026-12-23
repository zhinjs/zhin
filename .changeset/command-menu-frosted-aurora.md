---
"zhin.js": patch
"@zhin.js/command": patch
"@zhin.js/plugin-group-suite": patch
---

- Default `prepareHtmlRendererHost` to `scale: 2` (2x Retina clarity) when not explicitly configured, making all production IM cards crisp on mobile screens.
- Redesign `renderCommandMenu` (help card) into a high-density 3-column frosted-glass Aurora layout (`780px` width) matching `@zhin.js/components`, with rainbow gradient icons and responsive mobile breakpoints.
- Fix `stats-card` right-side blank margin by aligning `width` with `CARD_WIDTH` (`480px`), add text fallback, sanitize blank nicknames in stats leaderboards, and render frosted-glass cards (with text fallback) for `stats`, `stats rank`, `stats week`, and `mystats`.
