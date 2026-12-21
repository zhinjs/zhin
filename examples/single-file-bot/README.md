# single-file-bot

**一个 `plugin.ts` 就是一个机器人。** Zhin 里一个插件配一份配置就是一个可运行的机器人，所以入口统一叫 `plugin.ts`；本示例不建 `commands/`、`components/` 等任何子目录。

```ts
import { defineCommand } from 'zhin.js';

export const hello = defineCommand(
  () => 'Hello from single-file-bot! 👋 (试试发送 /status 查看运行状态)',
  { description: '打招呼' },
);

export const status = defineCommand(() => {
  const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
  return `single-file-bot 运行中 | RSS ${rssMb}MB`;
}, { description: '查看运行状态' });
```

**导出名就是命令名**（`export const hello` → `/hello`）。这和目录约定是同一种写法：放进
`commands/hello/index.ts` 时，把 `export const hello =` 换成 `export default`，定义本身一个字都不用改。

## 30 秒跑起来

本仓库内（根目录已 `pnpm install`）：

```bash
pnpm --filter single-file-bot dev
```

独立拷贝本目录时：

```bash
pnpm install
pnpm dev          # = zhin start --foreground --watch source config
```

然后：

1. 打开 [Remote Console](https://console.zhin.dev)
2. Host 填 `http://127.0.0.1:8068`。本示例未配 `http.token`：创建所有者之前，本机 Host 对所有人开放，Console 会直接进入初始化向导；创建所有者账号后用它登录（Host 只监听 `127.0.0.1`）
3. 进入 **Sandbox / 沙盒**，发送 **`/hello`** 或 **`/status`**

应收到 `Hello from single-file-bot!` 一类回复。编辑 `plugin.ts` 会热重载。

> Sandbox 默认 `commandPrefix: '/'`，所以发 `/hello`。若自己把前缀改成空字符串，发 `hello` 即可。

## 它是怎么工作的

- `package.json#zhin.entry` → `./plugin.ts`，`zhin start` 拉起的实例加载入口插件
- 主配置 `plugins` 声明 `@zhin.js/adapter-sandbox`（可选再挂真实平台，如 `@zhin.js/adapter-icqq`）
- `plugin.ts` 的命名导出（`export const hello = defineCommand(...)`）与 `commands/` 目录发现进**同一个** `CommandIndex`（冲突检查、generation 事务一致）
- 需要配置、`setup` 时照常 `export default definePlugin({ ... })`，命名导出的能力同样会注册

## 什么时候该升级成目录布局

单文件适合 demo / 一次性脚本。出现以下任一需求时，改用约定式布局
（[minimal-bot](../minimal-bot/) 或 `npm create zhin-app`）：

- 能力变多，需要按文件分工
- 带参数文件路由（如 `commands/remind/[time]/index.ts`）
- 希望改单个能力时只重建对应 Feature projection，而不是重载整个单文件插件

组件、中间件、事件处理、定时任务同理：`export const card = defineComponent(...)`、
`export const audit = defineMiddleware(...)`、`export const onJoin = defineHandler('notice.group.increase', ...)`、
`export const morning = defineSchedule('0 0 9 * * *', ...)`。拆成目录后 definition 不用改，默认导出到对应约定文件即可。
名字要在运行时才算得出来时（例如循环批量注册），再用 `setup({ addCommand })`。
