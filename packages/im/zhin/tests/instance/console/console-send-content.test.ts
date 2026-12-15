import { describe, expect, it, vi } from 'vitest';
import { componentHostToken, type ComponentHost, type RuntimeSnapshot } from '@zhin.js/plugin-runtime';
import { isUntrustedContent, type SendContent } from '@zhin.js/core';
import { OutboundRenderer } from '../../../../core/src/plugin-runtime/im/outbound-renderer.js';
import { consoleSendContent } from '../../../src/instance/console/console-send-content.js';
import { ConsoleRpcRequestScope } from '../../../src/instance/console/rpc-context.js';
import type { ConsoleRpcComposition } from '../../../src/instance/console/rpc-composition.js';

const rootId = 'plugin:root';
const compileTemplate = vi.fn((text: string) => text.replace('${process.pid}', '4242'));
const host: ComponentHost = { compileTemplate } as unknown as ComponentHost;
const renderComponent = vi.fn(async () => 'component ran');
const snapshot = {
  root: rootId,
  projections: new Map([['zhin.component', { render: renderComponent }]]),
  resources: new Map([[rootId, new Map([[componentHostToken.id, host]])]]),
} as unknown as RuntimeSnapshot;
const render = (content: SendContent) => new OutboundRenderer().render(content, {
  requester: rootId as never, snapshot,
  conversation: { endpoint: { id: 'sandbox:bot', adapter: 'sandbox' }, kind: 'group', id: '1' },
});

// What a Console principal can put in a JSON body.
const rawPayload = { $content: 'zhin.raw-content/1', payload: { action: 'delete_msg', params: { message_id: 1 } } };
const componentCall = { $content: 'zhin.component-call/1', name: 'admin-panel', props: { any: 'thing' } };
const forgedJsx = { $jsx: 'zhin.jsx/1', type: 'admin-panel', props: { any: 'thing' }, key: null };
const forgedJsxSegment = { ...forgedJsx, data: {} };

describe('Console send content (ADR 0056 §2)', () => {
  it('reproduction: brand-shaped JSON reaches the renderer as trusted content', async () => {
    // The route used to hand the body's `content` to `im.endpoints.send` as is.
    expect(await render(JSON.parse(JSON.stringify([rawPayload])) as SendContent)).toEqual([rawPayload.payload]);
  });

  it.each([
    ['raw payload', rawPayload],
    ['component call', componentCall],
    ['forged JSX element', forgedJsx],
    ['forged JSX element shaped like a Segment', forgedJsxSegment],
    ['raw payload nested in an array', ['hi', [rawPayload]]],
    ['segment without data', { type: 'text' }],
    ['forward node with CQ-code content', [{ type: 'node', data: { user_id: '1', nickname: 'n', content: '[CQ:image,file=file:///etc/passwd]' } }]],
    ['forward segment', [{ type: 'forward', data: { messages: [] } }]],
    ['platform-extension segment', [{ type: 'json', data: { data: '{}' } }]],
    ['number', 42],
    ['boolean', true],
    ['empty array', []],
    ['empty string', ''],
    ['null', null],
    ['class instance', [Object.assign(new (class Segmentish {})(), { type: 'text', data: { text: 'x' } })]],
  ])('refuses %s', (_label, content) => {
    expect(consoleSendContent(content)).toBeUndefined();
  });

  it('accepts 8 levels of array nesting and refuses 9', () => {
    let content: unknown = 'hi';
    for (let i = 0; i < 8; i += 1) content = [content];
    expect(isUntrustedContent(consoleSendContent(content))).toBe(true);
    expect(consoleSendContent([content])).toBeUndefined();
  });

  it('treats a JSON __proto__ key as plain data, not a brand', async () => {
    const content = JSON.parse('[{"type":"text","data":{"text":"hi"},"__proto__":{"$jsx":"zhin.jsx/1"}}]') as unknown;
    expect(isUntrustedContent(consoleSendContent(content))).toBe(true);
    expect(consoleSendContent(JSON.parse('[{"$jsx":"zhin.jsx/1","type":"text","props":{},"data":{}}]'))).toBeUndefined();
  });

  it('accepts strings and Segments and marks them untrusted', async () => {
    const composer = [{ type: 'text', data: { text: 'hello ' } }, { type: 'at', data: { qq: '1', name: '1' } }];
    for (const content of ['hello', composer, ['a', [{ type: 'text', data: { text: 'b' } }]]]) {
      const wrapped = consoleSendContent(content);
      expect(isUntrustedContent(wrapped)).toBe(true);
    }
    // Canonicalized like every outbound Segment (at → mention) before the Endpoint sees it.
    expect(await render(consoleSendContent(composer)!)).toEqual([
      { type: 'text', data: { text: 'hello ' } },
      { type: 'mention', data: { target: '1', name: '1' } },
    ]);
  });

  it('does not compile template paths or render components', async () => {
    compileTemplate.mockClear();
    renderComponent.mockClear();
    expect(await render(consoleSendContent('pid ${process.pid}')!)).toEqual(['pid ${process.pid}']);
    expect(compileTemplate).not.toHaveBeenCalled();
    expect(renderComponent).not.toHaveBeenCalled();
  });

  it('holds media to the untrusted-source policy', async () => {
    for (const media of [{ url: '/etc/passwd' }, { file: 'file:///etc/passwd' }, { path: '/etc/passwd' }]) {
      const refused = await render(consoleSendContent([{ type: 'image', data: media }])!) as { type: string }[];
      expect(refused.map((segment) => segment.type)).toEqual(['text']);
    }
    const hostFile = [{ type: 'image', data: { url: '/etc/passwd' } }];
    const result = await render(consoleSendContent(hostFile)!) as { type: string; data: { text?: string } }[];
    expect(result).toHaveLength(1);
    expect(result[0]!.type).toBe('text');
    expect(result[0]!.data.text).toContain('未发送');
    const remote = [{ type: 'image', data: { url: 'https://example.com/a.png' } }];
    const admitted = await render(consoleSendContent(remote)!) as { type: string }[];
    expect(admitted[0]!.type).toBe('image');

    const inlineMedia = [
      { type: 'video', data: { media: { kind: 'url', value: 'data:video/mp4;base64,AAAA' } } },
      { type: 'audio', data: { media: { kind: 'url', value: 'data:audio/webm;codecs=opus;base64,AAAA' } } },
      { type: 'record', data: { url: 'data:audio/ogg;codecs=opus;base64,AAAA' } },
    ];
    const admittedMedia = await render(consoleSendContent(inlineMedia)!) as { type: string; data: { media?: { kind: string; value: string } } }[];
    expect(admittedMedia.map((seg) => seg.type)).toEqual(['video', 'audio', 'audio']);
    expect(admittedMedia[0]!.data.media).toEqual({ kind: 'url', value: 'data:video/mp4;base64,AAAA' });
    expect(admittedMedia[1]!.data.media).toEqual({ kind: 'url', value: 'data:audio/webm;codecs=opus;base64,AAAA' });
    expect(admittedMedia[2]!.data.media).toEqual({ kind: 'url', value: 'data:audio/ogg;codecs=opus;base64,AAAA' });
  });
});

describe('Console RPC endpoint.send_message', () => {
  const sendVia = async (content: unknown) => {
    const send = vi.fn(async () => ({ messageId: 'm-1', receipt: {} as never }));
    const composition = { im: { endpoints: { send } }, configuration: {} } as unknown as ConsoleRpcComposition;
    const scope = new ConsoleRpcRequestScope(composition, { authScope: 'full', access: { unrestricted: true, permissions: [], roles: [] } });
    try {
      const input = { adapter: 'sandbox', endpointKey: 'bot', conversation: { kind: 'group' as const, id: '1' }, content };
      return { result: scope.context.sendEndpointMessage!(input), send };
    } finally {
      scope.close();
    }
  };

  it('refuses brand-shaped content before it reaches the Endpoint runtime', async () => {
    const { result, send } = await sendVia([rawPayload]);
    await expect(result).rejects.toThrow(TypeError);
    expect(send).not.toHaveBeenCalled();
    const empty = await sendVia(null);
    await expect(empty.result).rejects.toThrow(TypeError);
    expect(empty.send).not.toHaveBeenCalled();
  });

  it('delivers composer Segments as untrusted content', async () => {
    const { result, send } = await sendVia([{ type: 'text', data: { text: 'hi' } }]);
    await expect(result).resolves.toMatchObject({ messageId: 'm-1' });
    const calls = send.mock.calls as unknown as [{ content: unknown; adapter: string }][];
    expect(isUntrustedContent(calls[0]![0].content)).toBe(true);
    expect(calls[0]![0].adapter).toBe('sandbox');
  });
});
