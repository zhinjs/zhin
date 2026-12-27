import { defineConfig, type DefaultTheme } from 'vitepress';
import { withMermaid } from 'vitepress-plugin-mermaid'
import { readFileSync } from 'node:fs'

const zhinVersion = JSON.parse(
  readFileSync(new URL('../../packages/im/zhin/package.json', import.meta.url), 'utf8'),
).version as string

const ZHIN_CHANGELOG_URL = 'https://github.com/zhinjs/zhin/blob/main/packages/im/zhin/CHANGELOG.md'

/** 可折叠侧栏分组（默认折叠；含当前页的分组由 VitePress 自动展开） */
function sidebarGroup(
  text: string,
  items: DefaultTheme.SidebarItem[],
  collapsed = true,
): DefaultTheme.SidebarItem {
  return { text, items, collapsed }
}

// ─── Chinese (root) 3-Track sidebars ───

const GUIDE_PREFIXES = [
  '/getting-started/',
  '/customer/',
  '/console/',
  '/adapters/',
  '/ai/',
  '/advanced/',
  '/operations/',
  '/migrations/',
  '/solutions/',
  '/showcase/',
  '/paths/',
  '/troubleshooting/',
  '/wiki/',
]

const AUTHORING_PREFIXES = [
  '/authoring/',
  '/examples/',
  '/configuration/',
  '/cli/',
  '/reference/',
  '/getting-started/first-plugin',
]

const ARCHITECTURE_PREFIXES = [
  '/concepts/',
  '/target-architecture',
  '/contributing/',
  '/adr/',
]

const zhGuideSidebar: DefaultTheme.SidebarItem[] = [
  sidebarGroup('起步', [
    { text: 'Zhin.js 是什么', link: '/getting-started/introduction' },
    { text: '快速开始（10 分钟）', link: '/getting-started/' },
    { text: '核心概念速览', link: '/getting-started/concepts' },
    { text: '和同类框架怎么选', link: '/getting-started/comparison' },
    { text: '运营与群管指南（无代码）', link: '/customer/' },
  ], false),
  sidebarGroup('沙盒与控制台', [
    { text: 'Console 管理后台', link: '/console/' },
    { text: 'Console 初始化与引导', link: '/console/onboarding' },
    { text: 'Console 访问控制', link: '/console/access-control' },
    { text: '功能矩阵与三级配置', link: '/console/features' },
    { text: 'Console 运维与终端', link: '/console/operations' },
  ], false),
  sidebarGroup('接入聊天平台', [
    { text: '概览与选择', link: '/adapters/' },
    sidebarGroup('Stable', [{ text: 'Sandbox', link: '/adapters/sandbox' }]),
    sidebarGroup('Advanced', [
      { text: 'ICQQ (QQ)', link: '/adapters/icqq' },
      { text: 'QQ 官方', link: '/adapters/qq' },
      { text: 'OneBot v11', link: '/adapters/onebot11' },
      { text: 'KOOK', link: '/adapters/kook' },
      { text: 'Discord', link: '/adapters/discord' },
      { text: 'Telegram', link: '/adapters/telegram' },
      { text: 'Slack', link: '/adapters/slack' },
      { text: '钉钉', link: '/adapters/dingtalk' },
      { text: '飞书', link: '/adapters/lark' },
      { text: '微信公众号', link: '/adapters/wechat-mp' },
    ]),
    sidebarGroup('Experimental', [
      { text: 'NapCat', link: '/adapters/napcat' },
      { text: 'OneBot v12', link: '/adapters/onebot12' },
      { text: 'Milky', link: '/adapters/milky' },
      { text: 'Satori', link: '/adapters/satori' },
      { text: '微信 iLink', link: '/adapters/weixin-ilink' },
      { text: '微信 iPad', link: '/adapters/ipad-wechat' },
      { text: '企业微信', link: '/adapters/wecom' },
      { text: 'LINE', link: '/adapters/line' },
      { text: 'Email', link: '/adapters/email' },
      { text: 'GitHub', link: '/adapters/github' },
      { text: 'Bilibili 评论', link: '/adapters/bilibili' },
      { text: 'Bilibili 直播弹幕', link: '/adapters/bilibili-live' },
      { text: '掘金评论', link: '/adapters/juejin' },
      { text: '抖音直播弹幕', link: '/adapters/douyin-live' },
    ]),
  ]),
  sidebarGroup('场景与功能', [
    sidebarGroup('学习路径', [
      { text: '路径总览', link: '/paths/' },
      { text: 'IM Bot', link: '/paths/im-bot' },
      { text: 'AI Agent', link: '/paths/ai-agent' },
      { text: 'Console 管理', link: '/paths/console' },
    ]),
    sidebarGroup('解决方案', [
      { text: '按交付结果选择', link: '/solutions/' },
      { text: '不启用 AI 创建提醒', link: '/solutions/reminders' },
      { text: '推送订阅更新', link: '/solutions/rss-subscriptions' },
      { text: '在聊天里记账', link: '/solutions/ledger' },
      { text: '只在选定的群欢迎', link: '/solutions/group-welcome' },
      { text: '多 Endpoint 运营', link: '/solutions/multi-endpoint-operations' },
      { text: '受治理的业务 Agent', link: '/solutions/governed-agent' },
    ]),
    sidebarGroup('真实案例', [
      { text: '案例总览', link: '/showcase/' },
      { text: '个人生活助手', link: '/showcase/personal-assistant' },
      { text: '多平台社区 Bot', link: '/showcase/community-bot' },
    ]),
  ]),
  sidebarGroup('按需开启 AI', [
    { text: 'AI 总览与启用', link: '/ai/' },
    { text: '模型服务与订阅账号', link: '/ai/providers' },
    { text: 'Agent 深入', link: '/ai/agent' },
    { text: '默认行为规范', link: '/ai/default-behavior' },
    { text: '语音', link: '/ai/speech' },
    sidebarGroup('进阶 AI 能力', [
      { text: '多 Agent 协作与场所', link: '/ai/multi-agent-harness' },
      { text: '让 Bot 改自己', link: '/ai/self-change' },
      { text: '个人 Session 与模型策略', link: '/ai/model-policy' },
      { text: 'Provider 接口升级', link: '/ai/provider-upgrade' },
      { text: '结构化消息回复', link: '/ai/structured-replies' },
      { text: '结构化决策', link: '/ai/structured-decisions' },
      { text: '执行状态反馈', link: '/advanced/activity-feedback' },
      { text: '智能家居（HA）', link: '/advanced/assistant-home-setup' },
    ]),
  ]),
  sidebarGroup('部署与运维', [
    { text: '没有服务器怎么办', link: '/operations/without-server' },
    { text: '部署与恢复', link: '/operations/production' },
    { text: '已知限制', link: '/operations/limitations' },
    { text: '常见问题与反直觉行为', link: '/operations/gotchas' },
    { text: '故障排查中心', link: '/troubleshooting/' },
    { text: '消息没有回复', link: '/troubleshooting/messages' },
    sidebarGroup('存储、内存与运维工具', [
      { text: '存储与用量查询', link: '/operations/structured-storage' },
      { text: '内存占用与测量', link: '/operations/memory' },
      { text: '部署演示站点', link: '/operations/demo-deployment' },
      { text: '文档内容数据闭环', link: '/operations/docs-insights' },
    ]),
    sidebarGroup('版本升级与迁移', [
      { text: '迁移指南总览', link: '/migrations/' },
      { text: '从 Koishi 迁移', link: '/migrations/from-koishi' },
      { text: '版本兼容与迁移', link: '/operations/upgrades' },
      { text: '升级到 Console 访问控制', link: '/migrations/console-access-control' },
      { text: '升级到管理网关', link: '/migrations/management-gateway' },
      { text: '升级到聊天角色', link: '/migrations/chat-roles' },
      { text: '升级：功能覆盖迁入数据库', link: '/migrations/feature-overrides' },
      { text: '升级：Console 账号移入 .zhin/gateway.db', link: '/migrations/gateway-storage' },
      { text: '升级：MCP 工具按聊天角色授权', link: '/migrations/mcp-tool-permit' },
      { text: '升级：插话判断合并', link: '/migrations/ambient-judge' },
      { text: '升级：已并入或停更的包', link: '/migrations/retired-packages' },
    ]),
    sidebarGroup('常见问题索引', [
      { text: '从问题开始', link: '/wiki/' },
      { text: '怎样确认 Bot 跑通？', link: '/wiki/notes/first-run' },
      { text: '能力该写在哪里？', link: '/wiki/notes/plugin-entry' },
      { text: '消息从哪里来、往哪里去？', link: '/wiki/notes/message-path' },
      { text: '工具为什么不可用？', link: '/wiki/notes/tool-access' },
      { text: '启动后怎样确认可用？', link: '/wiki/notes/production-ready' },
    ]),
  ]),
]

const zhAuthoringSidebar: DefaultTheme.SidebarItem[] = [
  sidebarGroup('开发起步', [
    { text: '示例项目', link: '/examples/' },
    { text: '第一个插件', link: '/getting-started/first-plugin' },
    { text: 'definePlugin 全景', link: '/authoring/define-plugin' },
    { text: '约定目录', link: '/authoring/conventions' },
  ], false),
  sidebarGroup('核心能力开发', [
    { text: '命令', link: '/authoring/commands' },
    { text: '中间件与组件', link: '/authoring/middleware-components' },
    { text: '定制内置展示', link: '/authoring/behavior-customization' },
    { text: '模块级状态', link: '/authoring/module-state' },
    { text: 'Console 页面', link: '/authoring/console-pages' },
  ], false),
  sidebarGroup('编写 AI 能力', [
    { text: 'Agent 工具', link: '/authoring/agent-tools' },
    { text: 'Host Token 总览', link: '/authoring/host-tokens' },
  ]),
  sidebarGroup('适配器开发', [
    { text: '适配器开发', link: '/authoring/adapters' },
    { text: '端点生命周期', link: '/authoring/endpoint-lifecycle' },
  ]),
  sidebarGroup('联调、测试与发布', [
    { text: '本地联调指南', link: '/authoring/local-dev' },
    { text: '插件测试', link: '/authoring/testing' },
    { text: '消息场景试验台', link: '/authoring/message-scenarios' },
    { text: '插件完整交付（测试与发布）', link: '/authoring/plugin-delivery' },
  ]),
  sidebarGroup('配置、CLI 与 API 参考', [
    { text: '配置参考', link: '/configuration/' },
    { text: '配置字段（自动生成）', link: '/configuration/generated' },
    { text: '语言与本地化', link: '/configuration/localization' },
    { text: 'CLI 命令', link: '/cli/' },
    { text: 'zhin runtime start', link: '/cli/runtime' },
    { text: 'API Reference', link: '/reference/api' },
    { text: '消息模板占位符', link: '/reference/message-templates' },
  ]),
]

const zhArchitectureSidebar: DefaultTheme.SidebarItem[] = [
  sidebarGroup('核心原理与分层架构', [
    { text: '从零理解 zhin', link: '/concepts/what-zhin-is' },
    { text: '分层架构', link: '/concepts/architecture' },
    { text: '插件模型', link: '/concepts/plugin-model' },
    { text: '配置即数据', link: '/concepts/config-as-data' },
    { text: '消息流', link: '/concepts/message-flow' },
    { text: '聊天角色', link: '/concepts/chat-roles' },
    { text: 'Generation 生命周期', link: '/concepts/generation-lifecycle' },
    { text: '能力接缝', link: '/concepts/capability-seams' },
    { text: '目标架构（SSOT）', link: '/target-architecture' },
  ], false),
  sidebarGroup('架构决策记录（ADR）', [
    { text: 'ADR 索引', link: '/adr/' },
  ]),
  sidebarGroup('参与贡献', [
    { text: '仓库结构', link: '/contributing/repo-structure' },
    { text: '开发流程与门禁', link: '/contributing/development' },
    { text: '用户体验优化路线', link: '/contributing/user-experience-roadmap' },
    { text: 'npm 发布与可信发布', link: '/contributing/publishing' },
    { text: '平台稳定认证', link: '/contributing/platform-acceptance' },
    { text: '平台验收执行器', link: '/contributing/platform-acceptance-runner' },
    { text: '代码约定', link: '/contributing/conventions' },
    { text: '文档写作规范', link: '/contributing/writing-docs' },
    { text: 'Public API 面', link: '/contributing/public-api-surface' },
    { text: 'Legacy 概念迁移', link: '/contributing/legacy-concepts' },
  ]),
]

// ─── English (/en/) 3-Track sidebars ───

const EN_GUIDE_PREFIXES = [
  '/en/getting-started/',
  '/en/customer/',
  '/en/console/',
  '/en/adapters/',
  '/en/ai/',
  '/en/advanced/',
  '/en/operations/',
  '/en/migrations/',
  '/en/solutions/',
  '/en/showcase/',
  '/en/paths/',
  '/en/troubleshooting/',
  '/en/wiki/',
]

const EN_AUTHORING_PREFIXES = [
  '/en/authoring/',
  '/en/examples/',
  '/en/configuration/',
  '/en/cli/',
  '/en/reference/',
  '/en/getting-started/first-plugin',
]

const EN_ARCHITECTURE_PREFIXES = [
  '/en/concepts/',
  '/en/contributing/',
]

const enGuideSidebar: DefaultTheme.SidebarItem[] = [
  sidebarGroup('Getting Started', [
    { text: 'What is Zhin.js', link: '/en/getting-started/introduction' },
    { text: 'Quick Start (10 min)', link: '/en/getting-started/' },
    { text: 'Core Concepts at a Glance', link: '/en/getting-started/concepts' },
    { text: 'How Zhin.js Compares', link: '/en/getting-started/comparison' },
    { text: 'Operator & Group Admin Guide (No Code)', link: '/en/customer/' },
  ], false),
  sidebarGroup('Sandbox & Console', [
    { text: 'Console', link: '/en/console/' },
    { text: 'Console Setup and Onboarding', link: '/en/console/onboarding' },
    { text: 'Console Access Control', link: '/en/console/access-control' },
    { text: 'Feature Matrix and Layered Config', link: '/en/console/features' },
    { text: 'Console Operations and Terminal', link: '/en/console/operations' },
  ], false),
  sidebarGroup('Platform Adapters', [
    { text: 'Overview & Choosing', link: '/en/adapters/' },
    sidebarGroup('Stable', [{ text: 'Sandbox', link: '/en/adapters/sandbox' }]),
    sidebarGroup('Advanced', [
      { text: 'ICQQ (QQ)', link: '/en/adapters/icqq' },
      { text: 'QQ Official', link: '/en/adapters/qq' },
      { text: 'OneBot v11', link: '/en/adapters/onebot11' },
      { text: 'KOOK', link: '/en/adapters/kook' },
      { text: 'Discord', link: '/en/adapters/discord' },
      { text: 'Telegram', link: '/en/adapters/telegram' },
      { text: 'Slack', link: '/en/adapters/slack' },
      { text: 'DingTalk', link: '/en/adapters/dingtalk' },
      { text: 'Lark (Feishu)', link: '/en/adapters/lark' },
      { text: 'WeChat MP', link: '/en/adapters/wechat-mp' },
    ]),
    sidebarGroup('Experimental', [
      { text: 'NapCat', link: '/en/adapters/napcat' },
      { text: 'OneBot v12', link: '/en/adapters/onebot12' },
      { text: 'Milky', link: '/en/adapters/milky' },
      { text: 'Satori', link: '/en/adapters/satori' },
      { text: 'WeChat iLink', link: '/en/adapters/weixin-ilink' },
      { text: 'iPad WeChat', link: '/en/adapters/ipad-wechat' },
      { text: 'WeCom', link: '/en/adapters/wecom' },
      { text: 'LINE', link: '/en/adapters/line' },
      { text: 'Email', link: '/en/adapters/email' },
      { text: 'GitHub', link: '/en/adapters/github' },
      { text: 'Bilibili Comments', link: '/en/adapters/bilibili' },
      { text: 'Bilibili Live Danmaku', link: '/en/adapters/bilibili-live' },
      { text: 'Juejin Comments', link: '/en/adapters/juejin' },
      { text: 'Douyin Live Danmaku', link: '/en/adapters/douyin-live' },
    ]),
  ]),
  sidebarGroup('Scenarios & Solutions', [
    sidebarGroup('Learning Paths', [
      { text: 'Path Overview', link: '/en/paths/' },
      { text: 'IM Bot', link: '/en/paths/im-bot' },
      { text: 'AI Agent', link: '/en/paths/ai-agent' },
      { text: 'Console Admin', link: '/en/paths/console' },
    ]),
    sidebarGroup('Solutions', [
      { text: 'Choose by Outcome', link: '/en/solutions/' },
      { text: 'Create Reminders Without AI', link: '/en/solutions/reminders' },
      { text: 'Send Feed Updates', link: '/en/solutions/rss-subscriptions' },
      { text: 'Track Expenses in Chat', link: '/en/solutions/ledger' },
      { text: 'Welcome Only Selected Groups', link: '/en/solutions/group-welcome' },
      { text: 'Multi-Endpoint Operations', link: '/en/solutions/multi-endpoint-operations' },
      { text: 'Governed Business Agent', link: '/en/solutions/governed-agent' },
    ]),
    sidebarGroup('Showcase', [
      { text: 'Showcase Overview', link: '/en/showcase/' },
      { text: 'Personal Assistant', link: '/en/showcase/personal-assistant' },
      { text: 'Multi-platform Bot', link: '/en/showcase/community-bot' },
    ]),
  ]),
  sidebarGroup('AI (Optional)', [
    { text: 'Overview & Enabling AI', link: '/en/ai/' },
    { text: 'Model Services & Subscription Accounts', link: '/en/ai/providers' },
    { text: 'Agent Deep Dive', link: '/en/ai/agent' },
    { text: 'Default Behavior', link: '/en/ai/default-behavior' },
    { text: 'Speech', link: '/en/ai/speech' },
    sidebarGroup('Advanced AI', [
      { text: 'Multi-Agent Collaboration & Venues', link: '/en/ai/multi-agent-harness' },
      { text: 'Letting the Bot Change Itself', link: '/en/ai/self-change' },
      { text: 'Personal Sessions & Model Policy', link: '/en/ai/model-policy' },
      { text: 'Provider Interface Upgrade', link: '/en/ai/provider-upgrade' },
      { text: 'Structured Replies', link: '/en/ai/structured-replies' },
      { text: 'Structured Decisions', link: '/en/ai/structured-decisions' },
      { text: 'Activity Feedback', link: '/en/advanced/activity-feedback' },
      { text: 'Smart Home (HA)', link: '/en/advanced/assistant-home-setup' },
    ]),
  ]),
  sidebarGroup('Operations & Troubleshooting', [
    { text: 'No Server?', link: '/en/operations/without-server' },
    { text: 'Deployment and Recovery', link: '/en/operations/production' },
    { text: 'Known Limitations', link: '/en/operations/limitations' },
    { text: 'Gotchas and Counter-intuitive Behavior', link: '/en/operations/gotchas' },
    { text: 'Troubleshooting Center', link: '/en/troubleshooting/' },
    { text: 'Find Where a Message Stopped', link: '/en/troubleshooting/messages' },
    sidebarGroup('Storage, Memory & Telemetry', [
      { text: 'Storage and Usage Queries', link: '/en/operations/structured-storage' },
      { text: 'Memory Usage and Measurement', link: '/en/operations/memory' },
      { text: 'Deploying a Demo Site', link: '/en/operations/demo-deployment' },
      { text: 'Documentation Insights', link: '/en/operations/docs-insights' },
    ]),
    sidebarGroup('Upgrades & Migrations', [
      { text: 'Migration Overview', link: '/en/migrations/' },
      { text: 'Migrating from Koishi', link: '/en/migrations/from-koishi' },
      { text: 'Compatibility and Migration', link: '/en/operations/upgrades' },
      { text: 'Upgrading to Console Access Control', link: '/en/migrations/console-access-control' },
      { text: 'Upgrading to the Management Gateway', link: '/en/migrations/management-gateway' },
      { text: 'Upgrading to Chat Roles', link: '/en/migrations/chat-roles' },
      { text: 'Upgrading: Feature Overrides Move to the Database', link: '/en/migrations/feature-overrides' },
      { text: 'Upgrading: Console Accounts Move to .zhin/gateway.db', link: '/en/migrations/gateway-storage' },
      { text: 'Upgrading: MCP Tools Authorized by Chat Role', link: '/en/migrations/mcp-tool-permit' },
      { text: 'Upgrading: Interjection Judge Merge', link: '/en/migrations/ambient-judge' },
      { text: 'Upgrading: Merged and Retired Packages', link: '/en/migrations/retired-packages' },
    ]),
    sidebarGroup('Question Index (Wiki)', [
      { text: 'Start with a question', link: '/en/wiki/' },
      { text: 'Did the first Bot work?', link: '/en/wiki/notes/first-run' },
      { text: 'Where does a capability go?', link: '/en/wiki/notes/plugin-entry' },
      { text: 'Where do messages flow?', link: '/en/wiki/notes/message-path' },
      { text: 'Why is a Tool unavailable?', link: '/en/wiki/notes/tool-access' },
      { text: 'Is the running Bot ready?', link: '/en/wiki/notes/production-ready' },
    ]),
  ]),
]

const enAuthoringSidebar: DefaultTheme.SidebarItem[] = [
  sidebarGroup('Getting Started', [
    { text: 'Examples', link: '/en/examples/' },
    { text: 'First Plugin', link: '/en/getting-started/first-plugin' },
    { text: 'definePlugin Overview', link: '/en/authoring/define-plugin' },
    { text: 'Convention Directories', link: '/en/authoring/conventions' },
  ], false),
  sidebarGroup('Core Capabilities', [
    { text: 'Commands', link: '/en/authoring/commands' },
    { text: 'Middleware & Components', link: '/en/authoring/middleware-components' },
    { text: 'Customize Presentation', link: '/en/authoring/behavior-customization' },
    { text: 'Module-level State', link: '/en/authoring/module-state' },
    { text: 'Console Pages', link: '/en/authoring/console-pages' },
  ], false),
  sidebarGroup('AI Capabilities', [
    { text: 'Agent Tools', link: '/en/authoring/agent-tools' },
    { text: 'Host Token Reference', link: '/en/authoring/host-tokens' },
  ]),
  sidebarGroup('Adapter Authoring', [
    { text: 'Adapter Authoring', link: '/en/authoring/adapters' },
    { text: 'Endpoint Lifecycle', link: '/en/authoring/endpoint-lifecycle' },
  ]),
  sidebarGroup('Dev Loop, Testing & Publishing', [
    { text: 'Local Development Guide', link: '/en/authoring/local-dev' },
    { text: 'Testing Plugins', link: '/en/authoring/testing' },
    { text: 'Message Scenario Lab', link: '/en/authoring/message-scenarios' },
    { text: 'Complete Plugin Delivery (Test & Publish)', link: '/en/authoring/plugin-delivery' },
  ]),
  sidebarGroup('Config, CLI & API Reference', [
    { text: 'Configuration', link: '/en/configuration/' },
    { text: 'Configuration Fields (Generated)', link: '/en/configuration/generated' },
    { text: 'Language and Localization', link: '/en/configuration/localization' },
    { text: 'CLI Commands', link: '/en/cli/' },
    { text: 'zhin runtime start', link: '/en/cli/runtime' },
    { text: 'API Reference', link: '/en/reference/api' },
    { text: 'Message Template Placeholders', link: '/en/reference/message-templates' },
  ]),
]

// Contributor-internal pages and ADRs are maintained in Chinese only; the English sidebar links to them.
const enArchitectureSidebar: DefaultTheme.SidebarItem[] = [
  sidebarGroup('Core Principles & Architecture', [
    { text: 'What zhin Is', link: '/en/concepts/what-zhin-is' },
    { text: 'Layered Architecture', link: '/en/concepts/architecture' },
    { text: 'Plugin Model', link: '/en/concepts/plugin-model' },
    { text: 'Config as Data', link: '/en/concepts/config-as-data' },
    { text: 'Message Flow', link: '/en/concepts/message-flow' },
    { text: 'Chat Roles', link: '/en/concepts/chat-roles' },
    { text: 'Generation Lifecycle', link: '/en/concepts/generation-lifecycle' },
    { text: 'Capability Seam', link: '/en/concepts/capability-seams' },
    { text: 'Target Architecture (中文)', link: '/target-architecture' },
  ], false),
  sidebarGroup('Architecture Decision Records (ADR)', [
    { text: 'ADR Index (中文)', link: '/adr/' },
  ]),
  sidebarGroup('Contributing', [
    { text: 'Repo Structure', link: '/en/contributing/repo-structure' },
    { text: 'Development Workflow', link: '/en/contributing/development' },
    { text: 'User Experience Roadmap (中文)', link: '/contributing/user-experience-roadmap' },
    { text: 'npm Publishing & Trusted Publishing (中文)', link: '/contributing/publishing' },
    { text: 'Platform Stable Certification (中文)', link: '/contributing/platform-acceptance' },
    { text: 'Platform Acceptance Runner (中文)', link: '/contributing/platform-acceptance-runner' },
    { text: 'Code Conventions', link: '/en/contributing/conventions' },
    { text: 'Docs Writing Guide', link: '/en/contributing/writing-docs' },
    { text: 'Public API Surface', link: '/en/contributing/public-api-surface' },
    { text: 'Legacy Concept Migration', link: '/en/contributing/legacy-concepts' },
  ]),
]

function mapSidebar(
  prefixes: string[],
  sidebar: DefaultTheme.SidebarItem[],
): DefaultTheme.Sidebar {
  return Object.fromEntries(prefixes.map((prefix) => [prefix, sidebar]))
}

export default withMermaid(defineConfig({
  title: 'Zhin.js',
  description: 'AI-native TypeScript bot framework',

  ignoreDeadLinks: false,
  lastUpdated: true,

  // plans/ are internal working notes: kept in the repo, linked by GitHub URL, not published.
  srcExclude: ['**/snippets/**', 'README.md', 'CHANGELOG.md', 'plans/**'],

  locales: {
    root: {
      label: '简体中文',
      lang: 'zh-CN',
      description: 'AI 驱动的 TypeScript 机器人框架',
      themeConfig: {
        nav: [
          {
            text: '使用指南',
            link: '/getting-started/introduction',
            activeMatch: '^/(getting-started(?!/first-plugin)|customer|console|ai|advanced|operations|migrations|solutions|showcase|paths|troubleshooting|wiki)/',
          },
          {
            text: '开发指南',
            link: '/authoring/define-plugin',
            activeMatch: '^/(authoring/|examples/|getting-started/first-plugin)',
          },
          {
            text: '适配器',
            link: '/adapters/',
            activeMatch: '^/adapters/',
          },
          {
            text: '参考',
            activeMatch: '^/(configuration|cli|reference)/',
            items: [
              { text: '配置参考', link: '/configuration/' },
              { text: 'CLI 命令', link: '/cli/' },
              { text: 'API Reference', link: '/reference/api' },
              { text: '消息模板', link: '/reference/message-templates' },
              { text: '故障排查', link: '/troubleshooting/' },
            ],
          },
          {
            text: '架构与贡献',
            link: '/concepts/what-zhin-is',
            activeMatch: '^/(concepts/|target-architecture|contributing/|adr/)',
          },
          { text: `v${zhinVersion}`, link: ZHIN_CHANGELOG_URL },
        ],
        sidebar: {
          ...mapSidebar(GUIDE_PREFIXES, zhGuideSidebar),
          ...mapSidebar(AUTHORING_PREFIXES, zhAuthoringSidebar),
          ...mapSidebar(ARCHITECTURE_PREFIXES, zhArchitectureSidebar),
        },
        footer: {
          message: 'MIT License · <a href="/adapters/">适配器</a> · <a href="https://github.com/zhinjs/zhin">GitHub</a>',
          copyright: 'Copyright © 2024-present lc-cn',
        },
        editLink: {
          pattern: 'https://github.com/zhinjs/zhin/edit/main/docs/:path',
          text: '在 GitHub 编辑此页',
        },
        lastUpdated: { text: '最后更新' },
        docFooter: { prev: '上一篇', next: '下一步' },
      },
    },
    en: {
      label: 'English',
      lang: 'en-US',
      link: '/en/',
      description: 'AI-native TypeScript bot framework',
      themeConfig: {
        nav: [
          {
            text: 'Guide',
            link: '/en/getting-started/introduction',
            activeMatch: '^/en/(getting-started(?!/first-plugin)|customer|console|ai|advanced|operations|migrations|solutions|showcase|paths|troubleshooting|wiki)/',
          },
          {
            text: 'Develop',
            link: '/en/authoring/define-plugin',
            activeMatch: '^/en/(authoring/|examples/|getting-started/first-plugin)',
          },
          {
            text: 'Adapters',
            link: '/en/adapters/',
            activeMatch: '^/en/adapters/',
          },
          {
            text: 'Reference',
            activeMatch: '^/en/(configuration|cli|reference)/',
            items: [
              { text: 'Configuration', link: '/en/configuration/' },
              { text: 'CLI Commands', link: '/en/cli/' },
              { text: 'API Reference', link: '/en/reference/api' },
              { text: 'Message Templates', link: '/en/reference/message-templates' },
              { text: 'Troubleshooting', link: '/en/troubleshooting/' },
            ],
          },
          {
            text: 'Architecture',
            link: '/en/concepts/what-zhin-is',
            activeMatch: '^/en/(concepts|contributing)/',
          },
          { text: `v${zhinVersion}`, link: ZHIN_CHANGELOG_URL },
        ],
        sidebar: {
          ...mapSidebar(EN_GUIDE_PREFIXES, enGuideSidebar),
          ...mapSidebar(EN_AUTHORING_PREFIXES, enAuthoringSidebar),
          ...mapSidebar(EN_ARCHITECTURE_PREFIXES, enArchitectureSidebar),
        },
        footer: {
          message: 'MIT License · <a href="/en/adapters/">Adapters</a> · <a href="https://github.com/zhinjs/zhin">GitHub</a>',
          copyright: 'Copyright © 2024-present lc-cn',
        },
        editLink: {
          pattern: 'https://github.com/zhinjs/zhin/edit/main/docs/:path',
          text: 'Edit this page on GitHub',
        },
        lastUpdated: { text: 'Last updated' },
        docFooter: { prev: 'Previous', next: 'Next step' },
      },
    },
  },

  themeConfig: {
    socialLinks: [
      { icon: 'github', link: 'https://github.com/zhinjs/zhin' },
    ],

    search: {
      provider: 'local',
    },
  },

  vite: {
    optimizeDeps: {
      include: ['mermaid'],
    },
    ssr: {
      noExternal: ['mermaid'],
    },
  },

  mermaid: {
    startOnLoad: true,
    securityLevel: 'loose',
    flowchart: {
      useMaxWidth: true,
      htmlLabels: true,
    },
  },

  mermaidPlugin: {
    class: 'mermaid',
  },
}))
