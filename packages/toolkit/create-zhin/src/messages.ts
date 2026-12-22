import { resolveLocale, type Locale } from '@zhin.js/kernel';
import { wizardText } from '@zhin.js/scaffold-wizard';

/**
 * Strings owned by create-zhin (ADR 0053 onboarding flow). Shared wizard
 * strings stay in @zhin.js/scaffold-wizard and are reached through the fallback.
 */
const CREATE_MESSAGES = {
  'create.prompt.projectName': { 'zh-CN': '项目名称:', en: 'Project name:' },
  'create.prompt.bootstrapToken': {
    'zh-CN': '初始化令牌（首次登录 Console 用，回车使用随机值）:',
    en: 'Bootstrap token (first Console login; press Enter for a random one):',
  },
  'create.error.tokenEmpty': { 'zh-CN': '初始化令牌不能为空', en: 'The bootstrap token cannot be empty' },
  'create.error.unknownOption': { 'zh-CN': '未知参数：{v0}', en: 'Unknown option: {v0}' },
  'create.error.optionValue': {
    'zh-CN': '{v0} 的取值必须是 {v1}',
    en: '{v0} must be one of {v1}',
  },
  'create.error.optionRepeated': { 'zh-CN': '请勿重复 {v0}', en: 'Specify {v0} only once' },
  'create.error.extraName': {
    'zh-CN': '只能指定一个项目名称（收到 {v0} 与 {v1}）',
    en: 'Specify a single project name (got {v0} and {v1})',
  },
  'create.done.created': { 'zh-CN': '✔ 项目已创建：{v0}', en: '✔ Project created: {v0}' },
  'create.done.start': { 'zh-CN': '  启动：{v0}', en: '  Start: {v0}' },
  'create.done.openConsole': {
    'zh-CN': '  然后打开 Console 完成初始化：',
    en: '  Then open the Console to finish setup:',
  },
  'create.done.tokenHidden': {
    'zh-CN': '  （输出不是终端，链接里省略了令牌；完整值见 .env 的 HTTP_TOKEN，在 Console 登录页填写）',
    en: '  (Output is not a terminal, so the token is left out of the link; use HTTP_TOKEN from .env on the Console login page)',
  },
  'create.done.tokenNote': {
    'zh-CN': '  初始化令牌只用于创建第一个所有者账号，之后失效；它保存在 .env 的 HTTP_TOKEN。',
    en: '  The bootstrap token only creates the first owner account and stops working afterwards; it is stored as HTTP_TOKEN in .env.',
  },
  'create.done.consoleSteps': {
    'zh-CN': '  Console 会带你完成：数据库 → 所有者账号 → 在沙盒发第一条消息 → AI → 接入聊天平台。',
    en: '  The Console walks you through: database → owner account → first Sandbox message → AI → chat platforms.',
  },
  'create.done.doctor': {
    'zh-CN': '  连不上？运行 {v0}',
    en: '  Cannot connect? Run {v0}',
  },
  'create.port.zhinGateway': {
    'zh-CN': '端口 {v0} 已被另一个 Zhin 网关占用（同一台机器上的其他项目），新项目改用端口 {v1}（http.port）。',
    en: 'Port {v0} is used by another Zhin gateway (another project on this machine); the new project uses port {v1} (http.port).',
  },
  'create.port.other': {
    'zh-CN': '端口 {v0} 已被其他程序占用，新项目改用端口 {v1}（http.port）。',
    en: 'Port {v0} is used by another program; the new project uses port {v1} (http.port).',
  },
  'create.port.noneFree': {
    'zh-CN': '端口 {v0} 已被占用，附近也没有空闲端口；仍写入 {v0}，启动前请在配置里修改 http.port。',
    en: 'Port {v0} is in use and no nearby port is free; keeping {v0}. Change http.port in the configuration before starting.',
  },
  'create.done.docs': { 'zh-CN': '  文档：{v0}', en: '  Docs: {v0}' },
  'create.help': {
    'zh-CN': [
      '用法: create-zhin-app [project-name] [options]',
      '',
      '创建一个新的 Zhin.js 机器人项目。',
      '',
      '选项:',
      '  -y, --yes                       跳过交互提问，使用默认最小模板',
      '  --skip-install                  创建项目后不自动运行 pnpm install',
      '  --template <default|life-assistant>  选择项目模板（默认 default）',
      '  --config-format <yaml|json>     配置文件格式（默认 yaml）',
      '  --database [dialect]            配置数据库（不带值进入向导；支持 sqlite|pg|mysql|mongodb|redis|memory）',
      '  --adapter <name[,name...]>      预装并配置指定适配器（逗号分隔，可重复；默认 sandbox）',
      '  --adapters [name[,name...]]     选择适配器（不带值进入向导）',
      '  --ai                            运行 AI 配置向导',
      '  --with <pm2>                    附加可选进程管理配置（支持 pm2）',
      '  --dev-skills / --no-dev-skills  是否安装插件开发技能模板',
      '  --locale <zh-CN|en>             指定界面语言',
      '  -h, --help                      显示此帮助信息',
    ].join('\n'),
    en: [
      'Usage: create-zhin-app [project-name] [options]',
      '',
      'Create a new Zhin.js bot project.',
      '',
      'Options:',
      '  -y, --yes                       Skip prompts and use the minimal default template',
      '  --skip-install                  Skip running pnpm install after scaffolding',
      '  --template <default|life-assistant>  Project template (default: default)',
      '  --config-format <yaml|json>     Configuration file format (default: yaml)',
      '  --database [dialect]            Configure database (bare flag opens wizard; sqlite|pg|mysql|mongodb|redis|memory)',
      '  --adapter <name[,name...]>      Install and configure adapters (comma-separated, repeatable; default: sandbox)',
      '  --adapters [name[,name...]]     Select adapters (bare flag opens wizard)',
      '  --ai                            Run the AI setup wizard',
      '  --with <pm2>                    Include optional extras (pm2)',
      '  --dev-skills / --no-dev-skills  Include or omit plugin development skill templates',
      '  --locale <zh-CN|en>             Set CLI language',
      '  -h, --help                      Show this help message',
    ].join('\n'),
  },
} as const satisfies Record<string, Readonly<Partial<Record<Locale, string>> & { readonly 'zh-CN': string; readonly en: string }>>;

export type CreateMessageKey = keyof typeof CREATE_MESSAGES;

/** Localize a create-zhin string; unknown keys fall back to the shared wizard catalog. */
export function createText(locale: Locale | undefined, key: CreateMessageKey | string, values: readonly unknown[] = []): string {
  if (!Object.hasOwn(CREATE_MESSAGES, key)) return wizardText(locale, key, values);
  const entry = CREATE_MESSAGES[key as CreateMessageKey] as Readonly<Partial<Record<Locale, string>> & { readonly 'zh-CN': string; readonly en: string }>;
  const resolved = resolveLocale(locale);
  const template = entry[resolved] ?? (resolved.startsWith('zh') ? entry['zh-CN'] : entry.en);
  return template.replace(/\{v(\d+)\}/gu, (match, index: string) => {
    const value = values[Number(index)];
    return value === undefined ? match : String(value);
  });
}

/** Render localized CLI usage and option help for `create-zhin-app`. */
export function renderCreateHelp(locale?: Locale): string {
  return createText(locale, 'create.help');
}
