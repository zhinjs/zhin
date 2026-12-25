---
title: 故障排查中心
outline: [2, 3]
---

# 故障排查中心

> 本页由结构化故障目录生成。每个问题都遵循“症状 → 原因 → 操作 → 验证”，请勿跳过最后的验证。

先从症状定位条目。一次只改变一个条件，并保留启动日志、Trace 与 generation 信息。

## 快速定位

- [提示需要 Node.js >=22.19.0，或启动时报 bad option](#node-version-too-old)
- [启动时提示端口已被占用](#port-in-use)
- [Console 初始化时令牌无效](#bootstrap-token-rejected)
- [Console 无法连接 Runtime](#console-cannot-connect)
- [Console 返回 401 或 403](#console-auth-failed)
- [Endpoint 一直离线](#endpoint-offline)
- [平台账号登录失败](#adapter-login-failed)
- [刷新后消息或通知缺失](#messages-missing-after-refresh)
- [配置启动时被拒绝](#configuration-rejected)
- [升级后启动报 configVersion must be 2](#config-v1-rejected)
- [同一个包出现多个安装位置](#multiple-package-locations)
- [Agent 无模型或 Provider 不可用](#agent-provider-unavailable)
- [工具等待审批或被策略拒绝](#tool-approval-stuck)
- [容器反复重启或健康检查失败](#container-not-healthy)

<section id="node-version-too-old">

## 提示需要 Node.js >=22.19.0，或启动时报 bad option

### 症状

创建或启动项目时提示需要 Node.js >=22.19.0。较早的脚手架和 CLI 不会这样提示，而是报 `bad option: --experimental-strip-types` 或 `SyntaxError: Invalid regular expression flags`。

### 原因

- 当前终端用的 Node.js 低于 22.19.0。
- 装了新版本，但 nvm、fnm 或系统服务仍指向旧版本。

### 操作

- 运行 `node -v` 查看版本，再从 [nodejs.org](https://nodejs.org) 安装新版，或运行 `nvm install 22`。
- 用 `zhin service install` 装过开机自启的，换版本后重新运行一次，让服务指向新的 Node.js。

### 验证

- `node -v` 显示 v22.19.0 或更高，`npx zhin doctor` 的「Node.js 版本」一项通过。

</section>

<section id="port-in-use">

## 启动时提示端口已被占用

### 症状

`zhin start` 失败，提示「端口 127.0.0.1:8068 已被其他程序占用」。

### 原因

- 另一个 Zhin 项目还在运行。
- 其他程序占用了同一个端口，也可能是本项目的旧网关进程还在，但已经无法通过 `zhin status` 联系上。

### 操作

- 在之前启动过的项目目录里运行 `npx zhin status`，需要时用 `npx zhin stop` 停止。
- 找不到是哪个项目时，用 `lsof -i :8068`（Windows 用 `netstat -ano`）查出占用端口的进程，确认是旧网关后结束它。
- 要同时运行多个项目，把其中一个 `zhin.config.yml` 的 `http.port` 改成别的端口。

### 验证

- `npx zhin status` 显示网关和实例都在运行，并列出实际使用的地址。

</section>

<section id="bootstrap-token-rejected">

## Console 初始化时令牌无效

### 症状

打开 Console 初始化链接或填写 `HTTP_TOKEN` 后，仍然无法进入初始化向导。

### 原因

- 所有者账号已经创建。初始化令牌只在创建第一个所有者之前有效。
- 填的不是当前项目 `.env` 里的 `HTTP_TOKEN`，或 API Base 指向了另一个项目的端口。

### 操作

- 运行 `npx zhin console init --status` 查看是否已经初始化；已初始化就用账号登录。
- 忘记密码时运行 `npx zhin console user passwd <用户名>`。
- 还没初始化时，按 `npx zhin status` 显示的地址填写 API Base，并从 `.env` 重新复制令牌。

### 验证

- 能用所有者账号登录 Console，首页显示实例正在运行。

</section>

<section id="console-cannot-connect">

## Console 无法连接 Runtime

### 症状

Console 持续显示离线或重连中，页面数据不再更新。

### 原因

- Runtime 未启动，或 Console 访问的 host、port、base 与 Runtime 不一致。
- 反向代理没有转发 SSE，或缓存/缓冲了事件流。

### 操作

- 运行 `npx zhin doctor`，再检查启动日志中的 HTTP 监听地址。
- 确认代理对 `/api/events` 禁用缓冲并保持长连接。

### 验证

- 执行 `curl -i http://127.0.0.1:8068/pub/health` 应返回成功状态；Console 顶栏应恢复为“已连接”。

</section>

<section id="console-auth-failed">

## Console 返回 401 或 403

### 症状

登录后请求仍被拒绝，或部分写操作显示无权限。

### 原因

- 会话已过期或被吊销（改密码、禁用用户都会吊销全部会话），或 API 令牌已被吊销。
- 账号的角色没有该操作需要的权限（403 响应会写明缺少哪个权限）；或初始化完成后仍在用 `http.token`，它只在创建第一个所有者之前有效。

### 操作

- 重新登录；自动化换一个新签发的 API 令牌，或让所有者在「访问控制」里绑定合适的角色。
- 所有者无法登录时，停下 Host，用 `zhin console user passwd <用户名>` 或 `zhin console user enable <用户名>` 离线恢复。

### 验证

- 使用 `curl -H "Authorization: Bearer $ZHIN_CONSOLE_TOKEN" http://127.0.0.1:8068/api/auth/me` 查看凭据对应的主体与权限。

</section>

<section id="endpoint-offline">

## Endpoint 一直离线

### 症状

适配器已经安装，但 Endpoint 页面显示离线且无法收发消息。

### 原因

- 实例配置未通过对应插件 Schema，或凭据为空。
- 平台网络不可达、Webhook 地址错误，或账号被平台拒绝。

### 操作

- 在 Console 账号页的「接入」「概览」页签查看连接状态与最近错误，再对照[自动生成配置字段参考](/configuration/generated)。
- 按平台文档重新验证凭据、回调地址与网络出口。

### 验证

- 重载后 Endpoint 状态应变为 online，并用真实私聊发送一条探针消息确认收发双向成立。

</section>

<section id="adapter-login-failed">

## 平台账号登录失败

### 症状

实例已经运行，但 `npx zhin status` 里的平台账号显示离线，或一直等待登录。

### 原因

- 密钥填错、过期，或 `.env` 改完后没有重启。
- 账号在等扫码、滑块、短信或设备锁验证。
- 平台后台没有开通机器人所需的权限、事件订阅或 IP 白名单。

### 操作

- 在 Console 打开这个账号的「接入」页签，点「测试连接」查看具体原因，并完成待处理的验证。
- 改过 `.env` 后运行 `npx zhin restart`。
- 对照[平台适配器](/adapters/)里对应平台的页面，逐项核对平台后台的设置。

### 验证

- `npx zhin status` 显示账号在线，并且能从真实平台收到一条消息、回复一条消息。

</section>

<section id="messages-missing-after-refresh">

## 刷新后消息或通知缺失

### 症状

实时消息可见，但刷新、断网重连或 SSE 恢复后历史不完整。

### 原因

- 当前 Endpoint/Channel 选择与消息所属空间不一致。
- 服务端事件 Journal 出现 gap，客户端需要通过权威 HTTP API 重建投影。

### 操作

- 重新选择目标 Endpoint 与 Channel，并等待恢复提示完成。
- 确认数据库持久化目录可写，且反向代理没有缓存历史 API。

### 验证

- 发送一条带唯一文本的消息，刷新页面并重启 Runtime；该消息仍应由 HTTP 历史接口恢复。

</section>

<section id="configuration-rejected">

## 配置启动时被拒绝

### 症状

启动报 `Invalid Plugin config`、未知顶层字段或环境变量展开错误。

### 原因

- 字段名、类型或枚举值与当前安装版本的 Schema 不一致。
- `${VAR}` 未设置，展开为空后触发校验失败。

### 操作

- 运行 `npx zhin doctor`，根据错误路径修正字段。
- 使用[自动生成配置字段参考](/configuration/generated)核对当前源码与 Schema。

### 验证

- `npx zhin doctor` 应通过，随后 `npx zhin start --foreground` 不再出现配置校验错误。

</section>

<section id="config-v1-rejected">

## 升级后启动报 configVersion must be 2

### 症状

升级到 1.1.14 及以上后 Bot 无法启动，报 `configVersion must be 2`、`Legacy package.json zhin.plugins detected` 或“检测到 v1 配置”。

### 原因

- 项目仍是 v1 配置：主配置缺少 `configVersion: 2`，或 `package.json#zhin.plugins` 仍有旧挂载。
- 使用的 CLI 是 1.1.13 及更早版本，没有 `zhin migrate instances`。

### 操作

- 先停止 Bot，把 `zhin.js` 与 `@zhin.js/cli` 升级到最新，运行 `zhin migrate instances` 预览，再运行 `zhin migrate instances --apply`。
- 按[升级到 configVersion 2](/operations/upgrades#configversion-2)处理工具拒绝自动转换的情况；需要撤销时运行 `zhin migrate instances --recover rollback`。

### 验证

- `zhin config check` 不再报 `config.legacy_v1` 或 `plugins.invalid`，Bot 正常启动。

</section>

<section id="multiple-package-locations">

## 同一个包出现多个安装位置

### 症状

启动时报 `Multiple package locations for @zhin.js/... are not supported in one generation`。

### 原因

- 项目混用了 npm 依赖与指向 zhin 源码仓库的 `link:`/`workspace:` 插件，同一个 zhin 包被解析到两个目录。
- 手写的 `pnpm.overrides` 只覆盖了部分 zhin 包。

### 操作

- 按[本地联调指南](/authoring/local-dev)诊断：用 `pnpm why` 与 `readlink -f` 找出两个解析路径。
- 外部项目改用 `zhin dev link <zhin 源码路径>` 统一切换到本地源码，或全部改回 npm 版本。
- 用 `pnpm add <插件目录>` 接入独立插件导致的多份实例：先 `pnpm remove` 掉它，改用 `zhin dev link <插件目录>`（见[独立插件热重载联调](/authoring/local-dev#dev-link-plugin)）。

### 验证

- 重新 `pnpm install` 后，每个 zhin 包只有一个实际解析路径，`zhin start --once` 输出 `"started": true`。

</section>

<section id="agent-provider-unavailable">

## Agent 无模型或 Provider 不可用

### 症状

「试聊一下」里的 Agent 会话无法开始回合，提示 Provider、模型或 API Key 不可用。

### 原因

- Provider 的环境变量为空，被 Runtime soft-prune。
- Agent 绑定的模型名不属于当前 generation 发布的 Provider。

### 操作

- 在 Console 能力目录确认 Provider 与模型已发布，再核对部署环境的 API Key。
- 修正 Agent binding 后发布新 generation，不要只修改磁盘配置。

### 验证

- 在实验台发起最小文本回合，Trace 应依次出现 turn start、model response 与 completed。

</section>

<section id="tool-approval-stuck">

## 工具等待审批或被策略拒绝

### 症状

Agent 回合停在工具步骤，显示待审批、拒绝或取消。

### 原因

- 工作目录或工具不在当前安全策略允许范围。
- 审批请求没有处理，或取消信号已经终止回合。

### 操作

- 在「试聊一下」的 Agent 会话与「机器人状态」检查 cwd、安全策略与审批详情，只批准明确理解的副作用。
- 取消后的任务创建新回合，不要重放可能已经产生副作用的工具调用。

### 验证

- 用只读工具执行探针任务；Trace 中工具终态与回合终态应一致，且审批记录可追溯。

</section>

<section id="container-not-healthy">

## 容器反复重启或健康检查失败

### 症状

Compose/Kubernetes 报 unhealthy、CrashLoopBackOff 或持久目录权限错误。

### 原因

- `.zhin`、`data` 挂载点不可由 node 用户写入。
- 必需 Secret、项目配置或镜像 Tag 未正确发布。

### 操作

- 检查 `docker compose logs zhin` 或 `kubectl logs deploy/zhin` 的首个错误。
- 按[生产部署](/operations/production)确认目录属主、Secret 与不可变镜像 Tag。

### 验证

- `docker compose ps` 或 `kubectl rollout status deploy/zhin` 应稳定成功，并通过健康接口。

</section>
