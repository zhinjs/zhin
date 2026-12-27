import { createRequire } from 'node:module';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';
import { endpointDriftReply, expectedDriftEntries } from '../../test-utils/config-drift.js';

const seen = vi.hoisted(() => ({ buttons: [] as { children?: unknown; onClick?: () => void }[] }));
// Server rendering runs no effects: start the page loaded (`loading` is its only state that begins as true) with the Host reply.
vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof React>();
  return { ...actual, useState: (initial: unknown) => actual.useState(initial === true ? false : initial) };
});
vi.mock('../pages/index/rpc.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../pages/index/rpc.js')>();
  const status = actual.normalizeWeixinStatus({ runtime: { adapterId: 'weixin-ilink', generation: 1, revision: 1, canManage: true, endpoints: [] } });
  return { ...actual, normalizeWeixinStatus: () => status, normalizeWeixinDrift: () => actual.normalizeWeixinDrift(endpointDriftReply()) };
});
vi.mock('@zhin.js/ui', async importOriginal => ({
  ...await importOriginal<object>(),
  Button: (props: { children?: unknown }) => { seen.buttons.push(props); return props.children; },
  Disclosure: (props: { summary?: unknown; children?: unknown }) => [props.summary, props.children],
}));
const { default: Page } = await import('../pages/index/index.js');
const { normalizeWeixinDrift } = await import('../pages/index/rpc.js');
(globalThis as { React?: typeof React }).React = React;
const { renderToStaticMarkup } = createRequire(new URL('../../../../packages/console/ui/package.json', import.meta.url))('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

afterEach(() => { vi.unstubAllGlobals(); seen.buttons.length = 0; });

function renderPage(): string {
  return renderToStaticMarkup(React.createElement(ConsoleUiI18nProvider, { locale: 'zh-CN' },
    React.createElement(PageChromeProvider, { store: createPageChromeStore() }, React.createElement(Page as React.ComponentType))));
}

it('reads the Host endpoint-drift reply', () => {
  expect(normalizeWeixinDrift(null)).toEqual({ canImport: true, canWriteback: true, entries: expectedDriftEntries });
});

it('shows the three kinds of difference with field names only', () => {
  const html = renderPage();
  expect(html).toContain('3 项差异');
  const row = (id: string) => html.slice(html.indexOf(`>${id}<`)).split('</div></div>')[0]!;
  expect(row('only-file')).toContain('仅在配置文件中存在');
  expect(row('only-file')).toContain('导入运行目录');
  expect(row('only-file')).not.toContain('写回配置文件');
  expect(row('both')).toContain('字段差异：logLevel, password');
  expect(row('both')).toContain('导入运行目录');
  expect(row('both')).toContain('写回配置文件');
  expect(row('only-saved')).toContain('仅在运行目录中存在');
  expect(row('only-saved')).toContain('写回配置文件');
  expect(row('only-saved')).not.toContain('导入运行目录');
  expect(html).not.toContain('console-added');
  expect(html).not.toContain('plain-secret');
});

it('starts an imported account only when it is new', async () => {
  const fetch = vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify({ success: true, data: {} })));
  vi.stubGlobal('fetch', fetch);
  renderPage();
  const imports = seen.buttons.filter(button => button.children === '导入运行目录');
  expect(imports).toHaveLength(2);
  for (const button of imports) button.onClick!();
  const sent = () => fetch.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string) as { type: string; data: object })
    .filter(request => request.type.endsWith('.endpoint-import')).map(request => request.data);
  await vi.waitFor(() => expect(sent()).toHaveLength(2));
  expect(sent()).toEqual([
    expect.objectContaining({ id: 'only-file', start: true }),
    expect.objectContaining({ id: 'both', start: false }),
  ]);
});
