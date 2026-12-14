---
"@zhin.js/adapter-sandbox": patch
---

修复 Sandbox 会话工作区布局：
- 消息列表改为占满聊天面板全宽并与顶部栏、输入框对齐，单条消息气泡保持舒适的最大宽度（`min(calc(100% - 44px), 76%, 760px)`），内联历史错误提示条同步按全宽对齐。
- 修复工作区根容器高度超出 Console 外壳导致的双滚动条问题，按宿主容器剩余高度自适应且 `min-height: 0; overflow: hidden`。
- 精简空状态引导文案。
