---
title: "Migrating from Koishi"
description: "Move a Koishi bot to Zhin: concept mapping, a complete ported plugin, a data import script, permission mapping and plugin replacements"
---

# Migrating from Koishi

For people who already run a Koishi bot: look things up in the mapping, port your code following one complete plugin, then import your data. Both sides of the example were actually run (Koishi 4.18.11).

Zhin cannot load Koishi plugins and has no automatic converter. Rewrite your own plugins and find replacements for community ones.

::: tip Before you start
Create a Zhin project with the [quick start](../getting-started/index.md) and get a reply in the Sandbox first. Keep the old bot running until the new one is verified.
:::

## Concept mapping {#concepts}

| Koishi | Zhin | Notes |
| --- | --- | --- |
| `koishi.yml` | `zhin.config.yml` | Secrets go in `.env`, referenced as `${NAME}` |
| `apply(ctx, config)` | `definePlugin()` in `plugin.ts` | Commands, middleware and so on go in [convention directories](../authoring/conventions.md) |
| `ctx.command('jrrp')` | `commands/jrrp/index.ts` | The directory name is the command name |
| `ctx.command('jrrp.top')` | `commands/jrrp/top/index.ts` | Users send `jrrp top` |
| `.alias()`, `.option()` | The `alias` and `options` fields | See [Commands](../authoring/commands.md) |
| `ctx.middleware()` | `middlewares/<name>/index.ts` | Also passes on with `next()` |
| `ctx.on('guild-member-added')` | `handlers/<name>/index.ts` | Listen to `notice.receive`, then check `name` |
| `ctx.model.extend()` | `define()` | See [Use the database](../authoring/define-plugin.md#database) |
| `ctx.database.upsert()` | Read, then `insert` or `update` | There is no single-step method |
| `ctx.cron('0 9 * * *')` | `schedules/<name>/index.ts` | Six fields, with seconds first: `0 0 9 * * *` |
| `h('image')`, `<image/>` | JSX messages | See [Middleware and components](../authoring/middleware-components.md) |
| `ctx.http` | Global `fetch` | Built into Node.js |
| `Schema.object()` | The plugin's config declaration | See [Read config](../authoring/define-plugin.md#read-config) |
| Filters | Enable features per adapter, account or conversation | On the Console feature page |

## Port a plugin {#example}

This "luck of the day" plugin uses commands, an alias, a subcommand, the database, middleware and a join event.

In Koishi:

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

In Zhin it is split by capability. Declare the table first:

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

The `jrrp` command, with an optional parameter:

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

The `jrrp top` subcommand:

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

Reply to 「早」:

```ts
// middlewares/morning/index.ts
import type { Message } from 'zhin.js';
import { middleware } from 'zhin.js/middleware';

export default middleware<Message>({
  handle: ({ input }, next) => (input.content === '早' ? '早上好！' : next()),
});
```

Welcome new members:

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

Run `npx zhin restart`, then send `/jrrp` in the Console's Sandbox to get today's score.

If all you need is a welcome message, no code is required: install the group suite and set the text, see [Welcome only selected groups](../solutions/group-welcome.md).

## Import data {#data}

Koishi's default SQLite file is `data/koishi.db`. Put this script in the Zhin project, adapt the columns to your table, and map each platform name to the type name of the Zhin adapter, which is the package name without `@zhin.js/adapter-`, such as `onebot11` or `qq`:

```js
// scripts/import-koishi.mjs
import { DatabaseSync } from 'node:sqlite';

const source = process.argv[2];
if (!source) throw new Error('用法：node scripts/import-koishi.mjs <koishi.db 的路径>');

// Koishi platform name → Zhin adapter type name (the package name without @zhin.js/adapter-)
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

Start Zhin once so that the table exists, then stop, back up and import:

```bash
npx zhin stop
cp .zhin/data.sqlite .zhin/data.sqlite.bak
node scripts/import-koishi.mjs /path/to/koishi.db
npx zhin start
```

- **User IDs must match.** Koishi's `session.uid` is `platform:account`; the example uses `adapter type:account` in Zhin, so only the first half changes.
- **If your table stores numeric user IDs**, those are Koishi's internal user numbers. Look up the platform account in Koishi's `binding` table (`aid`, `platform`, `pid`) first.
- **Changing how QQ connects breaks the mapping.** The official bot API gives openids, which are not the QQ numbers OneBot uses.
- **Table names:** the example lives in the project's own `plugin.ts`, so the name is unchanged. A table of a separate plugin is prefixed with the plugin instance name, e.g. `score` of `my-game` is stored as `my_game__score`; check the actual name on the Console database page before importing.

## Permissions {#permissions}

Koishi uses numeric levels, Zhin three [chat roles](../concepts/chat-roles.md); nothing is imported automatically. A reasonable way to grant them again:

| Koishi level | Zhin | In the command |
| --- | --- | --- |
| 1 (all users) | No role needed | No `permit` |
| 2 (advanced users) | `trusted` | `permit: ['trusted']` |
| 3 (administrators) | `admin` | `permit: ['admin']` |
| 4 (senior administrators) | `owner` | `permit: ['owner']` |

Grant them in the **Roles** tab in the Console: on the global or adapter page to cover every group, or on a conversation page for that group only. Platform group owners and admins do not get these roles automatically; to allow them by platform standing, write `permit: ['platform:admin']`.

Koishi's assignee keeps several bots in one group from all replying. Zhin has no setting of that name; turn features off per account or group on the Console feature page.

## Plugin replacements {#plugins}

| Purpose | Zhin plugin |
| --- | --- |
| Repeating messages | `@zhin.js/plugin-repeater` |
| Check-in, group Q&A, message stats, welcome | `@zhin.js/plugin-group-suite` |
| Bilibili posts and live alerts | `@zhin.js/plugin-bilibili` |
| RSS | `@zhin.js/plugin-rss` |
| Reminders | `@zhin.js/plugin-reminder` |
| Music search | `@zhin.js/plugin-music` |
| Content moderation | `@zhin.js/plugin-content-moderation` |
| Daily news | `@zhin.js/plugin-60s` |
| Bookkeeping | `@zhin.js/plugin-ledger` |

A similar name does not mean identical features; read the description in the Console plugin market or the plugin's README before installing. We found no counterpart for image search plugins, so you would have to write one.

## Platform connection

If you use a OneBot implementation such as NapCat, put its WebSocket address in the [OneBot v11](../adapters/onebot11.md) or [NapCat](../adapters/napcat.md) adapter. Stop Koishi when you switch, so that two bots don't both reply.

## Next steps

- [Commands](../authoring/commands.md): parameters, options, permissions and follow-up questions.
- [Convention directories](../authoring/conventions.md): where each file goes.
- [No server?](../operations/without-server.md): pick a place to keep it running.
