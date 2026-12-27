import { createRequire } from 'node:module';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AdapterAccountCardProps } from '@zhin.js/client';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';

const seen = vi.hoisted(() => ({
  cards: [] as unknown[], updates: [] as unknown[], stages: [] as { title?: unknown }[],
  summaries: [] as unknown[], flows: [] as unknown[],
}));
// Server rendering has no events or effects: seed the loaded data, keep the props and call their handlers.
vi.mock('@zhin.js/client', async importOriginal => ({
  ...await importOriginal<object>(),
  AdapterAccountCard: (props: unknown) => { seen.cards.push(props); return null; },
}));
vi.mock('@zhin.js/ui', async importOriginal => {
  const Pass = (props: { children?: unknown }) => props.children ?? null;
  return {
    ...await importOriginal<object>(),
    Dialog: Pass, DialogContent: Pass, DialogHeader: () => null,
    QrStageCard: (props: { title?: unknown }) => { seen.stages.push(props); return null; },
  };
});
vi.mock('../pages/index/rpc.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../pages/index/rpc.js')>();
  const status = actual.normalizeWeixinStatus({
    configured: [{ id: 'bot', instanceId: 'inst-1', values: {} }],
    runtime: { adapterId: 'weixin-ilink', generation: 1, revision: 1, canManage: true, canUpdate: true, canReplace: true, endpoints: [
      { instanceId: 'inst-1', canonicalId: 'bot', endpointId: 'bot', revision: 1, desiredEnabled: true, epoch: 1, started: true, admitted: true },
    ] },
  });
  return {
    ...actual,
    normalizeWeixinStatus: () => status,
    mergeWeixinAccounts: () => actual.mergeWeixinAccounts(status, {}, seen.summaries as never, seen.flows as never),
  };
});
vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof React>();
  return { ...actual, useState: (initial: unknown) => [actual.useState(initial)[0], (next: unknown) => { seen.updates.push(next); }] };
});
const { default: WeixinIlinkPage } = await import('../pages/index/index.js');
(globalThis as { React?: typeof React }).React = React;
const { renderToString } = createRequire(new URL('../../../../packages/console/ui/package.json', import.meta.url))('react-dom/server') as {
  renderToString: (element: React.ReactElement) => string;
};

afterEach(() => { vi.unstubAllGlobals(); for (const list of Object.values(seen)) list.length = 0; });

function renderCard(): AdapterAccountCardProps {
  renderToString(React.createElement(ConsoleUiI18nProvider, { locale: 'zh-CN' },
    React.createElement(PageChromeProvider, { store: createPageChromeStore() }, React.createElement(WeixinIlinkPage))));
  expect(seen.cards).toHaveLength(1);
  seen.updates.length = 0;
  return seen.cards[0] as AdapterAccountCardProps;
}

it('shows the login flow QR stage while the selected account waits for a scan', () => {
  seen.flows.push({ id: 'flow-1', revision: 1, adapter: 'weixin-ilink', endpointKey: 'bot', state: 'active', currentStep: 'scan', steps: [] });
  renderCard();
  // Once in the page, once in the scan dialog: both follow the account's own login flow.
  expect(seen.stages).toHaveLength(2);
  expect(seen.stages[0]!.title).toContain('bot');
  expect(seen.stages[1]!.title).toBe(seen.stages[0]!.title);
});

it('tests the account from the card menu and shows the stage tab with the result', async () => {
  const fetch = vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify({ success: true, data: { reachable: true, connected: true } })));
  vi.stubGlobal('fetch', fetch);
  renderCard().menuItems!.find(item => item.key === 'probe')!.onSelect!();
  expect(seen.updates).toEqual(expect.arrayContaining(['bot', 'stage', 'test:bot']));
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(JSON.parse((fetch.mock.calls[0]![1] as RequestInit).body as string)).toMatchObject({ type: 'endpoint.test', adapter: 'weixin-ilink', endpointKey: 'bot' });
});

it('opens the edit drawer in edit mode from the card menu and the card button', () => {
  seen.summaries.push({ adapter: 'weixin-ilink', name: 'bot', endpoint: { adapter: 'weixin-ilink', id: 'bot' }, connected: false, status: 'error', lastError: { message: 'synthetic' } });
  const card = renderCard();
  for (const open of [card.menuItems!.find(item => item.key === 'edit')!.onSelect!, card.secondaryAction!.onClick!]) {
    seen.updates.length = 0;
    open();
    expect(seen.updates).toContainEqual({ mode: 'edit', account: expect.objectContaining({ id: 'bot' }) });
  }
});
