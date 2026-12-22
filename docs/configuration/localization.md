# 语言与本地化

Zhin 支持 `zh-CN`（简体中文）和 `en`（英文），默认简体中文。项目语言、个人语言和 Console 界面语言分别设置；语言不会改变时区、权限或投递目标。

## 设置项目语言

在 `zhin.config.yml` 的根级设置：

```yaml
configVersion: 2
locale: en
```

新项目可在创建向导中选择语言，也可显式传入：

```sh
pnpm create zhin-app my-bot --locale en
zhin setup --locale en
```

`-y` 没有指定语言时仍使用中文。已有项目运行 `zhin setup` 而未指定语言时保留项目设置。时区仍由对应任务、插件或项目的时区配置决定，不会根据语言猜测所在地。

## 设置个人语言

在应用 Root 挂载了指令能力的 Bot 中发送 `language en` 或 `language zh-CN`，前面加当前 Bot 的实际指令前缀。例如前缀为 `/` 时发送 `/language en`；空前缀时直接发送 `language en`。仅在子插件挂载指令能力不会注册这个 Root 指令。

个人设置需要 SQLite、MySQL 或 PostgreSQL 持久存储。没有这些存储时项目语言仍有效，个人切换会明确说明不可用，不会临时保存并假装持久化成功。

个人语言优先于项目语言，同一 Bot 账号的私聊、群聊、频道共享此偏好；不同平台、Bot 账号和发送者相互隔离。因此同一群中的两个人可以各自收到中英文反馈。

个人语言同时决定 AI 回复的语言（见下文 [AI 生成内容](#ai-生成内容)）：设置 `/language en` 后，即使用中文提问，AI 也用英文回答；只有在当前这条消息里明确要求别的语言（如“用中文回答”）时才例外。没有设置过个人语言的人不受影响。

一次确认、补问、点歌选择或菜单翻页开始后，语言固定到流程结束。即使在另一会话修改偏好，原流程的提示和可接受输入也保持一致；下一次新操作使用新语言。确认 / 取消的回复中英文均可，不分流程语言（如中文流程里回 `yes`、英文流程里回 `取消` 都有效）；合法按钮回调与序号仍按原流程处理。`language` 不会绕过已经在等待回答的交互。

默认菜单入口随语言切换为 `菜单` 或 `menu`。显式配置的菜单关键词、自定义提示和第三方原文保留作者设置。

## 后台通知与 Console

聊天创建的提醒、订阅和计划任务记录创建时的语言；之后更改个人偏好不改写既有任务。Console 管理员任务使用创建时的项目语言。旧任务没有语言字段时继续中文，不根据当前管理员或项目语言重新推断。

Console 在浏览器中独立保存界面语言，默认中文。切换只影响界面、配置标签和管理反馈，不改变任务的通知语言、配置 key、枚举存储值或投递身份。第三方插件没有提供翻译时显示原文；用户输入、文档正文、日志和已生成报告不会自动翻译。

脚手架生成的 README、Agent 规则和示例业务文案采用创建时选择的语言，之后是项目自己的源码。个人语言切换不会改写这些文件；自定义命令需要按下文从 `context.locale` 选择文案。

提醒支持有限英文时间规则，如 `in 10 minutes`、`tomorrow at 09:00`，对应中文规则与同一套时区、夏令时、期限校验。它不是任意自然语言解析器，解析不明确时仍会补问。

## AI 生成内容

AI 生成正文的语言按以下顺序决定：

1. 用户明确要求的回复语言。用户用 `/language` 设置过个人语言时，只有**当前这条消息**里的明确要求才能覆盖该设置。
2. 用户用 `/language` 设置的个人语言。这一轮的 `[Turn context]` 中写作 `Reply language (set by the user with /language): en.`，并附带说明：即使用户用另一种语言书写也照此回复；`[User profile]` 里的 language 只作参考，不覆盖该设置。
3. 用户原始输入的语言（不会把框架追加的英文系统通知当作用户的语言）。
4. 以上都不明确时，使用 `Reply language fallback: zh-CN` 或 `en`（项目语言，未设置时为中文），再其次是 SOUL.md。

没有设置过个人语言的用户行为不变：先看明确要求，再跟随原始输入语言，最后才用项目语言兜底（此时该行仍写作 `Reply language fallback: …`）。只有回应单个在场发送者的回合会采用其个人设置；群里合并多人消息的回合、直播弹幕窗口和机器人主动插话的回合仍按兜底处理，因此同一群中的成员互不影响。聊天创建的提醒与计划任务继续使用创建时记录的语言。

进度摘要和步数用尽后的总结遵循同样的规则与措辞。语言信息只放在本轮动态上下文中，不按用户重写稳定的系统提示前缀。`user_profile` 工具里的 language 维度只作参考：模型不应替用户改回复语言，而应提示用户发送语言指令（如 `/language en`）。

这不是为每段模型正文保存中英文两个版本，也不会追加一次模型调用来翻译成品。模型生成内容保持原样；语言指令能明确要求输出语言，但不能替代真实模型的遵循性验证。菜单、审批选项、错误和生成失败的兜底消息是框架文案，仍按已设置的语言显示。插件的静态 Prompt Section 应尊重上述用户语言优先级，不应强制覆盖用户要求；它目前没有独立的 `contentI18n` 正文插槽。

## 插件如何接入

从当前操作读取语言，不保存进程级的“当前语言”。命令上下文和入站 Message 提供 `locale`；Agent 工具从执行上下文读取，不能使用模型参数覆盖可信语言。

```ts
import { command } from 'zhin.js/command';
import { createTranslator } from 'zhin.js/i18n';

const messages = createTranslator({
  'zh-CN': { done: '完成；查看详情：{command}', unavailable: '已完成。' },
  en: { done: 'Done. View details: {command}', unavailable: 'Done.' },
});

export default command({
  description: '完成任务',
  descriptionI18n: { en: 'Complete the task' },
  execute(context) {
    const t = messages(context.locale);
    const status = context.formatCommand('status');
    return status === undefined ? t('unavailable') : t('done', { command: status });
  },
});
```

`formatCommand()` 使用当前 snapshot 的命令索引、实例命名空间和实际前缀。上例的 `status` 必须是同一插件实际注册的命令；可传入目标 owner 引用其他实例。无法确定调用环境或找不到命令时返回 `undefined`，不要自行补 `/` 或拼出不存在的命令。Message 也提供同一方法，供入站中间件生成指引。

目录命令保留稳定身份。需要英文入口时显式声明别名，并指定英文展示使用哪一个：

```ts
alias: ['earthquake subscribe'],
preferredAliasI18n: { en: 'earthquake subscribe' },
```

首选别名必须实际出现在 `alias` 中。菜单、help 和 `formatCommand()` 复用同一索引，不会把翻译后的文字误当作可执行路径。

`createTranslator()` 按语言分目录（可嵌套命名空间，`messages(locale, 'ns')` 取子树），缺的键沿回退链查找（如 `zh-HK → zh-TW → zh-CN → en`），支持 `{var}`、`plural`、`select`（ADR 0071）。替换只执行一次；用户内容中的 `{name}` 不会再次展开。结果是普通文本，HTML 转义继续由 JSX/渲染器负责。

旧的 `createMessages({ key: { 'zh-CN', en } })` 写法已标记弃用但仍可用：`zh-*` 读中文，其余语言读英文。新代码请用 `createTranslator()`。

### 插件目录里的 `locales/`

插件包的 `locales/<语言>.json`（没有时看 `src/locales` 或 `lib/locales`；装在 `node_modules` 里的包先看 `lib/locales`）会自动加载，不用在 `zhin.features` 里声明。命令、Handler、Middleware、Component 和 Agent 工具的上下文都带 `context.t`：它绑定当前操作的语言（Message 的语言，没有时用项目语言；出站 Middleware 目前总是用项目语言），查找顺序是当前插件 → 父插件 → … → 根插件，每一层内沿语言回退链查找；`context.useTranslator('ns', locale?)` 取某个命名空间或指定语言。也可以在 `setup` 里用 `context.addLocale('ja', { … })` 补充，同一语言可多次添加，会和 `locales/` 里的内容合并：多次 `addLocale` 之间后添加的键覆盖前面的，同一个键在 `locales/` 文件里也有时以文件为准。

目录里的文件只接受字符串叶子：JSON 写错的文件会被跳过，数字、数组、`null` 这类值会被忽略，同一语言的两个文件（如 `zh_CN.json` 和 `zh-CN.json`）只用写法规范的那个，以上情况都会打一条警告日志，不会让实例启动失败。

列举多项时用 `formatList(locale, items)`（`zhin.js/i18n`），不要手写分隔符：中文用 `、`，英文用 `, `，例如 `formatList('en', ['a', 'b'])` 得到 `a, b`。较长的短语传 `{ separator: 'comma' }`（`，` / `, `），分句传 `{ separator: 'semicolon' }`（`；` / `; `）。它只做拼接，英文不会加 `and`，也不转义或排序。

语言值一律用 `isLocale()` 判断、`resolveLocale()` 回退（不支持的值得到 `zh-CN`），不要写 `locale === 'en' ? 'en' : 'zh-CN'` 或按 `en` 前缀猜测。命令与消息使用同一个项目语言：先取当前 generation 投影的项目语言，再取根配置的 `locale`。Console 接口的 `?locale=` 只接受一个 `zh-CN` 或 `en`；缺省时使用默认语言（页面列表与插件市场缺省时显示未翻译的名称），其它值返回 400（`invalid_locale`）。

配置 Schema 可声明显示翻译：

```ts
Schema.string().option(['text', 'image'])
  .description('显示方式')
  .i18n({ en: {
    description: 'Display format',
    enumLabels: { text: 'Text', image: 'Image' },
  } });
```

生成的 JSON Schema 使用 `x-i18n`；`enumLabels` 按实际枚举值的字符串形式索引。标签不参与校验和保存。外部严格 JSON Schema 校验器需声明支持这一显示注解，不能关闭全部严格校验来绕过它。

`x-i18n` 按 Console 界面语言（`zh-CN` / `en`）分别提供字段的 `title`（表单上的字段名）、`description`（说明）和 `enumLabels`。字段名不写时 Console 直接显示 schema key（如 `teachCooldownMs`），所以面向管理员的插件应同时给出两种语言的标题：

```ts
teachCooldownMs: Schema.number().default(10_000)
  .description('同一成员两次教学之间的最短间隔')
  .i18n({
    'zh-CN': { title: '教学冷却时间' },
    en: { title: 'Teach cooldown', description: 'Minimum interval between two teach commands from the same member.' },
  }),
```

手写 `schema.json` 时直接在属性上写同样的 `x-i18n` 对象。Console 按以下顺序选择要显示的文字，每一项独立回退：当前界面语言的译文 → Schema 自身的 `title` / `description` → `en` 译文 → 字段 key（仅标题）。也就是说，没有 `x-i18n` 的旧插件显示不变；`description` 写中文、只补 `en` 的写法在中文界面仍显示中文。字段 key 保留在标题旁的次要位置，便于对照配置文件。翻译只影响显示，不改变 key、默认值、校验和保存的值。

插件显示名同样可以翻译。在 `definePlugin({ metadata })` 或 `package.json#zhin.metadata` 中声明 `displayNameI18n`（两处只能写一处，与 `displayName` 相同）：

```ts
metadata: {
  displayName: 'Repeater',
  displayNameI18n: { 'zh-CN': '复读机', en: 'Repeater' },
},
```

Console 的插件列表、功能矩阵和功能页按界面语言选择显示名，回退顺序为当前语言 → `en` → `displayName` → 实例 key。只接受 `zh-CN` 与 `en` 两个键，值必须是非空字符串。

要发布到 npm 的插件请写在 `package.json#zhin.metadata`：插件市场只能读到发布的 `package.json`，读不到 `definePlugin()` 代码。市场还会读同一位置的 `descriptionI18n`（本地化描述）和 `category`（分类），见[插件交付 · 插件市场元数据](../authoring/plugin-delivery.md#marketplace-metadata)。

平台协议必须立即返回、尚未进入普通消息分发的默认回复，可在已经验签的 `Endpoint` 中调用 `await this.resolveLocale(senderId)`。它复用同一份个人偏好与项目语言，以当前 Endpoint 身份查询；候选或已退役 Endpoint 返回 `undefined`，不会读取用户状态。协议适配器保留本次查询结果，不能从请求参数或平台资料猜测语言。普通消息继续使用 `Message.locale`，无需再次查询。

插件业务验证可为检查提供 `titleI18n`、`effectsI18n`，为结果提供 `summaryI18n`、`evidenceI18n`，键为 `zh-CN` / `en`。副作用和证据译文须与原数组逐项对应且非空，不能用空译文隐藏条目。Console 只选择展示语言；审批仍绑定原检查 ID、运行代和包含完整翻译定义的修订号。
