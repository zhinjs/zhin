---
title: "命令（command）"
description: "编写 /xxx 命令：参数、选项、别名、权限、回复图片与卡片、子命令、命令前缀，以及输入有误时的行为"
---

# 命令

要改反馈文案或整个菜单布局，见[定制内置展示](./behavior-customization.md)。

命令是用户输入 `/hello`、`/remind 10 喝水` 这类消息时执行的函数。本页从最简单的命令开始，逐步加上参数、选项、权限和富文本回复。

本页的 `remind` 是命令开发示例。需要直接使用持久提醒及补问流程，请看[不启用 AI，也能设置提醒](../solutions/reminders.md)。

## 最简单的命令

在插件根目录创建 `commands/hello/index.ts`：

```ts
// commands/hello/index.ts
import { command } from 'zhin.js/command';

export default command({
  description: '打个招呼',
  execute: () => 'Hello from zhin.',
});
```

保存后发送 `/hello`，Bot 回复 `Hello from zhin.`。

- **文件路径就是命令名**，只有 `index.ts`（或 `index.tsx`）是命令入口，同目录的其他文件可作为辅助模块。
- **`execute` 的返回值就是回复。**
- `description` 会出现在命令列表和帮助里，建议都写上。

约定目录里的轻量命令也可以直接传函数，或者用 `command(execute, options)` 同时写元数据：

```ts
// commands/改昵称/index.ts
import { command } from 'zhin.js/command';

export default command(async ({ prompt }) => {
  const name = await prompt('新昵称是什么？', { timeout: 30 });
  return name ? `以后叫你 ${name}` : '超时了，昵称没改';
});
```

```ts
// 带描述的简写；需要别名时在 options 里写 alias
export default command(async ({ prompt }) => {
  const name = await prompt('新昵称是什么？', { timeout: 30 });
  return name ? `以后叫你 ${name}` : '超时了，昵称没改';
}, { description: '修改昵称' });
```

::: details 单文件写法
不想建目录时，在 `plugin.ts` 里用 `command`，第一个参数写命令名：

```ts
// plugin.ts
import { command } from 'zhin.js';

command('hello', () => 'Hello from one file.', { description: '打个招呼' });
```

挪到 `commands/hello/index.ts` 时是同一个调用，去掉名字再 `export default`：`export default command(() => 'Hello from one file.', { description: '打个招呼' })`。两种写法共用同一套命令表和冲突检测；`plugin.ts` 同时 `export default definePlugin({...})` 也没关系。详见[单文件写法](./conventions.md#single-file)。
:::

## 固定回复与正则触发

回复是固定内容时，用 `reply` 代替 `execute`；想让一句话（而不是 `/命令名`）触发命令时，加上 `match` 正则：

```ts
// commands/demo/index.ts
import { command } from 'zhin.js/command';

export default command({ description: '状态', match: /^demo$/, reply: '一切正常' });
```

- `reply` 与 `execute` 二选一，可以是文本、消息段或 JSX。
- `match` 对整条消息正文生效：去掉命令前缀、首尾空白后，只含文本的消息才会拿来匹配。`/demo` 这样的命令名照常可用。
- 先按命令名匹配，命令名不中时才试正则；几条命令的正则都符合时，取命令列表（按命令名排序）中的第一条。
- 匹配结果在 `context.match`，具名捕获组在 `match.groups`：

```ts
export default command({
  description: '查天气',
  match: /^(?<city>\S+)天气$/u,
  execute: ({ match }) => `正在查 ${match?.groups?.city} 的天气`,
});
```

- 不允许 `g` / `y` 标志：它们让正则记住上次的位置，同一条消息会时中时不中。

## 常见需求

### 接收参数

在 `params` 里按顺序声明参数，`execute` 收到的 `params` 会自动带上正确的类型：

```ts
// commands/remind/index.ts  →  /remind 10 喝水
import { command } from 'zhin.js/command';

export default command({
  description: '创建提醒',
  params: {
    minutes: { type: 'integer', min: 1, max: 1440, description: '分钟数' },
    note: { type: 'text', default: '休息一下', description: '提醒内容' },
  },
  execute({ params }) {
    // params.minutes: number，params.note: string
    return `好的，${params.minutes} 分钟后提醒你：${params.note}`;
  },
});
```

- 用户输入 `/remind 10 喝水`：`minutes` 是 `10`，`note` 是 `喝水`。
- 只输入 `/remind 10`：`note` 使用默认值 `休息一下`。
- 输入 `/remind abc`：Bot 自动回复参数错误提示，`execute` 不会执行。

常用的约束：

| 写法 | 作用 |
| --- | --- |
| `default: …` | 未输入时的默认值 |
| `optional: true` | 可以不输入，此时值为 `undefined` |
| `min` / `max` | 数值大小或文本长度的范围 |
| `choices: [...]` | 只允许这些值 |
| `pattern` | 用正则检查文本 |
| `validate(value, session)` | 自定义校验，返回 `true`、`false` 或错误提示 |
| `rest: true` | 收集剩余的所有输入为数组，必须是最后一个参数 |

全部参数类型见 [参考 · 参数类型](#参数类型)。

### 加选项

选项是 `--count 2`、`-q` 这类可以出现在任意位置的开关：

```ts
export default command({
  description: '创建提醒',
  params: {
    minutes: { type: 'integer', min: 1 },
  },
  options: {
    count: { type: 'integer', alias: 'c', default: 1, min: 1, max: 10 },
    quiet: { type: 'boolean', default: false },
  },
  execute({ params, options }) {
    // options.count: number，options.quiet: boolean
    if (options.quiet) return;                  // 不回复
    return `提醒 ${options.count} 次`;
  },
});
```

`--count 2`、`--count=2`、`-c 2` 三种写法等价；`--quiet` 表示 `true`，`--quiet=false` 表示 `false`。

### 自动生成的帮助

只要声明了 `params` 或 `options`，用户发送 `/remind --help` 就会看到根据声明生成的帮助，其中会显示当前平台的命令前缀。

### 起别名和快捷方式

```ts
export default command({
  description: '点赞',
  alias: ['zan'],                         // /zan 等价于本命令
  shortcut: { '赞满': { count: 10 } },     // 用户整句发"赞满"时，相当于传入 count=10
  params: { count: { type: 'integer', default: 1 } },
  execute: ({ params }) => `点赞 ${params.count} 次`,
});
```

别名可以是多个词（如 `'gh issue'`）。快捷方式要求消息去掉首尾空白后与键**完全相同**才会触发。别名、快捷方式与正式命令名之间不能重名，冲突会在启动时报错。

### 限制谁能使用 {#permissions}

用 `permit` 声明规则，不满足时 Bot 拒绝执行：

```ts
export default command({
  description: '清空数据',
  permit: ['owner'],              // 仅主人（聊天角色 owner）可用
  execute: () => '已清空',
});
```

| 规则 | 含义 |
| --- | --- |
| `owner` / `admin` / `trusted` / `role(admin,trusted)` | 发送者在本会话层级链上的聊天角色（`owner` ⊃ `admin` ⊃ `trusted`） |
| `owner@global` / `owner@adapter` / `admin@endpoint` / `role(owner@global,admin)` | 层级限定：该角色须来自该层级或更高层级（`sender.chatRoleLevels`）。影响整个宿主的命令（重启、改项目配置、执行命令……）写 `owner@global`；会话层 owner 只是该会话的主人 |
| `platform:owner` / `platform:admin` / `platform-role:<id>` / `platform-permission:<name>` | 发送者的平台身份（适配器上报的 `sender.platform`） |
| `bot:owner` / `bot:admin` / `bot-role:<id>` / `bot-permission:<name>` | 机器人账号自身在本会话的平台身份（按会话缓存；未知时不满足） |
| `adapter(icqq)` | 只在某个平台上可用 |
| `group()` / `private()` / `channel()` | 限制会话类型，空值或 `*` 不限该类型的会话 ID |
| `group(123)` / `private(…)` / `channel(…)` / `user(…)` | 比较相应会话或发送者 ID；不限制完整账号、父容器或话题 |

数组中的多条规则**同时满足**才通过；一条规则内用逗号分隔表示**满足其一**即可。没有权限的用户看不到这个命令的帮助，[指令菜单](#menu)也只列出当前发送者在本会话可用的命令。

命令与 Agent 工具 / 技能共用同一套规则和同一个评估器（三条维度：发送者的 zhin 角色、发送者的平台身份、机器人自身的平台身份）。需要机器人执行的平台操作通常同时写两类条件：

```ts
export default command({
  description: '禁言成员',
  permit: ['group()', 'platform:admin', 'bot:admin'],  // 发送者是群管理员，机器人自己也是
  execute: async () => { /* … */ },
});
```

不满足时，私聊会收到拒绝回复。**在群聊和频道里，如果没满足的是对发言者的要求（zhin 角色、平台身份、指定用户），机器人不回复**，只在日志记 `permission_denied`；调试「发了命令没反应」时先看这里。

回复内容：`platform:*` / `bot:*` 条件会说明缺哪一项（如「无法执行此指令。机器人不是本群管理员（或无法确认其身份）。」），zhin 角色条件说明角色从哪里来（「没有权限执行此指令。此功能需要 zhin 角色。请联系本机器人的主人授予，或由主人在 Console「聊天角色」页授予。」，平台群主 / 管理员另说明平台身份不等于 zhin 角色；不点名缺哪个角色或谁持有），`owner@global` 说明需要全局聊天主人以及去哪里授予（与 `restart` / `config` 内部校验同一段文案，`describeGlobalOwnerRequired()`；其中的 `绑定 <码>` 不需要命令前缀，与 `认领 <码>` 相同），`private()` 提示「此指令只能在私聊中使用，请私聊机器人发送。」，其余会话条件保持通用的「没有权限执行此指令。」。这些文案只有一处来源：`@zhin.js/permission` 的 `describeCommandDenial()`；订阅类命令用 `canManageConversation()` 判定时，拒绝回复用 `describeConversationManagerDenial()`（`zhin.js/command`）。

角色来自当前真实消息（Runtime 写入的 `sender.chatRole`），授予记录存在项目数据库：在 Console 对象页的「角色」页签或聊天命令 `角色 授予` 中管理。平台群主 / 管理员**不会**自动成为 zhin 角色——管 zhin 功能的命令写 `admin` / `owner`，管平台功能的命令写 `platform:*`。详见[聊天角色](../concepts/chat-roles.md)；旧写法 `role(master)`、`scene_admin`、`platform(adapter,perm)` 的对照见[升级到聊天角色](../migrations/chat-roles.md#permits)。

需要逐项理解规则时，可在[Console 命令权限说明](../paths/console.md#命令权限说明)中查看内置条件或填写假设身份。它不执行平台 checker，也不授予权限；`adapter(...)` 与会话 ID 规则不能当作完整会话白名单。

在中间件或事件处理中需要同样的判断时，使用 `checkPermissions`：

```ts
import { checkPermissions } from 'zhin.js';

if (!(await checkPermissions(context, ['group(team)', 'role(trusted)']))) return;
```

它复用同一套权限规则，但不替代 AI 工具的审批或执行安全策略。

### 限制重复执行与提示耗时任务 {#execution-policy}

给昂贵命令单独声明 `execution`，未声明的命令保持原行为。以下是可直接放入 `commands/slow/index.ts` 的演示：

```ts
import { setTimeout as delay } from 'node:timers/promises';
import { command } from 'zhin.js/command';

export default command({
  description: '演示有冷却和并发限制的耗时任务',
  execution: { cooldownMs: 10_000, maxConcurrent: 1, progressAfterMs: 1_500 },
  async execute({ signal }) {
    await delay(3_000, undefined, { signal });
    return '演示任务已完成';
  },
});
```

由真实用户在同一完整会话发送 `slow`，约 1.5 秒后可收到一次处理中提示，业务结束后收到结果。按账号实际前缀与插件命名空间调整命令；这是本地延时演示，不调用业务服务。短任务结束前会取消尚未触发的提示；开始最终回复前等待已开始的提示，避免最终结果先到、处理中提示后到。

额度按指令 capability、真实发送者与完整会话隔离，包括 Endpoint、会话类型和 ID、父容器与话题。别名与快捷方式共用额度；它不是整个插件或所有用户共享的并发上限。

- `cooldownMs`：接纳业务执行时开始计时，失败和取消仍消耗这次冷却；帮助、参数无效、权限拒绝与准入拒绝不消耗。上限一天。
- `maxConcurrent`：占用持续到该次业务、渲染、出站中间件及最终发送实际结束。热更新或退役发出取消信号不会提前释放仍在运行的任务；不同运行代沿用同一额度。上限 1000。
- `progressAfterMs`：默认不发提示，显式设置后每次处理对该指令最多提示一次。提示仅在业务等待阶段启动，经原会话的统一回复链发送；失败或结果不确定不重试。上限一小时。

三个值均为正整数，`execution` 至少声明一项。冷却拒绝包含记录时的剩余时间；并发已满无法预知何时结束，不伪造等待倒计时。诊断状态为 `limited`，与 `denied` 权限拒绝及平台投递失败分开，也不会转交 Agent 再执行。

启用策略需要 Core 的真实入站操作和完整身份；脱离该操作的直接 `CommandIndex` 调用不能伪造来源绕过检查。额外回复仍应 `await input.$reply(...)`，任意未来定时器里启动的工作不属于已经结束的处理。冷却不替代幂等、权限或投递对账，不能用于自动重试 `unknown`，也不会为不支持取消的操作生成取消按钮。

### 回复图片、卡片或多条消息

`execute` 可以返回：

| 返回值 | 效果 |
| --- | --- |
| 字符串 | 文本回复 |
| JSX（`<card>`、`<html><Card>...</Card></html>`、`<button onClick>` 等） | 直接按平台能力发送富消息、图片卡片或交互按钮 |
| `component('status-card', props)` | 渲染一个[组件](./middleware-components.md)，支持图片的平台会显示为图片 |
| `raw({ type: 'html', data: { html, width } })` | 原样发送的平台消息段 |
| 由以上值组成的数组 | 多段消息 |
| `undefined` | 不回复（例如你已经用 `input.$reply()` 自己回复过了） |

把命令文件保存为 `.tsx`（如 `commands/poll/index.tsx`），就可以直接返回 JSX，包括平台原生 `<card>`、可视化图片卡片 `<html><Card>...</Card></html>`，以及带回调的 `<button onClick>`（支持原生按钮的平台渲染为按钮，纯文本平台自动降级为编号回复）：

```tsx
// commands/poll/index.tsx
import { command } from 'zhin.js/command';
import { Card, CardHeader, Badge } from '@zhin.js/components';

export default command({
  description: '发起发布确认投票',
  execute: () => (
    <>
      <card title="版本发布确认" content="是否立即发布 v1.1.0？" />
      <html>
        <Card>
          <CardHeader title={<strong>发布检查单</strong>} badge={<Badge>就绪</Badge>} />
          <p>构建与单元测试均已通过。</p>
        </Card>
      </html>
      <button onClick={async (clickMsg) => `已由 ${clickMsg.sender?.name ?? clickMsg.sender?.id} 确认！`}>
        确认
      </button>
    </>
  ),
});
```

::: tip `.tsx` 文件的内存代价
Node 原生只能去掉 `.ts` 的类型，不能编译 JSX。实例第一次加载项目里的 `.tsx` 文件时，才会注册 tsx 加载器来编译它；项目里没有 `.tsx`，就不会注册。一旦注册，这个实例进程会一直带着 tsx 的模块和它用来编译的 esbuild 子进程，合计约 16MB（esbuild 子进程约 15MB）。

内存紧张的生产部署可以改用 `.ts`：用 `component('status-card', props)` 按名字渲染组件（见下面的例子），或者 `raw()` 发送消息段。注意被渲染的组件如果本身也写在项目的 `components/*.tsx` 里，加载它同样会注册 tsx 加载器；要完全避开，需要把组件放进单独的插件包、发布前编译成 `.js`，这样实例运行时就不需要 tsx。
:::

也可以按名字调用已注册的组件：

```ts
// commands/card/index.ts
import { command } from 'zhin.js/command';
import { component } from 'zhin.js/component';

export default command({
  description: '状态卡片',
  execute: () => component('status-card', { title: 'my-bot', lines: [] }),
});
```

### 多轮交互追问（`prompt` / `confirm` / `choose` 与 `context.interaction`）

日常最常见的追问（文本、确认、单选）可以直接使用 `context` 上的交互快捷方法 `prompt`、`confirm`、`choose`——超时、取消或当前环境无交互宿主时自动返回 `undefined`，无需手写 `try/catch`；若需要在命令返回前先发送中间回复，可使用独立的 `reply(content)`（仅在无入站消息时返回 `undefined`，消息发送失败仍会抛错）：

```ts
// commands/改昵称/index.ts
import { command } from 'zhin.js/command';

export default command(async ({ prompt, confirm, choose, reply }) => {
  const name = await prompt('新昵称是什么？', { timeout: 30 });
  if (!name) return '超时了，昵称没改';

  const style = await choose('选择展示风格：', ['简约', { label: '炫酷', value: 'fancy' }]);
  if (!style) return '已取消';

  const ok = await confirm(`确认改为 ${name}（${style}）？`, { timeout: 15 });
  if (!ok) return '已取消修改';

  await reply('正在保存…');
  return `以后叫你 ${name}`;
});
```

- `timeout` 单位为**秒**（默认 60 秒）；需要毫秒精度时可传 `timeoutMs`。
- `prompt` 返回去除首尾空白的字符串；`confirm` 返回 `boolean`；`choose` 接受字符串或 `{ label, value }` 列表并返回选中的 `value`。

需要更细的校验规则（如 `min`/`max`/`pattern`、`number`、`multiselect`、`list` 或 `sequence`）时，直接使用 `execute` 参数里的 `interaction`：

```ts
// commands/deploy/index.ts
import { command } from 'zhin.js/command';

export default command({
  description: '交互式发布向导',
  async execute({ interaction }) {
    if (!interaction) return '当前环境不支持多轮交互';

    const env = await interaction.ask({
      type: 'select',
      title: '请选择目标环境：',
      options: [
        { label: '预发环境 (staging)', value: 'staging' },
        { label: '生产环境 (prod)', value: 'prod' },
      ],
    });

    const replicas = await interaction.ask({
      type: 'number',
      title: '请输入实例副本数（1-10）：',
      min: 1,
      max: 10,
       integer: true,
      default: 2,
    });

    const notes = await interaction.ask({
      type: 'text',
      title: '请输入本次变更说明：',
      default: '常规维护更新',
    });

    const confirmed = await interaction.ask({
      type: 'confirm',
      title: `确认发布到 ${env}（${replicas} 个副本，说明：${notes}）？`,
      default: false,
    });

    return confirmed ? `已开始发布到 ${env}（${replicas} 副本）` : '已取消发布';
  },
});
```

等待回答期间的行为（ADR 0061 决定 11 修订，#1250）：

- **取消**：`select`、多选、`number`、`list` 都认「取消」「退出」「算了」「cancel」「exit」「quit」（中英文通用，不区分全角半角与大小写，末尾标点忽略；词表在 `@zhin.js/core` 的 `isCancelWord()`），提示里会写「回复『取消』退出」。选项本身叫「取消」时按选项处理。`confirm` 里这些词照旧回答 `false`；`confirm` 的回答中英文均可，不分提问语言：`确认` / `确定` / `是` / `好` / `同意` / `yes` / `y` / `ok` / `confirm` 回答 `true`，`否` / `不` / `拒绝` / `no` / `n` / `cancel` 等回答 `false`（`isConfirmWord()` / `isCancelWord()` 带 `{ yesNo: true }`）。`list` 的回复恰好是一个取消词时按取消处理（不会被当成单项列表 `['取消']`），多项里夹着「取消」仍是数据。`text` 只有在校验规则（`minLength`、`pattern` 等）不接受这个词时才按取消处理；没有规则的 `text` 把任何文字都当回答。
- **发别的就退出**：被问的人在等待期间发了能匹配到指令的消息（且内容不是有效回答），或带图片 / 文件 / 语音 / 视频的消息，这次提问就结束（提问还在发送时已经收下的有效回答不会被后面的消息顶掉；判断能否匹配指令时会看指令的 `adapter` 限制，不看权限）。**单独 @ 机器人不算退出**：有的平台群消息必须 @ 才会投递、有的把回复机器人当作 @，被问者的每条回答都可能带 @，所以「@机器人 3」这种无效回答照样重发提问 / 限频提醒；只有去掉开头的 @ 后能匹配到指令（如「@机器人 /help」）才退出。退出时机器人先回一次「已退出上一个选择」（同一人每分钟最多一次），再把这条新消息按正常流程处理。群里其他人的消息不受影响。
- **答错了**：第一次无效回答会重发提问；之后每次提问最多再提醒 2 次「正在等你选择，回复序号，或回复『取消』退出」，两次至少间隔 20 秒，不再静默等待。
- **结束方式**：取消、被打断或被新提问顶替时 `ask()` 抛出 `name` 为 `UserInteractionCancelledError` 的错误（`reason` 为 `cancelled` / `interrupted`；顶替为 `UserInteractionSupersededError`），超时抛出 `UserInteractionTimeoutError`（设了 `default` 时改为返回默认值）。不需要清理时不必捕获：框架已经告诉用户（取消回「已取消」，超时回「输入超时」，被打断回「已退出上一个选择」），入站结局记为 `interaction_cancelled` / `interaction_timeout`（INFO 日志，不算故障，不记 `internal_error`）。需要收尾时按 `error.name` 判断。

### 知道是谁、在哪里发的

```ts
export default command({
  description: '谁在哪',
  execute: ({ adapter, endpoint, scene, sender }) =>
    `${sender?.name ?? sender?.id} @ ${scene?.type}:${scene?.id} via ${adapter}/${endpoint} roles=${sender?.role.join(',')}`,
});
```

`sender` 是发送者（含角色），`scene` 是群 / 私聊 / 频道，`adapter` 和 `endpoint` 是消息来自的平台和账号。全部字段见 [参考 · execute 参数](#execute-参数)。

### 使用插件里的服务

在 `plugin.ts` 的 `setup` 里用 `context.resources.provide(token, value)` 提供的服务，命令里用 `use(token)` 取出：

```ts
export default command({
  description: '查看今日推荐',
  async execute({ use }) {
    const { db } = use(lotteryRuntimeToken);
    // ……查询并返回
  },
});
```

找不到对应服务时 `use` 会抛错。参见 [definePlugin · 把资源提供给自己的命令和工具](./define-plugin.md)。

### 给 config 加类型 {#typed-config}

约定目录里的命令不知道自己属于哪个插件，`config` 默认是 `unknown`。用 `command.withConfig` 先固定配置类型，再定义命令：

```ts
import { command } from 'zhin.js/command';
import type { EchoConfig } from '../../../src/index.js'; // 与 schema.json 保持一致

export default command.withConfig<EchoConfig>()({
  params: { text: { type: 'string' } },
  execute({ params, config }) {
    return `${config.prefix ?? ''}${params.text}`; // params.text: string，config: EchoConfig
  },
});
```

`command.withConfig<EchoConfig>()` 返回的函数可以复用：在 `src/` 里写一次 `export const defineEchoCommand = command.withConfig<EchoConfig>()`，各个命令文件直接调用它即可。

旧写法 `command<EchoConfig>({...})` 仍然有效，但 TypeScript 不支持只写一部分类型参数、其余自动推断，`params` 会退化成 `Record<string, CommandParameterValue>`。需要 `params` / `options` 推断时请用 `withConfig`。

### 子命令

目录嵌套就是子命令，目录段之间用空格连接：

| 文件 | 命令 |
| --- | --- |
| `commands/hello/index.ts` | `hello` |
| `commands/qq/endpoint/list/index.ts` | `qq endpoint list` |
| `commands/qq/endpoint/add/[[name]]/index.ts` | `qq endpoint add [name]` |

插件名不会自动加到命令前面。多个插件的命令重名时，可以给其中一个插件配置 `commandNamespace: admin`，它的所有命令都会变成 `admin xxx`。

如果只是个别命令和别的插件重复，可以在该插件实例的配置里用 `disabledCommands` 把它们去掉，其余命令保持原名：

```yaml
plugins:
  60s: "@zhin.js/plugin-60s"
60s:
  disabledCommands: [fanyi, weather]   # 写插件内的命令路径，不含 commandNamespace 和参数
```

写上级路径（如 `netease`）会连同 `netease login`、`netease status` 等子命令一起去掉。被去掉的命令不进路由表，也不占用路由，别的插件可以使用同名命令；没有匹配到任何命令的条目会被忽略。

不同插件之间没有处理的重名不会让实例启动失败：

- 两条命令的名称冲突时，先声明的插件保留（按插件在配置里的声明顺序）。后来的那条命令连同它的别名和快捷方式都不会注册；它的子命令（如 `foo bar`）不受影响，仍然可用。
- 只有别名或快捷方式冲突时，只跳过这个别名或快捷方式，命令本身照常注册。命令名称优先于别的插件的别名：后声明的插件新增了与前一个插件的别名同名的命令（例如 A 的 `admin` 带别名 `ban`，B 新增命令 `ban`）时，`ban` 会改由 B 处理。这种情况在「需要你处理」里标为严重。
- 插件按适配器、账号或会话关闭时，被关闭的插件在那里不占用路由。所以在保留方被关闭的端点上，原来被跳过的那条命令会生效。

每处冲突都会在启动日志里打一条 warn（`op=command_route_conflict`），也会列在 Console「需要你处理」和 `zhin doctor` 里，写明两个插件名、命令名或别名。按上面的办法改名、加 `commandNamespace` 或用 `disabledCommands` 去掉其中一个即可。插件热重载替换自己的命令不算冲突。

同一个插件内部的两条命令、别名或快捷方式冲突是插件自身的错误（例如 `commands/foo` 声明了参数，又有 `commands/foo/[id]`），仍然在加载时报 `Duplicate Command route`，插件自己的测试就能发现。

### 用目录声明参数

参数也可以写成路径的最后一段，风格与 Next.js 相同。类型和默认值仍然在 `params` 里声明：

| 目录 | 含义 | 帮助中显示 | `params` 声明 |
| --- | --- | --- | --- |
| `[name]/index.ts` | 必填参数 | `<name>` | `params: { name: { type: 'string' } }` |
| `[[name]]/index.ts` | 可选参数 | `[name]` | `params: { name: { type: 'string', default: '' } }` |
| `[...name]/index.ts` | 收集剩余所有输入 | `<...name>` | `params: { name: { type: 'text' } }`，值为数组 |
| `[[...name]]/index.ts` | 可选的收集剩余输入 | `[...name]` | 同上，未输入时为空数组 |

一般更推荐在 `commands/remind/index.ts` 里声明多个参数，而不是为每个参数建一层目录。目录参数适合"命令名之后紧跟一个对象名"的场景，例如 `qq endpoint remove <name>`。规则细节见 [参考 · 目录参数规则](#目录参数规则)。

### 接收图片、@ 等非文本参数

参数类型可以是 `image`、`mention` 等消息段：

```ts
// commands/upload/[asset]/index.ts  →  /upload [图片] 说明文字
import { command } from 'zhin.js/command';

export default command({
  params: {
    asset: { type: 'image', description: '要上传的图片' },
  },
  execute: ({ params, args, segments }) => ({
    uploaded: params.asset,          // 图片的 MediaRef
    captionWords: args,              // 剩余文字，按空白切分
    remainingSegments: segments,     // 剩余内容，保留图片、@ 等结构
  }),
});
```

框架直接在消息段上匹配，不会先把图片、@ 转成文字再解析。这类参数不支持默认值。

### 设置命令前缀

默认**没有**前缀：任何消息都会尝试匹配命令。给某个平台连接配置 `commandPrefix` 后，只有以它开头的消息才会被当作命令，其余消息会进入普通聊天或 AI：

```yaml
configVersion: 2
plugins:
  qq: "@zhin.js/adapter-qq"
qq:
  commandPrefix: '/' # 只有 "/qq endpoint list" 这样的消息才会触发命令
  endpoints:
    - name: main
      commandPrefix: '' # 可为单个账号单独覆盖
```

`npm create zhin-app` 生成的 Sandbox 已设置为 `/`。

### 查看已加载的指令菜单 {#menu}

菜单只列出当前发送者在本会话可用的命令（按 `permit` 与 `adapter` 过滤）。启用 Command Feature 后，内置菜单开箱即响应 **`菜单`**、**`帮助`**、**`help`**、**`menu`**（以及带前缀的 `/help`、`/menu` 或 `@Bot 菜单`），不需要另装帮助插件。可用命令总数 **≤ 8** 时，首页直接列出全部命令；超过 8 条时按插件分类展示（游戏、娱乐互动、群组运营、资讯订阅、实用工具……），每个插件给出最多 4 个能直接发送的词。当前账号配置了 `commandPrefix: '/'` 时，也可以加 `/` 发送：

| 消息（无前缀时） | 返回内容 |
| --- | --- |
| `菜单` / `帮助` / `help` / `menu` | 根插件的指令，和按分类列出的插件（总数 ≤ 8 时直接列出全部指令） |
| `菜单 石头剪刀布` | 这个插件的全部指令和子插件；插件名可以是任一语言的显示名、实例键，或名字的一部分 |
| `菜单 游戏` | 一个分类下的插件（`菜单 小游戏` 也能找到） |
| `菜单 foo.bar` | 按实例键打开嵌套插件 `foo` 下的 `bar` |
| `菜单 --page 2` | 根菜单的第 2 页 |
| `菜单 rss --page 2` | `rss` 实例菜单的第 2 页 |
| `remind --help` | 某条命令的参数、选项和用法；不会执行该命令 |

插件的名字和分类来自插件包 `package.json#zhin.metadata` 的 `displayNameI18n` 与 `category`；没有名字时显示实例键，没有分类时归「其他」。插件列表只含子树里有你可用指令的插件，适配器和没有指令的服务插件不列出（仍可用 `菜单 <实例键>` 直接查看）。根菜单标题用项目的显示名（`metadata.displayName`），没有时显示「指令菜单」。

指令作者可以让菜单更好用：

- 用 `alias` 加 `preferredAliasI18n: { 'zh-CN': '天气' }` 声明中文说法，中文菜单优先展示它；必填参数显示为 `…`，可选参数不显示。
- `menu: 'private'`：只在私聊的菜单里列出，适合重启、绑定这类维护指令。
- `menu: 'detail'`：不作为首页的示例，只在这个插件自己的页面末尾列出，适合只有管理员用得上的指令。

`menu` 只影响展示，不影响谁能执行；限制执行用 `permit`。

可以在项目根 `zhin.config.yml` 的顶层自定义菜单主关键词（与 `plugins` 同级）：

```yaml
menuKeyword: 帮助
```

`menuKeyword: false` 或 `menuKeyword: ''` 关闭内置菜单。

### 相似指令提示

私聊、@机器人或带指令前缀的消息没有命中任何指令，但首词与已注册的指令名或别名高度相似（如 `rss lst`、`RSS-List`、`gues`）时，框架直接回复「没有这个指令，你是不是想用：…」（经正常回复链发送），不再交给 AI。比较时忽略大小写、空格、`-` 与 `_`；默认只接受 1 次编辑，且名称至少 5 个字符（汉字至少 3 个），较短的名称只在去掉分隔符后完全相同时提示；消息在指令名后最多多出该指令声明的参数数加 1 个词。只列出发送者有权使用的指令。没有相近名称时，若首词正好是多词指令名的第一个词（如 `qrcode hello` 对应 `qrcode gen` / `qrcode scan`，至少 3 个字符），列出该前缀下的指令。

```yaml
commandSuggestion: false            # 关闭
# commandSuggestion: { maxDistance: 2, limit: 5 }
```

安装 `@zhin.js/components` 与 `@pixel.js/shotium` 后，菜单通过统一发送链输出 HTML 样式卡片：图片平台渲染为菜单图，原生 HTML 平台遵循自身声明的策略。渲染失败、平台要求纯文本或不能接收生成的图片时，保留原菜单文本；未安装渲染器时仍返回文本。插件浏览、命令前缀和自定义关键词保持一致。

每页最多 **50 条指令和 50 个插件**。菜单显示总数、当前页和可以直接发送的上一页／下一页消息，沿用当前前缀和关键词。文本降级也只返回同一页，不会一次发送所有分页。页码必须为正整数；超出范围时提示实际总页数。图片中的长说明最多显示三行，完整的指令声明仍可通过 `--help` 查看。

当端点同时声明支持**原生 Markdown 和原生按钮**时，多页菜单还会附上 Markdown 页码和“上一页 / 下一页”按钮：第一页禁用上一页，最后一页禁用下一页，只有一页时不显示翻页控件。点击后通过统一回复链发送目标页，保留自定义关键词、前缀和插件路径；回调只在原会话和当前 generation 内有效，过期或旧代按钮不能调用旧处理器。缺少任意一项能力的端点继续使用文本导航。Telegram 的禁用按钮映射需要 Bot API 10.3+，见 [DisabledButton](https://core.telegram.org/bots/api#disabledbutton)。

默认背景插画、装饰和图标均内置，不需要下载外部素材。项目根配置可自定义展示：

```yaml
menuStyle:
  title: 知音 · 指令指南
  subtitle: 在日常里，发现一点不一样。
  accentColor: '#e7c993'
  # 可选：换成自己的背景图；省略则使用内置山月插画。
  backgroundImage: https://example.com/my-menu.webp
```

`backgroundImage` 支持 HTTP(S) 图片地址或 PNG/JPEG/WebP 的 base64 data URL，不支持文件路径或可执行 CSS。远程背景需要 Bot 所在机器能访问，其可用性与渲染器本身独立；离线使用自定义图片时可填写 data URL。`accentColor` 接受六位十六进制颜色，不合法的可选值使用默认样式。这些配置只改变图片展示，不改变文本菜单。

## 平台类型与单次 Session

在项目统一声明入口加载已安装的适配器类型，业务命令不需要引入 Adapter 类。例如项目 `tsconfig.json` 的 `compilerOptions.types` 可包含 `"node"`、`"@zhin.js/adapter-icqq"`；保留原有类型条目。仅安装 npm 包并不会让 TypeScript 自动扫描它。

```ts
import { command } from 'zhin.js/command';

export default command({
  adapter: 'icqq',
  params: { text: { type: 'text' } },
  options: { silent: { type: 'boolean', default: false } },
  async execute({ session, params, options }) {
    if (!session) return;
    session.adapter;  // IcqqAdapter
    session.endpoint; // IcqqEndpoint，继承实际 ICQQ Client
    session.scene;    // 当前群、私聊或频道；使用群字段前仍需收窄 kind
    session.sender;   // platformRoles 与 authorizationRoles 分开
    session.event;    // 同一次 SDK 回调的原生对象
    if (!options.silent) await session.reply(params.text);
  },
});
```

`params`、`options`、`withConfig` 与命令工厂保留各自的类型推断。没有实际 IM 输入的直接调用中，`session` 为 `undefined`。规范化 `message.receive` Handler 和入站 Middleware 使用同一 Session；未形成规范消息的原生事件不伪造 Session。

Session 是当前操作的只读视图。账号停止或重连会取消它的 `signal`；之后框架回复不会发送到替代连接。直接保存 SDK 引用并调用原生方法不经过框架租约，插件作者仍需遵守统一发送链路。

## 输入有误时会怎样

| 情况 | Bot 的行为 |
| --- | --- |
| 消息不是任何命令 | 不响应，交给后续中间件、普通聊天或 AI |
| 命令名正确，但参数缺失或类型错误 | 自动回复错误原因和帮助 |
| 没有权限 | 自动回复拒绝提示，不显示帮助 |
| 执行成功 | 回复 `execute` 的返回值 |
| `execute` 抛出 `UserFacingError` | 回复它的 `format(locale)`（默认 `message`），经正常回复链发出 |
| `execute` 抛出其他错误 | 不回复错误内容，只记录日志 |

预期内、由用户造成的拒绝（例如「本频道已有进行中的对局」）可以直接抛出 `UserFacingError`（`import { UserFacingError } from 'zhin.js/command'`），或继承它并覆写 `format(locale)` 做本地化。它的文本会原样发给用户，不要放堆栈、内部 id 或上游原始错误。 入站中间件（`middleware`）与事件处理器（`handler`）抛出的 `UserFacingError` 同样会作为回复发回该会话（中间件的回复作者是该中间件，处理器在消息 / 通知 / 请求的会话里回复后继续下一个处理器）；其他错误只记日志，不会发给用户。

只有能确定是某个命令时才会提示参数错误。例如 `remind nope` 会提示；而 `reminder 3` 或普通聊天不会被当作命令。权限检查先于参数校验。

## 参考

### 参数类型

| 类别 | `type` | 得到的值 |
| --- | --- | --- |
| 文本 | `string` / `word` / `text` | 字符串；`text` 会读取剩余的连续文本，保留引号和换行 |
| 数值 | `number` / `integer` / `float` | 数字；`integer` 要求整数，`float` 要求小数 |
| 布尔 | `boolean` | `true` / `false` |
| 消息段 | `mention` / `image` / `face` / `reply` / `forward` / `dice` / `rps` | 对应消息段的字段 |

### 参数声明规则

- 参数按声明顺序读取输入。必填参数不能放在可选参数之后；`rest: true` 必须是最后一个。
- `text` 会读取连续文本，应放在其他普通参数之后。
- 默认值可以是动态函数；动态默认值和快捷方式的预填值同样会被校验。
- 非法的静态默认值、参数顺序错误、重复的选项别名在**加载时**报错；动态默认值在派发时校验。
- 选项可以出现在参数之间；负数不会被误认为选项；`--` 之后不再解析选项。声明了 `params` 或 `options` 时，未知或重复的选项会报校验失败。
- 没有声明参数的命令，可以从 `args`（剩余文字）和 `segments`（剩余消息段）自行解析输入。

真实示例：[二维码生成](https://github.com/zhinjs/zhin/tree/main/plugins/utils/qrcode) 使用文本、图片尺寸与默认值；[代码运行](https://github.com/zhinjs/zhin/tree/main/plugins/utils/code-runner) 使用目录参数声明语言，并提供代码和超时选项。

### execute 参数

`execute(context)` 收到一个只读对象：

| 字段 | 说明 |
| --- | --- |
| `params` | 声明的参数，类型由声明推导 |
| `options` | 声明的选项；未设置且无默认值时为 `undefined` |
| `args` | 匹配命令名之后剩余的词（按空白切分） |
| `segments` | 剩余的消息段，保留图片、@ 等非文本内容 |
| `config` | 本插件在消息所在会话的[有效配置](./define-plugin.md#layered-config) |
| `input` | 触发命令的消息；由 Host 或程序调用时可能不存在 |
| `session` | 绑定的单次平台操作视图（含 `adapter`、`endpoint`、`scene`、`sender`、`event`、`reply`） |
| `$client` | 声明 `adapter` 后，对应平台的强类型原生 Endpoint 客户端 |
| `interaction` | 多轮交互追问接口（`ask` / `sequence`），见[多轮交互追问](#多轮交互追问-prompt-confirm-choose-与-context-interaction) |
| `prompt(question, options?)` | 快捷文本追问（`timeout` 为秒，默认 60s），返回去空白字符串；超时 / 取消 / 无交互宿主时返回 `undefined` |
| `confirm(question, options?)` | 快捷确认追问，返回 `boolean`；超时 / 取消 / 无交互宿主时返回 `undefined` |
| `choose(question, choices, options?)` | 快捷单选追问，支持字符串或 `{ label, value }`；超时 / 取消 / 无交互宿主时返回 `undefined` |
| `reply(content)` | 通过当前消息回复（优先 `$replyFrom`，回退 `$reply`），仅在无入站消息时返回 `undefined`，发送失败仍会抛错 |
| `adapter` | 适配器类型名，如 `icqq`、`onebot11`，与 `plugins` 里起的实例名无关 |
| `endpoint` | 账号 / 连接名 |
| `scene` | `{ id, type, name? }`：群、私聊或频道 |
| `sender` | `{ id, name?, role: string[] }`：发送者及其角色 |
| `has(token)` | 检查可选的插件服务或 Host token 是否可用（在调用 `use(token)` 前使用） |
| `use(token)` | 取出插件提供的服务，缺失时抛错 |
| `locale` | 当前消息或会话的语言区域（如 `'zh-CN'`、`'en'`） |
| `formatCommand(localPath)` | 按当前账号的 `commandPrefix` 和插件 `commandNamespace` 格式化命令展示名 |
| `signal` | 当前操作或 generation 的 `AbortSignal`，热重载或账号断开时触发取消 |
| `owner` | 命令所属的插件 |
| `generation` | 当前版本号（每次热重载递增） |

### 单元测试命令

用 [`@zhin.js/testing`](./testing.md) 的 `createFakeMessage` 和 `runCommand` 只需 10 行即可测试一条命令——`runCommand` 会根据命令声明自动解析位置参数 `args` 并填充 `options` 的默认值：

```ts
import { createFakeMessage, createFakePlugin, runCommand } from '@zhin.js/testing';
import remind from '../commands/remind/index.js';

it('parses positional args and fills option defaults', async () => {
  const fake = createFakePlugin();
  const input = createFakeMessage({ sender: { id: 'u1', name: 'Alice' } });
  const reply = await runCommand(fake, remind, { input, args: ['10', '喝水'] });
  expect(reply).toBe('好的，10 分钟后提醒你：喝水');
});
```

完整测试指南见 [插件测试](./testing.md)。

`input` 不一定是消息（可能来自 Host 调用），读取发送者前要做类型判断；非消息来源时 `$reply` 不做任何事。`input` 的类型默认为 `CommandMessage`，与运行时的 `Message` 结构兼容（因分层限制，`@zhin.js/command` 不能直接依赖 `@zhin.js/core`）。

### alias / permit / shortcut / match / reply

| 字段 | 行为 |
|---|---|
| `alias` | 替换命令名的全部静态部分；目录参数接在后面 |
| `permit` | 内置规则：`adapter\|group\|private\|channel\|user(...)`、`owner\|admin\|trusted[@层级]` / `role(...)`、`platform:…` / `platform-role:…` / `platform-permission:…`、`bot:…` / `bot-role:…` / `bot-permission:…`。失败返回 `denied`（`denial` 给出第一条不满足的规则与原因）；没有鉴权主体时同样拒绝，程序化的 `CommandIndex.execute` 也不能绕过 |
| `shortcut` | `{ 触发文本: 预填的 params }`，去掉首尾空白后完全相同才触发 |
| `match` | 正则触发：去掉命令前缀与首尾空白后的纯文本消息符合时执行，结果在 `context.match`；命令名路由优先，见[固定回复与正则触发](#固定回复与正则触发) |
| `reply` | 固定回复，与 `execute` 二选一 |

冲突按完整的词序列判断：`b` 和 `b list` 可以共存。

### 目录参数规则

- 每条命令只能有一个目录参数，且必须是路径的最后一段。`commands/[note]/index.ts` 匹配顶层单词输入；`commands/remind/[note]/index.ts` 形成 `remind <note>`。
- 参数有 `default` 时目录名必须用双方括号 `[[name]]`；目录声明了参数但 `params` 里没有对应声明，都会抛 `CommandPathSyntaxError`。
- TypeScript 读不到目录形态：使用无默认值的 `[[id]]` 时声明 `params.id.optional: true`；使用 `[...items]` 时声明 `params.items.rest: true`。目录参数应放在 `params` 的第一项。
- 收集剩余输入时，元素的粒度由类型决定：`text` 按消息段收集（纯文本整体为一个元素）；`word` / `string` 按空白切词；数值和布尔按词切分后逐个转换；`mention` / `image` 等按消息段收集。
- 静态目录名使用小写 kebab-case（`hello/`、`lottery-today/`），也可以使用含非 ASCII 字符、无 ASCII 大写的名字（如 `赞我/`）；参数目录只能用 ASCII。
- **静态优先**：`list/index.ts` 总是优先于 `[name]/index.ts`；动态路由之间，静态段多的优先。
- 加上 `commandNamespace` 后仍然相同的路由会在启动时报错，可以给冲突的插件配置不同的命名空间。

## 深入

### 一条命令是怎么被执行的

```mermaid
flowchart LR
    A[适配器收到消息] --> B[入站中间件]
    B --> C{去掉 commandPrefix}
    C -->|不是命令| D[普通聊天 / AI]
    C -->|是命令| E[按命令表匹配<br/>直接在消息段上解析参数]
    E --> F[execute]
    F -->|返回值| G[回复]
    G --> H[渲染组件 / 消息段]
    H --> I[出站中间件]
    I --> J[平台发送]
```

匹配按固定优先级进行：静态命令先于动态命令，动态命令中路径更具体的优先。命中后，剩余文字按空白切分进入 `args`，完整的剩余消息段保留在 `segments`。例如 `qq endpoint remove mybot` 命中 `qq endpoint remove <name>`，`args` 为空，`params.name === 'mybot'`。

`commandPrefix` 按消息所属的适配器实例读取（默认 `''`）；实例配置了 `endpoints` 时，以消息来源账号的 `commandPrefix` 为准。实现见 `packages/im/core/src/plugin-runtime/im/message-dispatcher.ts`。

程序化调用 `CommandIndex.dispatch({ input, source, snapshot })` 时返回 `status: unmatched | invalid | denied | executed`：`unmatched` 的 `matched` 为 `false`；`invalid` 带有 `issues: { field, message }[]` 和 `help`；`denied` 表示权限拒绝；只有 `executed` 有业务返回值。Host 可以传入真实的 `PermissionSubject` 进行鉴权。

### 从中间件或按钮回调执行命令 {#dispatch-from-middleware}

按钮回调（或任何入站消息）想"转成一条命令执行"时，在中间件 / handler 里用当前上下文取命令表，把**这条消息本身**作为 `source` 传进去；`snapshot`、`commandPrefix`、`operation` 都不用传，默认取这条消息自己的：

```ts
// middlewares/vote-buttons/index.ts
import { middleware } from 'zhin.js/middleware';
import { commandFeatureId, type CommandIndex } from '@zhin.js/command';

export default middleware({
  async handle(context, next) {
    const payload = context.input.content;
    if (!payload.startsWith('vote ')) return next();
    const result = await context.project<CommandIndex>(commandFeatureId).dispatch({ input: payload, source: context.input });
    if (!result.matched) return next();
    if (result.status === 'denied') return result.denial?.reason ?? '你不能执行这个操作';
    if (result.status === 'invalid') return result.help;
    return result.value; // 命令的回复，含拒绝提示（UserFacingError）；命令自己 $reply 时为 undefined
  },
});
```

- 命令以这条消息的**真实发送者**执行：`permit`、执行策略照常检查，命令里的 `input.sender` 和回复归属都来自原消息，中间件无法替换成别人。
- 命令表绑定到这条消息所在操作的 generation 快照。自己缓存一份命令表跨热重载使用，或传入别的 `snapshot`，会被拒绝（`Message author binding belongs to another generation operation` / `not the command projection of the message's generation`）——每次都在当前中间件 / handler 里调用 `context.project()`。
- 按 endpoint / 会话关掉的插件（ADR 0050）在这里同样不存在：`dispatch` 按这条消息的 endpoint 过滤掉被关插件的命令，返回 `unmatched`，和用户直接发命令文本一致（显式传入这条消息自己的 `snapshot` 也一样）。
- 帮助文本和命令里的 `formatCommand()` 用这条消息的命令前缀（例如 `/`），不传 `commandPrefix` 也带前缀。
- `dispatch` 返回的 `value` 就是给用户的回复：中间件必须把它回复出去（如上例 `return result.value`），否则用户收不到。命令以 UserFacingError 拒绝时（`refused: true`），这条消息的结局记为 `refused`（原因为命令的拒绝码），由 `dispatch` 记录，与用户直接发送时一致。
- 可以分发任何插件的命令，也可以分发 Root 命令（项目自己 `commands/` 下的命令，以及 `bind` / `claim` / `config` / `restart` / `role` 等宿主命令）：照常执行，拿到的操作资源（例如推理客户端）和用户直接发送时一样；装不装 Agent 都一样。
- 例外是需要**分发租约**的 Agent 管理命令（`models` / `health` / `tree` / `fork` / `compact` / `reset`）：经插件转发时 Host 不提供分发租约，命令不执行，`dispatch` 返回 `status: 'executed'`、`refused: true`、`refusalReason: 'direct_command_required'`，`value` 是请用户直接发送该命令的提示（中英文，带命令前缀，如「请直接发送 /reset。」），结局 `refused` / `direct_command_required`。中间件把 `result.value` 回复出去即可（如上例）。租约只认本 Host 实例签发的：自己传 `operation` 并声称提供租约、或用自己调用 `createHostOperationResources()` 签出的端口，同样不执行。`memory` / `memory forget` 不需要租约，照常执行。
- 这样执行的命令没有 `context.interaction`（多轮追问）；需要追问的流程请让用户直接发命令文本。
- 不需要改写参数时也可以不经中间件：JSX `<button onClick>` 回调本身带 `permit`（见[按钮](./middleware-components.md#按钮)）；QQ 官方的 `mode: 'command'` 按钮由平台把 `payload` 预填成用户消息，按普通命令走同一条匹配与鉴权链路（其他平台的适配器目前不支持这种按钮）。

### 适配器的 endpoint 管理命令

::: details 给适配器生成 list / add / remove 命令
`createEndpointCommands(spec, command)` 生成 `<adapter> endpoint list / add / remove`，与 Console 使用同一所属 Adapter 和持久化配置。平台特有的扫码或登录命令另行声明，不把它们藏在通用 `bindFlow` 回调中。

- `list` 读取所属 Adapter 的账号配置与运行状态，不维护第二份 Endpoint Map。
- `add <id> <key=value...>` 只保存配置，账号停用；之后在 Console 手动启动。
- `remove <id>` 取消目标 incarnation 并关闭连接，历史保留；同名重建也获得新身份。
- 首次修改前由管理员在 Console 核对已有账号清单并确认迁移，聊天命令不能代替确认。
- 后续变更加密持久化，不写启动配置或 `.env`，不重启 Root。没有运行目录或数据库能力时拒绝写入，不回退文件。
- `add/remove` 需要适配器层或以上的聊天角色 `owner`（`owner@adapter`）；revision 冲突需刷新，提交结果未知需先读取权威状态核实，不能自动重试。

```ts
// src/telegram-endpoint-commands.ts
import { createEndpointCommands } from 'zhin.js/adapter';
import { command } from 'zhin.js/command';

export const telegramEndpointCommands = createEndpointCommands({
  adapterKey: 'telegram',
  adapterDisplayName: 'Telegram',
  fields: [{ key: 'token', required: true, env: true,
    description: 'Telegram bot token' }],
}, command);

// commands/telegram/endpoint/list/index.ts
export default telegramEndpointCommands.list;
// add/[id]/index.ts exports .add; remove/[id]/index.ts exports .remove
```

`adapterKey` 是当前 owner 内注册的 Adapter 名称，框架从真实 command operation 的 owner、generation 和 AdapterIndex 解析目录，不按显示名猜账号。平台只注册实际 `AdapterRegistry` 类型，不需要 RuntimeState token 或额外 Client token。

`fields` 是与平台 schema 对齐的闭合字段列表。嵌套字段可用明确声明的 dotpath，例如 `smtp.port`；`type` 支持 `string | number | boolean`，省略为 string，不允许任意对象合并。`env: true` 或 `secret: true` 表示敏感字段，管理响应遮蔽其值，由 Host 私有存储保存，不是写 `.env` 的开关。`add` 从 `args` 读取 `key=value`，按第一个 `=` 切分。

Master 检查由通用 `isEndpointOperator` 在真实入口执行；平台额外业务权限不能替代或扩大该门禁。
:::


## 下一步

- [中间件与组件](./middleware-components.md)：关键词回复、消息卡片与 JSX。
- [约定目录](./conventions.md)：其他能力放在哪里。
- [Agent 工具](./agent-tools.md)：让 AI 也能调用你的功能。
