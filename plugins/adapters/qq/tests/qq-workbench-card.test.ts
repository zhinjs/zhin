import { createRequire } from 'node:module';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';

interface CardProps {
  readonly menuItems: readonly { readonly key: string; readonly onSelect: () => void }[];
  readonly secondaryAction?: { readonly onClick: () => void };
}
interface FormProps {
  readonly values: Record<string, unknown>;
  readonly onChange: (values: Record<string, unknown>) => void;
  readonly onSubmit: (operation: 'update') => Promise<void>;
}
const seen = vi.hoisted(() => ({
  cards: [] as unknown[], forms: [] as unknown[], updates: [] as unknown[], state: new Map<number, unknown>(), hook: 0,
}));
// Server rendering has no events: keep the props, and replay the state that actions set (by hook order) in the next render.
vi.mock('@zhin.js/client', async importOriginal => ({
  ...await importOriginal<object>(),
  AdapterAccountCard: (props: unknown) => { seen.cards.push(props); return null; },
}));
vi.mock('../pages/index/QqAccountForm.js', async importOriginal => ({
  ...await importOriginal<object>(),
  QqAccountForm: (props: unknown) => { seen.forms.push(props); return null; },
}));
vi.mock('@zhin.js/ui', async importOriginal => ({
  ...await importOriginal<object>(),
  WorkbenchDrawer: (props: { children?: unknown }) => props.children ?? null,
}));
vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof React>();
  const useState = (initial: unknown) => {
    const index = seen.hook++;
    const value = actual.useState(initial)[0];
    return [seen.state.has(index) ? seen.state.get(index) : value, (next: unknown) => { seen.updates.push(next); seen.state.set(index, next); }];
  };
  return { ...actual, useState };
});
const { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } = await import('@zhin.js/ui');
const { default: QqPage } = await import('../pages/index/index.js');
(globalThis as { React?: typeof React }).React = React;
const pkgRequire = createRequire(new URL('../package.json', import.meta.url));
const { renderToString } = createRequire(pkgRequire.resolve('@zhin.js/ui/package.json'))('react-dom/server') as {
  renderToString: (element: React.ReactElement) => string;
};

afterEach(() => { vi.unstubAllGlobals(); seen.cards.length = 0; seen.forms.length = 0; seen.updates.length = 0; seen.state.clear(); });

function failedAccountCard(): CardProps {
  seen.hook = 0; seen.cards.length = 0;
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

it('submits only the field the operator changed in the drawer', async () => {
  const fetch = vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify({ success: true, data: {} })));
  vi.stubGlobal('fetch', fetch);
  failedAccountCard().menuItems.find(item => item.key === 'edit')!.onSelect();
  failedAccountCard();
  const opened = seen.forms.at(-1) as FormProps;
  opened.onChange({ ...opened.values, sandbox: true });
  failedAccountCard();
  await (seen.forms.at(-1) as FormProps).onSubmit('update');
  const { type, data } = JSON.parse((fetch.mock.calls[0]![1] as RequestInit).body as string) as { type: string; data: Record<string, unknown> };
  expect(type).toMatch(/\.qq-endpoint-save$/u);
  expect(data).toMatchObject({ operation: 'update', instanceId: 'inst-1', values: { sandbox: true } });
  expect(data.values).toEqual({ sandbox: true }); expect(data).not.toHaveProperty('intents');
});
