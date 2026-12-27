# 消息模板占位符

插件发出的文本（`message.$reply('…')`、`outboundMessageToken.send(...)`、命令返回值、文本段 `{ type: 'text' }`）在出站时会做一次模板替换：`${expr}` 按发出这条消息的会话、账号与只读上下文填值或求值。插件默认可用，声明 `messageTemplates: false` 的插件除外（见[求值与安全规则](#rules)）；插件自己的配置文本（如 `group-suite` 的入群欢迎语、问答回答）以及[持久化定时任务的 `template` 模式](../ai/agent.md#schedule-execution-modes)交给出站链后同样生效。

```text
欢迎 ${sender.name || '新朋友'}！发送 ${bot.menu} 查看功能，${command.checkin} 每日签到
```

同一个实例里不同账号可以有不同的命令前缀和菜单关键词，同一句模板会按**发出消息的账号**分别渲染：前缀为 `#` 的账号得到 `#菜单`、`#checkin`，前缀为 `/` 的账号得到 `/菜单`、`/checkin`，没有前缀的账号得到 `菜单`、`checkin`。

## 快速示例 {#examples}

### 运行状态卡片

结合只读运行环境上下文与安全表达式，无需编写插件代码即可直接拼出实时状态卡片（适合定时汇报或群内自助模板）：

```text
📊 实例状态（${time.datetime} ${time.weekday}）
• 运行环境：Node ${runtime.node} · 第 ${bot.generation} 代 · 已加载 ${bot.pluginCount} 个插件
• 处理器：${cpu.model}（${cpu.cores} 核）
• 进程内存：RSS ${process.rssMB} MB · 堆 ${process.heapUsedMB}/${process.heapTotalMB} MB (${process.heapPercent}%)
• 宿主机内存：${memory.usedGB}/${memory.totalGB} GB（约 ${Math.round(memory.usagePercent)}%）
• 运行时长：${process.uptimeText}
```

### 常用表达式

```text
${sender.name ? sender.name.toUpperCase() : '访客'}，今天是 ${time.date} ${time.weekday}
随机点数：${Math.floor(Math.random() * 6) + 1}
角色：${sender.roles.join(' / ')}
```

> 注：`sender.roles` 为可选字段（仅当入站上下文显式提供 `roles` 数组时存在）。若 `sender` 或 `sender.roles` 缺失，表达式不会进入三元回退分支，整段 `${...}` 会按原样保留；只有 `sender.roles` 为空数组 `[]` 时才会命中 `sender.roles.length > 0 ? ... : '普通成员'` 这类三元回退。

## 求值与安全规则 {#rules}

- **有界白名单表达式求值**：占位符先按简单属性路径（`a.b.c`、`a[0].b`）快速查找，否则交由零依赖的有界白名单求值器（`renderTemplatePaths` + `evaluateSafeExpression`）计算：
  - **字面量与运算符**：数字、字符串、布尔、`null`；算术、比较、逻辑、空值合并与三元运算符（`+` `-` `*` `/` `%` `===` `!==` `==` `!=` `<` `<=` `>` `>=` `&&` `||` `??` `!` `? :`）及括号分组。
  - **属性访问与纯方法**：安全的自有属性与下标访问（含字符串和数组的 `.length`），以及显式白名单内的纯全局工具子集与只读方法（`Math` 白名单子集：`random`、`floor`、`ceil`、`round`、`trunc`、`abs`、`min`、`max`、`pow`、`sqrt`、`sign`、`PI`、`E`；`Date.now()`；`Number` 白名单子集：`isFinite`、`isNaN`、`isInteger`、`parseInt`、`parseFloat`；`JSON.stringify`；字符串 / 数组 / 数字只读方法如 `toUpperCase`、`toLowerCase`、`trim`、`slice`、`includes`、`replace`、`split`、`join`、`toFixed` 等）。

::: warning 安全边界与资源上限
求值器不使用 `eval`、`new Function` 或 `vm`；严格禁止原型链与访问器键（`__proto__`、`constructor`、`prototype` 等）、禁止调用 getter 或读取不可枚举属性、禁止调用上下文或全局上的任意函数（如 `fn()`、`require("fs")`、`globalThis`、`process.env`）。单条表达式受硬上限保护（最长 **512 字符**、最大嵌套深度 **24**、最多 **200 求值步**）。

不支持的语法、越界 / 未知路径，或求值结果为 `null` / `undefined` / `NaN` / `Infinity` 时，占位符**原样保留**在文本里，不报错、不执行任意代码。
:::

- **只扫描一次**：替换进去的值不会再被当成模板。用户可控的内容（昵称、消息正文、正则捕获组）只当数据：昵称写成 `${bot.menu}` 的新成员，欢迎语里出现的就是字面的 `${bot.menu}`。
- **只有作者撰写的文本会展开**：插件代码与运营者配置里写的文本才是模板。经 `incoming` 传入的数据（`sender`、`message`）只作为填进去的值；标记为不受信任来源的内容（`untrustedContent(...)`，例如 Agent 模型输出、问答回答里的正则捕获组、Agent 入群欢迎里的昵称与群名）里的 `${…}` 不做替换。
- **不需要占位符的插件整体关闭**：在 `definePlugin()` 里写 `messageTemplates: false`，这个插件发出的文字（命令返回值、`$reply`、主动发送、它的组件）一律按原文发送，不用再逐处分段。回复里会带用户输入或外部接口文字的插件都建议这样写；除 `group-suite` 外的官方插件均已关闭：

  ```ts
  export default definePlugin({
    name: 'my-plugin',
    messageTemplates: false,
  });
  ```

- **框架提示按原文发送**：命令报错、`UserFacingError` 的文字、菜单提示，Agent 的占位回复与报错，以及定时任务除 `template` 模式外的输出，都不做模板展开。运营者写的定时任务模板和入群欢迎语始终展开，不受项目根插件的 `messageTemplates` 影响。
- **出站中间件写入的文字不展开**：中间件拿到的是已经展开过的消息，替换进去的文字按原文发送；只有它加入的组件会渲染。
- **把用户内容拼进自己的文本时必须分段**（没有关闭模板的插件）：插件把存储的用户内容（问答、关键词、昵称、错误信息里引用的用户输入……）拼进自己的回复再发出时，拼进去的部分必须用 `untrustedContent(...)` 单独分段，否则整段文本都会当模板展开——教会 `你好|你好 ${sender.name}` 后，确认消息会显示成「你好 Admin」。只有插件自己的文案留在模板文本里：

  ```ts
  import { untrustedContent } from '@zhin.js/core/runtime';

  const trust = { source: 'my-plugin.echo' };
  return ['已保存：「', untrustedContent(answer, trust), '」，发送 ${bot.menu} 查看'];
  ```

- **按需计算**：文本里没有 `${` 时什么都不算；前缀和菜单在第一次遇到占位符时算一次；`${command.*}` 只在文本里写了 `command` 时才列命令；`time`、`process`、`cpu`、`memory`、`os`、`runtime` 在模板引用到其中任一运行环境分组时统一采集（普通消息零开销）。

## 可用字段 {#fields}

字段按顶层只读上下文分组列出。

### 会话、账号与命令 {#context-fields}

| 写法 | 含义 |
| --- | --- |
| `${bot.adapter}` | 发送账号的适配器名（如 `qq`、`sandbox`） |
| `${bot.endpoint}` | 发送账号的 Endpoint 标识（`conversation.endpoint.id`） |
| `${bot.endpointId}` | 平台报告的账号实例名（如 ICQQ 的 uin、sandbox 的 bot 名）；只在回复带有它的入站消息时有 |
| `${bot.prefix}` | 发送账号的命令前缀；没有前缀时为空字符串 |
| `${bot.menu}` | 发送账号的菜单入口：前缀 + 菜单关键词（根配置 `menuKeyword`，默认「菜单」/ `menu`）；按本次发送的语言取（`$reply` 用入站消息语言，与 `message.commandMenu` 一致；否则用项目语言）。`menuKeyword: false` 关闭菜单时**原样保留**并记录一次告警（`reason=menu_disabled`） |
| `${bot.generation}` | 当前运行时 generation 编号 |
| `${bot.pluginCount}` | 当前 generation 已加载的插件数量 |
| `${conversation.kind}` / `${conversation.id}` | 会话类型（`private` / `group` / `channel`）与会话 ID |
| `${sender.id}` / `${sender.name}` / `${sender.roles}` | 这次发送所回应的人（见下方「[主体：`sender`](#sender)」）；定时任务、跨会话发送时没有 |
| `${message.content}` | 入站消息的纯文本（由事件触发的发送为空） |
| `${message.segments[0].type}` 等 | 入站消息的结构化消息段 |
| `${message.id}` / `${message.timestamp}` / `${message.mentioned}` | 入站消息 ID、到达时间（毫秒）、是否 `@` 了机器人 |
| `${command.<路径>}` | **发出消息的插件自己的**命令在该账号下的写法（带前缀与 `commandNamespace`） |

`bot.endpoint` 与 `bot.endpointId` 含义不同，所以分成两个字段：前者是 Zhin 给这个账号的标识，总是有；后者是平台自己的账号名，只有入站消息带上时才有。

### 时间与运行环境（按需采集） {#runtime-fields}

以下 6 组只读上下文在模板引用到其中任一运行环境分组时统一采集，普通消息零开销。

::: tip 主机隐私边界
出于安全考虑，运行环境上下文**绝不暴露** `process.env`、`hostname`、网络 IP、`cwd`、`userInfo` 等敏感主机信息。
:::

| 分组 | 字段 | 含义 |
| --- | --- | --- |
| `time.*` | `date` / `time` / `datetime` | 本地日期（`YYYY-MM-DD`）、时间（`HH:mm:ss`）与日期时间 |
| | `year` / `month` / `day` / `hour` / `minute` / `second` | 年、月（`1`–`12`）、日、时、分、秒（数字） |
| | `weekday` / `weekdayNum` | 中文星期（`星期日`–`星期六`）与星期编号（`0`–`6`，周日为 `0`） |
| | `timezone` / `timestamp` / `iso` | 当前 IANA 时区（如 `Asia/Shanghai`）、毫秒时间戳、ISO 8601 字符串 |
| `process.*` | `pid` / `uptime` / `uptimeText` | 进程 PID、已运行秒数与可读时长（如 `2小时15分`） |
| | `rss` / `rssMB` | 常驻内存（字节 / MB，保留 1 位小数） |
| | `heapUsed` / `heapUsedMB` / `heapTotal` / `heapTotalMB` / `heapPercent` | V8 堆已用与总量（字节 / MB）及堆占用百分比 |
| | `external` / `arrayBuffers` | V8 外部内存与 ArrayBuffer 占用（字节）；不含 `process.env` |
| `cpu.*` | `model` / `cores` / `speed` | CPU 型号、逻辑核心数、主频（MHz） |
| `memory.*` | `total` / `free` / `used` | 宿主机内存总量、空闲、已用（字节） |
| | `totalGB` / `usedGB` / `freeGB` / `usagePercent` | 宿主机内存总量、已用、空闲（GB）及使用率百分比（保留 1 位小数） |
| `os.*` | `platform` / `type` / `release` / `version` / `arch` | 操作系统平台、类型、内核发行版、版本字符串与 CPU 架构 |
| | `uptime` / `uptimeText` | 系统已运行秒数与可读时长 |
| | `load1` / `load5` / `load15` | 1 / 5 / 15 分钟平均负载（保留 2 位小数） |
| `runtime.*` | `node` / `v8` / `npm` / `pnpm` | Node.js、V8 版本；`npm` 与 `pnpm` 在环境可探测到时提供 |

### 主体：`sender` {#sender}

`sender` 指「这次发送所回应的人」：

- 回复一条消息时，是那条消息的发送者；
- 由事件触发、没有入站消息的发送（如有人入群），是事件的主体——发送方插件把它作为 `incoming.sender` 交给出站链。`group-suite` 的入群欢迎就是这样把新成员传进来的，所以欢迎语里写 `${sender.name}` / `${sender.id}`。

```ts
await this.use(outboundMessageToken).send({
  requester: this.owner.id,
  conversation: notice.conversation,
  content: '欢迎 ${sender.name}！发送 ${bot.menu} 查看功能',
  incoming: { sender: { id: member.id, name: member.name || member.id }, content: '', timestamp: notice.timestamp },
});
```

### `${command.*}` 的写法 {#commands}

- 键是命令的静态路径段：`commands/checkin` → `${command.checkin}`，`commands/group/kick` → `${command.group.kick}`；参数目录（`[name]` 等）不算路径段。
- 命令名里的 `-` 写成 `_`：`commands/stats-rank` → `${command.stats_rank}`（插件本地名不允许 `_`，所以不会撞名）。以数字开头的段无法写成路径，不提供。
- 只列发出消息的插件自己的命令（最多 256 条）；别的插件的命令、在该会话被关闭的插件的命令、不存在的路径都原样保留。
- 一个命令如果还有子命令，只能通过子命令访问；`${command}`、`${command.group}` 这类非叶子路径原样保留。

## 旧写法 {#legacy}

旧的 `{name}`、`{id}`、`{sender}`、`{sender.id}`、`{time}`、`{date}` 以及单段的 `${menu}`、`${prefix}` 等不再展开，也不会自动迁移，会按原样发出。`group-suite` 在首次用到时（入群欢迎、群里第一条消息、问答命中或教学时）检测欢迎语与已存问答里的旧写法，按账号和文本各告警一次，并给出对应的新写法（如 `{name} → ${sender.name}`、`${menu} → ${bot.menu}`）。

Agent 会话欢迎（Console「会话运营」，ADR 0037）沿用自己的 `{members}` / `{nickname}` / `{group}` / `{rules_url}` 变量：它们可以一次欢迎多名成员，`${sender.*}` 只能表示一个人，且已存模板与 Console 预览依赖这套变量。变量填进去的昵称、群名、群规链接按数据发送（不受信任分段），其余运营者写的文本仍是出站模板，可以写 `${bot.menu}`。

## 与配置文件里的环境变量引用 {#env-refs}

配置文件的字符串在加载时先做环境变量展开：只有一个标识符的 `${NAME}` 会替换成环境变量（不存在时为空）。出站模板的占位符都带点号或表达式运算符，不会被当成环境变量，配置文件、群内 `功能 设置` 写入的配置、数据库里的内容和插件代码里写法完全相同。

## 相关

- [持久化定时任务的 4 种执行模式](../ai/agent.md#schedule-execution-modes)：在零 LLM 的 `template` 模式下直接使用消息模板。
- [功能与分层配置 · 群内自助](../console/features.md#self-service)：通过 `功能 设置` 在群内配置带占位符的文案。
- [group-suite 入群欢迎与问答回答](https://github.com/zhinjs/zhin/blob/main/plugins/utils/group-suite/README.md#欢迎语与问答回答里的占位符)
- [群欢迎方案](../solutions/group-welcome.md)
