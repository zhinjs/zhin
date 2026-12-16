---
title: Personal Sessions and Model Purposes
outline: deep
---

# Personal Sessions and model purposes

Zhin decouples **model purposes** (what the model is used for) from **model Profiles** (which account, model ID, and generation parameters to use). You can start with a single Profile that handles everything by default, or split high-frequency background work (compaction, ambient group judging, tool/skill selection) onto a faster, cheaper model.

## Model purposes overview

| Purpose | What it does | Default when omitted | Recommended model tier |
| --- | --- | --- | --- |
| `chat` | Primary conversation and tool-calling reasoning | **Required** (deployment default chat Profile) | Primary chat / reasoning model (e.g. `deepseek-chat`, `gpt-4o`, `claude-sonnet-4-20250514`, `qwen-plus`) |
| `compaction` (`summary`) | Summarizing older conversation history | Inherits deployment `chat` Profile | Fast, low-cost model with a large context window (e.g. `gpt-4o-mini`, `qwen-turbo`) |
| `ambient` | Judging whether to chime in to unaddressed group chat | Inherits deployment `chat` Profile | Low-latency, low-cost small model |
| `perception` / `vision` | Describing images for text-only chat models (plus optional fallback chain) | Used only when explicitly configured | Vision-capable model (e.g. `gpt-4o-mini`, `qwen-vl-plus`, `gemini-2.5-flash`) |
| `selection` (`decisions.*`) | Structured decisions (`skills`, `tools`, `memory`, `agents`, `approval`, `ambient`) | Off by default (`off`) | Lightweight decision model (with `@zhin.js/service-typesafe`) |

### Example: Single Profile vs. Split Fast/Reasoning Profiles

```yaml
# ai.plan.yml
version: 1
services:
  deepseek:
    driver: deepseek
    models:
      deepseek-chat:
        id: deepseek-chat
        kinds: [language]
        protocol: openai-chat
        input: [text]
        streaming: true
        toolCalling: true
accounts:
  main:
    service: deepseek
    auth:
      method: api-key
      source: env://DEEPSEEK_API_KEY
profiles:
  main-chat:
    account: main
    model: deepseek-chat
  fast-aux:
    account: main
    model: deepseek-chat
    parameters:
      maxOutputTokens: 1024
purposes:
  chat:
    profile: main-chat        # Primary conversation uses main-chat
  compaction:
    profile: fast-aux         # Optional: route compaction & ambient to fast-aux (inherits chat if omitted)
  ambient:
    profile: fast-aux
```

## Fallback models

Every language purpose can list fallback models that are tried in order: `chat`, `summary`, `ambient`, `agents.<name>`, `adapters|endpoints.<key>.chat`, `scenes.<key>.chat`, and the existing `perception`. Write a Profile name, or `{ profile, fallbacks }`:

```yaml
purposes:
  chat:
    profile: gemini-free          # primary
    fallbacks: [cnb, deepseek]    # tried in order
  summary: { profile: gemini-free, fallbacks: [deepseek] }
  agents:
    researcher: { profile: gemini-free, fallbacks: [deepseek] }
  adapters:
    qq:
      chat: { profile: gemini-free, fallbacks: [cnb] }
  scenes:
    "github:...":
      chat: { profile: cnb, fallbacks: [deepseek] }
```

- **When it switches**: failures are graded in four levels (other accounts of the same service: see "Service account pool" below):
  - **Account level**: a rejected key (401, `UNAUTHENTICATED`, `API_KEY_INVALID`-style codes), no credit (402), a used-up quota (for example Gemini's free-tier daily quota), a 403, and a **rate limit (429) while the service has another account**. Only the failing account is cooled down; the next key of the same service takes over with the same model, and only when the pool is used up does the next fallback model take over. A plain 403 (possibly a gateway refusing for content or region reasons) switches but does not cool the account down. A 429 without another account of the service does not switch; it is retried on the same model per `providerResilience`.
  - **Service / model level**: **network errors (cannot connect, connection reset) and server 5xx (502, 503, ...)** are first retried on the same model per `providerResilience` (2 retries by default) and switch once those retries are used up; after **2 consecutive timeouts** of the same model within one operation (the model request's own timeout or first-response deadline; a deadline the caller set does not count) the next attempt switches. The switch passes over the rest of the service's keys (a network error passes over the whole service; a 5xx or timeout passes over the pool of that model, other models of the service can still take over) and goes to the next fallback service or model. This switch affects only that operation; only when at least 2 different operations give up on the same model like this within 2 minutes is it skipped for everyone. A one-off timeout keeps the existing same-model retry.
  - **Protocol mismatch** (`unsupported-parameter`): the model is asked once more without the request options it declares unsupported; otherwise the candidate is passed over. Nothing is cooled down.
  - **Never switches**: context overflow, content refusals, cancellation and rejected requests (400-style).
- **Tools never run twice**: the switch happens per model request and continues from the current conversation; tools that already ran in this turn are not run again. A reply that already streamed text to the user does not switch.
- **Only to a model that can take over**: a fallback is passed over when it does not accept the conversation's images / audio, when the estimated context exceeds its `contextWindow`, or when it cannot continue the open tool loop (Gemini needs `thoughtSignature`, Mistral 9-character tool ids). An Anthropic fallback with thinking but no signed thinking blocks gets that one request without thinking instead of a 400. After a switch, every request checks again that the context still fits; when it no longer does, the next fallback takes over, or the request fails clearly with a context overflow instead of being sent to fail with a 400 (compaction still budgets against the primary model's window; following the fallback's window is a follow-up). A switched request uses the fallback's own output limit and retry / timeout settings, and its usage is recorded under the Profile that answered.
- **Temporary skip**: a cooled-down account + model is skipped until it resets (the next operation starts on the next key of the pool or on a fallback model; when it was skipped for network errors, 5xx or timeouts, the other keys of its service are passed over too) — the provider's reset hint when it sends one; for daily quotas such as Gemini's, the next midnight Pacific time; other quotas and empty balances 1 hour; rejected keys 15 minutes; a rate-limited account with another account in its pool 1 minute; timeouts, network errors or 5xx across several operations 5 minutes. The skip state is in memory only; after a restart every model is tried once again.
- **Writing a purpose replaces its chain**: saving a purpose in Console, importing `ai.plan.yml`, or re-running the wizard (`zhin setup --ai` / scaffold-wizard writes `chat: { profile }` without `fallbacks`) and importing the result replaces that purpose's whole fallback chain. Include `fallbacks` whenever you write a purpose you want to keep them for.
- **Errors name the path**: a broken chain (unknown Profile, duplicate, the primary itself), or removing a Profile a chain still uses, reports the exact path, for example `purposes.adapters.qq.chat.fallbacks[1]`.
- **Each layer owns its chain**: a scene or adapter that overrides the chat model uses only the fallbacks written on that layer. Summary and ambient without their own Profile inherit deployment chat and its fallbacks. Image generation and the six decision tasks have no fallbacks; a chat model a person picked for their own Session has none either.
- **Visible**: a turn that used a fallback is marked 「本轮由备用模型回答」 ("answered by a fallback model"; 「本轮由同服务商备用账号回答」, "answered by another account of the same service", when only the key changed) in `zhin trace` (`model_fallbacks`, with the reason and the model it switched to), logged as `model_fallback`. A model failure that did not switch is recorded as `model_fallback_skips` (timeline `fallback_skipped`, log `fallback_skipped`) with why: `no_fallbacks` (none configured), `not_switching` (this kind of error does not switch, or a single timeout), `exhausted` (every fallback was tried, is being skipped or cannot take over), `streamed` (text already reached the user) or `retry_forbidden` (the caller allows no other attempt). The Console purposes page can read the models currently skipped and recent switches.

### Service account pool (priority)

Several accounts (keys) of one service form an account pool: the selected Profile answers on its own account first, and an account-level failure moves it to the other accounts of the same service and owner, **with the same Profile (same model and parameters)**; only when the pool is used up does the next model of the fallback chain take over, and every fallback model is followed by its own pool. The optional `priority` orders the pool: smaller first (any integer, 0 and negatives allowed); accounts without `priority` come after those with one, in configuration order, so existing configurations need no change.

```yaml
accounts:
  main:   { service: openai, auth: { method: api-key, source: env://OPENAI_KEY_MAIN } }
  backup: { service: openai, auth: { method: api-key, source: env://OPENAI_KEY_2 }, priority: 1 }
  spare:  { service: openai, auth: { method: api-key, source: env://OPENAI_KEY_3 }, priority: 2 }
```

An import without `priority` keeps the stored value; `priority: null` clears it. A Profile written in a fallback chain that sits on an account + model of a pool takes that place in the pool with its own Profile and is not tried twice.

Fallback Profiles must be deployment (Host) Profiles, like the primary. Design details: [ADR 0047 addendum (Chinese)](../../adr/0047-ai-provider-subscriptions-and-decision-models.md#增补用途备用模型1250-chat-purpose-no-fallback2026-11).

## Selection and scope

One authenticated person has a distinct AI Session in each private chat, group or channel. Changing its model preserves readable history; restoring inheritance removes the explicit selection. Group events remain shared scene context, rather than a single private Session for all participants.

Chat resolves in this order: **personal Session selection > scene > Endpoint > Adapter > deployment default**. Explicit Agent roles use their Host Profile purpose. Selecting a Host role model does not grant Host administration rights to the caller.

### Sub-agent model precedence

A sub-agent turn started by `ask` / `delegate` / `follow_up` picks its model in this order (#1250):

1. **Sub-agent binding**: an effective `purposes.agents.<key>` (Console "Purposes → Agent"). The plugin-qualified name `<plugin>__<agent>` is looked up first, then the bare name (only when no other sub-agent shares it and no Agent binding has it). A project's own `agents/<name>/` and an `ai.agents.<name>` binding of the same name are one agent, so `purposes.agents.<name>` applies to it; a plugin's sub-agent of that name does not take the binding's key — configure it by its qualified name.
2. **Adapter / Endpoint / scene chat overrides** (and a personal Session selection): used only when the sub-agent has no effective binding, in the chat order above.
3. **Deployment chat** (`purposes.chat`).

So a model bound to a sub-agent wins over channel-level overrides such as `purposes.adapters.<adapter>.chat`; the aggregation turn (the entry agent continuing with results) keeps the root turn's purpose.

**The same holds for a routed specialist**: when a message is routed to a specialist agent (`@planner …`, an Endpoint's preferred agent, an agent that declares the platform), that agent is the turn's entry agent. The root turn and the aggregation turns of its engagement pick their model by its `purposes.agents.<key>`; without an effective key they keep the binding's purpose (chat for `zhin`).

The `model_selection` of a turn's and sub-turn's trace records the purpose used (`purpose`), the Profile, the layer that chose it (`source`: `agent` / `adapter` / `endpoint` / `scene` / `session` / `default`) and its key (`source_key`), and whose key was looked up (`agent`). An `agent` with `purpose: chat` means that agent has no effective binding. The Console's purpose effects and attention items apply the same rules.

| Scope | Selectable purposes |
| --- | --- |
| Deployment | chat, summary, ambient language, perception (each with optional fallbacks), image, six decisions, Agent roles (optional fallbacks) |
| Adapter / Endpoint | chat, perception (optional fallbacks) |
| Scene | chat (optional fallbacks) |
| Personal Session | chat Profile or inherit |

Summary and ambient language inherit deployment chat when omitted, never personal credentials. The structured `decisions.ambient` purpose is separate. Overrides select Profiles; they do not deep-merge arbitrary connection settings, permissions or SDK options.

## Runtime changes

Manage Services, Accounts, Profiles and purposes in Console. The runtime database is authoritative. Saving changes affects the next operation without editing startup files or restarting the process. An in-flight turn, its tool follow-ups and retries retain their original graph and Account identity; each real request obtains the current credential version for that Account.

A Session stores durable Profile identity with its Account incarnation pin, not a label or a permanently frozen revision. Updating parameters or the native model of the same Profile takes effect next turn. The old operation stays fixed and opaque supplier state cannot cross models. Recreating an Account with the same name does not inherit old Sessions or private settings.

Missing or unauthorized explicit selections report an error instead of falling back to deployment chat. Storage lookup failures do not become an absent preference. Unknown configuration commit outcomes retain the original mutationId and query its receipt rather than replaying under another ID.

Administrators pre-bind Console principals to exact IM owners through `ai.personalPrincipals`. Personal Accounts currently support API Keys, encrypted in the Host-owned credential repository; public metadata and model prompts contain no keys. Personal connections permit public HTTPS targets, checked DNS and same-origin HTTPS redirects. Authentication query parameters must use the key form. Host-authored local services remain separate from these personal network rules.

`ai.plan.yml` is seeded automatically when the database is empty on first startup, and can also be reviewed and imported in Console. Legacy configuration and Session presets require reviewed mappings; original data is retained for recovery. See [Services and subscriptions](./providers.md) and [upgrade / version boundaries](./provider-upgrade.md). Local fixture checks, real-provider acceptance and deployment remain separate evidence.
