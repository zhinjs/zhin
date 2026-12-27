---
title: "没有服务器怎么办"
description: "没有云服务器时把 Bot 跑起来的几种办法：自己的电脑或 NAS、便宜的云服务器、容器平台，以及哪些平台不适合"
---

# 没有服务器怎么办

Bot 要一直开着才能收到消息，但不一定要买服务器：一台不关机的电脑就能跑。这页帮你选一个地方，并避开跑不起来的平台。

## 先看要满足什么

- **进程一直运行**，Node.js 22.19 或更高版本。请求来了才启动、处理完就冻结的平台不合适。
- **磁盘重启后还在。** 账号、会话和 Console 登录信息都存在项目的 `.zhin/` 里。
- **只运行一份。** 两份同时登录同一个账号会互相挤下线。
- **内存至少 512MB，建议 1GB。** 实测 256MB 在启动时就内存不足；512MB 连续处理 1500 条消息正常，峰值约 363MB。接了很多插件或把 HTML 转成图片时，按 1GB 准备。

## 怎么选

| 你的情况 | 选择 | 花费 |
| --- | --- | --- |
| 有不关机的电脑、NAS 或树莓派 | [放在家里](#home) | 电费 |
| 要稳定运行，或平台要求公网地址 | [云服务器](#vps) | 按月付费 |
| 熟悉容器，不想管系统 | [容器平台](#container) | 按用量付费 |

## 放在家里 {#home}

大多数平台由 Bot 主动连出去，**不需要公网 IP，也不用做端口映射**：

| 不需要公网地址 | 需要公网 HTTPS 地址 |
| --- | --- |
| QQ 官方（默认）、Telegram（默认）、Discord、KOOK | 企业微信、微信公众号、LINE |
| Slack（Socket Mode）、钉钉（`mode: stream`）、飞书（`mode: websocket`） | 上述平台改用 Webhook 模式时 |
| 与 Bot 在同一台机器或局域网里的 NapCat、OneBot | |

在项目目录里安装开机自启，之后电脑重启也会自动运行：

```bash
# Linux
npx zhin service install --user
sudo loginctl enable-linger $USER   # 没人登录也能开机启动
npx zhin stop                       # 之前手动启动过的，先停掉
npx zhin service start --user

# macOS：安装后立即启动
npx zhin service install

# Windows：再运行它打印出来的命令，才算装好
npx zhin service install
```

- 关闭电脑的自动睡眠，睡眠期间 Bot 不会回复。
- Windows 的自启任务要有用户登录才会运行，见[已知限制](./limitations.md#runtime)。

## 云服务器 {#vps}

选 1GB 内存、Ubuntu 或 Debian 的最低配即可。安装 Node.js 后，按[快速开始](../getting-started/index.md)创建项目，或者把本机的项目[搬过去](./production.md#move-host)，再照上面 Linux 的步骤设为自启。

不要直接把 8068 端口开到公网。需要在外面访问 Console 或接收平台回调时，按[生产部署](./production.md#_2-网络与鉴权)配置域名、HTTPS 和反向代理。

## 容器平台 {#container}

能长期运行容器、并且能挂持久磁盘的平台都可以试。Zhin 没有逐个平台验收过，按下面的参数填写，再确认重启后数据还在：

| 设置 | 值 |
| --- | --- |
| 镜像 | `ghcr.io/zhinjs/zhin` |
| 持久磁盘挂载到 | `/app` |
| 端口 | `8068` |
| 健康检查 | `/pub/health` |
| 实例数 | 固定 1，关闭自动休眠和自动扩容 |
| 内存 | 512MB 以上 |
| 环境变量 | `HTTP_TOKEN` 设为随机值，用来创建 Console 所有者 |

先在 Console 创建所有者，再把地址告诉别人，原因见[首次创建所有者](./production.md#first-owner)。容器以 uid 1000 运行，启动时报 `is the volume writable by uid 1000?` 说明挂载的磁盘没有写权限，要在平台上调整。

几个常见平台的限制（2026 年 12 月查阅，以官网为准）：

- **Fly.io**：512MB 的共享 CPU 机器约 3.69 美元/月，磁盘 0.15 美元/GB/月，见[价格](https://docs.fly.io/about/pricing)。
- **Railway 免费档**：每月 5 美元额度，约够 500MB 内存全天运行；每个服务最多 0.5GB 内存、一个 0.5GB 磁盘；几分钟没有对外流量会休眠，见[免费档说明](https://docs.railway.com/pricing/free-plan)。内存和磁盘都在下限，只适合试用。
- **Render 免费档**：15 分钟没有访问就停止，重启后磁盘清空，不适合跑 Bot，见[免费档说明](https://render.com/docs/free)。

## 不适合的平台

- **Vercel、阿里云函数计算、腾讯云函数**这类按请求运行的平台：返回响应后进程会被冻结或回收（见[阿里云的说明](https://help.aliyun.com/zh/functioncompute/processes-not-executed)），平台长连接会断，回复可能发不出去，磁盘内容也留不住。
- **Cloudflare Workers**：不是常驻的 Node.js 进程，Zhin 不能在上面运行。

## 下一步

- [生产部署与运维](./production.md)：配置 HTTPS、备份和告警。
- [平台适配器](../adapters/index.md)：查看每个平台的接入方式。
- [内存占用与测量](./memory.md)：内存紧张时怎么调整。
