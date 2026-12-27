import { describe, expect, it, vi } from 'vitest';
import {
  isDownloadable,
  planPublishWaves,
  publishInDependencyOrder,
  readPublicPackages,
} from './publish-in-dependency-order.mjs';

type Node = { name: string; version: string; dependencies: string[]; requiredPeers: string[] };
const node = (name: string, dependencies: string[] = [], requiredPeers: string[] = []): Node =>
  ({ name, version: '1.0.1', dependencies, requiredPeers });

const stack = [
  node('kernel'),
  node('zhin.js', ['kernel']),
  node('adapter', ['kernel'], ['zhin.js']),
  node('create-zhin-app', ['kernel']),
  node('@zhin.js/cli', ['create-zhin-app', 'kernel'], ['zhin.js']),
];
const order = [['kernel'], ['create-zhin-app'], ['zhin.js'], ['@zhin.js/cli'], ['adapter']];
const names = (packages: Node[]) => packages.map(({ name }) => name);

describe('planPublishWaves', () => {
  it('puts dependencies and required peers first, and the scaffold right before the stack it installs', () => {
    expect(planPublishWaves(stack, names(stack))).toEqual(order);
  });

  it('ignores packages whose version is already on npm', () => {
    expect(planPublishWaves(stack, ['@zhin.js/cli', 'kernel'])).toEqual([['kernel'], ['@zhin.js/cli']]);
    expect(planPublishWaves(stack, [])).toEqual([]);
  });

  it('breaks a cycle at a required peer and refuses a dependency cycle', () => {
    const peerCycle = [node('a', [], ['b']), node('b', ['a'])];
    expect(planPublishWaves(peerCycle, ['a', 'b'])).toEqual([['a'], ['b']]);
    expect(() => planPublishWaves([node('a', ['b']), node('b', ['a'])], ['a', 'b'])).toThrow(/cycle/);
  });

  it('orders the real workspace so that every wave only needs earlier waves', () => {
    const packages = readPublicPackages();
    const waves = planPublishWaves(packages, names(packages));
    const waveOf = new Map(waves.flatMap((wave, index) => wave.map((name) => [name, index] as const)));
    expect(waveOf.size).toBe(packages.length);
    for (const { name, dependencies } of packages) {
      for (const dependency of dependencies) expect(waveOf.get(dependency), `${name} -> ${dependency}`).toBeLessThan(waveOf.get(name)!);
    }
    const scaffold = waveOf.get('create-zhin-app')!;
    for (const name of ['@zhin.js/runtime', '@zhin.js/core', '@zhin.js/console']) expect(waveOf.get(name)).toBeLessThan(scaffold);
    const cli = waveOf.get('@zhin.js/cli')!;
    for (const name of ['zhin.js', '@zhin.js/gateway']) {
      expect(waveOf.get(name)).toBeGreaterThan(scaffold);
      // waitForScaffoldRelease (create-zhin-app) takes the CLI as the sign that these are on npm.
      expect(waveOf.get(name)).toBeLessThan(cli);
    }
    for (const name of names(packages).filter((name) => name.startsWith('@zhin.js/adapter-'))) {
      expect(waveOf.get(name)).toBeGreaterThanOrEqual(cli);
    }
  });
});

describe('publishInDependencyOrder', () => {
  function registry(options: { lag?: number; published?: string[] } = {}) {
    let clock = 0;
    const visibleAt = new Map((options.published ?? []).map((name) => [name, 0]));
    return {
      log: () => {},
      now: () => clock,
      sleep: async (ms: number) => { clock += ms; },
      check: async ({ name }: { name: string }) => (visibleAt.get(name) ?? Infinity) <= clock,
      publishWave: vi.fn(async (wave: string[]) => {
        for (const name of wave) visibleAt.set(name, clock + (options.lag ?? 0));
        return 0;
      }),
    };
  }
  const published = (npm: ReturnType<typeof registry>) => npm.publishWave.mock.calls.map(([wave]) => wave);

  it('uploads a wave only once npm serves the one before', async () => {
    const npm = registry({ lag: 180_000 });
    const served: boolean[] = [];
    const upload = npm.publishWave.getMockImplementation()!;
    npm.publishWave.mockImplementation(async (wave) => {
      if (wave[0] !== 'kernel') served.push(await npm.check({ name: 'kernel' }));
      return upload(wave);
    });
    expect(await publishInDependencyOrder({ packages: stack, ...npm })).toBe(0);
    expect(published(npm)).toEqual(order);
    expect(served).toEqual([true, true, true, true]);
    // 4 waves of 3 minutes, plus 5 minutes for caches of the previous create-zhin-app.
    expect(npm.now()).toBe(17 * 60_000);
  });

  it('resumes with the packages npm does not serve yet', async () => {
    const npm = registry({ published: ['kernel', 'create-zhin-app', 'zhin.js'] });
    expect(await publishInDependencyOrder({ packages: stack, ...npm })).toBe(0);
    expect(published(npm)).toEqual([['@zhin.js/cli'], ['adapter']]);
  });

  it('stops before the next wave when a wave fails or never appears on npm', async () => {
    const failing = registry();
    failing.publishWave.mockResolvedValue(3);
    expect(await publishInDependencyOrder({ packages: stack, ...failing })).toBe(3);
    expect(published(failing)).toEqual([['kernel']]);

    const stuck = registry({ lag: Infinity });
    expect(await publishInDependencyOrder({ packages: stack, ...stuck })).toBe(1);
    expect(published(stuck)).toEqual([['kernel']]);
  });

  it('keeps waiting when the registry cannot be reached for a moment', async () => {
    const npm = registry({ lag: 20_000 });
    const check = npm.check;
    let calls = 0;
    npm.check = async (target) => {
      calls += 1;
      if (calls === 6) throw new Error('fetch failed');
      return check(target);
    };
    expect(await publishInDependencyOrder({ packages: stack, ...npm })).toBe(0);
  });
});

describe('isDownloadable', () => {
  const tarball = 'https://registry.npmjs.org/@zhin.js/kernel/-/kernel-1.0.1.tgz';
  const target = { name: '@zhin.js/kernel', version: '1.0.1' };
  function npm(versions: Record<string, unknown>, tarballStatus: number) {
    return vi.fn(async (url: string) => (url.startsWith(tarball)
      ? new Response(null, { status: tarballStatus })
      : Response.json({ versions })));
  }

  it('needs both the version and its tarball, and never asks for a tarball before the version exists', async () => {
    const versions = { '1.0.1': { dist: { tarball } } };
    expect(await isDownloadable(target, npm(versions, 200) as unknown as typeof fetch)).toBe(true);
    expect(await isDownloadable(target, npm(versions, 404) as unknown as typeof fetch)).toBe(false);
    const missing = npm({}, 200);
    expect(await isDownloadable(target, missing as unknown as typeof fetch)).toBe(false);
    expect(missing).toHaveBeenCalledTimes(1);
  });

  it('bypasses the CDN cache so that a probe leaves no stale answer for users', async () => {
    const fetchImpl = npm({ '1.0.1': { dist: { tarball } } }, 200);
    await isDownloadable(target, fetchImpl as unknown as typeof fetch);
    for (const [url] of fetchImpl.mock.calls) expect(url).toMatch(/\?probe=\d+$/u);
  });
});
