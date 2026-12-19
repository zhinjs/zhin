---
"@zhin.js/agent": patch
---

Agent 拼系统提示（编排段、压缩段）时不再每轮同步读 prompt 文件：包内默认 prompts 首次读后常驻缓存；工作区 `prompts/*.md` 每轮只做一次不抛错的 `stat`，文件新建、修改、删除后下一轮即生效，未变化时复用缓存内容，也不再为缺失文件抛出并吞掉 ENOENT。
