import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { childPluginId, createCapabilitySlot, createSnapshotView, rootPluginId,
  type CapabilityId, type PluginId, type PluginNodeSnapshot, type SnapshotState, type TokenId } from '@zhin.js/kernel';
import { Adapter, AdapterIndex, AdapterManagementError, adapterFeatureId, compareEndpointConfiguration, compareEndpointDirectories, configuredEndpointSeeds,
  createEndpointSpecification, defineAdapter, isEndpointConfigDivergence, placeholderVariable, endpointEventGatewayToken, endpointSpec, endpointWritebackEntry,
  splitEnvironmentReferences, type Endpoint, type EndpointConfigSource, type EndpointCreationContext, type EndpointDesiredRecord,
  type EndpointDesiredRepository, type EndpointDesiredSnapshot, type EndpointSecretResolver } from '../src/index.js';

const SECRET = 'resolved-credential-value-1234567890';

class StubEndpoint extends EventEmitter implements Endpoint {
  readonly [endpointSpec];
  constructor(readonly config: Record<string, unknown>, start: () => Promise<void>) {
    super();
    this[endpointSpec] = createEndpointSpecification(this, {
      start, open() {}, close() {}, stop: async () => undefined, send: async () => 'message-id', transportState: 'open',
    });
  }
}

class StubAdapter extends Adapter<StubEndpoint> {
  readonly created: StubEndpoint[] = [];
  failWith?: unknown;
  identity?: readonly string[];
  preparing = false;
  override get configurationIdentityFields(): readonly string[] | undefined { return this.identity; }
  credentialFields: readonly string[] = [];
  override get configurationCredentialFields(): readonly string[] { return this.credentialFields; }
  protected override validateConfiguration(config: Readonly<Record<string, unknown>>): void {
    if (config.invalid === true) throw new AdapterManagementError('invalid_configuration', 'invalid account configuration');
  }
  protected override prepareConfiguration(config: Readonly<Record<string, unknown>>, identity: Readonly<{ instanceId: string }>) {
    return this.preparing ? { ...config, dataDir: `data/${identity.instanceId}` } : config;
  }
  protected createEndpoint(config: Record<string, unknown>, _context: EndpointCreationContext): StubEndpoint {
    const failure = this.failWith;
    const endpoint = new StubEndpoint(config, async () => { if (failure) throw failure; });
    this.created.push(endpoint);
    return endpoint;
  }
}

class Repository implements EndpointDesiredRepository {
  readonly state = new Map<CapabilityId, EndpointDesiredSnapshot>();
  readonly load = vi.fn(async (id: CapabilityId) => structuredClone(this.state.get(id)));
  readonly compareAndSet = vi.fn(async (id: CapabilityId, expected: number | null, endpoints: readonly EndpointDesiredRecord[], commitId?: string) => {
    if ((this.state.get(id)?.revision ?? null) !== expected) throw new AdapterManagementError('conflict', 'conflict');
    const next = structuredClone({ revision: (expected ?? 0) + 1, endpoints, commitId });
    this.state.set(id, next);
    return next;
  });
}

class ConfigFile implements EndpointConfigSource {
  revision = 'r1';
  block: Record<string, unknown> | undefined;
  readonly writes: Array<{ endpoints: readonly Readonly<Record<string, unknown>>[]; expectedRevision: string }> = [];
  clearImportedEndpoints?: EndpointConfigSource['clearImportedEndpoints'];
  constructor(block: Record<string, unknown> | undefined) { this.block = block; }
  async read() { return { config: structuredClone(this.block), revision: this.revision }; }
  async writeEndpoints(_owner: PluginId, endpoints: readonly Readonly<Record<string, unknown>>[], expectedRevision: string) {
    this.writes.push({ endpoints: structuredClone(endpoints), expectedRevision });
    if (expectedRevision !== this.revision) throw new AdapterManagementError('conflict', 'file changed');
    this.block = { ...this.block, endpoints: structuredClone(endpoints) };
    this.revision = `r${Number(this.revision.slice(1)) + 1}`;
    return { revision: this.revision };
  }
  resolveIdentifier(value: string) { return value === '${MAIN_ID}' ? 'main' : value; }
  /** In-process comparison only; `${MAIN_SECRET}` is set to the saved credential, `${OTHER_SECRET}` to another one. */
  environment: Record<string, string> = { MAIN_SECRET: SECRET, OTHER_SECRET: 'some-other-credential' };
  resolveReference(value: string) {
    let missing = false;
    const expanded = value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/gu, (_match, name: string) => {
      if (!Object.hasOwn(this.environment, name)) { missing = true; return ''; }
      return this.environment[name]!;
    });
    return missing ? undefined : expanded;
  }
  isSecretKey(key: string) { return /secret|token/iu.test(key); }
}

const secrets: EndpointSecretResolver = {
  resolve: vi.fn(async (reference: string) => {
    if (reference === '${MAIN_SECRET}' || reference === '${NEW_SECRET}') return SECRET;
    throw new AdapterManagementError('invalid_configuration', 'unset');
  }),
};

const disposers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose().catch(() => undefined);
  vi.restoreAllMocks();
});

async function fixture(options: { saved?: readonly EndpointDesiredRecord[]; block?: Record<string, unknown> } = {}) {
  const root = rootPluginId(), owner = childPluginId(root, 'one');
  const adapter = new StubAdapter();
  const slot = createCapabilitySlot({ owner, feature: adapterFeatureId, localName: 'stub', source: '/fixture/adapters/stub/index.ts',
    definition: defineAdapter({ capabilities: ['inbound', 'outbound'], createAdapter: () => adapter }) });
  const repository = new Repository();
  if (options.saved) repository.state.set(slot.id, { revision: 1, endpoints: options.saved.map(record => ({ ...record,
    canonicalId: `${slot.id}~${record.endpointId}` as CapabilityId })) });
  const configFile = new ConfigFile(options.block);
  const state: SnapshotState = { root, tree: new Map<PluginId, PluginNodeSnapshot>([
    [root, { id: root, instanceKey: 'root', packageName: 'fixture', packageRoot: '/fixture', children: [owner] }],
    [owner, { id: owner, parent: root, instanceKey: 'one', packageName: 'fixture-child', packageRoot: '/fixture/child', children: [] }],
  ]), config: new Map([[owner, {}]]), capabilities: new Map([[slot.id, slot]]), projections: new Map(),
  resources: new Map([[owner, new Map<TokenId, unknown>([[endpointEventGatewayToken.id, {
    async run<T>(this: import('@zhin.js/adapter').EndpointEventGateway, receive: (receipt: import('@zhin.js/adapter').EndpointReceipt) => T | Promise<T>) { return receive(this); },
    receive: async () => undefined }]])]]) };
  const index = await AdapterIndex.create([slot], createSnapshotView(0, state), new AbortController().signal,
    { repository, secrets, configSource: configFile, startGraceMs: 0 });
  disposers.push(() => index.stop());
  await index.activate(new AbortController().signal);
  return { adapter, index, repository, configFile, slot };
}

const saved = (endpointId: string, config: Record<string, unknown>, extra: Partial<EndpointDesiredRecord> = {}): EndpointDesiredRecord => ({
  instanceId: endpointId, canonicalId: endpointId as CapabilityId, endpointId, revision: 1, desiredEnabled: true, config: { id: endpointId, ...config }, ...extra,
});

describe('configured endpoint seeds and comparison', () => {
  it('expands entries like the startup seed, resolving only ids', () => {
    const seeds = configuredEndpointSeeds({ mode: 'ws', endpoints: [{ id: '${MAIN_ID}', secret: '${MAIN_SECRET}' }, { id: 'b', mode: 'http' }, { nope: 1 }] },
      'stub', value => value === '${MAIN_ID}' ? 'main' : value);
    expect(seeds.map(seed => [seed.endpointId, seed.config])).toEqual([
      ['main', { mode: 'ws', id: 'main', secret: '${MAIN_SECRET}' }],
      ['b', { mode: 'http', id: 'b' }],
    ]);
    expect(configuredEndpointSeeds({ token: 'x' }, 'stub')).toEqual([{ endpointId: 'stub', singleton: true, config: { token: 'x' } }]);
  });

  it('compares references by spelling, reports paths only and marks reference-vs-value as unverified', () => {
    const seeds = configuredEndpointSeeds({ endpoints: [
      { id: 'same', secret: '${A}' }, { id: 'ref-changed', secret: '${B2}' }, { id: 'legacy', secret: '${C}', url: 'wss://x' },
      { id: 'new', secret: '${D}' },
    ] }, 'stub');
    const records = [saved('same', {}, { secretRefs: { secret: '${A}' } }), saved('ref-changed', {}, { secretRefs: { secret: '${B}' } }),
      saved('legacy', { secret: SECRET, url: 'wss://y' }), saved('gone', { secret: SECRET })];
    const { entries, unverified } = compareEndpointDirectories(seeds, records, key => key === 'secret');
    expect(entries).toEqual([
      { id: 'ref-changed', kind: 'changed', instanceId: 'ref-changed', desiredEnabled: true, fields: [{ path: 'secret', sensitive: true }] },
      { id: 'legacy', kind: 'changed', instanceId: 'legacy', desiredEnabled: true, fields: [{ path: 'url', sensitive: false }] },
      { id: 'new', kind: 'config_only' },
      { id: 'gone', kind: 'snapshot_only', instanceId: 'gone', desiredEnabled: true },
    ]);
    expect(unverified).toEqual([{ id: 'legacy', paths: ['secret'] }]);
    expect(JSON.stringify({ entries, unverified })).not.toContain(SECRET);
  });

  it('moves ${VAR} leaves into secretRefs and refuses references inside lists', () => {
    expect(splitEnvironmentReferences({ id: 'a', secret: '${S}', nested: { token: '${T}', plain: 1 } })).toEqual({
      config: { id: 'a', nested: { plain: 1 } }, secretRefs: { secret: '${S}', 'nested.token': '${T}' } });
    expect(() => splitEnvironmentReferences({ id: 'a', list: ['${S}'] })).toThrow(expect.objectContaining({ code: 'unsupported' }));
  });

  it('keeps a value containing ${ that is not a valid reference in secretRefs (never in the stored configuration)', () => {
    // An unclosed reference or a literal token containing `${`: kept as a stored reference so it stays
    // masked and is resolved literally at start, as accounts imported by earlier versions were.
    expect(splitEnvironmentReferences({ id: 'a', secret: '${QQ_SECRET', token: 'tok${en', plain: 'x' })).toEqual({
      config: { id: 'a', plain: 'x' }, secretRefs: { secret: '${QQ_SECRET', token: 'tok${en' } });
    // Such an account imported before compares equal to the same file entry (no spurious drift).
    expect(compareEndpointConfiguration({ id: 'a', secret: '${QQ_SECRET' },
      { config: { id: 'a' }, secretRefs: { secret: '${QQ_SECRET' } })).toEqual({ fields: [], unverified: [] });
  });

  it('writes credentials back only as references or placeholders', () => {
    const written = endpointWritebackEntry({ adapter: 'qq', base: { mode: 'ws', token: '${BASE_TOKEN}' },
      existing: { id: '${MAIN_ID}', secret: '${MAIN_SECRET}' },
      record: { endpointId: 'main', config: { id: 'main', mode: 'ws', secret: SECRET, token: SECRET, password: SECRET, url: 'wss://x' },
        secretRefs: { appKey: '${APP_KEY}' } },
      isSecretKey: key => /secret|token|password|key/iu.test(key), resolveIdentifier: value => value === '${MAIN_ID}' ? 'main' : value,
      // Both file references resolve to the saved credential: they are kept (own) / stay inherited (base).
      resolveReference: value => (value === '${MAIN_SECRET}' || value === '${BASE_TOKEN}' ? SECRET : undefined) });
    expect(written.entry).toEqual({ id: '${MAIN_ID}', appKey: '${APP_KEY}', secret: '${MAIN_SECRET}', password: '${QQ_MAIN_PASSWORD}', url: 'wss://x' });
    expect(written.placeholders).toEqual([{ id: 'main', path: 'password', variable: 'QQ_MAIN_PASSWORD' }]);
    expect(JSON.stringify(written)).not.toContain(SECRET);
  });

  it('never keeps a file reference that resolves to another credential than the saved account holds', () => {
    const isSecretKey = (key: string) => /secret|token|password/iu.test(key);
    const environment: Record<string, string> = { MAIN_SECRET: 'stale-credential', BASE_TOKEN: 'stale-token', MODE: 'http' };
    const resolveReference = (value: string) => {
      const name = /^\$\{([A-Z_]+)\}$/u.exec(value)?.[1];
      return name && Object.hasOwn(environment, name) ? environment[name] : undefined;
    };
    const record = { endpointId: 'main', config: { id: 'main', secret: SECRET, token: SECRET, password: SECRET, mode: 'ws' } };
    const written = endpointWritebackEntry({ adapter: 'qq', base: { token: '${BASE_TOKEN}', mode: '${MODE}' },
      existing: { id: 'main', secret: '${MAIN_SECRET}', password: '${UNSET_PASSWORD}' }, record, isSecretKey, resolveReference });
    expect(written.entry).toEqual({
      id: 'main',
      // Different value behind ${MAIN_SECRET}: a new placeholder, never the old name again.
      secret: '${QQ_MAIN_SECRET}',
      // The inherited ${BASE_TOKEN} resolves to another token: the entry overrides it with a placeholder.
      token: '${QQ_MAIN_TOKEN}',
      // ${UNSET_PASSWORD} cannot be compared: placeholder as well.
      password: '${QQ_MAIN_PASSWORD}',
      // Not a credential: the saved value is written over a reference that resolves differently.
      mode: 'ws',
    });
    expect(written.placeholders).toEqual([
      { id: 'main', path: 'password', variable: 'QQ_MAIN_PASSWORD', reason: 'reference_unresolved' },
      { id: 'main', path: 'secret', variable: 'QQ_MAIN_SECRET', reason: 'reference_mismatch' },
      { id: 'main', path: 'token', variable: 'QQ_MAIN_TOKEN', reason: 'reference_mismatch' },
    ]);
    // A mismatching reference that already uses the placeholder name gets a fresh one.
    const same = endpointWritebackEntry({ adapter: 'qq', base: {}, existing: { id: 'main', secret: '${QQ_MAIN_SECRET}' },
      record: { endpointId: 'main', config: { id: 'main', secret: SECRET } }, isSecretKey,
      resolveReference: () => 'stale-credential' });
    expect(same.entry).toEqual({ id: 'main', secret: '${QQ_MAIN_SECRET_NEW}' });
    expect(same.placeholders).toEqual([{ id: 'main', path: 'secret', variable: 'QQ_MAIN_SECRET_NEW', reason: 'reference_mismatch' }]);
    // Without a resolver nothing can be compared: never inherit silently.
    expect(endpointWritebackEntry({ adapter: 'qq', base: { token: '${BASE_TOKEN}' }, existing: { id: 'main' },
      record: { endpointId: 'main', config: { id: 'main', token: SECRET } }, isSecretKey }).entry).toEqual({ id: 'main', token: '${QQ_MAIN_TOKEN}' });
    expect(JSON.stringify([written, same])).not.toContain(SECRET);
    expect(JSON.stringify([written, same])).not.toContain('stale-credential');
  });

  it('detects credentials in URL userinfo, query parameters and lists by value', () => {
    const isSecretKey = (key: string) => /secret|password|token$/iu.test(key);
    const written = endpointWritebackEntry({ adapter: 'qq', base: {}, existing: { id: 'main' }, isSecretKey,
      record: { endpointId: 'main', config: { id: 'main',
        url: 'ws://user:pw@host:8080/ws', reverse: 'wss://host/ws?access_token=abc123', api: 'https://host/v1?sign=deadbeef&x=1',
        plain: 'wss://host/ws?mode=1', nested: { endpoint: 'http://token@host/' } } } });
    expect(written.entry).toEqual({ id: 'main', url: '${QQ_MAIN_URL}', reverse: '${QQ_MAIN_REVERSE}', api: '${QQ_MAIN_API}',
      plain: 'wss://host/ws?mode=1', nested: { endpoint: '${QQ_MAIN_NESTED_ENDPOINT}' } });
    expect(written.placeholders.map(item => item.path)).toEqual(['api', 'nested.endpoint', 'reverse', 'url']);
    const text = JSON.stringify(written);
    for (const leaked of ['user:pw', 'abc123', 'deadbeef', 'token@']) expect(text).not.toContain(leaked);
    // A list of credentials cannot be referenced as a whole: refused rather than written in plaintext.
    for (const config of [{ id: 'main', tokens: ['t-1', 't-2'] }, { id: 'main', upstreams: ['ws://u:p@a/'] },
      { id: 'main', accounts: [{ name: 'a', password: 'p' }] }]) {
      expect(() => endpointWritebackEntry({ adapter: 'qq', base: {}, isSecretKey, record: { endpointId: 'main', config } }), JSON.stringify(Object.keys(config)))
        .toThrow(expect.objectContaining({ code: 'unsupported' }));
    }
    // Lists without credentials (and empty lists) are written as before.
    expect(endpointWritebackEntry({ adapter: 'qq', base: {}, isSecretKey,
      record: { endpointId: 'main', config: { id: 'main', groups: ['1', '2'], tokens: [] } } }).entry)
      .toEqual({ id: 'main', groups: ['1', '2'], tokens: [] });
  });

  it('compares a file reference with the saved value in-process for drift', () => {
    const seeds = configuredEndpointSeeds({ endpoints: [{ id: 'same', secret: '${GOOD}' }, { id: 'other', secret: '${BAD}' },
      { id: 'unset', secret: '${NONE}' }] }, 'stub');
    const records = [saved('same', { secret: SECRET }), saved('other', { secret: SECRET }), saved('unset', { secret: SECRET })];
    const resolve = (value: string) => (value === '${GOOD}' ? SECRET : value === '${BAD}' ? 'another' : undefined);
    const { entries, unverified } = compareEndpointDirectories(seeds, records, key => key === 'secret', resolve);
    expect(entries).toEqual([{ id: 'other', kind: 'changed', instanceId: 'other', desiredEnabled: true, fields: [{ path: 'secret', sensitive: true }] }]);
    expect(unverified).toEqual([{ id: 'unset', paths: ['secret'] }]);
    expect(JSON.stringify({ entries, unverified })).not.toContain(SECRET);
  });
});

describe('Adapter configuration drift, import and write-back', () => {
  it('reports no drift while the configuration file still seeds the accounts', async () => {
    const { adapter } = await fixture({ block: { endpoints: [{ id: 'a' }] } });
    await expect(adapter.configDrift()).resolves.toMatchObject({ authority: 'config', revision: null, entries: [] });
  });

  it('logs the drift once on restore with ids and kinds only', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const { adapter } = await fixture({ saved: [saved('gone', { secret: SECRET })], block: { endpoints: [{ id: 'new', secret: '${NEW_SECRET}' }] } });
    const drift = await adapter.configDrift();
    expect(drift).toMatchObject({ authority: 'snapshot', revision: 1, configRevision: 'r1' });
    expect(drift.entries.map(entry => [entry.id, entry.kind])).toEqual([['new', 'config_only'], ['gone', 'snapshot_only']]);
    await new Promise(resolve => setTimeout(resolve, 0));
    const output = [...warn.mock.calls, ...log.mock.calls].flat().join('\n');
    expect(output).toContain('endpoint_config_drift');
    expect(output).toContain('configOnly: new');
    expect(output).toContain('savedOnly: gone');
    expect(output).not.toContain(SECRET);
  });

  it('does not report an account added in the Console as missing from the file (#1250 console-added-endpoint-flagged-as-drift)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    // No saved accounts yet: the first Console addition is the migration to "saved accounts win".
    const { adapter, repository, slot } = await fixture({ block: {} });
    expect(adapter.needsMigration).toBe(true);
    await adapter.add(null, { endpointId: 'sandbox-bot2', config: {} });
    const persisted = repository.state.get(slot.id)!.endpoints.find(record => record.endpointId === 'sandbox-bot2')!;
    expect(persisted.origin).toBe('console');
    expect(adapter.list().find(row => row.endpointId === 'sandbox-bot2')).not.toHaveProperty('origin');
    const drift = await adapter.configDrift();
    expect(drift.authority).toBe('snapshot');
    // Still listed (so it can be written back), but marked and not a divergence.
    expect(drift.entries.filter(entry => entry.id === 'sandbox-bot2'))
      .toEqual([{ id: 'sandbox-bot2', kind: 'snapshot_only', instanceId: persisted.instanceId, desiredEnabled: false, origin: 'console' }]);
    expect(drift.entries.filter(isEndpointConfigDivergence)).toEqual([]);

    // A restart (restore) logs no drift warning for it.
    const restored = await fixture({ saved: [saved('main', {}), saved('sandbox-bot2', {}, { origin: 'console' })], block: { endpoints: [{ id: 'main' }] } });
    await restored.adapter.configDrift();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect([...warn.mock.calls, ...log.mock.calls].flat().join('\n')).not.toContain('endpoint_config_drift');
  });

  it('still reports an account that came from the file and was removed from it', async () => {
    expect(isEndpointConfigDivergence({ kind: 'snapshot_only' })).toBe(true);
    expect(isEndpointConfigDivergence({ kind: 'snapshot_only', origin: 'console' })).toBe(false);
    expect(isEndpointConfigDivergence({ kind: 'config_only' })).toBe(true);
    expect(isEndpointConfigDivergence({ kind: 'changed' })).toBe(true);
    // Importing a Console account from the file makes it a file account: removing it later is drift again.
    const { adapter, repository, slot } = await fixture({ saved: [saved('main', {}, { origin: 'console' })], block: { endpoints: [{ id: 'main' }] } });
    await adapter.importConfigured('main', 1);
    expect(repository.state.get(slot.id)!.endpoints[0]).not.toHaveProperty('origin');
  });

  it('reports a Console account removed from the file after it was written back (#1250 M1)', async () => {
    const { adapter, repository, slot, configFile } = await fixture({ block: {} });
    await adapter.add(null, { endpointId: 'x', config: {} });
    const record = () => repository.state.get(slot.id)!.endpoints.find(entry => entry.endpointId === 'x')!;
    expect(record().origin).toBe('console');
    // A write-back the file refuses keeps the marker.
    const read = configFile.read.bind(configFile);
    vi.spyOn(configFile, 'read').mockImplementationOnce(async () => ({ ...await read(), revision: 'stale' }));
    await expect(adapter.writeBackConfigured(['x'])).rejects.toMatchObject({ code: 'conflict' });
    expect(record().origin).toBe('console');
    // Written back: the file has it, the marker is gone (same as an import).
    await adapter.writeBackConfigured(['x']);
    expect(configFile.block?.endpoints).toEqual([{ id: 'x' }]);
    expect(record()).not.toHaveProperty('origin');
    const ofX = async () => (await adapter.configDrift()).entries.filter(entry => entry.id === 'x');
    expect(await ofX()).toEqual([]);
    // Removed from the file afterwards: drift again.
    configFile.block = { endpoints: [] };
    const drift = await ofX();
    expect(drift).toEqual([{ id: 'x', kind: 'snapshot_only', instanceId: record().instanceId, desiredEnabled: false }]);
    expect(drift.filter(isEndpointConfigDivergence)).toHaveLength(1);
  });

  it('imports a configured account with ${VAR} kept as a reference and starts it on request', async () => {
    const { adapter, index, repository, slot } = await fixture({ saved: [saved('old', { mode: 'ws' })],
      block: { mode: 'ws', endpoints: [{ id: 'old' }, { id: 'new', secret: '${NEW_SECRET}' }] } });
    const result = await adapter.importConfigured('new', 1, { start: true });
    expect(result.revision).toBe(2);
    const persisted = repository.state.get(slot.id)!.endpoints.find(record => record.endpointId === 'new')!;
    expect(persisted).toMatchObject({ canonicalId: `${slot.id}~new`, desiredEnabled: true,
      config: { id: 'new', mode: 'ws' }, secretRefs: { secret: '${NEW_SECRET}' } });
    expect(JSON.stringify(repository.state.get(slot.id))).not.toContain(SECRET);
    expect(adapter.created.at(-1)?.config).toMatchObject({ secret: SECRET });
    expect(index.describe().find(row => row.id === `${slot.id}~new`)).toMatchObject({ phase: 'online' });
    expect((await adapter.configDrift()).entries).toEqual([]);
  });

  it('imports over a changed account, keeping its identity, and refuses a stale revision', async () => {
    const { adapter, repository, slot } = await fixture({ saved: [saved('main', { url: 'wss://old', secret: SECRET }, { platformUserId: 'u1' })],
      block: { endpoints: [{ id: '${MAIN_ID}', url: 'wss://new', secret: '${MAIN_SECRET}' }] } });
    expect(() => adapter.importConfigured('main', 0)).toThrow(expect.objectContaining({ code: 'conflict' }));
    await expect(adapter.importConfigured('missing', 1)).rejects.toMatchObject({ code: 'not_found' });
    await adapter.importConfigured('main', 1);
    const record = repository.state.get(slot.id)!.endpoints[0]!;
    expect(record).toMatchObject({ instanceId: 'main', platformUserId: 'u1', config: { id: 'main', url: 'wss://new' },
      secretRefs: { secret: '${MAIN_SECRET}' }, revision: 2 });
    expect(record.config).not.toHaveProperty('secret');
  });

  it('refuses an import that changes the account identity, and validates / prepares imported configuration', async () => {
    const { adapter, repository, slot, configFile } = await fixture({
      saved: [saved('main', { uin: 1, url: 'wss://old' }, { platformUserId: 'u1' })],
      block: { endpoints: [{ id: 'main', uin: 2, url: 'wss://new' }, { id: 'bad', invalid: true }, { id: 'fresh', url: 'wss://f' }] } });
    adapter.identity = ['uin'];
    adapter.preparing = true;
    // Another platform account under the same id: refused, nothing written (replace it instead).
    await expect(adapter.importConfigured('main', 1)).rejects.toMatchObject({ code: 'invalid_configuration', message: expect.stringContaining('replace') });
    expect(repository.compareAndSet).not.toHaveBeenCalled();
    // validateConfiguration runs on import.
    await expect(adapter.importConfigured('bad', 1)).rejects.toMatchObject({ code: 'invalid_configuration' });
    expect(repository.compareAndSet).not.toHaveBeenCalled();
    // A new account is prepared for its own fresh identity.
    await adapter.importConfigured('fresh', 1);
    const fresh = repository.state.get(slot.id)!.endpoints.find(record => record.endpointId === 'fresh')!;
    expect(fresh.config).toMatchObject({ url: 'wss://f', dataDir: `data/${fresh.instanceId}` });
    // Same identity: imported over the account, prepared for its existing identity, platform identity kept.
    configFile.block = { endpoints: [{ id: 'main', uin: 1, url: 'wss://new' }] };
    await adapter.importConfigured('main', 2);
    const main = repository.state.get(slot.id)!.endpoints.find(record => record.endpointId === 'main')!;
    expect(main).toMatchObject({ instanceId: 'main', platformUserId: 'u1', config: { uin: 1, url: 'wss://new', dataDir: 'data/main' } });
  });

  it('validates imported ${VAR} accounts against resolved values and reports unset env vars clearly', async () => {
    const root = rootPluginId(), owner = childPluginId(root, 'one');
    class TokenValidatingAdapter extends Adapter<StubEndpoint> {
      readonly created: StubEndpoint[] = [];
      protected override validateConfiguration(config: Readonly<Record<string, unknown>>): void {
        if (typeof config.token !== 'string' || !config.token.trim()) throw new TypeError('requires a non-empty token');
        if (typeof config.appToken !== 'string' || !config.appToken.trim()) throw new TypeError('requires a non-empty appToken');
      }
      protected createEndpoint(config: Record<string, unknown>): StubEndpoint {
        const endpoint = new StubEndpoint(config, async () => undefined);
        this.created.push(endpoint);
        return endpoint;
      }
    }
    const adapter = new TokenValidatingAdapter();
    const slot = createCapabilitySlot({ owner, feature: adapterFeatureId, localName: 'strict', source: '/fixture/adapters/strict/index.ts',
      definition: defineAdapter({ capabilities: ['inbound', 'outbound'], createAdapter: () => adapter }) });
    const repository = new Repository();
    repository.state.set(slot.id, { revision: 1, endpoints: [] });
    const env: Record<string, string> = { BOT_TOKEN: 'resolved-bot-token', BOT_APP_TOKEN: 'resolved-app-token' };
    const configFile = new ConfigFile({
      endpoints: [
        { id: 'ready', token: '${BOT_TOKEN}', appToken: '${BOT_APP_TOKEN}' },
        { id: 'missing', token: '${BOT_TOKEN}', appToken: '${MISSING_APP_TOKEN}' },
      ],
    });
    const envSecrets: EndpointSecretResolver = {
      resolve: vi.fn(async (reference: string) => {
        const match = /^\$\{([A-Z0-9_]+)\}$/u.exec(reference);
        const value = match ? env[match[1]!] : undefined;
        if (!value) throw new AdapterManagementError('invalid_configuration', 'Endpoint credential reference resolves to an empty value');
        return value;
      }),
    };
    const state: SnapshotState = { root, tree: new Map<PluginId, PluginNodeSnapshot>([
      [root, { id: root, instanceKey: 'root', packageName: 'fixture', packageRoot: '/fixture', children: [owner] }],
      [owner, { id: owner, parent: root, instanceKey: 'one', packageName: 'fixture-child', packageRoot: '/fixture/child', children: [] }],
    ]), config: new Map([[owner, {}]]), capabilities: new Map([[slot.id, slot]]), projections: new Map(),
    resources: new Map([[owner, new Map<TokenId, unknown>([[endpointEventGatewayToken.id, {
      async run<T>(this: import('@zhin.js/adapter').EndpointEventGateway, receive: (receipt: import('@zhin.js/adapter').EndpointReceipt) => T | Promise<T>) { return receive(this); },
      receive: async () => undefined }]])]]) };
    const index = await AdapterIndex.create([slot], createSnapshotView(0, state), new AbortController().signal,
      { repository, secrets: envSecrets, configSource: configFile, startGraceMs: 0 });
    disposers.push(() => index.stop());
    await index.activate(new AbortController().signal);

    // Importing an account whose required tokens are ${VAR} references succeeds against resolved values and keeps refs only.
    const imported = await adapter.importConfigured('ready', 1, { start: true });
    expect(imported.revision).toBe(2);
    const persisted = repository.state.get(slot.id)!.endpoints.find(record => record.endpointId === 'ready')!;
    expect(persisted.config).toEqual({ id: 'ready' });
    expect(persisted.secretRefs).toEqual({ token: '${BOT_TOKEN}', appToken: '${BOT_APP_TOKEN}' });
    expect(adapter.created.at(-1)?.config).toMatchObject({ token: 'resolved-bot-token', appToken: 'resolved-app-token' });

    // Importing an account with an unset env var throws a clear env-var-missing message instead of "requires a non-empty appToken".
    await expect(adapter.importConfigured('missing', 2))
      .rejects.toMatchObject({ code: 'invalid_configuration', message: expect.stringContaining('MISSING_APP_TOKEN') });
  });

  it('writes saved accounts back without plaintext and reports placeholders; a moved file is a conflict', async () => {
    const { adapter, configFile } = await fixture({
      saved: [saved('main', { secret: SECRET }), saved('extra', { secret: SECRET, url: 'wss://x' })],
      block: { endpoints: [{ id: '${MAIN_ID}', secret: '${MAIN_SECRET}' }] } });
    const result = await adapter.writeBackConfigured(['main', 'extra']);
    expect(configFile.block?.endpoints).toEqual([
      { id: '${MAIN_ID}', secret: '${MAIN_SECRET}' },
      { id: 'extra', secret: '${STUB_EXTRA_SECRET}', url: 'wss://x' },
    ]);
    expect(result.placeholders).toEqual([{ id: 'extra', path: 'secret', variable: 'STUB_EXTRA_SECRET' }]);
    expect(JSON.stringify(configFile.writes)).not.toContain(SECRET);
    expect(JSON.stringify(result)).not.toContain(SECRET);
    configFile.environment.MAIN_SECRET = 'rotated-in-env-but-not-in-the-saved-account';
    const rewritten = await adapter.writeBackConfigured(['main']);
    expect((configFile.block?.endpoints as unknown[])[0]).toEqual({ id: '${MAIN_ID}', secret: '${STUB_MAIN_SECRET}' });
    expect(rewritten.placeholders).toEqual([{ id: 'main', path: 'secret', variable: 'STUB_MAIN_SECRET', reason: 'reference_mismatch' }]);
    expect(JSON.stringify(configFile.writes)).not.toContain('rotated-in-env');
    const read = configFile.read.bind(configFile);
    vi.spyOn(configFile, 'read').mockImplementationOnce(async () => ({ ...await read(), revision: 'stale' }));
    await expect(adapter.writeBackConfigured(['main'])).rejects.toMatchObject({ code: 'conflict' });
    await expect(adapter.writeBackConfigured(['nobody'])).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('start failure reasons', () => {
  it('records a classified, credential-free reason', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const root = await fixture({ saved: [saved('main', { token: SECRET })], block: { endpoints: [{ id: 'main', token: '${T}' }] } });
    root.adapter.failWith = Object.assign(new Error(`401 Unauthorized: token ${SECRET} rejected at https://u:p@api.example/x?key=1`), { code: 'E_AUTH' });
    await root.adapter.stop('main', 1);
    await root.adapter.start('main', 2);
    const row = root.index.describe().find(entry => entry.id.endsWith('~main'))!;
    expect(row.startFailure).toMatchObject({ code: 'E_AUTH', category: 'auth', message: expect.stringContaining('E_AUTH') });
    expect(row.startFailure!.message!.length).toBeLessThanOrEqual(200);
    expect(JSON.stringify(row)).not.toContain(SECRET);
    const output = [...warn.mock.calls, ...log.mock.calls].flat().join('\n');
    expect(output).toContain('category: auth');
    expect(output).not.toContain(SECRET);
    expect(output).not.toContain('u:p@');
    // The host startup report (`zhin start --once`) gets the same masked text as the log, never the credential.
    const reason = root.index.startFailureReason(row.id)!;
    expect(reason).toContain('401 Unauthorized');
    expect(reason).not.toContain(SECRET);
    expect(output).toContain(reason);
    expect(JSON.stringify(root.index.describe())).not.toContain('401 Unauthorized');
  });

  it('masks values of the Adapter-declared credential fields whatever their key names', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const cookie = 'cookieval42';
    const root = await fixture({ saved: [saved('main', { buvid3: cookie })], block: { endpoints: [{ id: 'main' }] } });
    root.adapter.credentialFields = ['buvid3'];
    root.adapter.failWith = new Error(`rejected session ${cookie}`);
    await root.adapter.stop('main', 1);
    await root.adapter.start('main', 2);
    const row = root.index.describe().find(entry => entry.id.endsWith('~main'))!;
    expect(root.index.startFailureReason(row.id)).toBe('rejected session ***');
    expect(warn.mock.calls.flat().join('\n')).not.toContain(cookie);
  });
});

describe('placeholderVariable', () => {
  it('trims separators and upper-cases', () => {
    expect(placeholderVariable('qq', 'main', 'secret')).toBe('QQ_MAIN_SECRET');
    expect(placeholderVariable('-qq', 'main', 'a.b-')).toBe('QQ_MAIN_A_B');
    expect(placeholderVariable('1qq', 'main', 'x')).toBe('_1QQ_MAIN_X');
  });

  it('stays linear on long separator runs', () => {
    const started = performance.now();
    expect(placeholderVariable('_'.repeat(50_000) + 'x', 'main', '_'.repeat(50_000))).toBe('X_MAIN');
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('ADR 0069: import-and-clear and empty-block single source of truth', () => {
  it('reports zero drift when zhin.config.yml has no endpoints key (empty or plugin-only block) under snapshot authority', async () => {
    const empty = await fixture({ saved: [saved('zhin', { token: SECRET })], block: {} });
    expect(await empty.adapter.configDrift()).toMatchObject({ authority: 'snapshot', entries: [], unverified: [] });

    const pluginOnly = await fixture({ saved: [saved('zhin', { token: SECRET })], block: { commandPrefix: '/' } });
    expect(await pluginOnly.adapter.configDrift()).toMatchObject({ authority: 'snapshot', entries: [], unverified: [] });
  });

  it('calls clearImportedEndpoints after durable DB commit and tolerates read-only clear failures', async () => {
    const root = await fixture({
      saved: [saved('old', {})],
      block: { endpoints: [{ id: 'old' }, { id: 'new', secret: '${NEW_SECRET}' }] },
    });
    const cleared: Array<{ ids: readonly string[]; rev: string }> = [];
    root.configFile.clearImportedEndpoints = async (_owner, ids, rev) => {
      cleared.push({ ids, rev });
      return { cleared: true, revision: 'r2' };
    };
    const result = await root.adapter.importConfigured('new', 1);
    expect(result.revision).toBe(2);
    expect(cleared).toEqual([{ ids: ['new'], rev: 'r1' }]);

    // Read-only failure during cleanup must never fail the already-committed DB import.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const ro = await fixture({
      saved: [saved('old', {})],
      block: { endpoints: [{ id: 'old' }, { id: 'ro-bot', secret: '${NEW_SECRET}' }] },
    });
    ro.configFile.clearImportedEndpoints = async () => { throw new Error('EROFS: read-only file system'); };
    const roResult = await ro.adapter.importConfigured('ro-bot', 1);
    expect(roResult.revision).toBe(2);
    expect(ro.repository.state.get(ro.slot.id)!.endpoints.some(e => e.endpointId === 'ro-bot')).toBe(true);
    expect([...warn.mock.calls, ...log.mock.calls].flat().join('\n')).toContain('endpoint_import_clear_skipped');
  });

  describe('imported accounts cleared from the file are not drift', () => {
    /** Removes the entries like the Host source: the `endpoints` key goes with the last one. */
    const clearing = (configFile: ConfigFile) => {
      configFile.clearImportedEndpoints = async (_owner, ids, expectedRevision) => {
        if (expectedRevision !== configFile.revision) return { cleared: false, reason: 'conflict' };
        const { endpoints, ...rest } = configFile.block ?? {};
        const remaining = (endpoints as Array<{ id: string }>).filter(entry => !ids.includes(entry.id));
        configFile.block = remaining.length ? { ...rest, endpoints: remaining } : rest;
        configFile.revision = `r${Number(configFile.revision.slice(1)) + 1}`;
        return { cleared: true, revision: configFile.revision };
      };
    };
    const divergences = async (adapter: StubAdapter) => (await adapter.configDrift()).entries
      .filter(isEndpointConfigDivergence).map(entry => [entry.id, entry.kind]);

    it('for a new account and for one already saved, while other accounts stay in the file', async () => {
      const { adapter, configFile } = await fixture({ saved: [saved('old', {}), saved('again', {})],
        block: { endpoints: [{ id: 'old' }, { id: 'again', mode: 'ws' }, { id: 'new', secret: '${NEW_SECRET}' }] } });
      clearing(configFile);
      await adapter.importConfigured('new', 1);
      await adapter.importConfigured('again', 2);
      expect(configFile.block?.endpoints).toEqual([{ id: 'old' }]);
      expect(await divergences(adapter)).toEqual([]);

      // The account the user removes from the file is still reported.
      configFile.block = { endpoints: [] };
      expect(await divergences(adapter)).toEqual([['old', 'snapshot_only']]);
    });

    it('is not logged as drift after a restart', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const first = await fixture({ saved: [saved('old', {})], block: { endpoints: [{ id: 'old' }, { id: 'new' }] } });
      clearing(first.configFile);
      await first.adapter.importConfigured('new', 1);
      // The first start rightly logged `new` as not imported yet; only the restart matters here.
      warn.mockClear();
      log.mockClear();
      const restarted = await fixture({ saved: first.repository.state.get(first.slot.id)!.endpoints, block: first.configFile.block });
      expect(await divergences(restarted.adapter)).toEqual([]);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect([...warn.mock.calls, ...log.mock.calls].flat().join('\n')).not.toContain('endpoint_config_drift');
    });

    it('for startup seeds cleared by the first commit, once the file lists a new account', async () => {
      const { adapter, repository, slot, configFile } = await fixture({ block: {} });
      clearing(configFile);
      await adapter.add(null, { endpointId: 'extra', config: {} });
      await vi.waitFor(() => expect(configFile.block).toEqual({}));
      expect(repository.state.get(slot.id)!.endpoints.length).toBeGreaterThan(1);
      configFile.block = { endpoints: [{ id: 'later' }] };
      expect(await divergences(adapter)).toEqual([['later', 'config_only']]);
    });

    it('also when the file could not be cleared and the leftover entry is deleted by hand', async () => {
      const { adapter, configFile } = await fixture({ saved: [saved('old', {})], block: { endpoints: [{ id: 'old' }, { id: 'new' }] } });
      configFile.clearImportedEndpoints = async () => ({ cleared: false, reason: 'backup-failed: EROFS' });
      await adapter.importConfigured('new', 1);
      expect((await adapter.configDrift()).entries).toEqual([]);
      configFile.block = { endpoints: [{ id: 'old' }] };
      expect(await divergences(adapter)).toEqual([]);
    });

    it('but written back and then removed from the file is drift again', async () => {
      const { adapter, configFile } = await fixture({ saved: [saved('old', {})], block: { endpoints: [{ id: 'old' }, { id: 'new' }] } });
      clearing(configFile);
      await adapter.importConfigured('new', 1);
      await adapter.writeBackConfigured(['new']);
      expect(await divergences(adapter)).toEqual([]);
      configFile.block = { endpoints: [{ id: 'old' }] };
      expect(await divergences(adapter)).toEqual([['new', 'snapshot_only']]);
    });
  });
});
