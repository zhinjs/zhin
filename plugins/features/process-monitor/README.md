# @zhin.js/process-monitor

Zhin Plugin Runtime 的进程启动检测与状态查询插件。

## 能力

- 通过 `data/process-state.json` 记录启动 PID、启动时间、正常退出标记、重启次数和崩溃次数。
- `process-status` Command 返回当前 PID、运行时长、内存和累计统计；Agent Tool 位于 `skills/process-monitor/tools/process-status/index.ts`（`readOnly: true`），只在 Skill 激活后披露。
- Console 页面（`pages/index/index.ts`，权限 `process-monitor:read`）通过 `pluginConsoleRpcToken` 展示实时 RSS/Heap 内存、运行时长、重启与崩溃统计以及主机环境详情。
- 可在首次启动、正常重启或异常崩溃后调用 HTTP Webhook。
- 每个插件 owner 独立持有 `ProcessMonitor` 实例、状态和信号监听器；generation dispose 时自动清理监听器。

## 安装与配置

```bash
pnpm add @zhin.js/process-monitor
```

```yaml
configVersion: 2
plugins:
  process-monitor: "@zhin.js/process-monitor"
process-monitor:
  enabled: true
  notifyOnStart: true
  notifyOnRestart: true
  notifyOnCrash: true
  notifyChannels:
    - type: webhook
      target: "${PROCESS_MONITOR_WEBHOOK_URL}"
```

`notifyChannels` 当前只接受 `webhook`。Webhook 使用 `POST application/json`，正文包含：

```json
{
  "event": "process_restart",
  "data": {
    "reason": "restart",
    "timestamp": "2026-09-19T10:00:00.000Z",
    "pid": 12345,
    "hostname": "bot-host",
    "platform": "linux-x64",
    "nodeVersion": "v24.0.0"
  },
  "stats": {
    "restartCount": 1,
    "crashCount": 0,
    "totalUptime": 3600000
  }
}
```

首次没有历史状态时记为 `start`；上次正常退出（`zhin stop` / `zhin restart`、`SIGTERM`/`SIGINT`，或退出码为 0）时记为 `restart`；没有正常退出记录时记为 `crash`，与运行了多久无关。运行期间每分钟记录一次存活时间，崩溃前的运行时长按最后一次记录计算，误差不超过一分钟。升级前留下的状态文件没有存活记录，仍按“五分钟内重新启动算崩溃”判断。

每个 Webhook 最多等待 10 秒，多个 Webhook 并行发送；发送失败写入日志（地址脱敏），不影响其他 Webhook。

## 分层配置（ADR 0050 / 0055）

所有字段只能在全局层修改；启停开关支持适配器、账号与会话四级（只影响 `process-status` 命令与工具在该会话是否可用）。通知走 Webhook，不发到聊天会话。

## Language / 语言

命令和工具反馈使用当前操作语言，账号绑定等异步流程固定开始时语言。用户名称、第三方内容和结构化协议字段保持原样；语言不改变权限、认证、通知或重试策略。参见[官方插件语言说明](../../README.md#语言与内容)。
