import { describe, expect, it, vi, afterEach } from 'vitest';
import { parseCommandDefinition, UserFacingError } from 'zhin.js/command';
import { formatList } from '../src/api.js';
import { DEFAULT_API_BASE, SixtySClient, sixtySClientToken } from '../src/client.js';
import plugin from '../plugin.ts';
import weatherTool from '../skills/60s-life/tools/weather/index.ts';
import newsTool from '../skills/60s-news/tools/60s_news/index.ts';
import moyuTool from '../skills/60s-life/tools/moyu/index.ts';
import fuelPriceTool from '../skills/60s-market/tools/fuel_price/index.ts';
import goldPriceTool from '../skills/60s-market/tools/gold_price/index.ts';
import exchangeRateTool from '../skills/60s-market/tools/exchange_rate/index.ts';
import weatherCommand from '../commands/weather/[city]/index.ts';
import newsCommand from '../commands/60s/index.ts';

describe('@zhin.js/plugin-60s', () => {
  it('defines Plugin Runtime entry as sixty-s', () => {
    expect(plugin.name).toBe('sixty-s');
  });

  it('exposes agent tools via defineAgentTool authoring surface', () => {
    // Skill-private tool definitions live with their owning Skill.
    expect(typeof weatherTool.execute).toBe('function');
    expect(typeof newsTool.execute).toBe('function');
    expect(weatherTool.description).toContain('天气');
    expect(weatherTool.keywords).toContain('weather');
  });

  it('marks tools that splice upstream free text as external content (ADR 0067 D1.2)', () => {
    for (const tool of [moyuTool, fuelPriceTool, goldPriceTool]) {
      expect(tool.readOnly).toBe(true);
      expect(tool.tags).toContain('external_content');
    }
    // Weather and exchange rates return short structured values and stay trusted output.
    for (const tool of [weatherTool, exchangeRateTool]) {
      expect(tool.readOnly).toBe(true);
      expect(tool.tags).not.toContain('external_content');
    }
  });

  it('exposes chat commands', () => {
    expect(parseCommandDefinition(weatherCommand)).toBe(weatherCommand);
    expect(parseCommandDefinition(newsCommand)).toBe(newsCommand);
  });

  it('routes command and Agent Tool execution through the invoking owner client', async () => {
    const client = {
      fetch: vi.fn().mockResolvedValue({
        weather: {temperature: 20, condition: '晴', humidity: 30},
        air_quality: {},
        location: {city: '北京'},
      }),
    } as unknown as SixtySClient;
    const use = vi.fn((token: {id: string}) => {
      expect(token).toBe(sixtySClientToken);
      return client;
    });

    await weatherCommand.execute({params: {city: '北京'}, use} as never);
    await weatherTool.execute({city: '北京'}, {use} as never);

    expect(use).toHaveBeenCalledTimes(2);
    expect(client.fetch).toHaveBeenCalledTimes(2);
  });

  it('uses the same requested language for commands and tools without translating provider content', async () => {
    const client = { fetch: vi.fn().mockResolvedValue({ weather: { temperature: 20, condition: '晴', humidity: 30 },
      air_quality: {}, location: { city: '北京' } }) } as unknown as SixtySClient;
    const use = () => client;
    const command = await weatherCommand.execute({ params: { city: '北京' }, use, locale: 'en' } as never);
    const tool = await weatherTool.execute({ city: '北京' }, { use, locale: 'en' } as never);
    expect(command).toBe(tool); expect(command).toContain('Weather in 北京');
    expect(command).toContain('Conditions: 晴'); expect(command).toContain('Temperature: 20');
    expect(client.fetch).toHaveBeenCalledWith('/weather', { query: '北京' }, 'en');
  });

  it('formats hot lists', () => {
    const result = formatList([
      { title: '热搜1', hot: '100万' },
      { title: '热搜2', hot: '50万' },
    ]);
    expect(result).toContain('1. 热搜1');
    expect(result).toContain('🔥100万');
    expect(formatList([], 5)).toBe('');
  });
});

describe('fetchApi guards', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('passes a 30s timeout signal to fetch', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: (name: string) => (name === 'content-type' ? 'application/json' : null) },
      json: async () => ({ code: 200, data: { hello: 'world' } }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const data = await new SixtySClient(() => undefined).fetch<{ hello: string }>('/test');
    expect(data.hello).toBe('world');
    const options = fetchMock.mock.calls[0]?.[1] as { signal?: AbortSignal };
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.signal?.aborted).toBe(false);
  });

  it('rejects non-ok responses with status text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 502,
      statusText: 'Bad Gateway',
      headers: { get: () => 'text/html' },
    })));
    await expect(new SixtySClient(() => undefined).fetch('/test')).rejects.toThrow('502 Bad Gateway');
    // Commands show only a UserFacingError's text; anything else becomes a generic internal error.
    await expect(new SixtySClient(() => undefined).fetch('/test')).rejects.toBeInstanceOf(UserFacingError);
  });

  it('reports a timeout while the body is read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true, status: 200, statusText: 'OK', headers: { get: () => 'application/json' },
      json: async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); },
    })));
    const error = await new SixtySClient(() => undefined).fetch('/test').catch(caught => caught);
    expect(error).toBeInstanceOf(UserFacingError);
    expect(error.message).toContain('超时');
  });

  it('shows a malformed list as empty', () => {
    expect(formatList({ message: 'maintenance' } as never)).toBe('');
  });

  it('rejects HTML error pages instead of crashing on res.json()', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: (name: string) => (name === 'content-type' ? 'text/html; charset=utf-8' : null) },
      json: async () => {
        throw new SyntaxError("Unexpected token '<'");
      },
    })));
    await expect(new SixtySClient(() => undefined).fetch('/test')).rejects.toThrow('非 JSON');
  });

  it('wraps network failures into readable text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('getaddrinfo ENOTFOUND');
    }));
    await expect(new SixtySClient(() => undefined).fetch('/test'))
      .rejects.toThrow('请求失败: getaddrinfo ENOTFOUND');
  });

  it('wraps timeouts into readable text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      const err = new Error('The operation timed out.');
      err.name = 'TimeoutError';
      throw err;
    }));
    await expect(new SixtySClient(() => undefined).fetch('/test')).rejects.toThrow('请求超时（30s）');
  });
});

describe('60s owner-scoped client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetchOk() {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: (name: string) => (name === 'content-type' ? 'application/json' : null) },
      json: async () => ({ code: 200, data: {} }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('resolves apiBase at call time so config patches take effect', async () => {
    const fetchMock = stubFetchOk();

    let base = 'https://a.example.com';
    const client = new SixtySClient(() => base);
    await client.fetch('/x');
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://a.example.com/v2/x');

    base = 'https://b.example.com';
    await client.fetch('/x');
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe('https://b.example.com/v2/x');

    base = '';
    expect(client.apiBase).toBe(DEFAULT_API_BASE);
    await client.fetch('/x');
    expect(String(fetchMock.mock.calls[2]?.[0])).toBe(`${DEFAULT_API_BASE}/v2/x`);
  });

  it('plugin setup provides an isolated client owned by its resource scope', async () => {
    const fetchMock = stubFetchOk();
    let cfg = { apiBase: 'https://cfg.example.com' };
    const resources = new Map<string, unknown>();
    const context = {
      config: { get: () => cfg },
      resources: {
        provide: (token: {id: string}, value: unknown) => resources.set(token.id, value),
      },
    };

    await (plugin as unknown as { setup: (ctx: unknown) => Promise<void> }).setup(context);
    expect(process.env.ZHIN_60S_API).toBeUndefined();
    const client = resources.get(sixtySClientToken.id) as SixtySClient;
    expect(client).toBeInstanceOf(SixtySClient);

    await client.fetch('/y');
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://cfg.example.com/v2/y');

    // config patch：getter 每次调用重新求值
    cfg = { apiBase: 'https://cfg2.example.com' };
    await client.fetch('/y');
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe('https://cfg2.example.com/v2/y');
  });

  it('keeps concurrent plugin instances isolated', () => {
    const first = new SixtySClient(() => 'https://first.example.com');
    const second = new SixtySClient(() => 'https://second.example.com');
    expect(first.apiBase).toBe('https://first.example.com');
    expect(second.apiBase).toBe('https://second.example.com');
  });
});

describe('gold prices (#1250 60s-gold-currency-mixed)', () => {
  it('uses the currency symbol of the unit the API returns', async () => {
    const { default: goldPrice, currencySymbol } = await import('../src/handlers/gold-price.js');
    expect(currencySymbol('美元/盎司')).toBe('$');
    expect(currencySymbol('元/克')).toBe('¥');
    expect(currencySymbol('港元/两')).toBe('');
    const client = { fetch: vi.fn().mockResolvedValue({ metals: [
      { name: '伦敦金(现货黄金)', today_price: '3839.45', unit: '美元/盎司' },
      { name: '国内金价', today_price: '780', unit: '元/克' },
    ] }) } as unknown as SixtySClient;
    const text = await goldPrice(client, 'zh-CN');
    expect(text).toContain('伦敦金(现货黄金): $3839.45 美元/盎司');
    expect(text).toContain('国内金价: ¥780 元/克');
    expect(text).not.toContain('¥3839.45');
  });
});

describe('translation words', () => {
  it('translates the whole sentence, and takes only a language code at the end as the target', async () => {
    const { readTranslation } = await import('../src/handlers/translate.js');
    expect(readTranslation(['hello', 'world'])).toEqual({ text: 'hello world' });
    expect(readTranslation(['你好', 'ja'])).toEqual({ text: '你好', to: 'ja' });
    expect(readTranslation(['good', 'morning', 'zh-CHS'])).toEqual({ text: 'good morning', to: 'zh-CHS' });
    expect(readTranslation(['en'])).toEqual({ text: 'en' });
  });
});
