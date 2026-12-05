// #1250 sandbox-history-image-as-raw: one allowlist for what outbound segments become history.
import { MemoryConversationEventStore, type ConversationRef } from '@zhin.js/im-contract';
import { ConversationRuntime } from '../../src/plugin-runtime/im/conversation-runtime.js';
import { raw } from '../../src/plugin-runtime/im/contracts.js';
import { isPublicHttpUrl } from '../../src/built/segment-contract/media.js';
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
    ['FILE:///root/s.png'], ['/root/s.png'], ['https://u:p@example.test/a.png'], ['blob:https://example.test/uuid'],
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
    expect(projectHistorySegment(img('https://example.test/a.png', 'URL') as never)).toEqual({ type: 'image', data: { media: { kind: 'url', value: 'https://example.test/a.png' } } });
  });

  it('keeps public http(s) media, alt, basename-only names and durations', async () => {
    expect(await recorded([{ type: 'audio', data: { media: { kind: 'url', value: 'https://example.test/a.mp3' }, duration: 3 } }]))
      .toEqual([{ type: 'audio', data: { duration: 3, media: { kind: 'url', value: 'https://example.test/a.mp3' } } }]);
    expect(await recorded([{ type: 'file', data: { media: { kind: 'path', value: '/root/s.txt' }, name: '/root/.zhin/secret.txt' } }]))
      .toEqual([{ type: 'file', data: { name: 'secret.txt' } }]);
    expect(await recorded(raw({ type: 'file', data: { file: '/root/.zhin/secret.txt', name: 'C:\\Users\\root\\x.txt' } })))
      .toEqual([{ type: 'file', data: { name: 'x.txt' } }]);
    expect(await recorded([{ type: 'image', data: { media: { kind: 'url', value: 'https://example.test/a.png' }, alt: 'data:image/png;base64,' + B } }]))
      .toEqual([{ type: 'image', data: { media: { kind: 'url', value: 'https://example.test/a.png' } } }]);
    expect(await recorded(raw([{ type: 'record', data: { file: 'base64://' + B } }, { type: 'voice', data: { url: '/root/x.amr' } }])))
      .toEqual([{ type: 'audio', data: {} }, { type: 'audio', data: {} }]);
  });

  it('normalizes raw record/voice aliases and keeps their public url', async () => {
    expect(await recorded(raw([{ type: 'voice', data: { url: 'https://example.test/a.amr' } }, { type: 'record', data: { file: 'https://example.test/b.amr' } }])))
      .toEqual([
        { type: 'audio', data: { media: { kind: 'url', value: 'https://example.test/a.amr' } } },
        { type: 'audio', data: { media: { kind: 'url', value: 'https://example.test/b.amr' } } },
      ]);
  });

  it('keeps only the allowlisted fields of strict segments and never platform', async () => {
    const cases: [unknown, unknown][] = [
      [{ type: 'text', data: { text: 'hi', extra: { kind: 'path', value: '/root/s' }, b: 'base64://' + B }, platform: { token: 'SECRET' } }, { type: 'text', data: { text: 'hi' } }],
      [{ type: 'mention', data: { target: 'u', name: 'U', extra: 'base64://' + B } }, { type: 'mention', data: { target: 'u', name: 'U' } }],
      [{ type: 'reply', data: { message_id: '1', nested: [img(B, 'base64')] } }, { type: 'reply', data: { message_id: '1' } }],
      [{ type: 'face', data: { id: 1, path: '/root/x' } }, { type: 'face', data: { id: 1 } }],
      [{ type: 'share', data: { url: 'https://a:b@example.test', title: 'data:image/png;base64,' + B, description: 'd' } }, { type: 'share', data: { description: 'd' } }],
      [{ type: 'forward', data: { forward_id: 'f', title: 'data:image/png;base64,' + B, messages: [[img('/root/x', 'path')]] } }, { type: 'forward', data: { forward_id: 'f' } }],
    ];
    for (const [input, expected] of cases) {
      // Every case is canonical: the projection and the recorded fallback body agree exactly.
      expect(projectHistorySegment(input as never)).toEqual(expected);
      expect(await recorded([input])).toEqual([expected]);
    }
    expect(await recorded(raw({ type: 'text', data: { text: 'hi', extra: { kind: 'path', value: '/root/s' } } })))
      .toEqual([{ type: 'text', data: { text: 'hi' } }]);
    expect(await recorded(raw({ type: 'share', data: { url: 'file:///etc/passwd', title: 't' } }))).toEqual([{ type: 'share', data: { title: 't' } }]);
  });

  it('records a non-canonical strict segment through the text fallback, never its fields', async () => {
    const share = { type: 'share', data: { url: 'https://example.test', title: 't', image: 'data:image/png;base64,' + B, content: '/root/x', config: { sign: 'SECRET' } } };
    // Not canonical (share carries extra structured fields): the body falls back to a text projection.
    expect(await recorded([share])).toEqual([{ type: 'text', data: { text: '[share]' } }]);
    // The projection alone still keeps only the allowlisted fields.
    expect(projectHistorySegment(share as never)).toEqual({ type: 'share', data: { url: 'https://example.test', title: 't' } });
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
    ['link credentialed url', { type: 'link', data: { url: 'https://u:p@example.test' } }],
    ['link private host', { type: 'link', data: { url: 'http://192.168.1.2/admin' } }],
    ['card imagePath', { type: 'card', data: { imagePath: 'x.png' } }],
    ['card file_name host path', { type: 'card', data: { file_name: '/root/.zhin/x.png' } }],
    ['card src host path', { type: 'card', data: { src: '/var/lib/x.png' } }],
    ['card image plain path', { type: 'card', data: { image: '/root/.zhin/x.png' } }],
    ['card home path', { type: 'card', data: { image: '~/x.png' } }],
    ['card parent path', { type: 'card', data: { image: '../x.png' } }],
    ['card windows path', { type: 'card', data: { image: 'C:\\Users\\x.png' } }],
    ['card windows slash path', { type: 'card', data: { image: 'C:/Users/x.png' } }],
    ['card unc path', { type: 'card', data: { image: '\\\\server\\share\\x.png' } }],
    ['card ftp token', { type: 'card', data: { text: 'see ftp://example.test/x' } }],
    ['card localhost token', { type: 'card', data: { text: 'see http://localhost:8080/x' } }],
    ['card unmarked base64', { type: 'card', data: { image: { base64: B } } }],
    ['card long unmarked base64', { type: 'card', data: { body: 'QUJD'.repeat(64) + '\nQUJD==' } }],
    ['markdown reference path', { type: 'markdown', data: { content: 'see [x]\n\n[x]: /root/a' } }],
    ['markdown reference credentialed', { type: 'markdown', data: { content: '[x]\n\n   [x]: <https://u:p@example.test/a>' } }],
    ['markdown reference internal', { type: 'markdown', data: { content: '[x]\n[x]: http://intranet/a' } }],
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

  it('keeps keyboard command payloads, public links and public reference definitions', async () => {
    const keyboard = { type: 'keyboard', data: { rows: [[{ id: 'd', label: '详情', payload: '/detail 1' }, { id: 'h', label: 'Help', payload: '/help' }]] } };
    expect(await recorded([keyboard])).toEqual([keyboard]);
    const link = { type: 'link', data: { url: 'https://example.test/a', title: 't' } };
    expect(await recorded([link])).toEqual([link]);
    const md = { type: 'markdown', data: { content: 'see [x]\n\n[x]: https://example.test/a' } };
    expect(await recorded([md])).toEqual([md]);
    expect(await recorded([{ type: 'card', data: { body: 'QUJD'.repeat(10) } }])).toEqual([{ type: 'card', data: { body: 'QUJD'.repeat(10) } }]);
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

  it.each([
    'http://localhost/a', 'http://LOCALHOST./a', 'http://a.localhost/a', 'http://printer.local/a', 'http://svc.internal/a', 'http://intranet/a',
    'http://127.0.0.1/a', 'http://10.1.2.3/a', 'http://172.16.0.1/a', 'http://172.31.255.255/a', 'http://192.168.1.1/a', 'http://169.254.169.254/latest',
    'http://0.0.0.0/a', 'http://[::1]/a', 'http://[::]/a', 'http://[fc00::1]/a', 'http://[fd12:3456::1]/a', 'http://[fe80::1]/a', 'http://[::ffff:127.0.0.1]/a',
    'http://2130706433/a', 'http://0x7f000001/a',
  ])('treats %s as non-public', async (url) => {
    expect(isPublicHttpUrl(url)).toBe(false);
    expect(await recorded([img(url)])).toEqual([{ type: 'image', data: {} }]);
  });

  it('accepts public hosts', () => {
    for (const url of ['https://example.test/a', 'http://172.32.0.1/a', 'http://8.8.8.8/a', 'https://[2001:db8::1]/a', 'https://cdn.example.com/x.png']) expect(isPublicHttpUrl(url), url).toBe(true);
  });

  it('drops wrongly typed strict fields', () => {
    expect(projectHistorySegment({ type: 'text', data: { text: 1 } } as never)).toEqual({ type: 'text', data: {} });
    expect(projectHistorySegment({ type: 'dice', data: { result: '6' } } as never)).toEqual({ type: 'dice', data: {} });
    expect(projectHistorySegment({ type: 'face', data: { id: { x: 1 }, name: 'smile' } } as never)).toEqual({ type: 'face', data: { name: 'smile' } });
  });
});
