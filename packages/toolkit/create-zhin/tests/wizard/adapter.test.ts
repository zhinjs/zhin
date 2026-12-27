import { afterEach, describe, expect, it, vi } from 'vitest';
import inquirer from 'inquirer';
import {
  buildDefaultAdapterSetup,
  buildFieldBasedInstanceConfig,
  collectAdapterPluginConfigs,
  configureAdapters,
  collectAdapterPluginManifest,
  getAdapterDependencies,
  getAdapterSetupNotes,
  ADAPTERS,
  type AdapterDefinition,
  type AdapterSetupResult,
  sandboxSeedConfig,
} from '../../src/wizard/adapter.js';
import {
  configureMilkyBot,
  configureNapcatBot,
  configureOneBot12Bot,
  configureSatoriBot,
} from '../../src/wizard/adapter-configurers.js';

/** 按 question name 应答的 inquirer.prompt mock */
function mockPrompt(answers: Record<string, unknown>) {
  return vi.spyOn(inquirer, 'prompt').mockImplementation(async (questions: any) => {
    const list = Array.isArray(questions) ? questions : [questions];
    const out: Record<string, unknown> = {};
    for (const q of list) out[q.name] = answers[q.name];
    return out as any;
  });
}

const configureCtx = () => ({ envVars: {} as Record<string, string>, markRequiresDatabase: () => {} });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('adapter setup notes', () => {
  it('returns telegram webhook guidance when webhook mode is configured', () => {
    const result: AdapterSetupResult = {
      packages: ['@zhin.js/adapter-telegram'],
      plugins: ['@zhin.js/adapter-telegram'],
      instances: [{
        package: '@zhin.js/adapter-telegram',
        instanceKey: 'telegram',
        config: {
          polling: false,
          webhook: { domain: 'https://bot.example.com', path: '/telegram/webhook' },
          endpoints: [{ id: 'tg', token: '${TELEGRAM_TOKEN}' }],
        },
      }],
      envVars: { TELEGRAM_TOKEN: 'secret' },
    };

    const notes = getAdapterSetupNotes(result);
    expect(notes.some(n => n.includes('HTTPS'))).toBe(true);
  });

  it('returns github app and webhook notes', () => {
    const result: AdapterSetupResult = {
      packages: ['@zhin.js/adapter-github'],
      plugins: ['@zhin.js/adapter-github'],
      instances: [{
        package: '@zhin.js/adapter-github',
        instanceKey: 'github',
        config: {
          webhook_path: '/github/webhook',
          endpoints: [{
            id: 'gh',
            app_id: '${GITHUB_APP_ID}',
            private_key: './data/github-app.pem',
            webhook_secret: '${GITHUB_WEBHOOK_SECRET}',
          }],
        },
      }],
      envVars: {},
      requiresDatabase: true,
    };

    const notes = getAdapterSetupNotes(result);
    expect(notes.some(n => n.includes('/github/webhook'))).toBe(true);
    expect(notes.some(n => n.includes('SQLite'))).toBe(true);
  });
});

describe('buildFieldBasedInstanceConfig', () => {
  const def = (value: string, fields: AdapterDefinition['fields']): AdapterDefinition => ({
    name: value,
    value,
    package: `@zhin.js/adapter-${value}`,
    plugin: `@zhin.js/adapter-${value}`,
    needsHttp: false,
    fields,
  });

  it('puts endpoint-level fields into endpoints[0] and defaults id', () => {
    const config = buildFieldBasedInstanceConfig(
      def('kook', [{ key: 'token', message: 'Token:' }]),
      { token: '${KOOK_TOKEN}' },
    );

    expect(config).toEqual({
      endpoints: [{ id: 'kook-bot', token: '${KOOK_TOKEN}' }],
    });
  });

  it('keeps shared fields at top level (lark webhookPath)', () => {
    const config = buildFieldBasedInstanceConfig(
      def('lark', [
        { key: 'appId', message: 'App ID:' },
        { key: 'appSecret', message: 'App Secret:' },
        { key: 'webhookPath', message: 'Webhook 路径:', scope: 'shared' },
      ]),
      { appId: '${LARK_APP_ID}', appSecret: '${LARK_APP_SECRET}', webhookPath: '/lark/webhook' },
    );

    expect(config).toEqual({
      webhookPath: '/lark/webhook',
      endpoints: [{ id: 'lark-bot', appId: '${LARK_APP_ID}', appSecret: '${LARK_APP_SECRET}' }],
    });
  });

  it('maps wechat-mp webhookPath to top-level path', () => {
    const config = buildFieldBasedInstanceConfig(
      def('wechat-mp', [
        { key: 'appId', message: 'App ID:' },
        { key: 'appSecret', message: 'App Secret:' },
        { key: 'token', message: 'Token:' },
        { key: 'webhookPath', message: 'Webhook 路径:', scope: 'shared' },
      ]),
      { appId: 'a', appSecret: 's', token: 't', webhookPath: '/wechat/webhook' },
    );

    expect(config).toEqual({
      path: '/wechat/webhook',
      endpoints: [{ id: 'wechat-mp-bot', appId: 'a', appSecret: 's', token: 't' }],
    });
  });

  it('keeps icqq shared fields at top level and id in endpoints (no master: owners are chat roles, ADR 0056)', () => {
    const config = buildFieldBasedInstanceConfig(
      def('icqq', [
        { key: 'id', message: 'QQ 号:' },
        { key: 'signApiAddr', message: '签名服务器:', scope: 'shared' },
      ]),
      { id: '${ICQQ_ACCOUNT}', signApiAddr: 'http://sign.local' },
    );

    expect(config).toEqual({
      signApiAddr: 'http://sign.local',
      endpoints: [{ id: '${ICQQ_ACCOUNT}' }],
    });
  });

  it('nests email smtp/imap under endpoints[0]', () => {
    const config = buildFieldBasedInstanceConfig(
      def('email', [
        { key: 'smtpHost', message: 'SMTP:' },
        { key: 'imapHost', message: 'IMAP:' },
      ]),
      {
        smtpHost: 'smtp.qq.com',
        smtpPort: '465',
        imapHost: 'imap.qq.com',
        imapPort: '993',
        user: '${EMAIL_USER}',
        password: '${EMAIL_PASSWORD}',
      },
    );

    expect(config).toEqual({
      endpoints: [{
        id: 'email-bot',
        smtp: {
          host: 'smtp.qq.com',
          port: 465,
          secure: true,
          auth: { user: '${EMAIL_USER}', pass: '${EMAIL_PASSWORD}' },
        },
        imap: {
          host: 'imap.qq.com',
          port: 993,
          tls: true,
          user: '${EMAIL_USER}',
          password: '${EMAIL_PASSWORD}',
        },
      }],
    });
  });
});

describe('Sandbox seed config', () => {
  // The docs say to send `/hello`; a Sandbox section without commandPrefix answers it with
  // not_addressed / no_command. Every path that adds Sandbox writes the same seed.
  const seed = { commandPrefix: '/', endpoints: [{ id: 'sandbox-bot', owner: 'sandbox-user' }] };

  it('sets commandPrefix "/" and returns a fresh object each call', () => {
    expect(sandboxSeedConfig()).toEqual(seed);
    expect(sandboxSeedConfig()).not.toBe(sandboxSeedConfig());
    expect(sandboxSeedConfig().endpoints).not.toBe(sandboxSeedConfig().endpoints);
  });

  it('is used by non-interactive scaffolding', async () => {
    const result = await buildDefaultAdapterSetup(['sandbox']);
    expect(result.instances).toEqual([{ package: '@zhin.js/adapter-sandbox', instanceKey: 'sandbox', config: seed }]);
  });

  it('is used by the interactive wizard', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    mockPrompt({ selectedAdapters: ['sandbox'] });
    const result = await configureAdapters();
    expect(result.instances).toEqual([{ package: '@zhin.js/adapter-sandbox', instanceKey: 'sandbox', config: seed }]);
  });
});

describe('buildDefaultAdapterSetup with yes', () => {
  const all = ADAPTERS.map(adapter => adapter.value);

  it.each(all)('%s: asks nothing', async (value) => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const prompt = vi.spyOn(inquirer, 'prompt').mockRejectedValue(new Error('prompted'));
    const result = await buildDefaultAdapterSetup([value], 'zh-CN', { yes: true });
    expect(prompt).not.toHaveBeenCalled();
    expect(result.instances).toHaveLength(1);
    // Every reference it writes has a line in `.env` to fill in, and no identifier is left blank.
    const config = JSON.stringify(result.instances![0]!.config);
    for (const [, key] of config.matchAll(/\$\{([A-Z0-9_]+)\}/gu)) expect(result.envVars).toHaveProperty(key!);
    expect(config).not.toMatch(/"(?:id|platform|userId)":""/u);
  });

  it('lists the values to fill in', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = await buildDefaultAdapterSetup(['telegram', 'icqq'], 'zh-CN', { yes: true });
    expect(result.envVars).toMatchObject({ TELEGRAM_TOKEN: '', ICQQ_ACCOUNT: '' });
    expect(getAdapterSetupNotes(result)).toContain('启动前在 .env 中填写：TELEGRAM_TOKEN, ICQQ_ACCOUNT');
  });
});

describe('collectAdapterPluginConfigs', () => {
  it('maps instances to plugins.<instanceKey> config blocks', () => {
    const plugins = collectAdapterPluginConfigs({
      packages: ['@zhin.js/adapter-sandbox'],
      plugins: ['@zhin.js/adapter-sandbox'],
      instances: [{
        package: '@zhin.js/adapter-sandbox',
        instanceKey: 'sandbox',
        config: { endpoints: [{ id: 'sandbox-bot', owner: 'sandbox-user' }] },
      }],
      envVars: {},
    });

    expect(plugins).toEqual({
      sandbox: { endpoints: [{ id: 'sandbox-bot', owner: 'sandbox-user' }] },
    });
  });
});

describe('collectAdapterPluginManifest', () => {
  it('maps instances to package.json zhin.plugins entries', () => {
    const manifest = collectAdapterPluginManifest({
      packages: [],
      plugins: [],
      instances: [
        { package: '@zhin.js/adapter-sandbox', instanceKey: 'sandbox', config: {} },
        { package: '@zhin.js/adapter-telegram', instanceKey: 'telegram', config: {} },
      ],
      envVars: {},
    });

    expect(manifest).toEqual([
      { package: '@zhin.js/adapter-sandbox', instanceKey: 'sandbox' },
      { package: '@zhin.js/adapter-telegram', instanceKey: 'telegram' },
    ]);
  });
});

describe('getAdapterDependencies', () => {
  it('declares icqq protocol deps as application-level extraDeps', () => {
    const icqq = ADAPTERS.find(a => a.value === 'icqq');
    expect(icqq?.extraDeps).toEqual({
      '@icqqjs/icqq': 'latest',
      '@icqqjs/qqsign': 'latest',
    });
  });

  it('uses latest for @zhin.js adapters in user projects', () => {
    const deps = getAdapterDependencies({
      packages: ['@zhin.js/adapter-sandbox', '@zhin.js/adapter-telegram', '@icqqjs/icqq@latest'],
      plugins: [],
      instances: [],
      envVars: {},
    });

    expect(deps['@zhin.js/adapter-sandbox']).toBe('latest');
    expect(deps['@zhin.js/adapter-telegram']).toBe('latest');
    expect(deps['@icqqjs/icqq']).toBe('latest');
  });
});

describe('field-based adapters (line / wecom / weixin-ilink)', () => {
  const def = (value: string, fields: AdapterDefinition['fields']): AdapterDefinition => ({
    name: value,
    value,
    package: `@zhin.js/adapter-${value}`,
    plugin: `@zhin.js/adapter-${value}`,
    needsHttp: false,
    fields,
  });

  it('line：凭据进 endpoints[0]，webhookPath 留顶层', () => {
    const config = buildFieldBasedInstanceConfig(
      def('line', [
        { key: 'channelSecret', message: '' },
        { key: 'channelAccessToken', message: '' },
        { key: 'webhookPath', message: '', scope: 'shared' },
      ]),
      {
        channelSecret: '${LINE_CHANNEL_SECRET}',
        channelAccessToken: '${LINE_CHANNEL_ACCESS_TOKEN}',
        webhookPath: '/line/webhook',
      },
    );

    expect(config).toEqual({
      webhookPath: '/line/webhook',
      endpoints: [{
        id: 'line-bot',
        channelSecret: '${LINE_CHANNEL_SECRET}',
        channelAccessToken: '${LINE_CHANNEL_ACCESS_TOKEN}',
      }],
    });
  });

  it('wecom：四个凭据进 endpoints[0]，webhookPath 留顶层', () => {
    const config = buildFieldBasedInstanceConfig(
      def('wecom', [
        { key: 'corpId', message: '' },
        { key: 'agentSecret', message: '' },
        { key: 'token', message: '' },
        { key: 'encodingAESKey', message: '' },
        { key: 'webhookPath', message: '', scope: 'shared' },
      ]),
      {
        corpId: '${WECOM_CORP_ID}',
        agentSecret: '${WECOM_AGENT_SECRET}',
        token: '${WECOM_TOKEN}',
        encodingAESKey: '${WECOM_AES_KEY}',
        webhookPath: '/wecom/callback',
      },
    );

    expect(config).toEqual({
      webhookPath: '/wecom/callback',
      endpoints: [{
        id: 'wecom-bot',
        corpId: '${WECOM_CORP_ID}',
        agentSecret: '${WECOM_AGENT_SECRET}',
        token: '${WECOM_TOKEN}',
        encodingAESKey: '${WECOM_AES_KEY}',
      }],
    });
  });

  it('weixin-ilink：botToken 进 endpoints[0]', () => {
    const config = buildFieldBasedInstanceConfig(
      def('weixin-ilink', [{ key: 'botToken', message: '' }]),
      { botToken: '${WEIXIN_ILINK_TOKEN}' },
    );

    expect(config).toEqual({
      endpoints: [{ id: 'weixin-ilink-bot', botToken: '${WEIXIN_ILINK_TOKEN}' }],
    });
  });
});

describe('connection-aware configurers (napcat / onebot12 / milky / satori)', () => {
  it('napcat ws：connection 顶层，url/access_token 进 endpoints[0]', async () => {
    mockPrompt({
      connection: 'ws',
      endpointId: 'napcat-bot',
      url: 'ws://127.0.0.1:3001',
      accessToken: 'tok',
    });
    const ctx = configureCtx();
    const config = await configureNapcatBot(ctx);

    expect(config).toEqual({
      connection: 'ws',
      endpoints: [{ id: 'napcat-bot', url: 'ws://127.0.0.1:3001', access_token: '${NAPCAT_TOKEN}' }],
    });
    expect(ctx.envVars.NAPCAT_TOKEN).toBe('tok');
  });

  it('napcat http：http_url/post_path 进 endpoints[0]', async () => {
    mockPrompt({
      connection: 'http',
      endpointId: 'napcat-bot',
      http_url: 'http://127.0.0.1:3000',
      post_path: '/napcat/post',
      accessToken: '',
    });
    const ctx = configureCtx();
    const config = await configureNapcatBot(ctx);

    expect(config).toEqual({
      connection: 'http',
      endpoints: [{ id: 'napcat-bot', http_url: 'http://127.0.0.1:3000', post_path: '/napcat/post' }],
    });
    expect(ctx.envVars.NAPCAT_TOKEN).toBeUndefined();
  });

  it('onebot12 webhook：path/api_url 进 endpoints[0]', async () => {
    mockPrompt({
      connection: 'webhook',
      endpointId: 'ob12-bot',
      platform: 'qq',
      userId: '12345',
      path: '/onebot12/webhook',
      api_url: 'http://127.0.0.1:6700',
      accessToken: 'x',
    });
    const ctx = configureCtx();
    const config = await configureOneBot12Bot(ctx);

    expect(config).toEqual({
      connection: 'webhook',
      endpoints: [{
        id: 'ob12-bot',
        platform: 'qq',
        userId: '12345',
        path: '/onebot12/webhook',
        api_url: 'http://127.0.0.1:6700',
        access_token: '${ONEBOT12_ACCESS_TOKEN}',
      }],
    });
    expect(ctx.envVars.ONEBOT12_ACCESS_TOKEN).toBe('x');
  });

  it('milky ws：baseUrl 进 endpoints[0]，无 path', async () => {
    mockPrompt({
      connection: 'ws',
      endpointId: 'milky-bot',
      baseUrl: 'http://127.0.0.1:8080',
      accessToken: 'm',
    });
    const ctx = configureCtx();
    const config = await configureMilkyBot(ctx);

    expect(config).toEqual({
      connection: 'ws',
      endpoints: [{ id: 'milky-bot', baseUrl: 'http://127.0.0.1:8080', access_token: '${MILKY_ACCESS_TOKEN}' }],
    });
    expect(ctx.envVars.MILKY_ACCESS_TOKEN).toBe('m');
  });

  it('satori webhook：baseUrl/path/token 进 endpoints[0]', async () => {
    mockPrompt({
      connection: 'webhook',
      endpointId: 'satori-bot',
      platform: 'qq',
      userId: '12345',
      baseUrl: 'http://127.0.0.1:5140',
      path: '/satori/webhook',
      token: 't',
    });
    const ctx = configureCtx();
    const config = await configureSatoriBot(ctx);

    expect(config).toEqual({
      connection: 'webhook',
      endpoints: [{
        id: 'satori-bot',
        platform: 'qq',
        userId: '12345',
        baseUrl: 'http://127.0.0.1:5140',
        path: '/satori/webhook',
        token: '${SATORI_TOKEN}',
      }],
    });
    expect(ctx.envVars.SATORI_TOKEN).toBe('t');
  });
});

describe('confirmed target account configuration', () => {
  it('requires an application agentId separately from the WeCom secret', () => {
    const definition = ADAPTERS.find(adapter => adapter.value === 'wecom')!;
    expect(definition.fields.find(field => field.key === 'agentId')).toMatchObject({ required: true });
    expect(definition.fields.find(field => field.key === 'agentSecret')).toMatchObject({ required: true, type: 'password' });
  });
});
