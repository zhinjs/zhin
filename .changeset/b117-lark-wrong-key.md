---
"@zhin.js/adapter-lark": patch
---

飞书 / Lark 加密回调：用错的 Encrypt Key 解密时，约 1/256 的概率会恰好通过 PKCS#7 填充校验、得到一串乱码。`decryptLarkEvent` 现在要求解密结果是 JSON 对象，否则一律报 `Lark event could not be decrypted`，不再把乱码交给后续解析。
