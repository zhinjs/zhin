---
title: "@zhin.js/adapter-sandbox"
package: "@zhin.js/adapter-sandbox"
tier: Stable
---

::: info Documentation Sync
This page translates [`plugins/adapters/sandbox/README.md`](https://github.com/zhinjs/zhin/tree/main/plugins/adapters/sandbox/README.md). Keep this English page aligned with the README; `pnpm sync:adapter-docs` updates the Chinese pages.
:::

<!-- sync-adapter-docs:sha256=a6fa99a21ab163aa -->

# @zhin.js/adapter-sandbox

Zhin.js Sandbox adapter — a WebSocket-based local testing adapter. The browser-side chat UI opens a Sandbox window for debugging in the **[Remote Console](https://console.zhin.dev)** (Host exposes only the Console API).

## Features

- **Node Host**: WebSocket `/sandbox`
- Browser-side React chat UI
- Supports multiple simultaneous client connections
- No third-party platform account required — works out of the box
- Ideal for local development and plugin debugging

## Installation

```bash
pnpm add @zhin.js/adapter-sandbox
```

## Prerequisites

Sandbox needs no external account. Start the project with `zhin start` (the management gateway serves HTTP and forwards the instance's routes) and ensure the browser can reach the Host address printed at startup.

## Dependencies

### Plugin Runtime (`zhin start`)

- `@zhin.js/adapter` — convention-based `adapters/sandbox/index.ts`
- `@zhin.js/http` — `httpHostToken` provided by Root (WebSocket `/sandbox` + Console HTTP)
- `@zhin.js/core` — `endpoint[endpointSpec].events.emit(...)` inbound, `outboundMessageToken` outbound
- `@zhin.js/console` (`page` Feature) + `pages/index/index.tsx` — ADR 0046 convention page (`definePage`; route `/sandbox`)

The instance `zhin start` launches loads `@zhin.js/http`, `ConsoleRuntime`, and `ClientBuildModuleRuntime` (the management gateway listens for HTTP and forwards). Open `http://<host>:<port>/console` to browse pages. The Sandbox page (route `/sandbox`, sharing the same path as WebSocket `/sandbox`: GET opens the page, Upgrade goes to WS) has a built-in chat shell.

The old `client/` (`register(api)` / `pageManager.addEntry`) is kept only as a reference for the legacy Host stack and is **not** the Plugin Runtime production entry point.

### Legacy Host Stack (removed)

The original legacy plugin packages `@zhin.js/host-router` (HTTP service) and `@zhin.js/host-api` (Host-side Console API, `addEntry` to register Sandbox extensions) have been removed. `zhin dev` now auto-assembles the Console/HTTP Host via `@zhin.js/cli` (`@zhin.js/http` + `@zhin.js/pagemanager`), so no Host plugins need to be installed.

- `@zhin.js/client` — Remote Console client SDK (UI lives in the zhin-console repo)

The outbound wire only does JSON wrapping; the old `segment-mapper` (canonical segments) normalization has been lifted to the gateway/core render chain.

## Configuration

**Recommended (consistent with [minimal-bot](/getting-started/))**: `sandbox.endpoints: []` creates the stable default endpoint `sandbox-bot` when the plugin starts.

```yaml
configVersion: 2
# zhin.config.yml (Plugin Runtime)
plugins:
  sandbox: "@zhin.js/adapter-sandbox"
sandbox:
  endpoints: []
```

Optional: if you want a **fixed-name** offline placeholder bot to appear in the bot list on startup, configure it explicitly:

```yaml
configVersion: 2
plugins:
  sandbox: "@zhin.js/adapter-sandbox"
sandbox:
  endpoints:
    - id: sandbox-bot
      owner: sandbox-user
```


## Managing accounts in the Console

Like other adapters, Sandbox accounts can be added, stopped, started and removed on the account Access tab in the Console (fields: `owner`, `nickname`, `commandPrefix`). A new account is saved stopped; start it explicitly. Viewing needs `sandbox:read`; adding, removing, starting and stopping need `sandbox:write`.

## Usage

1. Start the Zhin instance: `pnpm dev` (the terminal will print the Host address, typically `http://127.0.0.1:8068`)
2. Open the **[Remote Console](https://console.zhin.dev)**, set the API Base to match the Host address, and sign in with a Console account (on the first connection, use `http.token` / `HTTP_TOKEN` to create the owner)
3. Send messages for testing on the Console **Try a conversation** page (`/sandbox`) after connecting

The Sandbox plugin creates one endpoint from each configured entry. With an empty endpoint list, it creates the stable `sandbox-bot` default.

Each endpoint mounts one WebSocket path on the HTTP Host provided by the Root (`httpHostToken`); the protocol is described under "Message Format (wire protocol)" below.

## Message Format (wire protocol)

The Console Sandbox page and any test client you write use this protocol. Every WebSocket text frame is one UTF-8 JSON object.

### Connecting

- **URL**: every Sandbox account (endpoint) mounts its own `ws://<host>:<port>/sandbox/<endpoint id>`; the default `/sandbox` is also mounted by the earliest-started account still running on the HTTP Host; when it is disabled, removed or renamed, `/sandbox` passes to the next running account (in start order), so `/sandbox` answers as long as any Sandbox account runs on the Host. The startup log prints `ws mounted <path>`, a takeover `ws took over /sandbox`. Each path belongs to one account, so a message is handled once (with several accounts on `/sandbox`, every account handled each message, #1250). The `ready` frame's `endpoints` lists every account on the Host (`id`, `path`, `default`); with more than one, the Console conversation page shows an account picker at the bottom left and connects to the chosen account's path (remembered per Host in this browser; a dropped connection never forgets it: after repeated failures the page asks `/sandbox` for `endpoints` and falls back to `/sandbox` only once the account is confirmed gone). One account shares its paths during a hot-reload hand-over; same-named accounts of different plugin instances are different accounts, fall back to `-2`, `-3`… and never share `/sandbox`.
- **Auth**: when the Host requires credentials (`http.token` is set or setup is done), the handshake must carry a Console credential, `Authorization: Bearer <session or API token>` or `?token=`, for an account holding `endpoint.operate` (owners, admins, operators); otherwise it gets `401`. The bootstrap token cannot connect.
- **Concurrent connections**: pages sharing an endpoint keep separate `connectionId`s and the configured `owner`. The connection ID does not change the Bot or Agent session identity. Closing a page removes only that connection, without cancelling or restarting a task. Endpoint stop closes all connections with `1001`; generation retirement still closes them through the Host with `1012`.
- **Conversation delivery**: each connection subscribes to one `type` + `id`, initially `private` + `owner`. Sending a normal input also selects its conversation. Replies reach matching connections only. No matching connection means `not_sent`; all send attempts failing leaves delivery `unknown`. There is no automatic retry.

### Client → server: subscribe to a conversation

Send this only after the current connection advertises `ready.protocol: "scoped-conversations-v1"`:

```json
{"op":"subscribe","conversation":{"type":"group","id":"test-group"}}
```

The type is `private`, `group`, or `channel`. This replaces the connection's subscription; the server acknowledges with `type: "subscribed"` and the same `conversation`. Control frames never enter commands, the Agent, or platform message hooks.

Optional `"retain": true` (the Sandbox page always sends it): when the connection later switches conversations, the conversations it **explicitly subscribed to** before (up to 32) keep being delivered to it; each frame's `conversation` says which one it belongs to. A reply still running when the person switches away is then filed under its conversation instead of failing with no live connection. Rules:

- Only conversations the client subscribed to with `subscribe` are retained. The connection's initial `private` + `owner` conversation (shared by every page of the account) is not retained unless this connection subscribed to it, and neither is a conversation reached only by sending into it. Two pages sharing one Sandbox account therefore never receive replies of a conversation the other opened and they never subscribed to.
- Retention holds while every subscription carries `retain: true`: a later subscription without it turns retention off and clears the retained set; the connection then receives its current conversation only.
- The retained set lives with the connection, in server memory: after a reconnect (or a page reload) the new connection starts empty and only its current subscription is restored. Background replies sent while disconnected are not replayed; recover them from history or the pending-prompt / task-result panels.

The page files a background frame under its conversation and counts it as unread without switching to it; a conversation missing from the list is added (with its unread count), still without switching. Background errors, speaker roles and pending-prompt refreshes never touch the current view. Legacy clients without `retain` still receive their current conversation only.


Subscribed pages receive user-input echoes marked `direction: "inbound"`, with the configured `senderId` and the original `messageId`. These update the view without submitting another input. Legacy clients still send their existing message format and receive replies but do not receive input echoes. New pages connected to an older Host keep the original send path and do not send unsupported control frames. Reconnection restores the subscription without resubmitting messages.

### Client → server: send a message

```json
{
  "type": "group",
  "id": "test-group",
  "content": [{ "type": "text", "data": { "text": "/hello" } }],
  "messageId": "client-msg-001",
  "timestamp": 1700000000000
}
```

| Field | Type | Description |
| --- | --- | --- |
| `type` | `private` \| `group` \| `channel` \| `direct` \| `guild` | Conversation kind, default `private`. `direct` is treated as `private`, `guild` as `channel` |
| `id` | string | Conversation id; defaults to the endpoint `owner` (default `sandbox-user`) |
| `content` | string or segment array | Segments are `{ "type": string, "data": object }`; a string equals one `text` segment |
| `text` | string | Optional. Plain text when `content` is missing; also used as the message text when `content` has no text segment |
| `messageId` | string | Optional client-generated id matching `^[A-Za-z0-9._:-]{1,160}$` (ignored otherwise). It becomes the id of this inbound message, so a quoted reply can find it |
| `timestamp` | number | Optional. Milliseconds; defaults to the time the server received it |
| `agentRun` | object | Optional **Conversations** run config, see below |

- A frame that is not JSON is handled as one plain-text message.
- The sender is always the endpoint `owner`.
- **Button callbacks**: an `{ "type": "action", "data": { "id": "...", "payload": "..." } }` segment in `content` reaches commands or the Agent as an interaction; if only `id` or `payload` is set, the other takes the same value. When the message has no text, `payload` becomes the message text.

`agentRun` fields:

| Field | Values | Default |
| --- | --- | --- |
| `workingDirectory` | string, up to 4096 characters | `""` |
| `safetyMode` | `read-only` \| `workspace-write` \| `danger-full-access` | `workspace-write` |
| `approvalMode` | `ask` \| `auto` \| `bypass` | `ask` |
| `networkAccess` | boolean | `false`; always `true` when `safetyMode` is `danger-full-access` |

Unrecognised values fall back to the defaults.

### Server → client

**Ready**: sent once after every successful connection.

```json
{
  "type": "ready",
  "protocol": "scoped-conversations-v1",
  "connectionId": "connection-uuid",
  "id": "sandbox-user",
  "endpoint": "sandbox-bot",
  "workingDirectory": "/path/to/bot",
  "canExecute": true,
  "shellIsolation": { "available": false, "provider": "docker", "message": "Docker daemon is unavailable" },
  "content": [{ "type": "text", "data": { "text": "已连接 Sandbox「sandbox-bot」…" } }],
  "timestamp": 1700000000000
}
```

`canExecute` tells whether the connection can run commands and Agent tasks (every authenticated connection can); `shellIsolation` is the Docker isolation probe result, for display only. Ready and subscription acknowledgements do not confirm task completion or approval.

**Replies**:

```json
{
  "type": "group",
  "id": "test-group",
  "bot": "sandbox-bot",
  "endpoint": "sandbox-bot",
  "content": [{ "type": "text", "data": { "text": "Hello!" } }],
  "timestamp": 1700000000001
}
```

- `conversation: { type, id }` identifies the canonical conversation from the framework's send request. New clients use it even if a legacy envelope supplies conflicting `type` / `id` fields. `bot` and `endpoint` are the configured endpoint ID; the original address fields remain readable by older clients.
- `messageId` is shared by the live frame and canonical delivery receipt; valid explicit IDs from legacy envelopes remain unchanged.
- `content` is a segment array. Text, `html` (JSX cards, see `html: direct` above), buttons and other segments pass through unchanged.
- `image` / `audio` / `video` / `file` segments read only `data.media` (MediaRef): `url` passes through; `base64` is inlined with a `base64://` prefix; `path` is read by the server and inlined as `base64`; other kinds and media segments without `data.media` are dropped and logged as `sandbox_outbound_media_dropped`.
- When a plugin sends a complete message object, its other fields are kept as they are.

Clients merge optimistic messages and input echoes by conversation, direction, and `messageId`. Approval decisions remain on the existing server interaction path; submitting a button does not mean approval succeeded. This change does not add offline result storage, cross-browser history restoration, or multiple operator accounts.

## Shared conversations and bind codes

A Sandbox account's conversations are shared by every Console user who can open the Sandbox: each page that opens a conversation gets its messages echoed, and its records (`/api/conversations/history`) are replayed to them. So a bind message (`bind <code>`, `/bind <code>`, `绑定 <码>`: the keyword followed only by an argument shaped like a bind code — 8 symbols of the bind-code alphabet with at least one digit (every bind code is generated with one), possibly split in two by whitespace or `-`) becomes `bind ***` as soon as the endpoint receives it (keyword and command prefix kept); the broadcast, the sender's own bubble, the logs, the native `platform.receive` event and the conversation records and their replay never carry the code.

- **The shape alone decides, not whether the code is still valid**: in the Sandbox every argument shaped like a bind code is rewritten. A project's own `绑定` / `bind` command whose argument happens to look like one (an 8-digit QQ number made of 2–9 only, `绑定 23456789`) only receives `绑定 ***` in the Sandbox; arguments such as `bind username`, `绑定 ABCDEFGH`, `BIND ME PLEASE` (no digit) or `绑定 12345678` (it has a 1) arrive as typed.
- **The reply to the rewritten message**: the Sandbox never accepts bind codes. With an empty command prefix (the default), or when sent with the command prefix, `bind ***` gets the "binding is not accepted on this adapter" reply from the `bind` command; with a command prefix configured but omitted, it is not a command and is handled as an ordinary message (it reaches the Agent and so on), without that reply.
- Everything else stays visible to every Console user. Planned: conversations isolated per Console user (see [ADR 0060](https://github.com/zhinjs/zhin/blob/main/docs/adr/0060-chat-identity-single-source.md), "Bind codes in the shared Sandbox").

## Use Cases

- Local development and debugging of plugin logic
- Testing commands and AI tool invocations
- Feature verification without depending on external platforms

## AI Tools

See `skills/sandbox/SKILL.md` for skill documentation (local sandbox debugging constraints).


## Troubleshooting

| Symptom | Check |
| --- | --- |
| Console cannot connect | Host, port, and token printed at startup |
| Sandbox is blank | HTTP Host port degradation and browser authentication/CORS errors |
| History is missing after refresh | Current Endpoint/channel, history RPC, and recovery-gap logs |
| Command or Tool is absent | Publication in the current generation under Runtime Capabilities |

## License

MIT License
