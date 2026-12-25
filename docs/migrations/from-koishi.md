---
title: "从 Koishi 迁移"
description: "把 Koishi 机器人搬到 Zhin：概念对照、完整插件改写示例、数据导入脚本、权限对应和常用插件替代"
---

# 从 Koishi 迁移

这页给已经有 Koishi 机器人的人用：先查对照表，再照着一个完整的插件改写自己的代码，最后把数据导进来。示例的两边都实际运行过（Koishi 4.18.11）。

Zhin 不能直接加载 Koishi 插件，也没有自动转换工具。自己写的插件要改写，社区插件要找替代。

::: tip 开始前
先按[快速开始](../getting-started/index.md)建一个 Zhin 项目，在 Sandbox 里能收到回复，再开始搬。旧机器人不用停，等新的验证好再切换。
:::

## 概念对照 {#concepts}

| Koishi | Zhin | 说明 |
| --- | --- | --- |
| `koishi.yml` | `zhin.config.yml` | 密钥放 `.env`，用 `${变量名}` 引用 |
| `apply(ctx, config)` | `plugin.ts` 里的 `definePlugin()` | 命令、中间件等放进[约定目录](../authoring/conventions.md) |
| `ctx.command('jrrp')` | `commands/jrrp/index.ts` | 目录名就是命令名 |
| `ctx.command('jrrp.top')` | `commands/jrrp/top/index.ts` | 用户发送 `jrrp top` |
| `.alias()`、`.option()` | `alias`、`options` 字段 | 见[命令](../authoring/commands.md) |
| `ctx.middleware()` | `middlewares/<名字>/index.ts` | 同样用 `next()` 往下传 |
| `ctx.on('guild-member-added')` | `handlers/<名字>/index.ts` | 监听 `notice.receive`，再判断 `name` |
| `ctx.model.extend()` | `define()` | 见[使用数据库](../authoring/define-plugin.md#database) |
| `ctx.database.upsert()` | 先查，再 `insert` 或 `update` | 没有合并成一步的方法 |
| `ctx.cron('0 9 * * *')` | `schedules/<名字>/index.ts` | 写 6 段，最前面多一段秒：`0 0 9 * * *` |
| `h('image')`、`<image/>` | JSX 消息 | 见[中间件与组件](../authoring/middleware-components.md) |
| `ctx.http` | 全局 `fetch` | Node.js 自带 |
| `Schema.object()` | 插件的配置声明 | 见[读取配置](../authoring/define-plugin.md#读取配置) |
| 过滤器 | 按适配器、账号、会话开关功能 | 在 Console「功能」页设置 |

## 改写一个插件 {#example}

下面是一个「今日人品」插件，用到了命令、别名、子命令、数据库、中间件和入群事件。

Koishi 写法：

```js
// fortune.js
const { Schema } = require('koishi');
exports.name = 'fortune';
exports.inject = ['database'];
exports.Config = Schema.object({ max: Schema.number().default(100) });
exports.apply = (ctx, config) => {
  ctx.model.extend('fortune', { uid: 'string', name: 'string', day: 'string', score: 'unsigned' }, { primary: 'uid' });

  ctx.command('jrrp [name:text]', '今日人品').alias('今日人品')
    .action(async ({ session }, name) => {
      const day = new Date().toISOString().slice(0, 10);
      const [row] = await ctx.database.get('fortune', { uid: session.uid });
      if (row?.day === day) return `今天已经测过：${row.score}`;
      const score = Math.floor(Math.random() * (config.max + 1));
      await ctx.database.upsert('fortune', [{ uid: session.uid, name: name ?? session.username ?? '', day, score }]);
      return `${name ?? '你'}的今日人品：${score}`;
    });

  ctx.command('jrrp.top', '人品榜', { authority: 1 }).action(async () => {
    const rows = await ctx.database.select('fortune').orderBy('score', 'desc').limit(3).execute();
    return rows.map((r, i) => `${i + 1}. ${r.name || r.uid}：${r.score}`).join('\n');
  });

  ctx.middleware((session, next) => session.content === '早' ? '早上好！' : next());
  ctx.on('guild-member-added', (session) => { session.send('欢迎新人'); });
};
```

Zhin 里按功能拆成几个文件。先声明表：

```ts
// plugin.ts
import { databaseHostToken, definePlugin } from 'zhin.js';

export default definePlugin({
  name: 'fortune',
  requires: [databaseHostToken],
  setup(context) {
    context.resources.use(databaseHostToken).define('fortune', {
      uid: { type: 'text', primary: true },
      name: { type: 'text', default: '' },
      day: { type: 'text', default: '' },
      score: { type: 'integer', default: 0 },
    });
  },
});
```

命令 `jrrp`，参数可以省略：

```ts
// commands/jrrp/index.ts
import { databaseHostToken } from 'zhin.js';
import { command } from 'zhin.js/command';

export default command({
  description: '今日人品',
  alias: ['今日人品'],
  params: { name: { type: 'text', optional: true } },
  async execute({ params, adapter, sender, use }) {
    if (!sender) return '只能在聊天里使用';
    const uid = `${adapter}:${sender.id}`; // 和 Koishi 的 session.uid 同样的写法
    const day = new Date().toISOString().slice(0, 10);
    const fortune = use(databaseHostToken).models.get('fortune')!;
    const [row] = await fortune.select('day', 'score').where({ uid });
    if (row?.day === day) return `今天已经测过：${row.score}`;

    const score = Math.floor(Math.random() * 101);
    const name = params.name ?? sender.name ?? '';
    if (row) await fortune.update({ name, day, score }).where({ uid }); // 没有 upsert：先查再写
    else await fortune.insert({ uid, name, day, score });
    return `${params.name ?? '你'}的今日人品：${score}`;
  },
});
```

子命令 `jrrp top`：

```ts
// commands/jrrp/top/index.ts
import { databaseHostToken } from 'zhin.js';
import { command } from 'zhin.js/command';

export default command({
  description: '人品榜',
  async execute({ use }) {
    const rows = await use(databaseHostToken).models.get('fortune')!
      .select('uid', 'name', 'score').orderBy('score', 'DESC').limit(3);
    return rows.map((row, index) => `${index + 1}. ${row.name || row.uid}：${row.score}`).join('\n') || '还没有人测过';
  },
});
```

收到「早」时回复：

```ts
// middlewares/morning/index.ts
import type { Message } from 'zhin.js';
import { middleware } from 'zhin.js/middleware';

export default middleware<Message>({
  handle: ({ input }, next) => (input.content === '早' ? '早上好！' : next()),
});
```

新成员入群时欢迎：

```ts
// handlers/on-join/index.ts
import { outboundMessageToken } from 'zhin.js/core/runtime';
import { handler } from 'zhin.js/handler';

export default handler('notice.receive', async function ({ payload: notice }) {
  if (notice.name !== 'notice.group.member_increase' || !notice.conversation) return;
  console.log(`${notice.target?.id} 加入了 ${notice.conversation?.id}`);
  await this.use(outboundMessageToken).send({
    requester: this.owner.id,
    conversation: notice.conversation,
    content: '欢迎新人',
  });
});
```

放好文件后运行 `npx zhin restart`，在 Console 的 Sandbox 里发 `/jrrp`，会收到「你的今日人品：…」。

如果只想要入群欢迎，不用写代码，装群运营套件后填欢迎语即可，见[只在选定的群欢迎新成员](../solutions/group-welcome.md)。

## 导入数据 {#data}

Koishi 默认的 SQLite 文件是 `data/koishi.db`。把下面的脚本放进 Zhin 项目，按自己的表改列名，并把平台名改成 Zhin 适配器的类型名，也就是包名去掉 `@zhin.js/adapter-`，如 `onebot11`、`qq`：

```js
// scripts/import-koishi.mjs
import { DatabaseSync } from 'node:sqlite';

const source = process.argv[2];
if (!source) throw new Error('用法：node scripts/import-koishi.mjs <koishi.db 的路径>');

// Koishi 的平台名 → Zhin 适配器的类型名（包名去掉 @zhin.js/adapter-）
const adapters = { onebot: 'onebot11' };

const koishi = new DatabaseSync(source, { readOnly: true });
const zhin = new DatabaseSync('.zhin/data.sqlite');
const insert = zhin.prepare('INSERT OR REPLACE INTO fortune (uid, name, day, score) VALUES (?, ?, ?, ?)');

let imported = 0;
zhin.exec('BEGIN');
for (const row of koishi.prepare('SELECT uid, name, day, score FROM fortune').all()) {
  const split = row.uid.indexOf(':');
  const adapter = adapters[row.uid.slice(0, split)];
  if (!adapter) { console.warn('跳过，平台没有对应的适配器：', row.uid); continue; }
  insert.run(`${adapter}:${row.uid.slice(split + 1)}`, row.name, row.day, row.score);
  imported += 1;
}
zhin.exec('COMMIT');
console.log(`已导入 ${imported} 行`);
```

先启动一次 Zhin 让表建好，再停机、备份、导入：

```bash
npx zhin stop
cp .zhin/data.sqlite .zhin/data.sqlite.bak
node scripts/import-koishi.mjs /path/to/koishi.db
npx zhin start
```

- **用户 ID 要对得上。** Koishi 的 `session.uid` 是 `平台:账号`；示例在 Zhin 里也用 `适配器类型名:账号`，所以只换前半段。
- **表里存的是数字用户 ID 时**，那是 Koishi 内部的用户编号，要先用 Koishi 的 `binding` 表（`aid`、`platform`、`pid`）查出平台账号。
- **QQ 换了接入方式时导不过来。** 官方机器人给的是 openid，和 OneBot 的 QQ 号不是同一个 ID。
- **表名：** 示例写在项目自己的 `plugin.ts` 里，表名不变。写在单独插件里的表会加上插件实例名，如 `my-game` 的 `score` 存成 `my_game__score`；导入前在 Console 的数据库页核对实际表名。

## 权限怎么对应 {#permissions}

Koishi 用数字等级，Zhin 用三个[聊天角色](../concepts/chat-roles.md)，没有自动导入。可以这样重新授予：

| Koishi 等级 | Zhin | 命令里写 |
| --- | --- | --- |
| 1（所有用户） | 不需要角色 | 不写 `permit` |
| 2（高级用户） | `trusted` | `permit: ['trusted']` |
| 3（管理员） | `admin` | `permit: ['admin']` |
| 4（高级管理员） | `owner` | `permit: ['owner']` |

在 Console 的「角色」页签授予：想在所有群都有效，到全局页或适配器页；只给某个群，到那个会话的页面。平台的群主、管理员不会自动得到这些角色；想按平台身份放行，写 `permit: ['platform:admin']`。

Koishi 的受理人（assignee）用来避免同群多个机器人重复回复。Zhin 没有同名设置，在 Console「功能」页按账号或群关掉不需要的功能。

## 常用插件的替代 {#plugins}

| 用途 | Zhin 插件 |
| --- | --- |
| 复读 | `@zhin.js/plugin-repeater` |
| 签到、群问答、发言统计、入群欢迎 | `@zhin.js/plugin-group-suite` |
| B 站动态和开播提醒 | `@zhin.js/plugin-bilibili` |
| RSS 订阅 | `@zhin.js/plugin-rss` |
| 提醒 | `@zhin.js/plugin-reminder` |
| 点歌 | `@zhin.js/plugin-music` |
| 敏感词审核 | `@zhin.js/plugin-content-moderation` |
| 每日新闻 | `@zhin.js/plugin-60s` |
| 记账 | `@zhin.js/plugin-ledger` |

名称相近不代表功能完全一样，安装前看 Console「插件市场」里的说明或插件的 README。目前没有找到搜图插件的对应品，需要自己写。

## 平台连接

用 OneBot 实现（如 NapCat）的，把它的 WebSocket 地址填进 [OneBot v11](../adapters/onebot11.md) 或 [NapCat](../adapters/napcat.md) 适配器即可。切换时先停掉 Koishi，避免两个机器人同时回复。

## 下一步

- [命令](../authoring/commands.md)：参数、选项、权限和追问。
- [约定目录](../authoring/conventions.md)：每种文件放在哪里。
- [没有服务器怎么办](../operations/without-server.md)：选一个地方长期运行。
