import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import type React from 'react';
import { expect, it, vi } from 'vitest';
import { IntlProvider } from '../../../packages/console/client/client/index.js';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '@zhin.js/ui';

vi.mock('@icqqjs/icqq', async () => import('../icqq/tests/_icqq-mock.js'));
// No React here: resolve the copy the UI package uses.
const uiRequire = createRequire(new URL('../../../packages/console/ui/package.json', import.meta.url));
const { createElement } = (globalThis as { React?: typeof React }).React = uiRequire('react') as typeof React;
const { renderToString } = uiRequire('react-dom/server') as { renderToString: (element: React.ReactElement) => string };
const adapters = readdirSync(new URL('../', import.meta.url))
  .filter(name => existsSync(new URL(`../${name}/pages/index/index.tsx`, import.meta.url)));

// Pages ship zh-CN and en texts only; the Console also runs in ja, ko and zh-TW.
it.each(adapters)('%s page renders in a Console language it has no texts for', async (adapter) => {
  const { default: Page } = await import(`../${adapter}/pages/index/index.tsx`) as { default: React.ComponentType };
  const page = createElement(PageChromeProvider, { store: createPageChromeStore() }, createElement(Page));
  const render = () => renderToString(createElement(IntlProvider, { locale: 'ja' },
    createElement(ConsoleUiI18nProvider, { locale: 'ja' }, page)));
  expect(render).not.toThrow();
  expect(render()).not.toBe('');
});
