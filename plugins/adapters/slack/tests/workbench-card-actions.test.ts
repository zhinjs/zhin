import React from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { AdapterAccountCardProps } from '@zhin.js/client';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';

const seen = vi.hoisted(() => ({ cards: [] as unknown[] }));
// Server rendering has no events: keep the card props and call their handlers.
vi.mock('@zhin.js/client', async importOriginal => ({
  ...await importOriginal<object>(),
  AdapterAccountCard: (props: unknown) => { seen.cards.push(props); return null; },
}));
const { default: SlackWorkbenchPage } = await import('../pages/index/index.js');

afterEach(() => { vi.unstubAllGlobals(); seen.cards.length = 0; });

function onlineAccountCard(): AdapterAccountCardProps {
  const page = React.createElement(SlackWorkbenchPage, {
    initialStatus: {
      adapterKey: 'slack', configured: [{ id: 'ws main', instanceId: 'inst-1', values: { socketMode: 'true' } }],
      runtime: { adapterId: 'slack', generation: 1, revision: 1, canManage: true, endpoints: [
        { endpointId: 'ws main', instanceId: 'inst-1', canonicalId: 'slack~inst-1', desiredEnabled: true, started: true, admitted: true },
      ] },
    },
    initialEndpoints: { endpoints: [
      { id: 'slack~inst-1', endpoint: { id: 'ws main', adapter: 'slack' }, name: 'ws main', adapter: 'slack', connected: true, status: 'online' },
    ] },
  });
  renderToString(React.createElement(ConsoleUiI18nProvider, { locale: 'zh-CN' },
    React.createElement(PageChromeProvider, { store: createPageChromeStore() }, page)));
  expect(seen.cards).toHaveLength(1);
  return seen.cards[0] as AdapterAccountCardProps;
}

it('tests the account from the card menu', async () => {
  const fetch = vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify({ success: true, data: { reachable: true, connected: true } })));
  vi.stubGlobal('fetch', fetch);
  onlineAccountCard().menuItems!.find(item => item.key === 'probe')!.onSelect!();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(JSON.parse((fetch.mock.calls[0]![1] as RequestInit).body as string)).toMatchObject({ type: 'endpoint.test', adapter: 'slack' });
});

it('opens the account chat from the card button', () => {
  const card = onlineAccountCard();
  const pushState = vi.fn();
  vi.stubGlobal('window', { history: { pushState }, dispatchEvent: vi.fn() });
  vi.stubGlobal('PopStateEvent', Event);
  card.primaryAction!.onClick!();
  expect(pushState).toHaveBeenCalledWith(null, '', '/scope/slack/ws%20main');
});
