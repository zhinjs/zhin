import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { allNodes, createHookEnv, isComponent, renderChild, textOf, type ElementNode } from '../../tests/hook-harness.js';

const file = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const VIEW = file('./DeclarativePageView.tsx');
const TABLE = file('./DataTable.tsx');
const VALUES = file('./values.tsx');
const KIT = file('../renderer/kit.tsx');
const UI_ENTRY = resolve(dirname(createRequire(import.meta.url).resolve('@zhin.js/ui/package.json')), 'client/index.ts');

function stubHost(handler: (type: string, data: unknown) => { code?: number; data?: unknown; error?: string }) {
  const calls: { type: string; data: unknown }[] = [];
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('location', { pathname: '/p', origin: 'https://host.test' });
  vi.stubGlobal('window', { location, dispatchEvent: vi.fn() });
  vi.stubGlobal('navigator', { languages: ['zh-CN'], clipboard: { writeText: vi.fn() } });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { type: string; data?: unknown };
    calls.push({ type: body.type, data: body.data });
    const { code = 200, data, error } = handler(body.type, body.data);
    return new Response(JSON.stringify(code === 200 ? { success: true, data } : { success: false, code: 'unavailable', error }), { status: code });
  }));
  return calls;
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function mountPage(spec: Record<string, unknown>, status: unknown = {}) {
  const calls = stubHost((type) => (type.endsWith('.status') ? { data: status } : { data: { message: '完成' } }));
  const env = createHookEnv();
  const { DeclarativePageView } = env.load(VIEW);
  env.mount(() => DeclarativePageView({ spec, pageProps: { pluginId: 'root/demo' } }));
  await env.settle();
  const nodes = () => allNodes(env.tree());
  const find = (name: string, where: (node: ElementNode) => boolean = () => true) => nodes().find(node => isComponent(node, name) && where(node));
  return {
    env,
    calls,
    nodes,
    find,
    page: () => {
      const hosted = find('HostedDeclarativePage')!;
      const props = hosted.props as Record<string, unknown>;
      return { ...props, actions: props.chromeActions, refresh: props.refreshSpec };
    },
  };
}

describe('DeclarativePageView content mode (ADR 0063 P2)', () => {
  it('renders only content blocks and hands title, description, actions and refresh to the shell', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 15, 9, 12, 47));
    const view = await mountPage({
      pluginId: 'root/demo',
      title: { zh: 'RSS 订阅', en: 'RSS' },
      description: '管理订阅源',
      badges: [{ key: 'st', label: '降级', tone: 'warning' }],
      actions: [{ name: 'poll', label: '立即抓取' }],
      stats: [{ key: 'n', label: '订阅数', value: 'count' }],
    }, { count: 3 });
    const page = view.page();
    expect(page.title).toBe('RSS 订阅');
    expect(page.description).toBe('管理订阅源');
    expect(page.refresh).toMatchObject({ intervalMs: 15_000 });
    expect(typeof (page.refresh as { onRefresh: unknown }).onRefresh).toBe('function');
    expect(textOf(page.actions)).toContain('降级');
    expect(textOf(page.actions)).toContain('立即抓取');
    // Without a shell PageChromeProvider, HostedDeclarativePage falls back to RendererPage.
    const hosted = view.find('HostedDeclarativePage')!;
    const fallback = renderChild(VIEW, 'HostedDeclarativePage', hosted.props);
    expect(isComponent(fallback.tree() as ElementNode, 'RendererPage')).toBe(true);
    // No header, letter tile or refresh select in the content itself.
    expect(view.find('PageHeader')).toBeUndefined();
    expect(view.nodes().some(node => node.type === 'select' || node.type === 'h1')).toBe(false);
    expect(view.find('StatGrid')).toBeDefined();
    view.env.unmount();
  });

  it('draws the header inside the content when no shell listens, and reports chrome when one does', () => {
    const props = { title: 'RSS 订阅', description: '管理订阅源', refresh: { onRefresh: () => undefined, updatedAt: null }, children: 'body' };
    // Without a shell: RendererPage → ChromeRendererPage, which falls back to an inline PageHeader + RefreshControl.
    const outer = renderChild(KIT, 'RendererPage', props).tree() as ElementNode;
    expect(isComponent(outer, 'ChromeRendererPage')).toBe(true);
    const inline = renderChild(KIT, 'ChromeRendererPage', props);
    const inlineNodes = allNodes(inline.tree());
    const header = inlineNodes.find(node => isComponent(node, 'PageHeader'))!;
    expect(header.props).toMatchObject({ title: 'RSS 订阅', description: '管理订阅源' });
    expect(allNodes(header.props!.actions).some(node => isComponent(node, 'RefreshControl'))).toBe(true);
    expect((inline.tree() as ElementNode).props?.['data-page-chrome']).toBe('inline');

    // Inside a PageChromeProvider: no header in the content, chrome goes to the shell's store.
    const uiEnv = createHookEnv();
    const ui = uiEnv.load(UI_ENTRY);
    const store = (ui.createPageChromeStore as () => { get(): Record<string, unknown> | undefined })();
    const shell = renderChild(KIT, 'ChromeRendererPage', props, (target) => {
      const provider = target.load(UI_ENTRY).PageChromeProvider as (p: unknown) => { type: { _currentValue?: unknown } };
      // PageChromeProvider's element type is the context itself (React 19); the harness's useContext
      // reads `_currentValue`, so this is what a mounted provider would hand down.
      const element = provider({ store, children: null });
      element.type._currentValue = store;
    });
    expect(allNodes(shell.tree()).some(node => isComponent(node, 'PageHeader'))).toBe(false);
    expect((shell.tree() as ElementNode).props?.['data-page-chrome']).toBe('shell');
    expect(store.get()).toMatchObject({ title: 'RSS 订阅', description: '管理订阅源' });
    // The registered refresh is a stable wrapper over the page's latest callbacks.
    expect(store.get()?.refresh).toMatchObject({ updatedAt: null });
    expect(typeof (store.get()?.refresh as { onRefresh: unknown }).onRefresh).toBe('function');
  });

  it('re-renders with new closures do not re-register the chrome (a shell that re-renders the page must not loop)', () => {
    const uiEnv = createHookEnv();
    const store = (uiEnv.load(UI_ENTRY).createPageChromeStore as () => { set: (chrome: unknown) => () => void; get(): Record<string, any> | undefined })();
    const set = vi.spyOn(store, 'set');
    const onRefresh = vi.fn();
    const props = (deps: unknown[]) => ({
      title: 'RSS', actions: { type: 'button', props: { onClick: () => undefined, children: '抓取' } },
      refresh: { onRefresh: () => onRefresh(), updatedAt: 1, intervalMs: 5000 }, chromeDeps: deps, children: null,
    });
    const env = renderChild(KIT, 'ChromeRendererPage', props([1]), (target) => {
      const element = (target.load(UI_ENTRY).PageChromeProvider as (p: unknown) => { type: { _currentValue?: unknown } })({ store, children: null });
      element.type._currentValue = store;
    });
    const page = env.load(KIT).ChromeRendererPage as (p: unknown) => unknown;
    env.mount(() => page(props([1])));
    env.mount(() => page(props([1])));
    expect(set).toHaveBeenCalledTimes(1);
    // The registered refresh calls the latest closure.
    (store.get()!.refresh.onRefresh as () => void)();
    expect(onRefresh).toHaveBeenCalledTimes(1);
    env.mount(() => page(props([2])));
    expect(set).toHaveBeenCalledTimes(2);
  });

  it('an embedded page never reports chrome (it would replace the host page header)', () => {
    const outer = renderChild(KIT, 'RendererPage', { title: 'x', embedded: true, children: null }).tree() as ElementNode;
    expect(isComponent(outer, 'EmbeddedRendererPage')).toBe(true);
    const embedded = renderChild(KIT, 'EmbeddedRendererPage', { title: 'x', embedded: true, children: null });
    expect((embedded.tree() as ElementNode).props?.['data-page-chrome']).toBe('embedded');
    expect(allNodes(embedded.tree()).some(node => isComponent(node, 'PageHeader'))).toBe(false);
  });

  it('draws no letter tile: a leftover blueprint `mark` (removed in ADR 0063 P4) is not rendered', async () => {
    const page = await mountPage({ kind: 'zhin.console.page-blueprint', version: 1, title: '订阅', mark: 'R', sections: [] });
    expect(JSON.stringify(page.env.tree())).not.toContain('"mark"');
    page.env.unmount();
  });
});

describe('dangerous actions (ADR 0063 决策 5)', () => {
  it('renders danger as destructive-outline and adds the default confirmation 「确认<动作名>？」', async () => {
    const view = await mountPage({ title: 'RSS', actions: [{ name: 'remove', label: '移除订阅', variant: 'danger' }] });
    const action = allNodes(view.page().actions).find(node => isComponent(node, 'ActionButton'))!;
    expect(action.props).toMatchObject({ label: '移除订阅', variant: 'danger' });
    const button = renderChild(KIT, 'ActionButton', action.props);
    const parts = allNodes(button.tree());
    const trigger = parts.find(node => isComponent(node, 'Button'))!;
    const dialog = parts.find(node => isComponent(node, 'ConfirmDialog'))!;
    expect(trigger.props?.variant).toBe('destructive-outline');
    expect(dialog.props).toMatchObject({ title: '确认移除订阅？', variant: 'destructive', confirmLabel: '移除订阅', open: false });
    // Clicking opens the dialog instead of running; the dialog's confirm runs the RPC.
    (trigger.props!.onClick as () => void)();
    button.rerender();
    expect(allNodes(button.tree()).find(node => isComponent(node, 'ConfirmDialog'))!.props?.open).toBe(true);
    expect(view.calls.some(call => call.type.endsWith('.remove'))).toBe(false);
    await (dialog.props!.onConfirm as () => Promise<void>)();
    await view.env.settle();
    expect(view.calls.some(call => call.type === 'plugin.root/demo.remove')).toBe(true);
    view.env.unmount();
  });

  it('keeps an explicit confirm and confirmText, and never uses a solid red trigger', () => {
    const env = createHookEnv();
    const kit = env.load(KIT);
    expect(kit.buttonVariantFor('danger')).toBe('destructive-outline');
    expect(kit.buttonVariantFor('destructive')).toBe('destructive-outline');
    expect(kit.buttonVariantFor('primary')).toBe('soft');
    expect(kit.buttonVariantFor('secondary')).toBe('outline');
    expect(kit.resolveConfirmMessage({ variant: 'danger', label: '删除', confirm: '真的删除？' }, 'zh-CN')).toBe('真的删除？');
    expect(kit.resolveConfirmMessage({ variant: 'danger', label: 'Delete' }, 'en')).toBe('Confirm Delete?');
    expect(kit.resolveConfirmMessage({ variant: 'primary', label: '保存' }, 'zh-CN')).toBeUndefined();
    const button = renderChild(KIT, 'ActionButton', { label: '清空记录', variant: 'danger', confirmText: 'records', locale: 'zh-CN', onRun: () => undefined });
    const parts = allNodes(button.tree());
    expect(parts.find(node => isComponent(node, 'Button'))!.props?.variant).not.toBe('destructive');
    expect(parts.find(node => isComponent(node, 'ConfirmDialog'))!.props).toMatchObject({ confirmText: 'records', variant: 'destructive' });
  });

  it('row and batch danger actions of a table go through the same button', async () => {
    const view = await mountPage({
      title: '日历',
      sections: [{
        id: 'events', items: 'rows', columns: [{ key: 'name', label: '名称' }],
        rowActions: [{ name: 'delete', label: '删除', variant: 'danger' }],
        batchActions: [{ name: 'delete-many', label: '批量删除', variant: 'danger' }],
      }],
    }, { rows: [{ id: 'a', name: '会议' }] });
    const table = view.find('DataTable')!;
    const tableEnv = renderChild(TABLE, 'DataTable', { ...table.props, selectedKeys: ['a'] });
    const buttons = allNodes(tableEnv.tree()).filter(node => isComponent(node, 'ActionButton'));
    expect(buttons.map(node => node.props?.label)).toEqual(expect.arrayContaining(['删除', '批量删除']));
    for (const node of buttons) expect(node.props?.variant).toBe('danger');
    view.env.unmount();
  });
});

describe('D15 presentation in the renderer', () => {
  it('stat cards use the flexible grid; tables are DataTables that turn into cards in a narrow container', async () => {
    const view = await mountPage({
      title: '进程',
      stats: [{ key: 'a', label: 'A', value: 'a', tone: 'success' }, { key: 'b', label: 'B', value: 'b', tone: 'danger' }],
      sections: [{ id: 't', items: 'rows', columns: [{ key: 'name', label: '名称' }, { key: 'status', label: '状态' }] }],
    }, { a: 1, b: 2, rows: [{ id: '1', name: 'Alpha', status: 'running' }, { id: '2', name: 'Beta', status: 'failed' }] });
    const grid = view.find('StatGrid')!;
    const cards = allNodes(grid.props!.children).filter(node => isComponent(node, 'StatCard'));
    // Only states that need attention change the card (D15): success stays neutral.
    expect(cards.map(node => node.props?.tone)).toEqual([undefined, 'danger']);
    const table = renderChild(TABLE, 'DataTable', view.find('DataTable')!.props);
    // One console-ui Table, which turns its rows into cards by itself in a narrow container.
    const tables = allNodes(table.tree()).filter(node => isComponent(node, 'Table'));
    expect(tables).toHaveLength(1);
    expect(allNodes(table.tree()).some(node => isComponent(node, 'RecordCard') || isComponent(node, 'ResponsiveTable'))).toBe(false);
    // Normal states are muted badges, abnormal ones colored.
    const badges = allNodes(tables[0]).filter(node => isComponent(node, 'ToneBadge')).map(node => node.props?.tone);
    expect(badges).toEqual(expect.arrayContaining(['success', 'danger']));
    const kit = createHookEnv().load(KIT);
    expect(kit.badgeVariantFor('success')).toBe('secondary');
    expect(kit.badgeVariantFor('danger')).toBe('destructive');
    view.env.unmount();
  });

  it('keeps raw JSON and IDs behind a collapsed disclosure', () => {
    const env = createHookEnv();
    const values = env.load(VALUES);
    const copy = { copiedKey: '', onCopy: () => undefined };
    const t = (zh: string) => zh;
    const json = values.renderSmartValue({ a: 1 }, 'meta', 'k', copy, t) as ElementNode;
    expect(isComponent(json, 'JsonValue')).toBe(true);
    const rendered = (json.type as unknown as (p: unknown) => ElementNode)(json.props);
    expect(isComponent(rendered, 'Disclosure')).toBe(true);
    expect(rendered.props?.defaultOpen).toBeUndefined();
    expect(values.splitTechnicalFields({ id: 'x', ownerKey: 'k', name: 'A', meta: { a: 1 } })).toEqual({
      shown: [['name', 'A']],
      technical: [['id', 'x'], ['ownerKey', 'k'], ['meta', { a: 1 }]],
    });
  });

  it('automatic card lists show the readable fields and put IDs under 技术详情', async () => {
    const view = await mountPage({ title: '群管', sections: [{ id: 'g', items: 'rows', layout: 'cards' }] }, { rows: [{ id: 'g1', name: '测试群', conversationKey: '["conversation-v1"]' }] });
    const card = view.find('RecordCard')!;
    expect((card.props!.fields as { key: string }[]).map(field => field.key)).toEqual(['name']);
    const disclosure = allNodes(card.props!.children).find(node => isComponent(node, 'Disclosure'))!;
    expect(disclosure.props?.summary).toBe('技术详情');
    view.env.unmount();
  });
});

describe('DataTable on console-ui', () => {
  it('searches, sorts and pages', () => {
    stubHost(() => ({ data: {} }));
    const rows = Array.from({ length: 20 }, (_, index) => ({ id: String(index), name: `N${String(index).padStart(2, '0')}` }));
    const table = renderChild(TABLE, 'DataTable', { columns: [{ key: 'name', label: '名称' }], rows });
    const nodes = () => allNodes(table.tree());
    expect(textOf(table.tree())).toContain('共 20 条');
    expect(textOf(table.tree())).toContain('第 1 / 2 页（共 20 条）');
    const sort = nodes().find(node => isComponent(node, 'Button') && textOf(node).includes('名称'))!;
    (sort.props!.onClick as () => void)();
    table.rerender();
    (nodes().find(node => isComponent(node, 'Button') && textOf(node).includes('名称'))!.props!.onClick as () => void)();
    table.rerender();
    const first = nodes().find(node => isComponent(node, 'TableCell'));
    expect(textOf(first)).toBe('N19');
    const search = nodes().find(node => isComponent(node, 'Input') && node.props?.type === 'search')!;
    (search.props!.onChange as (event: { target: { value: string } }) => void)({ target: { value: 'N07' } });
    table.rerender();
    expect(textOf(table.tree())).toContain('共 1 / 20 条');
    const env = createHookEnv();
    expect(env.load(TABLE).tableView(rows, [{ key: 'name' }], { query: 'n1', page: 1, pageSize: 5 })).toMatchObject({ total: 10, totalPages: 2 });
  });
});

describe('actions and forms', () => {
  it('submits a form action on Enter and calls the kebab-case RPC', async () => {
    const view = await mountPage({
      kind: 'zhin.console.page-blueprint', version: 1, pluginId: 'root/demo', title: 'RSS',
      sections: [{ type: 'actions', id: 'a', actions: [{ name: 'pollNow', label: '立即轮询', fields: [{ name: 'feedUrl', label: '订阅地址', type: 'text', required: true }] }] }],
    });
    const input = () => view.find('Input', node => node.props?.type === 'text')!;
    (input().props!.onChange as (event: { target: { value: string } }) => void)({ target: { value: 'https://zhin.dev/feed.xml' } });
    view.env.rerender();
    const preventDefault = vi.fn();
    (input().props!.onKeyDown as (event: { key: string; preventDefault(): void }) => void)({ key: 'Enter', preventDefault });
    await view.env.settle();
    expect(preventDefault).toHaveBeenCalled();
    expect(view.calls.find(call => call.type === 'plugin.root/demo.poll-now')?.data).toEqual({ feedUrl: 'https://zhin.dev/feed.xml' });
    view.env.unmount();
  });

  it('previews an image / short link answer under the form with copy buttons', async () => {
    const calls = stubHost((type) => (type.endsWith('.status') ? { data: {} } : { data: { message: '已生成', dataUrl: 'data:image/png;base64,AAAA', shortUrl: 'https://zhin.dev/s/abc' } }));
    const env = createHookEnv();
    const { DeclarativePageView } = env.load(VIEW);
    env.mount(() => DeclarativePageView({ spec: { title: '短链', actions: [{ name: 'generateQr', label: '生成', fields: [{ key: 'url', label: '链接' }] }] }, pageProps: { pluginId: 'root/demo' } }));
    await env.settle();
    const run = allNodes(env.tree()).find(node => isComponent(node, 'ActionButton') && node.props?.label === '生成')!;
    await (run.props!.onRun as () => Promise<void>)();
    await env.settle();
    expect(calls.some(call => call.type === 'plugin.root/demo.generate-qr')).toBe(true);
    const preview = allNodes(env.tree()).find(node => node.props?.['data-action-preview'] === 'generateQr')!;
    const parts = allNodes(preview);
    expect(parts.find(node => isComponent(node, 'MediaPreview'))?.props?.src).toBe('data:image/png;base64,AAAA');
    expect(parts.filter(node => isComponent(node, 'CopyValueButton')).map(node => node.props?.text)).toEqual(['data:image/png;base64,AAAA', 'https://zhin.dev/s/abc']);
    env.unmount();
  });

  it('select fields use the console-ui select, never a native <select>', async () => {
    const view = await mountPage({ title: 'x', actions: [{ name: 'set', label: '设置', fields: [{ key: 'mode', label: '模式', type: 'select', options: [{ value: 'a', label: 'A' }] }] }] });
    const select = view.find('ChoiceSelect')!;
    expect(select.props?.options).toEqual([{ value: 'a', label: 'A', description: undefined, icon: undefined, badge: undefined, disabled: false }]);
    const rendered = renderChild(KIT, 'ChoiceSelect', select.props);
    const field = allNodes(rendered.tree()).find(node => isComponent(node, 'SelectField'))!;
    expect((field.props!.options as { value: string }[]).map(option => option.value)).toEqual(['', 'a']);
    view.env.unmount();
  });

  it('no renderer source contains a native <select> or injects zk- styles', () => {
    const root = file('..');
    const sources = ['declarative', 'renderer', 'adapter-console', 'review-console'].flatMap(dir =>
      readdirSync(join(root, dir)).filter(name => /\.tsx?$/u.test(name) && !name.endsWith('.test.ts')).map(name => join(root, dir, name)));
    sources.push(join(root, 'ui/conversation-picker.tsx'));
    for (const source of sources) {
      const text = readFileSync(source, 'utf8');
      expect(text, source).not.toMatch(/<select[\s>]|createElement\(\s*['"]select['"]/u);
      expect(text, source).not.toMatch(/<style>/u);
      expect(text, source).not.toMatch(/className=["'{`][^"'`}]*\bzk-/u);
    }
  });
});

describe('DeclarativePageView upgrades (Fresh Airy, shell dedup, modal forms, image cells)', () => {
  it('uses --console-radius-3 instead of hardcoded rounded-[20px]', () => {
    const viewSource = readFileSync(VIEW, 'utf8');
    expect(viewSource).not.toContain('rounded-[20px]');
    expect(viewSource).toContain('var(--console-radius-3)');
  });

  it('avoids redundant nested RendererPage/PageShell when inside PageChromeProvider', async () => {
    stubHost(() => ({ data: { count: 2 } }));
    const uiEnv = createHookEnv();
    const ui = uiEnv.load(UI_ENTRY);
    const store = (ui.createPageChromeStore as () => { get(): Record<string, unknown> | undefined })();
    const env = createHookEnv();
    const { DeclarativePageView } = env.load(VIEW);
    env.mount(() => DeclarativePageView({
      spec: {
        title: '群管套件',
        actions: [{ name: 'addRule', label: '新增问答', modal: true, fields: [{ key: 'keyword', label: '关键词', required: true }] }],
        stats: [{ key: 'count', label: '总数', value: 'count' }],
      },
      pageProps: { pluginId: 'root/group-suite' },
    }));
    await env.settle();
    const hostedNode = allNodes(env.tree()).find(node => isComponent(node, 'HostedDeclarativePage'))!;
    expect(hostedNode).toBeDefined();

    const hostedEnv = renderChild(VIEW, 'HostedDeclarativePage', hostedNode.props, (target) => {
      const uiModule = target.load(UI_ENTRY);
      const element = (uiModule.PageChromeProvider as (p: unknown) => { type: { _currentValue?: unknown } })({ store, children: null });
      element.type._currentValue = store;
    });
    await hostedEnv.settle();
    const nodes = allNodes(hostedEnv.tree());
    expect(nodes.some(node => isComponent(node, 'RendererPage'))).toBe(false);
    expect(nodes.some(node => isComponent(node, 'PageShell'))).toBe(false);
    expect(nodes.some(node => node.props?.['data-page-chrome'] === 'shell')).toBe(true);
    expect(store.get()?.title).toBe('群管套件');
    expect(textOf(store.get()?.actions)).toContain('新增问答');
    hostedEnv.unmount();
    env.unmount();
  });

  it('opens modal form actions in a Dialog from header button instead of sprawling inline forms', async () => {
    const view = await mountPage({
      title: '短链',
      actions: [
        {
          name: 'create',
          label: '创建短链',
          modal: true,
          fields: [{ key: 'url', label: '原始链接', required: true }],
        },
        {
          name: 'expand',
          label: '还原短链',
          display: 'dialog',
          fields: [{ key: 'url', label: '短链接', required: true }],
          result: { title: '还原结果', entries: [{ label: '目标地址', value: 'resolvedUrl' }] },
        },
      ],
      sections: [{ id: 'items', items: 'items', columns: [{ key: 'url', label: '链接' }] }],
    }, { items: [] });

    // No inline actions section is rendered when all form actions are modal.
    expect(view.find('Section', node => node.props?.id === 'zhin-actions-section')).toBeUndefined();
    expect(view.nodes().some(node => isComponent(node, 'Dialog'))).toBe(false);

    // Trigger button lives in chromeActions.
    const createBtn = allNodes(view.page().actions).find(node => node.props?.['data-modal-trigger'] === 'create')!;
    expect(createBtn).toBeDefined();
    (createBtn.props!.onClick as () => void)();
    view.env.rerender();

    const dialog = view.find('DialogContent', node => node.props?.['data-action-dialog'] === 'create')!;
    expect(dialog).toBeDefined();

    // Missing required field keeps dialog open and shows error inside modal.
    const footerSubmit = allNodes(dialog).find(node => isComponent(node, 'ActionButton'))!;
    await (footerSubmit.props!.onRun as () => Promise<void>)();
    await view.env.settle();
    expect(view.find('DialogContent', node => node.props?.['data-action-dialog'] === 'create')).toBeDefined();
    expect(textOf(view.find('DialogContent')!)).toContain('不能为空');

    // Fill field and submit: non-result action auto-closes dialog.
    const input = allNodes(view.find('DialogContent')!).find(node => isComponent(node, 'Input'))!;
    (input.props!.onChange as (event: { target: { value: string } }) => void)({ target: { value: 'https://zhin.js.org' } });
    view.env.rerender();
    await (allNodes(view.find('DialogContent')!).find(node => isComponent(node, 'ActionButton'))!.props!.onRun as () => Promise<void>)();
    await view.env.settle();
    expect(view.calls.find(call => call.type === 'plugin.root/demo.create')?.data).toEqual({ url: 'https://zhin.js.org' });
    expect(view.find('DialogContent')).toBeUndefined();
    view.env.unmount();
  });

  it('renders image / data:image cells with thumbnail, preview modal and download button, and skips data URIs in table search', () => {
    stubHost(() => ({ data: {} }));
    const env = createHookEnv();
    const values = env.load(VALUES);
    const copy = { copiedKey: '', onCopy: () => undefined };
    const t = (zh: string) => zh;
    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';

    const autoCell = values.renderSmartValue(dataUrl, 'dataUrl', 'k1', copy, t) as ElementNode;
    expect(isComponent(autoCell, 'ImagePreviewValue')).toBe(true);
    const typedCell = values.renderSmartValue('https://example.com/qr.png', 'qr', 'k2', copy, t, { type: 'image', kind: 'image' }) as ElementNode;
    expect(isComponent(typedCell, 'ImagePreviewValue')).toBe(true);

    const rendered = renderChild(VALUES, 'ImagePreviewValue', autoCell.props);
    const parts = allNodes(rendered.tree());
    expect(parts.find(node => node.type === 'img')?.props?.src).toBe(dataUrl);
    expect(parts.find(node => node.props?.['data-download-image'] !== undefined)).toBeDefined();
    const previewBtn = parts.find(node => isComponent(node, 'Button') && textOf(node) === '预览')!;
    expect(parts.find(node => isComponent(node, 'Dialog'))!.props?.open).toBe(false);
    (previewBtn.props!.onClick as () => void)();
    rendered.rerender();
    const dialog = allNodes(rendered.tree()).find(node => isComponent(node, 'Dialog'))!;
    expect(dialog.props?.open).toBe(true);
    expect(allNodes(dialog).find(node => isComponent(node, 'MediaPreview'))?.props?.src).toBe(dataUrl);

    const tableMod = env.load(TABLE);
    const rows = [
      { id: '1', content: 'hello', dataUrl },
      { id: '2', content: 'world', dataUrl: 'data:image/png;base64,BBBB' },
    ];
    // Searching 'png' must not match the base64 data URI prefix.
    expect(tableMod.tableView(rows, [{ key: 'content' }, { key: 'dataUrl' }], { query: 'png' })).toMatchObject({ total: 0 });
    expect(tableMod.tableView(rows, [{ key: 'content' }, { key: 'dataUrl' }], { query: 'hello' })).toMatchObject({ total: 1 });
  });

  it('keeps embedded declarative refresh controls and polling intact, and switches between embedded and hosted safely', async () => {
    vi.useFakeTimers();
    let count = 1;
    const calls = stubHost(() => ({ data: { count: count++ } }));
    const env = createHookEnv();
    const { DeclarativePageView } = env.load(VIEW);
    let embedded = false;
    let refreshKey: number | undefined = 1;
    const spec = { title: '短链', pollMs: 5_000, stats: [{ key: 'count', label: '计数', value: 'count' }], actions: [{ name: 'ping', label: '探测' }] };
    env.mount(() => DeclarativePageView({ spec, pageProps: { pluginId: 'root/demo', embedded, refreshKey } }));
    await env.settle();
    expect(isComponent(env.tree() as ElementNode, 'HostedDeclarativePage')).toBe(true);

    // Toggle embedded on the same mounted fiber without hook-order mismatch.
    embedded = true;
    env.rerender();
    await env.settle();
    const embeddedEl = env.tree() as ElementNode;
    expect(isComponent(embeddedEl, 'EmbeddedDeclarativePage')).toBe(true);

    // EmbeddedDeclarativePage renders an inline RefreshControl alongside actions.
    const embeddedRendered = renderChild(VIEW, 'EmbeddedDeclarativePage', embeddedEl.props);
    const refreshCtrl = allNodes(embeddedRendered.tree()).find(node => isComponent(node, 'RefreshControl'))!;
    expect(refreshCtrl).toBeDefined();
    expect(refreshCtrl.props).toMatchObject({ intervalMs: 5_000 });
    expect(textOf(embeddedRendered.tree())).toContain('探测');
    const beforeRefreshCalls = calls.length;
    await (refreshCtrl.props!.onRefresh as () => Promise<boolean>)();
    await env.settle();
    expect(calls.length).toBeGreaterThan(beforeRefreshCalls);

    // refreshKey changes trigger a host-initiated refresh.
    const beforeKeyCalls = calls.length;
    refreshKey = 2;
    env.rerender();
    await env.settle();
    expect(calls.length).toBeGreaterThan(beforeKeyCalls);

    // Toggle back to hosted.
    embedded = false;
    env.rerender();
    await env.settle();
    expect(isComponent(env.tree() as ElementNode, 'HostedDeclarativePage')).toBe(true);
    embeddedRendered.unmount();
    env.unmount();
  });

  it('keeps modal open and shows preview for non-image results (shortUrl, url, text, output, result) without result spec', async () => {
    const calls = stubHost((type) => (type.endsWith('.status')
      ? { data: { items: [] } }
      : { data: { message: '已创建', shortUrl: 'https://zhin.dev/s/xyz' } }));
    const env = createHookEnv();
    const { DeclarativePageView } = env.load(VIEW);
    env.mount(() => DeclarativePageView({
      spec: {
        title: '短链',
        actions: [{ name: 'create', label: '创建短链', modal: true, fields: [{ key: 'url', label: '原始链接', required: true }] }],
      },
      pageProps: { pluginId: 'root/demo' },
    }));
    await env.settle();
    const trigger = allNodes(env.tree()).find(node => node.props?.['data-modal-trigger'] === 'create')!;
    (trigger.props!.onClick as () => void)();
    env.rerender();

    const input = allNodes(env.tree()).find(node => isComponent(node, 'Input'))!;
    (input.props!.onChange as (event: { target: { value: string } }) => void)({ target: { value: 'https://zhin.js.org' } });
    env.rerender();

    const submit = allNodes(allNodes(env.tree()).find(node => node.props?.['data-action-dialog'] === 'create')!).find(node => isComponent(node, 'ActionButton'))!;
    expect(submit.props!.variant).toBeUndefined();
    expect(submit.props!.fallbackVariant).toBe('primary');
    await (submit.props!.onRun as () => Promise<void>)();
    await env.settle();
    expect(calls.some(call => call.type === 'plugin.root/demo.create')).toBe(true);

    // Modal stays open and displays the non-image preview inside the dialog.
    const dialog = allNodes(env.tree()).find(node => node.props?.['data-action-dialog'] === 'create')!;
    expect(dialog).toBeDefined();
    const preview = allNodes(dialog).find(node => node.props?.['data-action-preview'] === 'create');
    expect(preview).toBeDefined();
    expect(textOf(preview)).toContain('https://zhin.dev/s/xyz');
    env.unmount();
  });

  it('sanitizes image cells, extracts MIME extensions accurately, uses spacing scale padding, and opens cross-origin downloads safely', () => {
    const env = createHookEnv();
    const values = env.load(VALUES);
    const copy = { copiedKey: '', onCopy: () => undefined };
    const t = (zh: string) => zh;

    // CodeQL ReDoS regression: long runs of hyphens resolve fast, and MIME subtypes preserve avif/bmp/ico.
    expect(values.guessImageFilename('data:image/avif;base64,AAAA', `${'-'.repeat(2000)}!`)).toBe('image.avif');
    expect(values.guessImageFilename('data:image/bmp;base64,AAAA', 'photo')).toBe('photo.bmp');
    expect(values.guessImageFilename('data:image/x-icon;base64,AAAA', 'icon')).toBe('icon.ico');
    expect(values.guessImageFilename('data:image/vnd.microsoft.icon;base64,AAAA', 'fav')).toBe('fav.ico');
    expect(values.guessImageFilename('data:image/svg+xml;base64,AAAA', 'vec')).toBe('vec.svg');
    expect(values.guessImageFilename('https://cdn.example.com/pic.avif?w=64', 'pic')).toBe('pic.avif');

    // Explicit type='image' validates through resolveMediaSrc and falls back to plain text on javascript: / svg data URIs.
    expect(values.renderSmartValue('javascript:alert(1)', 'avatar', 'k1', copy, t, { type: 'image' })).toBe('javascript:alert(1)');
    expect(values.renderSmartValue('data:image/svg+xml;base64,PHN2Zz4=', 'avatar', 'k2', copy, t, { type: 'image' })).toBe('data:image/svg+xml;base64,PHN2Zz4=');

    // Thumbnail padding stays on the 4px spacing scale (0.25rem / 4px, never 0.125rem / 2px).
    const validCell = values.renderSmartValue('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', 'qr', 'k3', copy, t, { type: 'image' }) as ElementNode;
    const rendered = renderChild(VALUES, 'ImagePreviewValue', validCell.props);
    const thumb = allNodes(rendered.tree()).find(node => node.type === 'img')!;
    expect((thumb.props?.style as { padding?: string })?.padding).toBe('0.25rem');

    // Cross-origin image download opens in new tab with noopener noreferrer; data URI uses link.download.
    const createdLinks: Array<Record<string, unknown>> = [];
    vi.stubGlobal('location', { href: 'https://console.test/p', origin: 'https://console.test' });
    vi.stubGlobal('document', {
      createElement: () => {
        const el: Record<string, unknown> = { style: {}, click: vi.fn(), remove: vi.fn() };
        createdLinks.push(el);
        return el;
      },
      body: { appendChild: vi.fn() },
    });

    values.triggerImageDownload('data:image/png;base64,AAAA', 'local.png');
    expect(createdLinks[0]).toMatchObject({ href: 'data:image/png;base64,AAAA', download: 'local.png' });
    expect(createdLinks[0]?.target).toBeUndefined();

    values.triggerImageDownload('https://cdn.other.test/pic.png', 'remote.png');
    expect(createdLinks[1]).toMatchObject({
      href: 'https://cdn.other.test/pic.png',
      target: '_blank',
      rel: 'noopener noreferrer',
    });
    expect(createdLinks[1]?.download).toBeUndefined();

    // javascript: must be ignored completely.
    values.triggerImageDownload('javascript:alert(1)', 'bad.png');
    expect(createdLinks).toHaveLength(2);
  });
});

describe('plugin page management upgrades (row edit forms, 「更多」 menu, empty actions, cron text)', () => {
  const MODEL = file('./model.ts');

  it('reads common cron shapes in plain words and leaves unknown ones raw', () => {
    const { describeCron, evaluateDeclarativeExpr } = createHookEnv().load(MODEL);
    expect(describeCron('0 */5 * * * *', 'zh-CN')).toBe('每 5 分钟');
    expect(describeCron('*/5 * * * *', 'en')).toBe('Every 5 minutes');
    expect(describeCron('0 30 8 * * *', 'zh-CN')).toBe('每天 08:30');
    expect(describeCron('0 0 9 * * 1', 'en')).toBe('Every Monday at 09:00');
    expect(describeCron('0 15 * * * *', 'zh-CN')).toBe('每小时第 15 分');
    // A step of hours at minute 30 is not 「每 2 小时」 on the hour: left raw.
    expect(describeCron('0 30 */2 * * *', 'zh-CN')).toBeUndefined();
    expect(describeCron('0 0 1 1 * *', 'zh-CN')).toBeUndefined();
    expect(describeCron('nonsense', 'zh-CN')).toBeUndefined();
    const t = (zh: string) => zh;
    expect(evaluateDeclarativeExpr({ $cron: 'pollCron' }, { pollCron: '0 */5 * * * *' }, 'zh-CN', t)).toBe('每 5 分钟');
    expect(evaluateDeclarativeExpr({ $cron: 'pollCron' }, { pollCron: '0 0 1 1 * *' }, 'zh-CN', t)).toBe('0 0 1 1 * *');
    expect(evaluateDeclarativeExpr({ $cron: 'pollCron' }, {}, 'zh-CN', t)).toBe('-');
  });

  it('keeps up to two header actions as buttons and moves the rest (but primary) into 「更多」', () => {
    const { splitHeaderActions } = createHookEnv().load(VIEW);
    const names = (r: { buttons: { name: string }[]; menu: { name: string }[] }) => ({ buttons: r.buttons.map(a => a.name), menu: r.menu.map(a => a.name) });
    expect(names(splitHeaderActions([{ name: 'a' }, { name: 'b' }]))).toEqual({ buttons: ['a', 'b'], menu: [] });
    expect(names(splitHeaderActions([{ name: 'add', variant: 'primary' }, { name: 'poll' }, { name: 'remove', variant: 'danger' }])))
      .toEqual({ buttons: ['add'], menu: ['poll', 'remove'] });
    expect(names(splitHeaderActions([{ name: 'a' }, { name: 'b' }, { name: 'c' }]))).toEqual({ buttons: ['a'], menu: ['b', 'c'] });
    expect(names(splitHeaderActions([{ name: 'a', overflow: true }, { name: 'b', variant: 'primary' }, { name: 'c', overflow: false }, { name: 'd' }])))
      .toEqual({ buttons: ['b', 'c'], menu: ['a', 'd'] });
  });

  it('renders the overflow menu, confirms a dangerous menu action and runs it', async () => {
    const view = await mountPage({
      title: 'RSS',
      actions: [
        { name: 'add', label: '添加订阅', variant: 'primary', modal: true, fields: [{ key: 'url', label: 'URL' }] },
        { name: 'poll', label: '立即轮询' },
        { name: 'clean', label: '清理缓存', variant: 'danger' },
      ],
    });
    const actions = allNodes(view.page().actions);
    expect(actions.some(node => node.props?.['data-modal-trigger'] === 'add')).toBe(true);
    const items = actions.filter(node => isComponent(node, 'DropdownMenuItem'));
    expect(items.map(node => node.props?.['data-menu-action'])).toEqual(['poll', 'clean']);
    expect(items[1]!.props?.variant).toBe('danger');
    // A safe menu action runs at once.
    (items[0]!.props!.onSelect as () => void)();
    await view.env.settle();
    expect(view.calls.some(call => call.type === 'plugin.root/demo.poll')).toBe(true);
    // A dangerous one asks first.
    (items[1]!.props!.onSelect as () => void)();
    view.env.rerender();
    const dialog = view.find('ConfirmDialog')!;
    expect(dialog.props).toMatchObject({ title: '确认清理缓存？', variant: 'destructive', open: true });
    expect(view.calls.some(call => call.type === 'plugin.root/demo.clean')).toBe(false);
    await (dialog.props!.onConfirm as () => Promise<void>)();
    await view.env.settle();
    expect(view.calls.some(call => call.type === 'plugin.root/demo.clean')).toBe(true);
    view.env.unmount();
  });

  it('opens a row edit form prefilled from the row and sends the row id with the edited values', async () => {
    const target = { endpoint: { adapter: 'qq', id: 'bot' }, kind: 'group', id: '42' };
    const view = await mountPage({
      title: 'RSS',
      sections: [{
        id: 'subs', items: 'rows', rowKey: 'id', columns: [{ key: 'feedTitle', label: '标题' }],
        rowActions: [
          {
            name: 'update', label: '编辑', fields: [
              { key: 'feedTitle', label: '标题', required: true },
              { key: 'conversation', label: '推送会话', type: 'conversation' },
            ],
          },
          { name: 'pause', label: '暂停', hidden: (row: Record<string, unknown>) => row.paused === true },
        ],
      }],
    }, { rows: [{ id: 's1', feedTitle: 'Zhin 博客', conversation: target, paused: true }] });
    const table = view.find('DataTable')!;
    const rowActions = table.props!.rowActions as { key: string; hidden?: (row: unknown, i: number) => boolean; confirm?: unknown; onExecute: (row: unknown, i: number) => unknown }[];
    const row = (table.props!.rows as unknown[])[0];
    expect(rowActions.find(a => a.key === 'pause')!.hidden!(row, 0)).toBe(true);
    // The table leaves a hidden action out.
    const tableEnv = renderChild(TABLE, 'DataTable', table.props);
    expect(allNodes(tableEnv.tree()).filter(node => isComponent(node, 'ActionButton')).map(node => node.props?.label)).toEqual(['编辑']);

    rowActions.find(a => a.key === 'update')!.onExecute(row, 0);
    view.env.rerender();
    const dialog = () => view.find('DialogContent', node => node.props?.['data-row-action-dialog'] === 'update');
    expect(dialog()).toBeDefined();
    const input = allNodes(dialog()!).find(node => isComponent(node, 'Input'))!;
    expect(input.props?.value).toBe('Zhin 博客');
    const picker = allNodes(dialog()!).find(node => isComponent(node, 'ConversationPicker'))!;
    expect(JSON.parse(String(picker.props?.value))).toEqual(target);

    // Clearing a required field keeps the dialog open with the error.
    (input.props!.onChange as (event: { target: { value: string } }) => void)({ target: { value: ' ' } });
    view.env.rerender();
    const submitButton = allNodes(dialog()!).find(node => isComponent(node, 'ActionButton'))!;
    expect(submitButton.props?.label).toBe('保存');
    // `primary` as a declared variant is the soft button; the solid one comes from the fallback.
    expect(submitButton.props!.variant).toBeUndefined();
    expect(submitButton.props!.fallbackVariant).toBe('primary');
    const submit = () => allNodes(dialog()!).find(node => isComponent(node, 'ActionButton'))!.props!.onRun as () => Promise<void>;
    await submit()();
    await view.env.settle();
    expect(textOf(dialog()!)).toContain('不能为空');
    expect(view.calls.some(call => call.type === 'plugin.root/demo.update')).toBe(false);

    (allNodes(dialog()!).find(node => isComponent(node, 'Input'))!.props!.onChange as (event: { target: { value: string } }) => void)({ target: { value: '新标题' } });
    view.env.rerender();
    await submit()();
    await view.env.settle();
    expect(view.calls.find(call => call.type === 'plugin.root/demo.update')?.data).toEqual({
      id: 's1', feedTitle: '新标题', conversation: JSON.stringify(target),
    });
    expect(dialog()).toBeUndefined();
    view.env.unmount();
  });

  it('offers a page action in an empty section and says when the list is cut short', async () => {
    const spec = {
      title: 'RSS',
      actions: [{ name: 'add', label: '添加订阅', variant: 'primary', modal: true, fields: [{ key: 'url', label: 'URL' }] }],
      sections: [{
        id: 'subs', items: 'rows', totalKey: 'total', columns: [{ key: 'url', label: 'URL' }],
        emptyText: '还没有订阅', emptyDescription: '也可以在聊天里发送 rss add', emptyAction: 'add',
      }],
    };
    const empty = await mountPage(spec, { rows: [], total: 0 });
    const block = empty.find('EmptyBlock')!;
    expect(block.props).toMatchObject({ title: '还没有订阅', description: '也可以在聊天里发送 rss add' });
    expect(allNodes(block.props!.action).some(node => node.props?.['data-modal-trigger'] === 'add')).toBe(true);
    expect(empty.nodes().some(node => node.props?.['data-truncated-hint'] !== undefined)).toBe(false);
    empty.env.unmount();

    const cut = await mountPage(spec, { rows: [{ id: '1', url: 'https://a' }, { id: '2', url: 'https://b' }], total: 120 });
    const hint = cut.nodes().find(node => node.props?.['data-truncated-hint'] !== undefined)!;
    expect(textOf(hint)).toBe('仅显示前 2 条，共 120 条');
    cut.env.unmount();
  });

  it('hands form values to onExecute, never pre-confirms a danger edit form, and skips inline-form empty actions', async () => {
    const seen: unknown[] = [];
    const view = await mountPage({
      title: 'RSS',
      actions: [{ name: 'inline', label: '内联表单', fields: [{ key: 'url', label: 'URL' }] }],
      sections: [
        {
          id: 'subs', items: 'rows', rowKey: 'id', columns: [{ key: 'title', label: '标题' }],
          rowActions: [{
            name: 'retarget', label: '改投递', variant: 'danger', fields: [{ key: 'title', label: '标题' }],
            onExecute: (_row: unknown, rk: string, _ctx: unknown, values: unknown) => { seen.push({ rk, values }); },
          }],
        },
        { id: 'empty', items: 'none', columns: [{ key: 'x', label: 'X' }], emptyAction: 'inline' },
      ],
    }, { rows: [{ id: 's1', title: '旧' }], none: [] });
    expect(view.find('EmptyBlock')!.props?.action).toBeUndefined();
    const table = view.find('DataTable')!;
    const tableEnv = renderChild(TABLE, 'DataTable', table.props);
    const button = allNodes(tableEnv.tree()).find(node => isComponent(node, 'ActionButton'))!;
    expect(button.props?.noConfirm).toBe(true);
    expect(allNodes(renderChild(KIT, 'ActionButton', { ...button.props, locale: 'zh-CN' }).tree()).some(node => isComponent(node, 'ConfirmDialog'))).toBe(false);
    (table.props!.rowActions as { onExecute: (row: unknown, i: number) => unknown }[])[0]!.onExecute((table.props!.rows as unknown[])[0], 0);
    view.env.rerender();
    const dialog = view.find('DialogContent', node => node.props?.['data-row-action-dialog'] === 'retarget')!;
    (allNodes(dialog).find(node => isComponent(node, 'Input'))!.props!.onChange as (event: { target: { value: string } }) => void)({ target: { value: '新' } });
    view.env.rerender();
    const submit = allNodes(view.find('DialogContent')!).find(node => isComponent(node, 'ActionButton'))!;
    await (submit.props!.onRun as () => Promise<void>)();
    await view.env.settle();
    expect(seen).toEqual([{ rk: 's1', values: { title: '新' } }]);
    view.env.unmount();
  });

  it('shows column labels for raw values while a badge keeps the raw value\'s tone, and keeps line breaks of text details', () => {
    stubHost(() => ({ data: {} }));
    const table = renderChild(TABLE, 'DataTable', {
      rows: [{ id: '1', health: 'failed' }],
      columns: [{ key: 'health', label: '状态', type: 'badge', toneMap: { failed: 'danger' }, labels: { failed: { zh: '抓取失败', en: 'Fetch failed' } } }],
      renderExpandedRow: () => '第一行\n第二行',
    });
    const badge = allNodes(table.tree()).find(node => isComponent(node, 'ToneBadge'))!;
    expect(badge.props).toMatchObject({ tone: 'danger' });
    expect(textOf(badge)).toBe('抓取失败');
    const toggle = allNodes(table.tree()).find(node => node.props?.['aria-expanded'] !== undefined)!;
    (toggle.props!.onClick as () => void)();
    table.rerender();
    const detail = allNodes(table.tree()).find(node => node.type === 'div' && (node.props?.style as { whiteSpace?: string } | undefined)?.whiteSpace === 'pre-line');
    expect(textOf(detail!)).toBe('第一行\n第二行');
  });

  it('prefills objects as JSON, keeps scalars and falls back to the default value', () => {
    const { rowFieldValue } = createHookEnv().load(VIEW);
    expect(rowFieldValue({ a: { x: 1 } }, { key: 'a', label: 'A' })).toBe('{"x":1}');
    expect(rowFieldValue({ a: 3 }, { key: 'a', label: 'A' })).toBe('3');
    expect(rowFieldValue({ a: false }, { key: 'a', label: 'A' })).toBe('false');
    expect(rowFieldValue({}, { key: 'a', label: 'A', defaultValue: 'd' })).toBe('d');
  });
});
