import { createEndpointHarness, createTestEndpointEventGateway } from '../../../plugins/adapters/test-utils/endpoint.js';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  AdapterIndex,
  adapterFeatureId,
  isAdapterIndex,
  type EndpointEventGateway,
} from 'zhin.js/adapter';
import { ImRuntime } from 'zhin.js/core/runtime';
import {
  NativeDevelopmentModuleRuntime,
  RootRuntime,
  supportsNativeTypeScript,
} from '@zhin.js/runtime';
import { MigrationReadiness } from '@zhin.js/cli';
import { runStartCommand } from 'zhin.js/instance';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createTerminalEndpoint,
  type TerminalEndpointOptions,
} from '../adapters/terminal/index.js';

const botRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(
  fs.readFileSync(path.join(botRoot, 'package.json'), 'utf8'),
) as {
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies?: Record<string, string>;
  zhin: {
    entry: string;
    features: Array<{ package: string }>;
    plugins: unknown[];
  };
};
const configText = fs.readFileSync(path.join(botRoot, 'zhin.config.yml'), 'utf8');

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(path.join(botRoot, '.zhin'), { recursive: true, force: true });
});

describe('minimal-bot Stable Plugin Runtime contract', () => {
  it('loads the terminal source using native Node without the Vitest transformer', () => {
    expect(() => execFileSync(process.execPath, [
      '--experimental-strip-types', '--input-type=module', '-e',
      "await import('./adapters/terminal/index.ts?zhin-generation=0')",
    ], { cwd: botRoot, env: { ...process.env, NODE_OPTIONS: '' }, stdio: 'pipe' })).not.toThrow();
  });

  it('forwards terminal Ctrl+C to process shutdown and restores cooked input', async () => {
    const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: vi.fn() });
    const output = Object.assign(new PassThrough(), { isTTY: true });
    const emit = vi.spyOn(process, 'emit').mockReturnValue(true);
    const endpoint = await createBoundTerminalEndpoint({
      input, output, error: output, interactive: true, prompt: 'zhin> ',
    });
    try {
      await endpoint.start(new AbortController().signal);
      endpoint.open();
      input.write('\x03');
      expect(emit).toHaveBeenCalledWith('SIGINT');
    } finally {
      await endpoint.stop();
      expect(endpoint.endpoint.transportState).toBe('stopped');
    }
    expect(input.setRawMode).toHaveBeenLastCalledWith(false);
    expect(input.isPaused()).toBe(true);
  });

  it('uses a static manifest and convention directories without legacy registration', () => {
    expect(packageJson.zhin.entry).toBe('./plugin.ts');
    // AI remains opt-in; each convention directory mounts its owning Feature explicitly.
    expect(packageJson.zhin.features).toEqual([
      { package: '@zhin.js/tool', api: '^1.0.0' },
      { package: '@zhin.js/command', api: '^1.0.0' },
      { package: '@zhin.js/component', api: '^1.0.0' },
      { package: '@zhin.js/middleware', api: '^1.0.0' },
    ]);
    expect(packageJson.zhin.plugins).toEqual([]);
    expect(packageJson.dependencies).toHaveProperty('zhin.js');
    expect(packageJson.dependencies).toHaveProperty('@zhin.js/command');
    expect(packageJson.dependencies).toHaveProperty('@zhin.js/component');
    expect(packageJson.dependencies).not.toHaveProperty('@zhin.js/adapter-sandbox');
    expect(packageJson.dependencies).not.toHaveProperty('@zhin.js/host-api');
    expect(packageJson.dependencies).not.toHaveProperty('@zhin.js/host-router');

    expect(configText).toMatch(/plugin:\s*\n/);
    expect(configText).toMatch(/interactive:\s*true/);
    expect(configText).toMatch(/plugins:\s*\{\}/);
    expect(fs.existsSync(path.join(botRoot, 'src', 'plugins'))).toBe(false);

    for (const source of ['commands/hello/index.ts', 'commands/card/index.ts']) {
      expect(fs.readFileSync(path.join(botRoot, source), 'utf8')).toContain('export default command(');
    }
    expect(fs.readFileSync(path.join(botRoot, 'components/status-card/index.tsx'), 'utf8'))
      .toContain('export default component');
    expect(fs.readFileSync(path.join(botRoot, 'adapters/terminal/index.ts'), 'utf8'))
      .toContain('defineAdapter');
    expect(fs.readFileSync(path.join(botRoot, 'tools/echo/index.ts'), 'utf8'))
      .toContain('defineAgentTool');
  });

  it.skipIf(!supportsNativeTypeScript())(
    'runs Adapter -> ImRuntime -> Command/Component -> Endpoint in one snapshot',
    async () => {
    const writes: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
      writes.push(String(chunk));
      return true;
    }) as typeof process.stdout.write);

    const im = new ImRuntime();
    const runtime = new RootRuntime({
      projectRoot: botRoot,
      modules: new NativeDevelopmentModuleRuntime({ projectRoot: botRoot, watch: false }),
      environment: { name: 'test', mode: 'test', platform: 'node' },
      config: { configVersion: 2, plugins: {}, plugin: { terminal: { interactive: false } } },
      installResources: ({ resources }) => im.install(resources),
    });
    im.attach(runtime.snapshots);

    try {
      const snapshot = await runtime.start();
      const adapters = snapshot.projections.get(adapterFeatureId);
      expect(isAdapterIndex(adapters)).toBe(true);
      const terminal = (adapters as AdapterIndex).list()[0];
      expect(terminal?.name).toBe('terminal');
      expect((adapters as AdapterIndex).describe()[0]).toMatchObject({ admitted: true, transportState: 'open', connected: true, status: 'online' });

      const conversationOf = (id: string) => ({
        endpoint: { id: String(terminal!.id), adapter: String(terminal!.id).split('\0')[0]! },
        kind: 'private' as const,
        id,
      });
      const endpoint = (adapters as AdapterIndex).connection('terminal', 'terminal')!;
      const receive = (content: string) => im.endpointEvents.receive(Object.freeze({
        name: 'message.receive',
        payload: Object.freeze({ conversation: conversationOf('terminal'), content }),
        endpoint: endpoint.identity,
        client: (adapters as AdapterIndex).client('terminal', 'terminal'),
      }));
      const hello = await receive('/hello');
      expect(hello).toMatchObject({ matched: true, command: 'hello' });
      expect(writes.join('')).toContain('Hello from minimal-bot.');
      expect(writes.join('')).toContain('Try /jsx or jsx? to preview JSX command and middleware replies.');

      const card = await receive('/card');
      expect(card).toMatchObject({ matched: true, command: 'card' });
      expect(writes.join('')).toContain('minimal-bot');
      expect(writes.join('')).toContain('RSS');
      expect(writes.join('')).toContain('Uptime');
      await receive('/jsx');
      await receive('jsx?');
      expect(writes.join('')).toContain('来自命令');
      expect(writes.join('')).toContain('来自入站中间件');
    } finally {
      await runtime.stop();
    }
  });

  it('accepts messages from the current process stream and restores the prompt', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const writes: string[] = [];
    output.on('data', (chunk: Buffer) => writes.push(chunk.toString()));
    const receive = vi.fn(async () => Object.freeze({ matched: true }));
    const endpoint = await createBoundTerminalEndpoint({
      input,
      output,
      error: output,
      interactive: true,
      prompt: 'zhin> ',
    }, receive);

    expect(endpoint.endpoint.transportState).toBe('idle');
    await endpoint.start(new AbortController().signal);
    endpoint.open();
    expect(endpoint.endpoint.transportState).toBe('open');
    await vi.waitFor(() => expect(writes.join('')).toContain('zhin> '));
    input.write('/hello\n');
    await vi.waitFor(() => expect(receive).toHaveBeenCalledWith(expect.objectContaining({
      name: 'message.receive',
      payload: expect.objectContaining({
        content: '/hello',
        sender: expect.objectContaining({ id: 'local-user' }),
      }),
    })));
    await vi.waitFor(() => {
      expect(writes.join('').match(/zhin> /gu)).toHaveLength(2);
    });
    endpoint.endpoint.readline?.close();
    expect(endpoint.endpoint.transportState).toBe('closed');
    await endpoint.stop();
    expect(endpoint.endpoint.transportState).toBe('stopped');
  });

  it('hands the current process stream to the next Adapter generation', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    Object.defineProperty(input, 'isTTY', { value: true });
    Object.defineProperty(output, 'isTTY', { value: true });
    const previousReceive = vi.fn(async () => Object.freeze({ matched: true }));
    const nextReceive = vi.fn(async () => Object.freeze({ matched: true }));
    const createEndpoint = (receive: EndpointEventGateway['receive']) => createBoundTerminalEndpoint({
      input,
      output,
      error: output,
      interactive: true,
      prompt: 'zhin> ',
    }, receive);
    const previous = await createEndpoint(previousReceive);
    const next = await createEndpoint(nextReceive);

    await previous.start(new AbortController().signal);
    previous.open();
    previous.close();
    await next.start(new AbortController().signal);
    next.open();
    await previous.stop();
    input.write('/hello\n');

    await vi.waitFor(() => expect(nextReceive.mock.calls.filter(
      ([event]) => event.name === 'message.receive',
    )).toHaveLength(1));
    expect(previousReceive).not.toHaveBeenCalled();
    await next.stop();
  });

  it('reopens the previous terminal Endpoint when a generation rolls back', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    Object.defineProperty(input, 'isTTY', { value: true });
    Object.defineProperty(output, 'isTTY', { value: true });
    const receive = vi.fn(async () => Object.freeze({ matched: true }));
    const previous = await createBoundTerminalEndpoint({
      input,
      output,
      error: output,
      interactive: true,
      prompt: 'zhin> ',
    }, receive);

    await previous.start(new AbortController().signal);
    previous.open();
    previous.close();
    previous.open();
    input.write('/hello\n');

    await vi.waitFor(() => expect(receive.mock.calls.filter(
      ([event]) => event.name === 'message.receive',
    )).toHaveLength(1));
    await previous.stop();
  });

  it.skipIf(!supportsNativeTypeScript())(
    'starts through the CLI composition root and is migration-ready',
    async () => {
    const output: string[] = [];
    const errors: string[] = [];
    await runStartCommand({
      root: botRoot,
      args: ['--once', '--no-watch', '--mode=test'],
      // In-process Node HTTP server: no gateway in this test (ADR 0054 §3).
      standaloneHttp: true,
      writeOutput: (value) => output.push(value),
      writeError: (value) => errors.push(value),
    });

    expect(errors).toEqual([]);
    expect(JSON.parse(output.join(''))).toMatchObject({
      started: true,
      generation: 1,
      plugins: 1,
      // Seven authored capabilities, the Host language + restart commands, the chat identity
      // commands claim + bind (ADR 0060), chat-block + chat-unblock, and five Host config routes: config / fields / get /
      // set / unset.
      capabilities: 18,
      // adapter + command + component + middleware + handler + schedule + tool（platformFeatures 继承）+ locale（内置）
      projections: 8,
    });
    expect((await new MigrationReadiness().inspect(botRoot)).state).toBe('ready');
  });

  it('starts through the management gateway in the foreground, with the start stack in dependencies', () => {
    // The gateway's foreground mode hands the TTY's stdin to the instance, so the terminal
    // adapter keeps working without --standalone (ADR 0054).
    expect(packageJson.scripts.dev).toBe('zhin start --foreground --watch source config');
    expect(packageJson.scripts.start).toBe('zhin start --foreground --mode production --no-watch');
    expect(Object.values(packageJson.scripts).join('\n')).not.toContain('--standalone');
    for (const name of ['zhin.js', '@zhin.js/cli', '@zhin.js/gateway']) {
      expect(packageJson.dependencies[name], name).toBe('workspace:*');
      expect(packageJson.devDependencies?.[name], name).toBeUndefined();
    }
  });
});

function createBoundTerminalEndpoint(
  options: TerminalEndpointOptions,
  receive: EndpointEventGateway['receive'] = async () => undefined,
) {
  return createEndpointHarness(() => createTerminalEndpoint(options), {
    name: 'terminal', gateway: createTestEndpointEventGateway({ receive }), capabilities: ['inbound', 'outbound'],
  });
}
