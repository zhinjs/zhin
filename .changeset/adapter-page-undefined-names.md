---
"@zhin.js/adapter-icqq": patch
"@zhin.js/adapter-satori": patch
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-weixin-ilink": patch
---

修复适配器页面引用未定义的名字而报错的问题：Satori 的 WebSocket 账号没有单独配置心跳间隔时，页面可以正常打开；微信 iLink 账号等待扫码时页面不再崩溃，账号卡片菜单里的「测试」恢复可用，「编辑」按编辑模式打开；Slack 账号卡片菜单里的「连通性诊断」和「进入聊天」恢复可用；ICQQ 的「全部写回配置文件」不再引用未定义的账号列表。
