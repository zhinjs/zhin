# @zhin.js/skill

## 1.1.38

### Patch Changes

- Updated dependencies [1c7f31d]
- Updated dependencies [4b31380]
  - @zhin.js/kernel@1.8.8

## 1.1.37

### Patch Changes

- Updated dependencies [5d202a0]
- Updated dependencies [64f3049]
  - @zhin.js/kernel@1.8.7

## 1.1.36

### Patch Changes

- Updated dependencies [d6f6d7c]
- Updated dependencies [a596d27]
  - @zhin.js/kernel@1.8.6

## 1.1.35

### Patch Changes

- @zhin.js/kernel@1.8.5

## 1.1.34

### Patch Changes

- @zhin.js/kernel@1.8.4

## 1.1.33

### Patch Changes

- Updated dependencies [9cf4313]
- Updated dependencies [69de0ad]
- Updated dependencies [3fb6992]
- Updated dependencies [d14eaf0]
- Updated dependencies [ece0786]
- Updated dependencies [4c38c63]
  - @zhin.js/kernel@1.8.3

## 1.1.32

### Patch Changes

- Updated dependencies [685715d]
- Updated dependencies [02669c6]
- Updated dependencies [b2d50f9]
  - @zhin.js/kernel@1.8.2

## 1.1.31

### Patch Changes

- Updated dependencies [e549854]
- Updated dependencies [2d968b3]
- Updated dependencies [9d62ed9]
  - @zhin.js/kernel@1.8.1

## 1.1.30

### Patch Changes

- 075ecc7: Merge `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` into `@zhin.js/kernel`. The kernel is now the one base package for plugins, Feature packages and Hosts: the plugin model (plugin tree, Scope, tokens, snapshots, generations and Host contracts), the Feature provider kit (`defineFeatureProvider`, convention discovery, owner-aware projection) and the shared primitives it already had. The JavaScript runtime adapter moves from `@zhin.js/plugin-runtime/js-runtime` to `@zhin.js/kernel/js-runtime`. Every export keeps its name; rewrite `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` imports and `declare module` augmentations (such as `AdapterRegistry`) to `@zhin.js/kernel`. `zhin doctor` and `zhin migrate` list both old packages as merged and point at each import and `declare module` to rewrite. `zhin.js` re-exports the whole kernel.
- Updated dependencies [607e9b2]
- Updated dependencies [075ecc7]
  - @zhin.js/kernel@1.8.0

## 1.1.29

### Patch Changes

- Updated dependencies [6f49f4f]
  - @zhin.js/plugin-runtime@1.5.7
  - @zhin.js/feature-kit@1.1.28

## 1.1.28

### Patch Changes

- Updated dependencies [5e5da1e]
  - @zhin.js/plugin-runtime@1.5.6
  - @zhin.js/feature-kit@1.1.27

## 1.1.27

### Patch Changes

- Updated dependencies [4689513]
  - @zhin.js/plugin-runtime@1.5.5
  - @zhin.js/feature-kit@1.1.26

## 1.1.26

### Patch Changes

- Updated dependencies [bc73e6a]
- Updated dependencies [9042cfe]
  - @zhin.js/plugin-runtime@1.5.4
  - @zhin.js/feature-kit@1.1.25

## 1.1.25

### Patch Changes

- Updated dependencies [24171f6]
  - @zhin.js/plugin-runtime@1.5.3
  - @zhin.js/feature-kit@1.1.24

## 1.1.24

### Patch Changes

- Updated dependencies [dd6f283]
  - @zhin.js/plugin-runtime@1.5.2
  - @zhin.js/feature-kit@1.1.23

## 1.1.23

### Patch Changes

- f87c94a: Runtime, memory, and startup optimization across IM, AI, Gateway, and CLI:

  - **Zero-dependency native 4-protocol LLM engine (default in `@zhin.js/ai`)**: OpenAI Chat, OpenAI Responses, Anthropic Messages, and Google Gemini now run directly on native `fetch` + SSE without eagerly loading `undici`, `zod`, or Vercel `ai` SDK (`ai` and `zod` marked optional peer deps; `ZHIN_AI_ENGINE=sdk` remains available as opt-in fallback).
  - **Zero-dependency config validation & AOT production mode**: added lightweight JSON Schema 2020-12 startup config validation (lazy Ajv fallback), skipped `es-module-lexer` WASM in `--no-watch`, added `zhin build --aot` precompilation to `.zhin/dist/*.js`, and added `--single-process` mode alongside `--standalone`.
  - **Gateway / Instance decoupling & CLI lazy loading**: added `@zhin.js/runtime/config` subpath, lazy-loaded CLI subcommands and Gateway/Console standalone modules, forwarded `--max-semi-space-size=2` to supervised instances, and bounded in-memory caches across SQLite, skills, tools, pagemanager, and interactive router.

- Updated dependencies [6fdf09d]
- Updated dependencies [f87c94a]
  - @zhin.js/feature-kit@1.1.22
  - @zhin.js/plugin-runtime@1.5.1

## 1.1.22

### Patch Changes

- Updated dependencies [7f39b10]
- Updated dependencies [49f9042]
- Updated dependencies [ee51324]
- Updated dependencies [58ce469]
- Updated dependencies [45dcb9e]
  - @zhin.js/plugin-runtime@1.5.0
  - @zhin.js/feature-kit@1.1.21

## 1.1.21

### Patch Changes

- Updated dependencies [c2cc4ba]
- Updated dependencies [1dc5324]
  - @zhin.js/plugin-runtime@1.4.1
  - @zhin.js/feature-kit@1.1.20

## 1.1.20

### Patch Changes

- Updated dependencies [d216b84]
  - @zhin.js/plugin-runtime@1.4.0
  - @zhin.js/feature-kit@1.1.19

## 1.1.19

### Patch Changes

- Updated dependencies [e6d7cc1]
- Updated dependencies [7cc703a]
- Updated dependencies [70ddaf4]
- Updated dependencies [b56cca9]
  - @zhin.js/plugin-runtime@1.3.0
  - @zhin.js/feature-kit@1.1.18

## 1.1.18

### Patch Changes

- Updated dependencies [f74b4a5]
- Updated dependencies [a86bdc7]
- Updated dependencies [ce8edf5]
  - @zhin.js/plugin-runtime@1.2.1
  - @zhin.js/feature-kit@1.1.17

## 1.1.17

### Patch Changes

- e1fda87: fix: 按审计待审清单处理（安全、功能、清理）

  **行为变更（升级前请阅读）**

  - kernel / core / zhin.js：出站文本中的 `${…}` 不再用 `vm` 求值，只替换 `TemplateContext` 上能解析到值的属性路径（如 `${sender.name}`）；表达式、函数调用、未知名字原样保留。整套 vm 沙箱（`evaluate` / `execute` / `compiler` / `getValueWithRuntime`）已移除。
  - kernel / core / zhin.js：移除零引用的遗留导出——`Scheduler`、错误管理器与 `ZhinError` 子类、`compose`、`segment.from/toString`、AI 触发/准入函数、`@zhin.js/core/queue-im-field-contract`、`zhin.js/contexts`。
  - agent：readonly 执行预设不再放行重定向、后台 `&`、进程替换、`find -delete/-exec`、`sed -i`、`sort -o`、`tee`、`xargs`、awk；curl/wget 校验每个 URL 与裸主机并识别更多上传参数；自定义 `execAllowlist` 中的只读命令带写入风险时改走审批。沙箱超时/取消会杀掉进程组或具名容器，默认镜像改为 `node:22-bookworm-slim` + `bash`。移除无生产调用的 `AuditLogger`、`AnomalyDetector`、旧 vision 回合等导出。
  - ai：移除 `storage`、`FileStateCache`、`CostTracker`、`model-name-utils`、`./agent-step-checkpoint` 子路径、`ContextManager` 及旧压缩管线；延迟工具快照改为有界 LRU。
  - cli：`zhin send` / `watch` / `schedule` 改为与运行中的 Host 通信（新增 `POST /message/send` 与 `/assistant/jobs` 写接口），`schedule` 不再支持离线改文件；移除 `zhin uninstall service`（用 `zhin service uninstall`）、`build --analyze`、`install -S`；`zhin stop` 杀不掉进程时保留 pid 文件并以非零退出；`runtime migrate` 新增 `verify`；未设置 `TZ` 时调度默认时区改为系统时区；不带 `ZHIN_SUPERVISOR_PID` 的进程被 init 接管后不再自行退出。
  - schedule：后台 reconcile 出错不再产生未处理 rejection（新增 `onStoreError`）；启动途中 `stop()` 不再遗留定时器。
  - schema：元组校验与 `safeParse`、JSON Schema 一致（空数组不通过，缺省的可选元组为 `undefined`）。
  - client / contract：删除无后端路由的 agent-stream API、未使用的 `definePage` 与旧 PageManager 类型；`@zhin.js/contract` 不再依赖 `@zhin.js/ai`；客户端收到 401 会清除已保存的凭据；安装/更新/卸载 RPC 默认超时 120 秒。
  - a2a：流式响应中途出错写入 SSE error 并结束；未配置 token 的非生产环境只接受本机请求；任务存储有上限与过期；Mailbox 凭据回退与生产环境缺密钥检查修复。
  - speech：`provider: openai` 不再套用 Ollama 的默认 host/model；识别语言改为可配置，不再写死 `zh`。
  - adapter-lark：支持 `encryptKey` 加密事件解密。adapter-github：Device Flow 可取消、带超时并回复失败原因。adapter-wecom / dingtalk：请求加超时并校验 HTTP 状态。adapter-weixin-ilink：输入关闭期间暂停轮询。adapter-milky：SSE 支持 CRLF、缓冲上限与空闲重连。adapter-onebot-events：好友删除通知改为 `notice.friend.decrease`。
  - plugin-group-suite：`teachAllowRegex` 默认关闭，正则安全检查更严格。plugin-qrcode：改为本地生成，回复 data URL 图片。plugin-rss / short-url / link-poster：拒绝解析到内网的地址；rss 修复条目每周重复推送；short-url 的 Console 创建改为真实调用 is.gd。plugin-lottery：按 `historyLimit` 同步。

  **其余**

  - host-http：插件市场详情加缓存与包名校验，SSE 回放容忍背压。host-http-contract：新增 `readTextBody()`，九个适配器改用它。
  - pagemanager：页面外壳 importmap 升级到 React 19.2.8 / react-router 7.12.0。console-contract：`definePage` 接受 `description` / `group` / `parent` / `fullWidth`。
  - command：进度提示本地化，匹配不再重复拷贝消息段。runtime：源码监听降级后退避重试原生监听。
  - html-renderer：删除未接线的 `aiTextAsImage`。create-zhin-app / scaffold-wizard：移除不起作用的"全局安装 CLI"与运行时选择提示。
  - 依赖声明清理、发布清单不再携带解析不到的 `src` 目录、移除未使用的 Skill 挂载、README 与示例配置按当前实现更正。

- Updated dependencies [57c6cdc]
- Updated dependencies [e1fda87]
- Updated dependencies [a9c7a13]
- Updated dependencies [120e225]
- Updated dependencies [63595fc]
- Updated dependencies [fd22375]
- Updated dependencies [c2bbdcf]
- Updated dependencies [c606d51]
- Updated dependencies [5cd9d3d]
  - @zhin.js/feature-kit@1.1.16
  - @zhin.js/plugin-runtime@1.2.0

## 1.1.16

### Patch Changes

- Updated dependencies [8adce16]
  - @zhin.js/plugin-runtime@1.1.23
  - @zhin.js/feature-kit@1.1.15

## 1.1.15

### Patch Changes

- Updated dependencies [a1f1028]
- Updated dependencies [5419b88]
  - @zhin.js/plugin-runtime@1.1.22
  - @zhin.js/feature-kit@1.1.14

## 1.1.14

### Patch Changes

- Updated dependencies [fed2c27]
- Updated dependencies [72b5a12]
  - @zhin.js/plugin-runtime@1.1.21
  - @zhin.js/feature-kit@1.1.13

## 1.1.13

### Patch Changes

- 299863a: ADR 0044 C3: runtime consumers read capabilities instead of platform names. Scene facts (group info, member profile) are queried where the profile declares `scene.groupInfo` / `scene.memberProfile`; activity feedback (reaction, typing, status message, refresh interval, quote-only delivery) follows `feedback`, `actions.reaction` and `delivery.proactive` and the per-platform table is gone; large inline media is spooled only where `delivery.spool` is declared; the sandbox ingress and its console shell follow a new additive `runtime.sandbox` capability. `defineAgentTool` and Skill frontmatter accept `requiresCapabilities` (for example `actions.mute`), evaluated against the per-turn `TurnCapabilities`, so moderation tools disappear when the Bot is not an administrator and return when it is; the icqq/qq keyword boost in tool selection is removed and the icqq group-admin tools are tagged. The `icqq` command-line special case in the exec policy is now a generic `registerSensitiveExecCommand` rule registered by the icqq plugin. `EndpointCapabilities` gains a serializable per-kind `kinds` view. Adapters without a profile keep their previous behaviour (their derived profile also reads the management ports they implement).
- Updated dependencies [299863a]
- Updated dependencies [4fe49b5]
- Updated dependencies [0315ba0]
  - @zhin.js/plugin-runtime@1.1.20
  - @zhin.js/feature-kit@1.1.12

## 1.1.12

### Patch Changes

- Updated dependencies [976886c]
  - @zhin.js/plugin-runtime@1.1.19
  - @zhin.js/feature-kit@1.1.11

## 1.1.11

### Patch Changes

- Updated dependencies [2c3610a]
- Updated dependencies [a9f4e48]
- Updated dependencies [2c3610a]
  - @zhin.js/feature-kit@1.1.10
  - @zhin.js/plugin-runtime@1.1.18

## 1.1.10

### Patch Changes

- 7595136: Upgrade `nodemailer` to 10.1.4+ and `js-yaml` to 5.4.1+ to clear security advisories.
- Updated dependencies [0fc0219]
- Updated dependencies [560c549]
- Updated dependencies [144a17b]
- Updated dependencies [9cade30]
- Updated dependencies [53bc6a0]
- Updated dependencies [e7b72a4]
- Updated dependencies [b8e594e]
- Updated dependencies [66b6404]
  - @zhin.js/plugin-runtime@1.1.17
  - @zhin.js/feature-kit@1.1.9

## 1.1.9

### Patch Changes

- Updated dependencies [6da2bad]
  - @zhin.js/plugin-runtime@1.1.16
  - @zhin.js/feature-kit@1.1.8

## 1.1.8

### Patch Changes

- Updated dependencies [d3563d9]
  - @zhin.js/feature-kit@1.1.7

## 1.1.7

### Patch Changes

- Updated dependencies [064b06d]
- Updated dependencies [9816c18]
- Updated dependencies [064b06d]
- Updated dependencies [7edd04c]
  - @zhin.js/feature-kit@1.1.6
  - @zhin.js/plugin-runtime@1.1.15

## 1.1.6

### Patch Changes

- 75e26a6: Raise the supported Node.js range to `>=22.19.0` (was `^20.19.0 || >=22.12.0`). `@zhin.js/ai` depends on undici 8, whose `engines` require Node >=22.19.0; on Node 20 it crashes at import (`webidl.util.markAsUncloneable is not a function`). CI already tests only Node 22 / 24 / 26. `zhin doctor`, `zhin new`, `zhin migrate` and `create-zhin-app` now check for and write the same range.
- fdc2148: Unblock external plugin authors.

  - Published manifests no longer expose the source-only `development` export condition (it pointed at `./src/*.ts`, which is not in the tarball, so Vitest 4 and other tools that enable `development` failed to import Zhin packages). Each package now carries `publishConfig.exports` without that condition; `pnpm publish` swaps it in when packing, and the monorepo keeps source-level development.
  - `zhin new` no longer crashes without arguments (uses inquirer `select` instead of the removed `list` prompt; same fix for `zhin onboard` and `zhin pub`). The generated package.json uses `^x.y.z` ranges derived from installed versions instead of `latest`, declares capability packages as optional peers (plus devDependencies for local tests) instead of dependencies, sets `zhin.entry` to `./plugin.js` and builds sibling JavaScript on `prepack`, fixes the adapter template test, and adds `--package-name`. `--skip-install` now also skips the project-root install.

- Updated dependencies [75e26a6]
- Updated dependencies [fdc2148]
  - @zhin.js/feature-kit@1.1.5
  - @zhin.js/plugin-runtime@1.1.14

## 1.1.5

### Patch Changes

- Updated dependencies [386150d]
- Updated dependencies [4778587]
- Updated dependencies [40537e3]
- Updated dependencies [681abf3]
  - @zhin.js/plugin-runtime@1.1.13
  - @zhin.js/feature-kit@1.1.4

## 1.1.4

### Patch Changes

- Updated dependencies [badcc1f]
  - @zhin.js/feature-kit@1.1.3
  - @zhin.js/plugin-runtime@1.1.12

## 1.1.3

### Patch Changes

- b9b3953: Recognize versioned Tool, MCP, Skill and Agent projections across native generation module identities, so protocol ingress retains visible capabilities and fixed-generation execution guards. Keep MCP tools/list available with an empty tool set and reject unknown calls explicitly instead of advertising an unavailable method.

  Bind reused Tool projections to the explicit operation snapshot: new requests read current generation config, resources and projections, while in-flight requests keep their leased generation and retirement guards.

## 1.1.2

### Patch Changes

- Updated dependencies [36c2eb9]
  - @zhin.js/plugin-runtime@1.1.11
  - @zhin.js/feature-kit@1.1.2

## 1.1.1

### Patch Changes

- 25a845a: Unify Skills on `skills/<name>/SKILL.md`, support Agent-private Skills and nested Skill-private Tools, publish and mount existing plugin Skills, add governed Skill metadata and Turn access filtering, unlock only already-admitted same-owner Tools, and make `on-risk` and `once` approval behavior precise.
- Updated dependencies [13f7301]
- Updated dependencies [ef92a6d]
- Updated dependencies [8740059]
- Updated dependencies [3d42fc9]
- Updated dependencies [2dbbc15]
- Updated dependencies [31b42a8]
- Updated dependencies [65d0391]
- Updated dependencies [2fd8017]
- Updated dependencies [cf83528]
- Updated dependencies [df9f76b]
- Updated dependencies [0724ddd]
  - @zhin.js/plugin-runtime@1.1.10
  - @zhin.js/feature-kit@1.1.1

## 1.1.0

### Minor Changes

- 1fc6270: Reset all 88 published official packages onto the owner-governed 1.1.x stable line. Packages whose historical 1.1.0 version is still available publish as 1.1.0; packages where npm permanently reserves that version use the next available 1.1.x patch. Historical higher version lines remain installable but are superseded, and routine releases after this reset are patch-only.

### Patch Changes

- Updated dependencies [1fc6270]
  - @zhin.js/feature-kit@1.1.0
  - @zhin.js/plugin-runtime@1.1.9

## 1.0.13

### Patch Changes

- 09b14d6: Publish clearer package and authoring API documentation for generated references and editor IntelliSense.
- Updated dependencies [12025ee]
- Updated dependencies [09b14d6]
- Updated dependencies [1fc78bc]
  - @zhin.js/plugin-runtime@1.1.8
  - @zhin.js/feature-kit@1.0.13

## 1.0.12

### Patch Changes

- Updated dependencies [67ef8c4]
  - @zhin.js/plugin-runtime@1.1.7
  - @zhin.js/feature-kit@1.0.12

## 1.0.11

### Patch Changes

- Updated dependencies [d3920e9]
  - @zhin.js/feature-kit@1.0.11

## 1.0.10

### Patch Changes

- Updated dependencies [e4757a8]
- Updated dependencies [c3c0ebf]
  - @zhin.js/feature-kit@1.0.10

## 1.0.9

### Patch Changes

- Updated dependencies [63253bb]
  - @zhin.js/plugin-runtime@1.1.6
  - @zhin.js/feature-kit@1.0.9

## 1.0.8

### Patch Changes

- Updated dependencies [c106ecc]
- Updated dependencies [daffd4c]
- Updated dependencies [e40b048]
  - @zhin.js/plugin-runtime@1.1.5
  - @zhin.js/feature-kit@1.0.8

## 1.0.7

### Patch Changes

- f8c7a54: fix: im
- Updated dependencies [f8c7a54]
  - @zhin.js/feature-kit@1.0.7
  - @zhin.js/plugin-runtime@1.1.4

## 1.0.6

### Patch Changes

- Updated dependencies [afc0e66]
  - @zhin.js/plugin-runtime@1.1.3
  - @zhin.js/feature-kit@1.0.6

## 1.0.5

### Patch Changes

- Updated dependencies [c8f4d45]
  - @zhin.js/plugin-runtime@1.1.2
  - @zhin.js/feature-kit@1.0.5

## 1.0.4

### Patch Changes

- Updated dependencies [d5cd4aa]
  - @zhin.js/feature-kit@1.0.4

## 1.0.3

### Patch Changes

- fa66c4c: Add transactional setup-time Feature registration through `PluginSetupContext.addFeature`, with
  typed shortcuts for Adapter, Command, Component, Middleware, Agent, Skill, Tool, and MCP Features.
  Setup definitions now share provider validation, projections, conflicts, ownership, and generation
  lifecycle with convention-discovered capability files. Feature providers can declare their own
  shortcut through `authoring.setupMethod`.
- Updated dependencies [cdf64e7]
- Updated dependencies [078e3f7]
- Updated dependencies [fa66c4c]
  - @zhin.js/plugin-runtime@1.1.1
  - @zhin.js/feature-kit@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [3ea84a0]
- Updated dependencies [1ddcd70]
  - @zhin.js/plugin-runtime@1.1.0
  - @zhin.js/feature-kit@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [447f3e2]
  - @zhin.js/plugin-runtime@1.0.1
  - @zhin.js/feature-kit@1.0.1
