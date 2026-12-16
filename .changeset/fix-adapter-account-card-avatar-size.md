---
"@zhin.js/client": patch
---

Replace Tailwind v3.4 `size-*` and `ring-2` classes in `AdapterWorkbenchShell` / `AdapterAccountCard` / `AdapterEmptyGuide` with standard `h-* w-*` utilities and explicit inline dimensions, status dot styling, and soft selected-card elevation so avatars and icons never overflow when host Tailwind CSS omits `size-*`.
