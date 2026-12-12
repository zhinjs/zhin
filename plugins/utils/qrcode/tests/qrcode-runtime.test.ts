import { CommandIndex, commandFeatureId, type CommandDefinition } from 'zhin.js/command';
import { createCapabilitySlot, rootPluginId, type RuntimeSnapshot } from 'zhin.js/plugin-runtime';
import { describe, expect, it, vi } from 'vitest';
import { parseCommandDefinition } from 'zhin.js/command';
import { isRawContent } from '@zhin.js/core/runtime';
import { pluginConsoleRpcToken } from 'zhin.js';
import { generateQrCode } from 'zhin.js/qrcode';
import { buildQrDataUrl, isScannableImageUrl, qrImageSegment } from '../src/qrcode-lib.js';
import generateTool from '../skills/qrcode/tools/qrcode_generate/index.js';
import plugin from '../plugin.js';
import qrcodeCommand from '../commands/gen/index.js';
import scanCommand from '../commands/scan/[url]/index.js';
import { QR_DEFAULT_SIZE, QR_HISTORY_LIMIT } from '../src/constants.js';
import { QrCodeHistory, qrCodeHistoryStore } from '../src/history.js';
import { ToolIndex, toolFeatureId } from '@zhin.js/tool';

describe('@zhin.js/plugin-qrcode', () => {
  it('defines a valid Plugin Runtime entry', () => {
    expect(plugin.name).toBe('qrcode');
  });

  it('builds the QR image locally as a PNG data URL', async () => {
    const url = await buildQrDataUrl('hello');
    expect(url).toMatch(/^data:image\/png;base64,/);
    expect(url).toBe((await generateQrCode('hello', { width: 300 })).toDataUrl());
    expect(await qrImageSegment('hello')).toEqual([{ type: 'image', data: { url } }]);
  });

  it('executes declared text and size through the real parser', async () => {
    expect(parseCommandDefinition(qrcodeCommand)).toBe(qrcodeCommand);
    expect(parseCommandDefinition(scanCommand)).toBe(scanCommand);
    const result = await commandIndex('gen', qrcodeCommand).dispatch({ input: 'gen hello beautiful world --size 512' });
    expect(result.status).toBe('executed');
    expect(isRawContent(result.value) && result.value.payload).toEqual({ type: 'image', data: { url: await buildQrDataUrl('hello beautiful world', 512) } });
  });

  it('uses defaults and reports invalid size without creating an image', async () => {
    const index = commandIndex('gen', qrcodeCommand);
    const result = await index.dispatch({ input: 'gen ping' });
    expect(isRawContent(result.value) && result.value.payload).toEqual({ type: 'image', data: { url: await buildQrDataUrl('ping') } });
    const invalid = await index.dispatch({ input: 'gen ping -s 10' });
    expect(invalid).toMatchObject({ status: 'invalid', issues: [{ field: '--size' }] });
    expect(invalid.value).toBeUndefined();
    const help = await index.dispatch({ input: 'gen --help', commandPrefix: '#' });
    expect(String(help.value)).toContain('#生成二维码 <text> [--size <integer>]');
    expect(String(help.value)).toContain('默认值：300');
  });

  it('never sends the QR content to a third party: command, Agent tool and Console action agree', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    try {
      const secret = 'otpauth://totp/acme?secret=JBSWY3DPEHPK3PXP';
      const local = await buildQrDataUrl(secret);
      const command = await commandIndex('gen', qrcodeCommand).dispatch({ input: `gen ${secret}` });
      expect(isRawContent(command.value) && command.value.payload).toEqual({ type: 'image', data: { url: local } });
      expect(JSON.parse(String(await generateTool.execute({ text: secret }, {} as never)))).toEqual([{ type: 'image', data: { url: local } }]);

      let rpc: { methods: ReadonlyMap<string, { handler: (input: unknown, call: unknown) => any }> } | undefined;
      await (plugin as unknown as { setup: (context: unknown) => unknown }).setup({
        resources: { provide: (token: unknown, value: never) => { if (token === pluginConsoleRpcToken) rpc = value; } },
        lifecycle: { add: () => undefined },
      });
      // Methods are declared under their real names; nothing is added to the map afterwards.
      expect([...rpc!.methods.keys()]).toEqual(['status', 'generate', 'clear-history']);
      expect((await rpc!.methods.get('generate')!.handler({ text: secret, width: 300 }, {})).dataUrl).toBe(local);
      expect((await rpc!.methods.get('status')!.handler({}, {})).recentCount).toBe(1);
      // A Console generation keeps its image for the page's preview column.
      expect((await rpc!.methods.get('status')!.handler({}, {})).history[0].dataUrl).toBe(local);
      await rpc!.methods.get('clear-history')!.handler({}, {});
      expect((await rpc!.methods.get('status')!.handler({}, {})).recentCount).toBe(0);
      // A clear while a Console generation is still running wins over that generation.
      const inFlight = rpc!.methods.get('generate')!.handler({ text: 'in-flight', width: 300 }, {});
      await rpc!.methods.get('clear-history')!.handler({}, {});
      expect((await inFlight).dataUrl).toMatch(/^data:image\/png;base64,/);
      expect((await rpc!.methods.get('status')!.handler({}, {})).recentCount).toBe(0);
      const page = (await import('../pages/index/index.ts')).default as unknown as {
        (): unknown;
        spec?: {
          actions?: readonly { name: string; modal?: boolean; display?: string; result?: unknown }[];
          sections?: readonly { id?: string; columns?: readonly { key: string; type?: string; kind?: string }[] }[];
        };
      };
      expect(JSON.stringify(page())).toContain('clear-history');
      expect(JSON.stringify(page())).not.toContain('clearHistory');
      const generateAction = page.spec?.actions?.find(action => action.name === 'generate');
      expect(generateAction?.result).toBeUndefined();
      expect(generateAction?.modal).toBe(true);
      expect(generateAction?.display).toBe('dialog');
      const qrCol = page.spec?.sections?.find(s => s.id === 'history')?.columns?.find(c => c.key === 'dataUrl');
      expect(qrCol).toMatchObject({ type: 'image', kind: 'image' });

      expect(fetchMock).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it('counts chat, Agent and Console generations in one record list with one default size (#1250 qrcode-page-records)', async () => {
    const provided = new Map<unknown, unknown>();
    let rpc: { methods: ReadonlyMap<string, { handler: (input: unknown, call: unknown) => any }> } | undefined;
    await (plugin as unknown as { setup: (context: unknown) => unknown }).setup({
      resources: { provide: (token: unknown, value: never) => { provided.set(token, value); if (token === pluginConsoleRpcToken) rpc = value; } },
      lifecycle: { add: () => undefined },
    });
    const history = provided.get(qrCodeHistoryStore) as QrCodeHistory;
    expect(history).toBeInstanceOf(QrCodeHistory);
    const resources = new Map<string, unknown>([[qrCodeHistoryStore.id, history]]);

    const chat = await commandIndex('gen', qrcodeCommand, resources).dispatch({ input: 'gen private-chat-secret' });
    expect(chat.status).toBe('executed');
    // The Agent tool runs through the real ToolIndex execution path with the owner's resources.
    const owner = rootPluginId();
    const toolSlot = createCapabilitySlot({ owner, feature: toolFeatureId, localName: 'qrcode_generate',
      source: '/skills/qrcode/tools/qrcode_generate/index.ts', definition: generateTool });
    const tools = new ToolIndex([toolSlot], { generation: 1, root: owner,
      tree: new Map([[owner, { id: owner, instanceKey: 'root', packageName: '@test/plugin', packageRoot: '/test', children: [] }]]),
      config: new Map([[owner, {}]]), resources: new Map([[owner, resources]]), capabilities: new Map([[toolSlot.id, toolSlot]]), projections: new Map(),
    } satisfies RuntimeSnapshot);
    const agentResult = await tools.execute({ requester: owner, name: 'qrcode_generate', input: { text: 'agent-group-secret' }, invocation: {
      signal: new AbortController().signal, traceId: 'trace-1', turnId: 'turn-1', sessionKey: 'session-1',
      origin: { kind: 'http', sessionId: 'session-1' }, principal: { subjectId: 'user-1', roles: ['user'] },
      policy: { permissions: ['user'], unattended: false, network: { enabled: false } } } as never });
    expect(JSON.parse(String(agentResult))[0].data.url).toBe(await buildQrDataUrl('agent-group-secret'));
    // A blank Console size uses the same default as the chat command; the action still returns the image.
    const consoleResult = await rpc!.methods.get('generate')!.handler({ text: 'from-console', width: '' }, {});
    expect(consoleResult.dataUrl).toBe(await buildQrDataUrl('from-console', QR_DEFAULT_SIZE));

    const status = await rpc!.methods.get('status')!.handler({}, {});
    expect(status.recentCount).toBe(3);
    expect(status.history.map((item: { source: string; content: string }) => [item.source, item.content]))
      .toEqual([['console', 'from-console'], ['agent', ''], ['command', '']]);
    expect(status.history.every((item: { size: number }) => item.size === QR_DEFAULT_SIZE)).toBe(true);
    expect(new Date(status.history[0].createdAt).toISOString()).toBe(status.history[0].createdAt);
    // Neither chat content nor chat image bytes reach the Console status: only the Console's own
    // generation keeps its image (the page's preview column), and the image encodes only its content.
    const json = JSON.stringify(status);
    for (const hidden of ['private-chat-secret', 'agent-group-secret']) expect(json).not.toContain(hidden);
    expect(status.history[0].dataUrl).toBe(consoleResult.dataUrl);
    for (const chatItem of status.history.slice(1)) expect(chatItem).not.toHaveProperty('dataUrl');
    expect(json.split('data:image').length - 1).toBe(1);

    // The page shows the same default, the viewer's time zone, and a source note instead of chat content.
    const page = (await import('../pages/index/index.ts')).default as unknown as () => { spec: { actions: Array<{ name: string; fields?: Array<{ key: string; defaultValue?: string }> }>;
      sections: Array<{ columns?: Array<{ key: string; type?: string; render?: (value: unknown, row: unknown, ctx: unknown) => unknown }> }> } };
    const { spec } = page();
    expect(spec.actions.find(action => action.name === 'generate')!.fields!.find(field => field.key === 'width')!.defaultValue).toBe(String(QR_DEFAULT_SIZE));
    const columns = spec.sections[0]!.columns!;
    expect(columns.find(column => column.key === 'createdAt')!.type).toBe('datetime');
    const content = columns.find(column => column.key === 'content')!.render!;
    expect(content('', { source: 'command' }, { locale: 'zh-CN' })).toBe('聊天中生成（内容不显示）');
    expect(content('', { source: 'agent' }, { locale: 'en' })).toBe('Generated in chat (content not shown)');
    expect(content('from-console', { source: 'console' }, { locale: 'zh-CN' })).toBe('from-console');
    expect(qrcodeCommand.options?.size?.default).toBe(QR_DEFAULT_SIZE);
  });

  it('logs instead of recording when the history store is unavailable', async () => {
    const debug = vi.fn();
    const { getLogger } = await import('zhin.js');
    const logger = getLogger('qrcode');
    const spy = vi.spyOn(logger, 'debug').mockImplementation(debug);
    try {
      const { beginQrGeneration } = await import('../src/history.js');
      beginQrGeneration({ use: () => { throw new Error('not provided'); } }, 'command').record(QR_DEFAULT_SIZE);
      beginQrGeneration({}, 'agent').record(QR_DEFAULT_SIZE);
      expect(debug).toHaveBeenCalledTimes(2);
      expect(String(debug.mock.calls[0]![0])).toContain('not provided');
    } finally { spy.mockRestore(); }
  });

  it('does not let a generation started before clear() repopulate the history', async () => {
    const history = new QrCodeHistory();
    const startedIn = history.generation;
    history.clear();
    expect(history.record('console', 'stale', QR_DEFAULT_SIZE, startedIn)).toBeUndefined();
    expect(history.size).toBe(0);
    expect(history.record('console', 'fresh', QR_DEFAULT_SIZE)).toBeDefined();

    const { beginQrGeneration } = await import('../src/history.js');
    const pending = beginQrGeneration({ use: () => history } as never, 'command');
    history.clear();
    pending.record(QR_DEFAULT_SIZE);
    expect(history.size).toBe(0);
    beginQrGeneration({ use: () => history } as never, 'agent').record(QR_DEFAULT_SIZE);
    expect(history.list().map((item) => item.source)).toEqual(['agent']);
  });

  it('keeps only the latest records', () => {
    const history = new QrCodeHistory();
    for (let i = 0; i < QR_HISTORY_LIMIT + 5; i++) history.record('console', `item-${i}`, QR_DEFAULT_SIZE);
    expect(history.size).toBe(QR_HISTORY_LIMIT);
    expect(history.list()[0]!.content).toBe(`item-${QR_HISTORY_LIMIT + 4}`);
    expect(history.record('command', 'chat text', QR_DEFAULT_SIZE)!.content).toBe('');
    expect(history.list()[0]).not.toHaveProperty('dataUrl');
    history.clear();
    expect(history.list()).toEqual([]);
  });

  it('scan validates the image URL before any request and bounds the request with a timeout', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify([{ symbol: [{ data: 'decoded', error: null }] }])));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const run = (url: string) => scanCommand.execute({ params: { url }, locale: 'zh-CN' } as never);
      for (const bad of ['not a url', 'ftp://example.org/qr.png', 'file:///etc/passwd', 'https://user:pw@example.org/qr.png', 'http://localhost/qr.png', `https://example.org/${'a'.repeat(2100)}`]) {
        expect(isScannableImageUrl(bad)).toBe(false);
        expect(await run(bad)).toBe('请提供有效的 HTTP/HTTPS 图片链接');
      }
      expect(fetchMock).not.toHaveBeenCalled();

      expect(await run('https://example.org/qr.png')).toBe('识别结果：decoded');
      const [api, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(api).toBe(`https://api.qrserver.com/v1/read-qr-code/?fileurl=${encodeURIComponent('https://example.org/qr.png')}`);
      expect(init.signal).toBeInstanceOf(AbortSignal);

      // A hanging decoder is cut off by the signal and reported as a failure.
      fetchMock.mockImplementationOnce((_url, hanging) => new Promise<Response>((_resolve, reject) => {
        expect(hanging?.signal).toBeInstanceOf(AbortSignal);
        reject(new DOMException('The operation timed out.', 'TimeoutError'));
      }));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      expect(await run('https://example.org/qr.png')).toBe('二维码识别失败，请检查图片链接是否有效');
      warn.mockRestore();
    } finally { vi.unstubAllGlobals(); }
  });

  it('shows scan help before issuing a decode HTTP request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    try {
      for (const options of [undefined, {}]) {
        const index = commandIndex('scan/$url', { ...scanCommand, options, $parameter: { name: 'url', type: 'string' } });
        for (const input of ['scan --help', 'scan --help https://example.org', 'scan https://example.org --help']) {
          await expect(index.dispatch({ input })).resolves.toMatchObject({ status: 'executed', value: expect.stringContaining('识别二维码 <url>') });
        }
      }
      expect(fetchMock).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it.each([0, -1, 300.5, 1025, NaN, Infinity, '300&size=1'])('rejects invalid QR helper size %s', async (size) => {
    await expect(buildQrDataUrl('hello', size as number)).rejects.toThrow('integer between 64 and 1024');
  });
});

function commandIndex(localName: string, definition: CommandDefinition, resources = new Map<string, unknown>()) {
  const owner = rootPluginId();
  const slot = createCapabilitySlot({ owner, feature: commandFeatureId, localName, source: `/commands/${localName}/index.ts`, definition });
  const snapshot = { generation: 1, root: owner,
    tree: new Map([[owner, { id: owner, instanceKey: 'root', packageName: '@test/plugin', packageRoot: '/test', children: [] }]]),
    config: new Map([[owner, {}]]), resources: new Map([[owner, resources]]), capabilities: new Map([[slot.id, slot]]), projections: new Map(),
  } satisfies RuntimeSnapshot;
  return new CommandIndex([slot], snapshot);
}
