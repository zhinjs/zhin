import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PluginConsoleRpcError, rootPluginId, type PluginConsoleRpcCall } from 'zhin.js';
import { AdapterManagementError, type EndpointSecretResolver } from 'zhin.js/adapter';
import { createAdapterHarness } from '../../test-utils/endpoint.js';
import { createEndpointSecretResolver } from '../../../../packages/im/zhin/src/instance/runtime-endpoints/config-source.js';
import { MemoryDesiredRepository } from '../../test-utils/desired-repository.js';
import definition from '../adapters/qq/index.js';
import { cancelQqConsoleBind, completeQqConsoleBind, startQqConsoleBind } from '../src/qq-console.js';
import { createQqRuntimeState, type QqRuntimeState } from '../src/qq-runtime-state.js';
import { createQqConsoleRpc } from '../src/console.js';
import { buildSavePayload, emptyQqFormValues, formValuesFromAccount, mergeQqAccounts, normalizeQqProfiles, normalizeQqStatus, presetsForQqKind } from '../pages/index/rpc.js';
import { resolveQqIntents } from '../src/qq-intents.js';
import type { QqEndpointSavePort } from '../src/qq-endpoint-write.js';
import type { QqBindCallbacks } from '../src/qq-bind-flow.js';

const { startFlow } = vi.hoisted(() => ({ startFlow: vi.fn() }));
vi.mock('../src/qq-bind-flow.js', () => ({ startQqBindFlow: startFlow }));
const fixtures: Awaited<ReturnType<typeof createAdapterHarness>>[] = [];
beforeEach(() => { startFlow.mockReset(); startFlow.mockReturnValue(vi.fn()); });
afterEach(async () => { for (const f of fixtures.splice(0)) await f.stop(); });
async function fixture(secrets?: EndpointSecretResolver) {
  const repository = new MemoryDesiredRepository();
  const runtime = await createAdapterHarness(definition, { id: 'deferred', appid: 'synthetic-placeholder', secret: 'synthetic-placeholder' }, { name: 'qq', repository, ...(secrets ? { secrets } : {}) });
  fixtures.push(runtime); await runtime.start(); runtime.open();
  const revision = runtime.adapter.revision;
  const save: QqEndpointSavePort = vi.fn(config => runtime.adapter.add(revision, { endpointId: config.id, config: { ...config } }, { waitForExecution: false }));
  const call: PluginConsoleRpcCall = { signal: new AbortController().signal, runtime: { owner: rootPluginId(), generation: 1, operator: true, project: () => runtime.index.forOwner(rootPluginId()) } };
  const request = (input: Record<string, unknown> = {}) => ({ expectedGeneration: 1, expectedRevision: runtime.adapter.revision, ...input });
  return { runtime, adapter: runtime.adapter, index: runtime.index, get endpoint() { return runtime.endpoint; }, repository, save, call, request };
}
function stateWithPending(endpointId = 'bot-1'): QqRuntimeState {
  const state = createQqRuntimeState(); state.consoleBind = { state: 'scanned', startedAt: 1, pending: { endpointId, appId: 'synthetic-app', appSecret: 'synthetic-secret' } }; return state;
}
function callbacks(): QqBindCallbacks { return startFlow.mock.calls.at(-1)![0]; }

describe('QQ console binding saves through its actual owning Adapter', () => {
  it('saves the selected bot kind and intents in one CAS, without starting a Client or writing env/config files', async () => {
    const f = await fixture(), state = stateWithPending(); const result = await completeQqConsoleBind(state, f.save, 'private');
    expect(result).toMatchObject({ endpointId: 'bot-1', botKind: 'private' }); expect(result.intents).toContain('GUILD_MESSAGES'); expect(result.intents).not.toContain('PUBLIC_GUILD_MESSAGES');
    expect(f.repository.writes).toHaveLength(1); expect(f.repository.snapshot?.endpoints[0]).toMatchObject({ endpointId: 'bot-1', desiredEnabled: false, config: { id: 'bot-1', appid: 'synthetic-app', secret: 'synthetic-secret', botKind: 'private' } });
    expect(f.endpoint).toBeUndefined(); expect(state.consoleBind).toBeNull(); expect(state).not.toHaveProperty('endpoints');
  });
  it('rejects invalid/missing bot kind without saving or clearing pending credentials', async () => {
    const f = await fixture(), state = stateWithPending();
    await expect(completeQqConsoleBind(state, f.save, 'nope')).rejects.toBeInstanceOf(PluginConsoleRpcError); expect(state.consoleBind?.pending?.endpointId).toBe('bot-1'); expect(f.repository.writes).toHaveLength(0);
    state.consoleBind = null; await expect(completeQqConsoleBind(state, f.save, 'public')).rejects.toMatchObject({ code: 'conflict' });
  });
  it('cancels a pending console flow without deleting desired accounts', () => {
    const state = stateWithPending(); expect(cancelQqConsoleBind(state)).toBe(true); expect(state.consoleBind).toBeNull(); expect(cancelQqConsoleBind(state)).toBe(false);
  });
  it('refuses parallel QR/chat or bot-kind flows', () => {
    const state = createQqRuntimeState(); state.bindFlow = { stop() {} }; expect(() => startQqConsoleBind(state)).toThrow(PluginConsoleRpcError); state.bindFlow = null;
    state.pendingBotKind = { endpointId: 'x', appId: 'a', appSecret: 's', sessionKey: '', save: async () => { throw new Error('not called'); } };
    expect(() => startQqConsoleBind(state)).toThrow(PluginConsoleRpcError); expect(startFlow).not.toHaveBeenCalled();
  });
  it('preserves a pending choice on an unknown CAS outcome and does not automatically retry', async () => {
    const f = await fixture(), state = stateWithPending();
    vi.spyOn(f.repository, 'compareAndSet').mockRejectedValue(new AdapterManagementError('commit_unknown', 'synthetic unknown outcome'));
    await expect(completeQqConsoleBind(state, f.save, 'public')).rejects.toMatchObject({ code: 'commit_unknown' });
    expect(state.consoleBind?.pending?.endpointId).toBe('bot-1'); expect(f.repository.compareAndSet).toHaveBeenCalledTimes(1); expect(f.adapter.list()).toEqual([]);
  });
});

describe('QQ console RPC exact runtime admission', () => {
  it('offers QR then kind actions without leaking transient or persisted credentials', async () => {
    const f = await fixture(), state = createQqRuntimeState(), rpc = createQqConsoleRpc(state, () => ({}));
    const status = () => rpc.methods.get('status')!.handler({}, f.call);
    expect(await status()).toMatchObject({ canAdd: true, actions: [{ name: 'qq-bind-start' }] });
    state.consoleBind = stateWithPending().consoleBind;
    const pending = await status(); expect(pending).toMatchObject({ actions: [{ name: 'qq-bind-kind' }, { name: 'qq-bind-cancel' }], extra: { bindState: 'scanned', bindEndpoint: 'bot-1' } });
    expect(JSON.stringify(pending)).not.toContain('synthetic-secret'); expect(rpc.methods.get('qq-bind-kind')!.requiredPermissions).toEqual(['qq:write']);
  });
  it('captures the QR start revision and saves the chosen kind only through the same owning Adapter', async () => {
    const f = await fixture(), state = createQqRuntimeState(), rpc = createQqConsoleRpc(state, () => ({}));
    const starting = rpc.methods.get('qq-bind-start')!.handler(f.request(), f.call); callbacks().onQrDisplayed?.('https://example.test/synthetic-qr'); await starting;
    expect(state.consoleAdmission).toEqual({ adapterId: f.adapter.descriptor.id, generation: 1, revision: 1 }); expect(f.repository.writes).toHaveLength(0);
    await callbacks().onSuccess([{ appId: 'synthetic-app', appSecret: 'synthetic-secret' }]);
    expect(await rpc.methods.get('qq-bind-kind')!.handler(f.request({ value: 'private' }), f.call)).toMatchObject({ saved: true, restartRequired: false });
    expect(f.repository.writes).toHaveLength(1); expect(f.adapter.list()[0]?.desiredEnabled).toBe(false); expect(f.endpoint).toBeUndefined(); expect(state.consoleAdmission).toBeNull();
  });
  it('reports an already saved bot as existing, not as a changed list, and lets the operator cancel and scan again', async () => {
    const f = await fixture(), state = createQqRuntimeState(), rpc = createQqConsoleRpc(state, () => ({}));
    await f.adapter.add(f.adapter.revision, { endpointId: 'synthetic-app', config: { id: 'synthetic-app', appid: 'synthetic-app', secret: 'synthetic-saved' } });
    const scan = async () => {
      const starting = rpc.methods.get('qq-bind-start')!.handler(f.request(), f.call); callbacks().onQrDisplayed?.('https://example.test/synthetic-qr'); await starting;
      await callbacks().onSuccess([{ appId: 'synthetic-app', appSecret: 'synthetic-secret' }]);
    };
    await scan(); const writes = f.repository.writes.length;
    await expect(rpc.methods.get('qq-bind-kind')!.handler(f.request({ value: 'public' }), f.call)).rejects.toMatchObject({
      code: 'invalid_input', message: expect.stringMatching(/「synthetic-app」已存在.*取消绑定/u),
    });
    expect(f.repository.writes).toHaveLength(writes);
    expect(await rpc.methods.get('status')!.handler({}, f.call)).toMatchObject({ actions: [{ name: 'qq-bind-kind' }, { name: 'qq-bind-cancel' }] });
    await rpc.methods.get('qq-bind-cancel')!.handler({}, f.call);
    expect(state.consoleBind).toBeNull(); expect(state.consoleAdmission).toBeNull();
    await scan(); expect(state.consoleBind).toMatchObject({ state: 'scanned' });
  });
  it('rejects missing runtime and stale generation/revision without persistence or starting QR IO', async () => {
    const f = await fixture(), state = createQqRuntimeState(), rpc = createQqConsoleRpc(state, () => ({})), method = rpc.methods.get('qq-bind-start')!;
    await expect(method.handler(f.request(), { signal: new AbortController().signal })).rejects.toMatchObject({ code: 'unsupported' });
    await expect(method.handler(f.request({ expectedGeneration: 2 }), f.call)).rejects.toMatchObject({ code: 'conflict' });
    await expect(method.handler(f.request({ expectedRevision: 99 }), f.call)).rejects.toMatchObject({ code: 'conflict' }); expect(startFlow).not.toHaveBeenCalled(); expect(f.repository.writes).toHaveLength(0);
  });
  it('cannot refresh an active QR flow’s captured revision through a rejected second start', async () => {
    const f = await fixture(), state = createQqRuntimeState(), rpc = createQqConsoleRpc(state, () => ({}));
    const starting = rpc.methods.get('qq-bind-start')!.handler(f.request(), f.call); callbacks().onQrDisplayed?.('https://example.test/synthetic-qr'); await starting;
    const captured = state.consoleAdmission;
    await f.adapter.add(f.adapter.revision, { endpointId: 'other', config: { id: 'other', appid: 'other-app', secret: 'synthetic-other' } });
    await expect(rpc.methods.get('qq-bind-start')!.handler(f.request(), f.call)).rejects.toMatchObject({ code: 'conflict' });
    expect(state.consoleAdmission).toEqual(captured); expect(startFlow).toHaveBeenCalledTimes(1);
  });
  it('tells the operator to cancel and scan again when the account list changed during the scan', async () => {
    const f = await fixture(), state = createQqRuntimeState(), rpc = createQqConsoleRpc(state, () => ({})), kind = rpc.methods.get('qq-bind-kind')!;
    const starting = rpc.methods.get('qq-bind-start')!.handler(f.request(), f.call); callbacks().onQrDisplayed?.('https://example.test/synthetic-qr'); await starting;
    await callbacks().onSuccess([{ appId: 'synthetic-app', appSecret: 'synthetic-secret' }]);
    // Only this page is out of date: refreshing it is the right advice, and the scan stays usable.
    await expect(kind.handler(f.request({ value: 'public', expectedRevision: 99 }), f.call)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('请刷新') });
    await f.adapter.add(f.adapter.revision, { endpointId: 'other', config: { id: 'other', appid: 'other-app', secret: 'synthetic-other' } });
    const writes = f.repository.writes.length;
    const rejected = await Promise.resolve(kind.handler(f.request({ value: 'public' }), f.call)).catch((error: unknown) => error);
    expect(rejected).toMatchObject({ code: 'conflict', message: expect.stringMatching(/取消绑定.*重新扫码/u) });
    expect((rejected as Error).message).not.toContain('刷新'); expect(f.repository.writes).toHaveLength(writes);
  });
  it('saves an edit sent by the page form, which always carries the unchanged AppID', async () => {
    const f = await fixture(), rpc = createQqConsoleRpc(createQqRuntimeState(), () => ({})), save = rpc.methods.get('qq-endpoint-save')!;
    const form = { ...emptyQqFormValues(), id: 'bot-edit', appid: '10001', secret: 'synthetic-secret' };
    const payload = (operation: 'add' | 'update', values: typeof form, instanceId?: string) =>
      buildSavePayload(operation, values, { generation: 1, revision: f.adapter.revision }, instanceId) as never;
    await save.handler(payload('add', form), f.call);
    const { instanceId } = f.adapter.list()[0]!;
    await expect(save.handler(payload('update', { ...form, secret: '', streaming: false, commandPrefix: '#', prefixMode: 'custom' }, instanceId), f.call)).resolves.toMatchObject({ saved: true });
    expect(f.adapter.list()[0]).toMatchObject({ instanceId, endpointId: 'bot-edit' });
    expect(f.repository.snapshot?.endpoints[0]?.config).toMatchObject({ appid: '10001', secret: 'synthetic-secret', streaming: false, commandPrefix: '#' });
    const writes = f.repository.writes.length;
    await expect(save.handler(payload('update', { ...form, secret: '', appid: '10002' }, instanceId), f.call)).rejects.toMatchObject({ code: 'invalid_input', message: expect.stringContaining('替换账号') });
    expect(f.repository.writes).toHaveLength(writes);
  });
  it('saves an edit when the AppID is an environment reference the page only sees masked', async () => {
    const f = await fixture(), rpc = createQqConsoleRpc(createQqRuntimeState(), () => ({}));
    const save = rpc.methods.get('qq-endpoint-save')!;
    await save.handler(f.request({ operation: 'add', id: 'bot-ref', values: { appid: '${QQ_APP_ID}', secret: 'synthetic-secret' } }), f.call);
    const { instanceId } = f.adapter.list()[0]!;
    const profile = await rpc.methods.get('qq-endpoint-profiles')!.handler({}, f.call) as { endpoints: Record<string, { appid: string }> };
    await expect(save.handler(f.request({ operation: 'update', instanceId, values: { appid: profile.endpoints[instanceId]!.appid, sandbox: true } }), f.call)).resolves.toMatchObject({ saved: true });
    expect(f.repository.snapshot?.endpoints[0]).toMatchObject({ secretRefs: { appid: '${QQ_APP_ID}' }, config: { sandbox: true } });
  });
  it('changes only the edited field, keeping environment references and unset intents', async () => {
    const f = await fixture(), rpc = createQqConsoleRpc(createQqRuntimeState(), () => ({}));
    const references = { webhookPath: '${QQ_PATH}', mode: '${QQ_MODE}', sandbox: '${QQ_SANDBOX}', logLevel: '${QQ_LOG}', commandPrefix: '${QQ_PREFIX}', accessTokenUrl: '${QQ_TOKEN_URL}' };
    // The harness has no secret resolver: these references would not validate as literal values.
    vi.spyOn(f.adapter as unknown as { validateConfiguration(): void }, 'validateConfiguration').mockImplementation(() => {});
    await f.adapter.add(f.adapter.revision, { endpointId: 'bot-refs', config: { id: 'bot-refs', appid: '10001', secret: 'synthetic-secret', ...references } });
    const before = f.repository.snapshot!.endpoints[0]!;
    const status = normalizeQqStatus(await rpc.methods.get('status')!.handler({}, f.call));
    const profiles = normalizeQqProfiles(await rpc.methods.get('qq-endpoint-profiles')!.handler({}, f.call));
    const original = formValuesFromAccount(mergeQqAccounts(status, profiles, [])[0]!);
    const save = (form: typeof original, from?: typeof original) => rpc.methods.get('qq-endpoint-save')!.handler(
      buildSavePayload('update', form, { generation: 1, revision: f.adapter.revision }, before.instanceId, from) as never, f.call);
    await save({ ...original, streaming: false }, original);
    const after = f.repository.snapshot!.endpoints[0]!;
    expect(after.secretRefs).toEqual(before.secretRefs); expect(Object.keys(after.secretRefs ?? {}).sort()).toEqual(Object.keys(references).sort());
    expect(after.config).toEqual({ ...before.config, streaming: false });
    // A page cached from before this fix still sends every field: a mask must never be saved as a value.
    await save({ ...original, streaming: true });
    expect(f.repository.snapshot!.endpoints[0]!.secretRefs).toMatchObject({ webhookPath: '${QQ_PATH}', accessTokenUrl: '${QQ_TOKEN_URL}' });
    expect(JSON.stringify(f.repository.snapshot)).not.toContain('••••••');
  });
  it('sends the shown intents with a new bot kind, and both stream proxy fields when one changes', () => {
    const original = { ...emptyQqFormValues(), id: 'bot', appid: '10001', streamProxyPort: '443', streamProxyServerName: 'old.example' };
    const update = (change: Partial<typeof original>) => buildSavePayload('update', { ...original, ...change }, { generation: 1, revision: 1 }, 'inst', original);
    expect(update({ botKind: 'private' })).toMatchObject({ values: { botKind: 'private' }, intents: original.intents });
    expect(update({ streamProxyServerName: 'new.example' }).values).toEqual({ 'streamProxy.port': '443', 'streamProxy.serverName': 'new.example' });
    expect(update({})).toMatchObject({ values: {} }); expect(update({})).not.toHaveProperty('intents');
  });
  it('fills the form with the same default intents the adapter subscribes to', () => {
    for (const kind of ['public', 'private'] as const) {
      expect(presetsForQqKind(kind)).toEqual(resolveQqIntents({ botKind: kind }));
      expect(presetsForQqKind(kind)).toContain('GUILD_MESSAGE_REACTIONS');
    }
    expect(emptyQqFormValues().intents).toEqual(resolveQqIntents({}));
  });
  it('replaces the credentials without touching the other fields, keeping environment references and unset intents', async () => {
    const f = await fixture(), rpc = createQqConsoleRpc(createQqRuntimeState(), () => ({}));
    const references = { webhookPath: '${QQ_PATH}', mode: '${QQ_MODE}', sandbox: '${QQ_SANDBOX}', logLevel: '${QQ_LOG}', botKind: '${QQ_KIND}',
      commandPrefix: '${QQ_PREFIX}', accessTokenUrl: '${QQ_TOKEN_URL}', streamProxy: { port: '${QQ_PROXY_PORT}', serverName: 'gateway.example' } };
    vi.spyOn(f.adapter as unknown as { validateConfiguration(): void }, 'validateConfiguration').mockImplementation(() => {});
    await f.adapter.add(f.adapter.revision, { endpointId: 'bot-refs', config: { id: 'bot-refs', appid: '${QQ_APP_ID}', secret: 'synthetic-secret', streamingIntervalMs: 900, ...references } });
    const open = async () => formValuesFromAccount(mergeQqAccounts(normalizeQqStatus(await rpc.methods.get('status')!.handler({}, f.call)),
      normalizeQqProfiles(await rpc.methods.get('qq-endpoint-profiles')!.handler({}, f.call)), [])[0]!);
    const replace = async (change: Partial<ReturnType<typeof emptyQqFormValues>>) => {
      const original = await open();
      await rpc.methods.get('qq-endpoint-save')!.handler(buildSavePayload('replace', { ...original, ...change },
        { generation: 1, revision: f.adapter.revision }, f.adapter.list()[0]!.instanceId, original) as never, f.call);
      return f.repository.snapshot!.endpoints[0]!;
    };
    const before = f.repository.snapshot!.endpoints[0]!;
    const rotated = await replace({ secret: 'synthetic-new-secret' });
    expect(rotated.instanceId).not.toBe(before.instanceId);
    expect(rotated.secretRefs).toEqual(before.secretRefs); expect(Object.keys(rotated.secretRefs ?? {})).toHaveLength(9);
    expect(rotated.config).toEqual({ ...before.config, secret: 'synthetic-new-secret' });
    // Changed and cleared fields are written; the rest is still kept.
    const { sandbox: _sandbox, ...kept } = before.secretRefs!;
    const edited = await replace({ secret: 'synthetic-newer-secret', sandbox: true, streamingIntervalMs: '' });
    expect(edited.secretRefs).toEqual(kept); expect(edited.config).toMatchObject({ sandbox: true, secret: 'synthetic-newer-secret' });
    expect(edited.config).not.toHaveProperty('streamingIntervalMs');
    const rekinded = await replace({ secret: 'synthetic-secret', botKind: 'private', intents: [...presetsForQqKind('private')] });
    expect(rekinded.config).toMatchObject({ botKind: 'private', intents: resolveQqIntents({ botKind: 'private' }) });
  });
  it('keeps the outage notice and, for the same bot, the profile that the page does not show', async () => {
    const f = await fixture(), save = createQqConsoleRpc(createQqRuntimeState(), () => ({})).methods.get('qq-endpoint-save')!;
    vi.spyOn(f.adapter as unknown as { validateConfiguration(): void }, 'validateConfiguration').mockImplementation(() => {});
    const hidden = { notify: { adapter: 'icqq', endpoint: 'main', id: '${QQ_NOTIFY}' }, nickname: 'synthetic', profile: { bio: 'about' } };
    await f.adapter.add(f.adapter.revision, { endpointId: 'bot', config: { id: 'bot', appid: '10001', secret: 'synthetic-secret', botKind: 'private', ...hidden } });
    const replace = async (values: Record<string, unknown>, intents?: string[]) => {
      await save.handler(f.request({ operation: 'replace', instanceId: f.adapter.list()[0]!.instanceId, id: 'bot', values, ...(intents ? { intents } : {}) }), f.call);
      return f.repository.snapshot!.endpoints[0]!;
    };
    const rotated = await replace({ appid: '10001', secret: 'synthetic-new' }, []);
    expect(rotated.config).toEqual({ id: 'bot', appid: '10001', secret: 'synthetic-new', botKind: 'private', nickname: 'synthetic', profile: { bio: 'about' }, notify: { adapter: 'icqq', endpoint: 'main' } });
    expect(rotated.secretRefs).toEqual({ 'notify.id': '${QQ_NOTIFY}' });
    const other = await replace({ appid: '10002', secret: 'synthetic-other' });
    expect(other.config).toMatchObject({ notify: { adapter: 'icqq' } }); expect(other.config).not.toHaveProperty('nickname'); expect(other.config).not.toHaveProperty('profile');
  });
  it('clears the streaming interval when an edit empties it', async () => {
    const f = await fixture(), save = createQqConsoleRpc(createQqRuntimeState(), () => ({})).methods.get('qq-endpoint-save')!;
    const original = { ...emptyQqFormValues(), id: 'bot', appid: '10001', secret: 'synthetic-secret', streamingIntervalMs: '900' };
    const cas = () => ({ generation: 1, revision: f.adapter.revision });
    await save.handler(buildSavePayload('add', original, cas()) as never, f.call);
    expect(f.repository.snapshot!.endpoints[0]!.config.streamingIntervalMs).toBe(900);
    // As the server receives it, after JSON: a typo must be refused, not read as an empty field.
    const typo = JSON.parse(JSON.stringify(buildSavePayload('update', { ...original, streamingIntervalMs: '800ms' }, cas(), f.adapter.list()[0]!.instanceId, original))) as never;
    await expect(save.handler(typo, f.call)).rejects.toMatchObject({ code: 'invalid_input' });
    expect(f.repository.snapshot!.endpoints[0]!.config.streamingIntervalMs).toBe(900);
    await save.handler(buildSavePayload('update', { ...original, streamingIntervalMs: '' }, cas(), f.adapter.list()[0]!.instanceId, original) as never, f.call);
    expect(f.repository.snapshot!.endpoints[0]!.config.streamingIntervalMs).toBeUndefined();
  });
  it('clears a saved command prefix when a replacement goes back to the inherited one', async () => {
    const f = await fixture(), save = createQqConsoleRpc(createQqRuntimeState(), () => ({})).methods.get('qq-endpoint-save')!;
    const original = { ...emptyQqFormValues(), id: 'bot', appid: '10001', secret: 'synthetic-secret', prefixMode: 'custom' as const, commandPrefix: '#' };
    const cas = () => ({ generation: 1, revision: f.adapter.revision });
    await save.handler(buildSavePayload('add', original, cas()) as never, f.call);
    await save.handler(buildSavePayload('replace', { ...original, appid: '10002', prefixMode: 'inherit' }, cas(), f.adapter.list()[0]!.instanceId, original) as never, f.call);
    expect(f.repository.snapshot!.endpoints[0]!.config).toMatchObject({ appid: '10002' });
    expect(f.repository.snapshot!.endpoints[0]!.config).not.toHaveProperty('commandPrefix');
  });
  it('names the taken ID when an account is added or renamed onto an existing one', async () => {
    const f = await fixture(), rpc = createQqConsoleRpc(createQqRuntimeState(), () => ({})), save = rpc.methods.get('qq-endpoint-save')!;
    const add = (id: string, appid: string) => save.handler(f.request({ operation: 'add', id, values: { appid, secret: 'synthetic-secret' } }), f.call);
    await add('bot-a', '10001'); await add('bot-b', '10002');
    const writes = f.repository.writes.length, taken = { code: 'invalid_input', message: expect.stringContaining('「bot-a」已存在') };
    await expect(add('bot-a', '10003')).rejects.toMatchObject(taken);
    const { instanceId } = f.adapter.list().find(entry => entry.endpointId === 'bot-b')!;
    await expect(save.handler(f.request({ operation: 'replace', instanceId, id: 'bot-a', values: { appid: '10002' } }), f.call)).rejects.toMatchObject(taken);
    expect(f.repository.writes).toHaveLength(writes);
  });
  it('allows blank or masked AppSecret on qq-endpoint-save replace by inheriting the saved secret (literal or env ref)', async () => {
    const f = await fixture(), state = createQqRuntimeState(), rpc = createQqConsoleRpc(state, () => ({}));
    const saveMethod = rpc.methods.get('qq-endpoint-save')!;

    await expect(
      saveMethod.handler(f.request({
        operation: 'add',
        id: 'bot-blank',
        values: { appid: '10001', secret: '' },
      }), f.call),
    ).rejects.toMatchObject({ code: 'invalid_input' });

    const added = await saveMethod.handler(f.request({
      operation: 'add',
      id: 'bot-lit',
      values: { appid: '10001', secret: 'saved-literal-secret', mode: 'websocket' },
    }), f.call) as { saved: boolean; revision: number; endpoints: Array<{ instanceId: string; endpointId: string }> };
    expect(added.saved).toBe(true);
    const litInstanceId = added.endpoints.find((ep) => ep.endpointId === 'bot-lit')!.instanceId;

    const replacedLit = await saveMethod.handler(f.request({
      operation: 'replace',
      instanceId: litInstanceId,
      id: 'bot-lit-renamed',
      values: { appid: '10002', secret: '', mode: 'webhook', webhookPath: '/qq/new' },
    }), f.call) as { saved: boolean; endpoints: Array<{ instanceId: string; endpointId: string; removed?: boolean }> };
    expect(replacedLit.saved).toBe(true);
    const savedLit = f.repository.snapshot?.endpoints.find((ep) => ep.endpointId === 'bot-lit-renamed' && !ep.removed);
    expect(savedLit?.config).toMatchObject({ appid: '10002', secret: 'saved-literal-secret', mode: 'webhook', webhookPath: '/qq/new' });

    const addedRef = await saveMethod.handler(f.request({
      operation: 'add',
      id: 'bot-ref',
      values: { appid: '20001', secret: '${QQ_APP_SECRET}', mode: 'websocket' },
    }), f.call) as { saved: boolean; endpoints: Array<{ instanceId: string; endpointId: string; removed?: boolean }> };
    const refInstanceId = addedRef.endpoints.find((ep) => ep.endpointId === 'bot-ref' && !ep.removed)!.instanceId;

    const replacedRef = await saveMethod.handler(f.request({
      operation: 'replace',
      instanceId: refInstanceId,
      id: 'bot-ref-renamed',
      values: { appid: '20002', secret: '••••••', mode: 'websocket' },
    }), f.call) as { saved: boolean };
    expect(replacedRef.saved).toBe(true);
    const savedRef = f.repository.snapshot?.endpoints.find((ep) => ep.endpointId === 'bot-ref-renamed' && !ep.removed);
    expect(savedRef?.secretRefs).toEqual({ secret: '${QQ_APP_SECRET}' });
    expect(savedRef?.config).toMatchObject({ appid: '20002' });
  });
  it('saves an AppSecret given as ${VAR} so the instance resolver accepts it, on add and on replace', async () => {
    const env: Record<string, string> = { QQ_SECRET: 'synthetic-env-secret', QQ_ROTATED: 'synthetic-rotated-secret' };
    const expand = (value: string) => value.replace(/\$\{(\w+)\}/gu, (_match, name: string) => env[name] ?? '');
    const f = await fixture(createEndpointSecretResolver(expand)), rpc = createQqConsoleRpc(createQqRuntimeState(), () => ({}));
    const save = rpc.methods.get('qq-endpoint-save')!;
    const values = { appid: '10001', mode: 'websocket' };
    await expect(save.handler(f.request({ operation: 'add', id: 'bot-env', values: { ...values, secret: ' ${QQ_SECRET} ' } }), f.call)).resolves.toMatchObject({ saved: true });
    expect(f.repository.snapshot?.endpoints[0]?.secretRefs).toEqual({ secret: '${QQ_SECRET}' });
    const { instanceId } = f.adapter.list()[0]!;
    await expect(save.handler(f.request({ operation: 'replace', instanceId, id: 'bot-env', values: { ...values, secret: '${QQ_ROTATED}' } }), f.call)).resolves.toMatchObject({ saved: true });
    expect(f.repository.snapshot?.endpoints[0]?.secretRefs).toEqual({ secret: '${QQ_ROTATED}' });
    const stored = JSON.stringify(f.repository.writes);
    for (const secret of Object.values(env)) expect(stored).not.toContain(secret);

    // An unset variable is refused by name, and nothing is written.
    const writes = f.repository.writes.length;
    await expect(save.handler(f.request({ operation: 'add', id: 'bot-unset', values: { ...values, secret: '${QQ_UNSET}' } }), f.call))
      .rejects.toMatchObject({ code: 'invalid_configuration', message: expect.stringContaining('QQ_UNSET') });
    expect(f.repository.writes).toHaveLength(writes);
  });
});
