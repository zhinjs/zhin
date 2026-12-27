import { describe, expect, it, vi } from 'vitest';
import type { SixtySClient } from '../src/client.js';
import newsCommand from '../commands/60s/index.ts';
import moyuCommand from '../commands/moyu/index.ts';
import goldCommand from '../commands/gold/index.ts';
import fuelCommand from '../commands/fuel/[[province]]/index.ts';
import newsTool from '../skills/60s-news/tools/60s_news/index.ts';
import moyuTool from '../skills/60s-life/tools/moyu/index.ts';
import goldTool from '../skills/60s-market/tools/gold_price/index.ts';
import fuelTool from '../skills/60s-market/tools/fuel_price/index.ts';

function mockClient(payload: unknown): SixtySClient {
  return { fetch: vi.fn().mockResolvedValue(payload) } as unknown as SixtySClient;
}

describe('@zhin.js/plugin-60s daily briefing poster cards', () => {
  it('60s command returns html card with plain-text fallback while AI tool returns plain text', async () => {
    const client = mockClient({
      date: '2026-12-26',
      news: ['要闻一：测试新闻', '要闻二：另一条新闻'],
      tip: '每天进步一点点',
    });
    const use = () => client;

    const cmdResult = await newsCommand.execute({ use, locale: 'zh-CN' } as never) as {
      type: string;
      data: { html: string; text: string; width: number; fileName: string };
    };
    const toolResult = await newsTool.execute({}, { use, locale: 'zh-CN' } as never);

    expect(typeof toolResult).toBe('string');
    expect(cmdResult.type).toBe('html');
    expect(cmdResult.data.width).toBe(480);
    expect(cmdResult.data.fileName).toBe('60s-news.png');
    expect(cmdResult.data.text).toBe(toolResult);
    expect(cmdResult.data.html).toContain('要闻一：测试新闻');
    expect(cmdResult.data.html).toContain('每天进步一点点');
  });

  it('moyu command returns html card with countdown chips while AI tool returns plain text', async () => {
    const client = mockClient({
      date: {
        gregorian: '2026-12-26',
        weekday: '星期六',
        lunar: { monthCN: '冬月', dayCN: '十七', yearGanZhi: '丙午' },
      },
      today: { isWorkday: false, solarTerm: '冬至' },
      festivals: ['周末'],
      countdown: [{ name: '元旦', days: 6 }, { name: '春节', days: 42 }],
    });
    const use = () => client;

    const cmdResult = await moyuCommand.execute({ use, locale: 'zh-CN' } as never) as {
      type: string;
      data: { html: string; text: string; width: number; fileName: string };
    };
    const toolResult = await moyuTool.execute({}, { use, locale: 'zh-CN' } as never);

    expect(typeof toolResult).toBe('string');
    expect(cmdResult.type).toBe('html');
    expect(cmdResult.data.width).toBe(480);
    expect(cmdResult.data.fileName).toBe('moyu.png');
    expect(cmdResult.data.text).toBe(toolResult);
    expect(cmdResult.data.html).toContain('2026-12-26');
    expect(cmdResult.data.html).toContain('元旦');
    expect(cmdResult.data.html).toContain('6 天');
  });

  it('gold command returns html card with currency-matched prices while AI tool returns plain text', async () => {
    const client = mockClient({
      date: '2026-12-26',
      metals: [
        { name: '伦敦金', today_price: '3839.45', unit: '美元/盎司' },
        { name: '国内金价', today_price: '780', unit: '元/克' },
      ],
    });
    const use = () => client;

    const cmdResult = await goldCommand.execute({ use, locale: 'zh-CN' } as never) as {
      type: string;
      data: { html: string; text: string; width: number; fileName: string };
    };
    const toolResult = await goldTool.execute({}, { use, locale: 'zh-CN' } as never);

    expect(typeof toolResult).toBe('string');
    expect(cmdResult.type).toBe('html');
    expect(cmdResult.data.width).toBe(480);
    expect(cmdResult.data.fileName).toBe('gold-price.png');
    expect(cmdResult.data.text).toBe(toolResult);
    expect(cmdResult.data.html).toContain('$3839.45');
    expect(cmdResult.data.html).toContain('¥780');
  });

  it('fuel command returns html card with grades and trend while AI tool returns plain text', async () => {
    const client = mockClient({
      region: '北京',
      items: [
        { name: '92号汽油', price_desc: '7.85 元/升' },
        { name: '95号汽油', price_desc: '8.35 元/升' },
      ],
      trend: { description: '预计下调 0.05 元/升' },
    });
    const use = () => client;

    const cmdResult = await fuelCommand.execute({ params: { province: '北京' }, use, locale: 'zh-CN' } as never) as {
      type: string;
      data: { html: string; text: string; width: number; fileName: string };
    };
    const toolResult = await fuelTool.execute({ province: '北京' }, { use, locale: 'zh-CN' } as never);

    expect(typeof toolResult).toBe('string');
    expect(cmdResult.type).toBe('html');
    expect(cmdResult.data.width).toBe(480);
    expect(cmdResult.data.fileName).toBe('fuel-price.png');
    expect(cmdResult.data.text).toBe(toolResult);
    expect(cmdResult.data.html).toContain('北京');
    expect(cmdResult.data.html).toContain('92号汽油');
    expect(cmdResult.data.html).toContain('预计下调 0.05 元/升');
  });
});
