---
title: Chat Roles
description: How zhin decides who may do what in chat — zhin roles owner / admin / trusted at four levels, with the sender's platform standing and the Bot's own standing as separate dimensions (ADR 0056)
---

# Chat roles

Permissions in chat consist of three **independent** dimensions ([ADR 0056](../../adr/0056-chat-roles.md)):

| Dimension | Source | Governs | Permit spelling |
| --- | --- | --- | --- |
| The sender's zhin role | grants in the `chat_roles` table (Console / chat `role grant`) | zhin functions: feature switches and settings, role management, configuration from chat, Agent trust tiers | `owner` / `admin` / `trusted`, `role(…)` |
| The sender's platform standing | `sender.platform` reported by the adapter | platform functions: who may have the bot mute, kick, change roles… | `platform:owner\|admin`, `platform-role:<id>`, `platform-permission:<name>` |
| The Bot's own platform standing | the adapter's self-standing lookup (cached per conversation) | whether a platform action can run at all: is the bot an admin here, does it hold a permission | `bot:owner\|admin`, `bot-role:<id>`, `bot-permission:<name>` |

The dimensions never convert into each other: a group owner does **not** become a zhin `admin`, and a zhin `owner` gains no platform rights. Command `permit`, Agent tool / skill / Agent package `permissions`, and middleware and button `permit` are all decided by the same evaluator.

## Platform standing

Adapters normalize the sender's standing in the group and put it on `sender.platform` of the inbound message:

```ts
interface PlatformStanding {
  standing: 'owner' | 'admin' | 'member' | 'guest';   // group owner / admin / member / guest
  roles?: { id: string; name?: string }[];            // platform-native roles (e.g. Discord roles)
  permissions?: string[];                              // platform-native permissions
}
```

Private chats carry no platform standing.

### The Bot's own standing

The same shape describes **the bot account itself** in the current conversation. When an adapter implements `management.inspectSelfStanding` and declares `scene.selfStanding` in its capability profile, the framework looks it up when needed (`bot:*` permits, the start of an Agent turn) and caches it per conversation: 60 seconds for a known answer, 10 seconds for an unknown one; the bot's role-change events drop the cache. Undeclared, private chats and failed lookups count as unknown, and every `bot:*` condition fails.

| Adapter | Support | Source |
| --- | --- | --- |
| ICQQ, OneBot 11, NapCat, Milky | groups: `standing` | `get_group_member_info` (the bot itself) |
| QQ official | groups: `standing`; channels: `standing`, `roles` | group `getBotState.member_role`; channel member roles (4 = owner, 2 = super admin) |
| Discord | channels: `standing`, `roles`, `permissions` | `guild.members.me` roles and channel permissions |
| Telegram | groups: `standing`, `permissions` | `getChatMember(bot)` |
| KOOK | channels: `standing`, `roles`, `permissions` | guild roles and permission bits from `/v3/user/view` (the bot) |
| Lark | groups: `standing` | group owner and `bot_manager_id_list` from `chat.get` |
| DingTalk and the other adapters | not supported | the platform has no lookup for the bot's own group standing |

## Three zhin roles

| Role | Meaning | Typical use |
| --- | --- | --- |
| `owner` | the bot's owner (formerly `master`) | Agent dangerous tools, owner approval, configuration from chat, restart, account management |
| `admin` | zhin administrator | in-chat feature self-service, role management, group rule approval, subscription commands |
| `trusted` | trusted user | Agent medium-risk tools |

Roles include each other: `owner` ⊃ `admin` ⊃ `trusted` — wherever `trusted` is required, `admin` and `owner` qualify too.

## Four levels

| Level | Scope key | Example |
| --- | --- | --- |
| global | `''` | every adapter |
| adapter | `<alias>` | `qq` |
| account | `<alias>/<account id>` | `qq/bot-1` |
| conversation | `<alias>/<account id>/<kind>:<id>` | `qq/bot-1/group:123` |

- A role is granted to an identity `(adapter alias, user id)` and holds in its scope and every scope below it; one person may hold different roles in different scopes.
- For every message the Runtime walks conversation → account → adapter → global, takes the highest role and writes it to `sender.chatRole`, and records in `sender.chatRoleLevels` the topmost level each role comes from. A `chatRole` / `chatRoleLevels` supplied by the adapter or a plugin is always dropped.
- Threads / topics (`conversation.threadId`) share their parent conversation's key: a role granted on a channel holds in its threads; a platform container (`conversation.parent`, e.g. a guild) adds no level. A conversation that cannot be keyed resolves along the account chain.

### What a role reaches {#scope}

A conversation-level `owner` owns that conversation, not the host:

| Capability | Needs |
| --- | --- |
| Agent dangerous tools / exec / file writes and sensitive reads, receiving owner approvals, restarting the instance (the chat `/restart` also needs a confirmation, see [Agent](../ai/agent.md)), writing global / platform memory, high-trust scheduled runs, editing the project configuration from chat, cross-adapter account recovery | a **global** `owner` |
| Adding / removing adapter accounts (`<adapter> endpoint add\|remove`) | an `owner` at the **adapter level or above** |
| Feature self-service, role management, subscriptions and other zhin functions | decided at the target scope |

A lower-level owner counts as `admin` for Agent trust tiers.
- Storage: the `chat_roles` table in the project database, loaded at startup, writes take effect immediately. zhin roles come only from these grants (including grants migrated from the old configuration).

Management:

- Console: the **Roles** tab of the global / adapter / account / conversation object pages (`chat-roles.list|grant|revoke`, needs `iam.manage`; a permission bound to an adapter / account also counts for scopes below it). Granting / revoking `owner` (or changing an existing owner grant) needs a **global** `iam.manage`; list entries at scopes the caller does not manage show role and level only (`redacted: true`).
- Chat: `role list|grant|revoke <user> <role> [level]` / `角色 列表|授予|撤销 …` (with `features.selfService.enabled`). Every role touched — the granted one and the one the user already holds there, which is replaced or removed — must be within your role at that scope; touching `owner` needs an `owner` at a higher level; a grant equal to yours (a peer's) is changed only by a higher role or by the same role held at a higher level. `role list` needs `admin` in this conversation and hides identities granted above you.
- Grants are saved only in a relational project database (sqlite / mysql / pg); otherwise grant / revoke are refused (Console 503 `chat-roles-unpersisted`, chat replies "Not saved").

::: tip A group owner who wants to manage features
Feature switches and subscriptions are zhin functions, so a platform group owner / admin needs a granted zhin role: an owner sends `role grant @owner admin` in chat, or grants it in the conversation page's **Roles** tab in the Console.
:::

## Blocking someone {#block}

The bot handles nothing a blocked person sends: no command, plugin or AI turn, and no reply; their pokes and reactions are ignored too. The messages are still recorded and visible in the Console, but the AI does not see messages sent after the block as group background. Moderation plugins no longer check them either (banned words, flooding); join requests and other events are handled as before.

- Chat: `block <@someone|user id> [conversation|endpoint|adapter|global]` / `拉黑 …`, `unblock <@someone|user id>` / `取消拉黑 …`, and a bare `block` lists who is blocked. In-chat self-service does not have to be on. Pick the person from the mention list: some platforms deliver a typed `@name` as plain text, which names nobody, and the bot then asks for a user id.
- The commands are really called `chat-block` / `chat-unblock`. When the project or a plugin already has its own `block`, `拉黑`, etc., that one keeps the name and this feature stays reachable by its real name.
- Console: the blocklist on the **Chat members** page (`chat-blocks.list|add|remove`, needs `iam.manage` covering the scope, and for an admin also the scope their admin role is held at).

Rules:

- Blocking in chat needs the `admin` or `owner` role at that scope. Without one named, the widest scope you manage is used: globally for an owner, this group only for a zhin admin of the group.
- You cannot block yourself or an owner; blocking an admin takes an owner. Someone granted `owner` after being blocked is answered again; being granted `admin` does not lift a block.
- A global block covers the person's identities on every platform; other scopes cover only identities on that adapter.
- With several bots in one group, each message is handled by one of them. A block at one endpoint or conversation leaves the messages routed to that bot unanswered; block at the adapter or globally to make every bot behave alike.
- Scheduled tasks they created earlier keep running; disable those separately if needed.
- Blocks are saved in a relational project database (sqlite / mysql / pg); otherwise the reply says "Not saved".

To limit only who may use the AI and keep commands and plugins, use [`ai.access`](../ai/index.md).

## The single source of "who is an admin" (ADR 0060) {#single-source}

Chat roles (`chat_roles`) are the only source of truth. "Who is an admin" used to live in five places; status and direction:

| List | Status | Direction |
| --- | --- | --- |
| Chat roles `chat_roles` | The only source; grants belong to a "person" with one or more platform identities (ADR 0060 P2) | — |
| `ai.personalPrincipals` | Imported once as person ↔ Console account links (no role, P3; needs a relational project database: sqlite / mysql / pg); afterwards personal inference owners come only from the links. Later new or changed entries, and entries that would link to a person holding roles, wait under "Needs your attention" for a global `iam.manage` holder. Keys must be `user:<Console user id>` (`zhin console user list` shows the id; the gateway's own log — the terminal in the foreground or `.zhin/logs/gateway.log` — suggests the key); entries the first import skipped for an invalid key are not migrated: a key corrected within 30 days of the first import is imported on the next start like the first import (once per identity; not for an identity that was confirmed, ignored or imported; people holding roles still need confirmation). Remaining risk: within that window, someone holding `ops.config.write` can link an identity of the first configuration that holds no grant to any Console user | P4: removed from the schema (warned and ignored when present) |
| Adapter `master` / `trusted`, `ai.trigger.masters` / `trusted` | **Seeds only**: imported on the first start; when they appear again they are never granted automatically and wait in the Console inbox for review (see the [upgrade guide](../migrations/chat-roles.md)) | Kept as a seed format |
| Plugin-specific lists (`masters` …) | Discouraged | Use `isOwner` / `hasChatRole` / `chatRolesToken` (next section) |
| Console accounts | A separate principal system: Console permissions are not chat roles; linkable one-to-one with a chat person (no permissions carried over). The Console "Chat members" page, the Sandbox "speak as my chat identity" switch and personal inference owners all read this link (P3) | — |

### People, platform identities and Console links {#people}

- A **person** (`chat_principals`, ids like `cp_…`) holds the role grants; a **platform identity** (adapter instance alias + user id, `chat_identities`) belongs to at most one person. A speaker never granted a role nor bound is an "implicit single-identity person" (id `implicit:<alias>:<userId>`) and gets no row.
- A **global** grant counts for every identity of the person; a grant **below global** (adapter / account / conversation) counts only for the person's identities on **that scope's adapter** — `admin` on the `qq` adapter does not make the person's Telegram identity an admin on Telegram.
- Merge / split: Console RPC `chat-principals.merge` / `split` (`iam.manage` on every adapter involved; **global** `iam.manage` when a person involved holds a global grant). Merging keeps the higher role per scope and never lowers.
- **Bind my chat identity**: a Console user (permission `self.chat-identity`, in every built-in role) gets a one-time code (8 symbols, 10 minutes, single use) and sends `bind <code>` (`绑定 <码>`; **no command prefix needed**, the prefixed form works too; the prefix-free form applies only while some bind code is open — with none open, messages like `bind username` or `绑定 82345678` reach commands and the AI as usual and count no failure) to the bot in a **private chat**. A correct code sent in a group is revoked; simulation adapters never accept it; an identity that already belongs to someone else (linked to another Console user, or with other identities) is refused; a bind that would carry roles to another identity needs a code created by a holder of global `iam.manage`. One Console user links one person and vice versa; a link carries **no permissions**.
- When a Console user is deleted or disabled, the gateway tells the instance to drop the link (roles stay). Grants whose `grantedBy` is a linked Console user show the person's name (`grantedByName`) in the Console.
- The Runtime writes a read-only `sender.chatPrincipal` (person id) on inbound messages; an adapter's or plugin's own value is dropped. Last-seen time and display name cache (for Console pickers, never used for authorization) are kept for 90 days.
- **Sandbox speakers**: the Console Sandbox speaks "as my chat identity" by default — the server takes the Console user on the connection, finds the identity of the person linked to them on the Sandbox and resolves that person's grants (a global owner is owner in the Sandbox too). Without a Sandbox identity yet, the server creates `console-<Console user id>` on the first message (as `chat-identities.simulated.ensure` does: it needs the Console permission `self.chat-identity`; a new person, linked, when there is none; only on the simulation adapter of `@zhin.js/adapter-sandbox`, and only for the Console user the instance's own HTTP Host authenticated on that connection — a third-party plugin declaring `runtime.sandbox` cannot create identities for you) and speaks as it; without `self.chat-identity` the message goes out simulated and the page turns the switch off saying that permission is missing; when creating the identity fails or takes longer than 10 seconds the message goes out simulated and the page turns the switch off with the reason. With the switch off, a sender id typed by the client is always **simulated, no role**: the server writes it as the reserved id `~sim:<id>` (ids starting with `~` are not chat identities and can never hold, receive or resolve a role) with the lowest trust tier; typing an owner's id never makes you owner. So on a simulation adapter **only** Console Sandbox identities (whose person is linked to a Console user) can hold roles: granting a role to a typed id such as `sandbox-user` or `dev-user` is refused (`chat-roles.grant` answers 400 `simulated-identity`; `role grant` in chat refuses too), and such a grant never counts as "a global owner exists"; such ids are not listed among recent speakers (`chat-identities.recent` returns `simulatedSendersOmitted`) and are marked `simulatedSender` in member lists. Without a Console user (the bootstrap token, `--standalone`) every message is simulated.
- The `role grant` target in chat accepts `#<person id prefix>` (e.g. `#cp_ab12cd`, when the prefix is unique) besides an @mention or user id, to grant a global role to the same person across platforms.
- Export / import: `zhin chat-roles export [file]` / `zhin chat-roles import <file>` (through the running instance, global `iam.manage`; imports only add or raise, never lower, remove or move an identity owned by someone else).
- **Sandbox conversations are shared**: a Sandbox account's conversations are shared by every Console user who can open the Sandbox — each page that opens a conversation gets its messages echoed and its records replayed. So a `bind <code>` / `/bind <code>` typed in the Sandbox (which never accepts bind codes) is shown as `bind ***` by its shape alone (bind codes always hold a digit, so a word without one is kept as typed): the broadcast, the sender's own bubble, the conversation records and their replay and the logs never carry the code, whether or not it is still valid; on real platforms conversation records, Agent session messages and traces hide it the same way. Everything else stays visible to every Console user, so do not type anything there that others must not see. Planned: Sandbox conversations isolated per Console user ([ADR 0060](../../adr/0060-chat-identity-single-source.md), "Bind codes in the shared Sandbox").

The first global owner: grant it under Chat roles in the Console; without a Console, use the one-time claim code `zhin status` shows (logs carry only a hash prefix) and send `claim <code>` straight to the bot in a private chat on a real platform (no command prefix needed; such messages never reach the AI or the conversation history; see the [upgrade guide](../migrations/chat-roles.md#first-owner)). With only simulation adapters (the Sandbox) claims and bind codes are refused: turn on "Speak as my chat identity" in the Sandbox and send a message (it creates the identity `console-<user id>`), then grant that identity global owner under Chat roles; `zhin status`, the startup log and the inbox point there.

## In code

```ts
import { command } from 'zhin.js/command';

export default command({
  // The sender is a group admin, and so is the bot itself
  permit: ['group()', 'platform:admin', 'bot:admin'],
  execute: () => '…',
});
```

| Spelling | Meaning |
| --- | --- |
| `owner` / `admin` / `trusted`, `role(admin,trusted)` | the sender's zhin role along this conversation's scope chain |
| `owner@global` / `owner@adapter` / `admin@endpoint` / `trusted@conversation`, `role(owner@global,admin)` | the role must come from that level or a higher one (use `owner@global` for host-wide capabilities) |
| `platform:owner` / `platform:admin` | the sender's normalized platform standing (`platform:admin` also accepts the owner) |
| `platform-role:<id>` / `platform-permission:<name>` | the sender's platform-native role / permission |
| `bot:owner` / `bot:admin` | the Bot's own normalized standing |
| `bot-role:<id>` / `bot-permission:<name>` | the Bot's own platform-native role / permission (e.g. `bot-permission:ban_members`) |

List entries are ANDed; comma-separated values inside one entry are ORed. When unmet:

- A command takes the existing denial path; `platform:*` / `bot:*` conditions say what is missing (e.g. 「无法执行此指令。机器人不是本群管理员（或无法确认其身份）。」), zhin role conditions say where roles come from (ask the owner / the Console Chat roles page — never which role is missing or who holds it), and tell a group owner / admin that platform standing is not a zhin role (ADR 0060 §5.3); conversation conditions keep the generic sentence. Private chats get these replies; in groups and channels the bot stays silent when the unmet condition is about the sender (zhin role, platform standing, specific users) and only logs `permission_denied`. The command menu lists only commands the sender can run here.
- Agent tools / skills are never disclosed for the turn and are checked again at execution (with the sender's current role and the Bot's standing read again).
- Middleware is skipped for that message and the chain continues (the Bot standing is read from the cache only; missing or expired counts as unknown). Permits therefore do not suit enforcement middleware that must act on every message (moderation, rate limits).
- A button callback does not run and the clicker gets the reason.

At runtime read `message.sender.chatRole`, `message.sender.chatRoleLevels` and `message.sender.platform`.

Plugins read chat roles from `zhin.js` (ADR 0060 §6) — **do not keep your own `masters` / admin lists**:

```ts
import { chatRolesToken, hasChatRole, isOwner } from 'zhin.js';

isOwner(message.sender);                          // the host owner (global owner)
isOwner(message.sender, { level: 'endpoint' });   // owner of this account or above
hasChatRole(message.sender, 'admin');             // admin (or owner) on this conversation's chain

// Outside a message (schedules, webhooks, notifications): read-only
const roles = context.resources.use(chatRolesToken);   // in definePlugin setup (capability contexts: context.use)
const owners = roles.holders('owner', { adapter: 'qq' });   // global owners and their identities
roles.roleOf({ adapter: 'qq', userId: '10001' });          // an identity's role at the global level
roles.subscribe(change => { /* grant / revoke */ });
```

Commands and tools still prefer declarative `permit` (such as `owner@global`); `isOwner` / `hasChatRole` are for code branches. Writes go only through the Console and the chat commands (thresholds and audit).

`@zhin.js/core` also provides `chatRoleIncludes(held, required)`, `chatRoleHeldAt(sender, role, level)`, `hostChatRole(sender)`, `expandChatRole(role)` and `chatRolesFromMessage(message)`; the Bot's standing comes from `AdapterIndex.selfStanding(endpointId, conversation)`. To upgrade from the old spelling see [Upgrading to chat roles](../migrations/chat-roles.md).
