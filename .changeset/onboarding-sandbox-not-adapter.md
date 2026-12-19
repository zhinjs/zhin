---
"@zhin.js/gateway": patch
"@zhin.js/scaffold-wizard": patch
"@zhin.js/cli": patch
---

fix(gateway): onboarding 的「连上聊天渠道」（adapters）步骤不再把 Sandbox 当成已配置的真实渠道。新项目只装了 Sandbox 时，网关首次读取 onboarding 状态不会再自动把 adapters 记为 done；`zhin setup` 只选 Sandbox 时也不再把该步骤写成 done。适配器目录新增 `simulated` 标记区分本地模拟渠道。
