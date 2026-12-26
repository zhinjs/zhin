import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '../../packages/console/ui/client/index.js';

// The repository root does not depend on React: use the pages' own copy.
const require = createRequire(new URL('../../packages/console/client/package.json', import.meta.url));
const React = require('react') as typeof import('../../packages/console/client/node_modules/@types/react/index.js');
const { renderToString } = createRequire(new URL('../../plugins/adapters/slack/package.json', import.meta.url))('react-dom/server') as {
  renderToString(node: unknown): string;
};

// Render every tab, not only the open one: the sync card is on the guide tab.
vi.mock('../../packages/console/ui/client/index.js', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  TabsContent: (props: { children?: unknown }) => props.children ?? null,
}));

const pages: Readonly<Record<string, () => Promise<{ default: unknown }>>> = {
  discord: () => import('../../plugins/adapters/discord/pages/index/index.js'),
  email: () => import('../../plugins/adapters/email/pages/index/index.js'),
  kook: () => import('../../plugins/adapters/kook/pages/index/index.js'),
  line: () => import('../../plugins/adapters/line/pages/index/index.js'),
  onebot12: () => import('../../plugins/adapters/onebot12/pages/index/index.js'),
  slack: () => import('../../plugins/adapters/slack/pages/index/index.js'),
  telegram: () => import('../../plugins/adapters/telegram/pages/index/index.js'),
};

type Entry = Readonly<{ id: string; kind: string; origin?: string }>;

async function render(adapter: string, entries: readonly Entry[], accounts: readonly string[] = ['bot']): Promise<string> {
  const { default: page } = await pages[adapter]!();
  const html = renderToString(React.createElement(ConsoleUiI18nProvider, { locale: 'zh-CN' },
    React.createElement(PageChromeProvider, { store: createPageChromeStore() },
      React.createElement(page as () => null, {
        initialStatus: {
          adapterKey: adapter, canAdd: true, canRemove: true, configStore: true, fields: [], running: [], availableActions: [],
          configured: accounts.map((id) => ({ id, instanceId: `i-${id}`, values: {} })),
          runtime: {
            adapterId: adapter, generation: 1, revision: 1, canManage: true, canMigrate: true, canUpdate: true, canReplace: true,
            needsMigration: false, mutableFields: [], identityFields: [],
            endpoints: accounts.map((id) => ({
              instanceId: `i-${id}`, canonicalId: id, endpointId: id, revision: 1, desiredEnabled: true, epoch: 1, started: true, admitted: true,
            })),
          },
        },
        initialEndpoints: { endpoints: [] },
        initialDrift: { authority: 'snapshot', revision: 1, canImport: true, canWriteback: true, unverified: [], entries },
      } as never))));
  return html.replace(/<!-- -->/gu, '');
}

const alertOf = (html: string) => /data-slot="adapter-workbench-alert"[\s\S]*?<\/button>/u.exec(html)?.[0] ?? '';
const consoleAdded: Entry = { id: 'web-added', kind: 'snapshot_only', origin: 'console' };
const removedFromFile: Entry = { id: 'gone-from-file', kind: 'snapshot_only' };

// Vitest compiles the pages with the classic JSX runtime.
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Console account pages: differences with zhin.config.yml', () => {
  it.each(Object.keys(pages))('%s warns about an account missing from the file, not about one added in the Console', async (adapter) => {
    expect(alertOf(await render(adapter, []))).toBe('');
    expect(alertOf(await render(adapter, [consoleAdded]))).toBe('');
    expect(alertOf(await render(adapter, [removedFromFile]))).not.toBe('');
  });

  // OneBot 12 lists every entry with its kind instead of a summary sentence.
  it.each(Object.keys(pages).filter((adapter) => adapter !== 'onebot12'))('%s sync card agrees with the warning', async (adapter) => {
    const inSync = /当前运行时(?:账号|目录)与 ?(?:zhin\.config\.yml|配置文件) ?保持一致/u;
    expect(await render(adapter, [consoleAdded])).toMatch(inSync);
    const removed = await render(adapter, [consoleAdded, removedFromFile]);
    expect(removed).not.toMatch(inSync);
    expect(removed).toContain(' 1 项');
    expect(await render(adapter, [removedFromFile, { id: 'yaml-only', kind: 'config_only' }])).toContain(' 2 项');
  });

  it('telegram offers the import when the only accounts are in the file', async () => {
    const alert = alertOf(await render('telegram', [{ id: 'yaml-only', kind: 'config_only' }], []));
    expect(alert).toContain('zhin.config.yml 中有 1 个账号还没有导入');
    expect(alert).toContain('从配置导入');
  });
});
