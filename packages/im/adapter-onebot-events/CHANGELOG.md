# @zhin.js/adapter-onebot-events

## 0.0.38

### Patch Changes

- Updated dependencies [5a0774b]
- Updated dependencies [b2d50f9]
  - @zhin.js/adapter@1.6.20
  - @zhin.js/core@1.15.21

## 0.0.37

### Patch Changes

- Updated dependencies [9d62ed9]
- Updated dependencies [6c864a9]
  - @zhin.js/adapter@1.6.19
  - @zhin.js/core@1.15.20

## 0.0.36

### Patch Changes

- Updated dependencies [075ecc7]
- Updated dependencies [b528523]
  - @zhin.js/adapter@1.6.18
  - @zhin.js/core@1.15.19

## 0.0.35

### Patch Changes

- @zhin.js/core@1.15.18

## 0.0.34

### Patch Changes

- Updated dependencies [ff7f2fd]
  - @zhin.js/adapter@1.6.17
  - @zhin.js/core@1.15.17

## 0.0.33

### Patch Changes

- Updated dependencies [986d64a]
  - @zhin.js/adapter@1.6.16
  - @zhin.js/core@1.15.16

## 0.0.32

### Patch Changes

- Updated dependencies [6f49f4f]
  - @zhin.js/adapter@1.6.15
  - @zhin.js/core@1.15.15

## 0.0.31

### Patch Changes

- 97d1aba: 补齐各平台的消息表情回应（发送、接收、取消），值与 Console 选择器一致：Slack 表情名与 Unicode 互转；官方 QQ 频道消息回应（订阅 GUILD_MESSAGE_REACTIONS）；Discord 接收回应与取消；Telegram 发送/接收（订阅 message_reaction）；飞书发送/接收/取消（im.message.reaction.created_v1 / deleted_v1）；KOOK 发送/取消；Satori 接收；NapCat（set_msg_emoji_like）与 Milky（send_group_message_reaction / group_message_reaction）群回应；OneBot11 接收 NapCat、Lagrange 格式的回应通知。QQ 系适配器共享 QQ 表情回应清单。

  能力画像声明了回应时，各会话类型能否回应按 `actions.reaction.scopes` 判断，不再因任一类型能回应就全部算能回应（以前活动反馈会在不能回应的会话里贴 ⏳）。新接入回应的适配器在活动反馈里改用平台认得的表情（Telegram、KOOK 用 👀，飞书用 🤔，QQ 系用表情 269），不能回应的会话照旧发状态文字。Telegram 机器人每条消息只能有一个回应，换回应时把被替换的那个报成取消，Console 计数与平台一致。Console 回应在适配器表示这条消息不能回应时报错，不再记一条平台上不存在的回应。

- Updated dependencies [97d1aba]
- Updated dependencies [2a9d269]
  - @zhin.js/adapter@1.6.14
  - @zhin.js/core@1.15.14

## 0.0.30

### Patch Changes

- 5e5da1e: Console 聊天能看到消息回应：Host 把 `message.reaction_changed` 记进新表 `unified_inbox_reaction` 并推送 `message.reaction` 事件，`inbox.messages` 每条消息带上当前回应（表情、人数、谁回应的）；Console 里自己的回应在成功后立即记下。ICQQ 群表情回应只给 seq，现在会换成完整 message_id（缓存，查不到再拉一条群历史），并修正回应通知的去重键。表情回应通知的去重键带上消息、表情和加/取消，同一人的不同回应不再被会话日志当重复丢掉；ICQQ 回应按到达时刻打时间、按到达顺序发出。
- Updated dependencies [5e5da1e]
  - @zhin.js/core@1.15.13
  - @zhin.js/adapter@1.6.13

## 0.0.29

### Patch Changes

- Updated dependencies [9871d4f]
- Updated dependencies [175b82e]
- Updated dependencies [07b2f9b]
  - @zhin.js/core@1.15.12
  - @zhin.js/adapter@1.6.12

## 0.0.28

### Patch Changes

- Updated dependencies [553e666]
  - @zhin.js/adapter@1.6.11
  - @zhin.js/core@1.15.11

## 0.0.27

### Patch Changes

- Updated dependencies [ff77021]
- Updated dependencies [5c4911e]
  - @zhin.js/adapter@1.6.10
  - @zhin.js/core@1.15.10

## 0.0.26

### Patch Changes

- Updated dependencies [e0540e5]
  - @zhin.js/adapter@1.6.9
  - @zhin.js/core@1.15.9

## 0.0.25

### Patch Changes

- Updated dependencies [4689513]
- Updated dependencies [ce9129f]
- Updated dependencies [60f7428]
  - @zhin.js/core@1.15.8
  - @zhin.js/adapter@1.6.8

## 0.0.24

### Patch Changes

- Updated dependencies [bc73e6a]
- Updated dependencies [9042cfe]
- Updated dependencies [7c0c5d4]
- Updated dependencies [8f962db]
- Updated dependencies [853b6ff]
- Updated dependencies [4e08abd]
- Updated dependencies [b074f02]
  - @zhin.js/core@1.15.7
  - @zhin.js/adapter@1.6.7

## 0.0.23

### Patch Changes

- Updated dependencies [47d35d5]
  - @zhin.js/adapter@1.6.6
  - @zhin.js/core@1.15.6

## 0.0.22

### Patch Changes

- Updated dependencies [a64bb2c]
  - @zhin.js/core@1.15.5
  - @zhin.js/adapter@1.6.5

## 0.0.21

### Patch Changes

- Updated dependencies [76d47ab]
- Updated dependencies [48d337a]
  - @zhin.js/adapter@1.6.4
  - @zhin.js/core@1.15.4

## 0.0.20

### Patch Changes

- @zhin.js/core@1.15.3

## 0.0.19

### Patch Changes

- Updated dependencies [6fdf09d]
- Updated dependencies [f87c94a]
  - @zhin.js/adapter@1.6.3
  - @zhin.js/core@1.15.2

## 0.0.18

### Patch Changes

- Updated dependencies [cc906ef]
- Updated dependencies [c311d24]
- Updated dependencies [b94c3cc]
- Updated dependencies [4bd27d8]
- Updated dependencies [1c7014e]
- Updated dependencies [192ac78]
- Updated dependencies [29cd4f9]
- Updated dependencies [dc9c02c]
- Updated dependencies [24de3f2]
- Updated dependencies [b499d3c]
  - @zhin.js/core@1.15.1
  - @zhin.js/adapter@1.6.2

## 0.0.17

### Patch Changes

- Updated dependencies [8fb5872]
- Updated dependencies [1bbed63]
- Updated dependencies [99947de]
- Updated dependencies [d2ca29a]
  - @zhin.js/adapter@1.6.1
  - @zhin.js/core@1.15.0

## 0.0.16

### Patch Changes

- Updated dependencies [0899424]
- Updated dependencies [7f39b10]
- Updated dependencies [637383b]
- Updated dependencies [50b577d]
- Updated dependencies [49f9042]
- Updated dependencies [a05eb73]
- Updated dependencies [ee51324]
- Updated dependencies [58ce469]
- Updated dependencies [d3aae4d]
- Updated dependencies [74eb13a]
- Updated dependencies [45dcb9e]
- Updated dependencies [a5ac09e]
- Updated dependencies [884d827]
  - @zhin.js/core@1.14.0
  - @zhin.js/adapter@1.6.0

## 0.0.15

### Patch Changes

- Updated dependencies [23eb6ef]
  - @zhin.js/core@1.13.1

## 0.0.14

### Patch Changes

- Updated dependencies [7131501]
- Updated dependencies [1414572]
- Updated dependencies [257d289]
  - @zhin.js/core@1.13.0
  - @zhin.js/adapter@1.5.0

## 0.0.13

### Patch Changes

- Updated dependencies [9ce43fe]
- Updated dependencies [661cc7c]
- Updated dependencies [4ff83f3]
- Updated dependencies [1dc5324]
- Updated dependencies [4bd5b64]
- Updated dependencies [2534b1d]
  - @zhin.js/core@1.12.0
  - @zhin.js/adapter@1.4.0

## 0.0.12

### Patch Changes

- Updated dependencies [f370ec5]
- Updated dependencies [48dc650]
- Updated dependencies [19526a6]
- Updated dependencies [f1affdd]
- Updated dependencies [2ab7fb9]
  - @zhin.js/core@1.11.0
  - @zhin.js/adapter@1.3.3

## 0.0.11

### Patch Changes

- Updated dependencies [816c3f3]
  - @zhin.js/core@1.10.0
  - @zhin.js/adapter@1.3.2

## 0.0.10

### Patch Changes

- Updated dependencies [da9dc8a]
- Updated dependencies [bc31cd3]
- Updated dependencies [760e9f5]
- Updated dependencies [5d90159]
- Updated dependencies [73475bd]
- Updated dependencies [809c6ee]
  - @zhin.js/core@1.9.0
  - @zhin.js/adapter@1.3.1

## 0.0.9

### Patch Changes

- Updated dependencies [7cd299e]
- Updated dependencies [7cd299e]
- Updated dependencies [9026329]
- Updated dependencies [ccab2c1]
- Updated dependencies [c6b5563]
- Updated dependencies [f1a9745]
- Updated dependencies [e0b4e51]
- Updated dependencies [704c7a4]
- Updated dependencies [07bd3dc]
  - @zhin.js/core@1.8.0
  - @zhin.js/adapter@1.3.0

## 0.0.8

### Patch Changes

- Updated dependencies [f74b4a5]
- Updated dependencies [ce8edf5]
- Updated dependencies [f2fa3d7]
- Updated dependencies [eba2566]
- Updated dependencies [ac72706]
- Updated dependencies [8f237bd]
- Updated dependencies [b2aae3c]
- Updated dependencies [3c14aeb]
  - @zhin.js/core@1.7.0
  - @zhin.js/adapter@1.1.34

## 0.0.7

### Patch Changes

- d80964d: 修复 1.2 发版撞号：`@zhin.js/core` 与 `@zhin.js/agent` 按 minor 升到 1.2.0 时，npm 上早已有同号的旧架构版本（core 1.2.0–1.5.16、agent 1.2.0–1.2.1），`changeset publish` 只提示 already published 就跳过，导致 `zhin.js@1.1.26` 等已发布的包依赖了旧 core / agent，启动时缺少 `CHAT_ROLES`。

  本次把 core 发为 1.6.0、agent 发为 1.3.0（npm 上第一个空闲的 minor），并重新发布所有直接依赖它们的包，让依赖版本与 peer 范围指向新版本（`^1.6.0` / `^1.3.0`，不再落进旧架构版本）。

- Updated dependencies [d80964d]
  - @zhin.js/core@1.6.0
  - @zhin.js/adapter@1.1.33

## 0.0.6

### Patch Changes

- e1fda87: fix: 按审计待审清单处理（安全、功能、清理）

  **行为变更（升级前请阅读）**

  - kernel / core / zhin.js：出站文本中的 `${…}` 不再用 `vm` 求值，只替换 `TemplateContext` 上能解析到值的属性路径（如 `${sender.name}`）；表达式、函数调用、未知名字原样保留。整套 vm 沙箱（`evaluate` / `execute` / `compiler` / `getValueWithRuntime`）已移除。
  - kernel / core / zhin.js：移除零引用的遗留导出——`Scheduler`、错误管理器与 `ZhinError` 子类、`compose`、`segment.from/toString`、AI 触发/准入函数、`@zhin.js/core/queue-im-field-contract`、`zhin.js/contexts`。
  - agent：readonly 执行预设不再放行重定向、后台 `&`、进程替换、`find -delete/-exec`、`sed -i`、`sort -o`、`tee`、`xargs`、awk；curl/wget 校验每个 URL 与裸主机并识别更多上传参数；自定义 `execAllowlist` 中的只读命令带写入风险时改走审批。沙箱超时/取消会杀掉进程组或具名容器，默认镜像改为 `node:22-bookworm-slim` + `bash`。移除无生产调用的 `AuditLogger`、`AnomalyDetector`、旧 vision 回合等导出。
  - ai：移除 `storage`、`FileStateCache`、`CostTracker`、`model-name-utils`、`./agent-step-checkpoint` 子路径、`ContextManager` 及旧压缩管线；延迟工具快照改为有界 LRU。
  - cli：`zhin send` / `watch` / `schedule` 改为与运行中的 Host 通信（新增 `POST /message/send` 与 `/assistant/jobs` 写接口），`schedule` 不再支持离线改文件；移除 `zhin uninstall service`（用 `zhin service uninstall`）、`build --analyze`、`install -S`；`zhin stop` 杀不掉进程时保留 pid 文件并以非零退出；`runtime migrate` 新增 `verify`；未设置 `TZ` 时调度默认时区改为系统时区；不带 `ZHIN_SUPERVISOR_PID` 的进程被 init 接管后不再自行退出。
  - schedule：后台 reconcile 出错不再产生未处理 rejection（新增 `onStoreError`）；启动途中 `stop()` 不再遗留定时器。
  - schema：元组校验与 `safeParse`、JSON Schema 一致（空数组不通过，缺省的可选元组为 `undefined`）。
  - client / contract：删除无后端路由的 agent-stream API、未使用的 `definePage` 与旧 PageManager 类型；`@zhin.js/contract` 不再依赖 `@zhin.js/ai`；客户端收到 401 会清除已保存的凭据；安装/更新/卸载 RPC 默认超时 120 秒。
  - a2a：流式响应中途出错写入 SSE error 并结束；未配置 token 的非生产环境只接受本机请求；任务存储有上限与过期；Mailbox 凭据回退与生产环境缺密钥检查修复。
  - speech：`provider: openai` 不再套用 Ollama 的默认 host/model；识别语言改为可配置，不再写死 `zh`。
  - adapter-lark：支持 `encryptKey` 加密事件解密。adapter-github：Device Flow 可取消、带超时并回复失败原因。adapter-wecom / dingtalk：请求加超时并校验 HTTP 状态。adapter-weixin-ilink：输入关闭期间暂停轮询。adapter-milky：SSE 支持 CRLF、缓冲上限与空闲重连。adapter-onebot-events：好友删除通知改为 `notice.friend.decrease`。
  - plugin-group-suite：`teachAllowRegex` 默认关闭，正则安全检查更严格。plugin-qrcode：改为本地生成，回复 data URL 图片。plugin-rss / short-url / link-poster：拒绝解析到内网的地址；rss 修复条目每周重复推送；short-url 的 Console 创建改为真实调用 is.gd。plugin-lottery：按 `historyLimit` 同步。

  **其余**

  - host-http：插件市场详情加缓存与包名校验，SSE 回放容忍背压。host-http-contract：新增 `readTextBody()`，九个适配器改用它。
  - pagemanager：页面外壳 importmap 升级到 React 19.2.8 / react-router 7.12.0。console-contract：`definePage` 接受 `description` / `group` / `parent` / `fullWidth`。
  - command：进度提示本地化，匹配不再重复拷贝消息段。runtime：源码监听降级后退避重试原生监听。
  - html-renderer：删除未接线的 `aiTextAsImage`。create-zhin-app / scaffold-wizard：移除不起作用的"全局安装 CLI"与运行时选择提示。
  - 依赖声明清理、发布清单不再携带解析不到的 `src` 目录、移除未使用的 Skill 挂载、README 与示例配置按当前实现更正。

- Updated dependencies [53932e5]
- Updated dependencies [e1fda87]
- Updated dependencies [a9c7a13]
- Updated dependencies [120e225]
- Updated dependencies [63595fc]
- Updated dependencies [c2bbdcf]
- Updated dependencies [663473b]
- Updated dependencies [c606d51]
- Updated dependencies [5cd9d3d]
- Updated dependencies [d655ef0]
- Updated dependencies [1e54b1e]
  - @zhin.js/adapter@1.1.33
  - @zhin.js/core@1.2.0

## 0.0.5

### Patch Changes

- Updated dependencies [0d76a7c]
  - @zhin.js/adapter@1.1.32
  - @zhin.js/core@1.1.60

## 0.0.4

### Patch Changes

- Updated dependencies [8adce16]
  - @zhin.js/core@1.1.59
  - @zhin.js/adapter@1.1.31

## 0.0.3

### Patch Changes

- Updated dependencies [008ccad]
- Updated dependencies [a1f1028]
  - @zhin.js/core@1.1.58
  - @zhin.js/adapter@1.1.30

## 0.0.2

### Patch Changes

- Updated dependencies [6163abc]
- Updated dependencies [bc6ccb1]
- Updated dependencies [72b5a12]
  - @zhin.js/core@1.1.57
  - @zhin.js/adapter@1.1.29

## 0.0.1

### Patch Changes

- b249e5e: ADR 0044 C4：事件映射迁出 core。新增 `@zhin.js/adapter-onebot-events`，承载 OneBot v11 / NapCat / icqq 的原始通知与请求 → 标准事件映射（`receiveOneBotLikeSideEvent`、`mapNoticeParts`、`mapRequestParts`、`resolveSideEventDedupeKey` 及 OneBot 映射表，icqq 差异用覆盖表表达）；KOOK、Slack 的映射迁入各自适配器；`@zhin.js/core` 只保留标准事件名、类型与 `buildNotice` / `buildRequest` / `buildSystem` / `senderFromId`，不再含任何平台名。core 不再导出上述映射函数与 `ONEBOT_/KOOK_/SLACK_NOTICE_PARTS_MAP`、`SideEventPlatform`、`OneBotLike*` 类型，适配器改从共享包导入。
- Updated dependencies [b249e5e]
- Updated dependencies [57661f6]
- Updated dependencies [cbd3f14]
- Updated dependencies [299863a]
- Updated dependencies [aaa93d7]
- Updated dependencies [4fe49b5]
- Updated dependencies [b652db3]
- Updated dependencies [0315ba0]
  - @zhin.js/core@1.1.56
  - @zhin.js/adapter@1.1.28
