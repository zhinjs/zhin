# 推广发布助手：架构

这个浏览器扩展用浏览器里已经登录的账号，把一篇稿件按各平台的要求改好，然后填进各平台的编辑器。它从不点「发布」按钮。

## 分层

```
界面层    popup.html/js      悬浮菜单：导入、勾选、批量填入、逐个「发布」
          editor.html/js     发布编辑器：各平台共用，表单按 schema 生成
          core/view.js       两个界面共用的显示逻辑
状态层    core/store.js      稿件、各平台覆盖值、勾选、登录、进度（chrome.storage.local，两个界面互相同步）
领域层    core/adapter.js    defineAdapter（结构校验）、adaptPost（取值 → 校验 → 规则 → 渲染）
          core/schema.js     字段定义与校验（编辑页字段报 error，发布弹窗字段报 warn）
          core/rules.js      内容合规规则注册表（站外链接、图片、公众号代码块……）
          core/login.js      登录检查策略注册表（json / redirect / html / tab），浏览器能力通过依赖注入
          core/post.js       稿件解析：front matter、README、GitHub 地址解析
          core/markdown.js   Markdown 子集渲染（全部转义）与改写工具
执行层    background.js      后台：登录检查、打开/复用编辑器标签页、注入填写、进度上报
          core/fill-page.js  注入到平台页面执行：等待编辑器、按写入方式填值、读回校验；不点击任何按钮
平台层    adapters/*.js      每个平台一个文件，只写声明，不写流程
```

依赖只能自上而下：界面层 → 状态层、领域层；执行层 → 领域层；平台层 → 领域层（`defineAdapter`、`field`）。领域层不碰 `chrome.*`，所以能直接在 Vitest 里测。

## 一个平台适配器由什么组成

| 部分 | 回答的问题 | 扩展点 |
|---|---|---|
| `login` | 登录了吗？打开编辑器还需要什么上下文（用户 id、会话 token、标签页）？ | `core/login.js` 的策略注册表 |
| `editor` / `reuseTab` / `frame` | 去哪写？要不要复用已登录的标签页？编辑器在不在 iframe 里？ | 字符串，或 `(ctx) => url` |
| `schema` | 这个平台要填哪些字段、有什么限制？在编辑页填，还是在发布弹窗里填？ | `core/schema.js` 的 `field.*`，平台自有字段用 `field.text(key, label)` |
| `rules` / `transform` | 内容要怎么改才合规？ | 通用的写进 `core/rules.js`，平台独有的写在适配器的 `transform` 钩子里 |
| `format` | 正文以 Markdown 还是 HTML 进编辑器？ | `markdown` / `html` |
| `fill` | 每个字段写进哪个框、用什么方式写？ | 写入方式：`value`、`insert-text`、`codemirror`、`paste-html`、`weixin-api` |
| `notes` / `verified` | 发布时还要人工做什么？是否已在真实账号上验证过？ | 文本 |

`defineAdapter` 会在扩展加载时检查以下几种错误：

- 写了不存在的规则名或登录策略；
- `fill` 引用了 `schema` 里没有的字段；
- 写入方式拼错。

这些错误都会在加载时直接报出来，不会等到填写时才静默失效。

## 数据流

1. 导入：`store.importFromUrl/Text` 调 `post.parsePost`，得到通用稿件。
2. 适配：`adaptPost(adapter, post, override)` 依次执行四步：
   - 取值：平台覆盖值优先，没有就用通用稿件；平台自有字段不继承通用稿件。
   - 校验：`schema.validate`。
   - 改写：先跑 `rules.applyRules`，再跑 `transform`。
   - 渲染：`markdownToHtml`。

   这一步得到字段值、正文、HTML、合规问题列表，以及读回校验用的首尾片段。
3. 填写：界面把 `fillContent`（只含编辑页要由扩展填的字段）发给后台，后台按以下步骤处理：
   - 打开或复用标签页，等它加载完；
   - 注入 `fillInPage`，逐个字段写入并读回校验；
   - 结果写进 `fills`，两个界面都会实时更新。

   在后台标签页里没填上的，后台会把标签页切到前台再试一次。

## 新增一个平台

1. 在已登录的浏览器里找三样东西：
   - 一个能可靠判断登录的接口：优先选 JSON 接口；只有服务端跳转才能用 `redirect` 策略，页面脚本做的跳转后台看不到。
   - 编辑器地址。
   - 每个输入框的选择器和最合适的写入方式。
2. 新建 `adapters/<id>.js`，用 `defineAdapter` 写声明。字段上限以编辑器里看到的 maxlength 或计数器为准，在注释里写明来源。
3. 加到 `adapters/index.js`，并在 `tests/adapters.test.ts` 里补用例。
4. 在真实账号上填一次，确认无误后再把 `verified` 设为 `true`。

## 安全边界

- 不点任何按钮，也不提交表单。`fill-page.js` 对发布按钮只用文字比对确认它在位。
- 登录检查只得出「登没登录」，不读取也不保存 Cookie 或密码。
- 有两类上下文会被带回来，只存在 `chrome.storage.session` 里，并且只用来拼该平台自己的编辑器地址：
  - 开源中国的用户 id；
  - 公众号的会话 token（来自它自己的跳转地址）。
- 博客登录检查只在页面里取 `!!sessionStorage.getItem(key)` 这个布尔值。
- 所有生成的 HTML 都来自 `markdownToHtml`，文本和属性全部转义。
