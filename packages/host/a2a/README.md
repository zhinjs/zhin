# @zhin.js/a2a

A2A v1.0 Runtime Host for Zhin.js — exposes one [Agent Card](https://a2a-protocol.org/v1.0.0/specification) per `ai.agents[]` entry.

## Routes

| Method | Path |
|--------|------|
| GET | `/a2a/{agentName}/.well-known/agent-card.json` |
| POST | `/a2a/{agentName}/jsonrpc` |
| * | `/a2a/{agentName}/rest/*` |

REST paths are relative to the advertised `/rest` interface: `POST /message:send`,
`POST /message:stream`, `GET /tasks/{id}`, `GET /tasks`, and
`POST /tasks/{id}:cancel`. Existing `/v1/` path aliases remain accepted. Agent Cards,
REST responses and SSE events use A2A v1.0 JSON field names and enum strings;
message Parts use `{ "text": "..." }`, rather than SDK internal oneof objects.

## Setup

```yaml
http:
  token: ${HTTP_TOKEN}
  publicUrl: https://bot.example.com   # recommended behind reverse proxy

a2a:
  enabled: true
  path: /a2a

ai:
  agents:
    zhin:
      provider: ollama
      model: qwen3:8b
```

`@zhin.js/cli` is the composition root: it mounts the A2A Runtime Host when
`a2a.enabled` is enabled. Do not add `@zhin.js/a2a` to `plugins`; importing the
package is inert and only exposes the Runtime API.

Bearer `a2a.token` (or the fallback `http.token`) is required for inbound A2A
calls. Production requires one of these tokens. Without any token (development
only) the Host accepts loopback callers alone, the same rule as the MCP Host;
remote callers get `401`.

Tasks are kept in memory per agent with a hard cap (1,000) and finished tasks
expire after one hour, so `GET /tasks/{id}` for an old task returns `404`.
Streaming responses end with an SSE `event: error` frame if the agent fails
after the first chunk, and stop producing when the client disconnects.

## Remote Mailbox Transport (ADR 0048)

When collaborating across processes or machines, `@zhin.js/a2a` provides an authenticated Remote Mailbox transport (`A2AMailboxTransport`, compatible with `@zhin.js/harness` `RemoteMailTransport`). Outbound `Mail` envelopes carry HMAC-SHA256 signatures over canonical `Authority` and granted `Budget` so a remote peer cannot widen authority or exceed its budget grant. The receiving Agent's turn only has the granted tools and stops before a model request or side-effect call beyond the grant ([details](../../../docs/en/configuration/index.md#mcp-a2a)):

```yaml
a2a:
  enabled: true
  mailbox:
    enabled: true
    path: /a2a/mailbox
    secret: ${A2A_MAILBOX_SECRET}
    peers:
      - actor: remote-reviewer
        url: https://agents.example.com/a2a/mailbox
        secret: ${A2A_MAILBOX_SECRET} # optional per-peer override
        token: ${REMOTE_A2A_TOKEN}    # Bearer the peer's Host accepts (recommended)
```

Credential resolution for an outbound envelope (empty strings count as unset):

- signing secret: `peer.secret` → `mailbox.secret` → `peer.token`
- Bearer: `peer.token` → the signing secret

Give every peer a `token`. Without one the signing secret itself travels as the
Bearer, so whoever sees a request also learns the key that signs them; startup
logs a warning naming those peers. Upgrade the receiving Host first: older
versions accept only their `mailbox.secret` and answer `401` to a `token`.

The receiving Host accepts any of these as Bearer, and always verifies the
signature against its `mailbox.secret` as well:

- a Console API token with the global permission `a2a.access` (`http.token` only
  until the first Console owner exists);
- its `a2a.token`;
- its `mailbox.secret`, for peers that have no `token` configured.

An envelope is accepted once, within five minutes of its timestamp. Seen nonces
are kept in `.zhin/a2a-mailbox-nonces` until then, across hot reloads and
restarts (if the file cannot be written, a warning is logged and they are kept in
memory until it can). In production the mailbox refuses to start without a secret unless
`mailbox.enabled: false`.

An envelope also names the Host it is addressed to and is not valid on another one,
even with the same `mailbox.secret`. A receiver that is not named answers `409` with
its signed id and does not act on the Mail; the sender then signs a new envelope for
it. That happens on first contact and after the receiver restarts. Older versions
neither name nor check the receiver but keep interoperating, so upgrade every Host
that shares a secret; an envelope without a named receiver is logged once.

## Related

- [ADR 0048](../../../docs/adr/0048-agent-harness.md)
