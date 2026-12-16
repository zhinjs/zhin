---
"@zhin.js/client": patch
---

Replace Tailwind v3.4 `size-*` and `ring-2` classes in `AdapterWorkbenchShell` / `AdapterAccountCard` / `AdapterEmptyGuide` with standard `h-* w-*` utilities and explicit inline dimensions, status dot positioning/styling, and soft selected-card elevation, and add explicit inline layout/positioning styles to `SecretInput` so avatars, status dots, icons, and reveal toggles never overflow or misposition when host Tailwind CSS omits utility classes.
