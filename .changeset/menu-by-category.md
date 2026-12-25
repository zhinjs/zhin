---
"@zhin.js/command": patch
"@zhin.js/kernel": patch
"@zhin.js/core": patch
"zhin.js": patch
"@zhin.js/plugin-60s": patch
"@zhin.js/plugin-group-suite": patch
---

群里发「菜单」时按分类列出插件的中文名和能直接发送的词，不再是英文实例名：

- `菜单 石头剪刀布`、`菜单 游戏`、`菜单 小游戏` 都能打开对应内容；重启、认领、绑定、拉黑、角色、功能开关、语言这类维护指令只在私聊的菜单里出现。
- 60 秒 API（菜单里改叫「每日资讯」）、群管套件补上中文说法（查天气、微博热搜、今日发言等），原来的指令照常可用。
- 指令定义新增可选的 `menu: 'private' | 'detail'`，只影响菜单展示；自定义菜单的页面模型里，插件多了 `label`、`category`、`phrases`、`commandTotal`。
- 内容少时菜单图片不再留大片空白。
- `翻译 hello world` 翻译整句，不再把第二个词当成目标语言；最后写语言代码（如 `en`、`ja`）时照旧指定译文语言。
