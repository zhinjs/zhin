# @zhin.js/harness

## 1.1.7

### Patch Changes

- ddeea51: Overhaul ephemeral subagent (`delegate`) collaboration: support solo-agent self-delegation without bloating non-collaboration tool schemas, fix `isEntryActor` handling for `#worker` actors, inherit public and own skills in child turns, strip outbound peer collaboration tools from self workers, add `worker`, `role`, and `tools` parameters to `delegate` with cross-turn plain-text session persistence, and raise `MAX_AGENT_REPLY_CHARS` to 8,000.

## 1.1.6

### Patch Changes

- 4dd97a6: Make the per-turn database work of the Agent independent of how much history is stored: the tables each AI turn looks up (`engagement_events`, `agent_sessions`, `agent_messages`, `agent_summaries`, `ai_user_profiles`, `ai_user_relations`, `ai_session_profiles`) get the missing indexes at startup, and the engagement journal and session store no longer repeat reads they already have the answer to.

  Several instances sharing one PostgreSQL / MySQL database can now start at the same time while an index is still missing. A custom `AgentSessionRepository` must refresh `updated_at` in `setActiveLeafMessageId`, as the built-in ones do.

## 1.1.5

### Patch Changes

- 88d7184: Fix native LLM stream timeout cancellation, harness/budget memory leaks, recursive outbound leak inspection, idle session archiving, approval queue abort handling, and orphan tool result repair.

## 1.1.4

### Patch Changes

- 73c5227: Collaboration summaries keep the stable code behind a stop (`reasonCode`, and `code` on each escalation), the Workroom Catalog RPCs answer `workroom_catalog_unavailable` when the runtime provides none, and `/api/logs/stats` adds `recentErrors` for the same 24-hour window as the attention item `logs.errors` (#1250, #64).

## 1.1.3

### Patch Changes

- fa908f4: AI architecture redesign (Phases 1–6) and production runtime fixes:
  - **Native 4-protocol LLM engine (`@zhin.js/ai`)**: hardened OpenAI Chat/Responses, Anthropic, and Gemini protocol handling; refactored into 4 pluggable `LlmProtocolDriver` modules with unified `ProtocolDecoderSession`, structured `WireHook` (Codex/Antigravity zero-clone/zero-reencode), Anthropic native `synthetic_tool` structured output, `NormalizedProviderError`, 4-provider `CachePlanEmitter` (including Gemini `systemInstruction` stable/dynamic split and OpenAI `prompt_cache_key`), `toolChoice: 'none'` on answering steps, and append-only tool ordering.
  - **Cache-First prompt, capability slimming & compaction loop (`@zhin.js/agent`)**: deferred collaboration tools (0 resident in casual chat) and decoupled `platforms` eligibility from auto-pinning; added `use_capability`; removed Anthropic serial tool-call restriction; compacted outbound JSON schema & omitted empty placeholders; moved master-scoped `§11_bootstrap` and schedule timestamps to L3 dynamic tail; enabled prompt cache on Google & DeepSeek; wired `ContextBudgetCoordinator` to close the 8k–90k history window compaction gap with `previousSummary` and plain-text assistant history projection; introduced authoritative `ResolvedModelDescriptor`.
  - **Unified Turn Pipeline, Suspension & Durable Orchestration (`@zhin.js/agent`, `@zhin.js/harness`, `@zhin.js/a2a`)**: added first-class `WorkingModeSpec` 5-stage `TurnPipeline`, lane-releasing `TurnContinuationStore` with silent expired-prompt cleanup, durable `AgentTask` (A2A 6-state) `TaskSupervisor` decoupled from foreground `rootTurn.signal`, CAS `Board`, Barrier `Join`, cross-layer `input-required` bubbling, cascade cancel, boot recovery, and 5 orthogonal collaboration primitives; fixed remote actor `ALL` authority escalation in `@zhin.js/harness` to enforce monotonic attenuation; implemented `PeerDirectory`, standard outbound `A2aHttpTransport` with `X-Zhin-Call-Stack` loop guard, and `PersistentA2aTaskStore` in `@zhin.js/a2a`.
  - **Orthogonal AI config & CLI (`@zhin.js/agent`, `@zhin.js/cli`)**: added Layer 1/2 `OrthogonalAiConfig` schema with lossless `normalizeAiConfig`/`expandOrthogonalAiConfig` compatibility, `zhin ai migrate-config`, and fixed `zhin build --aot` pnpm workspace nested `node_modules` symlinking & root `package.json#imports` preservation.
  - **Gateway & HTTP performance (`@zhin.js/gateway`, `@zhin.js/host-http`)**: cached `PluginManagementWorkflow` config path/YAML reads and `NodePackageResolver` / `RuntimeSnapshot` declarations to eliminate $O(N^2)$ inspect overhead; fixed `GET /logs` fallback pagination to apply `.limit(offset + pageSize)` and select only `'source'` with short TTL cache when `q` is empty.

## 1.1.2

### Patch Changes

- 1641406: **识图与委派媒体（审查跟进）**：委派只在明确要求时附带原始媒体，识图每次请求单独计数（#1250）。

  - `ask` / `delegate` 新增可选参数 `attach_media`（默认 `false`）：只有委派方明确要求时，用户本回合的原始图片 / 视频 / 文件才随请求交给对方 Agent。每个 Agent 每个根回合最多收一次，每个根回合合计最多 8 项、20 MiB，不再占用根回合的 `inspect_image` 识图额度；同一项在本根回合的多次委派之间只下载 / 读盘一次，已知大小放不下的项不先下载，没交出去的项不留缓存；语音不交，入口 Agent 不收。子回合失败或被取消（包括在读取媒体时被取消，此时不再等读取完成）时附带作废、名额退回，同一 Agent 重试仍能拿到。请求了却没附上（对方模型不收该类型、已附带过、超出上限、读不到、对方是入口 Agent）时，`ask` / `delegate` 的工具结果注明 `[Media not attached to …: 原因]`。有识图描述的协作回合，框架说明会提示可以用这个开关。`@zhin.js/harness` 的 `ask` / `delegate` 邮件体与 `SendRequest` 相应多出 `attachMedia`。
  - 识图预处理按请求逐次上报：备用链上每个候选的每次请求各记一次调用（provider 为服务 id、模型、结束原因 `stop` / `error` / `aborted`、用量），失败、取消时正在进行的请求也记。失败、取消或供应商没回报用量时，配额按估算扣，trace / `[ai.usage]` / `agent_usage_calls` 把这次的 token 标为未上报（`?` / `NULL`），不再当成供应商数字；识图成功但没有用量时也算一次调用。回合在识图进行中被取消时，已发出的请求按上报用量（没有上报的按估算）扣配额（只扣一次）。`inspect_image` 对本机图片的识图同样逐次计数（取消时已发出的请求也记）。识图描述的 `provider`（trace `media[].provenance`）与该请求在 `model_calls` 里的服务 id 一致。`zhin trace` 把没有上报用量的调用的输入 / 输出显示为 `?`，合计注明「含估算」。`MediaPerceptionPort.describe()` 多一个可选的逐次回调参数，`MediaPerceptionFailedError` 的 `provider` / `model` 换成 `calls`；包根新增导出 `MediaPerceptionCall` 类型与 `MediaPerceptionFailedError`。
  - 拒绝原因更准：本机路径超过上限（即使没声明大小）记 `too_large`，类型不符记 `mime_mismatch`，出站 path 同样区分；平台引用缺引用键 / 解析器或解析失败走统一的 `inbound_media_rejected`（`unmaterialized_platform_reference`）；解析器判定失败时，占位与回合结局保留解析器的具体码。委派附带媒体被拒时，日志同样带根回合的 `scene` 与消息 id。
  - trace 里的识图描述与识图服务 / 模型去掉终端控制字符，`zhin trace` 输出不会被描述里的 ANSI / OSC 序列操控。
  - 用量存储改在回合的错误处理内读取：租约失效时照常结束并保存 trace。

## 1.1.1

### Patch Changes

- 5027ab1: 委派结果写入日志期间，协作不再被提前关闭（#1250 第 40 批审查）：

  - 原先回传委派结果时，先把请求从「未完成」里移除，再等日志写完才投递结果。
  - 这段等待中，如果入口 Agent 正好处理完上一条结果，协作就会因「没有待跑回合、没有未完成请求」被关闭。
  - 后一条结果因此丢失，人看不到「另有 N 项后台任务没有完成」。
  - 现在请求一直算作未完成，直到结果投递出去。

## 1.1.0

### Minor Changes

- a460a46: `EngagementGraphView` 新增可选方法 `outstanding(mailId)`：某封 ask / delegate 是否还在等结果（#1250 第 21 批，协作工具据此避免对同一项委派重复 `ask`）。
- 2ab7fb9: 协作 id 跨重启唯一，并修复 `zhin trace --engagements` 读错数据库（#1250 第 35 批）。

  - `engagement-id-reused-across-restarts`：Engagement、信件与预算授权 id 原先是每次启动从头计数的 `m1`、`m2`……（授权 `g1`……），重启后重复，一个 `engagement_events` id 下混进几次重启里互不相干的协作（Workroom `?engagementId=m17`、`zhin trace --engagements` 都会混在一起）。现在 id 形如 `m-<运行 id>-<序号>` / `g-<运行 id>-<序号>`：运行 id 在每次实例启动时由启动时间（base36）加随机字符生成，Agent 的 Harness 与预算账本共用同一个运行 id。id 对 Console 协议、Workroom 与 CLI 仍是不透明字符串，格式没有对外约定。`@zhin.js/harness` 新增 `createRunId`、`createRunScopedIdFactory`、`isLegacyCounterId`，`createHarness` / `InMemoryBudgetLedger` 未传 `newId` / `idFactory` 时也改用运行 id。
  - 一次性数据迁移：新增 `migrateEngagementEventIds`（标记表 `engagement_event_migrations`），只由实例在启动后于后台执行，把同一个旧 id 下的记录按 `seq` 顺序、在每条 `engagement_opened` 处拆成各自的 Engagement，换上新 id，并改写记录里的信件 id（`mailId`、`rootMailId`、`causationId`、`mails` 等）、授权 id（`grantId`、`rootGrantId`、`parentId`）以及协作之间的 `carriedBy` 引用。分批执行，每批一个事务、按主键读写：读者看到的每个旧 id 要么完整未拆、要么已全部拆完；每批核对行数，不丢行；中途停止或崩溃时已提交的批次保留，下次启动接着做；全部完成后写标记，之后再运行是空操作。迁移不阻塞实例启动（大表在远程数据库上可能超过网关的就绪超时），进行中协作日志照常读写。只含一次协作的旧 id 不变。支持 SQLite、MySQL、PostgreSQL（与协作事件日志相同）；失败只记日志，下次启动重试。`zhin trace` 等 CLI 只读：不执行迁移、不建也不写标记表；库里还有未拆分的旧 id 时照常展示，并在标准错误输出提示「旧版协作记录尚未拆分，重启实例后会自动整理」（先查标记，有标记就不再检测）。Console SQL 不能写这张标记表。
  - `trace-engagements-crash` 复测：1.5.0（2cf215e0）里 CLI 仍把数据库 Host 直接交给日志，修复在第 21 批（a460a46f0）才合入、晚于 1.5.0，当前版本已不再报 `this[#db].select is not a function`。另外修复 `zhin trace --engagements --cwd <dir>`（以及 `zhin usage report` 的服务名查找）把相对的 SQLite 路径按当前目录解析、打开一个新的空库的问题：现在按项目根目录解析，与网关一致（绝对路径、`:memory:` 与 `file:` URI 原样使用）；数据库文件不存在时（拼错的 `filename`、从未启动过的项目）CLI 不再新建空库，而是报告无法打开。`zhin trace --engagements <id>` 与 `zhin trace <id>` 都优先精确匹配，再按前缀匹配。
  - 文档（第 33 批的无人值守自动审核）：`execApprovalMode` 默认就是 `auto`，所以定时任务等无人值守回合里需要审批的工具默认交给审核 Agent 判断；不想要时设 `ai.agent.execApprovalMode: ask`（人工审批），无人值守时这些调用直接拒绝（没有只关掉无人值守审核的单独开关）。只要 `confirmHighRisk` 保持默认的 `external_content`，任何模式下读取外部内容之后的高危动作在无人值守时一律拒绝，审核 Agent 也不能放行。`docs/ai/index.md` 示例里把默认值误写成 `ask`，已改正。

### Patch Changes

- e929d34: #1250 第 26 批：协作被守卫冻结后，`send` 的拒绝原因改为 `collaboration for this engagement has stopped: …`，不再写「paused for the human to decide」（冻结的协作无法由人恢复）。

## 1.0.1

### Patch Changes

- 3a8504b: ADR 0048 Agent Harness (H1–H2): new `@zhin.js/harness` package (attenuated authority, conserved budgets, guard kernel, engagement journal, mailbox). Live turns now collaborate with other agents through the `agents` / `ask` / `delegate` / `tell` / `cancel_delegation` / `escalate` tools instead of `spawn_task`; `agent.json` gains `collaboration: { contacts, accepts_from }`. The sub-agent runtime, deferred workers, detached tasks and their config fields are removed.
- d3a297d: ADR 0048 H3 (PR-1): mailbox inbox policies. `MailboxKey` gains `lane` (a mail's `lane`, default its engagement), and `BatchPolicy` is replaced by `InboxPolicy { onPost, ready, staleOf }` with an injectable clock and timer, queue TTL, `cancelSender`, and a turn control (`markDelivered` / `markActed` / `staleCheck`, admission facts) passed to the runner. `MailBody.human` gains optional `senderId` / `senderName` / `plainText` / `mergeable` / `live` / `isMaster` / `isStop` markers. New `createInboxPolicy` ports the admission, queue, merge-window, stale-reply and danmaku semantics of `TurnAdmissionGate`. It also adds the merged-turn helpers `participantsOf`, `firstHumanPrincipal` and `mergedAuthority`. The IM runtime is not switched over yet.
- c563f3b: ADR 0048 H3 PR-2: every IM / ZhinAgent turn is a Mail turn of a long-lived host Mailbox. Same-session admission (#725), the ADR 0038 merge / danmaku windows, stale-reply checks and supersede are now the harness inbox policy; scene-event wakes post one event Mail on the scene lane. The mid-turn delivery API is `harness.deliver` (`open` is the same call). `TurnAdmissionGate`, `InboundTurnQueue` and `harness.attach` are removed.

  **Breaking config rename:** `ai.agent.inboundQueue` is now `ai.agent.mailbox` (same `groupMode` / `ttlMs` / `maxQueuedTurns` / `merge` / `live` fields; `coalesceWindowMs` is dropped). A config that still sets `ai.agent.inboundQueue` fails startup validation with a migration message.

- 6163abc: Complete ADR 0048 (Agent Harness H4 & H5): migrate multi-Bot Venue routing, floor control, and visibility projection (`visible | summary | backstage`) into `@zhin.js/core/venue`, add shared Engagement blackboard (`board_read` / `board_write`), `follow_up`, `collaboration.budget`, Engagement Journal persistence/compaction, `zhin trace <engagement>` collaboration graph, Console engagement routes & UI, and A2A Remote Mailbox transport (`A2AMailboxTransport`), and remove `@zhin.js/workroom` and legacy `five-agent` orchestration.
