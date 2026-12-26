import { createRequire } from 'node:module';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';

interface CardProps {
  readonly menuItems: readonly { readonly key: string; readonly onSelect: () => void }[];
  readonly secondaryAction?: { readonly onClick: () => void };
}
const seen = vi.hoisted(() => ({ cards: [] as unknown[], updates: [] as unknown[] }));
// Server rendering has no events: keep each card's props and record the state its actions set.
vi.mock('@zhin.js/client', async importOriginal => ({
  ...await importOriginal<object>(),
  AdapterAccountCard: (props: unknown) => { seen.cards.push(props); return null; },
}));
vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof React>();
  const useState = (initial: unknown) => [actual.useState(initial)[0], (value: unknown) => { seen.updates.push(value); }];
  return { ...actual, useState };
});
const { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } = await import('@zhin.js/ui');
const { default: QqPage } = await import('../pages/index/index.js');
(globalThis as { React?: typeof React }).React = React;
const pkgRequire = createRequire(new URL('../package.json', import.meta.url));
const { renderToString } = createRequire(pkgRequire.resolve('@zhin.js/ui/package.json'))('react-dom/server') as {
  renderToString: (element: React.ReactElement) => string;
};

afterEach(() => { vi.unstubAllGlobals(); seen.cards.length = 0; seen.updates.length = 0; });

function failedAccountCard(): CardProps {
  const page = React.createElement(QqPage as React.ComponentType<Record<string, unknown>>, {
    initialStatus: {
      adapterKey: 'qq', displayName: 'QQ', canAdd: true, canRemove: true,
      configured: [{ id: 'bot', instanceId: 'inst-1', values: { appid: '10001' } }],
      runtime: {
        adapterId: 'qq', generation: 1, revision: 1, needsMigration: false, canManage: true, canMigrate: false, canUpdate: true, canReplace: true,
        endpoints: [{ endpointId: 'bot', instanceId: 'inst-1', canonicalId: 'qq~inst-1', desiredEnabled: true, started: false, admitted: true }],
      },
    },
    initialEndpoints: { endpoints: [{ id: 'qq~inst-1', endpoint: { id: 'bot', adapter: 'qq' }, name: 'bot', adapter: 'qq', connected: false, status: 'error', lastError: { message: 'synthetic' } }] },
  });
  renderToString(React.createElement(ConsoleUiI18nProvider, { locale: 'zh-CN' } as never,
    React.createElement(PageChromeProvider, { store: createPageChromeStore() } as never, page)));
  expect(seen.cards).toHaveLength(1);
  seen.updates.length = 0;
  return seen.cards[0] as CardProps;
}

it('tests the account from the card menu', async () => {
  const fetch = vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify({ success: true, data: { reachable: true, connected: true } })));
  vi.stubGlobal('fetch', fetch);
  failedAccountCard().menuItems.find(item => item.key === 'probe')!.onSelect();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(JSON.parse((fetch.mock.calls[0]![1] as RequestInit).body as string)).toMatchObject({ type: 'endpoint.test', adapter: 'qq', endpointKey: 'qq~inst-1' });
});

it('opens the edit drawer in edit mode from the card menu and the card button', () => {
  const card = failedAccountCard();
  for (const open of [card.menuItems.find(item => item.key === 'edit')!.onSelect, card.secondaryAction!.onClick]) {
    seen.updates.length = 0;
    open();
    expect(seen.updates).toContainEqual({ mode: 'edit', account: expect.objectContaining({ instanceId: 'inst-1' }) });
  }
});
