---
"@zhin.js/http": patch
---

编辑 Webhook 定时任务不再把密钥覆盖成 `***`：`schedule:list` 把 Authorization 等敏感请求头显示为 `***`，Console 编辑框原样回传后，`schedule:update` 现在把仍是 `***` 的敏感头当作「保持原值」，按请求头名（不区分大小写）取回任务里存的真实值；没有可保留的原值时报错，不再把占位符存成密钥。

同时：URL 换到别的站点（origin 不同）时，`***` 不会把原密钥带过去，需重新填写；`schedule:add` 拒绝把敏感头存成 `***`。
