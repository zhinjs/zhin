---
"@zhin.js/plugin-music": patch
---

fix(music): 给音乐平台的所有网络请求加 10 秒超时（含读响应体）。接口卡住时点歌、选歌、扫码登录不再要等约 5 分钟，而是回复「请求 xxx 超时（10 秒无响应），请稍后再试」；搜索超时或连不上时不再误报「未找到相关歌曲」。`searchMusic` 失败时返回 `{ success: false, error }`。
