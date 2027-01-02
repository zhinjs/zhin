---
"zhin.js": patch
"@zhin.js/runtime": patch
---

Console 的「需要你处理」、插件页和插件相关接口不再显示服务器上的绝对路径：项目内的文件显示相对路径（`./plugins/…`），项目外的只显示文件名。插件循环依赖的报错改为列出插件包名。
