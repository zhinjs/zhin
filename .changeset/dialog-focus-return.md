---
"@zhin.js/ui": patch
---

弹窗和抽屉（`DialogContent`、`SheetContent`、`ConfirmDialog`）关闭后，键盘焦点回到打开它的按钮；从菜单项打开的，回到菜单按钮。以前用 `open` 状态打开、没有 `DialogTrigger` 的弹窗关闭后焦点会丢到页面开头。自定义的 `onCloseAutoFocus` 仍然优先。
