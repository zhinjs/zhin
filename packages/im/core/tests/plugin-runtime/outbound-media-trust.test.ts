import { describe, expect, it, vi } from 'vitest';
import { componentHostToken, type ComponentHost, type RuntimeSnapshot } from '@zhin.js/plugin-runtime';
import type { ConversationRef, MediaRef, Segment } from '@zhin.js/im-contract';
import { renderTemplatePaths } from '@zhin.js/kernel';
import { OutboundRenderer } from '../../src/plugin-runtime/im/outbound-renderer.js';
import { untrustedContent, type SendContent } from '../../src/plugin-runtime/im/contracts.js';
import {
  checkUntrustedMediaRef,
  DEFAULT_UNTRUSTED_INLINE_MEDIA_BYTES,
  isPlatformFileToken,
  trustedMediaRef,
  type OutboundMediaTrust,
} from '../../src/built/outbound-media-trust.js';

const rootId = 'plugin:root';
const host: ComponentHost = { compileTemplate: (text, ctx) => renderTemplatePaths(text, { ...ctx }) };
const snapshot = {
  root: rootId,
  projections: new Map(),
  resources: new Map([[rootId, new Map([[componentHostToken.id, host]])]]),
} as unknown as RuntimeSnapshot;
const conversation: ConversationRef = { endpoint: { id: 'napcat:bot', adapter: 'napcat' }, kind: 'group', id: '1' };
const renderer = new OutboundRenderer();
const render = (content: SendContent) => renderer.render(content, {
  requester: 'plugin:agent' as never, snapshot, conversation,
  incoming: { sender: { id: 'u1', name: 'Alice' }, content: 'hi', timestamp: 0 },
});
const image = (media: Record<string, unknown>): Segment => ({ type: 'image', data: { media } } as Segment);
const MODEL: OutboundMediaTrust = { source: 'test:model' };
const refused = (value: unknown) => Array.isArray(value) && value.length === 1
  && (value[0] as Segment).type === 'text' && String((value[0] as Segment).data.text).includes('未发送');

describe('outbound media from untrusted sources (ADR 0056 §2)', () => {
  it('reproduction: a host path or file token in plain content reaches the adapter unchanged', async () => {
    // Plugin code is trusted: what it constructs is delivered as is. Before this policy the Agent's
    // model output took this same path, so `/etc/passwd` reached the OneBot `file` parameter.
    for (const media of [
      { kind: 'path', value: '/etc/passwd' },
      { kind: 'file', value: 'file:///etc/passwd' },
      { kind: 'url', value: 'file:///etc/passwd' },
    ]) {
      expect(await render([image(media)])).toEqual([image(media)]);
    }
  });

  it('refuses host paths, file: URIs and path-like platform refs in untrusted content', async () => {
    for (const media of [
      { kind: 'path', value: '/etc/passwd' },
      { kind: 'path', value: '../../.env' },
      { kind: 'path', value: 'file:///etc/passwd' },
      { kind: 'file', value: '/etc/passwd' },
      { kind: 'file', value: 'file:///etc/passwd' },
      { kind: 'file', value: 'data/bot.db' },
      { kind: 'file', value: '~/.ssh/id_rsa' },
      { kind: 'file', value: 'C:\\Windows\\win.ini' },
      { kind: 'url', value: 'file:///etc/passwd' },
      { kind: 'url', value: 'ftp://example.com/a.png' },
    ]) {
      expect(refused(await render(untrustedContent([image(media)], MODEL)))).toBe(true);
    }
  });

  it('canonicalizes legacy media fields before deciding', async () => {
    const legacy = [{ type: 'image', data: { file: '/etc/passwd' } }, { type: 'record', data: { path: '/etc/passwd' } }];
    const result = await render(untrustedContent(legacy as never, MODEL)) as Segment[];
    expect(result).toHaveLength(2);
    expect(result.every(segment => segment.type === 'text')).toBe(true);
  });

  it('maps legacy base64:// url and file fields to kind base64 and validates byte limits', async () => {
    const legacyBase64 = [
      { type: 'image', data: { url: 'base64://iVBORw0KGgo=' } },
      { type: 'file', data: { file: 'base64://SGVsbG8=', name: 'hello.txt' } },
    ];
    const allowed = await render(untrustedContent(legacyBase64 as never, MODEL)) as Segment[];
    expect(allowed).toEqual([
      { type: 'image', data: { media: { kind: 'base64', value: 'iVBORw0KGgo=' } } },
      { type: 'file', data: { media: { kind: 'base64', value: 'SGVsbG8=' }, name: 'hello.txt' } },
    ]);
    expect(refused(await render(untrustedContent(
      [{ type: 'image', data: { url: 'base64://iVBORw0KGgo=' } }] as never,
      { ...MODEL, maxInlineBytes: 2 },
    )))).toBe(true);
    expect(refused(await render(untrustedContent(
      [{ type: 'image', data: { url: 'base64://not valid base64!' } }] as never,
      MODEL,
    )))).toBe(true);
  });

  it('admits remote URLs, bounded inline data and bare platform tokens', async () => {
    const allowed = [
      image({ kind: 'url', value: 'https://cdn.example.com/a.png' }),
      image({ kind: 'url', value: 'data:image/png;base64,iVBORw0KGgo=' }),
      image({ kind: 'base64', value: 'iVBORw0KGgo=' }),
      image({ kind: 'base64', value: 'base64://iVBORw0KGgo=' }),
      image({ kind: 'file', value: 'AgACAgQAAxkBAAIBY2Zh_telegram-file-id' }),
    ];
    expect(await render(untrustedContent(allowed, MODEL))).toEqual(allowed);
  });

  it('caps inline media size', async () => {
    const tooBig = 'A'.repeat(Math.ceil((DEFAULT_UNTRUSTED_INLINE_MEDIA_BYTES + 4) * 4 / 3));
    expect(refused(await render(untrustedContent([image({ kind: 'base64', value: tooBig })], MODEL)))).toBe(true);
    expect(refused(await render(untrustedContent([image({ kind: 'base64', value: 'QUJD' })], { ...MODEL, maxInlineBytes: 2 })))).toBe(true);
    expect(refused(await render(untrustedContent([image({ kind: 'base64', value: 'not base64 at all!' })], MODEL)))).toBe(true);
  });

  it('admits a local path only through the sender authorizer, with the canonical path', async () => {
    const authorizePath = vi.fn(async (path: string) => (path === 'chart.png' || path === '/ws/chart.png' ? '/ws/chart.png' : undefined));
    const trust = { ...MODEL, authorizePath };
    const result = await render(untrustedContent([
      image({ kind: 'path', value: 'chart.png' }),
      image({ kind: 'path', value: 'file:///ws/chart.png' }),
      image({ kind: 'path', value: 'secret.png' }),
    ], trust)) as Segment[];
    expect(authorizePath).toHaveBeenCalledWith('/ws/chart.png');
    expect((result[0]!.data as { media: MediaRef }).media).toMatchObject({ kind: 'path', value: '/ws/chart.png' });
    expect((result[1]!.data as { media: MediaRef }).media).toMatchObject({ kind: 'path', value: '/ws/chart.png' });
    expect(result[2]).toMatchObject({ type: 'text' });
  });

  it('keeps media that trusted code constructed (identity, not a copy)', async () => {
    const spooled = trustedMediaRef({ kind: 'path', value: '/tmp/zhin-outbound-media/image-1.png' } as MediaRef);
    const segment = { type: 'image', data: { media: spooled } } as Segment;
    expect(await render(untrustedContent([segment], MODEL))).toEqual([segment]);
    const copy = { type: 'image', data: { media: { ...spooled } } } as Segment;
    expect(refused(await render(untrustedContent([copy], MODEL)))).toBe(true);
  });

  it('refuses host sources nested in other segments (forward nodes, extensions, platform fields)', async () => {
    const nested = [
      { type: 'forward', data: { forward_id: 'f1', messages: [[image({ kind: 'path', value: '/etc/passwd' })]] } },
      { type: 'napcat:node', data: { content: [{ type: 'image', data: { file: 'file:///etc/passwd' } }] } },
      { ...image({ kind: 'url', value: 'https://a.example/x.png' }), platform: { file: '/etc/passwd' } },
    ];
    const result = await render(untrustedContent(nested as never, MODEL)) as Segment[];
    expect(result.map(segment => segment.type)).toEqual(['text', 'text', 'text']);
    const fine = [{ type: 'keyboard', data: { rows: [[{ id: 'a', label: 'Open', payload: 'x', url: 'tg://resolve?domain=x' }]] } }];
    expect(await render(untrustedContent(fine as never, MODEL))).toEqual(fine);
  });

  it('refuses CQ codes in string fields of forward nodes and extension segments', async () => {
    // OneBot implementations parse a string message (a node's string `content` too) as CQ codes.
    const nested = [
      { type: 'napcat:node', data: { name: 'a', uin: '1', content: '[CQ:image,file=file:///etc/passwd]' } },
      { type: 'node', data: { content: [{ type: 'node', data: { content: 'x[cq:record,file=/etc/passwd]' } }] } },
      { type: 'napcat:node', data: { content: [{ type: 'text', data: { text: '[CQ:image,file=file:///etc/passwd]' } }] } },
      // A `type` key on the segment's own data or beside other fields cannot switch the check off.
      { type: 'napcat:node', data: { type: 'text', name: 'a', uin: '1', content: '[CQ:image,file=file:///etc/passwd]' } },
      { type: 'node', data: { content: [{ type: 'node', data: { type: 'text', content: '[CQ:image,file=/etc/passwd]' } }] } },
      { type: 'node', data: { content: [{ type: 'text', data: { text: 'ok' }, content: '[CQ:image,file=/etc/passwd]' }] } },
      // Strings in lists, fields beside a MediaRef, and anything below a text segment's own text.
      { type: 'napcat:node', data: { content: [['[CQ:image,file=file:///etc/passwd]']] } },
      { type: 'node', data: { kind: 'url', value: 'https://a.example/x', content: '[CQ:image,file=/etc/passwd]' } },
      { type: 'node', data: { content: [{ type: 'text', data: { inner: { type: 'node', data: { content: '[CQ:image,file=/x]' } } } }] } },
      { ...image({ kind: 'url', value: 'https://a.example/x.png' }), platform: { type: 'text', data: { text: '[CQ:image,file=/x]' } } },
      { type: 'node', data: { media: { kind: 'url', value: 'https://a.example/x', file: '/etc/passwd' } } },
      // A text-like list item is exempt only from the CQ check on its own text, never from media checks.
      { type: 'node', data: { content: [{ type: 'text', url: '/etc/passwd', data: { text: 'x' } }] } },
      { type: 'node', data: { content: [{ type: 'text', kind: 'path', value: '/etc/passwd' }] } },
    ];
    const result = await render(untrustedContent(nested as never, MODEL)) as Segment[];
    expect(result.map(segment => segment.type)).toEqual(['text', 'text', 'napcat:node', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'text']);
    expect(String(result[0]!.data.text)).toContain('未发送');
    expect(result[2]).toEqual(nested[2]);
    // Text segments and plain strings stay text: adapters send them as text, never as CQ codes.
    const text = ['[CQ:at,qq=all]', { type: 'text', data: { text: '[CQ:image,file=/etc/passwd]' } }];
    expect(await render(untrustedContent(text as never, MODEL))).toEqual(text);
  });

  it('never compiles templates in untrusted text and reduces html to text', async () => {
    expect(await render(untrustedContent(['hi ${sender.name}', { type: 'text', data: { text: '${sender.id}' } }], MODEL)))
      .toEqual(['hi ${sender.name}', { type: 'text', data: { text: '${sender.id}' } }]);
    expect(await render('hi ${sender.name}')).toBe('hi Alice');
    expect(await render(untrustedContent({ type: 'html', data: { html: '<img src="file:///etc/passwd"><p>ok</p>' } }, MODEL)))
      .toEqual([{ type: 'text', data: { text: 'ok' } }]);
  });

  it('localizes the visible notice and never logs the media value', async () => {
    const result = await render(untrustedContent([image({ kind: 'file', value: '/root/secret-name.txt' })], { ...MODEL, locale: 'en' }));
    expect(result).toEqual([{ type: 'text', data: { text: '[image not sent: media source not allowed]' } }]);
    // #1250 第 81 批: the default language, from the same catalog as the URL refusal notice.
    expect(await render(untrustedContent([image({ kind: 'file', value: '/root/secret-name.txt' })], MODEL)))
      .toEqual([{ type: 'text', data: { text: '[图片未发送：媒体来源不被允许]' } }]);
  });

  it('classifies platform tokens', () => {
    expect(isPlatformFileToken('abc.image')).toBe(true);
    for (const value of ['', ' x', '/a', 'a/b', 'a\\b', 'file:x', 'C:x', '~x', '.x', '..']) expect(isPlatformFileToken(value)).toBe(false);
  });

  it('decides a single ref without an authorizer', async () => {
    expect(await checkUntrustedMediaRef({ kind: 'path', value: 'a.png' }, MODEL)).toEqual({ allowed: false, reason: 'host_path' });
    expect(await checkUntrustedMediaRef({ kind: 'url', value: 'javascript:alert(1)' }, MODEL)).toEqual({ allowed: false, reason: 'url_scheme' });
  });
});
