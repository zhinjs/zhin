---
sidebar: false
---

# ADR 0071：零外部依赖同构多语言体系（参考 `next-intl` 范式）

状态：已实施（2026-12-22）

关联：[ADR 0019](./index.md)（IM 核心 ≤10MB 安装分层）、[ADR 0062](./0062-one-path-per-task.md)（每件事只留一条路）、[ADR 0063](./0063-console-plugin-ui-unification.md)（Console 与插件页面 UI 统一）。

## 1. 背景与痛点

当前 Zhin 的多语言实现存在三处结构性脆弱点，无法支撑 3 种及以上语言或社区翻译协作：

1. **语言类型硬编码为封闭二元组**：`@zhin.js/kernel` 的 `Locale` 与 `@zhin.js/console` 的 `ConsoleLocale` 均写死为 `'zh-CN' | 'en'`；`createMessages()` 强校验每条文案必须且只能包含 `zh-CN` 与 `en`，新增繁体中文（`zh-TW`）、日语（`ja`）、韩语（`ko`）等语言会直接触发类型与运行时报错。
2. **前后端两套不兼容的字典与占位符格式**：
   - 服务端（`zhin.js/i18n`）使用 `{ key: { 'zh-CN': '...', en: '...' } }` + 命名占位符 `{name}`；
   - 浏览器端（`@zhin.js/client` 的 `useLocale(dictionary)`）使用 `{ '中文原文': 'English' }` 单向映射 + 位置占位符 `{0}`，无法表达第三种语言，且许多插件 `.tsx` 页面退化为满屏 `isZh ? ... : ...` 三目表达式。
3. **不支持按语言拆文件与按需加载**：把所有语言塞进同一个 TS 字典对象后，语言数增加到 4–5 种时维护困难、社区难以只提交单一语言翻译 PR，且前端会把未使用的全部语言打进同一个 bundle。

## 2. 决策：零外部依赖同构 `next-intl` 范式（不单拆新包）

借鉴 Next.js 生态成熟的 `next-intl` 心智模型，但在 Zhin 内部以**零外部依赖、前后端同构**方式实现，且**不额外拆分新的独立 npm 包**（复用于 `@zhin.js/kernel`、`@zhin.js/console` 与 `@zhin.js/client`，延续包收口原则）。

### 2.1 开放 BCP-47 语言标识与确定性回退链

```ts
export type BuiltInLocale = 'zh-CN' | 'zh-TW' | 'en' | 'ja' | 'ko';
export type Locale = BuiltInLocale | (string & {});
```

- **规范化（`canonicalizeLocale`）**：基于原生 `Intl.getCanonicalLocales` 规范化大小写与子标签（如 `zh_cn` → `zh-CN`，`EN-us` → `en-US`）。
- **确定性回退链（`resolveLocaleChain(locale, fallbackLocale)`）**：
  - 精确匹配优先；
  - 繁体中文变体自动级联：`zh-HK` / `zh-MO` / `zh-Hant` → `['zh-HK', 'zh-TW', 'zh-CN', 'en']`；
  - 区域变体回退到主语言：`en-GB` → `['en-GB', 'en']`，`ja-JP` → `['ja-JP', 'ja', 'en']`；
  - 最终兜底到 `fallbackLocale`（默认 `'zh-CN'`，若仍缺失则回退 `'en'` 再回退 key 本身，绝不在运行时崩溃）。

### 2.2 按语言拆分的嵌套 JSON 资源格式

插件与 Console 页面统一采用按语言拆分的 `locales/<locale>.json`（支持嵌套命名空间），社区贡献新语言只需新增一个 JSON 文件：

```text
plugins/services/acp/
└── locales/
    ├── zh-CN.json
    ├── en.json
    └── ja.json          # 社区新增语言无需改动任何 .ts/.tsx 代码
```

```json
{
  "workbench": {
    "title": "ACP 编程协作者",
    "activeSessions": "{count, plural, =0 {暂无活跃会话} other {{count} 个活跃会话}}",
    "status": "{state, select, running {运行中} idle {空闲} other {未知}}"
  }
}
```

### 2.3 零依赖轻量格式化引擎（同构纯 JS）

在 `@zhin.js/kernel` 提供无 Node 专属 API 依赖的纯 JS 格式化核心（约 150–250 行），Node 与浏览器完全共用：

- **命名占位符**：`{name}` 单次扫描替换（用户输入绝不会被二次解析为模板）。
- **轻量 ICU 子集**：
  - `plural`：`{count, plural, =0 {...} one {...} other {...}}`，底层直接调用原生 `Intl.PluralRules(locale)`，自动适配英语（one/other）、中文/日语（other）、俄语/阿拉伯语等多复数规则；
  - `select`：`{role, select, owner {...} admin {...} other {...}}`；
  - `#` 占位符在 `plural` 分支内自动替换为经 `Intl.NumberFormat(locale)` 格式化的数值。
- **原生 `Intl` 格式化助手（`createFormatter(locale)`）**：统一封装 `number`、`dateTime`、`relativeTime`、`list`（保留既有 `formatDateTime` 的 ISO-8601 CLI 行为不变）。

### 2.4 前后端一致的 `next-intl` 风格 API

- **服务端（`zhin.js/i18n`）**：
  ```ts
  import { createTranslator } from 'zhin.js/i18n';
  import zhCN from './locales/zh-CN.json' with { type: 'json' };
  import en from './locales/en.json' with { type: 'json' };

  const getT = createTranslator({ 'zh-CN': zhCN, en });
  const t = getT(locale, 'workbench');
  t('activeSessions', { count: 2 });
  ```
- **浏览器端（`@zhin.js/client`）**：
  ```tsx
  import { useTranslations, useFormatter } from '@zhin.js/client';

  const t = useTranslations('workbench', acpLocaleLoaders);
  const format = useFormatter();
  // t('title') / t('activeSessions', { count })
  ```
  - 传入动态 loader map（`{ 'zh-CN': () => import('./locales/zh-CN.json'), en: () => import('./locales/en.json') }`）时，仅按当前激活语言按需加载对应 JSON，避免把所有语言包打进首屏 chunk；
  - 同时支持 `<IntlProvider locale messages>` 在 Console 壳层集中注入全局消息。

### 2.5 类型安全与全仓一次性切净（不保留旧兼容层）

- **编译期类型推导**：提供 `NestedKeyOf<T>` 工具类型，点分路径（如 `'workbench.activeSessions'`）具备完整自动补全与拼写检查。
- **零旧兼容包袱（对齐 ADR 0062）**：目前无外部社区插件依赖旧接口，直接一次性扫全仓替换干净、不留双轨兼容层：
  - 移除旧的 `createMessages`（`zhin.js/i18n`）与旧的 `useLocale(dictionary)`（`@zhin.js/client`），全仓 143 处服务端目录与 50 处前端页面统一迁移到 `createTranslator` / `useTranslations` + `locales/<lang>.json`；
  - `ConsoleLocale`（`@zhin.js/console`）同步放开为 `BuiltInLocale | (string & {})`，保持与 `@zhin.js/kernel` `Locale` 的类型等价门禁通过。

### 2.6 内置 `locales/` Core Feature 与就近查找（Phase 2）

将多语言资源目录 `locales/<locale>.json` 提升为与 `command` 同级的**内置 Core Feature（`localeFeature`，id: `zhin.locale`）**：

- **零配置内置挂载**：`localeFeature` 直接定义在 `@zhin.js/kernel`（不新增 npm 包），由 `@zhin.js/runtime`（`GenerationAssembler` 与 `TopologyGenerationPreparer`）在每一代启动与拓扑变更时自动挂载到插件树中的每个节点，插件无需在 `package.json#zhin.features` 显式声明即可使用。
- **约定目录 + 编程式注册 + 热更新**：
  - 自动发现 `<packageRoot>/locales/<locale>.json`（兼容未提升目录的包回退扫描 `src/locales` / `lib/locales`），JSON 文件改动后经 HMR 槽位热重载即时生效；
  - `PluginSetupContext` 提供 `context.addLocale(locale, messages)`（以及 `defineLocale(locale, messages)`），支持插件在 `setup()` 中按需动态注册语言包。
- **严格就近原则（`current → parent → … → root`）**：
  - `LocaleIndex` 持有每代不可变的插件词典投影，按插件树父链由近及远查找：`当前插件 locales/ → 父插件 locales/ → … → 根插件 locales/`；
  - 在同一插件层级内遵循 `resolveLocaleChain(locale, projectLocale)`（精确匹配 → 区域/繁体级联 → 项目默认语言 → `en`），同级未命中再向父插件回退，兄弟插件彼此完全隔离。
- **能力上下文自动注入**：
  - `CapabilityContext`（`CommandContext` / `HandlerContext` / `ToolExecutionContext` / `ComponentContext` / `MiddlewareContext` 的公共基类）自动注入 `context.t(key, values)` 与 `context.useTranslator(namespace?, locale?)`，直接绑定到当前操作语言与所属插件的就近查找链，业务代码无需手写 JSON import 与 `createTranslator` 样板。

## 3. 备选方案

| 备选方案 | 不采纳原因 |
| --- | --- |
| **直接引入 `use-intl` 作为核心依赖** | 增加核心包第三方依赖面与体积风险（需守住 ADR 0019 `<10MB`）；Zhin 实际只需命名插值 + `plural`/`select` + 原生 `Intl.*`，零依赖自研约 200 行即可覆盖 99% 场景。 |
| **单独新建 `@zhin.js/i18n` npm 包** | 违背近期包收口方向，增加依赖树与发版维护成本；纯同构代码放在现有 `@zhin.js/kernel` / `@zhin.js/client` 出口即可。 |
| **仅在现有 `createMessages` 上加字段** | 多语言集中在一个 TS 对象里不利于按语言拆包与社区翻译 PR，且无法解决前端 `useLocale` 与服务端格式割裂的问题。 |

## 4. 分阶段实施计划

| 阶段 | 交付内容 | 验证方式 |
| --- | --- | --- |
| **P1：同构内核** | 在 `@zhin.js/kernel` 实现 `canonicalizeLocale`、`resolveLocaleChain`、轻量 ICU 格式化器（`{var}` / `plural` / `select`）、`createTranslator`、`createFormatter`，放开 `Locale` 并移除旧 `createMessages` | 完整单测覆盖 `zh-HK → zh-TW → zh-CN → en`、`ja`、`en` 复数规则、缺 key 回退、防二次模板注入 |
| **P2：Console 与前端 Hook** | `@zhin.js/console` 同步放开 `ConsoleLocale`；`@zhin.js/client` 新增 `IntlProvider`、`useTranslations`、`useFormatter`（支持按语言动态加载），移除旧 `useLocale(dictionary)` | 前端单测 + 多语切换验证 |
| **P3：全仓一次性迁移与收口** | 扫描并一次性迁移全仓全部核心包与官方插件（`createMessages` / `useLocale` / `isZh ? ... : ...`）至 `locales/<lang>.json` + `createTranslator` / `useTranslations`，确保打包与 `check:all` 全绿 | `pnpm check:all` 全绿 + 零旧接口残留 |
| **P4：内置 `localeFeature` 与就近查找** | 在 `@zhin.js/kernel` 实现内置 `localeFeature` 与 `LocaleIndex`，`@zhin.js/runtime` 自动全树挂载并支持 HMR，`CapabilityContext` 自动注入 `context.t` / `context.useTranslator` | 内核单测 + 运行时自动发现/HMR 集成测试 + 命令分发就近查找测试 |
