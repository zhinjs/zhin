---
title: "@zhin.js/adapter-email"
package: "@zhin.js/adapter-email"
tier: Experimental
---

::: info 文档同步
本页由 [`plugins/adapters/email/README.md`](https://github.com/zhinjs/zhin/tree/main/plugins/adapters/email/README.md) 自动生成。请修改包内 README 后运行 `pnpm sync:adapter-docs`。
:::

<!-- sync-adapter-docs:sha256=b4766edfa80e458c -->

# @zhin.js/adapter-email

Zhin.js 邮件适配器（Plugin Runtime），通过 SMTP 发送和 IMAP 接收邮件，将邮箱作为聊天通道接入。

## 功能特性

- SMTP 邮件发送（基于 nodemailer）
- IMAP 邮件接收（基于 imap + mailparser）
- 定时轮询未读邮件
- TLS/SSL 加密连接
- 约定式 `defineAdapter` / `definePlugin`（无需 `usePlugin`）

## 安装

```bash
pnpm add @zhin.js/adapter-email
```

## Plugin Runtime

`EmailEndpoint` 组合实际 nodemailer SMTP 与 node-imap IMAP 连接，Client 自身拥有协议 IO 与取消；原始 `ParsedMail` 保留给入站事件。所属 `Adapter` 是账号期望状态与运行实例的唯一管理者，目录按实际内部身份路由。

- `@zhin.js/adapter` — 约定式 `adapters/email/index.ts`（`defineAdapter`）
- `@zhin.js/core` — `endpointSpec.events` 入站、`outboundMessageToken` 出站
- `zhin.js` — `plugin.ts`（`definePlugin`）
- 配置经插件 `schema.json` 落到顶层 `<instanceKey>`（`smtp` / `imap`）

入站：`endpointSpec.events.emit('message.receive', { conversation, message, content: text, sender, metadata })`（`conversation` 为 kind=private、id=发件人地址的 ConversationRef）
出站：`send({ conversation, payload })` → nodemailer（收件人取 `conversation.id`；payload 已由 gateway/core 渲染；无 segment-mapper）

## 前置条件

| 要求 | 说明 |
|------|------|
| **邮箱账号** | 可用的 SMTP 发信与 IMAP 收信账号 |
| **应用专用密码** | Gmail、Outlook 等常需应用密码 |
| **网络** | 出站可连 SMTP/IMAP 端口（465/587/993 等） |
| **`@zhin.js/http`** | 不需要；IMAP 轮询在适配器内完成 |

## 最小配置

```yaml
configVersion: 2
# zhin.config.yml（Plugin Runtime）
plugins:
  email: "@zhin.js/adapter-email"
email:
  endpoints:
    - id: my-email-bot
      smtp:
        host: smtp.example.com
        port: 465
        secure: true
        auth:
          user: bot@example.com
          pass: "${EMAIL_PASSWORD}"
      imap:
        host: imap.example.com
        port: 993
        tls: true
        user: bot@example.com
        password: "${EMAIL_PASSWORD}"
```

主配置 `plugins` 映射需引用 `@zhin.js/adapter-email`（`instanceKey: email`）。

### 可选 IMAP 字段

- `checkInterval`：轮询间隔（毫秒），默认 `60000`
- `mailbox`：默认 `INBOX`
- `markSeen`：默认 `true`

### 附件下载

`attachments.enabled: true` 时，入站邮件附件会落盘并把保存信息写入消息 metadata（`attachments: [{ filename, path, contentType, size }]`）：

- `downloadPath`：保存目录，默认 `./downloads/email`；每封邮件的附件存进其中独立的 `mail-*` 子目录，同名附件互不覆盖
- `maxFileSize`：单附件上限（字节），默认 10MB，超限跳过
- `allowedTypes`：允许的 MIME 类型白名单，不在列表内跳过

## Console 页面

在所属插件的 Console 页面管理账号：查看配置与运行状态，添加、编辑、启动、停止、替换或删除账号。首次修改启动账号前，管理员需确认迁移清单；保留原身份与历史。此后保存到 Host 运行时存储，不改启动配置或 `.env`，无需重启进程。

新增仅保存，需手动启动；运行账号的普通配置更新只重连该账号。身份变化走明确替换，新账号不会继承旧 Session 或登录状态。账号凭据变化先按平台实际只读接口核验；平台无法核验时需明确替换。空白或遮蔽的密码不会覆盖既有密码。

读取需要 `email:read`（`read` 级别，内置角色 `viewer` 及以上都有），写入需要 `email:write`（`operate` 级别，`operator` 及以上都有，绑定到本适配器的角色也算）；首次迁移还需管理员身份，见[插件权限的级别](https://zhin.js.org/console/#插件权限的级别)。无持久化存储时管理操作不可用，提交结果未知时先刷新核实，不重复提交。

SMTP 与 IMAP 的主机、账号、密码和连接参数分项填写；两种协议配置均必填。密码更新只做认证核验，不发送或读取邮件。

## 故障排查

| 现象 | 排查 |
|------|------|
| IMAP 连接失败 | 主机/端口/TLS；是否需应用专用密码 |
| 收不到新邮件 | `checkInterval` / `mailbox`；确认 `open()` 后才准入入站 |
| SMTP 发送失败 | `secure` 与端口匹配；发信地址与 `auth.user` 一致 |
| 重复处理邮件 | `markSeen: true`；避免多实例轮询同一邮箱 |

建议使用环境变量存储邮箱密码，勿提交到版本库。

## 文档链接

- [Email 适配器文档](https://zhin.js.org/adapters/email)
- [适配器概览](https://zhin.js.org/adapters/)

## 许可证

MIT License
# 富文本邮件与适用边界

SMTP 与 IMAP 均支持可选 `serverName`：例如连接 `host: 127.0.0.1` 的 TCP 测试代理时，分别设 `smtp.serverName: smtp.example.com`、`imap.serverName: imap.example.com` 为原始邮件服务域名。它们映射 [Nodemailer `tls.servername`](https://nodemailer.com/smtp) 与 [node-imap `tlsOptions.servername`](https://github.com/mscdex/node-imap)，保留 SNI、证书链及域名校验，不提供关闭证书校验的开关。正常直连无需填写。验收 example 可通过 `EMAIL_SMTP_SERVER_NAME` / `EMAIL_IMAP_SERVER_NAME` 配置，不会自动改写已有环境文件。

canonical `markdown` 保留到 SMTP Endpoint，生成 `text/plain` 与 `text/html` 双正文。支持标题、粗体、斜体、删除线、行内/围栏代码、单层有序/无序列表、引用和 HTTP(S) 链接；原始 HTML 在 Markdown 内按文字转义，不声称完整 CommonMark/GFM 支持。普通文本同样经过 HTML 转义。

canonical `share` 呈现标题链接、说明及纯文本 URL，链接地址保真；平台专属媒体/应用分享元数据明确拒绝。`image` 使用唯一 CID 内联附件，保留文字—图片—文字顺序，纯图片邮件也生成 HTML 正文；URL/path/base64 可用，其他媒体仍作为普通附件。无法解析的媒体及平台不透明文件 ID 在 SMTP 请求前拒绝，避免只发正文却返回成功。

适配器声明 `html: direct`，统一链路将 canonical `html` 直接交给 Endpoint，作为邮件 HTML 正文，并生成纯文本正文供不支持 HTML 的邮件客户端使用。JSX 回复经 Core 序列化后也走这条路径；canonical `markdown` 同样支持富文本邮件。

Email 没有机器人按钮点击回调传输，`keyboard`/`action` 直接调用 Endpoint 会返回 `unsupported_operation`、`not_sent`。平台能力仍声明 `interactive: text`；验收按钮应标记不适用，不以文本降级或 SMTP messageId 认定可点击交互通过。

本地 MIME 回归使用 nodemailer 的 stream transport 与 mailparser，验证 multipart/related、CID 和解析后的正文/附件；未发送真实邮件，最终显示仍需收件端实机观察。实现遵循 [Nodemailer 内嵌图片](https://nodemailer.com/message/embedded-images) 与 [附件契约](https://nodemailer.com/message/attachments)。

### 入站恢复与去重边界

IMAP 生命周期与重连由 `createEndpointLifecycle` 管理；停止可结束等待 ready 的启动，旧连接与旧 fetch 的迟到回调不能进入新连接。轮询锁覆盖邮件解析与运行时分发，同实例按 mailbox、UIDVALIDITY、UID 去重（完成记录最多 10,000 封、24 小时；满载拒绝新 admission），同 UID 在飞处理共享结果，处理失败允许下一次轮询重试。UIDVALIDITY 变化或端点停止会清空记录；无 UIDVALIDITY 不推断跨连接 UID 身份。

`markSeen: true` 在 IMAP fetch 时设置已读，而不是业务成功后确认，因此业务失败后不保证自动重取；重试验收可设置 `markSeen: false`，仍需业务自身幂等。实例缓存不提供跨进程重启去重，重启后同一未读邮件可能再次触发命令。SMTP 结果不明时不自动重发，避免服务端已接受 DATA 后重复邮件。

本地 MIME 测试验证 Markdown 的 HTML/纯文本、share 标题描述地址及 CID 内嵌图片；这不等同于真实邮箱服务与客户端互通验收。

24 小时缓存只是短期防重：`markSeen: false` 下仍保持未读的同封邮件，缓存过期后会再次分发；不是“同封永不重复”。要长期保留未读但避免重复，应另行设计带 UIDVALIDITY 的已完成 UID 区间与失败空洞，并在 Host 持久化，不能用无限实例 Map 替代。

SMTP 出站只有目标地址完整接受、无 rejected/pending 且返回非空 Message-ID 才报告发送成功；仅有 Message-ID 或部分接受归为 `delivery_unconfirmed`（可能已有副作用，不重试）。明确 SMTP 4xx/5xx 拒绝归为 `platform_rejected`，原始响应与凭据不进入诊断。成功指 SMTP relay 接受，不代表邮件已送达收件箱或已读。自定义 SMTP transport 也需返回 accepted/rejected 证据。

canonical `reply` 当前未映射 `In-Reply-To`/`References`；发送前明确返回 unsupported，而非丢弃引用后发送邻接文字。邮件协议本身支持线程，此处是当前适配器实现边界。
