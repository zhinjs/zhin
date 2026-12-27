---
title: "Convention Directories"
description: "Which folder each capability goes in, what the entry file is called, and how folder names become command or capability names"
---

# Convention directories

**Put a file in the right folder and the capability registers itself** — no registration code in `plugin.ts`. This page tells you which folder each capability goes in and how to name it.

## Three rules

1. **One folder per capability; the entry is `index.ts`** (components and pages may use `index.tsx`). For example `commands/hello/index.ts`.
2. **The folder name is the capability's name.** `commands/hello/` is the `hello` command; `tools/weather/` is the `weather` tool.
3. **Other files in the folder are not registered.** Use them for helpers, types and tests imported by `index.ts`.

```text
my-plugin/
├── plugin.ts
├── commands/
│   └── hello/
│       ├── index.ts      # ✅ the /hello command
│       └── format.ts     # plain module imported by index.ts
└── middlewares/
    └── keyword-reply/
        └── index.ts      # ✅ the keyword-reply middleware
```

Skills and Agents are the exception: they are described in Markdown / JSON, with entries `skills/<name>/SKILL.md` and `agents/<name>/agent.json`.

## Single-file style {#single-file}

If you don't want folders, write capabilities straight in `plugin.ts`. **Both places use the same function**: in a single file the name is the first argument; in a convention directory you drop the name (the folder name is used) and `export default` the call.

| Single `plugin.ts` | Convention directory |
| --- | --- |
| `command('hello', fn, { description })` | `commands/hello/index.ts`: `export default command(fn, { description })` |
| `component('status-card', render)` | `components/status-card/index.tsx`: `export default component(render)` |
| `middleware('audit', fn)` | `middlewares/audit/index.ts`: `export default middleware(fn)` |
| `handler('on-join', 'notice.receive', fn)` | `handlers/on-join/index.ts`: `export default handler('notice.receive', fn)` |
| `schedule('morning', '0 0 9 * * *', fn)` | `schedules/morning/index.ts`: `export default schedule('0 0 9 * * *', fn)` |

```ts
// plugin.ts
import { command } from 'zhin.js';

command('hello', () => 'Hello', { description: 'Say hello' });
```

- `command`, `component`, `middleware`, `handler` and `schedule` all import from `zhin.js`.
- When `plugin.ts` also does `export default definePlugin({ ... })`, top-level `command('hello', ...)` calls still register. Passing the same definition object to `addCommand` in `setup` does not register it twice; the same name with a different definition fails at startup.
- In a single file the name must be the first argument: a nameless `handler('notice.receive', fn)` or `schedule('0 0 9 * * *', fn)` only returns a definition and registers nothing (unless you export it). The first string of `command` is the command name, not a trigger pattern; put aliases in `alias`.
- Named exports work too: `export const hello = command(...)` — the export name is the name (camelCase becomes kebab-case).
- Space-separated subcommands (`commands/group/mute/`) and parameter folders (`[name]/`) need directories; for names only known at runtime use `setup({ addCommand })`.

## Quick lookup

| Folder | What it's for | Default export | Docs |
| --- | --- | --- | --- |
| `commands/` | Commands users run as `/xxx` | `command()` | [Commands](./commands.md) |
| `middlewares/` | Interceptors every message passes: keyword replies, filters | `middleware()` | [Middleware & components](./middleware-components.md) |
| `handlers/` | Platform events: joins, friend requests, login | `handler()` | [This page](#handlers-platform-events) |
| `components/` | Reusable JSX message cards | `component()` | [Middleware & components](./middleware-components.md) |
| `schedules/` | Scheduled jobs | `schedule()` | [This page](#schedules-scheduled-jobs) |
| `adapters/` | Connecting a new platform | `defineAdapter()` | [Adapter authoring](./adapters.md) |
| `pages/` | Custom pages in Console | page component | [Console pages](./console-pages.md) |
| `tools/` | Functions the AI can call | `defineAgentTool()` | [Agent tools](./agent-tools.md) |
| `prompt-sections/` | Background knowledge for the AI | `defineAgentPromptSection()` | [Agent tools](./agent-tools.md) |
| `skills/` | Playbooks the AI loads on demand | `SKILL.md` | [Agent tools](./agent-tools.md) |
| `agents/` | Sub-agent definitions | `agent.json` + Markdown | [Agent tools](./agent-tools.md) |
| `hooks/` | Reserved for Agent turn hooks; **not loaded yet** | `defineHook()` | — |
| `mcps/` | MCP server declarations | `defineMcp()` | [AI overview](../ai/index.md) |

`commands/`, `middlewares/`, `handlers/`, `components/`, `schedules/` and `adapters/` work out of the box for your bot. The AI folders (`tools/`, `prompt-sections/`…) need AI enabled first (`npx zhin setup --ai` declares them). A child plugin must declare the folders it uses in its own `package.json` — see [How it works](#how-it-works).

Missing folders are simply skipped; create only the ones you use.

::: tip Generate them with zhin create
No need to hand-write the folder and manifest: run `npx zhin create <command|middleware|handler|tool|component> <name>` in the plugin directory (e.g. `npx zhin create command gh/issue`). It writes the `index.ts` / `index.tsx` template and declares the feature package it needs in `package.json`. See [CLI reference · create](../cli/index.md#create).
:::

## Writing each folder

### commands/: commands

```ts
// commands/lottery-today/index.ts  →  /lottery-today
import { command } from 'zhin.js/command';

export default command({
  description: "Show today's pick",
  async execute() {
    return "Today's pick is…"; // the return value is the reply
  },
});
```

Nested folders are subcommands: `commands/admin/ban/index.ts` is `/admin ban`. Params can be folders too: `[name]` required, `[[name]]` optional, `[...name]` captures the rest. Full params, options and permissions: [Commands](./commands.md).

A command has at most one param folder, and it must be the last folder before `index.ts`. `commands/term/[word]/[...definition]/index.ts` throws `CommandPathSyntaxError`; write `commands/term/[word]/index.ts` instead and declare the remaining params after the folder param in `command({ params })`:

```ts
// commands/term/[word]/index.ts  →  /term <word> <...definition>
import { command } from 'zhin.js/command';

export default command({
  params: {
    word: { type: 'string' },                    // folder param, must come first
    definition: { type: 'text', rest: true },    // the rest of the input
  },
  execute: ({ params }) => ({ word: params.word, definition: params.definition }),
});
```

### middlewares/: middleware

```ts
// middlewares/keyword-reply/index.ts
import { middleware } from 'zhin.js/middleware';
import type { Message } from 'zhin.js';

export default middleware<Message>({
  async handle({ input }, next) {
    if (input.content === 'morning') return 'Good morning!'; // match: reply directly
    return next();                                           // no match: pass to later middleware and commands
  },
});
```

Middleware forms an ordered chain; you must call `next()` to continue. See [Middleware & components](./middleware-components.md).

### handlers/: platform events

Middleware handles *messages*; handlers handle *events*: joins, leaves, friend requests, login QR codes. Handlers aren't part of the message chain and have no `next()`.

```ts
// handlers/request-receive/index.ts
import { handler } from 'zhin.js/handler';

export default handler({
  event: 'request.receive', // dotted event names must be explicit
  async handle(event) {
    const request = event.payload;
    const ok = await this.interaction?.ask({ type: 'confirm', title: 'Approve this request?' });
    if (ok) await request.$approve();
  },
});
```

Events you can listen to:

| Event | Fires when |
| --- | --- |
| `message.receive` | A message arrives (before middleware and commands) |
| `notice.receive` | Notices: member changes, recalls, pokes… |
| `request.receive` | Requests needing approval: friend requests, join requests |
| `system.receive` | System events: login, online, offline |

`event` accepts only the names in this table (platform-native events aside, see the details below). Which notice it is comes from `event.payload.name`; `handler('notice.group.member_increase', …)` never fires. To react to a member joining:

```ts
// handlers/on-join/index.ts
import { handler } from 'zhin.js/handler';

export default handler('notice.receive', async ({ payload: notice }) => {
  if (notice.name !== 'notice.group.member_increase') return;
  console.log(`${notice.target?.id} joined ${notice.conversation?.id}`);
});
```

Common values of `name`: `notice.group.member_increase` (join), `notice.group.member_decrease` (leave), `notice.group.recall` (recall), `notice.group.poke` (poke), `notice.group.ban` (mute). `target` is the member who joined or left; LINE currently provides only `actor`. An event the platform does not report never fires.

::: details More handler details
- Without `event`, the folder name is the event name. `handlers/<name>/` is one level deep, so dotted events such as `message.receive` must declare `event` explicitly.
- `this.interaction` asks the user a question, a confirmation or a choice — the same interaction API commands have. Notice / Request provide it only with a real conversation; SystemEvent never does.
- `Message`, `Notice`, `Request` and `SystemEvent` types can be imported from `zhin.js` and match the handler payload. Plain fields are camelCase:
  - `id`, `type`, `name`, `timestamp`, `metadata`: event identity, full event name, millisecond timestamp, raw platform fields.
  - `endpoint`, `generation`: the connection and version the event belongs to; `endpointId` is the platform account id and `clientAdapter` the platform id.
  - Notice / Request `conversation?`, `actor?`, `target?` are present only when they exist; Request always has `actor`. SystemEvent has none of the three.
- `$client` and Request's `$approve()` / `$reject()` are valid only while the event is being handled. Read raw platform fields from `metadata`; for strongly typed SDK events, use a native-event handler with `adapter`.
- Adapters report events through `endpoint[endpointSpec].events`, and the runtime builds these standard objects.
- In a single file, `handler('on-join', 'notice.receive', fn)` works the same way.
:::

### components/: message cards

```tsx
// components/status-card/index.tsx
import { component } from 'zhin.js/component';

export default component<{ title: string }>({
  render: ({ title }) => <text>{title}: online</text>,
});
```

Render it from a command with `component('status-card', { title: '…' })`. Platforms that support images get the JSX rendered as an image; others fall back to text. See [Middleware & components](./middleware-components.md).

### schedules/: scheduled jobs

`schedules/<name>/index.ts` default-exports `schedule(...)`. `execute(ctx)` gets the plugin config and `use(token)` / `has(token)` for that run; in a single file write `schedule('morning', '0 0 9 * * *', fn)`.

Console **Operations → Scheduled tasks** reads these optional fields: `title` (a human title instead of the internal id), `titleI18n` (e.g. `{ en: 'Poll feeds' }`) and `kind` (default `plugin-internal` for a plugin's own polling / housekeeping; `user-task` for work a person scheduled). The Host records the start, end and success / failure of each job's most recent actual run. `register()` on `scheduleHostToken` accepts the same fields.

When a capability in a convention folder needs a strongly typed plugin config `TConfig`, alongside `command.withConfig<TConfig>()`, `middleware.withConfig<TConfig>()`, `component.withConfig<TConfig>()` and `defineAgentTool.withConfig<TConfig>()`, handlers, schedules and MCP servers also provide `handler.withConfig<TConfig>()`, `schedule.withConfig<TConfig>()` and `defineMcp.withConfig<TConfig>()`.

A job has no incoming message to reply to; send messages with proactive delivery (see [definePlugin · Send messages proactively](./define-plugin.md)). Data that must survive restarts belongs in persistent storage such as the database — never cache `ctx` or client objects. Full example: the [persistent reminder plugin](https://github.com/zhinjs/zhin/blob/main/plugins/utils/reminder/README.md).

### adapters/: connecting a new platform

```ts
// adapters/napcat/index.ts
import { defineAdapter } from 'zhin.js/adapter';
import { NapcatAdapter } from '../../src/adapter.js';
import type { NapCatEndpointConfig } from '../../src/protocol.js';

export default defineAdapter<NapCatEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  operations: ['recall'],
  createAdapter: context => new NapcatAdapter(context),
});
```

You only write an adapter for a platform Zhin doesn't support yet. See [Adapter authoring](./adapters.md) and [Endpoint lifecycle](./endpoint-lifecycle.md).

### tools/: tools for the AI

```ts
// tools/music-search/index.ts
import { defineAgentTool } from '@zhin.js/tool';

export default defineAgentTool<{ keyword: string }>({
  description: 'Search music and return a result list',
  inputSchema: {
    type: 'object',
    properties: { keyword: { type: 'string', description: 'Search keyword' } },
    required: ['keyword'],
  },
  requiresApproval: 'never',
  execute: ({ keyword }) => searchMusic(keyword),
});
```

`description` and `inputSchema` are written for the model: say clearly when to use the tool and what the parameters are. Tool names may be kebab-case or snake_case (e.g. `send_user_like`). See [Agent tools](./agent-tools.md).

### skills/ and agents/: AI capabilities described in documents

`skills/<name>/SKILL.md` is a playbook with frontmatter that the AI loads only when needed; the folder may also hold reference material and scripts:

```markdown
---
name: memory-consolidate
description: At turn end or when the master says "remember", write 1–3 retrievable facts to memory_entries
tools:
  - memory_upsert
  - memory_search
---
```

`agents/<name>/` defines a sub-agent and must contain `agent.json`, `system.md`, `boundaries.md` and `conventions.md`; optional `workflows/`, `tools/`, `skills/`, `hooks/` and `knowledge/` hold scenario flows, private tools, private Skills, private hooks (not loaded yet) and a knowledge base. The main Agent's rules live in the plugin root's `AGENTS.md`; a sub-agent's `conventions.md` may only extend them. See the [folder-based sub-agent notes of `@zhin.js/agent`](https://github.com/zhinjs/zhin/blob/main/packages/im/agent/README.md#目录化子-agentagents).

### pages/: Console pages

`pages/<name>/index.tsx` is compiled to browser code and shown in Remote Console. `pages/nav/index.tsx` and `pages/footer/index.tsx` are special names that inject the navigation bar and footer. See [Console pages](./console-pages.md).

## Naming rules

- Folder names are lowercase kebab-case: `keyword-reply`, `lottery-today`.
- Static folders under `commands/` may also use Unicode names (e.g. `commands/赞我/`); param folders (`[name]`…) are ASCII only.
- `tools/` also allows snake_case (e.g. `send_user_like`).
- Duplicate names within a plugin fail at startup with `DiscoveryConflictError`.

::: details How each folder derives a capability name
| Folder | Name derivation | Example |
| --- | --- | --- |
| `commands/` | Folder segments from `commands/` to `index.ts` joined with `/`; `[name]`, `[[name]]`, `[...name]`, `[[...name]]` mean required, optional, catch-all, optional catch-all | `commands/lottery-today/index.ts` → `lottery-today`; `commands/lottery/[[game]]/index.ts` → `lottery/$game` |
| `middlewares/` | One named folder level | `middlewares/keyword-reply/index.ts` → `keyword-reply` |
| `handlers/` | One named folder level; the folder name is the event when `event` is omitted | `handlers/message-receive/index.ts` → `message-receive` |
| `components/` | One named folder level | `components/share-music/index.ts` → `share-music` |
| `adapters/` | Same | `adapters/napcat/index.ts` → `napcat` |
| `tools/` | `<name>/index.ts`; ASCII kebab or snake | `tools/music-search/index.ts` → `music-search`; `tools/send_user_like/index.ts` → `send_user_like` |
| `hooks/` (not loaded yet) | `<name>/index.ts`; private hooks may live inside an Agent or Skill | `hooks/audit/index.ts` → `audit` |
| `prompt-sections/` | One named folder level | `prompt-sections/project-rules/index.ts` → `project-rules` |
| `skills/` | First-level folder name; only `SKILL.md` inside is recognized | `skills/memory-consolidate/SKILL.md` → `memory-consolidate` |
| `agents/` | First-level folder name; only folders with `agent.json` | `agents/planner/agent.json` → `planner` |
| `mcps/` | One named folder level | `mcps/my-server/index.ts` → `my-server` |
| `schedules/` | One named folder level | `schedules/daily-report/index.ts` → `daily-report` |
| `pages/` | One named folder level; `nav` / `footer` are layout slots | `pages/reports/index.tsx` → `reports`; `pages/nav/index.tsx` → `nav` |

Malformed brackets in command param folders throw `CommandPathSyntaxError`. A param with a default must use double brackets and be declared in `params`, or the same error is thrown. The same error is thrown when a command has more than one param folder or a static folder after a param folder (such as `commands/[name]/info/`); the message names the file and shows the corrected path. When the folder param is not the first entry in `params`, the message shows the reordered list.
:::

## How it works

Each convention folder is scanned by a **Feature** (a capability package). On startup and hot reload, the Feature walks its folder, loads entry files that match the naming rules, validates their default export and registers them:

```mermaid
flowchart LR
  A[Plugin folder] --> B[Feature<br/>scans its folder]
  B --> C{Name matches?}
  C -->|yes| D[Load and validate<br/>default export]
  C -->|no| E[Skip]
  D --> F[Register capability]
```

**Your bot (the Root plugin)** gets the official Stable Features automatically by depending on `zhin.js`, so `commands/` and friends just work. **Child plugins** declare the Features they use in their own `package.json`:

```jsonc
{
  "peerDependencies": { "@zhin.js/command": "^1.1.0" },
  "peerDependenciesMeta": { "@zhin.js/command": { "optional": true } },
  "zhin": {
    "features": [{ "package": "@zhin.js/command", "api": "^1.0.0" }]
  }
}
```

- `zhin.features` may be omitted: the Feature packages are then inferred from the convention directories present (see [definePlugin · Inferring features](./define-plugin.md#infer-features)). Write it explicitly to pin an `api` range.
- Every package in `zhin.features` (and, when it is omitted, every inferred package) must also appear in `dependencies`, `peerDependencies` or `optionalDependencies`, or startup fails with `PackageResolutionError`.
- Child plugins declare Stable Features (command / middleware / component / handler) as **optional peers** provided by the bot — don't add them to their own `dependencies`, or there will be two copies.
- `@zhin.js/tool` and `@zhin.js/skill` do not come with `zhin.js`: declare them as **non-optional peers** (or put them in `dependencies`). As optional peers nobody installs them, a bot without them cannot start, and `zhin plugin check` reports an error. The manifests written by `zhin new` and `zhin create` already do this.

::: details Full folder ↔ Feature table
A capability's full id is `owner\0feature\0localName` (`\0`-separated). `target: server` modules run in Node; `target: client` pages load in the browser from build output.

| Folder | File shape | Recursive | target | Feature package | featureId | Default export |
| --- | --- | --- | --- | --- | --- | --- |
| `commands/` | route folders + `index.ts` / `index.tsx` | yes (segments form levels) | server | `@zhin.js/command` | `zhin.command` | `command(...)` |
| `middlewares/` | `<name>/index.ts` | named folder | server | `@zhin.js/middleware` | `zhin.middleware` | `middleware(...)` |
| `handlers/` | `<name>/index.ts` | named folder | server | `@zhin.js/handler` | `zhin.handler` | `handler(...)` |
| `components/` | `<name>/index.ts` / `index.tsx` | named folder | server | `@zhin.js/component` | `zhin.component` | `component(...)` |
| `adapters/` | `<name>/index.ts` | named folder | server | `@zhin.js/adapter` | `zhin.adapter` | `defineAdapter(...)` |
| `tools/` | `<name>/index.ts` | named folder | server | `@zhin.js/tool` | `zhin.agent-tool` | `defineAgentTool(...)` |
| `hooks/` | `<name>/index.ts` | named folder | server | none (not loaded yet) | — | `defineHook(...)` (`@zhin.js/agent/hooks`) |
| `prompt-sections/<name>/` | `index.ts` | yes | server | `@zhin.js/agent` (`feature: 'prompt-section'`) | `zhin.agent-prompt-section` | `defineAgentPromptSection(...)` |
| `skills/` | subfolder + `SKILL.md` | one level | server | `@zhin.js/skill` | `zhin.skill` | Markdown text |
| `agents/` | `<name>/agent.json` + 3 core Markdown files | one level | server | `@zhin.js/agent` (`feature: 'agent'`) | `zhin.agent` | folder-based Agent definition |
| `mcps/` | `<name>/index.ts` | named folder | server | `@zhin.js/agent` (`feature: 'mcp'`) | `zhin.mcp` | `defineMcp(...)` |
| `schedules/` | `<name>/index.ts` | named folder | server | `@zhin.js/core` (`feature: 'schedule'`) | `zhin.schedule` | `schedule(...)` |
| `pages/` | `<name>/index.ts(x)`; `nav` / `footer` are layout slots | named folder | client | `@zhin.js/console` (`feature: 'page'` / `'layout'`) | `zhin.page` / `zhin.layout` | page artifacts |

Apps depending on `zhin.js` import `define*` from facade subpaths: `zhin.js/command`, `zhin.js/middleware`, `zhin.js/handler`, `zhin.js/adapter`, `zhin.js/component`, plus `definePlugin` from `zhin.js`.
:::

## Real examples in this repo

| To see | Look at |
| --- | --- |
| Commands (incl. param folder `lottery/[[game]]/index.ts`) | `plugins/utils/lottery/commands/` |
| Middleware | `plugins/utils/group-suite/middlewares/`, `plugins/games/*/middlewares/` |
| Components | `plugins/utils/music/components/share-music/index.ts` |
| Adapters | `plugins/adapters/napcat/adapters/napcat/index.ts` |
| AI tools | `plugins/utils/music/tools/`, `plugins/utils/group-suite/tools/` |
| Skills | `examples/full-bot/skills/memory-consolidate/SKILL.md` |
| Sub-agents | `examples/multi-agent-room/agents/` |
| Console pages | `examples/full-bot/pages/agent-trace/index.ts` |

## Next steps

- [Commands](./commands.md): params, options, permissions and help.
- [Middleware & components](./middleware-components.md): keyword replies, message cards and JSX.
- [Agent tools](./agent-tools.md): let the AI call your functions.
