---
"create-zhin-app": patch
---

发版期间创建项目不再失败：同一次发布的 CLI、Agent 或适配器还没在 npm 上架时，安装前会提示并等待，上架后自动继续。
