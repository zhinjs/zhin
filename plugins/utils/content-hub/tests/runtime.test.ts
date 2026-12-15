import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isUntrustedContent } from 'zhin.js';
import { httpHostToken } from '@zhin.js/host-http';
import { PermissionHost, permissionHostToken } from '../../../../packages/im/permission/src/index.js';
import { definePlugin, databaseHostToken, databaseRootHostToken, PluginDatabaseHost, outboundHostToken, outboundRootHostToken,
  PluginOutboundHost, rootPluginId } from '../../../../packages/im/plugin-runtime/src/index.js';
import commandFeature, { commandFeatureId, CommandIndex } from '../../../../packages/im/command/src/index.js';
import { RootRuntime, type ModuleRuntime } from '../../../../packages/im/runtime/src/index.js';
import { createDatabaseHost } from '../../../../packages/im/core/src/plugin-runtime/im/index.js';
import { sqliteAvailable } from '../../../../packages/im/zhin/tests/instance/sqlite-availability.js';
import plugin from '../plugin.js';
import configSchema from '../schema.json' with { type: 'json' };
import status from '../commands/hub/status/index.js';
import events from '../commands/hub/events/index.js';
import refresh from '../commands/hub/refresh/index.js';
import subscribe from '../commands/hub/subscribe/[[levels]]/index.js';
import unsubscribe from '../commands/hub/unsubscribe/index.js';
import { FakeSocket, eventFrame, flush, hello } from './fakes.js';

const owner = { conversation: { endpoint: { adapter: 'sandbox', id: 'main' }, kind: 'private', id: 'owner' } as const,
  sender: { id: 'owner', chatRole: 'owner' as const }, content: '' };
const stranger = { ...owner, conversation: { ...owner.conversation, id: 'stranger' }, sender: { id: 'stranger' } };
const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

describe('content hub through real Runtime discovery', () => {
  it.skipIf(!sqliteAvailable)('takes a PostDeck connection, persists events and notifies the subscribed conversation', async () => {
    const f = await fixture();
    try {
      await f.runtime.start();
      expect(f.http.wsPath).toBe('/content-hub/postdeck');
      expect(await f.command('hub subscribe 全部')).toBe('这个会话会收到紧急、普通、安静级别的内容通知');
      expect(await f.command('内容 订阅', stranger)).toMatchObject({ status: 'denied' });

      const socket = f.connect('wss://bot.test/content-hub/postdeck?access_token=secret');
      socket.push(hello());
      expect(socket.last('hello.ok')).toMatchObject({ type: 'hello.ok' });
      socket.push(eventFrame('evt-1', { kind: 'run.blocked', level: 'urgent', title: '${process.pid}' }));
      socket.push(eventFrame('evt-1', { kind: 'run.blocked', level: 'urgent', title: '${process.pid}' }));
      await flush(); await flush();
      expect(socket.sent.filter(frame => frame.type === 'ack').map(frame => frame.id)).toEqual(['evt-1', 'evt-1']);
      expect(f.send).toHaveBeenCalledTimes(1);
      const [to, content] = f.send.mock.calls[0]!;
      expect(to).toEqual(owner.conversation);
      // Untrusted titles are sent literal, never template-compiled.
      expect(isUntrustedContent(content) && content.content).toBe('🔴 博客园｜需要过验证\n标题：${process.pid}\n原因：原因');

      expect(await f.command('内容 状态')).toContain('PostDeck 在线（0.4.18）');
      expect(await f.command('内容 事件')).toContain('需要过验证');

      const refreshing = f.command('内容 刷新');
      await flush();
      const frame = socket.last('command')!;
      expect(frame).toMatchObject({ name: 'mailbox.refresh' });
      socket.push({ v: 1, type: 'result', id: frame.id, ok: true });
      expect(await refreshing).toBe('已让 PostDeck 刷新信箱，有新内容会通知你');

      // Events survive a restart in the plugin database.
      await f.runtime.stop();
      await f.restart();
      expect(await f.command('内容 事件')).toContain('需要过验证');
      expect(await f.command('内容 取消订阅')).toBe('已取消，这个会话不再收内容通知');
    } finally { await f.runtime.stop(); await f.db.stop(); }
  });
});

async function fixture() {
  const project = await realpath(await mkdtemp(join(tmpdir(), 'zhin-content-hub-'))); temporary.push(project);
  const modules = new Map<string, unknown>();
  const write = async (relative: string, value: unknown, module = false) => {
    const path = join(project, relative); await mkdir(dirname(path), { recursive: true });
    await writeFile(path, module ? '' : JSON.stringify(value)); if (module) modules.set(path, value);
  };
  const features = [{ package: '@test/command' }];
  await write('package.json', { name: '@test/root', dependencies: { '@test/hub': '*', '@test/command': '*' }, zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts', features, plugins: [] } });
  await write('plugin.ts', { default: definePlugin({ name: 'root' }) }, true);
  await write('packages/command/package.json', { name: '@test/command', zhin: { protocol: 1, type: 'feature', entry: './index.ts' } });
  await write('packages/command/index.ts', { default: commandFeature }, true);
  await write('plugins/hub/package.json', { name: '@test/hub', dependencies: { '@test/command': '*' }, zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts', features } });
  await write('plugins/hub/plugin.ts', { default: plugin }, true);
  await write('plugins/hub/schema.json', configSchema);
  const commands = { status, events, refresh, unsubscribe };
  for (const [name, value] of Object.entries(commands)) await write(`plugins/hub/commands/hub/${name}/index.ts`, { default: value }, true);
  await write('plugins/hub/commands/hub/subscribe/[[levels]]/index.ts', { default: subscribe }, true);
  const db = createDatabaseHost({ dialect: 'sqlite', filename: join(project, 'state.sqlite') });
  const send = vi.fn().mockResolvedValue('message-id');
  const outbound = { send: vi.fn().mockResolvedValue(null), sendTarget: send };
  let connectionListener: ((connection: unknown) => void) | undefined;
  const http = {
    wsPath: undefined as string | undefined,
    ws(path: string) { http.wsPath = path; return { onConnection(listener: (c: unknown) => void) { connectionListener = listener; return () => { connectionListener = undefined; }; }, close() {} }; },
    route() { return () => undefined; },
    listRoutes: () => [], address: undefined, tokenRegistry: undefined,
  };
  const loader: ModuleRuntime = { async load<T>(source: string): Promise<T> { if (!modules.has(source)) throw new Error(`Missing fixture module ${source}`); return modules.get(source) as T; }, async close() {} };
  const makeRuntime = () => new RootRuntime({ projectRoot: project, modules: loader,
    config: { configVersion: 2, locale: 'zh-CN', plugins: { hub: '@test/hub' }, hub: { postdeckToken: 'secret' } },
    environment: { name: 'test', mode: 'test', platform: 'node' }, installResources({ resources, admission, handoff }) {
      handoff.add({ activateNext: () => db.start() });
      resources.provide(databaseRootHostToken, db); resources.provide(databaseHostToken, new PluginDatabaseHost(rootPluginId(), db, admission));
      resources.provide(outboundRootHostToken, outbound); resources.provide(outboundHostToken, new PluginOutboundHost(rootPluginId(), outbound, admission));
      resources.provide(httpHostToken, http as never);
      resources.provide(permissionHostToken, new PermissionHost());
    } });
  let runtime = makeRuntime();
  const restart = async () => { runtime = makeRuntime(); await runtime.start(); };
  const command = async (text: string, source: typeof owner | typeof stranger = owner): Promise<unknown> => {
    const index = runtime.snapshot.projections.get(commandFeatureId); if (!(index instanceof CommandIndex)) throw new Error('Missing CommandIndex');
    const result = await index.dispatch({ input: text, source: { ...source, content: text } });
    return result.status === 'executed' ? (isUntrustedContent(result.value) ? result.value.content : result.value) : result;
  };
  const connect = (url: string) => {
    const socket = Object.assign(new FakeSocket(), { url: new URL(url), headers: new Headers(), remoteAddress: '203.0.113.5' });
    connectionListener!(socket);
    return socket;
  };
  return { get runtime() { return runtime; }, restart, db, send, http, command, connect };
}
