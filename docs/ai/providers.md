---
title: 模型服务与订阅账号
description: 使用统一的服务、账号和模型配置管理 API Key、OAuth 订阅与结构化决策。
---

# 模型服务与订阅账号

Zhin 将模型设置保存在 Host 数据库中。首次启动时，如果数据库还没有模型配置，根目录的 `ai.plan.yml` 会自动导入作为初始配置；之后在 Console 保存修改后，下一次调用即使用新设置，在途调用保持开始时的选择，无需重启进程。

## 常见厂商 `ai.plan.yml` 速查模板

运行 `npx zhin setup --ai` 可交互生成以下配置。你也可以直接复制对应模板到项目根目录的 `ai.plan.yml`，并在 `.env` 中填入密钥：

::: code-group

```yaml [DeepSeek]
# ai.plan.yml（.env 中设置 DEEPSEEK_API_KEY=sk-...）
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
# ai.plan.yml（.env 中设置 OPENAI_API_KEY=sk-...）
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

```yaml [通义千问 / DashScope]
# ai.plan.yml（.env 中设置 DASHSCOPE_API_KEY=sk-...）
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

```yaml [本地 Ollama]
# ai.plan.yml（本地免认证连接）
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

## 三个核心对象

- **服务（Service）**：使用哪个 Driver、产品、API 地址，以及该服务的模型目录。
- **账号（Account）**：这个服务上的一个访问身份，采用 API Key（`env://VAR` 或 Console 私有密钥）、OAuth，或本地免认证连接。
- **模型配置（Profile）**：选择账号、原生模型 ID 和生成参数。同一账号可以创建多份 Profile。

聊天（`chat`）、摘要（`compaction`）、旁听（`ambient`）、识图（`perception`）、图片生成（`image`）、Agent 角色和六类结构化决策都通过选择 Profile 绑定，用途本身不复制密钥或 API 地址。详见[个人 Session 与用途选择](./model-policy.md)。

## 在 Console 配置

1. **创建服务（Service）**：填写 Driver 公开表单；添加模型时明确填写协议、调用合同和能力（`input`、`streaming`、`toolCalling`）。
2. **创建账号（Account）**：保存 API Key，或在 Host 订阅账号上开始 OAuth 登录（在供应商页面完成授权后，将最终浏览器回调地址粘贴回 Console；Zhin 不自动启动本地回调监听器）。
3. **创建 Profile 并绑定用途**：将 Profile 分配给 `chat` 等用途。API Key 与 OAuth token 保存在 Host 私有加密记录中，不会出现在 Profile、Session、提示词或普通管理响应里。

## 账号来源与 Host 环境变量 {#account-sources}

一个账号的密钥有三种来源，各自的限制不同：

| 来源 | 谁能添加 | 能否引用 Host 环境变量 |
| --- | --- | --- |
| 首次启动导入 `ai.plan.yml` | 项目文件（只在模型配置为空时导入一次） | 可以：`auth.source: env://NAME`，账号归 Host |
| 本机命令 `zhin ai account add` | 在项目目录运行 `zhin start` 的 Host 管理员（经本机网关控制套接字；Console 会话、API 令牌都不行） | 可以：任意变量名、已有服务或内置服务的官方地址 |
| Console「模型」页 | 有 `agent.configure` 的 Console 用户 | 只有**全局 owner** 可以，且变量名必须以 `_API_KEY` 结尾；服务地址不限（官方地址、已有服务或自建中转都可以）。引用方式：账号来源 `env://NAME`，或在「设置密钥」中填写 `${NAME}` / `${NAME:-}`。其他 Console 用户只能直接填写密钥 |

Console 引用 Host 环境变量只有两条规则：

1. **只有全局 owner。** 全局 owner 本来就能在 Console 中查看和编辑项目的 `.env`，允许他引用其中的变量并不扩大权限；其他 Console 用户（即使有 `agent.configure`）不能引用，否则就能借账号读走自己看不到的机密。
2. **变量名必须以 `_API_KEY` 结尾。** 账号引用一个变量，就会把它的值作为 API Key 发给该账号的服务地址；Host 进程的环境里还有数据库密码、`ZHIN_CONSOLE_TOKEN`、`GITHUB_TOKEN`、各平台机器人凭据等。这个后缀让无关的机密不会因为一次误配置被发到任意地址。

服务地址本身不受限制：全局 owner 可以把 `*_API_KEY` 账号指向自定义地址（例如自建的模型中转）。新建引用、修改引用名，或修改引用 env 的账号所用服务时都会重新检查这两条规则；被拒绝时返回明确原因。密钥值不会出现在任何响应、日志、审计或数据库明文中。

```bash
# 列出 Host 模型账号：id、名称、服务、引用的环境变量名（不含值）与状态；--json 输出同样的字段
zhin ai account list [--json]
# 新增一个读取 OPENAI_API_KEY 的 Host 账号（服务可写已有服务的 id／名称，或内置服务类型）
# 新建服务时名称默认用驱动名（如 OpenAI）；--name 同时作为账号和新建服务的名称
zhin ai account add --service openai --env OPENAI_API_KEY --name 主账号 --test
# 修改引用的变量名（账号身份不变）；新值与原凭据不同时需确认重新授权
zhin ai account rename-env 主账号 OPENAI_API_KEY OPENAI_PROD_API_KEY [--reauthorize]
# 对账号做一次带工具的最小对话请求
zhin ai account test <账号 id>
```

这些命令只经本机网关执行，写入 Console 审计（只记录账号 id 与变量名），不回显值。`rename-env` 也接受全局 owner 的 Console 会话（同样受 `_API_KEY` 规则约束）。

### 通过 HTTP 代理访问模型服务 {#model-proxy}

启动 Zhin 的进程环境里设置了 `HTTPS_PROXY` / `HTTP_PROXY`（大小写均可）时，Host 账号的模型请求、登录授权和模型目录刷新都走该代理；`https` 目标在只有 `HTTP_PROXY` 时也用它。支持 `http`、`https` 和 `socks5` 代理地址，修改后用 `zhin stop` 再 `zhin start` 重启（`zhin restart` 只重启实例，仍用旧的环境变量）。不支持的代理地址会记一条警告并直连；socks5 的用户名和密码不能含需要转义的字符。

```bash
HTTPS_PROXY=http://127.0.0.1:7890 zhin start
```

- 本机、局域网 IP、不带点的主机名（如 Docker 里的 `ollama`）以及 `.local`、`.internal` 结尾的主机始终直连；其他要直连的主机写进 `NO_PROXY`，如 `NO_PROXY=llm.example.com`。
- 同时设置了 `NODE_USE_ENV_PROXY=1` 时，上面这些主机是否直连由 Node 按 `NO_PROXY` 决定。
- 写在项目 `.env` 里的代理变量不生效，它们必须在进程环境里。
- 非 Host 所有者的个人账号不走代理：这些连接固定到通过安全检查的公网地址。
- 用 Bun 运行时由 Bun 自己读取这些变量：以上直连规则不适用，本地模型服务请写进 `NO_PROXY`；只设 `HTTP_PROXY` 时 `https` 目标直连，不支持 socks 代理。

### 账号状态与测试连接

- 引用 `env://` 的 Host 账号在首次实际调用前还没有凭据记录，状态显示「环境变量就绪（待首次使用）」或「环境变量未设置」，而不是「未授权」。
- 账号卡片的「测试连接」发送一次带工具的最小对话请求（使用绑定为聊天用途或该账号的第一个语言模型配置），显示结果（成功 / 鉴权失败 401·403 / 限流 / 5xx / 超时 / 网络）与时间；成功时顺带完成凭据激活。账号状态还会显示本进程内最近一次真实调用的结果与时间（不保存到数据库，重启后清空）。
- 「用途」保存前，Console 对新绑定的模型做同样的探测；失败会提示原因，可以确认后仍然保存。

## 订阅与 API 协议

| Driver | 认证 | 调用合同 |
| --- | --- | --- |
| `openai` | API Key | OpenAI Chat、Responses、Images |
| `anthropic` | API Key | Anthropic Messages |
| `google` | API Key | Gemini generateContent、Images |
| `deepseek` | API Key | OpenAI Chat |
| `minimax` | API Key | Anthropic Messages、MiniMax Images |
| `cloudflare` | API Key | OpenAI Chat、Cloudflare Images |
| `ollama` | 免认证或 API Key | OpenAI Chat |
| `openai-compatible` | API Key | OpenAI Chat、Images |
| `codex-subscription` | OAuth | Codex Responses |
| `codex-app-server` | 免认证（CLI 自行登录） | 官方 Codex CLI app-server |
| `claude-subscription`（实验） | OAuth | Claude 订阅 Messages |
| `opencode-go` / `opencode-zen` | 各产品 API Key | 由服务目录中明确选择的协议决定 |
| `antigravity`（实验） | OAuth | Antigravity generateContent |

Claude 订阅与 Antigravity：实验 · 不受官方支持 · 可能违反供应商条款 · 风险由使用者自行承担。Codex：未经 OpenAI 对第三方客户端的明确授权。

**Antigravity 直连目前可能卡在「完成准备」。** 登录成功后，zhin 还要为账号取得一个 Google Cloud 项目：先读取账号已有的项目，没有时再请求上游自动开通（onboarding）。对部分 Antigravity 账号，上游会直接拒绝这一步，原因码是 `UNSUPPORTED_CLIENT`（步骤 `onboard-operation`）。这时 Console 的账号状态和「需要你处理」会显示「模型账号 … 已登录，但准备未完成」，并给出步骤、原因码和上游 HTTP 状态；`/login/prepare` 的错误体带 `details`（`step`、`reason`、`upstreamStatus`）和 `nextStep`（`set-project-id`）。可行的做法是在该模型服务的配置里填写自己的 Google Cloud 项目 ID（`projectId`，字符串形式如 `my-project-123`），保存后再点「完成准备」；或改用其他接入方式。zhin 不会替你生成随机项目名。准备失败的原因会写入 `.zhin/runtime-failures.json`，实例重启后仍可看到，标为「重启前记录」，直到下一次准备成功。

### Codex CLI（app-server）{#codex-app-server}

`codex-app-server` 驱动官方 Codex CLI 的 `codex app-server`（stdio JSON-RPC）。登录和令牌完全由 CLI 自己管理（`~/.codex`），zhin 不读取、不复制、不刷新令牌，也不直接请求 chatgpt.com。

1. 在运行 zhin 的机器上由机主本人执行一次 `codex login`（选择 ChatGPT 登录），`codex login status` 显示已登录即可。
2. 在 `ai.plan.yml` 加入下面的服务，认证方式选 `none`。

```yaml
# ai.plan.yml
version: 1
services:
  codex:
    driver: codex-app-server
    options:
      command: codex          # 可改为绝对路径，例如 /opt/homebrew/bin/codex
      maxConcurrency: 2
    models:
      gpt-5.6-sol:            # 用 codex 自己的 model/list 返回的 id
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

运行方式：zhin 启动一个常驻的 `codex app-server` 子进程（按需启动，退出后带退避重启），每个 zhin 会话对应一个 Codex 线程。线程以只读沙箱、`approvalPolicy: never`、无网络、空临时目录运行，所有审批请求一律拒绝，并关闭 shell、插件、浏览器等功能，Codex 自带的 shell／文件／联网工具都不可用。

**工具调用**：zhin 的工具会作为 Codex「动态工具」（`dynamicTools`，app-server 的实验接口，zhin 会自动声明 `experimentalApi`）在 `thread/start` 时传入。模型要调用工具时，provider 把调用作为 `toolCalls` 返回给 zhin 的 Agent 循环，由 zhin 自己执行——角色授权、高危确认和 trace 都照常生效——然后在下一次请求里带着工具结果把同一个 Codex turn 接着跑完。等待工具结果期间 Codex turn 保持打开，超过 `toolResultTimeoutMs`（默认 10 分钟，含用户确认时间）会放弃并拒绝该调用。工具集合变化、对话被打断或进程重启时，会新开线程并把已有的工具调用记录渲染进上下文。没有会话 key 的调用不传工具。设 `tools: false` 可回到纯问答。未登录时报错提示执行 `codex login`；用量上限映射为配额错误，用途回退会照常生效。

合规说明：这是官方 CLI + 机主自己的 ChatGPT 账号，仅限个人使用。按 OpenAI「Sign in with ChatGPT」条款，请求必须来自用户自己的运行环境，不要把同一个订阅分享给多人，也不要做账号轮换或池化。

## 插件调用

插件需要直接调用模型时，通过 `aiInferenceClientToken` 获取绑定到当前执行作用域的客户端：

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

Client 由 Host 绑定到本次真实执行作用域，命令／工具结束时自动关闭。只需要一条模型结果时使用 `generate`，流式输出须完整消费或主动关闭。详见[升级与迁移](./provider-upgrade.md)。

::: details 运行时韧性与凭据状态机约束

- **目录与能力声明**：模型名称不证明它支持图片、工具或流式输出。目录刷新是手动操作，返回的上游模型 ID 仍须确认能力后才加入可用目录。一个 Service 可以有多个账号；不会因为请求失败就自动改用另一个账号或模型。
- **实验集成与协议细节**：Console 只为实验集成显示简短标识，在选中详情或登录时显示必要提示。OpenCode Go 与 OpenCode Zen 是分别使用产品 API Key 的服务；套餐、模型和适用场景应按各自产品条款核对，不能套用 Free 产品的条件。Anthropic API Key 与 Claude 订阅、Gemini API Key 与 Antigravity 是独立服务及认证身份。Antigravity 登录后的只读资料／项目准备可以独立重试，不重放已成功的 token 交换。Antigravity 已有隐式缓存命中的实测证据；本轮不把它宣称为原生显式缓存 CRUD。Google Driver 的显式缓存沿用既有内容指纹与目录机制，配置、账号 incarnation、模型／协议或 Driver 变化会隔离状态，普通 token 刷新不使它换号。
- **采样参数与输出上限**：Codex 不接受温度和输出 token 上限，它的 Profile 表单不提供这些字段；明确提交不支持的参数会报错，不静默删除。摘要、旁听、审批不再写入隐藏的温度或输出上限，由选中 Profile 统一决定参数。通用 SDK 未显式设置输出上限时，沿用既有有效预算：模型目录明确声明的上限，否则 8192；这是执行默认，不会写成 Profile 的显式值。
- **凭据表达式与个人连接边界**：Host 管理员可在账号的“设置 API Key”密码框输入单个完整的 `${AI_API_KEY:-默认值}` 或 `${AI_API_KEY:=默认值}`，表达式只保存到私有加密凭据，仅在实际授权时通过 Host 环境存储展开；个人账号不能读取 Host 环境。个人管理界面支持个人 API Key 连接，仅允许 HTTPS 公网目标及同源重定向（Host 自己管理的本地 Ollama 等服务不受此限制）；账号归属由管理员预绑定的真实身份决定，不读取请求正文里的 owner 声明。
- **导入幂等与状态机**：导入文档的字典键是可读别名，不是数据库账号身份。更新已有资源时使用预览提供的明确 bindings；删除后同名新建不继承旧账号、Session 或私人设置。结果未知时保留 mutationId 回查，不换新 ID 重放。
- **结构化决策与 SDK 版本**：结构化决策使用 `decision` Profile，按 `skills`、`tools`、`memory`、`agents`、`approval`、`ambient` 分别选择；`off` 不请求，`shadow` 只记录证据，`active` 才交由业务模块决定应用。普通 `evaluate` 只返回真实 Choice／Score／Noul，不虚构概率，也不把合法弃选当失败。`ai` 最低版本为 `^7.0.35`，用于首个内容 chunk 的超时控制。
:::
