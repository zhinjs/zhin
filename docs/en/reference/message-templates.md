# Message Template Placeholders

Text a plugin sends (`message.$reply('…')`, `outboundMessageToken.send(...)`, a command's return value, a `{ type: 'text' }` segment) goes through one template pass on the way out: each `${expr}` is filled or evaluated against the conversation, account, and read-only context for that send. Plugins use it by default, except those that declare `messageTemplates: false` (see [Evaluation and safety rules](#rules)); it also covers plugin-configured text (such as `group-suite`'s welcome message and taught answers) as well as [persistent scheduled tasks in `template` mode](../ai/agent.md#schedule-execution-modes), once handed to the outbound chain.

```text
Welcome ${sender.name || 'friend'}! Send ${bot.menu} to see what I can do, ${command.checkin} to check in
```

Accounts of the same instance may have different command prefixes and menu keywords; the same template renders for the **account that sends the message**: an account with prefix `#` gets `#menu` / `#checkin`, one with `/` gets `/menu` / `/checkin`, one without a prefix gets `menu` / `checkin`.

## Quick examples {#examples}

### Runtime status card

Combine the lazy runtime contexts with safe expressions to build a live status card without writing plugin code (ideal for scheduled reports or in-chat configured replies):

```text
📊 Instance status (${time.datetime} ${time.weekday})
• Runtime: Node ${runtime.node} · gen ${bot.generation} · ${bot.pluginCount} plugins loaded
• CPU: ${cpu.model} (${cpu.cores} cores)
• Process memory: RSS ${process.rssMB} MB · Heap ${process.heapUsedMB}/${process.heapTotalMB} MB (${process.heapPercent}%)
• Host memory: ${memory.usedGB}/${memory.totalGB} GB (~${Math.round(memory.usagePercent)}%)
• Uptime: ${process.uptimeText}
```

### Common expressions

```text
${sender.name ? sender.name.toUpperCase() : 'GUEST'}, today is ${time.date} ${time.weekday}
Dice roll: ${Math.floor(Math.random() * 6) + 1}
Roles: ${sender.roles.join(' / ')}
```

> Note: `sender.roles` is optional (only present when the inbound context supplies a `roles` array). If `sender` or `sender.roles` is omitted, a ternary such as `sender.roles.length > 0 ? ... : 'member'` will **not** fall back—the placeholder stays in the text as written; the fallback runs only when `sender.roles` is an empty array `[]`.

## Evaluation and safety rules {#rules}

- **Bounded whitelist expression evaluation**: a placeholder first takes a fast path for simple property paths (`a.b.c`, `a[0].b`); otherwise it is evaluated by a zero-dependency, bounded, whitelist-only evaluator (`renderTemplatePaths` + `evaluateSafeExpression`):
  - **Literals & operators**: numbers, strings, booleans, `null`; arithmetic, comparison, logical, nullish-coalescing, and ternary operators (`+` `-` `*` `/` `%` `===` `!==` `==` `!=` `<` `<=` `>` `>=` `&&` `||` `??` `!` `? :`), plus parenthesized grouping.
  - **Property access & pure methods**: safe own-property and index access (including `.length` on strings and arrays), plus explicitly whitelisted pure global subsets and read-only methods (whitelisted `Math` subset: `random`, `floor`, `ceil`, `round`, `trunc`, `abs`, `min`, `max`, `pow`, `sqrt`, `sign`, `PI`, `E`; `Date.now()`; whitelisted `Number` subset: `isFinite`, `isNaN`, `isInteger`, `parseInt`, `parseFloat`; `JSON.stringify`; read-only string / array / number methods such as `toUpperCase`, `toLowerCase`, `trim`, `slice`, `includes`, `replace`, `split`, `join`, `toFixed`, etc.).

::: warning Security boundary & resource limits
The evaluator never uses `eval`, `new Function`, or `vm`. Prototype-chain and accessor keys (`__proto__`, `constructor`, `prototype`, etc.) are blocked; getters and non-enumerable properties are never read; arbitrary context or global function calls (`fn()`, `require("fs")`, `globalThis`, `process.env`) are rejected. Each expression is bounded by hard limits (**512 chars** max, nesting depth **24** max, **200 evaluation steps** max).

Unsupported syntax, unknown/missing paths, or results that evaluate to `null` / `undefined` / `NaN` / `Infinity` **stay in the text as written** without throwing or executing arbitrary code.
:::

- **One pass**: substituted values are never scanned again. User-controlled values (nicknames, message text, regex captures) are data: a new member whose nickname is `${bot.menu}` is welcomed with a literal `${bot.menu}`.
- **Only authored text is expanded**: text written in plugin code or operator configuration is the template. Data passed in `incoming` (`sender`, `message`) is only ever a filled-in value, and `${…}` inside content marked as coming from an untrusted source (`untrustedContent(...)`: Agent model output, regex captures in taught answers, nicknames and group names in the Agent join welcome) is left alone.
- **Turn it off for plugins that need no placeholders**: with `messageTemplates: false` in `definePlugin()`, all text this plugin sends (command return values, `$reply`, proactive sends, its components) goes out as written, with no per-value marking. Recommended for any plugin whose replies carry user input or text from external services; every official plugin except `group-suite` has it off:

  ```ts
  export default definePlugin({
    name: 'my-plugin',
    messageTemplates: false,
  });
  ```

- **Framework notices are sent as written**: command errors, `UserFacingError` text, menu notices, the Agent's placeholder and failure replies, and scheduled task output outside `template` mode are never expanded. Schedule templates and join welcomes written by the operator always are, whatever the project's root plugin declares in `messageTemplates`.
- **Text written by outbound middleware is not expanded**: middleware receives the already expanded message, and text it puts in goes out as written; only components it adds are rendered.
- **Quote user content in its own part** (plugins that keep templates on): a plugin that copies stored user content (taught pairs, keywords, nicknames, user input quoted in an error) into its own reply must send each copied value as a separate `untrustedContent(...)` part; otherwise the whole text is a template, and after teaching `hi|hi ${sender.name}` the confirmation reads "hi Admin". Only the plugin's own wording stays in the template text:

  ```ts
  import { untrustedContent } from '@zhin.js/core/runtime';

  const trust = { source: 'my-plugin.echo' };
  return ['Saved: “', untrustedContent(answer, trust), '”. Send ${bot.menu} to see more'];
  ```

- **Computed on demand**: text without `${` costs nothing; the prefix and menu are resolved once at the first placeholder; `${command.*}` lists commands only for a text that names `command`; `time`, `process`, `cpu`, `memory`, `os`, and `runtime` are collected together only when a template references any of those runtime environment groups (zero overhead on normal messages).

## Fields {#fields}

Fields are grouped by top-level read-only context.

### Conversation, account, and commands {#context-fields}

| Placeholder | Meaning |
| --- | --- |
| `${bot.adapter}` | Adapter name of the sending account (e.g. `qq`, `sandbox`) |
| `${bot.endpoint}` | Endpoint ID of the sending account (`conversation.endpoint.id`) |
| `${bot.endpointId}` | Account instance name as the platform reports it (an ICQQ uin, a sandbox bot name); only when replying to an incoming message that carries it |
| `${bot.prefix}` | Command prefix of the sending account; empty when it has none |
| `${bot.menu}` | Menu entry of the sending account: prefix + menu keyword (root `menuKeyword`, default `菜单` / `menu`), in the language of this send (`$reply` uses the incoming message's language, as `message.commandMenu` does; otherwise the project language). With `menuKeyword: false`, `${bot.menu}` is **left as written** and one warning is logged (`reason=menu_disabled`) |
| `${bot.generation}` | Active runtime generation number |
| `${bot.pluginCount}` | Number of loaded plugins in the current generation |
| `${conversation.kind}` / `${conversation.id}` | Conversation kind (`private` / `group` / `channel`) and ID |
| `${sender.id}` / `${sender.name}` / `${sender.roles}` | The person this send answers (see "[Subject: `sender`](#sender)" below); absent for scheduled and cross-conversation sends |
| `${message.content}` | Plain text of the incoming message (empty for an event-triggered send) |
| `${message.segments[0].type}` … | Structured segments of the incoming message |
| `${message.id}` / `${message.timestamp}` / `${message.mentioned}` | Incoming message ID, arrival time (ms), whether the bot was `@`-mentioned |
| `${command.<path>}` | How **the sending plugin's own** command is typed on that account (prefix and `commandNamespace` included) |

`bot.endpoint` and `bot.endpointId` mean different things, so they stay two fields: the first is Zhin's ID for the account and is always there; the second is the platform's own account name, present only when an incoming message carries it.

### Time and runtime environment (computed lazily) {#runtime-fields}

The 6 read-only contexts below are collected together whenever a template references any of these runtime environment groups, adding zero overhead to normal messages.

::: tip Host privacy boundary
For security, runtime contexts **never** expose sensitive host details such as `process.env`, `hostname`, network IPs, `cwd`, or `userInfo`.
:::

| Group | Fields | Meaning |
| --- | --- | --- |
| `time.*` | `date` / `time` / `datetime` | Local date (`YYYY-MM-DD`), time (`HH:mm:ss`), and combined date-time |
| | `year` / `month` / `day` / `hour` / `minute` / `second` | Year, month (`1`–`12`), day, hour, minute, second (numbers) |
| | `weekday` / `weekdayNum` | Weekday label (`星期日`–`星期六`) and numeric day of week (`0`–`6`, Sunday = `0`) |
| | `timezone` / `timestamp` / `iso` | Current IANA timezone (e.g. `Asia/Shanghai`), Unix timestamp (ms), ISO 8601 string |
| `process.*` | `pid` / `uptime` / `uptimeText` | Process PID, uptime in seconds, and formatted duration |
| | `rss` / `rssMB` | Resident set size (bytes / MB, rounded to 1 decimal place) |
| | `heapUsed` / `heapUsedMB` / `heapTotal` / `heapTotalMB` / `heapPercent` | V8 heap used and total (bytes / MB) and heap usage percentage |
| | `external` / `arrayBuffers` | V8 external memory and ArrayBuffer memory (bytes); excludes `process.env` |
| `cpu.*` | `model` / `cores` / `speed` | CPU model name, logical core count, and clock speed (MHz) |
| `memory.*` | `total` / `free` / `used` | Host total, free, and used memory (bytes) |
| | `totalGB` / `usedGB` / `freeGB` / `usagePercent` | Host total, used, and free memory (GB) and usage percentage (rounded to 1 decimal place) |
| `os.*` | `platform` / `type` / `release` / `version` / `arch` | OS platform, type, kernel release, version string, and CPU architecture |
| | `uptime` / `uptimeText` | System uptime in seconds and formatted duration |
| | `load1` / `load5` / `load15` | 1-, 5-, and 15-minute load averages (rounded to 2 decimal places) |
| `runtime.*` | `node` / `v8` / `npm` / `pnpm` | Node.js and V8 versions; `npm` and `pnpm` when detectable in the environment |

### Subject: `sender` {#sender}

`sender` is "the person this send answers":

- when replying to a message, its author;
- for a send triggered by an event without an incoming message (someone joined), the subject of the event, which the sending plugin passes to the outbound chain as `incoming.sender`. `group-suite`'s welcome passes the new member this way, so welcome text uses `${sender.name}` / `${sender.id}`.

```ts
await this.use(outboundMessageToken).send({
  requester: this.owner.id,
  conversation: notice.conversation,
  content: 'Welcome ${sender.name}! Send ${bot.menu} to see what I can do',
  incoming: { sender: { id: member.id, name: member.name || member.id }, content: '', timestamp: notice.timestamp },
});
```

### Writing `${command.*}` {#commands}

- Keys are the command's static path segments: `commands/checkin` → `${command.checkin}`, `commands/group/kick` → `${command.group.kick}`; parameter directories (`[name]` …) are not segments.
- Write `-` as `_`: `commands/stats-rank` → `${command.stats_rank}` (plugin-local names never contain `_`, so this cannot collide). A segment that starts with a digit cannot be written as a path and is not offered.
- Only the sending plugin's own commands are listed (at most 256); other plugins' commands, commands of a plugin switched off in that conversation and unknown paths stay as written.
- A command that has subcommands is reachable only through them; non-leaf paths such as `${command}` or `${command.group}` stay as written.

## Old placeholders {#legacy}

The old `{name}`, `{id}`, `{sender}`, `{sender.id}`, `{time}`, `{date}` and single-name forms such as `${menu}` / `${prefix}` are no longer expanded and are not migrated: they are sent as written. `group-suite` checks its welcome message and stored teach answers on first use (a member joining, the first group message, a matching or newly taught answer) and logs one warning per account and text with the new path for each (for example `{name} → ${sender.name}`, `${menu} → ${bot.menu}`).

The Agent session welcome (Console session operations, ADR 0037) keeps its own `{members}` / `{nickname}` / `{group}` / `{rules_url}` variables: one welcome can greet several members, which `${sender.*}` (one person) cannot express, and saved templates and the Console preview rely on them. The nicknames, group name and rules link filled in are sent as data (untrusted parts); the rest of the operator's text is still an outbound template and may use `${bot.menu}`.

## Environment references in configuration files {#env-refs}

Configuration strings are environment-expanded when they load: a single-identifier `${NAME}` is replaced by the environment variable (empty when unset). Outbound placeholders use dotted paths or expression operators, so they are never taken as environment references: write them the same way in configuration files, values saved by the in-chat `feature set`, database content and plugin code.

## See also

- [Four execution modes for persistent scheduled tasks](../ai/agent.md#schedule-execution-modes): use message templates directly in zero-LLM `template` mode.
- [Features and Layered Configuration · In-chat self-service](../console/features.md#self-service): configure placeholder-enabled copy in chat with `feature set`.
- [group-suite welcome and taught answers](https://github.com/zhinjs/zhin/blob/main/plugins/utils/group-suite/README.md)
- [Group welcome](../solutions/group-welcome.md)
