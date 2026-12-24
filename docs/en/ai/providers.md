---
title: "Model Services and Subscription Accounts"
description: "Manage API keys, OAuth subscriptions, and structured decisions with one Service, Account, and Profile configuration."
---

# Model Services and Subscription Accounts

Zhin stores model settings in the Host database. On first startup, if the database has no model configuration yet, `ai.plan.yml` in the project root is imported automatically as the initial configuration. After that, once you save a change in Console the next call uses the new settings, calls already in flight keep the choice they started with, and the process does not need a restart.

## `ai.plan.yml` quick templates for common vendors

Run `npx zhin setup --ai` to generate the configuration below interactively. You can also copy the matching template to `ai.plan.yml` in the project root and put the key in `.env`:

::: code-group

```yaml [DeepSeek]
# ai.plan.yml (set DEEPSEEK_API_KEY=sk-... in .env)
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
  default:
    service: deepseek
    auth:
      method: api-key
      source: env://DEEPSEEK_API_KEY
profiles:
  daily:
    account: default
    model: deepseek-chat
purposes:
  chat:
    profile: daily
```

```yaml [OpenAI]
# ai.plan.yml (set OPENAI_API_KEY=sk-... in .env)
version: 1
services:
  openai:
    driver: openai
    models:
      gpt-4o:
        id: gpt-4o
        kinds: [language]
        protocol: openai-chat
        input: [text, image]
        streaming: true
        toolCalling: true
accounts:
  default:
    service: openai
    auth:
      method: api-key
      source: env://OPENAI_API_KEY
profiles:
  daily:
    account: default
    model: gpt-4o
purposes:
  chat:
    profile: daily
```

```yaml [Qwen / DashScope]
# ai.plan.yml (set DASHSCOPE_API_KEY=sk-... in .env)
version: 1
services:
  dashscope:
    driver: openai-compatible
    options:
      baseUrl: https://dashscope.aliyuncs.com/compatible-mode/v1
    models:
      qwen-plus:
        id: qwen-plus
        kinds: [language]
        protocol: openai-chat
        input: [text]
        streaming: true
        toolCalling: true
accounts:
  default:
    service: dashscope
    auth:
      method: api-key
      source: env://DASHSCOPE_API_KEY
profiles:
  daily:
    account: default
    model: qwen-plus
purposes:
  chat:
    profile: daily
```

```yaml [Local Ollama]
# ai.plan.yml (local connection without authentication)
version: 1
services:
  local:
    driver: ollama
    options:
      baseUrl: http://127.0.0.1:11434/v1
    models:
      qwen3:8b:
        id: qwen3:8b
        kinds: [language]
        protocol: openai-chat
        input: [text]
        streaming: true
        toolCalling: true
accounts:
  bot:
    service: local
    auth:
      method: none
profiles:
  daily:
    account: bot
    model: qwen3:8b
    parameters:
      maxOutputTokens: 4096
purposes:
  chat:
    profile: daily
```

:::

## Three core objects

- **Service**: which Driver, product, and API address to use, plus that service's model catalog.
- **Account**: one access identity on that service, using an API key (`env://VAR` or a private key stored in Console), OAuth, or a local connection without authentication.
- **Profile**: selects an Account, a native model ID, and generation parameters. One Account can have several Profiles.

Chat (`chat`), summaries (`compaction`), ambient listening (`ambient`), image perception (`perception`), image generation (`image`), Agent roles, and the six kinds of structured decisions are all bound by choosing a Profile; a purpose never copies keys or API addresses. See [Personal Sessions and Model Policy](./model-policy.md).

## Configure in Console

1. **Create a Service**: fill in the Driver's public form; when adding a model, state its protocol, call contract, and capabilities (`input`, `streaming`, `toolCalling`) explicitly.
2. **Create an Account**: save an API key, or start an OAuth login on a Host subscription account (finish authorization on the vendor's page, then paste the final browser callback URL back into Console; Zhin does not start a local callback listener automatically).
3. **Create a Profile and bind purposes**: assign the Profile to purposes such as `chat`. API keys and OAuth tokens are stored in Host-private encrypted records and never appear in Profiles, Sessions, prompts, or ordinary management responses.

## Account sources and Host environment variables {#account-sources}

An account's key comes from one of three sources, each with its own limits:

| Source | Who can add it | May it reference a Host environment variable? |
| --- | --- | --- |
| First-start import of `ai.plan.yml` | The project file (imported once, only while the model configuration is empty) | Yes: `auth.source: env://NAME`, owned by the Host |
| Local command `zhin ai account add` | The Host administrator running `zhin start` in the project (over the local gateway control socket; no Console session or API token) | Yes: any variable, an existing service or a built-in service's official address |
| Console models page | Console users with `agent.configure` | Only a **global owner**, and only variables ending in `_API_KEY`; any service address (official, an existing service, or a custom relay). Reference it as the account source `env://NAME`, or enter `${NAME}` / `${NAME:-}` under "Set key". Other Console users enter keys directly |

Console references to Host environment variables follow two rules:

1. **Global owners only.** A global owner can already view and edit the project's `.env` in the Console, so letting them reference its variables grants nothing new; other Console users (even with `agent.configure`) cannot, or they could use an account to exfiltrate secrets they cannot see.
2. **The name must end in `_API_KEY`.** An account that references a variable sends its value as an API key to that account's service address, and the Host environment also holds database passwords, `ZHIN_CONSOLE_TOKEN`, `GITHUB_TOKEN` and bot credentials. The suffix keeps an unrelated secret from being sent to an arbitrary address by a misconfiguration.

The service address itself is not restricted: a global owner may point a `*_API_KEY` account at a custom address (for example a self-hosted model relay). Both rules are re-checked when a reference is created or renamed, and when the service of an env-backed account changes; refusals carry a clear reason. Key values never appear in responses, logs, audit entries or plaintext database rows.

```bash
zhin ai account list [--json]   # id, name, service, referenced variable names (never values) and status
zhin ai account add --service openai --env OPENAI_API_KEY --name main --test   # a new service is named after its driver (OpenAI); --name names the account and a new service
zhin ai account rename-env main OPENAI_API_KEY OPENAI_PROD_API_KEY [--reauthorize]
zhin ai account test <account id>
```

`test` and `rename-env` take an account id, not a service id; passing a service id is reported as such. These commands run only through the local gateway, are written to the Console audit log (account id and variable names only) and never echo values. `rename-env` also accepts a global owner's Console session (subject to the `_API_KEY` rule).

### Reaching model services through an HTTP proxy {#model-proxy}

When `HTTPS_PROXY` / `HTTP_PROXY` (either case) is set in the environment of the process that starts Zhin, model requests, sign-in and model list refreshes of Host accounts go through that proxy; `https` targets also use `HTTP_PROXY` when it is the only one set. `http`, `https` and `socks5` proxy URLs are supported. After a change, run `zhin stop` and then `zhin start` (`zhin restart` only restarts the instance, which keeps the old environment). An unsupported proxy URL logs a warning and requests connect directly; socks5 user names and passwords cannot contain characters that need escaping.

```bash
HTTPS_PROXY=http://127.0.0.1:7890 zhin start
```

- This machine, LAN IP addresses, host names without a dot (such as `ollama` in Docker) and hosts ending in `.local` or `.internal` are always reached directly. List any other direct host in `NO_PROXY`, for example `NO_PROXY=llm.example.com`.
- With `NODE_USE_ENV_PROXY=1` also set, Node decides by `NO_PROXY` whether the hosts above are reached directly.
- Proxy variables in the project's `.env` have no effect; they must be in the process environment.
- Personal accounts of other owners do not use the proxy: their connections are pinned to the public address that passed the security check.
- On Bun, Bun itself reads these variables: the direct-connection rules above do not apply, so list local model servers in `NO_PROXY`; with only `HTTP_PROXY` set, `https` targets are reached directly, and socks proxies are not supported.

### Account status and connection tests

- An `env://` Host account has no credential record until its first real call; its status reads "environment variable ready (pending first use)" or "environment variable not set" instead of "not authorized".
- "Test connection" on an account sends one minimal chat request that carries a tool (using the profile bound to chat, or the account's first language profile) and shows the outcome (ok / auth 401·403 / rate limit / 5xx / timeout / network) and time; a successful test also activates the credential. The status also shows the latest real call in this process (in memory, cleared on restart).
- Before saving purposes, the Console probes newly bound models the same way; on failure it shows the reason and lets you save anyway.

## Subscriptions and API protocols

| Driver | Authentication | Call contract |
| --- | --- | --- |
| `openai` | API key | OpenAI Chat, Responses, Images |
| `anthropic` | API key | Anthropic Messages |
| `google` | API key | Gemini generateContent, Images |
| `deepseek` | API key | OpenAI Chat |
| `minimax` | API key | Anthropic Messages, MiniMax Images |
| `cloudflare` | API key | OpenAI Chat, Cloudflare Images |
| `ollama` | None or API key | OpenAI Chat |
| `openai-compatible` | API key | OpenAI Chat, Images |
| `codex-subscription` | OAuth | Codex Responses |
| `codex-app-server` | None (the CLI signs in itself) | Official Codex CLI app-server |
| `claude-subscription` (experimental) | OAuth | Claude subscription Messages |
| `opencode-go` / `opencode-zen` | Each product's API key | Decided by the protocol explicitly chosen in the service catalog |
| `antigravity` (experimental) | OAuth | Antigravity generateContent |

Claude subscription and Antigravity: experimental · no vendor support · may violate the vendor's terms · used at your own risk. Codex: OpenAI has not explicitly authorized third-party clients.

**Direct Antigravity onboarding may currently stop at "finish preparation".** After a successful login, zhin still needs a Google Cloud project for the account: it reads the project the account already has and, when there is none, asks the upstream to onboard one. For some Antigravity accounts the upstream refuses this step with the reason code `UNSUPPORTED_CLIENT` (step `onboard-operation`). The Console account status and the attention inbox then show "Model account … is signed in but its preparation failed" with the step, reason code and upstream HTTP status; the `/login/prepare` error body carries `details` (`step`, `reason`, `upstreamStatus`) and a `nextStep` (`set-project-id`). What works is setting your own Google Cloud project ID (`projectId`, a string such as `my-project-123`) on the model service, saving, and finishing the preparation again, or using another way in. zhin does not make up a random project name for you. The reason of a failed preparation is written to `.zhin/runtime-failures.json`, so it is still shown after an instance restart, marked as recorded before the restart, until the next successful preparation.

### Codex CLI (app-server) {#codex-app-server}

The `codex-app-server` driver runs the official Codex CLI as `codex app-server` (stdio JSON-RPC). The CLI owns login and tokens (`~/.codex`); zhin never reads, copies or refreshes tokens and never calls chatgpt.com directly.

1. The owner runs `codex login` (ChatGPT sign-in) once on the machine that hosts zhin; `codex login status` must report logged in.
2. Add the service below with auth method `none`.

```yaml
# ai.plan.yml
version: 1
services:
  codex:
    driver: codex-app-server
    options:
      command: codex          # or an absolute path, e.g. /opt/homebrew/bin/codex
      maxConcurrency: 2
    models:
      gpt-5.6-sol:            # an id returned by codex model/list
        id: gpt-5.6-sol
        kinds: [language]
        protocol: codex-app-server
        input: [text, image]
        streaming: true
accounts:
  owner:
    service: codex
    auth:
      method: none
profiles:
  daily:
    account: owner
    model: gpt-5.6-sol
purposes:
  chat:
    profile: daily
```

How it works: zhin lazily starts one long-lived `codex app-server` child (restarted with backoff) and maps each zhin session to one Codex thread. Threads run read-only, `approvalPolicy: never`, no network, in an empty temp directory; every approval request is declined and shell/plugin/browser features are disabled, so Codex's own shell/file/network tools are unavailable.

**Tool calls**: zhin's tools are passed to Codex as dynamic tools (`dynamicTools` on `thread/start`, an experimental app-server API; zhin declares `experimentalApi` itself). When the model calls a tool, the provider returns it to zhin's agent loop as `toolCalls`; zhin executes it, so role permits, high-risk confirmation and tracing apply as usual, and the next request carries the result back into the same, still-open Codex turn. The turn is held open for at most `toolResultTimeoutMs` (default 10 min, including user confirmation) and is then abandoned with the call refused. If the tool set changes, the conversation moves on, or the process restarts, a new thread is started with the earlier tool activity rendered into its context. Calls without a session key get no tools. Set `tools: false` for Q&A only. When not logged in the error tells you to run `codex login`; usage limits map to the quota error so purpose fallbacks still work.

Compliance: official CLI plus the owner's own ChatGPT account, personal use only. Under OpenAI's "Sign in with ChatGPT" terms, requests must come from the user's own runtime; do not share one subscription across multiple users, rotate accounts, or pool them.

## Calling from a plugin

When a plugin needs to call a model directly, get a client bound to the current execution scope through `aiInferenceClientToken`:

```ts
import { command } from 'zhin.js/command';
import { aiInferenceClientToken } from '@zhin.js/ai/provider';

export default command({
  description: 'List available model profiles',
  async execute(context) {
    const models = context.use(aiInferenceClientToken);
    const profiles = await models.list({ kind: 'language' });
    return profiles.map(profile => profile.label ?? profile.reference.id).join('\n');
  },
});
```

The Host binds the client to the real execution scope of this call and closes it automatically when the command or tool ends. Use `generate` when you need a single model result; a streaming output must be fully consumed or closed explicitly. See [Upgrade and migration](./provider-upgrade.md).

::: details Runtime resilience and credential state constraints

- **Catalog and capability declarations**: a model's name does not prove it supports images, tools, or streaming. Refreshing the catalog is a manual action, and an upstream model ID it returns must still have its capabilities confirmed before joining the usable catalog. One Service can have several Accounts; a failed request never switches to another Account or model automatically.
- **Experimental integrations and protocol details**: Console shows only a short marker for experimental integrations and the necessary notice when you open the details or log in. OpenCode Go and OpenCode Zen are services that each use their own product API key; check plans, models, and applicable scenarios against each product's terms, and do not apply the conditions of the Free product. An Anthropic API key and a Claude subscription, and a Gemini API key and Antigravity, are separate services and authentication identities. After an Antigravity login, the read-only profile and project preparation can be retried on its own without replaying the token exchange that already succeeded. Antigravity has measured evidence of implicit cache hits; this round does not claim native explicit cache CRUD for it. The Google Driver's explicit cache keeps the existing content fingerprint and catalog mechanism; a change of configuration, Account incarnation, model/protocol, or Driver isolates the state, while an ordinary token refresh does not make it switch accounts.
- **Sampling parameters and output limits**: Codex accepts neither temperature nor an output token limit, so its Profile form does not offer those fields; explicitly submitting an unsupported parameter is an error and is not dropped silently. Summaries, ambient listening, and approval no longer write hidden temperature or output limits; the selected Profile decides the parameters. When the generic SDK has no explicit output limit, the existing effective budget applies: the limit the model catalog declares, otherwise 8192. This is an execution default and is never written as an explicit Profile value.
- **Credential expressions and personal connection boundaries**: a Host administrator may enter a single complete `${AI_API_KEY:-default}` or `${AI_API_KEY:=default}` in an Account's "Set API key" password field. The expression is stored only in the private encrypted credential and expanded through the Host environment store only at actual authorization time; personal accounts cannot read the Host environment. The personal management page supports personal API key connections, allowing only public HTTPS targets and same-origin redirects (services the Host itself manages, such as a local Ollama, are not subject to this). Account ownership is decided by the real identity an administrator bound in advance, not by an owner claim in the request body.
- **Import idempotency and state machine**: dictionary keys in an import document are readable aliases, not database account identities. Updating an existing resource uses the explicit bindings the preview provides; a new resource created with the same name after deletion does not inherit the old Account, Session, or private settings. When a result is unknown, keep the mutationId and look it up instead of replaying with a new ID.
- **Structured decisions and SDK version**: structured decisions use `decision` Profiles, selected separately for `skills`, `tools`, `memory`, `agents`, `approval`, and `ambient`; `off` sends no request, `shadow` only records evidence, and only `active` hands the decision to the business module to apply. A plain `evaluate` returns only the real Choice / Score / Noul, never invents a probability, and does not treat a legitimate abstention as a failure. The minimum `ai` version is `^7.0.35`, used for the first-content-chunk timeout.
:::
