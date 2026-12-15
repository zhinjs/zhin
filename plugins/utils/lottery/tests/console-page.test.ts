import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TypeScriptClientBuilder, extractPageMetadata } from '@zhin.js/pagemanager/client-build';
import { checkPluginPageUi } from '../../../../basic/cli/src/plugin-check/page-checks.js';
import {
  buildLotteryConsoleStatus,
  createInMemoryLotteryDb,
  createLotteryConsoleRpc,
  lotteryRuntimeToken,
  resolveLotteryConfig,
  type LotteryConsoleStatus,
  type LotteryRuntime,
} from '../src/index.js';
import type { GameId, NormalizedDraw } from '../src/types.js';
import LotteryWorkbench, { meta as pageMeta } from '../pages/index/index.js';

(globalThis as { React?: typeof React }).React = React;

function sampleDraws(gameId: GameId, count: number): NormalizedDraw[] {
  return Array.from({ length: count }, (_, idx) => {
    const issueNum = 2026000 + count - idx;
    const drawTime = `2026-04-${String((idx % 28) + 1).padStart(2, '0')}`;
    if (gameId === 'ssq') {
      return {
        gameId,
        issue: String(issueNum),
        drawTime,
        numbers: { red: [1 + idx, 5 + idx, 12, 18, 24, 30], blue: [7] },
        source: 'fucai',
      };
    }
    return {
      gameId,
      issue: String(issueNum),
      drawTime,
      numbers: { digits: [1, 4, 8] },
      source: 'fucai',
    };
  });
}

describe('lottery TSX Console workbench & RPC actions', () => {
  it('syncs draws and generates daily picks + backtest reports via Console RPC', async () => {
    const db = createInMemoryLotteryDb();
    const config = resolveLotteryConfig({
      enabledGames: ['ssq', 'fc3d'],
      backtestWindow: 3,
      backtestMinHistory: 5,
    });
    const runtime: LotteryRuntime = {
      locale: 'zh-CN',
      db,
      config,
      enabledGames: ['ssq', 'fc3d'],
      outbound: null,
    };

    const rpc = createLotteryConsoleRpc(runtime, {
      fetchDraws: async (gameId) => sampleDraws(gameId, 12),
    });
    const call = {
      signal: new AbortController().signal,
      runtime: {
        use: (token: unknown) => (token === lotteryRuntimeToken ? runtime : undefined),
      } as never,
    };

    const syncRes = await rpc.methods.get('sync')!.handler({}, call as never) as {
      totalInserted: number;
      status: LotteryConsoleStatus;
    };
    expect(syncRes.totalInserted).toBe(24);
    expect(syncRes.status.totalDrawsCount).toBe(24);
    expect(syncRes.status.drawsByGame.ssq?.length).toBe(12);

    const genRes = await rpc.methods.get('generate')!.handler(
      { forceRegenerate: true },
      call as never,
    ) as {
      ok: boolean;
      status: LotteryConsoleStatus;
    };
    expect(genRes.ok).toBe(true);
    expect(genRes.status.todayReport).not.toBeNull();
    expect(genRes.status.todayReport?.picks.length).toBe(2);

    const freshStatus = await buildLotteryConsoleStatus(runtime);
    expect(freshStatus.reports.length).toBe(1);
    expect(freshStatus.reports[0]?.picks[0]?.numbers.red?.length).toBe(6);
  });

  it('renders schedule state, lottery balls, and compiles cleanly with TypeScriptClientBuilder', async () => {
    expect(pageMeta).toMatchObject({
      title: '彩票分析',
      titleI18n: { en: 'Lottery Analysis' },
      icon: 'Ticket',
      requiredPermissions: ['lottery:read'],
    });

    const db = createInMemoryLotteryDb();
    const configOff = resolveLotteryConfig({ enabledGames: ['ssq'], scheduleEnabled: false });
    const statusOff = await buildLotteryConsoleStatus({
      locale: 'zh-CN',
      db,
      config: configOff,
      enabledGames: ['ssq'],
      outbound: null,
    });

    const htmlOff = renderToStaticMarkup(React.createElement(LotteryWorkbench, { initialData: statusOff }));
    expect(htmlOff).toContain('未启用');
    expect(htmlOff).toContain('data-muted="true"');

    const configOn = resolveLotteryConfig({ enabledGames: ['ssq'], scheduleEnabled: true });
    const rpc = createLotteryConsoleRpc(
      { locale: 'zh-CN', db, config: configOn, enabledGames: ['ssq'], outbound: null },
      { fetchDraws: async () => sampleDraws('ssq', 10) },
    );
    await rpc.methods.get('sync')!.handler({}, {} as never);
    const statusOn = await buildLotteryConsoleStatus({
      locale: 'zh-CN',
      db,
      config: configOn,
      enabledGames: ['ssq'],
      outbound: null,
    });
    const htmlOn = renderToStaticMarkup(React.createElement(LotteryWorkbench, { initialData: statusOn }));
    expect(htmlOn).toContain('已启用');
    expect(htmlOn).toContain('rounded-full');
    expect(htmlOn).not.toContain('data-slot="workbench-hero"');
    expect(htmlOn).toContain('data-slot="stat-grid"');
    expect(htmlOn).toContain('data-slot="stat-card"');
    expect(htmlOn).toContain('data-slot="master-detail-workbench"');
    expect(htmlOn).toContain('data-slot="bot-rail-item"');
    expect(htmlOn).toContain('模拟选号生成器');
    expect(htmlOn).toContain('免责声明');
    expect(htmlOn).toContain('data-slot="table"');

    const pagePath = path.join(import.meta.dirname, '../pages/index/index.tsx');
    const source = fs.readFileSync(pagePath, 'utf8');
    expect(source).not.toMatch(/<(button|input|select|textarea|table|dialog|h1)\b/u);
    expect(extractPageMetadata(source, pagePath)).toMatchObject({ title: '彩票分析', icon: 'Ticket' });

    const uiReport = checkPluginPageUi(path.join(import.meta.dirname, '..'));
    expect(uiReport.findings).toEqual([]);
    expect(uiReport.directiveProblems).toEqual([]);

    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhin-lottery-client-build-'));
    try {
      const builder = new TypeScriptClientBuilder({
        outDir,
        projectRoot: path.join(import.meta.dirname, '..'),
      });
      const built = await builder.load<{ hash: string; metadata: Record<string, unknown> }>(pagePath, {
        owner: 'lottery',
        localName: 'index',
        feature: 'zhin.page',
        generation: 1,
      });
      expect(built.hash).toMatch(/^[0-9a-f]+$/u);
      expect(built.metadata).toMatchObject({ title: '彩票分析', icon: 'Ticket' });
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  it('renders LotteryWorkbench safely with empty {} or null payload', () => {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(LotteryWorkbench, { initialData: {} }),
    );
    expect(emptyHtml).not.toContain('data-slot="workbench-hero"');
    expect(emptyHtml).toContain('data-slot="stat-grid"');
    expect(emptyHtml).toContain('data-slot="master-detail-workbench"');

    const nullHtml = renderToStaticMarkup(
      React.createElement(LotteryWorkbench, { initialData: null }),
    );
    expect(nullHtml.length).toBeGreaterThan(0);
  });
});
