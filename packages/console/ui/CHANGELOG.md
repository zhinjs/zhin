# @zhin.js/ui

## 1.3.6

### Patch Changes

- 8a26aba: 弹窗和抽屉（`DialogContent`、`SheetContent`、`ConfirmDialog`）关闭后，键盘焦点回到打开它的按钮；从菜单项打开的，回到菜单按钮。被另一个弹窗接替时（例如新建令牌后显示令牌），后一个关闭后也回到最初的按钮。以前用 `open` 状态打开、没有 `DialogTrigger` 的弹窗关闭后焦点会丢到页面开头。自定义的 `onCloseAutoFocus` 仍然优先。

## 1.3.5

### Patch Changes

- 02deb8d: 统计卡放不下的数值换行显示，不再被截成「12/26 …」；分段筛选的文字不再折成两行；表格的展开按钮改用图标；单选按钮的已选项更明显。

## 1.3.4

### Patch Changes

- e788819: Plugin pages in the Console match the shell more closely. Sortable table headers line up with their cells and use the same text as other headers; a selected rail item uses the Console's one selected state; the submit button of an action dialog is solid (dangerous actions keep the red outline button), and on phones the dialog no longer leaves a gap on the right. The sandbox conversation page keeps a gap to the sidebar and top bar and uses the page panel radius. It now also follows the Console's own primary and selected colours (the send button keeps readable contrast in dark mode), and its message box shows a single focus frame instead of two.

## 1.3.3

### Patch Changes

- e549854: `@zhin.js/console-protocol`, `@zhin.js/console-contract` and `@zhin.js/contract` are merged into `@zhin.js/console` (3.1.0; the name's 3.0.x releases were an early Console service plugin): the wire contract is the main entry, the plugin Page / Layout contract is `@zhin.js/console/plugin`, and the browser entry registration types are `@zhin.js/console/entries` (the `SIDE_EVENT_*`, `INBOX_RPC` and `ENDPOINT_RPC` re-exports are gone; import them from `@zhin.js/console`). `@zhin.js/console-ui` is published as `@zhin.js/ui` with the same API and subpaths; change plugin `peerDependencies` too. The remote Console updates separately from projects: the UI library registers itself under both `@zhin.js/ui` and the old `@zhin.js/console-ui` shared-module id, and newly built plugin pages fall back to the old id on a Console that has not updated yet. Plugin page sources must import `@zhin.js/ui` and `@zhin.js/console/plugin` to build with this `@zhin.js/pagemanager`. `zhin doctor` and `zhin migrate` list the four old packages and point at each import to rewrite.
- 9d62ed9: Implement zero-dependency isomorphic `next-intl`-style multi-language i18n across Node and Browser (ADR 0071):

  - Open BCP-47 `Locale` (`BuiltInLocale | (string & {})`) with deterministic fallback chains (`zh-HK → zh-TW → zh-CN → en`, `ja-JP → ja → zh-CN → en`, etc.)
  - Nested JSON namespaces, lightweight single-pass ICU `{var}` / `plural` / `select` formatting, and native `Intl` formatters (`createTranslator`, `createFormatter`, `formatMessage`)
  - React `IntlProvider`, `useTranslations` (static + lazy per-locale loaders), `useCurrentLocale`, and `useFormatter` in `@zhin.js/client`
  - Full zero-legacy migration of all server `createMessages` and browser `useLocale` call sites across the entire monorepo and removal of both legacy APIs

- 765a673: fix(console-ui): SearchableSelectField 的下拉列表在对话框里可以用滚轮和触控板滚动了（弹层改为 modal，自带滚动锁，和 SelectField 一致）

## 1.3.2

### Patch Changes

- 075ecc7: Merge `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` into `@zhin.js/kernel`. The kernel is now the one base package for plugins, Feature packages and Hosts: the plugin model (plugin tree, Scope, tokens, snapshots, generations and Host contracts), the Feature provider kit (`defineFeatureProvider`, convention discovery, owner-aware projection) and the shared primitives it already had. The JavaScript runtime adapter moves from `@zhin.js/plugin-runtime/js-runtime` to `@zhin.js/kernel/js-runtime`. Every export keeps its name; rewrite `@zhin.js/plugin-runtime` and `@zhin.js/feature-kit` imports and `declare module` augmentations (such as `AdapterRegistry`) to `@zhin.js/kernel`. `zhin doctor` and `zhin migrate` list both old packages as merged and point at each import and `declare module` to rewrite. `zhin.js` re-exports the whole kernel.

## 1.3.1

### Patch Changes

- 87f24fc: feat(console-ui,adapters): add high-craft Workbench Kit (WorkbenchHero, MasterDetailWorkbench, BotRailItem, PipelineFlow, QrStageCard, WorkbenchDrawer) and redesign ICQQ, GitHub, and QQ Official Bot as flagship benchmark workbenches
- 37d9fdc: feat(adapters): upgrade 11 domestic and global IM adapters to the high-craft @zhin.js/console-ui Workbench Kit (WorkbenchHero, MasterDetailWorkbench, BotRailItem, PipelineFlow, QrStageCard, WorkbenchDrawer)

## 1.3.0

### Minor Changes

- c5c1254: **组件库改为「柔光卡片」设计规范**（ADR 0063 增补 D34–D41）：黑白主色、浅色多彩的内容，大圆角、无描边卡片、胶囊按钮，浅色和深色两套。已有组件的 API 不变。`--background`、`--primary` 等原有名字都映射到新颜色，但 Console 自己的 `theme-tokens.css` / `design-system.css` 在本包之后加载、会覆盖同名变量：**要等 Console 删掉自己的调色板（`:root`、`[data-palette]`、`.dark` 颜色块）和与本包同名的 `--console-*` 尺寸覆盖之后**（ADR 0063 第 37 条），Console 和插件页面才会换上新外观。

  令牌：

  - **颜色**：新增柔光卡片调色板 `--console-bg`、`-surface`、`-sunken`、`-raised`、`-line`、`-control`、`-ink`、`-muted`、`-faint`、`-primary`（浅色黑、深色白）、`-on-primary`、`-primary-hover`、`-primary-soft`、`-primary-line`、`-focus`、`-tint-1`…`5`、`-accent-1`…`5`、`-ok` / `-warn` / `-danger` 及其 `-bg`、`-danger-solid`、`-progress`、`-inverse`、`-on-inverse`，以及 `-scrim`、`-gradient-hero(-2)`、`-hero-overlay`、`-aurora-1`…`4`。`--background`、`--card`、`--primary`、`--muted-foreground`、`--border`、`--destructive` 等原有名字都映射到新颜色；Tailwind 主题新增 `bg-surface`、`text-ink`、`bg-tint-2`、`text-accent-2`、`bg-ok-bg` 等颜色类。`data-palette` 不再改变颜色；品牌色只用于 `BrandMark`，主按钮改为黑 / 白；信号色与图表色改用调色板（不含蓝紫；`chart-2` 孔雀青与 `ok` 绿拉开色相，`chart-7` 改为暖色赭石，每个图表色在卡片上 ≥ 3:1）。
  - **主题**：浅色 `:root` / `.light` / `[data-theme="light"]`，深色 `.dark` / `[data-theme="dark"]`；**什么都不写仍是浅色**（和以前一样，只切 `.dark` 的宿主不受影响）。跟随系统改为可选：`<html data-theme="system">`。Tailwind 的 `dark:` 同步，并且在 `.light` / `[data-theme="light"]` 岛内不生效。
  - **字号**：8 档 `xs` 12、`sm` 13、`md` 14、`lg` 15、`xl` 17、`2xl` 22、`title` 26、`display` 32（取代「最多 5 种字号」）；`label` / `body` / `section` 是 `sm` / `md` / `xl` 的别名（`section` 16 → 17，`title` 22 → 26，`display` 28 → 32）。
  - **其他**：间距新增 20、40（Tailwind `p-5`、`p-10`）；圆角新增 `r-5` 20、`r-6` 24、`r-7` 28，卡片 24 / 28、输入框 14、按钮胶囊；阴影改为暖色 shadow-sm / md / lg，深色用内描边；卡片无描边、静态卡片带 shadow-sm；控件高 36 / 40 / 48；新增 `--console-motion-exit`、`-motion-pulse`、`-ease-fast`、`-ease-exit`，`--console-ease-out` 改为 `cubic-bezier(0.2, 0, 0, 1)`；`data` 内容宽度改为 80rem（1280px）。

  组件：

  - **改外观**：`Badge variant="success"` 与 `StatusBadge` / `StatusDot` 的 `ok` 从不着色改为 ok 绿（修订 ADR 0063 D15 第 1 条）；`Button` 胶囊（新增变体 `white`、`text`、`danger-text`、`danger`，尺寸 `icon-sm`，`loading`）；`Card` 无描边白卡；`Badge` 浅底胶囊（新增 `neutral`、`solid`、`tone`）；`StatusBadge` 改为「点 + 文字」，五种 `ok` / `warn` / `danger` / `neutral` / `progress`（旧状态名照常可用）；输入框、下拉、日期框高 48、圆角 14；`Switch` 46 × 28、`Checkbox`、`Radio` 按新设计；`Tabs` 改为分段样式（默认按文字宽度排列，`<Tabs fill>` 才占满等宽）；`Dialog` 圆角 28、从 96% 放大；`Sheet` 网页端是右侧 480 宽浮起抽屉、手机是底部弹层；`DropdownMenu` 圆角 20、每项 46（新增 `variant="danger"` 菜单项）；菜单项与下拉选项的键盘焦点是 primary-soft 底加 2px 焦点环，指针悬停只有 sunken 填充；`Table`、`Skeleton`、`Alert`（提示条）、`EmptyState`（图标块 + 标题 + 按钮，新增 `presets`）、`PageHeader`、`StatCard` 按新规范调整。
  - **新增**：`Tile`、`Chip`、`Segmented`（`role="tablist"`，纯筛选可用 `role="radiogroup"`；使用方的 `onKeyDown` 先执行）、`Stepper`（到上下限时 `aria-disabled`，焦点不丢）、`StatusDot`（及 `statusTone()`）、`Banner`、`Toast` / `Toaster` / `useToast` / `createToastStore` / `toastDuration` / `TOAST_DURATION_MS` / `TOAST_UNDO_DURATION_MS`（带「撤销」至少 5 秒；悬停或焦点在内时暂停；`Toaster` 是唯一的 live region；没有 `Toaster` 时 `useToast()` 不显示，开发模式下告警一次）、`HeroCard`、`ListGroup` / `ListRow` / `ListCaption` / `ChangedDot`（按钮行选中写 `aria-pressed`，`disabled` 的链接行不再跳转）、`NavPill` / `NavIcon` / `IconButton`、`TabBar` / `TabBarItem`、`Aurora`、`ActionBar`。
  - 动画在 `prefers-reduced-motion: reduce` 下只保留淡入。

  护栏：stylelint、ESLint 与 Tailwind 类名白名单、`scale.json` 和布局审计按新尺度更新（8 档字号、`r-0`…`r-7`、间距键 `5` / `10`、卡片允许 shadow-sm；一致性只按本包 `button` / `badge` / `icon-button` / `tile` / `hero` 的已知变体细分，`aria-current="false"` 不算选中；描边、选中竖条、输入框焦点这几种复合阴影只允许出现在对应组件上；新导出 `AUDIT_VARIANT_SLOTS`、`AUDIT_RING_SLOTS`）。审计的 `setConsoleTheme()` 改为 Console 的切换方式（深色 `.dark`、浅色什么都不写）。`zhin plugin check` 第 5 条的间距键同步加入 `5` 和 `10`（`@zhin.js/cli`）。

### Patch Changes

- b499d3c: #1447 审查意见修复（#1250 第 121 批）：

  - 钉钉：端点关闭时收到的 webhook 回调答 503（让钉钉重投），不再答 200 吞掉；适配器注入的 fetch 也交给端点（启动与发送用同一个传输）；去重表满时淘汰最早完成的条目，而不是最早插入的。
  - GitHub：失败原因在屏蔽本客户端凭据之后，再按仓库统一的密文规则打码（`Authorization: token …`、`token=…`）。
  - 飞书：非 2xx 错误体最多读 64 KiB，超出即取消读取（没有可读流、只能整体读取的响应不读错误体，只报状态码）；失败原因里的 `code` 只接受数字；群里 @ 别人不再当作 @ 机器人（按机器人的 open_id 比对，查不到时退回旧规则）。
  - B 站 / 掘金：草稿审批的说明与错误文案改为聊天角色 `owner`（`master` 已删除）。
  - Agent：协作结果作为新消息到达时（`delegate` 不等待或等待超时）也带上媒体未附带的原因；混合批次里只有请求了 `attach_media` 的 mail 收到原因；取到部分媒体后被取消时退回名额；审批卡的工作目录与目标文件按命令同样打码；入站媒体读取先校验打开的文件再看大小，符号链接替换（ELOOP）报 `path_not_allowed`；感知端口只在结果里列出请求时逐个计数；`schedule_add` 的 `delay_minutes` 说明写明与 cron 同时给 0 视为未给。
  - Core：`listPendingInteractions` / `readPendingInteraction` 按当前快照判断，插件重载后不再列出入站已不接受的旧提问。
  - 网关：改密码路由先检查仅会话可用再读请求体；`gateway.packages.plan` 对未声明的裸包名更新与实际更新给出同样的拒绝。
  - Console UI：`AlertDescription` 继承提示的状态色；`ErrorAlert` 图标与文字同一行；`EmptyState` 图标恢复 1.5px 描边（D28）；`Skeleton` 不能被调用方改回可读；菜单内容的 ref 变化后跟随新 ref；stylelint 一级令牌判断只认生成的令牌。
  - CLI：从无 pnpm workspace 项目的本地插件目录运行时，项目根回到带 `zhin.config.*` 的上级目录；`zhin migrate` 删除 `daemon` 脚本时按项目的包管理器提示 `npm start` / `pnpm start`。

## 1.2.1

### Patch Changes

- 49f9042: 统一显示语言类型、语言解析与列表分隔（zhinjs/zhin#1250 第 77 批）。

  - 新增：`@zhin.js/plugin-runtime` 导出 `formatList(locale, items, { separator? })`（`list` 默认 `、` / `, `，`comma` 为 `，` / `, `，`semicolon` 为 `；` / `; `；只拼接，英文不加 `and`），经 `zhin.js` 主入口与 `zhin.js/i18n` 再导出；`queryLocale()` 严格解析 `?locale=`；`projectLocale()` 从 `@zhin.js/core/runtime` 移入（core 不再导出）。
  - 命令的语言回退改走与消息相同的项目语言（先取 generation 投影的项目语言，再取根配置 `locale`）；之前命令只读根配置。消息自带的语言不合法时回退项目语言，而不是固定的 `zh-CN`。
  - Console 接口：`/conversations/workspaces/commands`、`/conversations/outcomes`、`/entries`、`/console/api/pages`、Console 首页与插件市场搜索的 `?locale=` 之前把非法值当作中文（或忽略），现在与任务、权限说明接口一样严格：不支持或重复的值返回 400（`invalid_locale`）。缺省行为不变。400 响应由 `@zhin.js/host-http` 新增导出的 `invalidLocaleResponse()` 统一给出（实例路由与插件市场共用，错误文案中英文一致：`locale 只能是 zh-CN 或 en（locale must be zh-CN or en）`；插件市场之前只有英文）。页面标题按 `titleI18n[locale]` 精确取值：`titleI18n` 的键只能是 `zh-CN` / `en`，不再按 `zh` / `en-US` 等前缀或其他键猜测。
  - 删除别名类型（不留兼容）：`@zhin.js/client` 的 `PluginUiLocale`（改为再导出 `@zhin.js/console-protocol` 新增的 `ConsoleLocale`），`@zhin.js/console-contract` 的 `PageKeywordLocale` 与 `DeclarativeUiLocale`（合并为本包零依赖的 `ConsoleLocale`），`@zhin.js/page` 对这两个类型的再导出；内部别名 `PlatformGuidanceLocale`、`CreateLocale`、`SandboxLocale`、`AdapterConsoleLocale` 一并删除。其余内联的 `'zh-CN' | 'en'` 改用 `Locale` / `ConsoleLocale`。
  - 语言判定改用 `resolveLocale()`：Agent 未执行工具提示与协作补充文案不再按 `en` 前缀猜测（`en-US` 之类的值回退中文；实际传入的都是已解析的语言）；系统提示的平台说明在缺少语言时改为中文（之前英文）；重启回执、消息结局文案、create-zhin、ICQQ 辅助脚本、成语接龙动作词同样改用统一解析。成语接龙的开局动作词（`chainStartAction`）之前把任何不以 `zh` 开头的值（如 `en-US`、`fr`）当作英文、给出 `pinyin` / `char`；现在只有 `en` 给出英文，其余不支持的值与缺省一样回退中文的「同音」/「同字」（`zh-CN` 与 `en` 不变）。B 站与掘金 Console RPC 删除各自的 `localeOf`。
  - 列表分隔统一用 `formatList`，输出不变：命令建议、回复兜底的工具列表、工具审批卡、群规豁免、账号命令字段、Console 提醒、地震订阅地区与数据源告警、游戏大厅、轮盘、文字冒险、猜词选项、内容审核动作、网络工具与 RSS 任务详情。`@zhin.js/command` 与 Agent 文案表中的分隔符条目（`suggestionSeparator`、`toolSeparator`、`listSeparator`、`detailSeparator`、猜词 `separator`）删除。

  `@zhin.js/console-ui`：仅补充 `ConsoleUiLocale` 与 `resolveConsoleUiLocale` 的说明注释（本地声明的理由、为何对浏览器语言标签保持宽松），行为不变。

## 1.2.0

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

### Patch Changes

- 6c7e79c: `Tabs` 未选中页签的文字改用新令牌 `--tab-inactive`（Tailwind `text-tab-inactive`）：浅色为同色相、亮度 34%，深色沿用 `--muted-foreground`。原来的 `muted-foreground`（亮度 39%）写在页签栏底色（页面底 + 6% 前景）上只有 4.45:1，现在 8 种配色、深浅主题都 ≥ 4.5:1（zhinjs/console#151 的组件库侧）。

## 1.1.1

### Patch Changes

- d7f8100: 修复 `cn()` 把 console-ui 主题里的字号类（`text-label`、`text-body` 等）当成文字颜色：同时出现时会删掉变体的文字颜色（例如 `size="sm"` 的 `destructive` / `destructive-outline` / `link` 按钮失去红色或链接色），或删掉字号。`cn()` 现在按 `@zhin.js/console-ui/theme.css` 的字号、字重、圆角、阴影、断点与边框宽度合并类名（zhinjs/console#138 升级时发现）。

## 1.1.0

### Minor Changes

- 94dcb49: ADR 0063 色板角色与信号色（zhinjs/console#125），外观有意改变：

  - **令牌**：`tokens/tokens.mjs` 新增与配色无关的颜色角色（深浅两套）——`--console-brand`（`#76EEC6` / `#7FFFD4`，所有者 2026-11-16 决定）、`--console-brand-foreground`、`--console-brand-text`（链接、焦点环、选中态）、`--console-brand-tint`、`--console-signal-{danger,warning,success,info}-{fill,text}`（同色相同饱和度，只调亮度；警告填充为琥珀 `hsl(38 92% 50%)`）、`--console-chart-1`…`-8` / `-other`；Tailwind 主题提供同名颜色类（`bg-brand`、`text-signal-danger-text` 等）。旧名 `--destructive` / `--success` / `--warning` / `--info` 指向对应的 `signal-*-text`，`--chart-*` 指向 `--console-chart-*`，`--ring` 与焦点环改用 `brand-text`。
  - **动效**：`--console-motion-fast` 120ms / `-base` 200ms / `-slow` 280ms，缓动统一 `--console-ease-out`，Tailwind `transition-*` 默认也用它们；`--console-duration-fast`（原 150ms）/ `--console-duration-page` 改为弃用别名。stylelint 新规则 `console/motion-tokens` 禁止写死时长与缓动（`createConsoleStylelintConfig({ motionTokens })` 可降为 `'warning'`）。
  - **组件**：新增 `BrandMark`（favicon 形状，品牌色固定，可带「Zhin Console」）与 `CONSOLE_PRODUCT_NAME`；`Button` 新增 `primary`（品牌底 + 深色字，每个视图最多一个）与 `destructive-solid`（只用于确认对话框），`default` 改名 `soft`（`default` 保留为弃用别名，外观不变），`destructive` 改为幽灵样式（红字、无底）；`ConfirmDialog` 的危险确认改用 `destructive-solid`、普通确认用 `primary`；`PageAction` 的 `tone: 'primary'` 渲染为 `primary`。徽标、`StatCard`、`InfoHint`、`ProgressMeter`、`Sparkline`、`Timeline`、`MiniRingGauge` 改用信号 fill / text，danger 比 success 醒目；`StatCard` 数值为 0 时忽略 `tone`（新增 `isZeroValue`）。复选、单选、开关、下拉勾选与输入框焦点边框改用 `brand-text`。`styles.css` 在根上设置 `font-variant-numeric: tabular-nums`。
  - **升级提示**：页面上直接用 `variant="destructive"` 作确认按钮的，改为 `destructive-solid`（或改用 `ConfirmDialog`）。

- 9dbddcc: ADR 0063 D28–D33（zhinjs/console#125 第三阶段，组件库一侧），外观有意改变：

  - **空状态**：`EmptyState` 改为 64px 线稿插画 + 一句说明 + 至多一个操作。新增 `illustration`（`messages`、`tasks`、`logs`、`table`、`record`、`not-found`、`generic`，1.5px 描边、`brand-text` 单色）与 `action`（`{ label, onSelect?, href?, variant?: 'soft' | 'primary', icon? }` 或元素）；新增 `EmptyIllustration`、`EMPTY_ILLUSTRATIONS`。原有属性不变；没传 `illustration` 时图标改为 `brand-text`，不再是 opacity 0.3 的灰图标。不再单独显示「暂无数据」：只给 `title` 时只显示标题，`empty.noData` 的文案改为「这里还没有内容」/「Nothing here yet」，新增各插画的默认说明。
  - **表单**：`Input`、`Textarea`、`SelectTrigger` / `SelectField`、`SearchableSelectField` 新增 `variant="ghost"`（平时无边框，悬停、聚焦或展开时才有边框；类型 `ControlVariant`，新增导出类型 `InputProps`、`TextareaProps`、`SelectTriggerProps`）。新增 `DateField`（`YYYY-MM-DD`）与 `DateTimeField`（`YYYY-MM-DDTHH:mm`）替代原生日期框：本地时间 ISO 值、可清空、键盘操作、`min` / `max`，基于 Popover + 月历，不引入新依赖；新增日期纯函数 `parseDateValue`、`parseDateTimeValue`、`formatDateValue`、`formatDateTimeValue`、`calendarMonth`、`addDays`、`addMonths`。
  - **图标**：组件库内的 lucide 图标统一 `strokeWidth 1.75`（原为 2），新增 `CONSOLE_ICON_STROKE_WIDTH`、`CONSOLE_ICON_SIZE`（控件 16、导航 18）。
  - **代码标识**：新增 `InlineCode`（`tone`：`subtle` / `plain`）与 `console-code` 类，等宽、极浅底色、无边框；`CodeText` 外观与之相同。
  - **焦点与动效**：鼠标操作对话框、菜单、下拉与日期选择后不留焦点环（视觉回归检查）；抽屉、底部抽屉与骨架屏动画只在 `prefers-reduced-motion: no-preference` 下运行。
  - **字体**：`--console-font-sans` / `--console-font-mono` 字体栈不变（Inter / JetBrains Mono 优先），文档写明本包不打包字体、由宿主加载。

- 021d052: ADR 0063 P1b：令牌与组件规则（有意改变外观）。

  - **三层令牌、单一事实来源**：`tokens/tokens.mjs` 定义基础尺度（字号 `label` / `body` / `section` / `title` / `display`，字重 `regular` / `medium` / `strong`，`space-1`…`space-8`，`r-0`…`r-4` / `r-full`，`hairline` / `focus`，`e-0`…`e-3`，断点 `sm` 40rem / `md` 48rem / `lg` 64rem / `xl` 90rem，内容宽度 `reading` 60rem / `data` 120rem）、语义令牌（`--console-card-padding`、`--console-control-height` 等）和按尺寸取值；由它生成 `tokens.css`、Tailwind 4 主题 `@zhin.js/console-ui/theme.css`（间距只保留 `0`、`px`、`1`、`2`、`3`、`4`、`6`、`8`、`12`、`16`，默认字号、字重、圆角、阴影、断点和颜色清空）、`custom-media.css` 与 `scale.json`。页面级令牌按视口取值，其余令牌按所在 `.console-cq` 容器的宽度取值。
  - **取值变化**：`--console-content-max` 默认为 `data`（120rem，原 90rem），`PageShell width="reading"` 为 60rem；圆角 6 / 10 / 14 / 18px，不再用 `calc(… - Npx)`；静态卡片改为 hairline 描边、无阴影；手机宽度下控件 44px；`--console-radius-sm/md/lg/xl/2xl`、`--console-shadow-*`、`--console-space-page-x/-y`、`--console-space-section/-stack/-card`、`--console-control-height-sm/-lg`、`--console-text-body-sm` 等旧名改为别名，P4 删除。
  - **组件**：`PageShell` 新增 `width`（`reading` / `data` / `full`）与 `inset`，自带页面边距并解析 `--console-content-max`；`PageHeader` 与 `usePageChrome` 新增 `menuActions` / `moreActions`，窄于 40rem 时收进「更多」菜单；`Table` 在窄于 40rem 的容器里每行变卡片（`priority="secondary"` 的列隐藏，单元格标签取自表头或 `label`）；下拉、菜单、弹出层和对话框在手机上以底部抽屉出现；`Badge` 的 `success` 与新组件 `StatusBadge` 把「正常」渲染为弱化文字；新增 `Section`、`Grid`、`ListDetail`、`MoreMenu`、`RowActions`、`PageActions`、`useContainerAtLeast`。
  - **约束工具（可被 zhinjs/console 复用）**：`@zhin.js/console-ui/stylelint`（`createConsoleStylelintConfig()`）、`@zhin.js/console-ui/eslint`（`configs.recommended`：禁任意值、尺度外类名、原生控件）、`@zhin.js/console-ui/tailwind-classes`、`@zhin.js/console-ui/audit`（Playwright 布局审计 `auditPage` / `runLayoutAudit` / `auditPluginPages`，豁免写 `data-zhin-ui-ignore="<检查项>: <理由>"`）。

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

## 1.0.0

### Patch Changes

- a257dae: 新增 `@zhin.js/console-ui`（ADR 0063 P1a，首发 1.0.0：package.json 记 1.0.0-0，由本 patch 升到 1.0.0）：Console 与插件页面共用的组件库。从 Console 迁入 `components/ui/*`（含 `SearchableSelectField`）、`PageShell`、`PageHeader`、`ConfirmDialog` / `useConfirm`、`StatCard`、`EmptyState`、`ErrorAlert`、`InfoHint`，属性与 Console 原组件一致、外观不变；新增 `RefreshControl`（「更新于 hh:mm:ss」+ 手动 / 5s / 15s / 30s 自动刷新 + 刷新按钮）、`usePageChrome({ actions, refresh })` 及外壳侧的 `PageChromeProvider` / `PageChromeActions`、`Button` 的 `variant="destructive-outline"`、语言 Provider `ConsoleUiI18nProvider`（内置 zh-CN / en，宿主可注入语言与覆盖文案）。发布产物带编译好的 `@zhin.js/console-ui/styles.css`（令牌 + 组件样式，使用方不需要 Tailwind）和只含令牌的 `tokens.css`。

  `@zhin.js/client`：`cn()` 移入 `@zhin.js/console-ui`，`@zhin.js/client` 改为再导出，原有导入不变；`--zk-*` 变量标注为指向 `@zhin.js/console-ui` 令牌的弃用别名（取值不变）。
