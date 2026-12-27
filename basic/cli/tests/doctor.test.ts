import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyConsoleConfigFixes, diagnoseConsoleConfig } from 'create-zhin-app/wizard';
import { formatDateTime } from '@zhin.js/kernel';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFailureSummary } from '../src/commands/doctor.js';
import { findMissingEndpointFields, loadPluginSchemaJson } from '../src/utils/adapter-endpoints-check.js';

// Built at run time so the source has no literal import of the removed subpath (check:agent-tool-authoring-boundaries).
const REMOVED_TOOLS_SUBPATH = ['@zhin.js', 'agent', 'tools'].join('/');

vi.mock('child_process', async importOriginal => ({
  ...await importOriginal<typeof import('child_process')>(),
  exec: (_command: string, callback: (error: null, result: { stdout: string; stderr: string }) => void) => callback(null, { stdout: '9.0.0', stderr: '' }),
}));

// The project's running gateway, as `zhin doctor` sees it over .zhin/gateway.sock (none by default).
const runningGateway = vi.hoisted(() => ({ current: undefined as undefined | Record<string, unknown> }));
vi.mock('../src/utils/gateway.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/utils/gateway.js')>(),
  probeGateway: async () => runningGateway.current,
}));

// Runtime state read over the gateway socket (#1250); unavailable unless a test sets it.
const runtime = vi.hoisted(() => ({ current: undefined as undefined | Record<string, unknown> }));
vi.mock('../src/utils/runtime-state.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/utils/runtime-state.js')>();
  return { ...actual, readRuntimeState: async () => runtime.current ?? actual.runtimeStateUnavailable('测试中未连接') };
});

async function runDoctor(setup: (directory: string) => void, flags: string[] = []): Promise<{ output: string; directory: string }> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-run-'));
  const cwd = vi.spyOn(process, 'cwd').mockReturnValue(directory);
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('doctor exited'); });
  const previous = process.env.HTTP_TOKEN;
  delete process.env.HTTP_TOKEN;
  try {
    fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'doctor-run', private: true, dependencies: { 'zhin.js': '^1.0.0' } }));
    setup(directory);
    const { doctorCommand } = await import('../src/commands/doctor.js');
    await doctorCommand.parseAsync(['node', 'zhin', ...flags]).catch(() => {});
    return { output: log.mock.calls.map(args => args.join(' ')).join('\n'), directory };
  } finally {
    if (previous === undefined) delete process.env.HTTP_TOKEN;
    else process.env.HTTP_TOKEN = previous;
    cwd.mockRestore();
    log.mockRestore();
    exit.mockRestore();
  }
}

const gatewayInfo = (consoleInitialized: boolean) => ({
  gateway: { pid: 4242, ports: [8068], origins: ['http://127.0.0.1:8068'], socket: '.zhin/gateway.sock', startedAt: Date.now(), version: '1.2.0', mode: 'daemon', args: [] },
  instance: { state: 'running' },
  consoleInitialized,
});

describe('doctor with the project gateway running (#1250)', () => {
  afterEach(() => { runningGateway.current = undefined; });

  it('reports the HTTP port held by this project\'s gateway as ok, not as a conflict to kill', async () => {
    runningGateway.current = gatewayInfo(true);
    const { output, directory } = await runDoctor(() => {});
    try {
      expect(output).toContain('端口 8068: 由本项目的管理网关监听（pid 4242）');
      expect(output).not.toContain('kill <pid>');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('says which plugin keeps the instance from starting', async () => {
    const info = gatewayInfo(true);
    runningGateway.current = { ...info, instance: { ...info.instance, state: 'backoff', lastFailure: {
      reason: 'exit', message: 'Instance exited unexpectedly (code 1)', at: 0, exitCode: 1, signal: null,
      logTail: ['Error: boom', '    at setup (plugin.ts:1:1)', 'zhin: 插件 badplug 启动失败：boom', '可以先停用它再启动：zhin disable badplug'],
    } } };
    const { output, directory } = await runDoctor(() => {});
    try {
      expect(output).toContain('实例：backoff\n    zhin: 插件 badplug 启动失败：boom\n    可以先停用它再启动：zhin disable badplug');
      expect(output).not.toContain('at setup');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('does not blame a start failure of an earlier run, and keeps the hint of a long one', () => {
    const line = 'zhin: 插件 badplug 启动失败：boom';
    expect(startFailureSummary({ logTail: [line, '[2026-12-25 06:50:33.352][INFO] [setup] ready'] }, 'backoff')).toBe('');
    const long = startFailureSummary({ logTail: [line, ...Array.from({ length: 20 }, (_, i) => `- issue ${i}`), 'zhin disable badplug'] }, 'crashed');
    expect(long).toContain('zhin disable badplug');
    expect(long.split('\n')).toHaveLength(9);
  });

  it('still warns when the port is taken but the gateway listens elsewhere', async () => {
    runningGateway.current = { ...gatewayInfo(true), gateway: { ...gatewayInfo(true).gateway, ports: [9000] } };
    const { output, directory } = await runDoctor(() => {});
    try {
      expect(output).toContain('端口 8068: 已被占用');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it.each([
    ['running gateway', () => { runningGateway.current = gatewayInfo(true); }],
    ['offline marker', (directory: string) => {
      fs.mkdirSync(path.join(directory, '.zhin'), { recursive: true });
      fs.writeFileSync(path.join(directory, '.zhin', 'console-iam.initialized'), '1\n');
    }],
  ])('only notes a weak HTTP_TOKEN once the Console is initialized (%s), and --fix leaves it alone', async (_label, arrange) => {
    const env = 'HTTP_TOKEN=change-me\n';
    const { output, directory } = await runDoctor(dir => { arrange(dir); fs.writeFileSync(path.join(dir, '.env'), env); });
    try {
      expect(output).toContain('HTTP_TOKEN: Console 已初始化：初始化后此令牌一律被拒绝，可从 .env 删除 HTTP_TOKEN');
      expect(output).not.toContain('弱值');
      await runDoctor(dir => { arrange(dir); fs.writeFileSync(path.join(dir, '.env'), env); }, ['--fix']).then(run => {
        expect(fs.readFileSync(path.join(run.directory, '.env'), 'utf8')).toBe(env);
        fs.rmSync(run.directory, { recursive: true, force: true });
      });
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('keeps warning about a weak HTTP_TOKEN while the Console is not initialized', async () => {
    runningGateway.current = gatewayInfo(false);
    const { output, directory } = await runDoctor(dir => fs.writeFileSync(path.join(dir, '.env'), 'HTTP_TOKEN=change-me\n'));
    try {
      expect(output).toContain('弱值');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
});

describe('doctor Sandbox 首跑 diagnostics', () => {
  it('reports ok (no false warn) on a fresh minimal project where @zhin.js/adapter-sandbox is not installed', async () => {
    const { output, directory } = await runDoctor(dir => {
      fs.writeFileSync(path.join(dir, 'zhin.config.json'), JSON.stringify({
        configVersion: 2,
        plugins: {},
        http: { token: '${HTTP_TOKEN}', corsOrigins: ['https://console.zhin.dev'] },
      }));
    });
    try {
      expect(output).toContain('✅ Sandbox 首跑: 未安装 @zhin.js/adapter-sandbox（最小模板默认不预装，如需本地沙盒试聊可运行 zhin install @zhin.js/adapter-sandbox）');
      expect(output).not.toContain('⚠️ Sandbox 首跑');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('reports warn with fix hint when @zhin.js/adapter-sandbox is installed in package.json but not enabled in config', async () => {
    const { output, directory } = await runDoctor(dir => {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
        name: 'doctor-sandbox-disabled',
        private: true,
        dependencies: { 'zhin.js': '^1.0.0', '@zhin.js/adapter-sandbox': '^1.0.0' },
      }));
      fs.writeFileSync(path.join(dir, 'zhin.config.json'), JSON.stringify({
        configVersion: 2,
        plugins: {},
        http: { token: '${HTTP_TOKEN}', corsOrigins: ['https://console.zhin.dev'] },
      }));
    });
    try {
      expect(output).toContain('⚠️ Sandbox 首跑: 未启用 @zhin.js/adapter-sandbox，首跑沙盒页不可用');
      expect(output).toContain('zhin doctor --fix');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
});

describe('doctor console diagnostics', () => {
  it.each([
    ['--upgrade-l4 --fix', ['--upgrade-l4', '--fix']],
    ['--fix', ['--fix']],
  ])('writes release ranges, not latest, for missing AI dependencies (%s)', async (_label, flags) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-fix-ranges-'));
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(directory);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('doctor exited'); });
    try {
      fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({
        name: 'doctor-fix-ranges', private: true, dependencies: { 'zhin.js': '^1.0.0' },
      }));
      fs.writeFileSync(path.join(directory, 'zhin.config.json'), JSON.stringify({
        configVersion: 2, plugins: { sandbox: '@zhin.js/adapter-sandbox' }, sandbox: {},
        http: { token: 'test-token', corsOrigins: ['https://console.zhin.dev'] },
        ai: { enabled: true, providers: { ollama: { sdk: 'ollama', host: 'http://127.0.0.1:11434' } } },
      }));
      const { doctorCommand } = await import('../src/commands/doctor.js');
      await doctorCommand.parseAsync(['node', 'zhin', ...flags]).catch(() => {});

      const pkg = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
      const written = Object.entries(pkg.dependencies as Record<string, string>);
      expect(written.some(([name]) => name === '@zhin.js/agent')).toBe(true);
      expect(pkg.dependencies['@zhin.js/agent']).toMatch(/^\^\d+\.\d+\.\d+/u);
      expect(written.filter(([, range]) => range === 'latest')).toEqual([]);
    } finally {
      cwd.mockRestore();
      log.mockRestore();
      exit.mockRestore();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each([false, true])('keeps Console and Sandbox diagnostics when package.json is malformed (decisions: %s)', async decisions => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-malformed-package-'));
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(directory);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('doctor exited'); });
    try {
      fs.writeFileSync(path.join(directory, 'package.json'), '{ invalid json');
      fs.writeFileSync(path.join(directory, 'zhin.config.json'), JSON.stringify({
        configVersion: 2, plugins: {sandbox: '@zhin.js/adapter-sandbox'}, sandbox: {},
        http: { token: 'test-token', corsOrigins: ['https://console.zhin.dev'] },
        ...(decisions ? { ai: { decisions: { provider: 'root/typesafe', skills: { mode: 'off' } } } } : {}),
      }));
      const { doctorCommand } = await import('../src/commands/doctor.js');
      await expect(doctorCommand.parseAsync(['node', 'zhin'])).rejects.toThrow('doctor exited');
      const output = log.mock.calls.map(args => args.join(' ')).join('\n');
      expect(output).toContain('Sandbox 插件已启用');
      expect(output).toContain('CORS 已配置');
      expect(output).toContain('package.json');
      expect(output).not.toContain('无法读取配置以检查 Console');
      if (decisions) expect(output).toContain('无法读取 package.json 以检查决策插件绑定');
    } finally {
      cwd.mockRestore();
      log.mockRestore();
      exit.mockRestore();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('--fix writes a random bootstrap token, never a fixed one', async () => {
    const tokens: string[] = [];
    for (const existingEnv of [undefined, '# keep me\nOTHER=1']) {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-fix-token-'));
      const cwd = vi.spyOn(process, 'cwd').mockReturnValue(directory);
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('doctor exited'); });
      const previous = process.env.HTTP_TOKEN;
      delete process.env.HTTP_TOKEN;
      try {
        fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'doctor-fix-token', private: true, dependencies: { 'zhin.js': '^1.0.0' } }));
        if (existingEnv !== undefined) fs.writeFileSync(path.join(directory, '.env'), existingEnv);
        const { doctorCommand } = await import('../src/commands/doctor.js');
        await doctorCommand.parseAsync(['node', 'zhin', '--fix']).catch(() => {});
        const env = fs.readFileSync(path.join(directory, '.env'), 'utf8');
        if (existingEnv !== undefined) expect(env.startsWith(existingEnv)).toBe(true);
        const token = /^HTTP_TOKEN=(\S+)$/mu.exec(env)?.[1];
        expect(token).toMatch(/^[\w-]{43}$/u);
        expect(env).not.toContain('zhin-local-token');
        tokens.push(token!);
        const output = log.mock.calls.map(args => args.join(' ')).join('\n');
        expect(output).toContain('仅在创建首个所有者之前有效');
        expect(output).not.toContain('Console/API 无法鉴权');
      } finally {
        if (previous === undefined) delete process.env.HTTP_TOKEN;
        else process.env.HTTP_TOKEN = previous;
        cwd.mockRestore();
        log.mockRestore();
        exit.mockRestore();
        fs.rmSync(directory, { recursive: true, force: true });
      }
    }
    expect(tokens[0]).not.toBe(tokens[1]);
  });

  it('reads HTTP_TOKEN per line only, flags weak values, and --fix replaces them with mode 0600', async () => {
    const { isWeakBootstrapToken, readEnvValue } = await import('../src/commands/doctor.js');
    // An empty value never borrows the next line.
    expect(readEnvValue('HTTP_TOKEN=\nOTHER=x\n', 'HTTP_TOKEN')).toBeUndefined();
    expect(readEnvValue('HTTP_TOKEN=   \nOTHER=x', 'HTTP_TOKEN')).toBeUndefined();
    expect(readEnvValue('export HTTP_TOKEN="abc def"', 'HTTP_TOKEN')).toBe('abc def');
    expect(readEnvValue('HTTP_TOKEN=abc # note', 'HTTP_TOKEN')).toBe('abc');
    for (const value of ['change-me', 'change-me-please-now-1234', 'zhin-local-token', 'zhin-demo', 'short']) {
      expect(isWeakBootstrapToken(value), value).toBe(true);
    }
    expect(isWeakBootstrapToken('Hk3m9x_QwZr7Lp2V5tYb8NcA')).toBe(false);

    for (const existingEnv of ['HTTP_TOKEN=\nOTHER=1\n', '# keep\nHTTP_TOKEN=change-me\nOTHER=1\n', 'HTTP_TOKEN=zhin-local-token\n']) {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-weak-token-'));
      const cwd = vi.spyOn(process, 'cwd').mockReturnValue(directory);
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('doctor exited'); });
      const previous = process.env.HTTP_TOKEN;
      delete process.env.HTTP_TOKEN;
      try {
        fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'doctor-weak-token', private: true, dependencies: { 'zhin.js': '^1.0.0' } }));
        fs.writeFileSync(path.join(directory, '.env'), existingEnv, { mode: 0o644 });
        const { doctorCommand } = await import('../src/commands/doctor.js');
        // Without --fix: warned, nothing written.
        await doctorCommand.parseAsync(['node', 'zhin']).catch(() => {});
        expect(fs.readFileSync(path.join(directory, '.env'), 'utf8')).toBe(existingEnv);
        if (existingEnv.includes('change-me') || existingEnv.includes('zhin-local')) {
          expect(log.mock.calls.map(args => args.join(' ')).join('\n')).toContain('弱值');
        }
        await doctorCommand.parseAsync(['node', 'zhin', '--fix']).catch(() => {});
        const env = fs.readFileSync(path.join(directory, '.env'), 'utf8');
        const token = readEnvValue(env, 'HTTP_TOKEN');
        expect(token, existingEnv).toMatch(/^[\w-]{43}$/u);
        expect(env).toContain('OTHER=1'.repeat(existingEnv.includes('OTHER') ? 1 : 0));
        expect(env).not.toMatch(/change-me|zhin-local-token/u);
        if (process.platform !== 'win32') expect(fs.statSync(path.join(directory, '.env')).mode & 0o777).toBe(0o600);
      } finally {
        if (previous === undefined) delete process.env.HTTP_TOKEN;
        else process.env.HTTP_TOKEN = previous;
        cwd.mockRestore();
        log.mockRestore();
        exit.mockRestore();
        fs.rmSync(directory, { recursive: true, force: true });
      }
    }
  });

  it('reports literal secrets by path and --fix moves them into .env as ${ZHIN_…} references (ADR 0057)', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-literal-secrets-'));
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(directory);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('doctor exited'); });
    try {
      fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'doctor-literal-secrets', private: true, dependencies: { 'zhin.js': '^1.0.0' } }));
      fs.writeFileSync(path.join(directory, '.env'), 'HTTP_TOKEN=Hk3m9x_QwZr7Lp2V5tYb8NcAqq11zz\n');
      fs.writeFileSync(path.join(directory, 'zhin.config.yml'), [
        'configVersion: 2', 'plugins:', '  sandbox: "@zhin.js/adapter-sandbox"', 'sandbox: {}',
        'http:', '  token: ${HTTP_TOKEN}', '  corsOrigins:', '    - https://console.zhin.dev',
        'database:', '  dialect: pg', '  password: literal-db-password', '',
      ].join('\n'));
      const { doctorCommand } = await import('../src/commands/doctor.js');
      await doctorCommand.parseAsync(['node', 'zhin']).catch(() => {});
      const report = log.mock.calls.map(args => args.join(' ')).join('\n');
      expect(report).toContain('database.password');
      expect(report).not.toContain('literal-db-password');
      expect(fs.readFileSync(path.join(directory, 'zhin.config.yml'), 'utf8')).toContain('literal-db-password');

      log.mockClear();
      await doctorCommand.parseAsync(['node', 'zhin', '--fix']).catch(() => {});
      const config = fs.readFileSync(path.join(directory, 'zhin.config.yml'), 'utf8');
      expect(config).toContain('password: ${ZHIN_DATABASE_PASSWORD}');
      expect(config).not.toContain('literal-db-password');
      const env = fs.readFileSync(path.join(directory, '.env'), 'utf8');
      expect(env).toContain("ZHIN_DATABASE_PASSWORD='literal-db-password'");
      expect(env).toContain('HTTP_TOKEN=Hk3m9x_QwZr7Lp2V5tYb8NcAqq11zz');
      expect(log.mock.calls.map(args => args.join(' ')).join('\n')).not.toContain('literal-db-password');

      await doctorCommand.parseAsync(['node', 'zhin', '--fix']).catch(() => {});
      expect(fs.readFileSync(path.join(directory, '.env'), 'utf8')).toBe(env);
    } finally {
      cwd.mockRestore();
      log.mockRestore();
      exit.mockRestore();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('detects missing Sandbox, CORS, and token config', () => {
    const diagnosis = diagnoseConsoleConfig({ configVersion: 2, plugins: {example: 'example'}, example: {}, http: {} });

    expect(diagnosis.missingSandboxPlugin).toBe(true);
    expect(diagnosis.missingConsoleOrigin).toBe(true);
    expect(diagnosis.missingHttpToken).toBe(true);
  });

  it('fills first-run Console and Sandbox config without dropping existing plugins', () => {
    const config: Record<string, unknown> = {
      configVersion: 2, plugins: {example: 'example'}, example: {},
      http: { port: 8086 },
    };

    const changed = applyConsoleConfigFixes(config);
    const diagnosis = diagnoseConsoleConfig(config);

    expect(changed).toBe(true);
    expect(config.plugins).toEqual({example: 'example', sandbox: '@zhin.js/adapter-sandbox'});
    expect(config.http).toMatchObject({
      port: 8086,
      token: '${HTTP_TOKEN}',
      corsOrigins: ['https://console.zhin.dev'],
    });
    expect(diagnosis).toEqual({
      missingSandboxPlugin: false,
      missingConsoleOrigin: false,
      missingHttpToken: false,
    });
  });

  it('does not rewrite already healthy config', () => {
    const config: Record<string, unknown> = {
      configVersion: 2, plugins: {sandbox: '@zhin.js/adapter-sandbox'}, sandbox: {},
      http: { token: '${HTTP_TOKEN}', corsOrigins: ['https://console.zhin.dev'] },
    };

    expect(applyConsoleConfigFixes(config)).toBe(false);
  });

  it('does not repair legacy list-form plugins in the normal doctor path', () => {
    const config: Record<string, unknown> = { plugins: ['@zhin.js/adapter-sandbox'] };
    expect(() => applyConsoleConfigFixes(config))
      .toThrow(/configVersion/);
  });
});

describe('doctor adapter endpoints check', () => {
  const qqSchema = {
    properties: {
      endpoints: {
        items: { required: ['name', 'appid', 'secret'] },
      },
    },
  };

  it('指出 endpoint 缺少的必填字段（如 QQ 缺 appid）', () => {
    const issues = findMissingEndpointFields(qqSchema, {
      endpoints: [{ name: 'zhin', secret: 's' }],
    });

    expect(issues).toEqual([{ endpoint: 'zhin', missing: ['appid'] }]);
  });

  it('顶层字段可被 endpoint 继承', () => {
    const issues = findMissingEndpointFields(qqSchema, {
      appid: 'a',
      secret: 's',
      endpoints: [{ name: 'zhin' }],
    });

    expect(issues).toEqual([]);
  });

  it('schema 无 endpoints.required 或未声明 endpoints 时不检查', () => {
    expect(findMissingEndpointFields(null, { endpoints: [{ name: 'x' }] })).toEqual([]);
    expect(findMissingEndpointFields({ properties: {} }, { endpoints: [{}] })).toEqual([]);
    expect(findMissingEndpointFields(qqSchema, {})).toEqual([]);
  });

  it('loadPluginSchemaJson 从 node_modules 读取 @zhin.js/adapter-<key>/schema.json', () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-schema-'));
    try {
      const pkgDir = path.join(cwd, 'node_modules', '@zhin.js', 'adapter-qq');
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'schema.json'), JSON.stringify(qqSchema));

      expect(loadPluginSchemaJson(cwd, 'qq')).toEqual(qqSchema);
      expect(loadPluginSchemaJson(cwd, 'not-installed')).toBeNull();
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe('doctor: gateway native dependency node-pty (#1250)', () => {
  /** The project's gateway (ESM-only, like the real package) with node-pty installed next to it. */
  const installGateway = (directory: string, nodePty: 'loads' | 'broken') => {
    const gateway = path.join(directory, 'node_modules', '@zhin.js', 'gateway');
    fs.mkdirSync(path.join(gateway, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(gateway, 'package.json'), JSON.stringify({ name: '@zhin.js/gateway', type: 'module', exports: { '.': { import: './lib/index.js' } } }));
    fs.writeFileSync(path.join(gateway, 'lib', 'index.js'), 'export {};\n');
    const pty = path.join(gateway, 'node_modules', 'node-pty');
    fs.mkdirSync(pty, { recursive: true });
    fs.writeFileSync(path.join(pty, 'package.json'), JSON.stringify({ name: 'node-pty', main: 'index.js' }));
    fs.writeFileSync(path.join(pty, 'index.js'), nodePty === 'loads'
      ? 'module.exports = { spawn() {} };\n'
      : "throw new Error(\"Cannot find module '../build/Release/pty.node'\");\n");
  };

  it('warns with the repair command when node-pty does not load', async () => {
    const { output, directory } = await runDoctor(dir => {
      installGateway(dir, 'broken');
      fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
    });
    try {
      expect(output).toContain('终端依赖 node-pty: 无法加载');
      expect(output).toContain('pty.node');
      expect(output).toContain('Console 的本地终端不可用');
      expect(output).toContain('pnpm rebuild node-pty');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('reports ok when node-pty loads', async () => {
    const { output, directory } = await runDoctor(dir => installGateway(dir, 'loads'));
    try {
      expect(output).toContain('终端依赖 node-pty: 可加载');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('skips the check when the project has no gateway', async () => {
    const { output, directory } = await runDoctor(dir => fs.mkdirSync(path.join(dir, 'node_modules')));
    try {
      expect(output).not.toContain('node-pty');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
});

describe('doctor: installed Zhin versions match package.json (#1250)', () => {
  it('does not blame the release cooldown under a pnpm before 10.16', async () => {
    const { output, directory } = await runDoctor(dir => {
      fs.mkdirSync(path.join(dir, 'node_modules', 'zhin.js'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'node_modules', 'zhin.js', 'package.json'), JSON.stringify({ name: 'zhin.js', version: '0.9.0' }));
      fs.writeFileSync(path.join(dir, 'pnpm-workspace.yaml'), 'minimumReleaseAge: 1440\n');
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'doctor-run', private: true, packageManager: 'pnpm@10.15.1', dependencies: { 'zhin.js': '^1.0.0' } }));
    });
    try {
      expect(output).toContain('Zhin 已安装版本: zhin.js 已安装 0.9.0');
      expect(output).not.toContain('minimumReleaseAgeExclude');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('warns when node_modules holds a version outside the declared range, with the cause and fix', async () => {
    const { output, directory } = await runDoctor(dir => {
      fs.mkdirSync(path.join(dir, 'node_modules', 'zhin.js'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'node_modules', 'zhin.js', 'package.json'), JSON.stringify({ name: 'zhin.js', version: '0.9.0' }));
      fs.writeFileSync(path.join(dir, 'pnpm-workspace.yaml'), 'minimumReleaseAge: 1440\n');
      // pnpm reads minimumReleaseAge from 10.16 on: pin one so the local pnpm does not decide.
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'doctor-run', private: true, packageManager: 'pnpm@10.16.0', dependencies: { 'zhin.js': '^1.0.0' } }));
    });
    try {
      expect(output).toContain('Zhin 已安装版本: zhin.js 已安装 0.9.0，不满足 package.json 声明的 ^1.0.0');
      expect(output).toContain('minimumReleaseAgeExclude');
      expect(output).toContain('pnpm install');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('stays silent when the installed version satisfies the declared range', async () => {
    const { output, directory } = await runDoctor(dir => {
      fs.mkdirSync(path.join(dir, 'node_modules', 'zhin.js'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'node_modules', 'zhin.js', 'package.json'), JSON.stringify({ name: 'zhin.js', version: '1.4.0' }));
    });
    try {
      expect(output).not.toContain('Zhin 已安装版本');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
});

describe('doctor: the effective HTTP port (#1250)', () => {
  const config = (port: string) => `configVersion: 2\nplugins: {}\nhttp:\n  port: ${port}\n`;

  it('checks the port a ${VAR} reference expands to from .env, not a fallback', async () => {
    const { output, directory } = await runDoctor(dir => {
      fs.writeFileSync(path.join(dir, 'zhin.config.yml'), config("'${PORT}'"));
      fs.writeFileSync(path.join(dir, '.env'), 'PORT=9321\n');
    });
    try {
      expect(output).toContain('端口 9321');
      expect(output).not.toMatch(/端口 80(86|68)/);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('reports an unresolvable or invalid port as an error instead of checking another port', async () => {
    for (const [port, expected] of [["'${PORT}'", '环境变量未设置或为空'], ['abc', '当前值 "abc"'], ['99999', '1–65535']] as const) {
      const { output, directory } = await runDoctor(dir => { fs.writeFileSync(path.join(dir, 'zhin.config.yml'), config(port)); });
      try {
        expect(output).toContain('HTTP 端口: http.port 无效');
        expect(output).toContain(expected);
        expect(output).toContain('zhin config set http.port 8068 --offline');
        expect(output).not.toMatch(/端口 \d+: /);
      } finally { fs.rmSync(directory, { recursive: true, force: true }); }
    }
  });

  it('uses the default port 8068 when http.port is not configured', async () => {
    const { output, directory } = await runDoctor(dir => { fs.writeFileSync(path.join(dir, 'zhin.config.yml'), 'configVersion: 2\nplugins: {}\n'); });
    try {
      expect(output).toContain('端口 8068');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
});

describe('doctor: runtime health (#1250 doctor-blind-to-runtime-health)', () => {
  afterEach(() => { runningGateway.current = undefined; runtime.current = undefined; });

  it('lists each attention item and unreadable source as a warning, never 「所有检查通过」', async () => {
    runningGateway.current = gatewayInfo(true);
    runtime.current = {
      endpoints: { available: true, items: [] },
      mcp: { available: true, items: [] },
      attention: {
        available: true,
        items: [
          { kind: 'endpoint.offline', severity: 'danger', title: 'icqq 账号 1659488338 离线', detail: '从未上线', source: 'endpoints' },
          { kind: 'mcp.disconnected', severity: 'warning', title: 'MCP 服务 github 未连接', detail: '401', source: 'mcp' },
        ],
        unavailable: [{ source: 'logs', reason: 'store busy' }],
      },
    };
    const { output, directory } = await runDoctor(() => {});
    try {
      expect(output).toContain('需要你处理：icqq 账号 1659488338 离线: 从未上线');
      expect(output).toContain('需要你处理：MCP 服务 github 未连接: 401');
      expect(output).toContain('来源「logs」暂时无法读取（store busy）');
      expect(output).not.toContain('所有检查通过');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('lists a command route conflict of the running instance as a warning (#1250 duplicate-command-route)', async () => {
    runningGateway.current = gatewayInfo(true);
    runtime.current = {
      endpoints: { available: true, items: [] },
      mcp: { available: true, items: [] },
      attention: {
        available: true,
        items: [{
          kind: 'command.conflict', severity: 'warning', source: 'commands',
          title: '插件 game-hub 的命令「排行」与插件 group-suite 重名，没有注册',
          detail: '「排行」已由插件 group-suite 的命令「排行」使用，先注册的保留。建议让其中一个插件改名',
        }],
        unavailable: [],
      },
    };
    const { output, directory } = await runDoctor(() => {});
    try {
      expect(output).toContain('需要你处理：插件 game-hub 的命令「排行」与插件 group-suite 重名，没有注册: 「排行」已由插件 group-suite 的命令「排行」使用');
      expect(output).not.toContain('所有检查通过');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('lists an unavailable speech feature of the running instance (#1250 batch 29 speech-ready-without-tts-binary)', async () => {
    runningGateway.current = gatewayInfo(true);
    runtime.current = {
      endpoints: { available: true, items: [] },
      mcp: { available: true, items: [] },
      attention: {
        available: true,
        items: [{
          kind: 'speech.unavailable', severity: 'warning', source: 'speech',
          title: '语音合成（edge）不可用',
          detail: '找不到命令「edge-tts」（speech.tts.edgeTtsCommand），voice_tts 无法合成语音。请在 Bot 运行环境安装 edge-tts（pip install edge-tts），并把 speech.tts.edgeTtsCommand 改为可执行文件的绝对路径',
        }],
        unavailable: [],
      },
    };
    const { output, directory } = await runDoctor(() => {});
    try {
      expect(output).toContain('需要你处理：语音合成（edge）不可用: 找不到命令「edge-tts」（speech.tts.edgeTtsCommand）');
      expect(output).not.toContain('所有检查通过');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('lists a connected MCP server that no Agent binds (#1250 第 41 批 mcp-connected-but-unbound)', async () => {
    runningGateway.current = gatewayInfo(true);
    runtime.current = {
      endpoints: { available: true, items: [] },
      mcp: { available: true, items: [{ name: 'github', status: 'connected', toolCount: 49, boundAgents: [] }] },
      attention: {
        available: true,
        items: [{
          kind: 'mcp.unbound', severity: 'warning', source: 'mcp',
          title: 'MCP 服务 github 已连接但没有 Agent 能用',
          detail: 'ai.mcpServers 只负责连接，没有任何 Agent 绑定它，所以它的工具不会出现在任何回合里。在 ai.agents.<name>.mcpServers 里绑定，例如 ai.agents.zhin.mcpServers: [github]（zhin 处理 IM 消息）。',
        }],
        unavailable: [],
      },
    };
    const { output, directory } = await runDoctor(() => {});
    try {
      expect(output).toContain('需要你处理：MCP 服务 github 已连接但没有 Agent 能用: ai.mcpServers 只负责连接');
      expect(output).toContain('在 ai.agents.<name>.mcpServers 里绑定');
      expect(output).not.toContain('所有检查通过');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('warns when the attention list cannot be read', async () => {
    runningGateway.current = gatewayInfo(true);
    const { output, directory } = await runDoctor(() => {});
    try {
      expect(output).toContain('无法读取 Console「需要你处理」：测试中未连接');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('without a gateway, shows .zhin/runtime-failures.json as 「上次运行」', async () => {
    const { output, directory } = await runDoctor(dir => {
      fs.mkdirSync(path.join(dir, '.zhin'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.zhin', 'runtime-failures.json'), JSON.stringify({ version: 1, entries: [
        { source: 'mcp', subject: 'github', code: 'connect-failed', category: 'auth', message: '401 Unauthorized', firstAt: 1, lastAt: Date.UTC(2026, 10, 14), count: 3 },
        { source: 'endpoint', subject: 'icqq/1659488338', code: 'start-failed', category: 'config', message: '缺少 password', firstAt: 1, lastAt: 1, count: 1 },
      ] }));
    });
    try {
      // Local time, `YYYY-MM-DD HH:mm:ss` (#1250 cli-datetime-us-locale).
      expect(output).toContain(`上次运行: MCP 服务 github：401 Unauthorized（connect-failed，共 3 次，最近 ${formatDateTime(Date.UTC(2026, 10, 14))}）`);
      expect(output).toMatch(/最近 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}）/u);
      expect(output).not.toMatch(/\b(?:AM|PM)\b/u);
      expect(output).toContain('上次运行: 适配器账号 icqq/1659488338：缺少 password');
      expect(output).not.toContain('所有检查通过');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('reports a changed http.port the running gateway does not serve yet', async () => {
    runningGateway.current = { ...gatewayInfo(true), gateway: { ...gatewayInfo(true).gateway, mode: 'daemon', args: [], ports: [8068] } };
    const { output, directory } = await runDoctor(dir => {
      fs.writeFileSync(path.join(dir, 'zhin.config.yml'), 'configVersion: 2\nplugins: {}\nhttp:\n  port: 8069\n');
    });
    try {
      expect(output).toContain('待生效的配置: http.port 已改为 8069，网关仍在监听 8068');
      expect(output).toContain('zhin restart --gateway');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('reports the gateway version skew with the exact restart command', async () => {
    runningGateway.current = { ...gatewayInfo(true), gateway: { ...gatewayInfo(true).gateway, version: '0.0.1' } };
    const { output, directory } = await runDoctor(dir => {
      fs.mkdirSync(path.join(dir, 'node_modules', '@zhin.js', 'gateway'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'node_modules', '@zhin.js', 'gateway', 'package.json'), JSON.stringify({ name: '@zhin.js/gateway', version: '1.4.0' }));
    });
    try {
      expect(output).toContain('网关版本: 网关版本不一致：运行中 v0.0.1，已安装 v1.4.0');
      expect(output).toContain('zhin restart --gateway');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
});

describe('doctor: summary and --fix (#1250 doctor-fix-noop-silent)', () => {
  it('passes only without warnings and errors', async () => {
    const { summarizeDoctorResults } = await import('../src/commands/doctor.js');
    expect(summarizeDoctorResults([{ status: 'ok' }, { status: 'info' }], false)).toEqual({ level: 'ok', lines: ['✅ 所有检查通过！'] });
    expect(summarizeDoctorResults([{ status: 'warn', fix: 'x' }], false).lines.join('\n')).not.toContain('所有检查通过');
    expect(summarizeDoctorResults([{ status: 'error' }, { status: 'warn' }], false).level).toBe('error');
  });

  it('with --fix says when nothing could be fixed automatically, and counts what was', async () => {
    const { summarizeDoctorResults } = await import('../src/commands/doctor.js');
    expect(summarizeDoctorResults([{ status: 'warn', fix: 'pnpm install' }, { status: 'warn' }], true).lines)
      .toEqual(['⚠️  发现 2 项警告，建议修复以获得最佳体验', '以上 2 项都不能自动修复：请按各项「需手动修复」的说明处理']);
    expect(summarizeDoctorResults([{ status: 'warn', fix: '将写入 package.json' }, { status: 'warn', fix: 'pnpm install' }], true).lines[1])
      .toBe('--fix 已处理 1 项；其余 1 项需要手动修复（见各项说明）');
  });

  it('prints the manual fix of each remaining warning under --fix', async () => {
    const { output, directory } = await runDoctor(dir => fs.writeFileSync(path.join(dir, 'tsconfig.json'), '{}'), ['--fix']);
    try {
      expect(output).toMatch(/需手动修复:/u);
      expect(output).not.toContain('所有检查通过');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
});

describe('doctor: TypeScript version (#1250 doctor-typescript-global)', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
  const project = (installed?: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-ts-'));
    dirs.push(dir);
    if (installed) {
      fs.mkdirSync(path.join(dir, 'node_modules', 'typescript'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'node_modules', 'typescript', 'package.json'), JSON.stringify({ name: 'typescript', version: installed }));
    }
    return dir;
  };

  it('reports the project\'s own typescript and the declared range, not the global tsc', async () => {
    const { diagnoseTypeScript } = await import('../src/commands/doctor.js');
    const global = vi.fn(async () => 'Version 5.9.3');
    expect(await diagnoseTypeScript(project('6.0.3'), { devDependencies: { typescript: '^6.0.0' } }, global))
      .toEqual({ name: 'TypeScript', status: 'ok', message: '6.0.3（项目 node_modules，package.json 声明 ^6.0.0）' });
    expect(global).not.toHaveBeenCalled();
    expect(await diagnoseTypeScript(project('5.9.3'), { devDependencies: { typescript: '^6.0.0' } }, global))
      .toMatchObject({ status: 'warn', message: expect.stringContaining('不在声明范围内') });
  });

  it('only mentions a global tsc when the project has none', async () => {
    const { diagnoseTypeScript } = await import('../src/commands/doctor.js');
    expect(await diagnoseTypeScript(project(), {}, async () => 'Version 5.9.3'))
      .toMatchObject({ status: 'info', message: expect.stringContaining('不代表项目使用的版本') });
    expect(await diagnoseTypeScript(project(), { devDependencies: { typescript: '^6.0.0' } }, async () => 'Version 5.9.3'))
      .toMatchObject({ status: 'warn', fix: 'pnpm install' });
    expect(await diagnoseTypeScript(project(), {}, async () => undefined)).toMatchObject({ status: 'warn', message: '未安装' });
  });
});

describe('doctor: retired @zhin.js packages (#1250 retired-package-not-flagged)', () => {
  it('warns about a retired dependency of the root and of a workspace member, with the replacement', async () => {
    const { output, directory } = await runDoctor(dir => {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
        name: 'doctor-run', private: true, dependencies: { 'zhin.js': '^1.0.0', '@zhin.js/config-yaml': '^1.1.0' },
      }));
      fs.writeFileSync(path.join(dir, 'pnpm-workspace.yaml'), "packages:\n  - 'plugins/*'\n");
      fs.mkdirSync(path.join(dir, 'plugins', 'foo'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'plugins', 'foo', 'package.json'), JSON.stringify({ name: 'foo', dependencies: { '@zhin.js/interaction': '^1.0.0' } }));
    });
    try {
      expect(output).toContain('已停更的 Zhin 包: package.json 的 dependencies 依赖 @zhin.js/config-yaml（^1.1.0）：已停更并入 @zhin.js/runtime：改用 @zhin.js/runtime 的 YamlConfigDocument');
      expect(output).toContain('plugins/foo/package.json 的 dependencies 依赖 @zhin.js/interaction（^1.0.0）：已并入 @zhin.js/im');
      expect(output).toContain('从 package.json 删除 @zhin.js/config-yaml');
      expect(output).toContain('从 plugins/foo/package.json 删除 @zhin.js/interaction');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('warns about an import of the deleted subpath @zhin.js/agent/tools, whose package is still current', async () => {
    const { output, directory } = await runDoctor(dir => {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
        name: 'doctor-run', private: true, dependencies: { 'zhin.js': '^1.0.0', '@zhin.js/agent': '^1.0.0' },
      }));
      fs.mkdirSync(path.join(dir, 'tools', 'echo'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'tools', 'echo', 'index.ts'), `import { defineAgentTool } from '${REMOVED_TOOLS_SUBPATH}';\nexport default defineAgentTool({} as never);\n`);
    });
    try {
      expect(output).toContain("已停更的 Zhin 包: 要改写的 import：tools/echo/index.ts:1 '@zhin.js/agent/tools' → '@zhin.js/tool'：子路径 @zhin.js/agent/tools 已删除");
      expect(output).toContain('按上面的提示改写 import');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('reports ok when no retired package is declared', async () => {
    const { output, directory } = await runDoctor(() => {});
    try {
      expect(output).toContain('已停更的 Zhin 包: 没有依赖已并入或停更的 @zhin.js 包');
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
});

describe('doctor outside a project (#1250 doctor-non-project-advice)', () => {
  async function doctorIn(directory: string, flags: string[] = []): Promise<{ output: string; exited: boolean }> {
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(directory);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    let exited = false;
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { exited = true; throw new Error('doctor exited'); });
    try {
      const { doctorCommand } = await import('../src/commands/doctor.js');
      await doctorCommand.parseAsync(['node', 'zhin', ...flags]).catch(() => {});
      return { output: log.mock.calls.map(args => args.join(' ')).join('\n'), exited };
    } finally {
      cwd.mockRestore();
      log.mockRestore();
      exit.mockRestore();
    }
  }

  it.each([[[]], [['--fix']]])('reports "not a Zhin project" with the scaffold command, exits 1 and writes nothing (flags %j)', async flags => {
    const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-not-project-')));
    try {
      const { output, exited } = await doctorIn(directory, flags);
      expect(output).toContain('不是 Zhin 项目');
      expect(output).toContain('npm create zhin-app');
      expect(output).not.toContain('pnpm init');
      expect(exited).toBe(true);
      expect(fs.readdirSync(directory)).toEqual([]);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('names the project root when run from a sub-directory', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-sub-')));
    try {
      fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'bot', private: true, dependencies: { 'zhin.js': '^1.0.0' } }));
      const member = path.join(root, 'plugins', 'x');
      fs.mkdirSync(member, { recursive: true });
      const { output, exited } = await doctorIn(member);
      expect(output).toContain(`项目根在 ${root}`);
      expect(exited).toBe(true);
      expect(fs.readdirSync(member)).toEqual([]);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it('--upgrade-l4 outside a project still runs the Node.js and pnpm checks before stopping', async () => {
    const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-l4-not-project-')));
    try {
      const { output, exited } = await doctorIn(directory, ['--upgrade-l4']);
      expect(output).toContain('Node.js 版本');
      expect(output).toContain('pnpm');
      expect(output).toContain('不是 Zhin 项目');
      expect(output).not.toContain('L4 升级诊断');
      expect(exited).toBe(true);
      expect(fs.readdirSync(directory)).toEqual([]);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('from a sub-directory suggests the quoted root with the same flags', async () => {
    const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-quoted-')));
    const root = path.join(parent, 'my bot');
    try {
      fs.mkdirSync(path.join(root, 'plugins', 'x'), { recursive: true });
      fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'bot', private: true, dependencies: { 'zhin.js': '^1.0.0' } }));
      const { output } = await doctorIn(path.join(root, 'plugins', 'x'), ['--fix']);
      const quoted = process.platform === 'win32' ? `"${root}"` : `'${root}'`;
      expect(output).toContain(`cd ${quoted} && zhin doctor --fix`);
    } finally { fs.rmSync(parent, { recursive: true, force: true }); }
  });

  it('reports two config files at the root instead of throwing', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-two-configs-')));
    try {
      fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'bot', private: true, dependencies: { 'zhin.js': '^1.0.0' } }));
      fs.writeFileSync(path.join(root, 'zhin.config.yml'), 'plugins: {}\n');
      fs.writeFileSync(path.join(root, 'config.json'), '{}');
      const { output, exited } = await doctorIn(root);
      expect(output).toContain('同时有多个配置文件');
      expect(output).not.toContain('Multiple Root config files');
      expect(exited).toBe(true);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it('a config file without package.json is reported as missing package.json', async () => {
    const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-config-only-')));
    try {
      fs.writeFileSync(path.join(directory, 'zhin.config.yml'), 'plugins: {}\n');
      const { output, exited } = await doctorIn(directory);
      expect(output).toContain('缺少 package.json');
      expect(exited).toBe(true);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('gateway storage diagnosis does not create .zhin/ in a project without one', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-storage-')));
    try {
      fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'bot', private: true, dependencies: { 'zhin.js': '^1.0.0' } }));
      const { diagnoseGatewayStorage } = await import('../src/utils/gateway-storage-check.js');
      await diagnoseGatewayStorage(root);
      expect(fs.existsSync(path.join(root, '.zhin'))).toBe(false);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});

describe('offline doctor --json', () => {
  it('emits structured JSON without requiring --live', async () => {
    const { output, directory } = await runDoctor(dir => {
      fs.writeFileSync(path.join(dir, 'zhin.config.json'), JSON.stringify({
        configVersion: 2,
        plugins: {},
        http: { token: '${HTTP_TOKEN}', corsOrigins: ['https://console.zhin.dev'] },
      }));
    }, ['--json']);
    try {
      const parsed = JSON.parse(output) as {
        ok: boolean;
        level: string;
        counts: { ok: number; info: number; warn: number; error: number };
        checks: Array<{ name: string; status: string; message: string }>;
        summary: string[];
      };
      expect(typeof parsed.ok).toBe('boolean');
      expect(['ok', 'warn', 'error']).toContain(parsed.level);
      expect(Array.isArray(parsed.checks)).toBe(true);
      expect(parsed.checks.length).toBeGreaterThan(0);
      expect(parsed.checks.some(c => c.name === '配置文件')).toBe(true);
      expect(parsed.counts.ok + parsed.counts.info + parsed.counts.warn + parsed.counts.error).toBe(parsed.checks.length);
      expect(Array.isArray(parsed.summary)).toBe(true);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it('emits structured JSON with ok=false when run outside a project', async () => {
    const emptyDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-json-non-project-')));
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(emptyDir);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('doctor exited'); });
    try {
      const { doctorCommand } = await import('../src/commands/doctor.js');
      await doctorCommand.parseAsync(['node', 'zhin', '--json']).catch(() => {});
      const parsed = JSON.parse(log.mock.calls.map(args => args.join(' ')).join('\n')) as {
        ok: boolean;
        level: string;
        checks: Array<{ name: string; status: string }>;
      };
      expect(parsed.ok).toBe(false);
      expect(parsed.level).toBe('error');
      expect(parsed.checks.some(c => c.name === 'Zhin 项目' && c.status === 'error')).toBe(true);
    } finally {
      cwd.mockRestore();
      log.mockRestore();
      exit.mockRestore();
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });
});
