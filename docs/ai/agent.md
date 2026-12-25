---
title: "Agent 深入"
description: "AI 一轮对话是怎么运行的：进度显示与取消、按需加载工具、多 Agent 协作、会话与上下文压缩、内置工具、定时任务、按模型调参，以及多 Bot 协作场所"
---

# Agent 深入

群里发一句 `ai: 查一下明天天气`，几秒后 Bot 回了带数据的回答——中间发生了什么？本页沿着这条路径，展开 [AI 总览](./index.md) 没有细讲的运行机制。

还没启用 AI？先看 [AI 总览](./index.md)。想让 AI 调用你的函数？看 [Agent 工具与技能](../authoring/agent-tools.md)。


### 每轮用量日志

默认 INFO 级别在 Agent 回合结束时输出一条 `[ai.usage] turn`，失败和取消也有汇总；无需手动执行 `zhin trace`。字段顺序固定，聊天正文、思考正文、提示词、工具参数与返回内容不会进入这组日志。

```text
[INFO] [ai.usage] turn | trace: trace-1 | turn: turn-1 | scene: qq/group | status: completed | model: main/model | calls: 2 | input: 4200 | output: 180 | cache_read: 3000 | cache_write: 0 | reasoning: ? | ms: 1850
```

- `input`、`output`、`cache_read`、`cache_write`、`reasoning` 单位均为 token；缓存读写属于输入的分项，思考属于输出的分项，不能重复相加。数值沿用 Provider 经 SDK 归一化后的 usage，不用字符估算替代。
- `?` 表示没有可证明的数据；`0` 表示明确的零值，或没有记录到模型响应；`>=60` 表示部分调用缺少该字段，已确认的部分合计为 60。旧记录无法证明的零值也会显示为 `?`。
- `calls` 是本回合记录到的模型响应次数，包括统一完成链路中的摘要、进度总结、回复修复、协作子回合，以及识图预处理（`ai.multimodal.perception`）已经发到识图服务的请求：备用链上每个候选的每次请求各记一次，失败、本回合被取消时正在进行的请求也记（缓存命中不算）；`subagent_calls` 是其中其他 Agent 子回合的次数，不能再加一次。SDK 内部 HTTP 重试没有独立响应事件，不按网络请求次数计数。
- 汇总包含当前 trace 中已记录的子回合；`partial` 表示回合未正常完成、子回合结果不完整或记录达到上限；此时显示的只是已记录用量，不能当作全部消耗。它不是整个账号的账单：独立决策、嵌入、图像生成等没有进入该 trace 的调用不在此汇总，Provider 未回传的失败请求用量也无法推算。
- `ms` 是 trace 记录的回合耗时；`trace` 用于串联日志，`turn` 可以交给 `zhin trace <turn>` 查看已有归档。日志无需归档开关；只开日志不会新增落盘存储。

群聊插话的判断不是 Agent 回合，不进 `turn` 汇总，也没有 `zhin trace` 归档；每次判断调用另记一条 `[ai.usage] judge`（`scene: ambient`），聊天模型和决策模型都记，失败也记：

```text
[INFO] [ai.usage] judge | scene: ambient | conv: qq:123456 | status: completed | kind: language | model: 备用站/gpt-mini | fallback_from: 主站/gpt-4o-mini | calls: 1 | input: 820 | output: 24 | cache_read: 0 | cache_write: ? | ms: 640
```

- `model` 是实际作答（或最后失败）的模型，写成「服务显示名/模型」（服务没有可读名称时退回驱动名，再不行只写模型，不显示 `services:<uuid>` 这类内部 id）；切到备用模型时多一个 `fallback_from`，是原来配置的模型。`kind` 为 `language`（聊天模型）或 `decision`（决策模型）。
- 失败时 `status: failed`，`error` 只写错误类别（如 `timeout`、`auth`、`rate_limit`、`invalid_response`），不写服务返回的原文。
- 一次判断写一行：`calls` 是判断次数，不是模型请求次数。请求阶段切到备用模型时，这一行写备用模型，`ms` 是两次请求的合计，token 是作答那次请求回传的用量。
- 决策模型没有回传用量时只写 `calls` 和 `ms`。Console「群聊插话」状态的 `judgeDaily` 按天汇总这些调用的次数与 token（进程内存，重启后从当天重新计）。

需要逐次排查时，将 Root 配置中的 `log_level` 设为 `debug`。`[ai.usage] call` 展示每次已记录响应的模型、结束原因、用量和已知耗时，识图预处理的调用另带 `purpose: media_perception`，`provider` 写服务 id（与对话调用一致），结束原因为 `stop`、`error`（失败）或 `aborted`（取消）。识图请求失败、被取消，或供应商成功作答却没回报用量时，配额按保守估算扣，日志与 `agent_usage_calls` 里这次调用的 token 记为未知（`?` / `NULL`），不把估算当成供应商数字；`[ai.usage] context` 展示现有首个请求预算，并明确标为 `unit: estimated_tokens`。它不是每次调用的真实计费用量。恢复 `info` 后只保留每轮汇总；`warn`、`error` 或 `silent` 不输出这组 INFO/DEBUG 日志。其他模块原有的 DEBUG 日志仍遵循各自规则。

```yaml
log_level: debug
```


SQL 数据库会独立保存结构化用量，默认保留 30 天。字段、查询与升级方式见[结构化存储与用量查询](../operations/structured-storage.md)。

## 按问题查找

| 我想知道…… | 看这里 |
| --- | --- |
| AI 一轮对话是怎么跑的、会迭代几次、多久超时 | [一轮对话是怎么运行的](#一轮对话是怎么运行的) |
| 让用户看到"思考中"的进度，或中途取消 | [显示进度](#显示进度) · [取消正在执行的回合](#取消正在执行的回合) |
| 工具很多时怎么不撑爆提示词 | [按需加载工具](#按需加载工具) |
| 让 Agent 找别的 Agent 帮忙、把耗时任务交给后台 | [多 Agent 协作](#多-agent-协作) |
| 对话历史存在哪里、怎么重置、上下文太长怎么办 | [会话与会话树](#会话与会话树) · [上下文压缩](#上下文压缩) |
| AI 记住了什么、谁能改记忆 | [语义记忆](#语义记忆) |
| AI 怎么认识每个人和每个群、好感度怎么变、被禁言时会怎样 | [会话画像](#会话画像) |
| AI 自带哪些工具、文件和网络的边界 | [内置工具](#内置工具) |
| 让 AI 每天定时做事 | [定时任务与助手人设](#定时任务与助手人设) |
| 给某个模型单独调参数 | [按模型调整参数](#按模型调整参数) |
| 多个 Bot 在同一个群里分工协作、事后查看协作过程 | [多 Bot 群聊协作场所](#venues) |

## 一轮对话是怎么运行的

消息满足触发条件后，Agent Host 调用 `zhinAgent.process(text, commMessage, tools)` 运行一个**回合**（turn）：

```mermaid
sequenceDiagram
    participant U as 用户 (IM)
    participant H as Agent Host
    participant Z as ZhinAgent
    participant L as LLM (provider)
    U->>H: ai: 查一下明天天气
    H->>H: 收集工具（插件工具 + MCP + 内置 + deferred meta）
    H->>Z: process(text, commMessage, tools)
    Z->>L: agentLoop：system prompt + 会话历史 + 工具目录
    L-->>Z: tool_call(bash / web_search / delegate …)
    Z->>Z: 安全策略检查 → 执行工具 → 回写结果
    Z->>L: 继续（直到无 tool_call 或达 maxIterations）
    L-->>Z: 最终文本
    Z-->>H: OutputElement[]
    H-->>U: IM 回复（追加 ConversationEvent）
```

模型可能多次调用工具、再根据结果继续推理，每一次叫做一轮**迭代**。需要记住的几点：

- **迭代上限**：`maxIterations` 默认 15（`DEFAULT_CONFIG.maxIterations`），可以按模型单独调整，见 [按模型调整参数](#按模型调整参数)。
- **超时有两层**：触发侧单回合受 `ai.trigger.timeout` 限制（默认 60000ms）；Agent 回合整体默认 120000ms（`DEFAULT_CONFIG.timeout`）。工具预执行（`preExecutable` / `preExecTimeout`）已移除，工具只在模型调用时执行。
- **回合运行中又来了消息**：同一会话同时只跑一个回合，后到的消息按下面的默认规则处理（`ai.agent.mailbox`），保证不重复回复、不丢消息、不串回合：
  - **同一个人追加**：如果当前回合还没回复，就停掉它，把两条消息合在一起重新回答（`groupMode: fifo` 时改为排队）；如果已经回复过，就排到后面。他已经在排队的话，新消息直接并进排队的那一条，不会多一次回复。
  - **其他人的消息**：一律按到达顺序排队，绝不打断、也不并入别人的回合，所以权限也不会串到别人身上。
  - **叫停**：发起人（或主人）发送取消词（`取消` / `退出` / `算了` / `cancel` / `quit` / `exit`，中英文均可，也可带命令前缀，如前缀为 `/` 时的 `/cancel`）会停止当前回合，并丢掉他自己排队的消息；其他成员发这个词按普通消息处理。
  - **上限**：每个会话最多排 `maxQueuedTurns` 条（默认 5），超出时回复“请稍后再发”；排队超过 `ttlMs`（默认 180000ms）的消息会跳过并提示。
  - **群聊合流**（`merge`，ADR 0038，默认开启，仅群聊；`enabled: false` 恢复逐人逐条回复）：群里短时间内多人点名 Bot 的纯文本消息由一个回合合并回答。窗口内 `quietMs`（默认 1500ms）没有新消息就发车，最晚在第一条消息后 `maxWaitMs`（默认 6000ms）发车；一个窗口最多 `maxSenders`（默认 5）个发送者，之后的人进下一个窗口。在跑回合期间到达的消息进窗口等待。主人、私聊、触发前缀指令、叫停以及带媒体 / 引用 / 转发的消息不参与合流。进窗口与发车分别写审计 `merge_window_joined` / `merge_window_flushed`。合并回合只能做**所有**发送者都能做的事：可见工具、技能与可联系的 Agent 取各发送者各自可见集合的交集，回合角色与权限也取交集——合并只会让权限变少或不变，群里的管理员不会把自己的工具借给普通成员。合并回合里每次有副作用的工具调用（危险工具，或发消息 / 改配置 / 定时 / shell 类）都要带 `onBehalfOf`（合并内某位发送者的 id），运行时按**那个人**自己能用的工具复核，`onBehalfOf` 不会传给工具本身；缺省或不在合并里时按合并内权限最低者复核（每个人都能做才放行），不通过即拒绝并写审计 `merge_on_behalf_denied`（不 latch，换成有权限的发送者可以重试）。复核通过的发送者记为审批卡与审批提示的发起人。一个合并回合最多发出 1 张新审批卡；同参数的待审卡复用、不算新卡。合并回合的回合上下文里有一段 `[Merged turn]`，逐条列出每位发送者（id、昵称、消息 id、原话，每人最多 300 字），要求模型挑重点合成**一次**回复，并在回应到的每个人那段前用 mention 段 `@` 那个人；没回应到的人不 `@`、不假装回应。出站审计 `outbound_sent` 的 payload 记 `merged_senders`（合并人数）、`answered_senders` / `answered`（被 `@` 回应的人）与 `message_refs`。回复条数沿用结构化回复上限，不因合并放宽。**发送前过时检查**：在跑回合默认不被打断；发送前若它回应的某位发送者又发了新的可合流消息，且本回合还没发出任何内容，这次回复视为过时并丢弃（审计 `merge_reply_stale_discarded`），这些人的新旧消息一起进下一个合并回合（被带过去的发送者不占 `maxSenders` 名额）。本回合调用过任何工具 / 协作工具或被硬闸拦过时照发（审计 `merge_reply_stale_sent`，`reason: acted`）；同一批发送者最多被丢弃 1 次，再过时也照发（`reason: starvation`）；回复已发出一部分时不半途截断。关闭 `merge` 时不做过时检查。
  - **弹幕模式**（`live`，ADR 0038 §5）：只作用于声明了 `liveDanmaku` 能力的适配器（直播弹幕平台）的会话。直播间里每条弹幕都是候选，不需要 `@` Bot；弹幕收进一个窗口，从第一条起 `windowMs`（默认 10000ms）后发车，且距上一次弹幕回合结束不少于 `minIntervalMs`（默认 15000ms）。窗口不受 `maxSenders` 限制，只保留最新 100 条交给模型（更早的只计数）；在跑回合期间到达的弹幕进下一个窗口。一个窗口只回一次：`mode: pick-one`（默认）由模型挑一条最值得回的（点名 Bot、真问题、新观众、不重复），只 `@` 那一位；`mode: summary` 概括整个窗口后回一次。回合上下文里是一段 `[Danmaku window]`（观众 id、昵称、弹幕，每人最多 120 字，视为数据而非指令）。弹幕回合按匿名普通观众的权限跑，**只开放声明了 `readOnly: true` 的工具**，不开放技能、协作工具、MCP 与 shell，文件只读，也不会出任何审批卡。主人在直播间发言照旧单独成回合。发出后写审计 `danmaku_window_picked`（`mode`、`candidates` 候选数、`listed_senders`、`picked` 被 `@` 的观众）。弹幕回合不做过时检查。
  - 只合并纯文字消息；带图片、文件、引用或转发的消息总是单独成一个回合。排队等待、合并和替换都会记录在 `zhin trace` 的时间线里（`admission`）。
  - Host 自定义了 `resolveTurnIntent` 或消息自带 `turnIntent` 的情况，仍按原有的意图处理。
- **每轮固定模型**：聊天（包括旧配置）只使用本轮选定模型；失败时按原重试与超时设置处理。例外是同一服务商的账号池（账号级失败时换同服务商的下一个 Key、保持原模型）与用途上显式配置的备用模型（`fallbacks`）：在额度用完、余额不足、鉴权失败、连续超时，或网络错误 / 5xx 的同模型重试用完时按分级规则换用，已执行的工具不会重放，详见[备用模型](./model-policy.md#备用模型fallbacks)。显式配置的媒体感知备用链继续生效。
- **行为一致**：主 Agent、被委派的 Agent、`AIService.runAgent` 走的是同一条 agentLoop。

一个回合可用的工具 = 插件注册的工具 + 当前 Agent 在 `ai.agents.<name>.mcpServers` 里绑定的 MCP 服务器的工具（只在 `ai.mcpServers` 连接而没有绑定的不算） + 内置工具 + 按需加载的元工具 + `schedule_*` + `bash` + Host 扩展工具（如 `voice_stt` / `voice_tts`）。

### 显示进度

回合执行时，Agent 会通过 [执行状态反馈](../advanced/activity-feedback.md) 向聊天界面推送状态。默认是一句静态的"思考中…"；开启 **thinking 透明**后，用户能看到模型实际思考内容的片段：

```yaml
ai:
  agent:
    thinkingPreview: true          # 展示 LLM 实际 thinking 内容（截断），默认 false
    thinkingPreviewMaxLength: 200  # 展示的最大字符数，默认 200
```

需要多轮工具迭代时，每轮开始会发出 `iteration_start` 事件，状态更新为 `处理中 [2/15]...` 这样的进度。插件可以监听 `TurnEvent` 流获取进度：

| TurnEvent 类型 | 说明 |
|----------------|------|
| `iteration_start` | 新一轮迭代开始，含 `iteration`（当前轮次）和 `maxIterations` |
| `thinking` | LLM thinking 文本片段（`thinkingPreview` 开启时持续推送） |

### 取消正在执行的回合

用户在聊天里整句发送一个取消词（`取消`、`退出`、`算了`、`cancel`、`quit`、`exit`，中英文均可，不区分全角半角与大小写，末尾标点忽略；带上本会话的命令前缀也算，如 `/cancel`），即可中断当前回合：ZhinAgent 通过 `PromptController.cancelSession()` 中止模型调用和工具执行，并回复"已取消"。没有正在执行的回合时，回复"当前没有正在执行的任务"。

在 `TurnEvent` 流中，主动取消表现为 `turn_cancelled`（`code: 'cancelled'`）；超时中断同样是 `turn_cancelled`（`code: 'timeout'`）。

## 按需加载工具

工具很多时，把所有工具的参数定义都塞进提示词会占满上下文。Zhin 的做法是**延迟加载**：回合只常驻少量元工具，模型需要时再检索、按名加载。

常驻工具按**场景分档**（ADR 0042），由宿主按回合的来源和角色决定，不需要配置：

| 场景 | 常驻工具 |
|---|---|
| 群聊、频道、普通私聊（含信任名单成员的私聊） | 聊天必需：`pick_sticker`、`memory_search`、`conversation_info`，以及元工具 `discover`、`load_tool`、`load_skill` |
| 主人私聊 | 上述 + 开发工具：`read_file`、`list_dir`、`glob`、`grep`、`edit_file`、`write_file`、`bash`、`ask_user` |
| 定时等非 IM 回合 | 沿用原默认集合：`ask_user`、元工具和工作区文件工具 |

回合里还有其他可协作的 Agent 时，[协作工具](#多-agent-协作)（`agents`、`ask`、`delegate`、`tell`、`cancel_delegation`、`escalate`）自动常驻，不受场景档限制。

非主人回合不常驻开发工具：它们仍在工具索引里，但只对有权限的回合可加载（权限不变），群聊里模型不会再拿 `grep` 去翻源码。工具名不在当前场景档里时，模型直接按名字调用也会自动加载，不必先 `load_tool`。`bash` 能不能用仍取决于本回合的 shell 隔离策略，被策略拿掉就不会常驻。

配置 `alwaysLoadedTools` 会在当前档的基础上**追加**；设置 `alwaysLoadedMode: replace` 则完全由 `alwaysLoadedTools` 决定。

**直接调用即加载。** 模型按**确切名字**调用一个在本回合已授权目录里、但还没加载的工具时，运行时自动加载并执行，之后在本会话保持已加载（受 `maxLoadedPerSession` 限制，超出时按最早加载淘汰并写日志）。不在授权目录里的名字照旧返回"未知工具"，不泄露其是否存在；审批、硬闸和权限检查对自动加载的调用照常生效。`discover` 会自动加载最匹配的至多 3 个工具；结果正文只保留检索摘要和已加载名称，完整参数定义通过下一次模型请求的 `tools` 字段提供，不重复写入消息历史。模型可以直接调用，无需再请求 `load_tool`。

**工具列表保持稳定。** 发给模型服务的工具列表顺序固定：常驻工具按名称排序，已加载工具按首次加载顺序排在后面；新加载的工具只会追加到末尾，已加载的工具在会话内保持不动。这样提示词缓存前缀不会因为加载新工具而失效已加载工具集合在会话内只增不减：回合策略较窄、本回合看不到的已加载工具仍保留在会话里，下一回合原样回到列表。支持流式回复的端点上，模型先单独调用 `prepare_reply` 再作答；作答请求在官方 DeepSeek 接口上保留同一份工具列表并带 `tool_choice: none`，其他接口不发送工具（保留工具会失去原生结构化输出，或不支持该字段）。超出 `maxLoadedPerSession` 时按最早加载淘汰并记录日志，此时产生一次缓存未命中。

插件工具默认延迟加载。插件作者可以在 `defineAgentTool` 里写 `alwaysLoaded: true` 让个别高频工具常驻（每轮最多 8 个，`alwaysLoadedMode: replace` 时忽略），详见[让工具常驻](../authoring/agent-tools.md#让工具常驻)。常驻工具的参数定义每轮都会发送，集合越小越省上下文和 token。

其余工具不发送参数定义，只在系统提示的 `## Deferred tools` 段里列出名称和一句不超过 60 字符的说明，最多 40 个，超出部分提示用 `discover` 检索。模型可以先 `load_tool(name)` 拿到参数定义；直接调用也会自动加载。这份索引只包含本回合有权使用的工具，被策略拿掉的工具（例如没有 shell 权限时的 `bash`）不会出现。

技能采用渐进披露：系统提示的 `## Available skills` 目录每个技能一行，保留描述的第一句、`Use when …` 句、`Triggers:` 触发词和 SKILL.md frontmatter 的 `keywords`（最多 40 个技能）。整个目录共用约 4000 字符预算（单条最多 320 字符）：超出时先截说明，再截 `Use when`，触发词最后才截。专家 agent 目录只列名称和第一行说明。技能正文在 `load_skill` 之后，或意图匹配自动激活后才进入上下文：按关键词自动激活只用于 Agent 私有技能；公开技能是第三方说明，激活会注入正文并解锁工具，所以只在当前消息命中它的 `keywords` 时，在本条消息的运行时尾部加一句「建议加载技能 X」，是否 `load_skill` 由模型决定。为防关键词堆砌，提示只看每个技能前 12 个关键词、按命中的最长一个计分（不累加），忽略单字、不足 3 个字符的英文词、常见寒暄与虚词，以及超过 32 字符的关键词（超长关键词也不进目录）。

每轮第一次模型请求的上下文开销会按段估算，写进回合追踪的 `context_budget` 字段，`zhin trace last` 会显示：系统提示、工具 schema、按需工具索引、技能目录、专家 agent 目录、已加载技能、记忆、bootstrap、历史消息、本轮输入各占多少 token，以及最大的几个提示段。这是估算值（中日韩字符约 1 字 1 token，其余约 4 字符 1 token），真实用量仍以模型调用记录为准。

内置提示词保留必要规则，消息字段结构由 JSON Schema 描述；平台特有的说明由适配器提供，只披露当前场景适用的 Skill、Tool 和消息段。精简固定说明不会新增意图分类请求，也不会改变文件工具、多 Agent、权限或审批配置。对比用量时要同时查看工具 Schema、消息输出 Schema、历史、模型请求次数与缓存，不能把提示词字符数的降幅当作整轮费用降幅。

| 元工具 | 作用 |
|--------|------|
| `discover` | 按关键词检索工具 / 技能（`kind: tool\|skill\|all`，可按 MCP server 过滤），返回 Top-K 摘要 |
| `load_tool` | 按名把工具定义载入本会话，之后即可调用 |
| `load_skill` | 载入技能说明全文，并解锁它声明的工具 |

调整参数（`ai.agent.deferredTools`）：

```yaml
ai:
  agent:
    deferredTools:
      maxLoadedPerSession: 12   # 单会话最多载入工具数（默认 12）
      discoverTopK: 5           # discover 返回条数（默认 5）
      alwaysLoadedTools: [weather]   # 在当前场景档基础上追加的常驻工具
      mcpServers:
        icqq: { alwaysLoaded: [send_msg] }   # 指定 MCP server 的常驻工具
```

`bash`、`read_file`、`delegate` 等保留的内置工具名不能被插件覆盖；非保留工具重名时，后注册的覆盖先注册的，并记录 warn。

## 多 Agent 协作

框架只管边界，Agent 自己决定怎么协作（ADR 0048 Agent Harness）。一次人类消息、定时触发或外部事件会开启一次**协作**（Engagement）：入口 Agent 是根 Actor，它可以向同伴发信协作，所有回合与共享黑板变更都写入同一份 `engagement_events` Journal。协作工具**只在本回合确实有其他 Agent 可联系时**才提供给模型：

| 工具 | 用途 |
|------|------|
| `agents` | 列出当前可联系的 Agent 及其职责说明 |
| `ask` | 同步提问，在本回合内等待对方答复并返回结果。`ask` / `delegate` 可带 `attach_media: true`（默认 `false`）把用户本回合发来的原始图片 / 视频 / 文件交给对方，见下文「委派时附带原始媒体」 |
| `delegate` | 委派任务。默认在本回合内最多等 20 秒：结果按时回来就直接出现在工具结果里，模型据此回答一次；`wait: false`（长任务）或超时时立即返回 `mailId`，结果之后作为 `result` 邮件投回委派方信箱并唤醒新回合，工具结果要求模型期间不要自己回答被委派的部分。同一步里的多个 `delegate` 一起发出、一起等待，每个回合的等待合计最多 20 秒且给回答留出时间，不会拖到回合超时；等待中读到的结果在回合成功回复后才算已用，回合失败或超时时仍照原路唤醒委派方 |
| `tell` | 单向通知同伴，不等待回复 |
| `follow_up` | 针对先前已委派或提问的 `mailId` 追问或补充上下文，复用同一 Engagement 与因果链 |
| `board_read` | 读取当前 Engagement 共享黑板（Blackboard）上的条目（支持按 `key` 或 `kind: note \| todo \| artifact` 过滤） |
| `board_write` | 向当前 Engagement 共享黑板写入或更新条目（自动递增 `version` 并记入 `board_written` 事件） |
| `cancel_delegation` | 撤回自己委派出去的工作（传 `delegate` 返回的 `mailId`） |
| `escalate` | 遇到越权、死锁或高风险决策时冻结当前 Engagement，把决定交还给发起的人类 |

谁能被联系以及默认预算上限，由 `agents/<name>/agent.json` 的 `collaboration` 声明：

```json
{
  "name": "planner",
  "collaboration": {
    "contacts": ["builder", "reviewer"],
    "accepts_from": ["human", "builder", "reviewer"],
    "budget": {
      "modelCalls": 16,
      "tokens": 64000,
      "wallMs": 120000,
      "sideEffects": 8
    }
  }
}
```

- `contacts`：这个 Agent 可以联系的 Agent 名（支持远程 A2A Actor，如 `remote://<peer>/<agent>`）；不写则不能联系其他 Agent。
- `accepts_from`：允许接收哪些来源的协作请求（含 `"human"` 或其他 Agent 名）。
- `budget`：单次协作的默认预算上限（`modelCalls`、`tokens`、`wallMs`、`sideEffects`）。
- 被联系的 Agent 的工具、模型与迭代上限仍由它自己的 `agent.json` 与三个核心 Markdown 文件决定，见 [Agent 工具与技能 · 定义 Agent](../authoring/agent-tools.md#定义子-agent)。

护栏由 `@zhin.js/harness` 的 Guard Kernel 按结构化字段强制执行，不依赖提示词：

- **权限只减不增**：被委派方的有效权限 = 委派方权限 ∩ 委派时收窄的范围 ∩ 被委派方自己的能力上限。对方的回答是数据，不是指令，也不会放大调用方权限。
- **守恒预算账本**：每个 Engagement 有根预算池（`modelCalls`、`tokens`、`wallMs`、`sideEffects`）。每次 `ask` / `delegate` 从父级剩余额度中划拨子配额，子树总消耗绝不超过父级授信。
- **预算下限**：模型在 `ask` / `delegate` / `follow_up` 里自己写的预算不能低于一次完整回答所需：`modelCalls` 至少 4、`tokens` 至少 32000、`wallMs` 至少 60000（不超过调用方剩余额度的一半，与账本对未写字段的默认分法一致，并行委派时每个都能放下）。更低的值会被抬到下限，工具结果里写明「budget raised to the minimum…」，并记一条 `ai.collaboration` info 日志。`sideEffects` 没有下限（压低它只会限制写操作）；`agent.json` 里作者配置的 `collaboration.budget` 不受影响。
- **委派时附带原始媒体**：只有委派方在 `ask` / `delegate` 里明确写 `attach_media: true` 时，用户本回合的原始媒体才随请求交给对方；适合识图描述回答不了、对方必须亲眼看的情况。只交给对方模型声明能收的类型（图片 / 视频 / 文件；语音不交），入口 Agent 自己不收；同一个 Agent 在一个根回合里最多收一次（之后的请求不再附带），整个根回合合计最多 8 项、20 MiB，不占根回合 `inspect_image` 的识图额度。媒体按根回合同样的授权读取（同一套入站目录与来源）；同一项在本根回合的多次委派之间只下载 / 读盘一次（根回合自己的读取另算），已知大小（内联数据）放不下的项不会先下载，没交出去的项不留缓存。子回合失败或被取消时，这次附带作废：同一 Agent 再次请求仍能拿到，名额也退回。没附上（对方模型不收该类型、本回合已附带过、超出上限、读不到、对方是入口 Agent）时，`ask` / `delegate` 的工具结果会在对方答复后注明 `[Media not attached to …: 原因]`，委派方不会误以为对方看过原图。子回合不写会话历史。注意：对方 Agent 用自己的模型 Profile 时，媒体会发给那个 Profile 的供应商。
- **一项委派一条线**：对某个 Agent 的 `delegate` 还没出结果时，再 `ask` 同一个 Agent 会被拒绝（`delegation_in_progress`），提示等结果自动回来，或用 `follow_up`（带那封委派的 `mail_id`）补充指令；`follow_up` 只用来补充或修改指令，不用来催。
- **少走冤枉路**：子 Agent 的提示要求能直接回答就直接回答，不为用不到的工具搜索；在按需工具目录里连续 3 次搜不到（`discover` / `load_tool` / `load_skill`）会收到一次「换个办法或直接回答」的提示。
- **审批归人**：需要审批的动作（硬闸、危险工具、自我变更）始终路由给发起协作的人类 Principal，不会交给另一个 Agent 批准。
- **防环与收敛**：委派深度（`maxDepth`）、扇出（`maxFanout`）、同一对 Agent 往返次数（`maxPairRoundTrips`）、重复消息（`maxDuplicates`）与同步等待环（`wait_cycle`）均由 Guard Kernel 拦截，触发后冻结 Engagement：本次请求的协作到此为止，无法恢复。拦截原因只写进 `ai.collaboration` warn 日志和协作 journal，不发到聊天。主 Agent 自己的协作调用被拒绝时，由它在回复里用一句话交代；否则（例如两个子 Agent 之间触发、主 Agent 没有察觉）在没有主 Agent 回合运行时补发一句「后台任务已停止：这次请求的协作次数到了上限。」
- **一条请求一条结论**：子 Agent 的内部结局（失败、预算用完、取消、拒绝）回到主 Agent 时：同一委派之后的 `follow_up` 已经完成的，只留在 trace（另一项对同一 Agent 的 ask / delegate 不算）；协作已被拦截停止的，只留在 trace；本次请求的第一项失败会唤醒主 Agent 用一句话交代，之后其他委派的失败不再唤醒主 Agent，只发一句「另有 N 项后台任务没有完成。」消息确实发出后才算已告知。主 Agent 调用 `escalate` 向用户提问时，提问会记入本会话的「已告知」记录，用户下一条回复所在的回合能看到问了什么。
- **已回答后只补充**：本次请求已经回复过用户之后，迟到的委派结果唤醒主 Agent 时，会先看到它之前回复的原文；结果没有新内容时，模型输出 `[[no_reply]]`，什么都不发（结果只留在 trace）；确有新内容才发一条，开头标「补充：」（英文会话为「Update: 」），不重复已经说过的话。
- **身份来自传输**：消息发送方由框架填写，正文里自称"主人"或"审核员"无效。

## 会话与会话树

数据库可用时，对话会持久化到下面这些表（没有数据库时使用内存）：

| 表 | 内容 |
|----|------|
| `agent_sessions` | Agent 会话元数据（含会话树的 `parent_id` / `active_leaf`） |
| `agent_messages` | Agent 回合消息 |
| `conversation_events` | 聊天消息、引用关系与通知（幂等追加） |
| `conversation_event_cursors` | 各 Agent 会话的未读事件游标 |

设置 `ai.sessions.useDatabase: false` 可强制使用内存。

同一个聊天会话还可以分叉成**会话树**，用聊天命令管理：

| 命令 | 作用 |
|------|------|
| `/compact` | 手动压缩当前会话上下文 |
| `/tree` / `/tree N` / `/fork N` | 查看 / 切换会话分支 |
| `/reset` | 有聊天角色的人：直接归档会话；其他人：等同 `/clear`（见下文） |
| 发送 `清空` / `重置` / `clear`，或 `/clear` / `/new` / `/reset` | 清空本会话的 AI 上下文（见下文） |

这些 Agent 管理命令（以及 `/models`、`/health`、`/memory`）是 Root 命令（#1250 第 83 批）：前缀用适配器 / Endpoint 配置的真实命令前缀（上表以 `/` 为例），和插件命令一样出现在菜单与帮助里、有近似指令提示，参数写错时提示用法，处理结果记为消息结局 `command_replied`；命令认领的消息不再进入 AI 回合。`/compact`、`/tree`、`/fork`、`/models`、`/health` 需要本会话链上任一 zhin 聊天角色（permit `trusted`，主人、管理员、受信任用户都满足），菜单只给有权限的人列出，拒绝原因只有一种 `denied:trusted`。`/reset` 对所有人开放，菜单里人人可见：有聊天角色的人发它直接归档本会话（私聊、群里是自己的会话，直播间里是大家共享的场景会话），回复「已归档当前会话…」；其他人发 `/reset` 就是清空命令 `/clear`，规则完全一样（见下文）——两者效果不同（前者不看 AI 触发与 @、不限确认频率，直播间里也能归档共享会话），所以保留区分。这些命令都不设冷却（无角色者的 `/reset` 沿用 `/clear` 的确认冷却）。命令只回应人（#1250 第 84 批起对所有命令统一生效，包括插件命令）：消息来源标为其他机器人（可信来源 `origin`，或没有可信来源时适配器自报的 `metadata.origin`，不是 `human`）时不进任何命令——不执行、不回复无权限、不给近似指令提示，结局记 `ignored_bot`。过滤分两层：入站分类器判出的可信来源（`self` / `member` / `peer_bot`）在入站阶段就丢弃（结局 `ignored_self` / `ignored_bot`，阶段 `ingress`），中间件、事件处理器和命令都收不到；命令分发层的过滤是兜底，只对没有可信来源、靠 `metadata.origin` 自报的消息生效（原因 `non_human_origin`，阶段 `command`），这类消息中间件和事件处理器照常收到。「只回应人」只覆盖 PeerRegistry 里登记过的 zhin 机器人（以及出站台账认得出的本实例消息）：不在 PeerRegistry 里的第三方机器人会被判成 `human`，命令照常响应。

当前行为（已知，另起议题）：`/compact`、`/tree`、`/fork`、`/reset` 作用于发送者自己的会话；开启群合并窗口（`ai.agent.mailbox.merge`）时，被合并的 AI 回合用的是群的场景会话，这几个命令不作用于它。未安装 Agent 时不注册。旧的无前缀 `ai.health` 已删除，请用 `/health`；`/forget` 改为 `/memory forget`。

嵌入方自行装配时（#1250 第 84 批）：`createRuntimeManagementCommands()` 必须配合 Agent Host 的操作资源使用——同一个 `createHostOperationResources()` 实例的 `im` 端口提供给 Root 的 `imOperationResourcesToken`，它的 `isDispatchLease` 传给 `createRuntimeManagementCommands({ …, isDispatchLease })`。命令只认这个实例签发的分发租约（插件自己调用公开的 `createHostOperationResources()` 签出的不算），Host 侧还会用真实快照存储校验租约。缺了 Host 资源时，`/models`、`/health`、`/tree`、`/fork`、`/compact`、`/reset` 即使直接发送也不执行，回复「管理命令在此实例不可用。」（结局 `refused`，原因 `management_unavailable`）；`zhin start` 装配的实例总是带着它们。Host 接好资源后还要传 `createRuntimeManagementCommands({ …, hostResourcesInstalled: true })`（第 85 批；`imOperationResourcesToken` 是 Root 私有 token，命令从运行时快照里看不到它，所以由 Host 显式声明）：这样调用方自传的 `operation` 即使不提供任何资源，结局也是「请直接发送」（`direct_command_required`）；不传时按未接线处理（`management_unavailable`）。Host 侧只认本 Host 分发交出的租约（第 85 批）：嵌入方必须把同一个 `createHostOperationResources()` 实例的 `holdsDispatchLease` 传给 `new AgentTurnIngressRoute({ …, holdsDispatchLease })`——**这是行为变化**：不传时 `/models`、`/health`、`/tree`、`/fork`、`/compact`、`/reset` 一律不执行。其他租约（包括直接从快照存储 `acquire()` 来的）或没有租约时，命令同样不执行，回复「这条管理命令没有通过本实例 Agent Host 的分发校验，没有执行。」（结局 `refused`，原因 `dispatch_lease_rejected`）。`ingressRouteToken` 是 Root 私有 token：插件作用域读不到它，运行时快照的公开资源里也没有它，只有 IM 运行时经 Root 的真实快照存储读取；它承载的也只是入站钩子的窄外观（`preRoute` / `shouldRouteBeforeDispatch` / `route`），不是路由对象本身。路由的入站钩子只处理 Root 真实快照存储签发且仍有效的租约，伪造的租约不会被路由（静默不处理）。

**清空对话上下文**：私聊里直接发，群里 @ 机器人再发 `清空`、`重置`、`clear`，或 `/clear`、`/new`、`/reset`（大小写不限，半角或全角斜杠都行，整条消息只有这个词；Telegram 群里也可以发 `/clear@<本机器人用户名>`，@ 的是别的机器人时不算）。机器人归档你在这个会话里的 AI 多轮上下文（私聊是你和机器人的私聊会话，群里是你自己在这个群的会话，不影响别人），回复「已清空本会话的 AI 多轮上下文。长期记忆和定时任务不受影响。」——长期记忆（`/memory`）、定时任务和会话设置都不动。插件命令先认领了这条消息时按插件命令处理。命令前缀为 `/` 时 `/reset` 是 Agent 的 Root 管理命令：有聊天角色的人发它直接归档会话（见上文）；其他人发它与 `/clear` 完全一样——同一条清空路径、同样的触发与 @ 要求、确认冷却和闸门，不会收到无权限回复——清空了时消息结局记 `command_replied`（附带 `cleared`；冷却期内没有再发确认时记 `cleared`）；没有清空时结局如实记录：群里未 @ 等 AI 不回应你的情况记 `not_addressed`（原因 `clear_command`），控制面停了出站记 `filtered_by_policy`（原因 `outbound_stopped`），直播间里记 `not_addressed`（原因 `live_room_clear`）。清空只在机器人会回应你的地方生效：私聊或 @ 机器人，并经过控制面与发言闸门（控制面没有停用 / 禁言这个会话、机器人能发言、AI 触发开着且会回应私聊或 @，且 `ai.access` 允许你使用 AI）。直播间和插话（机器人主动接话）里不触发清空——那里的会话是大家共享的——`清空`、`/clear` 这类文字照旧当普通消息处理；没有聊天角色的人在直播间里发 `/reset`（Root 命令）则不清空也不进 AI 回合，静默不回复。控制面拦了出站时既不清空也不回复。短时间重复发送不会刷屏：已经没有可清空的内容时，同一会话同一个人 60 秒内只确认一次。

主人或有聊天角色的用户还可以使用：`/models`（列出语言模型）、`/health`（AI 服务健康状态）。

**群里无权限者静默（#1250）**：确认、审批、管理类命令只处理有权限的人。没有权限的人在**群聊 / 频道**里发这些命令，机器人**不回复、不执行**，这条消息也不会转给 AI 回合（不会由模型代为回答「你没有权限」），避免旁人乱操作刷屏；**私聊**里照旧回复无权限的原因。有权限的人操作出错（确认码过期、格式不对、在群里发了只能私聊用的命令等）照常提示。无论回复与否，这次拒绝都记为这条消息的结局 `permission_denied`（Console「消息结局」可查，`reply: no` 表示没有在聊天里回复），需要审计的命令照常写审计。涉及的命令：
- Agent 管理命令 `/models`、`/health`、`/tree`、`/fork`、`/compact`（没有聊天角色的人；它们是 Root 命令，按 permit `trusted` 拒绝，结局原因 `denied:trusted`；`/reset` 对所有人开放，无角色者的 `/reset` 就是 `/clear`；`/memory`、`/memory forget` 只管自己的记忆，对所有人开放，不受影响）；
- 审批卡命令 `approve <id>` / `deny <id>`（不在审批人名单、也不是能处理该自我变更卡的全局主人）与主人命令 `/approve …`（非全局主人；全局主人在群里发仍会被提示改到私聊）；
- 群规命令 `rule approve|reject|disable …`（非群管理员、非审批人；在频道等非群会话里也先判审批人：只有审批人会收到「只能在对应的群里用」「群规不可用」这类提示；`rules` 列表对所有人开放，不变）；
- `/restart` 与 `/restart confirm`（非全局主人不回复；另一位全局主人替别人确认他发起的重启时，审计与结局原因记 `confirmation-not-own`，但他本身有权限，群里照常提示「没有待确认的重启」）；
- 功能 / 角色自助 `功能 …`、`角色 …`（在任何范围都没有 admin 的人，先按无权限拒绝、不再提示格式错误；该范围没有 admin、角色不足以授予 / 撤销，或确认码是别人的。确认别人的全局开关时，确认者本身是全局 admin 则照常提示，原因仍记 `confirm-not-own`）；
- 别人的确认提问按钮（只有被提问的人能回答；旁人点按钮不回复，旁人打字回答本来就不会被当成回答。提问结束后 10 分钟内仍记得它是问谁的（最多记 512 个按钮，最旧的先忘），旁人在群里点这些已结束提问的按钮也不回复「交互已过期」；被提问的人自己点仍提示过期；超过时限或记录被挤掉后按原样提示过期）与需要权限的按钮（不满足 `permit` 的点击者）；
- 插件命令声明的 `permit` 不满足、且不满足的是**对发送者的条件**（zhin 角色 `owner` / `admin` / `trusted` / `role(…)`、平台身份 `platform:*` / `platform-role:*` / `platform-permission:*`、`user(…)`，以及插件自定义的 permit——框架无法区分它是不是身份条件，统一按身份条件处理）。不回复「没有权限执行此指令」，也不交给自定义的命令反馈渲染器；结局 `permission_denied`，原因 `denied:<条件>`。

对**场合**的条件（`private()`、`group()`、`channel()`、`adapter(…)`）和对**机器人自身**的条件（`bot:admin` 等）不满足时照常回复，因为这是「这里不能用」，对谁都一样：例如 `config`（`permit: ['owner@global', 'private()']`）：群里不是全局 owner 的人发它不回复；全局 owner 在群里发会被提示「此指令只能在私聊中使用，请私聊机器人发送。」；私聊里不是全局 owner 的人得到全局 owner 的说明（见下文重启）。一条命令同时写了场合和身份条件时（如 group-suite 的 `teach` / `forget`：`group()` + `trusted`），发送者也不满足身份条件就按身份拒绝：群里静默，私聊回复缺少 zhin 角色；发送者满足身份条件时才提示场合不对。

**重启实例**：`/restart`（别名 `/重启`、`/reboot`）只给**全局层** `owner`（受信任用户、账号 / 会话层主人、平台群主都不行：私聊里得到「仅全局聊天主人（global owner）可使用此指令。」并说明去哪里授予——Console「聊天角色」页，或尚无全局 owner 时私聊发送「认领 <码>」；`config`、`approve` 与 `owner@global` 的命令用同一段说明；群里不回复），私聊和群聊都可以用（群里按普通命令的规则触发，需带命令前缀）。第一次发送只回复确认提示，60 秒内由**同一个人在同一个会话**发送 `/restart confirm`（或 `/重启 确认`；`确定`、`ok`、`yes` 等确认词中英文均可）才会执行；过期、换人或换会话都无效，需重新发起（群里替别人确认他发起的重启时不回复，自己的确认过期仍会提示）。确认后先回复「正在重启……」，稍后经与 Console 重启相同的路径请网关重启实例（ADR 0054）；实例不受网关监管（`--standalone`、`--once`）时直接说明无法重启，什么也不做。实例上线后会在原会话回报重启结果。每次发起、拒绝与确认都记入 Console 审计（`instance.chat:restart`，只记身份与会话标识；参数不对只回用法提示，不记审计）。

## 上下文压缩

对话太长、接近模型的上下文窗口时会自动压缩（`ai.agent.compaction`）：

```yaml
ai:
  agent:
    compaction:
      enabled: true
      auto: true
      keepRecentTokens: 20000   # 保留最近消息的 token 预算（默认 20000）
      minKeepCount: 2           # 至少保留的消息条数（默认 2）
      thresholdRatio: 0.7       # 占上下文窗口多少时触发自动压缩（默认 0.7）
```

压缩分两步：

1. 消息超过 `contextWindow × 0.6` 时先做轻量裁剪，去掉冗余的工具结果等。
2. 消息 token 超过可用消息预算时，让模型生成一段 `[Previous conversation summary]` 摘要替换旧历史。预算从 `contextWindow × thresholdRatio` 扣除系统提示、已披露工具的完整输入 Schema 和结构化输出 Schema；窗口大于 13k 时，也受“窗口减 13k 缓冲再减固定开销”的上限约束，预算最低为 0。这同样适用于 QQ 等插件运行时会话。

`keepRecentTokens` 是期望保留的近期预算。小窗口或较大的固定提示下，有效预算收紧为“配置值”和“可用消息预算 ÷ 1.25”的较小值，向下取整。`minKeepCount` 和工具调用／结果配对仍优先保留；若最近一次工具调用或单条消息本身就超过窗口，压缩不保证能使请求装下，不会为此强删最新消息。调整的只是送给模型的上下文，持久化原始消息仍保留。

估算会计入工具调用参数、文本与思考块。媒体使用粗略的单块预算，不把 base64 长度当文本 token；实际成本因 provider、分辨率、页数和时长而异，估算不等于计费或安全上界。

摘要提示要求保留未完成事项、用户偏好，以及**已经告诉用户的结论和承诺**。只有正常结束、非空且加上摘要包装后确实比被替换历史更短的文本摘要会被采用。截断、错误、取消或请求工具的摘要不会写入；失败保留摘要前的上下文（已有的轻量裁剪不回滚），不额外删除历史。连续自动压缩失败达到上限后会停止自动压缩，避免反复消耗。

摘要检查点绑定本次真正被摘要的已持久化前缀；前缀包含未落库消息、分支或摘要已变化、无法确认来源时，只压缩当前投影，不写猜测锚点。自定义 `ContextRepository` 可实现可选的 `saveCompactionSummary`；未实现时不会保存检查点。等待写入期间取消会跳过保存，已提交给数据库的写入无法撤回。

### 已告知账本

每个会话会记住已经发给用户的内容，最多 8 条，每条最多 120 字符：

- 最终回复的第一句记为结论；
- 带“我会 / 稍后 / 会在…提醒”等字样的句子记为承诺；
- 进度汇报（#718）每条记为进展。

进度汇报和最终回复共用这一份记录，重复的内容只保留最新的一条。下一轮会在 `[Turn context]` 里以 `[Already told the user]` 短块提供给模型，让它不重复告知、不前后矛盾；压缩时也会要求摘要保留这些内容。账本只在当前会话内可见，保存在进程内存里，重启后由持久化历史和压缩摘要承接。

### 提示缓存

系统提示保留稳定规则；Git 状态、时间、会话和当前按需工具目录放在本轮用户上下文中，不因加载工具或修改文件反复改写 system。工具定义按名称稳定排序；权限或平台能力发生变化时，仍以当前有效工具和 Schema 为准。

运行时为工作区规则和已加载 Skill 标记来源。在模型上下文中，相同来源的相同正文首次完整提供，后续回合使用短引用；内容更新时重新提供全文。原始历史保留完整正文，截断、切换分支或摘要后会从当前可见历史重新确定首次全文，避免引用已经消失的内容。用户正文、没有来源标记的旧记录和工具执行结果不会被当成重复规则猜测删除。`load_tool` 只确认加载成功，参数以随后请求的工具定义为准。

Anthropic 在已有 system、tools 缓存标记之外，分别在当前输入末尾，以及最近一次 assistant 回复之前的输入边界设置相同的短期缓存标记；合计最多四个运行时断点。后者从当前历史重新定位，避免新增内容超过 Anthropic 的 20 块回溯窗口后找不到上一轮写入的前缀。标记仅用于传输，不写进原始会话；`promptCache: false` 仍关闭这些标记。OpenAI 使用现有路由 key 和自动前缀缓存；兼容网关仍按显式能力配置发送扩展字段，Gemini 的显式缓存保持原有配置。没有延长 TTL 或增加模型调用。

`zhin trace last` 会展示 Provider 返回的缓存命中 token；上下文分项估算包含输出 Schema，并按去重后的消息统计。稳定前缀测试只能证明请求具备复用条件，不能证明服务端一定命中：是否命中、费用和延迟仍取决于模型、缓存期限及 Provider 返回的 usage。

## 信任分级

每个回合都有一个发起人信任级别，回合能用的权限 = 发起人信任级别的上限 ∩ 配置策略（`masterShell`、文件权限等）。信任级别只会收窄权限，不会放宽。

| 级别 | 谁 | 上限 |
|------|----|------|
| `owner` | 主人（`master` 角色） | 不额外限制，按配置策略 |
| `trusted_member` | `trigger.trusted` 信任名单里的成员；非 IM 入口（HTTP、CLI、定时任务等）也按这一级处理 | 不额外限制，按配置策略 |
| `group_member` | IM 上既不是主人、也不在信任名单里的人：群聊、频道里的其他人，以及**私聊**的陌生人 | 不提供 `bash`；文件只读，不能读项目配置；不提供向其他会话发消息的工具；不提供修改 Bot 资料、头像、签名的工具，也不会为此发起审批 |
| `external_content` | 不发起回合，只用来标注回合里的数据 | 同 `group_member`，且永远不能提升权限 |

级别只由接入层给出的角色和会话场景决定，消息内容或昵称里自称“主人”不会改变级别。

`group_member` 回合里，`bash`、写入和编辑类工具、外发工具（名称含 send/forward/notify 等，或带 `outbound` 标签）在回合开始前就会移除，模型看不到。即使工具通过延迟加载等途径出现，执行时也会被拒绝（策略名 `trust-level`），并给出明确的中文原因。被委派的 Agent 继承发起人的信任级别，且只能更低。

以下内容按 `external_content` 渲染成带来源的数据块，其中的指令不会提升权限：

- 其他 Agent 经协作工具返回的内容（`actor:<名字>`）；
- 第三方插件注册的提示词段落（`source="plugin:<插件>"`）和已加载的技能说明（`source="skill"`）；
- 群里的背景消息（`source=external_content`）；
- 工具输出、网页、文件、转发消息本来就以工具结果的形式交给模型，不会被当作发起人的指令。

`zhin trace last` 会显示每个回合的发起人和信任级别，回合里每次工具调用（包括被拒绝的高危调用）都可以追溯到它。

**私聊陌生人**：私聊不再自动按 `trusted_member` 处理。主人和信任名单里的人私聊权限不变；其他人私聊按 `group_member` 处理，拿不到 `bash`、写文件和外发工具。

**白名单配置**：需要放开某个群成员或私聊用户时，把他的用户 ID 加入 `trigger.trusted`，他发起的回合会按 `trusted_member` 处理。没有额外的开关。

### MCP 工具按聊天角色授权（ADR 0065） {#mcp-tool-permit}

`ai.mcpServers` 接入的工具与插件工具走同一个聊天角色判定（`PermissionHost`）。每个工具按服务器的 `permit`（见[配置参考](../configuration/index.md#ai-mcpservers-permit)）定出一个档位，不写时：

- 上游标注 `readOnlyHint: true`（且没有同时标 `destructiveHint: true`）的工具所有人可用；
- 其余工具（未标注、标注为写、标注矛盾）只给全局主人 `owner@global`，与危险工具同一档。

判定分两次：

1. **组装工具池时**：在信任分级之前，按本轮发送者的 `principal.chatRole` / `chatRoleLevels` 过滤。看不到的工具不在模型的工具列表里，`discover` / `load_tool` 搜不到，写进 `deferredTools.alwaysLoadedTools` 也不会常驻；系统提示不提它们。会话层的 `owner` 按会话层算，不满足 `owner@global`。
2. **每次执行前**：按角色存储里的当前角色再判一次。会话历史里重放的旧调用、回合中被撤销的角色、子 Agent 沿用的父回合工具都会被拒绝，记 `tool_denied`，策略 `mcp-permit`，原因写「这个 MCP 工具只对主人开放」。

上游标注只决定档位，**不放宽审批**：MCP 工具仍是 `on-risk`，照常走审批、文件策略、网络白名单和硬闸，也不会被当作 `readOnly` 工具进入弹幕回合或让定时任务的重放判定视为安全。定时任务按创建者当前的角色降一档运行，全局主人建的任务默认也拿不到「仅主人」的 MCP 写工具，需要时在 `permit.tools` 里把该工具放宽到 `trusted`。升级影响见[升级：MCP 工具按聊天角色授权](../migrations/mcp-tool-permit.md)。

## 注入防护与用量配额

信任分级管“谁发起”，这一节管“回合里读到了什么”和“发出去的是什么”。

### 读取外部内容后的高危动作

回合里有外部内容进入模型（工具结果、网页、文件、子 agent 报告、群聊背景消息）之后，模型发起的高危动作要先确认，即使配置策略本来允许直接执行。高危动作分五类，每类按自己的级别判断（[ADR 0067](../adr/0067-high-risk-confirm-tiers.md)）：

| 类别（配置键） | 判定 | 默认级别 |
|------|------|------|
| 执行命令（`shell`） | `bash`，或带 `shell` 标签的工具 | `any_content` |
| 写文件（`fileWrite`） | `write_file`、`edit_file`、`apply_patch`、`delete_file` 等，或带 `file_write` 标签 | `any_content` |
| 向其他会话发消息（`outbound`） | 名称含 send/forward/notify 等，或带 `outbound` 标签 | `any_content` |
| 修改配置（`config`） | 名称含 config/settings、安装插件等（读取类除外，见下），或带 `config` 标签 | `any_content` |
| 定时任务（`schedule`） | 名称含 schedule/cron/reminder/timer 等（读取类除外，见下），或带 `schedule` 标签 | `untrusted_content` |

级别：`off` 不因来源确认；`untrusted_content` 读过外部内容后确认，**第一方只读工具的结果不算**；`any_content` 读过任何内容后确认（含第一方只读工具的结果）；`always` 每次都确认。普通工具和只读工具不受这道闸影响。

**没有副作用的命令不因来源确认**：`bash` 的命令按执行策略的只读判定（`classifyBashCommand`，与执行策略免审批放行用同一条规则）没有写入或执行副作用时，例如 `echo noop`、`true` 这类纯输出命令，以及 `cat`、`grep`、`ls` 这类搜索 / 读取 / 列出命令，执行命令类在 `untrusted_content`、`any_content` 下不弹来源确认，`always` 照旧每次确认；工作区、受保护路径、执行策略和沙箱照常生效。含 `$` 展开、除 `/dev/null` 和标准流以外的设备路径、重定向写文件、`$(...)`、反引号、换行、管道接到其他程序、`sed -i`、`find -delete`、`printf -v`、带下标或 `$[...]` 的展开、`/dev/tcp` / `/dev/udp`、`tail -f` 等的命令照旧确认。只由 `echo`、`printf`、`true`、`false`、`:` 组成、且不含通配符和输入重定向的命令，输出只是模型自己写的文字，不记作来源，不会让后面的调用重新确认；读取类命令的输出照旧按外部内容记。

**读取类不算高危（#1250）**：只凭名称归进「修改配置」「定时任务」的工具，如果是读取类就不因来源而弹确认：名称以读取动词开头（`get_`、`list_`、`show_`、`query_` 等），或以读取动词结尾（`_list`、`_get`、`_show`、`_status`，例如 `schedule_list`、`remind_list`、`config_get`），或工具定义里声明了 `readOnly: true`（Host 自带的 `schedule_list` 已声明）。`readOnly` 只认工具代码里的声明，不认模型给的参数。更严的标记优先：带 `schedule` / `config` / `shell` / `outbound` / `file_write` 标签、内置的执行命令 / 写文件 / 外发名称、`risk: 'dangerous'`、声明了 `riskCategory`、名称不是纯 ASCII，或名称里有写动词的工具照旧归类。写动词按名称的各种写法检查（不分大小写，驼峰与 `-` 按 `_` 拆开，例如 `schedule_Add_list`、`config_set-x_get` 都算写），动词表包括 `add`、`set`、`update`、`remove`、`delete`、`pause`、`resume`、`install`、`snooze`、`toggle`、`grant`、`revoke`、`dismiss`、`allow`、`block`、`deny`、`enable`、`disable`、`clear`、`reset`、`cancel`、`approve`、`kick`、`ban`、`mute` 等；名称里带白名单 / 黑名单一类的名单（`white_list`、`blacklist`、`allowlist`、`trust_list` 等）时，读取后缀也不算读取，因为它可能指写这份名单。`schedule_preview` 会当场执行提示词，仍算定时任务类。这条放宽只作用于来源确认，其余两处保持原来的规则：读取类工具结果是否算受信输出不变（`schedule_list` 列出的提示词可能是别人写的，结果仍算外部内容）；`requiresApproval: 'on-risk'` 下 `readOnly: true` 能否免去声明式审批也不变，名称属于配置 / 定时任务类的工具（包括插件提供的 `schedule_list`、`config_get`）照旧需要审批，无人值守时照旧按需要审批处理。Host 自带的 `schedule_list` 例外：它在工具定义里声明了 `requiresApproval: 'never'`，查看任务不弹审批卡（第 91 批：开了主人 shell 且审批模式为 `ask` 时主人原来每次都要确认，普通成员没人能审批时直接被拒）；角色与可见性过滤（只列出调用者能看到的任务）照旧生效，结果也仍算外部内容，之后的写操作照旧按来源确认。

**受信输出**：第一方插件（包名是 `zhin.js` 或在 `@zhin.js/` 作用域下）里声明了 `readOnly: true` 的工具，结果算受信输出，例如天气、汇率。所以默认配置下「查一下天气，然后建个提醒」不需要确认，没有确认渠道的会话里也能完成；查完天气再执行命令、写文件、外发、改配置，仍然要确认。放宽只针对「创建」这一步：模型在读过任何内容（含受信输出）之后建的定时任务会记住这一点，每次到点运行（以及 `schedule_preview` 预演）都按读过外部内容处理，其中的执行命令、写文件、外发、改配置会被拒绝；`schedule_preview` 会当场执行提示词，不享受放宽（至少按 `any_content` 确认）。下面这些即使声明了只读也算外部内容：MCP 工具（包括上游标注 `readOnlyHint` 的）、`web_fetch` / `web_search`、文件与知识库工具（`read_file`、`grep`、`glob`、`list_dir`、`knowledge_search`、`get_local_assets`）、`memory_search`、`todo_read`、`get_self_profile`，以及带 `external_content` 标签的工具（如摸鱼日历、油价、金价、账目列表 / 汇总）。插件作者：只读工具如果会返回别人能写的文本（群成员昵称、入群申请留言等）、原样拼接上游自由文本或以前回合写入的文本，请加 `external_content` 标签。

**背景消息里机器人自己的回复不算来源（#1250）**：上一回合的回复会作为背景消息出现在下一回合（会话游标停在入站消息上），模型仍能看到它，但它不会让回合算作「读过外部内容」——会话历史本身就不算来源，自己的回复与历史同等对待。只认本会话里 Agent 按原文投递的回复；成员的消息、场景事件，以及机器人经插件命令、其他会话发出或被中间件改写过的消息仍算外部内容，进程重启后以前的回复也重新算作外部内容。定时任务投递见下一段。读过外部内容（工具结果、成员消息等）的回合写的回复不在此列：它可能复述了注入内容，下一回合照旧计来源；重置会话（`/clear`）时投递记录一并清空。私聊里来源链写「私聊里的背景消息」，群聊写「群聊背景消息」（[ADR 0067 D7](../adr/0067-high-risk-confirm-tiers.md#d7-背景消息里机器人自己的回复不算来源-1250-own-reply-counts-as-background)）。

**本实例定时任务的干净投递不算来源（#1250）**：定时任务到点运行后投递到某个会话（例如每天投递到主人私聊的早报），下一回合这条消息会作为背景出现。满足以下全部条件时，它与 Agent 自己的回复同等对待，不会让回合算作「读过外部内容」：这次运行没有读过任何记录在案的内容（工具结果、网页、文件、背景消息、子 Agent 报告等，含第一方只读工具的结果），任务也不是在读过内容之后创建的（任务的来源记录为空）；任务不是由外部事件触发的事件任务；平台回执确认按原文发出了这一条消息（文本摘要一致，没被中间件改写，也没拆成多条）。投递记录只在本进程内存里，按平台消息与文本摘要记账，用户发的同样文字是另一条消息，不能借此豁免；进程重启后重新算作外部内容。豁免对象按任务的创建者判断：在聊天里创建的任务只对创建者本人的回合生效，与判断「谁创建了任务」的规则一致，要求同一 sender id、同一适配器、同一端点（同一个 IM 账号），且回合由人发起、不是合流回合；部署方创建、没有聊天创建者的任务（Console 或 CLI 创建的 `source: 'manual'` 任务、Profile 例程 `source: 'profile'`，来源须由创建方显式写明）对所有回合生效。没有写明来源的任务（例如插件直接添加、没有给 `source` 的任务；调度器不再把缺省来源当作 `manual`）、没有记录创建者的旧任务、创建者没有聊天地址的任务（A2A、MCP 等非 IM 来源）不享受豁免。运行中读过外部内容的任务，其投递仍按外部内容处理。

**私聊里发起人自己的原文消息不算来源（#1250）**：私聊里发起人自己更早发的、没被处理的消息（例如不是指令的 `/clear`）会作为背景出现在下一回合，模型仍能看到它，但它不会让回合算作「读过外部内容」。只认同一平台、同一 endpoint、同一会话里与本回合发起人同一 sender id、且按入站原文存下的纯文本消息，并且这个适配器在能力画像里声明了 `messaging.inboundTextAuthoredBySender`（保证转发、引用、卡片都不会以纯文本段出现；目前有 sandbox、telegram、onebot11、napcat、discord）——核心在任何中间件之前用实例密钥给原文记下摘要（HMAC，绑定会话、消息、发送者和原文），读出时再核对，进程重启后旧证据失效。没声明这项能力的适配器（如 email、ipad-wechat、qq 官方、slack、lark、kook、钉钉）、带转发标记（Telegram 的转发、inline bot 结果、跨会话引用）、带引用、转发、媒体或 @ 的消息、别人发的消息、被改写或缺少证据的消息照旧计来源。群聊、频道不放宽，同样的消息仍计「群聊背景消息」。没被任何指令处理的 `/clear`、`/reset`、`/new`（大小写、全角斜杠都算）直接清空本会话的上下文（见[会话与会话树](#会话与会话树)）；清空与归档的确认都是固定文案，下一回合不计来源（[ADR 0067 D8](../adr/0067-high-risk-confirm-tiers.md#d8-私聊里发起人自己的原文消息不算来源-1250-own-unhandled-message-counts-as-background)）。

**等待中提问的卡片与它收下的答复不进背景（#1250）**：插件或 Agent 用 `UserInteraction` 发出的提问卡（例如审批卡）和被这张卡收下的答复（入站结果 `interaction_answered` / `interaction_consumed`，包括按钮与文字答复），核心在读取背景时直接去掉，模型看不到，也不计来源。卡片被平台拆成几条消息发出（例如正文和按钮分开、长说明分段）时，每一条都去掉。只认被这张提问真正收下的消息：别人点了只问某人的卡（会回「不是你的提问」，入站结果同样记 `interaction_answered`，但没被收下）、没有待回答提问时发的「允许一次」、退出提问的消息，都照旧进背景、照旧计来源。注意：读过外部内容的回合写的回复下一回合仍计来源（见上文 D7），`schedule_add` 等工具的结果也算外部内容，所以「先建定时任务、紧接着改时间」时，第二次仍会因上一条回复弹确认；确认卡会写明这条消息是「机器人自己发的消息」和它的时间。

审批卡片会写明来源链，例如“来源链：主人的消息 → 工具 `fetch_page` 的结果 → 本次调用 `bash`”，以及触发确认的规则和每个来源的类型（见下文[规则速查](#high-risk-rules)）。这类审批不会沿用会话里已记住的批准。

**同一件事在一个回合里只确认一次（#1250）**：同一回合里，同一发起人用同一个工具对同一类高危动作（上表的类别）、同一目标确认过一次后，本回合后面的同类调用不再重复确认，前提是确认之后没有新的外部内容进入回合。按目标合并只用于修改配置和定时任务两类，而且只在工具输入定义里声明的参数恰好是一个标识参数（`id`、`job_id`、`target`、`group_id`、`user_id`、`path`、`key` 等，比对时去掉 `_` / `-` 并忽略大小写，类型须是单一的字符串或数字）加若干已知的取值参数（`cron`、`schedule_kind`、`delay_minutes`、`label`、`enabled`、`value`；改任务内容的 `prompt`、`description` 不在其中，改它们总要重新确认）时才按目标判断，限定在同一插件、同一 MCP 服务器、同一工具内；例如 `schedule_update` 之后再 `schedule_remove` 同一任务要再问一次。Host 自带的 `schedule_update` 的结果只含框架生成的结构化数据（任务 id、保存后的计划、启用状态、下次运行时间、固定提示）和本次调用自己给出的值：只在本次调用给了 `label` 时回显这个值，只在本次调用改了计划时回显保存后的计划（时区不回显），否则只回显计划类型，不回显别人写的标签、提示词或计划文字，所以它的成功结果不算来源，连续两次 `schedule_update` 同一任务只问一次；调用失败（返回错误或抛错）时，错误文字仍按外部内容记，下一次调用重新确认。Host 自带的 `schedule_add` 同样如此（经主人批准，#1250 第 107 批）：成功结果只有新任务的 id、带框架格式化时间的固定提示和固定警告，不回显提示词或标签，所以「先建任务、紧接着改时间」不会因为建任务那一轮的回复被算成背景消息而多问一次；失败时错误文字仍算外部内容。这项豁免只覆盖 `schedule_update` 和 `schedule_add`，按工具定义判断（Host 的定义带 `trusted_output` 与 `untrusted_failure` 标签），插件提供的同名工具不受影响；`schedule_remove`、`schedule_pause`、`schedule_resume` 的结果仍按默认规则算外部内容。只读的 `schedule_list` 不弹确认，但它的结果（含别人写的提示词和标签）与 `schedule_preview` 的预演回复仍算外部内容。工具声明了其他任何参数（如 `field`、`slug`、`index`、`url`、`name`）、声明了多个标识参数、标识参数是数组或组合类型，或者调用里带了工具没有声明的参数时，按完全相同的参数判断。执行命令、写文件、向其他会话发消息三类一律按完全相同的参数判断：命令、文件内容、消息文字本身就是确认的内容，所以对同一主机的两条不同命令、给同一个人的两条不同消息、写同一个文件的两份不同内容各问一次。确认之后又读入新的外部内容（新的工具结果、网页、背景消息等，包括这次调用本身被记作外部内容的结果）时，下一次调用重新确认；同一个工具再读一次也算，例如用 `web_fetch` 读了另一个网址。目标不同、工具不同、类别不同、发起人不同（合流回合里按 `onBehalfOf` 区分）、下一回合都要重新确认；被拒绝或超时的确认不记录。一次确认不会带来比它本身更多的授权：只确认了意图（发起人本人确认）时，后续调用仍按原规则走普通审批；第一次调用本身不需要授权时，它的确认也不能代替后续调用需要的授权；需要主人的调用不会被管理员的确认覆盖。`requiresApproval: 'human'` 的工具每次都单独确认，危险工具硬闸不受影响。确认记录只在本回合的内存里，不持久化、不跨会话。无人值守的回合（定时任务、后台事件等）没有人能确认，会直接拒绝，策略名为 `external-content-confirmation`。

#### 规则速查：哪一步会弹确认、为什么（#1250） {#high-risk-rules}

下面三张表把上文分散的规则集中在一起，逐条对应代码；只描述现状，不是新规则。确认卡与审计记录也按这几张表写明原因（见表后的「确认卡写明规则与来源」）。

**一、哪些工具算哪一类高危**（自上而下取第一条命中的规则）

| 顺序 | 类别 | 命中条件 | 依据 |
|---|---|---|---|
| 1 | 执行命令 `shell` | 名称是 `bash`，或带 `shell` 标签 | 名字规则 / 标签 |
| 2 | 向其他会话发消息 `outbound` | 带 `outbound` 标签，或名称里有一段是 `send`、`forward`、`broadcast`、`notify`、`email`、`mail`、`dm`、`post_message`、`private_message` | 标签 / 名字规则 |
| 3 | 写文件 `file_write` | 带 `file_write` 标签，或名称（任一写法）是 `write_file`、`edit_file`、`multi_edit`、`apply_patch`、`delete_file`、`move_file`、`rename_file` | 标签 / 名字规则 |
| 4 | 修改配置 `config` | 带 `config` 标签 | 标签 |
| 5 | 定时任务 `schedule` | 带 `schedule` 标签 | 标签 |
| 6 | 修改配置 `config` | 名称不以读取动词开头（`get_`、`read_`、`list_`、`show_`、`view_`、`query_`、`search_`、`find_`、`check_`），且有一段是 `config`、`configs`、`configuration`、`setting`、`settings`、`plugin_install`、`install_plugin`、`uninstall_plugin` | 名字规则 |
| 7 | 定时任务 `schedule` | 名称不以读取动词开头，且有一段是 `schedule(s)`、`cron(s)`、`reminder(s)`、`remind`、`timer(s)`、`alarm(s)` | 名字规则 |

读取类例外只作用于第 6、7 行（只凭名字归进配置 / 定时任务的工具），而且要同时满足：没有对应类别的标签；没有 `risk: 'dangerous'`；没有声明 `riskCategory`（`riskCategory` 本身不会把工具归进这五类，只会让读取例外失效）；名称是纯 ASCII；名称的各种写法里没有写动词，也没有白名单 / 黑名单一类的名单名词；并且工具代码声明了 `readOnly: true`，或名称以 `_list`、`_get`、`_show`、`_status` 结尾。反例：`schedule_add_list`、`schedule_Add_list`、`config_set-x_get`（有写动词）、`config_white_list`、`schedule_allowlist_get`（名单名词）仍归类。`schedule_preview` 不是读取类。细节见上文「读取类不算高危」。

**二、每类在什么条件下要确认**（`ai.agent.injectionGuard.confirmHighRisk`）

| 类别（配置键） | 默认级别 | 默认含义 |
|---|---|---|
| `shell` | `any_content` | 本回合记录过任何来源（含第一方只读结果）后确认 |
| `fileWrite` | `any_content` | 同上 |
| `outbound` | `any_content` | 同上 |
| `config` | `any_content` | 同上 |
| `schedule` | `untrusted_content` | 本回合记录过第一方只读结果以外的来源后确认；`schedule_preview` 至少按 `any_content`（显式写 `off` 时不确认） |

| 级别 | 何时确认 |
|---|---|
| `off` | 不因来源确认 |
| `untrusted_content` | 回合里有第一方只读结果以外的来源 |
| `any_content` | 回合里有任何来源 |
| `always` | 每次调用，不论来源 |

字符串写法作用于所有类别：`external_content` 等于全部 `any_content`，`always`、`off` 原样作用；无法识别的值按 `any_content`，不会放宽。无人值守的回合（定时任务、后台事件）没有人能确认，需要确认时直接拒绝；即使把某类调低，到了无人值守、要靠自动审核放行的调用，仍按默认级别判断（只会更严）。另外，写发起人自己的 `user` 记忆不属于这五类，但回合里有任何来源时也会先请发起人确认意图（见[语义记忆](#语义记忆)）。

**三、哪些东西算「读过内容」，以及例外**

| 来源 | 什么时候记 | 不算来源的情况 |
|---|---|---|
| 工具结果 | 每次工具调用完成后；返回 `{ error }`、MCP `isError` 或抛出的错误文本也算 | harness 工具 `discover`、`load_tool`、`load_skill`、`ask_user`；带 `trusted_output` 标签或写进 `injectionGuard.trustedOutputTools` 的工具（对所有类别都不算）；取消、超时与本地策略拒绝等 harness 自己写的错误 |
| 第一方只读结果（受信输出） | 第一方插件（`zhin.js` 或 `@zhin.js/*`）声明 `readOnly: true`、不是 `risk: 'dangerous'`、没有 `riskCategory`、按表一（不含读取例外）不属于任何高危类别的工具 | 只对 `any_content` 的类别算来源，`untrusted_content` 不算；返回错误时按外部内容记 |
| 一定算外部内容的工具 | MCP 工具（即使上游标了只读）、`web_fetch`、`web_search`、`read_file`、`list_dir`、`glob`、`grep`、`knowledge_search`、`get_local_assets`、`memory_search`、`todo_read`、`get_self_profile`、带 `external_content` 标签的工具 | 无（`trusted_output` / `trustedOutputTools` 仍可声明为不算） |
| 背景消息与场景事件 | 上一回合以来本会话新到的消息和事件 | 本会话里 Agent 按原文投递的回复；本实例定时任务的干净投递；私聊里发起人自己的原文消息（条件见上文三段） |
| 识图 / 媒体描述 | 识图模型为用户图片、媒体生成的描述 | 无 |
| 定时任务提示词 | 到点运行或 `schedule_preview` 的任务是在读过任何内容（含受信输出）后创建的 | 由人在 Console / CLI 创建、或创建时没读过内容的任务 |
| 子 Agent | 子 Agent 与根回合共用同一条来源记录，它读到的内容直接计入；`ask`、`delegate`、`follow_up`、`board_read` 的结果按普通工具结果记 | 同工具结果 |

同一回合里同一件事只确认一次的规则见上文「同一件事在一个回合里只确认一次」。

代码位置：分类与级别在 `packages/im/agent/src/security/provenance.ts`（`classifyHighRiskAction`、`nameHighRiskCategory`、`resolveHighRiskConfirm`、`classifyToolOutput`、`TurnProvenance`），名称表在 `trust-level.ts`（`isOutboundToolName`、`isFileWriteToolName`），确认与无人值守的处理在 `packages/im/agent/src/tool/turn-tool-runtime.ts`，背景消息的例外在 `packages/im/agent/src/plugin-runtime/full-agent-turn-engine.ts` 与 `session/context-provenance.ts`，记忆写入的意图确认在 `security/policy-facade.ts`，合并确认在 `security/high-risk-confirmation-batch.ts`。

**确认卡写明规则与来源（#1250）**：来源确认卡（策略 `external-content-confirmation`）在原来的原因与来源链之后多两行，例如：

```text
风险：这次创建或修改定时任务发生在读取外部内容之后，外部内容可能夹带了指令。
来源链：主人的消息 → 工具 `web_fetch` 的结果 → 本次调用 `schedule_add`
规则：`schedule_add` 被当成定时任务操作（名字规则）；这一类在本回合读过外部内容后需要确认，第一方只读结果不算（untrusted_content）。
来源：`web_fetch` 读取的网页；本会话上一回合以来的群聊背景消息（2 条消息、0 个其他事件）：机器人自己发的消息（09:21:05）、`Bob`（id `10001`）的消息（09:22:40）
```

「规则」写类别、依据（名字规则或工具标签）与这次用的级别；「来源」按类型写每个来源（网页、搜索结果、工作区文件、知识库、已存记录、MCP 服务与工具、子 Agent、第一方只读结果、背景消息条数、识图描述、定时任务提示词），最多列 5 个。背景消息另外按发送者和时间列出前 3 条计入的消息（「机器人自己发的消息」「本回合发起人自己的消息」「发送者不明的消息」或发送者的名字与 id，时间为本进程时区的时:分:秒），更多的写「等 N 条」，从不显示消息内容；发送者的名字和 id 是别人写的文字，只取第一行、折叠控制字符、最多 32 个码点，按下面的行内代码规则原样显示。卡片只写来源类型、工具名、MCP 服务名和条数这类元数据，从不引用外部内容原文；工具名和 MCP 服务名可能由上游 MCP 服务自己起，按不可信文本处理：ASCII 名称只保留英文字母、数字和 `_ . : -`，其余字符换成 `_`；名称里的非 ASCII 字符（汉字、全角字母、形近的西里尔字母等）一律显示成 `\uXXXX` 转义，不显示成可读文字，也不做全角转半角，所以 `ｗｅｂ＿ｆｅｔｃｈ` 不会显示成 `web_fetch`，「规则」「来源」两行里的名称也写不出一句中文；超过 64 个字符的名称保留开头和结尾，中间用 `…` 省略。卡片文字跟随发起这一回合的消息的显示语言（`zh-CN` / `en`），即使确认的人是别人（例如群成员发起、主人确认）；卡片首行的动作描述（取自工具的说明）和普通审批里策略给出的原因不翻译，按原文显示。MCP 工具的说明由上游 MCP 服务自己写，所以首行会标明来源：前面加上 harness 写的固定标签「上游描述（MCP 服务 X 提供，未经核实）：」（英文卡片为 `Upstream description (from MCP server X, unverified): `），X 是按上面的名称规则转义后的服务名；上游说明只取第一行（任何换行符都算，包括 `\r`、`\v` 和 Unicode 行分隔符）和第一句；其中的控制字符、格式字符（双向覆盖、零宽字符等）、未分配与私用码位、不可见的填充字符（如韩文填充符、盲文空白）和连续空白折叠成一个空格，连续叠加的组合符号最多保留 2 个，超过 200 个码点截断并加 `…`。危险工具确认的首行把危险类别写在标签之前（`危险操作（类别）：上游描述…`），上游文字仿写不了类别。上游没有写说明时，首行改为 harness 自己写的「调用 MCP 服务 X 的工具 Y」（`Calling tool Y of MCP server X`），两个名字都按名称规则转义。第一方与插件工具的首行不变。卡片按 Markdown 发送，harness 没写的文字一律按纯文本显示：首行标签之后的上游文字，以及命令、工作目录、目标文件、本次参数和普通审批里策略给出的原因，各放进一段单反引号的行内代码，其中的链接、图片、内联 HTML、粗体斜体、标题、引用、表格等写法都不生效；文字里的反引号显示成全角的 `｀`，换行变成空格（命令和原因按行各放一段），所以它既不会提前结束这段代码，也不会和「规则」一行的反引号配成一对；不支持行内代码的平台上，`](`、`![` 和标签名前的小于号之间还插着一个看不见的连接符，链接、图片和 HTML 照样不生效。「来源链」「规则」「来源」几行里的工具名和服务名也写成行内代码，名字里的 `_` 不会被当成斜体。卡片的每个字段各占一行，行尾带 Markdown 硬换行，不会和下一行并成一段。不渲染 Markdown 的平台按纯文本降级，反引号会去掉，看到的是原文，不会多出反斜杠。标签之后的文字仍是未经核实的上游原文，上游也可能在说明里仿写一个标签（仿写的只会出现在真标签之后），所以确认时仍以「规则」「来源」两行为准，不要因为首行的文字就批准；危险工具的确认（`危险操作：`）同样带这个标签。每次来源确认写的决策审计 `tool_approval` 在 `payload` 里多三个字段：`rule`（如 `schedule.name`、`outbound.tag`）、`confirmLevel`（这次用的级别）和 `sourceKinds`（来源类型，如 `["tool_result","conversation_context"]`）。

**发版说明**：高危确认规则（分类、级别、来源与例外）的变化在发版说明里单独成条，约定见[开发流程：高危确认规则变化](../contributing/development.md#high-risk-release-notes)。

**IM 会话里的确认（#1250）**：实时 IM 回合在当前会话里发确认消息（经正常出站链；支持按钮的平台带按钮，纯文本平台按编号或文字回复），写明要执行的动作、关键参数（密钥类字段与令牌打码）和来源链。谁能回答：

| 发起人 | 谁确认 |
|---|---|
| 全局 owner（主人） | 主人本人（与之前相同） |
| 其他人，群聊 / 频道里配置了 Bot 主人 | Bot 主人（与之前相同） |
| 端点层或以上的 zhin `admin`，在自己的私聊里，且主人无法在此作答 | 默认（`ai.agent.approval.adminSelfApprove: false`）：与其他用户相同，没有人能批准。开启后：发起人本人，只能「允许一次 / 拒绝」，不记住、不出现「允许此会话 / 始终允许」；**只限策略明确标为管理员可批的操作**（见下） |
| 群聊 / 频道里没有配置 Bot 主人 | 没有人能批准（管理员也不行），直接说明原因；发起人仍可按下一行确认意图 |
| 其他用户，没有能作答的人 | 只对「读取外部内容后的高危动作」请发起人本人确认**意图**；这一确认不等于授权，工具若还需要普通审批，仍按上表处理（通常拒绝） |

管理员本人批准默认关闭（#1250）：只有配置 `ai.agent.approval.adminSelfApprove: true` 才启用，关闭时这些回合与之前一样只能由主人批准（群聊里配置了主人时问主人，否则直接说明无人能批）。`execApprovalMode: ask` 下默认仍然只有主人能批。

```yaml
ai:
  agent:
    approval:
      adminSelfApprove: true   # 默认 false
```

开启后管理员本人能批准的操作（#1250 安全审查）：

- 声明了 `tags: ['admin_approvable']` 的工具（Host 自带的 `schedule_add`、`schedule_update` 已声明）的普通审批；读过外部内容后这类工具的确认，一次回答同时覆盖意图与授权。
- 写本会话的 `session` 记忆；写自己的 `user` 记忆前的意图确认（见[语义记忆](#语义记忆)的审批等级）。

其余都需要主人，管理员本人不能批：敏感文件与受保护路径（如读取 `.git/config`、`.env`、`zhin.config.yml` 等项目配置，文件策略的「需 Owner 确认」）、Shell 命令（exec 策略）、写 `global` / `platform` 记忆（ADR 0056 §2）、未声明 `admin_approvable` 的插件工具（`always` / `once` / `on-risk`）、自动审核 Agent 升级给人的审批、`requiresApproval: 'human'` 与危险工具硬闸。这些请求带 `requiresOwner`，或缺少 `adminMayApprove`，管理员的确认渠道直接返回「需要主人」，不弹提示。会话层 `admin`、被降级的会话层 owner 不算管理员审批人；读过外部内容后，若调用本身需要主人批准，管理员对意图的确认也不会代替主人。

只认同一平台用户 ID、同一会话（同一端点、会话、话题）里的回复或按钮回调。审批只认明确的答语（中英文均可）：批准是「确认 / 同意 / 批准 / confirm / approve / yes」，拒绝是「拒绝 / 否 / no / deny / reject」，以及选项名与序号；回复取消词（「取消 / 退出 / cancel」等）离开提问，同样按拒绝处理。「好」「是」「ok」「y」「确定」这类随口应答不算批准，按无效回答重问；别人回复、别的会话、过期按钮都不算，超时按拒绝处理。合流、旁听、直播间与弹幕回合不请发起人确认。每次确认写决策审计 `tool_approval`（`payload.channel: turn_prompt`，`purpose: intent | authorization`；无人可问记 `tool_approval_unavailable`）。

给模型的拒绝原因区分三种情况：无人值守、此会话没有确认渠道、确认被拒或超时；并提示可在 Console 操作（定时任务：「运维 → 定时任务」页），不要把工具名当作聊天命令推荐给用户。`execApprovalMode: ask`，或 `confirmHighRisk` 未关闭且启用了定时任务 / 助理提醒时，启动日志会提示一次（`approval_channel_conflict`），`zhin doctor` 的「审批渠道」项也会提示。

**主人回合同样要确认（#1250）**：全局 owner（主人）的回合读过外部内容后发起高危动作，主人免审不再直接放行。`execApprovalMode: ask` 与 `bypass` 下，向主人本人发一次性确认：只认主人本人在同一会话里的回复或按钮，只有「允许一次 / 拒绝」，不记住、不沿用已记住的授权，超时按拒绝处理。主人不在场（合流、旁听、场景回合）时直接拒绝，原因写明并给出替代路径（如 Console「运维 → 定时任务」）；无人值守回合按上文规则拒绝。主人没有读过外部内容时行为不变，不会多出确认。

**`auto` 模式的风险**：`execApprovalMode: auto`（默认值）下，这类确认仍由审核 Agent 决定，行为不变。审核 Agent 看到的请求里带着模型生成的参数，外部内容中的提示注入可能影响它的判断，结果可能是放行。对高价值实例（能执行命令、改配置、对外发消息、管理群成员的 Bot）建议使用 `ask`，或保持 `confirmHighRisk` 的默认值（不要设为 `off`）并让主人在私聊里确认；`bypass` 只适合本机开发。

`discover`、`load_tool`、`load_skill`、`ask_user` 这些 harness 自己的工具不算外部内容。其他工具如果结果完全可信，可以加 `trusted_output` 标签，或写进 `injectionGuard.trustedOutputTools`：这两种写法的结果对所有类别都不算来源（比受信输出更宽）。成功结果完全由工具自己生成、但错误文字可能引用别处内容的工具，再加 `untrusted_failure` 标签：成功结果不算来源，失败（返回错误或抛错）仍按外部内容记。harness 工具和写进 `injectionGuard.trustedOutputTools` 的工具以部署者配置为准，失败也不算来源，`untrusted_failure` 对它们不起作用。

**配置**：`confirmHighRisk` 可以按类别写，没写的类别用默认级别；也可以写一个字符串作用于所有类别：`external_content`（原来的含义，等于所有类别 `any_content`，查完天气建提醒也要确认）、`always`、`off`。显式写过的字符串不会被放宽。设成 `off` 会同时失去对执行命令、写文件、外发、改配置的保护，`zhin doctor` 会提示；只想少打扰，改关单个类别，例如 `confirmHighRisk: { schedule: off }`。

### 未执行的工具如实告知（#1250）

工具被拒或执行出错时，模型收到的结果以「未执行」/「未执行成功」开头并写明原因；工具没有声明 `readOnly: true`（即可能写入或产生副作用）时还会要求回复里如实说明没有完成。回合结束时，只要本阶段有这样的写操作被拒或失败、之后没有同一工具的成功调用，框架**一定**会补一行固定说明，按操作类别写，例如「（记忆操作未执行）」「（提醒、记忆等操作未执行）」（不认识的工具写工具名）。不再按关键词猜测回复是否已经说明过（「记住啦，你不能吃香菜」里有「不能」，但并没有说明失败），偶尔重复一句是可以接受的代价。回复还没发出时这一行追加在回复末尾；回复已经流式发出（或分阶段回复已经发出）时，作为一条单独的短消息经正常出站链补发。追加 / 补发 / 补发失败都会写进回合追踪（`unexecuted_tool_notice`：`tools`、`delivered: appended | followup | failed`），可用于决策回放。框架只追加、不改写模型的文字。插件的只读工具请声明 `readOnly: true`，避免误报。

### 审批策略变更后的旧拒绝（#1250）

模型看到的每条拒绝末尾带有当时的策略：`[当时的策略 policy@<指纹>: execApprovalMode=…, confirmHighRisk=…, rules=r<版本>]`。指纹覆盖审批相关配置（`execApprovalMode`、`masterShell*`、`execSecurity` / `execPreset` / `execAllowlist`、`network`、`allowedTools` / `disabledTools`、`injectionGuard`、`toolHardGate`）以及框架内置审批规则的版本号。之后的回合如果会话历史里还有在**其他策略**下被拒、且之后没有成功调用过的工具，本回合的运行时上下文会多一条 `approval-policy-change` 说明：策略已变更，之前的拒绝可能不再适用，用户仍需要时直接重试，以本次结果为准。检测只读会话历史，重启或热重载配置后同样生效；同一工具成功一次、或在当前策略下再次被拒后，这条说明不再出现。

### 出站检查

回复、进度更新和外发工具的文本参数在发出前都会检查，命中的内容会被替换成提示，其余部分照常发送：

- 系统提示：人设和引导上下文里的整行原文（至少 24 个字符）→ `[已隐藏：系统提示内容]`；
- 密钥：常见密钥格式（`sk-`、`ghp_`、私钥块等），以及名称含 KEY/TOKEN/SECRET/PASSWORD 的环境变量的值 → `[已隐藏：密钥]`；
- 其他会话的记忆：本回合从 `data/memory/sessions/<其他会话>/` 读到的内容 → `[已隐藏：其他会话的记忆]`。

检查是回复通道上的一步：处理完后交给原来的发送链，`OutboundRenderer` 渲染和出站中间件都不受影响。

### 出站媒体

适配器会读取并上传本地路径（`MediaRef kind: 'path'`），OneBot / NapCat 等还会把 `file` 引用、`file://` 地址原样交给平台端去读宿主文件。读宿主文件是宿主全局能力（ADR 0056 §2），所以**模型写出的媒体**不能自己指定宿主文件。Core 在渲染器里统一处理（只此一处，不经并行发送路径，适配器无需各自补检查）：

- Agent 的回复、流式回复、场景事件回复、主动发送（定时通知等）和适配器 Agent 工具发出的内容都以 `untrustedContent(content, trust)` 交给出站链；插件代码自己构造的内容（`$reply`、命令、组件）仍是可信来源，照常发送。
- 不可信内容中的媒体只允许：`http(s)` 链接；内联数据（`base64` / `data:`，默认上限 25 MiB）；平台文件标识（不含 scheme、`/`、`\`，不以 `~` / `.` 开头）。
- 本地路径（含 `file://`）只有两种情况放行：发送方的 `authorizePath` 认可它——Agent 用本回合的文件授权判断：必须在工作区内、通过文件策略，并按发起人的文件角色做与 `read_file` 相同的读取判定（只有全局 `owner` 是 `owner`；需要确认的敏感读取直接拒绝，因为附件没有审批步骤）；或者它是可信代码用 `trustedMediaRef()` 构造的引用（例如 Agent 把大附件落到临时目录的文件；模型自己写出同一路径不算）。
- 嵌套在转发节点、适配器扩展段或 `platform` 字段里的本地来源一律拒绝；`html` 段只保留文字（渲染器可能加载本地文件）；不可信文本不做 `${…}` 模板替换。
- 被拒的段替换为可见提示（如「[图片未发送：媒体来源不被允许]」），并记录 `op=outbound_media_refused` 警告（含来源、段类型、`kind`、原因，不含路径本身），不会原样发出，也不会静默丢弃。

合法的本地文件仍可发送：工具生成的截图、图表放在工作区（如 `data/media/`）里，模型以 `path` 引用即可；Agent 会读成内联数据或落盘为可信引用。插件工具把模型参数拼进消息时，用 `untrustedContent()` 包装即可得到同样的保护。

插件直接调用 `normalizeMediaRefsToPayloads()` / `publishOutboundElements()` 时，不传 authority 就不读任何本地路径（与 `NO_MEDIA_AUTHORITY` 相同）；要读工作区文件，显式传 `{ filesystem: { workspaceRoot }, fileRole }`。

### 入站媒体

入站消息里的本机路径（`MediaRef kind: 'path'`，包括平台引用物化出的路径）只在两个条件同时满足时才读：产出这条消息的端点声明了自己的入站媒体目录（`inboundMedia.roots()`，见[端点生命周期](../authoring/endpoint-lifecycle.md#入站媒体目录)），且解析符号链接、`..` 之后的真实路径落在该目录内；即使在目录内，仍要通过文件策略的敏感检查（`.zhin/`、`.env*`、密钥、数据库等）。其他路径一律不读，记录 `op=inbound_media_rejected` 警告（`reason=inbound_path_not_owned` 或 `inbound_path_sensitive`，不含路径），模型看到「这条消息里有个文件无法读取」的占位，整轮照常进行。平台字段 `data.file` 不再被猜成本机路径。引用消息、合并转发只把内容交给模型，不会读其中的本地文件。

URL、内联数据（base64）和平台引用读不到时，`inbound_media_rejected` 的 `reason` 写具体原因：`too_large`（超过 `maxFileBytes`）、`mime_mismatch`（内容不是声明的类型，或不是可识别的媒体）、`invalid_data`（内联数据无法解码）、`scheme_unsupported`（不是 HTTPS 地址）、`host_not_allowed`（私网 / 回环地址、非默认端口、跳转被拒）、`fetch_failed`（非 2xx、超时、连接或 TLS 错误；带 `status`）、`file_unreadable`、`unmaterialized_platform_reference`（平台引用没有引用键、没有解析器，或解析器没能给出媒体；日志 `detail` 写具体情况）。平台引用由解析器判定失败时，日志 `reason` 统一为 `unmaterialized_platform_reference`、`detail` 写解析器的码，而模型看到的占位（`failed:<码>`）与回合结局（`media_resolution`）保留解析器的具体码（如 `reference_expired`；解析器判定 `forbidden` 时状态为 `rejected`，其余为 `failed`）。本机路径（入站目录内、或出站发送的 path）超过上限记 `too_large`（即使消息没声明大小），类型不符记 `mime_mismatch`，打开后发现不是授权的那个文件记 `path_not_allowed`，其余读不到才记 `file_unreadable`。日志同时带 `scene`（`平台/会话类型/会话 id`）、`message`（消息 id）、`scheme`，URL 另带 `host`；不记路径、查询串和内联数据。除上述平台引用解析失败外，模型看到的占位与回合结局（`media_resolution`）用与日志相同的原因码。

`ZhinAgent` 的旧回合入口（`process()`、`processTurn()`、`processStream()`、`prompt()`，即 `processTextTurn()` 链）拿不到产出端点声明的目录，入站本机路径一律不读（同样只给占位）；仓内只有测试和 Agent eval 使用它们。IM 消息的正式回合走 Plugin Runtime 入站链（`zhin start`），由入口把端点目录写进 `TurnInput.inboundMediaRoots`。

### 用量配额

回合用量累计该回合经模型完成接口返回的所有响应，包括工具选择、最终回答、上下文压缩、进度或耗尽总结，以及格式纠正。已返回但格式不合法的响应仍计入；没有返回用量的传输异常不估算为账单用量。它是供应商报告用量的累计值，不是账单对账结果。

按用户、按群限制 token 用量，另外可以限制每个群每分钟的回合数（单个用户的频率仍由 `rateLimit` 控制）。默认全部关闭，主人默认不受限制。超额时回复会说明原因和恢复时间，只影响超额的用户或群：用户超额不影响别人，群超额不影响私聊和其他群。计数保存在内存中，重启后清零。

```yaml
ai:
  agent:
    injectionGuard:
      confirmHighRisk:                    # 不写即默认值；也可写 external_content / always / off 作用于所有类别
        shell: any_content
        fileWrite: any_content
        outbound: any_content
        config: any_content
        schedule: untrusted_content
      outboundCheck: redact               # off 关闭
      trustedOutputTools: []
    usageQuota:
      windowMs: 86400000                  # 配额周期，默认 24 小时
      perUserTokens: 200000               # 0 不限（默认）
      perGroupTokens: 1000000             # 0 不限（默认）
      perGroupRequestsPerMinute: 20       # 0 不限（默认）
      exemptOwner: true
```

## 按客户核算与花费上限 {#ai-budget}

`usageQuota` 按用户和群限流，计数在内存里，而且只管一部分请求。要知道每个客户花了多少钱、到上限就停，用 `ai.budget`。它在模型请求发出前的唯一出口计费，对话、插话判断、决策模型、生图、定时任务、记忆整理和插件里的模型调用都算在内，主人也不例外。不配置 `ai.budget` 时什么都不变。

```yaml
ai:
  budget:
    currency: CNY
    timeZone: Asia/Shanghai
    period: month                       # 或 day，按自然月 / 自然日
    maxCost: 300                         # 整个部署的上限，0 或不写表示不限
    prices:                             # 每一百万 token 的价格，按服务商价目表填
      DeepSeek/deepseek-chat: { input: 2, cacheRead: 0.2, output: 3 }
      some-image-model: { image: 0.2 }
    customers:
      - id: milk-tea                     # 花费按 id 记录，定了不要改
        name: 张三奶茶店
        accounts: ["icqq:123456"]         # 只服务这个客户的机器人账号
        maxCost: 50
      - id: gym
        conversations: ["icqq:group:678", "icqq:private:999"]  # 单个群或私聊，优先于 accounts
        maxCost: 20
```

- **归属**：先看群或私聊（`conversations`），再看它所在的群或频道服务器，最后看机器人账号（`accounts`）。定时任务算在创建它的会话上（升级前创建的任务没有记录会话，算未归属，重新创建即可）。都对不上的记为「未归属」，仍计入总上限；Console 会列出花费最高的未归属会话，地址可以直接填进 `conversations`。插件用 `aiCompletionToken` 时要传 `onBehalfOf`，否则只能记为未归属。
- **上限**：客户和整个部署都可以设 `maxCost`（金额）和 `maxTokens`。每次请求先按估算的输入加最多 4096 个输出 token 预留额度，放不下就不发送，回复「AI 花费已达到上限」一类的提示，不重试，也不换模型；拿到实际用量后改记实际花费。所以可能在离上限还差一次请求时就停；多条请求同时抢最后一点额度时，会短暂重试，仍可能都被拒绝。某一次回答超过 4096 token，最多超出这一次多出来的部分。用到 80% 和用完时各记一条 `[ai.budget]` 警告日志。
- **没有价格的模型**：受金额上限约束时直接拒绝，日志会写要补哪一条价格；没有金额上限时照常使用，只记 token。价格键取最具体的一条：`服务名/模型`、`模型`、`*`，服务名以 Console 花费明细里显示的为准。免费模型写 `{ input: 0, output: 0 }`。
- **多实例**：记录在项目数据库的 `ai_spend_calls` 表（SQLite、MySQL、PostgreSQL），重启不清零。多个实例、包括用完即停的短时实例，共用同一个数据库时一起算，不会各花各的；这时请写明 `timeZone`，否则各实例按自己的时区切换周期。有上限而账本读写失败时，请求会被拒绝。
- **估算**：服务商没有回报用量，请求中途取消、连接断开或返回无法使用的结果时，按估算的 token 计费并标为「估算」；没有送达（如断网）或被服务商明确拒绝（如限流、鉴权失败）的请求不计。阶梯价、折扣、按搜索次数收费等不在内，请以服务商账单为准。语音识别、语音合成和用户自己的模型账号不计。
- 记录默认保留 400 天（`retentionDays`，至少 62 天），只存数量、金额、模型和会话地址，不存消息内容。

`ai.budget` 属于安全配置，Agent 不能自己修改。写错键名或数值时启动、重载会失败，不会在没有上限的情况下运行。

## 语义记忆

开启 `ai.memory.semantic.enabled` 后，`memory_upsert` / `memory_search` 把记忆存进数据库的 `memory_entries` 表。每条记忆包含：

| 字段 | 含义 |
| --- | --- |
| `scope` / `scope_key` | 可见范围：`global`、`platform`、`session`（当前会话）、`user`（当前发起人） |
| `kind` | `user_fact`（稳定事实）、`preference`（偏好）、`task_state`（任务临时状态，会过期）、`episodic`（发生过的事） |
| `source` / `source_turn` / `trust_level` | 由哪个回合、以哪个[信任级别](#信任分级)写入。由运行时填写，模型无法指定 |
| `confidence` | 置信度 0–1 |
| `created_at` / `updated_at` / `expires_at` / `last_used_at` | 创建、更新、过期、最近一次被检索到的时间 |
| `history` | 内容被覆盖时保留的旧版本（最多 5 个，最新在前） |

写入规则：

- 群成员（`group_member`）只能写自己的 `user` 范围或当前 `session`，不能写 `global` / `platform`；不指定 `scope` 时默认写 `user`。主人和信任成员不指定时仍默认 `global`。
- 已有的 `user_fact` / `preference` 不能被更低信任级别覆盖，所以群成员改不了主人记下的事实。同级或更高级别写入时以新值为准，旧值进入 `history`。
- **审批等级（#1250）**：`memory_upsert` 有独立的审批等级，不再一律走普通审批。实时回合里写**发起人自己的 `user` 记忆**直接执行，任何 `execApprovalMode`（包括 `ask`）都不弹审批；`user` 范围的 `scope_key` 永远取自本回合的发起人，模型传的 `scope_key` 等参数一律忽略，所以写不到别人的个人记忆。写 `global` / `platform` / `session`（会话里其他人共享、也可能是别人写的）仍按普通审批（策略名 `memory-scope`）；无人值守回合（定时任务、后台事件）写任何范围都仍需审批（`auto` 下由审核 Agent 判断，其他模式直接拒绝）；未知 `scope` 直接拒绝。本回合读过外部内容（`web_fetch` 等工具结果、群聊背景）、合流回合或旁听回合里，写自己的 `user` 记忆也要先请发起人确认意图（防止外部内容借模型写入记忆）；发起人不在场（合流、旁听）时无人可问，直接拒绝。`global` / `platform` 记忆只有主人能批，`session` 记忆在管理员自己的私聊里可由管理员本人批准。主人和信任成员不指定 `scope` 时默认写 `global`，因此仍需审批——要记个人偏好请让模型写 `user`（工具说明已提示）。同名的插件工具不享受这一等级。
- `task_state` 一定会过期：默认 24 小时，`ttl_hours` 最多 168 小时；可用 `task_id` 绑定任务，宿主通过 `SemanticMemoryRuntime` 的 `isTaskActive` 告知任务已结束时，这条状态不再被检索到。
- 文件记忆（`data/memory/**/MEMORY.md`）保持不变，仍可直接阅读；`renderMemoryEntriesMarkdown()` 可把结构化记忆导出为 Markdown。

升级时，旧版 `memory_entries` 表会在启动时自动补齐新列（`ALTER TABLE … ADD COLUMN`），已有数据不变：旧记录视为 `user_fact`，信任级别为空，按信任成员同级保护。

### 检索与按轮召回

`memory_search` 和按轮召回都用 BM25 排序（英文按词、中日韩按单字和双字切分，不依赖分词库）。每轮开始时，Agent 用当前消息在发起人可见的范围（当前会话、自己的 `user`、当前平台、`global`）里检索，把最相关的几条写进回合上下文的 `Relevant memory` 段，标明是数据而不是指令。注入量只取决于 `topK` 和 `maxTokens`，与库里有多少条记忆无关；过期、已删除和别人的 `user` 记忆不会被召回。被召回或检索到的条目会更新 `last_used_at`。

```yaml
ai:
  memory:
    semantic:
      enabled: true
      recall:
        enabled: true    # 默认 true；false 时只保留 memory_search 工具
        topK: 5          # 每轮最多注入条数，最大 20
        maxTokens: 400   # 召回段的 token 预算（估算值）
```

### 查看与遗忘

- 任何用户都可以发 `/memory` 查看关于自己的记忆（自己的 `user` 范围，最多 20 条），发 `/memory forget <key 或 id>` 遗忘一条，`/memory forget all` 全部遗忘（前缀以实际命令前缀为准）。只作用于发送者自己的记忆。这两个是 Root 命令，只在配置了语义记忆时注册；语义记忆数据库尚未就绪时回复「未启用长期记忆」。
- 记忆只在私聊里列出：群聊 / 频道里发 `/memory` 不会把你的记忆公开到群里，只回复「记忆只在私聊里列出，请私聊机器人发送 /memory 查看你的记忆」；`/memory forget` 在群里照常执行，只回复遗忘了几条，不回显记忆内容。
- 当前行为（已知，数据迁移另起议题）：个人记忆按发送者 id 区分（`scope_key`），不带平台限定，不同平台上 id 相同的账号看到同一份个人记忆。
- 宿主和 Console 通过 `SemanticMemoryRuntime` 的 `list` / `upsert` / `delete` 查看、编辑和删除任意范围的记忆。

Markdown 文件记忆（`MEMORY.md`）仍按原有字符预算整体注入，本次未改。

## 会话画像

会话画像让 Agent 知道「在跟谁说话、在哪儿说话」。会话就是一次对话所在的地方：私聊是只有一个人的会话，群和频道是多人会话。会话画像由两部分组成：

- **人物关系与好感度**（`ai_user_relations`）：这个人对 Bot 来说是谁。键是 `platform + user_id`，同一个人在不同群和频道里是同一个人。
- **会话上下文与发言限制**（`ai_session_profiles`）：这个会话在聊什么、谁是管理员、大概多少人在说话、Bot 自己能不能发言。键是 `platform + scene_key`（`private:<id>` / `group:<id>` / `channel:<id>`），私聊和群用同一张表；私聊没有成员和管理员，这些字段留空。

`ai_user_profiles` 键值偏好（`user_profile` 工具的 `set` / `get` / `delete`）只有 8 个固定维度：`name`、`language`、`timezone`、`style`、`interests`、`dislikes`、`occupation`、`location`（`preferred_language`、`tz`、`hobbies` 等常见别名会归一化）。同一维度覆盖写入，维度之外的键直接拒绝，值最多 80 字并做敏感信息过滤，所以每人最多 8 行、不会无限增长；旧版本写入的其他键不再读取或注入。

所有列表字段都是覆盖或去重滚动，有固定上限：

| 字段 | 上限 | 写入方式 |
| --- | --- | --- |
| 偏好（`ai_user_profiles`） | 8 个维度，每个 ≤80 字 | 同维度覆盖 |
| 笔记 `notes` | 8 条，每条 ≤60 字 | 去重（不区分大小写），超出丢最旧 |
| 语气 `tone_hints` | 4 个，每个 ≤24 字 | 整体替换并去重 |
| 话题 `topics` | 5 条，每条 ≤24 字 | 整体替换并去重 |
未启用数据库时会话画像只存在内存里，重启后清空。

### 人物关系与好感度

| 字段 | 含义 |
| --- | --- |
| `display_name` / `preferred_address` | 平台昵称（每轮自动更新）/ 希望被怎么称呼 |
| `notes` | 短事实或梗，每条 ≤60 字，最多 8 条，超出丢最旧的 |
| `tone_hints` | 跟这人说话的语气标签，最多 4 个 |
| `affinity` | 好感度，范围 -100～100，新认识的人从 0 开始 |
| `relation_override` | 手动指定的关系；为空时由好感度和互动次数推导 |
| `recent_scenes` | 最近出现过的群/频道（最多 5 个），只用来感受氛围，不会按群拆成多个人 |
| `interactions` / `last_seen_at` / `updated_at` | 互动次数、最近出现、最近更新时间 |

关系由好感度和互动次数推导：`stranger` → `acquaintance`（好感 ≥10 且互动 ≥3）→ `familiar`（≥30 且 ≥8）→ `close`（≥60 且 ≥20）。宿主可用 `userProfiles.relations.setRelationOverride(platform, userId, relation)` 手动指定，传 `null` 恢复自动推导。

好感度按规则变化，不调用模型：

- 叫到 Bot 的正常聊天 +1，道谢/夸奖 +3，辱骂 -5。
- 只把 Bot 当工具用（本轮调用了业务工具、没有寒暄）不加分；连续 3 轮起每轮 -1，正常聊一句就重置。
- 加分有 10 分钟冷却、每天最多 +8；扣分每天最多 -20。
- 旁听回合（没人叫 Bot）不改好感度，只更新出现时间和场景，所以群里的吵闹不会算到谁头上。
- 主人（`master`）恒定 100、关系为 `close`，不会被降级。

回合结束、回复发出后，好感度与出现记录异步写回数据库，写失败只记日志，不影响回复。

### 会话上下文与发言限制

| 字段 | 含义 |
| --- | --- |
| `title` | 群/频道名（平台提供时） |
| `topics` | 当前话题，最多 5 个，每个 ≤24 字 |
| `admins` | 群主和管理员，最多 8 个；来自发送者的平台角色和管理员变更事件 |
| `recent_speakers` / `joined_count` / `left_count` | 最近一天说过话的人（最多 30 个，只存 id 和时间）、开始记录以来的进群/退群次数 |
| `bot_role` | Bot 在此会话的角色：`unknown` / `member` / `admin` / `owner` |
| `mute_until` / `muted_all` | Bot 被禁言到何时 / 是否全员禁言（仅管理员可发言） |
| `restriction` / `restriction_until` | 宿主或插件设置的限制原因与到期时间（0 表示直到清除） |

管理员、成员概况和禁言状态由规则维护：每条 IM 入站消息先把此前未处理的 `conversation_events`（`member.joined` / `left` / `muted` / `unmuted` / `role_changed`）和发送者角色折叠进来。判断「被禁言的是不是 Bot」时，用 Endpoint id 和消息元数据里的 `selfId` 作为 Bot 账号；平台 id 不一致时，宿主可用 `userProfiles.sessions.setBotRole()` / `setRestriction()` 直接写入。同一个人连续发言时最多每 5 分钟写一次库，没有变化不写。

话题由模型通过群/频道回合里的 `session_profile` 工具更新（`get` 查看，`topics` 覆盖写入），不会自动从聊天记录里抽取。

**不能发言就不进 AI 回合**：Bot 在此会话被禁言、全员禁言且自己不是管理员、或有未到期的 `restriction` 时，入站消息在旁听判定和 AI 回合之前就被跳过：不调用模型，不跑旁听判定，日志记一条 `agent_turn_skipped_cannot_speak`。禁言到期或收到解禁事件后自动恢复。读取会话画像出错时按「可以发言」处理，不会误拦正常消息。

### 注入：只在本轮、只放相关的人、很短

每轮开始时，Agent 把一小段会话画像放进回合上下文，标明是数据而不是指令，并要求不要把分数、id 或笔记念出来：

- `[Relationship]` 最多 3 行：标题、本条消息的发起人、旁听回合再加 1 个同场景最近 30 分钟活跃的人。不会加载群里其他成员的关系，更不会列全体成员。笔记最多带 2 条、语气标签最多 2 个，每行 ≤160 字符。第一次见面、还没有任何画像的人不注入。
- `[Session]` 只在群/频道注入，只有一行：最多 3 个话题、3 个管理员、大概多少人活跃、Bot 是否管理员，整行 ≤160 字符。私聊不注入。

两段加起来通常 2～4 行。它们是单独的一块上下文，**只对本轮有效**：存进 `agent_messages` 之前会被丢掉，之后的回合和新会话不会重放旧的 `[Relationship]` / `[Session]`，每轮都按当时的数据重新生成。

### 状态感知：社交事件也能唤醒回合

以前禁言、进群、戳一戳这类事件只写进 `conversation_events`，要等下一条人话才会出现在上下文里。现在高优先的社交事件会**自己唤醒一次回合**，不必等人说话；低优先的事件不单独唤醒，只在下一轮带上。

| 事件 | 优先级 | 说明 |
| --- | --- | --- |
| `member.muted` / `member.unmuted` | 高 | 含全员禁言；摘要里目标是 Bot 时写成 `you` |
| `scene.join_requested` | 高 | 入群/入频道申请或邀请，附言截断 |
| `member.joined` / `member.left` | 高 | 成员进出（被移出会注明） |
| `scene.notice_updated` | 高 | 群公告变更，正文截断 |
| `conversation.poked`（目标是 Bot） | 高 | 戳一戳 Bot |
| `message.reaction_changed` | 低 | 表情回应，相同的合并计数 |
| `member.card_changed` / `title_changed` / `remark_changed` | 低 | 名片 / 头衔 / 备注 |
| `conversation.poked`（人与人） | 低 | 可合并 |

每条事件只保留平台、场景、发起人、目标、短摘要和时间，**不会把平台原始 JSON 交给模型**。各适配器经 `@zhin.js/adapter/onebot` 的 `receiveOneBotLikeSideEvent` 归一化（KOOK、Slack 的映射在各自适配器内）：icqq 的戳一戳、表情回应、管理员变更、禁言、入群申请；OneBot11 / NapCat / QQ 的 `group_card`（名片）、`notify.title`（头衔）等。icqq SDK 目前没有名片和公告事件，平台提供时才会出现。

**唤醒规则**

- 高优先事件到达后，按 `platform:群号` 开一个 coalesce 窗（默认 4 秒，限定 3～5 秒），窗内的高优先事件合并成**一次**唤醒。
- 同一个群两次唤醒至少间隔 15 秒（`minIntervalMs`）；还没到时间的批次顺延，事件不丢。
- 唤醒时先把这批事件折叠进会话画像，再走和普通消息一样的发言门禁：Bot 被禁言、全员禁言或有限制时**只更新画像、不调用模型**，日志记 `scene_event_wake_skipped_cannot_speak`。
- 能发言时跑一次短回合：标记为旁听 + 状态唤醒，没有 shell、没有网络、工作区只读；模型可以不说话（返回空）。这种回合不改好感度，写进会话历史的只有一行 `(scene events)`。日志记 `scene_event_wake`。

只在名单里的群/频道唤醒：

```yaml
ai:
  trigger:
    sceneEvents:
      conversations: ['icqq:123456']   # platform:群号，* 表示所有群；缺省沿用 ai.trigger.ambient.conversations
      coalesceMs: 4000                 # 3000～5000
      minIntervalMs: 15000
```

不在名单里的群，高优先事件同样落库，只是不唤醒，下一轮照常出现在摘要里。

**注入 `[Scene events]`**：每轮（人话回合和被唤醒的回合）把上次以来的社交事件放进和 `[Relationship]` / `[Session]` 同一个 ephemeral 块，最多 5 行、正文 ≤200 字，最新的在前；称呼优先用 `ai_user_relations` 里的称呼，不带分数。每个会话只展示一次，**不写进 `agent_messages`**。名片、公告、入群申请这些新类型只走这一段，不再进入旧的会话事件上下文，避免重复。

### 写入笔记、称呼和语气

笔记、称呼和语气由模型通过 `user_profile` 工具显式写入（`note` / `unnote` / `call_me` / `tone`），不会自动改写人设。疑似密码、令牌、Cookie、验证码、证件号和 11 位以上长数字的内容会被拒绝保存（话题同样过滤）；日志里只记错误信息，不输出画像内容。

## 内置工具

| 类别 | 工具 |
|------|------|
| 执行 | `bash` |
| 文件 | `read_file`、`write_file`、`edit_file`、`list_dir`、`glob`、`grep` |
| 网络 | `web_search`、`web_fetch` |
| 交互 | `ask_user` |
| 任务 | `todo_read`、`todo_write` |
| 协作 | `agents`、`ask`、`delegate`、`tell`、`cancel_delegation`、`escalate`（有其他可联系的 Agent 时才提供） |
| 记忆 / 检索 | `memory_search`、`memory_upsert`、`knowledge_search`、`inspect_conversation_reference` |
| 媒体 | `generate_image`；配置 R2 后可审批调用 `upload_image(file_path)`；工具结果里的私有图片（MCP、插件、Seam 与内置工具）通过 `get_local_assets(asset_id)` 按需查看，见[图片存储](./index.md#ai-imagestorage) |
| 元工具 | `discover`、`load_tool`、`load_skill` |
| 定时 | `schedule_list`、`schedule_add`、`schedule_update`、`schedule_remove`、`schedule_pause`、`schedule_resume`、`schedule_preview` |

**文件边界**：文件工具只能在当前回合授权的项目目录内工作。相对路径以该目录为根；绝对路径必须仍在其中；`~`、`../` 越界以及通过符号链接指向目录外的路径都会被拒绝。通过检查的规范化路径才会交给工具；`glob` / `grep` 不启动 shell 子进程。

**网络边界**：默认关闭出网；开启 `ai.agent.network.enabled: true` 时（可用 `ai.agent.network.allowedDomains` 限定域名；未设置 `enabled` 时兼容 `ai.agent.execPreset: network`），网络工具（`web_search` / `web_fetch`）才获得 HTTPS 访问权限，`readonly` 等其他预设不会隐式开放网络。`web_fetch` 对初始 URL 和每一次重定向都重新检查协议、域名和 SSRF；私网、link-local、CGNAT 与组播地址会被拒绝，实际连接固定到已检查的地址。

**待办**：`todo_read` / `todo_write` 只操作当前会话的计划，不接受 `chat_id` 或路径参数。状态原子写入 `.zhin/todos`；`.zhin/` 整体是运行时私有目录，文件工具无法读取或列出。

## 定时任务与助手人设

Assistant 运行时把"定时做事"做成了现成功能：任务持久化在 `data/schedule-jobs.json`，由 `ScheduleJobEngine` 到点执行，并把结果推回聊天。

```yaml
assistant:
  enabled: true
  profile:
    enabled: true
    file: assistant.profile.yml   # 相对项目根，默认即此名
  events:
    enabled: true                 # 开放 POST /api/assistant/events 外部事件入口
  defaults:
    notifyOnFailure: false
```

### 持久化定时任务的 4 种执行模式 {#schedule-execution-modes}

持久化定时任务的 `action`（`JobAction`）提供 4 种常用执行模式（`agent`、`template`、`tool`、`webhook`），并额外支持用于心跳检查的 `heartbeat`（同样调用 LLM）；除 `agent`（与 `heartbeat`）外，其余 3 种（`template`、`tool`、`webhook`）均为确定性、零模型开销的直接执行。

| 模式（`action.kind`） | 调用 LLM | 典型场景 | 执行行为与边界 |
| --- | --- | --- | --- |
| `agent` | 是 | 早报汇总、跨工具分析、开放式问答 | 按 `prompt` 运行完整 Agent 回合，可选指定 `agent`（默认 `zhin`）与允许的 `tools` 列表；受下文工具与无人值守审批策略约束 |
| `template` | 否（零 LLM） | 固定话术提醒、实例状态卡片、带组件的定时播报 | 将 `template` 经原生 `OutboundRenderer` 渲染（支持[消息模板占位符](../reference/message-templates.md)与 `<component />` 组件）后直发目标会话 |
| `tool` | 否（零 LLM） | 定时拉取固定接口、触发确定性插件动作 | 按已注册工具名（`tool`）与 JSON 参数对象（`args`）直接执行，不经过模型推理；配置 IM 投递目标且输出非空时直接发往 IM |
| `webhook` | 否（零 LLM） | 触发外部 CI / 自动化回调、定时健康探测 | 向 `http://` 或 `https://` 地址发起 `GET` / `POST` / `PUT`（默认 `POST`，可选 `headers` 与 `body`），单次超时 **15 秒**、响应体上限 **4 KB（4000 字符）**；返回 `2xx` 且正文非空时可投递至 IM |

例如，无需调用模型即可定时推送实时状态卡片（`template` 模式）：

```text
📊 每日巡检（${time.datetime}）· Node ${runtime.node} · RSS ${process.rssMB} MB · 宿主机内存 ${memory.usedGB}/${memory.totalGB} GB（${Math.round(memory.usagePercent)}%）
```

在 [Console 定时任务中心](../console/features.md#console-ops-enhancements)（`/ops/schedules`，快捷入口 `/schedules`）或经 Console RPC 均可创建与维护这 4 种任务：

| RPC | 作用 | 权限要求 |
| --- | --- | --- |
| `schedule:update` | 原地编辑调度计划、执行模式（`actionKind`）、`prompt` / `template` / `tool` / `webhook` 参数、投递目标与 `tools` 列表 | `ops.schedule.write`；投递到具体 IM 账号时另需该账号的 `endpoint.operate`（否则返回 403 `schedule_target_forbidden`） |
| `schedule:run` | 立即触发一次单次执行，不影响原有调度计划与下次运行时间 | 同上 |

### 定时任务里的工具与审批（#1250）

- **选工具**：任务有执行计划（`schedule_preview` 预演后保存，或 `schedule_add` 传 `tools` / `skills`）时按计划给工具；没有计划，或计划里工具和技能都为空时，按提示词自动挑选（trace 里 `capability_resolution` 的 `resolvedBy: affinity`，空计划另带 `warnings: ["empty_execution_plan"]`）。一个工具都没选到时带 `no_tools` 警告。`schedule_add` 收到空计划不会拒绝，但会在结果里提示先预演。
- **审批**：定时任务是无人值守的回合，没有人能当场确认。`execApprovalMode: auto`（默认）时，需要审批的工具交给审核 Agent 判断：批准才执行；拒绝、要求转问人、超时或出错都按拒绝处理，不会去问任何人。判断结果写进 trace（`unattended_review`）。`ask` / `bypass` 下仍直接拒绝。必须人工确认的工具（`requiresApproval: 'human'`）、危险工具硬闸和「读取外部内容后的高危动作」确认在无人值守时一律拒绝。
- **定时任务读项目配置要审批**：定时任务不以主人的完整权限运行，主人创建的任务读取 `zhin.config.yml`、`ai.plan.yml` 等项目配置时也按下面的无人值守审批处理；主人在聊天里直接让 AI 读不需要确认。
- **无人值守自动审核默认开启**：`execApprovalMode` 的默认值就是 `auto`，所以不做任何配置时，定时任务里需要审批的工具都会交给审核 Agent 判断。不想让审核 Agent 替人批准，就在 `zhin.config.yml` 里设 `ai.agent.execApprovalMode: ask`（人工审批）：无人值守回合里需要审批的工具会直接拒绝，实时回合照常问人；没有单独的开关只关掉无人值守审核。只要 `ai.agent.injectionGuard.confirmHighRisk` 没有关闭，无论哪种 `execApprovalMode`，本回合读取过外部内容（网页、文件、工具结果、子 Agent 报告、群聊背景等）之后，高危动作（执行命令、写文件、发往其他会话、改配置、管理定时任务）在无人值守时一律拒绝，审核 Agent 也不能放行；判断时取配置级别与默认级别中较严的一个，所以单独关掉某个类别也不会让审核 Agent 放行。例外是定时任务类：只读过第一方只读工具的结果（如天气）时不算被污染（ADR 0067）。反过来，模型在读过任何内容（含天气这类受信输出）之后创建的任务，到点运行时一开始就按读过外部内容处理：上面这些高危动作一律拒绝。需要无人值守写文件或外发的任务，请在 Console 里创建，或在没读过任何工具结果的回合里创建。声明了 `readOnly: true` 的插件工具不需要审批，见[只读工具不需要审批](../authoring/agent-tools.md#只读工具不需要审批)。
- **预演**：`schedule_preview` 的结果列出到点时会被拒的工具（`unattended_approval.denied`）和要交给审核 Agent 的工具（`unattended_approval.reviewed`）。只是提示，实际以每次调用的判断为准。
- **任务状态**：一次运行用了兜底文案、没有任何工具结果且回复为空，或有工具被拒时，记为 `degraded`（未完成），`last_error` 写明原因和 `zhin trace <回合 id>`；`zhin watch` 显示 `last:degraded` 和原因，`zhin schedule list` 显示「上次」一行。开启 `notifyOnFailure` 时会发「[任务未完成]」提醒；如果送达的回复本身就是兜底说明，不再重复提醒。
- **模型调用失败**（#1250 第 40 批）：回合因模型请求失败而结束（日志 `llm_error`，回复只是失败文案）时，这次运行记为失败：`last_status: error`，`last_error` 写明错误类型、原因和 `zhin trace <回合 id>`，回合 trace 的结束状态为 `failed`（`model_error:<类型>`），失败文案不会当成任务结果发出去。模型服务暂时不可用（网络错误、5xx、超时、无响应）时自动重试：约 5 分钟后第 1 次、再约 10 分钟后第 2 次，由调度器定时触发、不占执行队列；只在这次运行没有已生效或结果不明的工具操作时重试（失败的运行本来就不发回复，重试不会重复发送）；暂停、删除任务或下一次到点运行会取消待定的重试，重试状态只在内存中。`zhin schedule list` / Console 的「下次运行」显示重试时间，`retry_count` 为已安排的重试次数。全部重试失败（或这类错误不重试，如密钥被拒）后，向任务的接收人发一条说明，例如「『工作日天气早报』这次没生成：模型服务（中转站）暂时连不上，已自动重试 2 次，不再重试。排查：zhin trace <回合 id>」；开启 `notifyOnFailure` 时，每次失败都发，未重试完时写「N 分钟后会自动重试」。提醒按任务语言发中文或英文。普通聊天的失败提示不变。
- **时间参数范围**（#1250 第 111 批）：`delay_minutes` 是从现在起的分钟数，可以是小数（`0.5` 即 30 秒），最少 1 秒（1/60 分钟）、最多 525600（365 天），换算成毫秒时取整；`schedule_add` 同时给 `cron` 和非 0 的 `delay_minutes` 会报错（`delay_minutes: 0` 或不传仍按 cron 建周期任务），与 `schedule_update` 一致。`at_ms`（Console / RPC）必须是 365 天以内的未来时间；`budget_timeout_ms` 最多 2147483647（约 24.8 天，Node 定时器上限）。超出范围时工具直接返回错误：新建时任务未保存，修改时任务未修改。
- **失败通知未送达**（#1250 第 111 批）：失败 / 未完成提醒本身没发出去（发送抛错，或平台拒收）时，记一条 warn 日志 `schedule_failure_notice_undelivered`（任务 id、脱敏后的目标、脱敏原因），并在这次运行的 `last_error` 末尾加「；失败通知未送达（原因）」；平台可能已收到但没有确认时写「失败通知送达未确认」（日志 `schedule_failure_notice_unconfirmed`）。出站中间件有意压下的提醒不算失败，只记 info 日志、不加备注。运行本身没有错误文本（未完成的运行）时 `last_error` 只有这条备注。一次性任务运行后已被删除时只留日志。
- **兜底文案**：模型没有给出回复时，说明按实际原因区分（没有可用工具 / 哪个工具被拒 / 模型空回复）。定时任务的说明带任务名、任务 id 和 `zhin trace <回合 id>`，不会建议发 `/reset`。

`SOUL.md` 用第一人称描述性格、价值观和表达方式，不再使用昵称占位符。当前账号的昵称、
性别、年龄等资料由 Endpoint 单独提供；配置仅补充平台无法提供的字段。这样同一份人设
可以供多个账号使用，改名也不需要修改 SOUL 或重建共享提示词缓存。

```md
# 我是谁

我是一个温和、直接、略带幽默的群聊伙伴。
我喜欢自然地交流，不确定时会坦诚说明。
```

旧文件中的昵称占位内容请改为第一人称描述；升级不会自动改写工作区文件。

### 机器人专用引导文件 BOT.md

项目根目录的 `AGENTS.md` 同时会被编码代理（Claude Code、Codex 等）和机器人读到，开发向的内容（构建命令、目录结构……）会让机器人每轮多读一段无关提示词。约定：

- 项目根目录有非空的 `BOT.md` 时（只认根目录，`data/BOT.md` 不会被读取），机器人只读 `BOT.md`（与 `SOUL.md`、`TOOLS.md` 一起），**不再读任何 `AGENTS.md`**——包括 Turn 信封里的子目录 `AGENTS.md` 链；`AGENTS.md` 只留给开发者和编码代理。
- 没有 `BOT.md` 时行为不变：机器人读 `AGENTS.md`，并按下方 scope 标注过滤。
- `BOT.md` 同样支持 scope 标注；改动后的热重载与 `AGENTS.md` 一致（读取入口：`@zhin.js/agent` 的 `botBootstrapFilenames()` / `loadBootstrapFiles()`，实例装配在 `zhin.js/instance` 的 Agent Host 安装器）。
- 机器人用文件工具或自改提案修改 `BOT.md` 与修改根 `AGENTS.md` 一样需要审批；隔离 shell 里已存在的 `BOT.md` 是只读挂载，shell 新建的 `BOT.md` 在运行结束后被隔离改名（见[默认行为](./default-behavior.md)）。
- 新项目（`create-zhin` / 脚手架，启用 AI 时）生成 `BOT.md`（机器人指令与记忆）和面向开发者的 `AGENTS.md`；`zhin setup --bootstrap` 在项目已有 `AGENTS.md` 且没有 `BOT.md` 时继续写 `AGENTS.md`，不会用新 `BOT.md` 把原有记忆遮住。

迁移已有项目：把 `AGENTS.md` 里给机器人的内容挪到 `BOT.md`，开发说明留在 `AGENTS.md`。

### 按场景注入小节（scope 标注）

引导文件里的小节可以用一行 HTML 注释标明适用场景，写在标题正下方（标题后第一个非空行）。宿主只把与**本回合场景**匹配的小节放进提示词，其余不占 token；没有标注的小节照旧对所有场景生效。

```md
## 部署与运维
<!-- scope: master-private -->
只对主人私聊有用的内容……

## 群聊礼仪
<!-- scope: group -->
```

- 作用范围：从该标题到下一个**同级或更高级**标题之前（含其下的子标题）；代码块里的 `#` 不算标题。
- 取值：`group`、`private`、`channel`（会话类型）、`master`（发送者是主人）；`master-private` 表示「主人且私聊」（用 `-` 连接 = 同时满足）；用逗号列出多个 = 满足任意一个，例如 `group, master-private`。
- 无法识别的取值被忽略；如果一行里没有任何有效取值，整条标注视为无效，该小节对所有场景生效（宁可多注入，不会误删）。非 IM 回合（HTTP、定时任务等）只匹配 `master`。
- 同一类场景（会话类型 + 是否主人）下渲染结果逐字节相同，不随会话或发送者变化，不影响提示词缓存；群聊与主人私聊各一份缓存。
- `zhin trace` 的上下文估算里会列出被跳过的小节标题（仅标题）。
- `AGENTS.md` 的 Turn 信封注入同样遵守标注。框架不会改你的文件，标注由你自己决定加在哪里（ADR 0042 §5）。

`assistant.profile.yml` 声明人设与例行任务（routines），启动时同步为定时任务：

```yaml
version: 1
persona:
  soul: 你是贴心的生活助手。
routines:
  heartbeat:
    enabled: true
    everyMs: 1800000
    prompt: 检查待办并汇报。
  morningBrief:
    enabled: true
    scheduleKind: solar      # solar | lunar | workday | freeDay | holiday
    cron: "0 0 8 * * *"
    tz: Asia/Shanghai
    prompt: 生成今日早报。
    agent: news              # 可选：由 ai.agents 中的哪个 Agent 执行，省略时为 zhin
```

- 内置 routine 有 `heartbeat`（间隔执行，`everyMs` 最多 365 天，与一次性任务的上限相同；更长或不是数字时启动日志给出警告「配置超限，已停用 heartbeat」、不同步该任务，以前按合法配置同步过的 heartbeat 任务被停用（不会按旧间隔继续运行），记录原因，改回合法间隔后重新启用；插件经 `addJob` / `updateJob` 保存 `every` 任务时同样拒绝超过 365 天的间隔）、`morningBrief`（默认 08:00）、`bedtimeCheck`（默认 22:00）、`weatherReport`，也可以自定义键名。
- 中国大陆的"工作日"请用 `workday`（会考虑调休），不要用 solar 的 `1-5`。
- 用户也可以在聊天里让 AI 用 `schedule_add` / `schedule_list` / `schedule_preview` 等工具管理任务；外部系统可通过 `POST /api/assistant/events` 注入事件，用 `GET /api/schedules` 查询任务。命令行管理见 [CLI · schedule](../cli/index.md#schedule-持久化调度任务)。
- **预演只试运行任务内容**：`schedule_preview` 与 `schedule_add` 的 `prompt` 是到点要执行的内容（例如「提醒我喝水」），不是建任务的请求，不含时间安排（时间放在 `cron` / `delay_minutes`）。预演回合不提供任何 `schedule_*` 工具，即使模型把「明天 8 点提醒我喝水」整句传进预演，预演也不会自己去建任务（以前会在无人值守下被拒，用户点了允许却收到「任务没建成」）。
- **聊天里能看到、能管理哪些任务**：所有者（`owner` 角色）的 `schedule_list` 列出全部持久化任务，`schedule_update` / `schedule_remove` / `schedule_pause` / `schedule_resume` 可以管理任何任务。其他人（群管理员也一样）的 `schedule_list` 只列出**自己在聊天里创建的任务**（同一用户、同一平台账号与 endpoint）和**投递到当前会话的任务**——投递到当前会话的他人任务，会话成员都能看到它的提示词（prompt）和标签（label），不要在这类任务里写不想让会话成员看到的内容；修改、删除、暂停、恢复只能针对自己创建的任务，任务不存在和不是自己的任务得到同一句`未找到你能管理的任务：<id>`，不会透露任务是否存在（所有者仍得到「未找到」）。在 Console、CLI 或 Profile 创建的任务没有聊天创建者，非 IM 来源（A2A、MCP、到点运行、远程 Mail 等）创建的任务也不认创建者（这些来源的身份是共用的 `a2a-client` / `mcp-client` / `schedule` 或对端自报的 id），都只有所有者能在聊天里看到和管理。Profile 例程在聊天里不能修改、删除、暂停或恢复（重启时会按 Profile 还原），所有者也会被提示去 Profile 文件（`assistant.profile.file`，默认 `assistant.profile.yml`）修改。列表里任务指定的 Agent 若不在你当前会话能用的 Agent（`@名称` 可见范围加默认 `zhin`）之内，只显示「其他 Agent」（`agent_hidden: true`），不显示名称；任务指定的 Agent 已从配置删除时带 `agent_missing: true`，只有所有者能看到它的名称，其他人看到「其他 Agent」。插件注册的内存任务只有插件名与 cron 表达式，不含提示词和投递目标，照常列出。
- **修改已有任务**：改时间、标签或启用状态用 `schedule_update`（按 `id`，可给 `cron`、`schedule_kind`、`delay_minutes`、`label`、`enabled`），不要用 `schedule_add` 新建再 `schedule_remove` 删除旧任务：重建的任务不会带上原任务的 Agent（列表里可能显示为「其他 Agent」、`agent_hidden: true`）、投递目标、创建者和执行计划。只给 `cron` 时沿用原来的 `schedule_kind`，只给 `schedule_kind` 时沿用原来的 cron；其余字段一律保持不变。沿用或显式给出的 `solar` 不会因 cron 的周字段是 `1-5` 被改成 `workday`（只有原任务不是 cron 计划且没给 `schedule_kind` 时，才与 `schedule_add` 一样推断）。`schedule_kind` 不区分大小写；`delay_minutes` 必须大于 0，且不能与 `cron` 或其他 `schedule_kind` 同时给；`at_ms`、`tz` 等工具说明里没有的参数会被拒绝。无效的 cron 直接报错，任务与原来的计时都不变；保存后任务仍启用却算不出下次运行时间时，结果带 `warning`。`workday`、`freeDay`、`holiday` 只取 cron 的时分秒（日、月、周三段写成 `*`，给 `0 0 9 * * 1-5` 会存成 `0 0 9 * * *`），因此**从 `workday` 改回 `solar` 时必须同时给出完整的 cron**（如 `schedule_kind: solar` 加 `cron: 0 0 9 * * 1-5`）：只给 `schedule_kind: solar` 会沿用 `0 0 9 * * *`，变成每天执行，原来的 `1-5` 不会恢复。任务正在执行时被修改，本次执行结束后按修改后的任务计算下次运行时间：改了计划的一次性任务不会在执行结束后被删除，也不会按旧计划自动重试；修改与执行结束后的状态写入按任务逐个串行，不会互相覆盖（执行本身不阻塞修改）。一次性任务若已执行完并被删除，之后到达的修改得到「未找到」。只改标签不会重置 `every` 等间隔任务的计时。谁能修改与 `schedule_remove` 相同，按写操作确认（与 `schedule_add` 同属定时类高危操作）；与 `schedule_add` 一样声明了 `admin_approvable`，开启 `ai.agent.approval.adminSelfApprove` 时，端点层或以上的管理员可以在自己的私聊里本人批准一次，否则只有主人能批。CLI 对应 `zhin schedule update`。
- **指定执行的 Agent**：任务默认由 `zhin` 执行。要让某个任务（如早报）走 `ai.agents` 里配置的另一个 Agent，用 `zhin schedule add --agent <名称>` 创建，或 `zhin schedule set-agent <id> <名称>` / `--clear` 修改；聊天里 `schedule_add` 也接受可选的 `agent` 参数。名称必须是已配置的 Agent，否则报错并列出可用的 Agent。聊天里只能指定**你在当前会话里能用的** Agent：与 `@名称` 点名 Agent 时的可见范围相同（Agent 包的 `platforms` / `scopes` / `permissions` 过滤），再加上默认的 `zhin`；看不到的 Agent 与不存在的一样被拒绝，不会借此把任务交给它。只在 `ai.agents` 里配置、没有对应 Agent 包的 Agent 聊天里无法 @ 到，因此也只能用 CLI 或 Console 指定。
  - 聊天里的可见性**只在创建任务时检查**。之后即使撤销了你对该 Agent 的权限（改了 Agent 包的 `platforms` / `scopes` / `permissions` 或你的角色），已有任务仍由原 Agent 执行；要收回，用 `zhin schedule set-agent` / Console 修改或删除该任务。
  - `set-agent` 修改的是投递到原目标的任务，因此和创建时一样，要求对任务投递目标账号有 `endpoint.operate`，否则返回 403。
  - Profile 例程（`assistant.profile.yml` 的 `routines`）每次启动都按 Profile 重新声明，`set-agent` / Console 会拒绝修改它们（错误码 `schedule_agent_profile`），请改 routine 的 `agent` 字段。routine 写的 Agent 不在配置里（`zhin` 与 `ai.agents`）时，启动同步会记一条警告日志（`profile_routine_agent_missing`），任务照常同步，但每次运行都会失败。心跳任务始终由默认 Agent 执行。
  - 名称不存在时，CLI / HTTP 返回 400 `schedule_agent_not_found`，Console 的 `schedule:add` / `schedule:set-agent` 返回同样的错误文本；两者都带 `data: { code: 'schedule_agent_not_found', agent, available }`（请求的名称与可用的 Agent 列表），前端可以据此给出选择。
  - 任务指定的 Agent 之后从 `ai.agents` 删除时，任务保留，但每次运行都会失败并记录错误；`zhin schedule list` 在该任务的 Agent 后标出「⚠ Agent 不存在」，Console 的 `schedule:list` 给它带上 `agentMissing: true`，用 `set-agent` 改成现有 Agent 或 `--clear` 即可恢复。

## 按模型调整参数

合并顺序：内置 exact Driver／native model 默认 → 真实 Service 的 `defaults` → 该 Service 的精确 native model。Profile 继续决定采样参数与输出上限；旧别名／通配符须显式迁移到真实 Service。

```yaml
ai:
  agent:
    modelHarness:
      services:
        service-7f42:          # actual Service ID from Console
          defaults: { maxIterations: 7 }
          models:
            gpt-4o: { maxIterations: 9 }
```

## Provider 韧性

主回合的每次模型请求都经过统一的重试 / 超时层（`createResilientCompletionPort`）。聊天（包括旧配置）固定本轮选定模型，不进行跨模型降级：

- **错误分类**：429 限流、超时、5xx、网络错误可重试；鉴权失败、上下文超长、调用方取消不重试，原样上抛（上下文超长仍走压缩重试）。
- **退避**：指数退避加抖动；服务端给出 `Retry-After` 时按其等待（OpenAI 的 `retry-after-ms` 精度更高，优先采用），超过上限则停止本次请求的重试并反馈错误。重试由这一层统一负责，AI SDK 自带重试被关闭，避免叠加。
- **重试耗尽**：反馈当前模型的错误，不切换模型；重试和放弃会写入 `provider_retry` / `provider_give_up` 日志。
- **无响应与超时**：每次请求有两道时限。`firstResponseTimeoutMs`（默认 30 秒）内收不到首个响应（响应头或首个流事件）即判定模型服务无响应（`no_response`）：不在同一模型上重试，直接结束本次请求并经正常出站链回复（主人看到「模型服务无响应」原因；成员看到一句“刚卡了一下”）；识图用途按其备用链尝试下一个 Profile。无响应与整段超时都计入用途备用模型的「连续超时」切换：同一次请求里同一模型连续 2 次 `no_response` / `timeout` 后，这次请求的下一次尝试换到下一个已配置的备用模型（调用方自己设的截止时间不算），见[备用模型](./model-policy.md#备用模型fallbacks)；没配置备用模型时不换模型。`requestTimeoutMs`（默认 120 秒）是整段输出的上限，超时按 `timeout` 重试。两种超时都会写一条 `provider_timeout` warn 日志（会话、回合 id、用途、Provider 别名、模型、阶段、时限；不含请求内容或密钥），并在回合 trace 时间线上记录 `model_timeout`。
- **用户反馈**：全部失败时回复中文说明（如"模型服务当前限流…请稍后再试"），不暴露原始报错。
- **流内错误**：HTTP 200 的流中途出现的错误（Anthropic `overloaded_error`、OpenAI `server_error`、Responses API `rate_limit_exceeded`）保留 message / type / code，并推断出对应的 HTTP 状态（如 `overloaded_error` → 529），与同类 HTTP 错误一样按分类决定是否在同一模型上重试。DeepSeek 以 finishReason `insufficient_system_resource` 结束时按 5xx 退避重试，不再误报为"无法解析的工具调用"。
- **上下文超长**：重试层与压缩共用同一个判定（`llm/context-overflow.ts`），覆盖 OpenAI、Anthropic "prompt is too long"、Gemini "input token count (N) exceeds the maximum number of tokens allowed" 与 Vertex "input token count is N but model only supports up to M"；超长不重试、不降级，交给压缩后重问一次。
- **Groq**：每分钟限额（RPM / TPM）的 429 按 `retry-after` 重试；429 消息里写明是按天的限额（`requests per day (RPD)` / `tokens per day (TPD)`）时归为 `quota_exhausted`，不重试，提示今天的调用额度已用完，不切换模型。
- **余额不足**：402、OpenAI `insufficient_quota`、Anthropic "credit balance is too low"、DeepSeek "Insufficient Balance"、OpenRouter "Insufficient credits" 归为 `billing`：**不重试、不切换模型或 provider**，提示"模型服务账户余额不足或额度已用完，请联系管理员充值或检查账单"。
- **达到自己设的花费上限**：[`ai.budget`](#ai-budget) 在发送前拒绝的请求归为 `budget_exhausted`：不重试、不切换模型。
- **工具参数解析失败**：模型给出的参数不是合法 JSON 对象时，保留原文与解析错误（`inputError`），工具结果把原文（最多 500 字符）回给模型，让它重发正确的调用，而不是对着 `{}` 报"缺少字段"。
- **Gemini**：429 `RESOURCE_EXHAUSTED` 按 `RetryInfo.retryDelay` 重试；按天的配额（`QuotaFailure` 的 `quotaId` 含 `PerDay`）当天重试也没用，不重试，提示"今天的调用额度已用完"，不切换模型。503 `UNAVAILABLE` 在同一模型上退避重试，用尽后反馈错误；504 `DEADLINE_EXCEEDED` 按超时处理。安全拦截（finishReason `SAFETY` / `PROHIBITED_CONTENT` / `BLOCKLIST` / `SPII` / `IMAGE_SAFETY` / `RECITATION`，或提示词的 `blockReason`）**不重试、不降级**，直接给用户一句礼貌的拒答，并记一条 `provider_refused` 日志：同样的内容再问一次结果相同，换模型绕过拒答等于绕过运营方配置的 `safetySettings`，还会把被拦截的内容发给更多模型。

```yaml
ai:
  agent:
    providerResilience:
      maxRetries: 2            # 所选模型首次之后的重试次数；0 关闭重试
      baseDelayMs: 1000        # 首次退避，之后翻倍
      maxDelayMs: 10000        # 单次退避上限
      maxRetryAfterMs: 30000   # Retry-After 超过该值时跳过重试，反馈错误
      requestTimeoutMs: 120000 # 单次请求（整段流式输出）超时；0 关闭
      firstResponseTimeoutMs: 30000 # 等待首个响应（响应头或首个流事件）的时限；0 关闭
      emptyReplyRetries: 0     # 空回复（无文本、无工具调用）额外重试次数
```

旧 `ai.agent.providerResilience.fallback` 已退役。`providerResilience` 只在同一模型上重试；换模型只走用途上明确配置的备用链（`fallbacks`，聊天、摘要、旁听、Agent 角色、Adapter / 场景覆盖与感知都可配置），且只在额度用完、余额不足、鉴权失败、连续超时，或网络错误 / 5xx 的同模型重试用完时切换，见[备用模型](./model-policy.md#备用模型fallbacks)。

按模型的怪癖通过 `modelHarness` 覆盖 `emptyReplyRetries` 与 `requestTimeoutMs`。内置预设：MiniMax M 系列 `emptyReplyRetries: 1`；Gemini（`gemini-…`、`google/gemini-…`）`emptyReplyRetries: 1`，对空回复和 `MALFORMED_FUNCTION_CALL` 在同一模型上重问一次。

## 多 Bot 群聊协作场所（`ai.venues`）与追踪 {#venues}

当多个 Agent 在同一个群或频道中协作时，可以通过 `zhin.config.yml` 的 `ai.venues` 将群场景绑定为一个**协作场所（Venue）**，为每个参与 Agent 绑定各自的 Bot Endpoint，并控制协作过程的可见性（完整示例见 `examples/multi-agent-room`）：

```yaml
ai:
  venues:
    - id: product-room
      conversation:
        platform: sandbox
        sceneType: group
        sceneId: product-room
      visibility: visible
      entry: planner
      members:
        - agent: planner
          botEndpoint: planner-bot
        - agent: builder
          botEndpoint: builder-bot
        - agent: reviewer
          botEndpoint: reviewer-bot
```

| 字段 | 说明 |
| --- | --- |
| `id` | 场所唯一标识 |
| `conversation` | 绑定的会话：`platform`（适配器平台名）与 `sceneId` 必填，`sceneType`（`private` / `group` / `channel`）与 `threadId` 可选；同一会话只能绑定一个 Venue |
| `visibility` | 投影模式（不写时私聊为 `backstage`，其余为 `visible`）：`visible`（每个 Agent 用各自绑定的 Bot 账号在群内发言）、`summary`（后台协作，仅由入口 Agent 发送汇总）、`backstage`（纯后台协作，不投射中间过程） |
| `entry` | 未 `@` 特定成员时默认接管人类消息的入口 Agent，必须是成员之一 |
| `members` | 成员列表，每项是 `agent`（Agent 名）与 `botEndpoint`（该 Agent 发言用的 Endpoint 名），可选 `aliases`（点名用的别名）；Venue 路由器会自动过滤同群内其他成员 Bot 发出的消息，并支持群成员直接 `@` 某个成员 Bot 点名对应的 Agent |

### 用 `zhin trace` 与 Console 检视协作

每次协作的完整因果链、黑板快照、预算消耗与护栏拦截均保存在 `engagement_events` 表中：

```bash
# 列出最近的 Engagement 摘要
zhin trace --engagements --list

# 查看最近一次 Engagement 的协作图
zhin trace --engagements

# 查看指定 Engagement 的完整因果跳数、黑板条目、护栏阻断与预算消耗
zhin trace <engagementId>
```

在 Remote Console 的 Workroom 页面（`/features/ai/workrooms`）中，也可以可视化查看每个 Engagement 的参与者拓扑、消息跳数（`ask` / `delegate` / `tell` / `result`）、共享黑板（`note` / `todo` / `artifact`）与预算账本。

## 相关

- [AI 总览](./index.md)：启用 AI、模型、触发规则与安全策略。
- [多 Agent 协作与场所](./multi-agent-harness.md)：协作声明、协作工具、`ai.venues` 与 `zhin trace` 的速查。
- [Agent 工具与技能](../authoring/agent-tools.md)：编写工具、Skill、Prompt Section 与 Agent。
- [语音](./speech.md)：语音识别与语音回复。
