# Run your first Bot in 10 minutes

This page takes you from zero to a running Zhin Bot, then shows how to drop parameterized commands, cross-platform JSX interactive cards, and AI tools straight into your project (the 1 → 2 jump). No platform account or model key is required.

> Not sure what Zhin.js is for yet? Spend 5 minutes on [What is Zhin.js](./introduction.md) first.

## Start in 10 lines {#start-simple}

Commands can all live in one `plugin.ts`, with no database or API key ([full example](https://github.com/zhinjs/zhin/tree/main/examples/single-file-bot)). Create a project as in [step 1](#_1-create-and-start), then put these lines into its `plugin.ts`:

```ts
import { command } from 'zhin.js';

command('hi', () => 'Hello from Zhin! 👋', { description: 'Say hello' });
command(
  'greet',
  async ({ prompt }) => {
    const name = await prompt('What should I call you?');
    return name ? `Nice to meet you, ${name}!` : 'Cancelled';
  },
  { description: 'Interactive prompt example' },
);
```

When you split into folders later, move it to `commands/hi/index.ts` as `export default command(() => ..., { description: 'Say hello' })` — the same call without the name (see [Single-file style](../authoring/conventions.md#single-file)).

Grow only when you need to:
- **More commands & platforms** → `npm create zhin-app` below (no AI dependencies · [IM Bot path](../paths/im-bot.md))
- **Add AI** → `npx zhin setup --ai` (paste one API key · [AI overview](../ai/index.md))
- **Manage groups in a browser** → [Remote Console](https://console.zhin.dev) ([Operator guide](../customer/index.md))

## Before you start

- Node.js `>=22.19.0`, for scaffolded projects and the compiled IM library alike (`@zhin.js/ai` depends on undici 8, which needs it).
- pnpm 9 or newer.

## 1. Create and start

```bash
npm create zhin-app my-bot
cd my-bot
pnpm dev
```

The terminal asks three things only: project language, project name, and the bootstrap token (random by default; press Enter to accept). You get a minimal project: the IM core, the Console Host and Sandbox (a simulated chat window in the browser, no platform account needed). The database, chat platforms and AI are configured in the Console. Creation ends with the start command and a Console link:

```text
✔ Project created: my-bot
  Start: cd my-bot && pnpm dev
  Then open the Console to finish setup:
  https://console.zhin.dev/?apiBaseUrl=http%3A%2F%2F127.0.0.1%3A8068#token=<bootstrap token>
```

The token sits after `#`, so it is never sent to console.zhin.dev's server. `-y` accepts every default without asking anything.

`pnpm dev` is `zhin start --foreground --watch source config`: it starts the **management gateway** in the foreground, and the gateway launches the **Zhin instance** (your Bot). The gateway listens on the HTTP port and handles Console sign-in and setup; the instance runs plugins and adapters and hot-reloads your code. Ctrl+C stops both. To keep the terminal free, run `npx zhin start` (background) and manage it with `npx zhin status`, `npx zhin logs -f` and `npx zhin stop`, see [zhin start](../cli/runtime.md).

::: tip Choose the database, platforms or AI at creation time
Scripts can set everything up at once with `--database`, `--adapter`, `--ai` and the other flags, see the [create-zhin-app README](https://github.com/zhinjs/zhin/tree/main/packages/toolkit/create-zhin). `--adapter` installs only the adapters you list; to keep Sandbox as well, write `--adapter sandbox,qq`.
:::

## 2. Finish setup in the Console

Once `pnpm dev` is running, open the link above (lost it? Open [console.zhin.dev](https://console.zhin.dev), set API Base to `http://127.0.0.1:8068` and use `HTTP_TOKEN` from `.env`). Trust the terminal output or `http.port` in `zhin.config.yml` for the port. The Console walks you through:

1. **Database**: keep the default SQLite (stored in `.zhin/data.sqlite`).
2. **Owner account**: choose a username and password and sign in; the bootstrap token stops working after this, and you sign in with the account from then on.
3. **Getting started**: once signed in you see three things to do: try a chat, connect an AI model, connect a chat platform. Do the first one now; the others can be skipped.

You can come back to them any time: AI with `npx zhin setup --ai` or the Console's AI page, chat platforms with `npx zhin setup --adapters` or the plugin marketplace. The credential and permissions each step needs are described in [Console setup and onboarding](../console/onboarding.md).

## 3. Send `/hello` to verify

Pick either way:

- **Option A: Console Sandbox (recommended)**
  In the Console you signed in to in the previous step, open **Conversations** in the sidebar and send `/hello`.
- **Option B: Standalone Sandbox page**
  Open `http://127.0.0.1:8068/sandbox` in your browser. This page does not use the Console sign-in: once setup created the owner, the `HTTP_TOKEN` in `.env` is refused, so it needs a Console API token — issue one under your user name → **Personal settings** (`/account`) in the Console, paste it into the box at the top right and click save; when the status reads `connected`, send `/hello`. While it is not connected the send button is disabled and the page says why.

A reply means the whole pipeline works: the Sandbox adapter received the inbound message → matched `commands/hello` → sent the reply back through the unified outbound pipeline. Connecting a real platform later just mounts that platform's adapter in config.

## 4. Know the generated project

To discover loaded commands at any time, send **`/菜单`** in the conversation (`菜单` if no command prefix is configured). It lists the root plugin's commands and child plugins; use `/hello --help` for a command's usage (see [Browse loaded commands](../authoring/commands.md#browse-loaded-commands)).

```text
my-bot/
├── package.json          # Runtime topology: entry, features
├── zhin.config.yml       # Host, mounted plugin instances (plugins), and plugin settings
├── .env                  # token, platform credentials, model keys
├── plugin.ts             # root plugin entry
├── commands/             # file paths define command routes
├── components/           # reusable message components
└── pages/                # Console pages contributed by the plugin
```

Two things are enough for now:

- **The `zhin` field in `package.json` declares the plugin's own entry and capability Features** (`entry`, `features`); **`zhin.config.yml` declares which plugins are mounted and how everything is configured** (`plugins`, port, credentials, per-plugin settings). Secrets go in `.env`.
- **`my-bot` is already a Root plugin** — files placed in convention folders (`commands/`, `components/`, `middlewares/`, `pages/`) register themselves automatically without touching `package.json` or `plugin.ts`.

Full definitions: [Core concepts at a glance](./concepts.md).

## 5. Observe hot reload — Add features directly to your Bot (1→2) {#hot-reload}

Change the reply in `commands/hello/index.ts`, save it, and send `/hello` again — the new reply appears without a restart. Messages already in flight finish on the old code; if the new code throws an error, the previous version keeps serving and the terminal prints the cause.

Because `my-bot` is already a Root plugin, you don't need to create a separate child plugin package for everyday features — just drop files into convention directories:

### ① Add a command with parameters (`commands/roll/index.ts`)

Create `commands/roll/index.ts`, save, and send `/roll 20` or `/roll --help` in Sandbox:

```ts
// commands/roll/index.ts  →  /roll [sides]
import { command } from 'zhin.js/command';

export default command({
  description: 'Roll a die with N sides',
  params: {
    sides: { type: 'integer', min: 2, max: 100, default: 6 },
  },
  execute: ({ params }) => `🎲 (1-${params.sides}) Rolled: ${1 + Math.floor(Math.random() * params.sides)}`,
});
```

### ② Add a cross-platform JSX interactive card (`commands/card/index.tsx`)

Create `commands/card/index.tsx` (note the `.tsx` extension). Platforms with native buttons render interactive buttons; plain-text platforms automatically degrade them to numbered choices and route replies back to `onClick`:

```tsx
// commands/card/index.tsx  →  /card
import { command } from 'zhin.js/command';

export default command({
  description: 'Send an interactive status check-in card',
  execute: () => (
    <card title="⚡ Daily Check-in">
      <text>How is your energy today?</text>
      <button label="🔥 Fully charged" onClick={(msg) => `${msg.sender?.name} checked in: Fully charged!`} />
      <button label="☕ Need coffee" onClick={(msg) => `${msg.sender?.name} is refueling on coffee…`} />
    </card>
  ),
});
```

### ③ Add an AI tool (`tools/weather/index.ts`, optional)

Once AI is enabled via `npx zhin setup --ai`, create `tools/weather/index.ts` so the LLM can call it automatically:

```ts
// tools/weather/index.ts
import { Schema } from 'zhin.js';
import { defineAgentTool } from '@zhin.js/tool';

export default defineAgentTool<{ city: string }>({
  description: 'Get live weather for a city',
  inputSchema: Schema.object({
    city: Schema.string().required().description('City name, e.g. Shanghai'),
  }),
  requiresApproval: 'never',
  async execute({ city }) {
    const res = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=3`);
    return res.text();
  },
});
```

## Troubleshooting

```bash
npx zhin doctor
```

Doctor checks Node, pnpm, ports, `HTTP_TOKEN`, CORS, and the project manifest. When Console cannot connect, check the API Base printed by this project instead of assuming a default port.

## Install tiers

<!--@include: ../../snippets/install-tiers.md#tiers-table-en-->

## Next steps

1. [Core concepts at a glance](./concepts.md): learn the recurring terms once.
2. [First plugin](./first-plugin.md): learn how to extract a reusable sub-plugin package with its own config schema to share across bots or publish to npm.
3. [Adapters](../adapters/index.md): connect a real platform with `npx zhin setup --adapters`.
4. [AI overview](../ai/index.md): add an LLM with `npx zhin setup --ai`.
5. [No server?](../operations/without-server.md): pick a place to keep the bot running.
