import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fetchFucaiDraws, fetchTicaiDraws } from '../../src/sync/fetch-official.js';

const fixturesDir = path.resolve(import.meta.dirname, '../fixtures');

function mockFetch(fixtureName: string): typeof fetch {
  const body = fs.readFileSync(path.join(fixturesDir, fixtureName), 'utf8');
  return async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    expect(url).toContain('?');
    if (url.includes('findDrawNotice')) {
      expect(url).toContain('systemType=PC');
      expect(url).toContain('pageNo=');
    }
    if (url.includes('getHistoryPageListV1')) {
      expect(url).toContain('gameNo=');
    }
    return {
      ok: true,
      json: async () => JSON.parse(body),
    } as Response;
  };
}

describe('fucai parsers', () => {
  it('parses kl8 draws via GET', async () => {
    const draws = await fetchFucaiDraws('kl8', 2, mockFetch('fucai-kl8.json'));
    expect(draws).toHaveLength(2);
    expect(draws[0]!.gameId).toBe('kl8');
    expect(draws[0]!.numbers.main).toHaveLength(20);
    expect(draws[0]!.issue).toBe('2024150');
  });

  it('parses ssq draws', async () => {
    const draws = await fetchFucaiDraws('ssq', 2, mockFetch('fucai-ssq.json'));
    expect(draws[0]!.numbers.red).toHaveLength(6);
    expect(draws[0]!.numbers.blue).toHaveLength(1);
  });

  it('parses fc3d draws', async () => {
    const draws = await fetchFucaiDraws('3d', 2, mockFetch('fucai-fc3d.json'));
    expect(draws[0]!.gameId).toBe('fc3d');
    expect(draws[0]!.numbers.digits).toEqual([3, 8, 1]);
  });
});

describe('ticai parsers', () => {
  it('parses dlt draws', async () => {
    const draws = await fetchTicaiDraws('85', 2, mockFetch('ticai-dlt.json'));
    expect(draws[0]!.gameId).toBe('dlt');
    expect(draws[0]!.numbers.front).toHaveLength(5);
    expect(draws[0]!.numbers.back).toHaveLength(2);
  });

  it('parses pl3 draws', async () => {
    const draws = await fetchTicaiDraws('35', 2, mockFetch('ticai-pl3.json'));
    expect(draws[0]!.numbers.digits).toEqual([5, 2, 9]);
  });

  it('parses pl5 draws', async () => {
    const draws = await fetchTicaiDraws('350133', 2, mockFetch('ticai-pl5.json'));
    expect(draws[0]!.numbers.digits).toHaveLength(5);
  });
});

describe('official API pagination', () => {
  it('keeps constant pageSize=30 across pages in fetchFucaiDraws', async () => {
    const allRows = Array.from({ length: 50 }, (_, i) => ({
      code: String(2025050 - i),
      date: '2025-05-01(四)',
      red: '01,02,03,04,05,06',
      blue: '07',
    }));
    const seenPageSizes: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const pageNo = Number(url.searchParams.get('pageNo'));
      const pageSize = Number(url.searchParams.get('pageSize'));
      seenPageSizes.push(url.searchParams.get('pageSize') ?? '');
      const start = (pageNo - 1) * pageSize;
      return {
        ok: true,
        json: async () => ({ state: 0, result: allRows.slice(start, start + pageSize) }),
      } as Response;
    };

    const draws = await fetchFucaiDraws('ssq', 40, fetchImpl);
    expect(seenPageSizes).toEqual(['30', '30']);
    expect(draws).toHaveLength(40);
    expect(new Set(draws.map((d) => d.issue)).size).toBe(40);
    expect(draws[0]!.issue).toBe('2025050');
    expect(draws[39]!.issue).toBe('2025011');
  });

  it('keeps constant pageSize=30 across pages in fetchTicaiDraws', async () => {
    const allRows = Array.from({ length: 50 }, (_, i) => ({
      lotteryDrawNum: String(25050 - i),
      lotteryDrawTime: '2025-05-01 21:25:00',
      lotteryDrawResult: '01 02 03 04 05 06 07',
    }));
    const seenPageSizes: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const pageNo = Number(url.searchParams.get('pageNo'));
      const pageSize = Number(url.searchParams.get('pageSize'));
      seenPageSizes.push(url.searchParams.get('pageSize') ?? '');
      const start = (pageNo - 1) * pageSize;
      return {
        ok: true,
        json: async () => ({ success: true, value: { list: allRows.slice(start, start + pageSize) } }),
      } as Response;
    };

    const draws = await fetchTicaiDraws('85', 40, fetchImpl);
    expect(seenPageSizes).toEqual(['30', '30']);
    expect(draws).toHaveLength(40);
    expect(new Set(draws.map((d) => d.issue)).size).toBe(40);
    expect(draws[0]!.issue).toBe('25050');
    expect(draws[39]!.issue).toBe('25011');
  });
});
