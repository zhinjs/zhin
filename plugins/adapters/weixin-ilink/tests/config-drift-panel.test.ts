import { createRequire } from 'node:module';
import React from 'react';
import { expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';
import { endpointDriftReply, expectedDriftEntries } from '../../test-utils/config-drift.js';

// Server rendering runs no effects: start the page loaded (`loading` is its only state that begins as true) with the Host reply.
vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof React>();
  return { ...actual, useState: (initial: unknown) => actual.useState(initial === true ? false : initial) };
});
vi.mock('../pages/index/rpc.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../pages/index/rpc.js')>();
  return { ...actual, normalizeWeixinDrift: () => actual.normalizeWeixinDrift(endpointDriftReply()) };
});
vi.mock('@zhin.js/ui', async importOriginal => ({
  ...await importOriginal<object>(),
  Disclosure: (props: { summary?: unknown; children?: unknown }) => [props.summary, props.children],
}));
const { default: Page } = await import('../pages/index/index.js');
const { normalizeWeixinDrift } = await import('../pages/index/rpc.js');
(globalThis as { React?: typeof React }).React = React;
const { renderToStaticMarkup } = createRequire(new URL('../../../../packages/console/ui/package.json', import.meta.url))('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

it('reads the Host endpoint-drift reply', () => {
  expect(normalizeWeixinDrift(null)).toEqual({ canImport: true, canWriteback: true, entries: expectedDriftEntries });
});

it('shows the three kinds of difference with field names only', () => {
  const html = renderToStaticMarkup(React.createElement(ConsoleUiI18nProvider, { locale: 'zh-CN' },
    React.createElement(PageChromeProvider, { store: createPageChromeStore() }, React.createElement(Page as React.ComponentType))));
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
