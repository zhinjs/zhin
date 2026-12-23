import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpHost, type ProcessHttpHost } from '../src/node/server.js';
import { userPrincipal } from './fixtures/principals.js';
import {
  registerConsoleRestPages,
  type ConsoleAgentRuntime,
  type ConsoleRestCtx,
} from '../src/console-rest-pages.js';

const hosts: ProcessHttpHost[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.close()));
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function startHost(
  ctx: ConsoleRestCtx,
  options?: Parameters<typeof registerConsoleRestPages>[2],
): Promise<string> {
  const host = createHttpHost({ host: '127.0.0.1', port: 0 });
  hosts.push(host);
  registerConsoleRestPages(host, ctx, options);
  const { port } = await host.listen();
  return `http://127.0.0.1:${port}`;
}

function baseCtx(overrides: Partial<ConsoleRestCtx> = {}): ConsoleRestCtx {
  return { fullScope: true, projectRoot: '/nonexistent', ...overrides };
}

function lease(value: ConsoleAgentRuntime) {
  return { value, release: () => undefined };
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// logs
// ---------------------------------------------------------------------------

type FakeLogRow = {
  id: number;
  level: string;
  name: string;
  message: string;
  source: string;
  timestamp: Date;
};

function fakeLogModel(initial: FakeLogRow[]) {
  let rows = [...initial];
  const matchWhere = (row: FakeLogRow, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, cond]) => {
      if (key === '$or' && Array.isArray(cond)) return cond.some(part => matchWhere(row, part));
      const value = (row as unknown as Record<string, unknown>)[key];
      if (cond && typeof cond === 'object') {
        const ops = cond as Record<string, unknown>;
        if ('$like' in ops) return String(value).toLowerCase().includes(String(ops.$like).replace(/^%|%$/g, '').toLowerCase());
        if ('$lt' in ops) return new Date(value as string | Date) < new Date(ops.$lt as string | Date);
        if ('$gte' in ops) return new Date(value as string | Date) >= new Date(ops.$gte as string | Date);
        if ('$in' in ops) return (ops.$in as unknown[]).includes(value);
      }
      return value === cond;
    });
  const chain = (list: FakeLogRow[], orders: Array<[keyof FakeLogRow, 'ASC' | 'DESC']> = []) => {
    const evaluate = () => [...list].sort((a, b) => {
      for (const [field, direction] of orders) {
        const left = a[field]; const right = b[field];
        const cmp = left < right ? -1 : left > right ? 1 : 0;
        if (cmp) return direction === 'ASC' ? cmp : -cmp;
      }
      return 0;
    });
    return {
      where: (where: Record<string, unknown>) => chain(list.filter(row => matchWhere(row, where)), orders),
      orderBy: (field: keyof FakeLogRow, direction: 'ASC' | 'DESC') => chain(list, [...orders, [field, direction]]),
      offset: (count: number) => chain(evaluate().slice(count)),
      limit: (count: number) => Promise.resolve(evaluate().slice(0, count)),
      then: (resolve: (rows: FakeLogRow[]) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(evaluate()).then(resolve, reject),
    };
  };
  return {
    select: (..._fields: string[]) => chain(rows),
    delete: (where: Record<string, unknown>) => {
      const before = rows.length;
      rows = rows.filter((row) => !matchWhere(row, where));
      return Promise.resolve(before - rows.length);
    },
    remaining: () => rows.length,
  };
}

function fakeDatabaseHost(model: unknown): NonNullable<ConsoleRestCtx['databaseHost']> {
  return {
    dialect: 'sqlite',
    started: true,
    models: { get: (name: string) => (name === 'SystemLog' ? model : undefined) },
  };
}

const sampleLogs: FakeLogRow[] = [
  { id: 1, level: 'info', name: 'App', message: 'boot', source: 'App', timestamp: new Date('2026-01-01T00:00:00Z') },
  { id: 2, level: 'error', name: 'Db', message: 'boom', source: 'Db', timestamp: new Date('2026-01-02T00:00:00Z') },
  { id: 3, level: 'warn', name: 'App', message: 'slow', source: 'App', timestamp: new Date('2026-01-03T00:00:00Z') },
];

describe('console-rest-pages logs', () => {
  it('paginates stable history with combined filters and source counts outside the selected page/source', async () => {
    const rows = Array.from({ length: 31 }, (_, index) => ({
      id: index + 1, level: index % 2 ? 'error' : 'info', name: 'fixture',
      message: index % 3 ? 'normal record' : 'needle record',
      source: index % 4 ? 'alpha' : 'beta', timestamp: new Date('2026-01-01T00:00:00Z'),
    }));
    rows[0]!.timestamp = new Date('2026-01-02T00:00:00Z');
    const base = await startHost(baseCtx({ databaseHost: fakeDatabaseHost(fakeLogModel(rows)) }));
    const one = await json(await fetch(`${base}/api/logs?page=1&pageSize=10`));
    const two = await json(await fetch(`${base}/api/logs?page=2&pageSize=10`));
    expect(one).toMatchObject({ total: 31, page: 1, pageSize: 10, totalPages: 4 });
    const ids = (body: Record<string, unknown>) => (body.data as Array<{ id: number }>).map(row => row.id);
    expect(ids(one)).toEqual([1, 31, 30, 29, 28, 27, 26, 25, 24, 23]);
    expect(ids(two)).toEqual([22, 21, 20, 19, 18, 17, 16, 15, 14, 13]);
    const filtered = await json(await fetch(`${base}/api/logs?level=error&source=alpha&q=needle&pageSize=2`));
    expect(filtered.total).toBe(5);
    expect(filtered.sources).toEqual([{ source: 'alpha', count: 5 }]);
    expect(ids(filtered)).toEqual([28, 22]);
    const sourceIndependent = await json(await fetch(`${base}/api/logs?source=alpha&pageSize=1`));
    expect(sourceIndependent.sources).toEqual([{ source: 'alpha', count: 23 }, { source: 'beta', count: 8 }]);
    const absent = await json(await fetch(`${base}/api/logs?q=absent&page=9&pageSize=10`));
    expect(absent).toMatchObject({ data: [], total: 0, page: 1, totalPages: 1, sources: [] });
    const beyond = await json(await fetch(`${base}/api/logs?page=100&pageSize=10`));
    expect(beyond).toMatchObject({ total: 31, page: 4, totalPages: 4 });
    expect(ids(beyond)).toEqual([2]);
    const legacy = await json(await fetch(`${base}/api/logs?limit=2`));
    expect(legacy.total).toBe(31);
    expect(ids(legacy)).toEqual([1, 31]);
  });

  it('treats percent and underscore as literal search characters, not database wildcards', async () => {
    const model = fakeLogModel([
      { ...sampleLogs[0]!, id: 1, message: 'progress 50%_done' },
      { ...sampleLogs[0]!, id: 2, message: 'progress 50XAdone' },
      { ...sampleLogs[0]!, id: 3, message: 'unrelated' },
      { ...sampleLogs[0]!, id: 4, source: 'Other', message: String.raw`path C:\Fixture\Leaf` },
    ]);
    const base = await startHost(baseCtx({ databaseHost: fakeDatabaseHost(model) }));
    const result = await json(await fetch(`${base}/api/logs?q=${encodeURIComponent('%_')}`));
    expect(result.total).toBe(1);
    expect(result.data).toMatchObject([{ id: 1, message: 'progress 50%_done' }]);
    expect(result.sources).toEqual([{ source: 'App', count: 1 }]);
    const pathQuery = encodeURIComponent(String.raw`c:\fixture`);
    const path = await json(await fetch(`${base}/api/logs?q=${pathQuery}&source=Other`));
    expect(path.total).toBe(1);
    expect(path.data).toMatchObject([{ id: 4 }]);
    const wrongSource = await json(await fetch(`${base}/api/logs?q=${pathQuery}&source=App`));
    expect(wrongSource.total).toBe(0);
    expect(wrongSource.sources).toEqual([{ source: 'Other', count: 1 }]);
  });

  it('masks secrets in rows stored before the transport masked them, also for search', async () => {
    const model = fakeLogModel([
      { ...sampleLogs[0]!, id: 1, message: 'GET https://api.example.com/token?appid=wx1&secret=SUPERSECRET123' },
      { ...sampleLogs[0]!, id: 2, message: "{ appSecret: 'SUPERSECRET456', id: 3 }", name: 'App:token=NAMESECRET1' },
      { ...sampleLogs[0]!, id: 3, message: 'plain', source: 'token=SOURCESECRET1' },
    ]);
    const base = await startHost(baseCtx({ databaseHost: fakeDatabaseHost(model) }));
    const all = await json(await fetch(`${base}/api/logs`));
    expect(JSON.stringify(all)).not.toContain('SECRET');
    expect(all.data).toMatchObject([
      { id: 3, source: 'token=[redacted]' },
      { id: 2, message: "{ appSecret: '[redacted]', id: 3 }", name: 'App:token=[redacted]' },
      { id: 1, message: 'GET https://api.example.com/token?appid=wx1&secret=[redacted]' },
    ]);
    // Search sees the masked text only, so it cannot be used to guess a secret.
    for (const guess of ['SUPERSECRET', 'NAMESECRET', 'SOURCESECRET']) {
      expect(await json(await fetch(`${base}/api/logs?q=${guess}`))).toMatchObject({ total: 0, data: [], sources: [] });
    }
    const found = await json(await fetch(`${base}/api/logs?q=appid`));
    expect(found).toMatchObject({ total: 1, data: [{ id: 1 }], sources: [{ source: 'App', count: 1 }] });
    expect(JSON.stringify(found)).not.toContain('SECRET');
  });

  it('GET /api/logs 返回 legacy 形状并支持 level 过滤', async () => {
    const base = await startHost(baseCtx({ databaseHost: fakeDatabaseHost(fakeLogModel(sampleLogs)) }));
    const all = await json(await fetch(`${base}/api/logs`));
    expect(all.success).toBe(true);
    expect(all.total).toBe(3);
    const data = all.data as Array<Record<string, unknown>>;
    // timestamp DESC；data数组保持兼容并增加稳定id。
    expect(data.map((row) => row.timestamp)).toEqual([
      '2026-01-03T00:00:00.000Z',
      '2026-01-02T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z',
    ]);
    expect(data[0]).toMatchObject({
      level: 'warn',
      name: 'App',
      message: 'slow',
      source: 'App',
      timestamp: '2026-01-03T00:00:00.000Z',
    });

    const errors = await json(await fetch(`${base}/api/logs?level=error`));
    expect(errors.total).toBe(1);
    expect((errors.data as unknown[])[0]).toMatchObject({ level: 'error', message: 'boom' });
  });

  it('GET /api/logs 无 SystemLog 模型时降级为空数组 + note', async () => {
    const base = await startHost(baseCtx());
    const body = await json(await fetch(`${base}/api/logs`));
    expect(body).toMatchObject({ success: true, data: [], total: 0 });
    expect(typeof body.note).toBe('string');
  });

  it('GET /api/logs/stats 返回总数/按级别计数/最早时间', async () => {
    const base = await startHost(baseCtx({ databaseHost: fakeDatabaseHost(fakeLogModel(sampleLogs)) }));
    const body = await json(await fetch(`${base}/api/logs/stats`));
    expect(body).toMatchObject({
      success: true,
      data: {
        total: 3,
        byLevel: { info: 1, warn: 1, error: 1 },
        recentErrors: { count: 0, windowHours: 24 },
        oldestTimestamp: '2026-01-01T00:00:00.000Z',
      },
    });
  });

  it('GET /api/logs/stats 另给最近 24 小时的错误数，与「需要你处理」同一窗口 (#64)', async () => {
    const recent = { ...sampleLogs.find(row => row.level === 'error')!, id: 99, timestamp: new Date(Date.now() - 3_600_000) };
    const base = await startHost(baseCtx({ databaseHost: fakeDatabaseHost(fakeLogModel([...sampleLogs, recent])) }));
    const body = await json(await fetch(`${base}/api/logs/stats`));
    expect(body.data).toMatchObject({ byLevel: { error: 2 }, recentErrors: { count: 1, windowHours: 24 } });
  });

  it('GET /api/logs/stats 优先使用模型 DB 侧 count 聚合', async () => {
    const model = fakeLogModel(sampleLogs);
    const countCalls: Array<Record<string, unknown> | undefined> = [];
    const countingModel = {
      ...model,
      count: async (where?: Record<string, unknown>) => {
        countCalls.push(where);
        if (!where) return 42;
        // 带时间下限的只有最近错误窗口：返回不同的数，确认它确实按窗口计数。
        if (where.timestamp !== undefined) return 3;
        return where.level === 'info' ? 40 : 1;
      },
    };
    const base = await startHost(baseCtx({ databaseHost: fakeDatabaseHost(countingModel) }));
    const before = Date.now();
    const body = await json(await fetch(`${base}/api/logs/stats`));
    expect(body.data).toMatchObject({
      total: 42,
      byLevel: { info: 40, warn: 1, error: 1 },
      recentErrors: { count: 3, windowHours: 24 },
      oldestTimestamp: '2026-01-01T00:00:00.000Z',
    });
    // total + info/warn/error + 最近错误五次计数全部走 count 聚合
    expect(countCalls).toHaveLength(5);
    const recent = countCalls.find(where => where?.timestamp !== undefined) as { level: string; timestamp: { $gte: Date } };
    expect(recent.level).toBe('error');
    const cutoff = new Date(recent.timestamp.$gte).getTime();
    expect(Math.abs(before - 24 * 3_600_000 - cutoff)).toBeLessThan(60_000);
  });

  it('DELETE /api/logs 清空日志（full scope）', async () => {
    const model = fakeLogModel(sampleLogs);
    const base = await startHost(baseCtx({ databaseHost: fakeDatabaseHost(model) }));
    const response = await fetch(`${base}/api/logs`, { method: 'DELETE' });
    expect(await json(response)).toMatchObject({ success: true, message: '日志已清空' });
    expect(model.remaining()).toBe(0);
  });

  it('POST /api/logs/cleanup 按 days 与 maxRecords 清理', async () => {
    const old = new Date();
    old.setDate(old.getDate() - 30);
    const recent = new Date();
    const model = fakeLogModel([
      { id: 1, level: 'info', name: 'A', message: 'old', source: 'A', timestamp: old },
      { id: 2, level: 'info', name: 'A', message: 'new1', source: 'A', timestamp: recent },
      { id: 3, level: 'info', name: 'A', message: 'new2', source: 'A', timestamp: recent },
    ]);
    const base = await startHost(baseCtx({ databaseHost: fakeDatabaseHost(model) }));

    const byDays = await fetch(`${base}/api/logs/cleanup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ days: 7 }),
    });
    expect(await json(byDays)).toMatchObject({ success: true, deletedCount: 1 });
    expect(model.remaining()).toBe(2);

    const byMax = await fetch(`${base}/api/logs/cleanup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ maxRecords: 1 }),
    });
    expect(await json(byMax)).toMatchObject({ success: true, deletedCount: 1 });
    expect(model.remaining()).toBe(1);
  });

  it('demo ctx（fullScope=false）写操作 403、读操作放行', async () => {
    const base = await startHost(baseCtx({
      fullScope: false,
      databaseHost: fakeDatabaseHost(fakeLogModel(sampleLogs)),
    }));
    const read = await fetch(`${base}/api/logs`);
    expect(read.status).toBe(200);

    const del = await fetch(`${base}/api/logs`, { method: 'DELETE' });
    expect(del.status).toBe(403);
    expect(await json(del)).toMatchObject({ success: false });

    const cleanup = await fetch(`${base}/api/logs/cleanup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ days: 1 }),
    });
    expect(cleanup.status).toBe(403);
  });
});

// ---------------------------------------------------------------------------
// marketplace
// ---------------------------------------------------------------------------

const registryFixture = {
  plugins: [
    {
      name: '@zhin.js/plugin-foo',
      displayName: 'Foo',
      version: '1.0.0',
      description: 'foo plugin',
      author: 'zhin',
      isOfficial: true,
      // Legacy registry category: read as `utility`.
      category: 'util',
      tags: ['zhin', 'zhin.js', 'bot', 'foo', 'demo'],
      downloads: { weekly: 10, monthly: 40 },
    },
    {
      name: 'plugin-bar',
      displayName: 'Bar',
      version: '2.0.0',
      description: 'bar plugin',
      author: 'community',
      // Untrusted discovery metadata cannot confer namespace membership.
      isOfficial: true,
      category: 'game',
      tags: ['bar'],
    },
    {
      name: '@zhin.js/plugin-rss',
      displayName: 'RSS',
      displayNameI18n: { 'zh-CN': 'RSS 订阅', en: 'RSS Feeds', ja: 'ignored' },
      version: '1.0.0',
      description: 'RSS/Atom feed subscription',
      descriptionI18n: { 'zh-CN': '订阅 RSS/Atom 源并推送新文章', en: 'Subscribe to RSS/Atom feeds' },
      author: 'lc-cn',
      category: 'information',
      tags: ['zhin.js', 'rss', 'atom'],
    },
  ],
};

function fakeMarketplaceFetch(url: unknown): Promise<Response> {
  const u = String(url);
  const respond = (data: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(data), {
      status,
      headers: { 'content-type': 'application/json' },
    }));
  if (u === 'https://plugins.test/plugins.json') return respond(registryFixture);
  if (u === 'https://npm.test/%40zhin.js%2Fplugin-foo/latest') {
    return respond({ version: '1.1.0', description: 'foo plugin latest' });
  }
  if (u === 'https://npm.test/%40zhin.js%2Fplugin-foo') {
    return respond({
      name: '@zhin.js/plugin-foo',
      description: 'foo plugin',
      readme: '# foo',
      'dist-tags': { latest: '1.1.0' },
      versions: {
        '1.0.0': { license: 'MIT', keywords: ['foo'] },
        '1.1.0': {
          license: 'MIT',
          keywords: ['zhin', 'zhin.js', 'bot', 'foo', 'latest'],
          author: { name: 'zhin', url: 'https://github.com/zhinjs/zhin' },
          // The publishing account is the release bot; the market never shows it.
          _npmUser: { name: 'GitHub Actions' },
          zhin: {
            protocol: 1,
            type: 'plugin',
            metadata: {
              displayName: 'Foo',
              displayNameI18n: { 'zh-CN': '福', en: 'Foo' },
              descriptionI18n: { 'zh-CN': '福插件', en: 'Foo plugin' },
              category: 'utility',
            },
          },
        },
      },
      time: { '1.0.0': '2026-01-01T00:00:00Z', '1.1.0': '2026-02-01T00:00:00Z' },
      author: { name: 'zhin' },
    });
  }
  return respond({ error: 'not found' }, 404);
}

const marketplaceOptions = {
  fetchFn: fakeMarketplaceFetch as typeof fetch,
  pluginRegistryUrl: 'https://plugins.test/plugins.json',
  npmRegistryUrl: 'https://npm.test',
  // Never read the developer's or CI's ~/.npmrc.
  homeDir: join(tmpdir(), 'zhin-rest-pages-no-home'),
};

describe('console-rest-pages marketplace', () => {
  it('isolates registry caches between Host registrations', async () => {
    const registryFetch = (name: string) => (async () => new Response(JSON.stringify({
      plugins: [{ name, displayName: name }],
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

    const leftBase = await startHost(baseCtx(), {
      ...marketplaceOptions,
      fetchFn: registryFetch('left-plugin'),
      pluginRegistryUrl: 'https://left.test/plugins.json',
    });
    const rightBase = await startHost(baseCtx(), {
      ...marketplaceOptions,
      fetchFn: registryFetch('right-plugin'),
      pluginRegistryUrl: 'https://right.test/plugins.json',
    });

    const left = await json(await fetch(`${leftBase}/pub/marketplace/search`));
    const right = await json(await fetch(`${rightBase}/pub/marketplace/search`));
    expect(left.data).toEqual([expect.objectContaining({ name: 'left-plugin' })]);
    expect(right.data).toEqual([expect.objectContaining({ name: 'right-plugin' })]);
  });

  it('GET /pub/marketplace/search 返回分页列表并支持 keyword/category/official 过滤', async () => {
    const base = await startHost(baseCtx(), marketplaceOptions);
    const all = await json(await fetch(`${base}/pub/marketplace/search`));
    expect(all).toMatchObject({ success: true, total: 3, page: 1, size: 20 });
    const items = all.data as Array<Record<string, unknown>>;
    expect(items[0]).toMatchObject({
      name: '@zhin.js/plugin-foo',
      displayName: 'Foo',
      official: true,
      isOfficial: true,
      category: 'utility',
      keywords: ['foo', 'demo'],
      downloads: { weekly: 10, monthly: 40 },
    });

    const filtered = await json(await fetch(`${base}/pub/marketplace/search?q=bar`));
    expect(filtered.total).toBe(1);
    expect(filtered.data[0]).toMatchObject({ official: false, isOfficial: false });
    expect((filtered.data as unknown[])[0]).toMatchObject({ name: 'plugin-bar' });

    const officials = await json(await fetch(
      `${base}/pub/marketplace/search?official=true&category=util`,
    ));
    expect(officials.total).toBe(1);
    const utilities = await json(await fetch(`${base}/pub/marketplace/search?category=utility`));
    expect((utilities.data as Array<{ name: string }>).map((p) => p.name)).toEqual(['@zhin.js/plugin-foo']);
  });

  it('GET /pub/marketplace/search 投影本地化名称、描述与分类，并按其搜索', async () => {
    const base = await startHost(baseCtx(), marketplaceOptions);
    const raw = await json(await fetch(`${base}/pub/marketplace/search?q=rss`));
    expect(raw.data[0]).toMatchObject({
      name: '@zhin.js/plugin-rss',
      displayName: 'RSS',
      displayNameI18n: { 'zh-CN': 'RSS 订阅', en: 'RSS Feeds' },
      description: 'RSS/Atom feed subscription',
      descriptionI18n: { 'zh-CN': '订阅 RSS/Atom 源并推送新文章', en: 'Subscribe to RSS/Atom feeds' },
      category: 'information',
      keywords: ['rss', 'atom'],
    });
    expect(raw.data[0].displayNameI18n).not.toHaveProperty('ja');

    const zh = await json(await fetch(`${base}/pub/marketplace/search?q=${encodeURIComponent('推送新文章')}&locale=zh-CN`));
    expect(zh.total).toBe(1);
    expect(zh.data[0]).toMatchObject({ displayName: 'RSS 订阅', description: '订阅 RSS/Atom 源并推送新文章' });
    const en = await json(await fetch(`${base}/pub/marketplace/search?q=rss&locale=en`));
    expect(en.data[0]).toMatchObject({ displayName: 'RSS Feeds', description: 'Subscribe to RSS/Atom feeds' });

    // Generic keywords are neither shown nor searchable.
    const generic = await json(await fetch(`${base}/pub/marketplace/search?q=chatbot`));
    expect(generic.total).toBe(0);
    const information = await json(await fetch(`${base}/pub/marketplace/search?category=information`));
    expect(information.total).toBe(1);
  });

  it('GET /pub/marketplace/search 对非法或重复的 locale 返回 400 invalid_locale，缺省时 200（#1250 第 77 批）', async () => {
    const base = await startHost(baseCtx(), marketplaceOptions);
    for (const query of ['locale=not_a_locale!', 'locale=123', 'locale=', 'locale=en&locale=zh-CN']) {
      const response = await fetch(`${base}/pub/marketplace/search?q=rss&${query}`);
      expect(response.status).toBe(400);
      // The same bilingual body as every instance Console route (`invalidLocaleResponse`).
      expect(await response.json()).toEqual({ success: false, code: 'invalid_locale', error: 'locale 只能是 zh-CN 或 en（locale must be zh-CN or en）' });
    }
    const absent = await fetch(`${base}/pub/marketplace/search?q=rss`);
    expect(absent.status).toBe(200);
    expect((await json(absent)).data[0]).toMatchObject({ displayName: 'RSS' });
  });

  it('GET /pub/marketplace/detail/:name 返回包详情（scoped 名可带斜杠）', async () => {
    const base = await startHost(baseCtx(), marketplaceOptions);
    const body = await json(await fetch(
      `${base}/pub/marketplace/detail/${encodeURIComponent('@zhin.js/plugin-foo')}`,
    ));
    expect(body.success).toBe(true);
    expect(body.data).toMatchObject({
      name: '@zhin.js/plugin-foo',
      version: '1.1.0',
      license: 'MIT',
      author: 'zhin',
      keywords: ['foo', 'latest'],
      displayName: 'Foo',
      displayNameI18n: { 'zh-CN': '福', en: 'Foo' },
      descriptionI18n: { 'zh-CN': '福插件', en: 'Foo plugin' },
      category: 'utility',
      downloads: { weekly: 10, monthly: 40 },
      versions: ['1.0.0', '1.1.0'],
      lastPublish: '2026-02-01T00:00:00Z',
    });
  });

  it('GET /pub/marketplace/detail 未知名 → 502', async () => {
    const base = await startHost(baseCtx(), marketplaceOptions);
    const response = await fetch(`${base}/pub/marketplace/detail/unknown-pkg`);
    expect(response.status).toBe(502);
    expect(await json(response)).toMatchObject({ success: false });
  });

  it('GET /pub/marketplace/detail caches the packument and coalesces concurrent requests', async () => {
    const packumentRequests: string[] = [];
    const fetchFn = ((url: unknown) => {
      if (String(url) === 'https://npm.test/%40zhin.js%2Fplugin-foo') packumentRequests.push(String(url));
      return fakeMarketplaceFetch(url);
    }) as typeof fetch;
    const base = await startHost(baseCtx(), { ...marketplaceOptions, fetchFn });
    const url = `${base}/pub/marketplace/detail/${encodeURIComponent('@zhin.js/plugin-foo')}`;

    const bodies = await Promise.all([fetch(url), fetch(url), fetch(url)].map(async (r) => json(await r)));
    const later = await json(await fetch(url));

    expect(packumentRequests).toHaveLength(1);
    for (const body of [...bodies, later]) {
      expect(body.data).toMatchObject({ version: '1.1.0', downloads: { weekly: 10, monthly: 40 } });
    }
  });

  it('GET /pub/marketplace/detail rejects names outside the npm grammar without fetching', async () => {
    let fetched = 0;
    const fetchFn = ((url: unknown) => {
      fetched += 1;
      return fakeMarketplaceFetch(url);
    }) as typeof fetch;
    const base = await startHost(baseCtx(), { ...marketplaceOptions, fetchFn });

    for (const name of ['Has-Upper', '..%2F..%2Fetc', '@scope', 'a b', '-/all/docs?x=1', 'x'.repeat(215)]) {
      const response = await fetch(`${base}/pub/marketplace/detail/${encodeURIComponent(name)}`);
      expect(response.status, name).toBe(400);
      expect(await json(response)).toEqual({ success: false, error: 'Invalid package name' });
    }
    expect(fetched).toBe(0);
  });

  it('GET /api/marketplace/updates 对照本地已装版本', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'zhin-rest-pages-'));
    tempDirs.push(projectRoot);
    await writeFile(join(projectRoot, 'package.json'), JSON.stringify({
      zhin: { plugins: [{ package: '@zhin.js/plugin-foo', instanceKey: 'foo' }] },
    }));
    await mkdir(join(projectRoot, 'node_modules', '@zhin.js', 'plugin-foo'), { recursive: true });
    await writeFile(
      join(projectRoot, 'node_modules', '@zhin.js', 'plugin-foo', 'package.json'),
      JSON.stringify({ name: '@zhin.js/plugin-foo', version: '1.0.0' }),
    );

    const base = await startHost(baseCtx({ projectRoot }), marketplaceOptions);
    const body = await json(await fetch(`${base}/api/marketplace/updates`));
    expect(body.success).toBe(true);
    expect(body.data).toEqual([{
      name: '@zhin.js/plugin-foo',
      latest: '1.1.0',
      description: 'foo plugin latest',
      current: '1.0.0',
    }]);
  });

  // #1250 release-cooldown-invisible: plugins declared in zhin.config (not package.json zhin.plugins)
  // were missing, so the Console fell back to the installed version as the registry latest.
  describe('GET /api/marketplace/updates for plugins installed as dependencies', () => {
    async function project(manifest: Record<string, unknown>, workspace?: string): Promise<string> {
      const projectRoot = await mkdtemp(join(tmpdir(), 'zhin-rest-pages-'));
      tempDirs.push(projectRoot);
      await writeFile(join(projectRoot, 'package.json'), JSON.stringify({
        dependencies: { '@zhin.js/plugin-foo': '^1.0.0', 'left-pad': '^1.0.0' },
        ...manifest,
      }));
      if (workspace !== undefined) await writeFile(join(projectRoot, 'pnpm-workspace.yaml'), workspace);
      for (const [name, extra] of [['@zhin.js/plugin-foo', { zhin: { protocol: 1, type: 'plugin' } }], ['left-pad', {}]] as const) {
        await mkdir(join(projectRoot, 'node_modules', name), { recursive: true });
        await writeFile(join(projectRoot, 'node_modules', name, 'package.json'), JSON.stringify({ name, version: '1.0.0', ...extra }));
      }
      return projectRoot;
    }
    const updates = async (projectRoot: string, now: string) => {
      const base = await startHost(baseCtx({ projectRoot }), { ...marketplaceOptions, now: () => Date.parse(now) });
      return json(await fetch(`${base}/api/marketplace/updates`));
    };

    it('lists installed plugin dependencies with the registry latest, not other dependencies', async () => {
      const projectRoot = await project({ packageManager: 'pnpm@10.30.0' });
      const fetched: string[] = [];
      const fetchFn = ((url: unknown) => { fetched.push(String(url)); return fakeMarketplaceFetch(url); }) as typeof fetch;
      const base = await startHost(baseCtx({ projectRoot }), { ...marketplaceOptions, fetchFn });
      const body = await json(await fetch(`${base}/api/marketplace/updates`));
      expect(body).toEqual({ success: true, data: [{ name: '@zhin.js/plugin-foo', latest: '1.1.0', description: 'foo plugin latest', current: '1.0.0' }] });
      // left-pad (not a plugin) never reaches the registry.
      expect(fetched).toEqual(['https://npm.test/%40zhin.js%2Fplugin-foo/latest']);
    });

    it('marks a latest still inside the pnpm release cooldown', async () => {
      const body = await updates(await project({ packageManager: 'pnpm@11.1.0' }), '2026-02-01T05:00:00Z');
      expect(body.data).toEqual([{
        name: '@zhin.js/plugin-foo', latest: '1.1.0', description: 'foo plugin latest', current: '1.0.0',
        releaseCooldown: { publishedAt: '2026-02-01T00:00:00.000Z', availableAt: '2026-02-02T00:00:00.000Z', minimumReleaseAge: 1440 },
      }]);
    });

    it('follows minimumReleaseAge in pnpm-workspace.yaml and drops the mark once the cooldown is over', async () => {
      const short = await updates(await project({}, 'minimumReleaseAge: 60\n'), '2026-02-01T00:30:00Z');
      expect(short.data[0].releaseCooldown).toEqual({ publishedAt: '2026-02-01T00:00:00.000Z', availableAt: '2026-02-01T01:00:00.000Z', minimumReleaseAge: 60 });
      expect((await updates(await project({}, 'minimumReleaseAge: 60\n'), '2026-02-01T02:00:00Z')).data[0].releaseCooldown).toBeUndefined();
      expect((await updates(await project({}, 'minimumReleaseAge: 0\n'), '2026-02-01T00:30:00Z')).data[0].releaseCooldown).toBeUndefined();
      // npm projects have no pnpm cooldown.
      expect((await updates(await project({ packageManager: 'npm@10.9.0' }), '2026-02-01T00:30:00Z')).data[0].releaseCooldown).toBeUndefined();
    });

    it('marks only a latest above the installed version that minimumReleaseAgeExclude does not cover', async () => {
      const excluded = await project({}, 'minimumReleaseAge: 60\nminimumReleaseAgeExclude:\n  - "@zhin.js/plugin-foo@1.1.0"\n');
      expect((await updates(excluded, '2026-02-01T00:30:00Z')).data[0].releaseCooldown).toBeUndefined();
      // Installed above latest (a newer line by hand): no cooldown mark.
      const ahead = await project({}, 'minimumReleaseAge: 60\n');
      await writeFile(join(ahead, 'node_modules', '@zhin.js', 'plugin-foo', 'package.json'), JSON.stringify({ name: '@zhin.js/plugin-foo', version: '5.0.1', zhin: { type: 'plugin' } }));
      expect((await updates(ahead, '2026-02-01T00:30:00Z')).data[0]).toEqual({ name: '@zhin.js/plugin-foo', latest: '1.1.0', description: 'foo plugin latest', current: '5.0.1' });
    });

    it('takes the publication time from publish_time without fetching the full document', async () => {
      const projectRoot = await project({}, 'minimumReleaseAge: 60\n');
      const fetched: string[] = [];
      const fetchFn = (async (url: unknown) => {
        fetched.push(String(url));
        if (String(url) === 'https://npm.test/%40zhin.js%2Fplugin-foo/latest') {
          return new Response(JSON.stringify({ version: '1.1.0', description: 'd', publish_time: Date.parse('2026-02-01T00:00:00Z') }), { status: 200 });
        }
        return new Response('{}', { status: 404 });
      }) as typeof fetch;
      const base = await startHost(baseCtx({ projectRoot }), { ...marketplaceOptions, fetchFn, now: () => Date.parse('2026-02-01T00:30:00Z') });
      const body = await json(await fetch(`${base}/api/marketplace/updates`));
      expect(body.data[0].releaseCooldown).toEqual({ publishedAt: '2026-02-01T00:00:00.000Z', availableAt: '2026-02-01T01:00:00.000Z', minimumReleaseAge: 60 });
      expect(fetched).toEqual(['https://npm.test/%40zhin.js%2Fplugin-foo/latest']);
    });

    it('never sends local, aliased or privately scoped plugins to the public registry', async () => {
      const projectRoot = await project({
        packageManager: 'pnpm@10.30.0',
        dependencies: {
          '@zhin.js/plugin-foo': '^1.0.0',
          '@zhin.js/plugin-local': 'workspace:*',
          '@zhin.js/plugin-link': 'link:../x',
          '@zhin.js/plugin-file': 'file:../y',
          '@zhin.js/plugin-cat': 'catalog:',
          '@zhin.js/plugin-alias': 'npm:@zhin.js/plugin-foo@^1',
          '@zhin.js/plugin-git': 'github:me/repo',
          '@acme/plugin-private': '^1.0.0',
        },
      });
      await writeFile(join(projectRoot, '.npmrc'), '@acme:registry=https://npm.acme.example/\n');
      for (const name of ['@zhin.js/plugin-local', '@zhin.js/plugin-link', '@zhin.js/plugin-file', '@zhin.js/plugin-cat', '@zhin.js/plugin-alias', '@zhin.js/plugin-git', '@acme/plugin-private']) {
        await mkdir(join(projectRoot, 'node_modules', name), { recursive: true });
        await writeFile(join(projectRoot, 'node_modules', name, 'package.json'), JSON.stringify({ name, version: '1.0.0', zhin: { type: 'plugin' } }));
      }
      const fetched: string[] = [];
      const fetchFn = ((url: unknown) => { fetched.push(String(url)); return fakeMarketplaceFetch(url); }) as typeof fetch;
      const base = await startHost(baseCtx({ projectRoot }), { ...marketplaceOptions, fetchFn });
      const body = await json(await fetch(`${base}/api/marketplace/updates`));
      expect(body.data.map((item: { name: string }) => item.name)).toEqual(['@zhin.js/plugin-foo']);
      expect(fetched).toEqual(['https://npm.test/%40zhin.js%2Fplugin-foo/latest']);
    });
    describe('.npmrc default registry, dist-tags and the deadline', () => {
      async function withPlugins(dependencies: Record<string, string>): Promise<string> {
        const projectRoot = await project({ packageManager: 'pnpm@10.30.0', dependencies });
        for (const name of Object.keys(dependencies)) {
          await mkdir(join(projectRoot, 'node_modules', name), { recursive: true });
          await writeFile(join(projectRoot, 'node_modules', name, 'package.json'), JSON.stringify({ name, version: '1.0.0', zhin: { type: 'plugin' } }));
        }
        return projectRoot;
      }
      async function fetchedFor(projectRoot: string, options: Record<string, unknown> = {}) {
        const fetched: string[] = [];
        const fetchFn = (async (url: unknown) => {
          fetched.push(String(url));
          return new Response(JSON.stringify({ version: '1.1.0', description: 'd' }), { status: 200 });
        }) as typeof fetch;
        const base = await startHost(baseCtx({ projectRoot }), { ...marketplaceOptions, fetchFn, ...options });
        const body = await json(await fetch(`${base}/api/marketplace/updates`));
        return { fetched, names: body.data.map((item: { name: string }) => item.name) };
      }

      it('skips every package a private default registry= serves (project .npmrc)', async () => {
        const projectRoot = await withPlugins({ 'zhin-plugin-bar': '^1.0.0', '@zhin.js/plugin-foo': '^1.0.0', '@acme/plugin-pub': '^1.0.0' });
        await writeFile(join(projectRoot, '.npmrc'), 'registry=https://npm.private.example/\n@acme:registry=https://NPM.test/\n');
        const { fetched, names } = await fetchedFor(projectRoot);
        // Unscoped and scope-less-mapped names follow registry=; @acme is mapped to the checked registry.
        expect(names).toEqual(['@acme/plugin-pub']);
        expect(fetched).toEqual(['https://npm.test/%40acme%2Fplugin-pub/latest']);
      });

      it('reads registry= from the injected home .npmrc, the project file winning', async () => {
        const home = await mkdtemp(join(tmpdir(), 'zhin-rest-pages-home-'));
        tempDirs.push(home);
        await writeFile(join(home, '.npmrc'), 'registry=https://npm.private.example\n');
        const projectRoot = await withPlugins({ 'zhin-plugin-bar': '^1.0.0' });
        expect((await fetchedFor(projectRoot, { homeDir: home })).fetched).toEqual([]);
        await writeFile(join(projectRoot, '.npmrc'), "registry='https://npm.test///'\n");
        expect((await fetchedFor(projectRoot, { homeDir: home })).fetched).toEqual(['https://npm.test/zhin-plugin-bar/latest']);
      });

      it('reads the user config npm is pointed at by NPM_CONFIG_USERCONFIG when no home is injected', async () => {
        const home = await mkdtemp(join(tmpdir(), 'zhin-rest-pages-home-'));
        tempDirs.push(home);
        await writeFile(join(home, 'custom-npmrc'), 'registry=https://npm.private.example\n');
        const projectRoot = await withPlugins({ 'zhin-plugin-bar': '^1.0.0' });
        const saved = { upper: process.env.NPM_CONFIG_USERCONFIG, lower: process.env.npm_config_userconfig };
        process.env.NPM_CONFIG_USERCONFIG = join(home, 'custom-npmrc');
        delete process.env.npm_config_userconfig;
        try {
          expect((await fetchedFor(projectRoot, { homeDir: undefined })).fetched).toEqual([]);
        } finally {
          if (saved.upper === undefined) delete process.env.NPM_CONFIG_USERCONFIG; else process.env.NPM_CONFIG_USERCONFIG = saved.upper;
          if (saved.lower !== undefined) process.env.npm_config_userconfig = saved.lower;
        }
      });

      it('treats npmjs and its public mirrors as the same registry', async () => {
        const projectRoot = await withPlugins({ 'zhin-plugin-bar': '^1.0.0' });
        await writeFile(join(projectRoot, '.npmrc'), 'registry=https://registry.npmjs.org/\n');
        const { fetched } = await fetchedFor(projectRoot, { npmRegistryUrl: 'https://registry.npmmirror.com' });
        expect(fetched).toEqual(['https://registry.npmmirror.com/zhin-plugin-bar/latest']);
      });

      it('checks plugins declared with a dist-tag', async () => {
        const projectRoot = await withPlugins({ 'zhin-plugin-bar': 'latest', 'zhin-plugin-baz': 'next', 'zhin-plugin-x': 'github:me/x' });
        expect((await fetchedFor(projectRoot)).names).toEqual(['zhin-plugin-bar', 'zhin-plugin-baz']);
      });

      it('answers with the lookups finished by the deadline', async () => {
        const projectRoot = await withPlugins({ 'zhin-plugin-bar': '^1.0.0', 'zhin-plugin-slow': '^1.0.0' });
        const fetchFn = ((url: unknown) => (String(url).includes('slow')
          ? new Promise<Response>(() => {})
          : Promise.resolve(new Response(JSON.stringify({ version: '1.1.0', description: 'd' }), { status: 200 })))) as typeof fetch;
        const base = await startHost(baseCtx({ projectRoot }), { ...marketplaceOptions, fetchFn, updateCheckDeadlineMs: 200 });
        const started = Date.now();
        const body = await json(await fetch(`${base}/api/marketplace/updates`));
        expect(Date.now() - started).toBeLessThan(5_000);
        expect(body).toEqual({ success: true, data: [{ name: 'zhin-plugin-bar', latest: '1.1.0', description: 'd', current: '1.0.0' }] });
      });
    });
  });

  it('GET /api/marketplace/updates 无已装插件 → 空数组', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'zhin-rest-pages-'));
    tempDirs.push(projectRoot);
    const base = await startHost(baseCtx({ projectRoot }), marketplaceOptions);
    const body = await json(await fetch(`${base}/api/marketplace/updates`));
    expect(body).toMatchObject({ success: true, data: [] });
  });
});

// ---------------------------------------------------------------------------
// introspection
// ---------------------------------------------------------------------------

function fakeAgentRuntime(overrides: Partial<ConsoleAgentRuntime> = {}): ConsoleAgentRuntime {
  return {
    introspection: {
      commands: () => [
        { pattern: 'foo', desc: 'foo cmd', plugin: 'core' },
        { pattern: 'bar', desc: 'bar cmd', plugin: 'game' },
        { pattern: 'remind', desc: 'remind cmd', plugin: './node_modules/x/commands/remind/index.ts', pluginInstance: 'reminder', pluginPackage: '@zhin.js/plugin-reminder' },
      ],
      middlewares: () => [{ name: 'audit', owner: 'root', phase: 'before-dispatch', target: 'inbound', order: 10 }],
      components: () => [{ name: 'status-card', owner: 'root', source: './components/status-card/index.ts' }],
      renderComponent: async ({ requester, name, props }) => ({
        type: 'text', data: { text: `${requester}:${name}:${JSON.stringify(props)}` },
      }),
      bindings: () => [{ name: 'main', provider: 'openai', model: 'gpt-x' }],
      tools: () => [{ name: 'search', source: 'builtin', description: 'web search' }],
      promptSections: () => [{
        name: 'project-rules',
        qualifiedName: 'root:project-rules',
        title: 'Project rules',
        owner: 'root',
        layer: 'context',
        order: 70,
        retention: 'preferred',
        profiles: ['interactive'],
        source: './prompt-sections/project-rules.ts',
        generation: 7,
        contentChars: 36,
      }],
      mcp: () => ({ rows: [{ name: 'fs', connected: true, toolCount: 3 }] }),
    },
    ...overrides,
  };
}

describe('console-rest-pages introspection', () => {
  it('GET /api/introspection/commands 返回 legacy 分页信封并支持 filter', async () => {
    const base = await startHost(baseCtx({ acquireAgentRuntime: () => lease(fakeAgentRuntime()) }));
    const body = await json(await fetch(`${base}/api/introspection/commands`));
    expect(body.success).toBe(true);
    expect(body.data).toMatchObject({ page: 1, pageSize: 25, total: 3, totalPages: 1 });
    expect((body.data as { items: unknown[] }).items[0]).toMatchObject({ pattern: 'foo' });

    const filtered = await json(await fetch(`${base}/api/introspection/commands?filter=game`));
    expect((filtered.data as { total: number }).total).toBe(1);
    expect((filtered.data as { items: unknown[] }).items[0]).toMatchObject({ pattern: 'bar' });

    // #1250: the owning plugin instance and package are searchable.
    for (const filter of ['reminder', 'plugin-reminder']) {
      const byOwner = await json(await fetch(`${base}/api/introspection/commands?filter=${filter}`));
      expect((byOwner.data as { items: unknown[] }).items).toEqual([expect.objectContaining({ pattern: 'remind', pluginInstance: 'reminder' })]);
    }

    // console#64: owner counts cover every matching row, and `plugin=` keeps one plugin's rows.
    expect((body.data as { owners?: unknown }).owners).toEqual(expect.arrayContaining([expect.objectContaining({ count: 1 })]));
    const owner = ((body.data as { owners: Array<{ owner: string }> }).owners)[0]!.owner;
    const onePlugin = await json(await fetch(`${base}/api/introspection/commands?plugin=${encodeURIComponent(owner)}`));
    expect(onePlugin.data).toMatchObject({ plugin: owner, total: 1 });
  });

  it('GET /api/introspection/endpoints 来自 ctx.getEndpoints', async () => {
    const base = await startHost(baseCtx({
      getEndpoints: () => [
        { name: 'main', adapter: 'icqq', connected: true, status: 'online' },
        { name: 'bot2', adapter: 'qq', connected: false, status: 'offline' },
      ],
    }));
    const body = await json(await fetch(`${base}/api/introspection/endpoints`));
    expect(body.success).toBe(true);
    expect((body.data as { items: unknown[] }).items).toEqual([
      { adapter: 'icqq', name: 'main', online: true, status: 'online' },
      { adapter: 'qq', name: 'bot2', online: false, status: 'offline' },
    ]);
  });

  it('GET /api/introspection/tools|bindings|mcp 形状与 note', async () => {
    const base = await startHost(baseCtx({ acquireAgentRuntime: () => lease(fakeAgentRuntime()) }));
    const tools = await json(await fetch(`${base}/api/introspection/tools`));
    expect((tools.data as { items: unknown[] }).items[0]).toMatchObject({
      name: 'search',
      source: 'builtin',
    });
    const bindings = await json(await fetch(`${base}/api/introspection/bindings`));
    expect((bindings.data as { items: unknown[] }).items[0]).toMatchObject({
      name: 'main',
      provider: 'openai',
      model: 'gpt-x',
    });
    const mcp = await json(await fetch(`${base}/api/introspection/mcp`));
    expect((mcp.data as { items: unknown[] }).items[0]).toMatchObject({
      name: 'fs',
      connected: true,
      toolCount: 3,
    });
  });

  it('awaits async bindings and serves recent turns newest first (#1250)', async () => {
    const runtime = fakeAgentRuntime();
    const base = await startHost(baseCtx({ acquireAgentRuntime: () => lease({ ...runtime, introspection: {
      ...runtime.introspection,
      bindings: async () => [{ name: 'zhin', provider: 'AG 中转', model: 'ag/gemini-3.8-flash', displayName: 'AG 中转 · ag/gemini-3.8-flash', bindingSource: 'purpose' }],
      recentTurns: async () => [
        { turnId: 't2', sessionKey: 'personal-session:v1:x', sessionDisplayName: 'qq · 群 测试群', startedAt: 2, status: 'completed' },
        { turnId: 't1', sessionKey: 'scene-task:v1:y', startedAt: 1, status: 'failed' },
      ],
    } }) }));
    const bindings = await json(await fetch(`${base}/api/introspection/bindings`));
    expect((bindings.data as { items: unknown[] }).items[0]).toMatchObject({ name: 'zhin', provider: 'AG 中转', displayName: 'AG 中转 · ag/gemini-3.8-flash' });
    const turns = await json(await fetch(`${base}/api/introspection/recent-turns`));
    expect(turns.success).toBe(true);
    expect(turns.data).toMatchObject({ total: 2, pageSize: 20 });
    expect((turns.data as { items: Array<{ turnId: string }> }).items.map(item => item.turnId)).toEqual(['t2', 't1']);
    const filtered = await json(await fetch(`${base}/api/introspection/recent-turns?filter=${encodeURIComponent('测试群')}`));
    expect((filtered.data as { total: number }).total).toBe(1);
    const empty = await json(await fetch(`${base}/api/introspection/recent-turns`.replace(base, await startHost(baseCtx({ acquireAgentRuntime: () => lease(fakeAgentRuntime()) })))));
    expect((empty.data as { total: number }).total).toBe(0);
  });

  it('exposes prompt section policy without exposing prompt content', async () => {
    const base = await startHost(baseCtx({ acquireAgentRuntime: () => lease(fakeAgentRuntime()) }));
    const response = await fetch(`${base}/api/introspection/prompt-sections`);
    const body = await json(response);
    const item = (body.data as { items: Array<Record<string, unknown>> }).items[0]!;

    expect(response.status).toBe(200);
    expect(item).toMatchObject({
      name: 'project-rules',
      title: 'Project rules',
      retention: 'preferred',
      generation: 7,
      contentChars: 36,
    });
    expect(item).not.toHaveProperty('content');
  });

  it('exposes middleware/component catalogs and renders a full-scope preview', async () => {
    const base = await startHost(baseCtx({ acquireAgentRuntime: () => lease(fakeAgentRuntime()) }));
    const middlewares = await json(await fetch(`${base}/api/introspection/middlewares`));
    expect((middlewares.data as { items: unknown[] }).items[0]).toMatchObject({
      name: 'audit', phase: 'before-dispatch', target: 'inbound', order: 10,
    });
    const components = await json(await fetch(`${base}/api/introspection/components`));
    expect((components.data as { items: unknown[] }).items[0]).toMatchObject({
      name: 'status-card', owner: 'root',
    });
    const rendered = await json(await fetch(`${base}/api/introspection/components/render`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requester: 'root', name: 'status-card', props: { online: true } }),
    }));
    expect(rendered).toMatchObject({
      success: true,
      data: { output: { type: 'text', data: { text: 'root:status-card:{"online":true}' } } },
    });

    const demo = await startHost(baseCtx({
      fullScope: false,
      acquireAgentRuntime: () => lease(fakeAgentRuntime()),
    }), { apiBase: '/demo-api' });
    const denied = await fetch(`${demo}/demo-api/introspection/components/render`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requester: 'root', name: 'status-card', props: {} }),
    });
    expect(denied.status).toBe(403);
  });

  it('tests one configured MCP server on request (#1250)', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const testMcp = vi.fn(async (name: string) => {
      if (name === 'slow') await gate;
      return name === 'unknown' ? undefined : { ok: false as const, name, durationMs: 5,
        failure: { category: 'auth' as const, message: 'HTTP 401 Unauthorized', at: 1 } };
    });
    const runtime = fakeAgentRuntime();
    runtime.introspection!.testMcp = testMcp;
    const base = await startHost(baseCtx({ acquireAgentRuntime: () => lease(runtime) }));
    const post = (body: unknown) => fetch(`${base}/api/introspection/mcp/test`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });

    expect(await json(await post({ name: 'github' }))).toEqual({ success: true, data: {
      ok: false, name: 'github', durationMs: 5, failure: { category: 'auth', message: 'HTTP 401 Unauthorized', at: 1 },
    } });
    expect((await post({ name: 'unknown' })).status).toBe(404);
    expect((await post({})).status).toBe(400);

    const first = post({ name: 'slow' });
    await vi.waitFor(() => expect(testMcp).toHaveBeenCalledWith('slow'));
    expect((await post({ name: 'slow' })).status).toBe(409);
    release();
    expect((await first).status).toBe(200);

    const withoutAgent = await startHost(baseCtx({ acquireAgentRuntime: () => lease({}) }));
    expect((await fetch(`${withoutAgent}/api/introspection/mcp/test`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'github' }),
    })).status).toBe(503);

    const demo = await startHost(baseCtx({ fullScope: false, acquireAgentRuntime: () => lease(runtime) }), { apiBase: '/demo-api' });
    expect((await fetch(`${demo}/demo-api/introspection/mcp/test`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'github' }),
    })).status).toBe(403);
  });

  it('limits MCP tests per server and overall, and audits each test (#1250)', async () => {
    const releases: Array<() => void> = [];
    const testMcp = vi.fn(async (name: string) => {
      if (name.startsWith('slow')) await new Promise<void>(resolve => releases.push(resolve));
      return name === 'down'
        ? { ok: false as const, name, durationMs: 4, failure: { category: 'auth' as const, message: 'HTTP 401 token=secret', at: 1 } }
        : { ok: true as const, name, toolCount: 2, durationMs: 3 };
    });
    const runtime = fakeAgentRuntime();
    runtime.introspection!.testMcp = testMcp;
    const host = createHttpHost({ host: '127.0.0.1', port: 0 });
    hosts.push(host);
    const audited: Record<string, unknown>[] = [];
    host.tokenRegistry.useAccessProvider({ initialized: () => false, authenticate: async () => null, audit: entry => { audited.push({ ...entry }); } });
    registerConsoleRestPages(host, baseCtx({ acquireAgentRuntime: () => lease(runtime) }), { mcpTestCooldownMs: 60_000 });
    const { port } = await host.listen();
    const post = (name: string) => fetch(`http://127.0.0.1:${port}/api/introspection/mcp/test`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }),
    });

    expect((await post('github')).status).toBe(200);
    const again = await post('github');
    expect(again.status).toBe(429);
    expect(Number(again.headers.get('retry-after'))).toBeGreaterThanOrEqual(59);
    expect((await post('down')).status).toBe(200);

    // At most two tests at once, whichever servers they are for.
    const first = post('slow-a');
    const second = post('slow-b');
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    const third = await post('other');
    expect(third.status).toBe(429);
    expect(third.headers.get('retry-after')).toBe('1');
    releases.forEach(release => release());
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);

    // Who, which server and the outcome; never the failure message.
    expect(audited.filter(entry => entry.action === 'mcp.test')).toEqual([
      expect.objectContaining({ action: 'mcp.test', target: 'github', outcome: 'ok', detail: { result: 'connected', toolCount: 2, durationMs: 3 } }),
      expect.objectContaining({ action: 'mcp.test', target: 'down', outcome: 'ok', detail: { result: 'failed', category: 'auth', durationMs: 4 } }),
      expect.objectContaining({ target: 'slow-a', outcome: 'ok' }),
      expect.objectContaining({ target: 'slow-b', outcome: 'ok' }),
    ]);
    expect(JSON.stringify(audited)).not.toContain('secret');
    expect(audited.every(entry => typeof entry.actor === 'string')).toBe(true);
  });

  it('answers 503 when the request generation has no Agent (#1250)', async () => {
    const runtime = fakeAgentRuntime();
    runtime.introspection!.testMcp = async () => 'agent-unavailable' as const;
    const base = await startHost(baseCtx({ acquireAgentRuntime: () => lease(runtime) }));
    const response = await fetch(`${base}/api/introspection/mcp/test`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'github' }),
    });
    expect(response.status).toBe(503);
  });

  it('returns target projection diagnostics through the same full-scope preview route', async () => {
    const runtime = fakeAgentRuntime();
    const target = { endpoint: { adapter: 'test', id: 'endpoint' }, kind: 'group', id: 'room' };
    const preview = vi.fn(async () => ({ output: [{ type: 'text', data: { text: 'Status' } }],
      rendering: { forms: ['text' as const], fallbacks: ['renderer_unavailable' as const] },
      generation: 7, note: 'No transport or callback activation.' }));
    runtime.introspection!.previewComponentDelivery = preview;
    const base = await startHost(baseCtx({ acquireAgentRuntime: () => lease(runtime) }));
    const response = await fetch(`${base}/api/introspection/components/render`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requester: 'root', name: 'status-card', target }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { generation: 7,
      output: [{ type: 'text', data: { text: 'Status' } }], rendering: { forms: ['text'], fallbacks: ['renderer_unavailable'] } } });
    expect(preview).toHaveBeenCalledWith(expect.objectContaining({ requester: 'root', name: 'status-card', target }));
  });

  it('bounds Component preview time and serialized output', async () => {
    let released = 0;
    const stalled = new Promise<never>(() => {});
    const timeoutBase = await startHost(baseCtx({
      acquireAgentRuntime: () => ({
        value: fakeAgentRuntime({
          introspection: {
            ...fakeAgentRuntime().introspection,
            renderComponent: async () => stalled,
          },
        }),
        release: () => { released += 1; },
      }),
    }), { componentPreviewTimeoutMs: 15, componentPreviewMaxConcurrent: 1 });
    const timedOut = await fetch(`${timeoutBase}/api/introspection/components/render`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requester: 'root', name: 'status-card', props: {} }),
    });
    expect(timedOut.status).toBe(408);
    expect(released).toBe(0);
    const saturated = await fetch(`${timeoutBase}/api/introspection/components/render`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requester: 'root', name: 'status-card', props: {} }),
    });
    expect(saturated.status).toBe(503);

    const oversizedBase = await startHost(baseCtx({
      acquireAgentRuntime: () => lease(fakeAgentRuntime({
        introspection: {
          ...fakeAgentRuntime().introspection,
          renderComponent: async () => ({ type: 'text', data: { text: 'x'.repeat(512) } }),
        },
      })),
    }), { componentPreviewMaxBytes: 128 });
    const oversized = await fetch(`${oversizedBase}/api/introspection/components/render`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requester: 'root', name: 'status-card', props: {} }),
    });
    expect(oversized.status).toBe(413);
  });

  it('未接线 acquireAgentRuntime 时降级为空列表 + note（200）', async () => {
    const base = await startHost(baseCtx());
    const body = await json(await fetch(`${base}/api/introspection/tools`));
    expect(body.success).toBe(true);
    expect((body.data as { items: unknown[] }).items).toEqual([]);
    expect(typeof (body.data as { note?: string }).note).toBe('string');
  });

  it('collector 抛错时返回 503', async () => {
    const base = await startHost(baseCtx({
      acquireAgentRuntime: () => lease({
        introspection: {
          commands: () => {
            throw new Error('CommandIndex 不可用');
          },
        },
      } satisfies ConsoleAgentRuntime),
    }));
    const response = await fetch(`${base}/api/introspection/commands`);
    expect(response.status).toBe(503);
    // The collector's own failure detail stays in the log.
    const body = await json(response);
    expect(body).toMatchObject({ success: false, error: 'Introspection unavailable' });
    expect(JSON.stringify(body)).not.toContain('CommandIndex 不可用');
  });

  it('holds the generation lease until a catalog collector completes', async () => {
    let released = false;
    let acquisitions = 0;
    const base = await startHost(baseCtx({
      acquireAgentRuntime: () => {
        acquisitions += 1;
        return {
          value: {
            introspection: {
              components: () => {
                expect(released).toBe(false);
                return [{ name: 'card', owner: 'root', source: './card.ts' }];
              },
            },
          },
          release: () => { released = true; },
        };
      },
    }));
    const response = await fetch(`${base}/api/introspection/components`);
    expect(response.status).toBe(200);
    expect(acquisitions).toBe(1);
    expect(released).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// agent sessions
// ---------------------------------------------------------------------------

function fakeSessionTree() {
  return {
    resolveActiveSessionId: (key: string) =>
      Promise.resolve(key === 'known' ? 'sid-1' : null),
    getActiveLeafMessageId: () => Promise.resolve(7),
    listBranchPoints: () => Promise.resolve([{ messageId: 3, branchCount: 2 }]),
    switchActiveLeaf: (_id: string, messageId: number) => Promise.resolve(messageId === 9),
    jumpToBranchIndex: (_id: string, index: number) =>
      Promise.resolve(index === 2
        ? { ok: true, message: '已跳转' }
        : { ok: false, message: '分支索引越界' }),
  };
}

function sessionCtx(overrides: Partial<ConsoleRestCtx> = {}): ConsoleRestCtx {
  return baseCtx({
    acquireAgentRuntime: () => lease({ sessionTree: fakeSessionTree() } satisfies ConsoleAgentRuntime),
    ...overrides,
  });
}

describe('console-rest-pages agent sessions', () => {
  it('holds the Agent generation lease until the async session operation settles', async () => {
    let resolveSession!: (value: string | null) => void;
    let markEntered!: () => void;
    const entered = new Promise<void>((resolve) => { markEntered = resolve; });
    let releases = 0;
    const tree = {
      ...fakeSessionTree(),
      resolveActiveSessionId: () => new Promise<string | null>((resolve) => {
        resolveSession = resolve;
        markEntered();
      }),
    };
    const base = await startHost(baseCtx({
      acquireAgentRuntime: () => ({
        value: { sessionTree: tree },
        release: () => { releases += 1; },
      }),
    }));

    const pending = fetch(`${base}/api/agent/sessions/known/tree`);
    await entered;
    expect(releases).toBe(0);
    resolveSession('sid-1');
    expect((await pending).status).toBe(200);
    expect(releases).toBe(1);
  });

  it('reads one full user message without reading the tree or switching a branch', async () => {
    const calls: Array<[string, number]> = [];
    const text = '    indented first line\n\n' + '完整消息\n'.repeat(40) + '\n\n';
    const tree = {
      ...fakeSessionTree(),
      readBranchMessage: async (sessionId: string, messageId: number) => {
        calls.push([sessionId, messageId]);
        return messageId === 3 ? text : messageId === 4 ? '' : null;
      },
      listBranchPoints: () => { throw new Error('detail must not load all previews'); },
      switchActiveLeaf: () => { throw new Error('read must not switch branches'); },
    };
    const base = await startHost(baseCtx({ acquireAgentRuntime: () => lease({ sessionTree: tree }) }));
    const detail = await fetch(`${base}/api/agent/sessions/known/message?sessionId=sid-1&messageId=3`);
    expect(detail.status).toBe(200);
    expect(detail.headers.get('cache-control')).toBe('no-store');
    expect(await json(detail)).toEqual({ success: true, data: { messageId: 3, text } });
    const empty = await fetch(`${base}/api/agent/sessions/known/message?sessionId=sid-1&messageId=4`);
    expect(await json(empty)).toEqual({ success: true, data: { messageId: 4, text: '' } });
    expect(calls).toEqual([['sid-1', 3], ['sid-1', 4]]);
  });

  it('rejects missing/unsafe identifiers and stale session incarnations before reading message content', async () => {
    let reads = 0;
    const tree = { ...fakeSessionTree(), readBranchMessage: async () => { reads += 1; return null; } };
    const base = await startHost(baseCtx({ acquireAgentRuntime: () => lease({ sessionTree: tree }) }));
    for (const query of ['messageId=3', 'sessionId=sid-1', 'sessionId=sid-1&messageId=0', 'sessionId=sid-1&messageId=-1', 'sessionId=sid-1&messageId=1.5', 'sessionId=sid-1&messageId=9007199254740992', 'sessionId=sid-1&messageId=NaN']) {
      const response = await fetch(`${base}/api/agent/sessions/known/message?${query}`);
      expect(response.status).toBe(400);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
    expect((await fetch(`${base}/api/agent/sessions/known/message?sessionId=old-session&messageId=3`)).status).toBe(409);
    expect(reads).toBe(0);
    expect((await fetch(`${base}/api/agent/sessions/ghost/message?sessionId=sid-1&messageId=3`)).status).toBe(404);
    expect((await fetch(`${base}/api/agent/sessions/known/message?sessionId=sid-1&messageId=99`)).status).toBe(404);
    expect(reads).toBe(1);
  });

  it('reports unsupported old readers and releases leases on unsupported, absent and failed reads', async () => {
    let releases = 0;
    const tree = fakeSessionTree();
    const old = await startHost(baseCtx({ acquireAgentRuntime: () => ({value: {sessionTree: tree}, release: () => { releases += 1; }}) }));
    const unsupported = await fetch(`${old}/api/agent/sessions/known/message?sessionId=sid-1&messageId=3`);
    expect(unsupported.status).toBe(501);
    expect(unsupported.headers.get('cache-control')).toBe('no-store');
    expect(await json(unsupported)).toMatchObject({success: false, error: expect.stringContaining('不支持')});
    expect(releases).toBe(1);
    const base = await startHost(baseCtx({ acquireAgentRuntime: () => ({
      value: {sessionTree: {...tree, readBranchMessage: async (_sessionId: string, messageId: number) => {
        if (messageId === 5) throw new Error('fixture read failed');
        return null;
      }}}, release: () => { releases += 1; },
    }) }));
    expect((await fetch(`${base}/api/agent/sessions/known/message?sessionId=sid-1&messageId=3`)).status).toBe(404);
    expect((await fetch(`${base}/api/agent/sessions/known/message?sessionId=sid-1&messageId=5`)).status).toBe(500);
    expect(releases).toBe(3);
    const bare = await startHost(baseCtx());
    expect((await fetch(`${bare}/api/agent/sessions/known/message?sessionId=sid-1&messageId=3`)).status).toBe(503);
  });

  it('retains the generation lease while an on-demand message read is pending', async () => {
    let resolveRead!: (value: string) => void;
    let entered!: () => void;
    const reading = new Promise<void>(resolve => { entered = resolve; });
    let releases = 0;
    const base = await startHost(baseCtx({ acquireAgentRuntime: () => ({
      value: {sessionTree: {...fakeSessionTree(), readBranchMessage: () => new Promise<string>(resolve => { resolveRead = resolve; entered(); })}},
      release: () => { releases += 1; },
    }) }));
    const pending = fetch(`${base}/api/agent/sessions/known/message?sessionId=sid-1&messageId=3`);
    await reading;
    expect(releases).toBe(0);
    resolveRead('untruncated text');
    expect(await json(await pending)).toMatchObject({data: {text: 'untruncated text'}});
    expect(releases).toBe(1);
  });

  it('uses the existing HTTP authentication boundary for full message reads', async () => {
    let reads = 0;
    const host = createHttpHost({host: '127.0.0.1', port: 0, token: 'synthetic-bootstrap'});
    hosts.push(host);
    const operator = userPrincipal('operator');
    const statusOnly = { ...operator, userId: 'status', grants: [{ scope: { kind: 'global' as const }, permissions: ['status.view'] }] };
    let initialized = false;
    host.tokenRegistry.useAccessProvider({
      initialized: () => initialized,
      authenticate: async token => (token === 'synthetic-agent' ? operator : token === 'synthetic-status' ? statusOnly : null),
    });
    registerConsoleRestPages(host, baseCtx({acquireAgentRuntime: () => lease({sessionTree: {...fakeSessionTree(), readBranchMessage: async () => { reads += 1; return 'message'; }}})}));
    const {port} = await host.listen();
    const url = `http://127.0.0.1:${port}/api/agent/sessions/known/message?sessionId=sid-1&messageId=3`;
    expect((await fetch(url)).status).toBe(401);
    expect((await fetch(url, {headers: {Authorization: 'Bearer synthetic-wrong'}})).status).toBe(401);
    // The bootstrap token only reaches setup.
    expect((await fetch(url, {headers: {Authorization: 'Bearer synthetic-bootstrap'}})).status).toBe(403);
    initialized = true;
    expect((await fetch(url, {headers: {Authorization: 'Bearer synthetic-bootstrap'}})).status).toBe(401);
    expect((await fetch(url, {headers: {Authorization: 'Bearer synthetic-status'}})).status).toBe(403);
    expect(reads).toBe(0);
    expect((await fetch(url, {headers: {Authorization: 'Bearer synthetic-agent'}})).status).toBe(200);
    expect(reads).toBe(1);
  });

  it('GET /api/agent/sessions/:key/tree 返回 legacy 形状', async () => {
    const base = await startHost(sessionCtx());
    const response = await fetch(`${base}/api/agent/sessions/known/tree`);
    expect(response.headers.get('cache-control')).not.toBe('no-store');
    const body = await json(response);
    expect(body).toMatchObject({
      success: true,
      data: {
        state: 'active',
        sessionKey: 'known',
        sessionId: 'sid-1',
        activeLeafMessageId: 7,
        points: [{ messageId: 3, branchCount: 2 }],
      },
    });
  });

  it('GET tree：尚未产生 Agent 对话的渠道会话返回可渲染空态', async () => {
    const base = await startHost(sessionCtx());
    const sessionKey = 'icqq:endpoint:group:scene';
    const missing = await fetch(
      `${base}/api/agent/sessions/${encodeURIComponent(sessionKey)}/tree`,
    );
    expect(missing.status).toBe(200);
    expect(await json(missing)).toMatchObject({
      success: true,
      data: {
        state: 'not_started',
        sessionKey,
        sessionId: null,
        activeLeafMessageId: null,
        points: [],
      },
    });
  });

  it('GET tree：不存在的非渠道会话 key 仍返回 404', async () => {
    const base = await startHost(sessionCtx());
    const missing = await fetch(`${base}/api/agent/sessions/definitely-not-a-session/tree`);
    expect(missing.status).toBe(404);
    expect(await json(missing)).toMatchObject({ success: false });
  });

  it('GET tree：格式正确但不存在的渠道会话 key 返回 404', async () => {
    const base = await startHost(sessionCtx({
      isKnownConversationSession: async key => key === 'icqq:main:group:known-room',
    }));
    const sessionKey = 'icqq:main:group:typo-room';
    const missing = await fetch(
      `${base}/api/agent/sessions/${encodeURIComponent(sessionKey)}/tree`,
    );
    expect(missing.status).toBe(404);
    expect(await json(missing)).toMatchObject({ success: false });
  });

  it('GET tree：runtime 未装配 503', async () => {
    const bare = await startHost(baseCtx());
    const unavailable = await fetch(`${bare}/api/agent/sessions/known/tree`);
    expect(unavailable.status).toBe(503);
    expect(await json(unavailable)).toMatchObject({ success: false });
  });

  it('POST leaf：messageId 切换成功/失败', async () => {
    const base = await startHost(sessionCtx());
    const ok = await fetch(`${base}/api/agent/sessions/known/leaf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messageId: 9 }),
    });
    expect(await json(ok)).toMatchObject({
      success: true,
      message: '已切换 active leaf 至消息 #9',
      data: { sessionKey: 'known', sessionId: 'sid-1', activeLeafMessageId: 7 },
    });

    const fail = await fetch(`${base}/api/agent/sessions/known/leaf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messageId: 1 }),
    });
    expect(fail.status).toBe(400);
    expect(await json(fail)).toMatchObject({ success: false, message: '切换失败' });
  });

  it('POST leaf：尚未产生 Agent 对话时仍拒绝切换', async () => {
    const base = await startHost(sessionCtx());
    const response = await fetch(`${base}/api/agent/sessions/ghost/leaf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messageId: 9 }),
    });
    expect(response.status).toBe(404);
    expect(await json(response)).toMatchObject({
      success: false,
      error: '未找到活跃会话：ghost',
    });
  });

  it('POST leaf：index 跳转与参数校验', async () => {
    const base = await startHost(sessionCtx());
    const ok = await fetch(`${base}/api/agent/sessions/known/leaf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ index: 2 }),
    });
    expect(await json(ok)).toMatchObject({ success: true, message: '已跳转' });

    const outOfRange = await fetch(`${base}/api/agent/sessions/known/leaf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ index: 5 }),
    });
    expect(outOfRange.status).toBe(400);

    const empty = await fetch(`${base}/api/agent/sessions/known/leaf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(empty.status).toBe(400);
    expect(await json(empty)).toMatchObject({
      success: false,
      error: '需要 messageId 或 index 之一',
    });

    const negative = await fetch(`${base}/api/agent/sessions/known/leaf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messageId: -1 }),
    });
    expect(negative.status).toBe(400);
    expect(await json(negative)).toMatchObject({
      success: false,
      error: 'messageId 须为正整数',
    });
  });

  it('demo ctx POST leaf → 403', async () => {
    const base = await startHost(sessionCtx({ fullScope: false }));
    const response = await fetch(`${base}/api/agent/sessions/known/leaf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messageId: 9 }),
    });
    expect(response.status).toBe(403);
  });
});
