import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { allNodes, createHookEnv, isComponent, textOf } from '../../tests/hook-harness.js';
import type { AdapterConsoleStatus, AdapterConsoleLoginTask } from './types.js';

const file = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const text = textOf;
const all = allNodes;

type Handlers = { onClick: () => Promise<void> | void; disabled?: boolean; [key: string]: unknown };
type Confirm = { onConfirm: () => Promise<void> | void; beforeOpen?: () => boolean | void; disabled?: boolean; confirmLabel: string; message: string };

/** Run production hooks and event handlers; HTTP boundaries remain the actual remoteApi functions. */
function harness() {
  const env = createHookEnv();
  const page = env.load(file('./AdapterConsolePage.tsx'), ['AdapterConsoleSession', 'captureAdapterConsoleContext', 'runtimeLoginMatches', 'useAdapterConsoleModel', 'renderAdapterConsoleView']);
  const owner = env.load(file('../ui/plugin-id.ts'));
  const nodes = () => all(env.tree());
  const buttonNodes = () => nodes().filter(node => isComponent(node, 'Button'));
  const actionNodes = () => nodes().filter(node => isComponent(node, 'ActionButton'));
  const label = (node: { props?: Record<string, unknown> }) => text(node.props?.children).replace(/^← /u, '');
  return {
    exports: { ...page, resolveAdapterConsolePluginId: owner.resolveAdapterConsolePluginId },
    mount: env.mount, rerender: env.rerender, settle: env.settle, unmount: env.unmount, nodes,
    /** A console-ui Button, an ActionButton without confirmation, a ConfirmDialog's confirm, or the page's 刷新 (RefreshControl). */
    button(name: string): Handlers {
      const button = buttonNodes().find(node => label(node) === name);
      if (button) return button.props as Handlers;
      const action = actionNodes().find(node => node.props?.label === name);
      if (action) return { ...action.props, onClick: action.props!.onRun as () => Promise<void> } as Handlers;
      const dialog = nodes().find(node => isComponent(node, 'ConfirmDialog') && node.props?.confirmLabel === name);
      if (dialog) return { ...dialog.props, onClick: dialog.props!.onConfirm as () => Promise<void> } as Handlers;
      const page = nodes().find(node => isComponent(node, 'RendererPage'));
      const refresh = page?.props?.refresh as { onRefresh: () => Promise<void> } | undefined;
      if (name === '刷新' && refresh) return { onClick: refresh.onRefresh, refresh } as unknown as Handlers;
      throw new Error(`missing button ${name}: ${text(env.tree())}`);
    },
    /** An ActionButton that asks for confirmation (its dialog's confirm is `onConfirm`). */
    confirm(name: string) {
      const node = actionNodes().find(node => node.props?.label === name && node.props?.confirm);
      if (!node) throw new Error(`missing confirm button ${name}`);
      const props = node.props as { onRun: () => Promise<void>; beforeConfirm?: () => boolean; disabled?: boolean; confirmLabel: string; confirm: string };
      return { onConfirm: props.onRun, beforeOpen: props.beforeConfirm, disabled: props.disabled, confirmLabel: props.confirmLabel, message: props.confirm } as Confirm;
    },
    hasControl(labels: string[]) { return nodes().some(node => (isComponent(node, 'Button') && labels.includes(label(node)))
      || (isComponent(node, 'ActionButton') && labels.includes(String(node.props?.label)))
      || (isComponent(node, 'SwitchRow') && labels.includes(node.props?.checked ? '停止' : '启动'))); },
    /** The account's start / stop switch (the only start / stop control): `启动` flips an off switch on, `停止` an on switch off. */
    toggle(action: '启动' | '停止') {
      const node = nodes().find(node => isComponent(node, 'SwitchRow') && node.props?.checked === (action === '停止'));
      if (!node) throw new Error(`missing switch to ${action}: ${text(env.tree())}`);
      const props = node.props as { onCheckedChange: (value: boolean) => void; disabled?: boolean; checked: boolean; label: string };
      return { ...props, onChange: props.onCheckedChange, onClick: async () => { props.onCheckedChange(action === '启动'); } };
    },
    input(at: number) { return nodes().filter(node => isComponent(node, 'Input'))[at]!.props as { value: string; onChange: (e: { target: { value: string } }) => void }; },
    select(at: number) {
      const props = nodes().filter(node => isComponent(node, 'ChoiceSelect'))[at]!.props as { value: string; options: { value: string; disabled?: boolean }[]; onValueChange: (value: string) => void };
      return { ...props, onChange: (e: { target: { value: string } }) => props.onValueChange(e.target.value) };
    },
    load: env.load,
    text: () => text(env.tree()),
  };
}
const storage = () => { const map = new Map<string, string>(); return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => map.set(key, value), removeItem: (key: string) => map.delete(key) }; };
function status(): AdapterConsoleStatus {
  return { adapterKey: 'icqq', displayName: 'ICQQ', page: '/', fields: [{ key: 'password', required: true, env: true, secret: true }, { key: 'server', required: false, env: false, secret: false }], canAdd: true, canRemove: true, configStore: true, running: [], actions: [],
    configured: [{ id: '10001', instanceId: 'instance-old', values: { password: '••••••', server: 'old-server' } }],
    runtime: { adapterId: 'capability', generation: 4, revision: 2, needsMigration: false, canManage: true, canMigrate: false, canUpdate: true, canReplace: true, mutableFields: ['password', 'server'], identityFields: ['id'], endpoints: [{ instanceId: 'instance-old', canonicalId: 'canonical-old', endpointId: '10001', revision: 2, desiredEnabled: false, epoch: 5, incarnationId: 'incarnation-current', started: false, admitted: false }] } };
}
function fixture(initial = status(), tasks: AdapterConsoleLoginTask[] = [], startMode = '', props: Record<string, unknown> = {}) {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', storage()); vi.stubGlobal('sessionStorage', storage());
  vi.stubGlobal('location', { pathname: '/icqq', origin: 'https://host-a.test' });
  vi.stubGlobal('navigator', { languages: ['zh-CN'] });
  vi.stubGlobal('window', { location, confirm: vi.fn(() => true), dispatchEvent: vi.fn() });
  localStorage.setItem('zhin_api_base', 'https://host-a.test'); localStorage.setItem('zhin_api_token', 'synthetic-token');
  let view = structuredClone(initial), mode = startMode, finish: (() => void) | undefined, finishLogin: (() => void) | undefined, releaseStatus: (() => void) | undefined, statusFails = false, endpointsFail = startMode === 'endpoints-down';
  let hostEndpoints: unknown[] = [];
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>; calls.push({ url, body });
    const reply = (data: unknown, code = 200, errorCode?: string) => new Response(JSON.stringify(code === 200 ? { success: true, data } : { success: false, code: errorCode, error: 'safe synthetic error' }), { status: code, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/console/api/pages')) return Response.json({ pages: [{ owner: url.includes('host-b') ? 'plugin-b' : 'plugin-a', localName: 'index', source: 'adapters/icqq/pages/index/index.ts', route: '/icqq' }] });
    if (body.type === 'plugin.plugin-a.status' || body.type === 'plugin.plugin-b.status') {
      if (mode === 'slow-status') await new Promise<void>(resolve => { releaseStatus = resolve; });
      if (statusFails) return reply(undefined, 503, 'unavailable');
      return reply(structuredClone(view));
    }
    if (body.type === 'endpoint.list') return endpointsFail ? reply(undefined, 503, 'unavailable') : reply({ endpoints: structuredClone(hostEndpoints) });
    if (body.type === 'login.list') { const snapshot = structuredClone(tasks); if (mode === 'late-login') await new Promise<void>(resolve => { finishLogin = resolve; }); return reply({ tasks: snapshot }); }
    if (String(body.type).includes('.endpoint-')) {
      if (mode === 'late') await new Promise<void>(resolve => { finish = resolve; });
      if (mode === 'conflict' || (body.data as { expectedRevision: number | null }).expectedRevision !== view.runtime!.revision) return reply(undefined, 409, 'conflict');
      if (mode === 'rejected') return reply(undefined, 400, 'invalid_input');
      if (mode === 'unknown') return reply(undefined, 503, 'commit_unknown');
      const nextRev = view.runtime!.revision! + 1;
      const addedId = String(body.type).endsWith('.endpoint-add') ? String((body.data as { id?: string }).id ?? '') : '';
      const nextEndpoints = [
        ...view.runtime!.endpoints.map(endpoint => String(body.type).endsWith('.endpoint-stop') ? { ...endpoint, desiredEnabled: false } : endpoint),
        ...(addedId ? [{ instanceId: 'instance-new', canonicalId: 'canonical-new', endpointId: addedId, revision: nextRev, desiredEnabled: false, epoch: 1, incarnationId: 'inc-new', started: false, admitted: false }] : []),
      ];
      view = { ...view, runtime: { ...view.runtime!, revision: nextRev, needsMigration: false, endpoints: nextEndpoints } };
      return reply({ saved: true, restartRequired: false, runtime: view.runtime, execution: { status: 'pending' } });
    }
    if (body.type === 'endpoint.test') return reply({ connected: true, latencyMs: 18, message: 'OK' });
    return reply({});
  }));
  const h = harness(); const current = h.exports.captureAdapterConsoleContext!() as () => boolean;
  // `hosted`: one shared model, as inside `AdapterAccountsProvider`; the page then renders with `hostAccounts`.
  const hosted: { accounts?: Record<string, unknown> & { rows: Record<string, unknown>[] } } = {};
  if (props.hosted) h.mount(() => { const model = h.exports.useAdapterConsoleModel!({ adapterKey: 'icqq', isCurrent: current }) as { accounts: never }; hosted.accounts = model.accounts; return h.exports.renderAdapterConsoleView!(model, { embedded: true, hostAccounts: true }); });
  else h.mount(() => h.exports.AdapterConsoleSession!({ adapterKey: 'icqq', isCurrent: current, ...props }));
  return { h, calls, props, hosted, setMode(value: string) { mode = value; }, releaseStatus: () => releaseStatus?.(), failStatus(value: boolean) { statusFails = value; }, failEndpoints(value: boolean) { endpointsFail = value; }, setHostEndpoints(value: unknown[]) { hostEndpoints = value; }, finish: () => finish?.(), finishLogin: () => finishLogin?.(), replaceView(value: AdapterConsoleStatus) { view = value; }, writes: () => calls.filter(call => String(call.body.type).includes('.endpoint-')) };
}
afterEach(() => { delete (globalThis as Record<string, unknown>).__ZHIN_STANDALONE_PAGE_SHELL__; vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('shared runtime Adapter page production handlers', () => {
  it('uses exact instance, generation and revision for start/stop/remove without touching startup source', async () => {
    const f = fixture(); await f.h.settle();
    expect(f.h.text()).not.toContain('重启后生效');
    await f.h.toggle('启动').onClick(); await f.h.settle();
    expect(f.writes()[0]!.body).toMatchObject({ type: 'plugin.plugin-a.endpoint-start', data: { instanceId: 'instance-old', expectedGeneration: 4, expectedRevision: 2 } });
    expect(f.h.text()).toContain('已保存，操作进行中');
    const remove = f.h.confirm('删除'); expect(remove.confirmLabel).toBe('删除账号'); await remove.onConfirm(); await f.h.settle();
    expect(f.writes()[1]!.body).toMatchObject({ type: 'plugin.plugin-a.endpoint-remove', data: { instanceId: 'instance-old', expectedRevision: 3 } });
    expect(f.calls.some(call => /config|env/u.test(String(call.body.type)))).toBe(false); f.h.unmount();
  });

  it('adds a saved-only account using the captured CAS and clears the submitted credential draft', async () => {
    const f = fixture(); await f.h.settle(); await f.h.button('添加').onClick(); await f.h.settle();
    f.h.input(0).onChange({ target: { value: '10002' } }); await f.h.settle();
    f.h.input(1).onChange({ target: { value: 'synthetic-add-only' } }); await f.h.settle();
    f.h.input(2).onChange({ target: { value: 'new-server' } }); await f.h.settle();
    const save = f.h.nodes().filter(node => isComponent(node, 'Button') && text(node.props?.children) === '添加').at(-1)!.props!;
    await (save.onClick as () => Promise<void>)(); await f.h.settle();
    expect(f.writes()).toHaveLength(1); expect(f.writes()[0]!.body).toMatchObject({ type: 'plugin.plugin-a.endpoint-add', data: { id: '10002', values: { password: 'synthetic-add-only', server: 'new-server' }, expectedGeneration: 4, expectedRevision: 2 } });
    expect(f.h.text()).toContain('已保存，请手动启动'); expect(f.h.nodes().filter(node => isComponent(node, 'Input'))).toHaveLength(0); f.h.unmount();
  });

  it('lists legacy accounts and sends migration consent only after the user confirms this operation', async () => {
    const s = status(); s.runtime = { ...s.runtime!, needsMigration: true, canMigrate: true, revision: null };
    const f = fixture(s); await f.h.settle(); expect(f.h.text()).toContain('10001');
    await f.h.toggle('启动').onClick(); await f.h.settle(); expect(f.writes()).toHaveLength(0);
    expect(f.h.text()).toContain('确认迁移以下账号'); await f.h.button('确认迁移').onClick(); await f.h.settle();
    expect(f.writes()[0]!.body.data).toEqual({ instanceId: 'instance-old', expectedGeneration: 4, expectedRevision: null, confirmMigration: true }); f.h.unmount();
  });

  it.each(['conflict', 'unknown'])('blocks resubmission after %s until an explicit successful reread', async mode => {
    const f = fixture(); await f.h.settle(); f.setMode(mode);
    await f.h.toggle('启动').onClick(); await f.h.settle(); expect(f.writes()).toHaveLength(1); expect(f.h.toggle('启动').disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(6000); await f.h.settle(); expect(f.h.toggle('启动').disabled).toBe(true); expect(f.writes()).toHaveLength(1);
    f.setMode(''); await f.h.button('刷新').onClick(); await f.h.settle(); expect(f.h.toggle('启动').disabled).toBe(false); f.h.unmount();
  });

  it.each(['添加', '保存并立即启动'])('explains a rejected %s inside the add dialog, which covers the page notice, and recovers there', async action => {
    const f = fixture(); await f.h.settle(); await f.h.button('添加').onClick(); await f.h.settle();
    f.h.input(0).onChange({ target: { value: '10002' } }); await f.h.settle();
    f.h.input(1).onChange({ target: { value: 'synthetic-add-only' } }); await f.h.settle();
    const dialog = () => { const node = f.h.nodes().find(value => isComponent(value, 'DialogContent')); return node ? all(node) : []; };
    const submit = () => dialog().filter(node => isComponent(node, 'Button') && text(node.props?.children) === action).at(-1)!.props as Handlers;
    const alerts = () => dialog().filter(node => isComponent(node, 'NoticeBlock') && node.props?.tone === 'danger');
    expect(alerts()).toHaveLength(0);
    // Another session changed the accounts after the dialog opened.
    const changed = status(); changed.runtime = { ...changed.runtime!, revision: 9 }; f.replaceView(changed);
    await submit().onClick(); await f.h.settle();
    expect(alerts().map(node => text(node.props?.children))).toEqual(['账号清单已变化，请刷新后重新操作。']); expect(submit().disabled).toBe(true);
    const refresh = async () => { await ((alerts()[0]!.props!.actions as { props: Handlers }).props.onClick()); await f.h.settle(); };
    f.failStatus(true); await refresh();
    expect(text(alerts()[0]!.props?.children)).toContain('读取账号状态：Host 暂时无法响应'); expect(submit().disabled).toBe(true);
    f.failStatus(false); await refresh();
    expect(alerts()).toHaveLength(0); expect(submit().disabled).toBe(false); expect(f.h.input(0).value).toBe('10002');
    await submit().onClick(); await f.h.settle();
    expect(f.writes()[1]!.body).toMatchObject({ type: 'plugin.plugin-a.endpoint-add', data: { id: '10002', expectedRevision: 9 } });
    expect(dialog()).toHaveLength(0); f.h.unmount();
  });

  it('translates the Host reason for an account ID that is already taken', async () => {
    const f = fixture(); vi.stubGlobal('navigator', { languages: ['en-US'] }); f.h.unmount();
    const g = harness(); const current = g.exports.captureAdapterConsoleContext!() as () => boolean; const base = fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => String(init?.body ?? '').includes('.endpoint-start')
      ? new Response(JSON.stringify({ success: false, code: 'invalid_input', error: '账号 ID 已存在，请核对账号清单或换一个 ID' }), { status: 400, headers: { 'content-type': 'application/json' } }) : base(url, init)));
    g.mount(() => g.exports.AdapterConsoleSession!({ adapterKey: 'icqq', isCurrent: current })); await g.settle();
    await g.toggle('启动').onClick(); await g.settle();
    expect(g.text()).toContain('This account ID already exists. Check the account list or choose another ID.'); g.unmount();
  });

  it('explains a rejected save inside the edit dialog but not failures from before it opened', async () => {
    const f = fixture(); await f.h.settle(); f.setMode('rejected');
    const alerts = () => { const node = f.h.nodes().find(value => isComponent(value, 'DialogContent'));
      return (node ? all(node) : []).filter(value => isComponent(value, 'NoticeBlock') && value.props?.tone === 'danger').map(value => text(value.props?.children)); };
    await f.h.toggle('启动').onClick(); await f.h.settle(); expect(f.h.text()).toContain('safe synthetic error');
    await f.h.button('编辑').onClick(); await f.h.settle(); expect(alerts()).toEqual([]);
    f.h.input(2).onChange({ target: { value: 'new-server' } }); await f.h.settle();
    await f.h.button('保存').onClick(); await f.h.settle();
    expect(alerts()).toEqual(['safe synthetic error']); expect(f.h.button('保存').disabled).toBe(false);
    f.h.unmount();
  });

  it('edits a patch without masked credentials and allows replacing identity while reusing or rotating secrets', async () => {
    const f = fixture(); await f.h.settle(); await f.h.button('编辑').onClick(); await f.h.settle();
    expect((f.h.input(1) as unknown as { placeholder?: string }).placeholder).toBe('留空保持原值');
    f.h.input(2).onChange({ target: { value: 'new-server' } }); await f.h.settle();
    await f.h.button('保存').onClick(); await f.h.settle();
    expect(f.writes()[0]!.body).toMatchObject({ type: 'plugin.plugin-a.endpoint-update', data: { values: { server: 'new-server' }, instanceId: 'instance-old', expectedRevision: 2 } });
    // Replace id leaving saved secret blank: allowed so backend inherits the unchanged secret.
    await f.h.button('编辑').onClick(); await f.h.settle(); f.h.input(0).onChange({ target: { value: '10002' } }); await f.h.settle();
    const reuseReplace = f.h.confirm('保存'); expect(reuseReplace.confirmLabel).toBe('替换账号'); expect(reuseReplace.beforeOpen!()).toBe(true); await reuseReplace.onConfirm(); await f.h.settle();
    expect(f.writes()[1]!.body).toMatchObject({ type: 'plugin.plugin-a.endpoint-replace', data: { id: '10002', instanceId: 'instance-old', values: { server: 'old-server' }, expectedRevision: 3 } });
    expect((f.writes()[1]!.body.data as { values: Record<string, string> }).values).not.toHaveProperty('password');
    expect(f.h.text()).toContain('已保存，请手动启动');
    // Replace with a fresh secret sends the new value.
    await f.h.button('编辑').onClick(); await f.h.settle(); f.h.input(0).onChange({ target: { value: '10003' } }); await f.h.settle();
    f.h.input(1).onChange({ target: { value: 'synthetic-replacement-only' } }); await f.h.settle();
    const rotatedReplace = f.h.confirm('保存'); expect(rotatedReplace.beforeOpen!()).toBe(true); await rotatedReplace.onConfirm(); await f.h.settle();
    expect(f.writes()[2]!.body).toMatchObject({ type: 'plugin.plugin-a.endpoint-replace', data: { id: '10003', instanceId: 'instance-old', values: { password: 'synthetic-replacement-only', server: 'old-server' }, expectedRevision: 4 } });
    f.h.unmount();
  });

  it('surfaces exact backend mutation error messages without locking out buttons on ordinary errors', async () => {
    const f = fixture(); await f.h.settle();
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (String(body.type).endsWith('.endpoint-add')) {
        return new Response(JSON.stringify({ success: false, code: 'invalid_input', error: 'Environment variable SLACK_TOKEN referenced by "token" is not set' }), { status: 400, headers: { 'content-type': 'application/json' } });
      }
      if (String(body.type).endsWith('.endpoint-start')) {
        return new Response(JSON.stringify({ success: false, code: 'unsupported', error: '该平台暂不支持只换密钥，请使用替换账号' }), { status: 400, headers: { 'content-type': 'application/json' } });
      }
      return Response.json({ success: true, data: {} });
    }));
    await f.h.button('添加').onClick(); await f.h.settle();
    expect(f.h.text()).toContain('可直接保存并立即启动，或仅保存配置稍后手动启动。');
    expect(f.h.text()).not.toContain('保存后请手动启动账号。');
    f.h.input(0).onChange({ target: { value: '10002' } }); await f.h.settle();
    f.h.input(1).onChange({ target: { value: '${SLACK_TOKEN}' } }); await f.h.settle();
    const save = f.h.nodes().filter(node => isComponent(node, 'Button') && text(node.props?.children) === '添加').at(-1)!.props!;
    await (save.onClick as () => Promise<void>)(); await f.h.settle();
    expect(f.h.text()).toContain('Environment variable SLACK_TOKEN referenced by "token" is not set');
    expect(f.h.toggle('启动').disabled).toBe(false);

    await f.h.toggle('启动').onClick(); await f.h.settle();
    expect(f.h.text()).toContain('该平台暂不支持只换密钥，请使用替换账号');
    expect(f.h.toggle('启动').disabled).toBe(false);
    f.h.unmount();
  });

  it('pre-fills and renders non-secret env fields as plain text in edit mode', async () => {
    const s = status();
    s.fields = [
      { key: 'corpId', required: true, env: true, secret: false },
      { key: 'token', required: true, env: true, secret: true },
    ];
    s.configured = [{ id: '10001', instanceId: 'instance-old', values: { corpId: 'ww123456', token: '••••••' } }];
    s.runtime = { ...s.runtime!, mutableFields: ['corpId', 'token'] };
    const f = fixture(s); await f.h.settle();
    await f.h.button('编辑').onClick(); await f.h.settle();
    const corpInput = f.h.input(1) as unknown as { value: string; type?: string };
    const tokenInput = f.h.input(2) as unknown as { value: string; type?: string; placeholder?: string };
    expect(corpInput.value).toBe('ww123456');
    expect(corpInput.type).toBe('text');
    expect(tokenInput.value).toBe('');
    expect(tokenInput.type).toBe('password');
    expect(tokenInput.placeholder).toBe('留空保持原值');
    f.h.unmount();
  });

  it('binds login actions to the exact live canonical/instance/epoch and hides stale or unbound runtime tasks', async () => {
    const base = { id: 'task', adapter: 'icqq', endpointKey: '10001', type: 'qrcode', payload: {}, createdAt: 1 };
    const identity = { canonicalId: 'canonical-old', instanceId: 'instance-old', epoch: 5, incarnationId: 'incarnation-current' };
    const enabled = status(); enabled.runtime = { ...enabled.runtime!, endpoints: enabled.runtime!.endpoints.map(endpoint => ({ ...endpoint, desiredEnabled: true })) };
    const f = fixture(enabled, [{ ...base, id: 'live', endpointIdentity: identity }, { ...base, id: 'old-epoch', endpointIdentity: { ...identity, epoch: 4 } }, { ...base, id: 'recreated', endpointIdentity: { ...identity, instanceId: 'different' } }, { ...base, id: 'old-incarnation', endpointIdentity: { ...identity, incarnationId: 'incarnation-previous' } }, { ...base, id: 'unbound' }]);
    await f.h.settle(); expect(f.h.nodes().filter(node => isComponent(node, 'Button') && text(node.props?.children) === '已扫码，继续')).toHaveLength(1);
    await f.h.button('已扫码，继续').onClick(); await f.h.settle();
    expect(f.calls.find(call => call.body.type === 'login.submit')!.body).toMatchObject({ taskId: 'live', endpointIdentity: identity }); f.h.unmount();
  });

  it('hides a matching late login after stop and blocks both stale submit and cancel callbacks', async () => {
    const enabled = status(); enabled.runtime = { ...enabled.runtime!, endpoints: enabled.runtime!.endpoints.map(endpoint => ({ ...endpoint, desiredEnabled: true, started: false, admitted: false })) };
    const task = { id: 'old-live', adapter: 'icqq', endpointKey: '10001', type: 'qrcode', payload: { message: 'MATCHED LOGIN BEFORE STOP' }, createdAt: 1,
      endpointIdentity: { canonicalId: 'canonical-old', instanceId: 'instance-old', epoch: 5, incarnationId: 'incarnation-current' } };
    const f = fixture(enabled, [task]); await f.h.settle(); expect(f.h.text()).toContain('MATCHED LOGIN BEFORE STOP');
    const staleSubmit = f.h.button('已扫码，继续').onClick, staleCancel = f.h.button('取消').onClick;
    f.setMode('late-login'); const stopped = f.h.toggle('停止').onClick(); await f.h.settle();
    expect(f.writes()[0]!.body.type).toBe('plugin.plugin-a.endpoint-stop');
    expect(f.h.text()).not.toContain('MATCHED LOGIN BEFORE STOP');
    f.setMode(''); f.finishLogin(); await stopped; await f.h.settle();
    expect(f.h.text()).not.toContain('MATCHED LOGIN BEFORE STOP');
    await staleSubmit(); await staleCancel(); await f.h.settle();
    expect(f.calls.filter(call => call.body.type === 'login.submit' || call.body.type === 'login.cancel')).toHaveLength(0); f.h.unmount();
  });

  it.each([
    ['add', '保存'], ['update', '保存'], ['start', '启动'], ['stop', '停止'], ['remove', '删除'], ['replace', '替换'],
  ] as const)('uses human action labels and safe failure text for %s without exposing raw execution codes', async (action, label) => {
    const s = status(), execution = { instanceId: 'instance-old', action, revision: 2, status: 'failed' as const, code: 'opaque_internal_failure' };
    s.runtime = { ...s.runtime!, lastMutation: execution, endpoints: s.runtime!.endpoints.map(endpoint => ({ ...endpoint, execution })) };
    const f = fixture(s); await f.h.settle(); expect(f.h.text()).toContain(`最近操作：${label}`); expect(f.h.text()).toContain(`${label}失败`);
    expect(f.h.text()).not.toContain('opaque_internal_failure'); expect(f.h.text()).not.toContain(`最近操作：${action}`); f.h.unmount();
  });

  it('shows unfinished cleanup as plain closure failure without displaying the diagnostic code', async () => {
    const s = status(), execution = { instanceId: 'instance-old', action: 'stop' as const, revision: 2, status: 'failed' as const, code: 'endpoint_cleanup_failed' };
    s.runtime = { ...s.runtime!, lastMutation: execution, endpoints: s.runtime!.endpoints.map(endpoint => ({ ...endpoint, execution, retiring: true })) };
    const f = fixture(s); await f.h.settle(); expect(f.h.text()).toContain('关闭未完成'); expect(f.h.text()).not.toContain('endpoint_cleanup_failed'); f.h.unmount();
  });

  it('does not apply a late operation or let an old callback send to another Host/auth context', async () => {
    const f = fixture(); await f.h.settle(); const oldStart = f.h.toggle('启动').onClick; f.setMode('late'); const pending = oldStart(); await f.h.settle();
    localStorage.setItem('zhin_api_base', 'https://host-b.test'); f.finish(); await pending; await f.h.settle(); expect(f.h.text()).not.toContain('已保存，操作进行中');
    await oldStart(); expect(f.writes()).toHaveLength(1);
    expect(await f.h.exports.resolveAdapterConsolePluginId!('icqq')).toBe('plugin-b');
    localStorage.setItem('zhin_api_base', 'https://host-a.test'); expect(await f.h.exports.resolveAdapterConsolePluginId!('icqq')).toBe('plugin-a'); f.h.unmount();
  });

  it('resolves adapter console owner from npm adapter-*/pages sources as well as workspace adapters/*/pages', async () => {
    const f = fixture(); await f.h.settle();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).endsWith('/console/api/pages')) {
        return Response.json({ pages: [
          { owner: 'root/icqq', localName: 'index', source: 'node_modules/@zhin.js/adapter-icqq/pages/index/index.ts', route: '/icqq' },
          { owner: 'root/qq', localName: 'index', source: 'node_modules/@zhin.js/adapter-qq/pages/index.tsx', route: '/qq' },
        ] });
      }
      return Response.json({ success: true, data: {} });
    }));
    expect(await f.h.exports.resolveAdapterConsolePluginId!('icqq')).toBe('root/icqq');
    expect(await f.h.exports.resolveAdapterConsolePluginId!('qq')).toBe('root/qq');
    f.h.unmount();
  });

  it('keeps retiring accounts read-only and disables migration actions for nonoperators', async () => {
    const s = status(); s.runtime = { ...s.runtime!, needsMigration: true, canMigrate: false, endpoints: s.runtime!.endpoints.map(value => ({ ...value, retiring: true })) };
    const f = fixture(s); await f.h.settle(); expect(f.h.text()).toContain('正在关闭'); expect(f.h.text()).toContain('首次迁移需要管理员确认');
    expect(f.h.hasControl(['编辑', '启动', '删除'])).toBe(false); f.h.unmount();
  });

  it('keeps an open edit bound to its original revision rather than rebasing it during polling', async () => {
    const f = fixture(); await f.h.settle(); await f.h.button('编辑').onClick(); await f.h.settle();
    const changed = status(); changed.runtime = { ...changed.runtime!, revision: 9 }; f.replaceView(changed);
    await vi.advanceTimersByTimeAsync(6000); await f.h.settle();
    f.h.input(2).onChange({ target: { value: 'draft-after-external-change' } }); await f.h.settle();
    await f.h.button('保存').onClick(); await f.h.settle();
    expect(f.writes()[0]!.body.data).toMatchObject({ expectedRevision: 2, values: { server: 'draft-after-external-change' } });
    expect(f.h.text()).toContain('账号清单已变化'); expect(f.h.input(2).value).toBe('draft-after-external-change'); f.h.unmount();
  });

  it('disables persistence mutations without storage while preserving exact canonical connection testing', async () => {
    const s = status(); s.runtime = { ...s.runtime!, canManage: false, canUpdate: false, canReplace: false, endpoints: s.runtime!.endpoints.map(value => ({ ...value, started: true })) };
    const f = fixture(s); await f.h.settle(); expect(f.h.toggle('启动').disabled).toBe(true); expect(f.h.button('添加').disabled).toBe(true);
    await f.h.button('测试连接').onClick(); await f.h.settle();
    expect(f.calls.find(call => call.body.type === 'endpoint.test')!.body).toMatchObject({ endpointKey: 'canonical-old' }); expect(f.writes()).toHaveLength(0); f.h.unmount();
  });

  it('shows configured accounts read-only without a runtime directory even if obsolete flags offer writes', async () => {
    const s = status(); delete s.runtime;
    const f = fixture(s); await f.h.settle();
    expect(f.h.text()).toContain('10001'); expect(f.h.text()).toContain('old-server');
    expect(f.h.text()).toContain('当前环境只能查看');
    expect(f.h.text()).not.toMatch(/重启后生效|写入配置后|\.env/u);
    expect(f.h.hasControl(['添加', '删除', '编辑', '保存', '启动', '停止'])).toBe(false);
    expect(f.writes()).toHaveLength(0); f.h.unmount();
  });

  it('hides login controls and rejects captured submit/cancel handlers after its runtime disappears', async () => {
    const base = status();
    const identity = { canonicalId: 'canonical-old', instanceId: 'instance-old', epoch: 5, incarnationId: 'incarnation-current' };
    const live = { ...base, runtime: { ...base.runtime!, endpoints: base.runtime!.endpoints.map(endpoint => ({ ...endpoint, desiredEnabled: true })) } };
    const f = fixture(live, [{ id: 'task', adapter: 'icqq', endpointKey: '10001', type: 'qrcode', payload: {}, createdAt: 1, endpointIdentity: identity }]);
    await f.h.settle(); const submit = f.h.button('已扫码，继续'), cancel = f.h.button('取消');
    f.replaceView({ ...base, runtime: undefined }); await f.h.button('刷新').onClick(); await f.h.settle();
    expect(f.h.text()).not.toContain('登录待办');
    await submit.onClick(); await cancel.onClick(); await f.h.settle();
    expect(f.calls.some(call => call.body.type === 'login.submit' || call.body.type === 'login.cancel')).toBe(false);
    f.h.unmount();
  });

  it('keeps ordinary custom actions available without runtime while rejecting custom account mutations', async () => {
    const s = { ...status(), runtime: undefined, actions: [
      { name: 'inspect', label: '查看平台资料', fields: [], options: [] },
      { name: 'save-account', label: '保存平台账号', accountMutation: true, fields: [], options: [] },
    ] };
    const f = fixture(s); await f.h.settle();
    expect(f.h.button('保存平台账号').disabled).toBe(true);
    await f.h.button('保存平台账号').onClick(); await f.h.settle();
    expect(f.calls.some(call => call.body.type === 'plugin.plugin-a.save-account')).toBe(false);
    await f.h.button('查看平台资料').onClick(); await f.h.settle();
    expect(f.calls.find(call => call.body.type === 'plugin.plugin-a.inspect')!.body.data).toEqual({});
    expect(f.writes()).toHaveLength(0); f.h.unmount();
  });

  it('captures custom account mutation CAS and requests migration consent before invoking its handler', async () => {
    const base = status();
    const f = fixture({ ...base, runtime: { ...base.runtime!, needsMigration: true, canMigrate: true, revision: null },
      actions: [{ name: 'save-account', label: '保存平台账号', accountMutation: true, fields: [], options: [] }] });
    await f.h.settle(); await f.h.button('保存平台账号').onClick(); await f.h.settle();
    expect(f.calls.some(call => call.body.type === 'plugin.plugin-a.save-account')).toBe(false);
    expect(f.h.text()).toContain('确认迁移以下账号');
    await f.h.button('确认迁移').onClick(); await f.h.settle();
    expect(f.calls.find(call => call.body.type === 'plugin.plugin-a.save-account')!.body.data).toEqual({ expectedGeneration: 4, expectedRevision: null, confirmMigration: true });
    f.h.unmount();
  });

  it('does not resubmit an unchanged masked nonsecret URL while editing nested number and boolean fields', async () => {
    const base = status();
    const f = fixture({ ...base, fields: [...base.fields,
      { key: 'url', type: 'string', required: false, env: false, secret: false },
      { key: 'proxy.port', type: 'number', required: false, env: false, secret: false },
      { key: 'enabled', type: 'boolean', required: false, env: false, secret: false },
    ], configured: [{ ...base.configured[0]!, values: { ...base.configured[0]!.values, url: '••••••', 'proxy.port': '1080', enabled: 'false' } }],
    runtime: { ...base.runtime!, mutableFields: [...base.runtime!.mutableFields, 'url', 'proxy.port', 'enabled'] } });
    await f.h.settle(); await f.h.button('编辑').onClick(); await f.h.settle();
    expect(f.h.input(3).value).toBe('••••••'); expect(f.h.input(4).value).toBe('1080'); expect(f.h.select(0).value).toBe('false');
    expect(f.h.select(0).options.find(option => option.value === '')?.disabled).toBe(true);
    expect(f.h.nodes().filter(node => isComponent(node, 'Input'))[4]!.props!.type).toBe('number');
    f.h.input(4).onChange({ target: { value: '1081' } }); await f.h.settle(); f.h.select(0).onChange({ target: { value: 'true' } }); await f.h.settle();
    await f.h.button('保存').onClick(); await f.h.settle();
    expect(f.writes()[0]!.body.data).toEqual({ instanceId: 'instance-old', expectedGeneration: 4, expectedRevision: 2, values: { 'proxy.port': '1081', enabled: 'true' } });
    expect(JSON.stringify(f.writes())).not.toContain('••••••'); f.h.unmount();
  });

  it('keeps credentials behind a native disclosure and exposes an accessible account editor', async () => {
    const f = fixture(); await f.h.settle();
    const disclosure = f.h.nodes().find(node => isComponent(node, 'Disclosure'));
    expect(disclosure).toBeDefined(); expect(disclosure!.props?.defaultOpen).toBeUndefined();
    expect(f.h.nodes().find(node => node.type === 'nav')?.props?.['aria-label']).toBe('页面导航');
    await f.h.button('编辑').onClick(); await f.h.settle();
    expect(f.h.nodes().find(node => isComponent(node, 'FormField'))?.props).toMatchObject({ label: '账号 ID' });
    expect(f.h.nodes().some(node => node.props?.autoFocus !== undefined)).toBe(false);
    f.h.unmount();
  });

  it('clears cancelled add-account credentials before reopening the form', async () => {
    const f = fixture(); await f.h.settle(); await f.h.button('添加').onClick(); await f.h.settle();
    f.h.input(1).onChange({ target: { value: 'synthetic-cancelled-draft' } }); await f.h.settle();
    expect(f.h.nodes().find(node => node.props?.['aria-controls'] === 'adapter-add-account')?.props?.['aria-expanded']).toBe(true);
    await f.h.button('取消').onClick(); await f.h.settle();
    await f.h.button('添加').onClick(); await f.h.settle();
    expect(f.h.input(1).value).toBe(''); expect(f.writes()).toHaveLength(0); f.h.unmount();
  });

  it('keeps an expired verification visible with guidance but disables submission', async () => {
    const s = status(); s.runtime = { ...s.runtime!, endpoints: s.runtime!.endpoints.map(endpoint => ({ ...endpoint, desiredEnabled: true })) };
    const f = fixture(s, [{ id: 'expired', adapter: 'icqq', endpointKey: '10001', type: 'qrcode', payload: {}, createdAt: 1, expiresAt: Date.now() - 1,
      endpointIdentity: { canonicalId: 'canonical-old', instanceId: 'instance-old', epoch: 5, incarnationId: 'incarnation-current' } }]);
    await f.h.settle(); expect(f.h.text()).toContain('验证已过期'); expect(f.h.button('已扫码，继续').disabled).toBe(true);
    expect(f.calls.some(call => call.body.type === 'login.submit')).toBe(false); f.h.unmount();
  });
});

describe('loading and failure states (ICQQ page regressions)', () => {
  const icqqEndpoint = { id: 'canon-1', endpoint: { id: 'canon-1', adapter: 'icqq' }, name: '8596238', adapter: 'icqq', connected: true, status: 'online', transportState: 'open' };

  it('shows only a loading state until status arrives: no read-only/legacy copy, no running list, no raw adapter key as the title', async () => {
    const s = status(); delete s.runtime;
    const f = fixture(s, [], 'slow-status'); f.setHostEndpoints([icqqEndpoint]);
    await f.h.settle(); await f.h.settle();
    const loading = f.h.text();
    expect(f.h.nodes().some(node => isComponent(node, 'LoadingBlock'))).toBe(true);
    expect(loading).not.toContain('配置里还没有');
    expect(loading).not.toContain('当前环境只能查看');
    expect(loading).not.toContain('运行中的连接');
    expect(loading).not.toContain('icqq');
    expect(loading).toContain('适配器 Console');
    f.setMode(''); f.releaseStatus(); await f.h.settle();
    expect(f.h.text()).not.toContain('加载中…');
    expect(f.h.text()).toContain('ICQQ');
    expect(f.h.text()).toContain('10001'); f.h.unmount();
  });

  it('reports a failed status read as an error with retry instead of an empty configuration', async () => {
    const f = fixture(); f.failStatus(true); await f.h.settle();
    const text = f.h.text();
    expect(text).toContain('无法读取账号状态'); expect(text).toContain('Host 暂时无法响应');
    expect(text).not.toContain('配置里还没有'); expect(text).not.toContain('加载中…');
    const retry = f.h.nodes().find(node => isComponent(node, 'ErrorBlock') && String(node.props?.message).includes('无法读取账号状态'))!.props as { onRetry: () => void; details: string };
    expect(retry.details).toContain('unavailable');
    f.failStatus(false); retry.onRetry(); await f.h.settle();
    expect(f.h.text()).toContain('10001'); expect(f.h.text()).not.toContain('无法读取账号状态'); f.h.unmount();
  });

  it('keeps showing the last good account list as stale when a poll fails, with a separate error for the connection list', async () => {
    const f = fixture(); await f.h.settle(); expect(f.h.text()).toContain('10001');
    // Auto-refresh ticks come from the RefreshControl (the shell's or the inline header's).
    const tick = async () => { await (f.h.nodes().find(node => isComponent(node, 'RendererPage'))!.props!.refresh as { onAutoRefresh: () => Promise<unknown> }).onAutoRefresh(); await f.h.settle(); };
    const stale = () => f.h.nodes().filter(node => isComponent(node, 'NoticeBlock') && node.props?.tone === 'warning' && /读取(账号|连接)状态：/u.test(textOf(node.props?.children)));
    f.failStatus(true); f.failEndpoints(true);
    await tick();
    const text = f.h.text();
    expect(text).toContain('10001');
    expect(stale().length).toBeGreaterThanOrEqual(1);
    expect(text).toContain('读取账号状态：Host 暂时无法响应');
    expect(text).toContain('读取连接状态：safe synthetic error');
    f.failStatus(false); f.failEndpoints(false);
    await tick();
    expect(stale()).toHaveLength(0); f.h.unmount();
  });

  it('shows unknown, not offline, while the connection list is unavailable', async () => {
    const s = status(); s.runtime = { ...s.runtime!, endpoints: s.runtime!.endpoints.map(value => ({ ...value, desiredEnabled: true })) };
    const f = fixture(s, [], 'endpoints-down'); await f.h.settle();
    expect(f.h.text()).toContain('状态未知'); expect(f.h.text()).not.toContain('离线');
    expect(f.h.text()).toContain('读取连接状态'); f.h.unmount();
  });

  it('does not claim nothing is configured when the adapter has running connections but no account list', async () => {
    const s = status(); delete s.runtime; s.configured = []; s.running = [{ id: '8596238' }];
    const f = fixture(s); await f.h.settle();
    expect(f.h.text()).not.toContain('配置里还没有'); expect(f.h.text()).toContain('此适配器没有提供账号清单'); f.h.unmount();
  });

  it('never auto-dismisses an error notice but clears a success notice after 8s', async () => {
    const f = fixture(); await f.h.settle(); f.setMode('conflict');
    await f.h.toggle('启动').onClick(); await f.h.settle();
    expect(f.h.text()).toContain('账号清单已变化');
    await vi.advanceTimersByTimeAsync(20_000); expect(f.h.text()).toContain('账号清单已变化'); f.h.unmount();
    const g = fixture(); await g.h.settle(); await g.h.toggle('启动').onClick(); await g.h.settle();
    expect(g.h.text()).toContain('已保存，操作进行中'); await vi.advanceTimersByTimeAsync(8_100); await g.h.settle();
    expect(g.h.text()).not.toContain('已保存，操作进行中'); g.h.unmount();
  });

  it('keeps per-action busy state local: a slow start leaves test-connection and refresh usable', async () => {
    const s = status(); s.runtime = { ...s.runtime!, endpoints: s.runtime!.endpoints.map(value => ({ ...value, started: true })) };
    const f = fixture(s); await f.h.settle(); f.setMode('late');
    const starting = f.h.toggle('启动').onClick(); await f.h.settle();
    expect(f.h.toggle('启动').disabled).toBe(true);
    expect(f.h.button('测试连接').disabled).toBeFalsy(); expect(f.h.button('刷新').disabled).toBeFalsy();
    expect(f.h.button('编辑').disabled).toBe(true);
    f.finish(); await starting; await f.h.settle(); f.h.unmount();
  });

  it('shows the countdown as a <time> and announces only near expiry', async () => {
    const s = status(); s.runtime = { ...s.runtime!, endpoints: s.runtime!.endpoints.map(endpoint => ({ ...endpoint, desiredEnabled: true })) };
    const identity = { canonicalId: 'canonical-old', instanceId: 'instance-old', epoch: 5, incarnationId: 'incarnation-current' };
    const f = fixture(s, [{ id: 'q', adapter: 'icqq', endpointKey: '10001', type: 'qrcode', payload: { image: 'data:image/png;base64,AAAA' }, createdAt: 1, expiresAt: Date.now() + 60_000, endpointIdentity: identity }]);
    await f.h.settle();
    const nodes = f.h.nodes();
    expect(nodes.find(node => node.type === 'time')?.props?.dateTime).toMatch(/^PT\d+S$/u);
    expect(nodes.find(node => isComponent(node, 'MediaPreview'))?.props?.alt).toContain('二维码');
    expect(f.h.text()).not.toContain('即将过期');
    await vi.advanceTimersByTimeAsync(55_000); await f.h.settle();
    expect(f.h.text()).toContain('验证即将过期'); f.h.unmount();
  });
});

describe('platform-tailored onboarding wizards & interactive login workbench', () => {
  it('supports one-step save-and-start (保存并立即启动) chaining endpoint-add then endpoint-start with updated revision', async () => {
    const f = fixture();
    await f.h.settle();
    await f.h.button('添加').onClick();
    await f.h.settle();
    f.h.input(0).onChange({ target: { value: '10002' } });
    await f.h.settle();
    f.h.input(1).onChange({ target: { value: 's3cr3t' } });
    await f.h.settle();
    await f.h.button('保存并立即启动').onClick();
    await f.h.settle();

    const addCall = f.calls.find(c => c.body.type === 'plugin.plugin-a.endpoint-add');
    const startCall = f.calls.find(c => c.body.type === 'plugin.plugin-a.endpoint-start');
    expect(addCall?.body.data).toMatchObject({
      id: '10002',
      values: { password: 's3cr3t' },
      expectedGeneration: 4,
      expectedRevision: 2,
    });
    expect(startCall?.body.data).toMatchObject({
      instanceId: 'instance-new',
      expectedGeneration: 4,
      expectedRevision: 3,
    });
    expect(f.h.text()).toContain('已保存并启动账号。');
    f.h.unmount();
  });

  it('applies platform presets, connection mode callback URL preview, and email sender-to-IMAP sync while sanitizing undeclared or empty fields', async () => {
    // 1. NapCat reverse-WS callback URL preview & sanitizeAddValues
    const napcatStatus: AdapterConsoleStatus = {
      ...status(),
      adapterKey: 'napcat',
      displayName: 'NapCat',
      fields: [
        { key: 'url', type: 'string', required: false },
        { key: 'path', type: 'string', required: false },
        { key: 'access_token', type: 'string', required: false, secret: true },
      ],
    };
    const fNap = fixture(napcatStatus);
    await fNap.h.settle();
    await fNap.h.button('添加').onClick();
    await fNap.h.settle();
    const modes = fNap.h.nodes().find(node => isComponent(node, 'RadioChoices') && node.props?.['aria-label'] === '连接模式')!;
    const reverseWs = (modes.props!.options as { value: string; label: string }[]).find(option => option.label.includes('反向 WebSocket'));
    expect(reverseWs).toBeDefined();
    (modes.props!.onValueChange as (value: string) => void)(reverseWs!.value);
    await fNap.h.settle();
    expect(fNap.h.text()).toContain('wss://host-a.test/');
    expect(fNap.h.text()).toContain('/napcat');
    const genSecretBtn = fNap.h.nodes().find(
      node => isComponent(node, 'Button') && text(node.props?.children).includes('生成随机密钥'),
    );
    expect(genSecretBtn).toBeDefined();
    await genSecretBtn!.props.onClick();
    await fNap.h.settle();
    const generatedSecret = String(
      fNap.h
        .nodes()
        .filter(node => isComponent(node, 'Input'))
        .map(node => String(node.props?.value ?? ''))
        .find(val => val.length === 32) ?? '',
    );
    expect(generatedSecret.length).toBe(32);

    fNap.h.input(0).onChange({ target: { value: 'napcat-1' } });
    await fNap.h.settle();
    await fNap.h.button('保存并立即启动').onClick();
    await fNap.h.settle();
    const napAddCall = fNap.calls.find(c => c.body.type === 'plugin.plugin-a.endpoint-add');
    expect(napAddCall?.body.data).toMatchObject({
      id: 'napcat-1',
      values: { path: '/napcat', access_token: generatedSecret },
    });
    expect((napAddCall?.body.data as { values: Record<string, string> }).values).not.toHaveProperty('url');
    expect((napAddCall?.body.data as { values: Record<string, string> }).values).not.toHaveProperty('http_url');
    fNap.h.unmount();

    // 2. Email preset + 1-click sender-to-IMAP sync
    const emailStatus: AdapterConsoleStatus = {
      ...status(),
      adapterKey: 'email',
      displayName: 'Email',
      fields: [
        { key: 'smtp.host', type: 'string', required: true },
        { key: 'smtp.auth.user', type: 'string', required: true },
        { key: 'imap.user', type: 'string', required: true },
      ],
    };
    const fEmail = fixture(emailStatus);
    await fEmail.h.settle();
    await fEmail.h.button('添加').onClick();
    await fEmail.h.settle();
    const qqMailPreset = fEmail.h.nodes().find(
      node => isComponent(node, 'Button') && text(node.props?.children).includes('QQ 邮箱'),
    );
    expect(qqMailPreset).toBeDefined();
    await qqMailPreset!.props.onClick();
    await fEmail.h.settle();
    const emailInputs = () => fEmail.h.nodes().filter(node => isComponent(node, 'Input'));
    expect(emailInputs().some(n => n.props?.value === 'smtp.qq.com')).toBe(true);

    fEmail.h.input(1).onChange({ target: { value: 'bot@qq.com' } });
    await fEmail.h.settle();
    const syncBtn = fEmail.h.nodes().find(
      node => isComponent(node, 'Button') && text(node.props?.children).includes('将发件账号同步至收件账号'),
    );
    expect(syncBtn).toBeDefined();
    await syncBtn!.props.onClick();
    await fEmail.h.settle();
    expect(emailInputs().filter(n => n.props?.value === 'bot@qq.com')).toHaveLength(2);
    fEmail.h.unmount();
  });

  it('extracts slider ticket from pasted JSON response on submit and renders per-account connection test latency badge', async () => {
    const s = status();
    s.runtime = {
      ...s.runtime!,
      endpoints: s.runtime!.endpoints.map(ep => ({ ...ep, desiredEnabled: true, started: true })),
    };
    const identity = {
      canonicalId: 'canonical-old',
      instanceId: 'instance-old',
      epoch: 5,
      incarnationId: 'incarnation-current',
    };
    const f = fixture(s, [
      {
        id: 'slider-1',
        adapter: 'icqq',
        endpointKey: '10001',
        type: 'slider',
        payload: { url: 'https://ssl.captcha.qq.com/template/wireless_mqq_captcha.html' },
        createdAt: 1,
        endpointIdentity: identity,
      },
    ]);
    await f.h.settle();
    expect(f.h.text()).toContain('待验证');
    expect(f.h.text()).toContain('打开滑块验证页面');

    f.h.input(0).onChange({ target: { value: '{"ret":0,"ticket":"t03_smart_extracted_999","randstr":"@abc"}' } });
    await f.h.settle();
    await f.h.button('提交').onClick();
    await f.h.settle();

    const submitCall = f.calls.find(c => c.body.type === 'login.submit');
    expect(submitCall?.body).toMatchObject({
      type: 'login.submit',
      taskId: 'slider-1',
      value: 't03_smart_extracted_999',
    });

    await f.h.button('测试连接').onClick();
    await f.h.settle();
    expect(f.h.text()).toContain('18 ms');
    f.h.unmount();
  });

  it('renders QQ Official Bot dual-track onboarding workbench and dispatches qq-bind-start and qq-bind-kind', async () => {
    const qqStatus: AdapterConsoleStatus = {
      ...status(),
      adapterKey: 'qq',
      displayName: 'QQ 官方机器人',
      extra: {
        bindState: 'waiting',
        scanUrl: 'https://q.qq.com/qqbot/open-scan-test',
        bindMessage: '请使用手机 QQ 扫描二维码确认绑定',
      },
      actions: [
        { name: 'qq-bind-start', label: '获取绑定二维码', fields: [], options: [] },
        { name: 'qq-bind-cancel', label: '取消绑定', fields: [], options: [] },
        {
          name: 'qq-bind-kind',
          label: '创建机器人并写入配置',
          accountMutation: true,
          fields: [],
          options: [
            { value: 'public', label: '公域' },
            { value: 'private', label: '私域' },
          ],
        },
      ],
    };
    const f = fixture(qqStatus);
    await f.h.settle();
    expect(f.h.text()).toContain('QQ 官方机器人双轨接入工作台');
    expect(f.h.text()).toContain('https://q.qq.com/qqbot/open-scan-test');

    const startQrBtn = f.h.nodes().find(
      node => isComponent(node, 'Button') && text(node.props?.children).includes('用手机 QQ 扫码一键创建/绑定官方机器人'),
    );
    expect(startQrBtn).toBeDefined();
    await startQrBtn!.props.onClick();
    await f.h.settle();
    expect(f.calls.some(c => c.body.type === 'plugin.plugin-a.qq-bind-start')).toBe(true);

    const kinds = f.h.nodes().find(node => isComponent(node, 'RadioChoices') && node.props?.['aria-label'] === '机器人类型')!;
    const publicKind = (kinds.props!.options as { value: string; label: string }[]).find(option => option.label === '公域机器人 (Public)');
    expect(publicKind).toBeDefined();
    (kinds.props!.onValueChange as (value: string) => void)(publicKind!.value);
    await f.h.settle();

    const confirmKindBtn = f.h.nodes().find(
      node => isComponent(node, 'Button') && text(node.props?.children).includes('确认创建并写入配置'),
    );
    expect(confirmKindBtn).toBeDefined();
    await confirmKindBtn!.props.onClick();
    await f.h.settle();
    expect(f.calls.find(c => c.body.type === 'plugin.plugin-a.qq-bind-kind')?.body.data).toMatchObject({
      value: 'public',
      expectedGeneration: 4,
      expectedRevision: 2,
    });
    f.h.unmount();
  });
});

describe('embedded in a host page', () => {
  /** The page header is the shell's, or the inline fallback RendererPage draws for a stand-alone page. */
  const page = (f: ReturnType<typeof fixture>) => f.h.nodes().find(node => isComponent(node, 'RendererPage'))!.props as Record<string, any>;
  const header = (f: ReturnType<typeof fixture>) => (page(f).embedded ? undefined : page(f));
  const toolbarRow = (f: ReturnType<typeof fixture>) => f.h.nodes().find(node => node.props?.['data-adapter-toolbar'] !== undefined);
  const statusReads = (f: ReturnType<typeof fixture>) => f.calls.filter(call => call.body.type === 'plugin.plugin-a.status').length;

  it('keeps the stand-alone page header with its own refresh by default', async () => {
    const f = fixture(); await f.h.settle();
    expect(header(f)).toMatchObject({ title: 'ICQQ', description: '管理 ICQQ 的账号与登录。' });
    expect(typeof header(f)!.refresh.onRefresh).toBe('function');
    expect(text(header(f)!.actions)).toContain('添加');
    expect(toolbarRow(f)).toBeUndefined();
    f.h.unmount();
  });

  it('drops the SDK header and refresh, keeping docs and add in a toolbar row', async () => {
    const s = { ...status(), docsUrl: 'https://docs.test/icqq' };
    const f = fixture(s, [], '', { embedded: true }); await f.h.settle();
    expect(header(f)).toBeUndefined();
    expect(f.h.hasControl(['刷新', '刷新中…'])).toBe(false);
    const row = toolbarRow(f);
    expect(text(row?.props?.children)).toContain('文档');
    expect(text(row?.props?.children)).toContain('添加');
    expect(page(f)).toMatchObject({ embedded: true, 'data-embedded': 'true' });
    expect(page(f).actions).toBeUndefined();
    await f.h.button('添加').onClick(); await f.h.settle();
    expect(f.h.text()).toContain('取消');
    f.h.unmount();
  });

  it('hands the page actions to the host toolbar, and the host refresh key re-reads everything', async () => {
    const seen: Array<Record<string, any>> = [];
    const toolbar = (controls: Record<string, any>) => { seen.push(controls); return controls.add ? { type: 'host-button', props: { onClick: controls.add.toggle, children: controls.add.open ? 'host-cancel' : 'host-add' } } : null; };
    const f = fixture(status(), [], '', { embedded: true, toolbar, refreshKey: 0 }); await f.h.settle();
    expect(header(f)).toBeUndefined();
    expect(f.h.hasControl(['添加', '刷新'])).toBe(false);
    const last = seen.at(-1)!;
    expect(last.add).toMatchObject({ open: false, disabled: false, controls: 'adapter-add-account' });
    expect(last.docsUrl).toBeUndefined();
    expect(typeof last.refresh).toBe('function');
    (f.h.nodes().find(node => node.type === 'host-button')!.props!.onClick as () => void)(); await f.h.settle();
    expect(seen.at(-1)!.add.open).toBe(true);
    expect(f.h.text()).toContain('host-cancel');

    const before = statusReads(f);
    f.h.rerender(); await f.h.settle();
    expect(statusReads(f)).toBe(before);
    f.props.refreshKey = 1; f.h.rerender(); await f.h.settle();
    expect(statusReads(f)).toBe(before + 1);
    expect(f.calls.filter(call => call.body.type === 'endpoint.list').length).toBeGreaterThan(1);
    f.h.unmount();
  });

  it('a toolbar that returns null renders no toolbar row', async () => {
    const f = fixture(status(), [], '', { embedded: true, toolbar: () => null }); await f.h.settle();
    expect(toolbarRow(f)).toBeUndefined();
    f.h.unmount();
  });

  it('advertises the embedded API for hosts that also run against older SDKs', async () => {
    const page = await import('./AdapterConsolePage.js');
    expect(page.ADAPTER_CONSOLE_PAGE_CAPABILITIES).toEqual({ embedded: true, toolbar: true, refreshKey: true, renderRow: true, hostAccounts: true, pageChrome: true });
    expect((page.AdapterConsolePage as unknown as { capabilities: unknown }).capabilities).toBe(page.ADAPTER_CONSOLE_PAGE_CAPABILITIES);
  });
});

describe('per-row slot and headless accounts (zhinjs/zhin#1250)', () => {
  it('labels the start / stop switch with the state and keeps no duplicate start / stop button', async () => {
    const f = fixture(); await f.h.settle();
    const off = f.h.toggle('启动'); expect(off.label).toBe('已停用'); expect((off as Record<string, unknown>)['aria-label']).toBe('10001：已停用');
    expect(f.h.nodes().some(node => isComponent(node, 'Button') && ['启动', '停止'].includes(text(node.props?.children)))).toBe(false);
    await off.onClick(); await f.h.settle();
    expect(f.writes()[0]!.body).toMatchObject({ type: 'plugin.plugin-a.endpoint-start', data: { instanceId: 'instance-old', expectedRevision: 2 } });
    f.h.unmount();
  });

  it('draws no letter tile for accounts (ADR 0063 removed the mark) and no platform-table names', async () => {
    const s = status(); s.displayName = 'QQ 官方机器人'; s.adapterKey = 'qq';
    const f = fixture(s); await f.h.settle();
    const card = f.h.nodes().find(node => isComponent(node, 'RecordCard'))!;
    expect(card.props?.leading).toBeUndefined();
    expect(f.h.text()).not.toContain('企Q'); f.h.unmount();
  });

  it('renders each account through renderRow with its row data', async () => {
    const seen: unknown[] = [];
    const renderRow = (row: { endpointId: string; enabledLabel: string; can: unknown }) => { seen.push(row); return { type: 'span', props: { className: 'host-row', children: `${row.endpointId}/${row.enabledLabel}` } }; };
    const f = fixture(status(), [], '', { renderRow }); await f.h.settle();
    expect(f.h.text()).toContain('10001/已停止');
    expect(f.h.nodes().some(node => isComponent(node, 'SwitchRow'))).toBe(false);
    expect(seen.at(-1)).toMatchObject({ endpointId: '10001', instanceId: 'instance-old', enabled: false, can: { toggle: true, edit: true, remove: true, test: false } });
    f.h.unmount();
  });

  it('hands rows and actions to the host and leaves the account list, editor and notices to it', async () => {
    const f = fixture(status(), [], '', { hosted: true }); await f.h.settle();
    const accounts = f.hosted.accounts!;
    expect(accounts.state).toBe('ready'); expect(accounts.rows).toHaveLength(1);
    expect(f.h.nodes().some(node => isComponent(node, 'SwitchRow'))).toBe(false);
    expect(f.h.text()).not.toContain('10001');
    await (accounts.rows[0]!.start as () => Promise<void>)(); await f.h.settle();
    expect(f.writes()[0]!.body).toMatchObject({ type: 'plugin.plugin-a.endpoint-start', data: { instanceId: 'instance-old', expectedGeneration: 4, expectedRevision: 2 } });
    expect(f.hosted.accounts!.notice).toMatchObject({ kind: 'ok', message: '已保存，操作进行中。' });
    expect(f.h.text()).not.toContain('已保存，操作进行中');
    (f.hosted.accounts!.rows[0]!.edit as () => void)(); await f.h.settle();
    expect(f.hosted.accounts!.editing).toEqual({ instanceId: 'instance-old', endpointId: '10001' });
    expect(f.h.text()).not.toContain('编辑账号');
    f.h.unmount();
  });

  it('leaves no empty navigation or account section behind when the host owns the accounts', async () => {
    // Each empty element would still take a section gap in the host page (zhinjs/console#155).
    const f = fixture(status(), [], '', { hosted: true }); await f.h.settle();
    expect(f.h.nodes().some(node => node.type === 'nav')).toBe(false);
    expect(f.h.nodes().some(node => node.props?.id === 'adapter-accounts')).toBe(false);
    f.h.unmount();
  });

  it('keeps the read-only configured accounts, and the link to them, when the host owns accounts but there is no runtime', async () => {
    // Without a runtime the headless accounts are `unmanaged` with no rows: the host has nothing to list.
    const s = status(); delete s.runtime;
    const f = fixture(s, [], '', { hosted: true }); await f.h.settle();
    expect(f.hosted.accounts).toMatchObject({ state: 'unmanaged', rows: [] });
    const section = f.h.nodes().find(node => node.props?.id === 'adapter-accounts');
    expect(allNodes(section).some(node => textOf(node).includes('10001'))).toBe(true);
    const nav = f.h.nodes().find(node => node.type === 'nav');
    expect(nav?.props?.['aria-label']).toBe('页面导航');
    const link = allNodes(nav).find(node => node.type === 'a' && node.props?.href === '#adapter-accounts');
    expect(link).toBeDefined();
    f.h.unmount();
  });

  it('lets the 账号 link jump to the fallback when the runtime disappears while the add form is open', async () => {
    const base = status();
    const f = fixture(base); await f.h.settle();
    await f.h.button('添加').onClick(); await f.h.settle();
    expect(f.h.text()).toContain('添加账号');
    f.replaceView({ ...base, runtime: undefined }); await f.h.button('刷新').onClick(); await f.h.settle();
    const nav = f.h.nodes().find(node => node.type === 'nav');
    const link = allNodes(nav).find(node => node.type === 'a' && node.props?.href === '#adapter-accounts');
    const event = { preventDefault: vi.fn() };
    (link!.props!.onClick as (e: typeof event) => void)(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    f.h.unmount();
  });

  it('keeps the navigation and account section when the page lists the accounts itself', async () => {
    const f = fixture(status(), [], '', { embedded: true }); await f.h.settle();
    expect(f.h.nodes().find(node => node.type === 'nav')?.props?.['aria-label']).toBe('页面导航');
    expect(f.h.nodes().some(node => node.props?.id === 'adapter-accounts')).toBe(true);
    f.h.unmount();
  });

  it('reports commit_unknown through the headless controller and blocks further changes', async () => {
    const f = fixture(status(), [], '', { hosted: true }); await f.h.settle(); f.setMode('unknown');
    await (f.hosted.accounts!.rows[0]!.start as () => Promise<void>)(); await f.h.settle();
    expect(f.hosted.accounts!.blocked).toBe(true);
    expect(f.hosted.accounts!.notice).toMatchObject({ kind: 'error', message: '提交结果尚未确认，请刷新核实，不要重复提交。' });
    expect(f.hosted.accounts!.rows[0]!.disabled).toBe(true);
    await (f.hosted.accounts!.rows[0]!.start as () => Promise<void>)(); await f.h.settle(); expect(f.writes()).toHaveLength(1);
    f.h.unmount();
  });

  it('offers 立即迁移: confirms first, then commits an empty update with migration consent', async () => {
    const s = status(); s.runtime = { ...s.runtime!, needsMigration: true, canMigrate: true, revision: null };
    const f = fixture(s); await f.h.settle();
    expect(f.h.text()).toContain('配置文件中的 endpoints 不再生效');
    await f.h.button('立即迁移').onClick(); await f.h.settle(); expect(f.writes()).toHaveLength(0);
    await f.h.button('确认迁移').onClick(); await f.h.settle();
    expect(f.writes()[0]!.body).toMatchObject({ type: 'plugin.plugin-a.endpoint-update', data: { instanceId: 'instance-old', values: {}, expectedGeneration: 4, expectedRevision: null, confirmMigration: true } });
    expect(f.h.text()).toContain('已迁移'); f.h.unmount();
  });

  it('explains the next step when the adapter cannot migrate without a real change', async () => {
    const s = status(); s.runtime = { ...s.runtime!, needsMigration: true, canMigrate: true, canUpdate: false, revision: null };
    const f = fixture(s); await f.h.settle();
    expect(f.h.hasControl(['立即迁移'])).toBe(false); expect(f.h.text()).toContain('第一次编辑或启停账号时会请求确认迁移');
    f.h.unmount();
  });

  it('renders a chat icon link to /:adapter/:endpointId on managed, running, and read-only account cards', async () => {
    const f = fixture(status()); await f.h.settle();
    const managedLink = f.h.nodes().find(node => node.type === 'a' && node.props?.href === '/icqq/10001');
    expect(managedLink).toBeDefined();
    expect(managedLink?.props?.title).toBe('查看会话');
    expect(managedLink?.props?.['aria-label']).toBe('查看会话');
    f.h.unmount();

    const s = status();
    delete s.runtime;
    s.running = [{ id: 'bot-a' }];
    const f2 = fixture(s); await f2.h.settle();
    const runningLink = f2.h.nodes().find(node => node.type === 'a' && node.props?.href === '/icqq/bot-a');
    const configuredLink = f2.h.nodes().find(node => node.type === 'a' && node.props?.href === '/icqq/10001');
    expect(runningLink?.props?.['aria-label']).toBe('查看会话');
    expect(configuredLink?.props?.['aria-label']).toBe('查看会话');
    f2.h.unmount();
  });

  it('omits the /:adapter/:endpointId chat link inside standalone page shells and when a ConsoleApp lacks that route', async () => {
    (globalThis as Record<string, unknown>).__ZHIN_STANDALONE_PAGE_SHELL__ = true;
    const standalone = fixture(status()); await standalone.h.settle();
    expect(standalone.h.nodes().find(node => node.type === 'a' && node.props?.href === '/icqq/10001')).toBeUndefined();
    standalone.h.unmount();
    delete (globalThis as Record<string, unknown>).__ZHIN_STANDALONE_PAGE_SHELL__;

    const env = createHookEnv();
    const page = env.load(file('./AdapterConsolePage.tsx'), ['captureAdapterConsoleContext', 'AdapterConsoleSession']);
    const ctxMod = env.load(file('../console-client-context.ts'));
    const appMod = env.load(file('../app.ts'));
    const app = (appMod.createConsoleApp as () => { addRoute: (r: unknown) => void; getRoutes: () => unknown[]; subscribe: (l: () => void) => () => void })();
    const providerEl = (ctxMod.ConsoleClientProvider as (p: unknown) => { type: { _currentValue?: unknown } })({ client: { app }, children: null });
    providerEl.type._currentValue = { app };

    vi.stubGlobal('localStorage', storage()); vi.stubGlobal('sessionStorage', storage());
    vi.stubGlobal('location', { pathname: '/icqq', origin: 'https://host-a.test' });
    vi.stubGlobal('navigator', { languages: ['zh-CN'] });
    const pushState = vi.fn();
    const dispatchEvent = vi.fn();
    vi.stubGlobal('PopStateEvent', class PopStateEvent { constructor(public type: string) {} });
    vi.stubGlobal('window', { location, history: { pushState }, confirm: vi.fn(() => true), dispatchEvent });
    localStorage.setItem('zhin_api_base', 'https://host-a.test');
    localStorage.setItem('zhin_api_token', 'synthetic-token');
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (url.endsWith('/console/api/pages')) return Response.json({ pages: [{ owner: 'plugin-a', localName: 'index', source: 'adapters/icqq/pages/index/index.ts', route: '/icqq' }] });
      if (body.type === 'plugin.plugin-a.status') return Response.json({ success: true, data: status() });
      if (body.type === 'endpoint.list') return Response.json({ success: true, data: { endpoints: [] } });
      if (body.type === 'login.list') return Response.json({ success: true, data: { tasks: [] } });
      return Response.json({ success: true, data: {} });
    }));
    const current = (page.captureAdapterConsoleContext as () => () => boolean)();
    env.mount(() => (page.AdapterConsoleSession as (p: unknown) => unknown)({ adapterKey: 'icqq', isCurrent: current }));
    await env.settle();
    expect(all(env.tree()).find(node => node.type === 'a' && node.props?.href === '/icqq/10001')).toBeUndefined();

    app.addRoute({ path: '/:adapter/:endpointId', name: '账号会话', element: null });
    await env.settle();
    const link = all(env.tree()).find(node => node.type === 'a' && node.props?.href === '/icqq/10001');
    expect(link).toBeDefined();
    const preventDefault = vi.fn();
    (link!.props!.onClick as (e: unknown) => void)({ defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(pushState).toHaveBeenCalledWith(null, '', '/icqq/10001');
    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    env.unmount();
  });

  it('refreshes online duration periodically when an account is online without active login tasks', async () => {
    const s = status();
    s.runtime = {
      ...s.runtime!,
      endpoints: s.runtime!.endpoints.map(ep => ({ ...ep, desiredEnabled: true, started: true, admitted: true })),
    };
    const f = fixture(s);
    const baseNow = Date.now();
    f.setHostEndpoints([{
      adapter: 'icqq',
      name: '10001',
      endpoint: { adapter: 'icqq', id: 'canonical-old' },
      connected: true,
      status: 'online',
      connectedAt: baseNow - 65_000,
    }]);
    await f.h.button('刷新').onClick();
    await f.h.settle();
    const durationText = () => {
      const chip = f.h.nodes().find(node => node.props?.['data-online-duration'] !== undefined);
      return chip ? text(chip) : '';
    };
    expect(durationText()).toBe('在线 1 分钟');
    await vi.advanceTimersByTimeAsync(60_000);
    await f.h.settle();
    expect(durationText()).toBe('在线 2 分钟');
    f.h.unmount();
  });
});
