---
title: "Message Flow"
description: "The full path a message takes from the platform into the bot, through middleware and commands, and back — and why plugins must never bypass it to send messages"
---

# Message flow

From a user sending `/ping` in a group to the bot's reply appearing there, every step is on one **one-way pipeline**:

```text
Inbound:  platform → adapter → middleware → command (or the AI when nothing matches)
Outbound: reply → rendering (components, JSX) → outbound middleware → adapter → platform
```

## What this means for plugin authors

- **You only see one kind of message.** Whether it came from QQ or Discord, a plugin gets the same `Message`: `content`, `segments`, `sender`, `conversation`.
- **There is one way to send.** Reply with `message.$reply()` or a command's return value; push proactively with `outboundHostToken`. **Never call a platform SDK directly to send**, or you skip rendering, outbound middleware (moderation, filtering) and logging.
- **Hot-reload safe.** Each message uses one version of the plugin code from arrival to reply; there is never a half-old, half-new state during a switch.

The rest of this page walks through the pipeline's implementation, for readers who want the details or are writing adapters. Internally, `ImRuntime` is both the sole inbound boundary `EndpointEventGateway` and the outbound service `OutboundMessageService`; both read from the generation snapshot held by the current operation.

## Inbound: Adapter -> Middleware -> Command -> AI Fallback

```mermaid
flowchart LR
    P[Platform SDK / protocol event<br/>WS / HTTP] --> C[Platform Client]
    C --> E[Endpoint]
    E -->|"emit(name, payload)"| G[EndpointEventGateway / ImRuntime]
    G --> L[Acquire snapshot lease]
    L --> M["new Message(...)"]
    M --> MW["Middleware inbound<br/>before-dispatch -> after-dispatch"]
    MW --> D{MessageDispatcher}
    D -->|"Prefix mismatch / no such command"| U{snapshot IngressRoute?}
    U -->|"Agent installed"| AI[AI fallback reply]
    U -->|"Not installed"| N[Silent discard]
    D -->|"Command hit: return match facts and pending content"| W["Middleware chain unwinds: forward or replace result"]
    MW -->|"return JSX"| W
    W -->|"pending content"| R["$replyFrom(owner, value)"]
    R --> O[Outbound pipeline]
    AI --> O
```

The actual code locations for each step:

1. **Adapter, native Client, and Endpoint**. The owning `Adapter` manages desired accounts, running instances, and lifecycle. A platform Endpoint extends the real SDK or a substantive protocol Client that owns its IO and implements the structural `Endpoint` interface. Framework hooks use `endpointSpec` without replacing native SDK methods. Inbound events enter through `endpoint[endpointSpec].events`; Core wraps each event as `{ name, payload, endpoint, client }`.

   Native events are first emitted losslessly as `platform.receive` with `{ name, event }`; known events may additionally be projected to `message.receive`, `notice.receive`, `request.receive`, or `system.receive`. Messages, join requests, member changes, online/offline events, and platform extensions therefore all expose the same Client to plugins. The complete parsed, authenticated platform callback enters through `events.run(...)` before deduplication and asynchronous normalization. `close` drains accepted callbacks; `stop` cancels that running incarnation. Raw HTTP reading and signature checks stay with the Host or SDK, and existing platform ACK timing is preserved. Native events mean the objects actually exposed by the SDK or protocol Client, not unexposed wire packets. The internal admission runtime buffers events while a candidate generation starts and replays them in order on admission; late events from retired generations are rejected.

2. **Message normalization**. A `message.receive` payload has this shape:

   ```ts
   interface IncomingMessage {
     readonly conversation: ConversationRef; // Structured conversation (endpoint/kind/id/parent/threadId)
     readonly message?: MessageRef;   // Platform message identity (native message id)
     readonly content: string;
     readonly segments?: readonly Segment[];
     readonly sender?: { id: string; name?: string; roles?: readonly string[] };
     readonly replyTo?: { id: string }; // Explicit platform reference; never guessed from metadata
     readonly metadata?: Readonly<Record<string, unknown>>;
   }
   ```

3. **Lease and Message**. `ImRuntime.endpointEvents.receive` is the sole public ingress port and delegates events to the instance-owned `InboundRuntime`. That owner acquires the event generation lease (in-flight events are not interrupted by reloads, see [Generation and Lifecycle](./generation-lifecycle.md)) and controls message construction, inbound middleware, handlers, interactions, command and Agent fallback routing, plus action scopes for notice/request/system side events. Message events construct a `Message` with a lazy `$client` getter for the current platform SDK instance, `$reply(content)`, and `$replyFrom(owner, content)`; after dispatch ends, reading `$client` or calling `$reply` fails because the operation scope has ended.

4. **Inbound middleware**. `MiddlewareIndex` sorts by `phase` (`before-dispatch` first, `after-dispatch` later) and `order`, wrapping each around the terminal action:

   ```ts
   defineMiddleware({
     phase: 'before-dispatch',   // Default
     target: 'inbound',          // Default; 'outbound' intercepts outbound
     order: 0,
     async handle(context, next) {
       // context.input is Message (inbound) or OutboundEnvelope (outbound)
       await next();             // Not calling next() intercepts the message
     },
   });
   ```

5. **Command dispatch**. `MessageDispatcher` first resolves the command prefix (by default based on the message's adapter instance configuration: `endpoints[i].commandPrefix` overrides the top-level `commandPrefix`, defaulting to `''` with no prefix, see [Config as Data](./config-as-data.md)). If the prefix doesn't match, it's an immediate miss; if the prefix matches, it is stripped and passed to `CommandIndex.dispatch`. The dispatcher returns matching facts and pending content. Inbound middleware may forward or replace it; after the full chain unwinds, ImRuntime replies once with the final content owner. A matched command returning void remains handled.

6. **AI fallback**. On command miss (or unmatched plain text), `ImRuntime` resolves a generation-owned `IngressRoute` from the root resources of the snapshot held by the message. The composition root provides this internal route during generation setup when `@zhin.js/agent` is installed; without it, the message is silently discarded. It is not a mutable plugin setter on `OutboundMessageService`.

   Core passes canonical user content to this route without encoding sender identity into text. Agent ingress projects the trusted sender, roles, and scene scope once into `UserMessage.actor`; AI persistence stores that actor and renders participant labels only at the LLM boundary. `agent_messages.extra` carries quote presentation context only and cannot become a second identity source.

7. **Event broadcast**. After dispatch completes, a `RuntimeMessageEvent` is emitted to `onMessage` subscribers (containing direction, conversation, sender, a `contentPreview` of up to 200 characters, and timestamp). The Console's real-time message stream consumes this.

## Outbound: $reply -> Render -> Middleware -> Endpoint

```mermaid
flowchart LR
    A["$reply(content) / $replyFrom / gateway.send"] --> R[OutboundRenderer<br/>component -> JSX render<br/>raw passthrough / array expand]
    R --> N[normalizeOutboundPayload<br/>html segments -> image/text<br/>declared direct adapters preserve HTML]
    N --> V["createOutboundEnvelope<br/>conversation, requester, generation"]
    V --> MW["Middleware outbound<br/>can envelope.replace(payload)"]
    MW --> S[AdapterIndex.send<br/>validate outbound capability and online status]
    S --> E["registered send hook({conversation, payload})"]
```

- **SendContent forms** (`packages/im/core/src/plugin-runtime/im/contracts.ts`): string; canonical `Segment` (first-class citizen, see "Multimodal" below); `component(name, props)` component call (recursively rendered via `ComponentIndex`, depth limit 32); `raw(payload)` passthrough; and nested arrays of any of these.
- **Envelope** carries `conversation` (structured conversation addressing, `ConversationRef` from `@zhin.js/im-contract`), `requester` (the originating plugin, used for component permissions and auditing), `generation`, and provides `replace(payload)` for outbound middleware to rewrite content.
- **Outbound middleware** shares the same definition as inbound; `target: 'outbound'` intercepts outbound messages.
- **Runtime ownership** belongs to `OutboundDeliveryRuntime`: it exclusively controls rendering, media and interaction policy projection, outbound middleware, Endpoint delivery, conversation fact recording, and observer event publication. `ImRuntime` only acquires the correct generation lease and delegates delivery.
- **The last mile** is in `AdapterIndex.send`: the endpoint must declare `outbound` capability and be in `started && !stopped` state, otherwise an error is thrown; once passed, the incarnation lease invokes the send hook registered through `createEndpointSpecification` to deliver to the platform. Native SDK methods retain their own contracts.

Ordinary message delivery must go through this unified pipeline (`$reply` / `$replyFrom` / `OutboundMessageService.send`) so rendering, middleware, and event broadcasting are preserved. Non-message business operations such as join approval, role management, and platform queries should resolve the Client from the current event/command/tool operation and call the platform SDK directly. Do not retain a Client beyond that operation.

## Multimodal: bidirectional Segment uniformity

The framework has exactly one media representation -- canonical `Segment` + `MediaRef` from `@zhin.js/im-contract`:

```ts
interface MediaRef {
  kind: 'url' | 'path' | 'base64' | 'file';  // file = opaque platform ref (e.g. Telegram file_id)
  value: string;
  mime_type?: string;
  file_name?: string;
  size?: number;
}
// image / audio / video / file segment data is always { media: MediaRef, alt?/duration?/name? }
```

`share` is another strict canonical segment. `data.url` and `data.title` are required;
`description`, `image`, `audio`, `content`, `artist`, `duration`, and application `config`
are optional. Core preserves it through `$reply`, Agent structured output, and Console IM
views. Adapters translate it to a platform-native share at the `send()` boundary and must
reject unsupported delivery explicitly instead of silently dropping it.

**Inbound**: adapters normalize platform payloads into `Segment[]` via `emit('message.receive', { segments })`. Opaque platform ids must be materialized through the current generation's `EndpointContentPort`; the snapshot lease remains held until resolution settles. URLs, paths, and base64 then share one pipeline: HTTPS/SSRF and redirect checks → byte limit → file-signature detection → declared/actual type validation → `UserMessage.media`. File extensions and adapter-declared MIME values are not trusted, and binary/base64 data is never persisted in the conversation fact store. Every media item reaches exactly one `accepted | derived | unsupported | rejected | failed` terminal state. Failures are explicit untrusted user-context data, never a placeholder pretending the model saw the media. Providers must explicitly declare `text/image/audio/video/file` input support; omission means text-only.

## Conversation facts, references, and notices

`ConversationEventStore` is the sole IM-context fact source. Inbound/outbound messages, recall tombstones, reactions, member joins/leaves, mute/unmute, and role changes are appended idempotently in conversation order. There is no parallel `im_transcripts` or text `chat_history` ledger. Merged-forward entries use neutral `actor` data and are never assigned model `user/assistant/system` roles.

Each `ImRuntime` privately owns one `ConversationRuntime`. It exclusively controls Store replacement, event normalization, message recording, context aggregation, and consumer cursors. The message gateway submits established inbound, outbound, and notice facts to that owner; CLI and Agent consume a read-only Store view and context methods through `ImRuntime` instead of replacing owner state directly.

Unread inbound conversation messages are consumed from that same Store by the Agent-session cursor and projected as untrusted `user-context`; the message that triggered the current Turn is excluded to prevent duplication. There is no process-global passive buffer. Failed Turns do not advance the cursor, and HMR or multiple Roots cannot share side-channel state.

The current Turn registers `replyTo`, forward, and media values as scoped `TurnReference`s. The Agent exposes only `inspect_conversation_reference(reference, depth?)`: it checks local facts first, then resolves through the lease-bound Endpoint. Cross-conversation, cross-Endpoint, and expired-Turn access fails closed. Important unread notices are attached to the next user Turn as explicitly untrusted conversation data, never as system/developer instructions. The session cursor advances only after a successful Turn; failed Turns retain the events. High-frequency reactions/pokes are aggregated, while login, QR, disconnect, and other process events remain diagnostics only.

**Outbound**: AI reply → `OutputElement[]` → canonical `Segment[]` (`publishOutboundElements`) → `$reply` (Segment is first-class `SendContent`) → `normalizeOutboundPayload` (html→image/text, keyboard, media negotiation) → endpoint. Negotiation is driven by the adapter definition's `segments.outboundMedia` declaration (`'url' | 'path' | 'base64' | 'upload'`): only `url-or-text` endpoints degrade non-URL media to text centrally; other adapters materialize along the platform-optimal path (URL pass-through / base64 / platform upload / disk read). Media segments without `data.media` are dropped with a warning.

## User Interaction: Confirmation, Selection, and Input

Command authoring uses `context.interaction` (`UserInteraction`). `ask()` describes a typed text, number, confirmation, selection, multiselection, or list request, while `sequence()` composes consecutive requests. Core projects each request into a transport-neutral view and renders it as markdown plus a canonical keyboard. Adapters that declare native interactive segments encode platform buttons; other adapters receive a numbered-list fallback whose button clicks and manual replies enter the same parser. Every option of a single selection becomes a button; an adapter declares how many native buttons one message may carry in its capability profile (`segments.interactiveLimits.maxButtons`, e.g. 25 for QQ Official), and Core turns the options beyond that limit into a numbered list next to the buttons. The selection tip only says to reply with an option number or name.

`ImRuntime` delegates this concern to its private `RuntimeInteractionCoordinator`. The coordinator exclusively owns pending reply claims, timeouts and cancellation, sequences, action handlers, and numbered fallbacks. State is isolated by user, generation, and conversation, so a new generation cannot consume old keyboard mappings and separate Roots never share interaction state. The message gateway only decides when to invoke the coordinator; it does not implement the interaction state machine.

Claims are registered before sending the prompt, so an early answer is buffered until a `sent` receipt arrives. This receipt confirms Endpoint acceptance, not remote display. Failed or unknown delivery revokes the claim without retrying. Each question uses distinct callback tokens; explicit `mode: 'command'` buttons keep their existing semantics.

Claims match the complete Endpoint, conversation, parent, thread and sender, and are cancelled when their generation retires or the caller's signal aborts. Cleanup removes timers and listeners. Defaults apply only to a normal timeout, and invalid answers do not extend one `ask()` deadline. Each `sequence()` step still has its own deadline.

## Endpoint runtime ownership

Each `ImRuntime` exposes one instance-owned `EndpointRuntime` as the sole runtime entry to the generation-owned `AdapterIndex`. Endpoint listing, capability lookup, Console-addressed delivery, reactions, recalls, edits, typing, and management operations acquire and release the current snapshot lease there. Upper-layer Hosts depend on narrow ports containing only the operations they use. `ImRuntime` retains the canonical inbound gateway and delegates every send to its private `OutboundDeliveryRuntime`, so Console-addressed delivery still follows `OutboundRenderer -> outbound middleware -> AdapterIndex.send` and cannot bypass rendering or middleware. Internal composition uses `im.endpoints.*`.

Observers use the read-only `im.messageEvents.subscribe()` source. Console and Inbox can consume bounded message projections but cannot publish or forge Core runtime events.

## Endpoint 1:N Expansion

When an adapter plugin instance configuration declares `endpoints: [{ id, ... }]`, `AdapterIndex` expands it into N independent endpoint records (for configuration merge rules see [Config as Data](./config-as-data.md)):

- Each record's capability ID is in the form `<slot id>~<id>`, with its own lifecycle (start/open/close/stop) and online status;
- The `$adapter` on a message carries the expanded identifier (e.g., `icqq~8596238`), and replies are routed back to the corresponding account via the same path;
- The Console side addresses by `(adapter, endpointId)`. `AdapterIndex.resolve` matches in order: local `id`, capability ID, owner path segment, and the Endpoint's runtime name (e.g., ICQQ's uin). When multiple matches occur, the exact endpoint `id` takes priority.

Therefore, "two QQ accounts each receiving their own messages and sending their own replies" requires no special code -- just configure two endpoint entries.

Command results are pending until the inbound chain unwinds. Middleware may forward or replace them, then ImRuntime replies once with the final content owner. Matched commands returning void remain handled. Explicit replies bind to the command or middleware owner and are independent of automatic replies. JSX and outbound replacements use the same Segment layout. Only explicit `<html>` / `<Html>` JSX subtrees are serialized to HTML. All outbound `html` Segments, including supplied Segment data, follow the declared adapter HTML policy.
