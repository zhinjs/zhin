import type { Locale } from '@zhin.js/kernel';
import { wizardText } from './messages.js';
import { inquirer } from './inquirer.js';
import chalk from 'chalk';
import { IlinkQrLoginError, loginWithIlinkQr } from './weixin-ilink-login.js';

/** 平台适配器文档索引 */
export const ADAPTERS_DOCS_URL = 'https://zhin.js.org/adapters/';

/** @deprecated 使用 ADAPTERS_DOCS_URL */
export const ADAPTERS_INDEX_URL = ADAPTERS_DOCS_URL;

/** 框架级适配器概念（多平台、群管工具等） */
export const ADAPTERS_ESSENTIALS_URL = 'https://zhin.js.org/adapters/';

/** 各适配器文档页（与 docs/adapters/*.md 同步） */
export const adapterDocsUrl = (slug: string) => `https://zhin.js.org/adapters/${slug}`;

export interface EndpointConfigureContext {
  readonly locale?: Locale;
  envVars: Record<string, string>;
  markRequiresDatabase: () => void;
  /** `-y`: ask nothing. Questions take their default; credentials stay empty in `.env`, to be filled in later. */
  readonly acceptDefaults?: boolean;
}

interface Question { readonly name: string; readonly default?: unknown }

/** Asks the questions of one step, or answers them with their defaults under `-y`. */
async function ask(ctx: EndpointConfigureContext, questions: readonly (Question & Record<string, unknown>)[]): Promise<Record<string, any>> {
  if (ctx.acceptDefaults) return Object.fromEntries(questions.map(question => [question.name, question.default ?? '']));
  return inquirer.prompt(questions as never);
}

/** An identifier the configuration needs as a literal: under `-y` an `${ENV}` reference to fill in. */
function identifier(ctx: EndpointConfigureContext, value: string, envKey: string): string {
  if (!ctx.acceptDefaults) return value.trim();
  ctx.envVars[envKey] = '';
  return `\${${envKey}}`;
}

export async function configureTelegramEndpoint(ctx: EndpointConfigureContext): Promise<Record<string, unknown>> {
  const locale = ctx.locale;
  console.log(chalk.gray(wizardText(locale, "     文档: ") + adapterDocsUrl('telegram')));

  const { endpointId } = await ask(ctx, [
    {
      type: 'input',
      name: 'endpointId',
      message: wizardText(locale, "  Endpoint 标识名称:"),
      default: 'telegram-bot',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "名称不能为空")),
    },
  ]);

  const { token } = await ask(ctx, [
    {
      type: 'password',
      name: 'token',
      message: wizardText(locale, "  Telegram Endpoint Token（@BotFather 获取）:"),
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "Token 不能为空")),
    },
  ]);
  ctx.envVars.TELEGRAM_TOKEN = token;

  const { transport } = await ask(ctx, [
    {
      type: 'select',
      name: 'transport',
      message: wizardText(locale, "  消息接收方式:"),
      choices: [
        {
          name: wizardText(locale, "长轮询 polling（默认，本地开发无需公网）"),
          value: 'polling',
        },
        {
          name: wizardText(locale, "Webhook（生产环境，需 HTTPS 公网域名）"),
          value: 'webhook',
        },
      ],
      default: 'polling',
    },
  ]);

  // schema：polling / webhook 为顶层共享字段；id / token 为 endpoint 级
  const config: Record<string, unknown> = {
    polling: transport === 'polling',
    endpoints: [{ id: endpointId.trim(), token: '${TELEGRAM_TOKEN}' }],
  };

  if (transport === 'webhook') {
    console.log('');
    console.log(chalk.yellow(wizardText(locale, "     Webhook 前置条件：")));
    console.log(chalk.gray(wizardText(locale, "     • Endpoint 进程需绑定可被 Telegram 访问的 HTTPS 域名（有效 TLS 证书）")));
    console.log(chalk.gray(wizardText(locale, "     • Webhook 由内置 HTTP Host（zhin start）承接，防火墙/反向代理需放行 http 端口")));

    const webhook = await ask(ctx, [
      {
        type: 'input',
        name: 'domain',
        message: wizardText(locale, "  Webhook 公网 HTTPS 域名（如 https://bot.example.com）:"),
        validate: (v: string) => {
          if (!v.trim()) return wizardText(locale, "域名不能为空");
          if (!/^https:\/\/.+/i.test(v.trim())) return wizardText(locale, "须以 https:// 开头");
          return true;
        },
      },
      {
        type: 'input',
        name: 'path',
        message: wizardText(locale, "  Webhook 路径:"),
        default: '/telegram/webhook',
      },
    ]);

    config.polling = false;
    config.webhook = {
      domain: webhook.domain.trim(),
      path: webhook.path.trim(),
    };
  }

  return config;
}

export async function configureGitHubEndpoint(ctx: EndpointConfigureContext): Promise<Record<string, unknown>> {
  const locale = ctx.locale;
  console.log(chalk.gray(wizardText(locale, "     文档: ") + adapterDocsUrl('github')));
  ctx.markRequiresDatabase();

  const { endpointId } = await ask(ctx, [
    {
      type: 'input',
      name: 'endpointId',
      message: wizardText(locale, "  Endpoint 标识名称:"),
      default: 'github-bot',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "名称不能为空")),
    },
  ]);

  const { authMode } = await ask(ctx, [
    {
      type: 'select',
      name: 'authMode',
      message: wizardText(locale, "  认证方式:"),
      choices: [
        {
          name: wizardText(locale, "GitHub App（推荐生产：JWT → Installation Token）"),
          value: 'github_app',
        },
        {
          name: wizardText(locale, "gh CLI（本地开发：需 gh auth login）"),
          value: 'gh_cli',
        },
      ],
      default: 'github_app',
    },
  ]);

  // schema：app_id / private_key / webhook_secret 为 endpoint 级；webhook_path / poll_interval 为顶层共享字段
  const endpointConfig: Record<string, unknown> = {
    id: endpointId.trim(),
  };
  const sharedConfig: Record<string, unknown> = {};

  if (authMode === 'github_app') {
    console.log(chalk.gray(wizardText(locale, "     在 github.com/settings/apps 创建 App，记录 App ID 并下载 .pem 私钥")));

    const appConfig = await ask(ctx, [
      {
        type: 'input',
        name: 'app_id',
        message: '  GitHub App ID:',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "App ID 不能为空")),
      },
      {
        type: 'input',
        name: 'private_key',
        message: wizardText(locale, "  私钥路径或 PEM 内容（如 ./data/github-app.pem）:"),
        default: './data/github-app.pem',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "私钥不能为空")),
      },
    ]);

    ctx.envVars.GITHUB_APP_ID = appConfig.app_id.trim();
    endpointConfig.app_id = '${GITHUB_APP_ID}';
    endpointConfig.private_key = appConfig.private_key.trim();
  } else {
    console.log(chalk.gray(wizardText(locale, "     请确保已执行 gh auth login，且 gh 在 PATH 中")));
  }

  const { eventsMode } = await ask(ctx, [
    {
      type: 'select',
      name: 'eventsMode',
      message: wizardText(locale, "  事件接收方式:"),
      choices: [
        {
          name: wizardText(locale, "Webhook 实时推送（由内置 HTTP Host 承接，需公网 URL）"),
          value: 'webhook',
        },
        {
          name: wizardText(locale, "轮询 polling（无需公网，默认 60s 间隔）"),
          value: 'polling',
        },
      ],
      default: 'webhook',
    },
  ]);

  if (eventsMode === 'webhook') {
    console.log('');
    console.log(chalk.yellow(wizardText(locale, "     Webhook 前置条件：")));
    console.log(chalk.gray(wizardText(locale, "     • Webhook 由内置 HTTP Host（zhin start 的 http 配置）承接")));
    console.log(chalk.gray(wizardText(locale, "     • GitHub App Webhook URL 填 https://<你的域名>/github/webhook")));

    const webhook = await ask(ctx, [
      {
        type: 'password',
        name: 'webhook_secret',
        message: wizardText(locale, "  Webhook Secret（与 GitHub App 设置一致）:"),
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "Webhook 模式需填写 Secret")),
      },
      {
        type: 'input',
        name: 'webhook_path',
        message: wizardText(locale, "  Webhook 路径:"),
        default: '/github/webhook',
      },
    ]);

    ctx.envVars.GITHUB_WEBHOOK_SECRET = webhook.webhook_secret;
    endpointConfig.webhook_secret = '${GITHUB_WEBHOOK_SECRET}';
    sharedConfig.webhook_path = webhook.webhook_path.trim();
  } else {
    const { poll_interval } = await ask(ctx, [
      {
        type: 'input',
        name: 'poll_interval',
        message: wizardText(locale, "  轮询间隔（秒）:"),
        default: '60',
        validate: (v: string) => {
          const n = parseInt(v, 10);
          if (Number.isNaN(n) || n < 10) return wizardText(locale, "建议不小于 10 秒");
          return true;
        },
      },
    ]);
    sharedConfig.poll_interval = parseInt(poll_interval, 10);
  }

  const { enableMcp } = await ask(ctx, [
    {
      type: 'confirm',
      name: 'enableMcp',
      message: wizardText(locale, "  配置 server-github MCP PAT？（可选，用于 fork 等 MCP 工具）"),
      default: false,
    },
  ]);

  if (enableMcp) {
    const { pat } = await ask(ctx, [
      {
        type: 'password',
        name: 'pat',
        message: '  GitHub Personal Access Token:',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "PAT 不能为空")),
      },
    ]);
    ctx.envVars.GITHUB_PERSONAL_ACCESS_TOKEN = pat;
  }

  return { ...sharedConfig, endpoints: [endpointConfig] };
}

export async function configureOneBot11Bot(ctx: EndpointConfigureContext): Promise<Record<string, unknown>> {
  const locale = ctx.locale;
  console.log(chalk.gray(wizardText(locale, "     文档: ") + adapterDocsUrl('onebot11')));

  const { connection } = await ask(ctx, [
    {
      type: 'select',
      name: 'connection',
      message: wizardText(locale, "  连接方式:"),
      choices: [
        { name: wizardText(locale, "正向 WebSocket (ws) — 本 Endpoint 连接 OneBot 实现"), value: 'ws' },
        { name: wizardText(locale, "反向 WebSocket (wss) — OneBot 实现连本 Bot（由内置 HTTP Host 承接）"), value: 'wss' },
      ],
      default: 'ws',
    },
  ]);

  const { endpointId } = await ask(ctx, [
    {
      type: 'input',
      name: 'endpointId',
      message: wizardText(locale, "  Endpoint 标识名称:"),
      default: 'onebot-bot',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "名称不能为空")),
    },
  ]);

  // schema：connection 为顶层共享字段；id / url / path / access_token 为 endpoint 级
  const endpointConfig: Record<string, unknown> = {
    id: endpointId.trim(),
  };

  if (connection === 'ws') {
    const { url } = await ask(ctx, [
      {
        type: 'input',
        name: 'url',
        message: wizardText(locale, "  OneBot WS 地址:"),
        default: 'ws://127.0.0.1:6700',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "地址不能为空")),
      },
    ]);
    endpointConfig.url = url.trim();
  } else {
    console.log(chalk.gray(wizardText(locale, "     反向 WS 由内置 HTTP Host 承接，OneBot 实现配置连接到此 Bot")));
    const { path: wsPath } = await ask(ctx, [
      {
        type: 'input',
        name: 'path',
        message: wizardText(locale, "  反向 WS 路径:"),
        default: '/onebot11/ws',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "路径不能为空")),
      },
    ]);
    endpointConfig.path = wsPath.trim();
  }

  const { accessToken } = await ask(ctx, [
    {
      type: 'password',
      name: 'accessToken',
      message: wizardText(locale, "  access_token（无则留空）:"),
      default: '',
    },
  ]);
  if (accessToken?.trim()) {
    ctx.envVars.ONEBOT11_ACCESS_TOKEN = accessToken.trim();
    endpointConfig.access_token = '${ONEBOT11_ACCESS_TOKEN}';
  }

  return { connection, endpoints: [endpointConfig] };
}

export async function configureQQBot(ctx: EndpointConfigureContext): Promise<Record<string, unknown>> {
  const locale = ctx.locale;
  console.log(chalk.gray(wizardText(locale, "     文档: ") + adapterDocsUrl('qq')));

  const credentials = await ask(ctx, [
    {
      type: 'input',
      name: 'name',
      message: wizardText(locale, "  Endpoint 标识名称:"),
      default: 'qq-bot',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "名称不能为空")),
    },
    {
      type: 'input',
      name: 'appID',
      message: wizardText(locale, "  App ID（QQ 开放平台）:"),
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "App ID 不能为空")),
    },
    {
      type: 'password',
      name: 'secret',
      message: '  Secret:',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "Secret 不能为空")),
    },
  ]);

  ctx.envVars.QQ_APP_ID = credentials.appID.trim();
  ctx.envVars.QQ_SECRET = credentials.secret;

  const { mode, sandbox, botKind } = await ask(ctx, [
    {
      type: 'select',
      name: 'mode',
      message: wizardText(locale, "  消息接收模式 (mode):"),
      choices: [
        { name: wizardText(locale, "websocket — WebSocket 网关（默认，无需公网）"), value: 'websocket' },
        { name: wizardText(locale, "webhook — HTTP 回调（需公网可达的内置 HTTP Host）"), value: 'webhook' },
      ],
      default: 'websocket',
    },
    {
      type: 'confirm',
      name: 'sandbox',
      message: wizardText(locale, "  沙箱环境 (sandbox)?"),
      default: false,
    },
    {
      type: 'select',
      name: 'botKind',
      message: wizardText(locale, "  公域 / 私域（决定频道消息 intents；群聊与群成员事件两边都有）:"),
      choices: [
        {
          name: wizardText(locale, "public — 公域（频道仅 @；+ 群聊/私聊）"),
          value: 'public',
        },
        {
          name: wizardText(locale, "private — 私域（频道全量消息；+ 群聊/私聊；公域勿选）"),
          value: 'private',
        },
      ],
      default: 'public',
    },
  ]);

  const sharedIntents = [
    'GROUP_AND_C2C_EVENT',
    'GROUP_MEMBER',
    'GUILDS',
    'GUILD_MEMBERS',
    'DIRECT_MESSAGE',
  ];
  const intents =
    botKind === 'private'
      ? [...sharedIntents, 'GUILD_MESSAGES']
      : [...sharedIntents, 'PUBLIC_GUILD_MESSAGES'];

  // schema：mode / sandbox 可顶层共享；botKind / intents 写在 endpoint，与扫码绑定一致
  return {
    mode,
    sandbox,
    endpoints: [{
      id: credentials.name.trim(),
      appid: '${QQ_APP_ID}',
      secret: '${QQ_SECRET}',
      botKind,
      intents,
    }],
  };
}

export async function configureDiscordEndpoint(ctx: EndpointConfigureContext): Promise<Record<string, unknown>> {
  const locale = ctx.locale;
  console.log(chalk.gray(wizardText(locale, "     文档: ") + adapterDocsUrl('discord')));

  const { connection } = await ask(ctx, [
    {
      type: 'select',
      name: 'connection',
      message: wizardText(locale, "  连接方式:"),
      choices: [
        { name: wizardText(locale, "Gateway WebSocket（常规 Bot，推荐）"), value: 'gateway' },
        { name: wizardText(locale, "Interactions HTTP（斜杠命令，经 Runtime Host HTTP 入站）"), value: 'interactions' },
      ],
      default: 'gateway',
    },
  ]);

  const { endpointId, token } = await ask(ctx, [
    {
      type: 'input',
      name: 'endpointId',
      message: wizardText(locale, "  Endpoint 标识名称:"),
      default: 'discord-bot',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "名称不能为空")),
    },
    {
      type: 'password',
      name: 'token',
      message: '  Endpoint Token:',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "Token 不能为空")),
    },
  ]);
  ctx.envVars.DISCORD_TOKEN = token;

  // schema：connection / applicationId / publicKey / interactionsPath 为顶层共享字段；id / token 为 endpoint 级
  const config: Record<string, unknown> = {
    connection,
    endpoints: [{ id: endpointId.trim(), token: '${DISCORD_TOKEN}' }],
  };

  if (connection === 'interactions') {
    console.log(chalk.gray(wizardText(locale, "     Interactions 模式由内置 HTTP Host 承接，需 Developer Portal 中的公钥")));
    const interactions = await ask(ctx, [
      {
        type: 'input',
        name: 'applicationId',
        message: '  Application ID:',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "不能为空")),
      },
      {
        type: 'input',
        name: 'publicKey',
        message: '  Public Key:',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "不能为空")),
      },
      {
        type: 'input',
        name: 'interactionsPath',
        message: wizardText(locale, "  Interactions 路径:"),
        default: '/discord/interactions',
      },
    ]);
    config.applicationId = interactions.applicationId.trim();
    config.publicKey = interactions.publicKey.trim();
    config.interactionsPath = interactions.interactionsPath.trim();
  }

  return config;
}

export async function configureSlackEndpoint(ctx: EndpointConfigureContext): Promise<Record<string, unknown>> {
  const locale = ctx.locale;
  console.log(chalk.gray(wizardText(locale, "     文档: ") + adapterDocsUrl('slack')));

  const { socketMode } = await ask(ctx, [
    {
      type: 'select',
      name: 'socketMode',
      message: wizardText(locale, "  连接方式:"),
      choices: [
        { name: wizardText(locale, "Socket Mode（无需公网，需 App Token）"), value: 'true' },
        { name: wizardText(locale, "HTTP Events API（需公网 URL + 端口）"), value: 'false' },
      ],
      default: 'true',
    },
  ]);

  const { endpointId, token, signingSecret } = await ask(ctx, [
    {
      type: 'input',
      name: 'endpointId',
      message: wizardText(locale, "  Endpoint 标识名称:"),
      default: 'slack-bot',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "名称不能为空")),
    },
    {
      type: 'password',
      name: 'token',
      message: '  Endpoint Token (xoxb-...):',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "不能为空")),
    },
    {
      type: 'password',
      name: 'signingSecret',
      message: '  Signing Secret:',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "不能为空")),
    },
  ]);

  ctx.envVars.SLACK_BOT_TOKEN = token;
  ctx.envVars.SLACK_SIGNING_SECRET = signingSecret;

  // schema：socketMode 为顶层共享字段；id / token / signingSecret / appToken 为 endpoint 级
  const endpointConfig: Record<string, unknown> = {
    id: endpointId.trim(),
    token: '${SLACK_BOT_TOKEN}',
    signingSecret: '${SLACK_SIGNING_SECRET}',
  };

  if (socketMode === 'true') {
    const { appToken } = await ask(ctx, [
      {
        type: 'password',
        name: 'appToken',
        message: wizardText(locale, "  App Token (xapp-...，Socket Mode 必需):"),
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "App Token 不能为空")),
      },
    ]);
    ctx.envVars.SLACK_APP_TOKEN = appToken;
    endpointConfig.appToken = '${SLACK_APP_TOKEN}';
  } else {
    console.log(chalk.yellow(wizardText(locale, "     HTTP 模式由内置 HTTP Host 承接，需公网可达并配置 Slack Event Subscriptions URL")));
  }

  return { socketMode: socketMode === 'true', endpoints: [endpointConfig] };
}

export async function configureNapcatBot(ctx: EndpointConfigureContext): Promise<Record<string, unknown>> {
  const locale = ctx.locale;
  console.log(chalk.gray(wizardText(locale, "     文档: ") + adapterDocsUrl('napcat')));

  const { connection } = await ask(ctx, [
    {
      type: 'select',
      name: 'connection',
      message: wizardText(locale, "  连接方式:"),
      choices: [
        { name: wizardText(locale, "正向 WebSocket (ws) — 本 Bot 连接 NapCat"), value: 'ws' },
        { name: wizardText(locale, "反向 WebSocket (wss) — NapCat 连本 Bot（由内置 HTTP Host 承接）"), value: 'wss' },
        { name: wizardText(locale, "HTTP (http) — POST 上报入站 + HTTP API 出站（由内置 HTTP Host 承接）"), value: 'http' },
      ],
      default: 'ws',
    },
  ]);

  const { endpointId } = await ask(ctx, [
    {
      type: 'input',
      name: 'endpointId',
      message: wizardText(locale, "  Endpoint 标识名称:"),
      default: 'napcat-bot',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "名称不能为空")),
    },
  ]);

  // schema：connection 为顶层共享字段；id / url / path / http_url / post_path / access_token 为 endpoint 级
  const endpointConfig: Record<string, unknown> = {
    id: endpointId.trim(),
  };

  if (connection === 'ws') {
    const { url } = await ask(ctx, [
      {
        type: 'input',
        name: 'url',
        message: wizardText(locale, "  NapCat WS 地址:"),
        default: 'ws://127.0.0.1:3001',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "地址不能为空")),
      },
    ]);
    endpointConfig.url = url.trim();
  } else if (connection === 'wss') {
    console.log(chalk.gray(wizardText(locale, "     反向 WS 由内置 HTTP Host 承接，NapCat 配置连接到此 Bot")));
    const { path: wsPath } = await ask(ctx, [
      {
        type: 'input',
        name: 'path',
        message: wizardText(locale, "  反向 WS 路径:"),
        default: '/napcat/ws',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "路径不能为空")),
      },
    ]);
    endpointConfig.path = wsPath.trim();
  } else {
    const http = await ask(ctx, [
      {
        type: 'input',
        name: 'http_url',
        message: wizardText(locale, "  NapCat HTTP API 地址（出站）:"),
        default: 'http://127.0.0.1:3000',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "地址不能为空")),
      },
      {
        type: 'input',
        name: 'post_path',
        message: wizardText(locale, "  HTTP POST 上报路径（入站）:"),
        default: '/napcat/post',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "路径不能为空")),
      },
    ]);
    endpointConfig.http_url = http.http_url.trim();
    endpointConfig.post_path = http.post_path.trim();
  }

  const { accessToken } = await ask(ctx, [
    {
      type: 'password',
      name: 'accessToken',
      message: wizardText(locale, "  access_token（无则留空）:"),
      default: '',
    },
  ]);
  if (accessToken?.trim()) {
    ctx.envVars.NAPCAT_TOKEN = accessToken.trim();
    endpointConfig.access_token = '${NAPCAT_TOKEN}';
  }

  return { connection, endpoints: [endpointConfig] };
}

export async function configureOneBot12Bot(ctx: EndpointConfigureContext): Promise<Record<string, unknown>> {
  const locale = ctx.locale;
  console.log(chalk.gray(wizardText(locale, "     文档: ") + adapterDocsUrl('onebot12')));

  const { connection } = await ask(ctx, [
    {
      type: 'select',
      name: 'connection',
      message: wizardText(locale, "  连接方式:"),
      choices: [
        { name: wizardText(locale, "正向 WebSocket (ws) — 本 Bot 连接 OneBot 实现"), value: 'ws' },
        { name: wizardText(locale, "HTTP Webhook (webhook) — POST 入站 + api_url HTTP 出站（由内置 HTTP Host 承接）"), value: 'webhook' },
        { name: wizardText(locale, "反向 WebSocket (wss) — OneBot 实现连本 Bot（由内置 HTTP Host 承接）"), value: 'wss' },
      ],
      default: 'ws',
    },
  ]);

  const { endpointId } = await ask(ctx, [
    {
      type: 'input',
      name: 'endpointId',
      message: wizardText(locale, "  Endpoint 标识名称:"),
      default: 'onebot12-bot',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "名称不能为空")),
    },
  ]);

  const { platform, userId } = await ask(ctx, [
    { type: 'input', name: 'platform', message: '  OneBot12 platform:',
      validate: (value: string) => value.trim() ? true : wizardText(locale, "platform 不能为空") },
    { type: 'input', name: 'userId', message: '  OneBot12 userId:',
      validate: (value: string) => value.trim() ? true : wizardText(locale, "userId 不能为空") },
  ]);

  // One shared transport may serve many bots; each Endpoint selects exactly one.
  const endpointConfig: Record<string, unknown> = {
    id: endpointId.trim(),
    platform: identifier(ctx, platform, 'ONEBOT12_PLATFORM'),
    userId: identifier(ctx, userId, 'ONEBOT12_USER_ID'),
  };

  if (connection === 'ws') {
    const { url } = await ask(ctx, [
      {
        type: 'input',
        name: 'url',
        message: wizardText(locale, "  OneBot WS 地址:"),
        default: 'ws://127.0.0.1:6700',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "地址不能为空")),
      },
    ]);
    endpointConfig.url = url.trim();
  } else if (connection === 'webhook') {
    const webhook = await ask(ctx, [
      {
        type: 'input',
        name: 'path',
        message: wizardText(locale, "  Webhook POST 路径（入站）:"),
        default: '/onebot12/webhook',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "路径不能为空")),
      },
      {
        type: 'input',
        name: 'api_url',
        message: wizardText(locale, "  HTTP action 地址（出站）:"),
        default: 'http://127.0.0.1:6700',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "地址不能为空")),
      },
    ]);
    endpointConfig.path = webhook.path.trim();
    endpointConfig.api_url = webhook.api_url.trim();
  } else {
    console.log(chalk.gray(wizardText(locale, "     反向 WS 由内置 HTTP Host 承接，OneBot 实现配置连接到此 Bot")));
    const { path: wsPath } = await ask(ctx, [
      {
        type: 'input',
        name: 'path',
        message: wizardText(locale, "  反向 WS 路径:"),
        default: '/onebot12/ws',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "路径不能为空")),
      },
    ]);
    endpointConfig.path = wsPath.trim();
  }

  const { accessToken } = await ask(ctx, [
    {
      type: 'password',
      name: 'accessToken',
      message: wizardText(locale, "  access_token（无则留空）:"),
      default: '',
    },
  ]);
  if (accessToken?.trim()) {
    ctx.envVars.ONEBOT12_ACCESS_TOKEN = accessToken.trim();
    endpointConfig.access_token = '${ONEBOT12_ACCESS_TOKEN}';
  }

  return { connection, endpoints: [endpointConfig] };
}

export async function configureMilkyBot(ctx: EndpointConfigureContext): Promise<Record<string, unknown>> {
  const locale = ctx.locale;
  console.log(chalk.gray(wizardText(locale, "     文档: ") + adapterDocsUrl('milky')));

  const { connection } = await ask(ctx, [
    {
      type: 'select',
      name: 'connection',
      message: wizardText(locale, "  连接方式:"),
      choices: [
        { name: wizardText(locale, "正向 WebSocket (ws) — 本 Bot 连协议端 ws(s)://baseUrl/event"), value: 'ws' },
        { name: 'SSE (sse) — HTTP GET baseUrl/event（text/event-stream）', value: 'sse' },
        { name: wizardText(locale, "Webhook (webhook) — POST 入站 + baseUrl HTTP API 出站（由内置 HTTP Host 承接）"), value: 'webhook' },
        { name: wizardText(locale, "反向 WebSocket (wss) — 由内置 HTTP Host 承接"), value: 'wss' },
      ],
      default: 'ws',
    },
  ]);

  const { endpointId, baseUrl } = await ask(ctx, [
    {
      type: 'input',
      name: 'endpointId',
      message: wizardText(locale, "  Endpoint 标识名称:"),
      default: 'milky-bot',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "名称不能为空")),
    },
    {
      type: 'input',
      name: 'baseUrl',
      message: '  Milky HTTP API baseUrl:',
      default: 'http://127.0.0.1:8080',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "baseUrl 不能为空")),
    },
  ]);

  // schema：connection 为顶层共享字段；id / baseUrl / path / access_token 为 endpoint 级
  const endpointConfig: Record<string, unknown> = {
    id: endpointId.trim(),
    baseUrl: baseUrl.trim(),
  };

  if (connection === 'webhook' || connection === 'wss') {
    const { path: hookPath } = await ask(ctx, [
      {
        type: 'input',
        name: 'path',
        message: wizardText(locale, "  {v0} 路径:", [connection === 'webhook' ? 'Webhook POST' : wizardText(locale, "反向 WS")]),
        default: connection === 'webhook' ? '/milky/webhook' : '/milky/ws',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "路径不能为空")),
      },
    ]);
    endpointConfig.path = hookPath.trim();
  }

  const { accessToken } = await ask(ctx, [
    {
      type: 'password',
      name: 'accessToken',
      message: wizardText(locale, "  access_token（无则留空）:"),
      default: '',
    },
  ]);
  if (accessToken?.trim()) {
    ctx.envVars.MILKY_ACCESS_TOKEN = accessToken.trim();
    endpointConfig.access_token = '${MILKY_ACCESS_TOKEN}';
  }

  return { connection, endpoints: [endpointConfig] };
}

export async function configureSatoriBot(ctx: EndpointConfigureContext): Promise<Record<string, unknown>> {
  const locale = ctx.locale;
  console.log(chalk.gray(wizardText(locale, "     文档: ") + adapterDocsUrl('satori')));

  const { connection } = await ask(ctx, [
    {
      type: 'select',
      name: 'connection',
      message: wizardText(locale, "  连接方式:"),
      choices: [
        { name: wizardText(locale, "正向 WebSocket (ws) — 本 Bot 连 Satori SDK"), value: 'ws' },
        { name: wizardText(locale, "Webhook (webhook) — SDK POST 事件到 path（由内置 HTTP Host 承接）"), value: 'webhook' },
      ],
      default: 'ws',
    },
  ]);

  const { endpointId, baseUrl, platform, userId } = await ask(ctx, [
    {
      type: 'input',
      name: 'endpointId',
      message: wizardText(locale, "  Endpoint 标识名称:"),
      default: 'satori-bot',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "名称不能为空")),
    },
    {
      type: 'input', name: 'platform', message: '  Satori platform:',
      validate: (value: string) => value.trim() ? true : wizardText(locale, "platform 不能为空"),
    },
    {
      type: 'input', name: 'userId', message: '  Satori userId:',
      validate: (value: string) => value.trim() ? true : wizardText(locale, "userId 不能为空"),
    },
    {
      type: 'input',
      name: 'baseUrl',
      message: '  Satori SDK baseUrl:',
      default: 'http://127.0.0.1:5140',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "baseUrl 不能为空")),
    },
  ]);

  // schema：connection 为顶层共享字段；id / baseUrl / token / path 为 endpoint 级
  const endpointConfig: Record<string, unknown> = {
    id: endpointId.trim(),
    platform: identifier(ctx, platform, 'SATORI_PLATFORM'),
    userId: identifier(ctx, userId, 'SATORI_USER_ID'),
    baseUrl: baseUrl.trim(),
  };

  if (connection === 'webhook') {
    const { path: hookPath } = await ask(ctx, [
      {
        type: 'input',
        name: 'path',
        message: wizardText(locale, "  Webhook POST 路径:"),
        default: '/satori/webhook',
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "路径不能为空")),
      },
    ]);
    endpointConfig.path = hookPath.trim();
  }

  const { token } = await ask(ctx, [
    {
      type: 'password',
      name: 'token',
      message: wizardText(locale, "  Bearer Token（无则留空）:"),
      default: '',
    },
  ]);
  if (token?.trim()) {
    ctx.envVars.SATORI_TOKEN = token.trim();
    endpointConfig.token = '${SATORI_TOKEN}';
  }

  return { connection, endpoints: [endpointConfig] };
}

/**
 * ICQQ（QQ 非官方协议）配置向导 —— 直连 @icqqjs/icqq，引导用户配置
 * 登录凭据、设备平台、签名服务等参数。
 */
export async function configureIcqqBot(ctx: EndpointConfigureContext): Promise<Record<string, unknown>> {
  const locale = ctx.locale;
  console.log(chalk.gray(wizardText(locale, "     文档: ") + adapterDocsUrl('icqq')));
  console.log(chalk.gray(wizardText(locale, "     直连 @icqqjs/icqq 协议库，启动时自动登录")));

  const basic = await ask(ctx, [
    {
      type: 'input',
      name: 'id',
      message: wizardText(locale, "  QQ 号（uin）:"),
      validate: (v: string) => /^\d+$/.test(v.trim()) ? true : wizardText(locale, "QQ 号必须为纯数字"),
    },
  ]);

  const { loginMethod } = await ask(ctx, [
    {
      type: 'select',
      name: 'loginMethod',
      message: wizardText(locale, "  登录方式:"),
      choices: [
        { name: wizardText(locale, "扫码登录（无需密码，推荐）"), value: 'qrcode' },
        { name: wizardText(locale, "密码登录"), value: 'password' },
      ],
      default: 'qrcode',
    },
  ]);

  let password: string | undefined;
  if (loginMethod === 'password') {
    const { pwd } = await ask(ctx, [
      {
        type: 'password',
        name: 'pwd',
        message: wizardText(locale, "  QQ 密码:"),
        validate: (v: string) => (v.trim() ? true : wizardText(locale, "密码不能为空")),
      },
    ]);
    ctx.envVars[`ICQQ_PASSWORD_${basic.id.trim()}`] = pwd;
    password = `\${ICQQ_PASSWORD_${basic.id.trim()}}`;
  }

  const { platform } = await ask(ctx, [
    {
      type: 'select',
      name: 'platform',
      message: wizardText(locale, "  登录设备平台:"),
      choices: [
        { name: wizardText(locale, "Android 手机（默认）"), value: 1 },
        { name: wizardText(locale, "Android 平板 (aPad)"), value: 2 },
        { name: wizardText(locale, "Android 手表 (Watch)"), value: 3 },
        { name: 'MacOS (iMac)', value: 4 },
        { name: 'iPad', value: 5 },
        { name: 'Tim', value: 6 },
      ],
      default: 2,
    },
  ]);

  const { signApiAddr } = await ask(ctx, [
    {
      type: 'input',
      name: 'signApiAddr',
      message: wizardText(locale, "  签名服务器地址（留空则尝试用本地 @icqqjs/qqsign）:"),
      default: '',
    },
  ]);

  const { wantAdvanced } = await ask(ctx, [
    {
      type: 'confirm',
      name: 'wantAdvanced',
      message: wizardText(locale, "  配置高级选项（数据目录、QQNT、协议版本等）？"),
      default: false,
    },
  ]);

  const advanced: Record<string, unknown> = {};
  if (wantAdvanced) {
    const opts = await ask(ctx, [
      {
        type: 'input',
        name: 'ver',
        message: wizardText(locale, "  协议版本号（留空使用9.1.70）:"),
        default: '9.1.70',
      },
      {
        type: 'input',
        name: 'dataDir',
        message: wizardText(locale, "  数据存储目录（留空使用默认）:"),
        default: `data/icqq/${basic.id.trim()}`,
      },
      {
        type: 'confirm',
        name: 'qqnt',
        message: wizardText(locale, "  使用 QQNT 协议？"),
        default: true,
      },
      {
        type: 'confirm',
        name: 'cacheGroupMember',
        message: wizardText(locale, "  缓存群员列表？（群多时占内存较大）"),
        default: true,
      },
    ]);
    if (opts.ver?.trim()) advanced.ver = opts.ver.trim();
    if (opts.dataDir?.trim()) advanced.dataDir = opts.dataDir.trim();
    if (!opts.qqnt) advanced.qqnt = false;
    if (!opts.cacheGroupMember) advanced.cacheGroupMember = false;
  }

  ctx.envVars.ICQQ_ACCOUNT = basic.id.trim();

  const endpointConfig: Record<string, unknown> = {
    id: identifier(ctx, basic.id, 'ICQQ_ACCOUNT'),
    ...(password ? { password } : {}),
    ...advanced,
  };

  // ADR 0056: people lists no longer live in the configuration file. The owner is a chat role in
  // the project database, granted after the first start (Console or the in-chat role command).
  console.log(chalk.gray(wizardText(locale, "     主人（owner）不再写进配置：首次启动后在 Console 该账号的「角色」页签授予 owner，")));
  console.log(chalk.gray(wizardText(locale, "     或开启 features.selfService.enabled 后由已有 owner 在聊天中发送：角色 授予 <QQ 号> owner 账号")));
  const sharedConfig: Record<string, unknown> = {
    ...(platform !== 1 ? { platform } : {}),
    ...(signApiAddr?.trim() ? { signApiAddr: signApiAddr.trim() } : {}),
  };

  return { ...sharedConfig, endpoints: [endpointConfig] };
}

/**
 * 微信 iLink（个人微信 / ClawBot）配置：默认走扫码绑定 —— 终端展示二维码，
 * 微信扫码确认后 bot_token 写入 .env（`WEIXIN_ILINK_TOKEN`），
 * zhin.config.yml 只留 `${WEIXIN_ILINK_TOKEN}` 引用；扫码失败可降级手动输入 token。
 */
export async function configureWeixinIlinkBot(ctx: EndpointConfigureContext): Promise<Record<string, unknown>> {
  const locale = ctx.locale;
  console.log(chalk.gray(wizardText(locale, "     文档: ") + adapterDocsUrl('weixin-ilink')));
  console.log(chalk.gray(wizardText(locale, "     需最新版微信 + ClawBot 灰度资格（仅私聊）")));

  const { endpointId } = await ask(ctx, [
    {
      type: 'input',
      name: 'endpointId',
      message: wizardText(locale, "  Endpoint 标识名称:"),
      default: 'weixin-bot',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "名称不能为空")),
    },
  ]);

  const { method } = await ask(ctx, [
    {
      type: 'select',
      name: 'method',
      message: wizardText(locale, "  登录方式:"),
      choices: [
        { name: wizardText(locale, "扫码绑定（微信 ClawBot 入口扫码，自动获取 bot_token）"), value: 'qr' },
        { name: wizardText(locale, "手动输入 bot_token"), value: 'manual' },
      ],
      default: ctx.acceptDefaults ? 'manual' : 'qr',
    },
  ]);

  if (method === 'qr') {
    const scanned = await tryQrLogin(ctx);
    if (scanned) {
      return {
        endpoints: [{ id: endpointId.trim(), botToken: '${WEIXIN_ILINK_TOKEN}' }],
      };
    }
    console.log(chalk.yellow(wizardText(locale, "     扫码未完成，降级为手动输入 bot_token")));
  }

  const { token } = await ask(ctx, [
    {
      type: 'password',
      name: 'token',
      message: '  iLink Bot Token:',
      validate: (v: string) => (v.trim() ? true : wizardText(locale, "Token 不能为空")),
    },
  ]);
  ctx.envVars.WEIXIN_ILINK_TOKEN = token.trim();
  return {
    endpoints: [{ id: endpointId.trim(), botToken: '${WEIXIN_ILINK_TOKEN}' }],
  };
}

/** 扫码尝试：成功写入 envVars 并返回 true；用户放弃/过期/超时返回 false。 */
async function tryQrLogin(ctx: EndpointConfigureContext): Promise<boolean> {
  const locale = ctx.locale;
  // 动态加载 qrcode：扫码路径才需要，失败则降级为纯链接展示
  let renderQr: ((text: string) => Promise<string>) | undefined;
  try {
    const qrcode = await import('qrcode');
    renderQr = (text) => qrcode.toString(text, { type: 'terminal', small: true });
  } catch {
    renderQr = undefined;
  }

  for (;;) {
    try {
      const creds = await loginWithIlinkQr({
        onQrCode: async (url) => {
          console.log('');
          if (renderQr) {
            console.log(await renderQr(url));
          }
          console.log(chalk.cyan(wizardText(locale, "     请用微信扫描上方二维码（或打开链接完成绑定）:")));
          console.log(chalk.cyan(`     ${url}`));
          console.log('');
        },
        onStatus: (status) => {
          if (status === 'scaned') {
            console.log(chalk.green(wizardText(locale, "     已扫码，请在微信中确认…")));
          }
        },
      }, locale);
      ctx.envVars.WEIXIN_ILINK_TOKEN = creds.botToken;
      console.log(chalk.green(wizardText(locale, "     绑定成功，bot_token 已写入 .env（WEIXIN_ILINK_TOKEN）")));
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.log(chalk.yellow(wizardText(locale, "     扫码登录失败：{v0}", [message])));
      const { retry } = await ask(ctx, [
        {
          type: 'confirm',
          name: 'retry',
          message: wizardText(locale, "  重新获取二维码再试一次？（选否则手动输入 token）"),
          default: error instanceof IlinkQrLoginError && error.reason === 'expired',
        },
      ]);
      if (!retry) return false;
    }
  }
}
