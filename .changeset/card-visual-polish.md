---
"@zhin.js/components": patch
"@zhin.js/command": patch
---

Upgrade C-end IM card visual polish, dark/midnight themes, white-label brand skins, and high-density layout primitives:
- Refine `@zhin.js/components` default typography stack, top accent strip on `Card`, pill styling on `Badge` and `CardHeader` badges, tabular numerals on `StatChip`, and rounded inline code chips in `MarkdownView`.
- Add built-in `DARK_CARD_THEME`, `DARK_THEME`, `MIDNIGHT_CARD_THEME`, `MIDNIGHT_THEME`, `createCardTheme({ mode, accent, brandName, brandTagline, overrides })`, and `CardFooter`.
- Add high-density C-end primitives: `KvGrid` (2/3-column symmetric key-value grid), `Section` (`variant="panel"`, `dotColor`, `extra`), `CardHeader` (`avatar`, `statusDot`), `StatChip` (`align="center"`, `valueFirst`), `MetricBlock` (`layout="stacked"`, `gradient`, `detailLeft`/`detailRight`), and `CardCanvas` (`accentBar`).
- Polish `command-menu` with system CJK font stack, subtle `backdrop-filter` glass surfaces, tabular numbers, and optional white-label `appearance.signature`.
