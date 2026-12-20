---
'@zhin.js/core': patch
'@zhin.js/adapter': patch
'@zhin.js/console-protocol': patch
'@zhin.js/adapter-dingtalk': patch
'@zhin.js/adapter-discord': patch
'@zhin.js/adapter-email': patch
'@zhin.js/adapter-github': patch
'@zhin.js/adapter-kook': patch
'@zhin.js/adapter-lark': patch
'@zhin.js/adapter-line': patch
'@zhin.js/adapter-milky': patch
'@zhin.js/adapter-napcat': patch
'@zhin.js/adapter-onebot11': patch
'@zhin.js/adapter-onebot12': patch
'@zhin.js/adapter-satori': patch
'@zhin.js/adapter-slack': patch
'@zhin.js/adapter-telegram': patch
'@zhin.js/adapter-wechat-mp': patch
'@zhin.js/adapter-wecom': patch
'@zhin.js/adapter-weixin-ilink': patch
---

消息段在不支持的平台逐级降级，不再整条拒发或显示成 `[card]`：适配器用新的 `segments.unsupported` 声明平台没有形式的段，核心把它换成能发的最接近形式（音乐分享 → 封面图 +「🎵 歌名 - 歌手」+ 链接，卡片 → 封面图 + 正文，视频/语音 → 文件 → 链接文字，转发 → 逐行文字，@/表情/骰子 → 文字，引用省略），`rendering.fallbacks` 带 `segment_degraded`。Telegram、KOOK、邮件、OneBot11、钉钉的分享遇到音乐/应用字段不再拒发；NapCat 支持发文件段。新增 `segmentFallbackText()` 供适配器编码器兜底。
