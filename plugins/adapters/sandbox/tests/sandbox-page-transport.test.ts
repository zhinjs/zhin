import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { CONSOLE_WS_PERMISSIONS } from '@zhin.js/console';
import * as inboundSyntax from '../src/inbound-syntax.js';
import { sandboxText } from '../pages/index/messages.js';
import * as traces from '../pages/index/agentTrace.js';
import * as playground from '../pages/index/playgroundState.js';
import * as transport from '../pages/index/sandboxTransport.js';
import * as sandboxMedia from '../pages/index/sandboxMedia.js';
import * as chatIdentity from '../pages/index/chatIdentity.js';
import * as directories from '../pages/index/workspaceDirectory.js';
import { createWorkspaceDirectoryController } from '../pages/index/workspaceDirectoryState.js';
import * as composer from '../pages/index/composerCommands.js';
import { recoveredAnswerSpeaker, recoveredPromptAnswerable } from '../pages/index/conversationRecovery.js';
import { segmentFallbackText, segmentPreviewText } from '../pages/index/segmentFallback.js';

const file = new URL('../pages/index/SandboxChat.tsx', import.meta.url);
const source = await readFile(file, 'utf8');
const ast = ts.createSourceFile(file.pathname, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'Sandbox') as ts.FunctionDeclaration;
const renderBoundary = declaration.body!.statements.find(node => ts.isVariableStatement(node)
  && node.declarationList.declarations.some(item => ts.isIdentifier(item.name) && item.name.text === 'inlineRunCard'))!;
const prefix = source.slice(declaration.getStart(ast), renderBoundary.getStart(ast)).replace('export default ', '');
const code = ts.transpileModule(prefix + `return {locale,endpointId,canExecute,channels,messages,inputText,previewSegments,transportNotice,
  trace,traceNotice,cancellationFeedback,traceLoading,currentTask,stoppingTask,showInspector,sessionKey,loadTrace,stopActiveTask,
  handleInboundPayload,handleSendMessage,sendInteractiveAction,switchChannel,addSession,updateRunConfig,setInputText,setPreviewSegments,editorRef,uploadFiles,hostedMedia,uploads,
  senderId,setSenderId,senderName,setSenderName,senderRole,setSenderRole,commandHints,atSuggestions,
  directoryStatus,workspaceScope,activeChannel,directoryControllerRef,pendingRefreshEpoch,serverRole,sandboxEndpoints,selectSandboxEndpoint,sendDenial,recheckingAccess,recheckAccessRef};}`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, module: ts.ModuleKind.None },
}).outputText;

class FakeSocket {
  static readonly OPEN = 1;
  static readonly instances: FakeSocket[] = [];
  readyState = 0;
  readonly frames: Record<string, unknown>[] = [];
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
  onerror?: () => void;
  failSend = false;
  constructor(readonly url: string) { FakeSocket.instances.push(this); }
  send(payload: string) {
    if (this.failSend || this.readyState !== 1) throw new Error('socket not writable');
    this.frames.push(JSON.parse(payload));
  }
  open() { this.readyState = 1; this.onopen?.(); }
  receive(payload: unknown) { this.onmessage?.({ data: JSON.stringify(payload) }); }
  close() { this.readyState = 3; this.onclose?.(); }
}

function fixture(options: {
  fetchAgentTrace?: typeof traces.fetchAgentTrace;
  cancelAgentTask?: typeof traces.cancelAgentTask;
  loadCachedAgentTrace?: typeof traces.loadCachedAgentTrace;
  saveCachedAgentTrace?: typeof traces.saveCachedAgentTrace;
  readWorkspaceDirectory?: typeof directories.readWorkspaceDirectory;
  saveWorkspaceConversation?: typeof directories.saveWorkspaceConversation;
  readSandboxCommandHints?: typeof composer.readSandboxCommandHints;
  legacyState?: ReturnType<typeof playground.createDefaultPlaygroundState>;
} = {}) {
  const slots: any[] = [], listeners = new Map<string, Set<() => void>>();
  let cursor = 0, pending: Array<() => void> = [], stateWrites = 0;
  const intervals = new Map<number, () => void>();
  let intervalId = 0;
  const storage = new Map<string, string>();
  if (options.legacyState) storage.set(playground.PLAYGROUND_STORAGE_KEY, JSON.stringify(options.legacyState));
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
  vi.stubGlobal('window', {
    localStorage: globalThis.localStorage,
    location: { origin: 'http://localhost' }, innerWidth: 1200,
    setInterval(callback: () => void) { const id = ++intervalId; intervals.set(id, callback); return id; },
    clearInterval(id: number) { intervals.delete(id); },
    setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    addEventListener(type: string, callback: () => void) { const items = listeners.get(type) ?? new Set(); items.add(callback); listeners.set(type, items); },
    removeEventListener(type: string, callback: () => void) { listeners.get(type)?.delete(callback); },
  });
  vi.stubGlobal('document', { visibilityState: 'visible' });
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => [] })));
  const bindings = {
    sandboxText, ...traces, ...playground, ...transport, ...chatIdentity, ...inboundSyntax, ...sandboxMedia, recoveredAnswerSpeaker, recoveredPromptAnswerable,
    useSandboxHistory: () => ({ loading: false, error: null, hasMore: false, loadEarlier: async () => {}, refresh: async () => {} }),
    readSandboxCommandHints: options.readSandboxCommandHints ?? (async () => null),
    loadPlaygroundState: () => options.legacyState ?? playground.createDefaultPlaygroundState('/workspace'),
    createWorkspaceDirectoryController: (callbacks: Parameters<typeof createWorkspaceDirectoryController>[0]) => createWorkspaceDirectoryController({
      ...callbacks, read: options.readWorkspaceDirectory ?? (async () => null), save: options.saveWorkspaceConversation,
    }),
    fetchAgentTrace: options.fetchAgentTrace ?? (async (sessionKey: string) => ({ sessionKey, latestSequence: 0, activeTurnIds: [], events: [] })),
    cancelAgentTask: options.cancelAgentTask ?? traces.cancelAgentTask,
    loadCachedAgentTrace: options.loadCachedAgentTrace ?? traces.loadCachedAgentTrace,
    saveCachedAgentTrace: options.saveCachedAgentTrace ?? traces.saveCachedAgentTrace,
    useState(initial: any) { const index = cursor++; if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial; return [slots[index], (value: any) => { stateWrites++; slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; },
    useRef(initial: any) { const index = cursor++; return slots[index] ?? (slots[index] = { current: initial }); },
    useMemo(fn: () => unknown, deps: unknown[]) {
      const index = cursor++, previous = slots[index];
      if (!previous || deps.some((value, offset) => !Object.is(value, previous.deps[offset]))) slots[index] = { deps, value: fn() };
      return slots[index].value;
    },
    useCallback(fn: unknown, deps: unknown[]) {
      const index = cursor++, previous = slots[index];
      if (!previous || deps.some((value, offset) => !Object.is(value, previous.deps[offset]))) slots[index] = { deps, value: fn };
      return slots[index].value;
    },
    useEffect(fn: () => (() => void) | void, deps: unknown[]) {
      const index = cursor++, previous = slots[index];
      if (!previous || deps.some((value, offset) => !Object.is(value, previous.deps[offset]))) {
        slots[index] = { deps, cleanup: previous?.cleanup };
        pending.push(() => { previous?.cleanup?.(); slots[index].cleanup = fn(); });
      }
    },
  };
  const render = Function(...Object.keys(bindings), code + '; return Sandbox;')(...Object.values(bindings));
  const f = {
    view: null as any,
    render() { cursor = 0; f.view = render(); const effects = pending; pending = []; effects.forEach(run => run()); return f.view; },
    socket: () => FakeSocket.instances.at(-1)!,
    poll() { intervals.forEach(callback => callback()); },
    get stateWrites() { return stateWrites; },
    storage,
    dispatch(type: string) { listeners.get(type)?.forEach(callback => callback()); },
    ready(protocol: string | null = transport.SANDBOX_SCOPED_PROTOCOL, canExecute = true) {
      const socket = f.socket(); socket.open();
      socket.receive({ type: 'ready', id: 'owner', endpoint: 'stable-bot', connectionId: options.readWorkspaceDirectory ? 'page-connection' : undefined, protocol: protocol ?? undefined, canExecute, timestamp: 1 });
      return f.render();
    },
    close() { slots.forEach(slot => slot?.cleanup?.()); },
  };
  f.render();
  return f;
}
const text = (value: string) => [{ type: 'text', data: { text: value } }];
it('keeps an already loaded recall tombstone authoritative when a stream message arrives later', () => {
  const incoming: playground.PlaygroundMessage = { id: 'late-stream', type: 'received', channelType: 'group', channelId: 'room',
    channelName: 'room', senderId: 'bot', senderName: 'bot', content: text('must not resurrect'), timestamp: 2, revision: 3 };
  const recall = { ...incoming, id: 'recall-event', recalledMessageId: incoming.id, content: [], timestamp: 1 };
  expect(playground.mergePlaygroundMessage([recall], incoming)).toEqual([recall]);
  for (const other of [{ ...recall, channelId: 'another-room' }, { ...recall, channelType: 'private' as const }]) {
    expect(playground.mergePlaygroundMessage([other], incoming)).toEqual([other, incoming]);
  }
});
it('updates one live reply bubble by revision and ignores stale packets and post-recall updates', () => {
  const f = fixture();
  try {
    f.ready();
    const frame = { type: 'private', id: 'sandbox-user', conversation: { type: 'private', id: 'sandbox-user' },
      messageId: 'streamed-reply', bot: 'stable-bot', timestamp: 10, revision: 1, streaming: true, content: text('first') };
    f.socket().receive(frame); f.render();
    f.socket().receive({ ...frame, revision: 3, streaming: false, content: text('final'), timestamp: 30 }); f.render();
    f.socket().receive({ ...frame, revision: 2, content: text('stale'), timestamp: 20 }); f.render();
    const rows = f.view.messages.filter((row: playground.PlaygroundMessage) => row.id === frame.messageId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ revision: 3, streaming: false, timestamp: 10, content: text('final') });
    const recalled = { ...rows[0], recalled: true };
    const merged = playground.mergePlaygroundMessage([recalled], { ...rows[0], revision: 4, content: text('resurrect') });
    expect(merged[0]).toMatchObject({ recalled: true, content: text('final') });
  } finally { f.close(); }
});
const echo = (messageId: string, id = 'sandbox-user', type = 'private') => ({
  type, id, conversation: { type, id }, direction: 'inbound', messageId, senderId: 'owner', content: text('hello'), timestamp: 5,
});

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
async function settle() { for (let index = 0; index < 8; index++) await Promise.resolve(); }
const traceSnapshot = (sessionKey: string, turnId: string): traces.AgentTraceSnapshot => ({
  sessionKey, runtimeId: 'test-runtime', latestSequence: 1, activeTurnIds: [turnId],
  events: [{ sessionKey, runtimeId: 'test-runtime', turnId, sequence: 1, recordedAt: 1, type: 'turn_start', data: {} }],
});

describe('Sandbox server conversation directory handlers', () => {
  const scope = { endpoint: { adapter: 'sandbox', id: 'canonical-bot' }, endpointKey: 'stable-bot', ownerId: 'owner', connectionId: 'page-connection' };
  const stored = { ...playground.createDefaultPlaygroundState('/host').sessions[0]!, id: 'stored-scene', name: 'Host conversation', revision: 'revision-1', updatedAt: 1 };

  it('does not restore or overwrite Hostless browser state for an empty server directory, nor create metadata on ready', async () => {
    const legacy = { ...playground.createDefaultPlaygroundState(), sessions: [{ ...stored, id: 'legacy', name: 'Private old browser conversation' }], activeSessionId: 'legacy', messages: [] };
    const result = deferred<directories.WorkspaceDirectory | null>();
    const save = vi.fn<typeof directories.saveWorkspaceConversation>(async (_connection, input) => ({ scope, item: { ...input, revision: 'new-revision', updatedAt: 2 } }));
    const f = fixture({ legacyState: legacy, readWorkspaceDirectory: () => result.promise, saveWorkspaceConversation: save });
    try {
      const original = f.storage.get(playground.PLAYGROUND_STORAGE_KEY);
      expect(f.view.channels.some((scene: playground.PlaygroundSession) => scene.id === 'legacy')).toBe(false);
      f.ready();
      expect(f.view.directoryStatus.mode).toBe('loading');
      result.resolve({ scope, items: [] }); await settle(); f.render();
      expect(f.view.directoryStatus.mode).toBe('server');
      expect(f.view.channels.some((scene: playground.PlaygroundSession) => scene.id === 'legacy')).toBe(false);
      expect(save).not.toHaveBeenCalled();
      f.view.handleSendMessage('first real message', text('first real message')); await settle(); f.render();
      expect(save).toHaveBeenCalledTimes(1);
      expect(save.mock.calls[0]?.[2]).toBeNull();
      f.view.handleSendMessage('second message', text('second message')); await settle();
      expect(save).toHaveBeenCalledTimes(1);
      expect(f.storage.get(playground.PLAYGROUND_STORAGE_KEY)).toBe(original);
    } finally { f.close(); }
  });

  it('restores browser data only for a confirmed unavailable/old Host fallback', async () => {
    const legacy = { ...playground.createDefaultPlaygroundState(), sessions: [{ ...stored, id: 'legacy', name: 'Browser conversation' }], activeSessionId: 'legacy', messages: [] };
    const f = fixture({ legacyState: legacy, readWorkspaceDirectory: async () => null });
    try {
      f.ready(); await settle(); f.render();
      expect(f.view.directoryStatus.mode).toBe('browser');
      expect(f.view.activeChannel.id).toBe('legacy');
      f.view.updateRunConfig({ workingDirectory: '/browser-change' }); f.render();
      expect(JSON.parse(f.storage.get(playground.PLAYGROUND_STORAGE_KEY)!).sessions[0].runConfig.workingDirectory).toBe('/browser-change');
    } finally { f.close(); }
  });

  it('keeps the same Host and canonical owner selection on reconnect, but does not select the legacy active scene', async () => {
    const another = { ...stored, id: 'other-scene', name: 'Second Host conversation' };
    const f = fixture({ readWorkspaceDirectory: async () => ({ scope, items: [stored, another] }) });
    try {
      f.ready(); await settle(); f.render();
      expect(f.view.activeChannel.id).toBe(stored.id);
      f.view.switchChannel(f.view.channels[1]); f.view.setInputText('unsent draft'); f.render();
      f.dispatch('zhin:auth-changed'); f.ready(); await settle(); f.render();
      expect(f.view.activeChannel.id).toBe(another.id);
      expect(f.view.inputText).toBe('unsent draft');
    } finally { f.close(); }
  });

  it('does not let a slow old Host read replace the new catalog or its visible messages', async () => {
    const pending = deferred<directories.WorkspaceDirectory | null>();
    const read = vi.fn<typeof directories.readWorkspaceDirectory>().mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ scope: { ...scope, endpoint: { ...scope.endpoint, id: 'host-B-bot' } }, items: [{ ...stored, name: 'Host B' }] });
    const f = fixture({ readWorkspaceDirectory: read });
    try {
      f.ready();
      f.storage.set('zhin_api_base', 'http://host-B');
      f.dispatch('zhin:api-base-changed'); f.ready(); await settle(); f.render();
      pending.resolve({ scope, items: [{ ...stored, name: 'Late Host A' }] }); await settle(); f.render();
      expect(f.view.channels.map((scene: playground.PlaygroundSession) => scene.name)).toEqual(['Host B']);
      expect(f.view.messages).toEqual([]);
      expect(f.view.workspaceScope.endpoint.id).toBe('host-B-bot');
    } finally { f.close(); }
  });

  it('preserves a directory write error and authoritative canExecute without retrying queued edits or overwriting legacy cache', async () => {
    const write = deferred<Awaited<ReturnType<typeof directories.saveWorkspaceConversation>>>();
    const save = vi.fn<typeof directories.saveWorkspaceConversation>(() => write.promise);
    const f = fixture({ readWorkspaceDirectory: async () => ({ scope, items: [stored] }), saveWorkspaceConversation: save });
    try {
      f.ready(); await settle(); f.render();
      f.view.updateRunConfig({ workingDirectory: '/first' }); await settle();
      f.view.updateRunConfig({ workingDirectory: '/queued' });
      write.reject(Error('save outcome unknown')); await settle(); f.render();
      expect(f.view.canExecute).toBe(true);
      expect(f.view.directoryStatus.error).toBe('save outcome unknown');
      f.view.updateRunConfig({ workingDirectory: '/do-not-retry' }); await settle(); f.render();
      expect(save).toHaveBeenCalledTimes(1);
      expect(f.storage.has(playground.PLAYGROUND_STORAGE_KEY)).toBe(false);
    } finally { f.close(); }
  });
});

describe('Sandbox identity without endpoint.operate', () => {
  const viewer = { kind: 'user', user: { username: 'kan', displayName: '小看' }, permissions: ['endpoint.view', 'agent.view'] };
  /** `/api/auth/me` answers what `me()` returns; everything else answers an empty list. */
  const stubMe = (me: () => unknown, status = 200) => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
      if (!String(url).endsWith('/api/auth/me')) return { ok: true, status: 200, json: async () => [] };
      calls.push(String(url));
      return { ok: status === 200, status, json: async () => ({ success: true, data: me() }) };
    }));
    return calls;
  };
  const sockets = () => FakeSocket.instances.length;
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('stops reconnecting, names the account and follows the Console language when the Host refuses the socket', async () => {
    const f = fixture();
    try {
      const calls = stubMe(() => viewer);
      (document as unknown as { documentElement: unknown }).documentElement = { lang: 'en' };
      f.socket().close();
      await vi.advanceTimersByTimeAsync(0); f.render();
      expect(calls).toEqual(['http://localhost/api/auth/me']);
      expect(f.view.sendDenial).toEqual({ kind: 'user', name: '小看' });
      expect(f.view.locale).toBe('en');
      expect(f.view.canExecute).toBe(false);
      const opened = sockets();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sockets()).toBe(opened);
      expect(calls).toHaveLength(1);
    } finally { f.close(); }
  });

  it('ignores adapter-scoped grants: the Host needs the permission globally for this socket', async () => {
    const f = fixture();
    try {
      stubMe(() => ({ ...viewer, kind: 'api-token', bindings: [{ scope: { kind: 'adapter', key: 'sandbox' }, permissions: ['endpoint.operate'] }] }));
      f.socket().close();
      await vi.advanceTimersByTimeAsync(0); f.render();
      expect(f.view.sendDenial).toEqual({ kind: 'api-token', name: '小看' });
    } finally { f.close(); }
  });

  it.each([
    ['an identity that may send', () => ({ ...viewer, permissions: ['endpoint.operate'] }), 200],
    ['a signed-out visitor', () => ({ kind: 'anonymous', permissions: [] }), 200],
    ['a Host before setup', () => ({ kind: 'bootstrap', open: false, permissions: [] }), 200],
    ['a Host without /api/auth/me', () => ({}), 404],
    ['a failing Host', () => ({}), 502],
  ])('keeps reconnecting for %s', async (_label, me, status) => {
    const f = fixture();
    try {
      stubMe(me, status);
      f.socket().close();
      const opened = sockets();
      await vi.advanceTimersByTimeAsync(600); f.render();
      expect(f.view.sendDenial).toBeNull();
      expect(sockets()).toBe(opened + 1);
    } finally { f.close(); }
  });

  it('does not ask after a socket that had been ready, and never overrides an admitted socket', async () => {
    const f = fixture();
    try {
      let answer!: (value: unknown) => void;
      const calls = stubMe(() => viewer);
      f.ready(); f.socket().close();
      expect(calls).toEqual([]);
      await vi.advanceTimersByTimeAsync(500);
      vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { answer = resolve; })));
      f.socket().close();
      await vi.advanceTimersByTimeAsync(1_000);
      f.ready();
      answer({ ok: true, json: async () => ({ data: viewer }) });
      await vi.advanceTimersByTimeAsync(0); f.render();
      expect(f.view.sendDenial).toBeNull();
      expect(f.view.canExecute).toBe(true);
    } finally { f.close(); }
  });

  it('checks again on request: stays off while refused, reconnects once granted', async () => {
    const f = fixture();
    try {
      let permissions = ['endpoint.view'];
      const calls = stubMe(() => ({ ...viewer, permissions }));
      f.socket().close();
      await vi.advanceTimersByTimeAsync(0); f.render();
      const opened = sockets();
      f.view.recheckAccessRef.current(); f.render();
      expect(f.view.recheckingAccess).toBe(true);
      await vi.advanceTimersByTimeAsync(0); f.render();
      expect(f.view.recheckingAccess).toBe(false);
      expect(f.view.sendDenial).not.toBeNull();
      expect(sockets()).toBe(opened);
      permissions = ['endpoint.view', 'endpoint.operate'];
      f.view.recheckAccessRef.current();
      await vi.advanceTimersByTimeAsync(0); f.render();
      expect(calls).toHaveLength(3);
      expect(sockets()).toBe(opened + 1);
      f.ready();
      expect(f.view.sendDenial).toBeNull();
      expect(f.view.canExecute).toBe(true);
    } finally { f.close(); }
  });

  it('drops the old reason when a recheck gets no answer, and reconnects', async () => {
    const f = fixture();
    try {
      stubMe(() => viewer);
      f.socket().close();
      await vi.advanceTimersByTimeAsync(0); f.render();
      const opened = sockets();
      stubMe(() => ({ kind: 'anonymous', permissions: [] }));
      f.view.recheckAccessRef.current();
      await vi.advanceTimersByTimeAsync(0); f.render();
      expect(f.view.sendDenial).toBeNull();
      expect(sockets()).toBe(opened + 1);
    } finally { f.close(); }
  });

  it('drops an answer about credentials that were replaced while it was read', async () => {
    const f = fixture();
    try {
      let answer!: (value: unknown) => void;
      vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { answer = resolve; })));
      f.socket().close();
      f.storage.set('zhin_api_token', 'operator-token');
      answer({ ok: true, json: async () => ({ data: viewer }) });
      await vi.advanceTimersByTimeAsync(0); f.render();
      expect(f.view.sendDenial).toBeNull();
    } finally { f.close(); }
  });

  it('keeps a newer socket the Host admitted while an older refusal was being read', async () => {
    const f = fixture();
    try {
      let answer!: (value: unknown) => void;
      vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { answer = resolve; })));
      f.socket().close();
      await vi.advanceTimersByTimeAsync(600);
      const admitted = f.socket(); admitted.open();
      answer({ ok: true, json: async () => ({ data: viewer }) });
      await vi.advanceTimersByTimeAsync(0); f.render();
      expect(f.view.sendDenial).toBeNull();
      expect(admitted.readyState).toBe(1);
      f.ready();
      expect(f.view.canExecute).toBe(true);
    } finally { f.close(); }
  });

  it('a recheck during another check ends with it instead of staying busy', async () => {
    const f = fixture();
    try {
      vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
      f.socket().close();
      f.view.recheckAccessRef.current();
      await vi.advanceTimersByTimeAsync(0); f.render();
      expect(f.view.recheckingAccess).toBe(false);
    } finally { f.close(); }
  });

  it('starts over when another account signs in', async () => {
    const f = fixture();
    try {
      stubMe(() => viewer);
      f.socket().close();
      await vi.advanceTimersByTimeAsync(0); f.render();
      const opened = sockets();
      f.storage.set('zhin_api_token', 'operator-token');
      f.dispatch('zhin:auth-changed'); f.render();
      expect(f.view.sendDenial).toBeNull();
      expect(sockets()).toBe(opened + 1);
    } finally { f.close(); }
  });

  it('a ready frame that refuses execution turns the composer off without blaming a token', () => {
    const f = fixture();
    try {
      f.ready(undefined, false);
      expect(f.view.sendDenial).toEqual({ kind: 'unknown' });
      expect(f.view.transportNotice).toBeNull();
    } finally { f.close(); }
  });

  it('the permission it explains is the one the Host checks', () => {
    expect(CONSOLE_WS_PERMISSIONS['/sandbox']).toBe(transport.SANDBOX_SEND_PERMISSION);
  });
});

describe('Sandbox trace and cancellation ownership', () => {
  it('displays cached trace without merging it into a new connection or its incremental cursor', async () => {
    const result = deferred<traces.AgentTraceSnapshot>();
    const fetchTrace = vi.fn<typeof traces.fetchAgentTrace>(() => result.promise);
    const saveTrace = vi.fn<typeof traces.saveCachedAgentTrace>(() => true);
    const f = fixture({
      fetchAgentTrace: fetchTrace,
      loadCachedAgentTrace: key => ({ ...traceSnapshot(key, 'cached-turn'), runtimeId: 'old-runtime', latestSequence: 8 }),
      saveCachedAgentTrace: saveTrace,
    });
    try {
      expect(f.render().trace?.events.map((event: traces.AgentTraceEvent) => event.turnId)).toEqual(['cached-turn']);
      result.resolve(traceSnapshot(f.view.sessionKey, 'fresh-turn')); await settle();
      expect(f.render().trace?.events.map((event: traces.AgentTraceEvent) => event.turnId)).toEqual(['fresh-turn']);
      expect(saveTrace.mock.calls.at(-1)?.[0]?.events.map(event => event.turnId)).toEqual(['fresh-turn']);
      f.poll(); await settle();
      expect(fetchTrace.mock.calls.at(-1)?.[1]).toBe(1);
    } finally { f.close(); }
  });

  it('ignores a slow scene A result after scene B became current', async () => {
    const requests: Array<{ key: string; signal?: AbortSignal; result: ReturnType<typeof deferred<traces.AgentTraceSnapshot>> }> = [];
    const f = fixture({ fetchAgentTrace: (key, _after, _locale, signal) => {
      const result = deferred<traces.AgentTraceSnapshot>(); requests.push({ key, signal, result }); return result.promise;
    } });
    try {
      const first = requests[0]!;
      f.view.switchChannel(f.view.channels[1]); f.render();
      const second = requests.at(-1)!;
      second.result.resolve(traceSnapshot(second.key, 'scene-B')); await settle();
      expect(f.render().currentTask?.turnId).toBe('scene-B');
      first.result.resolve(traceSnapshot(first.key, 'scene-A')); await settle();
      expect(f.render().trace?.sessionKey).toBe(second.key);
      expect(f.view.currentTask?.turnId).toBe('scene-B');
      expect(first.signal?.aborted).toBe(true);
    } finally { f.close(); }
  });

  it('coalesces polling and manual refresh behind one slow request without restarting it', async () => {
    const result = deferred<traces.AgentTraceSnapshot>();
    const fetchTrace = vi.fn<typeof traces.fetchAgentTrace>(() => result.promise);
    const f = fixture({ fetchAgentTrace: fetchTrace });
    try {
      f.poll(); f.poll(); f.poll();
      void f.view.loadTrace();
      expect(fetchTrace).toHaveBeenCalledTimes(1);
      expect(fetchTrace.mock.calls[0]?.[3]?.aborted).toBe(false);
      result.resolve(traceSnapshot(f.view.sessionKey, 'slow-but-valid')); await settle();
      expect(f.render().traceLoading).toBe(false);
      expect(f.view.currentTask?.turnId).toBe('slow-but-valid');
    } finally { f.close(); }
  });

  it('retires old connection reads even when a new Host uses the same session key', async () => {
    const requests: Array<{ key: string; result: ReturnType<typeof deferred<traces.AgentTraceSnapshot>> }> = [];
    const f = fixture({ fetchAgentTrace: key => {
      const result = deferred<traces.AgentTraceSnapshot>(); requests.push({ key, result }); return result.promise;
    } });
    try {
      const first = requests[0]!;
      f.dispatch('zhin:api-base-changed'); f.render();
      void f.view.loadTrace();
      const second = requests.at(-1)!;
      second.result.resolve(traceSnapshot(second.key, 'new-connection')); await settle();
      first.result.resolve(traceSnapshot(first.key, 'retired-connection')); await settle();
      expect(f.render().trace?.events.map((event: traces.AgentTraceEvent) => event.turnId)).toEqual(['new-connection']);
    } finally { f.close(); }
  });

  it('does not write a completed read after unmount', async () => {
    const result = deferred<traces.AgentTraceSnapshot>();
    const f = fixture({ fetchAgentTrace: () => result.promise });
    await settle();
    const key = f.view.sessionKey;
    f.close();
    const writes = f.stateWrites;
    result.resolve(traceSnapshot(key, 'after-unmount')); await settle();
    expect(f.stateWrites).toBe(writes);
  });

  it('keeps each cancellation POST bound to its scene and does not clear a newer scene stop state', async () => {
    const first = deferred<boolean>(), second = deferred<boolean>();
    const cancel = vi.fn<typeof traces.cancelAgentTask>().mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
    const f = fixture({ cancelAgentTask: cancel });
    try {
      await settle(); f.render();
      const firstKey = f.view.sessionKey, stopFirst = f.view.stopActiveTask();
      f.view.switchChannel(f.view.channels[1]); f.render(); await settle(); f.render();
      const secondKey = f.view.sessionKey, stopSecond = f.view.stopActiveTask();
      first.resolve(true); await stopFirst;
      expect(f.render().cancellationFeedback).toBeNull();
      expect(f.view.stoppingTask).toBe(true);
      second.resolve(false); await stopSecond;
      expect(f.render().cancellationFeedback).toEqual({ kind: 'status', message: '当前会话没有运行中的任务。' });
      expect(f.view.stoppingTask).toBe(false);
      expect(cancel.mock.calls.map(([key]) => key)).toEqual([firstKey, secondKey]);
    } finally { f.close(); }
  });

  it('shows current cancellation feedback and retires its delayed refresh when the scene changes', async () => {
    vi.useFakeTimers();
    const fetchTrace = vi.fn<typeof traces.fetchAgentTrace>(async key => traceSnapshot(key, 'current'));
    const f = fixture({ fetchAgentTrace: fetchTrace, cancelAgentTask: async () => true });
    try {
      await settle(); f.render();
      await f.view.stopActiveTask();
      expect(f.render().cancellationFeedback).toEqual({ kind: 'status', message: '停止请求已提交。' });
      f.view.switchChannel(f.view.channels[1]); f.render(); await settle(); f.render();
      const requests = fetchTrace.mock.calls.length;
      await vi.advanceTimersByTimeAsync(240);
      expect(fetchTrace).toHaveBeenCalledTimes(requests);
      expect(f.render().cancellationFeedback).toBeNull();
    } finally { f.close(); }
  });

  it('refreshes the original current scene once after normal cancellation feedback', async () => {
    vi.useFakeTimers();
    const fetchTrace = vi.fn<typeof traces.fetchAgentTrace>(async key => traceSnapshot(key, 'current'));
    const cancel = vi.fn<typeof traces.cancelAgentTask>(async () => true);
    const f = fixture({ fetchAgentTrace: fetchTrace, cancelAgentTask: cancel });
    try {
      await settle(); f.render();
      const key = f.view.sessionKey, requests = fetchTrace.mock.calls.length;
      await f.view.stopActiveTask();
      await vi.advanceTimersByTimeAsync(240);
      expect(fetchTrace).toHaveBeenCalledTimes(requests + 1);
      expect(fetchTrace.mock.calls.at(-1)?.[0]).toBe(key);
      expect(cancel).toHaveBeenCalledExactlyOnceWith(key, 'zh-CN');
      expect(f.render().stoppingTask).toBe(false);
    } finally { f.close(); }
  });

  it('keeps current cancellation errors independent of successful trace refreshes with events, then clears them for a new owner', async () => {
    const cancel = vi.fn<typeof traces.cancelAgentTask>(async () => { throw new Error('cancellation rejected by server'); });
    const fetchTrace = vi.fn<typeof traces.fetchAgentTrace>(async key => traceSnapshot(key, 'current'));
    const f = fixture({ fetchAgentTrace: fetchTrace, cancelAgentTask: cancel });
    try {
      await settle(); f.render();
      const originalKey = f.view.sessionKey;
      expect(f.view.trace.events.length).toBeGreaterThan(0);
      await f.view.stopActiveTask();
      expect(f.render().cancellationFeedback).toEqual({ kind: 'error', message: 'cancellation rejected by server' });
      expect(f.view.traceNotice).toBeNull();
      fetchTrace.mockRejectedValueOnce(new Error('trace lookup unavailable'));
      await f.view.loadTrace(); await settle(); f.render();
      expect(f.view.traceNotice).toBe('trace lookup unavailable');
      expect(f.view.cancellationFeedback).toEqual({ kind: 'error', message: 'cancellation rejected by server' });
      await f.view.loadTrace(); await settle(); f.render();
      expect(f.view.trace.events.length).toBeGreaterThan(0);
      expect(f.view.traceNotice).toBeNull();
      expect(f.view.cancellationFeedback).toEqual({ kind: 'error', message: 'cancellation rejected by server' });
      f.poll(); await settle(); f.render();
      expect(f.view.cancellationFeedback).toEqual({ kind: 'error', message: 'cancellation rejected by server' });
      f.view.switchChannel(f.view.channels[1]); f.render(); await settle(); f.render();
      expect(f.view.cancellationFeedback).toBeNull();
      expect(cancel).toHaveBeenCalledExactlyOnceWith(originalKey, 'zh-CN');
    } finally { f.close(); }
  });

  it.each(['scene', 'connection', 'unmount'])('ignores a cancellation error after its %s retires without retrying the POST', async (retirement) => {
    const result = deferred<boolean>();
    const cancel = vi.fn<typeof traces.cancelAgentTask>(() => result.promise);
    const f = fixture({ cancelAgentTask: cancel });
    try {
      await settle(); f.render();
      const key = f.view.sessionKey, stop = f.view.stopActiveTask();
      if (retirement === 'scene') f.view.switchChannel(f.view.channels[1]);
      else if (retirement === 'connection') f.dispatch('zhin:auth-changed');
      else f.close();
      if (retirement !== 'unmount') { f.render(); await settle(); f.render(); }
      const writes = f.stateWrites;
      result.reject(new Error('old cancellation failed')); await stop;
      expect(cancel).toHaveBeenCalledExactlyOnceWith(key, 'zh-CN');
      if (retirement === 'unmount') expect(f.stateWrites).toBe(writes);
      else {
        expect(f.render().cancellationFeedback).toBeNull();
        expect(f.view.showInspector).toBe(false);
        expect(f.view.stoppingTask).toBe(false);
      }
    } finally { if (retirement !== 'unmount') f.close(); }
  });
});

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); FakeSocket.instances.length = 0; });

describe('Sandbox page transport boundary', () => {
  it('subscribes the current scene after ready, handles ACK as control, and switches exactly once', () => {
    const f = fixture();
    try {
      const view = f.ready(), socket = f.socket();
      expect(view.endpointId).toBe('stable-bot');
      expect(socket.frames).toEqual([{ op: 'subscribe', conversation: { type: 'private', id: 'sandbox-user' }, retain: true }]);
      socket.receive({ type: 'subscribed', id: 'sandbox-user', conversation: { type: 'private', id: 'sandbox-user' }, timestamp: 2 });
      expect(f.render().messages).toEqual([]);
      view.switchChannel(view.channels[1]);
      f.render();
      expect(socket.frames).toHaveLength(2);
      expect(socket.frames[1]).toEqual({ op: 'subscribe', conversation: { type: 'group', id: 'sandbox-group' }, retain: true });
      // The socket callback was created before this switch and must use the current scene ref.
      socket.receive({ type: 'ready', id: 'owner', endpoint: 'stable-bot', connectionId: 'new-connection', protocol: transport.SANDBOX_SCOPED_PROTOCOL, timestamp: 3 });
      expect(socket.frames.at(-1)).toEqual(socket.frames[1]);
    } finally { f.close(); }
  });

  it('merges the local optimistic input with repeated echoes and distinguishes the assistant and other scenes', () => {
    const f = fixture();
    try {
      const view = f.ready(), socket = f.socket();
      view.handleSendMessage('hello', text('hello'));
      const frame = socket.frames[1]!;
      expect(frame.messageId).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/u);
      socket.receive(echo(String(frame.messageId))); socket.receive(echo(String(frame.messageId)));
      expect(f.render().messages).toHaveLength(1);
      socket.receive(echo('other-page-message')); socket.receive(echo('other-page-message'));
      expect(f.render().messages.filter((message: playground.PlaygroundMessage) => message.type === 'sent')).toHaveLength(2);
      expect(socket.frames).toHaveLength(2); // Receiving a transport echo never submits another turn.
      socket.receive({ ...echo(String(frame.messageId)), direction: undefined, content: text('reply') });
      socket.receive(echo(String(frame.messageId), 'sandbox-user', 'group'));
      const messages = f.render().messages;
      expect(messages).toHaveLength(4);
      expect(messages.filter((message: playground.PlaygroundMessage) => message.id === frame.messageId).map((message: playground.PlaygroundMessage) => [message.channelType, message.type])).toEqual([
        ['private', 'sent'], ['private', 'received'], ['group', 'sent'],
      ]);
    } finally { f.close(); }
  });

  it.each(['closed', 'throws'])('preserves the editor and message list if the socket is %s before submission', (failure) => {
    const f = fixture();
    try {
      f.ready(); const socket = f.socket();
      f.view.setInputText('draft'); f.view.setPreviewSegments(text('draft'));
      const view = f.render(), clear = vi.fn(); view.editorRef.current = { clear };
      if (failure === 'closed') socket.readyState = 3; else socket.failSend = true;
      view.handleSendMessage('draft', text('draft'));
      const current = f.render();
      expect(current.inputText).toBe('draft'); expect(current.previewSegments).toEqual(text('draft'));
      expect(current.messages).toEqual([]); expect(clear).not.toHaveBeenCalled();
      expect(current.transportNotice).toBe('Sandbox 连接尚未就绪，消息未发送。');
      expect(socket.frames).toHaveLength(1);
    } finally { f.close(); }
  });

  it('does not send unknown controls to a legacy Host and retains its original message wire', () => {
    const f = fixture();
    try {
      const view = f.ready(null), socket = f.socket();
      expect(socket.frames).toEqual([]);
      socket.receive({ type: 'ready', id: 'owner', endpoint: 'legacy-bot', timestamp: 2 });
      f.render().switchChannel(view.channels[1]);
      expect(socket.frames).toEqual([]);
      f.render().handleSendMessage('legacy', text('legacy'));
      expect(socket.frames).toHaveLength(1);
      expect(socket.frames[0]).toMatchObject({ type: 'group', id: 'sandbox-group', content: text('legacy') });
      expect(f.render().transportNotice).toBeNull();
    } finally { f.close(); }
  });

  it('does not interpret approval-action echoes as another question or an accepted approval', () => {
    const f = fixture();
    try {
      f.ready(); const socket = f.socket();
      socket.receive({ ...echo('choice'), content: [{ type: 'action', data: { id: 'yes', payload: 'yes' } }] });
      expect(f.render().messages).toEqual([]);
      expect(socket.frames).toHaveLength(1);
      socket.receive({ type: 'error', id: 'sandbox-user', content: text('approval rejected'), timestamp: 2 });
      expect(f.render().transportNotice).toBe('approval rejected');
      expect(f.view.messages).toEqual([]);
    } finally { f.close(); }
  });

  it('keeps demo ready read-only even with the new protocol marker', () => {
    const f = fixture();
    try {
      const view = f.ready(transport.SANDBOX_SCOPED_PROTOCOL, false);
      view.handleSendMessage('hello', text('hello')); view.sendInteractiveAction('yes');
      expect(f.socket().frames).toEqual([]); expect(f.render().messages).toEqual([]);
      expect(f.view.canExecute).toBe(false);
    } finally { f.close(); }
  });

  it('scopes edits by the canonical conversation, preserving same-ID messages in other scenes and directions', () => {
    const f = fixture();
    try {
      f.ready(); const socket = f.socket();
      socket.receive({ ...echo('same', 'room', 'private'), direction: undefined, content: text('private') });
      socket.receive({ ...echo('same', 'room', 'group'), direction: undefined, content: text('group') });
      socket.receive({ ...echo('same', 'room', 'group'), content: text('user input') });
      socket.receive({ type: 'edit', id: 'room', conversation: { type: 'group', id: 'room' }, messageId: 'same', content: text('edited group'), timestamp: 6 });
      expect(f.render().messages.map((message: playground.PlaygroundMessage) => message.content[0]!.data.text)).toEqual(['private', 'edited group', 'user input']);
    } finally { f.close(); }
  });

  it('reconnects with a new handshake and subscription without replaying submitted input or accepting retired socket frames', async () => {
    vi.useFakeTimers();
    const f = fixture();
    try {
      f.ready(); const first = f.socket(), stale = first.onmessage;
      f.view.handleSendMessage('once', text('once'));
      first.close(); f.render();
      await vi.advanceTimersByTimeAsync(500);
      const second = f.socket(); expect(second).not.toBe(first);
      expect(second.frames).toEqual([]);
      stale?.({ data: JSON.stringify({ ...echo('stale'), content: text('must not appear') }) });
      expect(f.render().messages).toHaveLength(1);
      f.ready();
      expect(second.frames).toEqual([{ op: 'subscribe', conversation: { type: 'private', id: 'sandbox-user' }, retain: true }]);
      expect(f.render().messages).toHaveLength(1);
    } finally { f.close(); }
  });

  it('connects to the chosen Sandbox account path and forgets it only once `/sandbox` confirms it is gone (#1250 b116 M1)', () => {
    const f = fixture();
    const key = transport.sandboxWsPathStorageKey('http://localhost');
    try {
      const first = f.socket();
      expect(new URL(first.url).pathname).toBe('/sandbox');
      first.open();
      const endpoints = [{ id: 'sandbox-bot', path: '/sandbox/sandbox-bot', default: true }, { id: 'sandbox-bot2', path: '/sandbox/sandbox-bot2' }];
      first.receive({ type: 'ready', id: 'owner', endpoint: 'sandbox-bot', protocol: transport.SANDBOX_SCOPED_PROTOCOL, canExecute: true, timestamp: 1,
        endpoints: [...endpoints, { id: 'evil', path: 'https://elsewhere.example/sandbox' }] });
      f.render();
      expect(f.view.sandboxEndpoints.map((entry: { id: string }) => entry.id)).toEqual(['sandbox-bot', 'sandbox-bot2']);
      f.view.selectSandboxEndpoint('sandbox-bot2');
      // Stored per Host (apiBase), never under the bare key.
      expect(f.storage.get(key)).toBe('/sandbox/sandbox-bot2');
      expect(f.storage.has(transport.SANDBOX_WS_PATH_STORAGE_KEY)).toBe(false);
      const second = f.socket();
      expect(second).not.toBe(first); expect(first.readyState).toBe(3);
      expect(new URL(second.url).pathname).toBe('/sandbox/sandbox-bot2');
      second.open();
      second.receive({ type: 'ready', id: 'owner', endpoint: 'sandbox-bot2', protocol: transport.SANDBOX_SCOPED_PROTOCOL, canExecute: true, timestamp: 2, endpoints });
      expect(f.render().endpointId).toBe('sandbox-bot2');
      // Choosing the account already connected does not reconnect.
      f.view.selectSandboxEndpoint('sandbox-bot2');
      expect(f.socket()).toBe(second);

      // A Host restart / network blip / 401: closing before `ready` keeps the choice.
      const failChosen = (times: number) => {
        for (let index = 0; index < times; index += 1) {
          f.dispatch('zhin:api-base-changed');
          const socket = f.socket();
          expect(new URL(socket.url).pathname).toBe('/sandbox/sandbox-bot2');
          socket.close();
          expect(f.storage.get(key)).toBe('/sandbox/sandbox-bot2');
        }
      };
      failChosen(transport.SANDBOX_PATH_PROBE_AFTER_FAILURES);
      // Then the page asks `/sandbox`; the account is still listed, so it goes back to it.
      f.dispatch('zhin:api-base-changed');
      const probe = f.socket();
      expect(new URL(probe.url).pathname).toBe('/sandbox');
      probe.open();
      probe.receive({ type: 'ready', id: 'owner', endpoint: 'sandbox-bot', protocol: transport.SANDBOX_SCOPED_PROTOCOL, canExecute: true, timestamp: 3, endpoints });
      const back = f.socket();
      expect(back).not.toBe(probe);
      expect(new URL(back.url).pathname).toBe('/sandbox/sandbox-bot2');
      expect(f.storage.get(key)).toBe('/sandbox/sandbox-bot2');
      // The probe's `ready` did not switch the page to the default account.
      expect(f.render().endpointId).toBe('sandbox-bot2');
      back.close();

      // The account really was removed: `/sandbox` no longer lists it, so the page forgets it there.
      failChosen(transport.SANDBOX_PATH_PROBE_AFTER_FAILURES - 1);
      f.dispatch('zhin:api-base-changed');
      const confirm = f.socket();
      expect(new URL(confirm.url).pathname).toBe('/sandbox');
      confirm.open();
      confirm.receive({ type: 'ready', id: 'owner', endpoint: 'sandbox-bot', protocol: transport.SANDBOX_SCOPED_PROTOCOL, canExecute: true, timestamp: 4,
        endpoints: [endpoints[0]] });
      expect(f.socket()).toBe(confirm);
      expect(f.storage.get(key) ?? '').toBe('');
      expect(f.render().endpointId).toBe('sandbox-bot');
    } finally { f.close(); }
  });

  it('keeps the account choice of each Host apart (#1250 b116)', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k) });
    try {
      transport.writeSandboxWsPath('http://host-a:8086', '/sandbox/a');
      expect(transport.readSandboxWsPath('http://host-a:8086/')).toBe('/sandbox/a');
      expect(transport.readSandboxWsPath('http://host-b:8086')).toBeUndefined();
      transport.writeSandboxWsPath('http://host-b:8086', '/sandbox/b');
      transport.writeSandboxWsPath('http://host-a:8086', undefined);
      expect(transport.readSandboxWsPath('http://host-a:8086')).toBeUndefined();
      expect(transport.readSandboxWsPath('http://host-b:8086')).toBe('/sandbox/b');
    } finally { vi.unstubAllGlobals(); }
  });

  it('drops the old protocol capability immediately when the Host connection changes', () => {
    const f = fixture();
    try {
      f.ready(); const first = f.socket();
      f.dispatch('zhin:api-base-changed');
      const second = f.socket();
      expect(second).not.toBe(first); expect(first.readyState).toBe(3);
      expect(f.render().canExecute).toBe(false);
      second.open(); second.receive({ type: 'ready', id: 'owner', endpoint: 'legacy-bot', timestamp: 3 });
      f.render().switchChannel(f.view.channels[1]);
      expect(second.frames).toEqual([]);
      f.view.handleSendMessage('legacy', text('legacy'));
      expect(second.frames).toHaveLength(1);
      expect(second.frames[0]).not.toHaveProperty('op');
    } finally { f.close(); }
  });

  it('creates different message UUIDs at the same frozen timestamp', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-30T00:00:00Z'));
    const f = fixture();
    try {
      f.ready();
      f.view.handleSendMessage('a', text('a')); f.view.handleSendMessage('b', text('b'));
      expect(new Set(f.socket().frames.filter(frame => frame.messageId).map(frame => frame.messageId)).size).toBe(2);
    } finally { f.close(); }
  });

  it('creates different new-conversation UUIDs at the same frozen timestamp', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-30T00:00:00Z'));
    const f = fixture();
    try {
      f.ready();
      f.view.addSession(); f.view.addSession();
      const sessions = f.render().channels.slice(3);
      expect(sessions).toHaveLength(2); expect(sessions[0].id).not.toBe(sessions[1].id);
      expect(sessions.every((session: playground.PlaygroundSession) => session.id.startsWith('private-'))).toBe(true);
    } finally { f.close(); }
  });

  it('includes simulated senderId, senderName, and senderRole in outbound text and interactive action frames', () => {
    const f = fixture();
    try {
      f.ready();
      f.view.setSenderId('qa-admin');
      f.view.setSenderName('QA Admin');
      f.view.setSenderRole('admin');
      const view = f.render();
      view.handleSendMessage('/help', text('/help'));
      view.sendInteractiveAction('confirm:1');
      const frames = f.socket().frames;
      expect(frames[1]).toMatchObject({
        senderId: 'qa-admin',
        senderName: 'QA Admin',
        senderRole: 'admin',
        content: text('/help'),
      });
      expect(frames[2]).toMatchObject({
        senderId: 'qa-admin',
        senderName: 'QA Admin',
        senderRole: 'admin',
        content: [{ type: 'action', data: { id: 'confirm:1', payload: 'confirm:1' } }],
      });
    } finally { f.close(); }
  });
});

describe('#1250 b114: switching sessions mid-reply and answering a recovered prompt', () => {
  it('keeps a reply that finishes in the session the person switched away from, and counts it as unread', () => {
    const f = fixture();
    try {
      f.ready();
      const [first, second] = f.view.channels as playground.PlaygroundSession[];
      const frame = { type: first!.type, id: first!.id, conversation: { type: first!.type, id: first!.id },
        messageId: 'background-reply', bot: 'stable-bot', timestamp: 10, revision: 1, streaming: true, content: text('part one') };
      f.socket().receive(frame); f.render();
      f.view.switchChannel(second); f.render();
      f.socket().receive({ ...frame, revision: 2, streaming: false, content: text('part one, part two'), timestamp: 20 }); f.render();
      expect(f.view.activeChannel).toMatchObject({ id: second!.id, type: second!.type });
      expect(f.view.channels.find((row: playground.PlaygroundSession) => row.id === first!.id)?.unread).toBe(1);
      f.view.switchChannel(f.view.channels.find((row: playground.PlaygroundSession) => row.id === first!.id)); f.render();
      const rows = f.view.messages.filter((row: playground.PlaygroundMessage) => row.id === 'background-reply');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ channelId: first!.id, revision: 2, streaming: false, content: text('part one, part two') });
      expect(f.view.channels.find((row: playground.PlaygroundSession) => row.id === first!.id)?.unread).toBe(0);
    } finally { f.close(); }
  });

  it('M1: a frame of a session the page does not list is added with one unread, never switched to', () => {
    const f = fixture();
    try {
      f.ready();
      const active = f.view.activeChannel as playground.PlaygroundSession;
      const scene = { type: 'private', id: 'someone-elses-session' };
      f.socket().receive({ ...scene, conversation: scene, messageId: 'foreign-reply', bot: 'stable-bot', timestamp: 10, content: text('not yours') });
      f.render();
      expect(f.view.activeChannel).toMatchObject({ id: active.id, type: active.type });
      expect(f.view.channels.find((row: playground.PlaygroundSession) => row.id === scene.id)).toMatchObject({ unread: 1 });
      // A later revision of the same reply does not count twice.
      f.socket().receive({ ...scene, conversation: scene, messageId: 'foreign-reply', bot: 'stable-bot', timestamp: 11, revision: 2, content: text('still not yours') });
      f.render();
      expect(f.view.channels.find((row: playground.PlaygroundSession) => row.id === scene.id)).toMatchObject({ unread: 1 });
      expect(f.view.activeChannel).toMatchObject({ id: active.id, type: active.type });
    } finally { f.close(); }
  });

  it('L3/L4: background frames neither refresh pending prompts nor change the speaker role or the notice', () => {
    const f = fixture();
    try {
      f.ready();
      const [first, second] = f.view.channels as playground.PlaygroundSession[];
      const background = { type: second!.type, id: second!.id };
      const epoch = f.view.pendingRefreshEpoch;
      f.socket().receive({ ...background, conversation: background, messageId: 'bg-reply', bot: 'stable-bot', timestamp: 10, content: text('bg') });
      f.socket().receive({ ...background, conversation: background, direction: 'inbound', messageId: 'bg-echo', senderId: 'console-u1',
        simulated: false, senderTrustLevel: 'owner', senderChatRole: 'owner', content: text('typed elsewhere'), timestamp: 11 });
      f.socket().receive({ type: 'error', conversation: background, id: background.id, content: text('background failure'), timestamp: 12 });
      f.render();
      expect(f.view.pendingRefreshEpoch).toBe(epoch);
      expect(f.view.serverRole).toBeNull();
      expect(f.view.transportNotice).toBeNull();
      // The shown session's frames still do all three.
      const shown = { type: first!.type, id: first!.id };
      f.socket().receive({ ...shown, conversation: shown, direction: 'inbound', messageId: 'fg-echo', senderId: 'console-u1',
        simulated: false, senderTrustLevel: 'owner', senderChatRole: 'owner', content: text('typed here'), timestamp: 13 });
      f.socket().receive({ type: 'error', conversation: shown, id: shown.id, content: text('shown failure'), timestamp: 14 });
      f.render();
      expect(f.view.pendingRefreshEpoch).toBe(epoch + 2);
      expect(f.view.serverRole).toMatchObject({ trustLevel: 'owner' });
      expect(f.view.transportNotice).toBe('shown failure');
    } finally { f.close(); }
  });

  it('answers a recovered prompt as the simulated speaker it was asked of, or with the chat identity', () => {
    const f = fixture();
    try {
      f.ready();
      f.view.setSenderId('someone-else'); const view = f.render();
      view.sendInteractiveAction('zhin:ask:a:0', 'prompt-a', undefined, { kind: 'simulated', senderId: '~sim:dev-user' });
      view.sendInteractiveAction('zhin:ask:b:0', 'prompt-b', undefined, { kind: 'self' });
      view.sendInteractiveAction('zhin:ask:c:0', 'prompt-c', undefined, { kind: 'anyone' });
      const [simulated, identity, anyone] = f.socket().frames.slice(-3);
      // A prompt asked of someone else is never answered from this page.
      const before = f.socket().frames.length;
      expect(view.sendInteractiveAction('zhin:ask:d:0', 'prompt-d', undefined, { kind: 'other' })).toBe(false);
      expect(f.socket().frames).toHaveLength(before);
      expect(simulated).toMatchObject({ senderId: '~sim:dev-user' }); expect(simulated!.asMe).toBeUndefined();
      expect(identity).toMatchObject({ asMe: true });
      expect(anyone).toMatchObject({ senderId: 'someone-else' }); expect(anyone!.asMe).toBeUndefined();
    } finally { f.close(); }
  });
});

describe('Sandbox composer quick commands and approval label (#1250)', () => {
  it('asks the Host for the live binding\'s quick commands per conversation and offers nothing when it cannot answer', async () => {
    const reads: unknown[][] = [];
    let answer: composer.SandboxCommandHints | null = { prefix: '/', menu: '/菜单', quick: ['/菜单', '/ping'] };
    const f = fixture({ readWorkspaceDirectory: async () => null, readSandboxCommandHints: async (...args) => { reads.push(args); return answer; } });
    try {
      expect(f.render().commandHints).toBeNull();
      f.ready();
      await vi.waitFor(() => expect(f.render().commandHints).toEqual({ prefix: '/', menu: '/菜单', quick: ['/菜单', '/ping'] }));
      expect(reads[0]!.slice(0, 3)).toEqual(['page-connection', { type: f.view.activeChannel.type, id: f.view.activeChannel.id }, 'zh-CN']);
      answer = null;
      f.view.switchChannel({ ...f.view.channels[0], id: 'another-room', type: 'group', name: 'another' });
      f.render();
      await vi.waitFor(() => expect(reads.length).toBe(2));
      expect(f.render().commandHints).toBeNull();
    } finally { f.close(); }
  });

  it('reads the Host answer defensively and labels only Host-marked approval prompts', async () => {
    const respond = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: status < 400, status, json: async () => body })));
    vi.stubGlobal('window', { location: { origin: 'http://localhost' } });
    vi.stubGlobal('localStorage', { getItem: () => null });
    const context = { apiBase: 'http://host', headers: { Authorization: 'Bearer t' } };
    respond(200, { success: true, data: { prefix: '', menu: '菜单', quick: ['菜单', 3, ''] } });
    expect(await composer.readSandboxCommandHints('c1', { type: 'group', id: 'room' }, 'zh-CN', undefined, context)).toEqual({
      prefix: '',
      menu: '菜单',
      quick: ['菜单'],
      commands: [{ name: '菜单', text: '菜单' }],
    });
    const url = new URL(String((fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0]));
    expect(url.pathname).toBe('/api/conversations/workspaces/commands');
    expect(Object.fromEntries(url.searchParams)).toEqual({ connectionId: 'c1', type: 'group', id: 'room', locale: 'zh-CN' });
    respond(200, {
      success: true,
      data: {
        prefix: '#',
        menu: '#菜单',
        quick: ['#菜单'],
        commands: [
          { name: '菜单', text: '#菜单', description: '查看菜单' },
          { name: 'ping', text: '#ping' },
          { name: '', text: '#bad' },
        ],
      },
    });
    expect(await composer.readSandboxCommandHints('c1', { type: 'group', id: 'room' }, 'zh-CN', undefined, context)).toEqual({
      prefix: '#',
      menu: '#菜单',
      quick: ['#菜单'],
      commands: [
        { name: '菜单', text: '#菜单', description: '查看菜单' },
        { name: 'ping', text: '#ping' },
      ],
    });
    for (const [status, body] of [[404, {}], [503, { success: false }], [200, { success: true, data: { quick: [] } }]] as const) {
      respond(status, body);
      expect(await composer.readSandboxCommandHints('c1', { type: 'group', id: 'room' }, 'en', undefined, context)).toBeNull();
    }
    vi.unstubAllGlobals();

    const keyboard = (data: Record<string, unknown>) => ({ type: 'keyboard', data: { rows: [[{ id: 'a', label: '放弃', payload: 'quit' }]], ...data } });
    const message = (content: unknown[], extra: Partial<playground.PlaygroundMessage> = {}) => ({ type: 'received' as const, content: content as never, ...extra });
    // Game cards and menu pages carry keyboards too: no label.
    expect(composer.isApprovalPrompt(message([{ type: 'markdown', data: { content: '猜数字' } }, keyboard({})]))).toBe(false);
    expect(composer.isApprovalPrompt(message([keyboard({ purpose: 'approval' })]))).toBe(true);
    // A text-only approval card that marks its body is recognised as well.
    expect(composer.isApprovalPrompt(message([{ type: 'text', data: { text: '批准：/approve tap_1', purpose: 'approval' } }]))).toBe(true);
    expect(composer.isApprovalPrompt(message([keyboard({ purpose: 'approval' })], { interactionReadOnly: true }))).toBe(false);
    expect(composer.isApprovalPrompt({ ...message([keyboard({ purpose: 'approval' })]), type: 'sent' })).toBe(false);
  });
});

describe('Sandbox @bot shortcut and segment fallback (#1250)', () => {
  it('offers the connected bot as an @ target in the [@name] form the inbound parser reads', async () => {
    const f = fixture();
    try {
      f.ready();
      // ready.endpoint is the bot id the page knows; the @ list and the @ button both target it.
      expect(f.render().atSuggestions).toContainEqual({ id: 'stable-bot', name: 'stable-bot' });
      const source = await readFile(new URL('../pages/index/SandboxChat.tsx', import.meta.url), 'utf8');
      expect(source).toContain('editorRef.current?.insertAt(endpointId, endpointId)');
      const editor = await readFile(new URL('../pages/index/RichTextEditor.tsx', import.meta.url), 'utf8');
      // The editor serializes a mention chip as `[@name]` text plus a mention segment targeting the id.
      expect(editor).toContain('text += `[@${name}]`');
    } finally { f.close(); }
  });

  it('renders markdown source and button labels instead of [type] or raw JSX', () => {
    const jsx = (type: string, props: Record<string, unknown>) => ({ $jsx: 'zhin.jsx/1', type, props });
    const card = jsx('markdown', { children: ['## 猜数字\n', jsx('button', { label: '放弃', payload: 'quit' }), jsx('button', { children: '再来' })] });
    expect(segmentFallbackText(card)).toBe('## 猜数字\n[放弃][再来]');
    expect(segmentFallbackText({ type: 'markdown', data: { content: '**粗体**' } })).toBe('**粗体**');
    // Markdown whose content is still an unrendered JSX tree.
    expect(segmentFallbackText({ type: 'markdown', data: { content: card } })).toBe('## 猜数字\n[放弃][再来]');
    expect(segmentFallbackText({ type: 'keyboard', data: { rows: [[{ label: '上一页' }, { label: '下一页' }]] } })).toBe('[上一页] [下一页]');
    expect(segmentFallbackText(jsx('keyboard', { rows: [[{ label: '确认' }]] }))).toBe('[确认]');
    expect(segmentFallbackText({ type: 'card', data: { title: 'x' } })).toBeUndefined();
    expect(segmentPreviewText({ type: 'card', data: { title: 'x' } })).toBe('[card]');
    expect(JSON.stringify([card].map(segmentPreviewText))).not.toContain('$jsx');
    // Cycles and deep trees stay bounded.
    let deep: unknown = 'leaf';
    for (let i = 0; i < 100; i += 1) deep = jsx('span', { children: deep });
    expect(segmentFallbackText(deep)).toBeUndefined();
  });
});

describe('Sandbox page upload flow (ADR 0064 D13, I1)', () => {
  it('uploads a picked file to the endpoint and conversation, then inserts the hosted link segment', async () => {
    const f = fixture();
    const view = f.ready();
    const insertUploaded = vi.fn();
    view.editorRef.current = { insertUploaded };
    const url = `http://127.0.0.1:8086/pub/sandbox-media/0123456789abcdef/${'A'.repeat(22)}?exp=1900000000&sig=${'B'.repeat(43)}`;
    const reply = { id: 'A'.repeat(22), kind: 'file', mime: 'application/pdf', size: 9, name: 'notes.pdf', expiresAt: 1_900_000_000_000, url };
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, status: 201, json: async () => ({ success: true, data: reply }) }));
    vi.stubGlobal('fetch', fetchMock);
    const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3, 4])], 'notes.pdf', { type: 'application/pdf' });
    view.uploadFiles([file]);
    await vi.waitFor(() => expect(insertUploaded).toHaveBeenCalledTimes(1));
    const [target, init] = fetchMock.mock.calls[0]!;
    const request = new URL(target);
    expect(request.pathname).toBe('/api/sandbox/media/stable-bot');
    expect(Object.fromEntries(request.searchParams)).toEqual({ type: view.activeChannel.type, id: view.activeChannel.id });
    expect(init).toMatchObject({ method: 'POST', body: file, headers: { 'content-type': 'application/pdf', 'x-zhin-file-name': 'notes.pdf' } });
    expect(insertUploaded.mock.calls[0]![0]).toEqual(inboundSyntax.sandboxInboundMediaSegment('file', url, { mime_type: 'application/pdf', size: 9, file_name: 'notes.pdf' }));
    expect(insertUploaded.mock.calls[0]![0]).toMatchObject({ type: 'file', data: { media: { kind: 'url', value: url }, name: 'notes.pdf' } });
    f.close();
  });

  it('reports a refused upload next to the composer and inserts nothing', async () => {
    const f = fixture();
    const view = f.ready();
    const insertUploaded = vi.fn();
    view.editorRef.current = { insertUploaded };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 507, json: async () => ({ success: false, code: 'uploader_quota_exceeded', error: 'quota used up' }) })));
    view.uploadFiles([new File([new Uint8Array([1])], 'big.bin')]);
    await vi.waitFor(() => expect(f.render().uploads).toEqual([expect.objectContaining({ name: 'big.bin', state: 'failed', message: 'quota used up' })]));
    expect(insertUploaded).not.toHaveBeenCalled();
    f.close();
  });

  it('wires drop, paste and the attachment buttons through console-ui controls', () => {
    expect(source).toContain('onFiles={canExecute ? uploadFiles : undefined}');
    expect(source).toMatch(/<Input ref=\{fileInputRef\} type="file"/u);
    expect(source).toMatch(/<Input ref=\{voiceInputRef\} type="file" accept="audio\/\*"/u);
    expect(source).toContain('resolveHostedMedia: hostedMedia.resolve');
  });
});
