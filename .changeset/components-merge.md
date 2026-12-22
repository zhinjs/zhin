---
"@zhin.js/components": patch
"zhin.js": patch
"create-zhin-app": patch
"@zhin.js/cli": patch
"@zhin.js/core": patch
"@zhin.js/kernel": patch
"@zhin.js/command": patch
"@zhin.js/gateway": patch
"@zhin.js/plugin-link-poster": patch
"@zhin.js/adapter-satori": patch
---

`@zhin.js/html-renderer` and `@zhin.js/tailwind` are merged into `@zhin.js/components` as the `/html` and `/tailwind` subpaths, with unchanged exports.

**Action needed if you installed `@zhin.js/html-renderer`:** the native engine `@pixel.js/shotium` is now an optional peer of `@zhin.js/components`. Replace the old dependency with `pnpm add @zhin.js/components@latest @pixel.js/shotium` (earlier `@zhin.js/components` releases have no `/html`); without the engine, outbound HTML falls back to text. The instance logs a warning at startup when it still finds the old package, `zhin doctor` asks for the two new packages (`--fix` writes them), and `zhin doctor` / `zhin migrate` list both old packages with the imports to rewrite.
