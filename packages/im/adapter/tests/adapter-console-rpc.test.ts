import { describe, expect, it, vi } from 'vitest';
import { PluginConsoleRpcError, createCapabilitySlot, createSnapshotView, rootPluginId, type PluginConsoleRpcCall, type SnapshotState } from '@zhin.js/kernel';
import { createAdapterConsoleRpc, COMMON_ENDPOINT_CONSOLE_FIELDS, Adapter, AdapterIndex, AdapterIdentityUnsupportedError, AdapterManagementError, adapterFeatureId, createEndpointSpecification, defineAdapter, endpointEventGatewayToken, endpointSpec, type AdapterConsoleSpec, type Endpoint } from '../src/index.js';
import { consoleRuntimeView } from '../src/adapter-runtime-console.js';
import { accountRuntimeFixture } from './account-runtime-fixture.js';

const spec: AdapterConsoleSpec = { adapterKey: 'demo', adapterDisplayName: 'Demo',
  readPermission: 'demo:read', writePermission: 'demo:write', fields: [{ key: 'token', required: true, env: true }, { key: 'label' }] };


describe('createAdapterConsoleRpc uses the exact owned runtime account authority', () => {
  it('reports only owned configuration/runtime metadata and masks both inline credentials and env references', async () => {
    const f = await accountRuntimeFixture(); const rpc = createAdapterConsoleRpc(spec), call = f.call();
    const add = rpc.methods.get('endpoint-add')!;
    await add.handler(f.request({ id: 'inline', values: { token: 'synthetic-secret', label: 'before' } }), call);
    await add.handler(f.request({ id: 'reference', values: { token: '${SYNTHETIC_TOKEN}' } }), call);
    await f.otherAdapter.add(f.otherAdapter.revision, { endpointId: 'other-account', config: { id: 'other-account', token: 'other-secret' } });
    const status = await rpc.methods.get('status')!.handler({}, call);
    expect(status).toMatchObject({ adapterKey: 'demo', displayName: 'Demo', canAdd: true, canRemove: true, configStore: true,
      readPermission: 'demo:read', writePermission: 'demo:write', running: [],
      configured: [expect.objectContaining({ id: 'inline', instanceId: expect.any(String), values: { token: '••••••', label: 'before' } }), expect.objectContaining({ id: 'reference', values: { token: '••••••' } })] });
    expect(JSON.stringify(status)).not.toContain('synthetic-secret'); expect(JSON.stringify(status)).not.toContain('SYNTHETIC_TOKEN'); expect(JSON.stringify(status)).not.toContain('other-account');
    expect(rpc.methods.get('status')!.requiredPermissions).toEqual(['demo:read']); expect(add.requiredPermissions).toEqual(['demo:write']); expect(f.use).not.toHaveBeenCalled();
  });
  it('saves inactive accounts via one CAS and starts/stops only the explicitly selected instance', async () => {
    const f = await accountRuntimeFixture(), rpc = createAdapterConsoleRpc(spec), call = f.call(); const pid = process.pid;
    expect(await rpc.methods.get('endpoint-add')!.handler(f.request({ id: 'bot', values: { token: 'synthetic' } }), call)).toMatchObject({ saved: true, restartRequired: false });
    const row = f.adapter.list()[0]!; expect(row.desiredEnabled).toBe(false); expect(f.adapter.created).toHaveLength(0); expect(f.repository.compareAndSet).toHaveBeenCalledTimes(1);
    await rpc.methods.get('endpoint-start')!.handler(f.request({ instanceId: row.instanceId }), call);
    await vi.waitFor(() => expect(f.adapter.list()[0]!.started).toBe(true));
    expect(f.adapter.created).toHaveLength(1); const native = f.adapter.created[0]!; expect(native.connect).toHaveBeenCalledOnce();
    await rpc.methods.get('endpoint-stop')!.handler(f.request({ instanceId: row.instanceId }), call);
    await vi.waitFor(() => expect(native.disconnect).toHaveBeenCalledOnce()); expect(f.adapter.list()[0]!.desiredEnabled).toBe(false);
    expect(f.source).toEqual({ endpoints: [] }); expect(f.store.current.generation).toBe(0); expect(process.pid).toBe(pid); expect(f.use).not.toHaveBeenCalled();
  });
  it('preserves untouched credentials on patch and rejects identity/policy or cross-owner updates before persistence', async () => {
    const f = await accountRuntimeFixture(), rpc = createAdapterConsoleRpc(spec), call = f.call();
    await rpc.methods.get('endpoint-add')!.handler(f.request({ id: 'bot', values: { token: 'synthetic', label: 'before' } }), call);
    const row = f.adapter.list()[0]!;
    await rpc.methods.get('endpoint-update')!.handler(f.request({ instanceId: row.instanceId, values: { label: 'after', token: '' } }), call);
    expect(f.repository.state.get(f.adapter.descriptor.id)!.endpoints[0]!.config).toMatchObject({ token: 'synthetic', label: 'after' });
    const writes = f.repository.compareAndSet.mock.calls.length;
    for (const values of [{ id: 'another' }, { master: 'intruder' }, { unknown: 'field' }]) await expect(rpc.methods.get('endpoint-update')!.handler(f.request({ instanceId: row.instanceId, values }), call)).rejects.toMatchObject({ code: 'invalid_input' });
    await f.otherAdapter.add(f.otherAdapter.revision, { endpointId: 'other', config: { id: 'other', token: 'other' } });
    const other = f.otherAdapter.list()[0]!;
    await expect(rpc.methods.get('endpoint-stop')!.handler(f.request({ instanceId: other.instanceId }), call)).rejects.toMatchObject({ code: 'not_found' });
    expect(f.repository.compareAndSet).toHaveBeenCalledTimes(writes + 1);
  });
  it('shows the platform reason when it declines to verify a credential-only change (#1250 b115)', async () => {
    const f = await accountRuntimeFixture(), rpc = createAdapterConsoleRpc(spec), call = f.call();
    await rpc.methods.get('endpoint-add')!.handler(f.request({ id: 'bot', values: { token: 'synthetic' } }), call);
    const row = f.adapter.list()[0]!;
    vi.spyOn(f.adapter, 'update').mockRejectedValueOnce(new AdapterIdentityUnsupportedError('该平台暂不支持只换密钥，请使用替换账号'));
    await expect(rpc.methods.get('endpoint-update')!.handler(f.request({ instanceId: row.instanceId, values: { token: 'rotated' } }), call))
      .rejects.toMatchObject({ code: 'unsupported', message: '该平台暂不支持只换密钥，请使用替换账号' });
    vi.spyOn(f.adapter, 'update').mockRejectedValueOnce(new AdapterManagementError('unsupported', 'Identity cannot be verified; use explicit account replacement'));
    await expect(rpc.methods.get('endpoint-update')!.handler(f.request({ instanceId: row.instanceId, values: { token: 'rotated' } }), call))
      .rejects.toMatchObject({ code: 'unsupported', message: '账号操作未能完成，请检查输入并刷新状态' });
  });
  it('masks and bounds the platform reason, and recognizes a reason thrown by another package copy (#1250 b115)', async () => {
    const f = await accountRuntimeFixture(), rpc = createAdapterConsoleRpc(spec), call = f.call();
    await rpc.methods.get('endpoint-add')!.handler(f.request({ id: 'bot', values: { token: 'synthetic' } }), call);
    const row = f.adapter.list()[0]!, update = () => rpc.methods.get('endpoint-update')!.handler(f.request({ instanceId: row.instanceId, values: { token: 'rotated' } }), call);
    const error = new AdapterIdentityUnsupportedError(`不支持 token=leaked-secret-value ${'很长的原因'.repeat(80)}`);
    expect(error.name).toBe('AdapterIdentityUnsupportedError');
    expect(error).toBeInstanceOf(AdapterManagementError);
    vi.spyOn(f.adapter, 'update').mockRejectedValueOnce(error);
    let shown: PluginConsoleRpcError | undefined;
    try { await update(); } catch (cause) { shown = cause as PluginConsoleRpcError; }
    expect(shown).toMatchObject({ code: 'unsupported' });
    expect(shown!.message).not.toContain('leaked-secret-value');
    expect(shown!.message.length).toBeLessThanOrEqual(201);
    expect(shown!.message.endsWith('…')).toBe(true);
    // A copy of this package bundled by a plugin: same brand, different class.
    const copy = Object.assign(new Error('copy'), { code: 'unsupported', reason: '另一份副本的原因',
      [Symbol.for('zhin.js/adapter:identity-unsupported')]: true });
    expect(AdapterIdentityUnsupportedError.is(copy)).toBe(true);
    expect(AdapterIdentityUnsupportedError.is(Object.assign(new Error('plain'), { code: 'unsupported', reason: 'x' }))).toBe(false);
    vi.spyOn(f.adapter, 'update').mockRejectedValueOnce(copy);
    await expect(update()).rejects.toMatchObject({ code: 'unsupported', message: '另一份副本的原因' });
  });
  it('rejects missing/undeclared fields, duplicate ids and stale revisions without a second write', async () => {
    const f = await accountRuntimeFixture(), rpc = createAdapterConsoleRpc(spec), call = f.call(), add = rpc.methods.get('endpoint-add')!;
    for (const values of [{}, { token: 'synthetic', unknown: 'field' }]) await expect(add.handler(f.request({ id: 'bot', values }), call)).rejects.toBeInstanceOf(PluginConsoleRpcError);
    expect(f.repository.compareAndSet).not.toHaveBeenCalled();
    const original = f.request({ id: 'bot', values: { token: 'synthetic' } }); await add.handler(original, call);
    await expect(add.handler(original, call)).rejects.toMatchObject({ code: 'conflict' });
    await expect(add.handler(f.request({ id: 'bot', values: { token: 'another' } }), call)).rejects.toMatchObject({ code: 'invalid_input', message: '账号 ID 已存在，请核对账号清单或换一个 ID' });
    await expect(add.handler(f.request({ expectedGeneration: 1, id: 'another', values: { token: 'synthetic' } }), call)).rejects.toMatchObject({ code: 'conflict' });
    expect(f.repository.compareAndSet).toHaveBeenCalledTimes(1);
  });
  it('removes the selected desired account and reports a later missing instance without touching source files', async () => {
    const f = await accountRuntimeFixture(), rpc = createAdapterConsoleRpc(spec), call = f.call();
    await rpc.methods.get('endpoint-add')!.handler(f.request({ id: 'bot', values: { token: 'synthetic' } }), call); const row = f.adapter.list()[0]!;
    const request = () => f.request({ instanceId: row.instanceId }); await rpc.methods.get('endpoint-remove')!.handler(request(), call);
    expect(f.adapter.list()).toEqual([]); await expect(rpc.methods.get('endpoint-remove')!.handler(request(), call)).rejects.toMatchObject({ code: 'not_found' }); expect(f.use).not.toHaveBeenCalled();
  });
  it('requires operator confirmation for the first static-account migration', async () => {
    const f = await accountRuntimeFixture({ migration: true, config: { endpoints: [{ id: 'old', token: 'synthetic-old' }] } }), rpc = createAdapterConsoleRpc(spec);
    const add = rpc.methods.get('endpoint-add')!, request = f.request({ id: 'new', values: { token: 'synthetic-new' } });
    await expect(add.handler(request, f.call())).rejects.toMatchObject({ code: 'conflict' });
    await expect(add.handler({ ...request, confirmMigration: true }, f.call({ runtime: { ...f.call().runtime!, operator: false } }))).rejects.toMatchObject({ code: 'forbidden' });
    expect(f.repository.compareAndSet).not.toHaveBeenCalled(); const old = f.adapter.list()[0]!;
    await add.handler({ ...request, confirmMigration: true }, f.call()); expect(f.adapter.list()[0]!.canonicalId).toBe(old.canonicalId);
    expect(f.adapter.list().find(row => row.endpointId === 'new')!.desiredEnabled).toBe(false);
  });
  it('keeps commit_unknown distinct from failure and never retries when status cannot verify persistence', async () => {
    const f = await accountRuntimeFixture(), rpc = createAdapterConsoleRpc(spec), call = f.call();
    f.repository.compareAndSet.mockRejectedValue(new AdapterManagementError('commit_unknown', 'synthetic unknown commit'));
    await expect(rpc.methods.get('endpoint-add')!.handler(f.request({ id: 'bot', values: { token: 'synthetic' } }), call)).rejects.toMatchObject({ code: 'commit_unknown' });
    f.repository.load.mockRejectedValue(new Error('synthetic DB read failure'));
    await expect(rpc.methods.get('status')!.handler({}, call)).rejects.toMatchObject({ code: 'commit_unknown' });
    expect(f.repository.compareAndSet).toHaveBeenCalledTimes(1); expect(f.adapter.list()).toEqual([]);
  });
  it('degrades to read-only without persistence while retaining the safe static configured view', async () => {
    const rpc = createAdapterConsoleRpc({ ...spec, getConfig: () => ({ endpoints: [{ id: 'bot', token: 'synthetic' }] }) });
    const call = { signal: new AbortController().signal }; const status = await rpc.methods.get('status')!.handler({}, call);
    expect(status).toMatchObject({ canAdd: false, canRemove: false, configStore: false, configured: [{ id: 'bot', values: { token: '••••••' } }] });
    await expect(rpc.methods.get('endpoint-add')!.handler({ id: 'new', values: { token: 'synthetic' } }, call)).rejects.toMatchObject({ code: 'unsupported' });
    const f = await accountRuntimeFixture({ noDatabase: true }); await expect(rpc.methods.get('endpoint-add')!.handler(f.request({ id: 'new', values: { token: 'synthetic' } }), f.call())).rejects.toMatchObject({ code: 'unsupported' });
  });
  it('shows an env field only as a whole ${VAR} without default; ${VAR:-default} is masked (the default can be the secret)', async () => {
    const rpc = createAdapterConsoleRpc({ ...spec, getConfig: () => ({ endpoints: [
      { id: 'plain', token: '${DEMO_TOKEN}' },
      { id: 'defaulted', token: '${DEMO_TOKEN:-synthetic-default-secret}' },
      { id: 'assigned', token: '${DEMO_TOKEN:=synthetic-assigned-secret}' },
      { id: 'malformed', token: '${DEMO_TOKEN' },
    ] }) });
    const status = await rpc.methods.get('status')!.handler({}, { signal: new AbortController().signal });
    expect(status).toMatchObject({ configured: [
      { id: 'plain', values: { token: '${DEMO_TOKEN}' } },
      { id: 'defaulted', values: { token: '••••••' } },
      { id: 'assigned', values: { token: '••••••' } },
      { id: 'malformed', values: { token: '••••••' } },
    ] });
    expect(JSON.stringify(status)).not.toContain('synthetic-');
  });
  it('exposes platform actions with existing permission metadata and filters the displayed action list', async () => {
    const handler = vi.fn(async () => ({ message: 'ok', details: { state: 'waiting' } }));
    const rpc = createAdapterConsoleRpc({ ...spec, availableActions: () => ['bind'], actions: { bind: { label: 'Bind', handler }, hidden: { label: 'Hidden', handler } } });
    expect(await rpc.methods.get('status')!.handler({}, { signal: new AbortController().signal })).toMatchObject({ actions: [{ name: 'bind', label: 'Bind', fields: [], options: [] }] });
    expect(rpc.methods.get('bind')!.requiredPermissions).toEqual(['demo:write']);
    await expect(rpc.methods.get('bind')!.handler({}, { signal: new AbortController().signal })).resolves.toEqual({ message: 'ok', details: { state: 'waiting' } });
  });
  it('rejects reserved action names', () => {
    expect(() => createAdapterConsoleRpc({ ...spec, actions: { 'endpoint-add': { label: 'Invalid', handler: async () => ({}) } } })).toThrow(/Reserved/);
  });
  it('projects rich field metadata (label, group, placeholder, options and i18n) when defined', async () => {
    const richSpec: AdapterConsoleSpec = {
      adapterKey: 'demo',
      adapterDisplayName: 'Demo',
      fields: [
        {
          key: 'mode',
          label: '连接模式',
          labelI18n: { en: 'Connection Mode' },
          group: '基础认证',
          groupI18n: { en: 'Basic Auth' },
          placeholder: 'websocket',
          placeholderI18n: { en: 'websocket' },
          options: [
            { value: 'websocket', label: 'WebSocket', labelI18n: { en: 'WebSocket' } },
            { value: 'webhook', label: 'Webhook', labelI18n: { en: 'Webhook' } },
          ],
        },
      ],
    };
    const rpc = createAdapterConsoleRpc(richSpec);
    const status = await rpc.methods.get('status')!.handler({}, { signal: new AbortController().signal });
    expect(status).toMatchObject({
      fields: [
        {
          key: 'mode',
          required: false,
          env: false,
          secret: false,
          label: '连接模式',
          labelI18n: { en: 'Connection Mode' },
          group: '基础认证',
          groupI18n: { en: 'Basic Auth' },
          placeholder: 'websocket',
          placeholderI18n: { en: 'websocket' },
          options: [
            { value: 'websocket', label: 'WebSocket', labelI18n: { en: 'WebSocket' } },
            { value: 'webhook', label: 'Webhook', labelI18n: { en: 'Webhook' } },
          ],
        },
        expect.objectContaining({
          key: 'commandPrefix',
          type: 'string',
          required: false,
          env: false,
          secret: false,
        }),
      ],
    });
  });

  it('merges COMMON_ENDPOINT_CONSOLE_FIELDS without duplicating adapter-defined commandPrefix', async () => {
    const defaultRpc = createAdapterConsoleRpc(spec);
    const defaultStatus = await defaultRpc.methods.get('status')!.handler({}, { signal: new AbortController().signal }) as {
      fields: Array<{ key: string; label?: string; labelI18n?: Record<string, string> }>;
    };
    const commonKeys = COMMON_ENDPOINT_CONSOLE_FIELDS.map(field => field.key);
    expect(commonKeys).toContain('commandPrefix');
    expect(defaultStatus.fields.map(field => field.key)).toEqual(['token', 'label', 'commandPrefix']);
    expect(defaultStatus.fields.find(field => field.key === 'commandPrefix')).toMatchObject({
      key: 'commandPrefix',
      labelI18n: expect.objectContaining({ zh: '命令前缀', en: 'Command prefix' }),
    });

    const customSpec: AdapterConsoleSpec = {
      adapterKey: 'custom',
      adapterDisplayName: 'Custom',
      fields: [
        { key: 'commandPrefix', label: '自定义前缀', labelI18n: { en: 'Custom prefix' }, placeholder: '!' },
        { key: 'token', env: true },
      ],
    };
    const customRpc = createAdapterConsoleRpc(customSpec);
    const customStatus = await customRpc.methods.get('status')!.handler({}, { signal: new AbortController().signal }) as {
      fields: Array<{ key: string; label?: string; placeholder?: string }>;
    };
    expect(customStatus.fields.map(field => field.key)).toEqual(['commandPrefix', 'token']);
    expect(customStatus.fields.filter(field => field.key === 'commandPrefix')).toHaveLength(1);
    expect(customStatus.fields[0]).toMatchObject({ key: 'commandPrefix', label: '自定义前缀', placeholder: '!' });
  });

  it('exposes commandPrefix in consoleRuntimeView mutableFields and updates it live via endpoint-update', async () => {
    const f = await accountRuntimeFixture();
    const rpc = createAdapterConsoleRpc(spec);
    const call = f.call();
    await rpc.methods.get('endpoint-add')!.handler(f.request({ id: 'bot', values: { token: 'synthetic', commandPrefix: '/' } }), call);
    const row = f.adapter.list()[0]!;
    await rpc.methods.get('endpoint-start')!.handler(f.request({ instanceId: row.instanceId }), call);
    await vi.waitFor(() => expect(f.adapter.list()[0]!.started).toBe(true));
    const live = f.adapter.getEndpoint(row.instanceId)!;

    const status = await rpc.methods.get('status')!.handler({}, call) as {
      runtime: { canUpdate: boolean; mutableFields: string[] };
      configured: Array<{ id: string; values: Record<string, string> }>;
    };
    expect(status.runtime.canUpdate).toBe(true);
    expect(status.runtime.mutableFields).toContain('commandPrefix');
    expect(status.configured[0]?.values.commandPrefix).toBe('/');
    expect(consoleRuntimeView(spec, call, f.adapter).mutableFields).toContain('commandPrefix');

    await rpc.methods.get('endpoint-update')!.handler(f.request({ instanceId: row.instanceId, values: { commandPrefix: '!' } }), call);
    expect(f.adapter.configuredCommandPrefix(row.instanceId)).toBe('!');
    expect(f.adapter.getEndpoint(row.instanceId)).toBe(live);
    expect(live.disconnect).not.toHaveBeenCalled();

    // Preserves trailing space in commandPrefix and allows clearing to empty string.
    await rpc.methods.get('endpoint-update')!.handler(f.request({ instanceId: row.instanceId, values: { commandPrefix: '/ ' } }), call);
    expect(f.adapter.configuredCommandPrefix(row.instanceId)).toBe('/ ');

    await rpc.methods.get('endpoint-update')!.handler(f.request({ instanceId: row.instanceId, values: { commandPrefix: '' } }), call);
    expect(f.adapter.configuredCommandPrefix(row.instanceId)).toBe('');
  });

  it('preserves explicit empty commandPrefix on endpoint-add and endpoint-replace to override YAML creationDefaults', async () => {
    const f = await accountRuntimeFixture({ config: { commandPrefix: '/', endpoints: [] } });
    const rpc = createAdapterConsoleRpc(spec);
    const call = f.call();

    // Explicit empty string and whitespace-only commandPrefix both store "" and override creationDefaults ("/").
    await rpc.methods.get('endpoint-add')!.handler(f.request({ id: 'clear-empty', values: { token: 'synthetic', label: '', commandPrefix: '' } }), call);
    await rpc.methods.get('endpoint-add')!.handler(f.request({ id: 'clear-spaces', values: { token: 'synthetic', commandPrefix: '   ' } }), call);
    await rpc.methods.get('endpoint-add')!.handler(f.request({ id: 'inherit-default', values: { token: 'synthetic' } }), call);

    const byId = new Map(f.adapter.list().map(row => [row.endpointId, row]));
    expect(f.adapter.configuredCommandPrefix(byId.get('clear-empty')!.instanceId)).toBe('');
    expect(f.adapter.configuredCommandPrefix(byId.get('clear-spaces')!.instanceId)).toBe('');
    expect(f.adapter.configuredCommandPrefix(byId.get('inherit-default')!.instanceId)).toBe('/');
    // Other optional empty fields in non-patch mode stay omitted.
    const saved = f.repository.state.get(f.adapter.descriptor.id)!.endpoints;
    expect(saved.find(entry => entry.endpointId === 'clear-empty')!.config).not.toHaveProperty('label');
    expect(saved.find(entry => entry.endpointId === 'clear-empty')!.config.commandPrefix).toBe('');

    // endpoint-replace with explicit empty commandPrefix overrides YAML creationDefaults instead of inheriting "/".
    await rpc.methods.get('endpoint-replace')!.handler(f.request({
      instanceId: byId.get('inherit-default')!.instanceId,
      id: 'replaced-clear',
      values: { token: 'rotated', commandPrefix: '' },
    }), call);
    const replacedClear = f.adapter.list().find(row => row.endpointId === 'replaced-clear')!;
    expect(f.adapter.configuredCommandPrefix(replacedClear.instanceId)).toBe('');

    // endpoint-replace omitting commandPrefix still inherits YAML creationDefaults ("/").
    await rpc.methods.get('endpoint-replace')!.handler(f.request({
      instanceId: byId.get('clear-empty')!.instanceId,
      id: 'replaced-inherit',
      values: { token: 'rotated' },
    }), call);
    const replacedInherit = f.adapter.list().find(row => row.endpointId === 'replaced-inherit')!;
    expect(f.adapter.configuredCommandPrefix(replacedInherit.instanceId)).toBe('/');
  });

  it('unlocks canUpdate and commandPrefix in mutableFields even when Adapter declares no configurationUpdateFields', async () => {
    const root = rootPluginId();
    const connect = vi.fn(async () => undefined);
    class MinimalEndpoint implements Endpoint {
      readonly [endpointSpec] = createEndpointSpecification(this, { start: connect, open() {}, close() {}, stop() {}, send: async () => 'id' });
    }
    class MinimalAdapter extends Adapter<MinimalEndpoint> {
      protected createEndpoint() { return new MinimalEndpoint(); }
    }
    const adapter = new MinimalAdapter();
    const slot = createCapabilitySlot({ owner: root, feature: adapterFeatureId, localName: 'minimal', source: '/fixture/adapters/minimal/index.ts',
      definition: defineAdapter({ capabilities: ['inbound', 'outbound'], createAdapter: () => adapter }) });
    let savedRevision = 0;
    const endpoints: import('../src/index.js').EndpointDesiredRecord[] = [];
    const repository = {
      load: async () => ({ revision: savedRevision, endpoints: structuredClone(endpoints) }),
      compareAndSet: async (_id: unknown, expected: number | null, next: readonly import('../src/index.js').EndpointDesiredRecord[]) => {
        if (savedRevision !== expected) throw new AdapterManagementError('conflict', 'conflict');
        savedRevision += 1;
        endpoints.splice(0, endpoints.length, ...structuredClone(next));
        return { revision: savedRevision, endpoints: structuredClone(endpoints) };
      },
    };
    const state: SnapshotState = {
      root,
      tree: new Map([[root, { id: root, instanceKey: 'root', packageName: 'fixture', packageRoot: '/fixture', children: [] }]]),
      config: new Map([[root, { endpoints: [] }]]),
      resources: new Map([[root, new Map([[endpointEventGatewayToken.id, { receive: async () => undefined }]])]]),
      capabilities: new Map([[slot.id, slot]]),
      projections: new Map(),
    };
    const index = await AdapterIndex.create([slot], createSnapshotView(0, state), new AbortController().signal, { repository });
    try {
      await index.activate(new AbortController().signal);
      const minimalSpec: AdapterConsoleSpec = { adapterKey: 'minimal', adapterDisplayName: 'Minimal', fields: [{ key: 'label' }] };
      const rpc = createAdapterConsoleRpc(minimalSpec);
      const call: PluginConsoleRpcCall = { signal: new AbortController().signal, runtime: { owner: root, generation: 0, operator: true, project: () => index.forOwner(root) } };
      const status = await rpc.methods.get('status')!.handler({}, call) as { runtime: { canUpdate: boolean; mutableFields: string[] } };
      expect(status.runtime.canUpdate).toBe(true);
      expect(status.runtime.mutableFields).toEqual(['commandPrefix']);
      expect(consoleRuntimeView(minimalSpec, call, adapter).mutableFields).toEqual(['commandPrefix']);
    } finally {
      await index.stop();
    }
  });

  it('splits ${ENV_VAR} references on endpoint-add, endpoint-update, and endpoint-replace and resolves them at start', async () => {
    const env: Record<string, string> = {
      CONSOLE_TOKEN: 'resolved-console-token',
      ROTATED_TOKEN: 'resolved-rotated-token',
      REPLACED_TOKEN: 'resolved-replaced-token',
    };
    const f = await accountRuntimeFixture({
      persistence: {
        secrets: {
          resolve: async (reference: string) => {
            const match = /^\$\{([A-Z0-9_]+)\}$/u.exec(reference);
            const value = match ? env[match[1]!] : undefined;
            if (!value) throw new AdapterManagementError('invalid_configuration', 'unset');
            return value;
          },
        },
      },
    });
    const rpc = createAdapterConsoleRpc(spec), call = f.call();
    await rpc.methods.get('endpoint-add')!.handler(f.request({ id: 'env-bot', values: { token: '${CONSOLE_TOKEN}', label: 'v1' } }), call);
    const savedAdd = f.repository.state.get(f.adapter.descriptor.id)!.endpoints[0]!;
    expect(savedAdd.config).toEqual({ id: 'env-bot', label: 'v1' });
    expect(savedAdd.secretRefs).toEqual({ token: '${CONSOLE_TOKEN}' });

    // Starting resolves ${CONSOLE_TOKEN} into the live endpoint config.
    await rpc.methods.get('endpoint-start')!.handler(f.request({ instanceId: savedAdd.instanceId }), call);
    await vi.waitFor(() => expect(f.adapter.list()[0]!.started).toBe(true));
    expect(f.adapter.created[0]!.config).toMatchObject({ token: 'resolved-console-token' });

    // Patching with ${ROTATED_TOKEN} updates secretRefs; patching with a literal removes secretRefs.
    await rpc.methods.get('endpoint-update')!.handler(f.request({ instanceId: savedAdd.instanceId, values: { token: '${ROTATED_TOKEN}' } }), call);
    expect(f.repository.state.get(f.adapter.descriptor.id)!.endpoints[0]!.secretRefs).toEqual({ token: '${ROTATED_TOKEN}' });
    expect(f.repository.state.get(f.adapter.descriptor.id)!.endpoints[0]!.config).not.toHaveProperty('token');

    await rpc.methods.get('endpoint-update')!.handler(f.request({ instanceId: savedAdd.instanceId, values: { token: 'literal-token' } }), call);
    expect(f.repository.state.get(f.adapter.descriptor.id)!.endpoints[0]!.secretRefs).toBeUndefined();
    expect(f.repository.state.get(f.adapter.descriptor.id)!.endpoints[0]!.config).toMatchObject({ token: 'literal-token' });

    // Replacing with ${REPLACED_TOKEN} moves it into secretRefs.
    await rpc.methods.get('endpoint-replace')!.handler(f.request({ instanceId: savedAdd.instanceId, id: 'env-bot-2', values: { token: '${REPLACED_TOKEN}' } }), call);
    const savedReplace = f.repository.state.get(f.adapter.descriptor.id)!.endpoints[0]!;
    expect(savedReplace.secretRefs).toEqual({ token: '${REPLACED_TOKEN}' });
    expect(savedReplace.config).not.toHaveProperty('token');

    // Entering an unset ${UNSET_VAR} fails with invalid_input naming the missing env var.
    await expect(rpc.methods.get('endpoint-add')!.handler(f.request({ id: 'bad-env', values: { token: '${UNSET_CONSOLE_TOKEN}' } }), call))
      .rejects.toMatchObject({ code: 'invalid_input', message: expect.stringContaining('UNSET_CONSOLE_TOKEN') });
  });

  it('does not mask non-secret env fields like corpId while still masking secret fields', async () => {
    const corpSpec: AdapterConsoleSpec = {
      adapterKey: 'demo',
      adapterDisplayName: 'Demo',
      fields: [
        { key: 'corpId', required: true, env: true },
        { key: 'token', required: true, env: true },
        { key: 'customSecret', secret: true },
      ],
    };
    const f = await accountRuntimeFixture();
    const rpc = createAdapterConsoleRpc(corpSpec), call = f.call();
    await rpc.methods.get('endpoint-add')!.handler(f.request({
      id: 'corp-bot',
      values: { corpId: 'ww1234567890', token: 'secret-token-value', customSecret: 'secret-custom-value' },
    }), call);
    const status = await rpc.methods.get('status')!.handler({}, call) as {
      fields: Array<{ key: string; env: boolean; secret: boolean }>;
      configured: Array<{ id: string; values: Record<string, string> }>;
    };
    expect(status.fields.find(field => field.key === 'corpId')).toMatchObject({ env: true, secret: false });
    expect(status.fields.find(field => field.key === 'token')).toMatchObject({ env: true, secret: true });
    expect(status.fields.find(field => field.key === 'customSecret')).toMatchObject({ env: false, secret: true });
    expect(status.configured[0]!.values).toEqual({
      corpId: 'ww1234567890',
      token: '••••••',
      customSecret: '••••••',
    });

    // Read-only static config view also shows literal corpId while masking secret fields.
    const staticRpc = createAdapterConsoleRpc({
      ...corpSpec,
      getConfig: () => ({ endpoints: [{ id: 'corp-bot', corpId: 'ww999', token: 'secret-token-value', customSecret: 'secret-custom-value' }] }),
    });
    const staticStatus = await staticRpc.methods.get('status')!.handler({}, { signal: new AbortController().signal }) as {
      configured: Array<{ id: string; values: Record<string, string> }>;
    };
    expect(staticStatus.configured[0]!.values).toEqual({
      corpId: 'ww999',
      token: '••••••',
      customSecret: '••••••',
    });
  });

  it('reuses unchanged saved secrets and secretRefs during endpoint-replace when omitted or blank, while rejecting masked sentinel', async () => {
    const multiSecretSpec: AdapterConsoleSpec = {
      adapterKey: 'demo',
      adapterDisplayName: 'Demo',
      fields: [
        { key: 'token', required: true, env: true, secret: true },
        { key: 'signingSecret', required: true, env: true, secret: true },
        { key: 'label' },
      ],
    };
    const f = await accountRuntimeFixture({
      persistence: {
        secrets: { resolve: async () => 'resolved-signing-secret' },
      },
    });
    const rpc = createAdapterConsoleRpc(multiSecretSpec), call = f.call();
    await rpc.methods.get('endpoint-add')!.handler(f.request({
      id: 'bot-a',
      values: { token: 'literal-bot-token', signingSecret: '${SIGNING_SECRET}', label: 'before' },
    }), call);
    const original = f.adapter.list()[0]!;

    // Submitting literal mask sentinel on replace is still rejected.
    await expect(rpc.methods.get('endpoint-replace')!.handler(f.request({
      instanceId: original.instanceId,
      id: 'bot-b',
      values: { signingSecret: '••••••', label: 'after' },
    }), call)).rejects.toMatchObject({ code: 'invalid_input' });

    // Replace id and label while omitting token and leaving signingSecret blank.
    await rpc.methods.get('endpoint-replace')!.handler(f.request({
      instanceId: original.instanceId,
      id: 'bot-b',
      values: { signingSecret: '', label: 'after' },
    }), call);
    const replaced = f.repository.state.get(f.adapter.descriptor.id)!.endpoints[0]!;
    expect(replaced.endpointId).toBe('bot-b');
    expect(replaced.config).toMatchObject({ id: 'bot-b', token: 'literal-bot-token', label: 'after' });
    expect(replaced.secretRefs).toEqual({ signingSecret: '${SIGNING_SECRET}' });
  });

  it('accepts native number and boolean values for typed fields while rejecting invalid types', async () => {
    const typedSpec: AdapterConsoleSpec = {
      adapterKey: 'typed-demo',
      adapterDisplayName: 'Typed Demo',
      fields: [
        { key: 'token', required: true, env: true },
        { key: 'smtp.port', type: 'number' },
        { key: 'smtp.secure', type: 'boolean' },
        { key: 'metadata', type: 'json' },
      ],
    };
    const f = await accountRuntimeFixture();
    const rpc = createAdapterConsoleRpc(typedSpec);
    const call = f.call();

    await rpc.methods.get('endpoint-add')!.handler(f.request({
      id: 'bot-typed',
      values: { token: 'synthetic', 'smtp.port': 465, 'smtp.secure': true, metadata: { tags: ['a', 'b'], retries: 3 } },
    }), call);
    const row = f.adapter.list()[0]!;
    expect(f.repository.state.get(f.adapter.descriptor.id)!.endpoints[0]!.config).toMatchObject({
      token: 'synthetic',
      smtp: { port: 465, secure: true },
      metadata: { tags: ['a', 'b'], retries: 3 },
    });

    await rpc.methods.get('endpoint-update')!.handler(f.request({
      instanceId: row.instanceId,
      values: { 'smtp.port': 587, 'smtp.secure': false, metadata: ['one', 'two'] },
    }), call);
    expect(f.repository.state.get(f.adapter.descriptor.id)!.endpoints[0]!.config).toMatchObject({
      smtp: { port: 587, secure: false },
      metadata: ['one', 'two'],
    });

    await rpc.methods.get('endpoint-update')!.handler(f.request({
      instanceId: row.instanceId,
      values: { 'smtp.port': '2525', 'smtp.secure': 'true', metadata: '{"ok":true}' },
    }), call);
    expect(f.repository.state.get(f.adapter.descriptor.id)!.endpoints[0]!.config).toMatchObject({
      smtp: { port: 2525, secure: true },
      metadata: { ok: true },
    });

    await expect(rpc.methods.get('endpoint-update')!.handler(f.request({
      instanceId: row.instanceId,
      values: { 'smtp.port': Number.NaN },
    }), call)).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(rpc.methods.get('endpoint-update')!.handler(f.request({
      instanceId: row.instanceId,
      values: { 'smtp.secure': 1 },
    }), call)).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(rpc.methods.get('endpoint-update')!.handler(f.request({
      instanceId: row.instanceId,
      values: { metadata: '{invalid' },
    }), call)).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(rpc.methods.get('endpoint-update')!.handler(f.request({
      instanceId: row.instanceId,
      values: { metadata: '{"__proto__":{"polluted":true}}' },
    }), call)).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(rpc.methods.get('endpoint-update')!.handler(f.request({
      instanceId: row.instanceId,
      values: { token: 123 },
    }), call)).rejects.toMatchObject({ code: 'invalid_input' });
  });
});

it('does not use the removed configuration-file account writer when a runtime directory is absent', async () => {
  const writer = { list: vi.fn(), add: vi.fn(), remove: vi.fn() };
  // A JavaScript caller can still pass an extra argument; the runtime must never consult it.
  const rpc: ReturnType<typeof createAdapterConsoleRpc> = Reflect.apply(createAdapterConsoleRpc, undefined, [spec, { has: () => true, use: () => writer }]);
  const call = { signal: new AbortController().signal };
  await expect(rpc.methods.get('endpoint-add')!.handler({ id: 'new', values: { token: 'synthetic-only' } }, call)).rejects.toMatchObject({ code: 'unsupported' });
  await expect(rpc.methods.get('endpoint-remove')!.handler({ id: 'bot' }, call)).rejects.toMatchObject({ code: 'unsupported' });
  expect(writer.list).not.toHaveBeenCalled(); expect(writer.add).not.toHaveBeenCalled(); expect(writer.remove).not.toHaveBeenCalled();
});
