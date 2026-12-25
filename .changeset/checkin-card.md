---
"@zhin.js/plugin-group-suite": patch
"@zhin.js/adapter-icqq": patch
"@zhin.js/adapter-onebot11": patch
---

签到成功回复一张图卡：头像、今天第几个签到、这次得了多少积分、当前积分和连续天数。平台不支持图片或没有安装渲染器时，照旧回复文字。中文提示里的签到指令显示为「签到」，`checkin` 照常可用。

icqq 和 OneBot v11 适配器收到消息时带上发送者的 QQ 头像地址。
