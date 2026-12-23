---
"@zhin.js/components": patch
"@zhin.js/command": patch
---

Upgrade C-end IM card visual polish and white-label theming:
- Refine `@zhin.js/components` default typography stack, top accent strip on `Card`, pill styling on `Badge` and `CardHeader` badges, tabular numerals on `StatChip`, and rounded inline code chips in `MarkdownView`.
- Add built-in `DARK_CARD_THEME`, `DARK_THEME`, `createCardTheme({ mode, accent, brandName, brandTagline, overrides })`, and `CardFooter` for one-line dark mode and white-label brand skinning.
- Polish `command-menu` with system CJK font stack, subtle `backdrop-filter` glass surfaces, tabular numbers, and optional white-label `appearance.signature`.
