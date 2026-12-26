import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  describePartialEndpointImport,
  importConfiguredEndpoints,
  type ConfiguredEndpointImportInput,
} from './import-configured.js';

const targets = ['a', 'b', 'c'].map((id) => ({ id, start: id === 'b' }));

describe('importConfiguredEndpoints', () => {
  it('sends the revision the previous import returned and pins the generation only once', async () => {
    const sent: ConfiguredEndpointImportInput[] = [];
    const outcome = await importConfiguredEndpoints({
      targets, expectedGeneration: 7, expectedRevision: null, confirmMigration: true,
      importOne: async (input) => {
        sent.push(input);
        return { runtime: { generation: 7, revision: (input.expectedRevision ?? 0) + 1 } };
      },
    });
    expect(outcome).toEqual({ imported: ['a', 'b', 'c'] });
    expect(sent).toEqual([
      { id: 'a', start: false, expectedGeneration: 7, expectedRevision: null, confirmMigration: true },
      { id: 'b', start: true, expectedRevision: 1 },
      { id: 'c', start: false, expectedRevision: 2 },
    ]);
  });

  it('stops at the first failure and says what was imported', async () => {
    const error = new Error('账号配置无效');
    const importOne = vi.fn(async (input: ConfiguredEndpointImportInput) => {
      if (input.id === 'b') throw error;
      return { runtime: { revision: 2 } };
    });
    const outcome = await importConfiguredEndpoints({ targets, expectedRevision: 1, importOne });
    expect(outcome).toEqual({ imported: ['a'], failed: { id: 'b', error } });
    expect(importOne).toHaveBeenCalledTimes(2);
    expect(describePartialEndpointImport('zh-CN', ['a'], 'b', '账号配置无效'))
      .toBe('已导入 a；导入 b 时失败，其后的账号未导入：账号配置无效');
    expect(describePartialEndpointImport('en', ['a'], 'b', 'invalid')).toBe('Imported a; importing b failed and later accounts were not tried: invalid');
  });
});

// The hook itself, with React's hooks replaced: refs persist, callbacks run as given.
const hooks = vi.hoisted(() => ({ cleanups: [] as Array<() => void> }));
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useRef: (initial: unknown) => ({ current: initial }),
  useCallback: (callback: unknown) => callback,
  useMemo: (factory: () => unknown) => factory(),
  useEffect: (effect: () => () => void) => { hooks.cleanups.push(effect()); },
}));

describe('useConfiguredEndpointImport', () => {
  afterEach(() => { vi.unstubAllGlobals(); hooks.cleanups.length = 0; });

  async function setup() {
    const release = vi.fn();
    const hold = vi.fn(() => release);
    vi.stubGlobal('__ZHIN_CONSOLE_HOLD_RELOAD__', hold);
    const { useConfiguredEndpointImport } = await import('./import-configured.js');
    return { hold, release, importer: useConfiguredEndpointImport() };
  }
  const failOn = (failing?: string) => async (input: ConfiguredEndpointImportInput) => {
    if (input.id === failing) throw new Error('refused');
    return { runtime: { revision: 2 } };
  };

  it('holds the page reload for the whole batch', async () => {
    const { hold, release, importer } = await setup();
    const releasedDuring: number[] = [];
    await importer.run({ targets, expectedRevision: 1, importOne: async () => { releasedDuring.push(release.mock.calls.length); return {}; } });
    expect(hold).toHaveBeenCalledTimes(1);
    expect(releasedDuring).toEqual([0, 0, 0]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('keeps the page until a half-way failure is acknowledged or the page closes', async () => {
    const { release, importer } = await setup();
    await importer.run({ targets, expectedRevision: 1, importOne: failOn('b') });
    expect(release).not.toHaveBeenCalled();
    importer.acknowledge();
    importer.acknowledge();
    expect(release).toHaveBeenCalledTimes(1);

    await importer.run({ targets, expectedRevision: 1, importOne: failOn('b') });
    hooks.cleanups.forEach((cleanup) => cleanup());
    expect(release).toHaveBeenCalledTimes(2);
  });

  it('releases at once when nothing was imported, and works in a Console without the hold', async () => {
    const { release, importer } = await setup();
    await importer.run({ targets, expectedRevision: 1, importOne: failOn('a') });
    expect(release).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    await expect(importer.run({ targets, expectedRevision: 1, importOne: failOn() })).resolves.toEqual({ imported: ['a', 'b', 'c'] });
  });
});
