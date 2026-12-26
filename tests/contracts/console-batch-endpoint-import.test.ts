import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConsoleUiI18nProvider, PageChromeProvider, createPageChromeStore } from '../../packages/console/ui/client/index.js';

// The repository root does not depend on React: use the pages' own copy.
const require = createRequire(new URL('../../packages/console/client/package.json', import.meta.url));
const React = require('react') as typeof import('../../packages/console/client/node_modules/@types/react/index.js');
const { renderToString } = createRequire(new URL('../../plugins/adapters/slack/package.json', import.meta.url))('react-dom/server') as {
  renderToString(node: unknown): string;
};

interface Alert { readonly actionLabel?: string; readonly onAction?: () => void }
const shell = vi.hoisted(() => ({ alert: undefined as unknown }));
vi.mock('../../packages/console/client/client/index.js', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return { ...original, AdapterWorkbenchShell: (props: { alert?: unknown }) => { shell.alert = props.alert; return null; } };
});

/** Adapter pages whose top alert imports every changed `zhin.config.yml` account with one click. */
const pages: Readonly<Record<string, () => Promise<{ default: unknown }>>> = {
  'bilibili-live': () => import('../../plugins/adapters/bilibili-live/pages/index/index.js'),
  dingtalk: () => import('../../plugins/adapters/dingtalk/pages/index/index.js'),
  'douyin-live': () => import('../../plugins/adapters/douyin-live/pages/index/index.js'),
  email: () => import('../../plugins/adapters/email/pages/index/index.js'),
  github: () => import('../../plugins/adapters/github/pages/index/index.js'),
  lark: () => import('../../plugins/adapters/lark/pages/index/index.js'),
  line: () => import('../../plugins/adapters/line/pages/index/index.js'),
  qq: () => import('../../plugins/adapters/qq/pages/index/index.js'),
  slack: () => import('../../plugins/adapters/slack/pages/index/index.js'),
  telegram: () => import('../../plugins/adapters/telegram/pages/index/index.js'),
  'wechat-mp': () => import('../../plugins/adapters/wechat-mp/pages/index/index.js'),
  wecom: () => import('../../plugins/adapters/wecom/pages/index/index.js'),
};

/**
 * The Host side of `endpoint-import`: the revision must match, a named generation must be the
 * current one, and an import clears its file entry, which starts a new generation after the answer
 * was built (so the answer still names the old one).
 */
function stubHost() {
  const host = { generation: 1, revision: 1, imported: [] as string[], refused: [] as string[] };
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { type?: string; data?: Record<string, unknown> };
    const answer = (status: number, value: unknown) => new Response(JSON.stringify(value), { status });
    if (!body.type?.endsWith('.endpoint-import')) return answer(500, { success: false, code: 'failed', error: 'not stubbed' });
    const { id, expectedGeneration, expectedRevision } = body.data!;
    if ((expectedGeneration !== undefined && expectedGeneration !== host.generation) || expectedRevision !== host.revision) {
      host.refused.push(String(id));
      return answer(409, { success: false, code: 'conflict', error: '账号配置已变化，请刷新清单' });
    }
    host.imported.push(String(id));
    host.revision += 1;
    const runtime = { generation: host.generation, revision: host.revision };
    host.generation += 1;
    return answer(200, { success: true, data: { saved: true, runtime } });
  }));
  return host;
}

const adapterStatus = {
  canAdd: true, canRemove: true, configStore: true, fields: [], configured: [], running: [], availableActions: [],
  runtime: {
    adapterId: 'x', generation: 1, revision: 1, canManage: true, canMigrate: true, canUpdate: true, canReplace: true,
    needsMigration: false, mutableFields: [], identityFields: [], endpoints: [],
  },
};

// Vitest compiles the pages with the classic JSX runtime.
beforeEach(() => { vi.stubGlobal('React', React); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Console pages importing several zhin.config.yml accounts', () => {
  it.each(Object.keys(pages))('%s imports every account, each with the latest revision', async (adapter) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const host = stubHost();
    const { default: page } = await pages[adapter]!();
    shell.alert = undefined;
    renderToString(React.createElement(ConsoleUiI18nProvider, { locale: 'zh-CN' },
      React.createElement(PageChromeProvider, { store: createPageChromeStore() },
        React.createElement(page as () => null, {
          initialStatus: adapterStatus,
          initialEndpoints: { endpoints: [] },
          initialDrift: {
            authority: 'snapshot', revision: 1, canImport: true, canWriteback: true, unverified: [],
            entries: ['a', 'b', 'c'].map((id) => ({ id, kind: 'config_only' })),
          },
        }))));
    const alert = shell.alert as Alert | undefined;
    expect(alert?.onAction).toBeTypeOf('function');
    alert!.onAction!();
    await vi.waitFor(() => expect(host.imported.length + host.refused.length).toBe(3));
    expect(host).toMatchObject({ imported: ['a', 'b', 'c'], refused: [] });
  });
});
