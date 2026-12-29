---
"@zhin.js/adapter-slack": patch
"@zhin.js/adapter-dingtalk": patch
"@zhin.js/adapter-wecom": patch
---

Slack 的 Bot Token、钉钉（webhook 模式）的 AppKey / AppSecret、企业微信的 CorpID / Secret 填错或失效时，账号启动失败现在归为「凭据被拒绝」，Console 账号行会提示重新填写凭据，不再只显示未知错误。
