import { describe, expect, it } from 'vitest';
import { segmentFallbackText, segmentsFallbackText } from '../src/built/segment-contract/fallback-text.js';
import { degradeUnsupportedSegments } from '../src/built/segment-contract/degrade.js';
import { isOutboundSegmentType } from '../src/built/segment-contract/catalog.js';
import type { Segment } from '../src/built/segment-contract/types.js';

const url = (value: string) => ({ kind: 'url' as const, value });
const music: Segment = {
  type: 'share',
  data: {
    url: 'https://music.example.com/song/1', title: '晴天', description: '周杰伦', artist: '周杰伦',
    image: 'https://music.example.com/cover.jpg', audio: 'https://music.example.com/1.mp3', platform: 'qq',
  },
} as Segment;

describe('segmentFallbackText', () => {
  it('reads a music share as 「🎵 song - artist」 with its link, without repeating the artist', () => {
    expect(segmentFallbackText(music)).toBe('🎵 晴天 - 周杰伦\nhttps://music.example.com/song/1');
  });

  it('keeps a plain share title, body and link', () => {
    expect(segmentFallbackText({ type: 'share', data: { url: 'https://a.example/x', title: 'Docs', description: 'Read me' } }))
      .toBe('Docs\nRead me\nhttps://a.example/x');
  });

  it('spells out cards, fields and link buttons', () => {
    expect(segmentFallbackText({
      type: 'card',
      data: {
        title: '订单', description: '已发货', fields: [{ label: '单号', value: 'A1' }], url: 'https://shop.example/a1',
        buttons: [{ text: '查看物流', url: 'https://shop.example/track' }, { text: '催单', command: '/hurry' }],
      },
    })).toBe('订单\n已发货\n单号: A1\nhttps://shop.example/a1\n查看物流: https://shop.example/track');
    expect(segmentFallbackText({ type: 'card', data: { template_id: 'x' } })).toBe('[卡片]');
    expect(segmentFallbackText({ type: 'card', data: {} }, { locale: 'en' })).toBe('[Card]');
  });

  it('prints media addresses a reader can open, never base64 bodies or local paths', () => {
    expect(segmentFallbackText({ type: 'video', data: { media: url('https://v.example/a.mp4'), alt: '预告' } }))
      .toBe('[视频: 预告] https://v.example/a.mp4');
    expect(segmentFallbackText({ type: 'image', data: { media: { kind: 'base64', value: 'AAAA' } } })).toBe('[图片]');
    expect(segmentFallbackText({ type: 'file', data: { media: { kind: 'path', value: '/srv/a.pdf' }, name: 'a.pdf' } }))
      .toBe('[文件: a.pdf]');
    expect(segmentFallbackText({ type: 'audio', data: { media: url('https://a.example/v.ogg') } }, { locale: 'en' }))
      .toBe('[Voice] https://a.example/v.ogg');
  });

  it('turns small interactive segments into readable text', () => {
    expect(segmentFallbackText({ type: 'mention', data: { target: '1', name: 'Alice' } })).toBe('@Alice ');
    expect(segmentFallbackText({ type: 'mention', data: { target: 'all' } })).toBe('@全体成员 ');
    expect(segmentFallbackText({ type: 'face', data: { id: 14, name: '微笑' } })).toBe('[微笑]');
    expect(segmentFallbackText({ type: 'dice', data: { result: 4 } })).toBe('🎲 ⚃ 4');
    expect(segmentFallbackText({ type: 'rps', data: { result: 2 } })).toBe('✌️');
    expect(segmentFallbackText({ type: 'link', data: { url: 'https://a.example', text: 'Docs' } })).toBe('Docs https://a.example');
    expect(segmentFallbackText({ type: 'reply', data: { message_id: '9' } })).toBe('');
    expect(segmentFallbackText({ type: 'qrcode', data: { text: 'https://login.example' } })).toBe('https://login.example');
  });

  it('flattens a forward into sender lines', () => {
    expect(segmentFallbackText({
      type: 'forward',
      data: { forward_id: 'f', title: '群聊记录', messages: [
        [{ type: 'text', data: { text: '第一条' } }],
        { name: 'Bob', content: [{ type: 'text', data: { text: '第二条' } }, { type: 'image', data: { media: url('https://i.example/a.png') } }] },
      ] },
    })).toBe('[群聊记录]\n第一条\nBob: 第二条 [图片] https://i.example/a.png');
  });

  it('joins a list with blocks on their own line', () => {
    expect(segmentsFallbackText([
      { type: 'text', data: { text: '听听这首' } },
      music,
    ])).toBe('听听这首\n🎵 晴天 - 周杰伦\nhttps://music.example.com/song/1');
  });
});

describe('degradeUnsupportedSegments', () => {
  const only = (...types: string[]) => ({ canSend: (type: string) => types.includes(type), degradable: isOutboundSegmentType });

  it('leaves a message the endpoint fully supports untouched', () => {
    const segments = [{ type: 'text', data: { text: 'hi' } }, music] as Segment[];
    expect(degradeUnsupportedSegments(segments, only('text', 'share'))).toEqual({ segments, degraded: false });
  });

  it('sends a music share as cover picture + song text where pictures work', () => {
    const result = degradeUnsupportedSegments([{ type: 'text', data: { text: '听听' } }, music] as Segment[], only('text', 'image'));
    expect(result.degraded).toBe(true);
    expect(result.segments).toEqual([
      { type: 'text', data: { text: '听听' } },
      { type: 'image', data: { media: url('https://music.example.com/cover.jpg'), alt: '晴天' } },
      { type: 'text', data: { text: '🎵 晴天 - 周杰伦\nhttps://music.example.com/song/1' } },
    ]);
  });

  it('falls back to text only where pictures do not work either', () => {
    expect(degradeUnsupportedSegments([music] as Segment[], only('text')).segments).toEqual([
      { type: 'text', data: { text: '🎵 晴天 - 周杰伦\nhttps://music.example.com/song/1' } },
    ]);
  });

  it('steps video and voice down to a file, then to a link', () => {
    const video = { type: 'video', data: { media: url('https://v.example/a.mp4'), alt: '预告' } } as Segment;
    expect(degradeUnsupportedSegments([video], only('text', 'file')).segments).toEqual([
      { type: 'file', data: { media: url('https://v.example/a.mp4'), name: '预告' } },
    ]);
    expect(degradeUnsupportedSegments([video], only('text')).segments).toEqual([
      { type: 'text', data: { text: '[视频: 预告] https://v.example/a.mp4' } },
    ]);
  });

  it('merges inline replacements into the sentence and drops reply references', () => {
    const result = degradeUnsupportedSegments([
      { type: 'reply', data: { message_id: '1' } },
      { type: 'mention', data: { target: '1', name: 'Alice' } },
      { type: 'text', data: { text: '看这里' } },
      { type: 'face', data: { id: 1, name: '撇嘴' } },
    ] as Segment[], only('text'));
    expect(result.segments).toEqual([{ type: 'text', data: { text: '@Alice 看这里[撇嘴]' } }]);
  });

  it('starts a degraded block on its own line and keeps the following text on the next one', () => {
    const result = degradeUnsupportedSegments([
      { type: 'text', data: { text: '链接：' } },
      { type: 'link', data: { url: 'https://a.example', text: 'Docs' } },
      { type: 'text', data: { text: '记得看' } },
    ] as Segment[], only('text'));
    expect(result.segments).toEqual([{ type: 'text', data: { text: '链接：\nDocs https://a.example\n记得看' } }]);
  });

  it('never touches platform extension types or the types other policies own', () => {
    const segments = [
      { type: 'napcat:node', data: {} },
      { type: 'keyboard', data: { rows: [] } },
      { type: 'markdown', data: { content: '**x**' } },
    ] as unknown as Segment[];
    expect(degradeUnsupportedSegments(segments, only('text'))).toEqual({ segments, degraded: false });
  });
});
