import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { capabilityId, featureId, rootPluginId } from 'zhin.js';
import { endpointSpec, parseAdapterDefinition } from 'zhin.js/adapter';
import { EndpointDeliveryError } from '@zhin.js/im';
import plugin from '../plugin.ts';
import adapterDefinition from '../adapters/ipad-wechat/index.ts';
import { IpadWechatEndpoint, IpadWechatLoginError, resolveIpadWechatConfig } from '../src/index.js';
import { startFailureMessage } from '../src/client.js';
import type { RunResult } from '../src/sdk.js';
import { createEndpointHarness, createTestEventGateway } from '../../test-utils/endpoint.js';
import { FakeIpadClient, fakeSdk, message } from './fake-sdk.js';

let directory: string;
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'ipad-wechat-')); });
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
  rmSync(`${directory}.abandoned-login`, { recursive: true, force: true });
});

/** Records what the Endpoint shows in the Console login panel. */
function recordingAssist() {
  const events: Array<{ kind: string; value?: unknown; message?: string }> = [];
  const assist = {
    beginFlow: () => ({
      step: (_kind: string, title: string) => { events.push({ kind: 'step', value: title }); },
      challenge: (challenge: { kind: string; media?: { qrImage?: string } }) => {
        events.push({ kind: `challenge:${challenge.kind}`, value: challenge.media?.qrImage });
        return new Promise(() => undefined);
      },
      verifying: () => { events.push({ kind: 'verifying' }); },
      online: () => { events.push({ kind: 'online' }); },
      fail: (code: string, message?: string) => { events.push({ kind: `fail:${code}`, ...(message ? { message } : {}) }); },
    }),
    cancelOwned: () => 0,
  };
  return { events, assist: assist as never };
}

async function setup(client = new FakeIpadClient(), receive = vi.fn(async (_payload: unknown) => undefined),
  extra: Partial<ConstructorParameters<typeof IpadWechatEndpoint>[0]> = {}) {
  const sdk = fakeSdk(client);
  const h = await createEndpointHarness(() => new IpadWechatEndpoint({
    id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'bot'),
    config: resolveIpadWechatConfig({ id: 'bot', dataDir: directory }),
    sdk,
    ...extra,
  }), { capabilities: ['inbound', 'outbound'], gateway: createTestEventGateway({ receive }) });
  return { h, client, sdk, receive, endpoint: h.endpoint as IpadWechatEndpoint };
}

const conversation = (id: string, kind: 'private' | 'group' = 'private') =>
  ({ endpoint: { adapter: 'test-endpoint', id: 'bot' }, kind, id }) as never;

describe('plugin entry', () => {
  it('is a valid Plugin Runtime definition', () => {
    expect(plugin.name).toBe('ipad-wechat');
    expect(parseAdapterDefinition(adapterDefinition)).toBe(adapterDefinition);
  });
});

describe('IpadWechatEndpoint', () => {
  it('starts the SDK run in local signing mode and goes online', async () => {
    const { h, client, sdk, endpoint } = await setup();
    try {
      await h.start();
      expect(sdk.created).toEqual([{ dataDir: directory, signConfig: { mode: 'local' } }]);
      expect(client.runOptions).toMatchObject({ timeoutMillis: 600_000, pollIntervalMillis: 1_000, reconnect: true });
      expect(endpoint.transportState).toBe('open');
      expect(endpoint.account).toBe('wxid_bot');
    } finally { await h.stop(); }
    expect(client.closed).toBe(true);
    expect(endpoint.transportState).toBe('stopped');
  });

  it('acknowledges a message only after Zhin admitted it', async () => {
    const { h, client, receive } = await setup();
    try {
      await h.start(); h.open();
      await client.deliver(message({ conversationId: '123@chatroom', senderId: '123@chatroom', groupSenderId: 'wxid_bob', body: '/ping' }));
      expect(receive).toHaveBeenCalledOnce();
      expect(receive.mock.calls[0]![0]).toMatchObject({
        content: '/ping', sender: { id: 'wxid_bob' }, endpointId: 'bot',
        conversation: { kind: 'group', id: '123@chatroom' }, message: { id: 'm1' },
        segments: [{ type: 'text', data: { text: '/ping' } }],
      });
    } finally { await h.stop(); }
  });

  it('holds deliveries while input is closed and leaves them unacknowledged on stop', async () => {
    const { h, client, receive } = await setup();
    await h.start();
    let settled: 'ack' | 'kept' | undefined;
    const delivery = client.deliver(message()).then(() => { settled = 'ack'; }, () => { settled = 'kept'; });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(settled).toBeUndefined();
    expect(receive).not.toHaveBeenCalled();
    await h.stop();
    await delivery;
    expect(settled).toBe('kept');
    expect(receive).not.toHaveBeenCalled();
  });

  it('skips own messages from other devices', async () => {
    const { h, client, receive } = await setup();
    try {
      await h.start(); h.open();
      await client.deliver(message({ direction: 'outgoing', senderId: 'wxid_bot' }));
      expect(receive).not.toHaveBeenCalled();
    } finally { await h.stop(); }
  });

  it('downloads inbound images before dispatch', async () => {
    const { h, client, receive } = await setup();
    try {
      await h.start(); h.open();
      await client.deliver(message({ kind: 'image', body: '[image]', mediaHandle: 'opaque' }));
      const payload = receive.mock.calls[0]![0] as { segments: Array<{ data: { media: { value: string } } }> };
      expect(payload.segments[0]!.data.media.value).toMatch(/media[/\\]inbound[/\\][0-9a-f]{32}\.jpg$/u);
      expect(existsSync(payload.segments[0]!.data.media.value)).toBe(true);
      // #1250: the Agent reads an inbound path only inside the directory the Endpoint declared.
      const roots = h.index.inboundMediaRoots(h.canonicalId);
      expect(roots).toEqual([join(directory, 'media', 'inbound')]);
      expect(payload.segments[0]!.data.media.value.startsWith(roots[0]! + sep)).toBe(true);
    } finally { await h.stop(); }
  });

  it('sends group text with mentions and acknowledges the action', async () => {
    const { h, client } = await setup();
    try {
      await h.start(); h.open();
      const id = await h.send({ conversation: conversation('123@chatroom', 'group'),
        payload: [{ type: 'mention', data: { target: 'wxid_bob', name: 'Bob' } }, { type: 'text', data: { text: ' hi' } }] });
      expect(id).toBe('9000000000000000001');
      expect(client.sent).toHaveLength(1);
      const [sent] = client.sent;
      expect(sent).toMatchObject({ kind: 'text', recipient: '123@chatroom', content: '@Bob\u2005 hi', options: { at: ['wxid_bob'] } });
      expect(client.acknowledged).toEqual([(sent!.options as { operationId: string }).operationId]);
    } finally { await h.stop(); }
  });

  it('sends text and image as ordered parts', async () => {
    const { h, client } = await setup();
    try {
      await h.start(); h.open();
      const result = await h.send({ conversation: conversation('wxid_alice'),
        payload: ['look', { type: 'image', data: { media: { kind: 'base64', value: 'QUJD' } } }] });
      expect(result).toEqual({ parts: [{ messageId: '9000000000000000001' }, { messageId: '55' }] });
      expect(client.sent.map(item => item.content)).toEqual(['look', 'base64://QUJD']);
      expect(client.acknowledged).toHaveLength(2);
    } finally { await h.stop(); }
  });

  it('reports rejected and unknown sends without resending', async () => {
    const { h, client } = await setup();
    try {
      await h.start(); h.open();
      client.textResult = async () => ({ return_code: -44, output: { kind: 'send_text', receipt: null } });
      const rejected = await h.send({ conversation: conversation('wxid_alice'), payload: 'x' }).catch(error => error);
      expect(rejected).toBeInstanceOf(EndpointDeliveryError);
      expect(rejected.disposition).toBe('rejected');
      expect(client.acknowledged).toHaveLength(1);

      client.textResult = async () => { throw Object.assign(new Error('socket'), { code: 'LINK_WRITE_OUTCOME_UNKNOWN' }); };
      const unknown = await h.send({ conversation: conversation('wxid_alice'), payload: 'y' }).catch(error => error);
      expect(unknown.disposition).toBe('unknown');
      expect(client.acknowledged).toHaveLength(1);
      expect(client.sent).toHaveLength(2);
    } finally { await h.stop(); }
  });

  it('lists contacts and group members through management', async () => {
    const { h, endpoint } = await setup();
    try {
      await h.start();
      const management = endpoint[endpointSpec] && (endpoint as unknown as { endpointManagement: Required<import('zhin.js/adapter').EndpointManagement> }).endpointManagement;
      await expect(management.listFriends()).resolves.toEqual([{ user_id: 'wxid_alice', nickname: 'Alice', remark: 'A' }]);
      await expect(management.listGroups()).resolves.toEqual([{ group_id: '123@chatroom', name: '测试群' }]);
      await expect(management.listGroupMembers({ groupId: '123@chatroom' }))
        .resolves.toEqual([{ user_id: 'wxid_alice', nickname: 'Alice', card: '群名片' }]);
    } finally { await h.stop(); }
  });

  it('writes the login QR code and fails start when verification is required', async () => {
    const client = new FakeIpadClient();
    client.onRun = async (options) => {
      await options.onLoginStep?.({ request_id: 'r', sequence: 1, state_version: 1, return_code: 0,
        output: { kind: 'qr_code', message: '', accepted: true, image: [0x89, 0x50, 0x4e, 0x47], check_time: null, expires_at: null } } as never);
      return { status: 'login_incomplete', login: { method: 'qr', status: 'verification_required' }, online: null } as unknown as RunResult;
    };
    const { h } = await setup(client);
    try {
      const error = await h.start().catch(failure => failure);
      expect(String(error?.message ?? error)).toMatch(/设备验证页/u);
      expect([...readFileSync(join(directory, 'login-qrcode.png'))]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    } finally { await h.stop(); }
    expect(IpadWechatLoginError).toBeTypeOf('function');
    // The verification challenge stays in the account directory for the verification page.
    expect(existsSync(`${directory}.abandoned-login`)).toBe(false);
  });

  it('shows the saved QR again when the SDK resumes a QR login without a new QR step', async () => {
    writeFileSync(join(directory, 'login-qrcode.png'), Buffer.from([1, 2, 3]));
    const client = new FakeIpadClient();
    const expiresAt = Math.floor(Date.now() / 1000) + 120;
    client.onRun = async (options) => {
      // What the SDK replays on a restart: the latest qr_status only.
      await options.onLoginStep?.({ request_id: 'r2', sequence: 2, state_version: 2, return_code: 0,
        output: { kind: 'qr_status', phase: 'waiting_scan', verification_required: false, message: '', expires_at: expiresAt } } as never);
      return { status: 'login_incomplete', login: { method: 'qr', status: 'timeout' }, online: null } as unknown as RunResult;
    };
    const { events, assist } = recordingAssist();
    const { h } = await setup(client, undefined, { loginAssist: assist });
    try {
      await h.start().catch(() => undefined);
    } finally { await h.stop(); }
    const qr = events.find(event => event.kind === 'challenge:qrcode');
    expect(qr?.value).toBe(`data:image/png;base64,${Buffer.from([1, 2, 3]).toString('base64')}`);
  });

  it('does not show a saved QR that already expired', async () => {
    writeFileSync(join(directory, 'login-qrcode.png'), Buffer.from([1, 2, 3]));
    const client = new FakeIpadClient();
    client.onRun = async (options) => {
      await options.onLoginStep?.({ request_id: 'r2', sequence: 2, state_version: 2, return_code: 0,
        output: { kind: 'qr_status', phase: 'waiting_scan', verification_required: false, message: '', expires_at: Math.floor(Date.now() / 1000) - 5 } } as never);
      return { status: 'login_incomplete', login: { method: 'qr', status: 'expired' }, online: null } as unknown as RunResult;
    };
    const { events, assist } = recordingAssist();
    const { h } = await setup(client, undefined, { loginAssist: assist });
    try { await h.start().catch(() => undefined); } finally { await h.stop(); }
    expect(events.some(event => event.kind === 'challenge:qrcode')).toBe(false);
  });

  it('moves an expired QR login aside so the next start gets a new QR, and says why', async () => {
    writeFileSync(join(directory, 'client-state.json'), '{}');
    const client = new FakeIpadClient();
    client.onRun = async () => ({ status: 'login_incomplete', login: { method: 'qr', status: 'expired' }, online: null } as unknown as RunResult);
    const { events, assist } = recordingAssist();
    const { h } = await setup(client, undefined, { loginAssist: assist });
    try {
      await h.start().catch(() => undefined);
    } finally { await h.stop(); }
    expect(client.closed).toBe(true);
    expect(existsSync(join(`${directory}.abandoned-login`, 'client-state.json'))).toBe(true);
    expect(existsSync(join(directory, 'client-state.json'))).toBe(false);
    expect(existsSync(directory)).toBe(true);
    expect(events.find(event => event.kind.startsWith('fail:'))).toMatchObject({ kind: 'fail:challenge_expired', message: expect.stringMatching(/二维码已过期/u) });
  });

  it('keeps a QR login that WeChat already authenticated when NewInit times out', async () => {
    writeFileSync(join(directory, 'client-state.json'), '{}');
    const client = new FakeIpadClient();
    client.onRun = async () => ({ status: 'login_incomplete', online: null,
      login: { method: 'qr', status: 'timeout', auth: { output: { kind: 'manual_auth', status: { kind: 'authenticated' } } } } } as unknown as RunResult);
    const { h } = await setup(client);
    try { await h.start().catch(() => undefined); } finally { await h.stop(); }
    expect(existsSync(`${directory}.abandoned-login`)).toBe(false);
    expect(existsSync(join(directory, 'client-state.json'))).toBe(true);
  });

  it('never moves the state of a session restore that failed', async () => {
    writeFileSync(join(directory, 'client-state.json'), '{}');
    const client = new FakeIpadClient();
    client.onRun = async () => ({ status: 'login_incomplete', login: { method: 'restore', status: 'rejected' }, online: null } as unknown as RunResult);
    const { h } = await setup(client);
    try { await h.start().catch(() => undefined); } finally { await h.stop(); }
    expect(existsSync(`${directory}.abandoned-login`)).toBe(false);
    expect(existsSync(join(directory, 'client-state.json'))).toBe(true);
  });

  it('starts over with a new QR when relogin is requested during a QR login', async () => {
    writeFileSync(join(directory, 'client-state.json'), '{}');
    const client = new FakeIpadClient();
    let runs = 0;
    let issued!: () => void;
    const qrIssued = new Promise<void>(resolve => { issued = resolve; });
    client.onRun = async (options) => {
      runs += 1;
      if (runs > 1) return undefined; // second run goes online
      await options.onLoginStep?.({ request_id: 'r1', sequence: 1, state_version: 1, return_code: 0,
        output: { kind: 'qr_code', message: '', accepted: true, image: [9], check_time: null, expires_at: null } } as never);
      issued();
      await new Promise<void>(resolve => options.signal?.addEventListener('abort', () => resolve(), { once: true }));
      return { status: 'stopped', login: { method: 'qr', status: 'stopped' }, online: null } as unknown as RunResult;
    };
    const { h, sdk, endpoint } = await setup(client);
    try {
      const started = h.start();
      await qrIssued;
      await (endpoint as unknown as { reloginTransport(): Promise<void> }).reloginTransport();
      await started;
      expect(endpoint.transportState).toBe('open');
      expect(sdk.created).toHaveLength(2);
      expect(existsSync(join(`${directory}.abandoned-login`, 'client-state.json'))).toBe(true);
    } finally { await h.stop(); }
  });

  /** One SDK client per login, as the real SDK creates them. */
  async function sessions() {
    const clients: FakeIpadClient[] = [];
    const receive = vi.fn(async (_payload: unknown) => undefined);
    const createClient = vi.fn(async () => { const client = new FakeIpadClient(); clients.push(client); return client as never; });
    const h = await createEndpointHarness(() => new IpadWechatEndpoint({
      id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'bot'),
      config: resolveIpadWechatConfig({ id: 'bot', dataDir: directory }),
      sdk: { createClient },
    }), { capabilities: ['inbound', 'outbound'], gateway: createTestEventGateway({ receive }) });
    const endpoint = h.endpoint as IpadWechatEndpoint;
    await h.start(); h.open();
    return { h, clients, receive, createClient, endpoint,
      relogin: () => (endpoint as unknown as { reloginTransport(): Promise<void> }).reloginTransport() };
  }

  it('stays closed when the SDK stops by itself, and relogin brings the account back', async () => {
    const f = await sessions();
    try {
      f.clients[0]!.emit('online.stopped');
      f.clients[0]!.stop();
      await vi.waitFor(() => expect(f.endpoint.transportState).toBe('closed'));
      await new Promise(resolve => setImmediate(resolve));
      expect(f.clients).toHaveLength(1);
      await f.relogin();
      await vi.waitFor(() => expect(f.endpoint.transportState).toBe('open'));
      expect(f.clients).toHaveLength(2);
      expect(f.clients[0]!.closed).toBe(true);
      await f.clients[1]!.deliver(message());
      expect(f.receive).toHaveBeenCalledOnce();
    } finally { await f.h.stop(); }
  });

  it('stays closed and can be retried when the relogin itself fails', async () => {
    const f = await sessions();
    try {
      f.clients[0]!.stop();
      await vi.waitFor(() => expect(f.endpoint.transportState).toBe('closed'));
      f.createClient.mockRejectedValueOnce(new Error('STATE_IN_USE'));
      await f.relogin();
      await vi.waitFor(() => expect(f.createClient).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(f.endpoint.transportState).toBe('closed'));
      await f.relogin();
      await vi.waitFor(() => expect(f.endpoint.transportState).toBe('open'));
    } finally { await f.h.stop(); }
  });

  it('closes a client that was created after the account was stopped during a relogin', async () => {
    const f = await sessions();
    f.clients[0]!.stop();
    await vi.waitFor(() => expect(f.endpoint.transportState).toBe('closed'));
    const late = new FakeIpadClient();
    let create!: () => void;
    f.createClient.mockImplementationOnce(() => new Promise(resolve => { create = () => resolve(late as never); }));
    await f.relogin();
    await vi.waitFor(() => expect(f.createClient).toHaveBeenCalledTimes(2));
    const stopping = f.h.stop();
    create();
    await stopping;
    expect(late.closed).toBe(true);
    expect(f.endpoint.transportState).toBe('stopped');
  });

  it('keeps receiving messages after a relogin while online', async () => {
    const f = await sessions();
    try {
      await f.relogin();
      await vi.waitFor(() => expect(f.clients).toHaveLength(2));
      await vi.waitFor(() => expect(f.endpoint.transportState).toBe('open'));
      await f.clients[1]!.deliver(message());
      expect(f.receive).toHaveBeenCalledOnce();
    } finally { await f.h.stop(); }
  });

  it('shows why the account could not start when the SDK is not installed', async () => {
    const { events, assist } = recordingAssist();
    const h = await createEndpointHarness(() => new IpadWechatEndpoint({
      id: capabilityId(rootPluginId(), featureId('zhin.adapter'), 'bot'),
      config: resolveIpadWechatConfig({ id: 'bot', dataDir: directory }),
      sdk: async () => { throw new Error('ipad-wechat: cannot load @wchats/ipad. Install it', { cause: Object.assign(new Error('x'), { code: 'ERR_MODULE_NOT_FOUND' }) }); },
      loginAssist: assist,
    }), { capabilities: ['inbound', 'outbound'], gateway: createTestEventGateway({ receive: vi.fn(async () => undefined) }) });
    try { await expect(h.start()).rejects.toThrow(/cannot load/u); } finally { await h.stop(); }
    expect(events.find(event => event.kind.startsWith('fail:'))?.message).toMatch(/没有安装微信 iPad SDK/u);
  });
});

describe('startFailureMessage', () => {
  it.each([
    [Object.assign(new Error('SIGN_NATIVE_UNAVAILABLE'), { code: 'SIGN_NATIVE_UNAVAILABLE' }), /不支持当前平台/u],
    [Object.assign(new Error('STATE_IN_USE'), { code: 'GenericFailure' }), /另一个进程/u],
    [Object.assign(new Error('SIGN_MODULE_MISSING'), { code: 'SIGN_MODULE_MISSING' }), /没有安装/u],
    [new Error('boom'), /启动失败（boom）/u],
  ])('%s', (error, expected) => {
    expect(startFailureMessage(error)).toMatch(expected);
  });
});
