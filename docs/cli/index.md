---
title: "CLI 参考"
description: "zhin 命令行的全部子命令：启动与停止、配置向导、插件安装与发布、诊断、给运行中的 Bot 发消息、定时任务与系统服务"
---

# CLI 参考

日常和 Zhin 打交道，基本就是和 `zhin` 这一个命令打交道：启动 Bot、改配置、装插件、诊断问题。它由 `@zhin.js/cli` 提供，项目里通过 `npx zhin …` 或 `pnpm exec zhin …` 调用。从零新建项目用的是另一个命令 `npm create zhin-app`。

```bash
npx zhin --help        # 查看全部命令
```

命令结果（列表、详情）写到标准输出，不带日志前缀，可以直接管道给其他程序；进度与诊断写到标准错误。全局选项 `--verbose` 让诊断行带上 `[时间][级别] [CLI]` 前缀；`--debug` 在运行中的实例返回内部错误时显示日志关联 id，并从实例日志里找出对应的那一行。

::: tip 在 Bot 项目外运行
项目里装了 `@zhin.js/cli`，`npx zhin` 直接用它。在项目外（例如新建独立插件、在插件目录发布），npx 会去 npm 下载名为 `zhin` 的包：

- 从 `zhin@4.0` 起，npm 上的 `zhin` 就是 `@zhin.js/cli` 的别名，`npx zhin <命令>` 与 `npx @zhin.js/cli <命令>` 完全相同。
- `zhin@3.x` 是早已停止维护的旧版框架包，不是这个 CLI。npx 缓存里还留着 3.x、或项目锁在 `zhin@^3` 时会运行到它，表现为命令不存在或启动报错。此时改用 `npx @zhin.js/cli`（任何版本都可靠），或用 `npx zhin@latest` 强制取新版。
:::

## 最常用的命令

| 我想…… | 命令 |
| --- | --- |
| 启动 Bot（开发模式，改代码自动热重载） | `pnpm dev`（即 `zhin start --foreground --watch source config`） |
| 在服务器上后台运行 / 查看 / 停止 | `npx zhin start` / `npx zhin status`、`npx zhin logs -f` / `npx zhin stop` |
| 由 systemd / Docker / PM2 托管（前台） | `pnpm start`（即 `zhin start --foreground --mode production --no-watch`） |
| 首次创建 Console 所有者 | `npx zhin console init`（或用启动时打印的链接在 Console 里完成） |
| 增加 Console 账号、重置密码 | `npx zhin console user create <用户名> --role viewer` / `npx zhin console user passwd <用户名>` |
| 接入平台、配置 AI 或数据库 | `npx zhin setup`（可加 `--adapters` / `--ai` / `--database`） |
| 环境或配置有问题 | `npx zhin doctor` |
| 检查配置文件是否有效 | `npx zhin config check` |
| 安装一个社区插件 | `npx zhin install <插件名>` |
| 临时停用 / 重新启用一个插件（不卸载） | `npx zhin disable <instanceKey>` / `npx zhin enable <instanceKey>` |
| 按功能查找插件和配置步骤 | `npx zhin use-cases` |
| 创建一个可独立发布的新插件 | `npx @zhin.js/cli new my-plugin --standalone` |
| 发布前检查插件 | `npx @zhin.js/cli plugin check` |
| 在插件里新增命令、中间件、工具等文件 | `npx zhin create command hello` |
| 在已有 Bot 项目里加一个本地插件 | `npx zhin new my-plugin` |
| 更新依赖（停实例 → 安装 → 启实例，失败回滚） | `npx zhin update` |
| 替别人部署 QQ / 微信个人号，不交出私有包令牌 | `npx zhin vendor`（见 [vendor](#vendor)） |
| 升级 Zhin | `npx zhin migrate --dry-run`，确认后去掉 `--dry-run` |
| 安装为开机自启的系统服务 | `npx zhin service install` |

下面按用途分组列出全部命令。

命令输出里的日期时间一律是本机时区的 `2026-11-15 00:15:56`（24 小时制，只有日期时为 `2026-11-15`），中英文界面相同：ISO 顺序在各地都不会读错，也能按文本排序，与 `zhin usage report` 的日期一致。

## 运行

### start / stop / restart / status / logs：网关与实例

```bash
zhin start [--foreground] [--mode development|test|production] [--environment <name>]
           [--watch source config | --no-watch] [--once] [--open] [--log-file <path>] [--standalone]
zhin stop [--timeout <ms>]
zhin restart [--gateway]
zhin status [--json]
zhin logs [-f] [-n <N>] [--level debug|info|warn|error] [--since <时间>] [--until <时间>]
          [--grep <文字>] [--name <日志来源>] [--interval <ms>]
```

`zhin start` 启动管理网关（常驻，承载 HTTP 与 Console）并由它拉起 Zhin 实例；默认后台运行，`--foreground`（`-f`）前台运行（开发、systemd、容器、PM2）。只有 `--foreground`、`--once`、`--standalone` 会前台运行：单写 `--mode production` 仍在后台，进程管理器里必须带 `--foreground`。网关在运行时，其余命令经本地控制套接字 `.zhin/gateway.sock` 请求网关：`stop` 停止实例与网关，`restart` 只重启实例（`--gateway` 重启后台网关），`status` 显示两者状态（未运行时退出码 3），`logs` 读取实例日志。网关未运行时 `stop` / `restart` 无事可做，`logs` 读取 `.zhin/logs/instance.log`。管理命令必须以启动网关的同一个系统用户运行。`start` / `restart` / `update` 只在项目根目录运行（项目根：带 `package.json` 且有 `zhin.config.*`（当前目录也认 `config.*`）或 `package.json` 依赖 `zhin.js` 的目录；pnpm 工作区成员归属工作区根，上级目录里零散的 `config.json` 不算；只有配置文件、没有 `package.json` 的目录不是项目，会提示补 `package.json`）：在非项目目录会提示用 `npm create zhin-app` 新建项目，在项目子目录（如 `plugins/x/`）会给出项目根路径和带原参数的重跑命令（路径含空格时加引号），以上情况都以退出码 1 结束、不写任何文件；项目根同时有多个配置文件时也报错，提示只保留一个。选项、退出码与 systemd 示例见 [zhin start](./runtime.md)。

日志行的格式是 `[2026-11-15 09:00:01.234][WARN] [来源] 内容`：文件和管道里带日期，终端里只显示时间。键值统一写成 `动作 | 键: 值 | 标记`（如 `usage_persist | status: failed | detail: …`）。

`zhin logs` 不带过滤条件时显示最近 `-n` 行（默认 200，最多 1000）。带上过滤条件时，依次搜索 `.zhin/logs/instance.log` 和轮转文件 `instance.log.1`…，不受网关 1000 行缓冲的限制，`-n` 表示最近多少行匹配的日志（最多 100000）：

- `--level warn`：WARN 及以上（ERROR）；
- `--since` / `--until`：`10m`、`1h`、`2d`（距现在），`09:00`（今天），`2026-11-15 09:00`，或带时区的 ISO 时间。日志行本身不带时区偏移，行里的时间和不带时区的写法都按运行 `zhin logs` 那台机器的本地时区解释（与写日志的实例在同一台机器、同一时区时才一致）；升级前写入的行只有时间、没有日期，会被跳过并在末尾说明条数；
- `--grep`：包含该文字的行，不区分大小写；
- `--name`：行首 `[来源]` 段，`icqq` 也匹配 `icqq:12345`。日志不记录插件名，按插件看日志就用它的日志来源。

堆栈等续行跟随它上面那条日志；`--grep` 命中续行时，会先输出它所属的那条日志行。`-f` 可以和过滤条件同用，只输出匹配的新行。日志是文本格式，没有 `--json`。

```bash
# 早上 9 点前后有没有执行定时任务、有没有报错
zhin logs --since 08:55 --until 09:10 --level warn
zhin logs --name icqq --grep reconnect -f
```

`zhin update` 见下文[更新依赖](#update-更新依赖)。

### runtime：项目工具

```bash
zhin runtime start [...]    # 前台运行网关，等同于 zhin start --foreground
zhin runtime inspect [--json]
zhin runtime codegen [dir] [--write] [--json]
zhin runtime build [--json]
zhin runtime publish [--execute|--resume] [--tag latest] [--json]
zhin runtime migrate [extract|cutover|verify|status] [--check|--write]
```

`--watch` 与兼容参数 `--no-watch` 互斥；都不传时不监听文件变化。

| 子命令 | 作用 |
| --- | --- |
| `start` | 前台运行网关与实例（`zhin start --foreground` 的别名），详见 [zhin start](./runtime.md) |
| `inspect` | 输出插件实例表：实例、包、来源（workspace / node_modules）、启用状态、features 数；`disable_plugins` 里的实例也列出并标「已停用」。`--json` 输出完整结构（各实例的 features 与子插件、构建顺序、已停用实例） |
| `codegen` | 扫描约定目录，输出插件能力的静态类型声明与 `capabilityGraph` 摘要；`--write` 写入目标目录的 `plugin.capabilities.d.ts`，`--json` 输出扫描结果。`dir` 默认当前目录 |
| `build` / `publish` | 作用于整个 workspace，按依赖顺序处理（单个插件用 `zhin build` / `zhin pub`）。两者都先打印计划：会处理哪些包、版本，跳过了哪些包及原因（没有 `build` 脚本 / `private: true`）；计划为空时明确说明。`publish` 默认 dry-run（打印计划并运行 `pnpm publish --dry-run`），加 `--execute` 才把全部非 private 包发到 npm（需要 npm 登录；先用临时 dist-tag 发布，全部成功后改到 `--tag`），进度写入 `.zhin/publish-journal.json`，中断后用 `--resume` 继续。`--json` 只输出计划（含 `empty` 字段），不执行任何命令。dry-run 计划为空时退出码为 0，`--execute` / `--resume` 计划为空时退出码为 1 |
| `migrate` | 生成并应用项目结构迁移计划：`--check` 只看计划，`--write` 原子写入，`status` 输出就绪报告 |

脚手架生成的项目里已有这些惯例脚本（`zhin migrate` 给升级的项目补齐的也正是这一组，缺哪个补哪个，已有的不动）：

```json
{
  "scripts": {
    "dev": "zhin start --foreground --watch source config",
    "start": "zhin start --foreground --mode production --no-watch",
    "stop": "zhin stop",
    "preview": "zhin preview",
    "build": "tsc --noEmit"
  }
}
```

要后台运行直接用 `zhin start`（默认就在后台），不需要单独的 `daemon` 脚本。

### service：系统服务 {#service}

```bash
zhin service install [--user]
zhin service start|stop|restart [--user]
zhin service status [--user]
zhin service uninstall [--user]
```

托管与开机自启的唯一推荐方式（[ADR 0062 §2](../adr/0062-one-path-per-task.md)）。`install` 按当前系统现场生成服务文件：Linux 写 systemd 单元（`--user` 为用户级，直接安装并设为开机自启；不带 `--user` 时生成到 `.zhin/service/` 并打印 `sudo` 安装命令），macOS 写 `~/Library/LaunchAgents/com.zhinjs.<项目名>.plist` 并用 `launchctl bootstrap` 加载，Windows 生成计划任务 XML 并打印 `schtasks` / NSSM 命令。

服务文件写入**当前**的 `node` 绝对路径和项目内 `node_modules/@zhin.js/cli/bin/zhin.js`，不经过 `npx`，所以 nvm / fnm / volta 安装的 Node 也能开机启动；更换 Node 版本或移动项目目录后重新运行 `zhin service install`。服务以前台方式运行网关（`zhin start --foreground --mode production`），**只在异常退出时重启**（systemd `Restart=on-failure`，launchd `KeepAlive.SuccessfulExit=false`），所以 `zhin stop` 或 `zhin service stop` 之后机器人保持停止，直到下次开机 / 登录或 `zhin service start`。

`zhin stop` 遇到由服务托管的前台网关时：服务文件是旧版（`Restart=always` / `KeepAlive: true`，网关会被立即拉起）就拒绝执行并提示改用 `zhin service stop` 或重新 `zhin service install`；新版服务文件则正常停止并说明何时会再启动。脚手架不再生成任何服务文件；老项目根目录里的 `.service`、`.plist`、`install-service.ps1`、`*-task.xml` 不再使用，可以删除。

服务文件里不能出现控制字符：项目路径含换行等字符时 `zhin service install` 直接报错。打印出来供复制的命令已按 shell（Linux / macOS 用 POSIX 单引号，Windows 用 PowerShell 单引号）转义；目标服务文件是符号链接时拒绝写入。

Windows 的限制（本版不改）：
- 计划任务用 `InteractiveToken` 登录类型，**没有用户登录时不会在开机后启动**；需要无人登录也运行时改用 NSSM。
- 计划任务的 `RestartOnFailure` 只在任务**启动失败**时重试，网关运行中崩溃不会被重新拉起。
- `zhin service stop` 用 `schtasks /End`，会**强制结束**进程，网关来不及正常停止实例。
- 用 NSSM 安装的是 Windows 服务，`zhin service start|stop|restart` 只操作计划任务；请用 `nssm start|stop|restart <名称>` 管理。

### alert：掉线与崩溃告警 {#alert}

```bash
zhin alert test
```

向 `gateway.alerts` 的每个渠道发一条测试通知，逐个列出成功或失败原因；有渠道失败时退出码为 1，网关未运行时为 3。配置方法见[生产部署 · 掉线与崩溃告警](../operations/production.md#alerts)。

### db：Console SQL 的受限账号 {#db}

```bash
zhin db console-role [--print-sql] [--role <账号名>]
```

PostgreSQL / MySQL 上，Console 的 SQL 控制台只用单独登录的受限账号执行（[ADR 0059](../adr/0059-gateway-storage-isolation.md)）。这条命令用主账号创建它（默认名 `zhin_console_<项目哈希>`），随机密码写进 `.env`（`ZHIN_DB_CONSOLE_USER` / `ZHIN_DB_CONSOLE_PASSWORD`），配置写入 `database.console` 的 `${…}` 引用；再运行时轮换密码。主账号没有建号权限时加 `--print-sql`：不建号，只打印 SQL 交给 DBA（密码位置是 `<ZHIN_DB_CONSOLE_PASSWORD>` 占位，真实值在 `.env`）。项目数据库里还有旧版 Console 账号表时拒绝，先完成迁移。完成后 `zhin restart`。`zhin doctor --fix` 做同样的事。SQLite 不需要。见[配置：`database.console`](../configuration/index.md#database-console)。

### console：初始化与用户管理 {#console}

```bash
zhin console init [--status [--json]] [--reset-store]
zhin console init [--database sqlite|mysql|pg|mongodb] [--database-<字段> <值> ...]
                  [--database-password-env <VAR> | --database-password-stdin]
                  [--owner <用户名>] [--display-name <显示名>] [--password-stdin] [-y]
zhin console user create <用户名> [--role viewer] [--display-name <显示名>] [--password-stdin]
zhin console user passwd <用户名> [--password-stdin]
zhin console user disable <用户名>
zhin console user enable <用户名>
zhin console user list [--json]
zhin console migrate [--revert]
```

Console 的用户、角色、会话、API 令牌与审计存在网关自己的 `.zhin/gateway.db` 里（[ADR 0049](../adr/0049-console-rbac.md)、[ADR 0059](../adr/0059-gateway-storage-isolation.md)），不在项目数据库里。这组命令与 Console 网页上的初始化向导、「访问控制」页做同一件事，适合在服务器上、容器构建里或忘记密码时使用。

- **作用于哪个项目**：从当前目录向上找到项目根（与 `zhin start` 同一口径：项目根：带 `package.json` 且有 `zhin.config.*`（当前目录也认 `config.*`）或 `package.json` 依赖 `zhin.js` 的目录；pnpm 工作区成员归属工作区根，上级目录里零散的 `config.json` 不算），在项目子目录（如 `plugins/x/`）运行也使用项目根的 `.zhin/gateway.db`，并在标准错误输出打印实际使用的路径（`账号库：…`）；找不到项目时提示 `npm create zhin-app` 并以退出码 1 结束，不创建任何文件。
- **经由谁执行**：项目的网关在运行时，命令经本地控制套接字 `.zhin/gateway.sock` 交给网关处理（连上即视为本机所有者），切换数据库、创建所有者立即生效；网关未运行时直接打开 `.zhin/gateway.db`（离线初始化与救援），先把旧版留在项目数据库里的账号表迁过来。套接字存在但属于其他系统用户或无响应时报错，不会绕过网关改文件。
- **`init`**：两步——选择数据库（默认保留当前配置，通常是 SQLite），再创建第一个所有者。不带参数时交互提问；`--status` 只用几行文字说明初始化状态与当前数据库，加 `--json` 输出 JSON（供脚本使用）。选择的数据库与当前一致（例如默认 SQLite 下 `--database sqlite`）时不写配置、不提示迁移、不重启实例。已经有所有者时报错退出，请改用 `zhin console user`。
  - `--database <dialect>` 换数据库，连接字段用 `--database-filename`、`--database-host`、`--database-port`、`--database-user`、`--database-database`、`--database-url`、`--database-db-name`、`--database-mode` 等传入；CLI 先测试连接，成功后写入配置，机密字段写进 `.env`。
  - 数据库密码有两种推荐方式（三种来源只能选一个）：`--database-password-env <VAR>` 引用已有环境变量（配置里写入 `${VAR}`）；`--database-password-stdin` 从标准输入第一行读取，写进 `.env`，配置里写 `${VAR}`。同时用 `--password-stdin` 时，第一行是数据库密码、第二行是所有者密码。
  - `--database-password <值>` 仍可用但**不推荐**：机密会留在 shell 历史与进程列表（`ps`）里，命令执行时会打印警告。
  - `--owner` 加 `--password-stdin` 可非交互创建所有者（密码取标准输入第一行，与 `--database-password-stdin` 同用时取第二行；至少 10 位）；加 `-y` 时缺少参数直接失败而不提问，适合脚本。
  - 标准输入不是终端（管道、`< /dev/null`、CI）时，`init` / `user create` / `user passwd` / `init --reset-store` 不会进入交互提问，而是直接报错退出（退出码 1）并提示改用 `--password-stdin` / `--owner` / `--yes`；`zhin setup`、`zhin onboard`、不带插件名的 `zhin install` 同理。
- **`user`**：`create` 默认绑定全局 `viewer`，`--role` 可指定 `owner` / `admin` / `operator` / `viewer` 或自定义角色；`passwd` 重置密码并吊销该用户的全部会话；`disable` / `enable` 禁用与恢复；`list` 列出用户名、显示名、状态、角色绑定和**用户 id**（`ai.personalPrincipals` 的键写 `user:<用户 id>`），`--json` 输出 `{ users: [{ id, username, displayName, disabled, roles }] }`。适配器 / 账号作用域的绑定在 Console「访问控制」里设置。
- **`init --reset-store`**：`.zhin/gateway.db` 丢失或被替换（项目数据库的标记 `zhin_gateway_store` 指向另一个 store）时 Console 保持关闭；确认放弃原有账号后用它重置（需先 `zhin stop`，会要求确认，`--yes` 跳过），重置记入新的审计日志，然后继续初始化。
- **`migrate`**：把旧版存在项目数据库里的 Console 账号表迁入 `.zhin/gateway.db`（网关启动时也会自动执行；网关运行时只显示状态）。`--revert` 写回项目数据库并清空 gateway.db，降级到旧版本之前必须执行，需先 `zhin stop`。见[升级说明](../migrations/gateway-storage.md)。
- `http.token` 只是**初始化令牌**：所有者创建之前有效，之后在所有接口上失效。

```bash
# 容器或服务器上的非交互初始化：先创建所有者，再开放端口
printf '%s\n' "$OWNER_PASSWORD" | zhin console init -y --owner admin --password-stdin
printf '%s\n' "$VIEWER_PASSWORD" | zhin console user create alice --role viewer --password-stdin
# 换 PostgreSQL：数据库密码在第一行、所有者密码在第二行，都不出现在命令行上
printf '%s\n%s\n' "$PG_PASSWORD" "$OWNER_PASSWORD" | zhin console init -y --database pg \
  --database-host db --database-user zhin --database-database zhin \
  --database-password-stdin --owner admin --password-stdin
```

成功时退出码为 `0`，失败（已初始化、用户不存在、数据库连接失败、参数缺失等）为 `1`。

## 配置与诊断

### setup：交互式配置向导

```bash
zhin setup                 # 完整向导
zhin setup --database      # 仅配置数据库
zhin setup --adapters      # 仅配置适配器（添加账号）
zhin setup --ai            # 仅配置 AI
zhin setup -y --adapter sandbox --enable-ai --install   # 非交互：只执行参数指定的步骤
zhin setup --decisions     # 可选的 TypeSafe Jev 决策服务（需要已有 AI 配置）
zhin setup --bootstrap     # 仅生成引导文件（SOUL.md / TOOLS.md / BOT.md；已有 AGENTS.md 且无 BOT.md 时沿用 AGENTS.md）
zhin setup --global        # 在 ~/.zhin 初始化全局实例
zhin setup --locale en     # 设置项目语言（zh-CN 或 en），可与其他选项组合
```

向导修改的就是 [`zhin.config.yml`](../configuration/index.md) 中对应的部分，密钥写入 `.env`。非交互参数：`--adapter <name>`（可重复）添加适配器（加 `-y` 时不询问凭据：需要填写的留空写进 `.env` 并列出来，已经配置过的适配器保持不变），`--enable-ai` 启用 AI（模型服务之后在 Console 添加；已有的 `ai` 和 `database` 配置保持不变），`--skip-ai` / `--skip-adapters` 跳过对应引导步骤，`--install` 立即安装所需依赖（与 Console 相同的白名单），`-y` 不提问、只执行参数指定的步骤。

不传 `--locale` 时保留项目已有的语言；语言与时区相互独立，详见[语言与本地化](../configuration/localization.md)。

选择网络数据库时，CLI 会检查端口范围，把连接字段写成环境变量引用，实际值写入 `.env`。完成后运行 `npx zhin config check`，可以在启动前发现缺失的数据库变量；如果连接值只在 `.env.production` 里，使用 `npx zhin config check --environment production`。

### config：读写配置

```bash
zhin config list                       # 完整配置（敏感值打码）
zhin config get <key>                  # 点路径 ai.enabled 或 JSON Pointer /plugin/key.with.dot
zhin config set <key> <value>          # value 按 JSON 解析，失败时作为字符串
zhin config unset <key>                # 别名 delete / del
zhin config path                       # 显示本地配置文件路径
zhin config check [--fix] [--json] [--strict]
```

`get` / `set` / `unset` / `list` **默认连接运行中的 Host**（`POST {base}/console/request`）：写入先读取配置版本，再用 `config:patch-project` 一次性提交，由 Host 完成 CAS、Schema 校验、保存和按需生效。CLI 不自己读改写文件，也不重试。

- 连接：未给 `--host` 时只经**本项目网关**的本地控制套接字（`.zhin/gateway.sock`）连接，以本地所有者身份执行（设置了 `ZHIN_CONSOLE_TOKEN` 时以该令牌的身份）。本项目网关没有运行时命令直接失败并提示「本项目的网关未运行（zhin start 启动，或加 --offline 离线读写配置文件）」，**不会**按配置 `http.port` 去连 `127.0.0.1`——那个端口上可能是另一个项目的网关。确需连接其他地址时显式 `--host <url>`：token 取 `ZHIN_CONSOLE_TOKEN`（或 `--token-env <name>` 指定的变量）；本机地址（`127.0.0.1` / `localhost` / `[::1]`）会先读对方 `/pub/health` 的项目标识，与当前项目不一致就拒绝，不发送请求和令牌；对方**没有报告**项目标识（旧版网关或 `--standalone` 实例）时同样拒绝并以非零状态退出——升级该网关并用 `zhin start` 启动本项目，或在确认目标无误时加 `--allow-unverified-host`（只给出警告后继续；项目标识不一致时该选项不起作用）。非 loopback 地址携带 token 必须用 HTTPS。`zhin send`、`zhin schedule`、`zhin watch` 与 `zhin packages … --live` 遵循同样的规则（前三个也接受 `--host <url>`；以上命令都接受 `--allow-unverified-host`）。
- **Host 未运行时直接失败，不会回退到离线写文件。** 需要离线操作时显式加 `--offline`：用与 Host 相同的 `patchProject` 规则（版本检查、插件声明不可改、逐段 Schema 校验）在本地校验后保存；不启动 Runtime、不执行插件 `setup`、CLI 不向 Host 发送任何请求，但加载插件声明时会执行模块顶层代码（模块自身可能访问网络）。离线保存不会让运行中的 Host 生效，需要 `--watch config` 或在 Console 中「应用配置」。
- 写敏感字段（Schema 标为 secret / writeOnly / password，或 token、密码类键名）时，值写进项目 `.env`，配置里保留或改为 `${VAR}` 引用：沿用该字段原来引用的变量名（如 `${HTTP_TOKEN}`），原来不是引用时按路径生成（`http.token` → `HTTP_TOKEN`，重名时加 `_2`）；`.env.<环境>` 已定义该变量时写到那里。输出只说明写到了哪个变量，从不回显值。确实要明文写进配置文件时加 `--plain`（会打印警告）。Console 保存配置走同一规则。
- 读取默认按 Schema 打码：`secret` / `writeOnly` / `hidden` / 密码字段、密钥类键名以及未展开的 `${...}` / `env://` 引用都显示为 `[redacted]`；加 `--reveal` 才输出原值。
- `get` / `list` / `set` / `unset` 加 `--json` 时只输出一行紧凑 JSON，便于脚本处理；不加时只输出可读文本（`config path`、`config check` 的输出格式见各自说明）。
- 退出码 `6` 时会同时输出 `requestId` 与 `expectedRevision`（`--json` 在结果对象中，否则打印到 stderr），用于核对这次写入。其他失败只显示原因；加全局选项 `--debug` 才在 stderr 附上这两项。
- 写不进去时给出可读原因：没有这个配置项时列出相近的配置项；数组下标越界时说明当前长度与追加办法（读出整个数组、加上新项后整体写回）。配置里的 `http.port` 已损坏而网关未运行时，提示先用 `--offline` 修复。

退出码是公开契约：

| 退出码 | 含义 |
| --- | --- |
| `0` | 成功：已保存并生效（或无需生效）；读取成功；`--offline` 已保存（尚未在运行中的 Host 生效） |
| `3` | 已保存，部分配置需重启后生效；输出列出这些配置项和重启命令：`http.port` 等网关启动时读取的配置用 `zhin restart --gateway`，其余用 `zhin restart`；`gateway.*` 由网关自动重新读取，会注明无需重启 |
| `4` | 版本冲突：配置已被其他地方修改，未保存；输出最新值（已打码；Schema 无法证明安全的分支，如 `if`/`not`/`contains`、嵌套 `$id`、非本地 `$ref`，整体打码） |
| `5` | 校验失败（含插件声明写入被拒）：未保存时输出字段路径；配置已保存但生效前校验失败时也返回 `5`，请用 `zhin config get` 核对 |
| `6` | 结果未知：写请求已发出但未收到确定回执（含网关 502/504 等非权威错误），或已保存但生效结果未确认。附带 `requestId` / `expectedRevision`；请先 `zhin config get` 核对，**不要直接重试** |
| `7` | 未连接到运行中的 Host：请求未发出，文件未修改 |
| `1` | 其他错误：参数错误、配置项不存在、鉴权失败（401/403）、Host 明确拒绝请求（未保存）；或**已保存但未生效**（被更新修订替代、部分配置生效失败/受阻，文件已写入） |

`config check` 校验配置文件，`--fix` 自动修复可以安全迁移的字段。数据库连接变量缺失本身就是错误；其他警告可以用 `--strict` 提升为错误，适合在 CI 中使用。

### doctor：环境诊断

```bash
zhin doctor [--fix] [--upgrade-l4]
zhin doctor --live <host-url> [--json]
```

检查 Node、端口、Token、配置等环境问题。不在项目根目录（判定口径同 `zhin start`）时只检查 Node 与 pnpm（`--upgrade-l4` 也一样），随后报「Zhin 项目」错误并以退出码 1 结束：非项目目录建议 `npm create zhin-app`，项目子目录给出项目根路径；`--fix` 此时也不写任何文件，诊断本身从不创建 `.zhin/`。`--fix` 自动修复能修复的项，不能自动修复的项仍列出「需手动修复」的方法，一项也修不了时会明确说明；有任何警告时不显示「所有检查通过」。网关运行时，Console「需要你处理」的每一项和暂时读不到的来源都列为警告，运行中网关与已安装的 `@zhin.js/gateway` 版本不一致时给出重启命令；网关未运行时读取 `.zhin/runtime-failures.json`，把其中记录的失败显示为「上次运行」：这个文件由实例（zhin.js）在运行中记下模型账号、适配器账号和 MCP 服务的最近一次失败，恢复后删除；还没有记录、或实例版本尚不写这个文件时，这一项不显示，也不报错。TypeScript 一项读取项目自己安装的版本（`node_modules/typescript`）和 `package.json` 声明的范围，不看 PATH 上的全局 `tsc`。「Zhin 包单实例」列出每个副本由谁依赖，例如 `zhin.js ×2：1.4.0 ← 根项目；1.2.0 ← plugins/foo ("~1.2.0")`，并给出具体修复（改哪个 `package.json`，或运行 `zhin migrate`）；副本经由其他已安装的包间接拖进来时，先沿依赖链指出是根项目或工作区成员的哪个直接依赖拖进了旧版本（如 `@zhin.js/config-yaml@1.1.0 → @zhin.js/runtime@1.1.0 → @zhin.js/kernel@1.1.9`），`pnpm.overrides` 只作为最后一条建议。「已停更的 Zhin 包」检查根目录和每个工作区成员的 `package.json`：直接依赖了已并入或删除的 `@zhin.js` 包（例如 `@zhin.js/config-yaml`，已并入 `@zhin.js/runtime` 的 `YamlConfigDocument`）时给出警告，写明改用什么、删除这个依赖；项目源码 import 了已删除的子路径（如 `@zhin.js/agent/tools`，改从 `@zhin.js/tool` 导入 `defineAgentTool`）时也给出警告并列出文件与行号；这类包的最后版本仍依赖旧的 Zhin 包，用 overrides 压住只是掩盖，完整清单见[已并入或停更的包](../migrations/retired-packages.md)。`--upgrade-l4` 诊断从最小项目升级到完整 AI 栈需要补什么。`--live` 读取运行中 Host 的就绪报告（需要 `ZHIN_CONSOLE_TOKEN` 里带 `status.view` 的 API 令牌，自定义 `http.base` 写进 URL 路径），`--json` 输出 JSON；就绪时退出码 `0`，否则 `1`，见[生产部署与运维](../operations/production.md#_2-网络与鉴权)。`--fix` 补写依赖时使用与 CLI 同一次发布的真实版本范围（如 `^1.1.11`），不写 `latest`；写入后运行 `pnpm install`。项目装了 `@zhin.js/gateway` 时，`doctor` 还在项目目录里加载网关的 `node-pty`：加载失败（多半是 pnpm 跳过了它的构建脚本）给出警告与修复命令，此时 Console 的本地终端不可用，见[原生依赖的构建脚本](../console/operations.md#native-build)。

HTTP 端口被占用、又不是本项目经控制套接字能连上的网关时，`doctor` 按配置的 `http.host` 与 TLS（`0.0.0.0` / `::` 换成回环地址）向 `<http|https>://<host>:<端口>/pub/health` 发一次不带任何凭据的请求，区分「另一个项目的 Zhin 网关」「本项目的另一个网关（控制套接字不可用）」「不经网关运行的 Zhin 实例」和其他程序（连接被拒、TLS 握手失败——例如自签证书——或超时时报「无法确认占用者」）；是别的项目的网关时，用它报告的项目标识与监听进程的工作目录比对，写出是哪个项目目录（pid），修复建议是到那里运行 `zhin stop` 或修改 `http.port`。项目根目录里还留着旧版脚手架生成的服务文件（按 `package.json` 的 `name`：`<name>.service`、`com.zhinjs.<name>.plist`、`install-service.ps1`、`<name>-task.xml`）时，「旧服务文件」一项提示可以删除，改用 `zhin service install`；`ecosystem.config.*` 只在 `package.json` 里没有 `pm2` 依赖、也没有 `pm2:*` 脚本时才提示。这一项只是提示（不计为警告），`doctor` 和 `--fix` 都不会删除文件。

### dev：联调本地 zhin 源码与独立插件

```bash
zhin dev link <zhin 源码路径> [--project <dir>] [--no-install]
zhin dev unlink [--project <dir>] [--no-install] [--force]
zhin dev link <插件目录> [--project <dir>] [--as <实例名>]
zhin dev unlink <实例名> [--project <dir>]
```

`<插件目录>` 的 `package.json` 有 `zhin` 字段时，把独立插件接进当前 bot：在 `plugins/` 建链接、写入 `./plugins/<实例名>`，并让插件的 `@zhin.js/*` 使用 bot 的同一份，改插件源码即热重载，见[独立插件热重载联调](/authoring/local-dev#dev-link-plugin)。

传 zhin 源码路径时，在外部插件项目里把 `zhin.js` / `@zhin.js/*` 整体切换到本地源码（打包完整依赖闭包并写入 `pnpm.overrides`，保证每个包只有一份实例），`unlink` 原样恢复。`doctor` 的「Zhin 包单实例」检查会发现多份实例并提示该命令。详见[本地联调指南](/authoring/local-dev)。

### onboard：项目引导（兼容别名）

```bash
zhin onboard [--quick] [--flow quickstart|full]
```

> 兼容别名（已从 `zhin --help` 隐藏）；交互式配置请统一使用 [`zhin setup`](#setup-交互式配置向导)。

在已有项目里复用现有配置、环境变量和数据，选择保留或重新配置。`--quick`（`-q`）只显示快速开始提示，不进入向导；`--flow` 默认 `full`，`quickstart` 问得更少。

### migrate：项目升级 {#migrate}

```bash
zhin migrate [--dry-run] [--no-install] [--include-pinned]
```

只在项目根目录运行，规则同 `zhin start`：在非项目目录或项目子目录（如本地插件包 `plugins/foo/`）运行时说明原因（子目录给出项目根和带原参数的重跑命令）并以退出码 1 结束，不改 `package.json`、不建目录、不运行包管理器。

正在运行的 CLI 若落后于 registry 上最新的 `@zhin.js/cli`，`--dry-run` 和正式执行都只打印醒目的黄色提示，然后按当前 CLI 的规则继续，不会中断，也没有跳过这次检查的选项。它还会清理旧版多写的内容，并在 `--dry-run` 里列出：去掉首尾空白、把连续空白压成一个空格后，与旧 CLI 写入的 `zhin start --mode production --no-watch` 相同的 `scripts.daemon`（命令文字有别的保留），以及不受 `minimumReleaseAge` 限制的项目里 zhin 包的 `name@version` 排除条目（其他条目保留）。预演和正式执行用同一个 CLI：先 `npx @zhin.js/cli@latest migrate --dry-run`，确认后再运行 `npx @zhin.js/cli@latest migrate`（pnpm 项目把这两次调用换成 `pnpm dlx @zhin.js/cli@latest`）。详见下文与[版本兼容与迁移](../operations/upgrades.md)。

把旧版本 Zhin 项目升级到最新：依赖、scripts 与目录结构。已并入或停更的 `@zhin.js` 包（见[已并入或停更的包](../migrations/retired-packages.md)）不升级；「已停更的 Zhin 包」一步列出声明它们的 `package.json`、替代包，以及项目源码里要改写的 import（文件与行号，如 `src/config.ts:2 '@zhin.js/config-yaml' → '@zhin.js/runtime'`；已删除的子路径 `@zhin.js/agent/tools` 同样列出，改为 `@zhin.js/tool`）。旧脚手架（`create-zhin-app` 1.3.19 及更早）写进项目的 `@zhin.js/console-contract`、`@zhin.js/page`、`@zhin.js/layout` 会自动改用 `@zhin.js/console`：页面里的 import、`zhin.features` 和依赖一起改。其余停更包只列出改法，不改源码也不删依赖：停更包导出的内容不一定全部搬进了替代包，改完 import 后自己删除依赖再运行 `pnpm install`。还有要手动改的地方、或配置仍是 v1 时，结尾显示「迁移未完成」并以退出码 1 结束。源码扫描跳过隐藏目录与 `node_modules`、`dist`、`build`、`out`、`coverage` 等依赖与构建产物目录；`lib` 也跳过，除非所在包的 `package.json`（`main` / `module` / `exports`）指向 `lib` 里的 `.js` 文件、且没有 `src` 目录（用纯 JavaScript 写的包，`lib` 就是源码）。最多读 5000 个源文件、访问 20000 个目录条目，达到上限时 `zhin migrate` 与 `zhin doctor` 都会提示「仅扫描了前 N 个源文件」；检查本身出错（如工作区文件读不了）时只打印警告，迁移照常继续。`--dry-run` 只打印计划，结束时提示「dry-run 结束：未写入任何文件，也未安装依赖。」；`--no-install` 跳过最后的 `pnpm install`。依赖升级到 registry（按项目 npm 配置，含镜像）上的最新发布：范围写成 `^x.y.z`，精确版本保持精确，`package.json#pnpm.overrides` 与 `pnpm-workspace.yaml` 的 `overrides:` 中的 `@zhin.js/*` 按目标 `zhin.js` 的依赖对齐。pnpm 工作区（`pnpm-workspace.yaml` 的 `packages`）里的每个包也一并升级 zhin 依赖：精确版本同样升级（保持精确），`workspace:`、`link:`、`file:` 等本地来源不动；scripts、engines 只改根目录。精确版本（如 `1.1.6`）默认保留，`--include-pinned` 才会一并升级；`npm:` 别名、`link:`、`file:`、git 等非 registry 来源即使加 `--include-pinned` 也保留（改写成 `^x.y.z` 会丢掉别名或来源）。完整升级流程见 [版本兼容与迁移](../operations/upgrades.md)。

项目目录（有 `zhin.config.*`）里，`zhin start` 在生产环境也要用 CLI 和管理网关，所以 `zhin migrate` 把 `zhin.js`、`@zhin.js/cli`、`@zhin.js/gateway` 一起放进 `dependencies`：只写在 `devDependencies` 的连同版本挪过去，两处都有时删掉 `devDependencies` 里的重复项，缺 `@zhin.js/gateway` 就补上（CLI 是 `latest` 等标签时用同一标签，否则用与当前 CLI 同批发布的版本范围）。`--prod` 安装因此不会丢掉启动所需的包。插件包（没有项目配置）的 CLI 仍留在 `devDependencies`。`zhin runtime migrate` 的 cutover 对私有（项目）包做同样的调整。

声明了 `@zhin.js/gateway` 的 pnpm 项目，`zhin migrate` 还在 `pnpm-workspace.yaml` 的 `allowBuilds` 中补齐网关原生依赖 `node-pty`、`ssh2`、`cpu-features`（没有该文件时创建；已有的 `true` / `false` 保留，pnpm 11 留下的 `set this to true or false` 占位值改为 `true`，已有的 `onlyBuiltDependencies` 列表也追加），随后的安装会构建它们。`package.json` 的 `packageManager` 字段固定了 pnpm 10 及更早版本、且项目有 pnpm 会读的 `onlyBuiltDependencies` 列表（`pnpm-workspace.yaml` 或根项目的 `package.json#pnpm`）时，三个包（`node-pty`、`ssh2`、`cpu-features`）一律只写进这个列表（已在列表里的不重复），不再写 `allowBuilds`（pnpm 10 按列表构建）；其余情况（固定了 pnpm 11，或没有固定 pnpm）照写 `allowBuilds`：pnpm 11 只读 `allowBuilds`，旧版 pnpm 忽略该键，重复写无害。是否跳过 `allowBuilds` 只看 `packageManager`，不看本机的 `pnpm --version`，因为部署或 CI 用的 pnpm 可能与本机不同（本机是 pnpm 10、CI 是 pnpm 11 时，不写就不会构建这三个包）。项目明确禁止构建的包不会加入任何允许名单（`allowBuilds`、`onlyBuiltDependencies`）：列在 `ignoredBuiltDependencies` 或 `neverBuiltDependencies`（`package.json#pnpm` 或 `pnpm-workspace.yaml`；项目在上层 pnpm workspace 内时也读根目录的这两个文件）中，或 `allowBuilds` 里写成 `false`（含 `ssh2@1.16.0: false` 这类带版本的键）。计划里按所在名单显示「已跳过：在 ignoredBuiltDependencies 中」或「已跳过：在 neverBuiltDependencies 中」；被禁止的包同时在允许名单里时两处都不改，只打印冲突警告。`set this to true or false` 占位值之外的非布尔值（如 `'false'`、`no`）原样保留并警告。`--dry-run` 与实际执行写入的内容一致。见[原生依赖的构建脚本](../console/operations.md#native-build)。

pnpm 11 默认不安装发布不满一天的版本（`minimumReleaseAge`），刚发布的 Zhin 版本会被留在旧版本（`Already up to date`）。因此 `zhin migrate` 把升级目标以 `name@version` 写进 `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude`（与 pnpm 在新脚手架里写的形式相同，已覆盖的条目不重复）。只在冷却期可能生效时才写：项目把 `minimumReleaseAge` 设为大于 0 的值，或没有设置、但项目可能用 pnpm 11 及以上。pnpm 版本只看 `packageManager` 字段：没有固定 pnpm 时，即使本机是 pnpm 10 也按「可能是 pnpm 11」处理，因为部署或 CI 可能用 pnpm 11；这时只有 `pnpm-workspace.yaml` 的 `minimumReleaseAge: 0` 能让它不写。读取位置随 pnpm 版本：pnpm 11 及以上只读 `pnpm-workspace.yaml`（pnpm 11 不再读 `package.json` 的 `pnpm` 字段，`.npmrc` 只读认证、registry、TLS 与代理设置，所以写在这两处的 `minimumReleaseAge: 0` 不关闭冷却期）；`packageManager` 固定 pnpm 10 及更早版本时，还读项目 `.npmrc`（`minimum-release-age`）与 `package.json#pnpm`。设为 `0`，或没有设置且固定的是 pnpm 10 及更早版本时不写，并打印一行原因（用户级与全局 pnpm 配置不读取）。migrate 在安装后逐个读取 `node_modules`，列出每个包升级前后的实际版本；有包没装上声明的版本时以失败退出并说明原因（发布冷却期、`overrides` 冲突等）。`zhin doctor` 也会在已安装版本不满足 `package.json` 声明时给出警告和修复命令。

`zhin migrate` 只补当前脚手架也会创建的目录（`data/`、`plugins/`），不再创建 `src/plugins`；`SOUL.md` / `TOOLS.md` / `AGENTS.md` 只在项目使用 AI（配置启用 AI 或声明了 `@zhin.js/agent`）时补齐，仍是旧中文模板的文件会升级并留 `.bak`。

`zhin migrate` 不改配置文件。启动报 `configVersion must be 2` 或 `zhin doctor` / `zhin config check` 提示 v1 配置时，使用下文的 `zhin migrate instances`。`zhin runtime migrate` 是旧插件能力代码迁移，与配置版本无关。

#### migrate inference：迁移旧 AI 模型配置

```bash
zhin migrate inference [--mapping <file>] --output migration.json     # 离线预览
zhin migrate inference --apply migration.json --maintenance --backup-confirmed [--with-credentials]
zhin migrate inference --finalize migration.json --maintenance --backup-confirmed
zhin migrate inference --sessions-only --mapping <file> --output <file>   # 只把旧 Session 绑定到现有 Profile
```

离线预览并迁移旧的 `ai.providers` 等模型配置与 Session，不加载 `.env`，也不启动 Bot。`--apply` 与 `--finalize` 必须同时带 `--maintenance`（确认 Bot 已停止）和 `--backup-confirmed`（确认已备份配置、数据库与加密主密钥）；非 SQLite 数据库用 `--state-snapshot <file>` 提供旧元数据，`--database-config <file>` 提供离线数据库连接。完整步骤与恢复边界见[Provider 接口升级](../ai/provider-upgrade.md)。

## 插件

### new：创建插件

```bash
zhin new [plugin-name] [--standalone] [--type normal|service|adapter] [--package-name <npm 包名>] [--is-official] [--skip-install]
```

**这是创建插件的唯一官方入口。** 插件名须匹配 `/^[a-z][a-z0-9-]*$/`；不传参数时进入交互式问答。非交互环境（CI、脚本、无 TTY）不会提问，必须同时给出插件名称和 `--type`，否则立即报错退出。普通插件模板的示例命令是 `commands/<name>/index.ts`（`<name>`）和它的子命令 `commands/<name>/echo/[text]/index.ts`（`<name> echo <文本>`）。

- **独立插件（要发布到 npm 的外部插件）**：`npx @zhin.js/cli new my-plugin --standalone`，在当前目录下生成 `./my-plugin/`，不需要事先有 Bot 项目，也不会修改任何 `package.json`。生成物包含 `package.json#zhin` 清单、默认导出 `definePlugin()` 的 `plugin.ts`、约定目录、`tests/`、`README.md`，开箱可 `pnpm test` / `pnpm typecheck` / `pnpm publish`。
- **项目内本地插件**：在 Bot 项目根执行 `zhin new my-plugin`（不加 `--standalone`），生成到 `plugins/<name>/`，把它加进根 `package.json` 的 `dependencies` 并安装，再在主配置的 `plugins` 下挂载，发送 `/<name>` 就能试。加了 `--skip-install`、安装失败或改不了配置时，命令会打印要手工添加的那一行。

- 包名默认是 `zhin.js-<name>`；也可以用 `--package-name` 指定自己的名字或 scope（如 `@me/zhin-plugin-x`）。`@zhin.js/` 作用域只留给官方插件（`--is-official`）。
- `zhin.js` 与能力包（`@zhin.js/command`、`@zhin.js/skill` 等）写成 peerDependencies，版本是从已安装版本推导出的 `^x.y.z`；同样的版本也写进 devDependencies，供本地测试和类型检查使用。
- 构建产物按[发布包目录规范](../contributing/publishing.md#发布包目录规范)组织：
  - `src/` 是库代码，`pnpm build` 把它编译到 `lib/`（`.js` + `.d.ts`），`main`、`types`、`exports` 都指向 `lib/`。
  - `zhin.entry` 是 `./plugin.js`，本地运行时会自动回退到 `plugin.ts`。打包（`pnpm pack` / 发布）时，`prepack` 先运行 build，再用 `scripts/build-runtime-entries.mjs` 把 `plugin.ts` 和约定目录编译成同目录的 `.js`，其中对 `src/` 的导入会改写到 `lib/`；`postpack` 再把这些生成文件清掉。
  - `files` 是白名单，只发布 `lib/`、`plugin.js`、约定目录里的 `.js`、`schema.json`、`skills/`、`agents/` 和文档，不发布 `.ts` 源码、测试和配置。

  见 [definePlugin · 开发入口与 npm 发布入口](../authoring/define-plugin.md#开发入口与-npm-发布入口)。
- 生成的 `pnpm test`（Vitest）和 `pnpm typecheck`（`tsc --noEmit`）直接可用，不需要设置 `NODE_ENV`。
- `--skip-install` 同时跳过插件目录和项目根的 `pnpm install`。

### create：生成约定目录文件 {#create}

```bash
zhin create <command|middleware|handler|tool|component> <name> [--cwd <插件目录>] [--force] [--event <事件>]
```

在当前插件包里生成一个能力文件，省去手写约定目录与 `package.json#zhin` 清单。插件包是从当前目录向上找到的第一个 `package.json`，它必须带 `zhin.type: "plugin"` 清单（`zhin new` 生成的插件、Bot 项目根都满足）；`--cwd` 指定别的起点。

| 类型 | 生成文件 | 默认导出 | Feature 包 |
| --- | --- | --- | --- |
| `command` | `commands/<path>/index.ts` | `command`（`zhin.js/command`） | `@zhin.js/command` |
| `middleware` | `middlewares/<name>/index.ts` | `middleware`（`zhin.js/middleware`） | `@zhin.js/middleware` |
| `handler` | `handlers/<path>/index.ts` | `handler`（`zhin.js/handler`） | `@zhin.js/handler` |
| `tool` | `tools/<name>/index.ts` | `defineAgentTool`（`@zhin.js/tool`） | `@zhin.js/tool` |
| `component` | `components/<name>/index.tsx` | `component`（`zhin.js/component`） | `@zhin.js/component` |

```bash
zhin create command gh/issue                         # commands/gh/issue/index.ts → /gh issue
zhin create command echo/[text]                      # 末段 [text] 是必填参数，模板里已声明 params.text
zhin create handler message/receive                  # 事件由路径推断：message.receive
zhin create handler welcome --event notice.receive   # 路径不是内置事件时用 --event 指定
zhin create tool lookup
```

- 名称每段需匹配 `/^[a-z][a-z0-9-]*$/`。`command` 与 `handler` 可以用 `/` 分段；`command` 的最后一段可以是必填参数目录 `[name]`（`[[name]]`、`[...name]` 请手动创建，见[命令](../authoring/commands.md)）。
- 模板是能通过类型检查的最小默认导出，按需修改即可。
- `package.json`：`zhin.features` 里没有对应 Feature 包时追加 `{ package, api }`；插件还没有依赖它时，按 `zhin new` 的规则写进 `peerDependencies`（`optional`）和 `devDependencies`，版本跟随插件自己的 `zhin.js` 写法（`workspace:` 仍用 workspace 链接，否则用发布版本 `^x.y.z`）。在 Bot 项目根生成时，`zhin.js` 自带的四种能力（command、middleware、handler、component）不需要改 `package.json`；`tool` 会把 `@zhin.js/tool` 加进 `dependencies`。已有的条目不会重复添加，其余字段与格式（2 空格缩进、末尾换行）保持不变。依赖有变化时会提示运行 `pnpm install`。
- 目标文件已存在时报错退出（退出码 1），加 `--force` 覆盖。
- `zhin add <包名>` 是 `zhin install` 的旧写法，仍可用（会提示改用 `zhin install`）；创建插件用 `zhin new`。

### install：安装插件

```bash
zhin install <插件名或 git 地址> [--no-enable] [--dry-run]
```

只在项目根目录运行（`-g` 全局安装除外），规则同 `zhin start`：在非项目目录或项目子目录运行时说明原因（子目录给出项目根和带原参数的重跑命令）并以退出码 1 结束，不运行包管理器、不写任何文件（包括 `.zhin/`）。

默认会用 pnpm 安装，再把包引用写进 `zhin.config.yml` 的 `plugins.<instanceKey>`；业务参数写在顶层同名实例块，启停由 `disable_plugins` 控制（用 [`zhin enable` / `zhin disable`](#enable-disable) 修改）。插件 Schema 有无默认值的必填字段（例如适配器的 `endpoints` 账号）时，只安装依赖、不写声明，并提示缺少的配置项：在 Console 填写后声明（`gateway.plugins.declare`），或运行 `zhin setup --adapters`，或手动在配置文件中添加 `plugins.<instanceKey>` 与实例块后重启。

| 选项 | 说明 |
| --- | --- |
| `-D, --save-dev` | 写入 `devDependencies` |
| `-g, --global` | 全局安装（不启用插件） |
| `--no-enable` | 只装依赖，不改配置 |
| `--dry-run` | 打印将执行的安装和配置改动，不实际写入 |

网关在运行时（`zhin start`），安装经网关的依赖事务执行：先停止实例，运行包管理器，再启动实例并等待就绪；失败时恢复 `package.json`、锁文件与配置并重新启动旧版本。进度实时输出到终端。经网关只能安装 npm 注册表包（`name` 或 `name@范围`）；git 地址、本地路径与 `--save-dev` 需先 `zhin stop`。网关未运行时直接在项目里执行。

安装完成后，CLI 先输出「正在核对 registry latest…」，再把 `node_modules` 里实际装上的版本与目标版本比较：指定了精确版本或 dist-tag（`name@1.2.3`、`name@=1.2.3`、`name@v1.2.3`、`name@next`）时以它为准，指定了范围（`name@^1`）时是该范围内最新的版本，否则一律是 registry 的 `latest` 标签（不看 pnpm 写进 `package.json` 的范围——那是按被暂缓的旧版本写的）。没装上时不打印「✓ 完成」，而是「! … 部分完成」（标准输出），并在标准错误输出逐个列出原因，例如「@zhin.js/plugin-qrcode 1.1.38 发布不足 24 小时，已被 pnpm 发布冷却（minimumReleaseAge）暂缓，当前为 1.1.37（约 5 小时后可安装）；需要立即升级请运行 zhin migrate」。pnpm 11 默认不安装发布不满一天的版本，会静默装上一个版本；Zhin 包用 `zhin migrate` 立即升级（它会写 `minimumReleaseAgeExclude`；`package.json` 里写成精确版本时提示加 `--include-pinned`；网关在运行时提示先 `zhin stop` 再 migrate，完成后 `zhin start`）。其他包、以及指定了版本或 dist-tag（如 `@1.2.3`、`@next`）的安装，提示把 `name@版本` 加进 `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` 后重装，或等冷却期结束。目标版本已在 `minimumReleaseAgeExclude` 里、或不是冷却期造成的（registry 镜像未同步、`overrides` 等）会单独说明。冷却时长按项目的 pnpm 读取：`pnpm-workspace.yaml` 的 `minimumReleaseAge`；pnpm 10 及更早版本还读项目 `.npmrc` 的 `minimum-release-age` 与 `package.json#pnpm`；都没有时 pnpm 11 默认 1 天。整个核对最多约 10 秒，第一个查询连不上 registry 就放弃，离线时不影响安装。项目语言（`zhin.config` 的 `locale`）为 `en` 时提示用英文。

### uninstall：卸载

```bash
zhin uninstall <name> [--remove-pkg] [--remove-dir]
zhin uninstall plugin <name> [--remove-pkg] [--remove-dir]
zhin uninstall adapter <name> [--remove-pkg]
```

只在项目根目录运行，规则同 `zhin install`：在非项目目录或项目子目录（如 `plugins/foo/`）运行时说明原因并以退出码 1 结束，不写任何文件。

`zhin uninstall <name>` 与 `zhin install <name>` 对称，自动判断类型：`name` 是本项目的依赖或已声明的插件实例时按写法卸载（包名含 `adapter-` 的按适配器处理），否则按官方适配器的简称（`icqq` → `@zhin.js/adapter-icqq`）查找；都不是时报「`<name> 没有安装`」并以非零状态退出，提示 `zhin uninstall plugin` / `adapter` 的写法。按写法的名字和它代表的官方适配器在项目里都有、又是不同的包时（例如同时依赖库 `icqq` 和 `@zhin.js/adapter-icqq`），报歧义、什么也不卸载并以非零状态退出，请改用 `zhin uninstall plugin icqq` 或 `zhin uninstall adapter icqq` 写明。「已安装」指 `package.json`（含工作区成员）的依赖里有这个包、已在 `plugins` 声明了实例，或配置里有它的段；只是能从 `node_modules` 解析到（例如被提升的间接依赖）不算。`zhin uninstall help` 显示本命令的帮助。`plugin` / `adapter` 子命令照旧可用。`name` 可以是 npm 包名或 instanceKey；没有安装的名字（不是依赖、也不是已声明的插件实例）会被拒绝（退出码非零），不会停启实例；`--remove-pkg` 同时从 `package.json` 移除依赖。卸载插件时若存在本地插件目录 `./plugins/<name>`：加 `--remove-dir` 直接删除、不再询问（交互终端也一样）；不加时在交互终端里询问（默认保留），非交互环境（管道、CI）保留目录。`package.json` 仍依赖这个本地包（没加 `--remove-pkg`，或还有其他实例在用）时，目录一律保留并给出提示，以免留下指向已删目录的依赖。网关在运行时经网关执行（停启实例、失败回滚）。系统服务用 `zhin service uninstall` 卸载。

### enable / disable：启用或停用插件实例 {#enable-disable}

```bash
zhin disable <instanceKey 或包名>
zhin enable <instanceKey 或包名>
```

把已安装并已声明的插件实例加入或移出配置文件的 `disable_plugins`，不改依赖、不删实例配置块（彻底移除用 `zhin uninstall plugin`）。参数是 `plugins.<instanceKey>` 的实例键；包名只在它只声明了一个实例时可用，多实例时须写实例键。

| 情况 | 结果 |
| --- | --- |
| 网关在运行（`zhin start`），实例运行中 | 经网关事务热生效：备份配置 → 写入 `disable_plugins` → 在运行中的实例里应用（一次换代：停用即退役该实例的命令、中间件、工具、页面等全部能力，启用即装配并提交）。实例不重启，适配器不重新登录；输出「已热生效，实例未重启」。需要 `plugin.manage` 权限，本地 socket 视为所有者 |
| 需要重启的情况 | 插件在 `package.json#zhin.toggle` 声明 `"restart"`、含原生模块、实例启动后项目依赖或锁文件有变化、实例版本较旧，或热应用失败时，自动改为：停止实例 → 启动实例并等待就绪，输出里写明重启原因；启动失败时恢复配置文件并启动原实例（不运行包管理器） |
| 网关在运行，实例未运行 | 只写入配置，下次启动实例时生效 |
| 网关未运行 | 直接写入配置文件，下次 `zhin start` 时生效 |
| 已是目标状态 | 成功退出，不改配置，也不重启实例 |
| 未声明、保留键（`http`、`plugins` 等）、项目根插件 | 报错，退出码 1 |
| `enable` 时包未安装、依赖无法解析或实例配置不通过插件 Schema | 报错，退出码 1，配置不变；`disable` 不要求包仍已安装，可用来先停掉一个损坏的插件 |

### update：更新依赖

```bash
zhin update [包名 | 包名@精确版本 ...] [--dry-run]
```

不带包名时更新全部依赖（`pnpm update`；pnpm 工作区里是 `pnpm update -r`，工作区成员一起更新）。不带版本的包名必须是根项目或工作区成员已声明的依赖，否则报错「不是本项目的依赖」（安装请用 `zhin install <包名>`）并以退出码 1 结束，不停止实例、不改任何文件；`包名@精确版本` 对未声明的包仍按安装处理。网关在运行时经网关执行同一事务（停实例 → 更新 → 启实例，失败回滚），否则直接执行。

`zhin update`（含 `--dry-run`）只在项目根目录运行，规则同 `zhin start`：在非项目目录或项目子目录运行时说明原因（子目录给出项目根和带原参数的重跑命令）并以退出码 1 结束，不探测网关、不运行包管理器、不写任何文件；项目根同时有多个配置文件时也报错。

`--dry-run` 只列出会升级的包：按根项目和每个工作区成员分组，每组里 Zhin 包（`zhin.js`、`@zhin.js/*`）排在最前面，`@types/node` 等放在「其他依赖」；写出「当前 → 目标」版本和 `package.json` 里的范围，registry 的 `latest` 标签超出范围时一并说明（不会升级）。「最新」一律指 `latest` 标签，不是 registry 上版本号最大的版本：已废弃的旧版本线（例如 `latest` 是 1.1.38 时的 5.0.1）不会被当作最新，也不作为升级建议。目标版本按范围从 registry 查询，与 pnpm 相同：`latest` 落在范围内时就是它，否则取范围内最高的版本；不写任何文件，也不停止或重启实例。pnpm 的 `minimumReleaseAge` 可能让刚发布不满一天的版本暂缓。

实际执行后，CLI 读取 `node_modules`，把每个包装上的版本与目标比较（规则、提示与时限同 install）：不带包名时检查根项目声明的全部 Zhin 包（`zhin.js`、`@zhin.js/*`），带包名时检查这些包（只由工作区成员声明的包读该成员的 `node_modules`，成员目录下没有时按 Node 的解析读根目录提升（hoisted）的副本，多个成员声明同一个包时取已安装版本最低的那个；找不到已安装版本、别名 `npm:`、`workspace:`、`link:` 等写法的包不检查）；目标是范围内的 registry `latest`（`latest` 超出范围时取范围内不高于它的最高版本），`包名@精确版本` 就是该版本。有包没达到目标时不再打印「✓ update 完成」，而是「! update 部分完成」（标准输出）并在标准错误输出逐个列出原因（发布冷却期时写明发布不足多久、约多久后可安装、立即升级用 `zhin migrate`）。依赖事务本身已成功并保留，所以退出码仍是 0：发布冷却是 pnpm 有意的策略，若以失败退出，脚本和 CI 会在每次新版本发布后的一天内失败。registry 查询失败或离线时不做这项检查。

`dependencies` / `devDependencies` 里写成精确版本（如 `1.8.0`、`=1.8.0`、`v1.8.0`）的 Zhin 包不在 `zhin update` 的范围内；registry 的 `latest` 标签（与 `zhin migrate` 写入的版本相同）比锁定版本新时，预览末尾单独列出「已锁定、有新版本的 Zhin 包」：实际安装的版本 → 最新（未安装时显示「未安装」，安装版本与锁定版本不同时注明锁定值）。根项目的锁定用 `zhin migrate --include-pinned` 升级（精确版本保持精确，可先加 `--dry-run`）；工作区成员的锁定标出成员路径，普通 `zhin migrate` 就会让它随根升级（根项目也锁定了同一个包时除外，那时要加 `--include-pinned`）。由 overrides 决定的包、`optionalDependencies` 里的包（`zhin migrate` 不升级它们）以及 `npm:`、`workspace:` 等写法不列出。registry 查询失败或离线时省略这一段，不报错。

#### 标准升级路径 {#update-path}

```bash
zhin update --dry-run   # 1. 看会升级什么、overrides 会怎么改
zhin update             # 2. 执行（网关在运行时：停实例 → 更新 → 启实例，失败回滚）
zhin doctor             # 3. 确认「Zhin 包单实例」等检查通过
```

**pnpm overrides 的处理**：项目常在 `package.json#pnpm.overrides`（或 `pnpm-workspace.yaml` 的 `overrides`）里锁住 Zhin 包的版本，保证每个 Zhin 包只装一份。更新涉及 Zhin 包时（不带包名，或指定了 `zhin.js` / `@zhin.js/*`），`zhin update` 会把这些锁同步到升级后的版本：

- 包管理器运行前先去掉能同步的 Zhin 条目，让更新真正移动这些包；运行后按安装结果重新写回——取已安装 `zhin.js` 精确依赖的版本（同一次发布对齐的一组），没有时取项目里装着的那份；保留原来的写法（`1.2.3`、`^1.2.3`、`~1.2.3`）和条目顺序，再执行一次 `pnpm install` 让 lockfile 跟上。
- 支持按包名写的键（`"@zhin.js/core": "1.12.0"`）和单级 `>` 选择器（`"zhin.js>@zhin.js/core": "1.12.0"`）。
- 非 Zhin 包的条目、`link:` / `file:` / `workspace:` / `$引用` 等本地接线不动。
- 无法自动同步的写法（键上带版本选择器如 `@zhin.js/core@<2`、父包带版本选择器、多级 `>`、复杂范围如 `>=1 <2`、嵌套对象）保持原样，并打印「请手动修改 package.json:行号 …」，指出要改的文件、行和键。
- overrides 的改动和其他文件一样在事务快照里：任一步失败都会连同 `package.json`、lockfile 一起回滚。`--dry-run` 也会单独列出「pnpm overrides」一组，显示每条锁会从哪个版本改到哪个版本、哪些需要手改。

只更新其他依赖（如 `zhin update @types/node`）时不动 Zhin 包的锁。

### vendor：私有依赖随项目交付 {#vendor}

```bash
zhin vendor [--scope <@scope> ...] [--platform <平台> ...] [--dry-run] [--no-install]
zhin vendor --check [--scope <@scope> ...]
```

ICQQ（`@icqqjs/*`）和 iPad 微信（`@wchats/*`）的 SDK 在 GitHub Packages 私有分发，安装要私有源令牌。替别人部署时不想把自己的令牌放到对方服务器上，就在**有令牌的机器**上运行 `zhin vendor`：

1. 找出私有源上的依赖：项目和用户 `.npmrc` 里指向非默认源的 scope（如 `@icqqjs:registry=https://npm.pkg.github.com`），也可以用 `--scope` 指定；上次打包过的 scope 一直按私有处理；在没配这个私有源的机器上再次运行会直接报错、不改任何文件（不会去公共源拉同名包），已打包的版本重新打包后内容变了也会停止；
2. 用 `npm pack` 把它们连同私有的间接依赖打成 tarball 放进 `vendor/`。版本依次取已安装的、上次打包的，最后才按版本范围取最新，保证交付的是测试过的版本（要升级就先装上新版本再运行）；
3. `@icqqjs/qqsign` 之类按平台拆分的原生包，pnpm 项目只打包客户机器平台的那一个（`--platform`，可重复，如 `linux-x64`、`linux-arm64`、`linux-x64-musl`、`darwin-arm64`；默认沿用上次，首次为 `linux-x64`），其他平台的在 overrides 里设为 `-` 去掉。ICQQ 一套约 3.4 MB。指定多个平台时会写 pnpm 的 `supportedArchitectures`，整个项目都会装这几个平台的原生包。npm / yarn / bun 项目打包全部平台；
4. 把 `package.json` 里的这些依赖改成 `file:vendor/…`，并为每个打包的包写 overrides（pnpm：`package.json#pnpm.overrides`，项目已有 `pnpm-workspace.yaml` 或 `packageManager` 固定为 pnpm 11 时也写进 `pnpm-workspace.yaml`（pnpm 9 不认没有 `packages` 的该文件，所以只看本机 pnpm 版本不会新建它，只提示你写 `packageManager`）；npm：`overrides`；yarn / bun：`resolutions`），清单记在 `vendor/zhin-vendor.json`；
5. 刷新锁文件（`--no-install` 跳过）。pnpm 只运行 `pnpm install --lockfile-only`：原生包是按目标平台打包的，在别的平台上完整安装会失败，所以打包机器不是目标平台时，不要再在这个项目里运行 `pnpm install`。

交付时把 `vendor/`、`package.json`、锁文件（pnpm 还有 `pnpm-workspace.yaml`）一起提交或拷贝，客户机器 `pnpm install` 就能装上，**不需要任何令牌**。客户机器最好用和你同一大版本的 pnpm（在 `package.json` 写 `packageManager`）：pnpm 9 只读 `package.json` 的 overrides，pnpm 11 只读 `pnpm-workspace.yaml` 的。项目 `.npmrc` 里写死的令牌（不是 `${NPM_TOKEN}` 这种变量引用）会被列出来提醒你在交付前删掉。客户在 Console 里安装或重装 `vendor/zhin-vendor.json` 列出的包时，网关也从 tarball 安装，不连私有源。

再次运行会删掉不再需要的 tarball，并列出改写了哪些文件；用 `--scope` 指定别的 scope 时，原来打包的依赖恢复成原来的版本范围。`--dry-run` 只列出会打包的包，不写文件。`--check` 不联网，检查私有 scope 的依赖是否都指向 `vendor/`、tarball 是否齐全、overrides 是否写全，不满足时退出码 1，适合放在交付脚本里；从没打包过的项目按 `.npmrc` 找私有 scope，有私有依赖就不通过。

::: warning 交付的是 SDK 本身
tarball 就是私有包的完整内容，拿到项目的人都能用。只把它交给你有权分发的对象，不要提交到公开仓库。
:::

### search / info：发现插件

```bash
zhin search [keyword] [-c utility|service|game|adapter|admin|ai] [-l 20] [--official]
zhin info <package>
```

搜索插件市场，或查看单个插件的详情。`zhin search` 同时查市场索引（`https://zhin.js.org/plugins.json`）和 npm，因此可以用中文名称或描述搜索，例如 `zhin search 签到`。`zhin search` 只列出 Zhin 生态的包（官方 `@zhin.js/*`、`zhin.js-*` 命名，或带 `zhin.js` / `zhin` / `zhinjs` / `zhin-plugin` / `zhin-package` 关键词、带 `package.json#zhin` 的包），通用的 `plugin` 关键词不算。`zhin info` 先查本项目的 workspace 包与已安装的包（本地读取，不查询 npm），都没有时再查 npm registry。详情含作者（`author`，缺省时取 `maintainers`）；本地包还列出它的命令、Agent 工具和配置项（从约定目录与 `schema.json` 静态读取，不运行插件代码）。

### use-cases：按用途找到配置入口 {#use-cases}

```bash
zhin use-cases
zhin use-cases reminder
zhin use-cases personal-reminder
zhin use-cases group-welcome
zhin use-cases keyword-reply
```

查看提醒、群欢迎和关键词回复所需的插件、安装预览、操作步骤与当前限制。本命令只输出指南，不安装插件、不写配置、不启动 Bot，也不发送消息；具体操作仍使用现有安装、配置和聊天入口。

Console「运维 → 定时任务」的[管理员任务](../paths/console.md#管理员任务中心)页签使用同一份用途目录。首版可在网页创建和管理管理员提醒；群欢迎和关键词回复目前提供现有入口指南，不能在网页伪造群成员执行命令。

### preview：预览组件与页面

```bash
zhin preview [dir] [-p 4176] [-H 127.0.0.1] [--open]
zhin preview --export preview.html     # 导出单文件静态 HTML 快照后退出
zhin preview --json                    # 输出扫描与渲染结果后退出
```

启动本地预览工作台：自动扫描项目或插件目录（默认当前目录）的 `components/*` 与 `pages/*`，支持热重载，并可在线修改 Props、调整样式。默认监听 `127.0.0.1:4176`，`--open` 启动后自动打开浏览器。

组件的示例 Props 来自 `previewProps`；组件里 `use(token)` 读取的插件服务来自 `previewServices` 里的替身（见[组件](../authoring/middleware-components.md#预览时给插件服务一个替身previewservices)），没有替身时预览会指出缺的是哪个 token。

### build：构建插件

```bash
zhin build [plugin] [--clean] [--no-production]
```

`plugin` 是相对于 `plugins/` 的路径（如 `adapters/icqq`）；省略时在插件目录内构建当前包，或在 workspace 根目录批量构建 `plugins/*`。`src/` 用 tsc 编译，`client/` 用 esbuild 打包；`--clean` 先清理 `lib/` 与 `dist/`；`--production`（默认开启）压缩 client 产物。

### plugin check：发布前检查插件

```bash
zhin plugin check [插件目录] [--no-pack] [--json] [--strict]
```

在插件目录（默认当前目录）检查能否正确发布，发布前跑一次即可：`npx @zhin.js/cli plugin check`。

- **清单与目录**：`package.json` 的 `name`、`zhin` 清单、`zhin.entry` 指向 JavaScript 且有对应源文件；`files` 白名单覆盖入口、约定目录（`commands/`、`tools/` 等编译出的 `.js`，以及 `skills/`、`agents/`）与 `schema.json`；`prepack` / `postpack` 会生成并清理运行时入口。缺少 README 或测试只给警告。
- **zhin 清单与依赖**：用 Runtime 加载时同一个解析器校验 `zhin` 清单（`protocol`、`type`、`entry`、`runtime`、`features`、`plugins`）；`zhin.engine` 必须是当前 Runtime 引擎满足的 semver 范围，`features[].api` 必须是有效范围；`features` / `plugins` 引用的包必须写进 `dependencies` 或 `peerDependencies`。`peerDependencies` 需要声明 `zhin.js`，范围必须是真实的 semver 范围（`latest`、`*`、`file:` / `link:` 报错），本地安装的版本不在范围内时给警告；Zhin 栈写在 `dependencies` 里时给警告。
- **发布包**：实际运行插件的 `npm pack`（会执行 `prepack` 构建），在临时目录解包后检查入口与 `main` / `exports` 是否打包、打包的 JavaScript 里相对 import 能否解析、测试与构建配置有没有混入，以及约定目录里的每个 `.ts` 都有打包的 `.js`；最后借用插件自己的 `node_modules` 在子进程里 `import` 打包后的 `zhin.entry` 做冒烟测试（未安装依赖时跳过并给警告）。规则与仓库的 `pnpm check:pack-imports` 相同。`--no-pack` 跳过这一步。
- **页面 UI**：检查 `pages/**` 是否偏离 Console 的页面规则（ADR 0063 第 1–6 条：原生 `<select>`、自定义页头、固定内容宽度、原始样式数值、尺度外的 Tailwind 类名、原生基础控件），每条附替换建议。这些只是**提示**，不计入错误和警告。规则与豁免写法见 [页面 UI 规范](../authoring/console-pages.md#plugin-check-pages)。
- 有错误时退出码为 1；`--strict` 把警告也视为失败（页面 UI 提示除外）；`--json` 输出结构化结果（页面 UI 在 `ui` 与 `hintCount` 中），便于在 CI 中使用。

### pub：发布插件

```bash
zhin pub [plugin-name|插件目录] [--tag latest] [--access public|restricted] [--registry <url>] [--dry-run] [--skip-build] [--skip-check] [--yes]
```

- 在 `zhin new --standalone` 生成的插件目录里，不带参数就发布当前目录：`npx @zhin.js/cli pub --dry-run` 预览，`npx @zhin.js/cli pub` 发布（`npx @zhin.js/cli` 在任何版本下都可靠；`npx zhin` 从 `zhin@4` 起才等价，见本页开头的提示）。
- 参数也可以是任意插件目录（`package.json` 有 `zhin` 字段），如 `zhin pub ../my-plugin`。
- 在 Bot 项目根，参数是相对 `plugins/` 的路径；不传时只有一个插件就直接选中，多个时交互选择。
- `--dry-run` 只走流程，不实际发布；非交互环境（CI）需要加 `--yes` 才会跳过发布确认。`private: true` 的包会被拒绝，`zhin.entry` 指向 `.ts` 时会提示改用构建出的 `.js`。
- `--access` 不填时取 `package.json` 的 `publishConfig.access`，都没有时为 `public`；私有包写 `"publishConfig": { "access": "restricted" }` 后不会被意外公开发布，见 [私有插件包](../authoring/plugin-delivery.md#private-packages)。
- 发布前会自动运行 [`zhin plugin check`](#plugin-check-发布前检查插件)（含 `npm pack`）：有错误时停止发布，只有警告时继续；确需跳过加 `--skip-check`。完整发布流程见 [插件完整交付](../authoring/plugin-delivery.md)。

### packages：插件状态与扩展包

**管理技能 / 扩展包**（ADR 0010）：

```bash
zhin packages install <npm:skill-pack|git:url> [--local]
zhin packages remove <name> [--local]
zhin packages list [--local] [--json]
zhin packages update [source] [--local]
```

`--local`（`-l`）安装到项目的 `.zhin/packages/`，而不是全局。

`zhin packages list` 分组列出项目 `package.json` 里的依赖（在子目录里运行时向上找到项目根目录）：适配器、插件、Zhin 框架与功能包（`zhin.js`、`@zhin.js/core`，以及 `package.json#zhin.type` 为 `feature` 的包；前两者虽然声明为 `plugin`，但运行时把它们当作平台本身，不算项目的插件）、其他依赖、已声明但未安装，最后是技能包；`--json` 输出 `{ packages, skillPacks }`。类别按已安装包的 `package.json#zhin` 判断，与 Console 插件页相同。

npm 插件请用 `zhin install` / `zhin search` / `zhin info`（[ADR 0062](../adr/0062-one-path-per-task.md) 第 11 项）。`zhin packages install <npm 包>`、`zhin packages search`、`zhin packages info` 仍然可用、行为不变，但会提示已弃用，将在后续版本删除。

**查看插件是否真正生效**：安装完成不等于已经加载、平台已上线或功能已验证。用下面的命令查看状态并执行验证：

```bash
zhin packages status <instanceKey>                       # 经本项目网关读取运行中的实例
zhin packages status <instanceKey> --live http://127.0.0.1:8068
zhin packages verification-plan <instanceKey>            # --json 输出原始结构
zhin packages apply <instanceKey> --project-revision <revision>
zhin packages verify <instanceKey> <check-id> \
  --generation <generation> --project-revision <revision> --check-revision <checkRevision>
```

省略 `--live` 时，这四个命令经本项目网关的本地套接字（`.zhin/gateway.sock`）转给它监管的实例，由实例按当前 generation 回答，不需要 Console token；`--live <host-url>` 改为连接指定的 Host。网关未运行或实例没有应答时，`status` / `verification-plan` 只检查本地文件并说明原因，`apply` / `verify` 直接拒绝。

`status` 返回的状态：

| 状态 | 含义 |
| --- | --- |
| `installed` | 包可以解析 |
| `declared` | 实例已声明 |
| `missing-config` | 必填配置或环境变量缺失，或配置值不符合 schema |
| `pending-restart` | 当前运行的版本还没有应用 |
| `unknown` | 没有拿到运行中实例的状态（网关未运行、实例没有应答或尚未上报 generation），无法判断是否已生效；`statusReason` 说明原因 |
| `enabled` | 已生效，配置与包版本一致 |
| `degraded` | 声明与实际安装不一致，或依赖检查失败 |

另外，`readiness` 单独记录就绪证据（包含适配器但没有平台健康证据时为 `unknown`）；`verification` 只表示是否提供了业务检查，**启动成功不等于业务通过**。

::: details 实时请求、验证流程与并发规则
- **Token**：实时请求从 `ZHIN_CONSOLE_TOKEN` 读取 Console token，也可以用 `--token-env <变量名>` 指定。`verification-plan`、`apply`、`verify` 需要完整权限。不要把 token 写在 URL 或命令参数里。
- **HTTPS**：携带 token 的远程请求必须使用 HTTPS；HTTP 只允许 `localhost`、`127.0.0.0/8` 和 `::1`。
- **离线模式**：离线 `status` 只提供文件与包解析证据，已声明且启用的插件报 `unknown`（不是 `pending-restart`）；离线验证计划没有当前版本或可执行的检查，也不会启动 Runtime。
- **验证步骤**：先看 `verification-plan` 的作用范围与副作用，再把返回的 `generation`、`projectRevision`、`checkRevision` 传给 `verify`。配置、版本或检查定义变化后，旧计划会被拒绝。未提供检查的插件返回 `not-configured`；本地检查通过不代表平台投递已验证。`apply` 只是申请应用，之后用实时 `status` 确认是否真正生效。
- **Schema**：已加载的配置 schema 只适用于同一包版本，更新后改读磁盘上的 `schema.json`。如果新版本只在 TypeScript 中声明配置、没有可读的 schema，`validation.schemaAvailable` 为 `false`，此时只检查环境变量引用，完整校验要由真正的 Runtime 预检完成。
- **生产依赖**：自动启用的插件必须安装为生产依赖；`--save-dev` 必须同时指定 `--no-enable`，这个组合会在安装前检查。
- **并发**：项目变更使用文件锁和 revision 校验。并发操作或配置漂移会明确失败；安装步骤已经完成时返回部分完成的证据，不会自动覆盖用户改动。如果锁所属的进程已经退出，错误信息会给出锁路径，确认没有其他安装进程后删除该锁再重试。
:::

## 操作运行中的 Bot

以下命令操作正在运行的 Bot，需要先在项目目录里用 `zhin start` 启动。默认只经**本项目网关**的本地控制套接字（`.zhin/gateway.sock`）连接，以本地所有者身份执行，不需要令牌；本项目网关没有运行时命令直接报「本项目的网关未运行」，不会按 `http.port` 去连本机端口（那里可能是另一个项目的网关）。要连其他地址时加 `--host <url>`：请求携带 `ZHIN_CONSOLE_TOKEN` 里的 Console API 令牌（在 Console 个人设置里签发，权限不超过签发人；Console 初始化之后 `http.token` 一律被拒绝），本机地址会先核对对方 `/pub/health` 报告的项目标识，不是本项目就拒绝；没有报告项目标识（旧版网关或 `--standalone` 实例）时也拒绝，确认目标无误时可加 `--allow-unverified-host` 继续。

「本机地址」包括 loopback（`127.0.0.1`、`localhost`、`[::1]`、`0.0.0.0`）、`*.localhost`、本机网卡地址，以及解析到这些地址的主机名（只为核对项目标识做一次最多 1.5 秒的 DNS 解析，失败或超时按非本机处理）。明文 HTTP 只允许把令牌发给 loopback：`*.localhost` 不算（Node 经系统解析器解析它，可能被 DNS 指到别处），解析结果也从不用来放行明文令牌（真正发请求时会重新解析，DNS 可能已经变了）。`zhin chat-roles export|import` 同样接受 `--host` 与 `--allow-unverified-host`。

### send：向运行中的 bot 发消息

```bash
zhin send <scene_id> [content...] [-s private|group|channel] [-a <adapter>] [-e <endpoint>] [--host <url>]
```

`scene_id` 私聊时是用户 ID，群聊时是群号；不传 `content` 时从标准输入读一行。只有一个适配器时可省略 `-a`，否则必须指定；`-e` 指定账号 ID，省略时用该适配器下第一个在线账号。

内容按纯文本发送：`${…}` 模板路径不展开。直接调用 `POST /api/message/send`（或 Console RPC `endpoint.send_message`）时，`content` 只能是字符串或消息段 `{ type, data }`（可放在数组里，`type` 限 text / at / mention / face / image / video / audio / record / file）；原始负载、组件调用和 JSX 对象会被拒绝（HTTP 返回 400）。媒体只能用 http(s) 链接、限长的内联数据或平台文件令牌，本机文件路径会被替换成「未发送」提示。

发送失败时显示具体原因（例如 Sandbox 会话没有打开、账号未连接、平台拒绝）。实例内部出错时只显示「实例内部错误」；加 `--debug` 会显示日志关联 id，并从 `zhin logs` 的最近 1000 行里找出那一行。

### watch：监视运行实例

```bash
zhin watch [-i 3] [--once] [--json] [--no-clear] [--host <url>]
```

在终端里定时刷新状态面板（统计、账号、助手任务）。`--once` 拉取一次后退出，`--json` 适合脚本使用。

### schedule：持久化调度任务

让 AI 在指定时间执行一段提示词。命令通过 Host API 操作运行中的实例，立即生效；需要 Bot 已用 `zhin start` 启动并启用 `assistant.enabled`。

```bash
zhin schedule list [--json] [--host <url>]
zhin schedule add "0 0 9 * * *" --prompt "早上好，汇报今日日程" [--kind solar|lunar|workday|freeDay] [--tools weather,calendar]
zhin schedule add --every 30m --prompt "检查一下 RSS"
zhin schedule add --at <iso8601> --prompt "一次性提醒"   # 未来 365 天以内，如明天 09:00 的 ISO8601 时间
zhin schedule add "0 0 8 * * *" --prompt "整理今日早报" --agent news
zhin schedule add "0 0 9 * * *" --template "早安，记得打卡！" --target sandbox:sandbox-bot:group:g1
zhin schedule add --every 1h --tool weather --tool-args '{"city":"北京"}' --target sandbox:sandbox-bot:private:u1
zhin schedule add --every 15m --webhook-url https://example.com/hook --webhook-method POST --webhook-body '{"ping":1}'
zhin schedule set-agent <id> <agent>     # 修改任务由哪个 Agent 执行
zhin schedule set-agent <id> --clear     # 恢复默认 Agent（zhin）
zhin schedule update <id> --cron "0 0 8 * * *"   # 改时间，其余设置不变
zhin schedule update <id> [--kind <kind>] [--at <iso8601> | --every <interval>] [--label <label>] [--enable | --disable] [--prompt <prompt> | --template <template> | --tool <name> | --webhook-url <url>] [--tools <names>] [--tool-args <json>] [--webhook-method <method>] [--webhook-headers <json>] [--webhook-body <body>]
zhin schedule run <id>                   # 立即执行一次（不影响原有周期计划）
zhin schedule remove <id>
zhin schedule pause <id>
zhin schedule resume <id>
```

| `add` 选项 | 说明 |
| --- | --- |
| `--prompt` | `agent` 模式：到时间后发给 AI 的提示词（与 `--template`、`--tool`、`--webhook-url` 四选一） |
| `--agent` | 仅 `agent` 模式：到点由哪个 Agent 执行，填 `ai.agents` 中的名称（如 `ai.agents.news`）；省略时用默认 Agent `zhin`，与以前相同。名称不存在时实例拒绝添加（400 `schedule_agent_not_found`），并列出可用的 Agent |
| `--tools` | 仅 `agent` 模式：逗号分隔的允许工具列表（如 `weather,search`） |
| `--template` | `template` 模式（零 LLM 消耗）：到点直接发送模板文本 |
| `--tool` / `--tool-args` | `tool` 模式（零 LLM 消耗）：到点直接调用指定工具，`--tool-args` 为 JSON 对象参数 |
| `--webhook-url` / `--webhook-method` / `--webhook-headers` / `--webhook-body` | `webhook` 模式（零 LLM 消耗）：到点发起 HTTP 请求；URL 须以 `http://` 或 `https://` 开头，方法可选 `GET` / `POST` / `PUT`（默认 `POST`），请求头为 JSON 对象（键值均为字符串） |
| `-l, --label` | 任务名称 |
| `--kind` | `solar`（默认，公历）/ `lunar`（农历）/ `workday`（工作日）/ `freeDay`（休息日）/ `holiday`（节假日） |
| `--notify-channel` | `im` / `silent`（默认；给了 `--target` 时为 `im`）/ `log` |
| `--target` | `im` 投递目标 `<adapter>:<endpoint>:<kind>:<id>`（`kind` 为 `private` / `group` / `channel`），如 `sandbox:sandbox-bot:private:u1`；省略时沿用 `assistant.defaults.notify` 或 profile 的 `defaults.notify`。没有可用目标或目标账号不存在时，实例拒绝添加并说明原因。显式给出的目标还要求调用者在该账号上有 `endpoint.operate`（与 `zhin send` / `/message/send` 相同；Console 的 `schedule:add` 同样），否则返回 403 `schedule_target_forbidden` |
| cron 表达式、`--at`、`--every` | 三选一：六段 cron（秒 分 时 日 月 周）、单次 ISO8601 时间、或间隔（如 `30m`、`1h`、`1d`）。`--at` 须是未来 365 天以内的时间（与 Agent schedule 工具的上限相同），更远的时间 CLI 在本地报错、不发请求；直接调用 `POST /api/schedules` / `schedules/update` 时实例返回 400 `invalid_argument`。`--every` 的间隔为 1 秒到 365 天（与 `--at` 上限相同），更长的间隔同样在本地报错「执行间隔（--every）最多 365 天」，直接调用接口时实例返回 400 `invalid_argument`（`执行间隔（schedule.everyMs）最多 365 天`） |

已有任务改用别的 Agent 用 `zhin schedule set-agent <id> <agent>`，`--clear` 恢复默认 Agent；不必停服改数据库。名称同样按 `ai.agents` 校验，心跳任务始终由默认 Agent 执行、不能修改；Profile 例程会被拒绝（每次启动按 Profile 重新声明，请改 `assistant.profile.yml` 中该 routine 的 `agent` 字段）；任务有投递目标时需要该账号上的 `endpoint.operate`，否则 403。`zhin schedule list` 对 Agent 已从 `ai.agents` 删除的任务标出「⚠ Agent 不存在」。修改在下次运行时生效。两条命令都需要 `ops.schedule.write`（经 `POST /api/schedules`、`POST /api/schedules/set-agent`；Console 对应 `schedule:add` 的 `agent` 字段与 `schedule:set-agent`）。

修改已有任务的时间、标签、启用状态或执行内容用 `zhin schedule update <id>`，不要删除后重建（重建会丢掉任务的 Agent、投递目标、创建者和执行计划）。`--cron`（或位置参数）给新的 cron，省略 `--kind` 时沿用任务原来的计划类型；只给 `--kind` 时沿用原来的 cron；`--at` / `--every` 改为单次或固定间隔（三类只能选一种）；`--label` 改标签，`--label ""` 清除；`--enable` / `--disable` 启用或停用；也可通过 `--prompt` / `--tools` / `--template` / `--tool` / `--tool-args` / `--webhook-*` 更新或切换执行模式与内容。未指定执行内容变更时，Agent、提示词、投递目标与创建者保持不变，修改后按新计划重新计算下次运行时间。至少要给一项修改，否则不发请求并以非零状态退出。经 `POST /api/schedules/update`，需要 `ops.schedule.write`；任务修改后仍会运行且有 IM 投递目标时，与 `resume` / `set-agent` 一样要求该账号上的 `endpoint.operate`：改时间、改标签或启用都需要，只有 `--disable` 不需要，被拒绝时 CLI 的提示也会这样说明。Profile 例程会被拒绝（400 `schedule_update_profile`，请改 `assistant.profile.yml`）。聊天里对应的工具是 `schedule_update`。

立即触发一次执行用 `zhin schedule run <id>`（经 `POST /api/schedules/run`，需要 `ops.schedule.write`；任务有 IM 投递目标时同样需要该账号上的 `endpoint.operate`，否则 403 `schedule_target_forbidden`），不会改变任务原有的周期计划。

`--kind` 可选 `solar`、`lunar`、`workday`、`freeDay`、`holiday`，不区分大小写。实例按与 `schedule_update` 相同的规则构造并校验计划：`workday`、`freeDay`、`holiday` 只取 cron 的时分秒（日、月、周写成 `*`，`--cron "0 0 9 * * 1-5"` 会存成 `0 0 9 * * *`）；cron 本身写错（字段数不对、取值越界，例如 `0 0 9 32 * *`）时返回 400 `schedule_invalid`，任务不变，CLI 说明原因并以非零状态退出。cron 语法正确但按该计划类型算不出运行时间（例如 `0 0 9 30 2 *`）时不算错误：`update` 照常保存并在响应里带 `warning`，`add` 照常保存。**从 `workday` 改回 `solar` 时请同时给出完整的 cron**，例如 `zhin schedule update <id> --kind solar --cron "0 0 9 * * 1-5"`：只给 `--kind solar` 会沿用 `0 0 9 * * *`、变成每天执行，原来的周一至周五不会恢复。保存后任务仍启用却算不出下次运行时间时，实例在响应里带 `warning`，CLI 会打印出来。`zhin schedule add` 的 `--kind` 同样不区分大小写、支持 `holiday`，并按同一规则校验。

`zhin schedule resume`（`POST /api/schedules/resume`，Console 的 `schedule:resume`）恢复后任务会再次向投递目标发送，因此与 `add` / `set-agent` 一样，任务有 IM 投递目标时要求该账号上的 `endpoint.operate`，否则 403 `schedule_target_forbidden`（Console RPC 在 `data.code` / `data.status` 中给出）；`pause` / `remove` 只停止投递，仍只需要 `ops.schedule.write`。被拒绝时 CLI 以非零状态退出并说明原因，例如「无法恢复任务 `<id>`：你没有权限向它的投递目标发消息（需要 `<adapter>` / `<endpoint>` 上的 endpoint.operate）」，并提示请管理员授权，或删除后以自己有权限的目标重新创建。`add` / `set-agent` 遇到 `schedule_agent_not_found` 时列出实例返回的可用 Agent（`data.available`），并提示用 `--agent` 或 `zhin schedule set-agent <id> <名称>` 改选；没有可用 Agent 时提示先在 `ai.agents` 中添加。

`zhin schedule list` 显示每个任务的执行模式（`AI 智能` / `模板回复` / `直调工具` / `Webhook` / `心跳`）、`agent` 任务的 Agent（未指定时为「zhin（默认）」）与工具列表、实际解析出的投递目标（账号名 + 会话）和已启用任务的下次运行时间；目标账号已不存在或缺少目标时标为「⚠ 无效」，算不出下次运行时间的已启用任务标为「⚠ 无（不会触发）」，它也会出现在 Console「需要你处理」里。多行内容逐行缩进，超过 2 行时截断；`--json` 输出完整的任务数据。

### ai agent：Agent 诊断

需要安装 AI 栈（`@zhin.js/agent` + `zod` + `ai`）。原顶层命令 `zhin agent info` 保留为隐藏兼容别名。

```bash
zhin ai agent info [--json] [--locale zh-CN|en]
```

| 命令 | 作用 |
| --- | --- |
| `info` | 按来源列出 Agent 能力与命名 Agent（工具、技能、Hook 等）：**项目根目录**的约定目录（`tools/`、`skills/`、`agents/*/tools` …，即应用插件本身）、**本地插件**（`plugins/`）与**已安装的插件**（`node_modules` 中带 `package.json#zhin` 清单的包）。合计行之下给出每个来源的包数、工具数与技能数；`--json` 的 `bySource` 是同样的分组。框架内置工具与 MCP 工具不是项目文件，不在统计内，运行时实际可用的工具数看 `zhin ai trace` |

输出语言取项目的 `locale`（`zhin.config.yml` 根级，默认中文），`--locale` 可临时指定；帮助文字为中英双语。

### ai account：引用 Host 环境变量的模型账号 {#ai-account}

`zhin ai` 汇总了 `account`、`purposes`、`usage`、`trace` 与 `agent` 子命令。

```bash
zhin ai account list [--json]
zhin ai account add --service <服务 id／名称／内置类型> --env <变量名> [--name <名称>] [--test]
zhin ai account rename-env <账号> <原变量名> <新变量名> [--reauthorize]
zhin ai account test <账号 id>
```

只经本机网关控制套接字执行（需先 `zhin start`），不接受 Console 会话或 `ZHIN_CONSOLE_TOKEN`；只发送变量名，不回显值，写入审计。规则与限制见[账号来源与 Host 环境变量](../ai/providers.md#account-sources)。

`list` 列出 Host 模型账号的 id、名称、所属服务、引用的环境变量名（不含值）和状态，`--json` 输出同样的字段；`test`、`rename-env` 需要的是账号 id，不是服务 id（传错时会提示）。

### ai trace：查看 Agent 回合

需要安装 AI 栈。原顶层命令 `zhin trace` 保留为隐藏兼容别名。机器人每处理完一次 AI 对话，就把这一回合的 trace 追加到 `data/agent-traces/<UTC 日期>.jsonl`（一天一个文件）。排查问题时不用再翻 `bot.db` 和 journal：

```bash
zhin ai trace                       # 等同于 zhin ai trace last，打印最近一次回合
zhin ai trace <turnId>              # 指定回合，可以只写 id 前缀
zhin ai trace --list                # 列出最近的回合（默认 50 条）
zhin ai trace --sessions            # 列出有 trace 的会话
zhin ai trace --session qq:bot:private:12345 --since 2h   # 某个会话最近 2 小时的回合
zhin ai trace --list --since 2026-10-14 --until 2026-10-15 -n 200
zhin ai trace last --json
zhin ai trace --engagements --list   # 列出最近的多 Agent 协作（Engagement）
zhin ai trace --engagements          # 最近一次协作的协作图
zhin ai trace <engagementId>         # 指定协作，可以只写 id 前缀
```

| 选项 | 作用 |
| --- | --- |
| `-l, --list` | 每个回合一行：时间、结束状态、回合 id、会话、工具次数、token 数。会话显示为与 `zhin usage report` 相同的可读名称加短键（如 `sandbox · 私聊 Developer（personal-session:ab12cd34）`），没有记录来源时显示短键；`--json` 保留完整的 `session_key`，并加上 `session_display_name` |
| `--sessions` | 每个会话一行：会话名（与 `zhin usage report` 同格式：`平台 · 私聊/群 名称`，加短键，如 `sandbox · 私聊 Developer（personal-session:ab12cd34）`）、回合数、最近一次时间与状态、累计 token；一个会话跨多段聊天时，下面缩进列出每段聊天（最多 10 段；只有 IM 会话、定时任务与内部来源按聊天 / 任务 / 来源分段，同一会话里的 A2A、MCP、HTTP 回合各算一段）。名称里的控制字符、换行与双向控制符会转义成 `\uXXXX` 后再打印。没有记录来源的旧 trace 只显示完整会话键；`--json` 输出会话摘要的 `origin`、`platform`、`scope_kind`、`scene_label`、`display_name`、`conversations` 字段（见下文） |
| `--engagements` | 改为读取多 Agent 协作记录（数据库 `engagement_events` 表，需要 SQLite、MySQL 或 PostgreSQL）：配合 `--list` 列出最近的协作，否则显示最近一次或指定协作的参与者、消息跳数、黑板与预算。见[多 Agent 协作与场所](../ai/multi-agent-harness.md) |
| `-s, --session <key>` | 只看这个会话（sessionKey），会自动按列表输出 |
| `--since <time>` / `--until <time>` | 时间范围（`--until` 不含）：`30m`、`2h`、`7d`（多久以前）、ISO 日期/时间或毫秒时间戳 |
| `-n, --limit <n>` | 最多显示最近 n 条，默认 50 |
| `--json` | 输出原始 JSON（snake_case 字段） |
| `--no-timeline` | 不打印逐步时间线 |
| `--cwd <dir>` | 项目根目录，默认当前目录 |
| `--dir <dir>` | 直接读某个 trace 目录（评测失败时报告里会给出这个参数） |

一条 trace 包含：发起人与角色、会话、每次模型调用的 token、每次工具调用（参数摘要、耗时、结果大小、错误或拒绝策略）、预算延长与自动续跑、嵌套的子 agent 回合、上下文分段开销，以及结束原因。输出开头会单独标出**首个失败步骤**。

**触发消息。** 从 #1250 起，trace 还记录触发这一回合的消息：正文摘录（空白合并、凭据脱敏后截断到 120 个字符）、发送者 id 与发送者名、会话（适配器、Endpoint、会话类型与 id）、消息 id，以及收到时间、等待与排队时长、合流消息数。也就是说 trace 文件里会出现用户发言的片段和身份标识：能读 `data/agent-traces` 目录的人、能运行 `zhin trace` 的人，以及 Console 里有 `agent.view` 权限的账号或 API 令牌（`/api/agent/traces`、`/api/agent/trace-archive/*`）都能看到。不希望留存时缩短 `ZHIN_TRACE_RETENTION_DAYS`。

**入站媒体。** 回合带媒体时，trace 的 `media` 记录每一项的结局与原因码；识图预处理描述的项写明用的哪个服务 / 模型、是否缓存命中，并保留描述原文（凭据脱敏、去掉终端控制字符，最多 4000 字符，更长时标「已截断，共 N 字符」）。识图请求本身计入「模型调用」，在明细里标「（识图）」。供应商没回报用量的调用（识图失败、被取消，或成功但没给用量）只有估算值：明细和时间线里它的输入 / 输出写 `?`（与 `[ai.usage]` 一致），合计后面注明「（含估算）」。

子 agent（`ask` / `delegate` 的协作 Agent）的模型调用记在其嵌套回合里，父回合的「模型调用 / tokens」汇总写成「合计（自身 N，子 agent M）」，trace 字段 `subagent_usage` 单列子 agent 部分；`ai.usage` 日志与用量统计各算一次，不重复计。时间线、`requests` 与 `model_calls` 对同一次请求记录同一个 provider（实际解析出的服务 ID），显示时换成服务名（`服务名 · 模型`），读不到服务配置时只显示模型名。

**保留与脱敏。** 默认保留 7 天，总大小上限 64 MB：启动时和之后每小时清理一次，先删过期的日期文件，再从最旧的一天删起直到低于上限（当天的文件不会因大小被删）。用环境变量 `ZHIN_TRACE_RETENTION_DAYS`、`ZHIN_TRACE_MAX_MB` 调整。trace 只存摘要：工具结果只记录长度，不保存内容；参数和错误信息里的 token、密码、`Authorization` 等字段会被替换成 `[redacted]`，写盘前还会再扫一遍内联凭据（`sk-…`、`Bearer …` 等）和环境变量里的密钥值。旧版的 `data/agent-traces/recent.json` 仍会被读取。

**Console 页面。** Console 的「Agent Trace」页（`/console/agent-trace`）读取同一份数据：会话列表 → 回合列表 → 回合详情（模型/工具调用瀑布图、时间线和原始记录），可以按时间筛选，`?turn=<turnId>` 直接打开某个回合。项目里放一个页面即可启用：

```tsx
// pages/agent-trace/index.tsx
import { TraceArchivePage } from '@zhin.js/client';
import { definePage } from '@zhin.js/console/plugin';

export const meta = definePage({ title: 'Agent Trace', icon: 'Activity', order: 31 });
export default TraceArchivePage;
```

页面背后是只读接口 `GET /api/agent/trace-archive/sessions`、`/turns?sessionKey=&since=&until=&limit=`、`/turn?turnId=`，需要 `agent.view` 权限，没有该权限的账号或 API 令牌会得到 403。会话列表里定时任务会话按任务的 `label` 命名——这是有意的：`agent.view` 本来就能看到该任务回合的完整内容（提示词、回复、工具调用），任务名并不额外泄露信息，因此不另要求 `ops:schedule:read`。

会话摘要（`/sessions` 每一项，也是 `zhin trace --sessions --json` 的输出）除 `session_key`、`turns`、`first_started_at`、`last_started_at`、`last_status`、`total_tokens` 外，从 #1250 起还带（都可能缺省，旧 trace 没有记录来源时不出现）：

- `origin`：最近一个记录了来源的回合的来源，形状与回合的 `origin` 相同（`kind` 为 `im` 时有 `platform`、`endpoint`、`scope`、`sceneId`、`conversation` 等，其中可能含原始用户 id；与 `/turns` 返回的信息相同，权限同为 `agent.view`）。
- `platform`、`scope_kind`、`scene_label`、`display_name`：可读名的几部分。`platform` 是 IM 平台；`scope_kind` 是 `private` / `group` / `channel`，非 IM 来源时是 `schedule` / `http` / `a2a` / `mcp` / `internal`；`scene_label` 是群名 / 频道名、私聊对方的显示名，都没有时是原始会话 id；定时任务会话在实例还认得该任务时是任务的 `label`，否则是任务 id；`display_name` 是拼好的中文名，格式与用量统计 `bySession[].displayName`（Console 用量页正在用的格式）相同：`sandbox · 私聊 Developer`、`sandbox · 群 开发群`、`定时任务 每日早报`、`HTTP`。Console 应按界面语言用 `scope_kind` + `scene_label` 自己拼名；账号名按 `origin.platform` / `origin.endpoint` 匹配。
- `conversations`：只在一个会话的回合来自多段聊天时出现，每段 `{ origin, turns, last_started_at }` 加上同样的 `platform` / `scope_kind` / `scene_label` / `display_name`，最近的在前，最多 10 段；超过时 `conversations_total` 给出总段数。

群名从这一版起才写进 trace（`origin.conversation.name`，最长 128 个码点），更早的 trace 里群聊只能显示群号。平台给的名字（群名、发起人显示名）在记录与生成可读名时都会清理：去掉首尾空白，控制字符（含 ESC 序列、换行）、U+2028 / U+2029 与双向控制符（U+202A–202E、U+2066–2069）转义为 `\uXXXX`，再按码点截断到 128（不会拆开代理对）；会话摘要里旧 trace 的 `origin.conversation.name` 也按同样规则清理。

**评测联动。** `pnpm eval:agent` 里失败的用例会把它的回合 trace 写进 `ZHIN_EVAL_TRACE_DIR`（默认系统临时目录下的 `zhin-eval-traces`），报告里每个回合一行 `↪ zhin trace <turnId> --dir …`，复制运行即可查看。

### ai usage report：真实用量账本

只读。原顶层命令 `zhin usage report` 保留为隐藏兼容别名。读取 `data/agent-traces/*.jsonl`，按天（本地日期）汇总真实模型用量，用来判断上下文优化是否真的省了 token（ADR 0043 §6）。逐行流式读取，不写任何文件；损坏的行会计数并在末尾报告。

```bash
zhin ai usage report                                  # 今天
zhin ai usage report --days 7                         # 最近 7 天（含今天）
zhin ai usage report --since 2026-10-28 --until 2026-10-29
zhin ai usage report --session 'icqq:*:group:*' --json
```

| 选项 | 作用 |
| --- | --- |
| `--days <n>` | 最近 n 天，默认 1 |
| `--since <time>` / `--until <time>` | 时间范围（`--until` 不含）：`2h`、`7d`、`YYYY-MM-DD`（本地零点）、ISO 时间或毫秒时间戳；给了 `--since` 就忽略 `--days` |
| `-s, --session <pattern>` | 会话键子串，或带 `*` 的通配 |
| `--json` | 输出 JSON |
| `--cwd <dir>` / `--dir <dir>` | 项目根目录 / 直接指定 trace 目录 |
| `--tz <zone>` | 按此 IANA 时区划分日期；默认实例时区（`TZ` 环境变量，否则系统时区） |

每天还会列出按「服务名 · 模型」合并的模型用量：同一服务经 `services:` 与 `accounts:` 两种 ID 记录的调用合为一行，服务名读自项目数据库里的模型配置；读不到时只显示模型名。会话列优先显示 trace 里记录的会话名（如 `qq · 群 测试群`），括号里是会话键的短形式。输入 tokens 是每次模型调用上报的输入之和（含多轮迭代与子 Agent），和下面基于首次请求估算的段占比不是同一口径。

每天输出：回合数、模型调用数、每回合调用次数与单次调用输入 token 的 p50 / p90 / max、缓存命中占比（`cache_read_tokens` / `prompt_tokens`）、历史 / 固定 / 用户三段占比、撞迭代上限的回合数，以及输入 token 最多的前 5 个会话。段占比来自各回合首次请求的估算（`context_budget`），固定段 = system + tool_schemas + output_schema + tool_index + skill_catalog + agent_catalog + knowledge_index + memory + bootstrap。「撞迭代上限」指出现 `last_iteration_nudge` 或以 `budget_exceeded` 结束的回合。

**提示缓存提示。** 每次模型调用都会记录请求前缀哈希（system 提示词 + 工具定义，trace 字段 `prefix_hash`）。某个服务最近连续至少 20 次调用、跨至少 3 个会话都没有缓存命中（`cache_read_tokens` 为 0 或未上报），而同一会话相邻请求的前缀有一半以上相同时，报告末尾会提示「该服务可能不支持或未透传 prompt 缓存」，并给出前缀相同的请求比例作为依据。`zhin doctor` 读最近 7 天的 trace 做同样的检查，Console 用量统计（`usage-stats` RPC 的 `promptCacheHints`）也带这条提示。

## 退出码

| 退出码 | 含义 |
| --- | --- |
| `0` | 正常退出 |
| `3` | `zhin status`：网关未运行 |
| `130` | 被信号中断 |
| `0`（带「! … 部分完成」） | `zhin install` / `zhin update` 成功，但有包因 pnpm 发布冷却等原因没装上目标版本（见上文 install、update） |
| 其他非零 | 网关启动失败（端口被占用、同一项目已有网关、Node 版本不满足、配置读取失败），或管理命令失败（套接字属于其他用户、网关无响应、事务失败已回滚）。实例崩溃不会结束网关：实例由网关重启，需要重启时经控制通道请求网关，不通过退出码 |

`zhin config` 与 `zhin doctor --live` 有各自的退出码（见上文）。进程模型、各启动方式的退出码与热重载行为见 [zhin start](./runtime.md#退出码)。

## 迁移应用实例声明

旧项目需先停止 Bot，再迁移到 `configVersion: 2`。命令默认只预览，不安装依赖或启动插件：

```bash
zhin migrate instances
zhin migrate instances --apply
zhin migrate instances --recover continue
zhin migrate instances --recover rollback
```

预览按键名列出改动（新增 `configVersion`、`plugins` 映射、业务块搬移、`disable_plugins`、`package.json#zhin.plugins` 清空），不打印任何配置值，可直接贴到 issue；`--json` 输出机器可读摘要。`--apply` 写入前会把原文件复制到 `.zhin/backups/config-v2-<时间戳>/`（附 `manifest.json`）并打印路径；恢复优先用 `zhin migrate instances --recover rollback`，也可按 manifest 手动复制回原位置。嵌套、optional 和别名碰撞需人工处理。详见[迁移指南](../migrations/plugin-instance-declarations.md)。
