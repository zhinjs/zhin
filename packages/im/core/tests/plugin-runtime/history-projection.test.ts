// #1250 sandbox-history-image-as-raw: one allowlist for what outbound segments become history.
import { MemoryConversationEventStore, type ConversationRef } from '@zhin.js/im-contract';
import { ConversationRuntime } from '../../src/plugin-runtime/im/conversation-runtime.js';
import { raw } from '../../src/plugin-runtime/im/contracts.js';
import { carriesLocalOrInlineContent, containsInlineOrFileReference, projectHistorySegment } from '../../src/built/segment-contract/history-projection.js';

const conversation = { endpoint: { id: 'bot-1', adapter: 'memory' }, kind: 'group', id: 'room' } as unknown as ConversationRef;
const B = 'U0VDUkVUX0xPR0lOX1FS';
const SECRETS = [B, '/root', 'file:', 'SECRET', 'u:p@'];
const img = (value: string, kind = 'url') => ({ type: 'image', data: { media: { kind, value } } });
let next = 0;

async function recorded(content: unknown) {
  const store = new MemoryConversationEventStore();
  const ref = { conversation, id: `m${next++}` };
  await new ConversationRuntime(store).recordOutbound({ conversation, content } as never, { status: 'sent', message: ref });
  return (await store.getMessage(ref))!.segments;
}

function expectNoSecrets(value: unknown) {
  const json = JSON.stringify(value);
  for (const secret of SECRETS) expect(json, secret).not.toContain(secret);
}

describe('outbound history projection (fallback path)', () => {
  it.each([
    ['DATA:image/png;base64,' + B], ['Base64://' + B], ['   \n\tdata:image/png;base64,' + B], ['data%3Aimage%2Fpng%3Bbase64%2C' + B],
    ['FILE:///root/s.png'], ['/root/s.png'], ['https://u:p@x/a.png'], ['blob:https://x/uuid'],
  ])('drops non-public media %s, keeping a media-less image', async (value) => {
    for (const content of [[img(value)], raw({ type: 'image', data: { url: value } })]) {
      const segments = await recorded(content);
      expect(segments).toEqual([{ type: 'image', data: {} }]);
      expectNoSecrets(segments);
    }
  });

  it.each(['path', 'base64', 'file'])('drops media of kind %s', async (kind) => {
    expect(await recorded([img('/root/secret.png', kind)])).toEqual([{ type: 'image', data: {} }]);
  });

  it('compares media kinds case-insensitively', () => {
    for (const kind of ['PATH', 'Base64', 'File']) expect(projectHistorySegment(img('/root/secret.png', kind) as never)).toEqual({ type: 'image', data: {} });
    expect(projectHistorySegment(img('https://x/a.png', 'URL') as never)).toEqual({ type: 'image', data: { media: { kind: 'url', value: 'https://x/a.png' } } });
  });

  it('keeps public http(s) media, alt, basename-only names and durations', async () => {
    expect(await recorded([{ type: 'audio', data: { media: { kind: 'url', value: 'https://x/a.mp3' }, duration: 3 } }]))
      .toEqual([{ type: 'audio', data: { duration: 3, media: { kind: 'url', value: 'https://x/a.mp3' } } }]);
    expect(await recorded([{ type: 'file', data: { media: { kind: 'path', value: '/root/s.txt' }, name: '/root/.zhin/secret.txt' } }]))
      .toEqual([{ type: 'file', data: { name: 'secret.txt' } }]);
    expect(await recorded(raw({ type: 'file', data: { file: '/root/.zhin/secret.txt', name: 'C:\\Users\\root\\x.txt' } })))
      .toEqual([{ type: 'file', data: { name: 'x.txt' } }]);
    expect(await recorded([{ type: 'image', data: { media: { kind: 'url', value: 'https://x/a.png' }, alt: 'data:image/png;base64,' + B } }]))
      .toEqual([{ type: 'image', data: { media: { kind: 'url', value: 'https://x/a.png' } } }]);
    expect(await recorded(raw([{ type: 'record', data: { file: 'base64://' + B } }, { type: 'voice', data: { url: '/root/x.amr' } }])))
      .toEqual([{ type: 'record', data: {} }, { type: 'voice', data: {} }]);
  });

  it('keeps only the allowlisted fields of strict segments and never platform', async () => {
    const cases: [unknown, unknown][] = [
      [{ type: 'text', data: { text: 'hi', extra: { kind: 'path', value: '/root/s' }, b: 'base64://' + B }, platform: { token: 'SECRET' } }, { type: 'text', data: { text: 'hi' } }],
      [{ type: 'mention', data: { target: 'u', name: 'U', extra: 'base64://' + B } }, { type: 'mention', data: { target: 'u', name: 'U' } }],
      [{ type: 'reply', data: { message_id: '1', nested: [img(B, 'base64')] } }, { type: 'reply', data: { message_id: '1' } }],
      [{ type: 'face', data: { id: 1, path: '/root/x' } }, { type: 'face', data: { id: 1 } }],
      [{ type: 'share', data: { url: 'https://x', title: 't', image: 'data:image/png;base64,' + B, content: '/root/x', config: { sign: 'SECRET' } } }, { type: 'share', data: { url: 'https://x', title: 't' } }],
      [{ type: 'share', data: { url: 'https://a:b@x', title: 'data:image/png;base64,' + B, description: 'd' } }, { type: 'share', data: { description: 'd' } }],
      [{ type: 'forward', data: { forward_id: 'f', title: 'data:image/png;base64,' + B, messages: [[img('/root/x', 'path')]] } }, { type: 'forward', data: { forward_id: 'f' } }],
    ];
    for (const [input, expected] of cases) {
      // The fallback path and the projection itself agree; canonical inputs are stored as projected.
      expect(projectHistorySegment(input as never)).toEqual(expected);
      const segments = await recorded([input]);
      expectNoSecrets(segments);
      if (segments[0]?.type !== 'text' || (input as { type: string }).type === 'text') expect(segments).toEqual([expected]);
    }
    expect(await recorded(raw({ type: 'text', data: { text: 'hi', extra: { kind: 'path', value: '/root/s' } } })))
      .toEqual([{ type: 'text', data: { text: 'hi' } }]);
    expect(await recorded(raw({ type: 'share', data: { url: 'file:///etc/passwd', title: 't' } }))).toEqual([{ type: 'share', data: { title: 't' } }]);
  });

  it.each([
    ['markdown data:', { type: 'markdown', data: { content: '![](DATA:image/png;BASE64,' + B + ')' } }],
    ['markdown svg data:', { type: 'markdown', data: { content: '![](data:image/svg+xml;utf8,<svg>SECRET</svg>)' } }],
    ['markdown spaced data:', { type: 'markdown', data: { content: '<img src="data:image/png; base64,' + B + '">' } }],
    ['markdown encoded data:', { type: 'markdown', data: { content: '![](data%3Aimage%2Fpng%3Bbase64%2C' + B + ')' } }],
    ['markdown file:', { type: 'markdown', data: { content: '![](file:///root/.zhin/secret.png)' } }],
    ['markdown host path', { type: 'markdown', data: { content: '![](/root/.zhin/secret.png)' } }],
    ['markdown relative path', { type: 'markdown', data: { content: '[x](./x)' } }],
    ['markdown credentialed url', { type: 'markdown', data: { content: '![](https://u:p@x/a.png)' } }],
    ['card deep path kind', { type: 'card', data: { a: [{ b: { c: [{ media: { kind: 'path', value: '/root/x' } }] } }] } }],
    ['card PATH kind', { type: 'card', data: { a: [{ media: { kind: 'PATH', value: '/root/x' } }] } }],
    ['card file kind', { type: 'card', data: { a: [{ media: { kind: 'file', value: '/root/x' } }] } }],
    ['card file: url', { type: 'card', data: { a: [{ media: { kind: 'url', value: 'file:///root/x' } }] } }],
    ['card path keys', { type: 'card', data: { image: { path: '/root/.zhin/x.png' } } }],
    ['card localPath key', { type: 'card', data: { image: { localPath: 'x.png' } } }],
    ['card Buffer JSON', { type: 'card', data: { img: { type: 'Buffer', data: [1, 2, 3] } } }],
    ['card Map', { type: 'card', data: { m: new Map([['a', 'base64://' + B]]) } }],
    ['card Uint8Array', { type: 'card', data: { m: new Uint8Array([1, 2]) } }],
    ['card inline key', { type: 'card', data: { ['data:image/png;base64,' + B]: 1 } }],
    ['card too deep', { type: 'card', data: JSON.parse('{"a":'.repeat(20) + '1' + '}'.repeat(20)) }],
    ['namespaced extension', { type: 'onebot:node', data: { content: 'x' } }],
  ])('records an extension with %s as [raw]', async (_label, segment) => {
    const segments = await recorded([segment]);
    expect(segments).toEqual([{ type: 'text', data: { text: '[raw]' } }]);
  });

  it('keeps plugin-authored keyboards and markdown with only http links, without platform', async () => {
    const keyboard = { type: 'keyboard', data: { rows: [[{ id: 'go', label: 'Go', payload: 'go' }, { id: 'docs', label: 'Docs', payload: 'https://example.test/docs' }]] } };
    expect(await recorded([keyboard])).toEqual([keyboard]);
    expect(await recorded([{ type: 'markdown', data: { content: '[docs](https://example.test/docs)' }, platform: { token: 'SECRET' } }]))
      .toEqual([{ type: 'markdown', data: { content: '[docs](https://example.test/docs)' } }]);
    // Extensions inside a raw() payload never project.
    expect(await recorded(raw({ type: 'markdown', data: { content: 'x' } }))).toEqual([{ type: 'text', data: { text: '[raw]' } }]);
  });

  it('keeps text bodies as sent (the user saw them)', async () => {
    expect(await recorded([{ type: 'text', data: { text: '![](data:image/png;base64,' + B + ')' } }]))
      .toEqual([{ type: 'text', data: { text: '![](data:image/png;base64,' + B + ')' } }]);
    expect(await recorded('file:///root/.ssh/id_rsa')).toEqual([{ type: 'text', data: { text: 'file:///root/.ssh/id_rsa' } }]);
  });
});

describe('projectHistorySegment helpers', () => {
  it('detects inline and file references case-insensitively and across whitespace', () => {
    for (const value of ['DATA:x', 'd a t a :x', 'Base64://x', 'FILE:/x', 'data%3Ax']) expect(containsInlineOrFileReference(value), value).toBe(true);
    expect(containsInlineOrFileReference('https://example.test/a.png')).toBe(false);
    expect(carriesLocalOrInlineContent({ media: { kind: 'url', value: 'https://example.test/a.png' } })).toBe(false);
    expect(carriesLocalOrInlineContent({ media: { kind: 'url', value: 'http://u:p@example.test/a.png' } })).toBe(true);
  });

  it('drops wrongly typed strict fields', () => {
    expect(projectHistorySegment({ type: 'text', data: { text: 1 } } as never)).toEqual({ type: 'text', data: {} });
    expect(projectHistorySegment({ type: 'dice', data: { result: '6' } } as never)).toEqual({ type: 'dice', data: {} });
    expect(projectHistorySegment({ type: 'face', data: { id: { x: 1 }, name: 'smile' } } as never)).toEqual({ type: 'face', data: { name: 'smile' } });
  });
});
