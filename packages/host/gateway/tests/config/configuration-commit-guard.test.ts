import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createConfigDocument } from '@zhin.js/runtime';
import {
  DEPENDENCY_TRANSACTION_BUSY_MESSAGE,
  DEPENDENCY_TRANSACTION_LOCK_FILE,
  withDependencyTransactionLock,
} from '@zhin.js/host-http';
import { ConfigChatRequestRejectedError, ConfigCommitRefusedError, ConsoleConfigurationStore } from '../../src/config/configuration.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

const schema = { type: 'object', properties: { label: { type: 'string' }, password: { type: 'string', writeOnly: true } } };

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'zhin-config-commit-guard-')); roots.push(root);
  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'guard-fixture', zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' } }));
  await mkdir(join(root, 'demo'));
  await writeFile(join(root, 'demo', 'package.json'), JSON.stringify({ name: '@fixture/demo', zhin: { protocol: 1, type: 'plugin', entry: './plugin.ts' } }));
  await writeFile(join(root, 'demo', 'schema.json'), JSON.stringify(schema));
  const file = join(root, 'zhin.config.json');
  await writeFile(file, JSON.stringify({ configVersion: 2, plugins: { demo: './demo' }, demo: { label: 'before' } }));
  await writeFile(join(root, '.env'), 'EXISTING=1\n');
  const store = new ConsoleConfigurationStore({
    projectRoot: root,
    document: createConfigDocument(file),
    environmentForPlugin: () => ({ has: () => true }),
    commitGuard: commit => withDependencyTransactionLock(root, commit),
  });
  const lock = join(root, DEPENDENCY_TRANSACTION_LOCK_FILE);
  /** Simulates a running dependency transaction (this process holds the lock). */
  const holdLock = async () => {
    await mkdir(join(root, '.zhin'), { recursive: true });
    await writeFile(lock, JSON.stringify({ pid: process.pid, nonce: 'transaction' }));
  };
  return { root, file, store, lock, holdLock };
}

const exists = (path: string) => stat(path).then(() => true, () => false);

describe('configuration commits under the dependency transaction lock', () => {
  it('commits and releases the lock when no transaction runs', async () => {
    const f = await fixture();
    const { revision } = await f.store.readSource();
    const result = await f.store.patchProject({ expectedRevision: revision, patches: [{ op: 'set', path: ['demo', 'label'], value: 'after' }] });
    expect(result.status).toBe('saved');
    expect(JSON.parse(await readFile(f.file, 'utf8')).demo.label).toBe('after');
    expect(await exists(f.lock)).toBe(false);
  });

  it('refuses every write path while a transaction holds the lock, leaving the file untouched', async () => {
    const f = await fixture();
    const before = await readFile(f.file, 'utf8');
    const { revision, source } = await f.store.readSource();
    await f.holdLock();
    const set = { op: 'set' as const, path: ['demo', 'label'], value: 'after' };
    const attempts: Array<() => Promise<unknown>> = [
      () => f.store.patchProject({ expectedRevision: revision, patches: [set] }),
      () => f.store.patch({ expectedRevision: revision, patches: [{ op: 'set', path: ['ai', 'trigger', 'ambient', 'mode'], value: 'shadow' }] }),
      () => f.store.setKey('demo', { label: 'after' }),
      () => f.store.removeKey('demo'),
      () => f.store.replaceSource(source.replace('before', 'after'), revision),
    ];
    for (const attempt of attempts) {
      const error = await attempt().then(() => undefined, (caught: unknown) => caught);
      expect(error).toBeInstanceOf(ConfigCommitRefusedError);
      expect((error as Error).message).toContain(DEPENDENCY_TRANSACTION_BUSY_MESSAGE);
    }
    expect(await readFile(f.file, 'utf8')).toBe(before);
    // The transaction's lock is not taken over or removed by a refused save.
    expect(JSON.parse(await readFile(f.lock, 'utf8'))).toEqual({ pid: process.pid, nonce: 'transaction' });
  });

  it('puts `.env` back when secrets were moved there but the commit is refused', async () => {
    const f = await fixture();
    const { revision } = await f.store.readSource();
    await f.holdLock();
    const literal = { op: 'set' as const, path: ['demo', 'password'], value: 'literal-secret' };
    await expect(f.store.patchProject({ expectedRevision: revision, patches: [literal] }, { environmentWrite: true }))
      .rejects.toBeInstanceOf(ConfigCommitRefusedError);
    await expect(f.store.setKey('demo', { label: 'before', password: 'literal-secret' }, { environmentWrite: true }))
      .rejects.toBeInstanceOf(ConfigCommitRefusedError);
    expect(await readFile(join(f.root, '.env'), 'utf8')).toBe('EXISTING=1\n');
  });

  it('answers chat writes as rejected before saving', async () => {
    const f = await fixture();
    const { revision } = await f.store.readSource();
    await f.holdLock();
    const before = await readFile(f.file, 'utf8');
    await expect(f.store.patchChat({ expectedRevision: revision, patches: [{ op: 'set', path: ['demo', 'label'], value: 'after' }] }))
      .rejects.toBeInstanceOf(ConfigChatRequestRejectedError);
    expect(await readFile(f.file, 'utf8')).toBe(before);
  });
});
