---
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-qq": patch
"@zhin.js/adapter-discord": patch
"@zhin.js/adapter-telegram": patch
"@zhin.js/adapter-lark": patch
"@zhin.js/adapter-kook": patch
"@zhin.js/adapter-satori": patch
"@zhin.js/adapter-napcat": patch
"@zhin.js/adapter-milky": patch
"@zhin.js/adapter-icqq": patch
"@zhin.js/adapter-onebot-events": patch
---

补齐各平台的消息表情回应（发送、接收、取消），值与 Console 选择器一致：Slack 表情名与 Unicode 互转；官方 QQ 频道消息回应（订阅 GUILD_MESSAGE_REACTIONS）；Discord 接收回应与取消；Telegram 发送/接收（订阅 message_reaction）；飞书发送/接收/取消（im.message.reaction.created_v1 / deleted_v1）；KOOK 发送/取消；Satori 接收；NapCat（set_msg_emoji_like）与 Milky（send_group_message_reaction / group_message_reaction）群回应；OneBot11 接收 NapCat、Lagrange 格式的回应通知。QQ 系适配器共享 QQ 表情回应清单。
