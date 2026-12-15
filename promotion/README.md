# 推广发布通道

推广前就绪清单里定下的发布方式：只维护一份中文 Markdown 推广稿（`posts/`），有官方接口的渠道由
`.github/workflows/promote.yml`（只能手动触发）发布，没有接口的平台在维护者浏览器里已登录的账号上发布。

推广门槛达成前只运行 `check`（校验凭据）或 `draft`（存草稿），不运行 `publish`。

## 接口渠道

| 渠道 | 需要的配置 | check | draft | publish |
| --- | --- | --- | --- | --- |
| 博客园 | secrets `CNBLOGS_BLOG_APP`、`CNBLOGS_USER`、`CNBLOGS_TOKEN`（后台「设置 → 其他设置 → MetaWeblog 访问令牌」） | 校验令牌 | 存为后台草稿 | 公开发布 |
| Gitee 镜像 | secret `GITEE_TOKEN`、variable `GITEE_REPO`（如 `zhinjs/zhin`，需先在 Gitee 建好空仓库） | 用只读 API 校验令牌和仓库 | 同 check | 从 main 推送 main 和 tags |

没配置的渠道会跳过并给出 warning，不会让整个工作流失败。

GitHub Release、npm 和官网由现有的发版与文档部署流水线负责；QQ 群等自有社区用 Zhin 机器人自己推送公告。

## 浏览器渠道

掘金、知乎、CSDN、思否、V2EX、开源中国、B 站专栏、个人公众号没有公开的发文接口，发布时在维护者浏览器里已登录的账号上逐个发：

- 发布前维护者审一次定稿和平台列表；
- 验证码、二次验证、登录过期只能维护者本人处理，遇到就先跳过该平台；
- 每个平台只发一篇，按版块规则选分区（V2EX 用「分享创造」）。

本地调试博客园通道：`node scripts/promote/cnblogs.mjs check`（需要上面三个环境变量）。

## 浏览器扩展（`extension/`）

「Zhin 推广发布助手」，装在维护者日常用的 Chrome 上，用已登录的账号工作：

1. Chrome 打开 `chrome://extensions`，开启「开发者模式」，点「加载已解压的扩展程序」，选本目录下的 `extension/`。
2. 点扩展图标：「载入推广稿」默认读 main 分支的 `promotion/posts/launch.zh.md`；「检查登录状态」列出各平台是否已登录。
3. 「填入」打开该平台编辑器、填好标题，并把正文 Markdown 复制到剪贴板；扩展不会点发布。

登录检查：掘金、知乎、B 站、博客园、V2EX 有可靠的检查地址；CSDN、思否、开源中国、公众号的页面总是返回 200，显示「打开确认」。
V2EX 等站点有风控挑战页时显示「检查失败」，打开站点过一下验证即可。所有平台都标着「待实测」，在已登录账号上验证过编辑器流程后再去掉。
