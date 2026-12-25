import { describe, expect, it, vi } from 'vitest';
import type { HtmlRendererHost, RuntimeSnapshot } from '@zhin.js/kernel';
import { RuntimeInteractiveRouter } from '../../src/plugin-runtime/im/interactive-router.js';
import {
  adapterDeclaresLiveDanmaku,
  applyOutboundInteractivePolicy,
  applyOutboundButtonLimit,
  resolveOutboundMaxButtons,
  applyOutboundMarkdownPolicy,
  normalizeOutboundPayload,
  resolveAiOutboundSegments,
  resolveOutboundInteractivePolicy,
  resolveOutboundMarkdownPolicy,
  resolveOutboundMediaPolicy,
  type OutboundMediaPolicy,
} from '../../src/plugin-runtime/im/outbound-segments.js';

function mockRenderer(result?: Partial<Awaited<ReturnType<HtmlRendererHost['render']>>>): HtmlRendererHost {
  return {
    async render(html, options) {
      return {
        data: Buffer.from(`png:${html}:${options?.width ?? 0}`),
        format: 'png',
        width: options?.width ?? 800,
        height: 200,
        mimeType: 'image/png',
        ...result,
      };
    },
  };
}

function mockSnapshot(input: {
  readonly packageName?: string;
  readonly definition?: unknown;
}): RuntimeSnapshot {
  const slot = {
    id: 'adapter:test',
    owner: 'plugin:adapter',
    feature: 'feature:adapter',
    localName: 'default',
    source: 'test',
    definition: input.definition ?? {},
  };
  return {
    capabilities: new Map([['adapter:test', slot]]),
    tree: new Map([['plugin:adapter', { packageName: input.packageName }]]),
  } as unknown as RuntimeSnapshot;
}

describe('adapterDeclaresLiveDanmaku (ADR 0038 §5)', () => {
  it('is true only when the adapter definition lists liveDanmaku', () => {
    const id = 'adapter:test' as Parameters<typeof adapterDeclaresLiveDanmaku>[0];
    expect(adapterDeclaresLiveDanmaku(id, mockSnapshot({ definition: { capabilities: ['inbound', 'liveDanmaku'] } }))).toBe(true);
    expect(adapterDeclaresLiveDanmaku(id, mockSnapshot({ definition: { capabilities: ['inbound', 'outbound'] } }))).toBe(false);
    expect(adapterDeclaresLiveDanmaku(id, mockSnapshot({ definition: {} }))).toBe(false);
    expect(adapterDeclaresLiveDanmaku('adapter:other' as typeof id, mockSnapshot({ definition: { capabilities: ['liveDanmaku'] } }))).toBe(false);
  });
});

describe('normalizeOutboundPayload', () => {
  it('wraps a single segment object into a one-element array', async () => {
    const segment = { type: 'text', data: { text: 'hi' } };
    expect(await normalizeOutboundPayload(segment)).toEqual([segment]);
  });

  it('preserves a complete share segment for adapter-native delivery', async () => {
    const segment = {
      type: 'share',
      data: {
        title: '海阔天空',
        url: 'https://music.163.com/#/song?id=387717',
        image: 'https://p1.music.126.net/cover.jpg',
        audio: 'https://music.126.net/song.mp3',
        artist: '信乐团',
        duration: 277,
        config: { appid: 100495085 },
      },
    };
    expect(await normalizeOutboundPayload(segment)).toEqual([segment]);
  });

  it('renders html segments to canonical image segments when a renderer is available', async () => {
    const base64 = Buffer.from('png:<b>hi</b>:400').toString('base64');
    const payload = await normalizeOutboundPayload(
      { type: 'html', data: { html: '<b>hi</b>', width: 400, fileName: 'zt.png' } },
      mockRenderer(),
      { mediaPolicy: 'base64' },
    );
    expect(payload).toEqual([{
      type: 'image',
      data: {
        media: { kind: 'base64', value: base64, mime_type: 'image/png', file_name: 'zt.png' },
      },
    }]);
  });

  it('renders html segments inside arrays, canonicalizing other elements', async () => {
    const base64 = Buffer.from('png:<i>x</i>:540').toString('base64');
    const payload = await normalizeOutboundPayload(
      [
        'plain',
        { type: 'at', data: { qq: '2' } },
        { type: 'html', data: { html: '<i>x</i>' } },
      ],
      mockRenderer(),
      { mediaPolicy: 'base64' },
    );
    expect(payload).toEqual([
      { type: 'text', data: { text: 'plain' } },
      { type: 'mention', data: { target: '2' } },
      {
        type: 'image',
        data: {
          media: { kind: 'base64', value: base64, mime_type: 'image/png', file_name: 'card.png' },
        },
      },
    ]);
  });

  it('falls back to the segment text when no renderer is available', async () => {
    const payload = await normalizeOutboundPayload({
      type: 'html',
      data: { html: '<b>hi</b>', text: 'fallback-text' },
    });
    expect(payload).toEqual([{ type: 'text', data: { text: 'fallback-text' } }]);
  });

  it('derives fallback text from html when no renderer is available', async () => {
    const payload = await normalizeOutboundPayload({
      type: 'html',
      data: { html: '<h1>Title</h1><p>body<br>line</p>' },
    });
    expect(payload).toEqual([{ type: 'text', data: { text: '# Title\n\nbody\nline' } }]);
  });

  it('falls back to text when rendering throws', async () => {
    const renderer: HtmlRendererHost = {
      async render() { throw new Error('render failed'); },
    };
    const payload = await normalizeOutboundPayload(
      { type: 'html', data: { html: '<b>hi</b>', text: 'oops' } },
      renderer,
    );
    expect(payload).toEqual([{ type: 'text', data: { text: 'oops' } }]);
  });

  it('falls back to text when the render result is not a png buffer', async () => {
    const payload = await normalizeOutboundPayload(
      { type: 'html', data: { html: '<b>hi</b>' } },
      mockRenderer({ data: '<svg/>', format: 'png', mimeType: 'image/png' }),
    );
    expect(payload).toEqual([{ type: 'text', data: { text: 'hi' } }]);
  });

  it('passes non-segment payloads through untouched', async () => {
    expect(await normalizeOutboundPayload('hello')).toBe('hello');
    expect(await normalizeOutboundPayload({ text: 'legacy', hooked: true }))
      .toEqual({ text: 'legacy', hooked: true });
    expect(await normalizeOutboundPayload(null)).toBeNull();
  });
});

describe('normalizeOutboundPayload canonical 归一矩阵', () => {
  // url-or-text 会对 base64/path 媒体做文本降级，归一形状见「媒体协商降级」专项。
  const policies: Array<OutboundMediaPolicy | undefined> = [
    'base64',
    'passthrough',
  ];

  it('缺省 policy 为 url-or-text（未声明 adapter 的保守兜底）', async () => {
    const payload = await normalizeOutboundPayload([
      { type: 'image', data: { media: { kind: 'path', value: '/tmp/local.png' }, alt: '本地图' } },
      { type: 'image', data: { media: { kind: 'url', value: 'https://cdn.example.com/a.png' } } },
    ]);
    expect(payload).toEqual([
      { type: 'text', data: { text: '本地图' } },
      { type: 'image', data: { media: { kind: 'url', value: 'https://cdn.example.com/a.png' } } },
    ]);
  });

  it.each(policies)('canonical 媒体段原样归一（policy=%s）', async (mediaPolicy) => {
    const payload = await normalizeOutboundPayload(
      [
        { type: 'image', data: { media: { kind: 'url', value: 'https://cdn.example.com/a.png' } } },
        { type: 'image', data: { media: { kind: 'path', value: '/tmp/local.png' } } },
        { type: 'reply', data: { id: 'm-1' } },
        { type: 'at', data: { id: '42', name: 'Ada' } },
      ],
      undefined,
      { mediaPolicy },
    );
    expect(payload).toEqual([
      {
        type: 'image',
        data: { media: { kind: 'url', value: 'https://cdn.example.com/a.png' } },
      },
      {
        type: 'image',
        data: { media: { kind: 'path', value: '/tmp/local.png' } },
      },
      { type: 'reply', data: { message_id: 'm-1' } },
      { type: 'mention', data: { target: '42', name: 'Ada' } },
    ]);
  });

  it('legacy wire 媒体字段在核心边界归一为 canonical MediaRef', async () => {
    const payload = await normalizeOutboundPayload(
      [
        { type: 'image', data: { url: 'https://cdn.example.com/a.png' } },
        { type: 'image', data: { file: '/tmp/local.png' } },
        { type: 'image', data: { path: '/tmp/explicit.png' } },
      ],
      undefined,
      { mediaPolicy: 'base64' },
    );
    expect(payload).toEqual([
      {
        type: 'image',
        data: { media: { kind: 'url', value: 'https://cdn.example.com/a.png' } },
      },
      // #1250: `data.file` is a platform token, never guessed to be a local path.
      {
        type: 'image',
        data: { media: { kind: 'file', value: '/tmp/local.png' } },
      },
      {
        type: 'image',
        data: { media: { kind: 'path', value: '/tmp/explicit.png' } },
      },
    ]);
  });

  // 仅含 URL 媒体的输入在全部 policy 下归一形状一致（含 url-or-text）。
  const allPolicies: Array<OutboundMediaPolicy | undefined> = [...policies, 'url-or-text'];

  it.each(allPolicies)('单段对象同样归一（policy=%s）', async (mediaPolicy) => {
    const payload = await normalizeOutboundPayload(
      { type: 'image', data: { media: { kind: 'url', value: 'https://cdn.example.com/a.png' }, alt: 'cover' } },
      undefined,
      { mediaPolicy },
    );
    expect(payload).toEqual([{
      type: 'image',
      data: { media: { kind: 'url', value: 'https://cdn.example.com/a.png' }, alt: 'cover' },
    }]);
  });

  it.each(allPolicies)('已是 canonical 的段保持不变（policy=%s）', async (mediaPolicy) => {
    const canonical = [
      { type: 'text', data: { text: 'hi' } },
      { type: 'mention', data: { target: 'all' } },
      {
        type: 'image',
        data: { media: { kind: 'url', value: 'https://cdn.example.com/b.png' } },
      },
    ];
    expect(await normalizeOutboundPayload(canonical, undefined, { mediaPolicy }))
      .toEqual(canonical);
  });
});

describe('normalizeOutboundPayload 媒体协商降级', () => {
  it('url-or-text：base64 image 段降级为文本（alt 优先）', async () => {
    const payload = await normalizeOutboundPayload(
      [{ type: 'image', data: { media: { kind: 'base64', value: 'QUJD' }, alt: '截图' } }],
      undefined,
      { mediaPolicy: 'url-or-text' },
    );
    expect(payload).toEqual([{ type: 'text', data: { text: '截图' } }]);
  });

  it('url-or-text：base64 image 段无 alt 时降级为占位文本', async () => {
    const payload = await normalizeOutboundPayload(
      [{ type: 'image', data: { media: { kind: 'base64', value: 'QUJD' } } }],
      undefined,
      { mediaPolicy: 'url-or-text' },
    );
    expect(payload).toEqual([{ type: 'text', data: { text: '[image]' } }]);
  });

  it('url-or-text：本地路径 image 段同样降级，URL image 段保留', async () => {
    const payload = await normalizeOutboundPayload(
      [
        { type: 'image', data: { media: { kind: 'path', value: '/tmp/local.png' }, alt: '本地图' } },
        { type: 'image', data: { media: { kind: 'url', value: 'https://cdn.example.com/a.png' } } },
      ],
      undefined,
      { mediaPolicy: 'url-or-text' },
    );
    expect(payload).toEqual([
      { type: 'text', data: { text: '本地图' } },
      {
        type: 'image',
        data: { media: { kind: 'url', value: 'https://cdn.example.com/a.png' } },
      },
    ]);
  });

  it('base64 / passthrough：base64 image 段原样直发', async () => {
    for (const mediaPolicy of ['base64', 'passthrough'] as const) {
      const payload = await normalizeOutboundPayload(
        [{ type: 'image', data: { media: { kind: 'base64', value: 'QUJD' } } }],
        undefined,
        { mediaPolicy },
      );
      expect(payload).toEqual([{
        type: 'image',
        data: { media: { kind: 'base64', value: 'QUJD' } },
      }]);
    }
  });

  it('url-or-text：html 段跳过渲染直接文本降级', async () => {
    const render = vi.fn();
    const renderer: HtmlRendererHost = { render };
    const payload = await normalizeOutboundPayload(
      { type: 'html', data: { html: '<b>hi</b>', text: 'card-fallback' } },
      renderer,
      { mediaPolicy: 'url-or-text' },
    );
    expect(render).not.toHaveBeenCalled();
    expect(payload).toEqual([{ type: 'text', data: { text: 'card-fallback' } }]);
  });

  it('passthrough：html 段照常渲染为 base64 图片', async () => {
    const base64 = Buffer.from('png:<b>hi</b>:540').toString('base64');
    const payload = await normalizeOutboundPayload(
      { type: 'html', data: { html: '<b>hi</b>' } },
      mockRenderer(),
      { mediaPolicy: 'passthrough' },
    );
    expect(payload).toEqual([{
      type: 'image',
      data: {
        media: { kind: 'base64', value: base64, mime_type: 'image/png', file_name: 'card.png' },
      },
    }]);
  });
});

describe('resolveOutboundMediaPolicy', () => {
  it('adapter definition 声明的 segments.outboundMedia 数组映射投递策略', () => {
    const withMedia = (outboundMedia: readonly string[]) => mockSnapshot({
      definition: { segments: { outboundMedia } },
    });
    const resolve = (forms: readonly string[]) =>
      resolveOutboundMediaPolicy('adapter:test' as never, withMedia(forms));
    expect(resolve(['base64', 'url'])).toBe('base64');
    expect(resolve(['url', 'upload'])).toBe('passthrough');
    expect(resolve(['url', 'path'])).toBe('passthrough');
    expect(resolve(['url'])).toBe('url-or-text');
  });

  it('未声明 / 非法声明一律回退 url-or-text（无内置表）', () => {
    for (const definition of [
      undefined,
      {},
      { segments: {} },
      { segments: { outboundMedia: 'bogus' } },
      { segments: { outboundMedia: [] } },
      { segments: { outboundMedia: ['ftp'] } },
    ]) {
      const snapshot = mockSnapshot({ packageName: '@zhin.js/adapter-qq', definition });
      expect(resolveOutboundMediaPolicy('adapter:test' as never, snapshot)).toBe('url-or-text');
    }
    // 未声明与平台名无关（内置表已删除）
    const unknown = mockSnapshot({ packageName: '@acme/adapter-unknown' });
    expect(resolveOutboundMediaPolicy('adapter:missing' as never, unknown)).toBe('url-or-text');
  });

  it('多 endpoint 展开的 slot~entry id 回退到 slot 声明', () => {
    const snapshot = mockSnapshot({
      definition: { segments: { outboundMedia: ['base64'] } },
    });
    expect(resolveOutboundMediaPolicy('adapter:test~8596' as never, snapshot)).toBe('base64');
    // 无 ~ 的未知 id 不命中 slot，回退 url-or-text
    expect(resolveOutboundMediaPolicy('adapter:missing' as never, snapshot)).toBe('url-or-text');
  });
});


describe('resolveOutboundInteractivePolicy', () => {
  it('adapter definition 声明的 segments.interactive 优先', () => {
    const snapshot = mockSnapshot({
      packageName: '@zhin.js/adapter-telegram',
      definition: { segments: { interactive: 'text' } },
    });
    expect(resolveOutboundInteractivePolicy('adapter:test' as never, snapshot)).toBe('text');
  });

  it('未声明时不按平台名猜测，回退 text（ADR 0044）', () => {
    for (const packageName of ['@zhin.js/adapter-telegram', '@zhin.js/adapter-discord']) {
      expect(resolveOutboundInteractivePolicy('adapter:test' as never, mockSnapshot({ packageName }))).toBe('text');
    }
  });

  it('非法声明值忽略，未知平台回退 text', () => {
    expect(resolveOutboundInteractivePolicy(
      'adapter:test' as never,
      mockSnapshot({
        packageName: '@zhin.js/adapter-telegram',
        definition: { segments: { interactive: 'fancy' } },
      }),
    )).toBe('text');
    expect(resolveOutboundInteractivePolicy(
      'adapter:test' as never,
      mockSnapshot({ packageName: '@acme/adapter-unknown' }),
    )).toBe('text');
  });

  it('多 endpoint 展开的 slot~entry id 回退到 slot 声明', () => {
    const snapshot = mockSnapshot({
      packageName: '@zhin.js/adapter-qq',
      definition: { segments: { interactive: 'native' } },
    });
    expect(resolveOutboundInteractivePolicy('adapter:test~8596' as never, snapshot)).toBe('native');
  });
});

describe('applyOutboundInteractivePolicy', () => {
  const keyboard = {
    type: 'keyboard',
    data: {
      rows: [[
        { id: 'c0', label: '井字棋', payload: 'hub:h1:g_ttt' },
        { id: 'c1', label: '猜数字', payload: 'hub:h1:g_guess' },
      ]],
      fallback: { hint: '回复数字进入对应游戏', map: { '1': 'hub:h1:g_ttt', '2': 'hub:h1:g_guess' } },
    },
  };

  it("'text'：keyboard 降级为编号文本并交出 fallback map", () => {
    const maps: Record<string, string>[] = [];
    const payload = applyOutboundInteractivePolicy(
      [{ type: 'text', data: { text: '🎮 游戏大厅' } }, keyboard],
      'text',
      (map) => maps.push(map),
    ) as Array<{ type: string; data: { text?: string } }>;

    expect(payload[0]).toEqual({ type: 'text', data: { text: '🎮 游戏大厅' } });
    expect(payload[1]?.type).toBe('text');
    expect(payload[1]?.data.text).toContain('回复数字进入对应游戏');
    expect(payload[1]?.data.text).toContain('1. 井字棋');
    expect(payload[1]?.data.text).toContain('2. 猜数字');
    expect(maps).toEqual([{ '1': 'hub:h1:g_ttt', '2': 'hub:h1:g_guess' }]);
  });

  it("numbering: 'own' 照原样显示编号，未编号的按钮只列名字，且不参与续编", () => {
    const own = { type: 'keyboard', data: {
      rows: [[{ id: 'j', label: '加入队伍', payload: 'd:s@7:join' }, { id: 'r', label: '准备', payload: 'd:s@7:ready' }]],
      fallback: { hint: '', map: { '1': 'd:s@7:ready' }, layout: 'inline', numbering: 'own' },
    } };
    const calls: unknown[][] = [];
    const [, text] = applyOutboundInteractivePolicy([{ type: 'text', data: { text: '大厅' } }, own], 'text',
      (map, isOwn) => { calls.push([map, isOwn]); return { '52': 'd:s@7:ready' }; }) as Array<{ data: { text: string } }>;
    expect(text!.data.text).toBe('\n1. 准备  加入队伍');
    expect(calls).toEqual([[{ '1': 'd:s@7:ready' }, 'd:s']]);
    // Native buttons: the card is untouched, but the game still reads typed numbers.
    expect(applyOutboundInteractivePolicy([own], 'native', (map, isOwn) => { calls.push([map, isOwn]); })).toEqual([own]);
    expect(calls[1]).toEqual([{ '1': 'd:s@7:ready' }, 'd:s']);
  });

  it("'text'：无显式 fallback 时按按钮顺序自动编号", () => {
    const maps: Record<string, string>[] = [];
    const payload = applyOutboundInteractivePolicy(
      [{ type: 'keyboard', data: { rows: [[
        { id: 'a', label: '甲', payload: 'x:s:a' },
        { id: 'b', label: '乙', payload: 'x:s:b' },
      ]] } }],
      'text',
      (map) => maps.push(map),
    ) as Array<{ type: string; data: { text?: string } }>;

    expect(payload[0]?.data.text).toContain('1. 甲');
    expect(payload[0]?.data.text).toContain('2. 乙');
    expect(maps).toEqual([{ '1': 'x:s:a', '2': 'x:s:b' }]);
  });

  it("'native'：keyboard 透传，不触发 remember", () => {
    const remember = vi.fn();
    const input = [keyboard];
    expect(applyOutboundInteractivePolicy(input, 'native', remember)).toBe(input);
    expect(remember).not.toHaveBeenCalled();
  });

  it('非数组 payload 原样透传', () => {
    expect(applyOutboundInteractivePolicy('plain', 'text')).toBe('plain');
    expect(applyOutboundInteractivePolicy(null, 'text')).toBeNull();
  });
});

describe('outbound Markdown policy', () => {
  it('requires an explicit native declaration', () => {
    const native = mockSnapshot({ definition: { segments: { markdown: 'native' } } });
    const fallback = mockSnapshot({ definition: { segments: {} } });
    expect(resolveOutboundMarkdownPolicy('adapter:test' as never, native)).toBe('native');
    expect(resolveOutboundMarkdownPolicy('adapter:test' as never, fallback)).toBe('text');
  });

  it('preserves native Markdown and otherwise degrades to text', () => {
    const input = [{ type: 'markdown', data: { content: '**完成**' } }];
    expect(applyOutboundMarkdownPolicy(input, 'native')).toBe(input);
    expect(applyOutboundMarkdownPolicy(input, 'text')).toEqual([
      { type: 'text', data: { text: '完成' } },
    ]);
  });
});

describe('AI outbound segment types', () => {
  const profile = (segments: Record<string, unknown>) =>
    resolveAiOutboundSegments('adapter:test' as never, mockSnapshot({ definition: { segments } }));
  const resolve = (segments: Record<string, unknown>) => profile(segments).types;

  it('offers the default set when the adapter declares no supported list', () => {
    expect(resolve({ outboundMedia: ['url'] })).toEqual(['text', 'mention', 'image', 'audio', 'video', 'file', 'markdown', 'keyboard']);
  });

  it('offers only declared types, keeping markdown and keyboards that degrade to text', () => {
    expect(resolve({ supported: ['text', 'mention', 'image', 'reply', 'markdown', 'keyboard'], markdown: 'native', interactive: 'native' }))
      .toEqual(['text', 'mention', 'image', 'markdown', 'keyboard']);
    expect(resolve({ supported: ['text', 'share', 'dice'] })).toEqual(['text', 'markdown', 'keyboard', 'share', 'dice']);
    expect(resolve({ supported: ['text'], markdown: 'native', interactive: 'native' })).toEqual(['text']);
  });

  it('carries model extensions only for offered types', () => {
    const share = { fields: ['audio'], hint: 'music card' };
    expect(profile({ supported: ['text', 'share'], model: { share, face: { hint: 'not offered' } } }))
      .toEqual({ types: ['text', 'markdown', 'keyboard', 'share'], extensions: { share } });
    expect(profile({ model: { share } })).toEqual({ types: expect.not.arrayContaining(['share']) });
  });

  it('filters scene-specific segment types and their hints together before building the model schema', () => {
    const snapshot = mockSnapshot({ definition: { segments: {
      supported: ['text', 'share'],
      model: {
        share: { scopes: ['group'], fields: ['audio'], hint: 'group music card' },
        text: { scopes: ['group'], hint: 'group text hint' },
      },
    } } });
    const group = resolveAiOutboundSegments('adapter:test' as never, snapshot, 'group');
    expect(group.types).toContain('share');
    expect(group.extensions).toEqual({
      share: { fields: ['audio'], hint: 'group music card' }, text: { hint: 'group text hint' },
    });
    for (const scope of ['private', 'channel', undefined] as const) {
      const other = resolveAiOutboundSegments('adapter:test' as never, snapshot, scope);
      expect(other.types).not.toContain('share');
      expect(other.extensions).toBeUndefined();
      expect(other.types).toContain('text');
    }
  });

  it('offers reactions only for a conversation kind the adapter declares', () => {
    const reaction = { values: [{ value: '76', label: '赞' }], scopes: ['group'] };
    const snapshot = mockSnapshot({ definition: { segments: { reaction } } });
    expect(resolveAiOutboundSegments('adapter:test' as never, snapshot, 'group').reaction).toEqual({ values: reaction.values });
    expect(resolveAiOutboundSegments('adapter:test' as never, snapshot, 'private').reaction).toBeUndefined();
    expect(resolveAiOutboundSegments('adapter:test' as never, snapshot).reaction).toBeUndefined();
    const everywhere = mockSnapshot({ definition: { segments: { reaction: { values: reaction.values } } } });
    expect(resolveAiOutboundSegments('adapter:test' as never, everywhere, 'private').reaction).toEqual({ values: reaction.values });
  });

  it('makes reaction a required enum with "" for none in the reply schema', async () => {
    const { buildAiOutboundJsonSchema } = await import('../../src/built/segment-contract/json-schema.js');
    const schema = buildAiOutboundJsonSchema(['text'], {}, { values: [{ value: '76', label: '赞' }] });
    expect(schema.required).toEqual(['messages', 'reaction']);
    expect((schema.properties as Record<string, { enum?: string[] }>).reaction?.enum).toEqual(['', '76']);
    expect(buildAiOutboundJsonSchema(['text']).required).toEqual(['messages']);
  });
});

describe('native button limit (#1250 select-over-10-options-no-buttons)', () => {
  const buttons = Array.from({ length: 12 }, (_, index) => ({ id: `b${index + 1}`, label: `歌曲${index + 1}`, payload: `p${index + 1}` }));
  const keyboard = { type: 'keyboard', data: { rows: [buttons.slice(0, 5), buttons.slice(5, 10), buttons.slice(10)], fallback: { hint: '', map: Object.fromEntries(buttons.map((b, i) => [String(i + 1), b.payload])) } } };

  it('reads the declared maxButtons from the adapter profile only', () => {
    expect(resolveOutboundMaxButtons('adapter:test' as never, mockSnapshot({ definition: { segments: { interactive: 'native', interactiveLimits: { maxButtons: 10 } } } }))).toBe(10);
    expect(resolveOutboundMaxButtons('adapter:test' as never, mockSnapshot({ definition: { segments: { interactive: 'native' } } }))).toBeUndefined();
    expect(resolveOutboundMaxButtons('adapter:test' as never, mockSnapshot({ definition: { segments: { interactiveLimits: { maxButtons: 0 } } } }))).toBeUndefined();
  });

  it('keeps every button without a limit', () => {
    expect(applyOutboundButtonLimit([keyboard], undefined)).toEqual([keyboard]);
    expect(applyOutboundButtonLimit([keyboard], 12)).toEqual([keyboard]);
  });

  it('gives the first N options buttons and lists the rest as numbered text', () => {
    const remembered: Record<string, string>[] = [];
    const payload = applyOutboundButtonLimit([{ type: 'markdown', data: { content: '选歌' } }, keyboard], 10, map => { remembered.push(map); }) as Array<{ type: string; data: Record<string, any> }>;
    expect(payload.map(item => item.type)).toEqual(['markdown', 'text', 'keyboard']);
    expect(payload[1]!.data.text).toContain('回复序号或名称');
    expect(payload[1]!.data.text).toContain('11. 歌曲11');
    expect(payload[1]!.data.text).toContain('12. 歌曲12');
    expect(payload[2]!.data.rows.flat()).toHaveLength(10);
    expect(remembered).toEqual([Object.fromEntries(buttons.map((b, i) => [String(i + 1), b.payload]))]);
  });

  it('numbers the overflow after the buttons when the runtime allocates fresh numbers, so 「1」 stays the first option', () => {
    const router = new RuntimeInteractiveRouter({ numberingScope: 'conversation' });
    const conversation = { endpoint: { adapter: 'test', id: 'default' }, kind: 'private', id: 'u1' } as never;
    const payload = applyOutboundButtonLimit([keyboard], 10, map => router.rememberFallback(conversation, 1, map)) as Array<{ type: string; data: Record<string, any> }>;
    expect(payload[0]!.data.text).toContain('11. 歌曲11');
    expect(payload[0]!.data.text).toContain('12. 歌曲12');
    expect(payload[0]!.data.text).not.toMatch(/^1\. /mu);
    const resolve = (content: string) => router.resolvePayload({ content, conversation, generation: 1 } as never);
    expect(resolve('1')).toBe('p1');
    expect(resolve('11')).toBe('p11');
  });
});
