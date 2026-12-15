import { describe, expect, it, vi } from 'vitest';
import { createEnvStore, envStoreToken } from '@zhin.js/runtime';
import { rootPluginId, type RuntimeSnapshot } from '@zhin.js/plugin-runtime';
import {
  hasAgentConfiguration,
  resolveCurrentEnvironment,
  resolveCurrentSnapshot,
  resolvePluginEnvironment,
  warnLiteralConfigSecrets,
  warnUnsetConfigEnvPlaceholders,
} from '../../src/instance/start-command.js';

describe('start command Agent configuration boundary', () => {
  it('does not load the optional Agent Host for explicitly disabled sections', () => {
    expect(hasAgentConfiguration({ ai: { enabled: false } })).toBe(false);
    expect(hasAgentConfiguration({ ai: { enabled: true } })).toBe(true);
    expect(hasAgentConfiguration({ assistant: {} })).toBe(true);
  });

  it.each(['workroom', 'workrooms', 'remoteAgents', 'remote_mesh', 'remoteMesh'])(
    'rejects removed ai.%s before the disabled-Agent short circuit',
    (legacyKey) => {
      expect(() => hasAgentConfiguration({
        ai: { enabled: false, [legacyKey]: {} },
      })).toThrow(`ai.${legacyKey}`);
    },
  );
});

describe('start command literal secret warning (ADR 0057)', () => {
  it('logs one warning listing literal secret paths from Host and Plugin schemas, never the values', () => {
    const warn = vi.fn();
    const tree = new Map<string, unknown>([
      ['root', { id: 'root', instanceKey: 'root', children: ['root/demo'] }],
      ['root/demo', { id: 'root/demo', instanceKey: 'demo', parent: 'root', children: [],
        configSchema: { type: 'object', properties: { signing: { type: 'string', 'x-zhin-secret': true } } } }],
    ]);
    warnLiteralConfigSecrets({
      configVersion: 2,
      plugins: { demo: 'demo-plugin' },
      http: { token: 'literal-http-value' },
      database: { password: '${DB_PASSWORD}' },
      demo: { signing: 'literal-signing-value', label: 'visible', appSecret: 'literal-fallback-value' },
    }, { root: 'root', tree } as never, '/project/zhin.config.yml', { warn });
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toContain('http.token');
    expect(message).toContain('demo.signing');
    expect(message).toContain('demo.appSecret');
    expect(message).toContain('zhin doctor --fix');
    expect(message).not.toMatch(/literal-.*-value|DB_PASSWORD|database\.password|visible/u);
  });

  it('stays silent when every secret is a ${VAR} reference', () => {
    const warn = vi.fn();
    warnLiteralConfigSecrets({ http: { token: '${HTTP_TOKEN}' } }, { root: 'root', tree: new Map() } as never, 'zhin.config.yml', { warn });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('start command unset ${VAR} warning (#1250)', () => {
  const document = {
    configVersion: 2,
    plugins: { qq: '@zhin.js/adapter-qq', rss: 'rss-plugin' },
    disable_plugins: ['qq'],
    http: { token: '${HTTP_TOKEN}' },
    qq: { appid: '${QQ_APPID}', secret: '${QQ_SECRET}' },
    rss: { key: '${RSS_KEY}' },
  };

  it('skips the configuration block of a plugin instance listed in disable_plugins', () => {
    const warn = vi.fn();
    warnUnsetConfigEnvPlaceholders(document, () => undefined, 'zhin.config.yml', { warn });
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toContain('${HTTP_TOKEN}');
    expect(message).toContain('${RSS_KEY}');
    expect(message).not.toMatch(/QQ_APPID|QQ_SECRET/u);
  });

  it('does not warn about references with a default', () => {
    const warn = vi.fn();
    warnUnsetConfigEnvPlaceholders({ http: { port: '${PORT:-8068}', token: '${HTTP_TOKEN:=}' }, x: { url: 'http://${HOST}/' } },
      () => undefined, 'zhin.config.yml', { warn });
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0]![0]);
    expect(message).toContain('${HOST}');
    expect(message).not.toMatch(/PORT|HTTP_TOKEN/u);
  });

  it('stays silent when only a disabled plugin references unset variables', () => {
    const warn = vi.fn();
    warnUnsetConfigEnvPlaceholders(document, name => (name === 'HTTP_TOKEN' || name === 'RSS_KEY' ? 'set' : undefined), 'zhin.config.yml', { warn });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('instance http config resolution (#1250)', () => {
  it('expands http once, exactly like the gateway and the CLI', async () => {
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { loadGatewayHttpConfig } = await import('@zhin.js/gateway/server');
    const { loadRuntimeEnvironmentLayers } = await import('@zhin.js/gateway/project');
    const { createConfigDocument } = await import('@zhin.js/runtime');
    const { resolveInstanceHttpConfig } = await import('../../src/instance/start-command.js');
    const root = await mkdtemp(join(tmpdir(), 'zhin-http-once-'));
    try {
      // `${B:-${C}}` with B unset expands to the text `${C}` (default up to the first `}`, then `}`);
      // a `.env` value containing `${X}` is a literal. A second pass would turn both into values.
      await writeFile(join(root, 'zhin.config.yml'),
        'configVersion: 2\nhttp:\n  token: "${HTTP_ONCE_TOKEN}"\n  base: "${HTTP_ONCE_B:-${HTTP_ONCE_C}}"\n');
      await writeFile(join(root, '.env'), 'HTTP_ONCE_TOKEN=lit${HTTP_ONCE_C}\nHTTP_ONCE_C=expanded-twice\n');
      const raw = (await createConfigDocument(join(root, 'zhin.config.yml')).read()).document;
      const layers = await loadRuntimeEnvironmentLayers(root, 'development');
      const instance = await resolveInstanceHttpConfig(raw, layers, 'development', root);
      const gateway = await loadGatewayHttpConfig(root, 'development');
      expect(instance).toEqual(gateway);
      expect(instance.token).toBe('lit${HTTP_ONCE_C}');
      expect(instance.apiBase).toBe('${HTTP_ONCE_C}');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('resolveCurrentEnvironment generation 0 handoff', () => {
  const runtimeEnv = Object.freeze({ name: 'development', mode: 'development', platform: 'node' } as const);

  it('returns hostEnvironment directly when generation === 0 without calling acquire()', () => {
    const hostEnvironment = createEnvStore(rootPluginId(), runtimeEnv, {});
    const acquire = vi.fn(() => {
      throw new Error('Cannot acquire generation 0 snapshot');
    });
    const result = resolveCurrentEnvironment(
      { snapshot: { generation: 0 }, snapshots: { acquire } },
      hostEnvironment,
    );
    expect(result).toBe(hostEnvironment);
    expect(acquire).not.toHaveBeenCalled();
  });

  it('acquires the published snapshot and returns its root EnvStore once generation >= 1', () => {
    const root = rootPluginId();
    const hostEnvironment = createEnvStore(root, runtimeEnv, {});
    const liveEnvironment = createEnvStore(root, runtimeEnv, {});
    const release = vi.fn();
    const snapshot = {
      generation: 1,
      root,
      tree: new Map(),
      config: new Map(),
      resources: new Map([[root, new Map<string, unknown>([[envStoreToken.id, liveEnvironment]])]]),
      capabilities: new Map(),
      projections: new Map(),
    } as unknown as RuntimeSnapshot;
    const acquire = vi.fn(() => ({ value: snapshot, release }));

    const result = resolveCurrentEnvironment(
      { snapshot: { generation: 1 }, snapshots: { acquire } },
      hostEnvironment,
    );
    expect(result).toBe(liveEnvironment);
    expect(acquire).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('resolveCurrentSnapshot returns runtime.snapshot directly on generation 0 and acquires on generation >= 1', () => {
    const gen0 = { generation: 0 } as unknown as RuntimeSnapshot;
    const acquireGen0 = vi.fn(() => {
      throw new Error('Cannot acquire generation 0 snapshot');
    });
    expect(resolveCurrentSnapshot({ snapshot: gen0, snapshots: { acquire: acquireGen0 } })).toBe(gen0);
    expect(acquireGen0).not.toHaveBeenCalled();

    const gen1 = { generation: 1 } as unknown as RuntimeSnapshot;
    const release = vi.fn();
    const acquireGen1 = vi.fn(() => ({ value: gen1, release }));
    expect(resolveCurrentSnapshot({ snapshot: gen1, snapshots: { acquire: acquireGen1 } })).toBe(gen1);
    expect(acquireGen1).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('resolvePluginEnvironment returns undefined on generation 0 and resolves plugin EnvStore on generation >= 1', () => {
    const acquireGen0 = vi.fn(() => {
      throw new Error('Cannot acquire generation 0 snapshot');
    });
    expect(resolvePluginEnvironment({ snapshot: { generation: 0 }, snapshots: { acquire: acquireGen0 } }, 'demo')).toBeUndefined();
    expect(acquireGen0).not.toHaveBeenCalled();

    const root = rootPluginId();
    const pluginId = `${root}/demo`;
    const pluginEnv = createEnvStore(pluginId as never, runtimeEnv, {});
    const release = vi.fn();
    const snapshot = {
      generation: 1,
      root,
      tree: new Map([
        [pluginId, { id: pluginId, parent: root, instanceKey: 'demo' }],
      ]),
      config: new Map(),
      resources: new Map([[pluginId, new Map<string, unknown>([[envStoreToken.id, pluginEnv]])]]),
      capabilities: new Map(),
      projections: new Map(),
    } as unknown as RuntimeSnapshot;
    const acquireGen1 = vi.fn(() => ({ value: snapshot, release }));

    expect(resolvePluginEnvironment({ snapshot: { generation: 1 }, snapshots: { acquire: acquireGen1 } }, 'demo')).toBe(pluginEnv);
    expect(acquireGen1).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });
});
