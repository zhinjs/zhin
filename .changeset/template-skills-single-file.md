---
"create-zhin-app": patch
---

脚手架自带的 插件技能不再要求 `plugin.ts` 必须默认导出 `definePlugin()`：顶层直接写 `command('hello', fn, opts)` 的单文件插件同样合规（包名带点时仍需写 `definePlugin({ name })`），AI 不会再把它当成缺陷改掉。
