import { describe, expect, it, vi } from 'vitest';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { scaffoldDependencyRange } from '../../src/wizard/stack-version-ranges.js';
import {
  appendWizardEnvVars,
  applyAdaptersToConfig,
  applyDatabaseToConfig,
  applyWizardOptionsToConfig,
  buildRuntimeConfigDocument,
  collectWizardDependencies,
  collectWizardFeatures,
  mergeFeaturesIntoPackageJson, readAIPlanProposal,
  serializeRuntimeConfig,
} from '../../src/wizard/apply.js';
import { RECOMMENDED_AI_DEFAULTS } from '../../src/wizard/ai.js';
import type { AdapterSetupResult, InitOptions } from '../../src/wizard/types.js';

describe('apply wizard to config', () => {
  it('merges database, adapters, and ai into new runtime config format', () => {
    const config: Record<string, unknown> = { configVersion: 2, plugins: { example: './plugins/example' }, example: {} };
    const options: InitOptions = {
      database: { dialect: 'sqlite', filename: './data/bot.db', mode: 'wal' },
      adapters: {
        packages: ['@zhin.js/adapter-telegram'],
        plugins: ['@zhin.js/adapter-sandbox', '@zhin.js/adapter-telegram'],
        instances: [{
          package: '@zhin.js/adapter-telegram',
          instanceKey: 'telegram',
          config: { polling: true, endpoints: [{ id: 'tg', token: '${TELEGRAM_TOKEN}' }] },
        }],
        envVars: { TELEGRAM_TOKEN: 'x' },
      },
      ai: { enabled: true, agentProvider: 'ollama', providers: { ollama: { host: 'http://127.0.0.1:11434', models: ['chosen-model'] } } },
    };

    applyWizardOptionsToConfig(config, options);

    const plugins = config as Record<string, unknown>;
    expect(plugins.example).toEqual({});
    expect(plugins.telegram).toEqual({ polling: true, endpoints: [{ id: 'tg', token: '${TELEGRAM_TOKEN}' }] });
    expect(config.database).toEqual({ dialect: 'sqlite', filename: './data/bot.db', mode: 'wal' });
    expect(config.inbox).toBeUndefined();
    expect(config.ai).not.toHaveProperty('plan');
    expect(config.ai).not.toHaveProperty('defaultProvider');
  });

  it('keeps an existing ai section when AI is only switched on', () => {
    const ai = { enabled: false, access: { mode: 'whitelist', users: ['1'] }, agent: { execPreset: 'readonly' } };
    const config: Record<string, unknown> = { configVersion: 2, plugins: {}, ai };
    applyWizardOptionsToConfig(config, { ai: { enabled: true, ...RECOMMENDED_AI_DEFAULTS } });
    // No recommended default is added either: `agent.execSecurity: deny` would turn bash off here.
    expect(config.ai).toEqual({ ...ai, enabled: true });
  });

  it('writes the recommended defaults when the project has no ai settings', () => {
    for (const ai of [undefined, {}, { enabled: false }]) {
      const config: Record<string, unknown> = { configVersion: 2, plugins: {}, ...(ai ? { ai } : {}) };
      applyWizardOptionsToConfig(config, { ai: { enabled: true, ...RECOMMENDED_AI_DEFAULTS } });
      expect(config.ai).toMatchObject({ sessions: { useDatabase: true }, agent: { execSecurity: 'deny' } });
      expect(config.ai).not.toHaveProperty('enabled');
    }
  });

  it('replaces only the answered keys of an existing ai section after the interactive wizard', () => {
    const config: Record<string, unknown> = { configVersion: 2, plugins: {}, ai: {
      access: { mode: 'closed' }, sessions: { maxHistory: 7 }, mcpServers: [{ name: 'mine' }],
      agent: { execSecurity: 'deny', execAllowlist: ['git status'] }, trigger: { timeout: 5, prefixes: ['ai'] },
    } };
    applyWizardOptionsToConfig(config, { ai: {
      enabled: true, answered: true, ...RECOMMENDED_AI_DEFAULTS, memoryMcp: true, mcpServers: [],
      agent: { execSecurity: 'allowlist', execPreset: 'development', execAllowlist: [], phaseTrace: false },
      trigger: { respondToAt: true, respondToPrivate: false, prefixes: ['#'], ignorePrefixes: ['/'], timeout: 60_000 },
    } });
    expect(config.ai).toEqual({
      access: { mode: 'closed' }, sessions: { maxHistory: 7 }, mcpServers: [{ name: 'mine' }], memoryMcp: true,
      agent: { execSecurity: 'allowlist', execPreset: 'development', phaseTrace: false, execAllowlist: ['git status'] },
      trigger: { respondToAt: true, respondToPrivate: false, prefixes: ['#'], timeout: 5 },
    });
  });

  it('rejects legacy list-form plugins instead of migrating them during setup', () => {
    const config: Record<string, unknown> = { plugins: ['@zhin.js/adapter-sandbox'] };
    expect(() => applyAdaptersToConfig(config, {
      packages: [],
      plugins: [],
      instances: [],
      envVars: {},
    })).toThrow(/configVersion must be 2/);
    expect(config.plugins).toEqual(['@zhin.js/adapter-sandbox']);
  });
});

describe('applyDatabaseToConfig', () => {
  it('keeps sqlite config as-is', () => {
    const config: Record<string, unknown> = {};
    applyDatabaseToConfig(config, { dialect: 'sqlite', filename: './data/bot.db', mode: 'wal' });
    expect(config.database).toEqual({ dialect: 'sqlite', filename: './data/bot.db', mode: 'wal' });
  });

  it('references env vars instead of writing plaintext passwords for mysql', () => {
    const config: Record<string, unknown> = {};
    applyDatabaseToConfig(config, {
      dialect: 'mysql',
      host: 'db.internal',
      port: 3306,
      user: 'root',
      password: 'super-secret',
      database: 'zhin_bot',
    });
    expect(config.database).toEqual({
      dialect: 'mysql',
      host: '${DB_HOST}',
      port: '${DB_PORT}',
      user: '${DB_USER}',
      password: '${DB_PASSWORD}',
      database: '${DB_DATABASE}',
    });
    expect(JSON.stringify(config)).not.toContain('super-secret');
    expect(JSON.stringify(config)).not.toContain('db.internal');
  });
});

describe('appendWizardEnvVars', () => {
  it('accepts AI enabled without a provider and writes no plan proposal', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zhin-wizard-env-'));
    try {
      await appendWizardEnvVars(dir, undefined, { enabled: true });
      expect(await fs.pathExists(path.join(dir, 'ai.plan.yml'))).toBe(false);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('writes database/adapter/ai env vars and is idempotent per KEY', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zhin-wizard-env-'));
    try {
      await fs.writeFile(path.join(dir, '.env'), '# HTTP 服务配置\nHTTP_TOKEN=tok\n');
      const database = {
        dialect: 'mysql',
        host: 'localhost',
        port: 3306,
        user: 'root',
        password: 'p#ss',
        database: 'zhin_bot',
      } as const;
      const adapters = {
        packages: [],
        plugins: [],
        instances: [],
        envVars: { TELEGRAM_TOKEN: 'tok #1' },
      };
      const ai = {
        enabled: true,
        agentProvider: 'openai',
        providers: { openai: { apiKey: '${AI_API_KEY}', __envApiKey: 'sk-real key', models: ['explicit-model'] } },
      } as never;

      await appendWizardEnvVars(dir, adapters, ai, database);
      const first = await fs.readFile(path.join(dir, '.env'), 'utf-8');
      expect(first).toContain('HTTP_TOKEN=tok');
      expect(first).toContain('DB_PASSWORD="p#ss"');
      expect(first).toContain('TELEGRAM_TOKEN="tok #1"');
      expect(first).toContain('AI_API_KEY="sk-real key"');

      // 重复运行：同 KEY 覆盖，不产生重复行；新值生效
      await appendWizardEnvVars(dir, { ...adapters, envVars: { TELEGRAM_TOKEN: 'tok-2' } }, ai, database);
      const second = await fs.readFile(path.join(dir, '.env'), 'utf-8');
      expect(second).toContain('TELEGRAM_TOKEN=tok-2');
      expect(second).not.toContain('tok #1');
      expect(second.split('DB_PASSWORD=')).toHaveLength(2);
      expect(second.split('AI_API_KEY=')).toHaveLength(2);
    } finally {
      await fs.remove(dir);
    }
  });
});

describe('buildRuntimeConfigDocument', () => {
  const options: InitOptions = {
    httpToken: 'token',
    database: { dialect: 'sqlite', filename: './data/bot.db', mode: 'wal' },
    adapters: {
      packages: ['@zhin.js/adapter-sandbox'],
      plugins: ['@zhin.js/adapter-sandbox'],
      instances: [{
        package: '@zhin.js/adapter-sandbox',
        instanceKey: 'sandbox',
        config: { endpoints: [{ id: 'sandbox-bot', owner: 'sandbox-user' }] },
      }],
      envVars: {},
    },
    ai: { enabled: false },
  };

  it('emits top-level http/database and plugins.<instanceKey> blocks', () => {
    const doc = buildRuntimeConfigDocument(options);

    expect(doc.http).toMatchObject({ token: '${HTTP_TOKEN}', port: 8068, base: '/api' });
    expect((doc.http as { corsOrigins: string[] }).corsOrigins).toContain('https://console.zhin.dev');
    expect(doc.database).toEqual({ dialect: 'sqlite', filename: './data/bot.db', mode: 'wal' });
    expect(doc.configVersion).toBe(2);
    expect(doc.plugins).toEqual({ sandbox: '@zhin.js/adapter-sandbox' });
    expect(doc.sandbox).toEqual({ endpoints: [{ id: 'sandbox-bot', owner: 'sandbox-user' }] });
    // runtime config-composer 不接受的顶层键不得出现
    expect(doc).not.toHaveProperty('endpoints');
    expect(doc).not.toHaveProperty('inbox');
  });

  it('serializes to the Runtime-supported YAML and JSON formats', () => {
    const doc = buildRuntimeConfigDocument(options);
    expect(serializeRuntimeConfig(doc, 'yaml')).toContain('plugins:');
    expect(JSON.parse(serializeRuntimeConfig(doc, 'json')).plugins.sandbox).toBeDefined();
  });

  it('writes ai section only when enabled', () => {
    const aiOptions: InitOptions = {
      ...options,
      ai: { enabled: true, agentProvider: 'ollama', providers: { ollama: { host: 'http://127.0.0.1:11434', models: ['chosen-model'] } } },
    };
    const doc = buildRuntimeConfigDocument(aiOptions);
    expect(doc.ai).toBeDefined();
    expect(doc.ai).not.toHaveProperty('plan');
    expect(buildRuntimeConfigDocument(options)).not.toHaveProperty('ai');
  });
});

describe('applyAdaptersToConfig', () => {
  const sandboxResult = (endpoints: unknown[]): AdapterSetupResult => ({
    packages: ['@zhin.js/adapter-sandbox'],
    plugins: ['@zhin.js/adapter-sandbox'],
    instances: [{
      package: '@zhin.js/adapter-sandbox',
      instanceKey: 'sandbox',
      config: { endpoints },
    }],
    envVars: {},
  });

  it('rerun keeps manually added endpoints and other instance-level keys', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const config: Record<string, unknown> = {
        configVersion: 2, plugins: { sandbox: '@zhin.js/adapter-sandbox' },
          sandbox: {
            commandPrefix: '/',
            endpoints: [
              { id: 'sandbox-bot', owner: 'sandbox-user' },
              { id: 'manual-bot', owner: 'someone-else' },
            ],
          },
      };

      applyAdaptersToConfig(config, sandboxResult([
        { id: 'sandbox-bot', owner: 'sandbox-user' },
      ]));

      const plugins = config as Record<string, Record<string, unknown>>;
      expect(plugins.sandbox.commandPrefix).toBe('/');
      expect(plugins.sandbox.endpoints).toEqual([
        { id: 'sandbox-bot', owner: 'sandbox-user' },
        { id: 'manual-bot', owner: 'someone-else' },
      ]);
    } finally {
      warn.mockRestore();
    }
  });

  it('wizard result wins on endpoint id conflicts and warns about dropped entries', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const config: Record<string, unknown> = {
        configVersion: 2, plugins: { sandbox: '@zhin.js/adapter-sandbox' },
          sandbox: {
            endpoints: [{ id: 'sandbox-bot', owner: 'stale-owner' }],
          },
      };

      applyAdaptersToConfig(config, sandboxResult([
        { id: 'sandbox-bot', owner: 'sandbox-user' },
      ]));

      const plugins = config as Record<string, Record<string, unknown>>;
      expect(plugins.sandbox.endpoints).toEqual([
        { id: 'sandbox-bot', owner: 'sandbox-user' },
      ]);
      expect(warn).toHaveBeenCalledOnce();
      expect(String(warn.mock.calls[0]?.[0])).toContain('sandbox-bot');
    } finally {
      warn.mockRestore();
    }
  });

  it('adds new instances without touching existing ones', () => {
    const config: Record<string, unknown> = {
      configVersion: 2, plugins: { telegram: '@zhin.js/adapter-telegram' }, telegram: { polling: true },
    };

    applyAdaptersToConfig(config, sandboxResult([{ id: 'sandbox-bot' }]));

    const plugins = config as Record<string, unknown>;
    expect(plugins.telegram).toEqual({ polling: true });
    expect(plugins.sandbox).toEqual({ endpoints: [{ id: 'sandbox-bot' }] });
  });
});

describe('collectWizardDependencies / collectWizardFeatures', () => {
  it('adds Agent authoring Feature dependencies and entries when AI is enabled', () => {
    const ai = {
      enabled: true,
      agentProvider: 'ollama',
      providers: { ollama: { host: 'http://127.0.0.1:11434', models: ['chosen-model'] } },
    };

    const deps = collectWizardDependencies({ ai });
    expect(deps['@zhin.js/agent']).toBe(scaffoldDependencyRange('@zhin.js/agent'));
    expect(deps['@zhin.js/agent']).not.toBe('latest');
    expect(deps['@zhin.js/tool']).toBe(scaffoldDependencyRange('@zhin.js/tool'));
    expect(deps['@zhin.js/tool']).not.toBe('latest');
    expect(deps).not.toHaveProperty('@zhin.js/prompt-section');
    expect(collectWizardFeatures({ ai })).toEqual([
      { package: '@zhin.js/tool', api: '^1.1.0' },
      { package: '@zhin.js/agent', feature: 'prompt-section', api: '^1.0.0' },
    ]);
  });

  it('does not add @zhin.js/tool when AI is disabled', () => {
    const deps = collectWizardDependencies({ ai: { enabled: false } });
    expect(deps).not.toHaveProperty('@zhin.js/tool');
    expect(deps).not.toHaveProperty('@zhin.js/prompt-section');
    expect(deps).not.toHaveProperty('@zhin.js/agent');
    expect(collectWizardFeatures({ ai: { enabled: false } })).toEqual([]);
  });

  it('adds the selected network database driver for existing projects', () => {
    expect(collectWizardDependencies({ database: { dialect: 'pg' } })).toMatchObject({
      pg: '^8.22.0',
    });
    expect(collectWizardDependencies({ database: { dialect: 'sqlite' } })).not.toHaveProperty('sqlite');
  });
});

describe('mergeFeaturesIntoPackageJson', () => {
  it('merges feature entries into zhin.features idempotently', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zhin-wizard-features-'));
    try {
      await fs.writeJson(path.join(dir, 'package.json'), {
        name: 'bot',
        zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts', features: [] },
      });

      const changed = await mergeFeaturesIntoPackageJson(dir, [{ package: '@zhin.js/tool', api: '^1.0.0' }]);
      expect(changed).toBe(true);
      let pkg = await fs.readJson(path.join(dir, 'package.json'));
      expect(pkg.zhin.features).toEqual([{ package: '@zhin.js/tool', api: '^1.0.0' }]);

      // 重复运行不重复追加
      expect(await mergeFeaturesIntoPackageJson(dir, [{ package: '@zhin.js/tool', api: '^1.0.0' }])).toBe(false);
      pkg = await fs.readJson(path.join(dir, 'package.json'));
      expect(pkg.zhin.features).toHaveLength(1);
    } finally {
      await fs.remove(dir);
    }
  });
});


it('writes a separate import proposal, preserving unrelated resource declarations and keeping models out of startup config', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zhin-plan-proposal-'));
  try {
    await fs.writeFile(path.join(root, 'ai.plan.yml'), 'version: 1\nservices:\n  preserved:\n    driver: custom\n');
    const ai = { enabled: true, agentProvider: 'ollama', providers: { ollama: { host: 'http://localhost:11434', models: ['explicit-model'] } } };
    await appendWizardEnvVars(root, undefined, ai);
    expect(await readAIPlanProposal(root)).toMatchObject({ version: 1, services: { preserved: { driver: 'custom' }, ollama: { driver: 'ollama' } }, purposes: { chat: { profile: 'ollama:explicit-model' } } });
    expect(buildRuntimeConfigDocument({ ai }).ai).not.toHaveProperty('plan');
  } finally { await fs.remove(root); }
});
