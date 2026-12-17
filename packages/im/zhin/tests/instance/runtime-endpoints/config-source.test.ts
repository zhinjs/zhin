import { describe, expect, it, vi } from 'vitest';
import { childPluginId, createSnapshotView, rootPluginId, type PluginId, type PluginNodeSnapshot } from '@zhin.js/plugin-runtime';
import { createEndpointConfigSource, createEndpointSecretResolver } from '../../../src/instance/runtime-endpoints/config-source.js';

const root = rootPluginId(), owner = childPluginId(root, 'qq');
const snapshot = createSnapshotView(1, { root, tree: new Map<PluginId, PluginNodeSnapshot>([
  [root, { id: root, instanceKey: 'root', packageName: 'fixture', packageRoot: '/fixture', children: [owner] }],
  [owner, { id: owner, parent: root, instanceKey: 'qq', packageName: '@zhin.js/adapter-qq', packageRoot: '/fixture/qq', children: [],
    configSchema: { type: 'object', properties: { mode: { type: 'string', default: 'websocket' }, endpoints: { type: 'array' } } } }],
]), config: new Map(), capabilities: new Map(), projections: new Map(), resources: new Map() });

const document = { configVersion: 2, plugins: { qq: '@zhin.js/adapter-qq' }, qq: { endpoints: [{ id: '${QQ_ID}', secret: '${QQ_SECRET}' }] } };

describe('instance endpoint configuration source (#1250)', () => {
  it('reads the stored block with schema defaults and no ${VAR} expansion', async () => {
    const source = createEndpointConfigSource({ read: async () => ({ document, revision: 'rev-1' }), snapshot: () => snapshot,
      patch: vi.fn(), expand: value => value.replace('${QQ_ID}', '10001') });
    await expect(source.read(owner)).resolves.toEqual({ revision: 'rev-1',
      config: { mode: 'websocket', endpoints: [{ id: '${QQ_ID}', secret: '${QQ_SECRET}' }] } });
    expect(source.resolveIdentifier?.('${QQ_ID}')).toBe('10001');
    expect(source.isSecretKey?.('secret')).toBe(true);
    expect(source.isSecretKey?.('mode')).toBe(false);
    await expect(source.read(childPluginId(root, 'unknown'))).resolves.toEqual({ config: undefined, revision: 'rev-1' });
  });

  it('writes <instance>.endpoints with the revision CAS and maps every non-saved outcome to a clear error', async () => {
    const patch = vi.fn()
      .mockResolvedValueOnce({ status: 'saved', revision: 'rev-2', missingEnv: ['QQ_NEW_SECRET'], paths: [], restartRequired: false, message: '' })
      .mockResolvedValueOnce({ status: 'conflict', revision: 'rev-3', current: [], message: '' })
      .mockResolvedValueOnce({ status: 'invalid', revision: 'rev-3', errors: [], missingEnv: [], message: '' })
      .mockResolvedValueOnce({ status: 'unconfirmed', expectedRevision: 'rev-3', message: '' });
    const source = createEndpointConfigSource({ read: async () => ({ document, revision: 'rev-1' }), snapshot: () => snapshot,
      patch, expand: value => value });
    const endpoints = [{ id: 'a', secret: '${QQ_NEW_SECRET}' }];
    await expect(source.writeEndpoints(owner, endpoints, 'rev-1')).resolves.toEqual({ revision: 'rev-2', missingEnv: ['QQ_NEW_SECRET'] });
    expect(patch).toHaveBeenCalledWith({ expectedRevision: 'rev-1', patches: [{ op: 'set', path: ['qq', 'endpoints'], value: endpoints }] });
    await expect(source.writeEndpoints(owner, endpoints, 'rev-1')).rejects.toMatchObject({ code: 'conflict' });
    await expect(source.writeEndpoints(owner, endpoints, 'rev-1')).rejects.toMatchObject({ code: 'invalid_configuration' });
    await expect(source.writeEndpoints(owner, endpoints, 'rev-1')).rejects.toMatchObject({ code: 'commit_unknown' });
  });

  it('resolves references only at start and treats an empty value as a configuration error', async () => {
    const signal = new AbortController().signal;
    const resolver = createEndpointSecretResolver(value => value === '${SET}' ? 'value' : '');
    await expect(resolver.resolve('${SET}', { instanceId: 'a', signal })).resolves.toBe('value');
    await expect(resolver.resolve('${UNSET}', { instanceId: 'a', signal })).rejects.toMatchObject({ code: 'invalid_configuration' });
    await expect(resolver.resolve('literal', { instanceId: 'a', signal })).rejects.toMatchObject({ code: 'invalid_configuration' });
  });

  it('upgrade: a stored reference that is not a valid ${VAR} still starts the account, literally, with a warning', async () => {
    const signal = new AbortController().signal;
    const warn = vi.fn();
    const expand = vi.fn((value: string) => value);
    const resolver = createEndpointSecretResolver(expand, warn);
    // Imported by an earlier version: an unclosed reference, and a real token containing `${`.
    await expect(resolver.resolve('${QQ_SECRET', { instanceId: 'qq-main', signal })).resolves.toBe('${QQ_SECRET');
    await expect(resolver.resolve('tok${en-1', { instanceId: 'qq-main', signal })).resolves.toBe('tok${en-1');
    expect(expand).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(2);
    for (const [message] of warn.mock.calls) {
      expect(message).toContain('qq-main');
      expect(message).not.toContain('QQ_SECRET');
      expect(message).not.toContain('tok${en-1');
    }
  });

  it('ADR 0069: backs up and clears imported endpoints (removes key when empty, keeps remaining entries otherwise)', async () => {
    const patch = vi.fn().mockResolvedValue({ status: 'saved', revision: 'rev-2', paths: [], restartRequired: false, message: '' });
    const backup = vi.fn().mockResolvedValue('/tmp/backup/zhin.config.yml');
    const multiDoc = {
      configVersion: 2,
      plugins: { qq: '@zhin.js/adapter-qq' },
      qq: { commandPrefix: '/', endpoints: [{ id: '${QQ_ID}', secret: '${QQ_SECRET}' }, { id: 'bot2', secret: '${QQ_SECRET2}' }] },
    };
    const source = createEndpointConfigSource({
      read: async () => ({ document: multiDoc, revision: 'rev-1' }),
      snapshot: () => snapshot,
      patch,
      backup,
      expand: value => value.replace('${QQ_ID}', '10001'),
    });

    // Clearing one of two entries keeps the remaining entry.
    await expect(source.clearImportedEndpoints!(owner, ['10001'], 'rev-1')).resolves.toEqual({ cleared: true, revision: 'rev-2' });
    expect(backup).toHaveBeenCalledTimes(1);
    expect(patch).toHaveBeenCalledWith({
      expectedRevision: 'rev-1',
      patches: [{ op: 'set', path: ['qq', 'endpoints'], value: [{ id: 'bot2', secret: '${QQ_SECRET2}' }] }],
    });

    // Clearing all entries removes the `endpoints` key while leaving `commandPrefix` untouched.
    patch.mockClear();
    backup.mockClear();
    await expect(source.clearImportedEndpoints!(owner, ['10001', 'bot2'], 'rev-1')).resolves.toEqual({ cleared: true, revision: 'rev-2' });
    expect(backup).toHaveBeenCalledTimes(1);
    expect(patch).toHaveBeenCalledWith({
      expectedRevision: 'rev-1',
      patches: [{ op: 'remove', path: ['qq', 'endpoints'] }],
    });
  });

  it('ADR 0069: skips clearing without mutating config when backup fails on a read-only filesystem', async () => {
    const patch = vi.fn();
    const warn = vi.fn();
    const backup = vi.fn().mockRejectedValue(new Error('EROFS'));
    const source = createEndpointConfigSource({
      read: async () => ({ document, revision: 'rev-1' }),
      snapshot: () => snapshot,
      patch,
      backup,
      warn,
      expand: value => value.replace('${QQ_ID}', '10001'),
    });
    await expect(source.clearImportedEndpoints!(owner, ['10001'], 'rev-1')).resolves.toEqual({
      cleared: false,
      reason: 'backup-failed: EROFS',
    });
    expect(patch).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
