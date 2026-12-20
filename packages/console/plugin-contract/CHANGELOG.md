# @zhin.js/console-contract

## 1.5.3

### Patch Changes

- 075ecc7: Merge `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` into `@zhin.js/kernel`. The kernel is now the one base package for plugins, Feature packages and Hosts: the plugin model (plugin tree, Scope, tokens, snapshots, generations and Host contracts), the Feature provider kit (`defineFeatureProvider`, convention discovery, owner-aware projection) and the shared primitives it already had. The JavaScript runtime adapter moves from `@zhin.js/plugin-runtime/js-runtime` to `@zhin.js/kernel/js-runtime`. Every export keeps its name; rewrite `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` imports and `declare module` augmentations (such as `AdapterRegistry`) to `@zhin.js/kernel`. `zhin doctor` and `zhin migrate` list both old packages as merged and point at each import and `declare module` to rewrite. `zhin.js` re-exports the whole kernel.

## 1.5.2

### Patch Changes

- 69ce81c: Upgrade `<DeclarativePageView>` with dialog-triggered form actions, inline image/QR preview & download, unified 14px hairline card tokens, and single-shell embedding; upgrade 6 lightweight tool plugins (`reminder`, `rss`, `group-suite`, `qrcode`, `short-url`, `game-hub`), rewrite 4 heavy plugins (`process-monitor`, `lottery`, `content-moderation`, `calendar`) as dedicated TSX workbenches, and deliver native custom Bot management & login workbenches for `icqq` and `github`.

## 1.5.1

### Patch Changes

- 24de3f2: **文档**（#1250 `send-chain-docs-stale-names`）：发送链改用现行名字描述——`Message.$reply` / Runtime 出站端口 → `OutboundRenderer` → 出站中间件 → 平台 `Endpoint`，不再写已不存在的 `Adapter.sendMessage` → `renderSendMessage` → `before.sendMessage`（core README、项目模板 Skill）。

## 1.5.0

### Minor Changes

- 49f9042: 统一显示语言类型、语言解析与列表分隔（zhinjs/zhin#1250 第 77 批）。

  - 新增：`@zhin.js/plugin-runtime` 导出 `formatList(locale, items, { separator? })`（`list` 默认 `、` / `, `，`comma` 为 `，` / `, `，`semicolon` 为 `；` / `; `；只拼接，英文不加 `and`），经 `zhin.js` 主入口与 `zhin.js/i18n` 再导出；`queryLocale()` 严格解析 `?locale=`；`projectLocale()` 从 `@zhin.js/core/runtime` 移入（core 不再导出）。
  - 命令的语言回退改走与消息相同的项目语言（先取 generation 投影的项目语言，再取根配置 `locale`）；之前命令只读根配置。消息自带的语言不合法时回退项目语言，而不是固定的 `zh-CN`。
  - Console 接口：`/conversations/workspaces/commands`、`/conversations/outcomes`、`/entries`、`/console/api/pages`、Console 首页与插件市场搜索的 `?locale=` 之前把非法值当作中文（或忽略），现在与任务、权限说明接口一样严格：不支持或重复的值返回 400（`invalid_locale`）。缺省行为不变。400 响应由 `@zhin.js/host-http` 新增导出的 `invalidLocaleResponse()` 统一给出（实例路由与插件市场共用，错误文案中英文一致：`locale 只能是 zh-CN 或 en（locale must be zh-CN or en）`；插件市场之前只有英文）。页面标题按 `titleI18n[locale]` 精确取值：`titleI18n` 的键只能是 `zh-CN` / `en`，不再按 `zh` / `en-US` 等前缀或其他键猜测。
  - 删除别名类型（不留兼容）：`@zhin.js/client` 的 `PluginUiLocale`（改为再导出 `@zhin.js/console-protocol` 新增的 `ConsoleLocale`），`@zhin.js/console-contract` 的 `PageKeywordLocale` 与 `DeclarativeUiLocale`（合并为本包零依赖的 `ConsoleLocale`），`@zhin.js/page` 对这两个类型的再导出；内部别名 `PlatformGuidanceLocale`、`CreateLocale`、`SandboxLocale`、`AdapterConsoleLocale` 一并删除。其余内联的 `'zh-CN' | 'en'` 改用 `Locale` / `ConsoleLocale`。
  - 语言判定改用 `resolveLocale()`：Agent 未执行工具提示与协作补充文案不再按 `en` 前缀猜测（`en-US` 之类的值回退中文；实际传入的都是已解析的语言）；系统提示的平台说明在缺少语言时改为中文（之前英文）；重启回执、消息结局文案、create-zhin、ICQQ 辅助脚本、成语接龙动作词同样改用统一解析。成语接龙的开局动作词（`chainStartAction`）之前把任何不以 `zh` 开头的值（如 `en-US`、`fr`）当作英文、给出 `pinyin` / `char`；现在只有 `en` 给出英文，其余不支持的值与缺省一样回退中文的「同音」/「同字」（`zh-CN` 与 `en` 不变）。B 站与掘金 Console RPC 删除各自的 `localeOf`。
  - 列表分隔统一用 `formatList`，输出不变：命令建议、回复兜底的工具列表、工具审批卡、群规豁免、账号命令字段、Console 提醒、地震订阅地区与数据源告警、游戏大厅、轮盘、文字冒险、猜词选项、内容审核动作、网络工具与 RSS 任务详情。`@zhin.js/command` 与 Agent 文案表中的分隔符条目（`suggestionSeparator`、`toolSeparator`、`listSeparator`、`detailSeparator`、猜词 `separator`）删除。

  `@zhin.js/console-ui`：仅补充 `ConsoleUiLocale` 与 `resolveConsoleUiLocale` 的说明注释（本地声明的理由、为何对浏览器语言标签保持宽松），行为不变。

## 1.4.0

### Minor Changes

- 3cf5a4f: ADR 0063 P4：删除弃用期已满（至少一个 minor）的接口。按 ADR 0063 D11（所有者决定），删除走 minor，不等 major。

  `@zhin.js/client`（1.3.0 弃用）：

  - 删除 `@zhin.js/client/ui` 子路径（`exports["./ui"]`）及其 `zk-` 组件（`PluginPage`、`PageHeader`、`Button`、`Select`、`Modal`、`ConfirmButton` 等）和 `pluginUiStyles`。数据、语言、插件 ID 工具、声明式渲染器与会话选择工具从 `@zhin.js/client` 根入口导入（名字不变）；组件改用 `@zhin.js/console-ui`；页头交给页面外壳（`usePageChrome`）。
  - 删除 `adapterConsoleStyles`、`conversationPickerStyles`（弃用期内为空字符串）：删掉导入和注入它们的 `<style>`。
  - 删除 `zk-` 类名：适配器页账号编辑器不再带 `zk-account-editor-host`，宿主改用 `[data-adapter-account-editor]` 定位。
  - 蓝图与评论审批 spec 不再读取 `mark`，也不再为它告警。

  `@zhin.js/console-contract`（1.3.1 标注、随 client 1.3.0 这一轮宣布弃用）：删除 `DeclarativePageSpec.mark` 与 `CommentReviewBlueprintSpec.mark`，写了会报类型错误，删掉即可。

  `@zhin.js/console-ui`（1.1.0 弃用）：

  - 删除旧令牌别名 `--console-radius-sm/md/lg/xl/2xl`、`--console-shadow-xs/sm/md/lg/xl/panel/hover/button`、`--console-space-page-x/-y`、`--console-space-section/-stack/-card/-card-sm`、`--console-control-height-sm/-lg`、`--console-border-width`、`--console-focus-width`、`--console-duration-fast/-page`、`--console-text-caption/-code/-body-sm/-section-sm/-title-compact`、`--radius`，以及无后继的 `--console-shadow-ring`。对照：`radius-sm/md/lg/xl/2xl` → `radius-1/2/3/4/4`；`shadow-xs/button` → `elevation-0`，`shadow-sm/panel` → `card-elevation`，`shadow-md` → `elevation-2`，`shadow-lg/xl` → `elevation-3`，`shadow-hover` → `card-hover-elevation`；`space-page-x/-y` → `page-padding-inline/-block`，`space-section` → `section-gap`，`space-stack` → `stack-gap`，`space-card(-sm)` → `card-padding`；`control-height-sm/-lg` → `control-height-compact` / `control-height`；`border-width` / `focus-width` → `border-hairline` / `border-focus`；`duration-fast/-page` → `motion-fast` / `motion-base`；`text-caption/-code/-body-sm` → `text-label`，`text-section-sm` → `text-section`，`text-title-compact` → `text-title`；`--radius` → `--console-control-radius`（均带 `--console-` 前缀）。`scale.json` 的 `css.aliasTokens` 改为 `css.removedTokens`（旧名 → 新名）。
  - stylelint 规则 `console/no-deprecated-tokens` 改为报出这些已删除的名字并给出新名；`createConsoleStylelintConfig({ deprecatedTokens })` 不变。
  - 删除 `Button` 的 `variant="default"`（1.1.0 起是 `soft` 的弃用别名）：改写 `variant="soft"`，或不写 `variant`（默认就是 `soft`）。

  `@zhin.js/pagemanager`：独立页外壳的样式不再覆盖 `.zk-root` / `--zk-*`，构建时注入的 `defineCommentReviewPage` 不再把 `mark` 写进蓝图。`@zhin.js/cli`：`zhin plugin check` 第 2 条在从 `@zhin.js/client/ui` 引入 `PageHeader` / `PluginPage` 的提示中注明该子路径已在 `@zhin.js/client` 1.4.0 删除。`@zhin.js/adapter-sandbox`：按钮由已删除的 `variant="default"` 改为 `soft`，外观不变。

  第三方插件：已经构建好的插件把自己用的 `@zhin.js/client` 打进了包里，子路径和 `zk-` 的删除不会让它们失效，升级依赖重新构建时按 docs/authoring/console-pages.md「从 @zhin.js/client/ui 升级」与「ADR 0063 P4 删除的其他接口」迁移。`@zhin.js/console-ui` 由 Console 作为共享单例提供，Console 升级到 1.2 后，还在用 `variant="default"` 的按钮会退回基础样式，读旧令牌名的样式取不到组件库的值，请改成新名。

## 1.3.1

### Patch Changes

- 8941172: ADR 0063 P2：声明式渲染器改用 `@zhin.js/console-ui`，`@zhin.js/client/ui` 弃用。

  `@zhin.js/client`：

  - `DeclarativePageView`、`AdapterConsolePage`、`CommentReviewPage` 只渲染内容区块：标题、说明、无表单的动作、状态徽标和 `RefreshControl`（更新于 hh:mm:ss、手动 / 5s / 15s / 30s 自动、刷新）通过 `usePageChrome` 交给 Console 的页面外壳；外层没有 `PageChromeProvider`（旧版 Console）时在内容区内自己画页头。`AdapterConsolePage embedded` 不上报页头。宿主可读 `DECLARATIVE_PAGE_CAPABILITIES` / `ADAPTER_CONSOLE_PAGE_CAPABILITIES` 的 `pageChrome: true` 判断。
  - 删除首字母方块：蓝图与评论审批 spec 的 `mark` 被忽略，使用时控制台告警一次（后续 minor 删除）。

  `@zhin.js/console-contract`：蓝图与评论审批 spec 的 `mark` 标注为弃用，评论审批 spec 的 `mark` 改为可选，`defineCommentReviewPage` 不再把它写进蓝图。`@zhin.js/adapter-bilibili`、`@zhin.js/adapter-juejin`：评论审批页不再设置 `mark`。

  - `variant: 'danger'` 的动作（页头、表单、行操作、批量操作）渲染为 `destructive-outline` 描边按钮并弹出确认对话框，没写 `confirm` 时自动补「确认<动作名>？」；实心红色只在确认按钮上；`confirmText` 照常可用。
  - 渲染器里不再有原生 `<select>`（选择字段、自动刷新间隔、适配器页布尔字段与平台动作选项均为 Radix 下拉），也不再注入 `zk-` 样式；删除 `adapter-console/styles.ts`、`review-console/styles.ts`。统计卡片为弹性网格，`DataTable` 基于新表格组件并在窄容器里每行变成一张卡片（列的 `fixed`、`responsiveStack` 不再起作用），原始 ID 与 JSON 默认收起，正常状态的徽标弱化。
  - 非 UI 导出迁到根入口：`usePluginRpc`、`usePluginData`、`useRpcResource`、`useLocale`、`detectLocale`、`translate`、`formatClock`、`resolvePluginId`、`resolveSyncPluginId`、`resolveAdapterConsolePluginId`、`DeclarativePageView`、`createDeclarativePage`、`DataTable` 及类型。`@zhin.js/client/ui` 改为弃用的再导出层（原样再导出这些名字和旧 `zk-` 组件，首次导入告警一次，`zk-` 类名弃用），升级对照见 docs/authoring/console-pages.md「从 @zhin.js/client/ui 升级」。`adapterConsoleStyles`、`conversationPickerStyles` 弃用期内为空字符串。
  - 独立的适配器页与评论审批页的定时刷新改由 `RefreshControl` 驱动（适配器页默认 6 秒、评论审批页默认 10 秒，扫码登录等待时评论审批页仍每 2 秒轮询）；嵌入模式与 `AdapterAccountsProvider` 照旧自己轮询。

  `@zhin.js/console-ui`：新增内容区块 `ContentStack`、`FormField`、`KeyValueList`、`ProgressMeter`、`Sparkline`、`Timeline`、`Disclosure`、`CodeText`、`JsonBlock`、`MediaPreview`、`RecordCard`（由 `Card` + `KeyValueList` 组成）、`LoadingBlock`（按所在 `.console-cq` 容器宽度切换布局，只用语义令牌，样式在 `styles.css` 里）；分区、网格、统计卡片与表格卡片直接复用 P1b 的 `Section`、`Grid`、`StatGrid` / `StatCard`、`Table`，不另设组件：`Section`、`Grid` 透传 HTML 属性，`StatGrid` 透传 `data-*`，`StatCard` 新增可选 `unit` / `badge` / `footer`，`icon` 改为可选并接受元素或图片 URL；`usePageChrome` 可上报 `title` / `description`；`RefreshControl` 新增 `onAutoRefresh`（自动刷新与手动刷新做的事不同时使用）。

  另：`DeclarativePageView` 现在也接受函数形式的蓝图（`definePageBlueprint` / `defineCommentReviewPage` 返回的页面函数本身），评论审批蓝图不再被误当成普通蓝图渲染。

## 1.3.0

### Minor Changes

- 941d534: `definePage()` 新增 `keywords`（ADR 0063 决策 3）：命令面板搜索别名，可以是一组，也可以按 `zh-CN` / `en` 分语言（例如 `{ 'zh-CN': ['抽奖'], en: ['lottery'] }`）；`definePage` 校验并去重，`@zhin.js/page` 原样透传。`keywords` 和 `section` 走同一路径：register 包装与 `@zhin.js/client` 的 `resolveEntryRegister` 写进路由 `meta.keywords`，Host 的 `/entries` 在每条 entry 顶层与 `meta` 中都带上 `keywords`；每条 entry 另带所属插件的 `packageName` 和 `pluginDescription`（插件 package.json 的 `description`），供 Console 命令面板按插件名与说明搜索插件页面。

## 1.2.0

### Minor Changes

- b08cff2: 官方插件 Console 页面与命令可用性（#1250 反馈八、九）。

  - `@zhin.js/client` 新增会话选择器与会话显示名：`ConversationPicker`（从机器人账号与最近会话中选择、可搜索、「手动填写（高级）」）、`ConversationLabel`、`useConversationDirectory` / `useSharedConversationDirectory`、`parseConversationAddress`、`formatConversationLabel` 等。数据来自已有的 `endpoint.list` 与 `inbox.recent`，按现有 Console 权限表鉴权（没有 `endpoint.view` 时退回原始 ID 与手动填写）。
  - 声明式页面（`@zhin.js/console-contract` 与渲染端）新增：表单字段 `type: 'date' | 'time' | 'conversation'`（`conversationKinds`）、列类型 `conversation`、条目 `muted` / `badge`、取值表达式 `$i18n`（按查看者语言取 `{ 'zh-CN', en }`）、动作 `result`（结果紧贴表单内联显示，不再是页顶横幅）。页面构建桩同步支持 `$i18n`。
  - 群管套件：会话列显示会话名而不是 `["conversation-v1", …]` 键，签到排行显示昵称；问答与关键词按 `teach-list` / `keyword-list` 口径分别统计并合计，持久关键词经插件级索引计入（索引建立前保存的词库在该群下次修改后出现）。持有 `group-suite:read` 的账号可以在页面看到持久关键词的回复内容（与 `teach` 问答表相同）。
  - RSS：添加订阅用会话选择器选择推送会话并保存精确目标（`target_json`），不再手填平台与目标 ID；订阅列表按会话名显示。旧的 `adapter` / `targetType` / `targetId` 参数仍可用。
  - 进程监控：区分「本次运行」与「累计（自某日起）」，新增近 24 小时崩溃 / 重启数（状态文件记录带时间戳的事件，旧文件兼容，起点按文件创建时间估算并注明），详情标签全部本地化。
  - 日历：新建日程使用日期 / 时间选择器（服务端校验 `HH:mm`），删除放到日程列表每一行。
  - 彩票：显示定时推荐开关；关闭时 Cron 置灰并标注「未启用」。
  - 内容审核：「检测文本」干跑结果紧贴输入框、本地化显示判定、严重度、命中词、审核源与按当前 `actions` 配置将执行的动作（干跑接口新增可选字段 `hits`、`flaggedSources`、`decisionI18n`、`severityI18n`、`actionsI18n`、`hitsText`、`sourcesText`）。
  - 成语接龙：帮助与游戏大厅提示中文写法 `接龙 同音` / `接龙 同字`（英文 `pinyin` / `char`），`start_pinyin` / `start_char` 仍可用。

## 1.1.6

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

- c2bbdcf: 页面元数据新增可选 `section`（`overview` / `conversations` / `features` / `plugins` / `ops` / `access`，ADR 0052），声明页面在 Console 导航里属于哪个分区；`definePage` 校验取值，Host 的 `/entries` 与客户端 `resolveEntryRegister` 把它透传到路由 `meta.section`，未知值被丢弃。
- fd055d2: 修复依赖安全告警：传递依赖 zod 升到 4.6.7 以上、@hono/node-server 升到 2.1.7 以上、qs 升到 6.16.1 以上（经 MCP SDK 引入），rimraf 升到 6.1.4（随之使用已修复的 glob），开发工具链的 minimatch 升到 11.x；新建插件模板的 rimraf 范围同步更新。

## 1.1.5

### Patch Changes

- 8adce16: fix: post-refactor audit fixes across runtime, console blueprints, AI setup, and plugin stores

  - **Agent & Runtime**: adapt `DatabaseHost` models for `DatabaseEngagementJournal` after `DatabaseHost.start()` (`this[#db].select is not a function`), suppress deferred database warning in `seedInitialAiPlanIfEmpty`, lazy-load `@zhin.js/agent/runtime` in `agent-console.ts`, wrap `#receiveSideEvent` with `withEndpointEventPayload` and `captureInteraction`, select only `('id', 'timestamp')` in `SystemLogDatabaseTransport.prune()`, and surface clear install errors when optional AI/protocol packages are absent.
  - **Console Blueprints & RPC**: bundle `.ts` blueprint page entries via `esbuild` in `TypeScriptClientBuilder` so `spec`, `fields`, `dictionary`, `pollMs`, and `reviewSpec` are preserved in browser bundles; wire `CommentReviewSession` in `DeclarativePageView`; authorize `zhin.game` / `zhin.feature.game` in `plugin-console-rpc.ts`; forward `locale` in `entry-routes.ts`; pass `pluginId: entry.owner ?? entry.id` in `loadConsoleEntries.ts`.
  - **Plugin Store & Capabilities**: make `deriveStoreDisposer` idempotent in `@zhin.js/plugin-runtime`, guard nullish `carrier.resources`, handle `{ dispose }` return shapes in isolate `bootstrap.ts`, remove duplicate manual disposals in `answers`/`earthquake`, guard optional `projectLocaleToken` in `calendar`/`reminder`/`rss`/`lottery`, migrate `process-monitor` to `definePluginStore`, and align `capabilityGraph` declarations across plugins.
  - **Architectural Enhancements**:
    1. **Model Capability Baseline Catalog + Override Layer** (`@zhin.js/ai`, `@zhin.js/scaffold-wizard`, `@zhin.js/cli`): add `MODEL_CAPABILITY_CATALOG`, `inferModelCapabilities`, and `applyModelCapabilityDefaults` so built-in models carry accurate `input`/`streaming`/`toolCalling`/`thinking` baselines while preserving explicit `provider.capabilities` overrides.
    2. **Zero-Bundler Declarative Blueprint Protocol** (`@zhin.js/console-contract`, `@zhin.js/client`, `@zhin.js/pagemanager`): add JSON-serializable `DeclarativeValueExpr` operators (`$path`, `$count`, `$sum`, `$format`, `$map`, `$join`, `$coalesce`) evaluated identically across Web, IM Card, and CLI Panel projections, plus in-process `ts.transpileModule` synthesis (`synthesizePureBlueprintModule`) in `TypeScriptClientBuilder`.
    3. **Auto CapabilityGraph Convention Merge & Codegen** (`@zhin.js/plugin-runtime`, `@zhin.js/runtime`, `@zhin.js/cli`): add `mergePluginCapabilityGraph`, `scanConventionCapabilityFeatures` (auto-merged during `PluginScopeAssembler.setupTree`), and `zhin runtime codegen [dir] --write --json`.
    4. **Durable Turn Step Checkpointing** (`@zhin.js/agent`): add `TurnCheckpointStore` and `DatabaseTurnCheckpointStorage` (`agent_turn_checkpoints`) so multi-step tool turns interrupted mid-flight record completed `(assistant[toolCall] -> toolResult[])` rounds and resume from the last committed `toolResult` boundary on retry or `"继续"`/`"continue"`.
  - **UI Component System & Developer Preview Workbench** (`@zhin.js/client`, `@zhin.js/components`, `@zhin.js/cli`, `create-zhin-app`):
    - Expand `@zhin.js/client/ui` and `@zhin.js/components` with unified design tokens (`UI_DESIGN_TOKENS`), option icons (`RadioGroup`/`CheckboxGroup`), custom chart images/logos (`BarChart`/`Sparkline`/`DonutChart`/`GaugeBar`), batch table selection & sticky columns (`DataTable`), responsive viewport presets (`CardCanvas`), and shared layout/display primitives.
    - Add `zhin preview [dir]` command in `@zhin.js/cli` (and `"preview": "zhin preview"` in `create-zhin-app`) for zero-build live SSE component & page blueprint previewing, interactive `previewProps` JSON editing, canvas width/background presets, and box-model outline debugging.
  - **IM Chat Controlled Restart & Post-Restart Channel Receipt** (`@zhin.js/cli`):
    - Add `installRestartHost` (`restart` / `重启` / `reboot` command for Bot owners) and `deliverPendingRestartReceipt` so owners can trigger a supervised process restart from any IM conversation and automatically receive the restart completion summary in the originating channel once the endpoint reconnects.
    - Ignore `SIGHUP` in `NativeTypeScriptSupervisor` when running in `--daemon` mode.

## 1.1.4

### Patch Changes

- cbf1fb1: Unify Console page blueprints (`definePageBlueprint`, `defineAdapterPage`, `defineCommentReviewPage`, `projectBlueprintToImCard`, `projectBlueprintToCliPanel`) into `@zhin.js/console-contract` and `@zhin.js/page`, add zero-esbuild pure Blueprint synthesis + static client bundle mounting to `@zhin.js/pagemanager`, remove `@zhin.js/client` (React 19) and `.tsx` from all 30 server-side plugins and adapters (including `bilibili` and `juejin`), and remove legacy Era-1 Koa `PageManager` code.

## 1.1.3

### Patch Changes

- 658a5fb: Console access is now per token. Entries in `http.tokens` can set `permissions` and `roles`. The Console filters navigation and page lists (`/entries`, `/console/api/pages`, `/console/api/topology`, page shells and the `pages:list` RPC) by the caller's token. Plugin `status` RPC is open to a non-admin token that holds the bound page's requirements. Full-scope tokens, and Hosts with no tokens configured, still see everything. Page lists are no longer evaluated with empty access, so pages that declare `requiredPermissions` are now visible to the users allowed to see them.
- af29996: 为 Page 元数据增加可选 titleI18n，在页面目录、导航与 Console 客户端注册链路中保留显式标题翻译。Sandbox 页面提供英文导航标题，缺少对应语言时保留插件原题，不修改路由或访问规则。

## 1.1.2

### Patch Changes

- 75e26a6: Raise the supported Node.js range to `>=22.19.0` (was `^20.19.0 || >=22.12.0`). `@zhin.js/ai` depends on undici 8, whose `engines` require Node >=22.19.0; on Node 20 it crashes at import (`webidl.util.markAsUncloneable is not a function`). CI already tests only Node 22 / 24 / 26. `zhin doctor`, `zhin new`, `zhin migrate` and `create-zhin-app` now check for and write the same range.
- fdc2148: Unblock external plugin authors.

  - Published manifests no longer expose the source-only `development` export condition (it pointed at `./src/*.ts`, which is not in the tarball, so Vitest 4 and other tools that enable `development` failed to import Zhin packages). Each package now carries `publishConfig.exports` without that condition; `pnpm publish` swaps it in when packing, and the monorepo keeps source-level development.
  - `zhin new` no longer crashes without arguments (uses inquirer `select` instead of the removed `list` prompt; same fix for `zhin onboard` and `zhin pub`). The generated package.json uses `^x.y.z` ranges derived from installed versions instead of `latest`, declares capability packages as optional peers (plus devDependencies for local tests) instead of dependencies, sets `zhin.entry` to `./plugin.js` and builds sibling JavaScript on `prepack`, fixes the adapter template test, and adds `--package-name`. `--skip-install` now also skips the project-root install.

## 1.1.1

### Patch Changes

- fa542a2: Publish the accumulated Console page contract and schema documentation updates that were not covered by their original changesets.

## 1.1.0

### Minor Changes

- 1fc6270: Reset all 88 published official packages onto the owner-governed 1.1.x stable line. Packages whose historical 1.1.0 version is still available publish as 1.1.0; packages where npm permanently reserves that version use the next available 1.1.x patch. Historical higher version lines remain installable but are superseded, and routine releases after this reset are patch-only.

## 1.0.1

### Patch Changes

- f8c7a54: fix: im
