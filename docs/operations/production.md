---
title: "生产部署与运维"
description: "把 Bot 部署成可恢复的服务：发布前检查、反向代理与鉴权、Docker / systemd / Kubernetes 模板、进程托管、备份、监控与回滚"
---

# 把 Zhin 部署成可恢复的服务

这份方案面向单实例 Bot、多 Bot 协作场所和远程 Console。目标是让进程、入口、密钥、状态、监控、备份与恢复都有明确责任人。还没有机器的，先看[没有服务器怎么办](./without-server.md)。

## 上线前至少做到这六件事

| 事项 | 怎么做 | 详见 |
| --- | --- | --- |
| 固定依赖版本 | 提交 lockfile，生产不使用漂移的 `latest` | [1. 发布前基线](#_1-发布前基线) |
| 不把 Host 直接暴露到公网 | Host 绑定 `127.0.0.1`，由反向代理提供 HTTPS | [2. 网络与鉴权](#_2-网络与鉴权) |
| 密钥只走环境变量 | `HTTP_TOKEN`（初始化令牌）、平台凭据、模型 Key 都放 `.env` 或密钥管理 | [2. 网络与鉴权](#_2-网络与鉴权) |
| 先创建 Console 所有者，再开放端口 | `zhin console init`，或只在本机可达时走 Console 向导；之后初始化令牌失效 | [首次创建所有者](#first-owner) |
| 进程崩溃能自动拉起 | 用 Docker、systemd 或 Kubernetes 托管 | [3. 部署模板](#_3-可复制的部署模板) · [4. 进程托管](#_4-进程托管) |
| 数据能恢复 | 定期备份数据库、`.zhin/` 与 `data/schedule-jobs.json`，并演练恢复 | [5. 持久状态与备份](#_5-持久状态与备份) |

用 `/pub/health` 和 `/pub/ready` 做健康检查，见 [6. 监控与告警](#_6-监控与告警)。

部署者常踩的规律（yml 账号只是首次种子、`--watch` 省不掉重登、MCP 要绑定给 Agent、备用模型何时切换等）见[常见问题与反直觉行为](./gotchas.md)。

## 1. 发布前基线

- 使用 Node `>=22.19.0`（脚手架项目与编译后的 IM 库相同），依赖由 lockfile 固定。
- 执行 `zhin doctor`、`pnpm build` 与项目测试。
- 用 `zhin start --once --mode test` 验证装配（前台运行一次，网关随实例退出）。
- 记录当前提交、lockfile hash、配置版本与数据备份点。

最小生产配置来自可执行 fixture：

<<< ../snippets/production/zhin.config.yml

密钥只通过环境变量注入。示例将 Host 绑定在 loopback，由同机反向代理提供 TLS；若容器或独立网关需要直连，再显式改为 `0.0.0.0`。

## 2. 网络与鉴权

```mermaid
flowchart LR
  U[Console / Platform] -->|HTTPS| P[Reverse proxy]
  P -->|HTTP :8068| H[Zhin HTTP Host]
  H --> E[REST / RPC / SSE]
  H --> W[Webhook / Sandbox WS]
```

反向代理必须保留 Authorization、Webhook 原始请求体、SSE 流式响应与 WebSocket Upgrade。不要缓存 `/api/events`，也不要改写需要平台验签的 body。

把 `bot.example.com` 换成你的域名（先解析到这台服务器）。Caddy 会自动申请证书；nginx 要自己准备证书：

::: code-group
```text [Caddy]
# /etc/caddy/Caddyfile
bot.example.com {
	reverse_proxy 127.0.0.1:8068
}
```

```nginx [nginx]
# /etc/nginx/conf.d/zhin.conf
map $http_upgrade $connection_upgrade {
  default upgrade;
  ''      close;
}

server {
  listen 443 ssl;
  server_name bot.example.com;
  ssl_certificate     /etc/ssl/bot.example.com/fullchain.pem;
  ssl_certificate_key /etc/ssl/bot.example.com/privkey.pem;
  client_max_body_size 64m;

  location / {
    proxy_pass http://127.0.0.1:8068;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_buffering off;
    proxy_read_timeout 1h;
  }
}
```
:::

重载代理后检查，返回 200 就说明通了：

```bash
curl -i https://bot.example.com/pub/health
```

Console 用 `https://console.zhin.dev/?apiBaseUrl=https%3A%2F%2Fbot.example.com` 打开，再用所有者账号登录。

在反向代理后面运行时设置 `http.trustProxy`，否则登录限流、审计 IP 看到的都是代理地址：

```yaml
http:
  host: 127.0.0.1
  trustProxy: [loopback]   # 只信任同机代理；也可写 IP / CIDR 列表、跳数或 true
```

Zhin 在容器里、代理在宿主机上时，网关看到的对端是 Docker 网桥地址，改用 `trustProxy: [private]`。

默认关闭：只用 TCP 对端地址，任何客户端自带的 `X-Forwarded-For` / `Forwarded` 都被忽略。开启后只有来自受信任代理的转发头才生效，从代理一侧向客户端逐跳回溯到第一个不受信任的地址。经代理转发的请求（带转发头）永远不算本机连接：未配置 `access_token` 的适配器反向 WebSocket、MCP / A2A 的本机免鉴权都会拒绝它，因此通过同机代理暴露这些端点时必须配置凭据。

`GET /pub/health` 是存活探针，只证明 HTTP 进程可响应。`GET /pub/ready` 是运行时就绪探针：启动尚未提交 generation 时返回 503，就绪时返回 200；公开响应仅包含 `ready`，不暴露配置或账号信息。

默认就绪条件是已提交 generation 且 Database Host 已初始化。可在项目配置中声明必需组件：

```yaml
http:
  readiness:
    database: true
    endpoints:
      - owner: root/sandbox
        name: sandbox~sandbox-bot
    # 启用 AI 后可要求指定 binding；IM-only 项目省略此项
    # agents: [zhin]
```

`owner` 是插件实例路径；`name` 是 capability ID 最后一段的稳定槽名。多账号展开使用 `适配器槽名~endpoints[].id`，未展开时使用适配器槽名。不要填平台昵称。未列出的 Endpoint 不阻止就绪；必需插件被禁用或对应槽不存在时返回 503。

<a id="account-start"></a>
**账号登录不阻塞实例就绪。** 实例提交 generation 后即报告就绪，不等待各账号（Endpoint）登录完成：启动时每个账号最多等待约 3 秒的宽限期，宽限期内登录完成的账号照常在就绪前上线，其余账号在后台继续启动。因此 `/pub/ready` 返回 200、`zhin start` 显示实例运行中，都不代表账号已在线；需要某个账号在线才算就绪时，把它写进上面的 `http.readiness.endpoints`。

- 后台启动失败的账号按退避自动重试：首次 5 秒，之后翻倍，最长 5 分钟，带 ±20% 抖动，不限次数；日志每次记一条 `endpoint_start_failed`，含错误类名、错误码、分类（`category`）和**脱敏后的原始报错** `reason`：该账号的凭据值（凭据类字段名、已解析的 `${VAR}` 引用、适配器声明的凭据字段，如 Bilibili 直播的 `sessdata` / `biliJct` / `buvid3`）、URL 里的用户信息和查询串、24 位以上的类令牌串，以及含 secret / token / password / cookie / credential / api key 的词都会替换成 `***`，最长 200 字。脱敏按已知模式进行，不能保证覆盖 SDK 报错里所有形式的敏感内容；对外分享日志前仍应检查。Console 与接口里的 `startFailure` / `lastError` 只有分类与错误码拼成的固定文案，不含原始报错。
- 不自动重试：配置错误、不支持的配置，以及交互式登录（`login.mode: interactive`，如 ICQQ 扫码 / 设备锁）——这类账号停在「启动失败」，在 Console 里点「重新登录」或「启动」再试；重新登录也会让等待重试的账号立即重试。
- 账号启动失败不再让实例启动失败或让热重载回滚：改坏账号配置的热重载**会提交**，旧账号下线，新账号进入失败并按上面的规则处理（以前这种热重载会回滚、旧账号继续在线）。宽限期内没完成登录的慢账号，热重载时变为「先下旧再上新」。
- 账号停止时清理失败（无法证明旧连接已关闭），只把**该账号**标为启动失败（错误码 `endpoint_cleanup_failed`，不自动重试，等待人工处理），不再作为整个实例的完整性失败。
- 账号上线前向它发送消息会立即失败（`not_sent`），不会排队。
- `zhin start --once` 是启动检查：宽限期后再最多等 30 秒，直到每个账号的首次启动尝试有了结果；之后有启用的账号处于 `failed`（等待人工处理）或 `retrying`（首次尝试已失败、等待重试）时，以非零退出码退出，`stderr` 以第一个失败账号的脱敏报错开头并列出全部失败账号（如 `zhin: connect ECONNREFUSED 127.0.0.1:1 [napcat/main network, retrying]`）。仍在 `starting`、或正在等待交互式登录（`awaiting_assist`）的账号不算失败。

`GET /api/system/readiness` 的详情里附带 `endpoints[]`（每个账号的 `phase`、`attempt`、`failure`、`nextRetryAt`），仅供排查，不参与就绪判断；`phase` 取值 `pending` / `starting` / `online` / `reconnecting` / `offline` / `retrying`（失败后等待自动重试）/ `failed`（等待人工处理）。Console 的连接列表另有 `awaiting_assist`，表示账号正在等待你完成登录验证。

网关的 `gateway.readyTimeout`（默认 60 秒）只约束实例就绪，不再覆盖账号登录耗时；扫码、设备锁等待再久也不会让网关判定实例启动超时并重启它。

详细报告通过需要 `status.view` 权限的 `GET /api/system/readiness` 获取（自定义 `http.base` 同样生效），包含 generation、检查时间、逐项原因和修复建议。CLI 使用同一报告：

```bash
# ZHIN_CONSOLE_TOKEN 由环境注入，值为带 status.view 的 Console API 令牌
zhin doctor --live http://127.0.0.1:8068 --json
# 自定义 http.base=/control
zhin doctor --live http://127.0.0.1:8068/control --json
```

就绪时退出码为 0，未就绪、认证失败或请求失败时为 1。探针不执行外部网络请求：Database 的 `initialized` 不等于实时 SQL 查询成功；Endpoint 只有准入开放且本地 `transportState` 为 `open` 才就绪，断开/重连/状态未提供分别返回对应原因；Agent 的 `binding_configured` 不等于模型凭据有效。本地传输状态也不能证明真实收发，平台实机仍需单独验收。

`http.token` 是**初始化令牌**，不是长期的鉴权密钥：数据库里还没有所有者时，持有它就能创建第一个所有者；所有者创建后它在所有接口上失效。生产环境用随机值设置它，并在开放端口之前完成[首次创建所有者](#first-owner)；之后用账号登录。只读观察给 `viewer` 账号，自动化用 API 令牌。平台 Webhook 和反向 WebSocket 继续使用各自的签名密钥或 `access_token`，不能拿 Console 凭据代替。

## 3. 可复制的部署模板

### 官方镜像 {#official-image}

`ghcr.io/zhinjs/zhin`（linux/amd64、linux/arm64，标签为 zhin.js 版本号、`主.次` 和 `latest`）是一个装好依赖的 Zhin 项目，整个项目放在 `/app` 卷里：首次启动把镜像里的项目复制进卷，之后每次启动都运行卷里的项目，所以在 Console 里装的插件、适配器和改的配置重启、升级镜像都不会丢。也可以把自己的项目挂到 `/app`（缺 `node_modules` 时自动安装）。

```bash
docker run -d --name zhin -p 127.0.0.1:8068:8068 -v zhin:/app \
  -e ZHIN_OWNER_PASSWORD='至少 10 位的密码' ghcr.io/zhinjs/zhin
```

`ZHIN_OWNER_PASSWORD`（生产环境请用 `ZHIN_OWNER_PASSWORD_FILE` 指向挂载的密钥文件：容器变量会留在 `docker inspect` 里）在端口打开前创建所有者 `ZHIN_OWNER`（默认 `admin`），已有所有者时忽略；不想用它就设 `HTTP_TOKEN`，在 Console 里完成初始化。两个都没有且还没有所有者时容器拒绝启动。Kubernetes、集群部署和全部环境变量见仓库的 [deploy/image/README.md](https://github.com/zhinjs/zhin/blob/main/deploy/image/README.md)。

镜像用的是脚手架默认项目；需要固定依赖版本、私有包或自己的构建步骤时，用下面的模板从你的项目构建。

### 从项目构建

模板从你的项目和 lockfile 构建可追溯镜像。先确保项目的 `package.json` 包含 `build` 与 `start`，并将 `http.host` 设为 `0.0.0.0`（仅容器内；公网仍应经过 TLS 入口）。

### Docker Compose

下载 <a href="/deploy/production/Dockerfile" download>Dockerfile</a>、<a href="/deploy/production/docker-compose.yml" download>docker-compose.yml</a>、<a href="/deploy/production/dockerignore.txt" download=".dockerignore">.dockerignore</a> 和 <a href="/deploy/production/env.example.txt" download=".env.example">.env.example</a> 到项目根目录。后两个链接会用标准点文件名保存：

```bash
cp .env.example .env
# 编辑 .env：至少替换 HTTP_TOKEN（随机值，如 openssl rand -hex 32）
docker compose config
docker compose up -d --build
docker compose ps
curl --fail http://127.0.0.1:8068/pub/health
# 首次部署：创建 Console 所有者（端口只绑定在 127.0.0.1，此时外部还连不上）
printf '%s\n' "$OWNER_PASSWORD" | docker compose exec -T zhin ./node_modules/.bin/zhin console init -y --owner admin --password-stdin
```

镜像的 `CMD` 是 `pnpm start`，即前台运行的 `zhin start --foreground --mode production --no-watch`：容器主进程是管理网关，实例由网关监管重启。Compose 会将 `.env` 中的 Provider、Adapter 等密钥一并注入容器，并强制要求 `HTTP_TOKEN`。它默认以非 root、只读根文件系统运行，只开放 `data/`、`.zhin/` 与临时目录，并持久化两个命名卷。备份前仍需按数据库类型取得一致性快照。

因为项目目录只读，在 Console 或命令行里改配置、装插件会失败。请在项目里改好，再重新构建镜像；想在线安装插件时用上面的[官方镜像](#official-image)，它的整个项目都在可写的卷里。systemd 模板同样只允许写 `.zhin/` 与 `data/`，改配置和装插件要在服务之外进行。

::: tip 用了 ICQQ / iPad 微信（私有包）
模板里的 Dockerfile 只拷贝 `package.json` 和锁文件就安装依赖，构建机上没有私有源令牌时 `@icqqjs/*` / `@wchats/*` 装不上。先在有令牌的机器上运行 [`zhin vendor`](../cli/index.md#vendor) 把它们打包进 `vendor/`，再在 Dockerfile 的 `COPY … package.json pnpm-lock.yaml ./` 后面加一行：

```dockerfile
COPY --chown=node:node vendor ./vendor
```

镜像构建和客户服务器都不再需要令牌。
:::

### systemd

下载 <a href="/deploy/production/zhin@.service" download>zhin@.service</a>。模板把 Linux 用户名同时作为实例名，约定项目位于 `/srv/zhin/<user>`：

```bash
sudo install -m 0644 zhin@.service /etc/systemd/system/zhin@.service
sudo install -d -o zhin -g zhin /srv/zhin/zhin/.zhin /srv/zhin/zhin/data
sudo install -m 0600 -o zhin -g zhin .env /srv/zhin/zhin/.env
sudo systemctl daemon-reload
sudo systemctl enable --now zhin@zhin
sudo systemctl status zhin@zhin
journalctl -u zhin@zhin -f
```

先把项目放到 `/srv/zhin/zhin`，在本地准备好含 `HTTP_TOKEN` 的 `.env`，并确认 `pnpm` 位于 unit 的 PATH。unit 的 `ExecStart` 是 `pnpm start`，项目的 `start` 脚本必须前台运行（脚手架默认 `zhin start --foreground --mode production --no-watch`）；裸的 `zhin start` 会转入后台，systemd 随即认为服务已退出。首次启动后创建所有者（与网关同一个系统用户，经本地控制套接字）：

```bash
cd /srv/zhin/zhin
printf '%s\n' "$OWNER_PASSWORD" | sudo -u zhin ./node_modules/.bin/zhin console init -y --owner admin --password-stdin
```

unit 把密钥文件设为启动必需条件，只允许项目的 `.zhin/` 与 `data/` 写入，且在 120 秒内最多尝试启动 5 次。

### Kubernetes

下载 <a href="/deploy/production/kubernetes/resources.yaml" download>resources.yaml</a> 与 <a href="/deploy/production/kubernetes/kustomization.yaml" download>kustomization.yaml</a> 到同一目录。先构建并推送上面的 Dockerfile，然后修改 `newName` 与 `newTag`：

```bash
kubectl create secret generic zhin-secrets \
  --from-env-file=.env
kubectl kustomize ./kubernetes
kubectl apply -k ./kubernetes
kubectl rollout status deployment/zhin
kubectl port-forward service/zhin 8068:8068
```

镜像会保留项目自己的 `zhin.config.yml`，Secret 则从 `.env` 整体投影，因此 Provider 与 Adapter 密钥不会被模板吞掉；修改密钥后需要重建 Secret 并滚动重启。模板固定单副本与 `Recreate`，因为默认 SQLite、`.zhin/` 下的文件状态和 `ReadWriteOnce` 卷不是多写者系统。需要水平扩容时，先迁移到共享数据库，并确认每份文件状态只有一个写入者。Kubernetes 模板分别使用 `/pub/health` 判断存活、`/pub/ready` 判断运行时就绪；请先升级到提供就绪探针的 CLI 版本再应用模板。首次部署后，在暴露 Service 之前创建所有者：

```bash
printf '%s\n' "$OWNER_PASSWORD" | kubectl exec -i deploy/zhin -- ./node_modules/.bin/zhin console init -y --owner admin --password-stdin
```

### 进程时区（`TZ`） {#timezone}

官方镜像基于 `node:*-slim`，`.env.example` 与 Compose 默认 `TZ=UTC`；systemd 与 Kubernetes 则沿用宿主或容器的系统时区（Kubernetes 容器通常也是 UTC）。下列功能没有自己的时区配置，按**进程时区**（`TZ`，否则系统时区）取“今天”：

- 彩票插件（`@zhin.js/plugin-lottery`）：每日推荐日期、待评预测的 `predict_date`、“今天是否已推荐”的判断；
- Agent：每日笔记文件 `data/memory/global/<YYYY-MM-DD>.md`、好感度每日增长上限的重置时刻、`schedule_add` 一次性任务的执行时间显示；
- 进程监控的统计起始日、RSS 预览条目时间、B 站 `bili-login` 的过期日期、GitHub `whoami` 的绑定时间。

在 UTC 进程里，北京时间 0–8 点仍会被算作前一天。面向东八区用户时在 `.env` 中设置 `TZ=Asia/Shanghai`（systemd 写在 `EnvironmentFile` 指向的 `.env`，Kubernetes 随 Secret 注入），然后重启。Node.js 自带完整时区数据，`slim` 镜像无需额外安装 `tzdata`。提醒、记账、答案之书、地震速报与日历插件按各自的 `timezone` 配置取日，不受 `TZ` 影响。

### 首次创建所有者 {#first-owner}

新部署还没有 Console 所有者（账号在 `.zhin/gateway.db`）。这时 `http.token`（`.env` 里的 `HTTP_TOKEN`）是**初始化令牌**：任何持有它、能连到 Host 的人都可以创建第一个所有者，进而读写配置、`.env`、数据库与项目文件。所以：

- **先创建所有者，再开放端口、反向代理或公网入口。** 所有者一旦存在，初始化令牌在所有接口上失效，之后一律用账号登录；自动化改用账号签发的 API 令牌（`ZHIN_CONSOLE_TOKEN`）。
- 初始化令牌用随机值，不要用示例或文档里的固定值，也不要贴到公开页面。
- 没有配置 `http.token` 的 Host 在初始化前对所有能连上的人开放，生产环境必须配置它。

两种做法任选其一：

1. **命令行**（服务器与容器推荐）：在项目目录、以运行服务的同一个系统用户执行 `zhin console init`（上面各模板的命令）。网关在运行时命令经本地控制套接字 `.zhin/gateway.sock` 交给网关；网关未运行时直接写 `.zhin/gateway.db`，也可以在首次启动前完成。完整参数见 [CLI 参考](../cli/index.md#console)。
2. **Console 向导**：只在 Host 仅本机可达时进行，例如 `ssh -L 8068:127.0.0.1:8068 <服务器>` 或 `kubectl port-forward`，然后用 `zhin start` 打印的初始化链接或 `HTTP_TOKEN` 打开 Console 完成向导。见 [初始化与引导](../console/onboarding.md)。

完成后 `zhin console init --status` 显示已初始化。其他人用 `zhin console user create <用户名> --role viewer|operator|admin` 或 Console「访问控制」添加；忘记密码用 `zhin console user passwd <用户名>`。

## 4. 进程托管

```bash
# 容器或外部 supervisor：前台运行，由平台收集 stdout（pnpm start 即此命令）
zhin start --foreground --mode production --no-watch

# 裸机、没有进程管理器：后台运行网关
zhin start --mode production --no-watch
zhin status          # 网关与实例状态；未运行时退出码 3
zhin logs -f         # 实例日志
zhin stop

# 开机自启：按当前系统生成并安装服务（Linux 用 --user 安装用户级 systemd）
zhin service install --user
zhin service status --user
zhin service stop --user    # 停止后不会被立即拉起；zhin service start 再启动
```

macOS 使用不带 `--user` 的同一组命令（launchd）。`zhin service install` 是托管与开机自启的唯一推荐方式：服务文件现场生成，写入当前 `node` 与项目 CLI 的绝对路径，只在异常退出时重启，详见 [CLI 参考](../cli/index.md#service)。只保留一层进程重启策略：使用 systemd、launchd 或 Kubernetes 时，让外部 supervisor 管理前台网关（`--foreground`）；只有直接裸机运行时才用后台的 `zhin start`。

`--no-watch` 的实例不监听文件，也不在启动时分析已加载模块的导入关系；只有 Agent 自改代码等显式重载第一次发生时，才分析一次并从此保持更新。项目里的 `.tsx` 文件会让实例常驻 tsx 加载器，内存紧张时见 [命令 · `.tsx` 文件的内存代价](../authoring/commands.md)。实例和网关启动时都不加载脚手架向导（`create-zhin-app/wizard`）；打开 Console 用到插件检查、官方插件候选或 Console 初始化时，网关才按需加载它，加载后一直驻留到进程退出。这是有意的设计：没人用到就不占内存，用到一次后再用不必重新加载。

高级用法：已有 PM2 环境时，可以用 `create-zhin-app --with pm2` 创建项目（生成 `ecosystem.config.cjs` 与 `pm2:*` 脚本）；Docker 见上文模板。

网关（ADR 0054）常驻并监管实例：Console 重启、依赖变化、实例崩溃都由网关在进程内重启实例，崩溃风暴后实例停在 `crashed` 而网关保持在线（Console 可看日志、可重新启动）。要在这些情况下收到通知，配置[掉线与崩溃告警](#alerts)。网关只在 SIGTERM / `zhin stop` 时以退出码 0 结束，启动失败时非零；外部 supervisor 只需在网关异常退出时重新拉起。退出码与 systemd 示例见 [zhin start](../cli/runtime.md#退出码)。

## 5. 持久状态与备份

| 状态 | 默认位置或权威源 | 备份要求 |
| --- | --- | --- |
| 主数据库 | `.zhin/data.sqlite` 或 `database` 指定后端 | 使用数据库一致性快照 |
| Console 账号存储 | `.zhin/gateway.db`（含 `-wal` / `-shm`，`0600`）：Console 用户、角色、会话、API 令牌与审计（[ADR 0059](../adr/0059-gateway-storage-isolation.md)） | **所有方言都要单独备份**：`pg_dump` / `mysqldump` 不含 Console 账号。网关运行时用 SQLite 在线备份（`sqlite3 .zhin/gateway.db ".backup …"`），或停机后连同 `-wal` 复制 |
| 多 Agent 协作 Journal | 主数据库的 `engagement_events` 表 | 随主数据库同一快照恢复；append-only 数据必须完整复制 |
| 调度任务 | `data/schedule-jobs.json` | 与配置、时区和目标 Endpoint 一起保存 |
| Runtime 私有状态 | `.zhin/` | 按功能选择；不要通过 Agent 文件工具暴露 |
| 密钥 | Secret manager / 环境注入 | 单独轮换，不进入普通备份包 |

SQLite 备份应使用数据库快照或停写复制，不要在写入中直接复制单个文件。没有安装 `sqlite3` 命令时，用 Node 做在线备份，不用停机：

```bash
mkdir -p backup
for db in data.sqlite gateway.db; do
  node -e "const{DatabaseSync,backup}=require('node:sqlite');const[,src,dest]=process.argv;backup(new DatabaseSync(src,{readOnly:true}),dest)" ".zhin/$db" "backup/$db"
done
```

外部数据库使用对应引擎的备份工具，并定期做恢复演练。

**`.zhin/` 必须持久化**（容器卷、Kubernetes PVC）。项目数据库里的标记表 `zhin_gateway_store` 记着 gateway.db 的 id：gateway.db 丢了，Console 会保持关闭而不是重新开放初始化，需要恢复备份或 `zhin console init --reset-store`；redis / memory 项目没有这个标记，只能靠 `.zhin/` 持久化。丢了 `.zhin/gateway.db` 就丢了全部 Console 账号、会话、令牌与审计，丢了 `.zhin/keys/` 就解不开账号与模型凭据。升级到 ADR 0059 的版本时，网关第一次启动会把旧版存在项目数据库里的 Console 账号表迁入 `gateway.db`，完成前 Console 登录返回 503，见[升级说明](../migrations/gateway-storage.md)；降级前先 `zhin console migrate --revert`。

PostgreSQL / MySQL 部署要用 Console 的 SQL 控制台时，运行 `zhin db console-role` 创建受限账号（托管数据库没有建号权限时用 `--print-sql` 交给 DBA），并在 `pg_hba.conf` / MySQL 账号主机部分只允许实例所在主机登录，见[配置：`database.console`](../configuration/index.md#database-console)。

### 换一台机器 {#move-host}

账号、会话和配置都在项目目录里，整个目录搬过去就行。压缩包里有 `.env` 和 Console 账号，按密钥保管，用完删掉：

```bash
# 旧机器，在项目目录里
npx zhin stop
tar --exclude=node_modules -czf ../my-bot.tgz .

# 新机器，Node 版本要满足上面的要求
mkdir my-bot && tar -xzf my-bot.tgz -C my-bot && cd my-bot
pnpm install --frozen-lockfile
npx zhin start
```

- 新旧两份不要同时运行，否则同一个平台账号会互相挤下线，数据也会分叉。
- 用 `zhin service install` 装过开机自启的，旧机器先卸载：Linux 用 `npx zhin service uninstall --user`，macOS 不带 `--user`，Windows 要再运行它打印出来的命令。新机器重新安装。
- 用了外部数据库的，另外迁移数据库，或让新机器能连上原来的库。

## 6. 监控与告警

监控至少覆盖 HTTP 探针、进程重启次数、Endpoint 在线状态、SSE recovery gap、日志错误率、数据库容量、被冻结待人处理的协作（Engagement）和 Agent 失败/取消比例。其中实例崩溃、账号在线状态和内存，网关可以直接推送给你，见下文。

### 掉线与崩溃告警 {#alerts}

网关内置告警：实例崩溃、账号掉线时主动通知部署者本人，不用等用户来报。在 `zhin.config.yml` 里配置 `gateway.alerts`，至少一个渠道：

```yaml
gateway:
  alerts:
    name: 客户A的群机器人        # 告警里显示的部署名，默认是项目目录名
    channels:
      # 企业微信群机器人；密钥放 .env：ALERT_WECOM_URL=https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…
      - type: webhook
        format: wecom
        url: ${ALERT_WECOM_URL}
      # 用本实例的另一个账号私聊你（发不了崩溃告警，见下）
      - type: bot
        adapter: icqq
        endpoint: "10001"        # 发送账号，别用被监控的账号
        to: "20002"              # 你的 QQ 号
```

配好后运行 `zhin alert test`，每个渠道会收到一条测试通知，命令逐个列出成功或失败原因（网关正在运行时才能用；它会先重新读取 `gateway.alerts`）。

**会通知什么**（`events`，默认全开）：

| 事件 | 什么时候发 |
| --- | --- |
| `crash` | 实例异常退出、网关自动重启成功后发一条（冷却期内的多次合并为一条，附最后几行日志）；崩溃风暴后网关停止重启（`crashed`），或崩溃后 `downAfter`（默认 300 秒）内没恢复，立即发紧急告警；[有插件启动失败、机器人在没有它的情况下运行](#plugin-quarantine)时每个插件发一条 |
| `offline` | 账号持续不在线超过 `offlineAfter`（默认 120 秒）：掉线、被踢、登录失效、等扫码，或实例启动后账号一直没上线；短暂重连不算 |
| `memory` | 超过 [`gateway.memoryAlert`](./memory.md) |
| `recovery` | 发过告警的事情恢复了：实例恢复运行、账号重新上线、内存回落 |

在 Console 或 `zhin stop` / `zhin restart` 主动停止、重启实例不会告警；在 Console 停用的账号也不会。同一件事在 `cooldown`（默认 600 秒）内只发一次。

**渠道**：

- `type: webhook` 由网关直接发送，实例挂了也能发。`format` 决定请求体：`json`（通用，字段 `kind`、`level`、`project`、`title`、`text`、`details` 等）、`wecom`（企业微信群机器人）、`dingtalk`（钉钉，开了「加签」时填 `secret`；用「自定义关键词」时把关键词写进 `name`）、`feishu`（飞书，可填 `secret`）、`serverchan`（Server 酱，推到微信）、`bark`（iOS，紧急告警用时效性通知）、`slack`、`discord`。`json` 接收方需要鉴权时用 `headers`。
- `type: bot` 由运行中的实例用指定账号发出，走正常的发送链，所以能用任何适配器（QQ、Telegram、邮件适配器发邮件等）。实例崩溃时它发不出去，账号自己掉线也发不出去；至少再配一个 webhook。

URL 里通常带着接收方的密钥：写成 `${环境变量}` 放进 `.env`，和 `http.*` 一样展开；`url`、`secret`、`headers` 在 Console 里按密钥字段遮盖。发送失败只记网关日志（`gateway_alert_failed`，不含 URL），不会影响实例。修改 `gateway.alerts` 不用重启，一分钟内生效（实例启动、重启前也会重新读取）。完整字段见[配置参考](../configuration/generated.md)。

### 启动失败的插件 {#plugin-quarantine}

某个插件启动失败时，机器人会在没有它的情况下继续启动，其他插件和账号不受影响。`zhin status`、Console、[健康接口](#instance-health)和告警会写明是哪个插件、什么原因，完整堆栈在 `zhin logs`。修好后运行 `zhin restart`；不再需要就 `zhin disable <实例名>`。

内容审核、鉴权这类插件缺席时，机器人会把本该拦下的内容放过去，所以必须声明为不能缺少：官方内容审核插件已经声明；其他插件请在 `zhin.config.yml` 里列出实例名，它们启动失败时整个启动失败：

```yaml
required_plugins:
  - my-guard
```

找不出是哪个插件的错误、声明了却没安装的包，仍会让整个启动失败。安装、更新或启用插件后如果有插件因此启动不了，操作会自动回滚。`--standalone`、`--once` 以及旧配置迁移尚未完成的那次启动不做隔离。设计见 [ADR 0072](../adr/0072-plugin-quarantine.md)。

### 健康详情接口 {#instance-health}

`GET /api/gateway/health`（自定义 `http.base` 同样生效）由网关直接回答，实例挂了也能查，适合监控系统或管理多个部署的控制面轮询。需要带 `status.view` 权限的 API 令牌（`Authorization: Bearer …`）：

```bash
curl -H "Authorization: Bearer $ZHIN_CONSOLE_TOKEN" http://127.0.0.1:8068/api/gateway/health
```

返回 `{ success, data }`，`data.status` 是一句话结论：

| `status` | HTTP | 含义 |
| --- | --- | --- |
| `ok` | 200 | 实例在运行，账号都在线（或在 Console 停用），内存没超 `gateway.memoryAlert` |
| `degraded` | 200 | 实例在运行，但有账号持续不在线超过 `gateway.alerts.offlineAfter`（默认 120 秒），内存告警已触发，或有[插件启动失败](#plugin-quarantine) |
| `down` | 503 | 实例没在运行：崩溃、重启中、启动中或被主动停止 |

判定与[掉线与崩溃告警](#alerts)一致：短暂重连不算掉线，内存要持续超阈值才算。`data.problems` 逐条列出原因（`instance_not_running`、`endpoint_offline`、`memory_high`、`plugin_quarantined`），`data.instance` 是进程（PID、运行时长、最近重启次数、最后一次失败原因，不含日志），`data.endpoints` 是各账号（适配器、名称、`phase`、`offlineSince`），`data.memory` 是最近一次采样（RSS、堆、峰值、阈值）。实例没在运行或还没上报时 `endpoints` 为 `null`。`/pub/health` 仍只做存活探针、`/pub/ready` 仍只做就绪探针，它们不需要令牌，也不暴露账号信息。

告警只在网关运行时有效：网关自身或整台机器宕机时，还需要外部探针（`/pub/health`，或者 UptimeRobot 一类的在线监控）。`--standalone` 和 `--once` 不发告警。

内存：实例常驻内存的构成、测量脚本和可调的 V8 参数（`--max-semi-space-size`、`--max-old-space-size`）见 [内存占用与测量](./memory.md)。

前台运行时实例日志同时进入 stdout 与 `.zhin/logs/instance.log`；后台运行时网关自身输出写 `.zhin/logs/gateway.log`，实例日志写 `.zhin/logs/instance.log`，超过 10 MiB 自动轮转（保留 5 份）。告警应携带 Endpoint、Project、runtimeId 或 runId，避免只报一段错误文本。

### 实例日志打码 {#log-masking}

网关在收集实例 stdout / stderr 时逐行统一打码，再写入内存缓冲、`.zhin/logs/instance.log`、前台回显和 Console（`gateway.instance.logs`，持有 `status.view` 的用户可读），对插件透明。覆盖的写法（键名不区分大小写，下划线、连字符、驼峰都识别）：

- `token=…`、`token: …`、`--token=…`、`--token …`、`BOT_TOKEN="…"`；
- JSON / 对象键：`{"token":"…"}`、`{"appSecret":"…"}`、`{"apiKey":"…"}`、`{"access_token":"…"}`，以及转义过的 `{\"token\":\"…\"}`；
- `Authorization: Bearer|Basic|Token …`（保留认证方案，只隐藏凭据）、`X-Api-Key: …`、单独出现的 `Bearer …`、整条 `Cookie: …`；
- URL 查询参数：`?access_token=…`、`&key=…`、`&secret=…`、`&sign=…`、`&signature=…`；
- 独占一行的键值对（YAML、`.env`、`APP_SECRET = abc def`）的值取到行尾；值是对象或数组时整段替换；
- 值跨多行时（`credentials: {`、`'set-cookie': [`、YAML 的 `password: |`、独占一行的 `credentials:`、`'…' +` 续接的字符串），后面缩进比键更深的行逐行替换为 `[redacted]`；
- 中文键名（`密码`、`口令`、`令牌`、`密钥`、`秘钥`、`私钥`、`验证码`）与全角冒号 `：`；
- 与 `redactSecretText()` 相同的无键名形态：URL 中的口令（`postgres://admin:…@db`）、JWT、`sk-…` / `ghp_…` / `AKIA…` / `AIza…`、PEM 块、Telegram `/bot<id>:<token>`。

网关按行捕获实例日志，所以 PEM 块在这里的遮盖与 `redactSecretText()` 不同（后者对一段文字里任何标签的多行 PEM 块都整体遮盖）：同一行里完整出现的 PEM 块连正文遮盖；跨多行输出时只有 `… PRIVATE KEY` 私钥块的后续行会被遮盖，证书等其他 PEM 块的正文行原样保留。

`key` 只在作为完整键名（`key=…`）或 `apiKey` / `api_key` / `appKey` / `secret_key` / `EncodingAESKey` / `encrypt_key` 这类组合时才打码，`monkey: banana42`、`cacheKey`、`max_tokens` 这类不受影响。被打码的值替换为 `[redacted]`。规则由 `@zhin.js/logger` 的 `maskLogSecrets()` 提供，`FileTransport` 等开启 `maskSensitive` 的输出器也用同一套规则；`ConsoleTransport` 默认仍不打码。

Console 数据库页的表浏览（`db:select`，有 `ops.database.read` 权限即可）读 `SystemLog` 时也按这套规则打码，不改动库里已有的行；按 `message` / `name` / `source` 筛选或排序时，仍含未打码密钥的旧行不会出现在结果和计数里，避免靠筛选猜出原值。能执行原始 SQL 的账号（`ops.database.schema`）读到的仍是库里的原文。

实例写进项目数据库 `SystemLog` 表的日志（Console 日志页，`GET /api/logs`）入库前也用这套规则打码；读取时再打码一次，所以升级前已入库的行在 Console 日志页里同样不会露出原值，按关键词搜索也只匹配打码后的文字。这些旧行在数据库里仍是原文，到 `log.maxDays`（默认 7 天）后清理，也可以在日志页清空。

打码只是兜底：它按常见写法匹配，认不出任意格式里的密钥（例如不带键名的裸字符串），网关之外的日志去向（独立运行 `--standalone`、外部收集器直接读进程输出）也不经过它。插件仍然**不应该**把密钥、令牌或用户凭据写进日志。已弃用的 `runSupervisedInstance` 前台 inherit 模式（实例直接继承终端输出）、`--standalone` 模式，以及升级前已经写下的 `instance.log.*` 都不会经过打码。

Runtime Process Host 在启动和运行期间记录 `unhandledRejection`，避免未观察的后台 Promise 拒绝按 Node 默认策略直接结束整个进程；操作恢复仍由对应适配器负责，例如 ICQQ 心跳超时走网络断线与重连流程。启动、命令和消息发送中被调用方观察到的拒绝仍按原链路报错。停止 Runtime 时移除该监听器，不接管 `uncaughtException`；显式配置 Node `--unhandled-rejections=strict` 时仍遵循该严格退出策略。

## 7. 发布与回滚

1. 暂停会产生新副作用的入口，保留只读探针。
2. 备份数据库（含 `engagement_events`）、调度任务、配置与 lockfile。
3. 安装锁定依赖，运行 doctor、测试与一次性启动。
4. 启动生产进程，完成 [Console 标准验收](/console/#一次标准验收)。
5. 观察一个完整业务窗口，再解除旧版本与备份保留。

回滚必须恢复代码、lockfile、配置和数据的同一检查点。若新版本已经写入新 Schema 或外部副作用，不要只降级 npm 包；先执行迁移说明中的数据恢复方案。

## 事故检查顺序

1. `/pub/health` 是否可达。
2. 首页是否连接到预期 Host 与版本。
3. Endpoint 是否在线，统一收件箱是否收到事件。
4. 当前 generation 是否发布所需能力。
5. Database（含 `engagement_events`）与 SSE history 是否从同一权威恢复。

升级操作见[版本兼容与迁移](./upgrades)，页面级诊断见 [Console](/console/)。
