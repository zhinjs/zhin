---
'@zhin.js/core': patch
'@zhin.js/plugin-rss': patch
'@zhin.js/plugin-reminder': patch
---

RSS 推送和命令回复里的订阅源标题、条目、错误信息，以及提醒插件（聊天提醒和 Console 管理员提醒）的提醒正文，改为按不可信内容（`untrustedContent`）字面量发送：其中的 `${process…}`、`${os…}` 等写法不再被出站模板展开。不可信内容里扩展段、转发节点的字符串字段如果带 CQ 码（`[CQ:…]`），现在会被拒绝并替换为提示，避免 OneBot 实现把字符串 `content` 当 CQ 码解析、绕过媒体来源检查。
